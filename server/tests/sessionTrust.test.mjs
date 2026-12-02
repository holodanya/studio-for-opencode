import assert from "node:assert/strict";
import test from "node:test";
import { SessionTrustApprover } from "../dist/sessionTrust.js";

async function waitFor(fn, timeoutMs = 1000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
}

function setup(modes, sessions = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), method: init?.method || "GET", body: init?.body });
    const m = String(url).match(/\/session\/([^/?]+)/);
    if (m && sessions[m[1]]) {
      return new Response(JSON.stringify(sessions[m[1]]), { status: 200 });
    }
    return new Response("true", { status: 200 });
  };
  const approver = new SessionTrustApprover({
    engineUrl: "http://engine",
    getTrustMode: (sid) => modes[sid],
    fetchImpl,
  });
  return { approver, calls };
}

const asked = (id, sessionID) => ({ type: "permission.asked", properties: { id, sessionID } });
const replies = (calls) => calls.filter((c) => c.method === "POST");

test("full-access chat: own and subagent-child permissions are auto-approved once", async () => {
  const { approver, calls } = setup({ root: "full-access" });
  approver.handleEvent({
    type: "session.created",
    properties: { info: { id: "child", parentID: "root", directory: "C:\\proj" } },
  });
  approver.handleEvent(asked("p1", "root"), "C:\\proj");
  approver.handleEvent(asked("p2", "child"), "C:\\proj");
  await waitFor(() => replies(calls).length === 2);
  const posts = replies(calls);
  assert.equal(posts.length, 2);
  assert.match(posts[0].url, /\/permission\/p1\/reply\?directory=C%3A%5Cproj/);
  assert.deepEqual(JSON.parse(posts[1].body), { reply: "once" });
});

test("other chats are untouched (split view: one Full, one Ask)", async () => {
  const { approver, calls } = setup({ full: "full-access", careful: "ask" });
  approver.handleEvent(asked("p1", "careful"));
  approver.handleEvent(asked("p2", "unknown-chat"));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(replies(calls).length, 0);
});

test("unknown child session is resolved through the engine API", async () => {
  const { approver, calls } = setup(
    { root: "full-access" },
    { kid: { id: "kid", parentID: "root" }, root: { id: "root" } }
  );
  approver.handleEvent(asked("p9", "kid"), "D:\\x");
  await waitFor(() => replies(calls).length === 1);
  assert.equal(replies(calls).length, 1);
  assert.ok(calls.some((c) => c.url.includes("/session/kid")));
});

test("duplicate permission.asked is replied only once", async () => {
  const { approver, calls } = setup({ root: "full-access" });
  approver.handleEvent(asked("p1", "root"));
  approver.handleEvent(asked("p1", "root"));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(replies(calls).length, 1);
});

test("non-OK reply status releases requestId so a retry can succeed", async () => {
  let attempt = 0;
  const approver = new SessionTrustApprover({
    engineUrl: "http://engine",
    getTrustMode: (sid) => (sid === "root" ? "full-access" : undefined),
    fetchImpl: async () => {
      attempt += 1;
      return new Response("err", { status: attempt === 1 ? 500 : 200 });
    },
  });
  approver.handleEvent(asked("p-retry", "root"));
  await waitFor(() => attempt === 1);
  // Allow async maybeApprove to process !res.ok and release handled set
  await new Promise((r) => setTimeout(r, 20));
  approver.handleEvent(asked("p-retry", "root"));
  await waitFor(() => attempt === 2);
  assert.equal(attempt, 2);
});
