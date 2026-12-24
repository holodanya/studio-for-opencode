import assert from "node:assert/strict";
import test from "node:test";
import {
  filterMessagesForSession,
  SessionMessageCache,
} from "../src/lib/messageCache.ts";
import type { OcMessageBundle } from "../src/lib/types.ts";

function makeMsg(id: string, sessionID: string): OcMessageBundle {
  return {
    info: { id, sessionID, role: "user" },
    parts: [{ id: `p-${id}`, sessionID, messageID: id, type: "text", text: `hi ${id}` }],
  };
}

test("filterMessagesForSession prevents cross-tab stale message bleed and clears draft tabs", () => {
  const mixed = [makeMsg("m1", "ses_A"), makeMsg("m2", "ses_B"), makeMsg("m3", "ses_A")];
  assert.deepEqual(filterMessagesForSession(mixed, null), []);
  assert.deepEqual(
    filterMessagesForSession(mixed, "ses_A").map((m) => m.info.id),
    ["m1", "m3"]
  );
  assert.deepEqual(
    filterMessagesForSession(mixed, "ses_B").map((m) => m.info.id),
    ["m2"]
  );
  // Returns same array reference when all messages already match (zero extra allocations)
  const clean = [makeMsg("m1", "ses_A"), makeMsg("m2", "ses_A")];
  assert.equal(filterMessagesForSession(clean, "ses_A"), clean);
});

test("SessionMessageCache enforces LRU eviction and isolates by machine + directory + session", () => {
  const cache = new SessionMessageCache(4);
  cache.set("local", "/projA", "ses_1", [makeMsg("m1", "ses_1")]);
  cache.set("local", "/projA", "ses_2", [makeMsg("m2", "ses_2")]);
  cache.set("local", "/projB", "ses_3", [makeMsg("m3", "ses_3")]);
  cache.set("peer", "/projA", "ses_1", [makeMsg("mp1", "ses_1")]);
  assert.equal(cache.size, 4);

  // Access ses_1 so ses_2 becomes least-recently-used
  const hit = cache.get("local", "/projA", "ses_1");
  assert.equal(hit?.[0].info.id, "m1");
  assert.equal(cache.get("peer", "/projA", "ses_1")?.[0].info.id, "mp1");

  // Adding 5th entry evicts ses_2 (LRU), keeping ses_1
  cache.set("local", "/projC", "ses_4", [makeMsg("m4", "ses_4")]);
  assert.equal(cache.size, 4);
  assert.equal(cache.get("local", "/projA", "ses_2"), undefined);
  assert.equal(cache.get("local", "/projA", "ses_1")?.[0].info.id, "m1");
});
