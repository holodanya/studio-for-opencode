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
          className="fixed z-[130] rounded-2xl border border-[#2a3347] bg-[#121621] shadow-2xl shadow-black/80 overflow-hidden app-no-drag"
        >
          {/* Machine switcher */}
          <div className="p-2.5 border-b border-[#1f2636] space-y-2">
            <div className="text-[10.5px] uppercase tracking-wider font-semibold text-slate-500 px-0.5">
              Device &amp; Workspace
            </div>
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-[#0b0e15] border border-[#1f2636]">
              <button
                type="button"
                onClick={() => setBrowseMachine("local")}
                className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11.5px] font-medium transition-colors cursor-pointer ${
                  browseMachine === "local"
                    ? "bg-[#1a2234] text-white border border-[#2e3c5c]"
                    : "text-slate-400 hover:text-slate-200 border border-transparent"
                }`}
              >
                {localIsMac ? (
                  <Laptop className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <Monitor className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                )}
                <span className="truncate">{localMachineName}</span>
              </button>
              <button
                type="button"
                disabled={!peerOnline}
                onClick={() => setBrowseMachine("peer")}
                className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11.5px] font-medium transition-colors ${
                  !peerOnline
                    ? "text-slate-600 cursor-not-allowed border border-transparent"
                    : browseMachine === "peer"
                      ? "bg-[#192338] text-white border border-sky-400/35 cursor-pointer"
                      : "text-slate-400 hover:text-slate-200 border border-transparent cursor-pointer"
                }`}
                title={peerOnline ? `Switch to ${peerMachineName}` : `${peerMachineName} is offline`}
              >
                {peerIsMac ? (
                  <Laptop className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                ) : (
                  <Monitor className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                )}
                <span className="truncate">{peerMachineName}</span>
                {!peerOnline && <span className="text-[9.5px] font-mono text-slate-600">off</span>}
              </button>
            </div>

            {/* Filter input */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Filter folders on ${browseMachine === "peer" ? peerMachineName : localMachineName}…`}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-[#0c0e14] border border-[#222938] text-[12px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#5b8cff]"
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
                  ? "bg-[#5b8cff]/18 text-white border border-[#5b8cff]/30"
                  : "hover:bg-white/[0.045] text-slate-200 border border-transparent"
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <MessageSquare className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium truncate">
                    General Chat (No folder)
                  </div>
                  <div className="text-[10.5px] text-slate-500 truncate">
                    Quick chat on {browseMachine === "peer" ? peerMachineName : localMachineName}
                  </div>
                </div>
              </div>
              {isGeneralSelected && <Check className="w-3.5 h-3.5 text-[#7aa2ff] shrink-0" />}
            </button>

            <div className="px-2 pt-2 pb-1 text-[10px] uppercase tracking-wider font-semibold text-slate-500">
              Project Folders ({filteredProjects.length})
            </div>

            {filteredProjects.length === 0 ? (
              <div className="px-3 py-4 text-center text-[11.5px] text-slate-500">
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
                        ? "bg-[#5b8cff]/18 text-white"
                        : "hover:bg-white/[0.045] text-slate-200"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <Folder className="w-3.5 h-3.5 text-[#7aa2ff] shrink-0" />
                      <span className="text-[12.5px] font-medium truncate">{proj.name}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {proj.branch && (
                        <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-slate-500 max-w-[90px] truncate">
                          <GitBranch className="w-2.5 h-2.5 shrink-0" />
                          <span className="truncate">{proj.branch}</span>
                        </span>
                      )}
                      {isSelected && <Check className="w-3.5 h-3.5 text-[#7aa2ff] shrink-0" />}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {hasMessages && (
            <div className="px-3 py-1.5 border-t border-[#1e2433] bg-[#0d1018] text-[10.5px] text-slate-500">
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
        <div className="inline-flex items-center p-0.5 rounded-xl bg-[#111520] border border-[#232b3e] text-[11.5px]">
          <button
            type="button"
            onClick={() => {
              if (activeMachine === "local") return;
              if (localProjectsRoot) onSelectTarget("local", localProjectsRoot, "General Chat");
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
              activeMachine === "local"
                ? "bg-[#1c263b] text-white shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            {localIsMac ? (
              <Laptop className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Monitor className="w-3.5 h-3.5 text-emerald-400" />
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
                ? "text-slate-600 cursor-not-allowed"
                : activeMachine === "peer"
                  ? "bg-[#1b273d] text-white shadow-sm cursor-pointer"
                  : "text-slate-400 hover:text-slate-200 cursor-pointer"
            }`}
            title={peerOnline ? `Run this chat on ${peerMachineName}` : `${peerMachineName} is offline`}
          >
            {peerIsMac ? (
              <Laptop className="w-3.5 h-3.5 text-sky-400" />
            ) : (
              <Monitor className="w-3.5 h-3.5 text-sky-400" />
            )}
            <span>{peerMachineName}</span>
          </button>
        </div>

        {/* Folder / General Chat selector button */}
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#131826] hover:bg-[#1a2134] border border-[#27324b] hover:border-[#3c4d73] text-[12px] text-slate-100 transition-colors cursor-pointer max-w-full"
        >
          {activeProject ? (
            <>
              <Folder className="w-3.5 h-3.5 text-[#7aa2ff] shrink-0" />
              <span className="font-medium truncate max-w-[200px]">{activeProject.name}</span>
            </>
          ) : (
            <>
              <MessageSquare className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span className="font-medium text-sky-200">General Chat (No folder)</span>
            </>
          )}
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        </button>

        {activeProject && (
          <button
            type="button"
            onClick={() => pickGeneral(activeMachine)}
            title="Switch to General Chat without a project folder"
            className="px-2.5 py-1.5 rounded-xl text-[11.5px] text-slate-400 hover:text-sky-200 hover:bg-sky-500/10 border border-transparent hover:border-sky-400/25 transition-colors cursor-pointer"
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
            ? "hidden @[560px]:flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#131720] hover:bg-[#192030] border border-[#202737] hover:border-[#34405c] text-[11px] max-w-[155px] min-w-0 transition-colors cursor-pointer"
            : "hidden @[900px]:flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#131722] hover:bg-[#1a2132] border border-[#232b3d] hover:border-[#34405c] text-[12px] max-w-[165px] @[1160px]:max-w-[250px] min-w-0 transition-colors cursor-pointer"
        }
      >
        {activeIsMac ? (
          <Laptop
            className={`${compact ? "w-3 h-3" : "w-3.5 h-3.5"} shrink-0 ${
              activeMachine === "peer" ? "text-sky-400" : "text-emerald-400"
            }`}
          />
        ) : (
          <Monitor
            className={`${compact ? "w-3 h-3" : "w-3.5 h-3.5"} shrink-0 ${
              activeMachine === "peer" ? "text-sky-400" : "text-emerald-400"
            }`}
          />
        )}
        {!compact && (
          <>
            <span className="hidden @[1160px]:inline font-mono text-[11px] text-slate-400 shrink-0">
              {activeMachineLabel}
            </span>
            <span className="hidden @[1160px]:inline text-slate-600">/</span>
          </>
        )}
        {activeProject ? (
          <>
            <Folder className={`${compact ? "w-3 h-3" : "w-3.5 h-3.5"} text-[#7aa2ff] shrink-0`} />
            <span className="font-medium text-slate-100 truncate">{activeProject.name}</span>
            {!compact && activeProject.branch && (
              <span className="hidden @[1040px]:inline-flex items-center gap-0.5 font-mono text-[10.5px] text-slate-500 shrink-0">
                <GitBranch className="w-3 h-3" />
                {activeProject.branch}
              </span>
            )}
          </>
        ) : (
          <>
            <MessageSquare
              className={`${compact ? "w-3 h-3" : "w-3.5 h-3.5"} text-sky-400 shrink-0`}
            />
            <span className="font-medium text-slate-200 truncate">
              {compact ? "Chat" : "General Chat"}
            </span>
          </>
        )}
        <ChevronDown className="w-3 h-3 text-slate-500 shrink-0" />
      </button>
      {popover}
    </>
  );
};
