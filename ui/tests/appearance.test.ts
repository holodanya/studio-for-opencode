import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_APPEARANCE,
  normalizeAppearance,
  resolveAccentPreset,
  resolveAppearanceCssVars,
  STUDIO_THEMES,
} from "../src/lib/appearance.ts";

test("normalizeAppearance sanitizes invalid values and clamps fontSize", () => {
  assert.deepEqual(normalizeAppearance(null), DEFAULT_APPEARANCE);

  const normalized = normalizeAppearance({
    themeId: "pine-jade",
    accentId: "amber",
    backgroundStyle: "aurora",
    density: "compact",
    chatWidth: "wide",
    fontSize: 29,
    radiusStyle: "sharp",
    animations: false,
  });

  assert.equal(normalized.themeId, "pine-jade");
  assert.equal(normalized.accentId, "amber");
  assert.equal(normalized.backgroundStyle, "aurora");
  assert.equal(normalized.density, "compact");
  assert.equal(normalized.chatWidth, "wide");
  assert.equal(normalized.fontSize, 17);
  assert.equal(normalized.radiusStyle, "sharp");
  assert.equal(normalized.animations, false);

  const fallback = normalizeAppearance({
    themeId: "nonexistent" as never,
    accentId: "neon-lime" as never,
    fontSize: 6,
  });
  assert.equal(fallback.themeId, "obsidian");
  assert.equal(fallback.accentId, "auto");
  assert.equal(fallback.fontSize, 13);
});

test("resolveAccentPreset and resolveAppearanceCssVars honor theme defaults and custom accent override", () => {
  assert.ok(STUDIO_THEMES.length >= 5);

  const pineAuto = normalizeAppearance({ themeId: "pine-jade", accentId: "auto" });
  assert.equal(resolveAccentPreset(pineAuto).id, "jade");
  const pineVars = resolveAppearanceCssVars(pineAuto);
  assert.equal(pineVars["--bg-canvas"], "#080d0b");
  assert.equal(pineVars["--accent"], "#2dc792");
  assert.equal(pineVars["--studio-chat-max-w"], "800px");

  const pineRose = normalizeAppearance({
    themeId: "pine-jade",
    accentId: "rose",
    chatWidth: "full",
    fontSize: 16,
  });
  assert.equal(resolveAccentPreset(pineRose).id, "rose");
  const roseVars = resolveAppearanceCssVars(pineRose);
  assert.equal(roseVars["--bg-canvas"], "#080d0b");
  assert.equal(roseVars["--accent"], "#f45d84");
  assert.equal(roseVars["--studio-chat-max-w"], "100%");
  assert.equal(roseVars["--studio-font-size"], "16px");
});
