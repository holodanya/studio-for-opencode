import test from "node:test";
import assert from "node:assert/strict";
import {
  entryCoversToken,
  groupToggleState,
  isOrchestratorAgent,
  isToolDisabled,
  toggleGroupDisabledTools,
  toggleMcpDisabledTools,
} from "../src/lib/chatToolsPickerState.ts";
import { getDisabledToolsForPreset } from "../src/lib/chatToolsFilter.ts";
import type { ToolsCatalog } from "../src/lib/types.ts";

// Real catalog prefixes carry the trailing `_*` (`${name}_*`) exactly like the
// server's buildToolsCatalog output.
const catalog: ToolsCatalog = {
  mcpServers: [
    { name: "context7", status: "ready", prefix: "Context7_*" },
    { name: "deepwiki", status: "ready", prefix: "DeepWiki_*" },
    { name: "alpha", status: "ready", prefix: "mcp_alpha_*" },
    { name: "beta", status: "stopped", prefix: "mcp_beta_*" },
  ],
  groups: [
    { id: "ctx", label: "Context", patterns: ["ctx_*"] },
    { id: "mcp-all", label: "All MCP", patterns: ["mcp_*"] },
    { id: "mcp-pair", label: "MCP pair", patterns: ["mcp_alpha_*", "mcp_beta_*"] },
    { id: "real", label: "Real MCPs", patterns: ["Context7_*", "DeepWiki_*"] },
    { id: "edits", label: "File Edits", patterns: ["edit", "write", "apply_patch"] },
  ],
};

test("entryCoversToken handles exact ids, wildcard prefixes and casing", () => {
  assert.equal(entryCoversToken("bash", "bash"), true);
  assert.equal(entryCoversToken("bash", "Bash"), false);
  assert.equal(entryCoversToken("ctx_*", "ctx_shell"), true);
  assert.equal(entryCoversToken("mcp_*", "mcp_alpha_read"), true);
  assert.equal(entryCoversToken("mcp_*", "Context7_read"), false);
  assert.equal(entryCoversToken("Context7_*", "Context7_lookup"), true);
  assert.equal(entryCoversToken("Context7_*", "context7_lookup"), false);
});

test("no-mcp preset turns every MCP row and group off, not the pattern text", () => {
  const effective = getDisabledToolsForPreset("no-mcp", catalog);
  assert.ok(effective.includes("mcp_alpha_*"));
  assert.ok(effective.includes("ctx_*"));
  assert.equal(isToolDisabled(effective, "mcp_alpha_*"), true);
  assert.equal(isToolDisabled(effective, "mcp_beta_*"), true);
  assert.equal(groupToggleState(effective, ["mcp_*"]), "off");
  assert.equal(groupToggleState(effective, ["ctx_*"]), "off");
  assert.equal(groupToggleState(effective, ["Context7_*", "DeepWiki_*"]), "off");
  // builtin group that the preset does not touch stays on
  assert.equal(groupToggleState(effective, ["edit", "write", "apply_patch"]), "on");
});

test("broad wildcard marks catalog MCP rows and groups disabled", () => {
  const effective = ["mcp_*"];
  assert.equal(isToolDisabled(effective, "mcp_alpha_*"), true);
  assert.equal(isToolDisabled(effective, "mcp_beta_*"), true);
  assert.equal(isToolDisabled(effective, "Context7_*"), false);
  assert.equal(groupToggleState(effective, ["mcp_*"]), "off");
  assert.equal(groupToggleState(effective, ["mcp_alpha_*", "mcp_beta_*"]), "off");
  // The old bug: exact `includes(pattern)` treated ['mcp_*'] as enabled.
  assert.notEqual(groupToggleState(effective, ["mcp_*"]), "on");
});

test("clicking an enabled group adds its patterns and preserves other groups", () => {
  const effective = ["ctx_*"];
  const next = toggleGroupDisabledTools(effective, ["mcp_alpha_*", "mcp_beta_*"], catalog);
  assert.deepEqual(next, ["ctx_*", "mcp_alpha_*", "mcp_beta_*"]);
  assert.deepEqual(effective, ["ctx_*"], "input must not be mutated");
});

test("clicking an off group enables it and keeps other groups disabled", () => {
  const effective = ["ctx_*", "mcp_*", "write"];
  const next = toggleGroupDisabledTools(effective, ["mcp_*"], catalog);
  assert.deepEqual(next, ["ctx_*", "write"]);
  assert.deepEqual(effective, ["ctx_*", "mcp_*", "write"], "input must not be mutated");
});

test("partial multi-pattern group is mixed and click enables the whole group", () => {
  const effective = ["mcp_alpha_*", "ctx_*"];
  assert.equal(groupToggleState(effective, ["mcp_alpha_*", "mcp_beta_*"]), "mixed");
  const next = toggleGroupDisabledTools(effective, ["mcp_alpha_*", "mcp_beta_*"], catalog);
  assert.deepEqual(next, ["ctx_*"]);
  assert.equal(groupToggleState(next, ["mcp_alpha_*", "mcp_beta_*"]), "on");
});

test("mixed builtin group click enables every exact member", () => {
  const effective = ["edit", "bash"];
  assert.equal(groupToggleState(effective, ["edit", "write", "apply_patch"]), "mixed");
  const next = toggleGroupDisabledTools(effective, ["edit", "write", "apply_patch"], catalog);
  assert.deepEqual(next, ["bash"]);
});

test("reenabling one MCP under a broad wildcard materialises the rest", () => {
  const effective = ["mcp_*", "ctx_*"];
  const next = toggleMcpDisabledTools(effective, "mcp_alpha_*", catalog);
  assert.equal(isToolDisabled(next, "mcp_alpha_*"), false, "alpha is re-enabled");
  assert.equal(isToolDisabled(next, "mcp_beta_*"), true, "beta must stay disabled");
  assert.ok(!next.includes("mcp_*"), "broad wildcard is removed");
  assert.ok(next.includes("mcp_beta_*"), "beta materialised as exact token");
  assert.ok(next.includes("ctx_*"), "unrelated group preserved");
  assert.equal(isToolDisabled(next, "Context7_*"), false);
  assert.deepEqual(effective, ["mcp_*", "ctx_*"], "input must not be mutated");
});

test("MCP rows track wildcard coverage; toggling an enabled MCP adds its prefix", () => {
  assert.equal(isToolDisabled(["mcp_alpha_*"], "mcp_alpha_*"), true);
  assert.equal(isToolDisabled(["mcp_*"], "mcp_alpha_*"), true);
  assert.equal(isToolDisabled(["ctx_*"], "mcp_alpha_*"), false);
  const effective: string[] = [];
  const next = toggleMcpDisabledTools(effective, "mcp_alpha_*", catalog);
  assert.deepEqual(next, ["mcp_alpha_*"]);
  assert.deepEqual(effective, []);
});

test("unmatched unknown custom entries and unknown broad patterns are preserved", () => {
  const effective = ["custom_*", "mcp_gamma_custom", "mcp_*"];
  const next = toggleMcpDisabledTools(effective, "mcp_alpha_*", catalog);
  assert.ok(next.includes("custom_*"), "unrelated custom wildcard preserved");
  assert.ok(next.includes("mcp_gamma_custom"), "unknown custom token preserved");
  assert.equal(isToolDisabled(next, "mcp_alpha_*"), false);
  assert.equal(isToolDisabled(next, "mcp_beta_*"), true);
});

test("orchestrator detection matches the guard trim/lower contract", () => {
  assert.equal(isOrchestratorAgent("orchestrator"), true);
  assert.equal(isOrchestratorAgent("  Orchestrator  "), true);
  assert.equal(isOrchestratorAgent("build"), false);
  assert.equal(isOrchestratorAgent(undefined), false);
});

test("picker helpers ignore invalid entries using canonical tool-id rules", () => {
  const dirty = ["  edit  ", "a:b", "ba*sh", "tool\n", "x\t", "Bash", "bash", "Bash"];
  const snapshot = [...dirty];
  const next = toggleGroupDisabledTools(dirty, ["grep"], catalog);
  assert.deepEqual(next, ["edit", "Bash", "bash", "grep"]);
  assert.deepEqual(dirty, snapshot, "input must not be mutated");
});

test("picker helpers cap at 100 entries and reject invalid toggles safely", () => {
  const many = Array.from({ length: 105 }, (_, i) => `tool_${i}`);
  const next = toggleGroupDisabledTools([], many, catalog);
  assert.equal(next.length, 100);
  assert.deepEqual(next, many.slice(0, 100));
  assert.deepEqual(toggleMcpDisabledTools([], "a:b", catalog), []);
  assert.deepEqual(toggleMcpDisabledTools([], "tool\n", catalog), []);
  assert.deepEqual(toggleMcpDisabledTools([], "ctx_*", catalog), ["ctx_*"]);
});

test("invalid catalog prefixes are ignored when materialising siblings", () => {
  const hostile: ToolsCatalog = {
    mcpServers: [
      { name: "alpha", status: "ready", prefix: "mcp_alpha_*" },
      { name: "bad", status: "ready", prefix: "mcp_bad:prefix" },
    ],
    groups: [],
  };
  const next = toggleMcpDisabledTools(["mcp_*"], "mcp_alpha_*", hostile);
  assert.deepEqual(next, []);
});
