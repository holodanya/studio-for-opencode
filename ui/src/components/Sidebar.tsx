import React, { useMemo, useState } from "react";
import {
  Plus,
  Folder,
  FolderOpen,
  FolderPlus,
  SquarePen,
  Monitor,
  Laptop,
  Settings,
  PanelLeftClose,
  Trash2,
  GitFork,
  Loader2,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  Sliders,
  Columns2,
  Palette,
  Search,
  EyeOff,
  Eye,
  BookText,
} from "lucide-react";
import { filterVisibleProjects } from "../lib/hiddenProjects";
import { formatShortcut } from "../lib/shortcuts";
import {
  MachineTarget,
  OcSession,
  PeerStatus,
  ProjectInfo,
  SessionStatus,
  StudioHealth,
} from "../lib/types";
import { setActiveDragPayload, writeDragPayload } from "../lib/paneTabs";

export function machineDirKey(machine: MachineTarget, dir: string): string {
  return `${machine}:${dir}`;
}

interface SidebarProps {
  localMachineName: string;
  localPlatform: string;
  localProjectsRoot: string;
  localProjects: ProjectInfo[];
  peerStatus: PeerStatus | null;
  peerProjectsRoot: string;
  peerProjects: ProjectInfo[];
  onRefreshPeer: () => void;
  activeMachine: MachineTarget;
  activeDirectory: string;
  activeProject: ProjectInfo | null;
  sessionsByKey: Record<string, OcSession[]>;
  activeSessionId: string | null;
  secondarySessionId?: string | null;
  sessionStatuses: Record<string, SessionStatus>;
  expandedKeys: Record<string, boolean>;
  onToggleExpand: (machine: MachineTarget, dir: string) => void;
  onSelectProject: (machine: MachineTarget, proj: ProjectInfo) => void;
  onSelectSession: (machine: MachineTarget, dir: string, sessionId: string) => void;
  onOpenInSplit?: (machine: MachineTarget, dir: string, sessionId: string) => void;
  onCreateChatInDir: (machine: MachineTarget, dir: string) => void;
  onCreateGeneralChat: () => void;
  onOpenCreateProject: (machine: MachineTarget) => void;
  onPickProjectsFolder?: () => Promise<void>;
  onDeleteSession: (machine: MachineTarget, dir: string, id: string) => void;
  onForkSession: (machine: MachineTarget, dir: string, id: string) => void;
  sseConnected: boolean;
  health: StudioHealth | null;
  onOpenSettings: (tab?: "appearance" | "providers" | "mcp" | "telemetry" | "connection") => void;
  onCollapse: () => void;
  hiddenProjectKeys?: ReadonlySet<string>;
  onHideProject?: (machine: MachineTarget, proj: ProjectInfo) => void;
  onUnhideProject?: (machine: MachineTarget, proj: ProjectInfo) => void;
  onOpenCommandPalette?: () => void;
  onOpenPromptLibrary?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  localMachineName,
  localPlatform,
  localProjectsRoot,
  localProjects,
  peerStatus,
  peerProjectsRoot,
  peerProjects,
  onRefreshPeer,
  activeMachine,
  activeDirectory,
  activeProject,
  sessionsByKey,
  activeSessionId,
  secondarySessionId,
  sessionStatuses,
  expandedKeys,
  onToggleExpand,
  onSelectProject,
  onSelectSession,
  onOpenInSplit,
  onCreateChatInDir,
  onCreateGeneralChat,
  onOpenCreateProject,
  onPickProjectsFolder,
  onDeleteSession,
  onForkSession,
  sseConnected,
  health,
  onOpenSettings,
  onCollapse,
  hiddenProjectKeys,
  onHideProject,
  onUnhideProject,
  onOpenCommandPalette,
  onOpenPromptLibrary,
}) => {
  const [remoteExpanded, setRemoteExpanded] = useState(true);
  const [showHiddenLocal, setShowHiddenLocal] = useState(false);
  const [showHiddenPeer, setShowHiddenPeer] = useState(false);

  const emptyHiddenSet = useMemo(() => new Set<string>(), []);
  const effectiveHidden = hiddenProjectKeys || emptyHiddenSet;

  const { visible: visibleLocalProjects, hidden: hiddenLocalProjects } = useMemo(
    () => filterVisibleProjects(localProjects, "local", effectiveHidden),
    [localProjects, effectiveHidden]
  );
  const { visible: visiblePeerProjects, hidden: hiddenPeerProjects } = useMemo(
    () => filterVisibleProjects(peerProjects, "peer", effectiveHidden),
    [peerProjects, effectiveHidden]
  );

  const isMacDesktop =
    typeof window !== "undefined" &&
    window.studioDesktop?.isDesktop &&
    window.studioDesktop.platform === "darwin";

  // Unified General Chats from BOTH local machine and online peer machine (sorted newest first)
  const generalChats = useMemo(() => {
    const combined: Array<{ machine: MachineTarget; dir: string; sess: OcSession }> = [];
    if (localProjectsRoot) {
      const localList = (sessionsByKey[machineDirKey("local", localProjectsRoot)] || []).filter(
        (s) => !s.parentID
      );
      for (const s of localList) {
        combined.push({ machine: "local", dir: localProjectsRoot, sess: s });
      }
    }
    if (peerStatus?.online && peerProjectsRoot) {
      const peerList = (sessionsByKey[machineDirKey("peer", peerProjectsRoot)] || []).filter(
        (s) => !s.parentID
      );
      for (const s of peerList) {
        combined.push({ machine: "peer", dir: peerProjectsRoot, sess: s });
      }
    }
    combined.sort((a, b) => (b.sess.time?.updated || 0) - (a.sess.time?.updated || 0));
    return combined;
  }, [sessionsByKey, localProjectsRoot, peerStatus?.online, peerProjectsRoot]);

  const renderSessionRow = (
    machine: MachineTarget,
    dir: string,
    sess: OcSession,
    indented: boolean,
    showMachineTag = false
  ) => {
    const isActive =
      sess.id === activeSessionId &&
      activeMachine === machine &&
      activeDirectory === dir;
    const isSecondary = Boolean(secondarySessionId && sess.id === secondarySessionId);
    const st = sessionStatuses[sess.id];
    const isBusy = st?.type === "busy" || st?.type === "retry";
    const isPeer = machine === "peer";

    return (
      <div
        key={`${machine}:${sess.id}`}
        draggable
        onDragStart={(e) => {
          writeDragPayload(e.dataTransfer, {
            kind: "sidebar-session",
            machine,
            directory: dir,
            sessionId: sess.id,
            title: sess.title || "Unnamed Session",
          });
        }}
        onDragEnd={() => setActiveDragPayload(null)}
        onClick={() => onSelectSession(machine, dir, sess.id)}
        title="Click to open · Drag onto any tab bar or pane"
        className={`group flex items-center gap-2 py-1.5 pr-2 rounded-xl cursor-pointer active:cursor-grabbing transition-colors ${
          indented ? "pl-8" : "pl-2.5"
        } ${
          isActive
            ? "bg-[#1c2333] text-white"
            : isSecondary
              ? "bg-violet-500/12 text-violet-100"
              : "text-[#c8d0de] hover:bg-white/[0.04] hover:text-white"
        }`}
      >
        <span className="text-[12.5px] truncate flex-1 leading-snug">
          {sess.title || "Unnamed Session"}
        </span>

        {showMachineTag && isPeer && (
          <span
            title={`Remote chat on ${peerStatus?.name || "Remote"}`}
            className="text-[9.5px] font-mono px-1.5 py-0.2 rounded-full bg-sky-500/12 border border-sky-400/25 text-sky-300 shrink-0 group-hover:hidden"
          >
            {peerIsMac ? "Mac" : "PC"}
          </span>
        )}

        <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
          {onOpenInSplit && (
            <button
              type="button"
              title="Open in split view (right pane)"
              onClick={(e) => {
                e.stopPropagation();
                onOpenInSplit(machine, dir, sess.id);
              }}
              className="p-0.5 rounded hover:bg-violet-500/20 text-slate-400 hover:text-violet-300 cursor-pointer"
            >
              <Columns2 className="w-3 h-3" />
            </button>
          )}
          <button
            type="button"
            title="Fork chat"
            onClick={(e) => {
              e.stopPropagation();
              onForkSession(machine, dir, sess.id);
            }}
            className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
          >
            <GitFork className="w-3 h-3" />
          </button>
          <button
            type="button"
            title="Delete chat"
            onClick={(e) => {
              e.stopPropagation();
              onDeleteSession(machine, dir, sess.id);
            }}
            className="p-0.5 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0 group-hover:hidden">
          {isBusy ? (
            <Loader2 className="w-3 h-3 text-[#5b8cff] animate-spin" />
          ) : (
            <>
              {isActive && (
                <span
                  title="Open in left pane"
                  className="w-2 h-2 rounded-full bg-[#4b83ff] shadow-[0_0_6px_rgba(75,131,255,0.8)]"
                />
              )}
              {isSecondary && (
                <span
                  title="Open in right split pane"
                  className="w-2 h-2 rounded-full bg-violet-400 shadow-[0_0_6px_rgba(167,139,250,0.8)]"
                />
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  const renderProjectItem = (machine: MachineTarget, proj: ProjectInfo) => {
    const key = machineDirKey(machine, proj.path);
    const isExpanded = Boolean(expandedKeys[key]);
    const isSelectedProject =
      activeMachine === machine && activeProject?.path === proj.path;
    const projSessions = (sessionsByKey[key] || [])
      .filter((s) => !s.parentID)
      .sort((a, b) => (b.time?.updated || 0) - (a.time?.updated || 0));

    return (
      <div key={key} className="space-y-0.5">
        <div
          onClick={() => {
            if (isExpanded) {
              onToggleExpand(machine, proj.path);
            } else {
              onSelectProject(machine, proj);
              onToggleExpand(machine, proj.path);
            }
          }}
          className={`group flex items-center gap-1.5 px-2 py-1.5 rounded-xl cursor-pointer transition-colors ${
            isSelectedProject
              ? "bg-[#181e2c] text-white"
              : "text-[#d5dce8] hover:bg-white/[0.045] hover:text-white"
          }`}
          title={`${proj.name}\n${proj.path}`}
        >
          <button
            type="button"
            title={isExpanded ? "Collapse" : "Expand"}
            onClick={(e) => {
              e.stopPropagation();
              onToggleExpand(machine, proj.path);
            }}
            className="text-slate-500 hover:text-slate-200 cursor-pointer shrink-0 p-0.5"
          >
            {isExpanded ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
            )}
          </button>

          {isExpanded ? (
            <FolderOpen className="w-4 h-4 text-[#6f9bff] shrink-0" />
          ) : (
            <Folder
              className={`w-4 h-4 shrink-0 ${
                isSelectedProject ? "text-[#6f9bff]" : "text-slate-400"
              }`}
            />
          )}

          <span className="text-[13px] font-medium truncate flex-1 pl-0.5">{proj.name}</span>

          <div className="flex items-center gap-1.5 group-hover:hidden shrink-0">
            {projSessions.length > 0 && (
              <span className="text-[10.5px] font-mono text-slate-500">
                {projSessions.length}
              </span>
            )}
            {isSelectedProject && <span className="w-1.5 h-1.5 rounded-full bg-[#5b8cff]" />}
          </div>

          <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              title={`New chat in ${proj.name}`}
              onClick={(e) => {
                e.stopPropagation();
                onSelectProject(machine, proj);
                if (!isExpanded) onToggleExpand(machine, proj.path);
                onCreateChatInDir(machine, proj.path);
              }}
              className="p-1 rounded-md hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            {onHideProject && (
              <button
                type="button"
                title={`Hide "${proj.name}" from sidebar (files stay on disk)`}
                onClick={(e) => {
                  e.stopPropagation();
                  onHideProject(machine, proj);
                }}
                className="p-1 rounded-md hover:bg-white/10 text-slate-500 hover:text-amber-300 cursor-pointer"
              >
                <EyeOff className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {isExpanded && (
          <div className="space-y-0.5">
            {projSessions.length === 0 ? (
              <button
                type="button"
                onClick={() => {
                  onSelectProject(machine, proj);
                  onCreateChatInDir(machine, proj.path);
                }}
                className="w-full text-left pl-8 pr-2 py-1 text-[11.5px] text-slate-500 hover:text-slate-300 cursor-pointer"
              >
                + Start first chat...
              </button>
            ) : (
              projSessions.slice(0, 12).map((s) => renderSessionRow(machine, proj.path, s, true))
            )}
          </div>
        )}
      </div>
    );
  };

  const peerIsMac = peerStatus?.platform === "darwin" || /mac/i.test(peerStatus?.name || "");
  const localIsMac = localPlatform === "darwin";

  return (
    <aside className="w-[236px] xl:w-[258px] max-w-[30vw] min-w-0 shrink-0 h-full bg-[#111319] border-r border-[#1f2431] flex flex-col select-none overflow-hidden">
      {/* Top toolbar aligned with macOS traffic lights */}
      <div
        className={`h-11 px-3 flex items-center justify-end gap-1.5 app-drag ${
          isMacDesktop ? "pl-[78px]" : ""
        }`}
      >
        <button
          type="button"
          onClick={onCollapse}
          title={`Collapse sidebar (${formatShortcut("mod+B")})`}
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer app-no-drag"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onCreateGeneralChat}
          title={`New Quick Chat (${formatShortcut("mod+N")})`}
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer app-no-drag"
        >
          <SquarePen className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => onOpenSettings("connection")}
          title={`This device: ${localMachineName} · Remote: ${peerStatus?.name || "None"} (${peerStatus?.online ? "Online" : "Offline"})`}
          className="p-1.5 rounded-lg text-[#5b8cff] hover:bg-[#5b8cff]/15 cursor-pointer app-no-drag relative"
        >
          {localIsMac ? <Laptop className="w-4 h-4" /> : <Monitor className="w-4 h-4" />}
          <span
            className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${
              sseConnected && health?.engine.healthy ? "bg-emerald-400" : "bg-amber-400"
            }`}
          />
        </button>
      </div>

      {/* Brand title row */}
      <div className="px-4 pb-2.5 flex items-center gap-2.5">
        <div className="w-6 h-6 rounded-lg bg-[#1a2030] border border-[#2c3750] flex items-center justify-center shrink-0">
          <span className="font-mono text-[11px] font-bold text-[#7aa2ff]">&gt;_</span>
        </div>
        <span className="text-[15px] font-semibold tracking-tight text-slate-100">
          OpenCode
        </span>
        <span className="text-[10.5px] font-mono px-2 py-0.5 rounded-full bg-[#181e2c] text-[#7aa2ff] border border-[#26314a]">
          Studio
        </span>
      </div>

      {/* Quick Command Palette + Prompt Library bar */}
      {(onOpenCommandPalette || onOpenPromptLibrary) && (
        <div className="px-2.5 pb-2.5 flex items-center gap-1.5">
          {onOpenCommandPalette && (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              title={`Command Palette (${formatShortcut("mod+K")})`}
              className="flex-1 min-w-0 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-[#151923] hover:bg-[#1a2030] border border-[#232a3a] text-[12px] text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5 truncate">
                <Search className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span className="truncate">Quick jump…</span>
              </span>
              <kbd className="px-1.5 py-0.2 rounded bg-[#0f131c] border border-[#283146] font-mono text-[10px] text-slate-400 shrink-0">
                {formatShortcut("mod+K")}
              </kbd>
            </button>
          )}
          {onOpenPromptLibrary && (
            <button
              type="button"
              onClick={onOpenPromptLibrary}
              title="Prompt Library (/templates)"
              className="p-1.5 rounded-xl bg-[#151923] hover:bg-[#1a2030] border border-[#232a3a] text-violet-300/85 hover:text-violet-200 transition-colors cursor-pointer shrink-0"
            >
              <BookText className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Scrollable sections */}
      <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-5">
        {/* Section 1: Local Projects on THIS device */}
        <section className="space-y-1">
          <div className="px-2 flex items-center justify-between text-[11.5px] font-medium text-slate-500">
            <span className="truncate">Projects · {localMachineName}</span>
            <div className="flex items-center gap-1.5 shrink-0">
              {onPickProjectsFolder && (
                <button
                  type="button"
                  onClick={() => void onPickProjectsFolder()}
                  title={`Change projects folder (${localProjectsRoot})`}
                  className="p-0.5 rounded hover:bg-white/[0.08] text-slate-500 hover:text-slate-200 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>
              )}
              <span className="font-mono text-[10px] text-slate-600">
                {visibleLocalProjects.length}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenCreateProject("local")}
            className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-[13px] text-slate-300 hover:text-white hover:bg-white/[0.045] cursor-pointer transition-colors"
          >
            <Plus className="w-4 h-4 text-slate-400" />
            <span>New Project</span>
          </button>

          <div className="space-y-0.5">
            {visibleLocalProjects.map((proj) => renderProjectItem("local", proj))}
          </div>

          {hiddenLocalProjects.length > 0 && onUnhideProject && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowHiddenLocal((v) => !v)}
                className="w-full flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] text-slate-500 hover:text-slate-300 hover:bg-white/[0.03] cursor-pointer"
              >
                {showHiddenLocal ? (
                  <ChevronDown className="w-3 h-3 shrink-0" />
                ) : (
                  <ChevronRight className="w-3 h-3 shrink-0" />
                )}
                <EyeOff className="w-3 h-3 shrink-0" />
                <span>Hidden ({hiddenLocalProjects.length})</span>
              </button>
              {showHiddenLocal && (
                <div className="mt-0.5 space-y-0.5 pl-2">
                  {hiddenLocalProjects.map((proj) => (
                    <div
                      key={proj.path}
                      className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg text-[12px] text-slate-500 hover:bg-white/[0.03]"
                    >
                      <span className="truncate">{proj.name}</span>
                      <button
                        type="button"
                        title={`Show "${proj.name}" in sidebar`}
                        onClick={() => onUnhideProject("local", proj)}
                        className="p-1 rounded-md text-slate-400 hover:text-emerald-300 hover:bg-white/[0.08] cursor-pointer shrink-0"
                      >
                        <Eye className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Section 2: General Chats on local machine */}
        <section className="space-y-1">
          <div className="px-2 text-[11.5px] font-medium text-slate-500">Chats</div>
          <button
            type="button"
            onClick={onCreateGeneralChat}
            className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-[13px] transition-colors cursor-pointer ${
              activeMachine === "local" && !activeProject && !activeSessionId
                ? "bg-[#181e2c] text-white"
                : "text-slate-300 hover:text-white hover:bg-white/[0.045]"
            }`}
          >
            <SquarePen className="w-4 h-4 text-slate-400" />
            <span>New Chat</span>
          </button>

          <div className="space-y-0.5">
            {generalChats.length === 0 ? (
              <div className="px-2.5 py-1 text-[11.5px] text-slate-600">
                Quick chats appear here
              </div>
            ) : (
              generalChats
                .slice(0, 20)
                .map((item) =>
                  renderSessionRow(item.machine, item.dir, item.sess, false, true)
                )
            )}
          </div>
        </section>

        {/* Section 3: Remote machine (REAL live bidirectional Tailscale federation!) */}
        {peerStatus?.configured && (
          <section className="space-y-1.5 pt-2 border-t border-[#1d2230]">
            <div className="px-2 flex items-center justify-between text-[11.5px] font-medium text-slate-500">
              <span>Remote machines</span>
              <span
                className={`font-mono text-[10px] ${
                  peerStatus.online ? "text-emerald-400/90" : "text-slate-500"
                }`}
              >
                {peerStatus.online ? `${peerProjects.length} projects` : "offline"}
              </span>
            </div>

            <div className="rounded-xl bg-[#161a24] border border-[#232a3a] px-2.5 py-2 flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => setRemoteExpanded((v) => !v)}
                className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
              >
                <div className="relative shrink-0">
                  {peerIsMac ? (
                    <Laptop className="w-4 h-4 text-slate-200" />
                  ) : (
                    <Monitor className="w-4 h-4 text-slate-200" />
                  )}
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-[#161a24] ${
                      peerStatus.online ? "bg-emerald-400" : "bg-slate-500"
                    }`}
                  />
                </div>
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-slate-100 truncate">
                    {peerStatus.name}
                  </div>
                </div>
              </button>

              <div className="flex items-center gap-0.5 shrink-0">
                {peerStatus.online && (
                  <button
                    type="button"
                    title={`Create project on ${peerStatus.name}`}
                    onClick={() => {
                      setRemoteExpanded(true);
                      onOpenCreateProject("peer");
                    }}
                    className="p-1 rounded-md hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  title={`Refresh ${peerStatus.name} connection`}
                  onClick={onRefreshPeer}
                  className="p-1 rounded-md hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setRemoteExpanded((v) => !v)}
                  className="p-1 rounded-md hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
                >
                  {remoteExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {remoteExpanded && (
              <div className="space-y-0.5 pl-0.5">
                {!peerStatus.online ? (
                  <div className="px-2.5 py-2 rounded-xl bg-[#12151d] border border-[#1e2432] text-[11.5px] text-slate-500 space-y-1.5">
                    <div>
                      {peerStatus.name} is not reachable right now. Open Studio for OpenCode on{" "}
                      {peerStatus.name} to work on its projects live.
                    </div>
                    <button
                      type="button"
                      onClick={onRefreshPeer}
                      className="text-[#7aa2ff] hover:underline text-[11.5px] cursor-pointer"
                    >
                      Retry connection
                    </button>
                  </div>
                ) : peerProjects.length === 0 ? (
                  <div className="px-2.5 py-1.5 text-[11.5px] text-slate-500">
                    No projects found on {peerStatus.name}.
                  </div>
                ) : (
                  <>
                    {visiblePeerProjects.map((proj) => renderProjectItem("peer", proj))}
                    {hiddenPeerProjects.length > 0 && onUnhideProject && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => setShowHiddenPeer((v) => !v)}
                          className="w-full flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] text-slate-500 hover:text-slate-300 hover:bg-white/[0.03] cursor-pointer"
                        >
                          {showHiddenPeer ? (
                            <ChevronDown className="w-3 h-3 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3 h-3 shrink-0" />
                          )}
                          <EyeOff className="w-3 h-3 shrink-0" />
                          <span>Hidden ({hiddenPeerProjects.length})</span>
                        </button>
                        {showHiddenPeer && (
                          <div className="mt-0.5 space-y-0.5 pl-2">
                            {hiddenPeerProjects.map((proj) => (
                              <div
                                key={proj.path}
                                className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg text-[12px] text-slate-500 hover:bg-white/[0.03]"
                              >
                                <span className="truncate">{proj.name}</span>
                                <button
                                  type="button"
                                  title={`Show "${proj.name}" in sidebar`}
                                  onClick={() => onUnhideProject("peer", proj)}
                                  className="p-1 rounded-md text-slate-400 hover:text-emerald-300 hover:bg-white/[0.08] cursor-pointer shrink-0"
                                >
                                  <Eye className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Bottom Settings, Themes & Providers footer */}
      <div className="px-2.5 py-2 border-t border-[#1d2230] bg-[#0e1016] flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onOpenSettings("providers")}
          className="flex-1 flex items-center gap-2 px-2.5 py-2 rounded-xl text-[13px] font-medium text-slate-200 hover:text-white hover:bg-white/[0.06] cursor-pointer transition-colors min-w-0"
        >
          <Settings className="w-4 h-4 text-slate-400 shrink-0" />
          <span className="truncate">Settings</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenSettings("appearance")}
          title="Themes & Appearance"
          className="p-2 rounded-xl bg-[#171c28] hover:bg-[#20283a] border border-[#263046] text-[#92b4ff] cursor-pointer transition-colors shrink-0"
        >
          <Palette className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onOpenSettings("providers")}
          title="Manage AI Providers & API Keys"
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#171c28] hover:bg-[#20283a] border border-[#263046] text-[11.5px] font-medium text-[#92b4ff] cursor-pointer transition-colors shrink-0"
        >
          <Sliders className="w-3.5 h-3.5" />
          <span>Providers</span>
        </button>
      </div>
    </aside>
  );
};
