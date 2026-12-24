import assert from "node:assert/strict";
import test from "node:test";
import {
  addDraftTab,
  bindSessionToActiveTab,
  closeTabInState,
  insertSessionAtInTabs,
  moveTabBetweenPanes,
  openSessionInTabs,
  removeSessionFromTabs,
  reorderTabInState,
  syncTabTitlesFromSessions,
  updateActiveTabTarget,
} from "../src/lib/paneTabs.ts";

test("openSessionInTabs deduplicates existing sessions and reuses empty draft tabs", () => {
  let st = addDraftTab({ tabs: [], activeTabId: null }, "local", "/proj/a");
  assert.equal(st.tabs.length, 1);
  assert.equal(st.tabs[0].sessionId, null);

  // Opening a session replaces the empty draft cleanly
  st = openSessionInTabs(st, {
    machine: "local",
    directory: "/proj/a",
    sessionId: "ses_1",
    title: "Auth refactor",
  });
  assert.equal(st.tabs.length, 1);
  assert.equal(st.tabs[0].sessionId, "ses_1");
  assert.equal(st.tabs[0].title, "Auth refactor");

  // Opening a second session appends a new tab
  st = openSessionInTabs(st, {
    machine: "peer",
    directory: "C:/Projects/MyApp",
    sessionId: "ses_2",
    title: "MyApp audit",
  });
  assert.equal(st.tabs.length, 2);
  assert.equal(st.activeTabId, st.tabs[1].id);

  // Re-opening ses_1 focuses existing tab instead of duplicating
  st = openSessionInTabs(st, {
    machine: "local",
    directory: "/proj/a",
    sessionId: "ses_1",
  });
  assert.equal(st.tabs.length, 2);
  assert.equal(st.activeTabId, st.tabs[0].id);
});

test("closeTabInState, bindSessionToActiveTab, removeSessionFromTabs, and title sync behave predictably", () => {
  let st = openSessionInTabs({ tabs: [], activeTabId: null }, {
    machine: "local",
    directory: "/proj/a",
    sessionId: "ses_1",
    title: "First",
  });
  st = addDraftTab(st, "local", "/proj/a", "New chat");
  assert.equal(st.tabs.length, 2);

  st = bindSessionToActiveTab(st, {
    machine: "local",
    directory: "/proj/a",
    sessionId: "ses_2",
    title: "Second",
  });
  assert.equal(st.tabs[1].sessionId, "ses_2");

  const synced = syncTabTitlesFromSessions(st.tabs, {
    "local:/proj/a": [
      { id: "ses_1", title: "Renamed First" },
      { id: "ses_2", title: "Second" },
    ],
  });
  assert.equal(synced[0].title, "Renamed First");

  st = removeSessionFromTabs({ ...st, tabs: synced }, "local", "ses_2");
  assert.equal(st.tabs.length, 1);
  assert.equal(st.activeTabId, st.tabs[0].id);

  st = closeTabInState(st, st.tabs[0].id);
  assert.equal(st.tabs.length, 0);
  assert.equal(st.activeTabId, null);
});

test("drag-and-drop helpers reorder tabs, insert at drop index, and move tabs across panes", () => {
  let left = openSessionInTabs({ tabs: [], activeTabId: null }, {
    machine: "local",
    directory: "/proj/a",
    sessionId: "ses_1",
    title: "One",
  });
  left = openSessionInTabs(left, {
    machine: "local",
    directory: "/proj/a",
    sessionId: "ses_2",
    title: "Two",
  });
  left = openSessionInTabs(left, {
    machine: "local",
    directory: "/proj/a",
    sessionId: "ses_3",
    title: "Three",
  });

  // Reorder tab 0 ("One") to end (index 3)
  left = reorderTabInState(left, left.tabs[0].id, 3);
  assert.deepEqual(
    left.tabs.map((t) => t.sessionId),
    ["ses_2", "ses_3", "ses_1"]
  );

  // Drop sidebar session at index 1
  left = insertSessionAtInTabs(
    left,
    { machine: "peer", directory: "C:/Projects/MyApp", sessionId: "ses_4", title: "Four" },
    1
  );
  assert.deepEqual(
    left.tabs.map((t) => t.sessionId),
    ["ses_2", "ses_4", "ses_3", "ses_1"]
  );
  assert.equal(left.activeTabId, left.tabs[1].id);

  // Move tab "ses_4" from left pane into right pane
  const rightInit = openSessionInTabs({ tabs: [], activeTabId: null }, {
    machine: "local",
    directory: "/proj/b",
    sessionId: "ses_9",
    title: "Nine",
  });
  const moved = moveTabBetweenPanes(left, rightInit, left.tabs[1].id, 0);
  assert.deepEqual(
    moved.source.tabs.map((t) => t.sessionId),
    ["ses_2", "ses_3", "ses_1"]
  );
  assert.deepEqual(
    moved.target.tabs.map((t) => t.sessionId),
    ["ses_4", "ses_9"]
  );
  assert.equal(moved.target.activeTabId, moved.target.tabs[0].id);

  // Switching device/folder on an empty draft updates the active tab in place
  const draft = addDraftTab({ tabs: [], activeTabId: null }, "local", "/home/user/Projects/MyProject", "MyProject");
  const switched = updateActiveTabTarget(draft, {
    machine: "peer",
    directory: "C:/Projects",
    title: "General Chat",
  });
  assert.equal(switched.tabs.length, 1);
  assert.equal(switched.tabs[0].machine, "peer");
  assert.equal(switched.tabs[0].directory, "C:/Projects");
  assert.equal(switched.tabs[0].sessionId, null);
  assert.equal(switched.tabs[0].title, "General Chat");
});
