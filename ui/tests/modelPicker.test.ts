import test from "node:test";
import assert from "node:assert/strict";
import type { OcModel, OcProvider, OcProviderCatalog } from "../src/lib/types.ts";
import {
  buildProviderGroups,
  buildReadyProviderPills,
  computeInitialExpandedProviders,
  formatCtx,
  getModelCapabilities,
  isProviderReady,
  recordRecentModel,
  removeRecentModel,
  resolveKeyedModels,
  searchCatalogModels,
} from "../src/lib/modelPicker.ts";

function makeModel(
  providerID: string,
  id: string,
  name: string,
  extra: Partial<OcModel> = {}
): OcModel {
  return {
    id,
    providerID,
    name,
    limit: { context: 128_000, output: 16_384 },
    ...extra,
  };
}

function makeBigProvider(id: string, name: string, count: number): OcProvider {
  const models: Record<string, OcModel> = {};
  for (let i = 1; i <= count; i++) {
    const mid = `model-${String(i).padStart(2, "0")}`;
    models[mid] = makeModel(id, mid, `${name} Model ${i}`);
  }
  return { id, name, models };
}

const sampleCatalog: OcProviderCatalog = {
  connected: ["opencode-go", "nano-gpt", "opencode"],
  default: { "opencode-go": "deepseek-v4.1-flash" },
  all: [
    {
      id: "opencode-go",
      name: "OpenCode Go",
      models: {
        "deepseek-v4.1-flash": makeModel("opencode-go", "deepseek-v4.1-flash", "DeepSeek V4.1 Flash", {
          limit: { context: 1_000_000 },
          capabilities: { reasoning: true },
        }),
        "mimo-v2.6-pro": makeModel("opencode-go", "mimo-v2.6-pro", "MiMo-V2.6-Pro", {
          limit: { context: 256_000 },
          capabilities: { reasoning: true },
        }),
      },
    },
    {
      id: "lmstudio",
      name: "LM Studio",
      models: {
        "bonsai-27b": makeModel("lmstudio", "bonsai-27b", "Bonsai 27B", {
          limit: { context: 65_536 },
          capabilities: { reasoning: true, attachment: true },
        }),
      },
    },
    {
      id: "opencode",
      name: "OpenCode",
      models: {
        "free-flash": makeModel("opencode", "free-flash", "Free Flash", {
          cost: { input: 0, output: 0 },
        }),
      },
    },
    makeBigProvider("nano-gpt", "NanoGPT", 30),
    {
      id: "anthropic",
      name: "Anthropic",
      models: {
        "claude-sonnet": makeModel("anthropic", "claude-sonnet", "Claude Sonnet", {
          capabilities: { reasoning: true, input: { image: true } },
        }),
      },
    },
  ],
};

test("recordRecentModel promotes MRU, deduplicates, enforces max cap, and removes cleanly", () => {
  let recents: string[] = [];
  recents = recordRecentModel(recents, { providerID: "opencode-go", modelID: "m1" }, 3);
  recents = recordRecentModel(recents, { providerID: "opencode-go", modelID: "m2" }, 3);
  recents = recordRecentModel(recents, { providerID: "opencode-go", modelID: "m3" }, 3);
  recents = recordRecentModel(recents, { providerID: "opencode-go", modelID: "m4" }, 3);
  assert.deepEqual(recents, ["opencode-go/m4", "opencode-go/m3", "opencode-go/m2"]);

  // Re-selecting m2 moves it to the top without duplicates
  recents = recordRecentModel(recents, { providerID: "opencode-go", modelID: "m2" }, 3);
  assert.deepEqual(recents, ["opencode-go/m2", "opencode-go/m4", "opencode-go/m3"]);

  recents = removeRecentModel(recents, "opencode-go/m4");
  assert.deepEqual(recents, ["opencode-go/m2", "opencode-go/m3"]);
});

test("resolveKeyedModels filters missing models and respects readyOnly", () => {
  const connected = new Set(sampleCatalog.connected);
  const allResolved = resolveKeyedModels(
    sampleCatalog,
    [
      "opencode-go/mimo-v2.6-pro",
      "anthropic/claude-sonnet",
      "opencode-go/deleted-model",
      "lmstudio/bonsai-27b",
    ],
    connected
  );
  assert.deepEqual(
    allResolved.map((x) => x.key),
    ["opencode-go/mimo-v2.6-pro", "anthropic/claude-sonnet", "lmstudio/bonsai-27b"]
  );

  const readyOnly = resolveKeyedModels(
    sampleCatalog,
    ["opencode-go/mimo-v2.6-pro", "anthropic/claude-sonnet", "lmstudio/bonsai-27b"],
    connected,
    { readyOnly: true }
  );
  assert.deepEqual(
    readyOnly.map((x) => x.key),
    ["opencode-go/mimo-v2.6-pro", "lmstudio/bonsai-27b"]
  );
});

test("buildReadyProviderPills returns only connected/local providers ordered by workflow priority", () => {
  const pills = buildReadyProviderPills(sampleCatalog, new Set(sampleCatalog.connected));
  assert.deepEqual(
    pills.map((p) => `${p.id}:${p.count}`),
    ["opencode-go:2", "local:1", "opencode:1", "nano-gpt:30"]
  );
});

test("searchCatalogModels supports multi-token queries, trait keywords, and splits ready vs disconnected", () => {
  const connected = new Set(sampleCatalog.connected);
  const favs = new Set(["opencode-go/mimo-v2.6-pro"]);
  const recents = new Set(["opencode-go/deepseek-v4.1-flash"]);

  const goFlash = searchCatalogModels(sampleCatalog, "go flash", connected, favs, recents);
  assert.equal(goFlash.ready.length, 1);
  assert.equal(goFlash.ready[0].key, "opencode-go/deepseek-v4.1-flash");

  const vision = searchCatalogModels(sampleCatalog, "vision", connected, favs, recents);
  assert.deepEqual(
    vision.ready.map((x) => x.key),
    ["lmstudio/bonsai-27b"]
  );
  assert.deepEqual(
    vision.other.map((x) => x.key),
    ["anthropic/claude-sonnet"]
  );
});

test("computeInitialExpandedProviders keeps giant providers collapsed when quick-access exists", () => {
  const connected = new Set(sampleCatalog.connected);
  const groups = buildProviderGroups(
    sampleCatalog,
    connected,
    new Set(),
    new Set(),
    "ready",
    "all"
  );

  // With quick access and a huge selected provider (NanoGPT 30 models), keep it collapsed
  const collapsedWithQuick = computeInitialExpandedProviders(groups, "nano-gpt", true);
  assert.equal(collapsedWithQuick.size, 0);

  // With quick access and compact selected provider (OpenCode Go, 2 models), expand only OpenCode Go
  const compactSelected = computeInitialExpandedProviders(groups, "opencode-go", true);
  assert.deepEqual([...compactSelected], ["opencode-go"]);

  // First-time user (no quick access): expand up to 2 compact providers, skip 30-model NanoGPT
  const firstRun = computeInitialExpandedProviders(groups, null, false);
  assert.equal(firstRun.has("nano-gpt"), false);
  assert.equal(firstRun.size, 2);
});

test("getModelCapabilities and formatCtx summarize traits and context sizes cleanly", () => {
  assert.deepEqual(
    getModelCapabilities(sampleCatalog.all[1].models["bonsai-27b"]),
    { reasoning: true, vision: true, free: false }
  );
  assert.deepEqual(
    getModelCapabilities(sampleCatalog.all[2].models["free-flash"]),
    { reasoning: false, vision: false, free: true }
  );
  assert.equal(formatCtx(1_000_000), "1M");
  assert.equal(formatCtx(1_500_000), "1.5M");
  assert.equal(formatCtx(65_536), "66K");
  assert.equal(formatCtx(undefined), "");
});

test("built-in free opencode models stay ready even when connected[] is empty on a clean install", () => {
  const cleanCatalog: OcProviderCatalog = {
    all: [
      {
        id: "opencode",
        name: "OpenCode",
        models: {
          "deepseek-v4.1-flash-free": {
            id: "deepseek-v4.1-flash-free",
            name: "DeepSeek V4.1 Flash Free",
            providerID: "opencode",
            cost: { input: 0, output: 0 },
          },
        },
      },
      {
        id: "anthropic",
        name: "Anthropic",
        models: {
          "claude-sonnet": {
            id: "claude-sonnet",
            name: "Claude Sonnet",
            providerID: "anthropic",
            cost: { input: 3, output: 15 },
          },
        },
      },
    ],
    default: {},
    connected: [],
  };

  const emptyConnected = new Set<string>();
  assert.equal(isProviderReady(cleanCatalog.all[0], emptyConnected), true);
  assert.equal(isProviderReady(cleanCatalog.all[1], emptyConnected), false);

  const pills = buildReadyProviderPills(cleanCatalog, emptyConnected);
  assert.deepEqual(
    pills.map((p) => p.id),
    ["opencode"]
  );

  const groups = buildProviderGroups(
    cleanCatalog,
    emptyConnected,
    new Set(),
    new Set(),
    "ready",
    "all"
  );
  assert.deepEqual(
    groups.map((g) => g.provider.id),
    ["opencode"]
  );
});
