import test from "node:test";
import assert from "node:assert/strict";
import {
  AUTO_REVIEW_SESSION_TITLE,
  evaluateFastSafePolicy,
  evaluateHardSafetyPolicy,
  parseAutoReviewVerdict,
  runSubagentAutoReview,
} from "../dist/autoReview.js";

test("evaluateHardSafetyPolicy immediately blocks protected projects, secrets, sqlite, and destructive commands", () => {
  const castHit = evaluateHardSafetyPolicy({
    permission: "edit",
    patterns: ["C:\\work\\example-private-project\\main.ts"],
  });
  assert.equal(castHit?.decision, "reject");
  assert.equal(castHit?.source, "policy");

  const sqliteHit = evaluateHardSafetyPolicy({
    permission: "bash",
    patterns: ["sqlite3 data/sqlite_brain.db 'DELETE FROM notes'"],
  });
  assert.equal(sqliteHit?.decision, "reject");

  const envHit = evaluateHardSafetyPolicy({
    permission: "edit",
    patterns: ["/home/user/project/.env.local"],
  });
  assert.equal(envHit?.decision, "reject");

  const rmHit = evaluateHardSafetyPolicy({
    permission: "bash",
    patterns: ["rm -rf /"],
  });
  assert.equal(rmHit?.decision, "reject");

  const safeDev = evaluateHardSafetyPolicy({
    permission: "bash",
    patterns: ["npm test"],
    directory: "/home/user/AI/projects/studio-for-opencode",
  });
  assert.equal(safeDev, null);

  // Fast-safe approves sibling projects inside projectsRoot & task delegation,
  // while still NOT fast-approving OS/system paths outside projectsRoot
  const fakeCfg = {
    projectsRoot: "C:\\work",
    allowedRoots: ["C:\\work"],
  };
  const siblingOk = evaluateFastSafePolicy(fakeCfg, {
    permission: "external_directory",
    patterns: ["C:\\work\\studio-for-opencode\\*"],
    directory: "C:\\work\\Architect",
  });
  assert.equal(siblingOk?.decision, "approve");

  const taskOk = evaluateFastSafePolicy(fakeCfg, {
    permission: "task",
    patterns: ["explore"],
  });
  assert.equal(taskOk?.decision, "approve");

  const systemDir = evaluateFastSafePolicy(fakeCfg, {
    permission: "external_directory",
    patterns: ["C:\\Windows\\System32\\*"],
  });
  assert.equal(systemDir, null);
});

test("parseAutoReviewVerdict strips reasoning/fences and fails closed on garbage", () => {
  const withThink = `<think>Checking npm test inside workspace. Safe.</think>
\`\`\`json
{"decision":"approve","risk":"low","reason":"Routine unit test run inside project"}
\`\`\``;
  const parsed = parseAutoReviewVerdict(withThink);
  assert.deepEqual(parsed, {
    decision: "approve",
    risk: "low",
    reason: "Routine unit test run inside project",
  });

  const escalated = parseAutoReviewVerdict('{"decision":"escalate","risk":"high","reason":"Force push"}');
  assert.equal(escalated?.decision, "ask");
  assert.equal(escalated?.risk, "high");

  const blocked = parseAutoReviewVerdict('{"decision":"deny","reason":"Reads private keys"}');
  assert.equal(blocked?.decision, "reject");
  assert.equal(blocked?.risk, "high");

  assert.equal(parseAutoReviewVerdict("Sure, looks okay maybe?"), null);
  assert.equal(parseAutoReviewVerdict('{"decision":"yolo"}'), null);
});

test("runSubagentAutoReview runs ephemeral tool-less child session and always deletes it", async () => {
  const calls = [];
  const mockFetch = async (url, init = {}) => {
    const method = init.method || "GET";
    calls.push({ url: String(url), method, body: init.body ? JSON.parse(init.body) : null });

    if (method === "POST" && String(url).includes("/session?")) {
      return new Response(JSON.stringify({ id: "ses_review_temp" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (method === "POST" && String(url).includes("/session/ses_review_temp/message")) {
      return new Response(
        JSON.stringify({
          info: { providerID: "opencode", modelID: "big-pickle" },
          parts: [
            {
              type: "text",
              text: '{"decision":"approve","risk":"low","reason":"Safe test execution inside repo"}',
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (method === "DELETE" && String(url).includes("/session/ses_review_temp")) {
      return new Response("true", { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };

  const verdict = await runSubagentAutoReview(
    { engineHost: "127.0.0.1", enginePort: 4096 },
    {
      permission: "bash",
      patterns: ["npm test"],
      directory: "/home/user/AI/projects/Demo",
      sessionID: "ses_parent_123",
      userGoal: "Run unit tests",
      model: { providerID: "opencode", modelID: "big-pickle" },
    },
    mockFetch
  );

  assert.equal(verdict.decision, "approve");
  assert.equal(verdict.source, "subagent");
  assert.equal(verdict.model, "opencode/big-pickle");
  assert.equal(calls[0].body.title, AUTO_REVIEW_SESSION_TITLE);
  assert.equal(calls[0].body.parentID, "ses_parent_123");
  assert.equal(calls[0].body.permission[0].action, "deny");
  assert.equal(calls[1].body.tools.bash, false);
  assert.ok(calls.some((c) => c.method === "DELETE" && c.url.includes("ses_review_temp")));
});

test("runSubagentAutoReview fails SAFE to 'ask' on engine error and cleans up session", async () => {
  let deleted = false;
  const mockFetch = async (url, init = {}) => {
    const method = init.method || "GET";
    if (method === "POST" && !String(url).includes("/message")) {
      return new Response(JSON.stringify({ id: "ses_review_err" }), { status: 200 });
    }
    if (method === "POST" && String(url).includes("/message")) {
      return new Response("engine overloaded", { status: 503 });
    }
    if (method === "DELETE" && String(url).includes("/session/ses_review_err")) {
      deleted = true;
      return new Response("true", { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };

  const verdict = await runSubagentAutoReview(
    { engineHost: "127.0.0.1", enginePort: 4096 },
    {
      permission: "bash",
      patterns: ["git push origin main"],
      directory: "/home/user/AI/projects/Demo",
    },
    mockFetch
  );

  assert.equal(verdict.decision, "ask");
  assert.equal(verdict.source, "fallback");
  assert.equal(deleted, true);
});
