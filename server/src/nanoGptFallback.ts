import http, { IncomingMessage, ServerResponse } from "node:http";
import https from "node:https";
import { URL } from "node:url";
import { loadOpenCodeAuthEntries } from "./quotas.js";

/**
 * NanoGPT fallback for the OpenCode Go proxy.
 *
 * When every OpenCode Go key is exhausted (402/429), rejected (401) or the
 * upstream is unreachable, the request is replayed once against NanoGPT with
 * the equivalent subscription-included model. NanoGPT speaks both wire formats
 * OpenCode Go uses (OpenAI chat completions and Anthropic messages), so only
 * the URL, auth header and `model` field change. Disabled with
 * STUDIO_NANOGPT_FALLBACK=0 or when no `nano-gpt` key is stored in OpenCode auth.
 */

export const NANO_GPT_DEFAULT_BASE = "https://api.nano-gpt.com/api";

/** OpenCode Go model id -> NanoGPT model id (all included in the NanoGPT subscription). */
export const NANO_GPT_FALLBACK_MODELS: Record<string, string> = {
  "deepseek-v4-pro": "deepseek/deepseek-v4-pro-0813:thinking",
  "deepseek-v4.1-flash": "deepseek/deepseek-v4.1-flash-1017:thinking",
  "glm-5.3": "z-ai/glm-5.3:thinking",
  "glm-5.3-flash": "z-ai/glm-5.3-flash",
  "minimax-m3": "minimax/minimax-m3",
  "minimax-m3.1-flash": "minimax/minimax-m3.1-flash",
  // qwen4-max is not in the NanoGPT subscription: closest strong reasoner that is.
  "qwen4-max": "z-ai/glm-5.3:thinking",
  "mimo-v2.6-pro": "xiaomi/mimo-v2.6-pro",
  "mimo-v2.6-flash": "xiaomi/mimo-v2.6-flash",
  "qwen3.8-flash": "qwen/qwen3.8-flash",
  "hy4-flash": "tencent/hy4-flash",
};

export interface NanoGptFallbackOptions {
  /** Base like https://api.nano-gpt.com/api (tests use a local server). */
  base?: string;
  /** Overrides the key lookup (tests). Return null to disable. */
  getKey?: () => string | null;
  enabled?: boolean;
}

function defaultKey(): string | null {
  try {
    const entry = loadOpenCodeAuthEntries()["nano-gpt"];
    const key = entry?.key;
    return typeof key === "string" && key.trim() ? key.trim() : null;
  } catch {
    return null;
  }
}

/** Maps an OpenCode Go sub-path to the NanoGPT path, or null when the protocol has no fallback. */
export function nanoGptPathFor(subPath: string): string | null {
  const p = subPath.split("?")[0];
  // `v1legacy` streams DeepSeek-style `reasoning_content`, which the engine's
  // OpenAI-compatible SDK reads the same way it does from OpenCode Go.
  if (/^\/openai\/v1\/chat\/completions\/?$/.test(p)) return "/v1legacy/chat/completions";
  if (/^\/anthropic\/v1\/messages\/?$/.test(p)) return "/v1/messages";
  return null;
}

/**
 * Tries the NanoGPT fallback. Returns true when a response was sent to the
 * client (success or NanoGPT's own error), false when the fallback does not
 * apply and the caller should send its original error.
 */
export async function tryNanoGptFallback(
  req: IncomingMessage,
  res: ServerResponse,
  subPath: string,
  body: Buffer,
  log: (line: string) => void,
  options: NanoGptFallbackOptions = {}
): Promise<boolean> {
  const enabled = options.enabled ?? process.env.STUDIO_NANOGPT_FALLBACK !== "0";
  if (!enabled || res.headersSent || req.method !== "POST") return false;
  const nanoPath = nanoGptPathFor(subPath);
  if (!nanoPath) return false;

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(body.toString("utf8"));
  } catch {
    return false;
  }
  const goModel = typeof payload.model === "string" ? payload.model : "";
  const nanoModel = NANO_GPT_FALLBACK_MODELS[goModel];
  if (!nanoModel) return false;
  const key = (options.getKey ?? defaultKey)();
  if (!key) return false;

  payload.model = nanoModel;
  const out = Buffer.from(JSON.stringify(payload), "utf8");
  let target: URL;
  try {
    target = new URL((options.base || NANO_GPT_DEFAULT_BASE).replace(/\/+$/, "") + nanoPath);
  } catch {
    return false;
  }

  const headers: http.OutgoingHttpHeaders = {
    "content-type": "application/json",
    accept: String(req.headers.accept || "*/*"),
    authorization: `Bearer ${key}`,
    "x-api-key": key,
    "content-length": String(out.length),
  };
  for (const h of ["anthropic-version", "anthropic-beta", "user-agent"]) {
    const v = req.headers[h];
    if (v) headers[h] = v;
  }

  return await new Promise<boolean>((resolve) => {
    const transport = target.protocol === "https:" ? https : http;
    const upstream = transport.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === "https:" ? 443 : 80),
        path: target.pathname + target.search,
        method: "POST",
        headers,
        timeout: 0,
      },
      (upRes) => {
        const status = upRes.statusCode || 502;
        const outHeaders: http.OutgoingHttpHeaders = { ...upRes.headers };
        outHeaders["x-studio-fallback"] = "nano-gpt";
        const isStream = String(upRes.headers["content-type"] || "").includes("text/event-stream");
        if (isStream) {
          outHeaders["cache-control"] = "no-cache, no-transform";
          outHeaders["x-accel-buffering"] = "no";
        }
        res.writeHead(status, outHeaders);
        if (isStream) res.flushHeaders?.();
        upRes.pipe(res);
        const done = () => {
          if (!res.writableEnded) res.end();
        };
        upRes.on("end", done);
        upRes.on("error", done);
        upRes.on("aborted", done);
        log(`fallback nano-gpt ${goModel} -> ${nanoModel} status=${status} stream=${isStream}`);
        resolve(true);
      }
    );
    upstream.on("error", (err) => {
      log(`fallback nano-gpt network error: ${err.message}`);
      resolve(false);
    });
    res.once("close", () => {
      if (!res.writableEnded) upstream.destroy();
    });
    upstream.end(out);
  });
}
