import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN_ID = "studio-for-opencode.harness-hooks";
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STUDIO_ROOT = path.resolve(__dirname, "..");
const GLOBAL_HOOKS_PATH = path.join(STUDIO_ROOT, "state", "hooks.json");
const HOOK_LOG_PATH = path.join(STUDIO_ROOT, "state", "hooks-log.json");

const EDIT_TOOLS = new Set(["edit", "write", "patch", "apply_patch", "multiedit"]);
const READ_OR_EDIT_TOOLS = new Set(["read", "edit", "write", "patch", "apply_patch", "multiedit"]);
const DIRECT_WORK_TOOLS = new Set([
  "read",
  "grep",
  "glob",
  "list",
  "bash",
  "ctx_execute",
  "ctx_batch_execute",
  "ctx_search",
  "edit",
  "write",
  "patch",
  "apply_patch",
  "multiedit",
]);
const NUDGE_THRESHOLDS = new Set([6, 14]);

// Track path-scoped rules already injected in this engine process per project+file
const injectedRulesCache = new Set();

// Track child subagent session IDs and primary session direct-work streaks (for Build-mode delegation nudge)
const childSessionIds = new Set();
const sessionDelegationState = new Map();

function rememberChildSession(sid) {
  if (!sid || typeof sid !== "string") return;
  childSessionIds.add(sid);
  if (childSessionIds.size > 300) {
    const oldest = childSessionIds.values().next().value;
    if (oldest) childSessionIds.delete(oldest);
  }
}

function getOrCreateDelegationState(sessionId) {
  let st = sessionDelegationState.get(sessionId);
  if (!st) {
    st = {
      directSinceTask: 0,
      tasksInFlight: 0,
      maxConcurrentInBatch: 0,
      sequentialSoloTaskStreak: 0,
    };
    sessionDelegationState.set(sessionId, st);
    if (sessionDelegationState.size > 120) {
      const oldest = sessionDelegationState.keys().next().value;
      if (oldest) sessionDelegationState.delete(oldest);
    }
  }
  return st;
}

const BLOCKING_TASK_SLOW_MS = 90_000;
const blockingTaskStarts = new Map();

function blockingTaskKey(input) {
  return String(input?.callID || input?.callId || `${input?.sessionID || ""}:task`);
}

/** Remembers when a BLOCKING task started (background tasks return instantly). */
function noteBlockingTaskStart(input, background, now = Date.now()) {
  if (background || !input?.sessionID || childSessionIds.has(input.sessionID)) return;
  blockingTaskStarts.set(blockingTaskKey(input), now);
  if (blockingTaskStarts.size > 200) {
    const oldest = blockingTaskStarts.keys().next().value;
    if (oldest) blockingTaskStarts.delete(oldest);
  }
}

/** Feedback note when a blocking task froze the conductor for too long. */
function slowBlockingTaskNote(input, background, now = Date.now()) {
  const key = blockingTaskKey(input);
  const startedAt = blockingTaskStarts.get(key);
  blockingTaskStarts.delete(key);
  if (background || !startedAt) return null;
  const secs = Math.round((now - startedAt) / 1000);
  if (now - startedAt < BLOCKING_TASK_SLOW_MS) return null;
  return (
    `\n[Studio Pipeline] That BLOCKING task froze you for ${secs}s with no other dispatches possible. ` +
    `Next time pass \`background: true\` for anything that can exceed ~60s (commit/push/CI watch/audits/builds/verification), ` +
    `and chain strictly sequential steps into ONE background brief.`
  );
}

function isBackgroundTaskArgs(args) {
  return !!args && typeof args === "object" && args.background === true;
}

function recordTaskStart(sessionId, background = false) {
  if (!sessionId || typeof sessionId !== "string" || childSessionIds.has(sessionId)) return;
  const st = getOrCreateDelegationState(sessionId);
  st.directSinceTask = 0;
  // Background tasks return immediately and never block the conductor,
  // so they are not part of a blocking "batch".
  if (background) {
    st.sequentialSoloTaskStreak = 0;
    return;
  }
  st.tasksInFlight += 1;
  if (st.tasksInFlight > st.maxConcurrentInBatch) {
    st.maxConcurrentInBatch = st.tasksInFlight;
  }
}

function recordSessionToolActivity(sessionId, toolName, childSessionIdFromMeta, background = false) {
  if (childSessionIdFromMeta) {
    rememberChildSession(childSessionIdFromMeta);
  }
  if (!sessionId || typeof sessionId !== "string") return null;
  if (childSessionIds.has(sessionId)) return null;

  const lower = String(toolName || "").toLowerCase();
  const st = getOrCreateDelegationState(sessionId);

  if (lower === "task") {
    st.directSinceTask = 0;
    if (background) {
      st.sequentialSoloTaskStreak = 0;
      return (
        `\n[Studio Pipeline] Background worker launched — it runs while you continue. ` +
        `Dispatch every other independent slice NOW (keep 3-5 workers in flight). Do NOT sleep, poll, or re-check it: ` +
        `a <task state="completed"> notice will wake you; then immediately start whatever it unblocks.`
      );
    }
    const wasParallel = st.maxConcurrentInBatch >= 2;
    st.tasksInFlight = Math.max(0, st.tasksInFlight - 1);
    if (st.tasksInFlight === 0) {
      st.maxConcurrentInBatch = 0;
      if (wasParallel) {
        st.sequentialSoloTaskStreak = 0;
        return null;
      }
      st.sequentialSoloTaskStreak += 1;
      if (st.sequentialSoloTaskStreak >= 2 && st.sequentialSoloTaskStreak % 2 === 0) {
        return (
          `\n[Studio Parallel Fan-Out Reminder] You ran ${st.sequentialSoloTaskStreak} solo subagents sequentially (1 at a time). ` +
          `Each blocking \`task\` freezes you until it returns. Whenever >=2 independent files, UI sections, or checks remain, split them into disjoint slices and emit 2-4 \`task\` calls in the SAME assistant turn ` +
          `(e.g., coder #1 + coder #2 + coder #3, or tester + reviewer together); for long-running work (builds, packaging, broad scans, big edits) ` +
          `pass \`background: true\` so you can keep dispatching instead of waiting.`
        );
      }
    }
    return null;
  }

  if (!DIRECT_WORK_TOOLS.has(lower)) return null;

  const nextCount = st.directSinceTask + 1;
  st.directSinceTask = nextCount;

  if (NUDGE_THRESHOLDS.has(nextCount)) {
    return (
      `\n[Studio Orchestrator Nudge] You have executed ${nextCount} direct read/search/shell/edit calls in the main session without spawning subagents. ` +
      `Your subagents run on OpenCode Go (5 independent pools, 5x-50x cache discount). ` +
      `Delegate parallel work NOW via the \`task\` tool (\`explore\` for codebase mapping, \`coder\`/\`local-coder\` for disjoint file edits, \`tester\` for builds/tests, \`reviewer\`/\`architect\` for audits) instead of grinding in the main context.`
    );
  }
  return null;
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function appendLog(entry) {
  try {
    fs.mkdirSync(path.dirname(HOOK_LOG_PATH), { recursive: true });
    const prev = readJsonSafe(HOOK_LOG_PATH, []);
    const arr = Array.isArray(prev) ? prev : [];
    const next = [
      {
        id: `hlog_${crypto.randomBytes(4).toString("hex")}`,
        timestamp: new Date().toISOString(),
        ...entry,
      },
      ...arr,
    ].slice(0, 80);
    fs.writeFileSync(HOOK_LOG_PATH, JSON.stringify(next, null, 2) + "\n", "utf8");
  } catch {
    // non-fatal
  }
}

function globToRegExp(glob) {
  const norm = String(glob || "").trim().replace(/\\/g, "/");
  let out = "^";
  for (let i = 0; i < norm.length; i++) {
    const ch = norm[i];
    if (ch === "*") {
      if (norm[i + 1] === "*") {
        out += ".*";
        i++;
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      out += "\\" + ch;
    } else {
      out += ch;
    }
  }
  out += "$";
  return new RegExp(out, "i");
}

function matchPattern(pattern, candidate) {
  const p = String(pattern || "").trim();
  const c = String(candidate || "").trim();
  if (!p || p === "*") return true;
  const escaped = p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`, "i").test(c);
}

function matchTool(matcher, toolName) {
  const m = String(matcher || "*").trim();
  if (!m || m === "*") return true;
  try {
    return new RegExp(`^(?:${m})$`, "i").test(String(toolName || ""));
  } catch {
    return m.toLowerCase() === String(toolName || "").toLowerCase();
  }
}

function extractFilePath(args) {
  if (!args || typeof args !== "object") return "";
  return String(args.filePath || args.file_path || args.path || "").trim();
}

function findProjectRoot(startPath) {
  let cur = startPath ? path.resolve(startPath) : process.cwd();
  try {
    if (fs.existsSync(cur) && fs.statSync(cur).isFile()) {
      cur = path.dirname(cur);
    }
  } catch {
    cur = path.dirname(cur);
  }
  let dir = cur;
  for (let i = 0; i < 8; i++) {
    if (
      fs.existsSync(path.join(dir, ".opencode")) ||
      fs.existsSync(path.join(dir, ".git"))
    ) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return cur;
}

function loadHooksConfig(projectRoot) {
  const globalCfg = readJsonSafe(GLOBAL_HOOKS_PATH, {
    presets: { autoTypecheck: true, autoFormat: false, verifyBeforeDone: false },
    customHooks: [],
  });
  if (projectRoot) {
    const projFile = path.join(projectRoot, ".opencode", "hooks.json");
    if (fs.existsSync(projFile)) {
      return readJsonSafe(projFile, globalCfg);
    }
  }
  return globalCfg;
}

function runShellHook(command, cwd, envExtra, timeoutMs = 15000) {
  const isWin = process.platform === "win32";
  const shell = isWin ? "cmd.exe" : "/bin/zsh";
  const args = isWin ? ["/c", command] : ["-lc", command];
  const started = Date.now();
  try {
    const out = execFileSync(shell, args, {
      cwd,
      timeout: timeoutMs,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: {
        ...process.env,
        PATH: isWin ? process.env.PATH : `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ""}`,
        ...envExtra,
      },
    });
    return { ok: true, exitCode: 0, durationMs: Date.now() - started, output: String(out || "").trim() };
  } catch (err) {
    const out = `${err?.stdout || ""}${err?.stderr ? `\n${err.stderr}` : "" || err?.message || ""}`.trim();
    return {
      ok: false,
      exitCode: typeof err?.status === "number" ? err.status : 1,
      durationMs: Date.now() - started,
      output: out,
    };
  }
}

function findNearestFile(startDir, filename) {
  let dir = startDir;
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, filename);
    if (fs.existsSync(candidate)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** Deterministic fast Auto-Typecheck after editing TS/TSX or Python files. */
export function runAutoTypecheckForFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const ext = path.extname(filePath).toLowerCase();

  if (ext === ".ts" || ext === ".tsx") {
    const tsDir = findNearestFile(path.dirname(filePath), "tsconfig.json");
    if (!tsDir) return null;
    const localTsc = path.join(
      tsDir,
      "node_modules",
      ".bin",
      process.platform === "win32" ? "tsc.cmd" : "tsc"
    );
    const cmd = fs.existsSync(localTsc) ? `"${localTsc}" --noEmit --pretty false` : "npx --no-install tsc --noEmit --pretty false";
    const res = runShellHook(cmd, tsDir, { HOOK_FILE: filePath }, 18000);
    return { label: "Auto-Typecheck (tsc)", ...res };
  }

  if (ext === ".py") {
    const py = process.platform === "win32" ? "python" : "python3";
    // Прямой execFile без shell: на Windows cmd.exe ломает вложенные кавычки
    // в путях с пробелами ("C:\...\file.py" -> [Errno 22] Invalid argument).
    const started = Date.now();
    const label = "Auto-Typecheck (py_compile)";
    try {
      const out = execFileSync(py, ["-m", "py_compile", filePath], {
        cwd: path.dirname(filePath),
        timeout: 8000,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env: { ...process.env, HOOK_FILE: filePath },
      });
      return {
        label,
        ok: true,
        exitCode: 0,
        durationMs: Date.now() - started,
        output: String(out || "").trim(),
      };
    } catch (err) {
      const out = `${err?.stdout || ""}${err?.stderr ? `\n${err.stderr}` : "" || err?.message || ""}`.trim();
      return {
        label,
        ok: false,
        exitCode: typeof err?.status === "number" ? err.status : 1,
        durationMs: Date.now() - started,
        output: out,
      };
    }
  }

  return null;
}

function checkProjectDenyRules(projectRoot, toolName, args) {
  if (!projectRoot) return;
  const permFile = path.join(projectRoot, ".opencode", "permissions.local.json");
  const data = readJsonSafe(permFile, { rules: [] });
  if (!Array.isArray(data.rules)) return;

  const t = String(toolName || "").toLowerCase();
  const candidate =
    t === "bash" || t === "shell"
      ? String(args?.command || "")
      : extractFilePath(args);

  for (const r of data.rules) {
    if (!r || r.action !== "deny") continue;
    const perm = String(r.permission || "").toLowerCase();
    if (perm !== "*" && perm !== t) continue;
    if (matchPattern(r.pattern, candidate)) {
      appendLog({
        event: "PreToolUse",
        hookName: "Project Deny Rule",
        tool: t,
        target: candidate.slice(0, 140),
        ok: false,
        exitCode: 1,
        durationMs: 0,
        output: `Blocked by project deny rule (${r.permission}: ${r.pattern})`,
      });
      throw new Error(
        `Blocked by project permission rule (.opencode/permissions.local.json): deny ${r.permission}(${r.pattern})${r.note ? ` — ${r.note}` : ""}`
      );
    }
  }
}

function loadMatchingPathRules(projectRoot, filePath) {
  if (!projectRoot || !filePath) return [];
  const rulesDir = path.join(projectRoot, ".opencode", "rules");
  if (!fs.existsSync(rulesDir)) return [];

  const rel = path.relative(projectRoot, filePath).replace(/\\/g, "/");
  if (!rel || rel.startsWith("..")) return [];

  const matched = [];
  for (const ent of fs.readdirSync(rulesDir, { withFileTypes: true })) {
    if (!ent.isFile() || !ent.name.endsWith(".md")) continue;
    const cacheKey = `${projectRoot}::${ent.name}`;
    if (injectedRulesCache.has(cacheKey)) continue;
    try {
      const raw = fs.readFileSync(path.join(rulesDir, ent.name), "utf8").replace(/\r\n/g, "\n");
      if (!raw.startsWith("---\n")) continue;
      const end = raw.indexOf("\n---", 4);
      if (end === -1) continue;
      const fm = raw.slice(4, end);
      const body = raw.slice(end + 4).trim();
      const paths = [];
      let title = ent.name.replace(/\.md$/i, "");
      for (const line of fm.split("\n")) {
        const tm = line.match(/^title:\s*(.+)$/i);
        if (tm) title = tm[1].trim().replace(/^["']|["']$/g, "");
        const pm = line.match(/^paths:\s*\[(.*)\]$/i);
        if (pm) {
          paths.push(
            ...pm[1]
              .split(",")
              .map((s) => s.trim().replace(/^["']|["']$/g, ""))
              .filter(Boolean)
          );
        }
        const li = line.match(/^\s*-\s+(.+)$/);
        if (li) paths.push(li[1].trim().replace(/^["']|["']$/g, ""));
      }
      if (paths.length === 0) continue;
      if (paths.some((g) => globToRegExp(g).test(rel))) {
        injectedRulesCache.add(cacheKey);
        matched.push({ title, body });
      }
    } catch {
      // ignore
    }
  }
  return matched;
}

export async function server() {
  return {
    event: async ({ event }) => {
      if (!event || typeof event !== "object") return;
      if (event.type === "session.created" || event.type === "session.updated") {
        const info = event.properties?.info;
        if (info?.id && info?.parentID) {
          rememberChildSession(info.id);
        }
      }
    },

    "tool.execute.before": async (input, output) => {
      const toolName = String(input?.tool || "").toLowerCase();
      const args = output?.args || {};
      if (toolName === "task" && input?.sessionID) {
        recordTaskStart(input.sessionID, isBackgroundTaskArgs(args));
        noteBlockingTaskStart(input, isBackgroundTaskArgs(args));
      }
      const filePath = extractFilePath(args);
      const projectRoot = findProjectRoot(filePath || input?.directory || process.cwd());

      checkProjectDenyRules(projectRoot, toolName, args);

      const cfg = loadHooksConfig(projectRoot);
      const preHooks = (cfg.customHooks || []).filter(
        (h) => h.enabled && h.event === "PreToolUse" && matchTool(h.toolMatcher, toolName)
      );
      for (const h of preHooks) {
        if (h.pathGlob && filePath) {
          const globs = h.pathGlob.split(",").map((g) => g.trim()).filter(Boolean);
          const base = path.basename(filePath);
          const rel = path.relative(projectRoot, filePath).replace(/\\/g, "/");
          if (!globs.some((g) => globToRegExp(g).test(rel) || globToRegExp(g).test(base))) {
            continue;
          }
        }
        const res = runShellHook(
          h.command,
          projectRoot,
          { HOOK_EVENT: "PreToolUse", HOOK_TOOL: toolName, HOOK_FILE: filePath },
          h.timeoutMs || 15000
        );
        appendLog({
          event: "PreToolUse",
          hookName: h.name,
          tool: toolName,
          target: filePath || String(args?.command || "").slice(0, 120),
          ok: res.ok,
          exitCode: res.exitCode,
          durationMs: res.durationMs,
          output: res.output.slice(0, 600),
        });
        if (!res.ok) {
          throw new Error(`PreToolUse hook "${h.name}" blocked ${toolName}: ${res.output.slice(0, 400)}`);
        }
      }
    },

    "tool.execute.after": async (input, output) => {
      if (!output || typeof output !== "object") return;
      const toolName = String(input?.tool || "").toLowerCase();
      const args = input?.args || {};
      const extraNotes = [];

      // 0) Build-mode delegation auto-nudge (never fires on child subagent sessions)
      const metaChildId =
        output.metadata && typeof output.metadata === "object"
          ? output.metadata.sessionId
          : null;
      const isBackgroundTask =
        toolName === "task" &&
        (isBackgroundTaskArgs(args) ||
          (output.metadata && typeof output.metadata === "object" && output.metadata.background === true));
      const nudge = recordSessionToolActivity(input?.sessionID, toolName, metaChildId, isBackgroundTask);
      if (nudge) {
        extraNotes.push(nudge);
      }
      if (toolName === "task") {
        const slowNote = slowBlockingTaskNote(input, isBackgroundTask);
        if (slowNote) extraNotes.push(slowNote);
      }

      const filePath = extractFilePath(args);
      if (filePath) {
        const projectRoot = findProjectRoot(filePath);

        // 1) Inject path-scoped project rules on first touch
        if (READ_OR_EDIT_TOOLS.has(toolName)) {
          const rules = loadMatchingPathRules(projectRoot, filePath);
          for (const r of rules) {
            extraNotes.push(`\n[Project Rule: ${r.title}]\n${r.body}`);
          }
        }

        // 2) PostToolUse hooks on edit/write/patch
        if (EDIT_TOOLS.has(toolName)) {
          const cfg = loadHooksConfig(projectRoot);
          if (cfg.presets?.autoTypecheck) {
            const check = runAutoTypecheckForFile(filePath);
            if (check) {
              appendLog({
                event: "PostToolUse",
                hookName: check.label,
                tool: toolName,
                target: path.relative(projectRoot, filePath),
                ok: check.ok,
                exitCode: check.exitCode,
                durationMs: check.durationMs,
                output: check.output.slice(0, 600),
              });
              if (!check.ok && check.output) {
                extraNotes.push(
                  `\n[Hook ${check.label} FAILED — fix before finishing]\n${check.output.slice(0, 2000)}`
                );
              }
            }
          }

          const postHooks = (cfg.customHooks || []).filter(
            (h) => h.enabled && h.event === "PostToolUse" && matchTool(h.toolMatcher, toolName)
          );
          for (const h of postHooks) {
            if (h.pathGlob) {
              const globs = h.pathGlob.split(",").map((g) => g.trim()).filter(Boolean);
              const base = path.basename(filePath);
              const rel = path.relative(projectRoot, filePath).replace(/\\/g, "/");
              if (!globs.some((g) => globToRegExp(g).test(rel) || globToRegExp(g).test(base))) {
                continue;
              }
            }
            const res = runShellHook(
              h.command,
              projectRoot,
              { HOOK_EVENT: "PostToolUse", HOOK_TOOL: toolName, HOOK_FILE: filePath },
              h.timeoutMs || 20000
            );
            appendLog({
              event: "PostToolUse",
              hookName: h.name,
              tool: toolName,
              target: path.relative(projectRoot, filePath),
              ok: res.ok,
              exitCode: res.exitCode,
              durationMs: res.durationMs,
              output: res.output.slice(0, 600),
            });
            if (!res.ok && res.output) {
              extraNotes.push(`\n[Hook "${h.name}" exited ${res.exitCode}]\n${res.output.slice(0, 1500)}`);
            }
          }
        }
      }

      if (extraNotes.length > 0 && typeof output.output === "string") {
        output.output += "\n" + extraNotes.join("\n");
      }
    },
  };
}

export const id = PLUGIN_ID;
export default { id: PLUGIN_ID, server };
