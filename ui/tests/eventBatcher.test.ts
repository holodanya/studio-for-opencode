import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createFrameBatcher, isCoalescableSessionEvent } from "../src/lib/eventBatcher.ts";
import type { OcEventEnvelope } from "../src/lib/sse.ts";

describe("isCoalescableSessionEvent", () => {
  it("coalesces high-frequency text and reasoning delta events", () => {
    const deltaEvt: OcEventEnvelope = {
      type: "message.part.delta",
      properties: { sessionID: "s1", messageID: "m1", partID: "p1", field: "text", delta: "hi" },
    };
    const textPartEvt: OcEventEnvelope = {
      type: "message.part.updated",
      properties: { part: { id: "p1", type: "text", text: "hello" } },
    };
    const reasoningPartEvt: OcEventEnvelope = {
      type: "message.part.updated",
      properties: { part: { id: "p2", type: "reasoning", text: "thinking..." } },
    };

    assert.equal(isCoalescableSessionEvent(deltaEvt), true);
    assert.equal(isCoalescableSessionEvent(textPartEvt), true);
    assert.equal(isCoalescableSessionEvent(reasoningPartEvt), true);
  });

  it("never delays terminal, interactive, or tool events", () => {
    const events: OcEventEnvelope[] = [
      { type: "session.idle", properties: { sessionID: "s1" } },
      { type: "session.status", properties: { sessionID: "s1", status: { type: "idle" } } },
      { type: "permission.asked", properties: { id: "perm1" } },
      { type: "question.asked", properties: { id: "q1" } },
      { type: "message.updated", properties: { info: { id: "m1" } } },
      {
        type: "message.part.updated",
        properties: { part: { type: "text", synthetic: true, text: '<task id="child" state="completed"></task>' } },
      },
      {
        type: "message.part.updated",
        properties: { part: { id: "t1", type: "tool", tool: "bash", state: { status: "completed" } } },
      },
      { type: "session.deleted", properties: { sessionID: "s1" } },
    ];

    for (const evt of events) {
      assert.equal(isCoalescableSessionEvent(evt), false, `expected ${evt.type} to flush immediately`);
    }
  });
});

describe("createFrameBatcher", () => {
  it("coalesces 50 rapid streaming updates into a single scheduled flush with the latest state", () => {
    const flushed: number[] = [];
    const scheduled: Array<() => void> = [];
    const cancelled: number[] = [];

    const batcher = createFrameBatcher<number>({
      onFlush: (val) => flushed.push(val),
      scheduleFrame: (cb) => {
        scheduled.push(cb);
        return scheduled.length;
      },
      cancelFrame: (id) => {
        cancelled.push(id);
      },
    });

    for (let i = 1; i <= 50; i++) {
      batcher.push(i, true);
    }

    assert.equal(flushed.length, 0, "should not flush synchronously during delta burst");
    assert.equal(scheduled.length, 1, "should schedule exactly one frame callback");

    scheduled[0]();
    assert.deepEqual(flushed, [50]);
    assert.equal(cancelled.length, 0);
  });

  it("flushes pending coalesced state immediately when an immediate event arrives", () => {
    const flushed: number[] = [];
    const scheduled: Array<() => void> = [];
    const cancelled: number[] = [];

    const batcher = createFrameBatcher<number>({
      onFlush: (val) => flushed.push(val),
      scheduleFrame: (cb) => {
        scheduled.push(cb);
        return scheduled.length;
      },
      cancelFrame: (id) => {
        cancelled.push(id);
      },
    });

    batcher.push(1, true);
    batcher.push(2, true);
    assert.equal(flushed.length, 0);

    // Terminal event arrives with latest state 3
    batcher.push(3, false);
    assert.deepEqual(flushed, [3]);
    assert.deepEqual(cancelled, [1]);

    // Stale frame callback should be a no-op if somehow invoked
    scheduled[0]();
    assert.deepEqual(flushed, [3]);
  });

  it("cancels scheduled frame and drops pending work on dispose", () => {
    const flushed: string[] = [];
    const cancelled: number[] = [];

    const batcher = createFrameBatcher<string>({
      onFlush: (v) => flushed.push(v),
      scheduleFrame: () => 42,
      cancelFrame: (id) => cancelled.push(id),
    });

    batcher.push("pending", true);
    batcher.dispose();

    assert.deepEqual(cancelled, [42]);
    assert.equal(flushed.length, 0);
  });
});
