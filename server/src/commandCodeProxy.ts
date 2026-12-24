import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { upstream } from "./commandCode.js";

export async function requestCommandCode(route: string, init: RequestInit, send = fetch, wait = sleep) {
  for (let attempt = 0; ; attempt++) {
    const response = await send(upstream + route, init);
    if (response.status !== 429 || attempt >= 3) return response;
    const retry = Number(response.headers.get("retry-after"));
    if (retry > 3) return response;
    await response.body?.cancel();
    const delay = Math.min(3000, Math.max(retry * 1000 || 0, (attempt + 1) * 1000 + Math.random() * 250));
    await wait(delay, undefined, { signal: init.signal ?? undefined });
  }
}

export async function proxyCommandCode(req: IncomingMessage, res: ServerResponse, route: string) {
  const fail = (status: number, message: string) => {
    if (!res.headersSent && !res.destroyed) {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message } }));
    }
  };
  if (req.method !== "POST" || !["/chat/completions", "/messages", "/responses"].includes(route)) {
    return fail(404, "Unknown Command Code route");
  }
  const session = req.headers["commandcode-session-id"];
  if (typeof session !== "string" || !/^[a-f0-9-]{36}$/i.test(session)) {
    return fail(400, "Command Code session missing. Reload the Studio plugin.");
  }
  const headers = new Headers({ "content-type": "application/json", "CommandCode-Session-Id": session });
  for (const name of ["authorization", "x-api-key", "anthropic-version", "anthropic-beta", "accept", "x-cmd-zdr"]) {
    const value = req.headers[name];
    if (typeof value === "string") headers.set(name, value);
  }
  const abort = new AbortController();
  res.once("close", () => abort.abort());
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 64 * 1024 * 1024) return fail(413, "Request too large");
      chunks.push(chunk);
    }
    const response = await requestCommandCode(route, {
      method: "POST", headers, body: Buffer.concat(chunks), signal: abort.signal, redirect: "error",
    });
    res.statusCode = response.status;
    for (const name of ["content-type", "retry-after", "x-request-id", "cache-control"]) {
      const value = response.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    if (!response.body) return res.end();
    await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream<Uint8Array>), res);
  } catch {
    fail(502, "Command Code connection failed");
  }
}
