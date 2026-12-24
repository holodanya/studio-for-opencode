import assert from "node:assert/strict";
import test from "node:test";
import {
  abortAndWaitUntilIdle,
  dequeuePrompt,
  enqueuePrompt,
  makeQueueKey,
  removeQueuedPrompt,
  shouldDispatchQueuedPrompt,
  updateQueuedPrompt,
} from "../src/lib/promptQueue.ts";

test("promptQueue enqueues FIFO per session, updates in-place, removes items, and cleans empty keys", () => {
  const keyA = makeQueueKey("local", "ses_a")!;
  const keyB = makeQueueKey("peer", "ses_b")!;
  assert.equal(makeQueueKey("local", null), null);

  let map = {};
  const r1 = enqueuePrompt(map, keyA, "First follow-up");
  map = r1.map;
  const r2 = enqueuePrompt(map, keyA, "Second follow-up");
  map = r2.map;
  const r3 = enqueuePrompt(map, keyB, "Other pane prompt");
  map = r3.map;

  assert.equal(map[keyA].length, 2);
  assert.equal(map[keyB].length, 1);

  // Edit first item in place without changing queue order
  map = updateQueuedPrompt(map, keyA, r1.item.id, "  First follow-up edited  ");
  assert.equal(map[keyA][0].id, r1.item.id);
  assert.equal(map[keyA][0].text, "First follow-up edited");
  assert.equal(map[keyA][1].id, r2.item.id);

  // Clearing text on an item without attachments removes it
  map = updateQueuedPrompt(map, keyA, r1.item.id, "   ");
  assert.equal(map[keyA].length, 1);
  assert.equal(map[keyA][0].id, r2.item.id);

  const d1 = dequeuePrompt(map, keyA);
  assert.equal(d1.item?.text, "Second follow-up");
  map = d1.map;
  assert.equal(keyA in map, false);
  assert.equal(map[keyB].length, 1);

  map = removeQueuedPrompt(map, keyB, r3.item.id);
  assert.equal(keyB in map, false);
});

test("shouldDispatchQueuedPrompt waits for idle, non-compacting, unpaused, non-editing state", () => {
  const ready = {
    queueLength: 1,
    isBusy: false,
    isCompacting: false,
    hasPendingAutoResume: false,
    hasPendingInteraction: false,
    isPaused: false,
    isEditingQueue: false,
    hasActiveSession: true,
  };
  assert.equal(shouldDispatchQueuedPrompt(ready), true);
  assert.equal(shouldDispatchQueuedPrompt({ ...ready, isBusy: true }), false);
  assert.equal(shouldDispatchQueuedPrompt({ ...ready, isCompacting: true }), false);
  assert.equal(shouldDispatchQueuedPrompt({ ...ready, hasPendingAutoResume: true }), false);
  assert.equal(shouldDispatchQueuedPrompt({ ...ready, hasPendingInteraction: true }), false);
  assert.equal(shouldDispatchQueuedPrompt({ ...ready, isPaused: true }), false);
  assert.equal(shouldDispatchQueuedPrompt({ ...ready, isEditingQueue: true }), false);
  assert.equal(shouldDispatchQueuedPrompt({ ...ready, queueLength: 0 }), false);
});

test("abortAndWaitUntilIdle aborts and resolves once session transitions to idle", async () => {
  let aborted = false;
  let polls = 0;
  const settled = await abortAndWaitUntilIdle({
    sessionId: "ses_1",
    abort: async () => {
      aborted = true;
    },
    getStatuses: async () => {
      polls += 1;
      return polls < 3 ? { ses_1: { type: "busy" } } : { ses_1: { type: "idle" } };
    },
    pollIntervalMs: 5,
    maxWaitMs: 500,
    settleMs: 5,
  });
  assert.equal(aborted, true);
  assert.equal(polls, 3);
  assert.equal(settled, true);
});
