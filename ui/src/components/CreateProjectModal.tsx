import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Laptop,
  Monitor,
  RotateCcw,
  X,
} from "lucide-react";
import {
  extractFolderBasename,
  resolveCreateProjectPlan,
  suggestFolderName,
} from "../lib/projectCreate";
import type { CreateProjectPayload, MachineTarget } from "../lib/types";

interface CreateProjectModalProps {
  open: boolean;
  machine: MachineTarget;
  machineName: string;
  machinePlatform?: string | null;
  projectsRoot: string;
  onClose: () => void;
  onCreate: (machine: MachineTarget, payload: CreateProjectPayload) => Promise<void>;
}

export const CreateProjectModal: React.FC<CreateProjectModalProps> = ({
  open,
  machine,
  machineName,
  machinePlatform,
  projectsRoot,
  onClose,
  onCreate,
}) => {
  const [name, setName] = useState("");
  const [usingCustomDirectory, setUsingCustomDirectory] = useState(false);
  const [customDirectory, setCustomDirectory] = useState("");
  const [createSubfolder, setCreateSubfolder] = useState(false);
  const [subfolderName, setSubfolderName] = useState("");
  const [subfolderTouched, setSubfolderTouched] = useState(false);
  const [initGit, setInitGit] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pickingFolder, setPickingFolder] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const canPickNativeFolder =
    machine === "local" && typeof window !== "undefined" && Boolean(window.studioDesktop?.pickFolder);

  const isMacMachine =
    machinePlatform === "darwin" || /mac/i.test(machineName || "");

  // Reset form every time the modal opens
  useEffect(() => {
    if (!open) return;
    setName("");
    setUsingCustomDirectory(false);
    setCustomDirectory("");
    setCreateSubfolder(false);
    setSubfolderName("");
    setSubfolderTouched(false);
    setInitGit(true);
    setBusy(false);
    setPickingFolder(false);
    setSubmitError(null);
    const id = window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(id);
  }, [open, machine]);

  // Escape closes the modal
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose]);

  const effectiveFolderInput = subfolderTouched
    ? subfolderName
    : suggestFolderName(name.trim());

  const plan = useMemo(
    () =>
      resolveCreateProjectPlan({
        name,
        projectsRoot,
        customDirectory,
        usingCustomDirectory,
        createSubfolder,
        subfolderName,
        subfolderTouched,
        initGit,
      }),
    [
      name,
      projectsRoot,
      customDirectory,
      usingCustomDirectory,
      createSubfolder,
      subfolderName,
      subfolderTouched,
      initGit,
    ]
  );

  if (!open) return null;

  const handleBrowseFolder = async () => {
    if (!window.studioDesktop?.pickFolder || pickingFolder || busy) return;
    setPickingFolder(true);
    setSubmitError(null);
    try {
      const picked = await window.studioDesktop.pickFolder({
        title: "Choose Project Folder",
        defaultPath: customDirectory.trim() || projectsRoot || undefined,
        buttonLabel: "Select Folder",
      });
      if (!picked) return;
      setUsingCustomDirectory(true);
      setCustomDirectory(picked);
      // When selecting an existing folder directly, don't force git init unless user opts in
      if (!createSubfolder) {
        setInitGit(false);
      }
      // If project name is still empty, prefill from folder name (user can freely rename it)
      if (!name.trim()) {
        const base = extractFolderBasename(picked);
        if (base) setName(base);
      }
    } finally {
      setPickingFolder(false);
    }
  };

  const handleSwitchToCustomPath = () => {
    setUsingCustomDirectory(true);
    if (!customDirectory.trim() && projectsRoot) {
      setCustomDirectory(projectsRoot);
    }
    setInitGit(false);
    setSubmitError(null);
  };

  const handleResetToDefault = () => {
    setUsingCustomDirectory(false);
    setCustomDirectory("");
    setCreateSubfolder(false);
    setInitGit(true);
    setSubmitError(null);
  };

  const handleToggleCreateSubfolder = (checked: boolean) => {
    setCreateSubfolder(checked);
    setInitGit(checked);
    setSubmitError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!plan.valid || !plan.payload || busy) return;
    setBusy(true);
    setSubmitError(null);
    try {
      await onCreate(machine, plan.payload);
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to create project");
    } finally {
      setBusy(false);
    }
  };

  const displayError = submitError || (name.trim() ? plan.error : null);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-project-title"
        className="w-full max-w-[520px] rounded-2xl bg-[#131722] border border-[#263047] shadow-2xl overflow-hidden text-slate-100"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#1f2637] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#1a2236] border border-[#2c3b5e] flex items-center justify-center shrink-0">
              <FolderPlus className="w-4 h-4 text-[#7aa2ff]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2
                  id="create-project-title"
                  className="text-[14.5px] font-semibold text-slate-100 truncate"
                >
                  New Project
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#192031] border border-[#28334d] text-[10.5px] font-medium text-slate-300 shrink-0">
                  {isMacMachine ? (
                    <Laptop className="w-3 h-3 text-[#7aa2ff]" />
                  ) : (
                    <Monitor className="w-3 h-3 text-[#7aa2ff]" />
                  )}
                  {machineName}
                </span>
              </div>
              <p className="text-[11.5px] text-slate-400">
                Set a display name and choose any folder independently
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* 1. Project display name */}
          <div className="space-y-1.5">
            <label
              htmlFor="create-project-name"
              className="block text-[12px] font-medium text-slate-200"
            >
              Project name
            </label>
            <input
              id="create-project-name"
              ref={nameInputRef}
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setSubmitError(null);
              }}
              placeholder="e.g. Client Website, Telegram Bot, Analytics..."
              maxLength={80}
              className="w-full px-3 py-2 rounded-xl bg-[#0b0e15] border border-[#2a354e] text-[13px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#5b8cff]"
            />
            <p className="text-[11px] text-slate-500">
              Shown in the sidebar and tabs — does not have to match the folder name.
            </p>
          </div>

          {/* 2. Project folder (independent from name) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="create-project-folder"
                className="text-[12px] font-medium text-slate-200"
              >
                Project folder
              </label>
              {usingCustomDirectory ? (
                <button
                  type="button"
                  onClick={handleResetToDefault}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-[#7aa2ff] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Use default projects folder</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSwitchToCustomPath}
                  className="text-[11px] text-slate-400 hover:text-[#7aa2ff] cursor-pointer"
                >
                  Enter custom path…
                </button>
              )}
            </div>

            {usingCustomDirectory ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    id="create-project-folder"
                    type="text"
                    value={customDirectory}
                    onChange={(e) => {
                      setCustomDirectory(e.target.value);
                      setSubmitError(null);
                    }}
                    placeholder={
                      isMacMachine
                        ? "/home/user/Work/my-folder"
                        : "C:\\Projects\\my-folder"
                    }
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[#0b0e15] border border-[#2a354e] text-[12.5px] font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#5b8cff]"
                  />
                  {canPickNativeFolder && (
                    <button
                      type="button"
                      disabled={pickingFolder || busy}
                      onClick={() => void handleBrowseFolder()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1a2234] hover:bg-[#222d44] border border-[#2f3d5d] text-[12px] font-medium text-slate-100 cursor-pointer shrink-0 transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-[#7aa2ff]" />
                      <span>{pickingFolder ? "Opening…" : "Choose…"}</span>
                    </button>
                  )}
                </div>

                <label className="flex items-center gap-2 text-[12px] text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={createSubfolder}
                    onChange={(e) => handleToggleCreateSubfolder(e.target.checked)}
                    className="rounded border-[#3a4868] bg-[#0b0e15] accent-[#5b8cff]"
                  />
                  <span>Create a new subfolder inside this folder</span>
                </label>

                {createSubfolder && (
                  <div className="pl-5 space-y-1">
                    <label
                      htmlFor="create-project-subfolder"
                      className="block text-[11px] font-medium text-slate-400"
                    >
                      Subfolder name
                    </label>
                    <input
                      id="create-project-subfolder"
                      type="text"
                      value={effectiveFolderInput}
                      onChange={(e) => {
                        setSubfolderTouched(true);
                        setSubfolderName(e.target.value);
                        setSubmitError(null);
                      }}
                      placeholder="my-project-folder"
                      maxLength={80}
                      className="w-full px-3 py-1.5 rounded-xl bg-[#0b0e15] border border-[#2a354e] text-[12.5px] font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#5b8cff]"
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    id="create-project-folder"
                    type="text"
                    value={effectiveFolderInput}
                    onChange={(e) => {
                      setSubfolderTouched(true);
                      setSubfolderName(e.target.value);
                      setSubmitError(null);
                    }}
                    placeholder="Folder name (auto-filled from project name)"
                    maxLength={80}
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[#0b0e15] border border-[#2a354e] text-[12.5px] font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#5b8cff]"
                  />
                  {canPickNativeFolder && (
                    <button
                      type="button"
                      disabled={pickingFolder || busy}
                      onClick={() => void handleBrowseFolder()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#1a2234] hover:bg-[#222d44] border border-[#2f3d5d] text-[12px] font-medium text-slate-100 cursor-pointer shrink-0 transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-[#7aa2ff]" />
                      <span>{pickingFolder ? "Opening…" : "Choose folder…"}</span>
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-500">
                  Creates a folder inside{" "}
                  <span className="font-mono text-slate-400">{projectsRoot || "projects root"}</span>
                  {canPickNativeFolder
                    ? ", or click Choose folder… to pick any location on disk."
                    : "."}
                </p>
              </div>
            )}
          </div>

          {/* 3. Resolved path preview + Git option */}
          <div className="rounded-xl bg-[#0d111a] border border-[#20283b] px-3.5 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                <Folder className="w-3.5 h-3.5 text-[#6f9bff]" />
                <span>Target path</span>
              </span>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={initGit}
                  onChange={(e) => setInitGit(e.target.checked)}
                  className="rounded border-[#3a4868] bg-[#0b0e15] accent-[#5b8cff]"
                />
                <GitBranch className="w-3 h-3 text-slate-400" />
                <span>Init Git</span>
              </label>
            </div>
            <div
              className="text-[11.5px] font-mono text-slate-200 break-all leading-relaxed"
              title={plan.previewPath}
            >
              {plan.previewPath || (
                <span className="text-slate-500">Choose a folder or type a project name…</span>
              )}
            </div>
          </div>

          {displayError && (
            <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-3 py-2 text-[12px] text-red-300">
              {displayError}
            </div>
          )}

          {/* Footer actions */}
          <div className="pt-1 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl text-[12.5px] font-medium text-slate-300 hover:text-white hover:bg-white/[0.06] cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!plan.valid || busy}
              className="px-4 py-2 rounded-xl bg-[#5b8cff] hover:bg-[#4a7bf0] disabled:opacity-45 disabled:cursor-not-allowed text-white text-[12.5px] font-medium cursor-pointer transition-colors"
            >
              {busy ? "Creating…" : "Create Project"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
