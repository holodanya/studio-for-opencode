import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { after, before } from "node:test";

/**
 * HTTP-body contract tests for the UI API layer.
 *
 * `api.ts` uses extensionless runtime imports, which Node's type stripper cannot
 * resolve directly. We therefore bundle it once with the installed UI esbuild
 * into an in-memory ESM data URL and import that. No source, config or secret is
 * read or written; the only external work is esbuild doing the bundle.
 */
type ApiModule = typeof import("../src/lib/api.ts");
let api: ApiModule;

before(async () => {
  const require = createRequire(import.meta.url);
  const esbuild = require("esbuild") as {
    build(opts: Record<string, unknown>): Promise<{ outputFiles?: Array<{ text: string }> }>;
  };
  const result = await esbuild.build({
    entryPoints: [require("node:path").resolve(import.meta.dirname, "../src/lib/api.ts")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    legalComments: "none",
  });
  const code = result.outputFiles?.[0]?.text;
  if (!code) throw new Error("esbuild produced no output for api.ts");
  const dataUrl =
    "data:text/javascript;base64," + Buffer.from(code, "utf8").toString("base64");
  api = (await import(dataUrl)) as ApiModule;
});

interface CapturedCall {
  url: string;
  init: RequestInit;
  body: unknown;
}

type Responder = (call: CapturedCall) => Response;

const realFetch = globalThis.fetch;
let calls: CapturedCall[] = [];
const mockState = {
  markerBySession: new Map<string, boolean>(),
  safe: true,
  failMarkerSave: false,
  failSafety: false,
};
let responder: Responder = defaultResponder;

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function sessionIdFromUrl(url: string): string {
  const match = /[?&]sessionId=([^&]*)/.exec(url);
  return match ? decodeURIComponent(match[1]) : "";
}

/**
 * Routes the extra session-prefs GET/PUT and tools-reset-safety calls introduced by the
 * sticky-tools transport, while keeping prompt/catalog calls controllable per test.
 */
function defaultResponder(call: CapturedCall): Response {
  const method = (call.init.method ?? "GET").toUpperCase();
  if (call.url.includes("/session-prefs")) {
    if (method === "PUT") {
      if (mockState.failMarkerSave) {
        return jsonResponse({ error: "marker store offline" }, 500);
      }
      const body = (call.body ?? {}) as { sessionId?: unknown; toolsFilterApplied?: unknown };
      const sessionId = String(body.sessionId ?? "");
      if (body.toolsFilterApplied === true) {
        mockState.markerBySession.set(sessionId, true);
      }
      const applied = mockState.markerBySession.get(sessionId) === true;
      return jsonResponse({
        ok: true,
        prefs: { sessionId, toolsFilterApplied: applied, updatedAt: 1 },
      });
    }
    const sessionId = sessionIdFromUrl(call.url);
    const applied = mockState.markerBySession.get(sessionId) === true;
    return jsonResponse({
      prefs: applied ? { sessionId, toolsFilterApplied: true, updatedAt: 1 } : null,
    });
  }
  if (call.url.includes("/tools-reset-safety")) {
    if (mockState.failSafety) return jsonResponse({ error: "safety offline" }, 500);
    return jsonResponse({ safe: mockState.safe });
  }
  return new Response(null, { status: 204 });
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
  let body: unknown;
  if (typeof init?.body === "string") {
    body = JSON.parse(init.body);
  }
  const call = { url, init: init ?? {}, body };
  calls.push(call);
  return responder(call);
}) as typeof fetch;

after(() => {
  globalThis.fetch = realFetch;
});

function reset(next?: Responder): void {
  calls = [];
  mockState.markerBySession.clear();
  mockState.safe = true;
  mockState.failMarkerSave = false;
  mockState.failSafety = false;
  responder = next ?? defaultResponder;
}

const catalog = {
  mcpServers: [
    { name: "alpha", status: "ready", prefix: "mcp_alpha" },
    { name: "beta", status: "stopped", prefix: "mcp_beta" },
  ],
  groups: [{ id: "g1", label: "Group 1", patterns: ["mcp_*"] }],
};

const textPart = [{ type: "text" as const, text: "hello" }];

function bodyOf(call: CapturedCall): Record<string, unknown> {
  assert.ok(call.body && typeof call.body === "object", "request body must be JSON");
  return call.body as Record<string, unknown>;
}

function promptCalls(): CapturedCall[] {
  return calls.filter((call) => call.url.includes("/prompt_async"));
}

async function send(
  payload: Record<string, unknown>,
  directory = "/proj/x",
  sessionId = "ses_1"
): Promise<CapturedCall> {
  reset();
  await api.getOcApi("local").sendPromptAsync(directory, sessionId, payload as never);
  const prompts = promptCalls();
  assert.equal(prompts.length, 1, "exactly one prompt HTTP call");
  return prompts[0];
}

test("orchestrator drops chatTools and even a hostile raw tools:false", async () => {
  for (const preset of ["lite", "custom"] as const) {
    const call = await send({
      agent: "orchestrator",
      chatTools: { preset, disabledTools: ["edit"], catalog },
      // Hostile/hand-crafted caller input must still be dropped on orchestrator.
      tools: false as never,
      parts: textPart,
    });
    const body = bodyOf(call);
    assert.equal(Object.prototype.hasOwnProperty.call(body, "tools"), false, `${preset}: no tools key`);
    assert.equal(Object.prototype.hasOwnProperty.call(body, "chatTools"), false, `${preset}: no chatTools key`);
    assert.equal(body.agent, "orchestrator");
  }
});

test("build + lite disables MCP prefixes and native tools, keeps read/bash/web allowed", async () => {
  const call = await send({
    agent: "build",
    chatTools: { preset: "lite", catalog },
    parts: textPart,
  });
  const tools = bodyOf(call).tools as Record<string, boolean>;
  assert.equal(tools.mcp_alpha, false, "catalog MCP prefix disabled");
  assert.equal(tools.mcp_beta, false, "second MCP prefix disabled");
  assert.equal(tools["ctx_*"], false, "context-mode wildcard disabled");
  assert.equal(tools.edit, false, "edit disabled by lite");
  assert.equal(tools.write, false, "write disabled by lite");
  assert.equal(tools.task, false, "task disabled by lite");
  // Explicitly allowed by lite => no `false` entry in the HTTP map.
  for (const allowed of ["read", "bash", "websearch", "webfetch"]) {
    assert.equal(tools[allowed], undefined, `${allowed} must not be disabled`);
  }
});

test("build + All sends no tools map and ignores stale disabledTools", async () => {
  const call = await send({
    agent: "build",
    chatTools: { preset: "all", disabledTools: ["edit", "bash"], catalog },
    parts: textPart,
  });
  const body = bodyOf(call);
  assert.equal(Object.prototype.hasOwnProperty.call(body, "tools"), false);
});

test("plan + custom enforces write/edit/bash=false even when raw tools requests true", async () => {
  const call = await send({
    agent: "plan",
    tools: { write: true, edit: true, patch: true, apply_patch: true, bash: true, read: true },
    chatTools: { preset: "custom", disabledTools: ["mcp_alpha"] },
    parts: textPart,
  });
  const tools = bodyOf(call).tools as Record<string, boolean>;
  assert.equal(tools.write, false, "plan guard wins over raw true");
  assert.equal(tools.edit, false, "plan guard wins over raw true");
  assert.equal(tools.patch, false, "plan guard wins over raw true");
  assert.equal(tools.apply_patch, false, "plan guard wins over raw true");
  assert.equal(tools.bash, false, "plan guard wins over raw true");
  assert.equal(tools.mcp_alpha, false, "custom filter merged in");
  assert.equal(tools.read, true, "unrelated raw true preserved");
});

test("custom agent normalizes its disabled-tool list before sending", async () => {
  const call = await send({
    agent: "general",
    chatTools: {
      preset: "custom",
      disabledTools: [" mcp_alpha ", "mcp_alpha", "", "bad\nline", "bash", 42 as never],
    },
    parts: textPart,
  });
  const tools = bodyOf(call).tools as Record<string, boolean>;
  assert.deepEqual(tools, { mcp_alpha: false, bash: false });
});

test("per-chat A custom and B All stay isolated between prompt sends", async () => {
  reset();
  const oc = api.getOcApi("local");
  await oc.sendPromptAsync("/proj/x", "ses_a", {
    agent: "general",
    chatTools: { preset: "custom", disabledTools: ["edit"] },
    parts: textPart,
  } as never);
  await oc.sendPromptAsync("/proj/x", "ses_b", {
    agent: "general",
    chatTools: { preset: "all", disabledTools: ["edit"] },
    parts: textPart,
  } as never);
  const prompts = promptCalls();
  assert.equal(prompts.length, 2);
  assert.match(prompts[0].url, /\/session\/ses_a\/prompt_async/);
  assert.match(prompts[1].url, /\/session\/ses_b\/prompt_async/);
  assert.deepEqual(bodyOf(prompts[0]).tools, { edit: false });
  assert.equal(Object.prototype.hasOwnProperty.call(bodyOf(prompts[1]), "tools"), false);
  assert.equal(mockState.markerBySession.get("ses_a"), true);
  assert.equal(mockState.markerBySession.get("ses_b"), undefined);
});

test("tools catalog requests the correct directory URL", async () => {
  reset(() =>
    new Response(JSON.stringify(catalog), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  );
  await api.getStudioApi("local").getToolsCatalog("C:\\Projects\\proj with space");
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    "/api/studio/tools-catalog?directory=C%3A%5CProjects%5Cproj%20with%20space"
  );
  assert.equal(calls[0].init.method, undefined, "catalog is a GET");
});

test("session prefs PUT forwards the complete normalized payload unchanged", async () => {
  const payload = {
    sessionId: "ses 1/2",
    model: { providerID: "p", modelID: "m" },
    reasoningEffort: "high",
    agent: "build",
    trustMode: "full-access" as const,
    autoCompact: { enabled: true, thresholdPct: 80 },
    autoCompactByModel: { "p/m": { enabled: false, thresholdPct: 60 } },
    toolsPreset: "custom" as const,
    disabledTools: ["mcp_alpha", "bash"],
  };
  reset(() =>
    new Response(JSON.stringify({ ok: true, prefs: { ...payload, updatedAt: 1 } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  );
  await api.getStudioApi("local").saveSessionPrefs(payload);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/studio/session-prefs");
  assert.equal(calls[0].init.method, "PUT");
  // API currently forwards the caller-normalized object verbatim; it must not drop
  // or rewrite tool-filter or existing prefs fields.
  assert.deepEqual(calls[0].body, payload);
});

/*
 * Sticky-tools transport contract.
 *
 * OpenCode 1.19.6 persists `tools:false` entries into `session.permission` until a
 * NON-EMPTY tools map REPLACES them; `undefined`/`{}` does NOT clear them. The clean
 * All/orchestrator cases above stay map-free. A session that was ever filtered gets a
 * persisted `toolsFilterApplied` marker and, on a later unrestricted prompt, the
 * single non-wildcard unknown-tool sentinel after the safety endpoint confirms an
 * `ask` fallback.
 */

test("Lite -> All on the same session emits exactly the sentinel and no real tools", async () => {
  reset();
  const oc = api.getOcApi("local");
  await oc.sendPromptAsync("/proj/x", "ses_sticky", {
    agent: "build",
    chatTools: { preset: "lite", catalog },
    parts: textPart,
  } as never);
  await oc.sendPromptAsync("/proj/x", "ses_sticky", {
    agent: "build",
    chatTools: { preset: "all" },
    parts: textPart,
  } as never);

  const prompts = promptCalls();
  assert.equal(prompts.length, 2);
  const firstTools = bodyOf(prompts[0]).tools as Record<string, boolean>;
  assert.equal(firstTools.edit, false, "first lite prompt still arms the deny");

  const resetTools = bodyOf(prompts[1]).tools as Record<string, boolean>;
  assert.deepEqual(
    resetTools,
    { __opencode_studio_reset__: true },
    "Lite -> All must send exactly the unknown-tool sentinel"
  );
  assert.equal(Object.keys(resetTools).length, 1);
  assert.equal(Object.values(resetTools).some((value) => value === false), false);
  for (const realTool of [
    "read",
    "glob",
    "grep",
    "list",
    "lsp",
    "webfetch",
    "websearch",
    "todowrite",
    "task",
    "edit",
    "bash",
  ]) {
    assert.equal(
      realTool in resetTools,
      false,
      `${realTool} must not be enabled/disabled by the reset`
    );
  }
  assert.equal(mockState.markerBySession.get("ses_sticky"), true);
  assert.ok(
    calls.some((call) => call.url.includes("/tools-reset-safety")),
    "reset requires the safety confirmation"
  );
});

test("Lite -> Orchestrator across a reload resets without ever sending false", async () => {
  reset();
  const beforeReload = api.getOcApi("local");
  await beforeReload.sendPromptAsync("/proj/x", "ses_orch", {
    agent: "build",
    chatTools: { preset: "lite", catalog },
    parts: textPart,
  } as never);
  const putsBefore = calls.filter(
    (call) => (call.init.method ?? "").toUpperCase() === "PUT"
  ).length;

  // A fresh factory models a page reload: it must re-read the persisted marker.
  const afterReload = api.getOcApi("local");
  await afterReload.sendPromptAsync("/proj/x", "ses_orch", {
    agent: "orchestrator",
    chatTools: { preset: "all" },
    // Hostile raw false must still be ignored on orchestrator.
    tools: { edit: false, bash: false, task: false },
    parts: textPart,
  } as never);

  const prompts = promptCalls();
  assert.equal(prompts.length, 2);
  assert.equal(Object.prototype.hasOwnProperty.call(bodyOf(prompts[0]), "tools"), true);

  const orchestratorBody = bodyOf(prompts[1]);
  const tools = orchestratorBody.tools as Record<string, boolean> | undefined;
  assert.deepEqual(
    tools,
    { __opencode_studio_reset__: true },
    "reload -> Orchestrator must send exactly the unknown-tool sentinel"
  );
  assert.equal(Object.values(tools).some((value) => value === false), false);
  for (const realTool of ["read", "glob", "grep", "task", "edit", "bash", "write"]) {
    assert.equal(
      realTool in tools,
      false,
      `${realTool} must never be sent true/false on orchestrator`
    );
  }

  const putsAfter = calls.filter(
    (call) => (call.init.method ?? "").toUpperCase() === "PUT"
  ).length;
  assert.equal(putsAfter, putsBefore, "orchestrator never persists a marker");
  assert.ok(
    calls.some(
      (call) =>
        call.url.includes("/session-prefs?sessionId=ses_orch") &&
        (call.init.method ?? "GET").toUpperCase() === "GET"
    ),
    "reloaded factory re-reads the persisted marker"
  );
});

test("plan -> Build arms the marker via the plan guard, then resets on Build", async () => {
  reset();
  const oc = api.getOcApi("local");
  await oc.sendPromptAsync("/proj/x", "ses_plan_build", {
    agent: "plan",
    chatTools: { preset: "all" },
    parts: textPart,
  } as never);
  await oc.sendPromptAsync("/proj/x", "ses_plan_build", {
    agent: "build",
    chatTools: { preset: "all" },
    parts: textPart,
  } as never);

  const prompts = promptCalls();
  assert.equal(prompts.length, 2);
  assert.deepEqual(bodyOf(prompts[0]).tools, {
    write: false,
    edit: false,
    patch: false,
    apply_patch: false,
    bash: false,
  });
  const resetTools = bodyOf(prompts[1]).tools as Record<string, boolean>;
  assert.deepEqual(
    resetTools,
    { __opencode_studio_reset__: true },
    "plan -> Build must send exactly the unknown-tool sentinel"
  );
  assert.equal(resetTools.edit, undefined);
  assert.equal(resetTools.bash, undefined);
  assert.equal(Object.values(resetTools).some((value) => value === false), false);
  assert.equal(mockState.markerBySession.get("ses_plan_build"), true);
});

test("unsafe reset guard rejects the prompt instead of forwarding stale denies", async () => {
  reset();
  const oc = api.getOcApi("local");
  await oc.sendPromptAsync("/proj/x", "ses_unsafe", {
    agent: "build",
    chatTools: { preset: "lite", catalog },
    parts: textPart,
  } as never);
  mockState.safe = false;
  const before = promptCalls().length;

  await assert.rejects(
    () =>
      oc.sendPromptAsync("/proj/x", "ses_unsafe", {
        agent: "build",
        chatTools: { preset: "all" },
        parts: textPart,
      } as never),
    /Sticky tool permissions cannot be safely reset/
  );

  assert.equal(promptCalls().length, before, "unsafe reset forwards no prompt");
  assert.ok(calls.some((call) => call.url.includes("/tools-reset-safety")));
});

test("failed marker persistence fails closed before the prompt", async () => {
  reset();
  mockState.failMarkerSave = true;

  await assert.rejects(
    () =>
      api.getOcApi("local").sendPromptAsync("/proj/x", "ses_fail", {
        agent: "build",
        chatTools: { preset: "lite", catalog },
        parts: textPart,
      } as never),
    /Could not save the sticky tool-filter safety marker/
  );

  assert.equal(promptCalls().length, 0, "no prompt is forwarded when the marker fails");
});

test("reset transport never leaks UI metadata or the marker into the prompt body", async () => {
  reset();
  const oc = api.getOcApi("local");
  await oc.sendPromptAsync("/proj/x", "ses_meta", {
    agent: "build",
    chatTools: { preset: "custom", disabledTools: ["edit"], catalog },
    parts: textPart,
  } as never);
  await oc.sendPromptAsync("/proj/x", "ses_meta", {
    agent: "build",
    chatTools: { preset: "all" },
    parts: textPart,
  } as never);

  const resetPrompt = promptCalls()[1];
  const body = bodyOf(resetPrompt);
  for (const forbidden of ["chatTools", "toolsFilterApplied", "catalog"]) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(body, forbidden),
      false,
      `${forbidden} must never reach prompt_async`
    );
  }

  const markerPuts = calls.filter(
    (call) =>
      call.url.includes("/session-prefs") &&
      (call.init.method ?? "").toUpperCase() === "PUT"
  );
  assert.equal(markerPuts.length, 1, "marker is persisted exactly once");
  assert.equal(
    (markerPuts[0].body as { toolsFilterApplied?: boolean }).toolsFilterApplied,
    true
  );
});
