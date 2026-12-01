import http, { IncomingMessage, ServerResponse } from "node:http";

interface ChatMessage {
  role?: string;
  content?: unknown;
  [key: string]: unknown;
}

function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part && typeof (part as { text?: unknown }).text === "string") {
          return (part as { text: string }).text;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

/**
 * Normalizes OpenAI-compatible chat payloads for strict local Jinja templates
 * (Qwen3/3.5/3.8, Gemma, Llama in LM Studio / llama.cpp):
 * - Merges all `system` / `developer` messages into a SINGLE `system` message at index 0.
 *   (Prevents `Jinja Exception: System message must be at the beginning.`)
 */
export function normalizeLmStudioChatPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const rawMsgs = payload.messages;
  if (!Array.isArray(rawMsgs) || rawMsgs.length === 0) return payload;

  const systemParts: string[] = [];
  const otherMsgs: ChatMessage[] = [];

  for (const item of rawMsgs) {
    if (!item || typeof item !== "object") continue;
    const msg = item as ChatMessage;
    if (msg.role === "system" || msg.role === "developer") {
      const txt = contentToText(msg.content).trim();
      if (txt) systemParts.push(txt);
    } else {
      otherMsgs.push(msg);
    }
  }

  const normalized: ChatMessage[] = [];
  if (systemParts.length > 0) {
    normalized.push({
      role: "system",
      content: systemParts.join("\n\n"),
    });
  }
  normalized.push(...otherMsgs);

  return {
    ...payload,
    messages: normalized,
  };
}

/**
 * Localhost-only compatibility proxy between OpenCode engine and LM Studio (:1234).
 * Streams SSE token chunks back with zero buffering while fixing multi-system-message
 * Jinja errors on Qwen3/3.8/Gemma local models.
 */
export async function proxyLmStudioCompat(
  req: IncomingMessage,
  res: ServerResponse,
  subPathAndQuery: string,
  lmStudioPort = 1234
): Promise<void> {
  const isChatCompletions =
    req.method === "POST" && subPathAndQuery.startsWith("/chat/completions");

  const headers: http.OutgoingHttpHeaders = { ...req.headers };
  delete headers.host;
  delete headers.connection;
  delete headers["content-length"];

  let bodyBuf: Buffer | null = null;
  if (req.method !== "GET" && req.method !== "HEAD") {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    bodyBuf = Buffer.concat(chunks);

    if (isChatCompletions && bodyBuf.length > 0) {
      try {
        const parsed = JSON.parse(bodyBuf.toString("utf8")) as Record<string, unknown>;
        const fixed = normalizeLmStudioChatPayload(parsed);
        bodyBuf = Buffer.from(JSON.stringify(fixed), "utf8");
      } catch {
        // pass through raw body if not valid JSON
      }
    }
    headers["content-length"] = String(bodyBuf.length);
  }

  const upstream = http.request(
    {
      hostname: "127.0.0.1",
      port: lmStudioPort,
      path: `/v1${subPathAndQuery}`,
      method: req.method,
      headers,
      timeout: 0,
    },
    (upRes) => {
      const respHeaders: http.OutgoingHttpHeaders = { ...upRes.headers };
      const isStream = (upRes.headers["content-type"] || "").includes("text/event-stream");
      if (isStream) {
        respHeaders["cache-control"] = "no-cache, no-transform";
        respHeaders["x-accel-buffering"] = "no";
      }
      res.writeHead(upRes.statusCode || 502, respHeaders);
      if (isStream) {
        res.flushHeaders?.();
        upRes.on("data", (chunk) => {
          if (!res.writableEnded) res.write(chunk);
        });
        upRes.on("end", () => {
          if (!res.writableEnded) res.end();
        });
        upRes.on("error", () => {
          if (!res.writableEnded) res.end();
        });
      } else {
        upRes.pipe(res);
      }
    }
  );

  upstream.on("error", (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { "content-type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          error: {
            message: `LM Studio local server (127.0.0.1:${lmStudioPort}) unreachable: ${err.message}`,
            type: "connection_error",
          },
        })
      );
    } else if (!res.writableEnded) {
      res.end();
    }
  });

  res.on("close", () => {
    if (!res.writableEnded) upstream.destroy();
  });

  if (bodyBuf) upstream.end(bodyBuf);
  else upstream.end();
}
