import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSessionCheckpoints,
  evaluateClientProjectPermission,
  extractLatestPlanText,
  formatInlineDiffComment,
  parseUnifiedDiffLines,
  suggestClientPermissionPattern,
  summarizeTodos,
} from "../src/lib/harnessHelpers.ts";

test("parseUnifiedDiffLines tracks file paths and exact line numbers across hunks", () => {
  const diff = [
    "diff --git a/src/app.ts b/src/app.ts",
    "index 1111..2222 100644",
    "--- a/src/app.ts",
    "+++ b/src/app.ts",
    "@@ -10,3 +10,4 @@ function run() {",
    " const a = 1;",
    "-const b = 2;",
    "+const b = 3;",
    "+const c = 4;",
  ].join("\n");

  const lines = parseUnifiedDiffLines(diff);
  const added = lines.filter((l) => l.kind === "add");
  assert.equal(added.length, 2);
  assert.equal(added[0].filePath, "src/app.ts");
  assert.equal(added[0].newLineNumber, 11);
  assert.equal(added[1].newLineNumber, 12);

  const comment = formatInlineDiffComment({
    filePath: added[0].filePath!,
    lineNumber: added[0].newLineNumber,
    codeLine: added[0].raw,
    comment: "Make this configurable",
  });
  assert.ok(comment.includes("src/app.ts:11"));
  assert.ok(comment.includes("const b = 3;"));
  assert.ok(comment.includes("Make this configurable"));
});

test("evaluateClientProjectPermission enforces deny > ask > allow priority", () => {
  assert.equal(suggestClientPermissionPattern("bash", ["pytest tests/test_app.py"]), "pytest tests/test_app.py*");
  assert.equal(suggestClientPermissionPattern("bash", ["npm test"]), "npm test*");

  const rules = [
    { id: "1", permission: "bash", pattern: "npm *", action: "allow" as const, createdAt: "" },
    { id: "2", permission: "bash", pattern: "npm publish*", action: "deny" as const, createdAt: "" },
  ];

  assert.equal(evaluateClientProjectPermission(rules, "bash", ["npm run build"])?.action, "allow");
  assert.equal(evaluateClientProjectPermission(rules, "bash", ["npm publish"])?.action, "deny");
  assert.equal(evaluateClientProjectPermission(rules, "bash", ["git push"]), null);
});

test("buildSessionCheckpoints extracts user turns and edited files cleanly", () => {
  const messages: any[] = [
    {
      info: { id: "m1", role: "user", time: { created: 1000 } },
      parts: [{ type: "text", text: "Refactor auth handler" }],
    },
    {
      info: { id: "m2", role: "assistant", time: { created: 1001, completed: 1005 } },
      parts: [
        { type: "patch", files: ["src/auth.ts", "src/index.ts"] },
        { type: "text", text: "Here is the complete step-by-step plan for refactoring auth cleanly with tests." },
      ],
    },
  ];

  const cps = buildSessionCheckpoints(messages);
  assert.equal(cps.length, 1);
  assert.equal(cps[0].turnIndex, 1);
  assert.equal(cps[0].messageId, "m1");
  assert.deepEqual(cps[0].filesEdited, ["src/auth.ts", "src/index.ts"]);

  const plan = extractLatestPlanText(messages);
  assert.ok(plan);
  assert.equal(plan.messageId, "m2");
  assert.ok(plan.text.includes("refactoring auth"));
});

test("summarizeTodos computes completion count, active item, and percentage", () => {
  const summary = summarizeTodos([
    { content: "Step 1", status: "completed" },
    { content: "Step 2", status: "in_progress" },
    { content: "Step 3", status: "pending" },
    { content: "Ignored", status: "cancelled" },
  ]);
  assert.equal(summary.total, 3);
  assert.equal(summary.completed, 1);
  assert.equal(summary.pct, 33);
  assert.equal(summary.inProgress?.content, "Step 2");
});

test("Always Allow rule for a subagent external_directory request matches later requests", async () => {
  const { evaluateClientProjectPermission, suggestClientPermissionPattern } = await import(
    "../src/lib/harnessHelpers.ts"
  );
  const dirPattern = String.raw`C:\Users\demo\AppData\Local\Temp\opencode\*`;
  const pattern = suggestClientPermissionPattern("external_directory", [dirPattern]);
  const rules = [
    { id: "r1", permission: "external_directory", pattern, action: "allow" as const, createdAt: "" },
  ];
  const hit = evaluateClientProjectPermission(rules as never, "external_directory", [dirPattern]);
  assert.equal(hit?.action, "allow");
  const other = evaluateClientProjectPermission(rules as never, "external_directory", [String.raw`D:\secret\*`]);
  assert.equal(other, null);
});
