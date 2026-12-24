import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  Folder,
  GitBranch,
  Laptop,
  MessageSquare,
  Monitor,
  Search,
} from "lucide-react";
import { MachineTarget, ProjectInfo } from "../lib/types";

export interface TargetPickerProps {
  activeMachine: MachineTarget;
  activeDirectory: string;
  activeProject: ProjectInfo | null;
  localMachineName: string;
  localIsMac: boolean;
  localProjectsRoot: string;
  localProjects: ProjectInfo[];
  peerMachineName: string;
  peerIsMac: boolean;
  peerOnline: boolean;
  peerProjectsRoot: string;
  peerProjects: ProjectInfo[];
  hasMessages?: boolean;
  compact?: boolean;
  variant?: "pill" | "hero";
  onSelectTarget: (machine: MachineTarget, directory: string, label: string) => void;
}

export const TargetPicker: React.FC<TargetPickerProps> = ({
  activeMachine,
  activeDirectory,
  activeProject,
  localMachineName,
  localIsMac,
  localProjectsRoot,
  localProjects,
  peerMachineName,
  peerIsMac,
  peerOnline,
  peerProjectsRoot,
  peerProjects,
  hasMessages = false,
  compact = false,
  variant = "pill",
  onSelectTarget,
}) => {
  const [open, setOpen] = useState(false);
  const [browseMachine, setBrowseMachine] = useState<MachineTarget>(activeMachine);
  const [query, setQuery] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 52, left: 16 });

  useEffect(() => {
    if (open) {
      setBrowseMachine(activeMachine);
      setQuery("");
    }
  }, [open, activeMachine]);

  useEffect(() => {
    if (!open) return;
    const updatePos = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(340, window.innerWidth - 24);
      const preferredLeft = variant === "hero" ? rect.left : rect.right - width;
      const left = Math.max(12, Math.min(window.innerWidth - width - 12, preferredLeft));
      const top = Math.min(window.innerHeight - 120, rect.bottom + 8);
      setPos({ top, left });
    };
    updatePos();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !popoverRef.current?.contains(t)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("resize", updatePos);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", updatePos);
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, variant]);

  const activeIsMac = activeMachine === "peer" ? peerIsMac : localIsMac;
  const activeMachineLabel = activeMachine === "peer" ? peerMachineName : localMachineName;

  const browseProjects = browseMachine === "peer" ? peerProjects : localProjects;
  const browseRoot = browseMachine === "peer" ? peerProjectsRoot : localProjectsRoot;

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return browseProjects;
    return browseProjects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.branch && p.branch.toLowerCase().includes(q))
    );
  }, [browseProjects, query]);

  const isGeneralSelected =
    activeMachine === browseMachine &&
    (!activeProject || activeDirectory === browseRoot);

  const pickGeneral = (machine: MachineTarget) => {
    const root = machine === "peer" ? peerProjectsRoot : localProjectsRoot;
    if (!root) return;
    onSelectTarget(machine, root, "General Chat");
    setOpen(false);
  };

  const pickProject = (machine: MachineTarget, proj: ProjectInfo) => {
    onSelectTarget(machine, proj.path, proj.name);
    setOpen(false);
  };

  const popover = open
    ? createPortal(
        <div
          ref={popoverRef}
          style={{ top: pos.top, left: pos.left, width: Math.min(340, window.innerWidth - 24) }}
          className="fixed z-[130] rounded-2xl border border-line-medium bg-surface shadow-2xl overflow-hidden app-no-drag"
        >
          {/* Machine switcher */}
          <div className="p-2.5 border-b border-line-medium space-y-2">
            <div className="text-meta font-medium text-ink-3 px-0.5">
              Device &amp; Workspace
            </div>
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-canvas border border-line-medium">
              <button
                type="button"
                onClick={() => setBrowseMachine("local")}
                className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11.5px] font-medium transition-colors cursor-pointer ${
                  browseMachine === "local"
                    ? "bg-elevated text-white border border-line-strong"
                    : "text-ink-2 hover:text-zinc-200 border border-transparent"
                }`}
              >
                {localIsMac ? (
                  <Laptop className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Monitor className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">{localMachineName}</span>
              </button>
              <button
                type="button"
                disabled={!peerOnline}
                onClick={() => setBrowseMachine("peer")}
                className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11.5px] font-medium transition-colors ${
                  !peerOnline
                    ? "text-ink-4 cursor-not-allowed border border-transparent"
                    : browseMachine === "peer"
                      ? "bg-elevated text-white border border-line-medium cursor-pointer"
                      : "text-ink-2 hover:text-zinc-200 border border-transparent cursor-pointer"
                }`}
                title={peerOnline ? `Switch to ${peerMachineName}` : `${peerMachineName} is offline`}
              >
                {peerIsMac ? (
                  <Laptop className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                ) : (
                  <Monitor className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                )}
                <span className="truncate">{peerMachineName}</span>
                {!peerOnline && <span className="text-caption font-mono text-ink-4">off</span>}
              </button>
            </div>

            {/* Filter input */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-ink-3 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Filter folders on ${browseMachine === "peer" ? peerMachineName : localMachineName}…`}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-canvas border border-line-medium text-[12px] text-zinc-100 placeholder:text-ink-3 focus:outline-none focus:border-line-strong"
              />
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto p-1.5 space-y-0.5">
            {/* General Chat (no folder attached) */}
            <button
              type="button"
              onClick={() => pickGeneral(browseMachine)}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                isGeneralSelected
                  ? "bg-accent/10 text-white border border-accent/25"
                  : "hover:bg-white/[0.045] text-zinc-200 border border-transparent"
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <MessageSquare className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium truncate">
                    General Chat (No folder)
                  </div>
                  <div className="text-meta text-ink-3 truncate">
                    Quick chat on {browseMachine === "peer" ? peerMachineName : localMachineName}
                  </div>
                </div>
              </div>
              {isGeneralSelected && <Check className="w-3.5 h-3.5 text-ink shrink-0" />}
            </button>

            <div className="px-2 pt-2 pb-1 text-meta font-medium text-ink-3">
              Project Folders ({filteredProjects.length})
            </div>

            {filteredProjects.length === 0 ? (
              <div className="px-3 py-4 text-center text-[11.5px] text-ink-3">
                No matching folders
              </div>
            ) : (
              filteredProjects.map((proj) => {
                const isSelected =
                  activeMachine === browseMachine && activeDirectory === proj.path;
                return (
                  <button
                    key={proj.path}
                    type="button"
                    onClick={() => pickProject(browseMachine, proj)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-left transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-accent/10 text-white"
                        : "hover:bg-white/[0.045] text-zinc-200"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <Folder className="w-3.5 h-3.5 text-ink-3 shrink-0" />
                      <span className="text-[12.5px] font-medium truncate">{proj.name}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {proj.branch && (
                        <span className="inline-flex items-center gap-0.5 font-mono text-caption text-ink-3 max-w-[90px] truncate">
                          <GitBranch className="w-2.5 h-2.5 shrink-0" />
                          <span className="truncate">{proj.branch}</span>
                        </span>
                      )}
                      {isSelected && <Check className="w-3.5 h-3.5 text-ink shrink-0" />}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {hasMessages && (
            <div className="px-3 py-1.5 border-t border-line bg-panel text-meta text-ink-3">
              Switching device or folder opens a fresh chat tab.
            </div>
          )}
        </div>,
        document.body
      )
    : null;

  if (variant === "hero") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {/* Direct 1-click machine toggle on the empty session welcome screen */}
        <div className="inline-flex items-center p-0.5 rounded-xl bg-surface border border-line-medium text-[11.5px]">
          <button
            type="button"
            onClick={() => {
              if (activeMachine === "local") return;
              if (localProjectsRoot) onSelectTarget("local", localProjectsRoot, "General Chat");
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
              activeMachine === "local"
                ? "bg-active text-white shadow-sm"
                : "text-ink-2 hover:text-zinc-200"
            }`}
          >
            {localIsMac ? (
              <Laptop className="w-3.5 h-3.5 text-ink-3" />
            ) : (
              <Monitor className="w-3.5 h-3.5 text-ink-3" />
            )}
            <span>{localMachineName}</span>
          </button>
          <button
            type="button"
            disabled={!peerOnline}
            onClick={() => {
              if (activeMachine === "peer" || !peerOnline) return;
              if (peerProjectsRoot) onSelectTarget("peer", peerProjectsRoot, "General Chat");
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition-colors ${
              !peerOnline
                ? "text-ink-4 cursor-not-allowed"
                : activeMachine === "peer"
                  ? "bg-active text-white shadow-sm cursor-pointer"
                  : "text-ink-2 hover:text-zinc-200 cursor-pointer"
            }`}
            title={peerOnline ? `Run this chat on ${peerMachineName}` : `${peerMachineName} is offline`}
          >
            {peerIsMac ? (
              <Laptop className="w-3.5 h-3.5 text-zinc-300" />
            ) : (
              <Monitor className="w-3.5 h-3.5 text-zinc-300" />
            )}
            <span>{peerMachineName}</span>
          </button>
        </div>

        {/* Folder / General Chat selector button */}
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="tb-btn max-w-full"
        >
          {activeProject ? (
            <>
              <Folder className="w-3.5 h-3.5 text-ink-3 shrink-0" />
              <span className="font-medium text-ink truncate max-w-[200px]">{activeProject.name}</span>
            </>
          ) : (
            <>
              <MessageSquare className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
              <span className="font-medium text-zinc-200">General chat, no folder</span>
            </>
          )}
          <ChevronDown className="w-3.5 h-3.5 text-ink-2 shrink-0" />
        </button>

        {activeProject && (
          <button
            type="button"
            onClick={() => pickGeneral(activeMachine)}
            title="Switch to General Chat without a project folder"
            className="btn-ghost !h-7"
          >
            No folder
          </button>
        )}

        {popover}
      </div>
    );
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={`Device & workspace: ${activeMachineLabel} / ${activeProject ? activeProject.name : "General Chat (No folder)"} — click to change`}
        className={
          compact
            ? "hidden @[700px]:flex items-center gap-1 h-6 px-1.5 rounded-lg hover:bg-elevated border border-line hover:border-line-medium text-meta max-w-[155px] min-w-0 overflow-hidden transition-colors cursor-pointer"
            : "hidden @[1120px]:flex items-center gap-1.5 h-7 px-2 rounded-lg hover:bg-elevated border border-line hover:border-line-medium text-[12px] max-w-[190px] @[1360px]:max-w-[280px] min-w-0 overflow-hidden transition-colors cursor-pointer"
        }
      >
        {activeIsMac ? (
          <Laptop
            className={`${compact ? "w-3 h-3" : "w-3.5 h-3.5"} shrink-0 ${
              activeMachine === "peer" ? "text-ink-2" : "text-ink-3"
            }`}
          />
        ) : (
          <Monitor
            className={`${compact ? "w-3 h-3" : "w-3.5 h-3.5"} shrink-0 ${
              activeMachine === "peer" ? "text-ink-2" : "text-ink-3"
            }`}
          />
        )}
        {!compact && (
          <>
            <span className="hidden @[1360px]:inline font-mono text-meta text-ink-2 shrink-0">
              {activeMachineLabel}
            </span>
            <span className="hidden @[1360px]:inline text-ink-4">/</span>
          </>
        )}
        {activeProject ? (
          <>
            <Folder className={`${compact ? "w-3 h-3" : "w-3.5 h-3.5"} text-ink-3 shrink-0`} />
            <span className="font-medium text-ink truncate shrink-0 max-w-[120px]">{activeProject.name}</span>
            {!compact && activeProject.branch && (
              <span className="hidden @[1040px]:inline-flex items-center gap-0.5 font-mono text-meta text-ink-3 min-w-0 truncate">
                <GitBranch className="w-3 h-3" />
                {activeProject.branch}
              </span>
            )}
          </>
        ) : (
          <>
            <MessageSquare
              className={`${compact ? "w-3 h-3" : "w-3.5 h-3.5"} text-zinc-300 shrink-0`}
            />
            <span className="font-medium text-zinc-200 truncate">
              {compact ? "Chat" : "General Chat"}
            </span>
          </>
        )}
        <ChevronDown className="w-3 h-3 text-ink-3 shrink-0" />
      </button>
      {popover}
    </>
  );
};
