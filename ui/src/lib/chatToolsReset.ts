/**
 * Sticky tool-filter transport cleanup (OpenCode 1.19.6).
 *
 * Runtime facts this module is built around:
 * - `SessionPrompt.prompt` iterates `Object.entries(input.tools)` and, when the map is
 *   non-empty, calls `setPermission` for each entry BEFORE tool resolution. A non-empty
 *   `tools` map therefore REPLACES `session.permission`; `undefined` / `{}` is a NO-OP.
 * - Effective permission is resolved by merging agent rules, then global rules, then the
 *   session map LAST (last match wins). A session entry such as `read: true` therefore
 *   outranks a custom-agent `read: deny` and the default `read *.env -> ask`.
 * - Every `tools: <name> = false` persists as a session-level `deny` until some later
 *   non-empty map replaces the whole permission map.
 * - Spawned children inherit every prior parent deny, and `PATCH` can only append.
 *
 * Consequence: switching a session from a restrictive preset (lite/no-mcp/custom/plan)
 * back to `all` or to `orchestrator` cannot be done by simply sending no map — the old
 * raw denies would stay sticky (and leak into subagents).
 *
 * Strategy:
 * - The first time a `false` map is sent for an identity we persist an "ever applied"
 *   marker (`toolsFilterApplied: true`) to session-prefs BEFORE the prompt. Failure to
 *   persist fails closed (the prompt is not sent).
 * - The marker is never cleared. Any later unrestricted prompt for that identity emits
 *   the sentinel reset map after the server confirms `edit`/`bash`/`external_directory`
 *   fall back to `ask`. Each reset simply refreshes the same clean baseline, so there
 *   is no cross-tab clearing race and no need to reset the marker.
 *
 * Reset map choice (documented on purpose):
 * - The reset is a SINGLE non-wildcard unknown-tool key,
 *   `{ "__opencode_studio_reset__": true }`. Because `setPermission` runs BEFORE tool
 *   resolution, this non-empty map still replaces (clears) every sticky session deny.
 * - The key matches no real tool and no path pattern, so it preserves every
 *   agent/global capability decision (custom-agent read/glob/grep/webfetch denies, the
 *   default `read *.env -> ask`, etc.) instead of overriding them. Any real-tool `true`
 *   entry would do exactly that: last-match-wins session rules would silently grant
 *   capabilities that agent/global policy denied.
 * - The key is deliberately not a wildcard (`*`): a wildcard permission would match
 *   real tools and could re-enable them. Orchestrator children filter inherited
 *   permissions down to explicit denies, so the sentinel's allow action is discarded
 *   and no session deny leaks into a subagent.
 */

export interface ToolsResetIdentity {
  machine: string;
  directory: string;
  sessionId: string;
}

export interface ToolsResetTransport {
  /** Read the persisted `toolsFilterApplied` marker (session-prefs GET). */
  loadAppliedMarker(): Promise<boolean>;
  /** Persist `toolsFilterApplied: true` (session-prefs PUT); must reject on failure. */
  saveAppliedMarker(): Promise<void>;
  /** GET the tools-reset safety endpoint; must only return true for a confirmed safe `ask` fallback. */
  checkResetSafe(directory: string): Promise<boolean>;
}

export interface ToolsResetResolveInput extends ToolsResetIdentity {
  isOrchestrator: boolean;
  /** Fully merged (raw + preset + agent guard) map; ignored for orchestrator. */
  tools: Record<string, boolean> | undefined;
}

export interface ToolsResetOutcome {
  /** `undefined` means omit the `tools` key entirely. */
  tools: Record<string, boolean> | undefined;
  /** True when the unknown-tool sentinel replacement was emitted. */
  resetApplied: boolean;
  /** True when this send persisted the sticky marker. */
  markerArmed: boolean;
  /** True when the session is now on the clean/unrestricted baseline. */
  unrestricted: boolean;
}

/**
 * The complete transport reset: one non-wildcard unknown-tool key. It is a real
 * non-empty replacement (so it clears sticky session denies) that matches no real
 * tool or path (so it cannot override agent/global permissions). See the module
 * docstring for the prompt-order and capability-preservation rationale.
 */
export const RESET_TOOLS_MAP: Readonly<Record<string, boolean>> = Object.freeze({
  __opencode_studio_reset__: true,
});

export const DANGEROUS_TOOLS = Object.freeze([
  "edit",
  "write",
  "patch",
  "apply_patch",
  "bash",
  "external_directory",
]);

export const TOOLS_RESET_MARKER_SAVE_FAILED_MESSAGE =
  "Could not save the sticky tool-filter safety marker for this chat, so the prompt was not sent. Retry, or start a new chat.";
export const TOOLS_RESET_MARKER_LOAD_FAILED_MESSAGE =
  "Could not verify whether this chat previously used a tool filter, so the prompt was not sent to avoid stale sticky denies. Retry, or start a new chat.";
export const TOOLS_RESET_UNSAFE_MESSAGE =
  "Sticky tool permissions cannot be safely reset for this chat because the server reports the global edit/bash/external_directory fallback is not 'ask'. The prompt was not sent. Restore those permissions to 'ask' or start a new chat.";
export const TOOLS_RESET_UNVERIFIED_MESSAGE =
  "Sticky tool permissions could not be safely verified for this chat, so the prompt was not sent. Retry, or start a new chat once the server is reachable.";

/** True when the map contains at least one explicit `false` (a sticky deny). */
export function hasFalseTools(tools: Record<string, boolean> | undefined): boolean {
  if (!tools) return false;
  return Object.keys(tools).some((key) => tools[key] === false);
}

/** Fresh mutable copy of the sentinel reset map (never contains `false`). */
export function buildResetToolsMap(): Record<string, boolean> {
  return { ...RESET_TOOLS_MAP };
}

export type ToolsTransportPlan =
  | { kind: "none" }
  | { kind: "forward"; tools: Record<string, boolean>; armsMarker: boolean }
  | { kind: "reset" };

/**
 * Pure transport decision. Orchestrator input is forced to `undefined` so no caller can
 * ever forward a `false` map (or any map) on an orchestrator turn.
 */
export function planToolsTransport(input: {
  isOrchestrator: boolean;
  tools: Record<string, boolean> | undefined;
  markerApplied: boolean;
}): ToolsTransportPlan {
  const effectiveTools = input.isOrchestrator ? undefined : input.tools;

  if (hasFalseTools(effectiveTools)) {
    return { kind: "forward", tools: effectiveTools as Record<string, boolean>, armsMarker: true };
  }

  if (input.markerApplied) {
    return { kind: "reset" };
  }

  if (effectiveTools && Object.keys(effectiveTools).length > 0) {
    // Raw true-only map on a never-filtered session: forward as-is, do not arm.
    return { kind: "forward", tools: effectiveTools, armsMarker: false };
  }

  return { kind: "none" };
}

export function makeToolsResetKey(input: ToolsResetIdentity): string {
  return `${input.machine}\u0000${input.directory}\u0000${input.sessionId}`;
}

/**
 * Serializes transport preparation per identity so two overlapping sends cannot race
 * the marker GET/PUT. It also caches the "ever applied" marker per identity; a fresh
 * coordinator (page reload / new factory) starts empty and therefore GETs the persisted
 * marker on the first unrestricted send.
 */
export class ToolsResetCoordinator {
  private readonly markerCache = new Map<string, boolean>();
  private readonly queues = new Map<string, Promise<unknown>>();

  /** Test/debug helper. */
  cachedMarker(input: ToolsResetIdentity): boolean | undefined {
    return this.markerCache.get(makeToolsResetKey(input));
  }

  /** Drop all cached markers (e.g. tests). Persisted markers are untouched. */
  clear(): void {
    this.markerCache.clear();
    this.queues.clear();
  }

  async resolve(
    input: ToolsResetResolveInput,
    transport: ToolsResetTransport
  ): Promise<ToolsResetOutcome> {
    const key = makeToolsResetKey(input);
    return this.enqueue(key, () => this.resolveLocked(key, input, transport));
  }

  private async resolveLocked(
    key: string,
    input: ToolsResetResolveInput,
    transport: ToolsResetTransport
  ): Promise<ToolsResetOutcome> {
    const effectiveTools = input.isOrchestrator ? undefined : input.tools;
    const needsMarker = hasFalseTools(effectiveTools);

    if (needsMarker) {
      if (this.markerCache.get(key) !== true) {
        try {
          await transport.saveAppliedMarker();
        } catch (err) {
          throw new Error(TOOLS_RESET_MARKER_SAVE_FAILED_MESSAGE, { cause: err });
        }
        this.markerCache.set(key, true);
      }
    }

    let markerApplied: boolean;
    if (needsMarker) {
      markerApplied = true;
    } else if (this.markerCache.has(key)) {
      markerApplied = this.markerCache.get(key) === true;
    } else {
      try {
        markerApplied = (await transport.loadAppliedMarker()) === true;
      } catch (err) {
        throw new Error(TOOLS_RESET_MARKER_LOAD_FAILED_MESSAGE, { cause: err });
      }
      this.markerCache.set(key, markerApplied);
    }

    const plan = planToolsTransport({
      isOrchestrator: input.isOrchestrator,
      tools: input.tools,
      markerApplied,
    });

    if (plan.kind === "none") {
      return { tools: undefined, resetApplied: false, markerArmed: false, unrestricted: true };
    }

    if (plan.kind === "forward") {
      return {
        tools: plan.tools,
        resetApplied: false,
        markerArmed: plan.armsMarker,
        unrestricted: false,
      };
    }

    let safe: boolean;
    try {
      safe = (await transport.checkResetSafe(input.directory)) === true;
    } catch (err) {
      throw new Error(TOOLS_RESET_UNVERIFIED_MESSAGE, { cause: err });
    }
    if (!safe) {
      throw new Error(TOOLS_RESET_UNSAFE_MESSAGE);
    }

    return {
      tools: buildResetToolsMap(),
      resetApplied: true,
      markerArmed: false,
      unrestricted: true,
    };
  }

  private enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve();
    const next = previous.then(
      () => task(),
      () => task()
    );
    const settled = next.then(
      () => undefined,
      () => undefined
    );
    this.queues.set(key, settled);
    void settled.then(() => {
      if (this.queues.get(key) === settled) this.queues.delete(key);
    });
    return next;
  }
}
