import type { OcMessageBundle } from "./types";

/**
 * Estimates initial pixel height of a chat message before DOM measurement so
 * `@tanstack/react-virtual` computes an accurate scrollbar and minimizes scroll
 * offset adjustments on first mount.
 */
export function estimateMessageHeight(bundle: OcMessageBundle | undefined): number {
  if (!bundle) return 96;

  if (bundle.info.role === "user") {
    let h = 64;
    for (const p of bundle.parts) {
      if (p.type === "text" && !p.ignored) {
        const lines = Math.max(1, Math.ceil(p.text.length / 68) + (p.text.match(/\n/g)?.length || 0));
        h += lines * 22;
      } else if (p.type === "file") {
        h += typeof p.mime === "string" && p.mime.startsWith("image/") ? 220 : 34;
      }
    }
    return Math.max(44, Math.min(720, h));
  }

  if (
    bundle.info.summary === true ||
    bundle.info.agent === "compaction" ||
    bundle.info.mode === "compaction"
  ) {
    return 72;
  }

  let h = 58; // header + stats footer + padding
  for (const p of bundle.parts) {
    if (p.type === "text" && !p.ignored) {
      const len = p.text.length;
      const newlines = p.text.match(/\n/g)?.length || 0;
      const lines = Math.max(1, Math.ceil(len / 76) + Math.floor(newlines * 0.6));
      const fences = p.text.match(/```/g)?.length || 0;
      h += lines * 23 + Math.floor(fences / 2) * 56;
    } else if (p.type === "tool") {
      h += p.tool === "task" ? 72 : 42;
    } else if (p.type === "reasoning") {
      h += 34;
    } else if (p.type === "patch") {
      h += 34;
    }
  }

  if (bundle.info.error) {
    h += 68;
  }

  return Math.max(48, Math.min(1400, h));
}

/**
 * Returns true when an assistant message contains a `task` subagent tool that
 * can still receive live SSE telemetry updates. Historical completed messages
 * do not need `subagentLiveById` prop updates and stay memoized across ticks.
 */
export function messageHasActiveSubagents(
  bundle: OcMessageBundle,
  streaming: boolean,
  runningBackgroundPartIds?: ReadonlySet<string>
): boolean {
  if (bundle.info.role !== "assistant" || (!streaming && !runningBackgroundPartIds?.size)) return false;
  for (const p of bundle.parts) {
    if (p.type !== "tool" || p.tool !== "task") continue;
    // A background launcher completes immediately, even while its child is busy.
    if (runningBackgroundPartIds?.has(p.id)) return true;
    if (streaming && (p.state.status === "running" || p.state.status === "pending")) return true;
  }
  return false;
}
