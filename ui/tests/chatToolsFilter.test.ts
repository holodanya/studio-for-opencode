import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPerChatToolsOverride,
  getDisabledToolsForPreset,
  normalizeDisabledTools,
} from "../src/lib/chatToolsFilter.ts";
import type { ToolsCatalog } from "../src/lib/types.ts";

const catalog: ToolsCatalog = {
  mcpServers: [
    { name: "alpha", status: "ready", prefix: "mcp_alpha" },
    { name: "beta", status: "stopped", prefix: "mcp_beta" },
  ],
  groups: [{ id: "g1", label: "Group 1", patterns: ["mcp_*"] }],
};

test("normalizeDisabledTools trims, dedups case-sensitively and never mutates input", () => {
  const input = ["  edit  ", "edit", "Bash", "bash", "", "   ", 42 as unknown as string];
  const snapshot = [...input];
  const out = normalizeDisabledTools(input);
  assert.deepEqual(out, ["edit", "Bash", "bash"]);
  assert.deepEqual(input, snapshot);
});

test("normalizeDisabledTools drops control chars, proto keys and bounded-garbage", () => {
  assert.deepEqual(normalizeDisabledTools(null), []);
  assert.deepEqual(normalizeDisabledTools(undefined), []);
  assert.deepEqual(normalizeDisabledTools("edit"), []);
  assert.deepEqual(
    normalizeDisabledTools([
      "__proto__",
      "prototype",
      "constructor",
      "bad\u0000tool",
      "bad\nline",
      "ok_tool",
      "x".repeat(500),
    ]),
    ["ok_tool"]
  );
});

test("getDisabledToolsForPreset('all') ignores every catalog / stale list", () => {
  assert.deepEqual(getDisabledToolsForPreset("all"), []);
  assert.deepEqual(getDisabledToolsForPreset("all", catalog), []);
});

test("getDisabledToolsForPreset('custom') yields nothing by itself", () => {
  assert.deepEqual(getDisabledToolsForPreset("custom", catalog), []);
});

test("getDisabledToolsForPreset('no-mcp') disables all catalog MCP prefixes plus ctx_*", () => {
  const out = getDisabledToolsForPreset("no-mcp", catalog);
  assert.ok(out.includes("mcp_alpha"), "alpha prefix disabled");
  assert.ok(out.includes("mcp_beta"), "beta prefix disabled");
  assert.ok(out.includes("ctx_*"), "ctx_* disabled");
  // absent catalog must not throw and still protect ctx tools
  assert.ok(getDisabledToolsForPreset("no-mcp").includes("ctx_*"));
});

test("getDisabledToolsForPreset('lite') keeps only bash/read/websearch/webfetch and disables MCP + risky builtins", () => {
  const out = getDisabledToolsForPreset("lite", catalog);
  for (const required of [
    "task",
    "edit",
    "write",
    "patch",
    "apply_patch",
    "glob",
    "grep",
    "lsp",
    "todowrite",
    "skill",
    "question",
    "ctx_*",
    "mcp_alpha",
    "mcp_beta",
  ]) {
    assert.ok(out.includes(required), `${required} should be disabled in lite`);
  }
  for (const allowed of ["bash", "read", "websearch", "webfetch"]) {
    assert.ok(!out.includes(allowed), `${allowed} must stay enabled in lite`);
  }
});

test("buildPerChatToolsOverride hard short-circuits orchestrator (case/trim) to tools undefined", () => {
  for (const agent of ["orchestrator", "  Orchestrator ", "ORCHESTRATOR"]) {
    const res = buildPerChatToolsOverride({
      agent,
      preset: "custom",
      disabledTools: ["edit", "bash"],
      catalog,
    });
    assert.equal(res.tools, undefined, `no tools for ${agent}`);
    assert.equal(res.skippedForOrchestrator, true);
  }
  // hostile raw input cannot force a false map through
  const hostile = buildPerChatToolsOverride({
    agent: "Orchestrator",
    preset: "lite",
    disabledTools: ["__proto__", "edit"] as unknown as string[],
  });
  assert.equal(hostile.tools, undefined);
  assert.equal(hostile.skippedForOrchestrator, true);
});

test("buildPerChatToolsOverride 'all' ignores stale disabled list and returns only agent-mode override", () => {
  const plain = buildPerChatToolsOverride({
    agent: "build",
    preset: "all",
    disabledTools: ["edit", "bash"],
    catalog,
  });
  assert.equal(plain.tools, undefined);
  assert.equal(plain.skippedForOrchestrator, false);

  const plan = buildPerChatToolsOverride({
    agent: "plan",
    preset: "all",
    disabledTools: ["edit"],
  });
  assert.ok(plan.tools);
  assert.equal(plan.tools.edit, false);
  assert.equal(plan.tools.write, false);
  assert.equal(plan.tools.bash, false);
  assert.equal(plan.skippedForOrchestrator, false);
});

test("buildPerChatToolsOverride 'custom' uses only normalized disabledTools", () => {
  const res = buildPerChatToolsOverride({
    agent: "build",
    preset: "custom",
    disabledTools: ["  foo ", "foo", "bar", "__proto__", "bad\u0000x"],
    catalog,
  });
  assert.deepEqual(res.tools, { foo: false, bar: false });
  assert.equal(res.skippedForOrchestrator, false);
});

test("buildPerChatToolsOverride non-all presets merge preset + relevant disabledTools", () => {
  const res = buildPerChatToolsOverride({
    agent: "build",
    preset: "no-mcp",
    disabledTools: ["grep"],
    catalog,
  });
  assert.ok(res.tools);
  assert.equal(res.tools.mcp_alpha, false);
  assert.equal(res.tools.mcp_beta, false);
  assert.equal(res.tools["ctx_*"], false);
  assert.equal(res.tools.grep, false);
});

test("plan writes can never be enabled through custom overrides", () => {
  const res = buildPerChatToolsOverride({
    agent: "plan",
    preset: "custom",
    disabledTools: [],
  });
  assert.ok(res.tools);
  for (const tool of ["write", "edit", "patch", "apply_patch", "bash"]) {
    assert.equal(res.tools[tool], false, `${tool} stays disabled for plan`);
  }
});

test("unknown / missing agent yields no extra tool override", () => {
  const unknown = buildPerChatToolsOverride({
    agent: "some-unknown-agent",
    preset: "custom",
    disabledTools: ["grep"],
  });
  assert.deepEqual(unknown.tools, { grep: false });
  const none = buildPerChatToolsOverride({ preset: "custom", disabledTools: [] });
  assert.equal(none.tools, undefined);
  assert.equal(none.skippedForOrchestrator, false);
});

test("buildPerChatToolsOverride never mutates the caller's disabledTools array", () => {
  const disabled = ["edit", "bash"];
  buildPerChatToolsOverride({ agent: "build", preset: "custom", disabledTools: disabled, catalog });
  assert.deepEqual(disabled, ["edit", "bash"]);
});

// --- Canonical server-parity normalization (server/src/sessionPrefs.ts) ---
// Server rules: raw control chars rejected BEFORE trim; trim; empty / >64
// rejected; forbidden proto keys rejected; /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\*?$/
// (no colon, no interior `*`, optional trailing `*`); case-sensitive dedupe;
// max 100 entries.

test("normalizeDisabledTools matches canonical server charset (no colon, no interior '*')", () => {
  const out = normalizeDisabledTools([
    "a:b",
    "ba*sh",
    "tool\n",
    "x\t",
    "Context7_*",
    "ctx_*",
    "alpha*",
    "*",
    "a.b-c_d",
    "  edit  ",
  ]);
  assert.deepEqual(out, ["Context7_*", "ctx_*", "alpha*", "a.b-c_d", "edit"]);
});

test("normalizeDisabledTools enforces the 64-char boundary including optional trailing star", () => {
  const len64 = "a".repeat(64);
  const len65 = "a".repeat(65);
  const star64 = `${"a".repeat(63)}*`;
  const star65 = `${"a".repeat(64)}*`;
  assert.deepEqual(normalizeDisabledTools([len64, len65, star64, star65]), [len64, star64]);
});

test("normalizeDisabledTools caps at 100 unique entries and dedups casing", () => {
  const many = Array.from({ length: 105 }, (_, i) => `tool_${i}`);
  const out = normalizeDisabledTools([...many, "Bash", "bash", "Bash"]);
  assert.equal(out.length, 100);
  assert.deepEqual(out, many.slice(0, 100));
  assert.deepEqual(normalizeDisabledTools(["Bash", "bash", "Bash"]), ["Bash", "bash"]);
});

test("normalizeDisabledTools is immutable and serialization-stable", () => {
  const input = ["  edit  ", "bash", "edit", "tool\n"];
  const snapshot = [...input];
  const first = normalizeDisabledTools(input);
  const second = normalizeDisabledTools(input);
  assert.deepEqual(input, snapshot);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.deepEqual(JSON.parse(JSON.stringify(first)), first);
});

test("getDisabledToolsForPreset ignores invalid catalog prefixes without throwing", () => {
  const hostile: ToolsCatalog = {
    mcpServers: [
      { name: "good", status: "ready", prefix: "Good_*" },
      { name: "bad-colon", status: "ready", prefix: "bad:prefix" },
      { name: "proto", status: "ready", prefix: "__proto__" },
      { name: "control", status: "ready", prefix: "bad\nprefix" },
    ],
    groups: [],
  };
  const out = getDisabledToolsForPreset("no-mcp", hostile);
  assert.ok(out.includes("Good_*"));
  assert.ok(!out.includes("bad:prefix"));
  assert.ok(!out.includes("__proto__"));
  assert.ok(out.includes("ctx_*"));
});
