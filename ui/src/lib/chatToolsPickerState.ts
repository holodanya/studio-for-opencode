import type { ToolsCatalog } from "./types";

/**
 * Pure state helpers for ChatToolsPicker.
 *
 * Semantics: entries in `disabledTools` are *disabled* ids/prefixes, so a
 * checkbox is checked when the tool/group is **enabled**. An entry may be an
 * exact id (`bash`, `mcp_alpha_*`) or a wildcard prefix (`ctx_*`). Catalog MCP
 * prefixes already carry their trailing `_*` (server: `${name}_*`).
 *
 * Wildcard coverage only understands trailing-`*` prefixes; casing is always
 * preserved. Unknown custom ids/prefixes that do not intersect the toggled
 * target are kept verbatim. When enabling a target that sits under a broader
 * wildcard, the broad wildcard is removed and the known catalog tokens it
 * covered (except the target) are materialised as exact disabled entries so
 * sibling MCPs stay disabled. Unknown tokens hidden under a removed broad
 * wildcard necessarily become enabled — there is no "enable list" to override
 * a wildcard, and keeping the wildcard would make re-enabling impossible.
 */

export type GroupToggleState = "on" | "off" | "mixed";

// Canonical tool-id rules mirrored from `server/src/sessionPrefs.ts` and
// `chatToolsFilter.normalizeDisabledTools`. Kept local (rather than imported)
// because Node's type-stripping test runner cannot resolve extensionless
// relative imports, and importing `./chatToolsFilter.ts` is rejected by tsc.
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_DISABLED_TOOLS = 100;
const MAX_TOOL_ID_LENGTH = 64;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const TOOL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\*?$/;

function isCanonicalToolId(value: string): boolean {
  if (!value || value.length > MAX_TOOL_ID_LENGTH) return false;
  if (FORBIDDEN_KEYS.has(value)) return false;
  return TOOL_ID_RE.test(value);
}

/**
 * Trim/validate/dedupe without mutating the caller, using the same rules as
 * the server (raw control chars rejected before trim, canonical charset,
 * case-sensitive dedupe, max 100 entries). Inputs are normally already
 * validated upstream; this keeps picker output identical to server reload.
 */
function dedupeTools(list: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    if (typeof raw !== "string") continue;
    if (CONTROL_CHARS.test(raw)) continue;
    const value = raw.trim();
    if (!isCanonicalToolId(value) || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
    if (out.length >= MAX_DISABLED_TOOLS) break;
  }
  return out;
}

function isWildcard(entry: string): boolean {
  return entry.length > 1 && entry.endsWith("*");
}

function wildcardBase(entry: string): string {
  return entry.slice(0, -1);
}

/** True when a single disabled entry disables the concrete token. */
export function entryCoversToken(entry: string, token: string): boolean {
  if (!entry || !token) return false;
  if (entry === token) return true;
  if (!isWildcard(entry)) return false;
  return token.startsWith(wildcardBase(entry));
}

/** True when a disabled entry and a catalog group pattern can affect each other. */
function patternsOverlap(entry: string, pattern: string): boolean {
  if (!entry || !pattern) return false;
  if (entry === pattern) return true;
  const entryWild = isWildcard(entry);
  const patternWild = isWildcard(pattern);
  if (entryWild && patternWild) {
    const a = wildcardBase(entry);
    const b = wildcardBase(pattern);
    return a.startsWith(b) || b.startsWith(a);
  }
  if (entryWild) return pattern.startsWith(wildcardBase(entry));
  if (patternWild) return entry.startsWith(wildcardBase(pattern));
  return false;
}

/** Does the toggle target fully cover (and therefore remove) this entry? */
function targetCoversEntry(target: string, entry: string): boolean {
  if (target === entry) return true;
  if (!isWildcard(target)) return false;
  const base = wildcardBase(target);
  const entryBase = isWildcard(entry) ? wildcardBase(entry) : entry;
  return entryBase.startsWith(base);
}

/** True when any effective disabled entry disables the concrete tool token. */
export function isToolDisabled(disabled: string[], token: string): boolean {
  if (!token) return false;
  return disabled.some((entry) => entryCoversToken(entry, token));
}

/**
 * Group checkbox state. `mixed` means some patterns are enabled and others
 * disabled; clicking a mixed group enables all of it.
 */
export function groupToggleState(disabled: string[], patterns: string[]): GroupToggleState {
  const list = Array.isArray(patterns) ? patterns.filter(Boolean) : [];
  if (list.length === 0) return "on";
  let on = 0;
  let off = 0;
  for (const pattern of list) {
    if (disabled.some((entry) => patternsOverlap(entry, pattern))) off += 1;
    else on += 1;
  }
  if (off === 0) return "on";
  if (on === 0) return "off";
  return "mixed";
}

/** Known concrete ids that a broad wildcard may cover, sourced from the catalog. */
function knownCatalogTokens(catalog?: ToolsCatalog): string[] {
  if (!catalog) return [];
  const out = new Set<string>();
  for (const server of catalog.mcpServers ?? []) {
    const raw = server?.prefix;
    if (typeof raw !== "string" || CONTROL_CHARS.test(raw)) continue;
    const prefix = raw.trim();
    if (isCanonicalToolId(prefix)) out.add(prefix);
  }
  for (const group of catalog.groups ?? []) {
    for (const pattern of group?.patterns ?? []) {
      // Exact patterns can be safely re-added as disabled; wildcards cannot.
      if (!pattern || isWildcard(pattern)) continue;
      const value = pattern.trim();
      if (isCanonicalToolId(value)) out.add(value);
    }
  }
  return [...out];
}

/**
 * Removes every disabled entry that covers any target, expanding broader
 * wildcards into exact disabled tokens for known catalog siblings. Never
 * mutates the input.
 */
function enableTargets(
  disabled: string[],
  targets: string[],
  catalog?: ToolsCatalog
): string[] {
  const cleanTargets = targets.filter(Boolean);
  if (cleanTargets.length === 0) return dedupeTools(disabled);

  const known = knownCatalogTokens(catalog);
  const next: string[] = [];

  for (const entry of disabled) {
    if (!cleanTargets.some((target) => patternsOverlap(entry, target))) {
      next.push(entry);
      continue;
    }
    if (cleanTargets.some((target) => targetCoversEntry(target, entry))) {
      continue;
    }
    // Broader wildcard: keep the known siblings it covered disabled.
    if (isWildcard(entry)) {
      const base = wildcardBase(entry);
      for (const token of known) {
        if (token === entry || !entryCoversToken(entry, token)) continue;
        if (cleanTargets.some((target) => entryCoversToken(target, token))) continue;
        next.push(token);
      }
    }
  }

  return dedupeTools(next);
}

/**
 * Toggles a catalog group. Checked (on) groups get disabled by adding their
 * patterns; off/mixed groups are fully enabled.
 */
export function toggleGroupDisabledTools(
  disabled: string[],
  patterns: string[],
  catalog?: ToolsCatalog
): string[] {
  const current = dedupeTools(disabled);
  const list = dedupeTools((patterns ?? []).filter(Boolean));
  if (list.length === 0) return current;

  if (groupToggleState(current, list) === "on") {
    return dedupeTools([...current, ...list]);
  }
  return enableTargets(current, list, catalog);
}

/**
 * Toggles one MCP server token. Enabling one row under a broad wildcard keeps
 * the other catalog MCPs disabled via materialised exact prefixes.
 */
export function toggleMcpDisabledTools(
  disabled: string[],
  token: string,
  catalog?: ToolsCatalog
): string[] {
  const current = dedupeTools(disabled);
  // Validate the raw token before trim so "tool\n"/"x\t" cannot sneak in.
  if (typeof token !== "string" || CONTROL_CHARS.test(token)) return current;
  const clean = token.trim();
  if (!isCanonicalToolId(clean)) return current;

  if (!isToolDisabled(current, clean)) {
    return dedupeTools([...current, clean]);
  }
  return enableTargets(current, [clean], catalog);
}


/** Mirrors the orchestrator agent normalization used by the request guard. */
export function isOrchestratorAgent(agent?: string): boolean {
  return String(agent ?? "").trim().toLowerCase() === "orchestrator";
}
