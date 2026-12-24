import assert from "node:assert/strict";
import test from "node:test";
import { filterAndRankCommands, type CommandItem } from "../src/lib/commandPalette.ts";
import {
  filterVisibleProjects,
  hideProjectKey,
  makeHiddenProjectKey,
  unhideProjectKey,
} from "../src/lib/hiddenProjects.ts";
import type { ProjectInfo } from "../src/lib/types.ts";

const noop = () => {};

const sampleCommands: CommandItem[] = [
  { id: "a1", group: "action", title: "Export Chat to Markdown (.md)", keywords: "download save", onSelect: noop },
  { id: "a2", group: "action", title: "Open Prompt Library", keywords: "templates slash", onSelect: noop },
  { id: "t1", group: "template", title: "Codebase & Architecture Audit", keywords: "/audit engineering", onSelect: noop },
  { id: "p1", group: "project", title: "Studio for OpenCode", subtitle: "/home/user/studio-for-opencode", onSelect: noop },
  { id: "th1", group: "theme", title: "Theme: Pine Ink & Jade", keywords: "green dark", onSelect: noop },
  { id: "m1", group: "model", title: "Claude Sonnet 4", subtitle: "anthropic · claude-sonnet-4", onSelect: noop },
];

test("filterAndRankCommands ranks exact prefixes, slash templates, and category filters", () => {
  const empty = filterAndRankCommands(sampleCommands, "", "all");
  assert.equal(empty.length, sampleCommands.length);
  assert.equal(empty[0].group, "action");

  const exp = filterAndRankCommands(sampleCommands, "export md", "all");
  assert.equal(exp[0].id, "a1");

  const tpl = filterAndRankCommands(sampleCommands, "/audit", "all");
  assert.equal(tpl[0].id, "t1");

  const themeOnly = filterAndRankCommands(sampleCommands, "jade", "theme");
  assert.equal(themeOnly.length, 1);
  assert.equal(themeOnly[0].id, "th1");

  const fuzzy = filterAndRankCommands(sampleCommands, "cs4", "model");
  assert.equal(fuzzy.length, 1);
  assert.equal(fuzzy[0].id, "m1");
});

test("hiddenProjects filters projects per machine without mutating originals", () => {
  const projects: ProjectInfo[] = [
    { name: "Alpha", path: "/work/Alpha", isGit: true },
    { name: "Beta", path: "/work/Beta", isGit: false },
  ];

  let hidden: string[] = [];
  const kBeta = makeHiddenProjectKey("local", "/work/Beta");
  hidden = hideProjectKey(hidden, kBeta);
  hidden = hideProjectKey(hidden, kBeta); // idempotent
  assert.equal(hidden.length, 1);

  const localSplit = filterVisibleProjects(projects, "local", new Set(hidden));
  assert.deepEqual(localSplit.visible.map((p) => p.name), ["Alpha"]);
  assert.deepEqual(localSplit.hidden.map((p) => p.name), ["Beta"]);

  // Peer machine with same path is NOT affected by local hide
  const peerSplit = filterVisibleProjects(projects, "peer", new Set(hidden));
  assert.equal(peerSplit.visible.length, 2);
  assert.equal(peerSplit.hidden.length, 0);

  hidden = unhideProjectKey(hidden, kBeta);
  assert.equal(hidden.length, 0);
});
