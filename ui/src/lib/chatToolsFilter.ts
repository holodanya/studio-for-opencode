import type { ChatToolsPreset, ToolsCatalog } from "./types";

/**
 * Tools that must never be enabled while the `plan` agent is active.
 * Mirrors `PLAN_DISABLED_TOOLS` in `agentModeRules.ts` (kept local so this
 * module stays import-free and can be unit-tested by Node's type stripper).
 */
const PLAN_DISABLED_TOOLS: Record<string, boolean> = {
  write: false,
  edit: false,
  patch: false,
  apply_patch: false,
  bash: false,
};

/** Glob-ish key that disables every `ctx_*` (context-mode) tool. */
export const CTX_DISABLE_PATTERN = "ctx_*";

/** Builtins that are always allowed in the `lite` preset. */
const LITE_ALLOWED_TOOLS = new Set(["bash", "read", "websearch", "webfetch"]);

/** Known OpenCode builtins we explicitly disable for `lite` (minus allowed ones). */
const KNOWN_BUILTIN_TOOLS = [
  "task",
  "edit",
  "write",
  "patch",
  "apply_patch",
  "multiedit",
  "glob",
  "grep",
  "list",
  "lsp",
  "todowrite",
  "skill",
  "question",
  "plan",
  "notebook_edit",
  "bash_output",
  "kill_shell",
];

// Keep these constants byte-for-byte aligned with the server authority
// (`server/src/sessionPrefs.ts`): PROTO_KEYS, TOOL_ID_RE, CONTROL_CHARS_RE,
// MAX_DISABLED_TOOLS. UI and server must normalize identically or a saved
// list silently changes after reload.
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_DISABLED_TOOLS = 100;
const MAX_TOOL_ID_LENGTH = 64;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const TOOL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\*?$/;

function isSafeToolId(value: string): boolean {
  if (!value || value.length > MAX_TOOL_ID_LENGTH) return false;
  if (FORBIDDEN_KEYS.has(value)) return false;
  return TOOL_ID_RE.test(value);
}

/**
 * Trim + validate disabled tool IDs/prefixes exactly like the server's
 * `normalizeToolList`: raw control characters (newline/tab/NUL/DEL) are
 * rejected *before* trimming, then entries are trimmed; empty, >64-char and
 * prototype-pollution keys are dropped; only `/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\*?$/`
 * survives (no colon, no interior `*`, optional trailing `*`). Deduplicates
 * case-sensitively, caps at 100 entries and never mutates `value`.
 */
export function normalizeDisabledTools(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of value) {
    if (typeof raw !== "string") continue;
    // Server checks the *raw* item before trim, so "tool\n"/"x\t" are invalid.
    if (CONTROL_CHARS.test(raw)) continue;
    const id = raw.trim();
    if (!id || id.length > MAX_TOOL_ID_LENGTH) continue;
    if (FORBIDDEN_KEYS.has(id)) continue;
    if (!TOOL_ID_RE.test(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_DISABLED_TOOLS) break;
  }
  return out;
}

function mcpPrefixes(catalog?: ToolsCatalog): string[] {
  const servers = catalog?.mcpServers;
  if (!Array.isArray(servers)) return [];
  const out: string[] = [];
  for (const server of servers) {
    const raw = server?.prefix;
    if (typeof raw !== "string") continue;
    // Reject raw control chars before trim, mirroring normalizeDisabledTools.
    if (CONTROL_CHARS.test(raw)) continue;
    const prefix = raw.trim();
    if (isSafeToolId(prefix)) out.push(prefix);
  }
  return out;
}

/**
 * Returns the disabled tool IDs / prefixes implied by a preset. `catalog`
 * supplies the MCP prefixes (absent catalog is safe). `all` disables nothing;
 * per-chat user choices are handled by `buildPerChatToolsOverride`.
 */
export function getDisabledToolsForPreset(
  preset: ChatToolsPreset,
  catalog?: ToolsCatalog
): string[] {
  if (preset === "all" || preset === "custom") return [];

  const disabled = new Set<string>();
  for (const prefix of mcpPrefixes(catalog)) disabled.add(prefix);
  disabled.add(CTX_DISABLE_PATTERN);

  if (preset === "lite") {
    for (const tool of KNOWN_BUILTIN_TOOLS) {
      if (!LITE_ALLOWED_TOOLS.has(tool)) disabled.add(tool);
    }
  }

  return [...disabled];
}

function isOrchestrator(agent?: string): boolean {
  return String(agent ?? "").trim().toLowerCase() === "orchestrator";
}

function isPlan(agent?: string): boolean {
  return String(agent ?? "").trim().toLowerCase() === "plan";
}

export interface PerChatToolsOverrideInput {
  agent?: string;
  preset?: ChatToolsPreset;
  disabledTools?: string[];
  catalog?: ToolsCatalog;
}

export interface PerChatToolsOverride {
  tools: Record<string, boolean> | undefined;
  skippedForOrchestrator: boolean;
}

/**
 * Builds the per-message `tools` map for `/prompt_async`.
 *
 * - `orchestrator` ALWAYS short-circuits to `tools: undefined` (OpenCode 1.19.6
 *   leaks parent `tools:false` overrides into every spawned subagent, so we must
 *   never send a map on orchestrator turns), regardless of preset/raw input.
 * - `all` ignores any stale `disabledTools` and only applies the plan guard.
 * - `no-mcp` / `lite` merge preset disables with the caller's disabled tools.
 * - `custom` uses only the caller's normalized disabled tools.
 * Plan write/edit/bash disables are always enforced last so they cannot be
 * re-enabled through user input.
 */
export function buildPerChatToolsOverride(
  input: PerChatToolsOverrideInput = {}
): PerChatToolsOverride {
  const { agent, preset, disabledTools, catalog } = input;

  if (isOrchestrator(agent)) {
    return { tools: undefined, skippedForOrchestrator: true };
  }

  const effectivePreset: ChatToolsPreset = preset ?? "all";
  let disabled: string[] = [];

  if (effectivePreset === "custom") {
    disabled = normalizeDisabledTools(disabledTools);
  } else if (effectivePreset !== "all") {
    const merged = new Set(getDisabledToolsForPreset(effectivePreset, catalog));
    for (const id of normalizeDisabledTools(disabledTools)) merged.add(id);
    disabled = [...merged];
  }

  const tools: Record<string, boolean> = {};
  for (const id of disabled) tools[id] = false;

  if (isPlan(agent)) {
    Object.assign(tools, PLAN_DISABLED_TOOLS);
  }

  return {
    tools: Object.keys(tools).length > 0 ? tools : undefined,
    skippedForOrchestrator: false,
  };
}
