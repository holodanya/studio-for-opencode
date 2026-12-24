import test from "node:test";
import assert from "node:assert/strict";
import {
  clampQuotaCardHeight,
  cycleQuotaCardSize,
  hasCustomQuotaLayout,
  loadQuotaLayoutPrefs,
  orderQuotaCards,
  QUOTA_CARD_MAX_HEIGHT,
  QUOTA_CARD_MIN_HEIGHT,
  QUOTA_LAYOUT_STORAGE_KEY,
  reorderQuotaIds,
  saveQuotaLayoutPrefs,
} from "../src/lib/quotaLayout.ts";

test("orderQuotaCards applies saved order and appends newly connected providers cleanly", () => {
  const cards = [
    { providerId: "openai" },
    { providerId: "opencode-go" },
    { providerId: "nano-gpt" },
    { providerId: "venice" },
    { providerId: "lmstudio" },
  ];

  const ordered = orderQuotaCards(cards, ["opencode-go", "venice", "openai"]);
  assert.deepEqual(
    ordered.map((c) => c.providerId),
    ["opencode-go", "venice", "openai", "nano-gpt", "lmstudio"]
  );
});

test("reorderQuotaIds moves cards before and after targets deterministically", () => {
  const ids = ["openai", "opencode-go", "nano-gpt", "venice"];

  assert.deepEqual(reorderQuotaIds(ids, "venice", "openai", "before"), [
    "venice",
    "openai",
    "opencode-go",
    "nano-gpt",
  ]);
  assert.deepEqual(reorderQuotaIds(ids, "openai", "nano-gpt", "after"), [
    "opencode-go",
    "nano-gpt",
    "openai",
    "venice",
  ]);
  assert.deepEqual(reorderQuotaIds(ids, "openai", "openai", "before"), ids);
});

test("quota card size cycling, height clamping, and storage round-trip work safely", () => {
  assert.equal(cycleQuotaCardSize("normal"), "expanded");
  assert.equal(cycleQuotaCardSize("expanded"), "compact");
  assert.equal(cycleQuotaCardSize("compact"), "normal");

  assert.equal(clampQuotaCardHeight(20), QUOTA_CARD_MIN_HEIGHT);
  assert.equal(clampQuotaCardHeight(999), QUOTA_CARD_MAX_HEIGHT);
  assert.equal(clampQuotaCardHeight(210.4), 210);

  const backing = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => {
      backing.set(k, v);
    },
  };

  const prefs = {
    order: ["opencode-go", "openai"],
    sizes: { "opencode-go": "expanded" as const, lmstudio: "compact" as const },
    heights: { "opencode-go": 280 },
    spans: { "opencode-go": 2 as const },
  };
  assert.equal(hasCustomQuotaLayout(prefs), true);
  saveQuotaLayoutPrefs(prefs, mockStorage);
  assert.ok(backing.has(QUOTA_LAYOUT_STORAGE_KEY));

  const reloaded = loadQuotaLayoutPrefs(mockStorage);
  assert.deepEqual(reloaded, prefs);

  // Corrupted storage degrades gracefully to empty defaults
  backing.set(QUOTA_LAYOUT_STORAGE_KEY, "{broken json");
  const fallback = loadQuotaLayoutPrefs(mockStorage);
  assert.equal(hasCustomQuotaLayout(fallback), false);
});
