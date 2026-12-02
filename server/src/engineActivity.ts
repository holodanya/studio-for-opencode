/**
 * Tracks live OpenCode session activity so the Studio never reloads/disposes the
 * engine while an agent turn (or a child subagent) is still running.
 *
 * Primary source: the engine's global SSE stream (`GET /global/event`), which
 * carries `session.status` (busy/retry/idle), `session.idle` and message/part
 * events for every directory. Fallback: `/session/status` polling for the
 * directories we already know about (used when the stream is disconnected).
 *
 * This module is intentionally pure/non-invasive: it never mutates engine state.
 */

export type EngineSessionStatus = "idle" | "busy" | "retry" | "unknown";

export interface EngineActivitySnapshot {
  connected: boolean;
  lastEventAt: number | null;
  busySessionIds: string[];
  trackedSessions: number;
  directories: string[];
}

export interface EngineActivityTrackerOptions {
  engineUrl: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: (line: string) => void;
  /** Poll interval for /session/status self-healing (default 15s). */
  pollIntervalMs?: number;
  /** Delay before reconnecting the SSE stream (default 2s). */
  reconnectMs?: number;
  /** Maximum number of directories polled per tick (default 8). */
  maxPollDirectories?: number;
  /** Extra listener for every engine event (e.g. per-chat Full Access approver). */
  onEvent?: (evt: Record<string, unknown>, directory?: string) => void;
}

interface TrackedSession {
  status: EngineSessionStatus;
  activityAt: number;
  directory?: string;
}

const DEFAULT_POLL_INTERVAL_MS = 15_000;
const DEFAULT_RECONNECT_MS = 2_000;
const DEFAULT_MAX_POLL_DIRS = 8;
const UNKNOWN_RECENT_ACTIVITY_MS = 10_000;

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (!signal || signal.aborted) {
      const t = setTimeout(resolve, ms);
      t.unref?.();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export class EngineActivityTracker {
  private readonly engineUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly pollIntervalMs: number;
  private readonly reconnectMs: number;
  private readonly maxPollDirectories: number;
  private readonly onEvent?: (evt: Record<string, unknown>, directory?: string) => void;

  private readonly sessions = new Map<string, TrackedSession>();
  private readonly directories = new Set<string>();

  private controller: AbortController | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private started = false;
  private stopped = false;
  private connected = false;
  private lastEventAt: number | null = null;

  constructor(options: EngineActivityTrackerOptions) {
    this.engineUrl = options.engineUrl.replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => {});
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.reconnectMs = options.reconnectMs ?? DEFAULT_RECONNECT_MS;
    this.maxPollDirectories = options.maxPollDirectories ?? DEFAULT_MAX_POLL_DIRS;
    this.onEvent = options.onEvent;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.stopped = false;
    void this.connectLoop();
    this.schedulePoll();
    this.log("activity-tracker started");
  }

  stop(): void {
    this.stopped = true;
    this.started = false;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.controller?.abort();
    this.controller = null;
    this.connected = false;
  }

  /** Register a directory so status polling can cover it even if we missed its session event. */
  registerDirectory(directory: string): void {
    const dir = String(directory || "").trim();
    if (!dir) return;
    this.directories.add(dir);
  }

  /** Force-record a status (used by tests and by callers that already know the state). */
  markSessionStatus(sessionId: string, status: EngineSessionStatus, directory?: string): void {
    const sid = String(sessionId || "").trim();
    if (!sid) return;
    this.applyStatus(sid, status, directory, this.now());
  }

  getLastEventAt(): number | null {
    return this.lastEventAt;
  }

  /**
   * Conservative busy check: any busy/retry session, or a session with recent
   * activity whose final state we haven't observed yet. If the tracker never
   * connected and knows nothing, we treat the engine as busy (fail-safe: an
   * unnecessary deferred reload is always better than killing a live turn).
   */
  isBusy(): boolean {
    const now = this.now();
    let sawStatus = false;
    for (const s of this.sessions.values()) {
      sawStatus = true;
      if (s.status === "busy" || s.status === "retry") return true;
      if (s.status === "unknown" && now - s.activityAt <= UNKNOWN_RECENT_ACTIVITY_MS) return true;
    }
    if (!this.connected && !sawStatus) return true;
    return false;
  }

  getSnapshot(): EngineActivitySnapshot {
    const busy: string[] = [];
    for (const [sid, s] of this.sessions.entries()) {
      if (s.status === "busy" || s.status === "retry") busy.push(sid);
    }
    return {
      connected: this.connected,
      lastEventAt: this.lastEventAt,
      busySessionIds: busy,
      trackedSessions: this.sessions.size,
      directories: Array.from(this.directories).slice(0, 24),
    };
  }

  private schedulePoll(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.pollStatuses();
    }, this.pollIntervalMs);
    this.pollTimer.unref?.();
  }

  private applyStatus(
    sessionId: string,
    status: EngineSessionStatus,
    directory: string | undefined,
    at: number
  ): void {
    const prev = this.sessions.get(sessionId);
    const next: TrackedSession = {
      status,
      activityAt: at,
      directory: directory || prev?.directory,
    };
    this.sessions.set(sessionId, next);
    if (next.directory) this.directories.add(next.directory);
    if (this.sessions.size > 400) {
      // Bound memory: drop the oldest non-busy sessions.
      const sorted = Array.from(this.sessions.entries()).sort(
        (a, b) => a[1].activityAt - b[1].activityAt
      );
      for (const [sid, s] of sorted) {
        if (this.sessions.size <= 300) break;
        if (s.status === "busy" || s.status === "retry") continue;
        this.sessions.delete(sid);
      }
    }
  }

  private async pollStatuses(): Promise<void> {
    if (this.stopped) return;
    const dirs = new Set<string>();
    for (const s of this.sessions.values()) {
      if (s.directory) dirs.add(s.directory);
    }
    if (!this.connected) {
      for (const d of this.directories) dirs.add(d);
    }
    const targets = Array.from(dirs).slice(0, this.maxPollDirectories);
    if (targets.length === 0) return;

    for (const dir of targets) {
      if (this.stopped) return;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2500);
        const res = await this.fetchImpl(
          `${this.engineUrl}/session/status?directory=${encodeURIComponent(dir)}`,
          { signal: controller.signal }
        ).finally(() => clearTimeout(timer));
        if (!res.ok) continue;
        const map = (await res.json()) as Record<string, { type?: string } | undefined>;
        if (!map || typeof map !== "object") continue;
        const at = this.now();
        for (const [sid, status] of Object.entries(map)) {
          const type = String(status?.type || "").toLowerCase();
          if (type === "busy") this.applyStatus(sid, "busy", dir, at);
          else if (type === "retry") this.applyStatus(sid, "retry", dir, at);
          else if (type === "idle") this.applyStatus(sid, "idle", dir, at);
        }
      } catch {
        // Polling is best-effort; SSE remains the primary signal.
      }
    }
  }

  private async connectLoop(): Promise<void> {
    while (!this.stopped) {
      const controller = new AbortController();
      this.controller = controller;
      try {
        const res = await this.fetchImpl(`${this.engineUrl}/global/event`, {
          headers: { accept: "text/event-stream" },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          throw new Error(`HTTP ${res.status}`);
        }
        this.connected = true;
        this.log("activity-tracker connected to /global/event");

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!this.stopped) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let sep = buffer.indexOf("\n\n");
          while (sep !== -1) {
            const frame = buffer.slice(0, sep);
            buffer = buffer.slice(sep + 2);
            this.consumeFrame(frame);
            sep = buffer.indexOf("\n\n");
          }
          if (buffer.length > 2_000_000) buffer = buffer.slice(-100_000);
        }
      } catch (err) {
        if (!this.stopped && controller.signal.aborted === false) {
          const msg = err instanceof Error ? err.message : String(err);
          this.log(`activity-tracker stream error: ${msg}`);
        }
      } finally {
        this.connected = false;
        if (this.controller === controller) this.controller = null;
        try {
          controller.abort();
        } catch {
          // ignore
        }
      }
      if (this.stopped) break;
      await abortableDelay(this.reconnectMs);
    }
  }

  private consumeFrame(frame: string): void {
    for (const rawLine of frame.split("\n")) {
      const line = rawLine.trimStart();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const parsed = JSON.parse(payload) as Record<string, unknown>;
        const evt =
          parsed && typeof parsed === "object" && parsed.payload && typeof parsed.payload === "object"
            ? (parsed.payload as Record<string, unknown>)
            : parsed;
        this.handleEvent(evt);
        if (this.onEvent) {
          const dir =
            parsed && typeof parsed.directory === "string" ? (parsed.directory as string) : undefined;
          try {
            this.onEvent(evt, dir);
          } catch {
            // listener errors must never break the stream
          }
        }
      } catch {
        // Ignore malformed frames; the stream is best-effort.
      }
    }
  }

  private handleEvent(evt: Record<string, unknown>): void {
    const type = typeof evt.type === "string" ? evt.type : "";
    if (!type || type === "server.connected" || type === "server.heartbeat") return;
    const props =
      evt.properties && typeof evt.properties === "object"
        ? (evt.properties as Record<string, unknown>)
        : {};
    const at = this.now();
    this.lastEventAt = at;

    if (type === "session.created" || type === "session.updated") {
      const info =
        props.info && typeof props.info === "object"
          ? (props.info as Record<string, unknown>)
          : null;
      const sid = typeof info?.id === "string" ? info.id : "";
      if (!sid) return;
      const dir = typeof info?.directory === "string" ? info.directory : undefined;
      const prev = this.sessions.get(sid);
      if (prev) {
        prev.activityAt = at;
        if (dir) {
          prev.directory = dir;
          this.directories.add(dir);
        }
      } else {
        this.sessions.set(sid, { status: "unknown", activityAt: at, directory: dir });
        if (dir) this.directories.add(dir);
      }
      return;
    }

    if (type === "session.deleted") {
      const info =
        props.info && typeof props.info === "object"
          ? (props.info as Record<string, unknown>)
          : null;
      const sid = typeof info?.id === "string" ? info.id : typeof props.sessionID === "string" ? props.sessionID : "";
      if (sid) this.sessions.delete(sid);
      return;
    }

    if (type === "session.status") {
      const sid = typeof props.sessionID === "string" ? props.sessionID : "";
      const status =
        props.status && typeof props.status === "object"
          ? (props.status as Record<string, unknown>)
          : null;
      const state = typeof status?.type === "string" ? status.type.toLowerCase() : "";
      if (!sid) return;
      if (state === "busy") this.applyStatus(sid, "busy", undefined, at);
      else if (state === "retry") this.applyStatus(sid, "retry", undefined, at);
      else if (state === "idle") this.applyStatus(sid, "idle", undefined, at);
      return;
    }

    if (type === "session.idle") {
      const sid = typeof props.sessionID === "string" ? props.sessionID : "";
      if (sid) this.applyStatus(sid, "idle", undefined, at);
      return;
    }

    if (type === "message.updated") {
      const info =
        props.info && typeof props.info === "object"
          ? (props.info as Record<string, unknown>)
          : null;
      const sid = typeof info?.sessionID === "string" ? info.sessionID : "";
      if (!sid || info?.role !== "assistant") return;
      const finished = Boolean(info.time && (info.time as Record<string, unknown>).completed) || Boolean(info.error);
      if (finished) this.applyStatus(sid, "idle", undefined, at);
      else this.applyStatus(sid, "busy", undefined, at);
      return;
    }

    if (type === "message.part.updated" || type === "message.part.delta") {
      const part =
        props.part && typeof props.part === "object" ? (props.part as Record<string, unknown>) : null;
      const sid =
        typeof props.sessionID === "string"
          ? props.sessionID
          : typeof part?.sessionID === "string"
            ? part.sessionID
            : "";
      if (!sid) return;
      const existing = this.sessions.get(sid);
      if (existing) existing.activityAt = at;
      return;
    }
  }
}
