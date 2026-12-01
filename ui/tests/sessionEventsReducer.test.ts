import assert from "node:assert/strict";
import test from "node:test";
import {
  applyOpenCodeEvent,
  buildMachineDirKey,
  type SessionEventsState,
} from "../src/lib/sessionEventsReducer.ts";

function makeBaseState(overrides?: Partial<SessionEventsState>): SessionEventsState {
  return {
    sessionsByKey: {},
    activeSessionId: "ses_1",
    sessionStatuses: {},
    messages: [],
    permissions: [],
    questions: [],
    ...overrides,
  };
}

const ctx = {
  machine: "local" as const,
  directory: "/home/user/projects/MyProject",
  trustMode: "auto-review" as const,
};

test("session.created, session.updated, and session.deleted maintain machine-scoped map", () => {
  let st = makeBaseState();
  const created = applyOpenCodeEvent(
    st,
    {
      type: "session.created",
      properties: {
        info: {
          id: "ses_1",
          directory: ctx.directory,
          title: "Initial",
          time: { created: 1, updated: 1 },
        },
      },
    },
    ctx
  );
  st = created.state;
  const key = buildMachineDirKey("local", ctx.directory);
  assert.equal(st.sessionsByKey[key].length, 1);
  assert.equal(st.sessionsByKey[key][0].title, "Initial");

  // Update title
  st = applyOpenCodeEvent(
    st,
    {
      type: "session.updated",
      properties: {
        info: {
          id: "ses_1",
          directory: ctx.directory,
          title: "Renamed",
          time: { created: 1, updated: 2 },
        },
      },
    },
    ctx
  ).state;
  assert.equal(st.sessionsByKey[key][0].title, "Renamed");

  // Delete active session clears activeSessionId and messages
  st = applyOpenCodeEvent(
    { ...st, messages: [{ info: { id: "msg_1", sessionID: "ses_1", role: "user", time: { created: 1 } }, parts: [] }] },
    {
      type: "session.deleted",
      properties: { info: { id: "ses_1", directory: ctx.directory } },
    },
    ctx
  ).state;
  assert.equal(st.sessionsByKey[key].length, 0);
  assert.equal(st.activeSessionId, null);
  assert.equal(st.messages.length, 0);
});

test("message.updated, message.part.updated, and message.part.delta stream cleanly and ignore other sessions", () => {
  let st = makeBaseState();

  // Event for another session must be ignored
  const ignored = applyOpenCodeEvent(
    st,
    {
      type: "message.updated",
      properties: {
        info: { id: "msg_other", sessionID: "ses_other", role: "assistant", time: { created: 1 } },
      },
    },
    ctx
  );
  assert.equal(ignored.state.messages.length, 0);

  // Add message + part + deltas
  st = applyOpenCodeEvent(
    st,
    {
      type: "message.updated",
      properties: {
        info: { id: "msg_1", sessionID: "ses_1", role: "assistant", time: { created: 1 } },
      },
    },
    ctx
  ).state;

  st = applyOpenCodeEvent(
    st,
    {
      type: "message.part.updated",
      properties: {
        part: { id: "prt_1", sessionID: "ses_1", messageID: "msg_1", type: "text", text: "Hello" },
      },
    },
    ctx
  ).state;

  st = applyOpenCodeEvent(
    st,
    {
      type: "message.part.delta",
      properties: {
        sessionID: "ses_1",
        messageID: "msg_1",
        partID: "prt_1",
        field: "text",
        delta: " world!",
      },
    },
    ctx
  ).state;

  assert.equal(st.messages.length, 1);
  assert.equal(st.messages[0].parts.length, 1);
  assert.equal((st.messages[0].parts[0] as { text: string }).text, "Hello world!");
});

test("permission.asked distinguishes ask, auto-review (subagent), and full-access modes", () => {
  const permEvt = {
    type: "permission.asked",
    properties: {
      id: "per_1",
      sessionID: "ses_1",
      permission: "bash",
      patterns: ["npm test"],
      metadata: {},
      always: ["npm test"],
    },
  };

  // Manual Ask mode queues permission card without invoking subagent or auto-approving
  const askRes = applyOpenCodeEvent(makeBaseState(), permEvt, {
    ...ctx,
    trustMode: "ask",
  });
  assert.equal(askRes.state.permissions.length, 1);
  assert.equal(askRes.effect.autoApprovePermissionId, undefined);
  assert.equal(askRes.effect.autoReviewPermission, undefined);

  // Auto-review queues permission card AND dispatches AI subagent review side-effect
  const reviewRes = applyOpenCodeEvent(makeBaseState(), permEvt, ctx);
  assert.equal(reviewRes.state.permissions.length, 1);
  assert.equal(reviewRes.effect.autoApprovePermissionId, undefined);
  assert.equal(reviewRes.effect.autoReviewPermission?.id, "per_1");

  // Ephemeral [Auto-Review] child session events are ignored by sessionsByKey
  const hiddenSub = applyOpenCodeEvent(
    makeBaseState(),
    {
      type: "session.created",
      properties: {
        info: {
          id: "ses_sub_review",
          parentID: "ses_1",
          directory: ctx.directory,
          title: "[Auto-Review]",
          time: { created: 1, updated: 1 },
        },
      },
    },
    ctx
  );
  assert.deepEqual(hiddenSub.state.sessionsByKey, {});

  // Permission replied clears it
  const cleared = applyOpenCodeEvent(
    reviewRes.state,
    { type: "permission.replied", properties: { requestID: "per_1" } },
    ctx
  );
  assert.equal(cleared.state.permissions.length, 0);

  // Full-access emits auto-approve side effect without queueing UI banner
  const fullRes = applyOpenCodeEvent(makeBaseState(), permEvt, {
    ...ctx,
    trustMode: "full-access",
  });
  assert.equal(fullRes.state.permissions.length, 0);
  assert.equal(fullRes.effect.autoApprovePermissionId, "per_1");
  assert.equal(fullRes.effect.autoReviewPermission, undefined);
});

test("session.idle and session.diff emit refreshDiff side-effect", () => {
  const idleRes = applyOpenCodeEvent(
    makeBaseState(),
    { type: "session.idle", properties: { sessionID: "ses_1" } },
    ctx
  );
  assert.equal(idleRes.state.sessionStatuses["ses_1"]?.type, "idle");
  assert.equal(idleRes.effect.refreshDiff, true);

  const diffRes = applyOpenCodeEvent(
    makeBaseState(),
    { type: "session.diff", properties: { sessionID: "ses_1", diff: [] } },
    ctx
  );
  assert.equal(diffRes.effect.refreshDiff, true);
});

test("message.updated with assistant error clears stale busy status", () => {
  const st = makeBaseState({
    sessionStatuses: { ses_1: { type: "busy" } },
  });
  const res = applyOpenCodeEvent(
    st,
    {
      type: "message.updated",
      properties: {
        info: {
          id: "msg_err",
          sessionID: "ses_1",
          role: "assistant",
          time: { created: 1, completed: 2 },
          error: { name: "MessageAbortedError", data: { message: "Aborted" } },
        },
      },
    },
    ctx
  );
  assert.deepEqual(res.state.sessionStatuses.ses_1, { type: "idle" });
});

test("monotonic tool state prevents completed tool from regressing to running", () => {
  const st = makeBaseState({
    messages: [
      {
        info: { id: "msg_1", sessionID: "ses_1", role: "assistant", time: { created: 1 } },
        parts: [
          {
            id: "prt_edit_1",
            sessionID: "ses_1",
            messageID: "msg_1",
            type: "tool",
            callID: "call_1",
            tool: "edit",
            state: {
              status: "completed",
              input: { filePath: "/tmp/a.swift" },
              output: "Edit applied successfully.",
              title: "a.swift",
              time: { start: 10, end: 13 },
            },
          },
        ],
      },
    ],
  });

  // Out-of-order stale running frame must NOT overwrite completed state
  const res = applyOpenCodeEvent(
    st,
    {
      type: "message.part.updated",
      properties: {
        part: {
          id: "prt_edit_1",
          sessionID: "ses_1",
          messageID: "msg_1",
          type: "tool",
          callID: "call_1",
          tool: "edit",
          state: {
            status: "running",
            input: { filePath: "/tmp/a.swift" },
            time: { start: 10 },
          },
        },
      },
    },
    ctx
  );

  assert.equal(res.state, st);
  const toolPart = res.state.messages[0].parts[0];
  assert.equal(toolPart.type, "tool");
  assert.equal(toolPart.state.status, "completed");
});

test("completed message, patch, or session.idle with stale running tool emits refreshMessages", () => {
  const staleRunningState = makeBaseState({
    messages: [
      {
        info: { id: "msg_1", sessionID: "ses_1", role: "assistant", time: { created: 1 } },
        parts: [
          {
            id: "prt_edit_1",
            sessionID: "ses_1",
            messageID: "msg_1",
            type: "tool",
            callID: "call_1",
            tool: "edit",
            state: { status: "running", input: { filePath: "/tmp/a.swift" }, time: { start: 10 } },
          },
        ],
      },
    ],
  });

  // Patch part arriving while an edit tool is still marked running triggers reconcile
  const afterPatch = applyOpenCodeEvent(
    staleRunningState,
    {
      type: "message.part.updated",
      properties: {
        part: {
          id: "prt_patch_1",
          sessionID: "ses_1",
          messageID: "msg_1",
          type: "patch",
          files: ["/tmp/a.swift"],
        },
      },
    },
    ctx
  );
  assert.equal(afterPatch.effect.refreshMessages, true);

  // Completed message.updated with stale running tool triggers reconcile
  const afterDone = applyOpenCodeEvent(
    staleRunningState,
    {
      type: "message.updated",
      properties: {
        info: {
          id: "msg_1",
          sessionID: "ses_1",
          role: "assistant",
          finish: "tool-calls",
          time: { created: 1, completed: 50 },
        },
      },
    },
    ctx
  );
  assert.equal(afterDone.effect.refreshMessages, true);

  // session.idle with stale running tool triggers reconcile
  const afterIdle = applyOpenCodeEvent(
    staleRunningState,
    { type: "session.idle", properties: { sessionID: "ses_1" } },
    ctx
  );
  assert.equal(afterIdle.effect.refreshMessages, true);
});
