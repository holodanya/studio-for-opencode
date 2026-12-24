import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// Existing pool tests must never reach the real NanoGPT fallback; the fallback tests opt in explicitly.
process.env.STUDIO_NANOGPT_FALLBACK = "0";
import {
  addGoPoolKey,
  clearGoPoolCooldowns,
  configureGoPool,
  ensureGoPoolSeeded,
  getGoPoolStatus,
  goPoolFilePath,
  markGoPoolKeyExhausted,
  pickGoPoolKey,
  preferGoPoolKey,
  refreshGoPoolQuotas,
  removeGoPoolKey,
} from "../dist/opencodeGoPool.js";
import { proxyOpenCodeGo } from "../dist/opencodeGoProxy.js";
import { buildPooledModels, server as poolPluginServer } from "../../plugins/opencode-go-pool.js";

function tempState() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "ocs-go-pool-"));
}

function writePool(dir, pool) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "opencode-go-pool.json"), JSON.stringify(pool, null, 2), "utf8");
}

function basePool(keys, extra = {}) {
  return {
    version: 1,
    enabled: keys.length >= 2,
    thresholdPct: 99,
    keys: keys.map((key, index) => ({
      id: `go_test_${index + 1}`,
      label: `Key ${index + 1}`,
      key,
      createdAt: new Date().toISOString(),
      windows: [],
      exhaustedUntil: null,
    })),
    ...extra,
  };
}

test("Go pool picks the first healthy key, fails over, and never exposes full keys", () => {
  const dir = tempState();
  try {
    writePool(dir, basePool(["key-one-abcdef", "key-two-ghijkl"]));
    configureGoPool(dir);

    const first = pickGoPoolKey();
    assert.equal(first?.key, "key-one-abcdef");
    const status = getGoPoolStatus();
    assert.equal(status.activeId, "go_test_1");
    assert.equal(status.keys[0].active, true);
    assert.equal(status.keys[0].maskedKey.includes("key-one-abcdef"), false);
    assert.equal(JSON.stringify(status).includes("key-one-abcdef"), false);

    markGoPoolKeyExhausted("go_test_1", Date.now() + 60_000, "quota test");
    const second = pickGoPoolKey();
    assert.equal(second?.key, "key-two-ghijkl");
    assert.equal(getGoPoolStatus().activeId, "go_test_2");

    const pool = JSON.parse(fs.readFileSync(goPoolFilePath(), "utf8"));
    pool.keys[0].exhaustedUntil = new Date(Date.now() - 60_000).toISOString();
    fs.writeFileSync(goPoolFilePath(), JSON.stringify(pool), "utf8");
    assert.equal(pickGoPoolKey()?.key, "key-one-abcdef");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("adding a second key auto-enables failover; removing below two disables it", () => {
  const dir = tempState();
  try {
    writePool(dir, basePool(["key-one-abcdef"]));
    configureGoPool(dir);
    let pool = addGoPoolKey("Backup", "key-two-ghijkl");
    assert.equal(pool.keys.length, 2);
    assert.equal(pool.enabled, true);
    assert.equal(pickGoPoolKey()?.key, "key-one-abcdef");

    pool = removeGoPoolKey(pool.keys[0].id);
    assert.equal(pool.keys.length, 1);
    assert.equal(pool.enabled, false);
    assert.equal(pickGoPoolKey()?.key, "key-two-ghijkl");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function startMockUpstream(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  return { server, base: `http://127.0.0.1:${port}` };
}

test("proxy retries a 429 with the next key and never sends the failed key upstream twice", async () => {
  const dir = tempState();
  const seen = [];
  const upstream = await startMockUpstream((req, res) => {
    const auth = String(req.headers.authorization || "");
    seen.push(auth);
    if (auth.includes("key-one")) {
      res.writeHead(429, { "content-type": "application/json", "retry-after": "1" });
      res.end('{"error":{"message":"quota reached"}}');
      return;
    }
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok-from-second-key");
  });
  const gateway = http.createServer((req, res) => {
    void proxyOpenCodeGo(req, res, req.url || "/", {
      upstreamBase: upstream.base,
      log: () => {},
    });
  });
  await new Promise((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  const gatewayPort = gateway.address().port;

  try {
    writePool(dir, basePool(["key-one-abcdef", "key-two-ghijkl"]));
    configureGoPool(dir);

    const body = JSON.stringify({ model: "deepseek-v4.1-flash", messages: [] });
    const res = await fetch(`http://127.0.0.1:${gatewayPort}/openai/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer engine-key" },
      body,
    });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "ok-from-second-key");
    assert.deepEqual(seen, ["Bearer key-one-abcdef", "Bearer key-two-ghijkl"]);
    const status = getGoPoolStatus();
    assert.equal(status.keys[0].active, false);
    assert.equal(status.keys[1].active, true);
    assert.ok(status.keys[0].exhaustedUntil);
  } finally {
    await new Promise((resolve) => gateway.close(resolve));
    await new Promise((resolve) => upstream.server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("proxy returns a clear 429 when every pooled key is exhausted", async () => {
  const dir = tempState();
  let upstreamCalls = 0;
  const upstream = await startMockUpstream((_req, res) => {
    upstreamCalls += 1;
    res.writeHead(200);
    res.end("should-not-be-called");
  });
  const gateway = http.createServer((req, res) => {
    void proxyOpenCodeGo(req, res, req.url || "/", {
      upstreamBase: upstream.base,
      log: () => {},
    });
  });
  await new Promise((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  const gatewayPort = gateway.address().port;

  try {
    writePool(
      dir,
      basePool(["key-one-abcdef", "key-two-ghijkl"], {
        keys: [
          {
            id: "go_test_1",
            label: "Key 1",
            key: "key-one-abcdef",
            exhaustedUntil: new Date(Date.now() + 60_000).toISOString(),
          },
          {
            id: "go_test_2",
            label: "Key 2",
            key: "key-two-ghijkl",
            exhaustedUntil: new Date(Date.now() + 60_000).toISOString(),
          },
        ],
      })
    );
    configureGoPool(dir);
    const res = await fetch(`http://127.0.0.1:${gatewayPort}/openai/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(res.status, 429);
    const json = await res.json();
    assert.equal(json.error.type, "quota_exhausted");
    assert.equal(upstreamCalls, 0);
  } finally {
    await new Promise((resolve) => gateway.close(resolve));
    await new Promise((resolve) => upstream.server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("go-pool plugin preserves each model's OpenAI/Anthropic API path", async () => {
  const provider = {
    id: "opencode-go",
    models: {
      "deepseek-v4.1-flash": {
        id: "deepseek-v4.1-flash",
        name: "DeepSeek Flash",
        api: { id: "deepseek-v4.1-flash", url: "https://opencode.ai/inference/go/openai/v1", npm: "@ai-sdk/openai-compatible" },
      },
      "minimax-m3": {
        id: "minimax-m3",
        name: "MiniMax M3",
        api: { id: "minimax-m3", url: "https://opencode.ai/inference/go/anthropic/v1", npm: "@ai-sdk/anthropic" },
      },
    },
  };
  const proxyBase = "http://127.0.0.1:4097/api/opencode-go";
  const rewritten = buildPooledModels(provider, proxyBase);
  assert.equal(rewritten["deepseek-v4.1-flash"].api.url, `${proxyBase}/openai/v1`);
  assert.equal(rewritten["minimax-m3"].api.url, `${proxyBase}/anthropic/v1`);
  assert.equal(rewritten["deepseek-v4.1-flash"].name, "DeepSeek Flash");

  const dir = tempState();
  const previous = process.env.STUDIO_STATE_DIR;
  try {
    process.env.STUDIO_STATE_DIR = dir;
    writePool(dir, basePool(["key-one-abcdef"]));
    const disabled = await poolPluginServer();
    assert.deepEqual(disabled, {});
    writePool(dir, basePool(["key-one-abcdef", "key-two-ghijkl"]));
    const enabled = await poolPluginServer();
    assert.equal(enabled.provider?.id, "opencode-go");
    const models = await enabled.provider.models(provider);
    assert.equal(
      models["deepseek-v4.1-flash"].api.url,
      "http://127.0.0.1:4097/api/opencode-go/openai/v1"
    );
    assert.equal(
      models["minimax-m3"].api.url,
      "http://127.0.0.1:4097/api/opencode-go/anthropic/v1"
    );
  } finally {
    if (previous === undefined) delete process.env.STUDIO_STATE_DIR;
    else process.env.STUDIO_STATE_DIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("clearGoPoolCooldowns releases keys after a false 403/auth cooldown", () => {
  const dir = tempState();
  try {
    writePool(dir, basePool(["key-one-abcdef", "key-two-ghijkl"]));
    configureGoPool(dir);
    markGoPoolKeyExhausted("go_test_1", Date.now() + 3_600_000, "HTTP 403 from OpenCode Go");
    assert.equal(getGoPoolStatus().keys[0].exhaustedUntil !== null, true);
    assert.equal(pickGoPoolKey()?.id, "go_test_2");
    clearGoPoolCooldowns();
    assert.equal(getGoPoolStatus().keys[0].exhaustedUntil, null);
    assert.equal(getGoPoolStatus().keys[0].lastError, null);
    assert.equal(pickGoPoolKey()?.id, "go_test_1");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("proxy preserves the Anthropic path and replaces x-api-key with the pooled key", async () => {
  const dir = tempState();
  const seen = [];
  const upstream = await startMockUpstream((req, res) => {
    seen.push({ url: req.url, headers: req.headers });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ type: "message", content: [{ type: "text", text: "ANT-OK" }] }));
  });
  const gateway = http.createServer((req, res) => {
    const sub = (req.url || "/").replace(/^\/api\/opencode-go/, "") || "/";
    void proxyOpenCodeGo(req, res, sub, {
      upstreamBase: upstream.base,
      log: () => {},
    });
  });
  await new Promise((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  const gatewayPort = gateway.address().port;

  try {
    writePool(dir, basePool(["key-one-abcdef", "key-two-ghijkl"]));
    configureGoPool(dir);
    const res = await fetch(`http://127.0.0.1:${gatewayPort}/api/opencode-go/anthropic/v1/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": "engine-placeholder",
        "anthropic-version": "2023-06-01",
        "x-opencode-session": "ses_proxy_test",
      },
      body: JSON.stringify({ model: "minimax-m3", max_tokens: 16, messages: [] }),
    });
    assert.equal(res.status, 200);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, "/anthropic/v1/messages");
    assert.equal(seen[0].headers["x-api-key"], "key-one-abcdef");
    assert.equal(seen[0].headers.authorization, undefined);
    assert.equal(seen[0].headers["anthropic-version"], "2023-06-01");
  } finally {
    await new Promise((resolve) => gateway.close(resolve));
    await new Promise((resolve) => upstream.server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a 403 never poisons the key pool and is passed through after all keys fail", async () => {
  const dir = tempState();
  const calls = [];
  const upstream = await startMockUpstream((req, res) => {
    calls.push(req.headers.authorization || req.headers["x-api-key"]);
    res.writeHead(403, { "content-type": "application/json" });
    res.end('{"error":{"message":"forbidden by upstream"}}');
  });
  const gateway = http.createServer((req, res) => {
    void proxyOpenCodeGo(req, res, req.url || "/", {
      upstreamBase: upstream.base,
      log: () => {},
    });
  });
  await new Promise((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  const gatewayPort = gateway.address().port;

  try {
    writePool(dir, basePool(["key-one-abcdef", "key-two-ghijkl"]));
    configureGoPool(dir);
    const res = await fetch(`http://127.0.0.1:${gatewayPort}/openai/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(res.status, 403);
    assert.ok((await res.text()).includes("forbidden"));
    assert.equal(calls.length, 2);
    const status = getGoPoolStatus();
    assert.equal(status.keys.every((k) => k.exhaustedUntil === null), true);
    assert.equal(pickGoPoolKey()?.id, "go_test_1");
  } finally {
    await new Promise((resolve) => gateway.close(resolve));
    await new Promise((resolve) => upstream.server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("proxy replaces x-goog-api-key on Google-compatible routes", async () => {
  const dir = tempState();
  const seen = [];
  const upstream = await startMockUpstream((req, res) => {
    seen.push({ url: req.url, headers: req.headers });
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{}");
  });
  const gateway = http.createServer((req, res) => {
    const sub = (req.url || "/").replace(/^\/api\/opencode-go/, "") || "/";
    void proxyOpenCodeGo(req, res, sub, { upstreamBase: upstream.base, log: () => {} });
  });
  await new Promise((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  const gatewayPort = gateway.address().port;
  try {
    writePool(dir, basePool(["key-one-abcdef"]));
    configureGoPool(dir);
    const res = await fetch(
      `http://127.0.0.1:${gatewayPort}/api/opencode-go/google/v1beta/models/gemini-4-argon:generateContent`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": "engine-placeholder",
          "x-opencode-session": "ses_proxy_test",
        },
        body: "{}",
      }
    );
    assert.equal(res.status, 200);
    assert.equal(
      seen[0].url,
      "/google/v1beta/models/gemini-4-argon:generateContent"
    );
    assert.equal(seen[0].headers["x-goog-api-key"], "key-one-abcdef");
    assert.equal(seen[0].headers.authorization, undefined);
  } finally {
    await new Promise((resolve) => gateway.close(resolve));
    await new Promise((resolve) => upstream.server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshGoPoolQuotas never poisons keys on HTTP 403 but cools down on 401", async () => {
  const dir = tempState();
  try {
    writePool(dir, basePool(["key-one-abcdef", "key-two-ghijkl"]));
    configureGoPool(dir);

    const mockFetch = async (_url, init) => {
      const auth = String(init?.headers?.Authorization || "");
      if (auth.includes("key-one")) {
        return new Response(JSON.stringify({ error: "waf forbidden" }), { status: 403 });
      }
      return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
    };

    await refreshGoPoolQuotas(true, { fetchImpl: mockFetch });
    const status = getGoPoolStatus();
    assert.equal(status.keys[0].exhaustedUntil, null);
    assert.match(status.keys[0].lastError || "", /403/);
    assert.ok(status.keys[1].exhaustedUntil);
    assert.equal(pickGoPoolKey()?.id, "go_test_1");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshGoPoolQuotas preserves concurrent add/prefer mutations made while fetch is in flight", async () => {
  const dir = tempState();
  try {
    writePool(dir, basePool(["key-one-abcdef", "key-two-ghijkl"]));
    configureGoPool(dir);

    let releaseFetch;
    const gate = new Promise((resolve) => {
      releaseFetch = resolve;
    });
    const mockFetch = async () => {
      await gate;
      return new Response(JSON.stringify({ plan: "go", windows: [] }), { status: 200 });
    };

    const refreshPromise = refreshGoPoolQuotas(true, { fetchImpl: mockFetch });
    // Mutate pool while usage fetch is still in flight
    const added = addGoPoolKey("Third", "key-three-mnopqr");
    const thirdId = added.keys[2].id;
    preferGoPoolKey(thirdId);
    releaseFetch();

    await refreshPromise;
    const status = getGoPoolStatus();
    assert.equal(status.keys.length, 3);
    assert.equal(status.keys[0].id, thirdId);
    assert.equal(status.keys[1].plan, "go");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
