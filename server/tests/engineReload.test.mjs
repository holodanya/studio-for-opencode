import assert from "node:assert/strict";
import test from "node:test";
import { EngineActivityTracker } from "../dist/engineActivity.js";
import { EngineReloadScheduler } from "../dist/engineReload.js";

async function waitFor(fn, timeoutMs = 2000, label = "condition") {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function mockFetch(calls) {
  return async (url, init) => {
    calls.push({ url: String(url), method: init?.method });
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  };
}

test("EngineReloadScheduler defers while sessions are busy and reloads once idle", async () => {
  let busy = true;
  const calls = [];
  const scheduler = new EngineReloadScheduler({
    engineUrl: "http://engine.test",
    isBusy: () => busy,
    fetchImpl: mockFetch(calls),
    debounceMs: 1,
    retryMs: 5,
    minReloadIntervalMs: 0,
    settleMs: 0,
    requestTimeoutMs: 500,
  });
  try {
    scheduler.request("subagents-config");
    await waitFor(
      () => scheduler.getState().pendingReasons.includes("subagents-config"),
      1000,
      "pending reason"
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(calls.length, 0, "must not dispose while a session is running");
    assert.equal(scheduler.getState().busy, true);
    assert.equal(scheduler.getState().lastDeferredAt !== null, true);

    busy = false;
    await waitFor(() => calls.length === 1, 2000, "single reload");
    assert.ok(calls[0].url.endsWith("/global/dispose"));
    assert.equal(calls[0].method, "POST");
    await waitFor(() => scheduler.getState().pendingReasons.length === 0, 1000, "queue drained");
    assert.equal(scheduler.getState().reloadCount, 1);
  } finally {
    scheduler.stop();
  }
});

test("EngineReloadScheduler coalesces multiple requests into one dispose", async () => {
  const calls = [];
  const scheduler = new EngineReloadScheduler({
    engineUrl: "http://engine.test",
    isBusy: () => false,
    fetchImpl: mockFetch(calls),
    debounceMs: 10,
    retryMs: 5,
    minReloadIntervalMs: 0,
    settleMs: 0,
    requestTimeoutMs: 500,
  });
  try {
    scheduler.request("lmstudio-catalog");
    scheduler.request("subagents-config");
    scheduler.request("lmstudio-catalog");
    await waitFor(() => calls.length === 1, 2000, "one dispose");
    await waitFor(() => scheduler.getState().pendingReasons.length === 0, 1000, "queue drained");
    assert.equal(calls.length, 1);
    assert.match(scheduler.getState().lastReloadReason || "", /lmstudio-catalog/);
    assert.match(scheduler.getState().lastReloadReason || "", /subagents-config/);
  } finally {
    scheduler.stop();
  }
});

test("EngineReloadScheduler disposes tracked directories instead of the global scope", async () => {
  const calls = [];
  const scheduler = new EngineReloadScheduler({
    engineUrl: "http://engine.test",
    isBusy: () => false,
    getDirectories: () => ["C:\\work\\A", "C:\\work\\B", "C:\\work\\A"],
    postDisposeVerifyMs: 0,
    fetchImpl: mockFetch(calls),
    debounceMs: 1,
    retryMs: 5,
    minReloadIntervalMs: 0,
    settleMs: 0,
    requestTimeoutMs: 500,
  });
  try {
    scheduler.request("lmstudio-catalog");
    await waitFor(() => calls.length === 2, 2000, "two per-directory disposes");
    await waitFor(() => scheduler.getState().pendingReasons.length === 0, 1000, "queue drained");
    assert.equal(calls.length, 2);
    assert.ok(calls.every((c) => c.url.includes("/instance/dispose?directory=")));
    assert.ok(calls.some((c) => c.url.includes(encodeURIComponent("C:\\work\\A"))));
    assert.ok(calls.some((c) => c.url.includes(encodeURIComponent("C:\\work\\B"))));
    assert.equal(calls.some((c) => c.url.endsWith("/global/dispose")), false);
    assert.equal(scheduler.getState().reloadCount, 1);
  } finally {
    scheduler.stop();
  }
});

test("EngineReloadScheduler.force disposes immediately even while busy", async () => {
  const calls = [];
  let busy = true;
  const scheduler = new EngineReloadScheduler({
    engineUrl: "http://engine.test",
    isBusy: () => busy,
    fetchImpl: mockFetch(calls),
    debounceMs: 1,
    retryMs: 5,
    minReloadIntervalMs: 0,
    settleMs: 0,
    requestTimeoutMs: 500,
  });
  try {
    const ok = await scheduler.force("manual-force");
    assert.equal(ok, true);
    assert.equal(calls.length, 1);
    busy = false;
  } finally {
    scheduler.stop();
  }
});

test("EngineActivityTracker reports busy/retry/idle and never treats an unknown recent session as idle", () => {
  const tracker = new EngineActivityTracker({
    engineUrl: "http://engine.test",
    fetchImpl: async () => new Response("{}", { status: 200 }),
    pollIntervalMs: 100000,
  });
  tracker.markSessionStatus("ses_busy", "busy", "C:/Work/Projects/Demo");
  assert.equal(tracker.isBusy(), true);
  assert.deepEqual(tracker.getSnapshot().busySessionIds, ["ses_busy"]);

  tracker.markSessionStatus("ses_busy", "retry");
  assert.equal(tracker.isBusy(), true);

  tracker.markSessionStatus("ses_busy", "idle");
  assert.equal(tracker.isBusy(), false);
  assert.equal(tracker.getSnapshot().busySessionIds.length, 0);

  tracker.markSessionStatus("ses_unknown", "unknown");
  assert.equal(tracker.isBusy(), true, "unknown + recent activity must block reload");
  tracker.markSessionStatus("ses_unknown", "idle");
  assert.equal(tracker.isBusy(), false);
});

test("EngineActivityTracker parses /global/event SSE session.status and session.idle", async () => {
  const encoder = new TextEncoder();
  let streamController;
  const stream = new ReadableStream({
    start(controller) {
      streamController = controller;
    },
  });
  const tracker = new EngineActivityTracker({
    engineUrl: "http://engine.test",
    fetchImpl: async () =>
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      }),
    pollIntervalMs: 100000,
    reconnectMs: 100000,
  });
  tracker.start();
  try {
    await waitFor(() => tracker.getSnapshot().connected, 2000, "SSE connect");
    streamController.enqueue(
      encoder.encode(
        'data: {"payload":{"type":"session.status","properties":{"sessionID":"ses_sse","status":{"type":"busy"}}}}\n\n'
      )
    );
    await waitFor(() => tracker.isBusy(), 2000, "busy event");
    streamController.enqueue(
      encoder.encode('data: {"payload":{"type":"session.idle","properties":{"sessionID":"ses_sse"}}}\n\n')
    );
    await waitFor(() => !tracker.isBusy(), 2000, "idle event");
  } finally {
    tracker.stop();
    try {
      streamController.close();
    } catch {
      // stream already closed by the tracker abort
    }
  }
});

test("EngineReloadScheduler never falls back to global dispose when the only directory is excluded", async () => {
  const calls = [];
  const scheduler = new EngineReloadScheduler({
    engineUrl: "http://engine.test",
    isBusy: () => false,
    getDirectories: () => ["C:/Work/Projects"],
    excludeDirectories: ["C:/Work/Projects"],
    fetchImpl: mockFetch(calls),
    debounceMs: 1,
    retryMs: 5,
    minReloadIntervalMs: 0,
    settleMs: 0,
    postDisposeVerifyMs: 0,
    requestTimeoutMs: 500,
  });
  try {
    scheduler.request("lmstudio-catalog");
    await waitFor(() => scheduler.getState().reloadCount === 1, 2000, "excluded reload");
    assert.equal(calls.length, 0, "no HTTP call for an excluded-only directory set");
    assert.equal(scheduler.getState().verificationCount, 0);
  } finally {
    scheduler.stop();
  }
});

test("EngineReloadScheduler disposes directories sequentially and skips exclusions", async () => {
  const calls = [];
  const scheduler = new EngineReloadScheduler({
    engineUrl: "http://engine.test",
    isBusy: () => false,
    getDirectories: () => ["C:/Work/A", "C:/Work/B", "C:/Work/C"],
    excludeDirectories: ["c:/work/b/"],
    fetchImpl: mockFetch(calls),
    debounceMs: 1,
    retryMs: 5,
    minReloadIntervalMs: 0,
    settleMs: 0,
    disposeGapMs: 1,
    postDisposeVerifyMs: 0,
    requestTimeoutMs: 500,
  });
  try {
    scheduler.request("lmstudio-catalog");
    await waitFor(() => calls.length === 2, 2000, "two per-directory disposes");
    assert.deepEqual(
      calls.map((call) => new URL(call.url).searchParams.get("directory")),
      ["C:/Work/A", "C:/Work/C"]
    );
    assert.equal(calls.some((call) => call.url.endsWith("/global/dispose")), false);
  } finally {
    scheduler.stop();
  }
});

test("EngineReloadScheduler verifies once after settle when still idle", async () => {
  const calls = [];
  const scheduler = new EngineReloadScheduler({
    engineUrl: "http://engine.test",
    isBusy: () => false,
    getDirectories: () => ["C:/Work/A"],
    fetchImpl: mockFetch(calls),
    debounceMs: 1,
    retryMs: 5,
    minReloadIntervalMs: 0,
    settleMs: 0,
    disposeGapMs: 1,
    postDisposeVerifyMs: 30,
    requestTimeoutMs: 500,
  });
  try {
    scheduler.request("lmstudio-catalog");
    await waitFor(() => calls.length === 2, 2000, "dispose plus verification");
    assert.equal(scheduler.getState().reloadCount, 1);
    assert.equal(scheduler.getState().verificationCount, 1);
  } finally {
    scheduler.stop();
  }
});

test("EngineReloadScheduler skips verification when a session becomes active", async () => {
  let busy = false;
  const calls = [];
  const scheduler = new EngineReloadScheduler({
    engineUrl: "http://engine.test",
    isBusy: () => busy,
    getDirectories: () => ["C:/Work/A"],
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), method: init?.method });
      // Flip busy immediately as the first dispose completes, before the verify timer can fire.
      busy = true;
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    },
    debounceMs: 1,
    retryMs: 5,
    minReloadIntervalMs: 0,
    settleMs: 0,
    disposeGapMs: 1,
    postDisposeVerifyMs: 120,
    requestTimeoutMs: 500,
  });
  try {
    scheduler.request("lmstudio-catalog");
    await waitFor(() => calls.length >= 1, 2000, "initial dispose");
    await new Promise((resolve) => setTimeout(resolve, 240));
    assert.equal(calls.length, 1);
    assert.equal(scheduler.getState().verificationCount, 0);
  } finally {
    scheduler.stop();
  }
});

test("EngineReloadScheduler never overlaps two dispose passes", async () => {
  let active = 0;
  let maxActive = 0;
  const calls = [];
  let markFirstStarted;
  const firstStarted = new Promise((resolve) => {
    markFirstStarted = resolve;
  });
  let releaseFirst;
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  const slowFetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method });
    active += 1;
    maxActive = Math.max(maxActive, active);
    if (calls.length === 1) {
      markFirstStarted();
      await firstGate;
    } else {
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    active -= 1;
    return new Response("{}", { status: 200 });
  };
  const scheduler = new EngineReloadScheduler({
    engineUrl: "http://engine.test",
    isBusy: () => false,
    getDirectories: () => ["C:/Work/A", "C:/Work/B"],
    fetchImpl: slowFetch,
    debounceMs: 1,
    retryMs: 5,
    minReloadIntervalMs: 0,
    settleMs: 0,
    disposeGapMs: 1,
    postDisposeVerifyMs: 0,
    requestTimeoutMs: 500,
  });
  try {
    scheduler.request("lmstudio-catalog");
    await firstStarted;
    scheduler.request("subagents-config");
    const forced = scheduler.force("manual-force");
    releaseFirst();
    await forced;
    assert.equal(maxActive, 1, "dispose passes must never overlap");
    assert.equal(calls.length, 4, "two serialized passes over two directories");
  } finally {
    releaseFirst();
    scheduler.stop();
  }
});

test("EngineReloadScheduler.force cancels a pending verification", async () => {
  const calls = [];
  const scheduler = new EngineReloadScheduler({
    engineUrl: "http://engine.test",
    isBusy: () => false,
    getDirectories: () => ["C:/Work/A"],
    fetchImpl: mockFetch(calls),
    debounceMs: 1,
    retryMs: 5,
    minReloadIntervalMs: 0,
    settleMs: 0,
    disposeGapMs: 1,
    postDisposeVerifyMs: 250,
    requestTimeoutMs: 500,
  });
  try {
    scheduler.request("lmstudio-catalog");
    await waitFor(() => scheduler.getState().reloadCount === 1, 2000, "initial dispose");
    const ok = await scheduler.force("manual-force");
    assert.equal(ok, true);
    assert.equal(calls.length, 2);
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.equal(calls.length, 2, "force must not leave a verification timer behind");
    assert.equal(scheduler.getState().verificationCount, 0);
  } finally {
    scheduler.stop();
  }
});
