import type { OcEventEnvelope } from "./sse";

/**
 * Returns true for high-frequency streaming text/reasoning events that can be
 * safely coalesced into a single animation-frame React commit without delaying
 * interactive or terminal state transitions (permissions, questions, idle, tools).
 */
export function isCoalescableSessionEvent(evt: OcEventEnvelope): boolean {
  if (evt.type === "message.part.delta") return true;
  if (evt.type === "message.part.updated") {
    const part = evt.properties?.part as { type?: string; synthetic?: boolean } | undefined;
    // Synthetic task results arrive once, immediately after the user envelope.
    // Waiting a frame lets the empty envelope overwrite the only completion.
    if (part?.synthetic) return false;
    return part?.type === "text" || part?.type === "reasoning";
  }
  return false;
}

export interface FrameBatcherOptions<T> {
  onFlush: (value: T) => void;
  scheduleFrame?: (cb: () => void) => number;
  cancelFrame?: (id: number) => void;
}

export interface FrameBatcher<T> {
  push: (value: T, coalesce: boolean) => void;
  flushNow: () => void;
  dispose: () => void;
}

function defaultScheduleFrame(cb: () => void): number {
  if (typeof requestAnimationFrame === "function") {
    return requestAnimationFrame(() => cb());
  }
  return setTimeout(cb, 16) as unknown as number;
}

function defaultCancelFrame(id: number): void {
  if (typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(id);
  } else {
    clearTimeout(id);
  }
}

/**
 * Coalesces rapid streaming updates to at most one React state commit per
 * animation frame while flushing immediately whenever a non-coalescable
 * event arrives (preserving strict ordering and zero latency on user-facing
 * prompts, tool updates, or turn completion).
 */
export function createFrameBatcher<T>(options: FrameBatcherOptions<T>): FrameBatcher<T> {
  const schedule = options.scheduleFrame ?? defaultScheduleFrame;
  const cancel = options.cancelFrame ?? defaultCancelFrame;

  let pending = false;
  let latestValue!: T;
  let frameId: number | null = null;
  let disposed = false;

  const flushNow = () => {
    if (disposed || !pending) return;
    if (frameId !== null) {
      cancel(frameId);
      frameId = null;
    }
    pending = false;
    const value = latestValue;
    options.onFlush(value);
  };

  const push = (value: T, coalesce: boolean) => {
    if (disposed) return;
    latestValue = value;
    pending = true;

    if (!coalesce) {
      flushNow();
      return;
    }

    if (frameId === null) {
      frameId = schedule(() => {
        frameId = null;
        if (!disposed && pending) {
          pending = false;
          options.onFlush(latestValue);
        }
      });
    }
  };

  const dispose = () => {
    disposed = true;
    pending = false;
    if (frameId !== null) {
      cancel(frameId);
      frameId = null;
    }
  };

  return { push, flushNow, dispose };
}
