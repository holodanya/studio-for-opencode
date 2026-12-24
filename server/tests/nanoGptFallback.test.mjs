import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { configureGoPool } from "../dist/opencodeGoPool.js";
import { proxyOpenCodeGo } from "../dist/opencodeGoProxy.js";
import { nanoGptPathFor } from "../dist/nanoGptFallback.js";

function poolDir(status) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-nano-fb-"));
  const until = status === "exhausted" ? new Date(Date.now() + 60_000).toISOString() : null;
  fs.writeFileSync(
    path.join(dir, "opencode-go-pool.json"),
    JSON.stringify({
      version: 1,
      enabled: true,
      thresholdPct: 99,
      keys: ["go-key-one-abc", "go-key-two-def"].map((key, i) => ({
        id: `go_${i}`,
        label: `Key ${i}`,
        key,
        createdAt: new Date().toISOString(),
        windows: [],
        exhaustedUntil: until,
      })),
    })
  );
  configureGoPool(dir);
  return dir;
}

async function listen(handler) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

async function harness({ goStatus, poolState, getKey = () => "nano-secret-key" }) {
  const nanoSeen = [];
  let goCalls = 0;
  const go = await listen((req, res) => {
    goCalls += 1;
    req.resume();
    res.writeHead(goStatus, { "content-type": "application/json", "retry-after": "60" });
    res.end('{"error":{"message":"go says no"}}');
  });
  const nano = await listen((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      nanoSeen.push({
        path: req.url,
        auth: req.headers.authorization,
        xkey: req.headers["x-api-key"],
        body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":"from-nano"}');
    });
  });
  const dir = poolDir(poolState);
  const gw = await listen((req, res) => {
    void proxyOpenCodeGo(req, res, req.url || "/", {
      upstreamBase: go.base,
      log: () => {},
      nanoGpt: { enabled: true, base: nano.base, getKey },
    });
  });
  const close = async () => {
    for (const s of [gw.server, go.server, nano.server]) await new Promise((r) => s.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { gw: gw.base, nanoSeen, goCalls: () => goCalls, close };
}

test("nanoGptPathFor maps OpenAI chat and Anthropic messages only", () => {
  assert.equal(nanoGptPathFor("/openai/v1/chat/completions"), "/v1legacy/chat/completions");
  assert.equal(nanoGptPathFor("/anthropic/v1/messages?beta=true"), "/v1/messages");
  assert.equal(nanoGptPathFor("/openai/v1/responses"), null);
  assert.equal(nanoGptPathFor("/google/v1beta/models/x:generateContent"), null);
});

test("every Go key on 429 -> request is replayed on NanoGPT with the mapped model", async () => {
  const h = await harness({ goStatus: 429, poolState: "fresh" });
  try {
    const res = await fetch(`${h.gw}/openai/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer engine" },
      body: JSON.stringify({ model: "deepseek-v4-pro", reasoning_effort: "low", messages: [] }),
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-studio-fallback"), "nano-gpt");
    assert.deepEqual(await res.json(), { ok: "from-nano" });
    assert.equal(h.goCalls(), 2);
    assert.equal(h.nanoSeen.length, 1);
    assert.equal(h.nanoSeen[0].path, "/v1legacy/chat/completions");
    assert.equal(h.nanoSeen[0].auth, "Bearer nano-secret-key");
    assert.equal(h.nanoSeen[0].body.model, "deepseek/deepseek-v4-pro-0813:thinking");
    assert.equal(h.nanoSeen[0].body.reasoning_effort, "low");
  } finally {
    await h.close();
  }
});

test("pool already exhausted -> Anthropic route goes straight to NanoGPT messages", async () => {
  const h = await harness({ goStatus: 200, poolState: "exhausted" });
  try {
    const res = await fetch(`${h.gw}/anthropic/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": "engine" },
      body: JSON.stringify({ model: "minimax-m3", max_tokens: 10, messages: [] }),
    });
    assert.equal(res.status, 200);
    assert.equal(h.goCalls(), 0);
    assert.equal(h.nanoSeen[0].path, "/v1/messages");
    assert.equal(h.nanoSeen[0].xkey, "nano-secret-key");
    assert.equal(h.nanoSeen[0].body.model, "minimax/minimax-m3");
  } finally {
    await h.close();
  }
});

test("403 is request-specific: no NanoGPT fallback", async () => {
  const h = await harness({ goStatus: 403, poolState: "fresh" });
  try {
    const res = await fetch(`${h.gw}/openai/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "deepseek-v4-pro", messages: [] }),
    });
    assert.equal(res.status, 403);
    assert.equal(h.nanoSeen.length, 0);
  } finally {
    await h.close();
  }
});

test("unmapped model or missing NanoGPT key keeps the original quota error", async () => {
  const h = await harness({ goStatus: 429, poolState: "fresh", getKey: () => null });
  try {
    const res = await fetch(`${h.gw}/openai/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "deepseek-v4-pro", messages: [] }),
    });
    assert.equal(res.status, 429);
    assert.equal(h.nanoSeen.length, 0);
  } finally {
    await h.close();
  }
  const h2 = await harness({ goStatus: 429, poolState: "fresh" });
  try {
    const res = await fetch(`${h2.gw}/openai/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "some-unknown-model", messages: [] }),
    });
    assert.equal(res.status, 429);
    assert.equal(h2.nanoSeen.length, 0);
  } finally {
    await h2.close();
  }
});
