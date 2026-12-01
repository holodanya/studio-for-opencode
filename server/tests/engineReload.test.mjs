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
  tracker.markSessionStatus("ses_busy", "busy", "C:/work/Demo");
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
