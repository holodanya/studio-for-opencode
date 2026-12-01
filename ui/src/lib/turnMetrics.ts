import type { OcMessageBundle, OcPart, OcToolPart } from "./types";

export interface TurnMetrics {
  totalSec: number | null;
  modelSec: number | null;
  toolWallSec: number;
  toolCount: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheHitPct: number | null;
  tokPerSec: number | null;
  showTokPerSec: boolean;
}

function toMs(ts?: number | null): number {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return 0;
  return ts > 1e12 ? ts : ts * 1000;
}

/**
 * Computes the wall-clock duration (in ms) covered by the union of all completed/errored
 * tool execution intervals so parallel tool calls are never double-counted.
 */
export function computeMergedToolWallMs(
  parts: OcPart[],
  clampStartMs = 0,
  clampEndMs = Number.POSITIVE_INFINITY
): { wallMs: number; toolCount: number } {
  const intervals: Array<[number, number]> = [];
  let toolCount = 0;

  for (const p of parts) {
    if (p.type !== "tool") continue;
    toolCount++;
    const st = (p as OcToolPart).state;
    if (st.status !== "completed" && st.status !== "error") continue;
    const rawStart = toMs(st.time?.start);
    const rawEnd = toMs(st.time?.end);
    if (!rawStart || !rawEnd || rawEnd <= rawStart) continue;
    const s = Math.max(clampStartMs, rawStart);
    const e = Math.min(clampEndMs, rawEnd);
    if (e > s) intervals.push([s, e]);
  }

  if (intervals.length === 0) return { wallMs: 0, toolCount };
  intervals.sort((a, b) => a[0] - b[0]);

  let wallMs = 0;
  let [curS, curE] = intervals[0];
  for (let i = 1; i < intervals.length; i++) {
    const [s, e] = intervals[i];
    if (s <= curE) {
      if (e > curE) curE = e;
    } else {
      wallMs += curE - curS;
      curS = s;
      curE = e;
    }
  }
  wallMs += curE - curS;

  return { wallMs, toolCount };
}

/**
 * Formats a duration in seconds cleanly (`45ms`, `2.3s`, `1m 27s`).
 */
export function formatCompactDurationSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0.0s";
  if (sec < 1) return `${Math.max(1, Math.round(sec * 1000))}ms`;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec - mins * 60);
  return rem === 60 ? `${mins + 1}m 0s` : `${mins}m ${rem}s`;
}

/**
 * Detects OpenAI-style short reasoning summaries (e.g. `**Planning patch integration**`)
 * where showing a char-based token estimate like `10 tok` is misleading.
 */
export function isShortReasoningSummary(text: string, providerID?: string): boolean {
  const trimmed = (text || "").trim();
  if (!trimmed) return true;
  if (providerID === "openai" && trimmed.length <= 280) return true;
  // Single bold headline with no multi-line chain of thought
  if (/^\*\*[^*\n]{2,140}\*\*$/.test(trimmed)) return true;
  return false;
}

/**
 * Computes clean, honest per-turn diagnostics:
 * - Separates LLM generation time from local tool/subagent wall-clock execution time.
 * - Computes tok/s strictly against LLM generation time (never diluted by shell/subagent runs).
 * - Hides noisy tok/s on tiny tool-dispatch steps (<25 generated tokens).
 */
export function computeTurnMetrics(bundle: OcMessageBundle): TurnMetrics {
  const { info, parts } = bundle;
  const tok = info.tokens;

  const createdMs = toMs(info.time?.created);
  const completedMs = toMs(info.time?.completed);
  const totalMs =
    createdMs > 0 && completedMs > createdMs ? completedMs - createdMs : null;

  const { wallMs: toolWallMs, toolCount } = computeMergedToolWallMs(
    parts,
    createdMs || 0,
    completedMs || Number.POSITIVE_INFINITY
  );

  const totalSec = totalMs !== null ? totalMs / 1000 : null;
  const toolWallSec = toolWallMs / 1000;
  const modelSec =
    totalMs !== null ? Math.max(0, (totalMs - toolWallMs) / 1000) : null;

  const inputTokens = Math.max(0, tok?.input || 0);
  const outputTokens = Math.max(0, tok?.output || 0);
  const reasoningTokens = Math.max(0, tok?.reasoning || 0);
  const cacheReadTokens = Math.max(0, tok?.cache?.read || 0);

  const totalPromptTokens = inputTokens + cacheReadTokens;
  const cacheHitPct =
    totalPromptTokens > 0 && cacheReadTokens > 0
      ? Math.round((cacheReadTokens / totalPromptTokens) * 100)
      : null;

  const generatedTokens = outputTokens + reasoningTokens;

  let tokPerSec: number | null = null;
  if (modelSec !== null && modelSec >= 0.15 && generatedTokens >= 25) {
    const raw = generatedTokens / modelSec;
    if (Number.isFinite(raw) && raw > 0 && raw <= 1500) {
      tokPerSec = Math.round(raw * 10) / 10;
    }
  }

  return {
    totalSec,
    modelSec,
    toolWallSec,
    toolCount,
    inputTokens,
    outputTokens,
    reasoningTokens,
    cacheReadTokens,
    cacheHitPct,
    tokPerSec,
    showTokPerSec: tokPerSec !== null,
  };
}
