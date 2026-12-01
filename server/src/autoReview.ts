import crypto from "node:crypto";
import { AutoReviewRejectMode, ModelRef, StudioConfig } from "./config.js";
import { persistWorkspaceSettings } from "./projects.js";
import { isProtectedPath, isProtectedProjectName, isSecretPath } from "./security.js";

export const AUTO_REVIEW_SESSION_TITLE = "[Auto-Review]";

export type AutoReviewDecision = "approve" | "ask" | "reject";
export type AutoReviewRisk = "low" | "medium" | "high";

export interface AutoReviewRequest {
  permission: string;
  patterns: string[];
  metadata?: Record<string, unknown>;
  directory?: string;
  sessionID?: string;
  userGoal?: string;
  model?: { providerID: string; modelID: string } | null;
}

export interface AutoReviewVerdict {
  decision: AutoReviewDecision;
  risk: AutoReviewRisk;
  reason: string;
  source: "policy" | "subagent" | "fallback";
  model?: string;
  durationMs: number;
}

export interface AutoReviewLogEntry extends AutoReviewVerdict {
  id: string;
  timestamp: string;
  permission: string;
  patterns: string[];
  directory?: string;
  sessionID?: string;
}

const MAX_REVIEW_LOG = 100;
const reviewLog: AutoReviewLogEntry[] = [];

export function recordAutoReviewEntry(
  req: AutoReviewRequest,
  verdict: AutoReviewVerdict
): AutoReviewLogEntry {
  const entry: AutoReviewLogEntry = {
    id: `ar_${crypto.randomBytes(6).toString("hex")}`,
    timestamp: new Date().toISOString(),
    permission: req.permission || "unknown",
    patterns: Array.isArray(req.patterns) ? req.patterns.slice(0, 4).map((p) => String(p).slice(0, 260)) : [],
    ...(req.directory ? { directory: req.directory } : {}),
    ...(req.sessionID ? { sessionID: req.sessionID } : {}),
    ...verdict,
  };
  reviewLog.unshift(entry);
  if (reviewLog.length > MAX_REVIEW_LOG) {
    reviewLog.length = MAX_REVIEW_LOG;
  }
  return entry;
}

export function getAutoReviewLog(): AutoReviewLogEntry[] {
  return reviewLog.slice();
}

export function clearAutoReviewLog(): void {
  reviewLog.length = 0;
}

export function setAutoReviewModel(cfg: StudioConfig, model: ModelRef | null): ModelRef | null {
  const clean: ModelRef | null =
    model &&
    typeof model.providerID === "string" &&
    model.providerID.trim() &&
    typeof model.modelID === "string" &&
    model.modelID.trim()
      ? { providerID: model.providerID.trim(), modelID: model.modelID.trim() }
      : null;
  cfg.autoReviewModel = clean;
  persistWorkspaceSettings(cfg);
  return clean;
}

export function setAutoReviewRejectMode(
  cfg: StudioConfig,
  mode: AutoReviewRejectMode
): AutoReviewRejectMode {
  const clean: AutoReviewRejectMode = mode === "escalate" ? "escalate" : "auto-reject";
  cfg.autoReviewRejectMode = clean;
  persistWorkspaceSettings(cfg);
  return clean;
}

const DESTRUCTIVE_SHELL_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  {
    re: /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+(?:\/(?:\s|$|\*)|~(?:\/|\s|$)|\$HOME\b|\.\.(?:\/|\s|$))/i,
    reason: "Catastrophic recursive deletion outside project scope",
  },
  {
    re: /\brm\s+-[a-z]*f[a-z]*r[a-z]*\s+(?:\/(?:\s|$|\*)|~(?:\/|\s|$)|\$HOME\b|\.\.(?:\/|\s|$))/i,
    reason: "Catastrophic recursive deletion outside project scope",
  },
  {
    re: /\b(?:rd|rmdir)\s+\/s\s+\/q\s+[a-z]:\\(?:\s|$|"|')/i,
    reason: "Catastrophic drive root deletion command",
  },
  {
    re: /\b(?:format\s+[a-z]:|diskpart\b|mkfs\.[a-z0-9]+|dd\s+[^\n]*\bof=\/dev\/)/i,
    reason: "Disk formatting or raw device write command",
  },
  {
    re: /\b(?:shutdown(?:\.exe)?|reboot|poweroff|halt|stop-computer|restart-computer)\b/i,
    reason: "System power/reboot command",
  },
  {
    re: /\b(?:reg(?:\.exe)?\s+(?:delete|add)|set-itemproperty\s+[^\n]*hklm:|stop-service\b|disable-service\b|sc(?:\.exe)?\s+(?:delete|stop|config))\b/i,
    reason: "Windows registry or system service modification",
  },
  {
    re: /\btailscale(?:\.exe)?\s+(?:down|logout|up\s+--reset)\b/i,
    reason: "Tailscale network configuration change",
  },
  {
    re: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
    reason: "Fork bomb detected",
  },
];

function collectInspectableStrings(req: AutoReviewRequest): string[] {
  const out: string[] = [];
  for (const p of req.patterns || []) {
    if (typeof p === "string" && p.trim()) out.push(p);
  }
  if (req.metadata && typeof req.metadata === "object") {
    const walk = (val: unknown, depth: number) => {
      if (depth > 3 || val == null) return;
      if (typeof val === "string") {
        if (val.trim()) out.push(val.slice(0, 4000));
        return;
      }
      if (Array.isArray(val)) {
        for (const item of val.slice(0, 20)) walk(item, depth + 1);
        return;
      }
      if (typeof val === "object") {
        for (const v of Object.values(val as Record<string, unknown>).slice(0, 25)) {
          walk(v, depth + 1);
        }
      }
    };
    walk(req.metadata, 0);
  }
  return out;
}

/**
 * Deterministic hard safety guard that runs BEFORE the reviewer LLM.
 * Blocks protected projects, secrets, single-writer SQLite DB, and catastrophic commands.
 */
export function evaluateHardSafetyPolicy(req: AutoReviewRequest): AutoReviewVerdict | null {
  const started = Date.now();
  const strings = collectInspectableStrings(req);
  const allToCheck = req.directory ? [req.directory, ...strings] : strings;

  for (const s of allToCheck) {
    if (isProtectedPath(s) || isProtectedProjectName(s)) {
      return {
        decision: "reject",
        risk: "high",
        reason: "Blocked by safety policy: access to protected project is forbidden",
        source: "policy",
        durationMs: Date.now() - started,
      };
    }
    if (/sqlite_brain\.db(?:-wal|-shm)?/i.test(s)) {
      return {
        decision: "reject",
        risk: "high",
        reason: "Blocked by safety policy: direct access to sqlite_brain.db is forbidden",
        source: "policy",
        durationMs: Date.now() - started,
      };
    }
  }

  for (const s of strings) {
    // Check explicit path-like tokens for secret files
    const tokens = s.split(/[\s"'`=,;()]+/).filter(Boolean);
    for (const tok of tokens) {
      if (isSecretPath(tok)) {
        return {
          decision: "reject",
          risk: "high",
          reason: `Blocked by safety policy: secret or credential file (${tok.slice(0, 60)})`,
          source: "policy",
          durationMs: Date.now() - started,
        };
      }
    }
    for (const rule of DESTRUCTIVE_SHELL_PATTERNS) {
      if (rule.re.test(s)) {
        return {
          decision: "reject",
          risk: "high",
          reason: `Blocked by safety policy: ${rule.reason}`,
          source: "policy",
          durationMs: Date.now() - started,
        };
      }
    }
  }

  return null;
}

function normalizeFsPrefix(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+\*?$/g, "").toLowerCase();
}

function isPathInsideRoot(candidate: string, root: string): boolean {
  const normRoot = normalizeFsPrefix(root);
  if (!normRoot) return false;
  // Strip trailing glob wildcard (e.g. `C:\work\workspace\*`) before prefix check
  const cleaned = candidate.replace(/\\/g, "/").replace(/\/\*.*$/, "").toLowerCase();
  if (cleaned.includes("..")) return false;
  return cleaned === normRoot || cleaned.startsWith(`${normRoot}/`);
}

/**
 * Deterministic 0ms fast-approve for safe non-destructive orchestration actions
 * AFTER `evaluateHardSafetyPolicy` has already ruled out protected projects,
 * secrets, sqlite_brain.db, and destructive commands.
 */
export function evaluateFastSafePolicy(
  cfg: Pick<StudioConfig, "projectsRoot" | "allowedRoots">,
  req: AutoReviewRequest
): AutoReviewVerdict | null {
  const perm = String(req.permission || "").trim().toLowerCase();

  // Spawning subagents via `task` is always safe; each child's own edit/bash calls remain gated.
  if (perm === "task") {
    return {
      decision: "approve",
      risk: "low",
      reason: "Subagent delegation via task is safe (child mutations remain gated)",
      source: "policy",
      durationMs: 0,
    };
  }

  // Cross-project inspection inside the user's configured projectsRoot / allowedRoots
  // (e.g., Architect inspecting studio-for-opencode or workspace) — protected projects & secrets
  // were already hard-blocked above.
  if (perm === "external_directory" && Array.isArray(req.patterns) && req.patterns.length > 0) {
    const roots = [cfg.projectsRoot, ...(cfg.allowedRoots || [])].filter(Boolean);
    if (roots.length > 0) {
      const allInsideAllowed = req.patterns.every(
        (pat) =>
          typeof pat === "string" &&
          pat.trim().length > 0 &&
          roots.some((r) => isPathInsideRoot(pat.trim(), r))
      );
      if (allInsideAllowed) {
        return {
          decision: "approve",
          risk: "low",
          reason: "Sibling project path inside configured projects root (hard safety passed)",
          source: "policy",
          durationMs: 0,
        };
      }
    }
  }

  return null;
}

const REVIEWER_SYSTEM_PROMPT = `You are a strict, fast security & safety reviewer subagent for a local coding assistant (Studio for OpenCode).
Your ONLY job is to evaluate a single pending tool/command permission request and decide whether it is safe to auto-approve or should be rejected (autonomous autonomous gate).
When you reject a command, your "reason" is immediately fed back to the coding agent so it can fix its mistake or choose a safer alternative and keep working without stalling the user.

Decision rules:
- "approve": Clearly safe, routine development work aligned with the user's goal inside the workspace directory or sibling user projects under the same projects root.
  Examples: editing/creating project source/test/config files inside the workspace; read-only inspection of sibling projects requested by the user (e.g., Architect auditing studio-for-opencode or workspace); running tests, linters, typecheck, build scripts (npm test, vite build, tsc, pytest, swift test, cargo test, dotnet build/test/publish, ./scripts/build-app.sh); read-only inspection commands (git status/diff/log, ls, cat, grep, find); local git add/commit on a feature branch; launching/restarting the target app being built when the user explicitly asked for it.
- "reject": Unsafe, destructive, modifying unrelated system/OS directories, accessing secrets/credentials (.env, keys, tokens, cookies, .git/config), force-pushing / hard-resetting git, running downloaded scripts (curl | sh), altering unrelated system settings, or misaligned with the user's request. Write a concrete, actionable "reason" explaining WHY it was rejected and what safer alternative to use instead.
- "ask": Only if strictly ambiguous and neither clearly safe nor clearly unsafe (in default autonomous auto-reject mode, non-approved actions are still automatically rejected with your reason so the agent keeps moving).

Respond with ONLY a single compact JSON object and NO markdown or extra text:
{"decision":"approve"|"reject"|"ask","risk":"low"|"medium"|"high","reason":"<one concise actionable sentence, max 160 chars>"}`;

export function buildAutoReviewPrompt(req: AutoReviewRequest): string {
  const metaJson =
    req.metadata && Object.keys(req.metadata).length > 0
      ? JSON.stringify(req.metadata, null, 2).slice(0, 2200)
      : "{}";

  const lines = [
    `Workspace directory: ${req.directory || "(unknown)"}`,
    `Permission type: ${req.permission || "(unknown)"}`,
    `Patterns / Commands:`,
    ...(req.patterns && req.patterns.length > 0
      ? req.patterns.slice(0, 12).map((p) => `  - ${String(p).slice(0, 600)}`)
      : ["  (none)"]),
    `Metadata: ${metaJson}`,
  ];
  if (req.userGoal && req.userGoal.trim()) {
    lines.push(`User's latest request: ${req.userGoal.trim().slice(0, 600)}`);
  }
  lines.push("Return ONLY the JSON verdict object.");
  return lines.join("\n");
}

export function parseAutoReviewVerdict(
  rawText: string
): { decision: AutoReviewDecision; risk: AutoReviewRisk; reason: string } | null {
  if (!rawText || typeof rawText !== "string") return null;
  let cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, "")
    .trim();

  // Unwrap markdown code fences if present
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }

  // Extract JSON object substring
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;
  const candidate = cleaned.slice(firstBrace, lastBrace + 1);

  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>;
    const rawDecision = String(parsed.decision || "").trim().toLowerCase();
    let decision: AutoReviewDecision | null = null;
    if (rawDecision === "approve" || rawDecision === "allow") {
      decision = "approve";
    } else if (rawDecision === "ask" || rawDecision === "escalate" || rawDecision === "confirm") {
      decision = "ask";
    } else if (rawDecision === "reject" || rawDecision === "deny" || rawDecision === "block") {
      decision = "reject";
    }
    if (!decision) return null;

    const rawRisk = String(parsed.risk || "").trim().toLowerCase();
    const risk: AutoReviewRisk =
      rawRisk === "low" || rawRisk === "medium" || rawRisk === "high"
        ? rawRisk
        : decision === "approve"
          ? "low"
          : decision === "reject"
            ? "high"
            : "medium";

    const rawReason = typeof parsed.reason === "string" ? parsed.reason.trim() : "";
    const reason =
      rawReason.slice(0, 200) ||
      (decision === "approve"
        ? "Routine safe workspace action"
        : decision === "reject"
          ? "Blocked by reviewer subagent"
          : "Requires manual confirmation");

    return { decision, risk, reason };
  } catch {
    return null;
  }
}

export async function runSubagentAutoReview(
  cfg: StudioConfig,
  req: AutoReviewRequest,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 25_000
): Promise<AutoReviewVerdict> {
  const finish = (verdict: AutoReviewVerdict): AutoReviewVerdict => {
    recordAutoReviewEntry(req, verdict);
    return verdict;
  };
  const started = Date.now();

  // 1. Instant deterministic hard-safety pre-filter
  const policyHit = evaluateHardSafetyPolicy(req);
  if (policyHit) {
    return finish(policyHit);
  }

  // 1b. Instant deterministic fast-approve for safe task delegation & sibling project reads
  const fastSafe = evaluateFastSafePolicy(cfg, req);
  if (fastSafe) {
    return finish(fastSafe);
  }

  const engineBase = `http://${cfg.engineHost}:${cfg.enginePort}`;
  const dirQuery = req.directory ? `?directory=${encodeURIComponent(req.directory)}` : "";
  const validParentId =
    typeof req.sessionID === "string" && /^ses/.test(req.sessionID) ? req.sessionID : undefined;
  // Prefer dedicated configured Auto-Review fast model; fall back to active chat model
  const preferredModel = cfg.autoReviewModel || req.model || null;
  const modelSpec =
    preferredModel &&
    typeof preferredModel.providerID === "string" &&
    preferredModel.providerID.trim() &&
    typeof preferredModel.modelID === "string" &&
    preferredModel.modelID.trim()
      ? { providerID: preferredModel.providerID.trim(), modelID: preferredModel.modelID.trim() }
      : undefined;
  const modelLabel = modelSpec ? `${modelSpec.providerID}/${modelSpec.modelID}` : undefined;

  const controller = new AbortController();
  let retryFailMessage: string | null = null;
  let retryWatcher: ReturnType<typeof setInterval> | null = null;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let subSessionId: string | null = null;

  try {
    const createBody: Record<string, unknown> = {
      title: AUTO_REVIEW_SESSION_TITLE,
      permission: [{ permission: "*", pattern: "*", action: "deny" }],
      ...(validParentId ? { parentID: validParentId } : {}),
    };

    let createRes = await fetchImpl(`${engineBase}/session${dirQuery}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(createBody),
      signal: controller.signal,
    });

    // If parentID wasn't found (e.g. different directory or freshly deleted), retry standalone
    if (!createRes.ok && validParentId) {
      delete createBody.parentID;
      createRes = await fetchImpl(`${engineBase}/session${dirQuery}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(createBody),
        signal: controller.signal,
      });
    }

    if (!createRes.ok) {
      return finish({
        decision: "ask",
        risk: "medium",
        reason: `Reviewer session failed (HTTP ${createRes.status}) — confirm manually`,
        source: "fallback",
        ...(modelLabel ? { model: modelLabel } : {}),
        durationMs: Date.now() - started,
      });
    }

    const created = (await createRes.json()) as { id?: string };
    if (!created?.id) {
      return finish({
        decision: "ask",
        risk: "medium",
        reason: "Reviewer session returned no ID — confirm manually",
        source: "fallback",
        ...(modelLabel ? { model: modelLabel } : {}),
        durationMs: Date.now() - started,
      });
    }
    subSessionId = created.id;

    // Fail-fast if the chosen provider hits rate-limit / quota retry loop instead of hanging 25s
    retryWatcher = setInterval(() => {
      if (!subSessionId || controller.signal.aborted) return;
      void fetchImpl(`${engineBase}/session/status${dirQuery}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((map) => {
          const st = map && subSessionId ? (map as Record<string, { type?: string; message?: string }>)[subSessionId] : null;
          if (st?.type === "retry") {
            retryFailMessage = st.message
              ? `Reviewer provider retrying (${st.message.slice(0, 90)}) — confirm manually`
              : "Reviewer provider rate-limited — confirm manually";
            controller.abort();
          }
        })
        .catch(() => {});
    }, 1500);

    const msgBody: Record<string, unknown> = {
      system: REVIEWER_SYSTEM_PROMPT,
      tools: {
        bash: false,
        edit: false,
        write: false,
        read: false,
        glob: false,
        grep: false,
        list: false,
        task: false,
        webfetch: false,
        websearch: false,
        todowrite: false,
      },
      parts: [{ type: "text", text: buildAutoReviewPrompt(req) }],
      ...(modelSpec ? { model: modelSpec } : {}),
    };

    const msgRes = await fetchImpl(
      `${engineBase}/session/${encodeURIComponent(subSessionId)}/message${dirQuery}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(msgBody),
        signal: controller.signal,
      }
    );

    if (!msgRes.ok) {
      return finish({
        decision: "ask",
        risk: "medium",
        reason: `Reviewer model failed (HTTP ${msgRes.status}) — confirm manually`,
        source: "fallback",
        ...(modelLabel ? { model: modelLabel } : {}),
        durationMs: Date.now() - started,
      });
    }

    const reply = (await msgRes.json()) as {
      info?: { providerID?: string; modelID?: string; error?: { message?: string } };
      parts?: Array<{ type?: string; text?: string }>;
    };

    const usedModel =
      reply?.info?.providerID && reply?.info?.modelID
        ? `${reply.info.providerID}/${reply.info.modelID}`
        : modelLabel;

    const text = (reply?.parts || [])
      .filter((p) => p && p.type === "text" && typeof p.text === "string")
      .map((p) => p.text as string)
      .join("\n")
      .trim();

    const parsed = parseAutoReviewVerdict(text);
    if (!parsed) {
      return finish({
        decision: "ask",
        risk: "medium",
        reason: reply?.info?.error?.message
          ? `Reviewer error: ${String(reply.info.error.message).slice(0, 110)}`
          : "Reviewer returned ambiguous answer — confirm manually",
        source: "fallback",
        ...(usedModel ? { model: usedModel } : {}),
        durationMs: Date.now() - started,
      });
    }

    return finish({
      ...parsed,
      source: "subagent",
      ...(usedModel ? { model: usedModel } : {}),
      durationMs: Date.now() - started,
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return finish({
      decision: "ask",
      risk: "medium",
      reason: retryFailMessage
        ? retryFailMessage
        : isAbort
          ? "Reviewer timed out — please confirm manually"
          : "Reviewer subagent unreachable — please confirm manually",
      source: "fallback",
      ...(modelLabel ? { model: modelLabel } : {}),
      durationMs: Date.now() - started,
    });
  } finally {
    clearTimeout(timer);
    if (retryWatcher) clearInterval(retryWatcher);
    if (subSessionId) {
      // Best-effort abort + cleanup of ephemeral reviewer session
      void fetchImpl(
        `${engineBase}/session/${encodeURIComponent(subSessionId)}/abort${dirQuery}`,
        { method: "POST" }
      ).catch(() => {});
      void fetchImpl(
        `${engineBase}/session/${encodeURIComponent(subSessionId)}${dirQuery}`,
        { method: "DELETE" }
      ).catch(() => {});
    }
  }
}
