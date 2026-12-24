import { MachineTarget } from "./types";

export interface OcEventEnvelope {
  type: string;
  properties: Record<string, unknown>;
}

/**
 * Connects to OpenCode's directory-scoped SSE stream via Studio Gateway
 * (either local machine or federated peer machine) with automatic backoff reconnect.
 */
export function subscribeOpenCodeEvents(
  directory: string,
  onEvent: (event: OcEventEnvelope) => void,
  onStateChange: (connected: boolean) => void,
  machine: MachineTarget = "local"
): () => void {
  let closed = false;
  let es: EventSource | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;

  const prefix = machine === "peer" ? "/api/peer" : "/api";

  const connect = () => {
    if (closed) return;
    const url = `${prefix}/oc/event?directory=${encodeURIComponent(directory)}`;
    es = new EventSource(url);

    es.onopen = () => {
      attempt = 0;
      onStateChange(true);
    };

    es.onmessage = (msg) => {
      if (!msg.data) return;
      try {
        const parsed = JSON.parse(msg.data) as Record<string, unknown>;
        const evt =
          parsed.payload && typeof parsed.payload === "object"
            ? (parsed.payload as OcEventEnvelope)
            : (parsed as unknown as OcEventEnvelope);
        if (evt && typeof evt.type === "string") {
          onEvent(evt);
        }
      } catch {
        // Ignore keepalive / malformed chunk
      }
    };

    es.onerror = () => {
      onStateChange(false);
      es?.close();
      es = null;
      if (closed) return;
      const delay = Math.min(8000, 750 * Math.pow(1.6, attempt));
      attempt++;
      retryTimer = setTimeout(connect, delay);
    };
  };

  connect();

  return () => {
    closed = true;
    onStateChange(false);
    if (retryTimer) clearTimeout(retryTimer);
    es?.close();
  };
}
