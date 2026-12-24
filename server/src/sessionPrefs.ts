import { normalizeTrustMode, type TrustModeValue } from "./sessionTrust.js";

/* -------------------------------------------------------------------------- */
/* Shared tools catalog contract                                              */
/* -------------------------------------------------------------------------- */

export interface ToolCatalogMcpServer {
  name: string;
  status: string;
  prefix: string;
}

export interface ToolCatalogGroup {
  id: string;
  label: string;
  patterns: string[];
}

export interface ToolsCatalog {
  mcpServers: ToolCatalogMcpServer[];
  groups: ToolCatalogGroup[];
}

export interface ToolsCatalogOptions {
  engineUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Already-generated cfg.opencodeConfigPath MCP keys (names only). */
  configuredNames?: string[];
}

export const TOOL_GROUPS: ToolCatalogGroup[] = [
  { id: "ctx", label: "Context", patterns: ["ctx_*"] },
  { id: "subagents", label: "Subagents", patterns: ["task"] },
  { id: "edit", label: "File Edits", patterns: ["edit", "write", "apply_patch"] },
  { id: "web", label: "Web", patterns: ["websearch", "webfetch"] },
  { id: "shell", label: "Shell", patterns: ["bash"] },
];

const SAFE_MCP_STATUSES = new Set([
  "connected",
  "disconnected",
  "enabled",
  "disabled",
  "failed",
  "error",
  "pending",
  "starting",
  "stopped",
  "offline",
  "online",
  "unknown",
]);

const PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MCP_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/;
const TOOL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\*?$/;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function safeMcpName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  if (!name || !MCP_NAME_RE.test(name) || PROTO_KEYS.has(name)) return null;
  return name;
}

function normalizeStatus(value: unknown): string {
  if (typeof value === "boolean") return value ? "enabled" : "disabled";
  if (typeof value !== "string") return "unknown";
  const status = value.trim().toLowerCase();
  return SAFE_MCP_STATUSES.has(status) ? status : "unknown";
}

function collectMcpServers(payload: unknown): ToolCatalogMcpServer[] {
  const root = asRecord(payload);
  let source: unknown = payload;

  if (root) {
    if (typeof root.name === "string" || typeof root.id === "string") {
      source = [root];
    } else if (root.mcp !== undefined) {
      source = root.mcp;
    } else if (root.servers !== undefined) {
      source = root.servers;
    } else if (root.data !== undefined) {
      source = root.data;
    }
  }

  let entries: unknown[] = [];
  if (Array.isArray(source)) {
    entries = source;
  } else {
    const map = asRecord(source);
    if (map) {
      entries = Object.entries(map).map(([name, value]) => ({
        name,
        ...(asRecord(value) ?? {}),
      }));
    }
  }

  const seen = new Set<string>();
  const out: ToolCatalogMcpServer[] = [];
  for (const entry of entries) {
    const rec = asRecord(entry);
    if (!rec) continue;
    const name = safeMcpName(rec.name ?? rec.id ?? rec.server);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push({
      name,
      status: normalizeStatus(rec.status ?? rec.state ?? rec.enabled),
      prefix: `${name}_*`,
    });
  }
  return out;
}

/**
 * Read-only projection of the runtime engine MCP list. Only safe name/status/
 * prefix fields are returned: env, commands, URLs, headers and error payloads
 * are never forwarded. Falls back to already-configured MCP names when the
 * runtime engine is offline/unavailable.
 *
 * CRITICAL (OpenCode 1.19.6): NEVER pass an aborting `AbortSignal` to `GET /mcp`.
 * Cold-starting 8+ MCP servers for a new project directory takes 3–8 s; if the
 * client aborts mid-init, OpenCode caches the rejected AbortError (`HTTP 499`)
 * inside `Instance.state()` and immediately aborts EVERY subsequent prompt in
 * that project until `/instance/dispose` is called. Use a non-aborting race so
 * the engine finishes initializing cleanly even when Studio returns the fallback.
 */
export async function buildToolsCatalog(
  directory: string | null,
  opts: ToolsCatalogOptions
): Promise<ToolsCatalog> {
  const groups = TOOL_GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    patterns: [...group.patterns],
  }));

  let runtime: ToolCatalogMcpServer[] = [];
  try {
    const base = opts.engineUrl.replace(/\/+$/, "");
    const query = directory ? `?directory=${encodeURIComponent(directory)}` : "";
    const doFetch = opts.fetchImpl ?? fetch;
    const timeoutMs = opts.timeoutMs ?? 1500;
    const fetchPromise = Promise.resolve()
      .then(() => doFetch(`${base}/mcp${query}`))
      .then(async (response) => {
        if (!response.ok) return [] as ToolCatalogMcpServer[];
        return collectMcpServers(await response.json());
      })
      .catch(() => [] as ToolCatalogMcpServer[]);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<ToolCatalogMcpServer[]>((resolve) => {
      timer = setTimeout(() => resolve([]), timeoutMs);
    });

    try {
      runtime = await Promise.race([fetchPromise, timeoutPromise]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    runtime = [];
  }

  let mcpServers = runtime;
  if (mcpServers.length === 0) {
    const seen = new Set<string>();
    mcpServers = [];
    for (const candidate of opts.configuredNames ?? []) {
      const name = safeMcpName(candidate);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      mcpServers.push({ name, status: "configured", prefix: `${name}_*` });
    }
  }

  mcpServers.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { mcpServers, groups };
}

/* -------------------------------------------------------------------------- */
/* Session preferences                                                        */
/* -------------------------------------------------------------------------- */

export const TOOLS_PRESETS = ["all", "no-mcp", "lite", "custom"] as const;
export type ToolsPreset = (typeof TOOLS_PRESETS)[number];
const TOOLS_PRESET_SET = new Set<string>(TOOLS_PRESETS);

export interface SessionPrefsEntry {
  sessionId: string;
  updatedAt: number;
  [key: string]: unknown;
}

const MAX_DISABLED_TOOLS = 100;

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** Trim, validate, dedupe (case-sensitive) and bound a disabled-tools list. */
export function normalizeToolList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    if (CONTROL_CHARS_RE.test(item)) continue;
    const tool = item.trim();
    if (!tool || tool.length > 64) continue;
    if (PROTO_KEYS.has(tool)) continue;
    if (!TOOL_ID_RE.test(tool)) continue;
    if (seen.has(tool)) continue;
    seen.add(tool);
    out.push(tool);
    if (out.length >= MAX_DISABLED_TOOLS) break;
  }
  return out;
}

function boundedAutoCompact(raw: unknown): { enabled: boolean; thresholdPct: number } | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  if (typeof rec.enabled !== "boolean" || typeof rec.thresholdPct !== "number") return null;
  return {
    enabled: rec.enabled,
    thresholdPct: Math.min(90, Math.max(5, Math.round(rec.thresholdPct))),
  };
}

/** Returns a legacy-compatible prefs object with tool defaults filled in. */
export function withSessionPrefsDefaults(entry: unknown): SessionPrefsEntry | null {
  const rec = asRecord(entry);
  if (!rec) return null;
  const out: SessionPrefsEntry = { ...rec } as SessionPrefsEntry;
  out.sessionId = typeof rec.sessionId === "string" ? rec.sessionId : "";
  out.updatedAt = typeof rec.updatedAt === "number" ? rec.updatedAt : 0;
  if (typeof rec.toolsPreset !== "string" || !TOOLS_PRESET_SET.has(rec.toolsPreset)) {
    out.toolsPreset = "all";
  }
  out.disabledTools = normalizeToolList(rec.disabledTools);
  // Sticky "tools filter was ever applied" marker: legacy/partial files default
  // to false, while an existing true value survives reloads and partial merges.
  out.toolsFilterApplied = rec.toolsFilterApplied === true;
  return out;
}

/** Explicit validation for the tools-specific fields of a PUT body. */
export function validateSessionPrefsPatch(body: Record<string, unknown>): string | null {
  if (!asRecord(body)) return "Body must be a JSON object";
  if (hasOwn(body, "toolsPreset")) {
    const preset = body.toolsPreset;
    if (typeof preset !== "string" || !TOOLS_PRESET_SET.has(preset)) {
      return "Invalid toolsPreset: expected one of all, no-mcp, lite, custom";
    }
  }
  if (hasOwn(body, "disabledTools") && !Array.isArray(body.disabledTools)) {
    return "Invalid disabledTools: expected an array of tool IDs or prefixes";
  }
  if (hasOwn(body, "toolsFilterApplied") && typeof body.toolsFilterApplied !== "boolean") {
    return "Invalid toolsFilterApplied: expected a boolean";
  }
  return null;
}

/**
 * Merge a partial prefs patch into the previous entry. Unknown/legacy fields
 * are preserved, and omitting a tools field never erases its saved value.
 */
export function mergeSessionPrefs(
  prevRaw: unknown,
  body: Record<string, unknown>
): SessionPrefsEntry {
  const prev = asRecord(prevRaw);
  const next: SessionPrefsEntry = prev ? ({ ...prev } as SessionPrefsEntry) : ({} as SessionPrefsEntry);

  if (typeof body.sessionId === "string" && body.sessionId.trim()) {
    next.sessionId = body.sessionId.trim();
  } else if (typeof next.sessionId !== "string") {
    next.sessionId = "";
  }
  next.updatedAt = Date.now();

  if (
    body.model &&
    typeof body.model === "object" &&
    typeof (body.model as { providerID?: unknown }).providerID === "string" &&
    typeof (body.model as { modelID?: unknown }).modelID === "string"
  ) {
    const model = body.model as { providerID: string; modelID: string };
    if (model.providerID.trim() && model.modelID.trim()) {
      next.model = { providerID: model.providerID.trim(), modelID: model.modelID.trim() };
    }
  }
  if (typeof body.reasoningEffort === "string" && body.reasoningEffort.trim()) {
    next.reasoningEffort = body.reasoningEffort.trim().slice(0, 40);
  }
  if (typeof body.agent === "string" && body.agent.trim()) {
    next.agent = body.agent.trim().slice(0, 60);
  }
  {
    const trustMode: TrustModeValue | undefined = normalizeTrustMode(body.trustMode);
    if (trustMode) next.trustMode = trustMode;
  }
  if (body.autoCompact && typeof body.autoCompact === "object") {
    const autoCompact = boundedAutoCompact(body.autoCompact);
    if (autoCompact) next.autoCompact = autoCompact;
  }
  if (body.autoCompactByModel && typeof body.autoCompactByModel === "object") {
    const merged: Record<string, { enabled: boolean; thresholdPct: number }> = {
      ...((prev?.autoCompactByModel as Record<string, { enabled: boolean; thresholdPct: number }>) || {}),
    };
    for (const [rawKey, rawVal] of Object.entries(
      body.autoCompactByModel as Record<string, unknown>
    )) {
      const key = rawKey.trim().slice(0, 180);
      if (!key || !key.includes("/")) continue;
      const value = boundedAutoCompact(rawVal);
      if (value) merged[key] = value;
    }
    const boundedKeys = Object.keys(merged).slice(-64);
    const bounded: Record<string, { enabled: boolean; thresholdPct: number }> = {};
    for (const key of boundedKeys) bounded[key] = merged[key];
    next.autoCompactByModel = bounded;
  }

  if (hasOwn(body, "toolsPreset")) {
    next.toolsPreset = body.toolsPreset as ToolsPreset;
  } else if (typeof next.toolsPreset !== "string" || !TOOLS_PRESET_SET.has(next.toolsPreset)) {
    next.toolsPreset = "all";
  }

  if (hasOwn(body, "disabledTools")) {
    next.disabledTools = normalizeToolList(body.disabledTools);
  } else {
    next.disabledTools = normalizeToolList(next.disabledTools);
  }

  // Monotonic sticky marker: once a chat has applied a tools filter it stays
  // true. A stale `false` from another pane/session snapshot can never erase it.
  next.toolsFilterApplied =
    prev?.toolsFilterApplied === true || body.toolsFilterApplied === true;

  return next;
}

/* -------------------------------------------------------------------------- */
/* Tools reset safety                                                         */
/* -------------------------------------------------------------------------- */

export interface ToolsResetSafetyOptions {
  engineUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const RESET_SENSITIVE_PERMISSIONS = ["edit", "bash", "external_directory"] as const;
const SAFE_PERMISSION_ACTIONS = new Set(["ask", "deny"]);

function normalizePermissionAction(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const action = value.trim().toLowerCase();
  return action === "ask" || action === "deny" || action === "allow" ? action : null;
}

/**
 * Fail-closed permission value check. Scalars must resolve to ask/deny.
 * Nested command/path maps are safe only when every reachable rule is ask/deny:
 * a single allow rule could let a concrete command/path bypass the baseline.
 */
function isSafePermissionValue(value: unknown, depth = 0): boolean {
  if (depth > 4) return false;
  if (typeof value === "string") {
    const action = normalizePermissionAction(value);
    return action !== null && SAFE_PERMISSION_ACTIONS.has(action);
  }
  const rec = asRecord(value);
  if (!rec) return false;
  const keys = Object.keys(rec);
  if (keys.length === 0) return false;
  for (const key of keys) {
    if (PROTO_KEYS.has(key)) return false;
    if (!isSafePermissionValue(rec[key], depth + 1)) return false;
  }
  return true;
}

/** Resolve a permission by last-matching key: `*` and the exact tool name. */
function resolvePermissionValue(
  permission: Record<string, unknown>,
  target: string
): { found: boolean; value: unknown } {
  let found = false;
  let value: unknown;
  for (const key of Object.keys(permission)) {
    if (key === "*" || key === target) {
      found = true;
      value = permission[key];
    }
  }
  return { found, value };
}

/**
 * Pure fail-closed evaluation of an effective OpenCode config payload. Safe
 * means edit/bash/external_directory all resolve to ask or deny after the
 * session permission override is removed. Missing/unknown permission data is
 * never assumed safe.
 */
export function evaluateToolsResetSafety(payload: unknown): boolean {
  const root = asRecord(payload);
  if (!root) return false;
  const config = asRecord(root.config) ?? root;
  if (!config || !hasOwn(config, "permission")) return false;

  const permission = config.permission;
  if (typeof permission === "string") return isSafePermissionValue(permission);
  const permissionMap = asRecord(permission);
  if (!permissionMap) return false;

  for (const target of RESET_SENSITIVE_PERMISSIONS) {
    const resolved = resolvePermissionValue(permissionMap, target);
    if (!resolved.found || !isSafePermissionValue(resolved.value)) return false;
  }
  return true;
}

/**
 * Read-only effective-config probe for the reset fallback. Query is forwarded
 * verbatim to the engine; any auth error, timeout, non-2xx, malformed JSON or
 * unsafe/unknown permission shape degrades to `false`. Raw config is never
 * returned or logged.
 */
export async function checkToolsResetSafety(
  directory: string | null,
  opts: ToolsResetSafetyOptions
): Promise<boolean> {
  try {
    const base = opts.engineUrl.replace(/\/+$/, "");
    const query = directory ? `?directory=${encodeURIComponent(directory)}` : "";
    const doFetch = opts.fetchImpl ?? fetch;
    const timeoutMs = opts.timeoutMs ?? 8000;
    const fetchPromise = Promise.resolve()
      .then(() => doFetch(`${base}/config${query}`))
      .then(async (response) => {
        if (!response.ok) return false;
        return evaluateToolsResetSafety(await response.json());
      })
      .catch(() => false);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });

    try {
      return await Promise.race([fetchPromise, timeoutPromise]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    return false;
  }
}
