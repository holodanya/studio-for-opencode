import test from "node:test";
import assert from "node:assert/strict";
import { formatUsedPercent } from "../src/lib/quotaFormat.ts";

test("formatUsedPercent formats tiny nonzero usage without rounding to 0%", () => {
  assert.equal(formatUsedPercent(0), "0%");
  assert.equal(formatUsedPercent(0.4), "<1%");
  assert.equal(formatUsedPercent(0.999), "<1%");
  assert.equal(formatUsedPercent(1), "1%");
  assert.equal(formatUsedPercent(33.4), "33%");
  assert.equal(formatUsedPercent(100), "100%");
});

test("formatUsedPercent guards non-finite and negative values", () => {
  assert.equal(formatUsedPercent(NaN), "0%");
  assert.equal(formatUsedPercent(Number.POSITIVE_INFINITY), "0%");
  assert.equal(formatUsedPercent(-3), "0%");
});
