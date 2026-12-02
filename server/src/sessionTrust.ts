/**
 * Per-chat Full Access.
 *
 * Trust mode (ask / auto-review / full-access) is stored per chat in
 * `session-prefs.json` (`trustMode`). The engine's global permission config
 * always stays on the "ask" baseline, so one chat switching to Full Access no
 * longer opens everything for every other chat (split view bug).
 *
 * This approver watches the engine's global event stream and replies "once" to
 * every `permission.asked` whose ROOT chat (the session itself, or the top-level
 * parent of a subagent child session) is in `full-access`. It runs in the
 * gateway, so a Full Access chat keeps going even when it is not open in any pane.
 */

export type TrustModeValue = "ask" | "auto-review" | "full-access";

export interface SessionTrustApproverOptions {
  engineUrl: string;
  /** Returns the chat's stored trust mode (undefined = no per-chat setting). */
  getTrustMode: (sessionId: string) => TrustModeValue | undefined;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
}

interface SessionLink {
  parentId: string | null;
  directory?: string;
}

const MAX_DEPTH = 8;
const MAX_LINKS = 2000;
const MAX_HANDLED = 500;

export class SessionTrustApprover {
  private readonly engineUrl: string;
  private readonly getTrustMode: SessionTrustApproverOptions["getTrustMode"];
  private readonly fetchImpl: typeof fetch;
  private readonly log: (line: string) => void;
  private readonly links = new Map<string, SessionLink>();
  private readonly handled = new Set<string>();

  constructor(options: SessionTrustApproverOptions) {
    this.engineUrl = options.engineUrl.replace(/\/+$/, "");
    this.getTrustMode = options.getTrustMode;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.log = options.log ?? (() => {});
  }

  private rememberLink(sid: string, link: SessionLink): void {
    if (this.links.has(sid)) this.links.delete(sid);
    this.links.set(sid, link);
    if (this.links.size > MAX_LINKS) {
      const oldest = this.links.keys().next().value;
      if (oldest !== undefined) this.links.delete(oldest);
    }
  }

  private markHandled(requestId: string): void {
    if (this.handled.has(requestId)) this.handled.delete(requestId);
    this.handled.add(requestId);
    if (this.handled.size > MAX_HANDLED) {
      const oldest = this.handled.values().next().value;
      if (oldest !== undefined) this.handled.delete(oldest);
    }
  }

  /** Feed one engine event (already unwrapped from the global envelope). */
  handleEvent(evt: Record<string, unknown>, frameDirectory?: string): void {
    const type = typeof evt.type === "string" ? evt.type : "";
    const props =
      evt.properties && typeof evt.properties === "object"
        ? (evt.properties as Record<string, unknown>)
        : {};
    if (type === "session.created" || type === "session.updated") {
      const info =
        props.info && typeof props.info === "object" ? (props.info as Record<string, unknown>) : null;
      const sid = typeof info?.id === "string" ? info.id : "";
      if (!sid) return;
      this.rememberLink(sid, {
        parentId: typeof info?.parentID === "string" && info.parentID ? info.parentID : null,
        directory:
          typeof info?.directory === "string" ? info.directory : frameDirectory || undefined,
      });
      return;
    }
    if (type === "session.deleted") {
      const info =
        props.info && typeof props.info === "object" ? (props.info as Record<string, unknown>) : null;
      if (typeof info?.id === "string") this.links.delete(info.id);
      return;
    }
    if (type === "permission.asked") {
      const id = typeof props.id === "string" ? props.id : "";
      const sid = typeof props.sessionID === "string" ? props.sessionID : "";
      if (!id || !sid || this.handled.has(id)) return;
      void this.maybeApprove(id, sid, frameDirectory);
      return;
    }
    if (type === "permission.replied") {
      const id = typeof props.requestID === "string" ? props.requestID : "";
      if (id) this.handled.delete(id);
    }
  }

  /** Walks child → parent links to the top-level chat (fetching unknown sessions). */
  async resolveRoot(sessionId: string, directory?: string): Promise<string[]> {
    const chain: string[] = [];
    let cur: string | null = sessionId;
    while (cur && chain.length < MAX_DEPTH) {
      chain.push(cur);
      let link = this.links.get(cur);
      if (!link) {
        link = await this.fetchLink(cur, directory);
        if (!link) break;
        this.rememberLink(cur, link);
      }
      cur = link.parentId;
    }
    return chain;
  }

  private async fetchLink(sessionId: string, directory?: string): Promise<SessionLink | undefined> {
    try {
      const q = directory ? `?directory=${encodeURIComponent(directory)}` : "";
      const res = await this.fetchImpl(
        `${this.engineUrl}/session/${encodeURIComponent(sessionId)}${q}`
      );
      if (!res.ok) return undefined;
      const info = (await res.json()) as Record<string, unknown>;
      return {
        parentId: typeof info?.parentID === "string" && info.parentID ? info.parentID : null,
        directory: typeof info?.directory === "string" ? info.directory : directory,
      };
    } catch {
      return undefined;
    }
  }

  private async maybeApprove(requestId: string, sessionId: string, directory?: string) {
    const chain = await this.resolveRoot(sessionId, directory);
    // Nearest explicit setting wins (a child never has one today, the root chat does).
    let mode: TrustModeValue | undefined;
    for (const sid of chain) {
      mode = this.getTrustMode(sid);
      if (mode) break;
    }
    if (mode !== "full-access" || this.handled.has(requestId)) return;
    this.markHandled(requestId);
    const dir = directory || this.links.get(sessionId)?.directory;
    try {
      const q = dir ? `?directory=${encodeURIComponent(dir)}` : "";
      const res = await this.fetchImpl(
        `${this.engineUrl}/permission/${encodeURIComponent(requestId)}/reply${q}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ reply: "once" }),
        }
      );
      if (!res.ok) {
        this.handled.delete(requestId);
        this.log(
          `trust: auto-approve rejected for ${requestId} (HTTP ${res.status}); released for retry`
        );
        return;
      }
      this.log(
        `trust: auto-approved ${requestId} for full-access chat ${chain[chain.length - 1]} (HTTP ${res.status})`
      );
    } catch (err) {
      this.handled.delete(requestId);
      this.log(`trust: auto-approve failed ${requestId}: ${err instanceof Error ? err.message : err}`);
    }
  }
}

export function normalizeTrustMode(value: unknown): TrustModeValue | undefined {
  return value === "ask" || value === "auto-review" || value === "full-access" ? value : undefined;
}
