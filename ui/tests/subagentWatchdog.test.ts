import test from "node:test";
import assert from "node:assert/strict";
import { evaluateSubagentHealth, loadWatchdogMode, nextWatchdogMode } from "../src/lib/subagentWatchdog.ts";
import { applySubagentLiveEvent } from "../src/lib/subagentTelemetry.ts";
import type { SubagentLiveStats } from "../src/lib/types.ts";

test("evaluateSubagentHealth detects coder read-loop warn & critical without flagging explorers or normal parallel reads", () => {
  assert.equal(loadWatchdogMode(), "warn");

  const now = 1_700_000_200_000;
  const baseLive: SubagentLiveStats = {
    sessionId: "child_1",
    toolIds: [],
    toolCount: 16,
    readToolCount: 16,
    writeToolCount: 0,
    tokensByMsg: {},
    totalTokens: 120_000,
    lastUpdatedAt: now - 3_000,
  };

  // 16 parallel reads (e.g. 4x glob + 12x read across 4 turns) must NOT false-trigger!
  assert.equal(
    evaluateSubagentHealth({
      subagentType: "coder",
      startedAtMs: now - 55_000,
      live: baseLive,
      nowMs: now,
    }),
    null
  );

  // Warn at 24+ reads with 0 edits
  const warn = evaluateSubagentHealth({
    subagentType: "coder",
    startedAtMs: now - 80_000,
    live: { ...baseLive, readToolCount: 25, toolCount: 25 },
    nowMs: now,
  });
  assert.ok(warn);
  assert.equal(warn.kind, "coder-read-loop");
  assert.equal(warn.severity, "warn");
  assert.equal(warn.autoAbort, false);

  // Critical auto-abort at 42+ reads with 0 edits
  const crit = evaluateSubagentHealth({
    subagentType: "coder",
    startedAtMs: now - 120_000,
    live: { ...baseLive, readToolCount: 42, toolCount: 42 },
    nowMs: now,
  });
  assert.ok(crit);
  assert.equal(crit.kind, "coder-read-loop");
  assert.equal(crit.severity, "critical");
  assert.equal(crit.autoAbort, true);

  // Senior coder is also subject to read-loop detection
  const seniorWarn = evaluateSubagentHealth({
    subagentType: "senior-coder",
    startedAtMs: now - 80_000,
    live: { ...baseLive, readToolCount: 25, toolCount: 25 },
    nowMs: now,
  });
  assert.ok(seniorWarn);
  assert.equal(seniorWarn.kind, "coder-read-loop");

  // Explorer is allowed to do 50 reads without any alert
  const exploreOk = evaluateSubagentHealth({
    subagentType: "explore",
    startedAtMs: now - 40_000,
    live: { ...baseLive, readToolCount: 50, toolCount: 50 },
    nowMs: now,
  });
  assert.equal(exploreOk, null);

  // Coder that already edited a file is healthy
  const coderWriting = evaluateSubagentHealth({
    subagentType: "coder",
    startedAtMs: now - 40_000,
    live: { ...baseLive, readToolCount: 45, writeToolCount: 1 },
    nowMs: now,
  });
  assert.equal(coderWriting, null);
});

test("evaluateSubagentHealth detects stuck bash/shell tools (180s warn / 420s critical) without false stall alerts", () => {
  const now = 1_700_000_300_000;
  // Normal 140s cargo/dotnet publish => healthy (no false stall alert!)
  const normalBuild = evaluateSubagentHealth({
    subagentType: "tester",
    startedAtMs: now - 145_000,
    live: {
      sessionId: "child_2",
      toolIds: ["t1"],
      toolCount: 1,
      activeTool: {
        id: "t1",
        name: "bash",
        summary: "dotnet publish",
        status: "running",
        startedAt: now - 140_000,
      },
      tokensByMsg: {},
      totalTokens: 5000,
      lastUpdatedAt: now - 140_000,
    },
    nowMs: now,
  });
  assert.equal(normalBuild, null);

  // 190s bash => warn
  const slowBuild = evaluateSubagentHealth({
    subagentType: "tester",
    startedAtMs: now - 195_000,
    live: {
      sessionId: "child_2",
      toolIds: ["t1"],
      toolCount: 1,
      activeTool: {
        id: "t1",
        name: "bash",
        summary: "dotnet test",
        status: "running",
        startedAt: now - 190_000,
      },
      tokensByMsg: {},
      totalTokens: 5000,
      lastUpdatedAt: now - 190_000,
    },
    nowMs: now,
  });
  assert.ok(slowBuild);
  assert.equal(slowBuild.kind, "tool-timeout");
  assert.equal(slowBuild.severity, "warn");
  assert.equal(slowBuild.autoAbort, false);

  // 430s bash => critical auto-abort
  const stuckBuild = evaluateSubagentHealth({
    subagentType: "tester",
    startedAtMs: now - 435_000,
    live: {
      sessionId: "child_2",
      toolIds: ["t1"],
      toolCount: 1,
      activeTool: {
        id: "t1",
        name: "bash",
        summary: "dotnet test",
        status: "running",
        startedAt: now - 430_000,
      },
      tokensByMsg: {},
      totalTokens: 5000,
      lastUpdatedAt: now - 430_000,
    },
    nowMs: now,
  });
  assert.ok(stuckBuild);
  assert.equal(stuckBuild.kind, "tool-timeout");
  assert.equal(stuckBuild.severity, "critical");
  assert.equal(stuckBuild.autoAbort, true);
});

test("evaluateSubagentHealth detects silent child stalls (150s warn / 360s critical) and cycles modes cleanly", () => {
  const now = 1_700_000_500_000;
  // 145s deep thinking without deltas must NOT abort!
  assert.equal(
    evaluateSubagentHealth({
      subagentType: "reviewer",
      startedAtMs: now - 145_000,
      live: {
        sessionId: "child_3",
        toolIds: [],
        toolCount: 0,
        tokensByMsg: {},
        totalTokens: 0,
        lastUpdatedAt: now - 145_000,
      },
      nowMs: now,
    }),
    null
  );

  const silent = evaluateSubagentHealth({
    subagentType: "architect",
    startedAtMs: now - 370_000,
    live: {
      sessionId: "child_3",
      toolIds: [],
      toolCount: 0,
      tokensByMsg: {},
      totalTokens: 0,
      lastUpdatedAt: now - 365_000,
    },
    nowMs: now,
  });
  assert.ok(silent);
  assert.equal(silent.kind, "stall");
  assert.equal(silent.severity, "critical");
  assert.equal(silent.autoAbort, true);

  assert.equal(nextWatchdogMode("auto"), "warn");
  assert.equal(nextWatchdogMode("warn"), "off");
  assert.equal(nextWatchdogMode("off"), "auto");
});

test("applySubagentLiveEvent tracks read/write tool counts and delta heartbeats", () => {
  let map: Record<string, SubagentLiveStats> = {};
  map = applySubagentLiveEvent(
    map,
    {
      type: "message.part.updated",
      properties: {
        part: {
          id: "p1",
          sessionID: "child_9",
          messageID: "m1",
          type: "tool",
          callID: "c1",
          tool: "read",
          state: { status: "running", input: { filePath: "a.ts" }, time: { start: 1_700_000_000_000 } },
        },
      },
    },
    "parent_1"
  );
  // Duplicate update for same part.id should not double count readToolCount
  map = applySubagentLiveEvent(
    map,
    {
      type: "message.part.updated",
      properties: {
        part: {
          id: "p1",
          sessionID: "child_9",
          messageID: "m1",
          type: "tool",
          callID: "c1",
          tool: "read",
          state: {
            status: "completed",
            input: { filePath: "a.ts" },
            output: "ok",
            time: { start: 1_700_000_000_000, end: 1_700_000_001_000 },
          },
        },
      },
    },
    "parent_1"
  );
  map = applySubagentLiveEvent(
    map,
    {
      type: "message.part.updated",
      properties: {
        part: {
          id: "p2",
          sessionID: "child_9",
          messageID: "m1",
          type: "tool",
          callID: "c2",
          tool: "apply_patch",
          state: { status: "running", input: {}, time: { start: 1_700_000_002_000 } },
        },
      },
    },
    "parent_1"
  );
  assert.equal(map["child_9"].readToolCount, 1);
  assert.equal(map["child_9"].writeToolCount, 1);
  assert.equal(map["child_9"].activeTool?.name, "apply_patch");
  assert.equal(map["child_9"].activeTool?.startedAt, 1_700_000_002_000);
});

test("watchdog never auto-aborts a queued/starting task or a tool that is still preparing", () => {
  const now = 1_700_000_900_000;

  // No child telemetry at all (task queued / child not started yet): never abort,
  // even if the parent-side task card has been pending for 10 minutes.
  assert.equal(
    evaluateSubagentHealth({
      subagentType: "coder",
      startedAtMs: now - 600_000,
      live: undefined,
      nowMs: now,
    }),
    null
  );

  // Pending tool = model is still streaming arguments; elapsed tool time must not
  // trigger the stuck-tool guard.
  const preparing: SubagentLiveStats = {
    sessionId: "child_pending",
    toolIds: ["t1"],
    toolCount: 1,
    readToolCount: 0,
    writeToolCount: 0,
    activeTool: {
      id: "t1",
      name: "edit",
      summary: "large patch",
      status: "pending",
      startedAt: now - 600_000,
    },
    tokensByMsg: {},
    totalTokens: 0,
    lastUpdatedAt: now - 5_000,
  };
  assert.equal(
    evaluateSubagentHealth({
      subagentType: "coder",
      startedAtMs: now - 610_000,
      live: preparing,
      nowMs: now,
    }),
    null
  );
});
