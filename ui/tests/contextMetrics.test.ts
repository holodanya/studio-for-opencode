import assert from "node:assert/strict";
import test from "node:test";
import {
  computeCompactionReserved,
  computeTokenTotal,
  DEFAULT_AUTO_COMPACT,
  extractContextMetrics,
  extractSessionRunSettings,
  getModelKey,
  hasActiveToolCall,
  pickDefaultModel,
  resolveActiveVariant,
  resolveAutoCompactForModel,
  resolveSupportedVariants,
  sanitizeAutoCompactMap,
  shouldTriggerAutoCompact,
} from "../src/lib/contextMetrics.ts";
import type { OcMessageBundle, OcProviderCatalog } from "../src/lib/types.ts";

const catalog: OcProviderCatalog = {
  connected: ["lmstudio", "venice", "nano-gpt"],
  default: {},
  all: [
    {
      id: "lmstudio",
      name: "LM Studio",
      models: {
        "27b": {
          id: "27b",
          providerID: "lmstudio",
          name: "27b",
          limit: { context: 65536 },
          variants: {
            on: { enable_thinking: true },
            off: { enable_thinking: false },
            low: { disabled: true },
            medium: { disabled: true },
            high: { disabled: true },
          },
        },
      },
    },
    {
      id: "venice",
      name: "Venice",
      models: {
        "deepseek-v4-1-flash-1017": {
          id: "deepseek-v4-1-flash-1017",
          providerID: "venice",
          name: "DeepSeek v4.1 Flash (1017)",
          limit: { context: 1_000_000 },
          variants: {
            none: { reasoningEffort: "none" },
            low: { reasoningEffort: "low" },
            high: { reasoningEffort: "high" },
            max: { reasoningEffort: "max" },
          },
        },
      },
    },
  ],
};

test("in-flight assistant message with zeroed tokens preserves previous step context usage", () => {
  const messages: OcMessageBundle[] = [
    {
      info: {
        id: "msg_1",
        sessionID: "ses_1",
        role: "assistant",
        providerID: "venice",
        modelID: "deepseek-v4-1-flash-1017",
        variant: "max",
        time: { created: 1, completed: 2 },
        tokens: {
          total: 137434,
          input: 2228,
          output: 114,
          reasoning: 0,
          cache: { read: 135092, write: 0 },
        },
      },
      parts: [],
    },
    {
      info: {
        id: "msg_2",
        sessionID: "ses_1",
        role: "assistant",
        providerID: "venice",
        modelID: "deepseek-v4-1-flash-1017",
        variant: "max",
        time: { created: 3 },
        // OpenCode initializes every new streaming step with all zeros
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      },
      parts: [],
    },
  ];

  const metrics = extractContextMetrics(
    messages,
    catalog,
    { providerID: "lmstudio", modelID: "27b" },
    true
  );

  assert.equal(metrics.contextUsed, 137434);
  // While busy, uses the actually running model's 1M limit rather than local 65.5K
  assert.equal(metrics.contextLimit, 1_000_000);
  assert.equal(metrics.activeRunVariant, "max");
  assert.equal(metrics.breakdown?.cacheRead, 135092);
  assert.equal(metrics.isPostCompaction, false);
});

test("step-finish part tokens update context immediately even before message.info.tokens populates", () => {
  const messages: OcMessageBundle[] = [
    {
      info: {
        id: "msg_1",
        sessionID: "ses_1",
        role: "assistant",
        providerID: "venice",
        modelID: "deepseek-v4-1-flash-1017",
        time: { created: 1 },
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      },
      parts: [
        {
          id: "prt_1",
          sessionID: "ses_1",
          messageID: "msg_1",
          type: "step-finish",
          reason: "tool-calls",
          tokens: {
            input: 3100,
            output: 200,
            reasoning: 900,
            cache: { read: 120000, write: 500 },
          },
        },
      ],
    },
  ];

  const metrics = extractContextMetrics(
    messages,
    catalog,
    { providerID: "venice", modelID: "deepseek-v4-1-flash-1017" },
    true
  );

  assert.equal(metrics.contextUsed, 124700);
  assert.equal(metrics.breakdown?.reasoning, 900);
  assert.equal(metrics.breakdown?.cacheWrite, 500);
});

test("post-compaction summary reports compact summary output instead of summarizer input", () => {
  const messages: OcMessageBundle[] = [
    {
      info: {
        id: "msg_old",
        sessionID: "ses_1",
        role: "assistant",
        providerID: "venice",
        modelID: "deepseek-v4-1-flash-1017",
        variant: "max",
        time: { created: 1, completed: 2 },
        tokens: { total: 192295, input: 366, output: 1126, cache: { read: 190336, write: 0 } },
      },
      parts: [],
    },
    {
      info: {
        id: "msg_compact",
        sessionID: "ses_1",
        role: "assistant",
        agent: "compaction",
        mode: "compaction",
        summary: true,
        providerID: "venice",
        modelID: "deepseek-v4-1-flash-1017",
        time: { created: 3, completed: 4 },
        tokens: {
          total: 106814,
          input: 103090,
          output: 2677,
          reasoning: 1047,
          cache: { read: 0, write: 0 },
        },
      },
      parts: [
        {
          id: "prt_text",
          sessionID: "ses_1",
          messageID: "msg_compact",
          type: "text",
          text: "Summary text".repeat(100),
        },
      ],
    },
  ];

  const metrics = extractContextMetrics(
    messages,
    catalog,
    { providerID: "venice", modelID: "deepseek-v4-1-flash-1017" },
    false
  );

  assert.equal(metrics.isPostCompaction, true);
  assert.equal(metrics.contextUsed, 2677);
  assert.equal(metrics.compactionFromTokens, 103090);
  // Preserves prior variant from non-compaction message
  assert.equal(metrics.activeRunVariant, "max");

  // Failed compaction with API error must NOT flip isPostCompaction to true
  const failedCompactionMetrics = extractContextMetrics(
    [
      messages[0],
      {
        info: {
          id: "msg_compact_err",
          sessionID: "ses_1",
          role: "assistant",
          agent: "compaction",
          mode: "compaction",
          summary: true,
          providerID: "venice",
          modelID: "deepseek-v4-1-flash-1017",
          time: { created: 5, completed: 6 },
          error: { name: "APIError", data: { message: "Bad Request: Invalid request parameters" } },
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        },
        parts: [],
      },
    ],
    catalog,
    { providerID: "venice", modelID: "deepseek-v4-1-flash-1017" },
    false
  );
  assert.equal(failedCompactionMetrics.isPostCompaction, false);
  assert.equal(failedCompactionMetrics.contextUsed, 192295);
});

test("computeCompactionReserved and shouldTriggerAutoCompact guard thresholds and dedup", () => {
  assert.equal(computeCompactionReserved(1_000_000, 60), 400_000);
  assert.equal(computeCompactionReserved(65_536, 60), 26_214);
  // Tiny threshold still preserves at least 8192 usable tokens
  assert.equal(computeCompactionReserved(16_384, 5), 8_192);

  const base = {
    settings: { enabled: true, thresholdPct: 60 },
    sessionId: "ses_1",
    latestAssistantId: "msg_10",
    contextUsed: 620_000,
    contextLimit: 1_000_000,
    isBusy: false,
    hasRunningTool: false,
    isPostCompaction: false,
    isCompactingInProgress: false,
    lastTriggeredKey: null,
  };

  assert.deepEqual(shouldTriggerAutoCompact(base), { key: "ses_1:msg_10", midRun: false });
  // Mid-run compaction fires safely between tool calls (isBusy=true, hasRunningTool=false)
  assert.deepEqual(shouldTriggerAutoCompact({ ...base, isBusy: true, hasRunningTool: false }), {
    key: "ses_1:msg_10",
    midRun: true,
  });
  // Never interrupts an actively running tool call
  assert.equal(shouldTriggerAutoCompact({ ...base, isBusy: true, hasRunningTool: true }), null);
  // Anti-loop: never re-triggers for same message or while already compacting
  assert.equal(shouldTriggerAutoCompact({ ...base, lastTriggeredKey: "ses_1:msg_10" }), null);
  assert.equal(shouldTriggerAutoCompact({ ...base, isCompactingInProgress: true }), null);
  assert.equal(shouldTriggerAutoCompact({ ...base, isPostCompaction: true }), null);
  assert.equal(shouldTriggerAutoCompact({ ...base, settings: { enabled: false, thresholdPct: 60 } }), null);
  assert.equal(shouldTriggerAutoCompact({ ...base, contextUsed: 590_000 }), null);

  assert.equal(
    hasActiveToolCall([
      {
        info: { id: "m1", sessionID: "s1", role: "assistant", time: { created: 1 } },
        parts: [
          {
            id: "p1",
            sessionID: "s1",
            messageID: "m1",
            type: "tool",
            callID: "c1",
            tool: "bash",
            state: { status: "running", input: {}, time: { start: 1 } },
          },
        ],
      },
    ]),
    true
  );

  // Completed turn with stale running tool must NOT block auto-compact
  assert.equal(
    hasActiveToolCall([
      {
        info: { id: "m1", sessionID: "s1", role: "assistant", time: { created: 1, completed: 5 } },
        parts: [
          {
            id: "p1",
            sessionID: "s1",
            messageID: "m1",
            type: "tool",
            callID: "c1",
            tool: "edit",
            state: { status: "running", input: {}, time: { start: 1 } },
          },
        ],
      },
    ]),
    false
  );
});

test("computeTokenTotal sums all fields when total is absent", () => {
  assert.equal(
    computeTokenTotal({ input: 100, output: 50, reasoning: 25, cache: { read: 800, write: 25 } }),
    1000
  );
  assert.equal(computeTokenTotal({ input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }), 0);
});

test("resolveSupportedVariants filters disabled variants and resolveActiveVariant matches TopBar/send", () => {
  const qwenVariants = resolveSupportedVariants(catalog.all[0].models["27b"]);
  assert.deepEqual(qwenVariants, ["off", "on"]);
  assert.equal(resolveActiveVariant(qwenVariants, "auto"), "on");
  assert.equal(resolveActiveVariant(qwenVariants, "off"), "off");

  const dsVariants = resolveSupportedVariants(catalog.all[1].models["deepseek-v4-1-flash-1017"]);
  assert.deepEqual(dsVariants, ["none", "low", "high", "max"]);
  assert.equal(resolveActiveVariant(dsVariants, "auto"), "high");
  assert.equal(resolveActiveVariant(dsVariants, "max"), "max");
  assert.equal(resolveActiveVariant([], "max"), null);
});

test("extractSessionRunSettings recovers model, variant, and agent from user/assistant messages while skipping compaction", () => {
  const fromUserOnly = extractSessionRunSettings([
    {
      info: {
        id: "msg_u1",
        sessionID: "ses_1",
        role: "user",
        agent: "build",
        variant: "high",
        model: { providerID: "openai", modelID: "gpt-5.4" },
        time: { created: 100 },
      },
      parts: [],
    },
  ]);
  assert.deepEqual(fromUserOnly, {
    model: { providerID: "openai", modelID: "gpt-5.4" },
    variant: "high",
    agent: "build",
    sourceMessageId: "msg_u1",
  });

  const withCompaction = extractSessionRunSettings([
    {
      info: {
        id: "msg_a1",
        sessionID: "ses_1",
        role: "assistant",
        agent: "plan",
        variant: "max",
        providerID: "venice",
        modelID: "deepseek-v4-1-flash-1017",
        time: { created: 200, completed: 210 },
      },
      parts: [],
    },
    {
      info: {
        id: "msg_c1",
        sessionID: "ses_1",
        role: "assistant",
        agent: "compaction",
        summary: true,
        providerID: "venice",
        modelID: "deepseek-v4-1-flash-1017",
        time: { created: 300, completed: 310 },
      },
      parts: [],
    },
  ]);
  assert.deepEqual(withCompaction, {
    model: { providerID: "venice", modelID: "deepseek-v4-1-flash-1017" },
    variant: "max",
    agent: "plan",
    sourceMessageId: "msg_c1",
  });
});

test("pickDefaultModel prefers loaded lmstudio, else free built-in opencode model", () => {
  // With lmstudio loaded -> chooses lmstudio
  assert.deepEqual(pickDefaultModel(catalog), { providerID: "lmstudio", modelID: "27b" });

  // Clean PC with only built-in opencode provider -> chooses free model out of the box
  const portableCatalog: OcProviderCatalog = {
    connected: ["opencode"],
    default: { opencode: "paid-model" },
    all: [
      {
        id: "opencode",
        name: "OpenCode",
        models: {
          "paid-model": {
            id: "paid-model",
            providerID: "opencode",
            name: "Paid",
            cost: { input: 2, output: 10 },
          },
          "deepseek-v4.1-flash-free": {
            id: "deepseek-v4.1-flash-free",
            providerID: "opencode",
            name: "DeepSeek V4.1 Flash Free",
            cost: { input: 0, output: 0 },
          },
        },
      },
    ],
  };
  assert.deepEqual(pickDefaultModel(portableCatalog), {
    providerID: "opencode",
    modelID: "deepseek-v4.1-flash-free",
  });
});

const vulkanCatalog: OcProviderCatalog = {
  connected: ["local-vulkan", "lmstudio"],
  default: { "local-vulkan": "qwen3.8-27b-vulkan", lmstudio: "27b" },
  all: [
    {
      id: "local-vulkan",
      name: "Local Vulkan",
      models: {
        "qwen3.8-27b-vulkan": {
          id: "qwen3.8-27b-vulkan",
          providerID: "local-vulkan",
          name: "Qwen3.8 27B (Vulkan)",
          limit: { context: 65536 },
        },
      },
    },
    {
      id: "lmstudio",
      name: "LM Studio",
      models: {
        "27b": {
          id: "27b",
          providerID: "lmstudio",
          name: "27b",
          limit: { context: 65536 },
        },
      },
    },
  ],
};

test("pickDefaultModel prefers the local Vulkan server model over LM Studio", () => {
  assert.deepEqual(pickDefaultModel(vulkanCatalog), {
    providerID: "local-vulkan",
    modelID: "qwen3.8-27b-vulkan",
  });
});

test("pickDefaultModel falls back to LM Studio when no local Vulkan provider is present", () => {
  const withoutVulkan: OcProviderCatalog = {
    connected: vulkanCatalog.connected.filter((id) => id !== "local-vulkan"),
    default: { lmstudio: "27b" },
    all: vulkanCatalog.all.filter((provider) => provider.id !== "local-vulkan"),
  };

  assert.deepEqual(pickDefaultModel(withoutVulkan), {
    providerID: "lmstudio",
    modelID: "27b",
  });
});

test("pickDefaultModel falls back to LM Studio when the local Vulkan provider exposes no models", () => {
  const emptyVulkan: OcProviderCatalog = {
    connected: vulkanCatalog.connected,
    default: vulkanCatalog.default,
    all: vulkanCatalog.all.map((provider) =>
      provider.id === "local-vulkan" ? { ...provider, models: {} } : provider
    ),
  };

  assert.deepEqual(pickDefaultModel(emptyVulkan), {
    providerID: "lmstudio",
    modelID: "27b",
  });
});

test("resolveAutoCompactForModel isolates settings per model and never leaks across model switches", () => {
  const bigCloud = { providerID: "openai", modelID: "gpt-5.4" };
  const local27b = { providerID: "lmstudio", modelID: "27b" };
  const unconfigured = { providerID: "venice", modelID: "claude-opus-4-6" };

  assert.equal(getModelKey(bigCloud), "openai/gpt-5.4");
  assert.equal(getModelKey(null), null);

  const localByModel = sanitizeAutoCompactMap({
    "openai/gpt-5.4": { enabled: true, thresholdPct: 15 },
    "lmstudio/27b": { enabled: true, thresholdPct: 75 },
    "bad-key-no-slash": { enabled: true, thresholdPct: 50 },
    "venice/clamped": { enabled: true, thresholdPct: 140 },
  });

  assert.equal("bad-key-no-slash" in localByModel, false);
  assert.deepEqual(localByModel["venice/clamped"], { enabled: true, thresholdPct: 90 });

  // Switching between models loads each model's own settings independently
  assert.deepEqual(
    resolveAutoCompactForModel({ model: bigCloud, localByModel }),
    { enabled: true, thresholdPct: 15 }
  );
  assert.deepEqual(
    resolveAutoCompactForModel({ model: local27b, localByModel }),
    { enabled: true, thresholdPct: 75 }
  );
  // A freshly picked model without saved settings falls back to default (OFF 60%), not another model's config
  assert.deepEqual(
    resolveAutoCompactForModel({ model: unconfigured, localByModel }),
    DEFAULT_AUTO_COMPACT
  );

  // Per-session per-model override takes precedence only for that specific model
  const sessionByModel = {
    "openai/gpt-5.4": { enabled: true, thresholdPct: 25 },
  };
  assert.deepEqual(
    resolveAutoCompactForModel({ model: bigCloud, sessionByModel, localByModel }),
    { enabled: true, thresholdPct: 25 }
  );
  assert.deepEqual(
    resolveAutoCompactForModel({ model: local27b, sessionByModel, localByModel }),
    { enabled: true, thresholdPct: 75 }
  );

  // Legacy single autoCompact field applies ONLY when legacySessionModel matches, never leaks on switch
  assert.deepEqual(
    resolveAutoCompactForModel({
      model: unconfigured,
      localByModel,
      legacySessionModel: bigCloud,
      legacySessionAutoCompact: { enabled: true, thresholdPct: 20 },
    }),
    DEFAULT_AUTO_COMPACT
  );
  assert.deepEqual(
    resolveAutoCompactForModel({
      model: unconfigured,
      localByModel,
      legacySessionModel: unconfigured,
      legacySessionAutoCompact: { enabled: true, thresholdPct: 20 },
    }),
    { enabled: true, thresholdPct: 20 }
  );
});
