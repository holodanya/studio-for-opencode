import type { TrustMode } from "./types";

export const PLAN_DISABLED_TOOLS: Record<string, boolean> = {
  write: false,
  edit: false,
  patch: false,
  apply_patch: false,
  bash: false,
};

/**
 * Returns explicit per-message `tools` disables for OpenCode `/prompt_async`.
 *
 * CRITICAL OPENCODE 1.19.6 BEHAVIOR:
 * OpenCode's `task` tool propagates parent message `tools: { foo: false }` overrides
 * into EVERY spawned child subagent's `session.permission` as `deny` rules!
 * Therefore, we MUST NOT pass `tools: { edit: false, bash: false }` on `orchestrator`
 * turns — otherwise every `coder`, `local-coder`, `tester`, and `general` subagent
 * spawned by `orchestrator` becomes read-only!
 *
 * Instead, `orchestrator`'s own `edit`/`write`/`bash` restrictions are enforced solely
 * by `agent.orchestrator` in `opencode.studio*.json` (which OpenCode does NOT leak to
 * child subagents), combined with omitting wildcard `* allow` from `createSession`.
 *
 * `plan` has `task: deny` (never spawns subagents), so per-message disables are safe there.
 */
export function getAgentPromptToolsOverride(
  agent?: string
): Record<string, boolean> | undefined {
  const norm = String(agent || "").trim().toLowerCase();
  if (norm === "plan") return { ...PLAN_DISABLED_TOOLS };
  return undefined;
}

/**
 * Session-level permission rules for POST /session.
 *
 * IMPORTANT: In OpenCode 1.19.6, session-level permissions are appended AFTER
 * agent-level permissions (last-rule-wins), so we never send a wildcard `* allow`.
 *
 * Trust mode is PER CHAT: every chat (Full Access included) is created with the same
 * "ask" baseline for edit/bash/external_directory. Full Access is then granted only to
 * that chat (and its subagent children) by the gateway's SessionTrustApprover, which
 * auto-replies to its permission requests. The old global `PATCH /config` approach wrote
 * `<project>/config.json` and leaked Full Access into every other chat of the project.
 */
export function buildSessionCreatePermissions(
  mode?: TrustMode
): Array<{ permission: string; pattern: string; action: "allow" | "ask" | "deny" }> | undefined {
  if (!mode) return undefined;
  return [
    { permission: "read", pattern: "*", action: "allow" },
    { permission: "glob", pattern: "*", action: "allow" },
    { permission: "grep", pattern: "*", action: "allow" },
    { permission: "list", pattern: "*", action: "allow" },
    { permission: "lsp", pattern: "*", action: "allow" },
    { permission: "webfetch", pattern: "*", action: "allow" },
    { permission: "websearch", pattern: "*", action: "allow" },
    { permission: "todowrite", pattern: "*", action: "allow" },
    { permission: "task", pattern: "*", action: "allow" },
    { permission: "edit", pattern: "*", action: "ask" },
    { permission: "bash", pattern: "*", action: "ask" },
    { permission: "external_directory", pattern: "*", action: "ask" },
  ];
}
