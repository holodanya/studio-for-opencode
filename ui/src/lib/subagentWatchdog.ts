import type { SubagentLiveStats } from "./types";

export type WatchdogMode = "auto" | "warn" | "off";

export const STORAGE_WATCHDOG_MODE = "studio.subagentWatchdogMode.v2";

export interface WatchdogAlert {
  kind: "coder-read-loop" | "tool-timeout" | "stall";
  severity: "warn" | "critical";
  title: string;
  detail: string;
  autoAbort: boolean;
}

export interface WatchdogThresholds {
  coderReadWarn: number;
  coderReadCritical: number;
  shellToolWarnSec: number;
  shellToolCriticalSec: number;
  otherToolWarnSec: number;
  otherToolCriticalSec: number;
  stallWarnSec: number;
  stallCriticalSec: number;
}

export const DEFAULT_WATCHDOG_THRESHOLDS: WatchdogThresholds = {
  coderReadWarn: 24,
  coderReadCritical: 42,
  shellToolWarnSec: 180,
  shellToolCriticalSec: 420,
  otherToolWarnSec: 120,
  otherToolCriticalSec: 300,
  stallWarnSec: 150,
  stallCriticalSec: 360,
};

export function loadWatchdogMode(): WatchdogMode {
  try {
    if (typeof window === "undefined") return "warn";
    const raw = window.localStorage.getItem(STORAGE_WATCHDOG_MODE);
    if (raw === "auto" || raw === "warn" || raw === "off") return raw;
  } catch {
    // ignore storage errors
  }
  // Safe default: surface live warnings + manual Stop button without silently aborting
  // healthy multi-file coders or deep-thinking models (user can opt into "auto" anytime).
  return "warn";
}

export function saveWatchdogMode(mode: WatchdogMode): void {
  try {
    window.localStorage.setItem(STORAGE_WATCHDOG_MODE, mode);
  } catch {
    // ignore storage errors
  }
}

export function nextWatchdogMode(current: WatchdogMode): WatchdogMode {
  if (current === "auto") return "warn";
  if (current === "warn") return "off";
  return "auto";
}

function isCoderRole(subagentType: string): boolean {
  const t = String(subagentType || "").trim().toLowerCase();
  return t === "coder" || t === "senior-coder" || t === "local-coder";
}

function isShellToolName(name: string): boolean {
  const t = String(name || "").trim().toLowerCase();
  return t === "bash" || t === "shell" || t.includes("exec") || t === "ctx_execute";
}

/**
 * Pure zero-token deterministic watchdog for a running child subagent.
 * Detects:
 *  1) `coder-read-loop`: coding worker burning 10+/16+ read/grep calls with 0 edits
 *  2) `tool-timeout`: a single running tool stuck beyond threshold (90s/180s for shell, 60s/120s other)
 *  3) `stall`: child session completely silent (no SSE deltas/parts) for 65s/130s
 */
export function evaluateSubagentHealth(params: {
  subagentType: string;
  startedAtMs: number | null;
  live?: SubagentLiveStats;
  nowMs?: number;
  thresholds?: Partial<WatchdogThresholds>;
}): WatchdogAlert | null {
  const now = params.nowMs ?? Date.now();
  const cfg: WatchdogThresholds = {
    ...DEFAULT_WATCHDOG_THRESHOLDS,
    ...(params.thresholds || {}),
  };
  const live = params.live;

  // Without any child telemetry we cannot distinguish a task that is still
  // queued/starting from a genuinely hung one. Never auto-abort "before launch".
  if (!live) return null;

  // 1) Coding worker read-loop guard (prevents burning 300K+ tokens with 0 edits)
  if (isCoderRole(params.subagentType)) {
    const reads = live.readToolCount || 0;
    const writes = live.writeToolCount || 0;
    if (writes === 0 && reads >= cfg.coderReadCritical) {
      return {
        kind: "coder-read-loop",
        severity: "critical",
        title: `Read loop (${reads} reads, 0 edits)`,
        detail: `Coding subagent made ${reads} read/search calls without applying any file edits.`,
        autoAbort: true,
      };
    }
    if (writes === 0 && reads >= cfg.coderReadWarn) {
      return {
        kind: "coder-read-loop",
        severity: "warn",
        title: `${reads} reads, 0 edits`,
        detail: `Coding subagent has ${reads} read/search calls and hasn't edited a file yet.`,
        autoAbort: false,
      };
    }
  }

  // 2) Stuck active tool guard
  const activeTool = live.activeTool;
  // Only real execution counts here; `pending` means the model is still
  // streaming the tool arguments (e.g. a large patch) and must not be killed.
  const toolActive = activeTool && activeTool.status === "running";
  if (toolActive && activeTool.startedAt && activeTool.startedAt > 0) {
    const toolElapsedSec = Math.max(0, (now - activeTool.startedAt) / 1000);
    const isShell = isShellToolName(activeTool.name);
    const warnSec = isShell ? cfg.shellToolWarnSec : cfg.otherToolWarnSec;
    const critSec = isShell ? cfg.shellToolCriticalSec : cfg.otherToolCriticalSec;

    if (toolElapsedSec >= critSec) {
      return {
        kind: "tool-timeout",
        severity: "critical",
        title: `${activeTool.name} stuck (${Math.round(toolElapsedSec)}s)`,
        detail: `Tool "${activeTool.name}"${activeTool.summary ? ` (${activeTool.summary})` : ""} has been running for ${Math.round(toolElapsedSec)}s.`,
        autoAbort: true,
      };
    }
    if (toolElapsedSec >= warnSec) {
      return {
        kind: "tool-timeout",
        severity: "warn",
        title: `${activeTool.name} slow (${Math.round(toolElapsedSec)}s)`,
        detail: `Tool "${activeTool.name}"${activeTool.summary ? ` (${activeTool.summary})` : ""} has been running for ${Math.round(toolElapsedSec)}s.`,
        autoAbort: false,
      };
    }
    // While a shell command is legitimately within its window, don't flag quiet stdout as a stall
    if (isShell) return null;
  }

  // 3) Silent stall guard (no SSE events from child session)
  const lastBeat = live.lastUpdatedAt || params.startedAtMs || 0;
  if (lastBeat > 0) {
    const silentSec = Math.max(0, (now - lastBeat) / 1000);
    if (silentSec >= cfg.stallCriticalSec) {
      return {
        kind: "stall",
        severity: "critical",
        title: `Stalled (${Math.round(silentSec)}s silent)`,
        detail: `No activity received from subagent for ${Math.round(silentSec)}s.`,
        autoAbort: true,
      };
    }
    if (silentSec >= cfg.stallWarnSec) {
      return {
        kind: "stall",
        severity: "warn",
        title: `Silent ${Math.round(silentSec)}s`,
        detail: `No subagent events for ${Math.round(silentSec)}s.`,
        autoAbort: false,
      };
    }
  }

  return null;
}
