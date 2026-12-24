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

export const Sidebar: React.FC<SidebarProps> = React.memo(({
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
            title: sess.title || "Untitled chat",
          });
        }}
        onDragEnd={() => setActiveDragPayload(null)}
        onClick={() => onSelectSession(machine, dir, sess.id)}
        title="Click to open · Drag onto any tab bar or pane"
        className={`group flex items-center gap-2 h-[30px] pr-2 rounded-lg cursor-pointer active:cursor-grabbing transition-colors ${
          indented ? "pl-8" : "pl-2.5"
        } ${
          isActive
            ? "bg-accent/10 text-accent-pale"
            : isSecondary
              ? "bg-white/[0.05] text-ink"
              : "text-ink-2 hover:bg-white/[0.04] hover:text-ink"
        }`}
      >
        <span className="text-[12.5px] truncate flex-1">
          {sess.title || "Untitled chat"}
        </span>

        {showMachineTag && isPeer && (
          <span
            title={`Remote chat on ${peerStatus?.name || "Remote"}`}
            className="badge font-mono shrink-0 group-hover:hidden"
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
              className="p-0.5 rounded hover:bg-white/10 text-ink-3 hover:text-ink cursor-pointer"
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
            className="p-0.5 rounded hover:bg-white/10 text-ink-3 hover:text-ink cursor-pointer"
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
            className="p-0.5 rounded hover:bg-white/[0.04] text-ink-3 hover:text-err cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0 group-hover:hidden">
          {isBusy ? (
            <Loader2 className="w-3 h-3 text-ink-2 animate-spin" />
          ) : (
            <>
              {isActive && (
                <span
                  title="Open in left pane"
                  className="w-1.5 h-1.5 rounded-full bg-accent"
                />
              )}
              {isSecondary && (
                <span
                  title="Open in right split pane"
                  className="w-1.5 h-1.5 rounded-full border border-ink-2"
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
          className={`group flex items-center gap-1.5 px-2 h-[30px] rounded-lg cursor-pointer transition-colors ${
            isSelectedProject
              ? "text-ink"
              : "text-ink-2 hover:bg-white/[0.04] hover:text-ink"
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
            className="text-ink-3 hover:text-zinc-200 cursor-pointer shrink-0 p-0.5"
          >
            {isExpanded ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
            )}
          </button>

          {isExpanded ? (
            <FolderOpen className="w-3.5 h-3.5 text-ink-2 shrink-0" />
          ) : (
            <Folder
              className={`w-3.5 h-3.5 shrink-0 ${
                isSelectedProject ? "text-ink-2" : "text-ink-3"
              }`}
            />
          )}

          <span className="text-[13px] font-medium truncate flex-1 pl-0.5 title-tight">{proj.name}</span>

          <div className="flex items-center gap-1.5 group-hover:hidden shrink-0">
            {projSessions.length > 0 && (
              <span className="text-meta font-mono tabular-nums text-ink-4">
                {projSessions.length}
              </span>
            )}
            {isSelectedProject && <span className="w-1.5 h-1.5 rounded-full bg-accent" />}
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
              className="p-1 rounded-md hover:bg-white/10 text-ink-2 hover:text-white cursor-pointer"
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
                className="p-1 rounded-md hover:bg-white/10 text-ink-3 hover:text-ink cursor-pointer"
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
                className="w-full text-left pl-8 pr-2 py-1 text-[11.5px] text-ink-3 hover:text-zinc-300 cursor-pointer"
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
    <aside className="w-[236px] xl:w-[258px] max-w-[30vw] min-w-0 shrink-0 h-full bg-panel border-r border-line flex flex-col select-none overflow-hidden">
      {/* Top toolbar aligned with macOS traffic lights */}
      <div
        className={`h-11 px-3 flex items-center justify-end gap-1.5 app-drag ${
          isMacDesktop ? "pl-[86px]" : ""
        }`}
      >
        <button
          type="button"
          onClick={onCollapse}
          title={`Collapse sidebar (${formatShortcut("mod+B")})`}
          className="tb-icon app-no-drag"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onCreateGeneralChat}
          title={`New Quick Chat (${formatShortcut("mod+N")})`}
          className="tb-icon app-no-drag"
        >
          <SquarePen className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => onOpenSettings("connection")}
          title={`This device: ${localMachineName} · Remote: ${peerStatus?.name || "None"} (${peerStatus?.online ? "Online" : "Offline"})`}
          className="tb-icon app-no-drag relative"
        >
          {localIsMac ? <Laptop className="w-4 h-4" /> : <Monitor className="w-4 h-4" />}
          <span
            className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${
              sseConnected && health?.engine.healthy ? "bg-ok" : "bg-warn"
            }`}
          />
        </button>
      </div>

      {/* Brand title row */}
      <div className="px-4 pb-2.5 flex items-center gap-2.5">
        <div className="w-5 h-5 rounded-md bg-accent flex items-center justify-center shrink-0">
          <span className="font-mono text-caption font-semibold leading-none text-accent-fg">&gt;_</span>
        </div>
        <span className="text-[14px] font-semibold title-tight text-ink">
          OpenCode
        </span>
        <span className="text-[14px] title-tight text-ink-3 -ml-1.5">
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
              className="flex-1 min-w-0 flex items-center justify-between gap-2 h-7 px-2 rounded-lg border border-line hover:border-line-medium hover:bg-elevated text-[12px] text-ink-3 hover:text-ink-2 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5 truncate">
                <Search className="w-3.5 h-3.5 text-ink-3 shrink-0" />
                <span className="truncate">Quick jump…</span>
              </span>
              <kbd className="font-mono text-meta text-ink-4 shrink-0">
                {formatShortcut("mod+K")}
              </kbd>
            </button>
          )}
          {onOpenPromptLibrary && (
            <button
              type="button"
              onClick={onOpenPromptLibrary}
              title="Prompt Library (/templates)"
              className="tb-icon border border-line hover:border-line-medium"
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
          <div className="px-2 h-6 flex items-center justify-between text-meta text-ink-3">
            <span className="truncate">Projects · {localMachineName}</span>
            <div className="flex items-center gap-1.5 shrink-0">
              {onPickProjectsFolder && (
                <button
                  type="button"
                  onClick={() => void onPickProjectsFolder()}
                  title={`Change projects folder (${localProjectsRoot})`}
                  className="p-0.5 rounded hover:bg-white/[0.08] text-ink-3 hover:text-zinc-200 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>
              )}
              <span className="font-mono text-caption text-ink-4">
                {visibleLocalProjects.length}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenCreateProject("local")}
            className="w-full flex items-center gap-2 px-2.5 h-[30px] rounded-lg text-[12.5px] text-ink-2 hover:text-ink hover:bg-white/[0.04] cursor-pointer transition-colors"
          >
            <Plus className="w-3.5 h-3.5 text-ink-3" />
            <span>New project</span>
          </button>

          <div className="space-y-0.5">
            {visibleLocalProjects.map((proj) => renderProjectItem("local", proj))}
          </div>

          {hiddenLocalProjects.length > 0 && onUnhideProject && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowHiddenLocal((v) => !v)}
                className="w-full flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-meta text-ink-3 hover:text-zinc-300 hover:bg-white/[0.03] cursor-pointer"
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
                      className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg text-[12px] text-ink-3 hover:bg-white/[0.03]"
                    >
                      <span className="truncate">{proj.name}</span>
                      <button
                        type="button"
                        title={`Show "${proj.name}" in sidebar`}
                        onClick={() => onUnhideProject("local", proj)}
                        className="p-1 rounded-md text-ink-2 hover:text-ink hover:bg-white/[0.08] cursor-pointer shrink-0"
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
          <div className="px-2 h-6 flex items-center text-meta text-ink-3">Chats</div>
          <button
            type="button"
            onClick={onCreateGeneralChat}
            className={`w-full flex items-center gap-2 px-2.5 h-[30px] rounded-lg text-[12.5px] transition-colors cursor-pointer ${
              activeMachine === "local" && !activeProject && !activeSessionId
                ? "bg-accent/10 text-accent-pale"
                : "text-ink-2 hover:text-ink hover:bg-white/[0.04]"
            }`}
          >
            <SquarePen className="w-3.5 h-3.5 text-ink-3" />
            <span>New chat</span>
          </button>

          <div className="space-y-0.5">
            {generalChats.length === 0 ? (
              <div className="px-2.5 py-1 text-[11.5px] text-ink-4">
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

        {/* Section 3: Remote machine (live cross-device session sync) */}
        {peerStatus?.configured && (
          <section className="space-y-1.5 pt-2 border-t border-line">
            <div className="px-2 h-6 flex items-center justify-between text-meta text-ink-3">
              <span>Remote machines</span>
              <span
                className={`font-mono text-caption ${
                  peerStatus.online ? "text-ink-3" : "text-ink-3"
                }`}
              >
                {peerStatus.online ? `${peerProjects.length} projects` : "offline"}
              </span>
            </div>

            <div className="rounded-lg bg-surface border border-line-medium px-2.5 py-2 flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => setRemoteExpanded((v) => !v)}
                className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
              >
                <div className="relative shrink-0">
                  {peerIsMac ? (
                    <Laptop className="w-4 h-4 text-zinc-200" />
                  ) : (
                    <Monitor className="w-4 h-4 text-zinc-200" />
                  )}
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-line ${
                      peerStatus.online ? "bg-ok" : "bg-zinc-500"
                    }`}
                  />
                </div>
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium text-ink truncate">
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
                    className="p-1 rounded-md hover:bg-white/10 text-ink-2 hover:text-white cursor-pointer"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  title={`Refresh ${peerStatus.name} connection`}
                  onClick={onRefreshPeer}
                  className="p-1 rounded-md hover:bg-white/10 text-ink-2 hover:text-white cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setRemoteExpanded((v) => !v)}
                  className="p-1 rounded-md hover:bg-white/10 text-ink-2 hover:text-white cursor-pointer"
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
                  <div className="px-2.5 py-2 rounded-lg bg-surface border border-line text-[11.5px] text-ink-3 space-y-1.5">
                    <div>
                      {peerStatus.name} is not reachable right now. Open Studio for OpenCode on{" "}
                      {peerStatus.name} to work on its projects live.
                    </div>
                    <button
                      type="button"
                      onClick={onRefreshPeer}
                      className="text-ink underline underline-offset-2 decoration-white/30 hover:decoration-white text-[11.5px] cursor-pointer"
                    >
                      Retry connection
                    </button>
                  </div>
                ) : peerProjects.length === 0 ? (
                  <div className="px-2.5 py-1.5 text-[11.5px] text-ink-3">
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
                          className="w-full flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-meta text-ink-3 hover:text-zinc-300 hover:bg-white/[0.03] cursor-pointer"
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
                                className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg text-[12px] text-ink-3 hover:bg-white/[0.03]"
                              >
                                <span className="truncate">{proj.name}</span>
                                <button
                                  type="button"
                                  title={`Show "${proj.name}" in sidebar`}
                                  onClick={() => onUnhideProject("peer", proj)}
                                  className="p-1 rounded-md text-ink-2 hover:text-ink hover:bg-white/[0.08] cursor-pointer shrink-0"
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
      <div className="px-2 h-11 border-t border-line flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => onOpenSettings("providers")}
          className="flex-1 flex items-center gap-2 px-2 h-7 rounded-lg text-[12.5px] text-ink-2 hover:text-ink hover:bg-white/[0.05] cursor-pointer transition-colors min-w-0"
        >
          <Settings className="w-3.5 h-3.5 text-ink-3 shrink-0" />
          <span className="truncate">Settings</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenSettings("appearance")}
          title="Themes & Appearance"
          className="tb-icon"
        >
          <Palette className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onOpenSettings("providers")}
          title="Manage AI Providers & API Keys"
          className="tb-btn"
        >
          <Sliders className="w-3.5 h-3.5" />
          <span>Providers</span>
        </button>
      </div>
    </aside>
  );
});

Sidebar.displayName = "Sidebar";
