import type {
  OcAgent,
  OcMessageBundle,
  OcMessageInfo,
  OcPart,
  OcToolPart,
  SubagentLivePhase,
  SubagentLiveStats,
} from "./types";
import type { OcEventEnvelope } from "./sse";

export type TurnRenderUnit =
  | { kind: "part"; part: OcPart }
  | { kind: "subagent-group"; id: string; parts: OcToolPart[] };

export function isSubagentToolPart(part: OcPart): part is OcToolPart {
  return part.type === "tool" && part.tool === "task";
}

/**
 * Groups consecutive `task` tool calls in an assistant turn into a single
 * parallel swarm deck while preserving exact chronological order for reasoning,
 * regular tools, and text blocks.
 */
export function groupTurnParts(parts: OcPart[]): TurnRenderUnit[] {
  const units: TurnRenderUnit[] = [];
  let pendingTasks: OcToolPart[] = [];

  const flushTasks = () => {
    if (pendingTasks.length === 0) return;
    units.push({
      kind: "subagent-group",
      id: `subagents-${pendingTasks[0].id}`,
      parts: pendingTasks,
    });
    pendingTasks = [];
  };

  for (const part of parts) {
    if (isSubagentToolPart(part)) {
      pendingTasks.push(part);
    } else {
      flushTasks();
      units.push({ kind: "part", part });
    }
  }
  flushTasks();
  return units;
}

export interface ParsedTaskOutput {
  cleanMarkdown: string;
  previewLine: string;
  taskId: string | null;
  hitStepCap: boolean;
}

/**
 * Strips OpenCode's `<task id="..." state="...">` and `<task_result>...</task_result>`
 * XML wrappers so subagent summaries render as crisp Markdown + a 1-line preview.
 */
export function parseTaskOutput(raw?: string | null): ParsedTaskOutput {
  if (!raw || typeof raw !== "string") {
    return { cleanMarkdown: "", previewLine: "", taskId: null, hitStepCap: false };
  }
  const idMatch = raw.match(/<task\b[^>]*\bid="([^"]+)"/i);
  const taskId = idMatch ? idMatch[1] : null;

  let body = raw.trim();
  const resultMatch = body.match(/<task_result>\s*([\s\S]*?)\s*<\/task_result>/i);
  if (resultMatch) {
    body = resultMatch[1].trim();
  } else {
    body = body
      .replace(/^<task\b[^>]*>\s*/i, "")
      .replace(/\s*<\/task>$/i, "")
      .trim();
  }

  const hitStepCap = /maximum steps for this agent have been reached/i.test(body);

  // Extract a clean, laconic 1-line preview (skipping step-cap boilerplate & empty lines)
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => {
      if (!l) return false;
      if (/^maximum steps for this agent have been reached\.?$/i.test(l)) return false;
      if (/^[-*_]{3,}$/.test(l)) return false;
      return true;
    });

  let previewLine = lines[0] || "";
  if (previewLine) {
    previewLine = previewLine
      .replace(/^#+\s+/, "")
      .replace(/^[-*•]\s+/, "")
      .replace(/\*\*(.*?)\*\*/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\s{2,}/g, " ")
      .trim();
    if (previewLine.length > 140) {
      previewLine = previewLine.slice(0, 137) + "…";
    }
  }

  return {
    cleanMarkdown: body,
    previewLine,
    taskId,
    hitStepCap,
  };
}

export interface SubagentRoleVisual {
  id: string;
  label: string;
  icon: "search" | "globe" | "code" | "brain" | "shield" | "flask" | "zap" | "bot";
  badgeClass: string;
  dotClass: string;
  accentBorderClass: string;
}

export function getSubagentRoleVisual(rawType?: string): SubagentRoleVisual {
  const t = String(rawType || "general").trim().toLowerCase();
  if (t === "explore" || t === "explorer") {
    return {
      id: "explore",
      label: "Explore",
      icon: "search",
      badgeClass: "text-ink-2 border-line-medium",
      dotClass: "bg-ink-3",
      accentBorderClass: "border-line-medium",
    };
  }
  if (t === "researcher" || t === "research") {
    return {
      id: "researcher",
      label: "Research",
      icon: "globe",
      badgeClass: "text-ink-2 border-line-medium",
      dotClass: "bg-ink-3",
      accentBorderClass: "border-line-medium",
    };
  }
  if (t === "coder") {
    return {
      id: "coder",
      label: "Coder",
      icon: "code",
      badgeClass: "text-ink-2 border-line-medium",
      dotClass: "bg-ink-3",
      accentBorderClass: "border-line-medium",
    };
  }
  if (t === "senior-coder") {
    return {
      id: "senior-coder",
      label: "Senior Coder",
      icon: "code",
      badgeClass: "text-ink-2 border-line-medium",
      dotClass: "bg-ink-3",
      accentBorderClass: "border-line-medium",
    };
  }
  if (t === "architect") {
    return {
      id: "architect",
      label: "Architect",
      icon: "brain",
      badgeClass: "text-ink-2 border-line-medium",
      dotClass: "bg-ink-3",
      accentBorderClass: "border-line-medium",
    };
  }
  if (t === "reviewer") {
    return {
      id: "reviewer",
      label: "Reviewer",
      icon: "shield",
      badgeClass: "text-ink-2 border-line-medium",
      dotClass: "bg-ink-3",
      accentBorderClass: "border-line-medium",
    };
  }
  if (t === "tester") {
    return {
      id: "tester",
      label: "Tester",
      icon: "flask",
      badgeClass: "text-ink-2 border-line-medium",
      dotClass: "bg-ink-3",
      accentBorderClass: "border-line-medium",
    };
  }
  return {
    id: t || "general",
    label: t ? t.charAt(0).toUpperCase() + t.slice(1) : "Subagent",
    icon: "bot",
    badgeClass: "text-ink-2 border-line-medium",
    dotClass: "bg-ink-3",
    accentBorderClass: "border-line",
  };
}

export interface QuotaTierBadge {
  label: string;
  shortLabel: string;
  pillClass: string;
  dotClass: string;
}

export function getQuotaTierBadge(providerID?: string | null): QuotaTierBadge | null {
  const p = String(providerID || "").trim().toLowerCase();
  if (!p) return null;
  if (p === "nano-gpt") {
    return {
      label: "NanoGPT Pro",
      shortLabel: "NanoGPT",
      pillClass: "text-ink-2 border-line-medium",
      dotClass: "bg-zinc-400",
    };
  }
  if (p === "opencode-go") {
    return {
      label: "OpenCode Go",
      shortLabel: "Go",
      pillClass: "text-ink-2 border-line-medium",
      dotClass: "bg-zinc-400",
    };
  }
  if (p === "opencode") {
    return {
      label: "OpenCode Free",
      shortLabel: "Free",
      pillClass: "text-ink-2 border-line-medium",
      dotClass: "bg-ok",
    };
  }
  if (p === "lmstudio") {
    return {
      label: "Local GPU",
      shortLabel: "Local",
      pillClass: "text-ink-2 border-line-medium",
      dotClass: "bg-zinc-400",
    };
  }
  if (p === "openai") {
    return {
      label: "OpenAI Plus",
      shortLabel: "OpenAI",
      pillClass: "text-ink-2 border-line-medium",
      dotClass: "bg-warn",
    };
  }
  if (p === "google") {
    return {
      label: "Gemini API",
      shortLabel: "Gemini",
      pillClass: "text-ink-2 border-line-medium",
      dotClass: "bg-zinc-400",
    };
  }
  if (p === "venice") {
    return {
      label: "Venice",
      shortLabel: "Venice",
      pillClass: "text-ink-2 border-line-medium",
      dotClass: "bg-zinc-400",
    };
  }
  return {
    label: p,
    shortLabel: p,
    pillClass: "text-ink-2 border-line-medium",
    dotClass: "bg-zinc-400",
  };
}

export function formatShortModelName(modelID?: string | null): string {
  if (!modelID) return "";
  const seg = modelID.includes("/") ? modelID.split("/").pop() || modelID : modelID;
  return seg
    .replace(/^deepseek-v4-pro-\d+/i, "deepseek-v4-pro")
    .replace(/^deepseek-v4\.1-flash-\d+/i, "deepseek-v4.1-flash");
}

export function extractSubagentMeta(
  part: OcToolPart,
  live?: SubagentLiveStats,
  agents?: OcAgent[]
): {
  subagentType: string;
  description: string;
  prompt: string;
  childSessionId: string | null;
  providerID: string | null;
  modelID: string | null;
} {
  const input = (part.state.input || {}) as Record<string, unknown>;
  const subagentType =
    typeof input.subagent_type === "string" && input.subagent_type.trim()
      ? input.subagent_type.trim()
      : "general";
  const description =
    ("title" in part.state && typeof part.state.title === "string" && part.state.title.trim()) ||
    (typeof input.description === "string" && input.description.trim()) ||
    "Subagent task";
  const prompt = typeof input.prompt === "string" ? input.prompt : "";

  const stateMeta =
    "metadata" in part.state && part.state.metadata && typeof part.state.metadata === "object"
      ? (part.state.metadata as Record<string, unknown>)
      : {};
  const childSessionId =
    typeof stateMeta.sessionId === "string" && stateMeta.sessionId.trim()
      ? stateMeta.sessionId.trim()
      : null;

  const metaModel =
    stateMeta.model && typeof stateMeta.model === "object"
      ? (stateMeta.model as { providerID?: string; modelID?: string })
      : null;

  let providerID = metaModel?.providerID || live?.model?.providerID || null;
  let modelID = metaModel?.modelID || live?.model?.modelID || null;

  if (!modelID && agents && agents.length > 0) {
    const matched = agents.find((a) => a.name.toLowerCase() === subagentType.toLowerCase());
    if (matched?.model?.modelID) {
      providerID = matched.model.providerID || providerID;
      modelID = matched.model.modelID;
    }
  }

  return {
    subagentType,
    description,
    prompt,
    childSessionId,
    providerID,
    modelID,
  };
}

function summarizeChildToolInput(tool: string, input?: Record<string, unknown>): string {
  if (!input) return tool;
  if (typeof input.filePath === "string") {
    const segs = input.filePath.replace(/\\/g, "/").split("/");
    return segs.slice(-2).join("/");
  }
  if (typeof input.path === "string") {
    const segs = input.path.replace(/\\/g, "/").split("/");
    return segs.slice(-2).join("/");
  }
  if (typeof input.pattern === "string") return input.pattern.slice(0, 60);
  if (typeof input.command === "string") return input.command.slice(0, 70);
  if (typeof input.query === "string") return input.query.slice(0, 60);
  if (typeof input.url === "string") return input.url.slice(0, 60);
  return "";
}

const MAX_TRACKED_SUBAGENTS = 60;
const READ_ONLY_TOOLS = new Set(["read", "grep", "glob", "list", "webfetch", "websearch"]);
const WRITE_TOOLS = new Set(["edit", "write", "patch", "apply_patch", "multiedit"]);

function normalizeEpochMs(ts?: number): number | undefined {
  if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) return undefined;
  return ts > 1e12 ? ts : ts * 1000;
}

function extractCompactSnippet(text?: string, maxLen = 72): string {
  if (!text || typeof text !== "string") return "";
  const lines = text
    .split(/\r?\n/)
    .map((l) =>
      l
        .trim()
        .replace(/^#+\s*/, "")
        .replace(/^\*\*|\*\*$/g, "")
        .replace(/`/g, "")
        .trim()
    )
    .filter(Boolean);
  if (lines.length === 0) return "";
  const latest = lines[lines.length - 1];
  return latest.length > maxLen ? `${latest.slice(0, maxLen - 1)}…` : latest;
}

function createEmptySubagentStats(sid: string, now: number): SubagentLiveStats {
  return {
    sessionId: sid,
    toolIds: [],
    toolCount: 0,
    tokensByMsg: {},
    totalTokens: 0,
    lastUpdatedAt: now,
  };
}

export interface SubagentLiveActivityView {
  phase: SubagentLivePhase | "idle";
  label: string;
  streaming: boolean;
  tone: "blue" | "purple" | "emerald" | "amber" | "slate";
}

function formatShortElapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${m}m ${rem}s`;
}

/**
 * Formats the live, real-time phase of a running subagent so completed tools
 * (e.g. a 7ms `read`) never linger as if frozen while the model spends 30–140s
 * thinking or writing its response.
 */
export function formatSubagentLiveActivity(
  live: SubagentLiveStats | undefined,
  nowMs: number = Date.now()
): SubagentLiveActivityView {
  if (!live) {
    return {
      phase: "idle",
      label: "Starting subagent…",
      streaming: false,
      tone: "slate",
    };
  }

  const streaming = Boolean(live.lastDeltaAt && nowMs - live.lastDeltaAt <= 4500);
  const phase = live.phase;
  const phaseSec =
    live.phaseStartedAt && nowMs >= live.phaseStartedAt
      ? Math.floor((nowMs - live.phaseStartedAt) / 1000)
      : 0;
  const elapsedSuffix = phaseSec >= 2 ? ` · ${formatShortElapsed(nowMs - (live.phaseStartedAt || nowMs))}` : "";

  // 1) Actively running tool (real execution in progress)
  if (
    phase === "tool" ||
    (!phase && live.activeTool && live.activeTool.status === "running")
  ) {
    const t = live.activeTool;
    const toolElapsed =
      t?.startedAt && nowMs >= t.startedAt && nowMs - t.startedAt >= 2000
        ? ` · ${formatShortElapsed(nowMs - t.startedAt)}`
        : "";
    const label = t
      ? `${t.name}${t.summary ? ` ${t.summary}` : ""}${toolElapsed}`
      : `Running tool${elapsedSuffix}`;
    return { phase: "tool", label, streaming, tone: "blue" };
  }

  // 2) Preparing tool call arguments (model streaming JSON / patch payload)
  if (
    phase === "preparing-tool" ||
    (!phase && live.activeTool && live.activeTool.status === "pending")
  ) {
    const t = live.activeTool;
    const target = t ? `${t.name}${t.summary ? ` ${t.summary}` : ""}` : "tool call";
    return {
      phase: "preparing-tool",
      label: `Preparing ${target}${elapsedSuffix}`,
      streaming: true,
      tone: "blue",
    };
  }

  // 3) Model reasoning / thinking
  if (phase === "thinking") {
    const snippet = live.phaseDetail ? ` — ${live.phaseDetail}` : "";
    const tokEst =
      live.streamChars && live.streamChars >= 40
        ? ` · ~${Math.round(live.streamChars / 4)} tok`
        : "";
    return {
      phase: "thinking",
      label: `Thinking${elapsedSuffix}${tokEst}${snippet}`,
      streaming,
      tone: "purple",
    };
  }

  // 4) Model writing final text / summary
  if (phase === "writing") {
    const snippet = live.phaseDetail ? ` — ${live.phaseDetail}` : "";
    return {
      phase: "writing",
      label: `Writing response${elapsedSuffix}${snippet}`,
      streaming,
      tone: "emerald",
    };
  }

  // 5) Waiting on provider TTFT between steps (e.g. right after a fast 8ms `read` completed)
  if (phase === "waiting" || (live.activeTool && live.activeTool.status !== "running")) {
    const afterDetail =
      live.phaseDetail ||
      (live.activeTool
        ? `after ${live.activeTool.name}${live.activeTool.summary ? ` ${live.activeTool.summary}` : ""}`
        : "");
    return {
      phase: "waiting",
      label: `Waiting for model${elapsedSuffix}${afterDetail ? ` (${afterDetail})` : ""}`,
      streaming,
      tone: phaseSec >= 20 ? "amber" : "slate",
    };
  }

  return {
    phase: "idle",
    label: "Working in parallel…",
    streaming,
    tone: "slate",
  };
}

/**
 * Pure SSE reducer tracking live progress of child subagent sessions
 * (real-time phase: tool / preparing-tool / thinking / writing / waiting,
 * tool count, read/write balance, latest active tool + start time, model,
 * stream heartbeat, and cumulative token usage) with zero extra network calls.
 */
export function applySubagentLiveEvent(
  prev: Record<string, SubagentLiveStats>,
  evt: OcEventEnvelope,
  activeSessionId: string | null
): Record<string, SubagentLiveStats> {
  const props = evt.properties || {};

  if (evt.type === "message.part.delta") {
    const sid = typeof props.sessionID === "string" ? props.sessionID : "";
    if (!sid || sid === activeSessionId) return prev;
    const now = Date.now();
    const existing = prev[sid] || createEmptySubagentStats(sid, now);
    const deltaText = typeof props.delta === "string" ? props.delta : "";
    const partId = typeof props.partID === "string" ? props.partID : undefined;
    const field = typeof props.field === "string" ? props.field : "";

    let nextPhase = existing.phase;
    let nextPhaseStartedAt = existing.phaseStartedAt;
    let nextStreamChars = existing.streamChars || 0;

    if (!nextPhase || nextPhase === "waiting") {
      nextPhase = field.toLowerCase().includes("reason") ? "thinking" : "writing";
      nextPhaseStartedAt = now;
      nextStreamChars = 0;
    }

    if (deltaText) {
      nextStreamChars += deltaText.length;
    }

    return pruneSubagentMap({
      ...prev,
      [sid]: {
        ...existing,
        phase: nextPhase,
        phaseStartedAt: nextPhaseStartedAt || now,
        activePartId: partId || existing.activePartId,
        streamChars: nextStreamChars,
        lastDeltaAt: now,
        lastUpdatedAt: now,
      },
    });
  }

  if (evt.type === "message.updated") {
    const info = props.info as OcMessageInfo | undefined;
    if (!info?.id || !info.sessionID || info.sessionID === activeSessionId) return prev;
    if (info.role !== "assistant") return prev;

    const now = Date.now();
    const sid = info.sessionID;
    const existing = prev[sid] || createEmptySubagentStats(sid, now);

    const nextTokensByMsg = { ...existing.tokensByMsg };
    if (info.tokens) {
      const input = Number(info.tokens.input || 0);
      const output = Number(info.tokens.output || 0);
      const reasoning = Number(info.tokens.reasoning || 0);
      const cacheRead = Number(info.tokens.cache?.read || 0);
      nextTokensByMsg[info.id] = { input, output, reasoning, cacheRead };
    }
    let totalTokens = 0;
    for (const t of Object.values(nextTokensByMsg)) {
      totalTokens += t.input + t.output + t.reasoning + t.cacheRead;
    }

    const nextModel =
      info.providerID && info.modelID
        ? { providerID: info.providerID, modelID: info.modelID }
        : existing.model;

    const next: Record<string, SubagentLiveStats> = {
      ...prev,
      [sid]: {
        ...existing,
        model: nextModel,
        tokensByMsg: nextTokensByMsg,
        totalTokens,
        lastUpdatedAt: now,
      },
    };
    return pruneSubagentMap(next);
  }

  if (evt.type === "message.part.updated") {
    const part = props.part as OcPart | undefined;
    if (!part?.sessionID || part.sessionID === activeSessionId) return prev;

    const now = Date.now();
    const sid = part.sessionID;
    const existing = prev[sid] || createEmptySubagentStats(sid, now);

    if (part.type === "reasoning") {
      const finished = Boolean(part.time?.end);
      const startMs = normalizeEpochMs(part.time?.start);
      const samePart = existing.activePartId === part.id && existing.phase === "thinking";
      const snippet = extractCompactSnippet(part.text);
      const next: Record<string, SubagentLiveStats> = {
        ...prev,
        [sid]: {
          ...existing,
          phase: finished ? "waiting" : "thinking",
          phaseStartedAt: finished
            ? now
            : samePart
              ? existing.phaseStartedAt || startMs || now
              : startMs || now,
          phaseDetail: finished ? "after thinking" : snippet || existing.phaseDetail,
          activePartId: part.id,
          streamChars: samePart
            ? Math.max(existing.streamChars || 0, part.text?.length || 0)
            : part.text?.length || 0,
          lastDeltaAt: finished ? existing.lastDeltaAt : now,
          lastUpdatedAt: now,
        },
      };
      return pruneSubagentMap(next);
    }

    if (part.type === "text") {
      const partTime = (part as { time?: { start?: number; end?: number } }).time;
      const finished = Boolean(partTime?.end);
      const startMs = normalizeEpochMs(partTime?.start);
      const samePart = existing.activePartId === part.id && existing.phase === "writing";
      const snippet = extractCompactSnippet(part.text);
      const next: Record<string, SubagentLiveStats> = {
        ...prev,
        [sid]: {
          ...existing,
          phase: finished ? "waiting" : "writing",
          phaseStartedAt: finished
            ? now
            : samePart
              ? existing.phaseStartedAt || startMs || now
              : startMs || now,
          phaseDetail: finished ? "" : snippet || existing.phaseDetail,
          activePartId: part.id,
          streamChars: samePart
            ? Math.max(existing.streamChars || 0, part.text?.length || 0)
            : part.text?.length || 0,
          lastDeltaAt: finished ? existing.lastDeltaAt : now,
          lastUpdatedAt: now,
        },
      };
      return pruneSubagentMap(next);
    }

    if (part.type === "step-start") {
      const next: Record<string, SubagentLiveStats> = {
        ...prev,
        [sid]: {
          ...existing,
          phase: "waiting",
          phaseStartedAt: now,
          phaseDetail: existing.activeTool
            ? `after ${existing.activeTool.name}${existing.activeTool.summary ? ` ${existing.activeTool.summary}` : ""}`
            : "",
          streamChars: 0,
          lastUpdatedAt: now,
        },
      };
      return pruneSubagentMap(next);
    }

    if (part.type !== "tool") return prev;

    const hasToolId = existing.toolIds.includes(part.id);
    const nextToolIds = hasToolId ? existing.toolIds : [...existing.toolIds, part.id];
    const summary = summarizeChildToolInput(part.tool, part.state.input);
    const lowerTool = String(part.tool || "").toLowerCase();
    const readDelta = !hasToolId && READ_ONLY_TOOLS.has(lowerTool) ? 1 : 0;
    const writeDelta = !hasToolId && WRITE_TOOLS.has(lowerTool) ? 1 : 0;

    const rawToolStart =
      "time" in part.state ? normalizeEpochMs(part.state.time?.start) : undefined;
    const activeToolStartedAt =
      existing.activeTool?.id === part.id && existing.activeTool.startedAt
        ? existing.activeTool.startedAt
        : rawToolStart || now;

    const status = part.state.status;
    let nextPhase: SubagentLivePhase;
    let nextPhaseStartedAt: number;
    let nextPhaseDetail: string;

    if (status === "running") {
      nextPhase = "tool";
      nextPhaseStartedAt = activeToolStartedAt;
      nextPhaseDetail = summary;
    } else if (status === "pending") {
      nextPhase = "preparing-tool";
      nextPhaseStartedAt =
        existing.activePartId === part.id && existing.phase === "preparing-tool"
          ? existing.phaseStartedAt || now
          : now;
      nextPhaseDetail = summary;
    } else {
      // Tool completed or errored — immediately stop displaying it as an active hanging tool!
      nextPhase = "waiting";
      nextPhaseStartedAt = now;
      nextPhaseDetail = `after ${part.tool}${summary ? ` ${summary}` : ""}`;
    }

    const next: Record<string, SubagentLiveStats> = {
      ...prev,
      [sid]: {
        ...existing,
        toolIds: nextToolIds,
        toolCount: nextToolIds.length,
        readToolCount: (existing.readToolCount || 0) + readDelta,
        writeToolCount: (existing.writeToolCount || 0) + writeDelta,
        activeTool: {
          id: part.id,
          name: part.tool,
          summary,
          status,
          startedAt: activeToolStartedAt,
        },
        phase: nextPhase,
        phaseStartedAt: nextPhaseStartedAt,
        phaseDetail: nextPhaseDetail,
        activePartId: part.id,
        streamChars: status === "pending" ? existing.streamChars || 0 : 0,
        lastUpdatedAt: now,
      },
    };
    return pruneSubagentMap(next);
  }

  return prev;
}

function pruneSubagentMap(
  map: Record<string, SubagentLiveStats>
): Record<string, SubagentLiveStats> {
  const keys = Object.keys(map);
  if (keys.length <= MAX_TRACKED_SUBAGENTS) return map;
  keys.sort((a, b) => map[b].lastUpdatedAt - map[a].lastUpdatedAt);
  const out: Record<string, SubagentLiveStats> = {};
  for (const k of keys.slice(0, MAX_TRACKED_SUBAGENTS)) {
    out[k] = map[k];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Background subagents (OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS=true)
//
// `task({ background: true })` completes its tool part immediately with a
// `<task id="ses_…" state="running">` stub. When the child session finishes,
// the engine injects a *synthetic user message* into the parent session:
//   <task id="ses_…" state="completed|error"><summary>…</summary>
//   <task_result|task_error>…</task_result|task_error></task>
// and wakes the orchestrator. The helpers below re-associate that notice with
// the original task card so the UI keeps showing it as running until done.
// ---------------------------------------------------------------------------

export interface BackgroundTaskNotice {
  taskId: string;
  state: "completed" | "error" | "running";
  summary: string;
  body: string;
  /** Raw XML text as injected by the engine (parseTaskOutput-compatible). */
  raw: string;
  /** Epoch ms when the notice message was created (if known). */
  at?: number;
}

/** Hard ceiling so a lost notice (engine restart) can't spin a card forever. */
export const BACKGROUND_TASK_STALE_MS = 6 * 60 * 60 * 1000;

export function isBackgroundTaskPart(part: OcToolPart): boolean {
  if (part.tool !== "task") return false;
  const meta =
    "metadata" in part.state && part.state.metadata && typeof part.state.metadata === "object"
      ? (part.state.metadata as Record<string, unknown>)
      : null;
  if (meta?.background === true) return true;
  const input = (part.state.input || {}) as Record<string, unknown>;
  return input.background === true;
}

/** Parses an engine-injected background task notice; returns null for normal text. */
export function parseBackgroundTaskNotice(text?: string | null): BackgroundTaskNotice | null {
  if (!text || typeof text !== "string") return null;
  const trimmed = text.trim();
  const head = trimmed.match(/^<task\b[^>]*\bid="([^"]+)"[^>]*\bstate="([a-z]+)"[^>]*>/i);
  if (!head || !/<\/task>\s*$/i.test(trimmed)) return null;
  const state = head[2].toLowerCase();
  if (state !== "completed" && state !== "error" && state !== "running") return null;
  const summaryMatch = trimmed.match(/<summary>([\s\S]*?)<\/summary>/i);
  const bodyMatch = trimmed.match(/<task_(?:result|error)>\s*([\s\S]*?)\s*<\/task_(?:result|error)>/i);
  return {
    taskId: head[1],
    state,
    summary: summaryMatch ? summaryMatch[1].trim() : "",
    body: bodyMatch ? bodyMatch[1].trim() : "",
    raw: trimmed,
  };
}

/** True when a user message consists solely of engine-injected background notices. */
export function getBackgroundNoticesFromBundle(bundle: OcMessageBundle): BackgroundTaskNotice[] | null {
  if (bundle.info.role !== "user") return null;
  const textParts = bundle.parts.filter((p) => p.type === "text") as Array<
    Extract<OcPart, { type: "text" }>
  >;
  if (textParts.length === 0) return null;
  const notices: BackgroundTaskNotice[] = [];
  for (const p of textParts) {
    if (!p.synthetic) return null;
    const notice = parseBackgroundTaskNotice(p.text);
    if (!notice) return null;
    notices.push({ ...notice, at: bundle.info.time?.created });
  }
  return notices;
}

/** A late Studio cancellation must not overwrite an already delivered report. */
export function collectBackgroundTaskResults(
  messages: OcMessageBundle[]
): Record<string, BackgroundTaskNotice> {
  const out: Record<string, BackgroundTaskNotice> = {};
  for (const bundle of messages) {
    const notices = getBackgroundNoticesFromBundle(bundle);
    if (!notices) continue;
    for (const n of notices) {
      if (n.state === "running" || out[n.taskId]?.state === "completed") continue;
      out[n.taskId] = n;
    }
  }
  return out;
}

/** Recover missing or truncated notices without replacing newer streamed messages. */
export function mergeBackgroundNotices(
  current: OcMessageBundle[],
  history: OcMessageBundle[],
  parentId: string,
  childIds: ReadonlySet<string>
): OcMessageBundle[] {
  const known = collectBackgroundTaskResults(current);
  let next = current;
  for (const bundle of history) {
    if (bundle.info.sessionID !== parentId) continue;
    const notices = getBackgroundNoticesFromBundle(bundle);
    if (!notices) continue;
    const missing = notices.some((n) => {
      if (!childIds.has(n.taskId) || n.state === "running") return false;
      const previous = known[n.taskId];
      return !previous || (n.state === "completed" && previous.state !== "completed");
    });
    if (!missing) continue;
    if (next === current) next = current.slice();
    const index = next.findIndex((m) => m.info.id === bundle.info.id);
    if (index >= 0) next[index] = bundle;
    else {
      const after = next.findIndex((m) => m.info.time.created > bundle.info.time.created);
      next.splice(after < 0 ? next.length : after, 0, bundle);
    }
    for (const n of notices) {
      if (n.state !== "running" && known[n.taskId]?.state !== "completed") known[n.taskId] = n;
    }
  }
  return next;
}

/**
 * Rewrites background `task` parts so the swarm deck renders their *real*
 * lifecycle: `running` until the engine's completion notice arrives, then
 * `completed`/`error` with the notice body as output.
 */
export function resolveBackgroundTaskParts(
  parts: OcToolPart[],
  results: Record<string, BackgroundTaskNotice> = {},
  now: number = Date.now()
): { parts: OcToolPart[]; backgroundRunning: number } {
  let backgroundRunning = 0;
  const resolved = parts.map((part) => {
    if (!isBackgroundTaskPart(part)) return part;
    const st = part.state;
    if (st.status === "pending" || st.status === "error") return part;
    const meta = (("metadata" in st && st.metadata) || {}) as Record<string, unknown>;
    const childId =
      (typeof meta.sessionId === "string" && meta.sessionId) ||
      (typeof meta.jobId === "string" && meta.jobId) ||
      (st.status === "completed" ? parseTaskOutput(st.output).taskId : null);
    const start = "time" in st && st.time?.start ? st.time.start : now;
    const notice = childId ? results[childId] : undefined;

    if (notice) {
      const end = notice.at && notice.at >= start ? notice.at : start;
      if (notice.state === "error") {
        return {
          ...part,
          state: {
            status: "error",
            input: st.input,
            error: notice.body || notice.summary || "Background task failed",
            metadata: meta,
            time: { start, end },
          },
        } as OcToolPart;
      }
      return {
        ...part,
        state: {
          status: "completed",
          input: st.input,
          output: notice.raw,
          title: "title" in st ? st.title : undefined,
          metadata: meta,
          time: { start, end },
        },
      } as OcToolPart;
    }

    const startMs = start > 1e12 ? start : start * 1000;
    if (now - startMs > BACKGROUND_TASK_STALE_MS) return part;
    backgroundRunning += 1;
    return {
      ...part,
      state: {
        status: "running",
        input: st.input,
        title: "title" in st ? st.title : undefined,
        metadata: meta,
        time: { start },
      },
    } as OcToolPart;
  });
  return { parts: resolved, backgroundRunning };
}

export interface RunningBackgroundTask {
  /** Resolved (status: "running") part, renderable by SubagentSwarmCard. */
  part: OcToolPart;
  partId: string;
  description: string;
  subagentType: string;
  childSessionId: string | null;
  startMs: number;
}

/**
 * All background subagents of this session that are still running (no
 * completion notice yet). Drives the sticky "working in background" banner,
 * because the parent session itself is idle while they run.
 */
export function collectRunningBackgroundTasks(
  messages: OcMessageBundle[],
  results: Record<string, BackgroundTaskNotice> = collectBackgroundTaskResults(messages),
  now: number = Date.now()
): RunningBackgroundTask[] {
  const out: RunningBackgroundTask[] = [];
  for (const bundle of messages) {
    if (bundle.info.role !== "assistant") continue;
    const taskParts = bundle.parts.filter(
      (p): p is OcToolPart => isSubagentToolPart(p) && isBackgroundTaskPart(p)
    );
    if (taskParts.length === 0) continue;
    const { parts } = resolveBackgroundTaskParts(taskParts, results, now);
    for (const part of parts) {
      if (part.state.status !== "running") continue;
      const meta = extractSubagentMeta(part);
      const start = part.state.time?.start || now;
      out.push({
        part,
        partId: part.id,
        description: meta.description,
        subagentType: meta.subagentType,
        childSessionId: meta.childSessionId,
        startMs: start > 1e12 ? start : start * 1000,
      });
    }
  }
  return out;
}

export interface BackgroundCancelNotice {
  parentSessionId: string;
  agent?: string;
  model?: { providerID: string; modelID: string };
  variant?: string;
  text: string;
}

/** A Stop click or watchdog can race a result missing from the local SSE stream. */
export async function confirmBackgroundCancel(
  notice: BackgroundCancelNotice,
  childId: string,
  loadParent: (id: string) => Promise<OcMessageBundle[]>
): Promise<boolean> {
  const history = await loadParent(notice.parentSessionId);
  return !collectBackgroundTaskResults(history)[childId];
}

/**
 * OpenCode 1.19.6 injects a completion notice for background tasks only on
 * `completed`/`error` — a *cancelled* child (Stop button, Watchdog) is silently
 * dropped, so the orchestrator waits forever and the card keeps spinning.
 * Builds an engine-format `<task state="error">` notice for the parent session
 * (null when the child is not an unfinished background task of this session).
 */
export function buildBackgroundCancelNotice(
  messages: OcMessageBundle[],
  childSessionId: string,
  reason?: string
): BackgroundCancelNotice | null {
  const results = collectBackgroundTaskResults(messages);
  if (results[childSessionId]) return null;
  let found: { part: OcToolPart; bundle: OcMessageBundle } | null = null;
  for (const bundle of messages) {
    if (bundle.info.role !== "assistant") continue;
    for (const p of bundle.parts) {
      if (!isSubagentToolPart(p) || !isBackgroundTaskPart(p)) continue;
      if (extractSubagentMeta(p).childSessionId === childSessionId) found = { part: p, bundle };
    }
  }
  if (!found) return null;
  const lastAssistant = [...messages].reverse().find((m) => m.info.role === "assistant");
  const info = lastAssistant?.info ?? found.bundle.info;
  const description = extractSubagentMeta(found.part).description;
  const why = reason ? `Stopped by Studio Watchdog: ${reason}` : "Stopped by the user from Studio (Stop button)";
  const text = [
    `<task id="${childSessionId}" state="error">`,
    `<summary>Background task cancelled: ${description}</summary>`,
    `<task_error>`,
    `${why}. The subagent did NOT finish; its partial file edits may exist on disk. ` +
      `Inspect its scope, then re-dispatch a narrowed brief in background (or skip it) — do not wait for it.`,
    `</task_error>`,
    `</task>`,
  ].join("\n");
  const model =
    info.model ??
    (info.providerID && info.modelID ? { providerID: info.providerID, modelID: info.modelID } : undefined);
  return {
    parentSessionId: found.bundle.info.sessionID,
    agent: info.agent,
    model,
    variant: info.variant,
    text,
  };
}

/**
 * Child (subagent) session ids spawned from this session's `task` calls, with
 * their card description. Permission/question requests from these sessions must
 * be surfaced in the parent chat — otherwise a subagent silently blocks on `ask`.
 */
export function collectChildSessionLabels(messages: OcMessageBundle[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const bundle of messages) {
    if (bundle.info.role !== "assistant") continue;
    for (const p of bundle.parts) {
      if (!isSubagentToolPart(p)) continue;
      const meta = extractSubagentMeta(p);
      if (meta.childSessionId) out[meta.childSessionId] = `${meta.subagentType}: ${meta.description}`;
    }
  }
  return out;
}
