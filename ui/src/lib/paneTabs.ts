import type { MachineTarget, OcSession } from "./types";

export interface PaneChatTab {
  id: string;
  machine: MachineTarget;
  directory: string;
  sessionId: string | null;
  title: string;
}

export interface PaneTabsState {
  tabs: PaneChatTab[];
  activeTabId: string | null;
}

export const CHAT_DRAG_MIME = "application/x-opencode-chat";

export type DragChatPayload =
  | {
      kind: "sidebar-session";
      machine: MachineTarget;
      directory: string;
      sessionId: string;
      title: string;
    }
  | {
      kind: "pane-tab";
      sourcePane: "primary" | "secondary";
      tabId: string;
      machine: MachineTarget;
      directory: string;
      sessionId: string | null;
      title: string;
    };

let currentDragPayload: DragChatPayload | null = null;

export function setActiveDragPayload(payload: DragChatPayload | null): void {
  currentDragPayload = payload;
}

export function getActiveDragPayload(): DragChatPayload | null {
  return currentDragPayload;
}

export function writeDragPayload(
  dt: DataTransfer,
  payload: DragChatPayload
): void {
  currentDragPayload = payload;
  try {
    dt.effectAllowed = payload.kind === "pane-tab" ? "move" : "copyMove";
    dt.setData(CHAT_DRAG_MIME, JSON.stringify(payload));
    dt.setData("text/plain", payload.title || "Chat");
  } catch {
    // fallback uses currentDragPayload
  }
}

export function readDragPayload(dt: DataTransfer | null): DragChatPayload | null {
  if (dt) {
    try {
      const raw = dt.getData(CHAT_DRAG_MIME);
      if (raw) {
        const parsed = JSON.parse(raw) as DragChatPayload;
        if (parsed && (parsed.kind === "sidebar-session" || parsed.kind === "pane-tab")) {
          return parsed;
        }
      }
    } catch {
      // fall back to in-memory payload
    }
  }
  return currentDragPayload;
}

export function hasChatDragData(dt: DataTransfer | null): boolean {
  if (currentDragPayload) return true;
  if (!dt) return false;
  return Array.from(dt.types || []).includes(CHAT_DRAG_MIME);
}

export function makeTabId(prefix = "tab"): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function openSessionInTabs(
  state: PaneTabsState,
  target: {
    machine: MachineTarget;
    directory: string;
    sessionId: string | null;
    title?: string;
  }
): PaneTabsState {
  const cleanTitle = (target.title || "").trim() || "New chat";

  // 1. If this concrete session is already open in a tab, activate & refresh it
  if (target.sessionId) {
    const existing = state.tabs.find(
      (t) => t.machine === target.machine && t.sessionId === target.sessionId
    );
    if (existing) {
      const updated = state.tabs.map((t) =>
        t.id === existing.id
          ? {
              ...t,
              directory: target.directory || t.directory,
              title: target.title?.trim() ? target.title.trim() : t.title,
            }
          : t
      );
      return { tabs: updated, activeTabId: existing.id };
    }
  }

  // 2. If active tab is an empty draft (no sessionId yet), reuse it cleanly
  const activeTab = state.tabs.find((t) => t.id === state.activeTabId);
  if (activeTab && activeTab.sessionId === null && target.sessionId !== null) {
    const updated = state.tabs.map((t) =>
      t.id === activeTab.id
        ? {
            ...t,
            machine: target.machine,
            directory: target.directory,
            sessionId: target.sessionId,
            title: cleanTitle,
          }
        : t
    );
    return { tabs: updated, activeTabId: activeTab.id };
  }

  // 3. Otherwise append a new tab and activate it (cap at 14 tabs to stay tidy)
  const newTab: PaneChatTab = {
    id: makeTabId("tab"),
    machine: target.machine,
    directory: target.directory,
    sessionId: target.sessionId,
    title: cleanTitle,
  };
  const nextTabs = [...state.tabs, newTab].slice(-14);
  return { tabs: nextTabs, activeTabId: newTab.id };
}

export function addDraftTab(
  state: PaneTabsState,
  machine: MachineTarget,
  directory: string,
  title = "New chat"
): PaneTabsState {
  // If the currently active tab is already an empty draft in the exact same directory, keep it
  const active = state.tabs.find((t) => t.id === state.activeTabId);
  if (
    active &&
    active.sessionId === null &&
    active.machine === machine &&
    active.directory === directory
  ) {
    return state;
  }

  const newTab: PaneChatTab = {
    id: makeTabId("draft"),
    machine,
    directory,
    sessionId: null,
    title,
  };
  return {
    tabs: [...state.tabs, newTab].slice(-14),
    activeTabId: newTab.id,
  };
}

export function closeTabInState(
  state: PaneTabsState,
  tabId: string
): PaneTabsState {
  const idx = state.tabs.findIndex((t) => t.id === tabId);
  if (idx === -1) return state;

  const remaining = state.tabs.filter((t) => t.id !== tabId);
  if (remaining.length === 0) {
    return { tabs: [], activeTabId: null };
  }

  if (state.activeTabId !== tabId) {
    return { tabs: remaining, activeTabId: state.activeTabId };
  }

  const nextIdx = Math.min(idx, remaining.length - 1);
  return { tabs: remaining, activeTabId: remaining[nextIdx].id };
}

export function bindSessionToActiveTab(
  state: PaneTabsState,
  session: {
    machine: MachineTarget;
    directory: string;
    sessionId: string;
    title?: string;
  }
): PaneTabsState {
  const active = state.tabs.find((t) => t.id === state.activeTabId);
  if (!active) {
    return openSessionInTabs(state, session);
  }
  const nextTitle = (session.title || "").trim() || active.title || "Chat";
  return {
    tabs: state.tabs.map((t) =>
      t.id === active.id
        ? {
            ...t,
            machine: session.machine,
            directory: session.directory,
            sessionId: session.sessionId,
            title: nextTitle,
          }
        : t
    ),
    activeTabId: active.id,
  };
}

export function updateActiveTabTarget(
  state: PaneTabsState,
  target: {
    machine: MachineTarget;
    directory: string;
    title: string;
  }
): PaneTabsState {
  const active = state.tabs.find((t) => t.id === state.activeTabId);
  if (!active) {
    return addDraftTab(state, target.machine, target.directory, target.title);
  }
  return {
    tabs: state.tabs.map((t) =>
      t.id === active.id
        ? {
            ...t,
            machine: target.machine,
            directory: target.directory,
            sessionId: null,
            title: target.title || "New chat",
          }
        : t
    ),
    activeTabId: active.id,
  };
}

export function removeSessionFromTabs(
  state: PaneTabsState,
  machine: MachineTarget,
  sessionId: string
): PaneTabsState {
  const match = state.tabs.find(
    (t) => t.machine === machine && t.sessionId === sessionId
  );
  if (!match) return state;
  return closeTabInState(state, match.id);
}

export function syncTabTitlesFromSessions(
  tabs: PaneChatTab[],
  sessionsByKey: Record<string, OcSession[]>
): PaneChatTab[] {
  let changed = false;
  const next = tabs.map((tab) => {
    if (!tab.sessionId) return tab;
    const key = `${tab.machine}:${tab.directory}`;
    const list = sessionsByKey[key];
    if (!list) return tab;
    const found = list.find((s) => s.id === tab.sessionId);
    const liveTitle = found?.title?.trim();
    if (liveTitle && liveTitle !== tab.title) {
      changed = true;
      return { ...tab, title: liveTitle };
    }
    return tab;
  });
  return changed ? next : tabs;
}

export function reorderTabInState(
  state: PaneTabsState,
  tabId: string,
  targetIndex: number
): PaneTabsState {
  const fromIdx = state.tabs.findIndex((t) => t.id === tabId);
  if (fromIdx === -1) return state;
  const clamped = Math.max(0, Math.min(state.tabs.length, targetIndex));
  const next = [...state.tabs];
  const [moved] = next.splice(fromIdx, 1);
  const adjusted = fromIdx < clamped ? clamped - 1 : clamped;
  next.splice(Math.max(0, Math.min(next.length, adjusted)), 0, moved);
  return { tabs: next, activeTabId: state.activeTabId };
}

export function insertSessionAtInTabs(
  state: PaneTabsState,
  target: {
    machine: MachineTarget;
    directory: string;
    sessionId: string | null;
    title?: string;
  },
  insertIndex?: number
): PaneTabsState {
  const cleanTitle = (target.title || "").trim() || "New chat";
  const clampedIdx =
    insertIndex === undefined
      ? state.tabs.length
      : Math.max(0, Math.min(state.tabs.length, insertIndex));

  // If this session already exists in this pane, move it to the drop spot & activate it
  if (target.sessionId) {
    const existing = state.tabs.find(
      (t) => t.machine === target.machine && t.sessionId === target.sessionId
    );
    if (existing) {
      const reordered = reorderTabInState(state, existing.id, clampedIdx);
      return {
        tabs: reordered.tabs.map((t) =>
          t.id === existing.id
            ? { ...t, directory: target.directory || t.directory, title: target.title?.trim() || t.title }
            : t
        ),
        activeTabId: existing.id,
      };
    }
  }

  const newTab: PaneChatTab = {
    id: makeTabId("tab"),
    machine: target.machine,
    directory: target.directory,
    sessionId: target.sessionId,
    title: cleanTitle,
  };
  const next = [...state.tabs];
  next.splice(clampedIdx, 0, newTab);
  return {
    tabs: next.slice(-14),
    activeTabId: newTab.id,
  };
}

export function moveTabBetweenPanes(
  sourceState: PaneTabsState,
  targetState: PaneTabsState,
  tabId: string,
  insertIndex?: number
): { source: PaneTabsState; target: PaneTabsState; movedTab: PaneChatTab | null } {
  const moving = sourceState.tabs.find((t) => t.id === tabId);
  if (!moving) {
    return { source: sourceState, target: targetState, movedTab: null };
  }

  const nextSource = closeTabInState(sourceState, tabId);
  const nextTarget = insertSessionAtInTabs(
    targetState,
    {
      machine: moving.machine,
      directory: moving.directory,
      sessionId: moving.sessionId,
      title: moving.title,
    },
    insertIndex
  );
  const activeMoved =
    nextTarget.tabs.find((t) => t.id === nextTarget.activeTabId) || moving;

  return { source: nextSource, target: nextTarget, movedTab: activeMoved };
}
