/**
 * Shared pure utilities for Studio for OpenCode plugins (rtk-auto & safety-guard).
 * Consumes canonical secret/protected-project patterns from plugins/policy.mjs.
 */
import { isProtectedPath, isSecretPath } from "./policy.mjs";

export const DEFAULT_RTK_PATH = process.env.RTK_PATH || "";

const RTK_WRAPPABLE_PREFIXES = [
  /^git\s+(status|diff|log|show|branch|stash|blame)\b/i,
  /^cargo\s+(test|check|build|clippy)\b/i,
  /^pytest\b/i,
  /^python(?:\.exe)?\s+-m\s+pytest\b/i,
  /^npm\s+(test|run\s+(?:test|build|lint|typecheck))\b/i,
  /^ruff\s+(check|format)\b/i,
  /^tsc\b/i,
  /^rg\b/i,
  /^grep\b/i,
  /^ls\b/i,
  /^find\b/i,
];

const UNSAFE_SHELL_META = /[|&;<>`\n\r]|\$\(/;
const SAFE_CD_PREFIX = /^(cd\s+(?:"[^"]+"|'[^']+'|[^\s&|;<>`\n\r]+)\s*&&\s*)(.+)$/i;

/**
 * Wraps a simple, single noisy CLI command (optionally preceded by a single `cd <dir> &&`)
 * with RTK to save 60-90% tokens. Leaves piped/chained/redirected/already-wrapped commands untouched.
 */
export function rewriteCommandForRtk(command, rtkPath = DEFAULT_RTK_PATH) {
  if (typeof command !== "string") return command;
  const trimmed = command.trim();
  if (!trimmed) return command;

  let cdPrefix = "";
  let body = trimmed;
  const cdMatch = trimmed.match(SAFE_CD_PREFIX);
  if (cdMatch) {
    cdPrefix = cdMatch[1];
    body = cdMatch[2].trim();
  }

  // Already wrapped with rtk
  if (/^(?:"[^"]*rtk(?:\.exe)?"|'[^']*rtk(?:\.exe)?'|rtk(?:\.exe)?)\s+/i.test(body)) {
    return command;
  }

  // Skip complex compound shells (pipes, additional &&, redirects, subshells, multi-line)
  if (UNSAFE_SHELL_META.test(body)) {
    return command;
  }

  // Only wrap well-tested high-noise read/test commands
  const matched = RTK_WRAPPABLE_PREFIXES.some((re) => re.test(body));
  if (!matched) return command;

  // Normalize python -m pytest -> pytest for RTK if bare
  const target = body.replace(/^python(?:\.exe)?\s+-m\s+pytest\b/i, "pytest");
  const resolvedRtkPath = rtkPath || "rtk";
  return `${cdPrefix}"${resolvedRtkPath}" ${target}`;
}

const DESTRUCTIVE_SHELL_PATTERNS = [
  /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+(?:\/|~|\$HOME|C:[\\/])/i,
  /\bRemove-Item\b[^\n]*-Recurse[^\n]*-Force[^\n]*(?:C:[\\/]\s*$|C:[\\/]AI\s*$)/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+push\s+--force\b/i,
  /\breg\s+(?:add|delete|import)\b/i,
  /\bsc\.exe\s+(?:stop|delete|config)\b/i,
  /\bStop-Service\b/i,
  /\btailscale\s+(?:down|logout|set)\b/i,
];

const DIRECT_SQLITE_WRITE_PATTERNS = [
  /sqlite_brain\.db(?:-wal|-shm)?/i,
];

const NON_FS_PLANNING_TOOLS = new Set(["todowrite", "todoread", "question"]);

/**
 * Evaluates whether a tool call violates workspace safety boundaries.
 * Returns { allowed: true } or { allowed: false, reason: string }.
 */
export function evaluateSafetyGuard(toolName, args = {}) {
  const tool = String(toolName || "").toLowerCase();
  const serialized = JSON.stringify(args || {});

  // 1. Protected project isolation (shared canonical policy)
  // Pure in-memory planning/question tools never touch the filesystem, so avoid false positives
  // when a task list merely mentions skipping a protected folder.
  if (!NON_FS_PLANNING_TOOLS.has(tool) && isProtectedPath(serialized)) {
    return {
      allowed: false,
      reason: "Blocked by safety-guard: access to protected project workspace is strictly forbidden.",
    };
  }

  // 2. Direct file access to secrets (shared canonical policy)
  const candidatePaths = [];
  for (const key of ["filePath", "path", "file", "target", "pattern", "cwd", "directory"]) {
    if (typeof args[key] === "string") candidatePaths.push(args[key]);
  }
  for (const p of candidatePaths) {
    if (isSecretPath(p)) {
      return {
        allowed: false,
        reason: `Blocked by safety-guard: reading or modifying secret file (${p}) is forbidden.`,
      };
    }
  }

  // 3. SQLite single-writer protection for Memory AI DB
  const isWriteTool = ["write", "edit", "patch", "multiedit", "apply_patch"].some((w) => tool.includes(w));
  if (isWriteTool) {
    for (const p of candidatePaths) {
      if (DIRECT_SQLITE_WRITE_PATTERNS.some((re) => re.test(p))) {
        return {
          allowed: false,
          reason: "Blocked by safety-guard: direct writes to sqlite_brain.db violate the single-writer rule. Use memory-sqlite MCP instead.",
        };
      }
    }
  }

  // 4. Shell command guards
  if (tool.includes("bash") || tool.includes("shell") || typeof args.command === "string") {
    const cmd = String(args.command || "");
    for (const re of DESTRUCTIVE_SHELL_PATTERNS) {
      if (re.test(cmd)) {
        return {
          allowed: false,
          reason: `Blocked by safety-guard: destructive or system-altering command blocked (${re.source}).`,
        };
      }
    }
    // Block reading secrets via shell cat/type/Get-Content
    if (/\b(cat|type|Get-Content|gc|more|less|head|tail)\b/i.test(cmd)) {
      const tokens = cmd.split(/\s+/);
      if (tokens.some((tok) => isSecretPath(tok.replace(/^["']|["']$/g, "")))) {
        return {
          allowed: false,
          reason: "Blocked by safety-guard: shell inspection of secret files is forbidden.",
        };
      }
    }
    // Block direct sqlite3/python writes to sqlite_brain.db
    if (DIRECT_SQLITE_WRITE_PATTERNS.some((re) => re.test(cmd)) && /\b(INSERT|UPDATE|DELETE|DROP|ALTER|VACUUM|PRAGMA\s+journal_mode|>>|>|rm|del|Remove-Item)\b/i.test(cmd)) {
      return {
        allowed: false,
        reason: "Blocked by safety-guard: direct mutation of sqlite_brain.db via shell is forbidden.",
      };
    }
  }

  return { allowed: true };
}
