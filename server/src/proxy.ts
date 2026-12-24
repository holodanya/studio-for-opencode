import http from "node:http";
import { IncomingMessage, ServerResponse } from "node:http";

const COLD_INIT_READONLY_PATHS = new Set([
  "/provider",
  "/provider/auth",
  "/mcp",
  "/config",
  "/agent",
]);

/**
 * In OpenCode 1.19.6, aborting an in-flight cold `Instance.state()` bootstrap
 * request can poison that directory's cached instance state with HTTP 499.
 * For idempotent read-only catalog/metadata probes, let the upstream finish
 * initializing cleanly even if the browser/UI timed out or navigated away.
 */
export function shouldPreserveUpstreamOnClientClose(
  method: string | undefined,
  targetPathAndQuery: string
): boolean {
  if ((method || "GET").toUpperCase() !== "GET") return false;
  const q = targetPathAndQuery.indexOf("?");
  const pathname = q >= 0 ? targetPathAndQuery.slice(0, q) : targetPathAndQuery;
  return COLD_INIT_READONLY_PATHS.has(pathname);
}

/**
 * Proxies HTTP and Server-Sent Events (/event, /global/event) transparently
 * to the local OpenCode engine without buffering SSE chunks.
 */
export function proxyToOpenCode(
  req: IncomingMessage,
  res: ServerResponse,
  engineHost: string,
  enginePort: number,
  targetPathAndQuery: string,
  extraHeaders?: http.OutgoingHttpHeaders
): void {
  const preserveUpstream = shouldPreserveUpstreamOnClientClose(req.method, targetPathAndQuery);
  const isSse =
    targetPathAndQuery.startsWith("/event") ||
    targetPathAndQuery.startsWith("/global/event") ||
    targetPathAndQuery.includes("/oc/event") ||
    targetPathAndQuery.includes("/oc/global/event") ||
    (req.headers.accept || "").includes("text/event-stream");

  const headers: http.OutgoingHttpHeaders = { ...req.headers };
  delete headers.host;
  delete headers.connection;
  delete headers.cookie;
  delete headers.authorization;
  if (extraHeaders) {
    Object.assign(headers, extraHeaders);
  }
  if (isSse) {
    headers["accept"] = "text/event-stream";
    headers["cache-control"] = "no-cache";
  }

  const isLongPoll =
    isSse ||
    targetPathAndQuery.includes("/oauth/callback") ||
    targetPathAndQuery.includes("/summarize");

  const upstream = http.request(
    {
      hostname: engineHost,
      port: enginePort,
      path: targetPathAndQuery,
      method: req.method,
      headers,
      timeout: isLongPoll ? 0 : 120_000,
    },
    (upRes) => {
      const respHeaders: http.OutgoingHttpHeaders = { ...upRes.headers };
      delete respHeaders["access-control-allow-origin"];

      if (isSse || (upRes.headers["content-type"] || "").includes("text/event-stream")) {
        respHeaders["cache-control"] = "no-cache, no-transform";
        respHeaders["connection"] = "keep-alive";
        respHeaders["x-accel-buffering"] = "no";
        res.writeHead(upRes.statusCode || 200, respHeaders);
        res.flushHeaders?.();
        upRes.on("data", (chunk) => {
          if (!res.writableEnded) {
            res.write(chunk);
          }
        });
        upRes.on("end", () => {
          if (!res.writableEnded) res.end();
        });
        upRes.on("error", () => {
          if (!res.writableEnded) res.end();
        });
        return;
      }

      if (res.writableEnded || res.destroyed) {
        upRes.resume();
        return;
      }

      res.writeHead(upRes.statusCode || 502, respHeaders);
      upRes.pipe(res);
    }
  );

  upstream.on("error", (err) => {
    if (!res.headersSent && !res.destroyed && !res.writableEnded) {
      res.writeHead(502, { "content-type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          error: "OpenCode engine unreachable",
          detail: err.message,
        })
      );
    } else if (!res.writableEnded) {
      res.end();
    }
  });

  res.on("close", () => {
    if (!res.writableEnded && !preserveUpstream) {
      upstream.destroy();
    }
  });

  if (req.method === "GET" || req.method === "HEAD") {
    upstream.end();
  } else {
    req.pipe(upstream);
  }
}
