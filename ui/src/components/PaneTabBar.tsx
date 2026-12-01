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

  const activeBorder =
    accent === "violet"
      ? focused
        ? "bg-[#151826] border-violet-400/35 text-slate-100 shadow-[inset_0_-1.5px_0_0_rgba(167,139,250,0.85)]"
        : "bg-[#131621] border-[#252c3e] text-slate-200"
      : focused
        ? "bg-[#141926] border-[#5b8cff]/35 text-slate-100 shadow-[inset_0_-1.5px_0_0_rgba(91,140,255,0.9)]"
        : "bg-[#131621] border-[#252c3e] text-slate-200";

  const busyDotColor = accent === "violet" ? "bg-violet-400" : "bg-[#5b8cff]";
  const indicatorBarColor =
    accent === "violet"
      ? "bg-violet-400 shadow-[0_0_8px_rgba(167,139,250,0.9)]"
      : "bg-[#5b8cff] shadow-[0_0_8px_rgba(91,140,255,0.9)]";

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
      className={`h-[34px] shrink-0 border-b px-1.5 flex items-center gap-1 min-w-0 overflow-hidden select-none transition-colors ${
        barDragOver
          ? accent === "violet"
            ? "bg-violet-500/12 border-violet-400/50"
            : "bg-[#5b8cff]/12 border-[#5b8cff]/50"
          : "bg-[#0b0d13] border-[#181e2b]"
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
              className={`relative group h-[26px] min-w-[76px] max-w-[176px] shrink-0 flex items-center gap-1.5 pl-2 pr-1 rounded-lg border text-[11.5px] transition-all cursor-pointer active:cursor-grabbing ${
                draggingTabId === tab.id ? "opacity-45 scale-[0.97]" : ""
              } ${
                isActive
                  ? activeBorder
                  : "bg-transparent border-transparent text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]"
              }`}
            >
              {showLeftBar && (
                <span
                  className={`pointer-events-none absolute -left-[3px] top-0.5 bottom-0.5 w-[2.5px] rounded-full ${indicatorBarColor}`}
                />
              )}
              {showRightBar && (
                <span
                  className={`pointer-events-none absolute -right-[3px] top-0.5 bottom-0.5 w-[2.5px] rounded-full ${indicatorBarColor}`}
                />
              )}

              {isBusy ? (
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 animate-pulse ${busyDotColor}`}
                />
              ) : tab.sessionId ? (
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    isMac ? "bg-emerald-400/70" : "bg-sky-400/75"
                  }`}
                />
              ) : (
                <MessageSquare className="w-3 h-3 text-slate-500 shrink-0" />
              )}

              <span className="truncate flex-1 font-medium leading-none">{tab.title}</span>

              <button
                type="button"
                data-tab-close="true"
                title="Close tab"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }}
                className={`p-0.5 rounded hover:bg-white/10 text-slate-500 hover:text-slate-100 transition-opacity cursor-pointer shrink-0 ${
                  isActive ? "opacity-75 hover:opacity-100" : "opacity-0 group-hover:opacity-100"
                }`}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}

        {barDragOver && tabs.length === 0 && (
          <div className="text-[11px] font-mono text-slate-300 px-2">Drop chat here</div>
        )}
      </div>

      <button
        type="button"
        onClick={onNewTab}
        title="New chat tab in this pane"
        className="w-[24px] h-[24px] shrink-0 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.07] transition-colors cursor-pointer"
      >
        <Plus className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
