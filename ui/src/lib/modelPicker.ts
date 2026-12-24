import type { OcModel, OcProvider, OcProviderCatalog, SelectedModel } from "./types";

export const STORAGE_FAVORITE_MODELS = "ocs.favoriteModels";
export const STORAGE_RECENT_MODELS = "ocs.recentModels.v1";
export const MAX_RECENT_MODELS = 8;

export const LOCAL_PROVIDER_IDS = new Set(["lmstudio", "local-vulkan"]);

export const FEATURED_PROVIDER_ORDER = [
  "opencode-go",
  "commandcode",
  "lmstudio",
  "local-vulkan",
  "opencode",
  "nano-gpt",
  "openai",
  "anthropic",
  "google",
  "venice",
  "deepseek",
  "openrouter",
  "groq",
  "xai",
];

export const CATALOG_FILTER_CHIPS: Array<{ id: string; label: string }> = [
  { id: "all", label: "Top" },
  { id: "opencode-go", label: "OpenCode Go" },
  { id: "commandcode", label: "Command Code" },
  { id: "local", label: "Local" },
  { id: "opencode", label: "Free" },
  { id: "nano-gpt", label: "NanoGPT" },
  { id: "openai", label: "OpenAI" },
  { id: "anthropic", label: "Claude" },
  { id: "google", label: "Gemini" },
  { id: "venice", label: "Venice" },
  { id: "deepseek", label: "DeepSeek" },
  { id: "openrouter", label: "OpenRouter" },
  { id: "groq", label: "Groq" },
  { id: "xai", label: "xAI" },
];

const SHORT_PROVIDER_LABELS: Record<string, string> = {
  "opencode-go": "Go",
  commandcode: "Command Code",
  opencode: "Free",
  lmstudio: "LM Studio",
  "local-vulkan": "Vulkan",
  "nano-gpt": "NanoGPT",
  openai: "OpenAI",
  anthropic: "Claude",
  google: "Gemini",
  venice: "Venice",
  deepseek: "DeepSeek",
  openrouter: "OpenRouter",
  groq: "Groq",
  xai: "xAI",
};

export function isLocalProvider(id: string): boolean {
  return LOCAL_PROVIDER_IDS.has(id);
}

/**
 * Returns true when a provider can be used right away without configuring a
 * paid API key: connected providers, local servers, or the built-in `opencode`
 * provider when it exposes zero-cost / free models (so clean installs never
 * lose their free models even if `catalog.connected` omits `"opencode"`).
 */
export function isProviderReady(provider: OcProvider, connectedSet: Set<string>): boolean {
  if (connectedSet.has(provider.id) || isLocalProvider(provider.id)) return true;
  if (provider.id !== "opencode") return false;
  const models = Object.values(provider.models || {});
  return models.some(
    (m) =>
      (m.cost !== undefined && m.cost.input === 0 && m.cost.output === 0) ||
      /-free$/i.test(m.id) ||
      m.id === "big-pickle"
  );
}

export function modelKey(providerID: string, modelID: string): string {
  return `${providerID}/${modelID}`;
}

export function parseModelKey(key: string): SelectedModel | null {
  if (typeof key !== "string") return null;
  const slash = key.indexOf("/");
  if (slash <= 0 || slash >= key.length - 1) return null;
  return {
    providerID: key.slice(0, slash),
    modelID: key.slice(slash + 1),
  };
}

export function shortProviderLabel(providerId: string, providerName?: string): string {
  if (SHORT_PROVIDER_LABELS[providerId]) return SHORT_PROVIDER_LABELS[providerId];
  const clean = (providerName || providerId).replace(/\s*\([^)]*\)\s*/g, "").trim();
  return clean.length > 16 ? `${clean.slice(0, 15)}…` : clean;
}

export function formatCtx(limit?: number): string {
  if (!limit || !Number.isFinite(limit) || limit <= 0) return "";
  if (limit >= 1_000_000) {
    const m = limit / 1_000_000;
    return Number.isInteger(m) ? `${m}M` : `${m.toFixed(1)}M`;
  }
  return `${Math.round(limit / 1000)}K`;
}

export interface ModelCapabilitiesSummary {
  reasoning: boolean;
  vision: boolean;
  free: boolean;
}

export function getModelCapabilities(model: OcModel): ModelCapabilitiesSummary {
  const raw = model as OcModel & { reasoning?: boolean; attachment?: boolean };
  const reasoning = Boolean(
    model.capabilities?.reasoning ||
      raw.reasoning ||
      (model.variants && Object.keys(model.variants).length > 0)
  );
  const vision = Boolean(
    model.capabilities?.attachment ||
      model.capabilities?.input?.image ||
      raw.attachment
  );
  const free =
    model.providerID === "opencode" ||
    (model.cost !== undefined &&
      model.cost.input === 0 &&
      model.cost.output === 0);
  return { reasoning, vision, free };
}

export function recordRecentModel(
  prev: string[],
  selected: SelectedModel,
  max = MAX_RECENT_MODELS
): string[] {
  const key = modelKey(selected.providerID, selected.modelID);
  const next = [key, ...prev.filter((item) => item !== key)];
  return next.slice(0, Math.max(1, max));
}

export function removeRecentModel(prev: string[], key: string): string[] {
  return prev.filter((item) => item !== key);
}

export function loadStoredStringList(storageKey: string): string[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string" && x.includes("/"))
      : [];
  } catch {
    return [];
  }
}

export function saveStoredStringList(storageKey: string, items: string[]): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

export interface ResolvedModelItem {
  key: string;
  providerId: string;
  providerName: string;
  providerBadge: string;
  connected: boolean;
  isLocal: boolean;
  model: OcModel;
  caps: ModelCapabilitiesSummary;
}

export interface ProviderModelGroup {
  provider: OcProvider;
  providerBadge: string;
  connected: boolean;
  isLocal: boolean;
  totalModels: number;
  models: OcModel[];
}

export interface ReadyProviderPill {
  id: string;
  label: string;
  count: number;
  isLocal: boolean;
}

export function resolveKeyedModels(
  catalog: OcProviderCatalog | null,
  keys: string[],
  connectedSet: Set<string>,
  options: { readyOnly?: boolean } = {}
): ResolvedModelItem[] {
  if (!catalog || keys.length === 0) return [];
  const byId = new Map<string, OcProvider>();
  for (const p of catalog.all) byId.set(p.id, p);

  const out: ResolvedModelItem[] = [];
  const seen = new Set<string>();
  for (const key of keys) {
    if (seen.has(key)) continue;
    const parsed = parseModelKey(key);
    if (!parsed) continue;
    const prov = byId.get(parsed.providerID);
    const mod = prov?.models?.[parsed.modelID];
    if (!prov || !mod) continue;
    const isLocal = isLocalProvider(prov.id);
    const connected = isProviderReady(prov, connectedSet);
    if (options.readyOnly && !connected && !isLocal) continue;
    seen.add(key);
    out.push({
      key,
      providerId: prov.id,
      providerName: prov.name,
      providerBadge: shortProviderLabel(prov.id, prov.name),
      connected,
      isLocal,
      model: mod,
      caps: getModelCapabilities(mod),
    });
  }
  return out;
}

export function buildReadyProviderPills(
  catalog: OcProviderCatalog | null,
  connectedSet: Set<string>
): ReadyProviderPill[] {
  if (!catalog) return [];
  const readyProviders = catalog.all.filter((p) => {
    const count = Object.keys(p.models || {}).length;
    return count > 0 && isProviderReady(p, connectedSet);
  });

  const pills: ReadyProviderPill[] = [];
  let localCount = 0;

  for (const p of readyProviders) {
    const count = Object.keys(p.models || {}).length;
    if (isLocalProvider(p.id)) {
      localCount += count;
    } else {
      pills.push({
        id: p.id,
        label: shortProviderLabel(p.id, p.name),
        count,
        isLocal: false,
      });
    }
  }

  if (localCount > 0) {
    pills.push({
      id: "local",
      label: "Local",
      count: localCount,
      isLocal: true,
    });
  }

  pills.sort((a, b) => {
    const rankOf = (id: string) => {
      if (id === "local") return FEATURED_PROVIDER_ORDER.indexOf("lmstudio");
      const idx = FEATURED_PROVIDER_ORDER.indexOf(id);
      return idx === -1 ? 999 : idx;
    };
    const diff = rankOf(a.id) - rankOf(b.id);
    return diff !== 0 ? diff : a.label.localeCompare(b.label);
  });

  return pills;
}

export function scoreModelMatch(
  provider: OcProvider,
  model: OcModel,
  tokens: string[],
  opts: {
    connected: boolean;
    isLocal: boolean;
    isFavorite: boolean;
    isRecent: boolean;
  }
): number {
  if (tokens.length === 0) return 0;
  const idLower = model.id.toLowerCase();
  const nameLower = (model.name || "").toLowerCase();
  const provIdLower = provider.id.toLowerCase();
  const provNameLower = (provider.name || "").toLowerCase();
  const badgeLower = shortProviderLabel(provider.id, provider.name).toLowerCase();
  const caps = getModelCapabilities(model);

  const traitTokens: string[] = [];
  if (caps.reasoning) traitTokens.push("thinking", "reasoning", "reasoner");
  if (caps.vision) traitTokens.push("vision", "image", "multimodal");
  if (caps.free) traitTokens.push("free");
  if (opts.isLocal) traitTokens.push("local");

  const haystack = `${idLower} ${nameLower} ${provIdLower} ${provNameLower} ${badgeLower} ${traitTokens.join(" ")}`;

  let score = 0;
  for (const tok of tokens) {
    if (!haystack.includes(tok)) return -1;
    if (idLower === tok || nameLower === tok) score += 90;
    else if (idLower.startsWith(tok) || nameLower.startsWith(tok)) score += 55;
    else if (idLower.includes(tok) || nameLower.includes(tok)) score += 35;
    else if (provIdLower.includes(tok) || badgeLower.includes(tok) || provNameLower.includes(tok)) score += 22;
    else score += 12;
  }

  if (opts.connected || opts.isLocal) score += 120;
  if (opts.isFavorite) score += 45;
  if (opts.isRecent) score += 30;
  const featIdx = FEATURED_PROVIDER_ORDER.indexOf(provider.id);
  if (featIdx !== -1) score += Math.max(0, 20 - featIdx);

  return score;
}

export interface SearchResultBundle {
  ready: Array<ResolvedModelItem & { score: number }>;
  other: Array<ResolvedModelItem & { score: number }>;
}

export function searchCatalogModels(
  catalog: OcProviderCatalog | null,
  query: string,
  connectedSet: Set<string>,
  favSet: Set<string>,
  recentSet: Set<string>,
  options: { maxReady?: number; maxOther?: number } = {}
): SearchResultBundle {
  const maxReady = options.maxReady ?? 40;
  const maxOther = options.maxOther ?? 24;
  if (!catalog) return { ready: [], other: [] };

  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return { ready: [], other: [] };

  const ready: Array<ResolvedModelItem & { score: number }> = [];
  const other: Array<ResolvedModelItem & { score: number }> = [];

  for (const prov of catalog.all) {
    const models = Object.values(prov.models || {});
    if (models.length === 0) continue;
    const isLocal = isLocalProvider(prov.id);
    const connected = isProviderReady(prov, connectedSet);
    const isReady = connected || isLocal;
    const badge = shortProviderLabel(prov.id, prov.name);

    for (const mod of models) {
      const key = modelKey(prov.id, mod.id);
      const score = scoreModelMatch(prov, mod, tokens, {
        connected,
        isLocal,
        isFavorite: favSet.has(key),
        isRecent: recentSet.has(key),
      });
      if (score < 0) continue;
      const item = {
        key,
        providerId: prov.id,
        providerName: prov.name,
        providerBadge: badge,
        connected,
        isLocal,
        model: mod,
        caps: getModelCapabilities(mod),
        score,
      };
      if (isReady) ready.push(item);
      else other.push(item);
    }
  }

  const byScore = (
    a: ResolvedModelItem & { score: number },
    b: ResolvedModelItem & { score: number }
  ) => b.score - a.score || (a.model.name || a.model.id).localeCompare(b.model.name || b.model.id);

  ready.sort(byScore);
  other.sort(byScore);

  return {
    ready: ready.slice(0, maxReady),
    other: other.slice(0, maxOther),
  };
}

export function buildProviderGroups(
  catalog: OcProviderCatalog | null,
  connectedSet: Set<string>,
  favSet: Set<string>,
  recentSet: Set<string>,
  tab: "ready" | "catalog",
  providerFilter: string
): ProviderModelGroup[] {
  if (!catalog) return [];

  const groups: ProviderModelGroup[] = [];
  for (const p of catalog.all) {
    const allModels = Object.values(p.models || {});
    if (allModels.length === 0) continue;
    const isLocal = isLocalProvider(p.id);
    const connected = isProviderReady(p, connectedSet);
    const isReady = connected || isLocal;

    if (tab === "ready") {
      if (!isReady) continue;
      if (providerFilter !== "all") {
        const match = providerFilter === "local" ? isLocal : p.id === providerFilter;
        if (!match) continue;
      }
    } else {
      if (providerFilter !== "all") {
        const match = providerFilter === "local" ? isLocal : p.id === providerFilter;
        if (!match) continue;
      } else if (!FEATURED_PROVIDER_ORDER.includes(p.id)) {
        continue;
      }
    }

    const sortedModels = [...allModels].sort((a, b) => {
      const ka = modelKey(p.id, a.id);
      const kb = modelKey(p.id, b.id);
      const fa = favSet.has(ka) ? 0 : 1;
      const fb = favSet.has(kb) ? 0 : 1;
      if (fa !== fb) return fa - fb;
      const ra = recentSet.has(ka) ? 0 : 1;
      const rb = recentSet.has(kb) ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return (a.name || a.id).localeCompare(b.name || b.id);
    });

    groups.push({
      provider: p,
      providerBadge: shortProviderLabel(p.id, p.name),
      connected,
      isLocal,
      totalModels: sortedModels.length,
      models: sortedModels,
    });
  }

  groups.sort((a, b) => {
    const ai = FEATURED_PROVIDER_ORDER.indexOf(a.provider.id);
    const bi = FEATURED_PROVIDER_ORDER.indexOf(b.provider.id);
    if (ai !== -1 || bi !== -1) {
      return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    }
    if (a.connected !== b.connected) return a.connected ? -1 : 1;
    return a.provider.name.localeCompare(b.provider.name);
  });

  return groups;
}

/**
 * Picks which provider accordions start expanded so opening the picker shows
 * a calm, focused list instead of a 100-model scroll wall.
 */
export function computeInitialExpandedProviders(
  groups: ProviderModelGroup[],
  selectedProviderId: string | null | undefined,
  hasQuickAccess: boolean
): Set<string> {
  const expanded = new Set<string>();
  if (groups.length === 0) return expanded;

  // Always expand if there is only one group visible
  if (groups.length === 1) {
    expanded.add(groups[0].provider.id);
    return expanded;
  }

  // Always expand the currently selected model's provider if it isn't huge (> 24 models)
  // or if there are no quick-access items at all.
  const selectedGroup = groups.find((g) => g.provider.id === selectedProviderId);
  if (selectedGroup && (!hasQuickAccess || selectedGroup.totalModels <= 24)) {
    expanded.add(selectedGroup.provider.id);
  }

  // When the user has no Recent & no Pinned models yet, also open up to 2 compact groups.
  if (!hasQuickAccess) {
    for (const g of groups) {
      if (expanded.size >= 2) break;
      if (g.totalModels <= 16) expanded.add(g.provider.id);
    }
    if (expanded.size === 0) expanded.add(groups[0].provider.id);
  }

  return expanded;
}
