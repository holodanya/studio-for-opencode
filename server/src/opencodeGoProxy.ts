import http, { IncomingMessage, ServerResponse } from "node:http";
import https from "node:https";
import { URL } from "node:url";
import {
  getGoPoolStatus,
  markGoPoolKeyAuthError,
  markGoPoolKeyExhausted,
  pickGoPoolKey,
} from "./opencodeGoPool.js";
import { tryNanoGptFallback, type NanoGptFallbackOptions } from "./nanoGptFallback.js";

/**
 * Local OpenCode Go failover proxy.
 *
 * The `opencode-go-pool` plugin rewrites every `opencode-go` model URL to the
 * local proxy while preserving the per-model path (`/openai/v1`, `/anthropic/v1`, …).
 * This proxy forwards each request to the real upstream with the first healthy
 * pool key. On 401/402/429 it marks that key and retries with the next key
 * before any bytes are sent. A 403 is request/model/path-specific, not proof
 * that the subscription key is dead, so it is retried with the next key but
 * never poisons the pool.
 */

export interface OpenCodeGoProxyOptions {
  /** Upstream base, e.g. https://opencode.ai/inference/go (tests use a local http server). */
  upstreamBase?: string;
  /** Defaults to global fetch-compatible console logging. */
  log?: (line: string) => void;
  /** NanoGPT fallback when every Go key is exhausted/rejected or Go is unreachable. */
  nanoGpt?: NanoGptFallbackOptions;
}

const DEFAULT_UPSTREAM = "https://opencode.ai/inference/go";
const MAX_ERROR_BODY = 64 * 1024;
const RETRYABLE_STATUS = new Set([401, 402, 403, 429]);
const DEFAULT_EXHAUST_MS = 5 * 60_000;
/** Failures after which the NanoGPT fallback is tried (403 is request-specific, so it is not). */
const FALLBACK_STATUS = new Set([401, 402, 429]);

function isRetryable(status: number): boolean {
  return RETRYABLE_STATUS.has(status);
}

function retryAfterMs(headers: http.IncomingHttpHeaders): number {
  const raw = headers["retry-after"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return DEFAULT_EXHAUST_MS;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(1_000, date - Date.now());
  return DEFAULT_EXHAUST_MS;
}

async function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  if (req.method === "GET" || req.method === "HEAD") return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function copyRequestHeaders(
  req: IncomingMessage,
  key: string,
  bodyLength: number,
  targetPath: string
): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = { ...req.headers };
  delete headers.host;
  delete headers.authorization;
  delete headers.connection;
  delete headers["content-length"];
  delete headers["transfer-encoding"];
  delete headers["x-api-key"];
  delete headers["x-goog-api-key"];

  // Auth header style depends on the model's wire protocol:
  //  - Anthropic routes (minimax-m3, qwen4-max, …) use x-api-key;
  //  - Google routes (gemini-4-argon) use x-goog-api-key;
  //  - everything else (OpenAI-compatible) uses Authorization: Bearer.
  if (targetPath.includes("/anthropic/")) {
    headers["x-api-key"] = key;
  } else if (targetPath.includes("/google/")) {
    headers["x-goog-api-key"] = key;
  } else {
    headers.authorization = `Bearer ${key}`;
  }
  if (bodyLength > 0) headers["content-length"] = String(bodyLength);
  return headers;
}

function sendAllExhausted(res: ServerResponse): void {
  if (res.writableEnded) return;
  const status = getGoPoolStatus();
  const body = JSON.stringify({
    error: {
      message:
        "All OpenCode Go subscriptions are exhausted. Add/refresh a key or wait for the reset.",
      type: "quota_exhausted",
      nextResetAt: status.nextResetAt,
    },
  });
  res.writeHead(429, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(body);
}

function sendUpstreamFailure(res: ServerResponse, message: string): void {
  if (res.writableEnded) return;
  res.writeHead(502, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ error: { message, type: "upstream_error" } }));
}

export async function proxyOpenCodeGo(
  req: IncomingMessage,
  res: ServerResponse,
  subPathAndQuery: string,
  options: OpenCodeGoProxyOptions = {}
): Promise<void> {
  const log = options.log ?? ((line: string) => console.log(`[go-pool] ${line}`));
  const upstreamBase = (options.upstreamBase || DEFAULT_UPSTREAM).replace(/\/+$/, "");
  const subPath = subPathAndQuery.startsWith("/") ? subPathAndQuery : `/${subPathAndQuery}`;

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  let target: URL;
  try {
    target = new URL(upstreamBase + subPath);
  } catch {
    sendUpstreamFailure(res, "Invalid OpenCode Go proxy target");
    return;
  }

  const body = await readRequestBody(req);
  const attempted = new Set<string>();
  let lastNetworkError: string | null = null;
  let lastFailure: { status: number; body: string } | null = null;

  for (let attempt = 0; attempt < 6; attempt++) {
    const key = pickGoPoolKey(attempted);
    if (!key) {
      if (
        (!lastFailure || FALLBACK_STATUS.has(lastFailure.status)) &&
        (await tryNanoGptFallback(req, res, subPath, body, log, options.nanoGpt))
      ) {
        return;
      }
      if (lastFailure) {
        res.writeHead(lastFailure.status, {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        });
        res.end(
          lastFailure.body ||
            JSON.stringify({
              error: {
                message: `OpenCode Go upstream returned ${lastFailure.status}`,
                type: "upstream_error",
              },
            })
        );
        return;
      }
      log("all keys exhausted");
      sendAllExhausted(res);
      return;
    }
    attempted.add(key.id);

    const result = await new Promise<
      | { kind: "stream"; upstream: http.IncomingMessage }
      | { kind: "retry"; status: number; body: string; retryAfterMs: number }
      | { kind: "pass"; status: number; headers: http.IncomingHttpHeaders; body: Buffer }
      | { kind: "network"; error: string }
    >((resolve) => {
      const onClientClose = () => {
        if (!res.writableEnded) upstream.destroy();
      };
      const finish = (
        outcome:
          | { kind: "stream"; upstream: http.IncomingMessage }
          | { kind: "retry"; status: number; body: string; retryAfterMs: number }
          | { kind: "pass"; status: number; headers: http.IncomingHttpHeaders; body: Buffer }
          | { kind: "network"; error: string }
      ) => {
        if (outcome.kind !== "stream") {
          res.off("close", onClientClose);
        }
        resolve(outcome);
      };

      const transport = target.protocol === "https:" ? https : http;
      const upstream = transport.request(
        {
          protocol: target.protocol,
          hostname: target.hostname,
          port: target.port || (target.protocol === "https:" ? 443 : 80),
          path: target.pathname + target.search,
          method: req.method,
          headers: copyRequestHeaders(req, key.key, body.length, target.pathname),
          timeout: 0,
        },
        (upRes) => {
          const status = upRes.statusCode || 502;
          if (status >= 200 && status < 300) {
            finish({ kind: "stream", upstream: upRes });
            return;
          }
          if (isRetryable(status)) {
            const chunks: Buffer[] = [];
            let total = 0;
            upRes.on("data", (chunk: Buffer) => {
              if (total < MAX_ERROR_BODY) {
                const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                chunks.push(buf);
                total += buf.length;
              }
            });
            upRes.on("end", () => {
              finish({
                kind: "retry",
                status,
                body: Buffer.concat(chunks).toString("utf8"),
                retryAfterMs: retryAfterMs(upRes.headers),
              });
            });
            upRes.on("error", () =>
              finish({
                kind: "retry",
                status,
                body: "",
                retryAfterMs: retryAfterMs(upRes.headers),
              })
            );
            return;
          }
          const chunks: Buffer[] = [];
          upRes.on("data", (chunk: Buffer) =>
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
          );
          upRes.on("end", () =>
            finish({
              kind: "pass",
              status,
              headers: upRes.headers,
              body: Buffer.concat(chunks),
            })
          );
          upRes.on("error", () =>
            finish({ kind: "network", error: "upstream response error" })
          );
        }
      );

      upstream.on("error", (err) => {
        finish({ kind: "network", error: err.message });
      });
      upstream.on("timeout", () => {
        upstream.destroy(new Error("upstream timeout"));
      });
      res.once("close", onClientClose);
      if (body.length > 0) upstream.end(body);
      else upstream.end();
    });

    if (result.kind === "stream") {
      const upstream = result.upstream;
      const headers: http.OutgoingHttpHeaders = { ...upstream.headers };
      const isStream = String(upstream.headers["content-type"] || "").includes("text/event-stream");
      if (isStream) {
        headers["cache-control"] = "no-cache, no-transform";
        headers["x-accel-buffering"] = "no";
      }
      res.writeHead(upstream.statusCode || 200, headers);
      if (isStream) res.flushHeaders?.();
      upstream.pipe(res);
      upstream.on("end", () => {
        if (!res.writableEnded) res.end();
      });
      upstream.on("error", () => {
        if (!res.writableEnded) res.end();
      });
      upstream.on("aborted", () => {
        if (!res.writableEnded) res.end();
      });
      log(`key=${key.id} status=${upstream.statusCode || 200} stream=${isStream}`);
      return;
    }

    if (result.kind === "retry") {
      if (result.status === 401) {
        markGoPoolKeyAuthError(key.id, `HTTP ${result.status} from OpenCode Go`);
      } else if (result.status === 402 || result.status === 429) {
        markGoPoolKeyExhausted(
          key.id,
          Date.now() + result.retryAfterMs,
          `HTTP ${result.status} quota/rate limit`
        );
      } else if (result.status === 403) {
        // A 403 can be caused by the endpoint/model/path or a temporary WAF
        // rule; it is not evidence that the subscription key is exhausted.
        log(`key=${key.id} status=403 -> next key (key not marked exhausted)`);
      }
      lastFailure = { status: result.status, body: result.body };
      log(`key=${key.id} status=${result.status} -> failover`);
      continue;
    }

    if (result.kind === "pass") {
      res.writeHead(result.status, result.headers);
      res.end(result.body);
      log(`key=${key.id} status=${result.status} (passthrough)`);
      return;
    }

    lastNetworkError = result.error;
    log(`key=${key.id} network error: ${result.error}`);
  }

  if (
    (!lastFailure || FALLBACK_STATUS.has(lastFailure.status)) &&
    (await tryNanoGptFallback(req, res, subPath, body, log, options.nanoGpt))
  ) {
    return;
  }

  if (lastFailure) {
    res.writeHead(lastFailure.status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    });
    res.end(
      lastFailure.body ||
        JSON.stringify({
          error: {
            message: `OpenCode Go upstream returned ${lastFailure.status}`,
            type: "upstream_error",
          },
        })
    );
    return;
  }

  sendUpstreamFailure(res, lastNetworkError || "OpenCode Go upstream unreachable");
}
