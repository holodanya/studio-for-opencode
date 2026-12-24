import { readJsonSafe, readJsonStrict, StudioConfig, writeJsonAtomic } from "./config.js";

export type SubagentRoleId =
  | "explore"
  | "researcher"
  | "coder"
  | "senior-coder"
  | "architect"
  | "reviewer"
  | "tester"
  | "general"
  | "local-coder";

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
    defaultModel: "opencode-go/deepseek-v4.1-flash",
    defaultDescription:
      "Fast read-only codebase explorer. Run 2-4 in parallel to map folders, find symbols, trace call paths, and summarize architecture.",
  },
  {
    id: "researcher",
    label: "Researcher",
    tagline: "Web search, Context7 docs, DeepWiki & API comparisons",
    toolsScope: "web-docs",
    defaultSteps: 16,
    defaultModel: "opencode-go/deepseek-v4.1-flash",
    defaultDescription:
      "Web & documentation researcher with Context7, DeepWiki, Exa, and web search.",
  },
  {
    id: "coder",
    label: "Coder",
    tagline: "Default parallel coder (DeepSeek V4.1 Flash high · ~4-5x lighter Go quota)",
    toolsScope: "edit-shell",
    defaultSteps: 32,
    defaultModel: "opencode-go/deepseek-v4.1-flash",
    defaultDescription:
      "Parallel implementation coder with shell verification for features, refactors, UI/backend modules, and tests inside an assigned disjoint scope.",
  },
  {
    id: "senior-coder",
    label: "Senior Coder",
    tagline: "Escalation-only heavy coder (max 1 in flight · DeepSeek V4 Pro low)",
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
    defaultModel: "opencode-go/deepseek-v4.1-flash",
    defaultDescription:
      "Build, typecheck, and test verifier. Runs test suites, linters, and smoke tests without modifying source files.",
  },
  {
    id: "general",
    label: "General",
    tagline: "Autonomous multi-step worker for mixed read + edit + shell tasks",
    toolsScope: "full",
    defaultSteps: 28,
    defaultModel: "opencode-go/deepseek-v4.1-flash",
    defaultDescription:
      "General multi-step subagent worker for mixed research + coding + verification tasks.",
  },
  {
    id: "local-coder",
    label: "Nano Coder",
    tagline: "Fast single-file test/boilerplate writer (14-step cap)",
    toolsScope: "edit-only",
    defaultSteps: 14,
    defaultModel: "opencode-go/deepseek-v4.1-flash",
    defaultDescription:
      "Lightweight coding subagent (14-step cap) for creating or editing self-contained files and unit tests.",
  },
];

export const SUBAGENT_PRESETS: SubagentPresetDef[] = [
  {
    id: "opencode-go-smart",
    name: "OpenCode Go ($10/mo · Flash 1017 Default + V4 Pro Escalation)",
    tagline: "Routes parallel coder & fast roles to DeepSeek V4.1 Flash 1017 ($0.003/M cache), escalation senior-coder & architect to DeepSeek V4 Pro, reviewer to GLM-5.3",
    quotaNote: "Unified PC & Mac default · $10/mo flat subscription · protects weekly Go quota (~4-5x lighter parallel coding)",
    models: {
      explore: "opencode-go/deepseek-v4.1-flash",
      researcher: "opencode-go/deepseek-v4.1-flash",
      coder: "opencode-go/deepseek-v4.1-flash",
      "senior-coder": "opencode-go/deepseek-v4-pro",
      architect: "opencode-go/deepseek-v4-pro",
      reviewer: "opencode-go/glm-5.3",
      tester: "opencode-go/deepseek-v4.1-flash",
      general: "opencode-go/deepseek-v4.1-flash",
      "local-coder": "opencode-go/deepseek-v4.1-flash",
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
      "local-coder": "nano-gpt/deepseek/deepseek-v4.1-flash-1017",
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
      "local-coder": "nano-gpt/deepseek/deepseek-v4.1-flash-1017",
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
      "local-coder": "nano-gpt/deepseek/deepseek-v4.1-flash-1017",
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
      "local-coder": "opencode/deepseek-v4.1-flash-free",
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
      "local-coder": "nano-gpt/deepseek/deepseek-v4.1-flash",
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

  existing.agent = agentMap;
  writeJsonAtomic(cfg.opencodeConfigPath, existing);
  return getSubagentsConfig(cfg);
}
