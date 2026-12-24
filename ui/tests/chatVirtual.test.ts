import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  estimateMessageHeight,
  messageHasActiveSubagents,
} from "../src/lib/chatVirtual.ts";
import { buildInterruptedSummaryMap } from "../src/lib/abortedResume.ts";
import type { OcMessageBundle } from "../src/lib/types.ts";

function makeUserMsg(id: string, text: string): OcMessageBundle {
  return {
    info: { id, sessionID: "s1", role: "user", time: { created: 1000 } },
    parts: [{ id: `${id}-p1`, sessionID: "s1", messageID: id, type: "text", text }],
  };
}

function makeAssistantMsg(
  id: string,
  parts: OcMessageBundle["parts"],
  extraInfo: Partial<OcMessageBundle["info"]> = {}
): OcMessageBundle {
  return {
    info: { id, sessionID: "s1", role: "assistant", time: { created: 2000, completed: 2500 }, ...extraInfo },
    parts,
  };
}

describe("estimateMessageHeight", () => {
  it("scales height with text length, code blocks, and tool cards within safe bounds", () => {
    const shortUser = makeUserMsg("u1", "hi");
    const longAssistant = makeAssistantMsg("a1", [
      { id: "p1", sessionID: "s1", messageID: "a1", type: "reasoning", text: "hmm" },
      {
        id: "p2",
        sessionID: "s1",
        messageID: "a1",
        type: "tool",
        tool: "bash",
        callID: "c1",
        state: { status: "completed", input: {}, output: "ok" },
      },
      {
        id: "p3",
        sessionID: "s1",
        messageID: "a1",
        type: "text",
        text: "```ts\n" + "const x = 1;\n".repeat(20) + "```\n\n" + "word ".repeat(120),
      },
    ]);

    const hShort = estimateMessageHeight(shortUser);
    const hLong = estimateMessageHeight(longAssistant);
    assert.ok(hShort >= 40 && hShort <= 160, `unexpected short user height: ${hShort}`);
    assert.ok(hLong > hShort * 3, `expected long assistant (${hLong}) >> short user (${hShort})`);
    assert.ok(hLong <= 1400, `height should stay clamped, got ${hLong}`);
  });
});

describe("buildInterruptedSummaryMap", () => {
  it("skips healthy messages in O(1) and populates interrupted summaries for errored/aborted turns", () => {
    const msgs: OcMessageBundle[] = [
      makeUserMsg("u1", "Fix the bug"),
      makeAssistantMsg("a1", [
        { id: "p1", sessionID: "s1", messageID: "a1", type: "text", text: "Done!" },
      ]),
      makeUserMsg("u2", "Run full build"),
      makeAssistantMsg(
        "a2",
        [
          {
            id: "p2",
            sessionID: "s1",
            messageID: "a2",
            type: "tool",
            tool: "bash",
            callID: "c1",
            state: { status: "completed", input: { command: "npm test" }, output: "ok" },
          },
        ],
        { error: { name: "MessageAbortedError", message: "The operation was aborted." } }
      ),
    ];

    const map = buildInterruptedSummaryMap(msgs);
    assert.equal(map.has("a1"), false);
    assert.equal(map.has("u1"), false);
    assert.equal(map.get("a2")?.kind, "aborted");
    assert.equal(map.get("a2")?.completedTools.length, 1);
  });
});

describe("messageHasActiveSubagents", () => {
  it("returns true only when a message contains a pending/running task tool", () => {
    const done = makeAssistantMsg("a1", [
      {
        id: "t1",
        sessionID: "s1",
        messageID: "a1",
        type: "tool",
        tool: "task",
        callID: "c1",
        state: { status: "completed", input: {}, output: "done" },
      },
    ]);
    const running = makeAssistantMsg("a2", [
      {
        id: "t2",
        sessionID: "s1",
        messageID: "a2",
        type: "tool",
        tool: "task",
        callID: "c2",
        state: { status: "running", input: {} },
      },
    ]);

    assert.equal(messageHasActiveSubagents(done, false), false);
    assert.equal(messageHasActiveSubagents(running, true), true);
    assert.equal(messageHasActiveSubagents(running, false), false);
  });
});
