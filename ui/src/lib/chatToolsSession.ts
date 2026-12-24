import type { ChatToolsPreferences, ChatToolsPreset, ToolsCatalog } from "./types";

/**
 * Per-chat "Tools" (MCP/group) filter state.
 *
 * Tools filters are strictly scoped to machine + project (directory) + session. Every
 * async read (session prefs, tools catalog) is keyed by that identity so a slow response
 * for a previous chat can never overwrite the currently visible chat, and a send for a
 * freshly created/switched chat can never inherit another chat's filters.
 *
 * The controller is intentionally framework-free so App and SplitPane share identical
 * semantics and it can be unit-tested without React.
 */

export interface ChatToolsSnapshot {
  toolsPreset: ChatToolsPreset;
  disabledTools: string[];
}

export interface ChatToolsIdentity {
  machine: string;
  directory: string;
  sessionId: string | null;
  /**
   * Stable id for a null-session ("New chat") draft tab. Two drafts in the same
   * project must not share picker state/save targets. Ignored for real sessions so
   * persisted prefs stay keyed exactly as before.
   */
  draftKey?: string;
}

export interface ChatToolsCatalogIdentity {
  machine: string;
  directory: string;
}

export interface ChatToolsSaveTarget extends ChatToolsIdentity {
  key: string;
  generation: number;
  saveId: number;
}

export interface ChatToolsPayload {
  preset: ChatToolsPreset;
  disabledTools?: string[];
  catalog?: ToolsCatalog;
}

/** Generation token handed out by `activeToken`; opaque to callers. */
export type ChatToolsToken = number;

/** Fully resolved values a send should use for one identity. */
export interface ChatToolsPreparedSend {
  preferences: ChatToolsPreferences;
  catalog: ToolsCatalog | null;
}

export const CHAT_TOOLS_ALL: ChatToolsSnapshot = Object.freeze({
  toolsPreset: "all" as ChatToolsPreset,
  disabledTools: [] as string[],
}) as ChatToolsSnapshot;

export function defaultChatTools(): ChatToolsSnapshot {
  return { toolsPreset: "all", disabledTools: [] };
}

export function makeChatToolsIdentityKey(input: ChatToolsIdentity): string {
  const base = `${input.machine}\u0000${input.directory}\u0000${input.sessionId ?? ""}`;
  // Only drafts need the extra discriminator; real sessions keep the legacy key.
  return input.sessionId === null && input.draftKey ? `${base}\u0000${input.draftKey}` : base;
}

export function makeToolsCatalogKey(input: ChatToolsCatalogIdentity): string {
  return `${input.machine}\u0000${input.directory}`;
}

/** UI listing cache lifetime; sends always force a fresh catalog independently. */
export const CATALOG_CACHE_TTL_MS = 60_000;

interface CachedCatalog {
  catalog: ToolsCatalog;
  fetchedAt: number;
}

interface CatalogInflight {
  promise: Promise<ToolsCatalog | null>;
  force: boolean;
  sequence: number;
}

/** Options for `ensureCatalog`; `force` bypasses the listing cache for a send. */
export interface EnsureCatalogOptions {
  force?: boolean;
  maxAgeMs?: number;
}

const VALID_PRESETS: ChatToolsPreset[] = ["all", "no-mcp", "lite", "custom"];

function normalizePreset(value: unknown): ChatToolsPreset {
  return VALID_PRESETS.includes(value as ChatToolsPreset) ? (value as ChatToolsPreset) : "all";
}

// Keep byte-for-byte aligned with the server authority (`server/src/sessionPrefs.ts`)
// and `chatToolsFilter.ts`: same forbidden keys, id regex, control-char rule and bounds.
const FORBIDDEN_TOOL_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_DISABLED_TOOLS = 100;
const MAX_TOOL_ID_LENGTH = 64;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const TOOL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\*?$/;

/**
 * Trim + validate disabled tool ids exactly like the server's `normalizeToolList`:
 * raw control characters are rejected before trimming; empty, >64-char, prototype
 * keys, colon/interior-`*`/leading-`*` ids are dropped; dedupe is case-sensitive and
 * capped at 100 entries. Never mutates the input.
 */
export function normalizeDisabledTools(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    if (CONTROL_CHARS.test(item)) continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > MAX_TOOL_ID_LENGTH) continue;
    if (FORBIDDEN_TOOL_KEYS.has(trimmed)) continue;
    if (!TOOL_ID_RE.test(trimmed)) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= MAX_DISABLED_TOOLS) break;
  }
  return out;
}

/** Legacy/null prefs resolve to the permissive-but-safe `all` preset. */
export function normalizeChatToolsPreferences(
  prefs: ChatToolsPreferences | null | undefined
): ChatToolsSnapshot {
  return {
    toolsPreset: normalizePreset(prefs?.toolsPreset),
    disabledTools: normalizeDisabledTools(prefs?.disabledTools),
  };
}

/** Any preset other than `all` depends on the catalog being available to filter safely. */
export function isRestrictiveToolsPreset(preset: ChatToolsPreset | null | undefined): boolean {
  return Boolean(preset) && preset !== "all";
}

/** Shape the `chatTools` field sent with prompt_async. */
export function toChatToolsPayload(
  snapshot: ChatToolsSnapshot,
  catalog: ToolsCatalog | null | undefined
): ChatToolsPayload {
  const disabledTools = normalizeDisabledTools(snapshot.disabledTools);
  return {
    preset: normalizePreset(snapshot.toolsPreset),
    ...(disabledTools.length > 0 ? { disabledTools } : {}),
    ...(catalog ? { catalog } : {}),
  };
}

export class ChatToolsSessionController {
  private identityKeyValue: string | null = null;
  private snapshotValue: ChatToolsSnapshot = defaultChatTools();
  private generationValue = 0;
  private saveCounter = 0;
  private locallyEditedValue = false;
  private prefsCache = new Map<string, ChatToolsSnapshot>();
  private prefsInflight = new Map<string, Promise<ChatToolsSnapshot>>();
  private catalogCache = new Map<string, CachedCatalog>();
  private catalogInflight = new Map<string, CatalogInflight>();
  private catalogSequence = new Map<string, number>();

  /**
   * Bind to the currently visible chat. Identity changes reset to `all` and bump the
   * generation so in-flight responses for the old chat are rejected.
   */
  bind(input: ChatToolsIdentity): ChatToolsSnapshot {
    const key = makeChatToolsIdentityKey(input);
    if (key !== this.identityKeyValue) {
      this.identityKeyValue = key;
      this.generationValue += 1;
      this.snapshotValue = defaultChatTools();
      this.locallyEditedValue = false;
    }
    return this.snapshotCopy(this.snapshotValue);
  }

  /** Generation token to capture before an async prefs load; null means not active. */
  activeToken(input: ChatToolsIdentity): ChatToolsToken | null {
    return makeChatToolsIdentityKey(input) === this.identityKeyValue
      ? this.generationValue
      : null;
  }

  /** True while `token` is still the active generation (pair with `isActive` for identity). */
  isCurrent(token: ChatToolsToken | null | undefined): boolean {
    return typeof token === "number" && token === this.generationValue;
  }

  isActive(input: ChatToolsIdentity): boolean {
    return this.activeToken(input) !== null;
  }

  /**
   * Apply server prefs only if the identity+generation is still current and the user
   * has not edited the picker since the token was captured. Late poll responses and
   * failed-save watermark callbacks therefore cannot clobber local picker state.
   */
  applyPrefs(
    input: ChatToolsIdentity,
    token: ChatToolsToken | null,
    prefs: ChatToolsPreferences | null | undefined
  ): ChatToolsSnapshot | null {
    if (!this.isCurrent(token)) return null;
    if (!this.isActive(input)) return null;
    if (this.locallyEditedValue) return null;
    const normalized = normalizeChatToolsPreferences(prefs);
    this.prefsCache.set(makeChatToolsIdentityKey(input), this.snapshotCopy(normalized));
    this.snapshotValue = normalized;
    return this.snapshotCopy(this.snapshotValue);
  }

  /** Local picker edit for the active chat; wins over any in-flight persisted GET. */
  applyPicker(input: ChatToolsIdentity, value: ChatToolsPreferences): ChatToolsSnapshot | null {
    if (!this.isActive(input)) return null;
    this.snapshotValue = normalizeChatToolsPreferences(value);
    this.locallyEditedValue = true;
    return this.snapshotCopy(this.snapshotValue);
  }

  /**
   * Bind a freshly created session while preserving the picker choice made on the
   * draft (null-session) identity. Bumps generation to invalidate stale loads.
   *
   * Pass `expectedToken` (captured with `activeToken` before the create request) from
   * new integrations: if it is stale the controller returns its current snapshot and
   * does not bind or clobber whatever chat is now active. When the token is still
   * current, a picker edit made while creation was in flight wins over `preferences`.
   * Omitting `expectedToken` keeps the legacy "always bind" behaviour.
   */
  adopt(
    input: ChatToolsIdentity,
    preferences: ChatToolsSnapshot,
    expectedToken?: ChatToolsToken | null
  ): ChatToolsSnapshot {
    if (expectedToken !== undefined) {
      if (expectedToken === null || !this.isCurrent(expectedToken)) {
        return this.snapshotCopy(this.snapshotValue);
      }
      if (this.locallyEditedValue) {
        return this.bindAdopted(input, this.snapshotValue);
      }
    }
    return this.bindAdopted(input, preferences);
  }

  /**
   * Resolve the exact preferences+catalog a send for `identity` must use.
   *
   * Existing sessions always await their persisted prefs unless this controller has
   * already loaded them or the user edited the picker locally; inactive/background
   * sessions load their own prefs instead of inheriting the active chat's filters.
   * `loadPrefs` rejections propagate (no fail-open), and every restrictive preset
   * (`no-mcp`, `lite`, `custom`) requires a successfully loaded catalog - a missing
   * catalog throws an actionable error instead of sending an unfiltered prompt.
   */
  async prepareForSend(
    identity: ChatToolsIdentity,
    loadPrefs: () => Promise<ChatToolsPreferences | null>,
    loadCatalog: () => Promise<ToolsCatalog>
  ): Promise<ChatToolsPreparedSend> {
    const key = makeChatToolsIdentityKey(identity);
    const token = this.activeToken(identity);

    let preferences: ChatToolsSnapshot;
    if (token !== null && this.locallyEditedValue) {
      preferences = this.snapshotCopy(this.snapshotValue);
    } else {
      const cached = this.prefsCache.get(key);
      preferences = cached
        ? this.snapshotCopy(cached)
        : await this.loadPrefsFor(key, loadPrefs);

      // A picker edit can land while the persisted prefs GET is in flight. Only the
      // send whose generation is still current may apply the response; local edits win.
      if (this.isCurrent(token)) {
        if (this.locallyEditedValue) {
          preferences = this.snapshotCopy(this.snapshotValue);
        } else {
          this.snapshotValue = this.snapshotCopy(preferences);
        }
      }
    }

    const catalog = await this.catalogForSend(identity, preferences, loadCatalog);
    return {
      preferences: this.toPreferences(preferences),
      catalog,
    };
  }

  /** Always safe for a send: another chat's filters are never returned. */
  snapshotFor(input: ChatToolsIdentity): ChatToolsSnapshot {
    if (!this.isActive(input)) return defaultChatTools();
    return this.snapshotCopy(this.snapshotValue);
  }

  /**
   * Capture the identity a save is targeting so stale callbacks can be detected.
   *
   * Use this before POSTing prefs. When the save/poll response arrives, guard it with
   * `isSaveCurrent(target, identity)`: the same target plus the same identity must
   * still be current before applying the response. Pair with `isCurrent(token)` when a
   * global watermark/poll callback needs the generation check alone.
   */
  beginSave(input: ChatToolsIdentity): ChatToolsSaveTarget | null {
    if (!this.isActive(input)) return null;
    this.saveCounter += 1;
    return {
      machine: input.machine,
      directory: input.directory,
      sessionId: input.sessionId,
      key: makeChatToolsIdentityKey(input),
      generation: this.generationValue,
      saveId: this.saveCounter,
    };
  }

  /** See `beginSave`; optional `input` adds an explicit identity match for the callback. */
  isSaveCurrent(target: ChatToolsSaveTarget | null | undefined, input?: ChatToolsIdentity): boolean {
    if (!target) return false;
    if (input && makeChatToolsIdentityKey(input) !== target.key) return false;
    return target.key === this.identityKeyValue && target.generation === this.generationValue;
  }

  /**
   * Explicitly confirm that a save for `target` succeeded. Only then is the local-dirty
   * guard released so a newer remote preference from another pane can be applied.
   *
   * Failed saves must NOT call this: while dirty, late old polls stay rejected. Passing
   * `prefs` stores the server-canonical values returned by the save (trim/validation);
   * omitting it keeps the current picker snapshot.
   */
  acknowledgeSave(
    target: ChatToolsSaveTarget | null | undefined,
    prefs?: ChatToolsPreferences | null
  ): ChatToolsSnapshot | null {
    if (!this.isSaveCurrent(target)) return null;
    if (prefs !== undefined && prefs !== null) {
      this.snapshotValue = normalizeChatToolsPreferences(prefs);
    }
    this.locallyEditedValue = false;
    if (this.identityKeyValue !== null) {
      this.prefsCache.set(this.identityKeyValue, this.snapshotCopy(this.snapshotValue));
    }
    return this.snapshotCopy(this.snapshotValue);
  }

  /** Catalog is cached per machine+directory (never per session), so panes share it. */
  catalogFor(input: ChatToolsCatalogIdentity): ToolsCatalog | null {
    const cached = this.catalogCache.get(makeToolsCatalogKey(input));
    if (!cached) return null;
    if (Date.now() - cached.fetchedAt > CATALOG_CACHE_TTL_MS) return null;
    return cached.catalog;
  }

  /**
   * Fetch the catalog lazily, de-duping concurrent requests. Failures resolve to null
   * (callers decide whether a restrictive preset can still be sent) and are not cached.
   *
   * `force` bypasses the listing cache/TTL (sends must see newly added MCPs) and never
   * falls back to an older cached catalog when the refresh fails. A per-key sequence
   * ensures an older in-flight response cannot overwrite a newer refresh.
   */
  ensureCatalog(
    input: ChatToolsCatalogIdentity,
    loader: (directory: string) => Promise<ToolsCatalog>,
    options?: EnsureCatalogOptions | boolean
  ): Promise<ToolsCatalog | null> {
    const opts = typeof options === "boolean" ? { force: options } : options;
    const key = makeToolsCatalogKey(input);
    const force = opts?.force === true;

    if (!force) {
      const cached = this.catalogCache.get(key);
      const maxAge = opts?.maxAgeMs ?? CATALOG_CACHE_TTL_MS;
      if (cached && Date.now() - cached.fetchedAt <= maxAge) {
        return Promise.resolve(cached.catalog);
      }
    }

    const inflight = this.catalogInflight.get(key);
    if (inflight && (!force || inflight.force)) return inflight.promise;

    const sequence = (this.catalogSequence.get(key) ?? 0) + 1;
    this.catalogSequence.set(key, sequence);

    let promise: Promise<ToolsCatalog | null>;
    promise = Promise.resolve()
      .then(() => loader(input.directory))
      .then((catalog) => {
        if (catalog && this.catalogSequence.get(key) === sequence) {
          this.catalogCache.set(key, { catalog, fetchedAt: Date.now() });
        }
        return catalog ?? null;
      })
      .catch(() => null)
      .finally(() => {
        const current = this.catalogInflight.get(key);
        if (current && current.promise === promise) this.catalogInflight.delete(key);
      });
    this.catalogInflight.set(key, { promise, force, sequence });
    return promise;
  }

  /** Drop all cached catalogs (e.g. after providers/MCP config changes). */
  clearCatalogs(): void {
    this.catalogCache.clear();
    this.catalogInflight.clear();
    this.catalogSequence.clear();
  }

  private bindAdopted(input: ChatToolsIdentity, snapshot: ChatToolsSnapshot): ChatToolsSnapshot {
    const key = makeChatToolsIdentityKey(input);
    this.identityKeyValue = key;
    this.generationValue += 1;
    this.snapshotValue = normalizeChatToolsPreferences(snapshot);
    // A freshly adopted session carries the user's picker choice until server prefs
    // are explicitly applied, so it must not be replaced by a lazy GET.
    this.locallyEditedValue = true;
    return this.snapshotCopy(this.snapshotValue);
  }

  private loadPrefsFor(
    key: string,
    loadPrefs: () => Promise<ChatToolsPreferences | null>
  ): Promise<ChatToolsSnapshot> {
    const cached = this.prefsCache.get(key);
    if (cached) return Promise.resolve(this.snapshotCopy(cached));
    const inflight = this.prefsInflight.get(key);
    if (inflight) return inflight;

    let promise: Promise<ChatToolsSnapshot>;
    promise = Promise.resolve()
      .then(() => loadPrefs())
      .then((prefs) => {
        const normalized = normalizeChatToolsPreferences(prefs);
        this.prefsCache.set(key, this.snapshotCopy(normalized));
        return normalized;
      })
      .finally(() => {
        if (this.prefsInflight.get(key) === promise) this.prefsInflight.delete(key);
      });
    this.prefsInflight.set(key, promise);
    return promise;
  }

  private async catalogForSend(
    identity: ChatToolsIdentity,
    preferences: ChatToolsSnapshot,
    loadCatalog: () => Promise<ToolsCatalog>
  ): Promise<ToolsCatalog | null> {
    if (!isRestrictiveToolsPreset(preferences.toolsPreset)) {
      return this.catalogFor(identity);
    }
    // Restrictive sends must see the current project MCP list, not an indefinite UI
    // cache; a failed refresh blocks the send even if an older catalog is cached.
    const catalog = await this.ensureCatalog(identity, () => loadCatalog(), { force: true });
    if (!catalog) {
      throw new Error(
        `Tools catalog unavailable for the "${preferences.toolsPreset}" preset; refusing ` +
          `to send because this chat's tool filter cannot be resolved safely. Retry once ` +
          `the tools catalog loads, or switch the chat to the "All" tools preset.`
      );
    }
    return catalog;
  }

  private toPreferences(snapshot: ChatToolsSnapshot): ChatToolsPreferences {
    return {
      toolsPreset: snapshot.toolsPreset,
      disabledTools: [...snapshot.disabledTools],
    };
  }

  private snapshotCopy(snapshot: ChatToolsSnapshot): ChatToolsSnapshot {
    return {
      toolsPreset: snapshot.toolsPreset,
      disabledTools: [...snapshot.disabledTools],
    };
  }
}
