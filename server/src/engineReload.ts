/**
 * Idle-safe OpenCode engine config reload.
 *
 * Reloads dispose cached per-directory instances so the next request re-reads
 * the config. Studio deliberately avoids `POST /global/dispose`: in OpenCode
 * 1.19.6 its asynchronous teardown can race with Studio's own status polling,
 * re-creating instances inside a closing scope. Every new prompt in such an
 * instance then aborts instantly with `MessageAbortedError`. Per-directory
 * disposal (`POST /instance/dispose?directory=…`) is the operation that
 * reliably recovers a stale instance, and it never touches unrelated projects.
 *
 * This scheduler replaces all direct dispose calls:
 *  - coalesces many reload requests into one;
 *  - waits until no session is busy (SSE activity tracker);
 *  - waits for a short quiet period after the last event;
 *  - enforces a minimum interval between reloads;
 *  - never aborts a live turn. If the engine stays busy, the reload stays queued.
 */

export interface EngineReloadSchedulerOptions {
  engineUrl: string;
  isBusy: () => boolean;
  getLastEventAt?: () => number | null;
  /** Directories whose cached engine instances should be disposed (per-dir reload). */
  getDirectories?: () => string[];
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: (line: string) => void;
  /** Debounce for coalescing bursts of requests (default 750ms). */
  debounceMs?: number;
  /** Retry interval while sessions are busy (default 5s). */
  retryMs?: number;
  /** Minimum spacing between two successful reloads (default 10s). */
  minReloadIntervalMs?: number;
  /** Quiet period required after the last engine event (default 1.5s). */
  settleMs?: number;
  /** Timeout for the dispose HTTP call (default 15s). */
  requestTimeoutMs?: number;
}

export interface EngineReloadState {
  pendingReasons: string[];
  busy: boolean;
  lastReloadAt: number | null;
  lastReloadReason: string | null;
  lastDeferredAt: number | null;
  reloadCount: number;
}

const MAX_REASONS = 8;
const MAX_DIRECTORIES = 32;

export class EngineReloadScheduler {
  private readonly engineUrl: string;
  private readonly isBusy: () => boolean;
  private readonly getLastEventAt: () => number | null;
  private readonly getDirectories: (() => string[]) | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly debounceMs: number;
  private readonly retryMs: number;
  private readonly minReloadIntervalMs: number;
  private readonly settleMs: number;
  private readonly requestTimeoutMs: number;

  private readonly pending = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private lastReloadAt: number | null = null;
  private lastReloadReason: string | null = null;
  private lastDeferredAt: number | null = null;
  private reloadCount = 0;
  private lastDeferLogAt = 0;

  constructor(options: EngineReloadSchedulerOptions) {
    this.engineUrl = options.engineUrl.replace(/\/+$/, "");
    this.isBusy = options.isBusy;
    this.getLastEventAt = options.getLastEventAt ?? (() => null);
    this.getDirectories = options.getDirectories;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => {});
    this.debounceMs = options.debounceMs ?? 750;
    this.retryMs = options.retryMs ?? 5_000;
    this.minReloadIntervalMs = options.minReloadIntervalMs ?? 10_000;
    this.settleMs = options.settleMs ?? 1_500;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 15_000;
  }

  request(reason: string): void {
    if (this.stopped) return;
    const clean = String(reason || "manual").trim().slice(0, 120) || "manual";
    if (!this.pending.has(clean)) {
      this.pending.add(clean);
      while (this.pending.size > MAX_REASONS) {
        const first = this.pending.values().next().value;
        if (!first) break;
        this.pending.delete(first);
      }
    }
    this.schedule(this.debounceMs);
  }

  getState(): EngineReloadState {
    return {
      pendingReasons: Array.from(this.pending),
      busy: safeBusy(this.isBusy),
      lastReloadAt: this.lastReloadAt,
      lastReloadReason: this.lastReloadReason,
      lastDeferredAt: this.lastDeferredAt,
      reloadCount: this.reloadCount,
    };
  }

  /** Explicit user action (e.g. a "reload now" button): dispose even if busy. */
  async force(reason = "manual-force"): Promise<boolean> {
    this.pending.clear();
    this.clearTimer();
    const ok = await this.dispose(String(reason).slice(0, 120) || "manual-force");
    return ok;
  }

  stop(): void {
    this.stopped = true;
    this.clearTimer();
    this.pending.clear();
  }

  private schedule(delayMs: number): void {
    if (this.stopped || this.timer) return;
    const timer = setTimeout(() => {
      this.timer = null;
      void this.attempt();
    }, Math.max(0, delayMs));
    timer.unref?.();
    this.timer = timer;
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private async attempt(): Promise<void> {
    if (this.stopped || this.pending.size === 0) return;

    if (safeBusy(this.isBusy)) {
      this.lastDeferredAt = this.now();
      const now = this.now();
      if (now - this.lastDeferLogAt > 60_000) {
        this.lastDeferLogAt = now;
        this.log(
          `engine reload deferred (${Array.from(this.pending).join(", ")}): live sessions are running`
        );
      }
      this.schedule(this.retryMs);
      return;
    }

    const now = this.now();
    const lastEventAt = this.getLastEventAt();
    if (lastEventAt && lastEventAt > 0 && now - lastEventAt < this.settleMs) {
      this.schedule(this.settleMs - (now - lastEventAt) + 50);
      return;
    }

    if (this.lastReloadAt && now - this.lastReloadAt < this.minReloadIntervalMs) {
      this.schedule(this.minReloadIntervalMs - (now - this.lastReloadAt));
      return;
    }

    const reasons = Array.from(this.pending);
    this.pending.clear();
    const ok = await this.dispose(reasons.join(", "));
    if (!ok) {
      for (const r of reasons) this.pending.add(r);
      this.schedule(this.retryMs);
    }
  }

  private async dispose(reason: string): Promise<boolean> {
    const directories = safeDirectories(this.getDirectories);
    const ok =
      directories.length > 0
        ? await this.disposeDirectories(directories, reason)
        : await this.disposeAll(reason);
    if (!ok) return false;
    this.lastReloadAt = this.now();
    this.lastReloadReason = reason;
    this.reloadCount += 1;
    this.log(
      directories.length > 0
        ? `engine config reloaded (${reason}) — ${directories.length} instance(s) refreshed, no live sessions were interrupted`
        : `engine config reloaded (${reason}) — no live sessions were interrupted`
    );
    return true;
  }

  /**
   * Dispose instances one directory at a time. This is the same operation that
   * reliably recovers a stale instance (`POST /instance/dispose?directory=…`),
   * and it avoids `POST /global/dispose`, whose async teardown can race with
   * Studio's own status polling and leave the re-created instances with a
   * closed scope (every new prompt then aborts instantly with MessageAbortedError).
   */
  private async disposeDirectories(directories: string[], reason: string): Promise<boolean> {
    const results = await Promise.all(
      directories.map((directory) => this.disposeDirectory(directory, reason))
    );
    return results.every(Boolean);
  }

  private async disposeDirectory(directory: string, reason: string): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    try {
      const res = await this.fetchImpl(
        `${this.engineUrl}/instance/dispose?directory=${encodeURIComponent(directory)}`,
        { method: "POST", signal: controller.signal }
      );
      if (!res.ok) {
        this.log(`engine instance dispose failed (${reason}) [${directory}]: HTTP ${res.status}`);
        return false;
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log(`engine instance dispose failed (${reason}) [${directory}]: ${msg}`);
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  private async disposeAll(reason: string): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    try {
      const res = await this.fetchImpl(`${this.engineUrl}/global/dispose`, {
        method: "POST",
        signal: controller.signal,
      });
      if (!res.ok) {
        this.log(`engine reload failed (${reason}): HTTP ${res.status}`);
        return false;
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log(`engine reload failed (${reason}): ${msg}`);
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}

function safeBusy(fn: () => boolean): boolean {
  try {
    return Boolean(fn());
  } catch {
    // If we cannot determine activity, protect the sessions and defer.
    return true;
  }
}

function safeDirectories(fn: (() => string[]) | undefined): string[] {
  if (!fn) return [];
  try {
    const values = fn();
    if (!Array.isArray(values)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const value of values) {
      const raw = typeof value === "string" ? value.trim() : "";
      if (!raw || seen.has(raw)) continue;
      seen.add(raw);
      out.push(raw);
    }
    return out.slice(0, MAX_DIRECTORIES);
  } catch {
    return [];
  }
}
