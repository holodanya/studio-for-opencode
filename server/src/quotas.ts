import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { StudioConfig } from "./config.js";
import { listWorkspaceProjects } from "./projects.js";

export interface QuotaWindow {
  label: string;
  used: number | null;
  limit: number | null;
  remaining: number | null;
  /** 0..100 */
  percentUsed: number;
  unit: "percent" | "tokens" | "images" | "usd" | "credits";
  resetAt: string | null;
}

export interface QuotaBalance {
  label: string;
  amount: number | null;
  currency: string;
  formatted: string;
}

export interface ProviderLocalUsage {
  messages24h: number;
  messages7d: number;
  freshInput7d: number;
  cachedRead7d: number;
  output7d: number;
  reasoning7d: number;
  cost24h: number;
  cost7d: number;
  cacheHitPct: number;
}

export interface QuotaProbeOverrides {
  /** Raw key currently selected by the OpenCode Go pool (server-side only). */
  opencodeGo?: {
    id: string;
    label: string;
    maskedKey: string;
    key: string;
  } | null;
}

export interface ProviderQuotaCard {
  providerId: string;
  name: string;
  machineName: string;
  /** Which pooled subscription these windows belong to (OpenCode Go only). */
  activeSubscription?: { id: string; label: string; maskedKey: string } | null;
  connected: boolean;
  authType: "api" | "oauth" | "local" | "free" | "unknown";
  plan: string | null;
  status: "live" | "local_only" | "needs_admin_key" | "error";
  note: string | null;
  billingUrl: string | null;
  balances: QuotaBalance[];
  windows: QuotaWindow[];
  loadedModels?: string[];
  localUsage: ProviderLocalUsage;
}

export interface QuotasSnapshot {
  timestamp: string;
  machineName: string;
  providers: ProviderQuotaCard[];
  totals: {
    connectedCount: number;
    cost24h: number;
    cost7d: number;
    tokens7d: number;
    cachedRead7d: number;
    cacheHitPct: number;
  };
}

interface StoredAuthEntry {
  type?: string;
  key?: string;
  access?: string;
  refresh?: string;
  expires?: number;
  accountId?: string;
}

const BILLING_URLS: Record<string, string> = {
  "opencode-go": "https://opencode.ai/zen/go",
  opencode: "https://opencode.ai/zen",
  "nano-gpt": "https://nano-gpt.com/subscription",
  openai: "https://chatgpt.com/codex/settings/usage",
  venice: "https://venice.ai/settings/api",
  openrouter: "https://openrouter.ai/settings/credits",
  deepseek: "https://platform.deepseek.com/usage",
  google: "https://aistudio.google.com/spend",
  anthropic: "https://console.anthropic.com/settings/billing",
  xai: "https://console.x.ai/",
  groq: "https://console.groq.com/settings/limits",
};

const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  "opencode-go": "OpenCode Go",
  "nano-gpt": "NanoGPT",
  openai: "OpenAI (ChatGPT)",
  venice: "Venice AI",
  openrouter: "OpenRouter",
  deepseek: "DeepSeek",
  google: "Google Gemini",
  anthropic: "Anthropic Claude",
  lmstudio: "LM Studio",
  opencode: "OpenCode Free",
};

function emptyLocalUsage(): ProviderLocalUsage {
  return {
    messages24h: 0,
    messages7d: 0,
    freshInput7d: 0,
    cachedRead7d: 0,
    output7d: 0,
    reasoning7d: 0,
    cost24h: 0,
    cost7d: 0,
    cacheHitPct: 0,
  };
}

function toIso(val: unknown): string | null {
  if (typeof val === "string" && val.trim()) {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }
  if (typeof val === "number" && Number.isFinite(val) && val > 0) {
    const ms = val > 1e12 ? val : val * 1000;
    return new Date(ms).toISOString();
  }
  return null;
}

function clampPct(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, Math.round(n * 10) / 10));
}

function extractJwtAccountId(jwt?: string): string | null {
  if (!jwt) return null;
  const parts = jwt.split(".");
  if (parts.length < 2) return null;
  try {
    const json = Buffer.from(parts[1], "base64url").toString("utf8");
    const payload = JSON.parse(json) as Record<string, unknown>;
    const authClaim = payload["https://api.openai.com/auth"] as Record<string, unknown> | undefined;
    const id = authClaim?.chatgpt_account_id;
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 5000
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    let data: Record<string, unknown> | null = null;
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

// === Pure response parsers (exported for unit tests) ===

export function parseNanoGptQuota(
  usageData: Record<string, unknown> | null,
  balanceData: Record<string, unknown> | null
): { plan: string | null; balances: QuotaBalance[]; windows: QuotaWindow[]; note: string | null } {
  const balances: QuotaBalance[] = [];
  const windows: QuotaWindow[] = [];
  let plan: string | null = null;
  let note: string | null = null;

  if (balanceData) {
    const usdRaw = balanceData.usd_balance ?? balanceData.balance;
    const usd = typeof usdRaw === "string" ? Number.parseFloat(usdRaw) : Number(usdRaw);
    if (Number.isFinite(usd)) {
      balances.push({
        label: "PAYG Balance",
        amount: usd,
        currency: "USD",
        formatted: `$${usd.toFixed(2)}`,
      });
    }
  }

  if (usageData) {
    const active = usageData.active === true || usageData.state === "active";
    if (active) plan = "Pro Subscription";
    const limits = (usageData.limits as Record<string, unknown> | undefined) || {};

    const parseBucket = (
      key: string,
      label: string,
      limitKey: string,
      unit: "tokens" | "images"
    ) => {
      const bucket = usageData[key] as Record<string, unknown> | undefined;
      if (!bucket || typeof bucket !== "object") return;
      const used = Number(bucket.used ?? 0);
      const remaining =
        bucket.remaining !== undefined ? Number(bucket.remaining) : null;
      const limit =
        limits[limitKey] !== undefined
          ? Number(limits[limitKey])
          : remaining !== null
            ? used + remaining
            : null;
      const rawPct =
        bucket.percentUsed !== undefined
          ? Number(bucket.percentUsed) <= 1 && limit && limit > 0
            ? Number(bucket.percentUsed) * 100
            : Number(bucket.percentUsed)
          : limit && limit > 0
            ? (used / limit) * 100
            : 0;
      windows.push({
        label,
        used: Number.isFinite(used) ? used : 0,
        limit: limit !== null && Number.isFinite(limit) ? limit : null,
        remaining:
          remaining !== null && Number.isFinite(remaining)
            ? remaining
            : limit !== null
              ? Math.max(0, limit - used)
              : null,
        percentUsed: clampPct(rawPct),
        unit,
        resetAt: toIso(bucket.resetAt ?? bucket.reset_at),
      });
    };

    parseBucket("weeklyInputTokens", "Weekly Input Units", "weeklyInputTokens", "tokens");
    parseBucket("dailyInputTokens", "Daily Input Units", "dailyInputTokens", "tokens");
    parseBucket("dailyImages", "Daily Images", "dailyImages", "images");

    const routing = usageData.routing as Record<string, unknown> | undefined;
    if (typeof routing?.reason === "string" && routing.reason) {
      note = routing.reason;
    }
  }

  return { plan, balances, windows, note };
}

export function parseOpenAiWhamQuota(
  data: Record<string, unknown> | null
): { plan: string | null; windows: QuotaWindow[]; note: string | null } {
  const windows: QuotaWindow[] = [];
  if (!data) return { plan: null, windows, note: null };

  const rawPlan = typeof data.plan_type === "string" ? data.plan_type : null;
  const plan = rawPlan
    ? rawPlan.charAt(0).toUpperCase() + rawPlan.slice(1)
    : "ChatGPT OAuth";

  const rl = (data.rate_limit as Record<string, unknown> | undefined) || {};
  const addWindow = (win: Record<string, unknown> | undefined, fallbackLabel: string) => {
    if (!win || typeof win !== "object") return;
    const usedPct = Number(win.used_percent ?? 0);
    const secs = Number(win.limit_window_seconds ?? 0);
    let label = fallbackLabel;
    if (secs > 0) {
      if (secs <= 86400) {
        const hrs = Math.round(secs / 3600);
        label = `${hrs}h Rolling Limit`;
      } else {
        const days = Math.round(secs / 86400);
        label = `${days}d Weekly Limit`;
      }
    }
    let resetAt = toIso(win.reset_at);
    if (!resetAt && typeof win.reset_after_seconds === "number" && win.reset_after_seconds > 0) {
      resetAt = new Date(Date.now() + win.reset_after_seconds * 1000).toISOString();
    }
    windows.push({
      label,
      used: clampPct(usedPct),
      limit: 100,
      remaining: clampPct(100 - usedPct),
      percentUsed: clampPct(usedPct),
      unit: "percent",
      resetAt,
    });
  };

  addWindow(rl.primary_window as Record<string, unknown> | undefined, "5h Rolling Limit");
  addWindow(rl.secondary_window as Record<string, unknown> | undefined, "Weekly Limit");

  const note = rl.limit_reached === true ? "Rate limit reached — wait for reset" : null;
  return { plan, windows, note };
}

export function parseOpenCodeGoQuota(
  data: Record<string, unknown> | null
): { plan: string | null; balances: QuotaBalance[]; windows: QuotaWindow[]; note: string | null } {
  const balances: QuotaBalance[] = [];
  const windows: QuotaWindow[] = [];
  if (!data) return { plan: null, balances, windows, note: null };

  const root =
    (data.usage && typeof data.usage === "object"
      ? (data.usage as Record<string, unknown>)
      : null) ||
    (data.data && typeof data.data === "object"
      ? ((data.data as Record<string, unknown>).usage as Record<string, unknown> | undefined) ||
        (data.data as Record<string, unknown>)
      : null) ||
    data;

  const rawPlan =
    (typeof data.plan === "string" && data.plan.trim()) ||
    (typeof data.tier === "string" && data.tier.trim()) ||
    (typeof root.plan === "string" && root.plan.trim()) ||
    null;
  const plan = rawPlan
    ? /^go/i.test(rawPlan)
      ? rawPlan
      : `Go ${rawPlan.charAt(0).toUpperCase() + rawPlan.slice(1)}`
    : "Go Subscription";

  let note: string | null = null;

  const parseWindowEntry = (
    raw: unknown,
    label: string
  ) => {
    if (!raw || typeof raw !== "object") return;
    const win = raw as Record<string, unknown>;
    const usedRaw = win.used !== undefined ? Number(win.used) : NaN;
    const limitRaw = win.limit !== undefined ? Number(win.limit) : NaN;
    const pctSource =
      win.percent ??
      win.percentUsed ??
      win.used_percent ??
      win.usagePercent ??
      win.ratio;

    let pct: number | null = null;
    if (pctSource !== undefined && pctSource !== null && pctSource !== "") {
      const n = Number(pctSource);
      if (Number.isFinite(n)) {
        // Treat explicit ratio field (or fractional values between 0 and 1 exclusive) as 0..100
        pct = win.ratio !== undefined && n <= 1 ? n * 100 : n;
      }
    } else if (Number.isFinite(usedRaw) && Number.isFinite(limitRaw) && limitRaw > 0) {
      pct = (usedRaw / limitRaw) * 100;
    }
    if (pct === null) return;

    const clamped = clampPct(pct);
    let resetAt = toIso(win.resetsAt ?? win.resetAt ?? win.reset_at ?? win.nextResetAt);
    const resetSecRaw =
      win.resetInSec ?? win.reset_in_sec ?? win.resetAfterSeconds ?? win.reset_after_seconds;
    if (!resetAt && typeof resetSecRaw === "number" && Number.isFinite(resetSecRaw) && resetSecRaw > 0) {
      resetAt = new Date(Date.now() + resetSecRaw * 1000).toISOString();
    }

    const statusStr = typeof win.status === "string" ? win.status.toLowerCase() : "";
    if (!note && (statusStr.includes("limit") || statusStr.includes("exhaust") || clamped >= 100)) {
      note = `${label} reached — wait for reset or enable Extra Usage`;
    }

    const hasUsdPair =
      Number.isFinite(usedRaw) &&
      Number.isFinite(limitRaw) &&
      limitRaw > 0 &&
      (win.unit === "usd" || win.currency === "USD");

    if (hasUsdPair) {
      windows.push({
        label,
        used: usedRaw,
        limit: limitRaw,
        remaining: Math.max(0, limitRaw - usedRaw),
        percentUsed: clamped,
        unit: "usd",
        resetAt,
      });
    } else {
      windows.push({
        label,
        used: clamped,
        limit: 100,
        remaining: clampPct(100 - clamped),
        percentUsed: clamped,
        unit: "percent",
        resetAt,
      });
    }
  };

  parseWindowEntry(root.rolling ?? root.fiveHour ?? root.five_hour ?? root["5h"] ?? root.primary, "5h Rolling");
  parseWindowEntry(root.weekly ?? root.week ?? root["7d"] ?? root.secondary, "Weekly Limit");
  parseWindowEntry(root.monthly ?? root.month ?? root["30d"], "Monthly Limit");

  const extraObj =
    (data.extraUsage as Record<string, unknown> | undefined) ||
    (root.extraUsage as Record<string, unknown> | undefined);
  const rawBalance =
    extraObj?.balance ??
    data.balance ??
    data.credits ??
    root.balance;
  if (rawBalance !== undefined && rawBalance !== null && rawBalance !== "") {
    const usd = Number(rawBalance);
    if (Number.isFinite(usd)) {
      balances.push({
        label: "Extra Usage Balance",
        amount: usd,
        currency: "USD",
        formatted: `$${usd.toFixed(2)}`,
      });
    }
  }

  return { plan, balances, windows, note };
}

export function parseOpenRouterQuota(
  creditsData: Record<string, unknown> | null,
  keyData: Record<string, unknown> | null
): { plan: string | null; balances: QuotaBalance[]; windows: QuotaWindow[] } {
  const balances: QuotaBalance[] = [];
  const windows: QuotaWindow[] = [];
  const cData = (creditsData?.data as Record<string, unknown> | undefined) || creditsData;
  const kData = (keyData?.data as Record<string, unknown> | undefined) || keyData;

  if (cData) {
    const total = Number(cData.total_credits);
    const usage = Number(cData.total_usage);
    if (Number.isFinite(total) && Number.isFinite(usage)) {
      const rem = Math.max(0, total - usage);
      balances.push({
        label: "Remaining Credits",
        amount: rem,
        currency: "USD",
        formatted: `$${rem.toFixed(2)}`,
      });
      if (total > 0) {
        windows.push({
          label: "Credit Pool",
          used: usage,
          limit: total,
          remaining: rem,
          percentUsed: clampPct((usage / total) * 100),
          unit: "usd",
          resetAt: null,
        });
      }
    }
  } else if (kData && typeof kData.limit_remaining === "number") {
    balances.push({
      label: "Key Remaining",
      amount: kData.limit_remaining,
      currency: "USD",
      formatted: `$${kData.limit_remaining.toFixed(2)}`,
    });
  }

  const plan = kData?.is_free_tier === true ? "Free Tier" : "Pay-As-You-Go";
  return { plan, balances, windows };
}

export function parseDeepSeekQuota(
  data: Record<string, unknown> | null
): { plan: string | null; balances: QuotaBalance[] } {
  const balances: QuotaBalance[] = [];
  const infos = Array.isArray(data?.balance_infos)
    ? (data.balance_infos as Array<Record<string, unknown>>)
    : [];
  for (const info of infos) {
    const currency = typeof info.currency === "string" ? info.currency : "USD";
    const total = Number.parseFloat(String(info.total_balance ?? "NaN"));
    if (Number.isFinite(total)) {
      const sym = currency === "USD" ? "$" : currency === "CNY" ? "¥" : `${currency} `;
      balances.push({
        label: `Balance (${currency})`,
        amount: total,
        currency,
        formatted: `${sym}${total.toFixed(2)}`,
      });
    }
  }
  return { plan: "Direct API (PAYG)", balances };
}

export function parseVeniceQuota(
  data: Record<string, unknown> | null
): { plan: string | null; balances: QuotaBalance[]; note: string | null } {
  const balances: QuotaBalance[] = [];
  const inner = (data?.data as Record<string, unknown> | undefined) || data;
  if (!inner) return { plan: null, balances, note: null };

  const tierObj = inner.apiTier as Record<string, unknown> | undefined;
  const plan = typeof tierObj?.id === "string" ? `Tier: ${tierObj.id}` : "Venice API";

  const bals = (inner.balances as Record<string, unknown> | undefined) || {};
  if (typeof bals.USD === "number" && Number.isFinite(bals.USD)) {
    balances.push({
      label: "USD Balance",
      amount: bals.USD,
      currency: "USD",
      formatted: `$${bals.USD.toFixed(2)}`,
    });
  }
  if (typeof bals.DIEM === "number" && Number.isFinite(bals.DIEM)) {
    balances.push({
      label: "DIEM",
      amount: bals.DIEM,
      currency: "DIEM",
      formatted: `${bals.DIEM.toFixed(3)} DIEM`,
    });
  }
  return { plan, balances, note: null };
}

// === Auth loading (strictly in-process, never serialized or logged) ===

export function loadOpenCodeAuthEntries(): Record<string, StoredAuthEntry> {
  const home = os.homedir();
  const candidates = [
    process.env.XDG_DATA_HOME ? path.join(process.env.XDG_DATA_HOME, "opencode", "auth.json") : null,
    path.join(home, ".local", "share", "opencode", "auth.json"),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "opencode", "auth.json") : null,
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const raw = fs.readFileSync(candidate, "utf8");
      const parsed = JSON.parse(raw) as Record<string, StoredAuthEntry>;
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      // ignore unreadable auth file
    }
  }
  return {};
}

// === Local OpenCode session usage aggregation ===

async function collectLocalSessionUsage(
  cfg: StudioConfig
): Promise<Map<string, ProviderLocalUsage>> {
  const map = new Map<string, ProviderLocalUsage>();
  const baseUrl = `http://${cfg.engineHost}:${cfg.enginePort}`;
  const now = Date.now();
  const cutoff24h = now - 24 * 3600 * 1000;
  const cutoff7d = now - 7 * 24 * 3600 * 1000;

  const projects = await listWorkspaceProjects(cfg).catch(() => []);
  const dirs = [
    cfg.projectsRoot,
    ...projects.slice(0, 8).map((p) => p.path),
  ].filter(Boolean);

  const seenSessions = new Set<string>();
  const recentSessions: Array<{ id: string; dir: string }> = [];

  await Promise.all(
    dirs.map(async (dir) => {
      const res = await fetchJsonWithTimeout(
        `${baseUrl}/session?directory=${encodeURIComponent(dir)}`,
        {},
        2500
      );
      if (!res.ok || !Array.isArray(res.data)) return;
      const list = res.data as unknown as Array<{ id?: string; time?: { updated?: number } }>;
      for (const s of list) {
        if (!s?.id || seenSessions.has(s.id)) continue;
        const upd = s.time?.updated || 0;
        const updMs = upd > 1e12 ? upd : upd * 1000;
        if (updMs >= cutoff7d) {
          seenSessions.add(s.id);
          recentSessions.push({ id: s.id, dir });
        }
      }
    })
  );

  // Cap to 20 most recent sessions to keep response sub-second
  await Promise.all(
    recentSessions.slice(0, 20).map(async ({ id, dir }) => {
      const res = await fetchJsonWithTimeout(
        `${baseUrl}/session/${encodeURIComponent(id)}/message?directory=${encodeURIComponent(dir)}`,
        {},
        2500
      );
      if (!res.ok || !Array.isArray(res.data)) return;
      const msgs = res.data as unknown as Array<{
        info?: {
          role?: string;
          providerID?: string;
          cost?: number;
          time?: { created?: number; completed?: number };
          tokens?: {
            input?: number;
            output?: number;
            reasoning?: number;
            cache?: { read?: number; write?: number };
          };
        };
      }>;
      for (const m of msgs) {
        const info = m?.info;
        if (!info || info.role !== "assistant" || !info.providerID) continue;
        const created = info.time?.created || info.time?.completed || 0;
        const createdMs = created > 1e12 ? created : created * 1000;
        if (createdMs < cutoff7d) continue;

        const rec = map.get(info.providerID) || emptyLocalUsage();
        const tok = info.tokens || {};
        rec.messages7d += 1;
        rec.freshInput7d += Number(tok.input || 0);
        rec.cachedRead7d += Number(tok.cache?.read || 0);
        rec.output7d += Number(tok.output || 0);
        rec.reasoning7d += Number(tok.reasoning || 0);
        const cost = Number(info.cost || 0);
        rec.cost7d += Number.isFinite(cost) ? cost : 0;
        if (createdMs >= cutoff24h) {
          rec.messages24h += 1;
          rec.cost24h += Number.isFinite(cost) ? cost : 0;
        }
        map.set(info.providerID, rec);
      }
    })
  );

  for (const rec of map.values()) {
    const grossIn = rec.freshInput7d + rec.cachedRead7d;
    rec.cacheHitPct = grossIn > 0 ? clampPct((rec.cachedRead7d / grossIn) * 100) : 0;
  }

  return map;
}

// === Per-provider live quota probes ===

export function parseCommandCodeQuota(data: Record<string, unknown> | null) {
  const limits = data?.windowLimits as Record<string, { used?: number; cap?: number; resetAt?: number }> | undefined;
  const credits = data?.credits as Record<string, number> | undefined;
  const windows: QuotaWindow[] = [];
  const balances: QuotaBalance[] = [];
  for (const [key, label] of [["fiveHour", "5h Rolling"], ["weekly", "Weekly Limit"]]) {
    const { used, cap, resetAt } = limits?.[key] ?? {};
    if (typeof used !== "number" || !Number.isFinite(used) || used < 0 ||
        typeof cap !== "number" || !Number.isFinite(cap) || cap <= 0) continue;
    windows.push({
      label, used, limit: cap, remaining: Math.max(0, cap - used),
      percentUsed: Math.min(100, used / cap * 100), unit: "credits", resetAt: toIso(resetAt),
    });
  }
  for (const [key, label] of [["monthlyCredits", "Monthly credits left"], ["purchasedCredits", "PAYG"], ["freeCredits", "Free"]]) {
    const amount = credits?.[key];
    if (typeof amount !== "number" || !Number.isFinite(amount) || (amount === 0 && key !== "monthlyCredits")) continue;
    balances.push({ label, amount, currency: "credits", formatted: String(Number(amount.toFixed(4))) });
  }
  return { windows, balances };
}

async function probeProvider(
  providerId: string,
  providerMeta: { name?: string; models?: Record<string, unknown> } | undefined,
  auth: StoredAuthEntry | undefined,
  localUsage: ProviderLocalUsage,
  machineName: string,
  activeGoKey?: QuotaProbeOverrides["opencodeGo"]
): Promise<ProviderQuotaCard> {
  const name = PROVIDER_DISPLAY_NAMES[providerId] || providerMeta?.name || providerId;
  const billingUrl = BILLING_URLS[providerId] || null;
  const authType: ProviderQuotaCard["authType"] =
    providerId === "lmstudio"
      ? "local"
      : providerId === "opencode" && !auth?.key
        ? "free"
        : auth?.type === "oauth" || Boolean(auth?.access)
          ? "oauth"
          : auth?.key
            ? "api"
            : "unknown";

  if (providerId === "lmstudio") {
    const loadedModels = Object.keys(providerMeta?.models || {});
    return {
      providerId,
      name,
      machineName,
      connected: true,
      authType: "local",
      plan: "Local GPU",
      status: "live",
      note: loadedModels.length > 0 ? `Loaded: ${loadedModels.join(", ")}` : "No models loaded",
      billingUrl: null,
      balances: [{ label: "Usage", amount: null, currency: "LOCAL", formatted: "Unlimited" }],
      windows: [],
      loadedModels,
      localUsage,
    };
  }

  if (providerId === "opencode-go") {
    const key = activeGoKey?.key || auth?.key;
    const activeSubscription = activeGoKey
      ? {
          id: activeGoKey.id,
          label: activeGoKey.label,
          maskedKey: activeGoKey.maskedKey,
        }
      : null;
    if (key) {
      const res = await fetchJsonWithTimeout("https://opencode.ai/zen/go/v1/usage", {
        headers: {
          Authorization: `Bearer ${key}`,
          Accept: "application/json",
          "User-Agent": "studio-for-opencode/1.0",
        },
      });
      if (res.ok && res.data) {
        const parsed = parseOpenCodeGoQuota(res.data);
        if (parsed.windows.length > 0 || parsed.balances.length > 0) {
          return {
            providerId,
            name,
            machineName,
            activeSubscription,
            connected: true,
            authType: "api",
            plan: parsed.plan || "Go Subscription",
            status: "live",
            note: parsed.note,
            billingUrl,
            balances: parsed.balances,
            windows: parsed.windows,
            localUsage,
          };
        }
      }
      return {
        providerId,
        name,
        machineName,
        activeSubscription,
        connected: true,
        authType: "api",
        plan: "Go Subscription",
        status: "local_only",
        note:
          res.status === 401 || res.status === 403
            ? "Go key rejected by usage endpoint — check OpenCode Console"
            : "Live Go window unavailable — tracking local 7d usage",
        billingUrl,
        balances: [],
        windows: [],
        localUsage,
      };
    }
  }

  const commandKey = auth?.key || process.env.CMD_API_KEY;
  if (providerId === "commandcode" && commandKey) {
    // Same account endpoints as cmdc /usage. Keep plan credits distinct from USD.
    const options = {
      headers: {
        Authorization: `Bearer ${commandKey}`,
        "CommandCode-Session-Id": randomUUID(),
        "User-Agent": "studio-for-opencode/1.0",
        Accept: "application/json",
      },
      redirect: "error" as const,
    };
    const [usage, subscription] = await Promise.all([
      fetchJsonWithTimeout("https://api.commandcode.ai/v1/billing/credits", options),
      fetchJsonWithTimeout("https://api.commandcode.ai/v1/billing/subscriptions", options),
    ]);
    const { windows, balances } = parseCommandCodeQuota(usage.ok ? usage.data : null);
    const planId = (subscription.data?.data as { planId?: unknown } | undefined)?.planId;
    const plan = subscription.ok && typeof planId === "string"
      ? planId.replace(/^individual-/, "").toUpperCase() : null;
    const live = windows.length > 0 || balances.length > 0;
    return {
      providerId, name, machineName, connected: true, authType: "api", plan,
      status: live ? "live" : "local_only", billingUrl, windows, balances, localUsage,
      note: live ? null : "Command Code limits unavailable · local usage only",
    };
  }

  if (providerId === "nano-gpt" && auth?.key) {
    const [usageRes, balRes] = await Promise.all([
      fetchJsonWithTimeout("https://nano-gpt.com/api/subscription/v1/usage", {
        headers: {
          "x-api-key": auth.key,
          Authorization: `Bearer ${auth.key}`,
        },
      }),
      fetchJsonWithTimeout("https://nano-gpt.com/api/check-balance", {
        method: "POST",
        headers: { "x-api-key": auth.key },
      }),
    ]);
    const parsed = parseNanoGptQuota(
      usageRes.ok ? usageRes.data : null,
      balRes.ok ? balRes.data : null
    );
    return {
      providerId,
      name,
      machineName,
      connected: true,
      authType: "api",
      plan: parsed.plan || "Pay-As-You-Go",
      status: usageRes.ok || balRes.ok ? "live" : "error",
      note: parsed.note || (!usageRes.ok && !balRes.ok ? "Quota endpoint unreachable" : null),
      billingUrl,
      balances: parsed.balances,
      windows: parsed.windows,
      localUsage,
    };
  }

  if (providerId === "openai" && auth?.access) {
    const accountId = auth.accountId || extractJwtAccountId(auth.access);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${auth.access}`,
      Accept: "application/json",
      "User-Agent": "studio-for-opencode/1.0",
    };
    if (accountId) headers["ChatGPT-Account-Id"] = accountId;

    const res = await fetchJsonWithTimeout("https://chatgpt.com/backend-api/wham/usage", {
      headers,
    });
    if (res.ok && res.data) {
      const parsed = parseOpenAiWhamQuota(res.data);
      return {
        providerId,
        name,
        machineName,
        connected: true,
        authType: "oauth",
        plan: parsed.plan,
        status: "live",
        note: parsed.note,
        billingUrl,
        balances: [],
        windows: parsed.windows,
        localUsage,
      };
    }
    return {
      providerId,
      name,
      machineName,
      connected: true,
      authType: "oauth",
      plan: "ChatGPT OAuth",
      status: "local_only",
      note:
        res.status === 401 || res.status === 403
          ? "OAuth token needs refresh — live window hidden"
          : "Live 5h quota unavailable — showing local usage",
      billingUrl,
      balances: [],
      windows: [],
      localUsage,
    };
  }

  if (providerId === "venice" && auth?.key) {
    const res = await fetchJsonWithTimeout("https://api.venice.ai/api/v1/api_keys/rate_limits", {
      headers: { Authorization: `Bearer ${auth.key}` },
    });
    if (res.ok && res.data) {
      const parsed = parseVeniceQuota(res.data);
      return {
        providerId,
        name,
        machineName,
        connected: true,
        authType: "api",
        plan: parsed.plan,
        status: "live",
        note: parsed.note,
        billingUrl,
        balances: parsed.balances,
        windows: [],
        localUsage,
      };
    }
    return {
      providerId,
      name,
      machineName,
      connected: true,
      authType: "api",
      plan: "Pay-As-You-Go",
      status: res.status === 401 || res.status === 403 ? "needs_admin_key" : "local_only",
      note:
        res.status === 401 || res.status === 403
          ? "Inference key active (Venice balance API requires an Admin key)"
          : "Live balance unavailable — showing local usage",
      billingUrl,
      balances: [],
      windows: [],
      localUsage,
    };
  }

  if (providerId === "openrouter" && auth?.key) {
    const [credRes, keyRes] = await Promise.all([
      fetchJsonWithTimeout("https://openrouter.ai/api/v1/credits", {
        headers: { Authorization: `Bearer ${auth.key}` },
      }),
      fetchJsonWithTimeout("https://openrouter.ai/api/v1/auth/key", {
        headers: { Authorization: `Bearer ${auth.key}` },
      }),
    ]);
    const parsed = parseOpenRouterQuota(
      credRes.ok ? credRes.data : null,
      keyRes.ok ? keyRes.data : null
    );
    return {
      providerId,
      name,
      machineName,
      connected: true,
      authType: "api",
      plan: parsed.plan,
      status: credRes.ok || keyRes.ok ? "live" : "local_only",
      note: null,
      billingUrl,
      balances: parsed.balances,
      windows: parsed.windows,
      localUsage,
    };
  }

  if (providerId === "deepseek" && auth?.key) {
    const res = await fetchJsonWithTimeout("https://api.deepseek.com/user/balance", {
      headers: { Authorization: `Bearer ${auth.key}` },
    });
    if (res.ok && res.data) {
      const parsed = parseDeepSeekQuota(res.data);
      return {
        providerId,
        name,
        machineName,
        connected: true,
        authType: "api",
        plan: parsed.plan,
        status: "live",
        note: null,
        billingUrl,
        balances: parsed.balances,
        windows: [],
        localUsage,
      };
    }
  }

  return {
    providerId,
    name,
    machineName,
    connected: true,
    authType,
    plan:
      providerId === "opencode"
        ? "Free Tier"
        : providerId === "google"
          ? "Prepay / Paid API"
          : authType === "oauth"
            ? "OAuth"
            : "API Key",
    status: "local_only",
    note:
      providerId === "google"
        ? "Google API has no balance endpoint — check Gemini Billing"
        : providerId === "opencode"
          ? "Included free models (rate-limited)"
          : "Connected — tracking local OpenCode spend",
    billingUrl,
    balances: [],
    windows: [],
    localUsage,
  };
}

let cachedSnapshot: {
  at: number;
  data: QuotasSnapshot;
  goActiveId: string | null;
} | null = null;
const CACHE_TTL_MS = 30_000;

export async function collectQuotas(
  cfg: StudioConfig,
  force = false,
  overrides?: QuotaProbeOverrides
): Promise<QuotasSnapshot> {
  const goActiveId = overrides?.opencodeGo?.id ?? null;
  if (
    !force &&
    cachedSnapshot &&
    cachedSnapshot.goActiveId === goActiveId &&
    Date.now() - cachedSnapshot.at < CACHE_TTL_MS
  ) {
    return cachedSnapshot.data;
  }

  const baseUrl = `http://${cfg.engineHost}:${cfg.enginePort}`;
  const [provRes, localUsageMap] = await Promise.all([
    fetchJsonWithTimeout(`${baseUrl}/provider`, {}, 4000),
    collectLocalSessionUsage(cfg),
  ]);

  const authMap = loadOpenCodeAuthEntries();
  const connected = Array.isArray(provRes.data?.connected)
    ? (provRes.data.connected as string[])
    : [];
  const allProviders = Array.isArray(provRes.data?.all)
    ? (provRes.data.all as Array<{ id: string; name?: string; models?: Record<string, unknown> }>)
    : [];
  const metaById = new Map(allProviders.map((p) => [p.id, p]));

  // Include all connected providers plus any present in authMap
  const providerIds = Array.from(new Set([...connected, ...Object.keys(authMap)]))
    // The local Command Code endpoint alone does not grant API access.
    .filter(id => id !== "commandcode" || authMap.commandcode?.key || process.env.CMD_API_KEY);

  const PRIORITY = ["openai", "opencode-go", "commandcode", "nano-gpt", "venice", "openrouter", "deepseek", "google", "anthropic", "lmstudio", "opencode"];
  providerIds.sort((a, b) => {
    const ai = PRIORITY.indexOf(a);
    const bi = PRIORITY.indexOf(b);
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    return a.localeCompare(b);
  });

  const cards = await Promise.all(
    providerIds.map((pid) =>
      probeProvider(
        pid,
        metaById.get(pid),
        authMap[pid] || (pid === "opencode-go" ? authMap["opencode"] : undefined),
        localUsageMap.get(pid) || emptyLocalUsage(),
        cfg.machineName,
        pid === "opencode-go" ? overrides?.opencodeGo : undefined
      )
    )
  );

  let cost24h = 0;
  let cost7d = 0;
  let fresh7d = 0;
  let cached7d = 0;
  let out7d = 0;
  for (const c of cards) {
    cost24h += c.localUsage.cost24h;
    cost7d += c.localUsage.cost7d;
    fresh7d += c.localUsage.freshInput7d;
    cached7d += c.localUsage.cachedRead7d;
    out7d += c.localUsage.output7d + c.localUsage.reasoning7d;
  }
  const grossIn = fresh7d + cached7d;

  const snapshot: QuotasSnapshot = {
    timestamp: new Date().toISOString(),
    machineName: cfg.machineName,
    providers: cards,
    totals: {
      connectedCount: cards.length,
      cost24h,
      cost7d,
      tokens7d: fresh7d + cached7d + out7d,
      cachedRead7d: cached7d,
      cacheHitPct: grossIn > 0 ? clampPct((cached7d / grossIn) * 100) : 0,
    },
  };

  cachedSnapshot = { at: Date.now(), data: snapshot, goActiveId };
  return snapshot;
}
