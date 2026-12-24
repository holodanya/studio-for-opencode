import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeInterruptedTurn,
  appendTodosToContinuePayload,
  buildCompactionResumeParts,
  buildContinueInterruptedPrompt,
  buildContinueOrphanUserPrompt,
  formatInterruptedSummaryMeta,
  isAbortedError,
  isStudioContinueMessage,
  STUDIO_CONTINUE_ACTION,
  STUDIO_RESUME_HEADER,
} from "../src/lib/abortedResume.ts";
import type { OcMessageBundle } from "../src/lib/types.ts";

function makeUser(id: string, text: string): OcMessageBundle {
  return {
    info: { id, sessionID: "ses_1", role: "user", time: { created: 1000 } },
    parts: [{ id: `prt_${id}`, sessionID: "ses_1", messageID: id, type: "text", text }],
  };
}

test("isAbortedError distinguishes abort/cancel errors from regular API failures", () => {
  assert.equal(isAbortedError({ name: "MessageAbortedError" }), true);
  assert.equal(isAbortedError({ name: "AbortError" }), true);
  assert.equal(
    isAbortedError({ name: "UnknownError", data: { message: "The operation was aborted." } }),
    true
  );
  assert.equal(isAbortedError({ message: "Request cancelled by user" }), true);
  assert.equal(isAbortedError({ name: "APIError", message: "502 Bad Gateway" }), false);
  assert.equal(isAbortedError(undefined), false);
});

test("analyzeInterruptedTurn collects multi-step progress, edited files, interrupted tools, and partial text", () => {
  const messages: OcMessageBundle[] = [
    makeUser("u1", "Refactor auth middleware and run full test suite"),
    {
      info: {
        id: "a1",
        sessionID: "ses_1",
        role: "assistant",
        agent: "orchestrator",
        providerID: "openai",
        modelID: "gpt-5",
        time: { created: 1100, completed: 1200 },
      },
      parts: [
        {
          id: "t1",
          sessionID: "ses_1",
          messageID: "a1",
          type: "tool",
          callID: "c1",
          tool: "read",
          state: {
            status: "completed",
            input: { filePath: "src/auth.ts" },
            output: "ok",
            time: { start: 1110, end: 1120 },
          },
        },
        {
          id: "t2",
          sessionID: "ses_1",
          messageID: "a1",
          type: "tool",
          callID: "c2",
          tool: "edit",
          state: {
            status: "completed",
            input: { filePath: "src/auth.ts" },
            output: "edited",
            time: { start: 1130, end: 1150 },
          },
        },
        {
          id: "p1",
          sessionID: "ses_1",
          messageID: "a1",
          type: "patch",
          files: ["src/auth.ts", "src/session.ts"],
        },
      ],
    },
    {
      info: {
        id: "a2",
        sessionID: "ses_1",
        role: "assistant",
        agent: "orchestrator",
        providerID: "openai",
        modelID: "gpt-5",
        time: { created: 1210, completed: 1300 },
        error: { name: "MessageAbortedError", data: { message: "The operation was aborted." } },
      },
      parts: [
        {
          id: "t3",
          sessionID: "ses_1",
          messageID: "a2",
          type: "tool",
          callID: "c3",
          tool: "bash",
          state: {
            status: "running",
            input: { command: "npm test" },
            time: { start: 1220 },
          },
        },
        {
          id: "t4",
          sessionID: "ses_1",
          messageID: "a2",
          type: "tool",
          callID: "c4",
          tool: "task",
          state: {
            status: "error",
            input: { subagent_type: "explorer", description: "Audit edge cases" },
            error: "Tool execution aborted",
            time: { start: 1230, end: 1290 },
          },
        },
        {
          id: "txt1",
          sessionID: "ses_1",
          messageID: "a2",
          type: "text",
          text: "I updated auth.ts and started running the suite, next I will verify",
        },
      ],
    },
  ];

  const summary = analyzeInterruptedTurn(messages, 2);
  assert.ok(summary);
  assert.equal(summary.kind, "aborted");
  assert.equal(summary.hasCompletedWork, true);
  assert.equal(summary.completedTools.length, 2);
  assert.deepEqual(summary.editedFiles, ["src/auth.ts", "src/session.ts"]);
  assert.equal(summary.interruptedTools.length, 2);
  assert.equal(summary.interruptedTools[0].tool, "bash");
  assert.equal(summary.interruptedTools[0].summary, "npm test");
  assert.equal(summary.interruptedTools[1].isSubagent, true);
  assert.match(summary.partialTextTail, /next I will verify$/);
  assert.equal(summary.originalUserPromptPreview, "Refactor auth middleware and run full test suite");

  const meta = formatInterruptedSummaryMeta(summary);
  assert.match(meta, /2 completed steps/);
  assert.match(meta, /2 files edited/);
  assert.match(meta, /stopped in subagent/);

  const payload = buildContinueInterruptedPrompt(summary);
  assert.equal(payload.parts.length, 2);
  assert.equal(payload.parts[0].synthetic, undefined);
  assert.equal(payload.parts[0].metadata?.studioAction, STUDIO_CONTINUE_ACTION);
  assert.equal(payload.parts[1].synthetic, true);
  assert.ok(payload.parts[1].text.startsWith(STUDIO_RESUME_HEADER));
  assert.match(payload.parts[1].text, /Do NOT repeat or redo already completed/);
  assert.match(payload.parts[1].text, /src\/auth\.ts/);
  assert.match(payload.parts[1].text, /npm test/);
  assert.match(payload.parts[1].text, /Audit edge cases/);
});

test("analyzeInterruptedTurn detects trailing aborted tool without info.error and ignores recovered turns", () => {
  const interrupted: OcMessageBundle[] = [
    makeUser("u1", "Build project"),
    {
      info: { id: "a1", sessionID: "ses_1", role: "assistant", time: { created: 10, completed: 20 } },
      parts: [
        {
          id: "t1",
          sessionID: "ses_1",
          messageID: "a1",
          type: "tool",
          callID: "c1",
          tool: "bash",
          state: {
            status: "error",
            input: { command: "npm run build" },
            error: "Execution aborted by user",
            time: { start: 11, end: 19 },
          },
        },
      ],
    },
  ];
  const s1 = analyzeInterruptedTurn(interrupted, 1);
  assert.ok(s1);
  assert.equal(s1.kind, "aborted");

  const recovered: OcMessageBundle[] = [
    interrupted[0],
    {
      ...interrupted[1],
      parts: [
        ...interrupted[1].parts,
        {
          id: "txt_done",
          sessionID: "ses_1",
          messageID: "a1",
          type: "text",
          text: "Recovered and finished via fallback.",
        },
      ],
    },
  ];
  assert.equal(analyzeInterruptedTurn(recovered, 1), null);
});

test("analyzeInterruptedTurn classifies non-abort API errors and adapts Continue vs Retry prompt", () => {
  const messages: OcMessageBundle[] = [
    makeUser("u1", "Explain architecture"),
    {
      info: {
        id: "a1",
        sessionID: "ses_1",
        role: "assistant",
        time: { created: 10, completed: 20 },
        error: { name: "APIError", data: { message: "Upstream 503 timeout" } },
      },
      parts: [],
    },
  ];
  const summary = analyzeInterruptedTurn(messages, 1);
  assert.ok(summary);
  assert.equal(summary.kind, "error");
  assert.equal(summary.hasCompletedWork, false);

  const payload = buildContinueInterruptedPrompt(summary);
  assert.match(payload.visibleText, /Retry/i);
  assert.match(payload.syntheticContext, /before any steps completed/i);
});

test("isStudioContinueMessage detects resume messages by metadata or synthetic header", () => {
  const orphanPayload = buildContinueOrphanUserPrompt(makeUser("u1", "Fix tests"));
  const continueMsg: OcMessageBundle = {
    info: { id: "u2", sessionID: "ses_1", role: "user", time: { created: 2000 } },
    parts: orphanPayload.parts.map((p, i) => ({
      id: `p_${i}`,
      sessionID: "ses_1",
      messageID: "u2",
      ...p,
    })),
  };
  assert.equal(isStudioContinueMessage(continueMsg), true);

  // Even if server strips metadata, synthetic header still identifies it
  const strippedMetadataMsg: OcMessageBundle = {
    ...continueMsg,
    parts: continueMsg.parts.map((p) => (p.type === "text" ? { ...p, metadata: undefined } : p)),
  };
  assert.equal(isStudioContinueMessage(strippedMetadataMsg), true);
  assert.equal(isStudioContinueMessage(makeUser("u3", "Continue with step 2")), false);
});

test("buildCompactionResumeParts and appendTodosToContinuePayload preserve active todos verbatim", () => {
  const todos = [
    { id: "t1", content: "Audit MyApp & WebApp", status: "completed" as const, priority: "high" },
    { id: "t2", content: "Wire IPC into MyApp backend", status: "in_progress" as const },
    { id: "t3", content: "Run full build and test gate", status: "pending" as const },
  ];

  const compactParts = buildCompactionResumeParts(todos);
  assert.equal(compactParts.length, 2);
  assert.equal(compactParts[0].synthetic, undefined);
  assert.equal(compactParts[1].synthetic, true);
  assert.match(compactParts[1].text, /Do NOT reset or recreate this list/i);
  assert.match(compactParts[1].text, /\[completed\] \[high\] \(id: t1\) Audit MyApp & WebApp/);
  assert.match(compactParts[1].text, /\[in_progress\] \(id: t2\) Wire IPC into MyApp backend/);

  assert.equal(buildCompactionResumeParts([]).length, 1);

  const orphanPayload = buildContinueOrphanUserPrompt(makeUser("u1", "Keep going"));
  const enriched = appendTodosToContinuePayload(orphanPayload, todos);
  assert.match(enriched.syntheticContext, /Audit MyApp & WebApp/);
  assert.match(enriched.parts[1].text, /Studio Todo Continuity/);
});
