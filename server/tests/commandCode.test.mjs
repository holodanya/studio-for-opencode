import { parseCommandCodeQuota } from "../dist/quotas.js";
import test from "node:test";
import assert from "node:assert/strict";
import { Readable, Writable } from "node:stream";
import { catalogModels } from "../dist/commandCode.js";
import { proxyCommandCode, requestCommandCode } from "../dist/commandCodeProxy.js";
import { server } from "../../plugins/commandcode.js";

class FakeResponse extends Writable {
  constructor() {
    super();
    this.chunks = [];
    this.headerMap = new Map();
    this.statusCode = 0;
    this.headersSent = false;
  }
  _write(chunk, _encoding, callback) {
    this.chunks.push(Buffer.from(chunk));
    callback();
  }
  setHeader(name, value) {
    this.headerMap.set(String(name).toLowerCase(), value);
  }
  writeHead(status, headers = {}) {
    this.statusCode = status;
    for (const [name, value] of Object.entries(headers)) this.setHeader(name, value);
    this.headersSent = true;
    return this;
  }
  get body() {
    return Buffer.concat(this.chunks).toString("utf8");
  }
  get headers() {
    return Object.fromEntries(this.headerMap);
  }
}

function fakeRequest(method, route, headers = {}, bodyChunks = []) {
  const req = Readable.from(bodyChunks);
  req.method = method;
  req.url = route;
  req.headers = headers;
  return req;
}

async function runProxy(method, route, headers, bodyChunks = []) {
  const res = new FakeResponse();
  await proxyCommandCode(fakeRequest(method, route, headers, bodyChunks), res, route);
  return res;
}

async function withFetch(impl, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

test("Command Code preserves nested model IDs and selects an advertised protocol", () => {
  const models = catalogModels([
    { id: "deepseek/deepseek-v4.1-flash", context_length: 1000000, supported_endpoints: ["/chat/completions", "/messages"] },
    { id: "deepseek/deepseek-v4.1-flash-fast", supported_endpoints: ["/chat/completions"] },
    { id: "claude", supported_endpoints: ["/messages"] },
    { id: "image", supported_endpoints: ["/images"] },
  ], "http://localhost/test");
  assert.equal(Object.keys(models).length, 3);
  assert.equal(models.claude.provider.npm, "@ai-sdk/anthropic");
  assert.equal(models["deepseek/deepseek-v4.1-flash"].limit.context, 1000000);
  assert.equal(models["deepseek/deepseek-v4.1-flash-fast"].provider.npm, "@ai-sdk/openai-compatible");
});

test("five parallel child sessions keep separate UUIDs across retries and plugin reload", async () => {
  const header = async (sessionID, providerID = "commandcode") => {
    const out = { headers: {} };
    await (await server())["chat.headers"]({ sessionID, model: { providerID } }, out);
    return out.headers["CommandCode-Session-Id"];
  };
  assert.equal(await header("child", "openai"), undefined);
  const ids = await Promise.all(Array.from({ length: 5 }, async (_, i) => {
    const id = await header("child-" + i);
    assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    const delays = [];
    let calls = 0;
    const init = { headers: { "CommandCode-Session-Id": id }, body: "same" };
    const response = await requestCommandCode("/chat/completions", init, async (url, opts) => {
      assert.equal(opts.headers["CommandCode-Session-Id"], id);
      assert.equal(opts.body, "same");
      return new Response("mock", { status: ++calls < 4 ? 429 : 200 });
    }, async ms => delays.push(ms));
    assert.equal(response.status, 200);
    assert.equal(delays.length, 3);
    assert.ok(delays.every((ms, j) => ms >= 1000 * (j + 1) && ms <= 3000));
    assert.equal(await header("child-" + i), id);
    return id;
  }));
  assert.equal(new Set(ids).size, 5);
});

test("non-rate errors and long Retry-After are passed through immediately", async () => {
  for (const status of [400, 401, 429]) {
    const result = await requestCommandCode("/messages", {}, async () =>
      new Response("", { status, headers: { "retry-after": "30" } }), () => assert.fail());
    assert.equal(result.status, status);
  }
});

test("Command Code meters use actual plan credits and reset times, never local spend", () => {
  const { balances, windows } = parseCommandCodeQuota({
    credits: { monthlyCredits: 69.9991921729, freeCredits: 0 },
    windowLimits: {
      fiveHour: { used: 3.5, cap: 14, resetAt: 1798108366061 },
      weekly: { used: 36, cap: 35 },
    },
  });
  assert.equal(windows[0].percentUsed, 25);
  assert.equal(windows[0].resetAt, new Date(1798108366061).toISOString());
  assert.equal(windows[1].percentUsed, 100);
  assert.equal(windows[1].remaining, 0);
  assert.deepEqual(balances.map(b => b.formatted), ["69.9992"]);
  assert.deepEqual(parseCommandCodeQuota({ windowLimits: { weekly: { cap: 0 } } }), { balances: [], windows: [] });
});

test("Command Code quota parsing clamps usage and preserves only real balances", () => {
  const { balances, windows } = parseCommandCodeQuota({
    credits: { monthlyCredits: 0, freeCredits: 0, purchasedCredits: 0 },
    windowLimits: {
      fiveHour: { used: 150, cap: 100 },
      weekly: { used: 5, cap: -1 },
    },
  });
  assert.equal(windows.length, 1);
  assert.equal(windows[0].percentUsed, 100);
  assert.equal(windows[0].remaining, 0);
  assert.equal(windows[0].resetAt, null);
  assert.deepEqual(balances.map(b => [b.label, b.amount]), [["Monthly credits left", 0]]);
});

const SESSION_ID = "11111111-2222-5333-8444-555555555555";

test("proxyCommandCode rejects invalid method and unknown route without upstream fetch", async () => {
  await withFetch(() => assert.fail("fetch must not be called"), async () => {
    for (const [method, route] of [["GET", "/chat/completions"], ["POST", "/unknown"]]) {
      const res = await runProxy(method, route, { "commandcode-session-id": SESSION_ID });
      assert.equal(res.statusCode, 404);
      assert.equal(res.headers["content-type"], "application/json");
      assert.match(JSON.parse(res.body).error.message, /Unknown Command Code route/);
    }
  });
});

test("proxyCommandCode rejects missing and malformed session IDs with 400", async () => {
  await withFetch(() => assert.fail("fetch must not be called"), async () => {
    for (const headers of [{}, { "commandcode-session-id": "not-a-uuid" }]) {
      const res = await runProxy("POST", "/chat/completions", headers, [Buffer.from("{}")]);
      assert.equal(res.statusCode, 400);
      assert.equal(res.headers["content-type"], "application/json");
      assert.match(JSON.parse(res.body).error.message, /session missing/i);
    }
  });
});

test("proxyCommandCode rejects request bodies beyond 64 MiB with 413", async () => {
  await withFetch(() => assert.fail("fetch must not be called"), async () => {
    const chunk = Buffer.alloc(1024 * 1024);
    const res = await runProxy(
      "POST",
      "/chat/completions",
      { "commandcode-session-id": SESSION_ID },
      Readable.from(Array(65).fill(chunk))
    );
    assert.equal(res.statusCode, 413);
    assert.equal(res.headers["content-type"], "application/json");
    assert.match(JSON.parse(res.body).error.message, /too large/i);
  });
});

test("proxyCommandCode forwards allowlisted headers and filters response headers", async () => {
  const payload = JSON.stringify({ model: "test-model", messages: [{ role: "user", content: "hi" }] });
  let captured = null;
  await withFetch(async (url, init) => {
    captured = { url, init };
    return new Response("upstream-stream", {
      status: 200,
      headers: {
        "content-type": "text/event-stream",
        "retry-after": "7",
        "x-request-id": "req-abc123",
        "cache-control": "no-store",
        "x-upstream-secret": "should-not-leak",
      },
    });
  }, async () => {
    const res = await runProxy(
      "POST",
      "/chat/completions",
      {
        "commandcode-session-id": SESSION_ID,
        authorization: "Bearer user-token",
        "x-api-key": "user-key",
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "tools-2024",
        accept: "text/event-stream",
        "x-cmd-zdr": "1",
        cookie: "secret=1",
        "x-forwarded-for": "1.2.3.4",
        host: "localhost:4097",
      },
      [Buffer.from(payload)]
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, "upstream-stream");
    assert.equal(res.headers["content-type"], "text/event-stream");
    assert.equal(res.headers["retry-after"], "7");
    assert.equal(res.headers["x-request-id"], "req-abc123");
    assert.equal(res.headers["cache-control"], "no-store");
    assert.equal(res.headers["x-upstream-secret"], undefined);
  });
  assert.ok(captured, "upstream fetch was called");
  assert.equal(captured.init.method, "POST");
  assert.ok(captured.url.endsWith("/chat/completions"), `unexpected upstream URL ${captured.url}`);
  assert.equal(captured.init.headers.get("content-type"), "application/json");
  assert.equal(captured.init.headers.get("CommandCode-Session-Id"), SESSION_ID);
  assert.equal(captured.init.headers.get("authorization"), "Bearer user-token");
  assert.equal(captured.init.headers.get("x-api-key"), "user-key");
  assert.equal(captured.init.headers.get("anthropic-version"), "2023-06-01");
  assert.equal(captured.init.headers.get("anthropic-beta"), "tools-2024");
  assert.equal(captured.init.headers.get("accept"), "text/event-stream");
  assert.equal(captured.init.headers.get("x-cmd-zdr"), "1");
  for (const dropped of ["cookie", "x-forwarded-for", "host"]) {
    assert.equal(captured.init.headers.get(dropped), null, `${dropped} must be dropped`);
  }
  assert.equal(Buffer.from(captured.init.body).toString("utf8"), payload);
  assert.equal(captured.init.redirect, "error");
});

test("proxyCommandCode returns 502 when upstream fetch throws", async () => {
  await withFetch(async () => { throw new Error("socket hang up"); }, async () => {
    const res = await runProxy(
      "POST",
      "/chat/completions",
      { "commandcode-session-id": SESSION_ID },
      [Buffer.from("{}")]
    );
    assert.equal(res.statusCode, 502);
    assert.equal(res.headers["content-type"], "application/json");
    assert.match(JSON.parse(res.body).error.message, /Command Code connection failed/);
  });
});
