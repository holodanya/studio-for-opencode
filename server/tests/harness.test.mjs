import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  addProjectPermissionRule,
  deleteProjectPermissionRule,
  deleteProjectRule,
  evaluateProjectPermission,
  getHooksConfig,
  getProjectPermissionRules,
  listProjectRules,
  matchProjectRulesForPath,
  saveHooksConfig,
  saveProjectRule,
  suggestPermissionPattern,
} from "../dist/harness.js";
import {
  createWorktree,
  getWorktreeDiff,
  listWorktrees,
  mergeWorktree,
  removeWorktree,
} from "../dist/worktrees.js";
import { BackgroundTaskManager } from "../dist/backgroundTasks.js";
import { resolveSafeFilePath } from "../dist/security.js";
import { stripAnsiSequences } from "../dist/terminal.js";
import { server as harnessHooksPluginServer } from "../../plugins/harness-hooks.js";

function makeFakeCfg(rootDir) {
  const stateDir = path.join(rootDir, "state");
  fs.mkdirSync(stateDir, { recursive: true });
  return {
    rootDir,
    stateDir,
    projectsRoot: rootDir,
    allowedRoots: [rootDir],
    customProjects: [],
    engineHost: "127.0.0.1",
    enginePort: 4096,
  };
}

test("hooks config persists global and per-project overrides cleanly", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-hooks-test-"));
  const projDir = path.join(tmpDir, "demo");
  fs.mkdirSync(projDir, { recursive: true });
  const cfg = makeFakeCfg(tmpDir);

  try {
    const initial = getHooksConfig(cfg, projDir);
    assert.equal(initial.scope, "global");
    assert.equal(initial.config.presets.autoTypecheck, true);

    saveHooksConfig(
      cfg,
      {
        presets: { autoTypecheck: false, autoFormat: true, verifyBeforeDone: true },
        customHooks: [
          {
            name: "Lint TS",
            event: "PostToolUse",
            toolMatcher: "edit|write",
            pathGlob: "*.ts,*.tsx",
            command: "echo ok",
            enabled: true,
          },
        ],
      },
      projDir
    );

    const loaded = getHooksConfig(cfg, projDir);
    assert.equal(loaded.scope, "project");
    assert.equal(loaded.hasProjectOverride, true);
    assert.equal(loaded.config.presets.autoFormat, true);
    assert.equal(loaded.config.customHooks.length, 1);
    assert.equal(loaded.config.customHooks[0].name, "Lint TS");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("project permission rules enforce deny > ask > allow priority and suggest smart patterns", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-perm-test-"));
  const projDir = path.join(tmpDir, "app");
  fs.mkdirSync(projDir, { recursive: true });
  const cfg = makeFakeCfg(tmpDir);

  try {
    assert.equal(suggestPermissionPattern("bash", ["npm test -- --watch"]), "npm test*");
    assert.equal(suggestPermissionPattern("bash", ["git status -sb"]), "git status*");

    addProjectPermissionRule(cfg, projDir, {
      permission: "bash",
      pattern: "npm *",
      action: "allow",
    });
    addProjectPermissionRule(cfg, projDir, {
      permission: "bash",
      pattern: "npm publish*",
      action: "deny",
      note: "Never publish from agent",
    });

    const rules = getProjectPermissionRules(cfg, projDir);
    assert.equal(rules.length, 2);

    const allowHit = evaluateProjectPermission(rules, "bash", ["npm test"]);
    assert.equal(allowHit?.action, "allow");

    // deny overrides allow when both match
    const denyHit = evaluateProjectPermission(rules, "bash", ["npm publish --access public"]);
    assert.equal(denyHit?.action, "deny");

    const miss = evaluateProjectPermission(rules, "bash", ["cargo test"]);
    assert.equal(miss, null);

    const remaining = deleteProjectPermissionRule(cfg, projDir, rules[0].id);
    assert.equal(remaining.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("path-scoped project rules save, parse frontmatter, match globs, and delete", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-rules-test-"));
  const projDir = path.join(tmpDir, "repo");
  fs.mkdirSync(projDir, { recursive: true });
  const cfg = makeFakeCfg(tmpDir);

  try {
    const saved = saveProjectRule(cfg, projDir, {
      title: "UI Styling Guidelines",
      paths: ["ui/**/*.tsx", "ui/**/*.css"],
      body: "Always keep buttons compact with shrink-0.",
    });
    assert.equal(saved.title, "UI Styling Guidelines");
    assert.deepEqual(saved.paths, ["ui/**/*.tsx", "ui/**/*.css"]);

    const all = listProjectRules(cfg, projDir);
    assert.equal(all.length, 1);

    assert.equal(matchProjectRulesForPath(all, "ui/src/components/TopBar.tsx").length, 1);
    assert.equal(matchProjectRulesForPath(all, "server/src/index.ts").length, 0);

    assert.equal(deleteProjectRule(cfg, projDir, saved.filename), true);
    assert.equal(listProjectRules(cfg, projDir).length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("harness-hooks plugin blocks project deny rules on tool.execute.before", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-plugin-test-"));
  const projDir = path.join(tmpDir, "repo");
  fs.mkdirSync(projDir, { recursive: true });
  const cfg = makeFakeCfg(tmpDir);

  try {
    addProjectPermissionRule(cfg, projDir, {
      permission: "bash",
      pattern: "rm -rf *",
      action: "deny",
    });

    const hooks = await harnessHooksPluginServer();
    await assert.rejects(
      () =>
        hooks["tool.execute.before"](
          { tool: "bash", directory: projDir },
          { args: { command: "rm -rf dist" } }
        ),
      /Blocked by project permission rule/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("harness-hooks delegation nudge fires on 6th direct tool call for primary session, resets on task, and skips child subagents", async () => {
  const { server } = await import("../../plugins/harness-hooks.js");
  const hooks = await server();

  const parentSid = `ses_primary_${Date.now()}`;
  const childSid = `ses_child_${Date.now()}`;

  // Register child session via OpenCode session.created event
  await hooks.event({
    event: {
      type: "session.created",
      properties: { info: { id: childSid, parentID: parentSid } },
    },
  });

  // 1) Child subagent making 8 direct read/bash calls must NEVER be nudged
  for (let i = 1; i <= 8; i++) {
    const out = { output: `child read ${i}` };
    await hooks["tool.execute.after"]({ sessionID: childSid, tool: "bash", args: {} }, out);
    assert.equal(out.output.includes("Studio Orchestrator Nudge"), false);
  }

  // 2) Primary session: calls 1..5 have no nudge, 6th triggers nudge
  for (let i = 1; i <= 5; i++) {
    const out = { output: `primary bash ${i}` };
    await hooks["tool.execute.after"]({ sessionID: parentSid, tool: "bash", args: {} }, out);
    assert.equal(out.output.includes("Studio Orchestrator Nudge"), false);
  }
  const sixth = { output: "primary bash 6" };
  await hooks["tool.execute.after"]({ sessionID: parentSid, tool: "bash", args: {} }, sixth);
  assert.ok(sixth.output.includes("Studio Orchestrator Nudge"));

  // 3) Calling `task` resets the streak so next 5 direct calls do not nudge
  await hooks["tool.execute.before"]({ sessionID: parentSid, tool: "task" }, { args: {} });
  const solo1 = { output: "solo task 1 done" };
  await hooks["tool.execute.after"]({ sessionID: parentSid, tool: "task", args: {} }, solo1);
  assert.equal(solo1.output.includes("Parallel Fan-Out Reminder"), false);

  for (let i = 1; i <= 5; i++) {
    const out = { output: `post-task ${i}` };
    await hooks["tool.execute.after"]({ sessionID: parentSid, tool: "grep", args: {} }, out);
    assert.equal(out.output.includes("Studio Orchestrator Nudge"), false);
  }

  // 4) Running a 2nd solo `task` sequentially triggers Parallel Fan-Out Reminder
  await hooks["tool.execute.before"]({ sessionID: parentSid, tool: "task" }, { args: {} });
  const solo2 = { output: "solo task 2 done" };
  await hooks["tool.execute.after"]({ sessionID: parentSid, tool: "task", args: {} }, solo2);
  assert.ok(solo2.output.includes("Parallel Fan-Out Reminder"));

  // 5) Running 2 `task` calls concurrently resets the solo streak and never triggers reminder
  await hooks["tool.execute.before"]({ sessionID: parentSid, tool: "task" }, { args: {} });
  await hooks["tool.execute.before"]({ sessionID: parentSid, tool: "task" }, { args: {} });
  const par1 = { output: "parallel task 1 done" };
  const par2 = { output: "parallel task 2 done" };
  await hooks["tool.execute.after"]({ sessionID: parentSid, tool: "task", args: {} }, par1);
  await hooks["tool.execute.after"]({ sessionID: parentSid, tool: "task", args: {} }, par2);
  assert.equal(par1.output.includes("Parallel Fan-Out Reminder"), false);
  assert.equal(par2.output.includes("Parallel Fan-Out Reminder"), false);

  // 6) Background tasks never count as blocking solo calls and get a pipeline hint
  for (let i = 0; i < 3; i++) {
    await hooks["tool.execute.before"]({ sessionID: parentSid, tool: "task" }, { args: { background: true } });
    const bg = { output: "Background task started", metadata: { background: true } };
    await hooks["tool.execute.after"]({ sessionID: parentSid, tool: "task", args: { background: true } }, bg);
    assert.equal(bg.output.includes("Parallel Fan-Out Reminder"), false);
    assert.ok(bg.output.includes("Studio Pipeline"));
  }

  // 7) After background launches, a single blocking task does not immediately trip the reminder
  await hooks["tool.execute.before"]({ sessionID: parentSid, tool: "task" }, { args: {} });
  const fg = { output: "foreground task done" };
  await hooks["tool.execute.after"]({ sessionID: parentSid, tool: "task", args: {} }, fg);
  assert.equal(fg.output.includes("Parallel Fan-Out Reminder"), false);
});

test("harness-hooks flags a blocking task that froze the conductor for >90s (never background ones)", async () => {
  const { server } = await import("../../plugins/harness-hooks.js");
  const hooks = await server();
  const sid = `ses_slow_${Date.now()}`;
  const realNow = Date.now;
  let fake = realNow();
  Date.now = () => fake;
  try {
    await hooks["tool.execute.before"]({ sessionID: sid, tool: "task", callID: "c1" }, { args: {} });
    fake += 120_000;
    const slow = { output: "audit done" };
    await hooks["tool.execute.after"]({ sessionID: sid, tool: "task", callID: "c1", args: {} }, slow);
    assert.ok(slow.output.includes("BLOCKING task froze you for 120s"));

    await hooks["tool.execute.before"]({ sessionID: sid, tool: "task", callID: "c2" }, { args: {} });
    fake += 20_000;
    const quick = { output: "lookup done" };
    await hooks["tool.execute.after"]({ sessionID: sid, tool: "task", callID: "c2", args: {} }, quick);
    assert.equal(quick.output.includes("BLOCKING task froze"), false);

    await hooks["tool.execute.before"](
      { sessionID: sid, tool: "task", callID: "c3" },
      { args: { background: true } }
    );
    fake += 300_000;
    const bg = { output: "started", metadata: { background: true } };
    await hooks["tool.execute.after"](
      { sessionID: sid, tool: "task", callID: "c3", args: { background: true } },
      bg
    );
    assert.equal(bg.output.includes("BLOCKING task froze"), false);
  } finally {
    Date.now = realNow;
  }
});

test("git worktrees create, list, diff, merge, and remove cleanly", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-wt-test-"));
  const repoDir = path.join(tmpDir, "gitrepo");
  fs.mkdirSync(repoDir, { recursive: true });
  const cfg = makeFakeCfg(tmpDir);

  try {
    execFileSync("git", ["init", "-b", "main"], { cwd: repoDir, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@studio.local"], { cwd: repoDir });
    execFileSync("git", ["config", "user.name", "Studio Test"], { cwd: repoDir });
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Demo\n", "utf8");
    execFileSync("git", ["add", "README.md"], { cwd: repoDir });
    execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "ignore" });

    const created = await createWorktree(cfg, repoDir, "Feature Alpha");
    assert.equal(created.worktree.branch, "studio/feature-alpha");
    assert.equal(fs.existsSync(created.worktree.path), true);

    const listed = await listWorktrees(cfg, repoDir);
    assert.equal(listed.isGit, true);
    assert.equal(listed.worktrees.length, 2);
    assert.ok(listed.worktrees.some((w) => w.branch === "studio/feature-alpha" && w.isManaged));

    // Edit & commit inside worktree
    fs.writeFileSync(path.join(created.worktree.path, "feature.txt"), "hello worktree\n", "utf8");
    execFileSync("git", ["add", "feature.txt"], { cwd: created.worktree.path });
    execFileSync("git", ["commit", "-m", "add feature"], {
      cwd: created.worktree.path,
      stdio: "ignore",
    });

    const diff = await getWorktreeDiff(cfg, created.worktree.path);
    assert.equal(diff.branch, "studio/feature-alpha");
    assert.ok(diff.diffText.includes("hello worktree"));
    assert.equal(diff.commits.length, 1);

    const merged = await mergeWorktree(cfg, created.worktree.path, { removeAfter: true });
    assert.equal(merged.ok, true);
    assert.equal(fs.existsSync(path.join(repoDir, "feature.txt")), true);
    assert.equal(fs.existsSync(created.worktree.path), false);

    // Also test explicit remove without merge
    const wt2 = await createWorktree(cfg, repoDir, "discard-me");
    const removed = await removeWorktree(cfg, wt2.worktree.path, { force: true, deleteBranch: true });
    assert.equal(removed.ok, true);
    assert.equal(fs.existsSync(wt2.worktree.path), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function windowsShortName(dir) {
  const out = execSync(`for %I in ("${dir}") do @echo %~sI`, {
    encoding: "utf8",
    shell: "cmd.exe",
  }).trim();
  if (!out || out.includes('"') || !path.isAbsolute(out)) {
    return null;
  }
  return out;
}

test("security guard normalizes Windows 8.3 short names against long paths", (t) => {
  if (process.platform !== "win32") {
    t.skip("8.3 short names are a Windows-only concern");
    return;
  }

  const longRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-shortname-test-"));
  try {
    let shortRoot;
    try {
      shortRoot = windowsShortName(longRoot);
    } catch {
      shortRoot = null;
    }

    if (!shortRoot) {
      t.skip("8.3 short names are unavailable on this volume");
      return;
    }

    if (shortRoot.toLowerCase() === longRoot.toLowerCase()) {
      t.skip("8.3 short names are disabled on this volume");
      return;
    }

    const longCandidate = path.join(longRoot, "child", "file.txt");
    fs.mkdirSync(path.dirname(longCandidate), { recursive: true });
    fs.writeFileSync(longCandidate, "x", "utf8");
    const shortCandidate = path.join(shortRoot, "child", "file.txt");

    // (a) allowed root = short path, candidate = long path inside it
    const a = resolveSafeFilePath(longCandidate, [shortRoot]);
    assert.equal(
      a.ok,
      true,
      `short root + long candidate should be allowed: ${a.ok ? a.resolved : a.error}`
    );

    // (b) allowed root = long path, candidate = short path inside it
    const b = resolveSafeFilePath(shortCandidate, [longRoot]);
    assert.equal(
      b.ok,
      true,
      `long root + short candidate should be allowed: ${b.ok ? b.resolved : b.error}`
    );

    // (c) non-existent candidate under a short root, allowed root = long path
    const d = resolveSafeFilePath(path.join(shortRoot, "hello.ts"), [longRoot]);
    assert.equal(
      d.ok,
      true,
      `non-existent candidate under short root + long root should be allowed: ${d.ok ? d.resolved : d.error}`
    );

    // (d) non-existent candidate at depth >= 2 under a short root, allowed root = long path
    const e = resolveSafeFilePath(path.join(shortRoot, "a", "b", "new-file.ts"), [longRoot]);
    assert.equal(
      e.ok,
      true,
      `non-existent deep candidate under short root + long root should be allowed: ${e.ok ? e.resolved : e.error}`
    );

    // A sibling whose name merely shares the root prefix must still be rejected.
    const sibling = path.join(`${longRoot}-sibling`, "file.txt");
    const c = resolveSafeFilePath(sibling, [longRoot]);
    assert.equal(c.ok, false, "sibling directory must not be treated as inside the root");
  } finally {
    fs.rmSync(longRoot, { recursive: true, force: true });
  }
});

test("BackgroundTaskManager runs command, captures output, and respects safety guard", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-bg-test-"));
  const cfg = makeFakeCfg(tmpDir);
  const mgr = new BackgroundTaskManager();

  try {
    assert.throws(() => mgr.start(cfg, { command: "echo example-private-project", cwd: tmpDir }));

    const started = mgr.start(cfg, {
      command: "echo BG_TASK_HELLO",
      cwd: tmpDir,
      label: "Echo Test",
    });
    assert.equal(started.label, "Echo Test");

    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const log = mgr.getLog(started.id);
      if (log && log.summary.status !== "running") break;
      await new Promise((r) => setTimeout(r, 50));
    }

    const final = mgr.getLog(started.id);
    assert.ok(final);
    assert.equal(final.summary.status, "completed");
    assert.equal(final.summary.exitCode, 0);
    assert.ok(final.output.includes("BG_TASK_HELLO"));
    assert.equal(mgr.remove(started.id), true);
  } finally {
    mgr.disposeAll();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("resolveSafeFilePath normalizes Windows 8.3 short paths", (t) => {
  if (process.platform !== "win32") {
    t.skip("8.3 short names only apply on Windows");
    return;
  }
  const longDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-83-test-"));
  let shortDir;
  try {
    const raw = execSync(`for %I in ("${longDir}") do @echo %~sI`, {
      encoding: "utf8",
      shell: "cmd.exe",
    }).trim();
    if (!raw || raw.includes('"') || !path.isAbsolute(raw)) {
      t.skip("8.3 short name unavailable");
      return;
    }
    shortDir = raw;
  } catch (err) {
    t.skip(`unable to resolve 8.3 short name: ${err.message}`);
    return;
  }
  if (shortDir === longDir) {
    t.skip("8.3 short names disabled on this volume");
    return;
  }
  try {
    const nestedLong = path.join(longDir, "nested");
    const nestedShort = path.join(shortDir, "nested");
    fs.mkdirSync(nestedLong, { recursive: true });

    // allowed root short + candidate long inside it -> allowed
    const shortRootLongCandidate = resolveSafeFilePath(nestedLong, [shortDir]);
    assert.equal(shortRootLongCandidate.ok, true);

    // allowed root long + candidate short inside it -> allowed
    const longRootShortCandidate = resolveSafeFilePath(nestedShort, [longDir]);
    assert.equal(longRootShortCandidate.ok, true);
  } finally {
    fs.rmSync(longDir, { recursive: true, force: true });
  }
});

test("stripAnsiSequences removes color and OSC escape codes cleanly", () => {
  const raw = "\x1b[32mPASS\x1b[0m \x1b]0;window title\x07hello\x1b[1;31m!\x1b[0m";
  assert.equal(stripAnsiSequences(raw), "PASS hello!");
});
