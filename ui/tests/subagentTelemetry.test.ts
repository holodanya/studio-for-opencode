import test from "node:test";
import assert from "node:assert/strict";
import { messageHasActiveSubagents } from "../src/lib/chatVirtual.ts";
import {
  applySubagentLiveEvent,
  collectRunningBackgroundTasks,
  confirmBackgroundCancel,
  mergeBackgroundNotices,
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
  assert.equal(getSubagentRoleVisual("senior-coder").label, "Senior Coder");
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
            input: { filePath: "C:\\Projects\\App\\src\\AppRuntime.cs" },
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
            input: { filePath: "C:\\Projects\\App\\src\\AppRuntime.cs" },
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

// --- Background subagents -------------------------------------------------

import {
  collectBackgroundTaskResults,
  getBackgroundNoticesFromBundle,
  isBackgroundTaskPart,
  parseBackgroundTaskNotice,
  resolveBackgroundTaskParts,
} from "../src/lib/subagentTelemetry.ts";
import type { OcMessageBundle } from "../src/lib/types.ts";

function makeBgTaskPart(id: string, childId: string, start: number): OcToolPart {
  return {
    id,
    sessionID: "ses_parent",
    messageID: "msg_bg",
    type: "tool",
    callID: `call_${id}`,
    tool: "task",
    state: {
      status: "completed",
      input: { description: "Build portable ZIP", subagent_type: "general", prompt: "x", background: true },
      output: `<task id="${childId}" state="running">\n<summary>Background task started</summary>\n<task_result>\nstarted\n</task_result>\n</task>`,
      metadata: { sessionId: childId, background: true, jobId: childId },
      time: { start, end: start + 50 },
    },
  };
}

function makeNoticeBundle(childId: string, state: "completed" | "error", at: number): OcMessageBundle {
  const tag = state === "error" ? "task_error" : "task_result";
  return {
    info: { id: `msg_n_${childId}`, sessionID: "ses_parent", role: "user", time: { created: at } } as OcMessageBundle["info"],
    parts: [
      {
        id: `prt_n_${childId}`,
        sessionID: "ses_parent",
        messageID: `msg_n_${childId}`,
        type: "text",
        synthetic: true,
        text: `<task id="${childId}" state="${state}">\n<summary>Background task ${state}: Build portable ZIP</summary>\n<${tag}>\nZIP OK\n</${tag}>\n</task>`,
      },
    ],
  };
}

test("completed launchers keep receiving child telemetry until the last background notice", () => {
  const now = Date.now();
  const tasks = [makeBgTaskPart("p1", "ses_a", now - 7000), makeBgTaskPart("p2", "ses_b", now - 7000)];
  const parent: OcMessageBundle = {
    info: { id: "msg_bg", role: "assistant", sessionID: "ses_parent", time: { created: now - 8000, completed: now - 6000 } },
    parts: tasks,
  };
  const messages = [parent];
  const check = (expected: string[]) => {
    const results = collectBackgroundTaskResults(messages);
    const running = collectRunningBackgroundTasks(messages, results, now);
    const ids = new Set(running.map((worker) => worker.partId));
    assert.deepEqual([...ids], expected);
    assert.equal(messageHasActiveSubagents(parent, false, ids), expected.length > 0);
    assert.equal(messageHasActiveSubagents({ ...parent, parts: [tasks[0]] }, false, ids), ids.has("p1"));
    // The first swarm in a chat has no prior notices to pass to the row.
    const resolved = resolveBackgroundTaskParts(tasks, messages.length === 1 ? undefined : results, now);
    assert.equal(resolved.backgroundRunning, expected.length);
    return resolved.parts;
  };
  const parts = check(["p1", "p2"]);
  const live = applySubagentLiveEvent({}, {
    type: "message.part.updated",
    properties: { part: { type: "reasoning", id: "r", sessionID: "ses_b", text: "" } },
  }, parent.info.sessionID);
  const child = extractSubagentMeta(parts[1]).childSessionId!;
  assert.equal(formatSubagentLiveActivity(live[child]).phase, "thinking");
  messages.push(makeNoticeBundle("ses_a", "completed", now));
  assert.equal(check(["p2"])[0].state.status, "completed");
  messages.push(makeNoticeBundle("ses_b", "error", now));
  assert.equal(check([])[1].state.status, "error");
});

test("recover lost researcher reports without rolling back an active orchestrator or another worker", () => {
  const now = Date.now();
  const launch: OcMessageBundle = {
    info: { id: "msg_bg", sessionID: "ses_parent", role: "assistant", time: { created: now - 9000 } },
    parts: [makeBgTaskPart("p1", "research", now - 8000), makeBgTaskPart("p2", "other", now - 7000)],
  };
  const result = makeNoticeBundle("research", "completed", now - 100);
  const other = makeNoticeBundle("other", "error", now);
  const streamed: OcMessageBundle = {
    info: { id: "new", role: "assistant", sessionID: "ses_parent", time: { created: now } },
    parts: [{ type: "text", id: "t", sessionID: "ses_parent", messageID: "new", text: "newer" }],
  };
  const ids = new Set(["research"]);
  const history = [launch, result, other, { ...streamed, parts: [] }];
  for (const local of [[launch, streamed], [launch, { ...result, parts: [] }, streamed]]) {
    assert.strictEqual(mergeBackgroundNotices(local, history, "another", ids), local);
    assert.strictEqual(mergeBackgroundNotices(local, [launch], "ses_parent", ids), local);
    const merged = mergeBackgroundNotices(local, history, "ses_parent", ids);
    assert.deepEqual(merged, [launch, result, streamed]);
    assert.strictEqual(merged[2], streamed);
    assert.deepEqual(collectRunningBackgroundTasks(merged).map((w) => w.childSessionId), ["other"]);
    assert.strictEqual(mergeBackgroundNotices(merged, history, "ses_parent", ids), merged);
  }
});

test("a late manual stop cannot turn a delivered report into an error", async () => {
  const done = makeNoticeBundle("research", "completed", 100);
  const stop = makeNoticeBundle("research", "error", 200);
  stop.info.id = "late_stop";
  const notice = { parentSessionId: "ses_parent", text: "cancel" };
  assert.equal(await confirmBackgroundCancel(notice, "research", async () => [done]), false);
  assert.equal(await confirmBackgroundCancel(notice, "research", async () => []), true);
  for (const history of [[done, stop], [stop, done]]) {
    const results = collectBackgroundTaskResults(history);
    assert.equal(results.research.state, "completed");
    assert.equal(results.research.at, 100);
    assert.equal(results.research.body, "ZIP OK");
  }
});

test("parseBackgroundTaskNotice extracts id/state/summary and ignores normal text", () => {
  const n = parseBackgroundTaskNotice(
    `<task id="ses_a" state="completed">\n<summary>Background task completed: X</summary>\n<task_result>\nbody\n</task_result>\n</task>`
  );
  assert.ok(n);
  assert.equal(n.taskId, "ses_a");
  assert.equal(n.state, "completed");
  assert.equal(n.summary, "Background task completed: X");
  assert.equal(n.body, "body");
  assert.equal(parseBackgroundTaskNotice("please continue"), null);
  assert.equal(parseBackgroundTaskNotice('<task id="x" state="weird"></task>'), null);
});

test("getBackgroundNoticesFromBundle only matches purely synthetic notice messages", () => {
  const bundle = makeNoticeBundle("ses_b", "completed", 1_700_000_000_000);
  assert.equal(getBackgroundNoticesFromBundle(bundle)?.length, 1);
  const human: OcMessageBundle = {
    ...bundle,
    parts: [{ ...(bundle.parts[0] as Extract<OcPart, { type: "text" }>), synthetic: false }],
  };
  assert.equal(getBackgroundNoticesFromBundle(human), null);
});

test("resolveBackgroundTaskParts keeps background tasks running until their notice arrives", () => {
  const now = 1_700_000_100_000;
  const start = now - 60_000;
  const part = makeBgTaskPart("p1", "ses_child", start);
  const fg = makeTaskPart("p2", "tester", "Run tests", "ses_fg");
  assert.equal(isBackgroundTaskPart(part), true);
  assert.equal(isBackgroundTaskPart(fg), false);

  const pending = resolveBackgroundTaskParts([part, fg], {}, now);
  assert.equal(pending.backgroundRunning, 1);
  assert.equal(pending.parts[0].state.status, "running");
  assert.strictEqual(pending.parts[1], fg);

  const results = collectBackgroundTaskResults([makeNoticeBundle("ses_child", "completed", now - 1000)]);
  const done = resolveBackgroundTaskParts([part], results, now);
  assert.equal(done.backgroundRunning, 0);
  assert.equal(done.parts[0].state.status, "completed");
  const st = done.parts[0].state as Extract<OcToolPart["state"], { status: "completed" }>;
  assert.equal(parseTaskOutput(st.output).cleanMarkdown, "ZIP OK");
  assert.equal(st.time.end, now - 1000);

  const failed = resolveBackgroundTaskParts(
    [part],
    collectBackgroundTaskResults([makeNoticeBundle("ses_child", "error", now)]),
    now
  );
  assert.equal(failed.parts[0].state.status, "error");
});

test("resolveBackgroundTaskParts stops spinning stale background tasks with lost notices", () => {
  const now = 1_700_000_000_000;
  const part = makeBgTaskPart("p1", "ses_lost", now - 7 * 60 * 60 * 1000);
  const res = resolveBackgroundTaskParts([part], {}, now);
  assert.equal(res.backgroundRunning, 0);
  assert.strictEqual(res.parts[0], part);
});

test("collectRunningBackgroundTasks lists only unfinished background workers", () => {
  const now = 1_700_000_100_000;
  const assistant: OcMessageBundle = {
    info: { id: "msg_a", sessionID: "ses_parent", role: "assistant", time: { created: now - 90_000 } } as OcMessageBundle["info"],
    parts: [
      makeBgTaskPart("p1", "ses_run", now - 60_000),
      makeBgTaskPart("p2", "ses_done", now - 60_000),
      makeTaskPart("p3", "tester", "Blocking task", "ses_fg"),
    ],
  };
  const running = collectRunningBackgroundTasks([assistant, makeNoticeBundle("ses_done", "completed", now - 5_000)], undefined, now);
  assert.equal(running.length, 1);
  assert.equal(running[0].childSessionId, "ses_run");
  assert.equal(running[0].description, "Build portable ZIP");
});

test("buildBackgroundCancelNotice emits an engine-format error notice once", async () => {
  const { buildBackgroundCancelNotice } = await import("../src/lib/subagentTelemetry.ts");
  const now = 1_700_000_100_000;
  const assistant: OcMessageBundle = {
    info: {
      id: "msg_a",
      sessionID: "ses_parent",
      role: "assistant",
      agent: "orchestrator",
      providerID: "opencode-go",
      modelID: "deepseek-v4.1-flash",
      time: { created: now - 90_000 },
    } as OcMessageBundle["info"],
    parts: [makeBgTaskPart("p1", "ses_run", now - 60_000)],
  };
  const n = buildBackgroundCancelNotice([assistant], "ses_run");
  assert.ok(n);
  assert.equal(n.parentSessionId, "ses_parent");
  assert.equal(n.agent, "orchestrator");
  assert.deepEqual(n.model, { providerID: "opencode-go", modelID: "deepseek-v4.1-flash" });
  const parsed = parseBackgroundTaskNotice(n.text);
  assert.equal(parsed?.state, "error");
  assert.equal(parsed?.taskId, "ses_run");
  // Once a notice exists (or for unknown/foreground children) nothing is sent.
  const withNotice = [assistant, makeNoticeBundle("ses_run", "error", now)];
  assert.equal(buildBackgroundCancelNotice(withNotice, "ses_run"), null);
  assert.equal(buildBackgroundCancelNotice([assistant], "ses_unknown"), null);
});

test("collectChildSessionLabels maps every task child session to agent + description", async () => {
  const { collectChildSessionLabels } = await import("../src/lib/subagentTelemetry.ts");
  const assistant: OcMessageBundle = {
    info: { id: "msg_a", sessionID: "ses_parent", role: "assistant", time: { created: 1 } } as OcMessageBundle["info"],
    parts: [makeBgTaskPart("p1", "ses_bg", 1), makeTaskPart("p2", "tester", "Run tests", "ses_fg")],
  };
  const labels = collectChildSessionLabels([assistant]);
  assert.equal(labels.ses_bg, "general: Build portable ZIP");
  assert.equal(labels.ses_fg, "tester: Run tests");
});
