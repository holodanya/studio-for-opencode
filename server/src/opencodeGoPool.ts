import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readJsonStrict, writeJsonAtomic } from "./config.js";
import { loadOpenCodeAuthEntries, parseOpenCodeGoQuota, type QuotaWindow } from "./quotas.js";

/**
 * OpenCode Go key pool.
 *
 * One subscription is still stored in OpenCode's auth store (so the provider is
 * connected); the pool adds extra keys and the local proxy picks the first
 * eligible one. Keys are never returned to the UI in plain text.
 */

export const GO_POOL_FILE_NAME = "opencode-go-pool.json";
const DEFAULT_THRESHOLD_PCT = 99;
const USAGE_URL = "https://opencode.ai/zen/go/v1/usage";
const DEFAULT_EXHAUST_MS = 5 * 60_000;
const AUTH_ERROR_EXHAUST_MS = 60 * 60_000;
const REFRESH_MIN_INTERVAL_MS = 45_000;
const USAGE_TIMEOUT_MS = 8_000;

export interface GoPoolKeyRecord {
  id: string;
  label: string;
  key: string;
  createdAt: string;
  addedFrom?: "auth" | "ui";
  lastCheckedAt?: string | null;
  plan?: string | null;
  windows?: QuotaWindow[];
  note?: string | null;
  exhaustedUntil?: string | null;
  lastError?: string | null;
  lastErrorAt?: string | null;
}

export interface GoPoolFile {
  version: 1;
  enabled: boolean;
  thresholdPct: number;
  keys: GoPoolKeyRecord[];
}

export interface GoPoolKeyView {
  id: string;
  label: string;
  maskedKey: string;
  active: boolean;
  plan: string | null;
  windows: QuotaWindow[];
  note: string | null;
  exhaustedUntil: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
}

export interface GoPoolStatus {
  enabled: boolean;
  thresholdPct: number;
  activeId: string | null;
  keys: GoPoolKeyView[];
  lastRefreshAt: string | null;
  nextResetAt: string | null;
}

let configuredStateDir: string | null = null;
let lastRefreshAt: string | null = null;
let refreshInFlight: Promise<void> | null = null;

export function configureGoPool(stateDir: string): void {
  configuredStateDir = stateDir;
}

export function goPoolFilePath(): string {
  const dir = configuredStateDir || path.join(process.cwd(), "state");
  return path.join(dir, GO_POOL_FILE_NAME);
}

function nowIso(): string {
  return new Date().toISOString();
}

function keyId(key: string): string {
  return `go_${crypto.createHash("sha256").update(key).digest("hex").slice(0, 10)}`;
}

export function maskGoKey(key: string): string {
  const clean = String(key || "").trim();
  if (!clean) return "";
  if (clean.length <= 10) return `${clean.slice(0, 2)}…${clean.slice(-2)}`;
  return `${clean.slice(0, 6)}…${clean.slice(-4)}`;
}

function normalizeKey(raw: unknown, index: number): GoPoolKeyRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const key = typeof rec.key === "string" ? rec.key.trim() : "";
  if (!key) return null;
  const id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : keyId(key);
  const label =
    typeof rec.label === "string" && rec.label.trim()
      ? rec.label.trim().slice(0, 60)
      : `Subscription ${index + 1}`;
  return {
    id,
    label,
    key,
    createdAt: typeof rec.createdAt === "string" ? rec.createdAt : nowIso(),
    ...(rec.addedFrom === "auth" || rec.addedFrom === "ui"
      ? { addedFrom: rec.addedFrom }
      : {}),
    lastCheckedAt: typeof rec.lastCheckedAt === "string" ? rec.lastCheckedAt : null,
    plan: typeof rec.plan === "string" ? rec.plan : null,
    windows: Array.isArray(rec.windows) ? (rec.windows as QuotaWindow[]) : [],
    note: typeof rec.note === "string" ? rec.note : null,
    exhaustedUntil: typeof rec.exhaustedUntil === "string" ? rec.exhaustedUntil : null,
    lastError: typeof rec.lastError === "string" ? rec.lastError : null,
    lastErrorAt: typeof rec.lastErrorAt === "string" ? rec.lastErrorAt : null,
  };
}

function normalizePool(raw: GoPoolFile): GoPoolFile {
  const keys: GoPoolKeyRecord[] = [];
  const seen = new Set<string>();
  for (const [index, item] of (Array.isArray(raw.keys) ? raw.keys : []).entries()) {
    const key = normalizeKey(item, index);
    if (!key || seen.has(key.id)) continue;
    seen.add(key.id);
    keys.push(key);
  }
  return {
    version: 1,
    enabled: raw.enabled === true,
    thresholdPct:
      typeof raw.thresholdPct === "number" && Number.isFinite(raw.thresholdPct)
        ? Math.min(100, Math.max(50, Math.round(raw.thresholdPct)))
        : DEFAULT_THRESHOLD_PCT,
    keys,
  };
}

function readPoolStrict(): { pool: GoPoolFile | null; error: string | null } {
  const file = goPoolFilePath();
  if (!fs.existsSync(file)) return { pool: null, error: null };
  const loaded = readJsonStrict<GoPoolFile>(file);
  if (!loaded.ok) {
    return { pool: null, error: loaded.error || "Pool file is unreadable" };
  }
  return { pool: normalizePool(loaded.data), error: null };
}

function savePool(pool: GoPoolFile): void {
  writeJsonAtomic(goPoolFilePath(), pool);
  try {
    if (process.platform !== "win32") fs.chmodSync(goPoolFilePath(), 0o600);
  } catch {
    // best effort on POSIX
  }
}

export function ensureGoPoolSeeded(): GoPoolFile {
  const existing = readPoolStrict();
  if (existing.pool) return existing.pool;

  const pool: GoPoolFile = {
    version: 1,
    enabled: false,
    thresholdPct: DEFAULT_THRESHOLD_PCT,
    keys: [],
  };
  const auth = loadOpenCodeAuthEntries();
  const go = auth["opencode-go"];
  const key = go && typeof go.key === "string" ? go.key.trim() : "";
  if (key) {
    pool.keys.push({
      id: keyId(key),
      label: "Subscription 1",
      key,
      createdAt: nowIso(),
      addedFrom: "auth",
      windows: [],
      lastCheckedAt: null,
      plan: null,
      note: null,
      exhaustedUntil: null,
      lastError: null,
      lastErrorAt: null,
    });
    savePool(pool);
  }
  return pool;
}

export function listGoPoolKeysForEngineAuth(): string[] {
  return ensureGoPoolSeeded().keys.map((k) => k.key);
}

export function addGoPoolKey(label: string, key: string): GoPoolFile {
  const clean = String(key || "").trim();
  if (!clean) throw new Error("API key is required");
  if (clean.length < 8) throw new Error("API key looks too short");
  const pool = ensureGoPoolSeeded();
  if (pool.keys.some((k) => k.key === clean || k.id === keyId(clean))) {
    throw new Error("This key is already in the pool");
  }
  pool.keys.push({
    id: keyId(clean),
    label:
      String(label || "").trim().slice(0, 60) ||
      `Subscription ${pool.keys.length + 1}`,
    key: clean,
    createdAt: nowIso(),
    addedFrom: "ui",
    windows: [],
    lastCheckedAt: null,
    plan: null,
    note: null,
    exhaustedUntil: null,
    lastError: null,
    lastErrorAt: null,
  });
  // Two or more keys = automatic failover; the engine reload is requested by the caller.
  if (pool.keys.length >= 2) pool.enabled = true;
  savePool(pool);
  return pool;
}

export function removeGoPoolKey(id: string): GoPoolFile {
  const pool = ensureGoPoolSeeded();
  const next = pool.keys.filter((k) => k.id !== id);
  if (next.length === pool.keys.length) throw new Error("Key not found");
  pool.keys = next;
  if (pool.keys.length < 2) pool.enabled = false;
  savePool(pool);
  return pool;
}

export function preferGoPoolKey(id: string): GoPoolFile {
  const pool = ensureGoPoolSeeded();
  const index = pool.keys.findIndex((k) => k.id === id);
  if (index === -1) throw new Error("Key not found");
  if (index > 0) {
    const [key] = pool.keys.splice(index, 1);
    pool.keys.unshift(key);
    savePool(pool);
  }
  return pool;
}

export function clearGoPoolCooldowns(): GoPoolFile {
  const pool = ensureGoPoolSeeded();
  for (const key of pool.keys) {
    key.exhaustedUntil = null;
    key.lastError = null;
    key.lastErrorAt = null;
  }
  savePool(pool);
  return pool;
}

export function setGoPoolEnabled(enabled: boolean): GoPoolFile {
  const pool = ensureGoPoolSeeded();
  if (enabled && pool.keys.length === 0) {
    throw new Error("Add at least one OpenCode Go key before enabling failover");
  }
  pool.enabled = Boolean(enabled);
  savePool(pool);
  return pool;
}

function isExhausted(key: GoPoolKeyRecord, now = Date.now()): boolean {
  if (!key.exhaustedUntil) return false;
  const until = Date.parse(key.exhaustedUntil);
  return Number.isFinite(until) && until > now;
}

export function pickGoPoolKey(
  excludeIds: Set<string> = new Set()
): GoPoolKeyRecord | null {
  const pool = ensureGoPoolSeeded();
  const now = Date.now();
  for (const key of pool.keys) {
    if (!key.key || excludeIds.has(key.id) || isExhausted(key, now)) continue;
    return key;
  }
  return null;
}

export function markGoPoolKeyExhausted(id: string, untilMs: number, reason: string): void {
  const pool = ensureGoPoolSeeded();
  const key = pool.keys.find((k) => k.id === id);
  if (!key) return;
  const until = Math.max(Date.now() + 1_000, untilMs);
  const prev = key.exhaustedUntil ? Date.parse(key.exhaustedUntil) : 0;
  if (!Number.isFinite(prev) || prev < until) {
    key.exhaustedUntil = new Date(until).toISOString();
  }
  key.lastError = String(reason || "Quota exhausted").slice(0, 240);
  key.lastErrorAt = nowIso();
  savePool(pool);
}

export function markGoPoolKeyAuthError(id: string, reason = "Key rejected by upstream"): void {
  markGoPoolKeyExhausted(id, Date.now() + AUTH_ERROR_EXHAUST_MS, reason);
}

function earliestReset(pool: GoPoolFile): string | null {
  const times = pool.keys
    .map((k) => (k.exhaustedUntil ? Date.parse(k.exhaustedUntil) : NaN))
    .filter((n) => Number.isFinite(n) && n > Date.now());
  if (times.length === 0) return null;
  return new Date(Math.min(...times)).toISOString();
}

export function getGoPoolStatus(): GoPoolStatus {
  const pool = ensureGoPoolSeeded();
  const active = pickGoPoolKey();
  return {
    enabled: pool.enabled,
    thresholdPct: pool.thresholdPct,
    activeId: active?.id ?? null,
    keys: pool.keys.map((k) => ({
      id: k.id,
      label: k.label,
      maskedKey: maskGoKey(k.key),
      active: Boolean(active && active.id === k.id),
      plan: k.plan || null,
      windows: Array.isArray(k.windows) ? k.windows : [],
      note: k.note || null,
      exhaustedUntil: k.exhaustedUntil || null,
      lastCheckedAt: k.lastCheckedAt || null,
      lastError: k.lastError || null,
    })),
    lastRefreshAt,
    nextResetAt: earliestReset(pool),
  };
}

async function fetchUsage(
  key: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null; error: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), USAGE_TIMEOUT_MS);
  try {
    const res = await fetchImpl(USAGE_URL, {
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
        "User-Agent": "Studio-for-OpenCode/1.0",
      },
      signal: controller.signal,
    });
    let data: Record<string, unknown> | null = null;
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      data = null;
    }
    return {
      ok: res.ok,
      status: res.status,
      data,
      error: res.ok ? null : `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err instanceof Error ? err.message : "usage request failed",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Refreshes per-key quota windows and preemptively marks keys exhausted when any
 * window reaches the pool threshold. The proxy handles 429/401 immediately;
 * this poller is the "switch before the next turn fails" path.
 */
export async function refreshGoPoolQuotas(
  force = false,
  options: { fetchImpl?: typeof fetch } = {}
): Promise<void> {
  if (refreshInFlight) return refreshInFlight;
  if (!force && lastRefreshAt) {
    const age = Date.parse(lastRefreshAt);
    if (Number.isFinite(age) && Date.now() - age < REFRESH_MIN_INTERVAL_MS) return;
  }

  const fetchImpl = options.fetchImpl ?? fetch;

  refreshInFlight = (async () => {
    const initialPool = ensureGoPoolSeeded();
    if (initialPool.keys.length === 0) {
      lastRefreshAt = nowIso();
      return;
    }

    // Snapshot key ids/secrets before awaiting network I/O so we can re-read the
    // latest on-disk pool afterwards and never clobber concurrent add/remove/prefer
    // or clear-cooldown mutations.
    const snapshot = initialPool.keys.map((k) => ({ id: k.id, key: k.key }));
    const results = new Map<
      string,
      { ok: boolean; status: number; data: Record<string, unknown> | null; error: string | null }
    >();

    await Promise.all(
      snapshot.map(async ({ id, key }) => {
        results.set(id, await fetchUsage(key, fetchImpl));
      })
    );

    const latest = ensureGoPoolSeeded();
    const threshold = latest.thresholdPct;
    const now = Date.now();

    for (const key of latest.keys) {
      const res = results.get(key.id);
      if (!res) continue;

      if (!res.ok || !res.data) {
        key.lastCheckedAt = nowIso();
        if (res.status === 401) {
          key.lastError = "Key rejected by usage endpoint (HTTP 401)";
          key.lastErrorAt = nowIso();
          const prev = key.exhaustedUntil ? Date.parse(key.exhaustedUntil) : 0;
          const nextUntil = now + AUTH_ERROR_EXHAUST_MS;
          if (!Number.isFinite(prev) || prev < nextUntil) {
            key.exhaustedUntil = new Date(nextUntil).toISOString();
          }
        } else if (res.status === 403) {
          // Consistent with proxyOpenCodeGo: 403 may be WAF/route-specific, so never poison the pool.
          key.lastError = "Usage endpoint returned HTTP 403 (cooldown skipped)";
          key.lastErrorAt = nowIso();
        } else if (res.error) {
          key.lastError = `Usage check failed: ${res.error}`.slice(0, 240);
          key.lastErrorAt = nowIso();
        }
        continue;
      }

      const parsed = parseOpenCodeGoQuota(res.data);
      key.lastCheckedAt = nowIso();
      key.plan = parsed.plan || key.plan || null;
      key.windows = parsed.windows;
      key.note = parsed.note || null;

      const exhaustedWindows = parsed.windows.filter(
        (w) => Number.isFinite(w.percentUsed) && w.percentUsed >= threshold
      );
      if (exhaustedWindows.length > 0) {
        const resetTimes = exhaustedWindows
          .map((w) => (w.resetAt ? Date.parse(w.resetAt) : NaN))
          .filter((n) => Number.isFinite(n) && n > now);
        const until =
          resetTimes.length > 0 ? Math.max(...resetTimes) : now + DEFAULT_EXHAUST_MS;
        const prev = key.exhaustedUntil ? Date.parse(key.exhaustedUntil) : 0;
        if (!Number.isFinite(prev) || prev < until) {
          key.exhaustedUntil = new Date(until).toISOString();
        }
        key.lastError = `Quota window at ${Math.max(
          ...exhaustedWindows.map((w) => w.percentUsed)
        ).toFixed(1)}% (threshold ${threshold}%)`;
        key.lastErrorAt = nowIso();
        continue;
      }

      // A window reset or usage dropped: clear an expired time-based exhausted marker.
      if (key.exhaustedUntil) {
        const until = Date.parse(key.exhaustedUntil);
        if (!Number.isFinite(until) || until <= now) {
          key.exhaustedUntil = null;
          key.lastError = null;
        }
      } else if (key.lastError && /quota|limit/i.test(key.lastError)) {
        key.lastError = null;
      }
    }

    savePool(latest);
    lastRefreshAt = nowIso();
  })().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}
