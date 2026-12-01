import test from "node:test";
import assert from "node:assert/strict";
import {
  computeMergedToolWallMs,
  computeTurnMetrics,
  formatCompactDurationSec,
  isShortReasoningSummary,
} from "../src/lib/turnMetrics.ts";
import type { OcMessageBundle } from "../src/lib/types.ts";

test("computeTurnMetrics subtracts parallel tool wall-clock time so tok/s reflects actual LLM generation", () => {
  // Mirrors real session MSG [3]: 8.6s LLM generation (423 out) + 4 overlapping subagents (87.2s wall)
  const t0 = 1_796_029_775_346;
  const bundle: OcMessageBundle = {
    info: {
      id: "m1",
      sessionID: "s1",
      role: "assistant",
      providerID: "openai",
      modelID: "gpt-5.6-sol",
      finish: "tool-calls",
      time: { created: t0, completed: t0 + 95_945 },
      tokens: { input: 262, output: 423, reasoning: 0, cache: { read: 29_056 } },
    },
    parts: [
      {
        id: "t1",
        sessionID: "s1",
        messageID: "m1",
        type: "tool",
        callID: "c1",
        tool: "task",
        state: {
          status: "completed",
          input: {},
          output: "ok",
          time: { start: t0 + 8_620, end: t0 + 72_880 },
        },
      },
      {
        id: "t2",
        sessionID: "s1",
        messageID: "m1",
        type: "tool",
        callID: "c2",
        tool: "task",
        state: {
          status: "completed",
          input: {},
          output: "ok",
          time: { start: t0 + 8_670, end: t0 + 95_870 },
        },
      },
    ],
  };

  const m = computeTurnMetrics(bundle);
  assert.ok(m.toolWallSec > 87 && m.toolWallSec < 88);
  assert.ok(m.modelSec !== null && m.modelSec > 8.5 && m.modelSec < 8.9);
  assert.equal(m.showTokPerSec, true);
  // Real LLM speed is ~48.6 tok/s, NOT the naive 4.4 tok/s
  assert.ok(m.tokPerSec !== null && m.tokPerSec > 45 && m.tokPerSec < 52);
  assert.equal(m.cacheHitPct, 99);
});

test("computeTurnMetrics hides tok/s for tiny tool-dispatch steps (<25 generated tokens)", () => {
  const t0 = 1_700_000_000_000;
  const bundle: OcMessageBundle = {
    info: {
      id: "m2",
      sessionID: "s1",
      role: "assistant",
      time: { created: t0, completed: t0 + 12_500 },
      tokens: { input: 1000, output: 18, reasoning: 0 },
    },
    parts: [
      {
        id: "t1",
        sessionID: "s1",
        messageID: "m2",
        type: "tool",
        callID: "c1",
        tool: "bash",
        state: {
          status: "completed",
          input: { command: "dotnet build" },
          output: "ok",
          time: { start: t0 + 1_200, end: t0 + 12_400 },
        },
      },
    ],
  };

  const m = computeTurnMetrics(bundle);
  assert.equal(m.showTokPerSec, false);
  assert.equal(m.tokPerSec, null);
  assert.ok(m.toolWallSec >= 11);
});

test("computeMergedToolWallMs merges disjoint and overlapping intervals cleanly", () => {
  const b = 1_700_000_000_000;
  const res = computeMergedToolWallMs([
    {
      id: "a",
      sessionID: "s",
      messageID: "m",
      type: "tool",
      callID: "1",
      tool: "bash",
      state: { status: "completed", input: {}, output: "", time: { start: b + 1000, end: b + 5000 } },
    },
    {
      id: "b",
      sessionID: "s",
      messageID: "m",
      type: "tool",
      callID: "2",
      tool: "read",
      state: { status: "completed", input: {}, output: "", time: { start: b + 3000, end: b + 6000 } },
    },
    {
      id: "c",
      sessionID: "s",
      messageID: "m",
      type: "tool",
      callID: "3",
      tool: "bash",
      state: { status: "error", input: {}, error: "fail", time: { start: b + 8000, end: b + 10000 } },
    },
  ]);
  assert.equal(res.toolCount, 3);
  assert.equal(res.wallMs, 7000); // [1000..6000] = 5000 + [8000..10000] = 2000
});

test("formatCompactDurationSec and isShortReasoningSummary format cleanly", () => {
  assert.equal(formatCompactDurationSec(0.014), "14ms");
  assert.equal(formatCompactDurationSec(4.76), "4.8s");
  assert.equal(formatCompactDurationSec(89.8), "1m 30s");
  assert.equal(isShortReasoningSummary("**Planning precise patch integration**", "openai"), true);
  assert.equal(isShortReasoningSummary("**Single headline**", "venice"), true);
  assert.equal(
    isShortReasoningSummary("First I need to inspect AppRuntime.cs.\nThen check WebBridge.cs and wire IPC.", "venice"),
    false
  );
});
