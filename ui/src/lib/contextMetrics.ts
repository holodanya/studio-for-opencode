import type {
  AutoCompactSettings,
  OcMessageBundle,
  OcMessageInfo,
  OcModel,
  OcProviderCatalog,
  OcStepFinishPart,
  OcTokenUsage,
  SelectedModel,
} from "./types";

export interface ContextTokenBreakdown {
  total: number;
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ContextMetrics {
  contextUsed: number;
  contextLimit: number;
  breakdown: ContextTokenBreakdown | null;
  activeRunModel: SelectedModel | null;
  activeRunVariant: string | null;
  /** ID of the latest assistant message in the session (for auto-compact deduplication). */
  latestAssistantId: string | null;
  /** True when the newest token-bearing assistant turn is a compaction summary itself. */
  isPostCompaction: boolean;
  /** Input token count consumed by the compaction call (what was compressed). */
  compactionFromTokens: number;
}

const VARIANT_ORDER = ["off", "none", "minimal", "low", "medium", "high", "xhigh", "max", "on"];
const MIN_USABLE_CONTEXT_TOKENS = 8_192;

export function isCompactionSummaryMessage(info: OcMessageInfo): boolean {
  return (
    info.role === "assistant" &&
    !info.error &&
    (info.summary === true || info.agent === "compaction" || info.mode === "compaction")
  );
}

export function computeTokenTotal(tokens?: OcTokenUsage | null): number {
  if (!tokens) return 0;
  if (typeof tokens.total === "number" && Number.isFinite(tokens.total) && tokens.total > 0) {
    return tokens.total;
  }
  const sum =
    (tokens.input || 0) +
    (tokens.output || 0) +
    (tokens.reasoning || 0) +
    (tokens.cache?.read || 0) +
    (tokens.cache?.write || 0);
  return sum > 0 ? sum : 0;
}

function toBreakdown(tokens: OcTokenUsage, total: number): ContextTokenBreakdown {
  return {
    total,
    input: tokens.input || 0,
    output: tokens.output || 0,
    reasoning: tokens.reasoning || 0,
    cacheRead: tokens.cache?.read || 0,
    cacheWrite: tokens.cache?.write || 0,
  };
}

/**
 * Extracts live context usage from OpenCode messages without resetting to 0
 * when a new assistant step starts with `{ input: 0, output: 0, ... }`.
 * Also handles compaction summary messages accurately (showing the compact
 * summary size instead of the summarizer's old input token count).
 */
export interface SessionRunSettings {
  model: SelectedModel | null;
  variant: string | null;
  agent: string | null;
  /** ID of the newest message that carried model/variant/agent metadata. */
  sourceMessageId: string | null;
}

/**
 * Extracts the latest model, reasoning variant, and agent recorded on a session's
 * messages (checking both assistant and user turns, skipping compaction summaries
 * for variant/agent) so another device opening the same session immediately mirrors
 * the session's active model and reasoning settings.
 */
export function extractSessionRunSettings(messages: OcMessageBundle[]): SessionRunSettings {
  let model: SelectedModel | null = null;
  let variant: string | null = null;
  let agent: string | null = null;
  let sourceMessageId: string | null = null;

  for (let i = messages.length - 1; i >= 0; i--) {
    const info = messages[i].info;
    const isCompaction = isCompactionSummaryMessage(info);

    const msgModel: SelectedModel | null =
      info.providerID && info.modelID
        ? { providerID: info.providerID, modelID: info.modelID }
        : info.model?.providerID && info.model?.modelID
          ? { providerID: info.model.providerID, modelID: info.model.modelID }
          : null;

    if (!model && msgModel) {
      model = msgModel;
      if (!sourceMessageId) sourceMessageId = info.id;
    }
    if (!variant && !isCompaction && info.variant) {
      variant = info.variant;
      if (!sourceMessageId) sourceMessageId = info.id;
    }
    if (!agent && !isCompaction && info.agent && info.agent !== "compaction") {
      agent = info.agent;
      if (!sourceMessageId) sourceMessageId = info.id;
    }
    if (model && variant && agent) break;
  }

  return { model, variant, agent, sourceMessageId };
}

export function extractContextMetrics(
  messages: OcMessageBundle[],
  catalog: OcProviderCatalog | null,
  selectedModel: SelectedModel | null,
  isBusy: boolean
): ContextMetrics {
  let contextUsed = 0;
  let breakdown: ContextTokenBreakdown | null = null;
  let activeRunModel: SelectedModel | null = null;
  let activeRunVariant: string | null = null;
  let latestAssistantId: string | null = null;
  let isPostCompaction = false;
  let compactionFromTokens = 0;

  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.info.role !== "assistant") continue;

    if (!latestAssistantId) {
      latestAssistantId = msg.info.id;
    }

    const isCompaction = isCompactionSummaryMessage(msg.info);

    if (!activeRunModel && msg.info.providerID && msg.info.modelID) {
      activeRunModel = {
        providerID: msg.info.providerID,
        modelID: msg.info.modelID,
      };
    }
    if (!activeRunVariant && !isCompaction && msg.info.variant) {
      activeRunVariant = msg.info.variant;
    }

    if (!breakdown) {
      let pickedTokens: OcTokenUsage | null = null;
      let pickedTotal = 0;

      // Check latest step-finish part first (can arrive slightly before message.updated)
      for (let p = msg.parts.length - 1; p >= 0; p--) {
        const part = msg.parts[p];
        if (part.type === "step-finish") {
          const sf = part as OcStepFinishPart;
          const sfTotal = computeTokenTotal(sf.tokens);
          if (sfTotal > 0 && sf.tokens) {
            pickedTokens = sf.tokens;
            pickedTotal = sfTotal;
            break;
          }
        }
      }
      // Fall back to message.info.tokens when positive
      if (!pickedTokens) {
        const infoTotal = computeTokenTotal(msg.info.tokens);
        if (infoTotal > 0 && msg.info.tokens) {
          pickedTokens = msg.info.tokens;
          pickedTotal = infoTotal;
        }
      }

      if (pickedTokens && pickedTotal > 0) {
        if (isCompaction) {
          // A compaction message's `input` is the OLD history fed into the summarizer.
          // The actual carried-forward context after compaction is the summary `output`.
          const summaryTokens = Math.max(
            pickedTokens.output || 0,
            Math.round(
              msg.parts
                .filter((p) => p.type === "text")
                .reduce((acc, p) => acc + ((p as { text?: string }).text?.length || 0), 0) / 4
            )
          );
          contextUsed = summaryTokens;
          isPostCompaction = true;
          compactionFromTokens = (pickedTokens.input || 0) + (pickedTokens.cache?.read || 0);
          breakdown = {
            total: summaryTokens,
            input: 0,
            output: summaryTokens,
            reasoning: pickedTokens.reasoning || 0,
            cacheRead: 0,
            cacheWrite: 0,
          };
        } else {
          contextUsed = pickedTotal;
          breakdown = toBreakdown(pickedTokens, pickedTotal);
        }
      }
    }

    if (breakdown && activeRunModel && activeRunVariant) {
      break;
    }
  }

  const lookupLimit = (m: SelectedModel | null): number => {
    if (!m || !catalog) return 0;
    const prov = catalog.all.find((p) => p.id === m.providerID);
    return prov?.models?.[m.modelID]?.limit?.context || 0;
  };

  // While actively streaming, prefer the actually running model's context limit
  // so viewing a 1M-context peer run from another device never divides by a local 65K limit.
  const selectedLimit = lookupLimit(selectedModel);
  const runLimit = lookupLimit(activeRunModel);
  const contextLimit = isBusy ? runLimit || selectedLimit : selectedLimit || runLimit;

  return {
    contextUsed,
    contextLimit,
    breakdown,
    activeRunModel,
    activeRunVariant,
    latestAssistantId,
    isPostCompaction,
    compactionFromTokens,
  };
}

/**
 * Computes OpenCode's `compaction.reserved` token headroom corresponding to a
 * user-selected fill threshold percentage (e.g. 60% of 1M => 400K reserved).
 * Always leaves at least MIN_USABLE_CONTEXT_TOKENS so models are never starved.
 */
export function computeCompactionReserved(contextLimit: number, thresholdPct: number): number {
  if (!Number.isFinite(contextLimit) || contextLimit <= MIN_USABLE_CONTEXT_TOKENS) {
    return 0;
  }
  const clampedPct = Math.min(95, Math.max(5, Math.round(thresholdPct)));
  const targetUsable = Math.max(
    MIN_USABLE_CONTEXT_TOKENS,
    Math.round((contextLimit * clampedPct) / 100)
  );
  return Math.max(0, contextLimit - targetUsable);
}

/**
 * Returns true if any tool part in the newest assistant message is currently
 * pending or running, so mid-run auto-compact never interrupts an active shell
 * command or file edit.
 */
export function hasActiveToolCall(messages: OcMessageBundle[]): boolean {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.info.role !== "assistant") continue;
    // A completed or errored turn cannot have a live in-flight tool call.
    if (msg.info.time?.completed || msg.info.error) return false;
    for (const part of msg.parts) {
      if (part.type === "tool") {
        const st = part.state?.status;
        if (st === "pending" || st === "running") return true;
      }
    }
    return false;
  }
  return false;
}

export const DEFAULT_AUTO_COMPACT: AutoCompactSettings = {
  enabled: false,
  thresholdPct: 60,
};

export const STORAGE_AUTO_COMPACT_BY_MODEL = "ocs.autoCompactByModel";
export const AUTO_COMPACT_CHANGED_EVENT = "ocs:autocompact-changed";

export type AutoCompactByModelMap = Record<string, AutoCompactSettings>;

export function getModelKey(model: SelectedModel | null | undefined): string | null {
  const providerID = model?.providerID?.trim();
  const modelID = model?.modelID?.trim();
  if (!providerID || !modelID) return null;
  return `${providerID}/${modelID}`;
}

export function normalizeAutoCompactSettings(
  raw: Partial<AutoCompactSettings> | null | undefined
): AutoCompactSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_AUTO_COMPACT };
  const enabled = typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_AUTO_COMPACT.enabled;
  const thresholdPct =
    typeof raw.thresholdPct === "number" && Number.isFinite(raw.thresholdPct)
      ? Math.min(90, Math.max(5, Math.round(raw.thresholdPct)))
      : DEFAULT_AUTO_COMPACT.thresholdPct;
  return { enabled, thresholdPct };
}

export function sanitizeAutoCompactMap(raw: unknown): AutoCompactByModelMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: AutoCompactByModelMap = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const trimmed = key.trim();
    if (!trimmed || !trimmed.includes("/") || !val || typeof val !== "object") continue;
    const ac = val as Partial<AutoCompactSettings>;
    if (typeof ac.enabled !== "boolean" || typeof ac.thresholdPct !== "number") continue;
    out[trimmed] = normalizeAutoCompactSettings(ac);
  }
  return out;
}

export function loadAutoCompactByModel(
  storageKey = STORAGE_AUTO_COMPACT_BY_MODEL
): AutoCompactByModelMap {
  try {
    if (typeof localStorage === "undefined") return {};
    const parsed = JSON.parse(localStorage.getItem(storageKey) || "null");
    return sanitizeAutoCompactMap(parsed);
  } catch {
    return {};
  }
}

export function saveAutoCompactByModel(
  map: AutoCompactByModelMap,
  storageKey = STORAGE_AUTO_COMPACT_BY_MODEL
): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(storageKey, JSON.stringify(map));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(AUTO_COMPACT_CHANGED_EVENT));
    }
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Resolves the effective Auto-Compact settings for a specific model.
 * Strictly isolated per `providerID/modelID` so settings never leak when
 * switching between models (e.g. 1M cloud model vs 90K local model).
 */
export function resolveAutoCompactForModel(params: {
  model: SelectedModel | null | undefined;
  sessionByModel?: AutoCompactByModelMap | null;
  localByModel?: AutoCompactByModelMap | null;
  legacySessionAutoCompact?: AutoCompactSettings | null;
  legacySessionModel?: SelectedModel | null;
}): AutoCompactSettings {
  const key = getModelKey(params.model);
  if (!key) return { ...DEFAULT_AUTO_COMPACT };

  const fromSession = params.sessionByModel?.[key];
  if (fromSession) return normalizeAutoCompactSettings(fromSession);

  if (
    params.legacySessionAutoCompact &&
    getModelKey(params.legacySessionModel) === key
  ) {
    return normalizeAutoCompactSettings(params.legacySessionAutoCompact);
  }

  const fromLocal = params.localByModel?.[key];
  if (fromLocal) return normalizeAutoCompactSettings(fromLocal);

  return { ...DEFAULT_AUTO_COMPACT };
}

export interface AutoCompactTriggerDecision {
  key: string;
  /** True when interrupting an active autonomous agent loop (abort -> compact -> resume). */
  midRun: boolean;
}

/**
 * Pure guard deciding whether the UI should fire automatic session compaction.
 * Supports both idle turns and safe mid-run compaction during long autonomous
 * loops (only when no tool call is actively executing).
 */
export function shouldTriggerAutoCompact(params: {
  settings: AutoCompactSettings;
  sessionId: string | null;
  latestAssistantId: string | null;
  contextUsed: number;
  contextLimit: number;
  isBusy: boolean;
  hasRunningTool: boolean;
  isPostCompaction: boolean;
  isCompactingInProgress: boolean;
  lastTriggeredKey: string | null;
}): AutoCompactTriggerDecision | null {
  const {
    settings,
    sessionId,
    latestAssistantId,
    contextUsed,
    contextLimit,
    isBusy,
    hasRunningTool,
    isPostCompaction,
    isCompactingInProgress,
    lastTriggeredKey,
  } = params;

  if (!settings.enabled) return null;
  if (!sessionId || !latestAssistantId) return null;
  if (isPostCompaction || isCompactingInProgress) return null;
  if (isBusy && hasRunningTool) return null;
  if (contextLimit <= 0 || contextUsed <= 0) return null;

  const pct = (contextUsed / contextLimit) * 100;
  if (pct < settings.thresholdPct) return null;

  const key = `${sessionId}:${latestAssistantId}`;
  if (lastTriggeredKey === key) return null;
  return { key, midRun: isBusy };
}

export function resolveSupportedVariants(modelMeta: OcModel | null | undefined): string[] {
  if (!modelMeta?.variants) return [];
  const keys = Object.entries(modelMeta.variants)
    .filter(([, cfg]) => {
      if (cfg && typeof cfg === "object" && (cfg as { disabled?: boolean }).disabled === true) {
        return false;
      }
      return true;
    })
    .map(([k]) => k);

  return keys.sort((a, b) => {
    const ai = VARIANT_ORDER.indexOf(a.toLowerCase());
    const bi = VARIANT_ORDER.indexOf(b.toLowerCase());
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    return a.localeCompare(b);
  });
}

/**
 * Single source of truth for resolving the effective reasoning variant
 * displayed in TopBar and sent in `sendPromptAsync`.
 */
export function resolveActiveVariant(
  supportedVariants: string[],
  preferredEffort: string
): string | null {
  if (supportedVariants.length === 0) return null;
  if (preferredEffort && supportedVariants.includes(preferredEffort)) {
    return preferredEffort;
  }
  const isBinary =
    supportedVariants.length === 2 &&
    supportedVariants.includes("on") &&
    supportedVariants.includes("off");
  if (isBinary) return "on";
  if (supportedVariants.includes("medium")) return "medium";
  if (supportedVariants.includes("high")) return "high";
  return supportedVariants[0];
}

const PREFERRED_FREE_OPENCODE_MODELS = [
  "deepseek-v4.1-flash-free",
  "mimo-v2.6-flash-free",
  "nemotron-3.5-super-vl-free",
  "big-pickle",
  "beam-free",
  "flint-40b-free",
];

/**
 * Picks the best initial model when no valid saved selection exists:
 * 1) Local llama.cpp Vulkan server model (if present)
 * 2) Actively loaded local LM Studio model (if present)
 * 3) Best zero-cost built-in OpenCode free model (works out-of-the-box with no API keys)
 * 4) First connected provider's default model
 */
export function pickDefaultModel(catalog: OcProviderCatalog | null | undefined): SelectedModel | null {
  if (!catalog) return null;

  // 1. Local llama.cpp Vulkan server (if present)
  const lv = catalog.all.find((p) => p.id === "local-vulkan");
  const lvIds = lv ? Object.keys(lv.models || {}) : [];
  if (lv && lvIds.length > 0) {
    const defId = catalog.default?.["local-vulkan"] && lv.models[catalog.default["local-vulkan"]]
      ? catalog.default["local-vulkan"]
      : lvIds[0];
    return { providerID: "local-vulkan", modelID: defId };
  }

  // 2. Local LM Studio if actively loaded
  const lms = catalog.all.find((p) => p.id === "lmstudio");
  const lmsIds = lms ? Object.keys(lms.models || {}) : [];
  if (lms && lmsIds.length > 0) {
    const defId = catalog.default?.lmstudio && lms.models[catalog.default.lmstudio]
      ? catalog.default.lmstudio
      : lmsIds[0];
    return { providerID: "lmstudio", modelID: defId };
  }

  // 3. Built-in free OpenCode models (zero API key required)
  const oc = catalog.all.find((p) => p.id === "opencode");
  if (oc && oc.models && Object.keys(oc.models).length > 0) {
    for (const preferred of PREFERRED_FREE_OPENCODE_MODELS) {
      if (oc.models[preferred]) {
        return { providerID: "opencode", modelID: preferred };
      }
    }
    const anyFree = Object.values(oc.models).find(
      (m) =>
        m.id.toLowerCase().includes("free") ||
        (m.cost && (m.cost.input || 0) === 0 && (m.cost.output || 0) === 0)
    );
    if (anyFree) {
      return { providerID: "opencode", modelID: anyFree.id };
    }
  }

  // 4. First connected provider's default model
  for (const pid of catalog.connected) {
    const p = catalog.all.find((x) => x.id === pid);
    const modelIds = p ? Object.keys(p.models || {}) : [];
    if (p && modelIds.length > 0) {
      const defId = catalog.default?.[pid] && p.models[catalog.default[pid]] ? catalog.default[pid] : modelIds[0];
      return { providerID: pid, modelID: defId };
    }
  }

  return null;
}
