import test from "node:test";
import assert from "node:assert/strict";
import {
  applySubagentLiveEvent,
  extractSubagentMeta,
  formatShortModelName,
  formatSubagentLiveActivity,
  getQuotaTierBadge,
  getSubagentRoleVisual,
  groupTurnParts,
  parseTaskOutput,
} from "../src/lib/subagentTelemetry.ts";
import type { OcPart, OcToolPart } from "../src/lib/types.ts";

function makeTaskPart(id: string, subagentType: string, desc: string, sessionId?: string): OcToolPart {
  return {
    id,
    sessionID: "ses_parent",
    messageID: "msg_1",
    type: "tool",
    callID: `call_${id}`,
    tool: "task",
    state: {
      status: "completed",
      title: desc,
      input: { subagent_type: subagentType, description: desc, prompt: `Do ${desc}` },
      output: `<task id="${sessionId || "ses_child"}" state="completed">\n<task_result>\n- Done ${desc}\n</task_result>\n</task>`,
      metadata: {
        sessionId: sessionId || "ses_child",
        model: { providerID: "nano-gpt", modelID: "moonshotai/kimi-k2.7-code" },
      },
      time: { start: 1000, end: 3500 },
    },
  };
}

test("groupTurnParts merges consecutive task tool calls into a single parallel subagent group", () => {
  const parts: OcPart[] = [
    { id: "r1", sessionID: "ses_p", messageID: "m1", type: "reasoning", text: "Planning parallel fanout" },
    makeTaskPart("t1", "explore", "Map server routes", "ses_c1"),
    makeTaskPart("t2", "researcher", "Check Vite docs", "ses_c2"),
    makeTaskPart("t3", "architect", "Analyze concurrency", "ses_c3"),
    {
      id: "bash1",
      sessionID: "ses_p",
      messageID: "m1",
      type: "tool",
      callID: "c_b1",
      tool: "bash",
      state: { status: "completed", input: { command: "npm test" }, output: "ok", time: { start: 4000, end: 4500 } },
    },
    makeTaskPart("t4", "reviewer", "Audit final diff", "ses_c4"),
    { id: "txt1", sessionID: "ses_p", messageID: "m1", type: "text", text: "All done!" },
  ];

  const grouped = groupTurnParts(parts);
  assert.equal(grouped.length, 5);
  assert.equal(grouped[0].kind, "part");
  assert.equal(grouped[1].kind, "subagent-group");
  if (grouped[1].kind === "subagent-group") {
    assert.equal(grouped[1].parts.length, 3);
  }
  assert.equal(grouped[2].kind, "part");
  assert.equal(grouped[3].kind, "subagent-group");
  if (grouped[3].kind === "subagent-group") {
    assert.equal(grouped[3].parts.length, 1);
  }
  assert.equal(grouped[4].kind, "part");
});

test("parseTaskOutput strips XML wrappers, detects step cap, and extracts crisp 1-line preview", () => {
  const raw = `<task id="ses_abc123" state="completed">
<task_result>
Maximum steps for this agent have been reached.

**Accomplished:**
- Created \`HealthStatusTests.swift\` with 11 unit tests
</task_result>
</task>`;

  const parsed = parseTaskOutput(raw);
  assert.equal(parsed.taskId, "ses_abc123");
  assert.equal(parsed.hitStepCap, true);
  assert.equal(parsed.previewLine, "Accomplished:");
  assert.ok(!parsed.cleanMarkdown.includes("<task_result>"));
  assert.ok(parsed.cleanMarkdown.includes("HealthStatusTests.swift"));
});

test("role visuals, quota tier badges, short model names, and metadata fallback work cleanly", () => {
  assert.equal(getSubagentRoleVisual("explore").label, "Explore");
  assert.equal(getSubagentRoleVisual("coder").label, "Coder");
  assert.equal(getSubagentRoleVisual("architect").label, "Architect");
  assert.equal(getSubagentRoleVisual("reviewer").label, "Reviewer");
  assert.equal(getSubagentRoleVisual("researcher").label, "Research");
  assert.equal(getSubagentRoleVisual("tester").label, "Tester");

  assert.equal(getQuotaTierBadge("nano-gpt")?.label, "NanoGPT Pro");
  assert.equal(getQuotaTierBadge("opencode")?.label, "OpenCode Free");
  assert.equal(getQuotaTierBadge("openai")?.label, "OpenAI Plus");

  assert.equal(formatShortModelName("deepseek/deepseek-v4-pro-0813:thinking"), "deepseek-v4-pro:thinking");
  assert.equal(formatShortModelName("moonshotai/kimi-k2.7-code"), "kimi-k2.7-code");

  const part = makeTaskPart("t1", "coder", "Implement API", "ses_c9");
  const meta = extractSubagentMeta(part);
  assert.equal(meta.subagentType, "coder");
  assert.equal(meta.childSessionId, "ses_c9");
  assert.equal(meta.providerID, "nano-gpt");
  assert.equal(meta.modelID, "moonshotai/kimi-k2.7-code");
});

test("applySubagentLiveEvent tracks child session tools and tokens while ignoring parent session", () => {
  let map = {};

  // Parent session event must be ignored
  map = applySubagentLiveEvent(
    map,
    {
      type: "message.part.updated",
      properties: {
        part: {
          id: "p_parent",
          sessionID: "ses_parent",
          messageID: "m_p",
          type: "tool",
          callID: "c1",
          tool: "task",
          state: { status: "running", input: {}, time: { start: 100 } },
        },
      },
    },
    "ses_parent"
  );
  assert.deepEqual(map, {});

  // Child tool event
  map = applySubagentLiveEvent(
    map,
    {
      type: "message.part.updated",
      properties: {
        part: {
          id: "p_child_1",
          sessionID: "ses_child_1",
          messageID: "m_c1",
          type: "tool",
          callID: "c2",
          tool: "read",
          state: {
            status: "running",
            input: { filePath: "/repo/server/src/index.ts" },
            time: { start: 200 },
          },
        },
      },
    },
    "ses_parent"
  );

  // Child assistant message token update
  map = applySubagentLiveEvent(
    map,
    {
      type: "message.updated",
      properties: {
        info: {
          id: "m_c1",
          sessionID: "ses_child_1",
          role: "assistant",
          providerID: "nano-gpt",
          modelID: "deepseek/deepseek-v4.1-flash",
          time: { created: 150 },
          tokens: { input: 1200, output: 300, reasoning: 0, cache: { read: 500 } },
        },
      },
    },
    "ses_parent"
  );

  const stats = (map as Record<string, any>)["ses_child_1"];
  assert.ok(stats);
  assert.equal(stats.toolCount, 1);
  assert.equal(stats.activeTool.name, "read");
  assert.equal(stats.activeTool.summary, "src/index.ts");
  assert.equal(stats.totalTokens, 2000);
  assert.equal(stats.model.providerID, "nano-gpt");
});

test("formatSubagentLiveActivity transitions cleanly from read -> waiting -> thinking -> writing -> preparing-tool", () => {
  let map: Record<string, any> = {};

  // 1. Running read tool
  map = applySubagentLiveEvent(
    map,
    {
      type: "message.part.updated",
      properties: {
        part: {
          id: "p_read",
          sessionID: "ses_c2",
          messageID: "m1",
          type: "tool",
          callID: "call_1",
          tool: "read",
          state: {
            status: "running",
            input: { filePath: "C:\\Projects\\MyApp\\src\\AppRuntime.cs" },
            time: { start: Date.now() },
          },
        },
      },
    },
    "ses_parent"
  );
  let view = formatSubagentLiveActivity(map["ses_c2"], Date.now());
  assert.equal(view.phase, "tool");
  assert.match(view.label, /^read src\/AppRuntime\.cs/);

  // 2. Read completes 8ms later -> must NOT stay stuck on "read"
  map = applySubagentLiveEvent(
    map,
    {
      type: "message.part.updated",
      properties: {
        part: {
          id: "p_read",
          sessionID: "ses_c2",
          messageID: "m1",
          type: "tool",
          callID: "call_1",
          tool: "read",
          state: {
            status: "completed",
            input: { filePath: "C:\\Projects\\MyApp\\src\\AppRuntime.cs" },
            output: "...",
            time: { start: Date.now() - 8, end: Date.now() },
          },
        },
      },
    },
    "ses_parent"
  );
  view = formatSubagentLiveActivity(map["ses_c2"], Date.now() + 5000);
  assert.equal(view.phase, "waiting");
  assert.match(view.label, /Waiting for model.*after read src\/AppRuntime\.cs/);

  // 3. Model starts thinking and streams reasoning deltas
  map = applySubagentLiveEvent(
    map,
    {
      type: "message.part.updated",
      properties: {
        part: {
          id: "p_think",
          sessionID: "ses_c2",
          messageID: "m2",
          type: "reasoning",
          text: "**Checking lifecycle safety invariants**",
          time: { start: Date.now() - 12000 },
        },
      },
    },
    "ses_parent"
  );
  map = applySubagentLiveEvent(
    map,
    {
      type: "message.part.delta",
      properties: {
        sessionID: "ses_c2",
        messageID: "m2",
        partID: "p_think",
        field: "text",
        delta: "Checking thread safety across supervisor shutdown paths and mailbox locks...",
      },
    },
    "ses_parent"
  );
  view = formatSubagentLiveActivity(map["ses_c2"], Date.now());
  assert.equal(view.phase, "thinking");
  assert.equal(view.streaming, true);
  assert.equal(view.tone, "purple");
  assert.match(view.label, /^Thinking · 12s/);
  assert.match(view.label, /Checking lifecycle safety invariants/);

  // 4. Model writes final response text
  map = applySubagentLiveEvent(
    map,
    {
      type: "message.part.updated",
      properties: {
        part: {
          id: "p_text",
          sessionID: "ses_c2",
          messageID: "m2",
          type: "text",
          text: "No critical regressions found in AppRuntime.",
          time: { start: Date.now() - 3000 },
        },
      },
    },
    "ses_parent"
  );
  view = formatSubagentLiveActivity(map["ses_c2"], Date.now());
  assert.equal(view.phase, "writing");
  assert.equal(view.tone, "emerald");
  assert.match(view.label, /^Writing response/);

  // 5. Model preparing a pending apply_patch tool call
  map = applySubagentLiveEvent(
    map,
    {
      type: "message.part.updated",
      properties: {
        part: {
          id: "p_patch",
          sessionID: "ses_c2",
          messageID: "m3",
          type: "tool",
          callID: "call_2",
          tool: "apply_patch",
          state: { status: "pending", input: {} },
        },
      },
    },
    "ses_parent"
  );
  view = formatSubagentLiveActivity(map["ses_c2"], Date.now());
  assert.equal(view.phase, "preparing-tool");
  assert.match(view.label, /^Preparing apply_patch/);
});
