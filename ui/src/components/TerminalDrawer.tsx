import React, { useCallback, useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import {
  Terminal as TerminalIcon,
  FolderSync,
  RotateCw,
  Trash2,
  X,
} from "lucide-react";
import { getStudioApi } from "../lib/api";
import { MachineTarget } from "../lib/types";

interface TerminalDrawerProps {
  open: boolean;
  machine: MachineTarget;
  activeDirectory: string;
  onClose: () => void;
}

const STORAGE_TERM_HEIGHT = "ocs.terminalHeight";

function shellQuotePath(dir: string): string {
  // Safe single-quote shell escaping for POSIX zsh/bash
  return `'${dir.replace(/'/g, "'\\''")}'`;
}

export const TerminalDrawer: React.FC<TerminalDrawerProps> = ({
  open,
  machine,
  activeDirectory,
  onClose,
}) => {
  const [height, setHeight] = useState<number>(() => {
    const saved = Number.parseInt(localStorage.getItem(STORAGE_TERM_HEIGHT) || "", 10);
    return Number.isFinite(saved) && saved >= 150 && saved <= 560 ? saved : 250;
  });
  const [termId, setTermId] = useState<string | null>(null);
  const [shellName, setShellName] = useState("zsh");
  const [cwd, setCwd] = useState(activeDirectory);
  const [exited, setExited] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const termIdRef = useRef<string | null>(null);
  const machineRef = useRef<MachineTarget>(machine);
  machineRef.current = machine;
  const esRef = useRef<EventSource | null>(null);
  const draggingRef = useRef(false);
  const dragStartYRef = useRef(0);
  const dragStartHRef = useRef(250);

  const closeCurrentSession = useCallback(() => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
    const curId = termIdRef.current;
    termIdRef.current = null;
    setTermId(null);
    if (curId) {
      void getStudioApi(machineRef.current).closeTerminal(curId).catch(() => {});
    }
  }, []);

  const spawnSession = useCallback(
    async (targetDir: string) => {
      closeCurrentSession();
      setError(null);
      setExited(false);

      const fit = fitRef.current;
      const xterm = xtermRef.current;
      if (fit && xterm) {
        try {
          fit.fit();
        } catch {
          // ignore
        }
      }
      const cols = xterm?.cols || 100;
      const rows = xterm?.rows || 18;

      try {
        const api = getStudioApi(machine);
        const created = await api.createTerminal({
          cwd: targetDir || undefined,
          cols,
          rows,
        });
        termIdRef.current = created.id;
        setTermId(created.id);
        setShellName(created.shell);
        setCwd(created.cwd);

        const es = new EventSource(api.getTerminalStreamUrl(created.id));
        esRef.current = es;
        es.addEventListener("data", (ev) => {
          try {
            const parsed = JSON.parse((ev as MessageEvent).data) as { chunk?: string };
            if (parsed.chunk) {
              xtermRef.current?.write(parsed.chunk);
            }
          } catch {
            // ignore
          }
        });
        es.addEventListener("exit", (ev) => {
          try {
            const parsed = JSON.parse((ev as MessageEvent).data) as { code?: number | null };
            xtermRef.current?.write(`\r\n\x1b[90m[process exited with code ${parsed.code ?? 0}]\x1b[0m\r\n`);
          } catch {
            // ignore
          }
          setExited(true);
          es.close();
        });
        xtermRef.current?.focus();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to start terminal");
      }
    },
    [machine, closeCurrentSession]
  );

  // Initialize xterm instance once when drawer opens
  useEffect(() => {
    if (!open || !containerRef.current) return;
    if (!xtermRef.current) {
      const term = new XTerm({
        cursorBlink: true,
        fontSize: 12.5,
        lineHeight: 1.25,
        fontFamily:
          "'JetBrains Mono', 'SF Mono', Menlo, Monaco, Consolas, 'Liberation Mono', monospace",
        theme: {
          background: "#0a0c12",
          foreground: "#e2e8f0",
          cursor: "#7aa2ff",
          selectionBackground: "rgba(91, 140, 255, 0.32)",
          black: "#151924",
          red: "#f87171",
          green: "#34d399",
          yellow: "#fbbf24",
          blue: "#60a5fa",
          magenta: "#c084fc",
          cyan: "#22d3ee",
          white: "#e2e8f0",
          brightBlack: "#64748b",
          brightRed: "#fca5a5",
          brightGreen: "#6ee7b7",
          brightYellow: "#fde68a",
          brightBlue: "#93c5fd",
          brightMagenta: "#d8b4fe",
          brightCyan: "#67e8f9",
          brightWhite: "#f8fafc",
        },
        scrollback: 3000,
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(containerRef.current);
      fit.fit();

      term.onData((data) => {
        const id = termIdRef.current;
        if (!id) return;
        void getStudioApi(machineRef.current).sendTerminalInput(id, data).catch(() => {});
      });

      xtermRef.current = term;
      fitRef.current = fit;
    }

    if (!termIdRef.current) {
      void spawnSession(activeDirectory);
    } else {
      window.setTimeout(() => {
        try {
          fitRef.current?.fit();
          const t = xtermRef.current;
          const id = termIdRef.current;
          if (t && id) {
            void getStudioApi(machineRef.current).resizeTerminal(id, t.cols, t.rows).catch(() => {});
          }
          t?.focus();
        } catch {
          // ignore
        }
      }, 30);
    }
  }, [open, activeDirectory, spawnSession]);

  // Refit PTY whenever drawer resizes
  useEffect(() => {
    if (!open || !containerRef.current) return;
    const el = containerRef.current;
    const ro = new ResizeObserver(() => {
      try {
        fitRef.current?.fit();
        const t = xtermRef.current;
        const id = termIdRef.current;
        if (t && id) {
          void getStudioApi(machineRef.current).resizeTerminal(id, t.cols, t.rows).catch(() => {});
        }
      } catch {
        // ignore
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, height]);

  // Dispose terminal cleanly on unmount
  useEffect(() => {
    return () => {
      closeCurrentSession();
      xtermRef.current?.dispose();
      xtermRef.current = null;
      fitRef.current = null;
    };
  }, [closeCurrentSession]);

  // Drag resize handle
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const delta = dragStartYRef.current - e.clientY;
      const next = Math.min(560, Math.max(150, dragStartHRef.current + delta));
      setHeight(next);
      localStorage.setItem(STORAGE_TERM_HEIGHT, String(next));
    };
    const onUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  const handleSyncToProject = () => {
    const id = termIdRef.current;
    if (!id || !activeDirectory) return;
    const cmd = `cd ${shellQuotePath(activeDirectory)}\r`;
    void getStudioApi(machine).sendTerminalInput(id, cmd).catch(() => {});
    setCwd(activeDirectory);
    xtermRef.current?.focus();
  };

  if (!open) return null;

  const canSyncDir = Boolean(activeDirectory && activeDirectory !== cwd && termId && !exited);

  return (
    <div
      style={{ height }}
      className="shrink-0 border-t border-[#22293a] bg-[#0a0c12] flex flex-col select-none relative"
    >
      {/* Top vertical drag handle */}
      <div
        onMouseDown={(e) => {
          draggingRef.current = true;
          dragStartYRef.current = e.clientY;
          dragStartHRef.current = height;
        }}
        title="Drag to resize terminal"
        className="h-1.5 w-full cursor-row-resize hover:bg-[#5b8cff]/40 transition-colors shrink-0"
      />

      {/* Toolbar */}
      <div className="h-8 px-3 border-b border-[#191f2d] bg-[#0e1119] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <TerminalIcon className="w-3.5 h-3.5 text-[#7aa2ff] shrink-0" />
          <span className="text-[11.5px] font-semibold text-slate-200 shrink-0">
            Terminal
          </span>
          <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-[#161c2b] border border-[#263047] text-slate-300 shrink-0">
            {shellName}
          </span>
          <span
            title={cwd}
            className="text-[11px] font-mono text-slate-500 truncate"
          >
            {cwd}
          </span>
          {exited && (
            <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
              exited
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {canSyncDir && (
            <button
              type="button"
              onClick={handleSyncToProject}
              title={`cd to ${activeDirectory}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#182034] hover:bg-[#212d47] border border-[#2c3b5e] text-[10.5px] text-[#9cb9ff] cursor-pointer"
            >
              <FolderSync className="w-3 h-3" />
              <span>Sync dir</span>
            </button>
          )}
          <button
            type="button"
            title="Clear terminal"
            onClick={() => {
              xtermRef.current?.clear();
              xtermRef.current?.focus();
            }}
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Restart shell in active project"
            onClick={() => {
              xtermRef.current?.reset();
              void spawnSession(activeDirectory);
            }}
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Hide terminal"
            onClick={onClose}
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {error && (
        <div className="px-3 py-1.5 bg-rose-500/10 border-b border-rose-500/25 text-[11px] text-rose-300 shrink-0">
          {error}
        </div>
      )}

      {/* xterm canvas */}
      <div
        ref={containerRef}
        className="flex-1 min-h-0 px-2 py-1.5 overflow-hidden select-text"
      />
    </div>
  );
};
