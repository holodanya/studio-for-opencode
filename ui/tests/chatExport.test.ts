import assert from "node:assert/strict";
import test from "node:test";
import {
  buildExportFilename,
  formatChatToMarkdown,
  searchChatMessages,
} from "../src/lib/chatExport.ts";
import type { OcMessageBundle } from "../src/lib/types.ts";

const sampleMessages: OcMessageBundle[] = [
  {
    info: {
      id: "msg_1",
      sessionID: "ses_1",
      role: "user",
      time: { created: Date.UTC(2026, 10, 26, 10, 0, 0) },
    },
    parts: [
      {
        id: "p_1",
        sessionID: "ses_1",
        messageID: "msg_1",
        type: "text",
        text: "Fix drag and drop from Shottr",
      },
      {
        id: "p_2",
        sessionID: "ses_1",
        messageID: "msg_1",
        type: "file",
        mime: "image/png",
        filename: "SCR-20261126.png",
        url: "data:image/png;base64,AAA",
      },
    ],
  },
  {
    info: {
      id: "msg_2",
      sessionID: "ses_1",
      role: "assistant",
      modelID: "claude-sonnet-4",
      time: { created: Date.UTC(2026, 10, 26, 10, 1, 0) },
    },
    parts: [
      {
        id: "p_3",
        sessionID: "ses_1",
        messageID: "msg_2",
        type: "tool",
        callID: "call_1",
        tool: "edit_file",
        state: {
          status: "completed",
          input: {},
          title: "Updated Composer.tsx",
          output: "ok",
          time: { start: 1, end: 2 },
        },
      },
      {
        id: "p_4",
        sessionID: "ses_1",
        messageID: "msg_2",
        type: "text",
        text: "Added `fileDrop.ts` and IPC handler.",
      },
    ],
  },
];

test("formatChatToMarkdown renders header, attachments, tool calls, and assistant replies", () => {
  const md = formatChatToMarkdown(sampleMessages, {
    title: "Shottr Drag Fix",
    projectName: "studio-for-opencode",
    machineName: "work-laptop",
    exportedAt: new Date(Date.UTC(2026, 10, 26, 12, 0, 0)),
  });

  assert.match(md, /^# Shottr Drag Fix/m);
  assert.match(md, /\*\*Project:\*\* `studio-for-opencode`/);
  assert.match(md, /> Attachments: `SCR-20261126\.png`/);
  assert.match(md, /## Assistant · `claude-sonnet-4`/);
  assert.match(md, /<summary>Tool calls \(1\)<\/summary>/);
  assert.match(md, /`edit_file` \[completed\] — Updated Composer\.tsx/);
  assert.match(md, /Added `fileDrop\.ts` and IPC handler\./);
});

test("buildExportFilename sanitizes title and appends date", () => {
  const fn = buildExportFilename("Fix: Shottr / Drag & Drop!", "OpenCode", new Date(Date.UTC(2026, 10, 26)));
  assert.equal(fn, "opencode-fix-shottr-drag-drop-2026-11-26.md");
});

test("searchChatMessages matches text, filenames, and tool names case-insensitively", () => {
  assert.deepEqual(searchChatMessages(sampleMessages, ""), []);
  assert.deepEqual(searchChatMessages(sampleMessages, "shottr"), ["msg_1"]);
  assert.deepEqual(searchChatMessages(sampleMessages, "SCR-20261126"), ["msg_1"]);
  assert.deepEqual(searchChatMessages(sampleMessages, "Composer.tsx"), ["msg_2"]);
  assert.deepEqual(searchChatMessages(sampleMessages, "filedrop"), ["msg_2"]);
});
