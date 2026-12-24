import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSessionCreatePermissions,
  getAgentPromptToolsOverride,
} from "../src/lib/agentModeRules.ts";

test("getAgentPromptToolsOverride does NOT inject tools:false on orchestrator (prevents OpenCode from leaking deny rules to child coder/tester subagents)", () => {
  // CRITICAL: orchestrator relies on its own agent config permissions so spawned
  // coder / local-coder / tester / general subagents keep full edit & bash access!
  assert.equal(getAgentPromptToolsOverride("orchestrator"), undefined);
  assert.equal(getAgentPromptToolsOverride("build"), undefined);
  assert.equal(getAgentPromptToolsOverride(undefined), undefined);

  // Plan mode never spawns subagents (task: deny), so per-message disables are safe
  const plan = getAgentPromptToolsOverride("plan");
  assert.ok(plan);
  assert.equal(plan.edit, false);
  assert.equal(plan.bash, false);
});

test("buildSessionCreatePermissions gives every chat (Full Access too) the same ask baseline and never a wildcard allow", () => {
  assert.equal(buildSessionCreatePermissions(undefined), undefined);
  const fullRules = buildSessionCreatePermissions("full-access");
  assert.ok(Array.isArray(fullRules));
  assert.ok(!fullRules.some((r) => r.permission === "*"));
  assert.deepEqual(fullRules, buildSessionCreatePermissions("ask"));

  const askRules = buildSessionCreatePermissions("ask");
  assert.ok(Array.isArray(askRules));
  assert.ok(askRules.some((r) => r.permission === "task" && r.action === "allow"));
  assert.ok(askRules.some((r) => r.permission === "edit" && r.action === "ask"));
  assert.ok(askRules.some((r) => r.permission === "bash" && r.action === "ask"));
});
