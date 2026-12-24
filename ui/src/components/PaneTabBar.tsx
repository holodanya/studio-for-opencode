import React, { useEffect, useRef, useState } from "react";
import { Plus, X, MessageSquare } from "lucide-react";
import {
  DragChatPayload,
  hasChatDragData,
  PaneChatTab,
  readDragPayload,
  setActiveDragPayload,
  writeDragPayload,
} from "../lib/paneTabs";
import { SessionStatus } from "../lib/types";

interface PaneTabBarProps {
  paneId: "primary" | "secondary";
  tabs: PaneChatTab[];
  activeTabId: string | null;
  accent?: "blue" | "violet";
  focused?: boolean;
  localMachineName: string;
  peerMachineName: string;
  localIsMac: boolean;
  peerIsMac: boolean;
  sessionStatuses: Record<string, SessionStatus>;
  onSelectTab: (tabId: string) => void;
  onNewTab: () => void;
  onCloseTab: (tabId: string) => void;
  onDropChat: (payload: DragChatPayload, insertIndex?: number) => void;
}

function basename(p: string): string {
  const clean = p.replace(/[\\/]+$/, "");
  const idx = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

export const PaneTabBar: React.FC<PaneTabBarProps> = ({
  paneId,
  tabs,
  activeTabId,
  accent = "blue",
  focused = true,
  localMachineName,
  peerMachineName,
  localIsMac,
  peerIsMac,
  sessionStatuses,
  onSelectTab,
  onNewTab,
  onCloseTab,
  onDropChat,
}) => {
  const activeElRef = useRef<HTMLDivElement>(null);
  const [barDragOver, setBarDragOver] = useState(false);
  const [dropIndicatorIdx, setDropIndicatorIdx] = useState<number | null>(null);
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);

  useEffect(() => {
    activeElRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
      inline: "nearest",
    });
  }, [activeTabId]);

  const activeBorder = focused
    ? "bg-accent/10 border-accent/25 text-accent-pale"
    : "bg-white/[0.04] border-transparent text-ink-2";

  const busyDotColor = "bg-accent";
  const indicatorBarColor = "bg-accent";

  const clearDragVisuals = () => {
    setBarDragOver(false);
    setDropIndicatorIdx(null);
  };

  return (
    <div
      onDragOver={(e) => {
        if (!hasChatDragData(e.dataTransfer)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setBarDragOver(true);
        if (dropIndicatorIdx === null) {
          setDropIndicatorIdx(tabs.length);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          clearDragVisuals();
        }
      }}
      onDrop={(e) => {
        const payload = readDragPayload(e.dataTransfer);
        const targetIdx = dropIndicatorIdx ?? tabs.length;
        clearDragVisuals();
        setDraggingTabId(null);
        setActiveDragPayload(null);
        if (!payload) return;
        e.preventDefault();
        e.stopPropagation();
        onDropChat(payload, targetIdx);
      }}
      className={`app-drag h-9 shrink-0 border-b px-1.5 flex items-center gap-1 min-w-0 overflow-hidden select-none transition-colors ${
        barDragOver ? "bg-white/[0.06] border-line-strong" : "bg-canvas border-line"
      }`}
    >
      <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto no-scrollbar py-1">
        {tabs.map((tab, idx) => {
          const isActive = tab.id === activeTabId;
          const st = tab.sessionId ? sessionStatuses[tab.sessionId] : undefined;
          const isBusy = st?.type === "busy" || st?.type === "retry";
          const isMac = tab.machine === "local" ? localIsMac : peerIsMac;
          const machineLabel = tab.machine === "local" ? localMachineName : peerMachineName;
          const folderLabel = basename(tab.directory);
          const tooltip = `${tab.title}\n${machineLabel}${folderLabel ? ` · ${folderLabel}` : ""}\nDrag to reorder or move between panes`;
          const showLeftBar = barDragOver && dropIndicatorIdx === idx;
          const showRightBar =
            barDragOver && idx === tabs.length - 1 && dropIndicatorIdx === tabs.length;

          return (
            <div
              key={tab.id}
              ref={isActive ? activeElRef : undefined}
              draggable
              title={tooltip}
              onDragStart={(e) => {
                setDraggingTabId(tab.id);
                writeDragPayload(e.dataTransfer, {
                  kind: "pane-tab",
                  sourcePane: paneId,
                  tabId: tab.id,
                  machine: tab.machine,
                  directory: tab.directory,
                  sessionId: tab.sessionId,
                  title: tab.title,
                });
              }}
              onDragEnd={() => {
                setDraggingTabId(null);
                clearDragVisuals();
                setActiveDragPayload(null);
              }}
              onDragOver={(e) => {
                if (!hasChatDragData(e.dataTransfer)) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = "move";
                const rect = e.currentTarget.getBoundingClientRect();
                const after = e.clientX > rect.left + rect.width / 2;
                setBarDragOver(true);
                setDropIndicatorIdx(after ? idx + 1 : idx);
              }}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onCloseTab(tab.id);
                  return;
                }
                if (e.button === 0) {
                  const target = e.target as HTMLElement | null;
                  if (target?.closest("[data-tab-close]")) return;
                  if (tab.id !== activeTabId) {
                    onSelectTab(tab.id);
                  }
                }
              }}
              onClick={() => {
                if (tab.id !== activeTabId) {
                  onSelectTab(tab.id);
                }
              }}
              className={`relative group h-7 min-w-[76px] max-w-[190px] shrink-0 flex items-center gap-1.5 pl-2 pr-1 rounded-lg border text-[12px] transition-colors cursor-pointer active:cursor-grabbing ${
                draggingTabId === tab.id ? "opacity-45 scale-[0.97]" : ""
              } ${
                isActive
                  ? activeBorder
                  : "bg-transparent border-transparent text-ink-3 hover:text-ink-2 hover:bg-white/[0.04]"
              }`}
            >
              {showLeftBar && (
                <span
                  className={`pointer-events-none absolute -left-[3px] top-0.5 bottom-0.5 w-[2px] rounded-full ${indicatorBarColor}`}
                />
              )}
              {showRightBar && (
                <span
                  className={`pointer-events-none absolute -right-[3px] top-0.5 bottom-0.5 w-[2px] rounded-full ${indicatorBarColor}`}
                />
              )}

              {isBusy ? (
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 animate-pulse ${busyDotColor}`}
                />
              ) : tab.sessionId ? (
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    isMac ? "bg-ink-2" : "bg-ink-4"
                  }`}
                />
              ) : (
                <MessageSquare className="w-3 h-3 text-ink-3 shrink-0" />
              )}

              <span className="truncate flex-1 leading-none">{tab.title}</span>

              <button
                type="button"
                data-tab-close="true"
                title="Close tab"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }}
                className={`p-0.5 rounded hover:bg-white/10 text-ink-3 hover:text-zinc-100 transition-opacity cursor-pointer shrink-0 ${
                  isActive ? "opacity-75 hover:opacity-100" : "opacity-0 group-hover:opacity-100"
                }`}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}

        {barDragOver && tabs.length === 0 && (
          <div className="text-meta font-mono text-zinc-300 px-2">Drop chat here</div>
        )}
      </div>

      {/* Keep a native grab area even when the tab strip scrolls. */}
      <div aria-hidden="true" className="app-drag w-5 self-stretch shrink-0" />
      <button
        type="button"
        onClick={onNewTab}
        title="New chat tab in this pane"
        className="tb-icon !h-6 !w-6"
      >
        <Plus className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
