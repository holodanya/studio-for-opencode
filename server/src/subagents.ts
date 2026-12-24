import { readJsonSafe, readJsonStrict, subagentModelsPath, StudioConfig, writeJsonAtomic } from "./config.js";

export type SubagentRoleId =
  | "explore"
  | "researcher"
  | "coder"
  | "senior-coder"
  | "architect"
  | "reviewer"
  | "tester"
  | "general";

export type SubagentPresetId =
  | "opencode-go-smart"
  | "cache-smart-venice"
  | "cache-smart-google"
  | "quota-saver"
  | "zero-cost"
  | "max-quality";

export interface SubagentRoleConfig {
  id: SubagentRoleId;
  label: string;
  tagline: string;
  toolsScope: "read-only" | "web-docs" | "edit-only" | "edit-shell" | "shell-test" | "full";
  model: string;
  steps: number;
  description: string;
  /** Optional per-role model variant (e.g. "thinking") already present in config. */
  variant?: string;
}

export interface SubagentPresetDef {
  id: SubagentPresetId;
  name: string;
  tagline: string;
  quotaNote: string;
  models: Record<SubagentRoleId, string>;
}

export interface SubagentsConfigResponse {
  roles: SubagentRoleConfig[];
  presets: SubagentPresetDef[];
  activePreset: SubagentPresetId | "custom";
}

const GO_FLASH = "opencode-go/deepseek-v4.1-flash";

const ROLE_META: Array<{
  id: SubagentRoleId;
  label: string;
  tagline: string;
  toolsScope: SubagentRoleConfig["toolsScope"];
  defaultSteps: number;
  defaultModel: string;
  defaultDescription: string;
}> = [
  {
    id: "explore",
    label: "Explorer",
    tagline: "Parallel codebase mapping, symbol search & call-path tracing",
    toolsScope: "read-only",
    defaultSteps: 20,
    defaultModel: GO_FLASH,
    defaultDescription:
      "Fast read-only codebase explorer. Run 2-4 in parallel to map folders, find symbols, trace call paths, and summarize architecture.",
  },
  {
    id: "researcher",
    label: "Researcher",
    tagline: "Web search, Context7 docs, DeepWiki & API comparisons",
    toolsScope: "web-docs",
    defaultSteps: 16,
    defaultModel: GO_FLASH,
    defaultDescription:
      "Web & documentation researcher with Context7, DeepWiki, Exa, and web search.",
  },
  {
    id: "coder",
    label: "Coder",
    tagline: "Default parallel coder for implementation and unit tests",
    toolsScope: "edit-shell",
    defaultSteps: 32,
    defaultModel: GO_FLASH,
    defaultDescription:
      "Parallel implementation coder with shell verification for features, refactors, UI/backend modules, and tests inside an assigned disjoint scope.",
  },
  {
    id: "senior-coder",
    label: "Senior Coder",
    tagline: "Escalation-only heavy coder (max 1 in flight)",
    toolsScope: "edit-shell",
    defaultSteps: 32,
    defaultModel: "opencode-go/deepseek-v4-pro",
    defaultDescription:
      "Escalation-only senior implementation coder (max 1 in flight) when coder fails twice on a slice or for genuinely complex concurrency/security/core refactors.",
  },
  {
    id: "architect",
    label: "Architect",
    tagline: "Fast senior root-cause debugging, design & security trade-off analysis",
    toolsScope: "read-only",
    defaultSteps: 22,
    defaultModel: "opencode-go/deepseek-v4-pro",
    defaultDescription:
      "Senior analyst & systems architect (read-only) for root-cause debugging, system design, concurrency/security audits.",
  },
  {
    id: "reviewer",
    label: "Reviewer",
    tagline: "Independent second-opinion code & diff auditor (diverse model family)",
    toolsScope: "read-only",
    defaultSteps: 24,
    defaultModel: "opencode-go/glm-5.3",
    defaultDescription:
      "Independent second-opinion code reviewer to catch bugs, regressions, security issues, and missing tests.",
  },
  {
    id: "tester",
    label: "Tester",
    tagline: "Runs test suites, typechecks, builds & diagnoses failures",
    toolsScope: "shell-test",
    defaultSteps: 24,
    defaultModel: GO_FLASH,
    defaultDescription:
      "Build, typecheck, and test verifier. Runs test suites, linters, and smoke tests without modifying source files.",
  },
  {
    id: "general",
    label: "General",
    tagline: "Autonomous multi-step worker for mixed read + edit + shell tasks",
    toolsScope: "full",
    defaultSteps: 28,
    defaultModel: GO_FLASH,
    defaultDescription:
      "General multi-step subagent worker for mixed research + coding + verification tasks.",
  },
];

export const SUBAGENT_PRESETS: SubagentPresetDef[] = [
  {
    id: "opencode-go-smart",
    name: "OpenCode Go (Flash + V4 Pro)",
    tagline: "DeepSeek V4.1 Flash for parallel tasks, V4 Pro for senior-coder and architect, GLM-5.3 for reviewer",
    quotaNote: "OpenCode Go subscription shared across the selected roles",
    models: {
      explore: GO_FLASH,
      researcher: GO_FLASH,
      coder: GO_FLASH,
      "senior-coder": "opencode-go/deepseek-v4-pro",
      architect: "opencode-go/deepseek-v4-pro",
      reviewer: "opencode-go/glm-5.3",
      tester: GO_FLASH,
      general: GO_FLASH,
    },
  },
  {
    id: "cache-smart-venice",
    name: "Cache-Smart (Venice + NanoGPT Gen)",
    tagline: "Non-Google Venice open-weight models (cheap cache, no step-cap 400s) for reads/tests/review; NanoGPT strictly for code gen",
    quotaNote: "Unified PC & Mac default · protects NanoGPT weekly quota & avoids paid Google API",
    models: {
      explore: "venice/qwen-3-8-flash",
      researcher: "venice/deepseek-v4-1-flash-1017",
      coder: "venice/deepseek-v4-1-flash-1017",
      "senior-coder": "nano-gpt/deepseek/deepseek-v4-pro-0813",
      architect: "venice/qwen-4-max",
      reviewer: "venice/z-ai-glm-5-3",
      tester: "venice/qwen-3-8-flash",
      general: "venice/deepseek-v4-1-flash-1017",
    },
  },
  {
    id: "cache-smart-google",
    name: "Cache-Smart (Google API + NanoGPT Gen)",
    tagline: "Direct Google Gemini API + Venice GLM-5.3; NanoGPT only for code gen (uses paid Google API key)",
    quotaNote: "Optional pay-as-you-go Google API routing",
    models: {
      explore: "google/gemini-3.8-flash",
      researcher: "google/gemini-3.8-flash",
      coder: "google/gemini-3.8-flash",
      "senior-coder": "nano-gpt/deepseek/deepseek-v4-pro-0813",
      architect: "google/gemini-4-hydrogen",
      reviewer: "venice/z-ai-glm-5-3",
      tester: "google/gemini-3.5-flash-lite",
      general: "google/gemini-3.8-flash",
    },
  },
  {
    id: "quota-saver",
    name: "Quota Saver (All NanoGPT Pro)",
    tagline: "Routes all roles to NanoGPT Pro models (DeepSeek V4 Pro + Flash 1017 + GLM-5.3)",
    quotaNote: "Uses NanoGPT Pro weekly subscription (~0$ extra)",
    models: {
      explore: "nano-gpt/deepseek/deepseek-v4.1-flash-1017",
      researcher: "nano-gpt/deepseek/deepseek-v4.1-flash-1017",
      coder: "nano-gpt/deepseek/deepseek-v4.1-flash-1017",
      "senior-coder": "nano-gpt/deepseek/deepseek-v4-pro-0813",
      architect: "nano-gpt/deepseek/deepseek-v4-pro-0813",
      reviewer: "nano-gpt/z-ai/glm-5.3",
      tester: "nano-gpt/deepseek/deepseek-v4.1-flash-1017",
      general: "nano-gpt/deepseek/deepseek-v4-pro-0813",
    },
  },
  {
    id: "zero-cost",
    name: "Zero-Cost (OpenCode Free)",
    tagline: "Routes subagents to built-in free OpenCode models when quotas are tight",
    quotaNote: "0 quota cost on paid subscriptions",
    models: {
      explore: "opencode/deepseek-v4.1-flash-free",
      researcher: "opencode/deepseek-v4.1-flash-free",
      coder: "opencode/deepseek-v4.1-flash-free",
      "senior-coder": "opencode/mimo-v2.6-flash-free",
      architect: "opencode/deepseek-v4.1-flash-free",
      reviewer: "opencode/mimo-v2.6-flash-free",
      tester: "opencode/deepseek-v4.1-flash-free",
      general: "opencode/mimo-v2.6-flash-free",
    },
  },
  {
    id: "max-quality",
    name: "Max Quality (Hybrid)",
    tagline: "Thinking models for Architect & Reviewer, DeepSeek V4 Pro for Coder & Senior Coder, GPT-5.4 Mini for General",
    quotaNote: "Mostly NanoGPT Pro + light OpenAI Plus on General",
    models: {
      explore: "nano-gpt/deepseek/deepseek-v4.1-flash",
      researcher: "nano-gpt/deepseek/deepseek-v4.1-flash",
      coder: "nano-gpt/deepseek/deepseek-v4-pro-0813",
      "senior-coder": "nano-gpt/deepseek/deepseek-v4-pro-0813:thinking",
      architect: "nano-gpt/deepseek/deepseek-v4-pro-0813:thinking",
      reviewer: "nano-gpt/z-ai/glm-5.3:thinking",
      tester: "nano-gpt/deepseek/deepseek-v4.1-flash",
      general: "openai/gpt-5.4-mini",
    },
  },
];

interface OpenCodeAgentEntry {
  description?: string;
  mode?: string;
  model?: string;
  steps?: number;
  prompt?: string;
  tools?: Record<string, boolean>;
  [key: string]: unknown;
}

interface OpenCodeConfigWithAgents {
  agent?: Record<string, OpenCodeAgentEntry>;
  [key: string]: unknown;
}

function detectActivePreset(roles: SubagentRoleConfig[]): SubagentPresetId | "custom" {
  const byId = new Map(roles.map((r) => [r.id, r.model]));
  for (const preset of SUBAGENT_PRESETS) {
    const matches = ROLE_META.every((m) => byId.get(m.id) === preset.models[m.id]);
    if (matches) return preset.id;
  }
  return "custom";
}

export function getSubagentsConfig(cfg: StudioConfig): SubagentsConfigResponse {
  const raw = readJsonSafe<OpenCodeConfigWithAgents>(cfg.opencodeConfigPath, {});
  const agentMap = raw.agent && typeof raw.agent === "object" ? raw.agent : {};

  const roles: SubagentRoleConfig[] = ROLE_META.map((meta) => {
    const entry = agentMap[meta.id] || {};
    const model =
      typeof entry.model === "string" && entry.model.trim()
        ? entry.model.trim()
        : meta.defaultModel;
    const steps =
      typeof entry.steps === "number" && Number.isFinite(entry.steps) && entry.steps >= 1
        ? Math.min(50, Math.floor(entry.steps))
        : meta.defaultSteps;
    const description =
      typeof entry.description === "string" && entry.description.trim()
        ? entry.description.trim()
        : meta.defaultDescription;

    return {
      id: meta.id,
      label: meta.label,
      tagline: meta.tagline,
      toolsScope: meta.toolsScope,
      model,
      steps,
      description,
      ...(typeof entry.variant === "string" && entry.variant.trim()
        ? { variant: entry.variant.trim().slice(0, 80) }
        : {}),
    };
  });

  return {
    roles,
    presets: SUBAGENT_PRESETS,
    activePreset: detectActivePreset(roles),
  };
}

export interface UpdateSubagentsPayload {
  preset?: SubagentPresetId;
  updates?: Array<{
    id: string;
    model?: string;
    steps?: number;
  }>;
}

const VALID_ROLE_IDS = new Set<string>(ROLE_META.map((m) => m.id));

export function updateSubagentsConfig(
  cfg: StudioConfig,
  payload: UpdateSubagentsPayload
): SubagentsConfigResponse {
  const loaded = readJsonStrict<OpenCodeConfigWithAgents>(cfg.opencodeConfigPath);
  if (!loaded.ok) {
    throw new Error(loaded.error || "Failed to read OpenCode config safely");
  }
  const existing = loaded.data;
  const agentMap: Record<string, OpenCodeAgentEntry> =
    existing.agent && typeof existing.agent === "object" ? { ...existing.agent } : {};

  if (payload.preset) {
    const preset = SUBAGENT_PRESETS.find((p) => p.id === payload.preset);
    if (!preset) {
      throw new Error(`Unknown subagent preset: ${payload.preset}`);
    }
    for (const meta of ROLE_META) {
      const prev = agentMap[meta.id] || {
        description: meta.defaultDescription,
        mode: "subagent",
        steps: meta.defaultSteps,
      };
      agentMap[meta.id] = {
        ...prev,
        mode: prev.mode || "subagent",
        model: preset.models[meta.id],
      };
    }
  }

  if (Array.isArray(payload.updates)) {
    for (const upd of payload.updates) {
      if (!upd || !VALID_ROLE_IDS.has(upd.id)) continue;
      const meta = ROLE_META.find((m) => m.id === upd.id)!;
      const prev = agentMap[upd.id] || {
        description: meta.defaultDescription,
        mode: "subagent",
        steps: meta.defaultSteps,
      };
      const next: OpenCodeAgentEntry = { ...prev, mode: prev.mode || "subagent" };
      if (typeof upd.model === "string" && upd.model.trim() && upd.model.includes("/")) {
        next.model = upd.model.trim();
      }
      if (typeof upd.steps === "number" && Number.isFinite(upd.steps)) {
        next.steps = Math.min(50, Math.max(1, Math.floor(upd.steps)));
      }
      agentMap[upd.id] = next;
    }
  }

  const overrides: Record<string, string> = {};
  for (const meta of ROLE_META) {
    const next = agentMap[meta.id];
    if (!next?.model) continue;
    if (next.model !== meta.defaultModel) overrides[meta.id] = next.model;
    if (next.model !== existing.agent?.[meta.id]?.model) {
      // Variants belong to a particular model, not to the role.
      delete next.variant;
    }
  }

  const previous = existing.agent;
  existing.agent = agentMap;
  writeJsonAtomic(cfg.opencodeConfigPath, existing);
  const stateDir = (cfg as { stateDir?: string }).stateDir;
  if (stateDir) {
    try {
      writeJsonAtomic(subagentModelsPath(stateDir), overrides);
    } catch (error) {
      writeJsonAtomic(cfg.opencodeConfigPath, { ...existing, agent: previous });
      throw error;
    }
  }
  return getSubagentsConfig(cfg);
}
