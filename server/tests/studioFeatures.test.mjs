import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import EventEmitter from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import {
  clearAutoReviewLog,
  getAutoReviewLog,
  recordAutoReviewEntry,
  runSubagentAutoReview,
} from "../dist/autoReview.js";
import {
  cleanWhisperTranscript,
  detectVoiceStatus,
  transcribeAudioBuffer,
} from "../dist/voice.js";
import {
  parseMemoryHealthOutput,
  parseMemorySearchOutput,
} from "../dist/memoryBridge.js";
import { TerminalManager } from "../dist/terminal.js";
import {
  getSubagentsConfig,
  updateSubagentsConfig,
} from "../dist/subagents.js";
import {
  buildToolsCatalog,
  checkToolsResetSafety,
  evaluateToolsResetSafety,
  mergeSessionPrefs,
  validateSessionPrefsPatch,
  withSessionPrefsDefaults,
} from "../dist/sessionPrefs.js";
import { EngineManager } from "../dist/engine.js";
import {
  preparePortableOpencodeConfig,
  sanitizePluginList,
} from "../dist/config.js";
import { shouldPreserveUpstreamOnClientClose } from "../dist/proxy.js";
import {
  createStudioRequestHandler,
  syncGoPoolPluginRegistration,
} from "../dist/index.js";

test("autoReview audit log records, returns newest-first, and clears cleanly", () => {
  clearAutoReviewLog();
  assert.deepEqual(getAutoReviewLog(), []);

  recordAutoReviewEntry(
    {
      permission: "bash",
      patterns: ["npm test"],
      directory: "/tmp/demo",
    },
    {
      decision: "approve",
      risk: "low",
      reason: "Routine test run",
      source: "subagent",
      model: "nanogpt/gemini-3-flash-preview",
      durationMs: 420,
    }
  );
  recordAutoReviewEntry(
    {
      permission: "edit",
      patterns: [".env.local"],
      directory: "/tmp/demo",
    },
    {
      decision: "reject",
      risk: "high",
      reason: "Secret file blocked by hard policy",
      source: "policy",
      durationMs: 2,
    }
  );

  const entries = getAutoReviewLog();
  assert.equal(entries.length, 2);
  assert.equal(entries[0].decision, "reject");
  assert.equal(entries[0].source, "policy");
  assert.equal(entries[1].decision, "approve");
  assert.equal(entries[1].model, "nanogpt/gemini-3-flash-preview");

  clearAutoReviewLog();
  assert.deepEqual(getAutoReviewLog(), []);
});

test("runSubagentAutoReview prefers dedicated cfg.autoReviewModel over active chat req.model", async () => {
  clearAutoReviewLog();
  let capturedMessageBody = null;

  const mockFetch = async (url, init = {}) => {
    const method = init.method || "GET";
    if (method === "POST" && String(url).includes("/session?")) {
      return new Response(JSON.stringify({ id: "ses_fast_rev" }), { status: 200 });
    }
    if (method === "POST" && String(url).includes("/session/ses_fast_rev/message")) {
      capturedMessageBody = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          info: { providerID: "nanogpt", modelID: "gemini-3-flash-preview" },
          parts: [
            {
              type: "text",
              text: '{"decision":"approve","risk":"low","reason":"Safe git status"}',
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (method === "DELETE" && String(url).includes("/session/ses_fast_rev")) {
      return new Response("true", { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };

  const verdict = await runSubagentAutoReview(
    {
      engineHost: "127.0.0.1",
      enginePort: 4096,
      autoReviewModel: { providerID: "nanogpt", modelID: "gemini-3-flash-preview" },
    },
    {
      permission: "bash",
      patterns: ["git status"],
      directory: "/tmp/demo",
      model: { providerID: "openai", modelID: "gpt-5.6-sol" },
    },
    mockFetch
  );

  assert.equal(verdict.decision, "approve");
  assert.deepEqual(capturedMessageBody.model, {
    providerID: "nanogpt",
    modelID: "gemini-3-flash-preview",
  });
  assert.equal(verdict.model, "nanogpt/gemini-3-flash-preview");

  const log = getAutoReviewLog(5);
  assert.equal(log.length, 1);
  assert.equal(log[0].model, "nanogpt/gemini-3-flash-preview");
  clearAutoReviewLog();
});

test("voice helpers detect local whisper-cpp and clean whisper artifacts", () => {
  const cleaned = cleanWhisperTranscript(
    "  [BLANK_AUDIO]\nПривет, запусти тесты!  (music)  \n\n [SILENCE]  "
  );
  assert.equal(cleaned, "Привет, запусти тесты!");

  const status = detectVoiceStatus();
  assert.equal(typeof status.available, "boolean");
  if (process.platform === "darwin" && fs.existsSync("/opt/homebrew/bin/whisper-cli")) {
    assert.equal(status.available, true);
    assert.equal(status.engine, "whisper-cpp");
    assert.ok(status.modelName?.endsWith(".bin"));
  }
});

test("voice end-to-end transcribeAudioBuffer runs ffmpeg + whisper-cli cleanly on macOS", async () => {
  const status = detectVoiceStatus();
  if (!status.available || !status.ffmpegPath) return;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-voice-test-"));
  const wavPath = path.join(tmpDir, "silence.wav");
  try {
    execFileSync(status.ffmpegPath, [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=16000:cl=mono",
      "-t",
      "1",
      "-c:a",
      "pcm_s16le",
      wavPath,
    ]);
    const buf = fs.readFileSync(wavPath);
    const res = await transcribeAudioBuffer(buf, { mimeType: "audio/wav", language: "auto" });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(typeof res.text, "string");
      assert.ok(res.durationMs >= 0);
      assert.equal(res.model, status.modelName);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("memoryBridge parses health JSON and numbered search results accurately", () => {
  const health = parseMemoryHealthOutput(`Database health check:
{
  "version": "10.35.0",
  "validation": { "status": "healthy", "message": "Database is healthy" },
  "statistics": {
    "status": "healthy",
    "backend": "sqlite_vec",
    "total_memories": 45,
    "missing_embeddings": 3,
    "embedding_model": "all-MiniLM-L6-v2"
  }
}`);
  assert.equal(health.available, true);
  assert.equal(health.status, "healthy");
  assert.equal(health.totalMemories, 45);
  assert.equal(health.missingEmbeddings, 3);
  assert.equal(health.embeddingModel, "all-MiniLM-L6-v2");
  assert.equal(health.backend, "sqlite_vec");
  assert.equal(health.version, "10.35.0");

  const searchRaw = `Found 2 memories:

1. Studio for OpenCode runs on port 4097
   Hash: abcdef1234567890
   Created: 2026-11-27T12:00:00Z [studio-for-opencode, infra]

2. Single-writer rule for memory.db
   Hash: 0987654321fedcba
   Created: 2026-11-26T09:15:00Z [memory, safety]
`;
  const items = parseMemorySearchOutput(searchRaw);
  assert.equal(items.length, 2);
  assert.equal(items[0].content, "Studio for OpenCode runs on port 4097");
  assert.equal(items[0].content_hash, "abcdef1234567890");
  assert.deepEqual(items[0].tags, ["studio-for-opencode", "infra"]);
  assert.equal(items[1].content_hash, "0987654321fedcba");
  assert.deepEqual(items[1].tags, ["memory", "safety"]);
});

test("TerminalManager spawns real PTY, streams output over SSE, resizes, and disposes", async () => {
  const mgr = new TerminalManager();
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-term-test-"));
  const fakeCfg = {
    rootDir,
    projectsRoot: rootDir,
    allowedRoots: [rootDir],
    customProjects: [],
    workspaceSettingsPath: path.join(rootDir, "ws.json"),
    opencodeConfigPath: path.join(rootDir, "oc.json"),
  };

  try {
    const created = mgr.create(fakeCfg, { cwd: rootDir, cols: 80, rows: 24 });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const sseChunks = [];
    const mockRes = new EventEmitter();
    mockRes.writeHead = () => {};
    mockRes.write = (chunk) => {
      sseChunks.push(String(chunk));
      return true;
    };
    mockRes.end = () => {};

    assert.equal(mgr.attachStream(created.id, mockRes), true);
    assert.equal(mgr.resize(created.id, 100, 30), true);
    assert.equal(mgr.writeInput(created.id, "echo HELLO_STUDIO_PTY\r"), true);

    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (sseChunks.join("").includes("HELLO_STUDIO_PTY")) break;
      await new Promise((r) => setTimeout(r, 80));
    }

    assert.ok(
      sseChunks.join("").includes("HELLO_STUDIO_PTY"),
      `Expected PTY output to contain HELLO_STUDIO_PTY, got: ${sseChunks.join("").slice(0, 400)}`
    );

    mockRes.emit("close");
    assert.equal(mgr.dispose(created.id), true);
  } finally {
    mgr.disposeAll();
    if (process.platform === "win32") {
      await new Promise((r) => setTimeout(r, 150));
    }
    try {
      fs.rmSync(rootDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      // Windows may briefly hold CWD handle on temp dir while powershell.exe exits
    }
  }
});

test("subagents config loads defaults, switches quota presets, and preserves unrelated opencode config", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-subagents-test-"));
  const cfgPath = path.join(tmpDir, "opencode.test.json");
  fs.writeFileSync(
    cfgPath,
    JSON.stringify(
      {
        default_agent: "build",
        mcp: { Context7: { type: "remote", url: "https://mcp.context7.com/mcp" } },
        agent: {
          explore: { mode: "subagent", model: "opencode-go/deepseek-v4.1-flash", steps: 20 },
          researcher: { mode: "subagent", model: "opencode-go/deepseek-v4.1-flash", steps: 16 },
          coder: { mode: "subagent", model: "opencode-go/deepseek-v4.1-flash", steps: 32 },
          "senior-coder": { mode: "subagent", model: "opencode-go/deepseek-v4-pro", steps: 32 },
          architect: { mode: "subagent", model: "opencode-go/deepseek-v4-pro", steps: 22 },
          reviewer: { mode: "subagent", model: "opencode-go/glm-5.3", steps: 24 },
          tester: { mode: "subagent", model: "opencode-go/deepseek-v4.1-flash", steps: 24 },
          general: { mode: "subagent", model: "opencode-go/deepseek-v4.1-flash", steps: 28 },
        },
      },
      null,
      2
    )
  );
  const fakeCfg = { opencodeConfigPath: cfgPath };

  try {
    const initial = getSubagentsConfig(fakeCfg);
    assert.equal(initial.activePreset, "opencode-go-smart");
    assert.equal(initial.roles.length, 8);
    assert.equal(initial.roles.find((r) => r.id === "coder")?.toolsScope, "edit-shell");
    assert.equal(initial.roles.find((r) => r.id === "senior-coder")?.model, "opencode-go/deepseek-v4-pro");

    const venicePreset = updateSubagentsConfig(fakeCfg, { preset: "cache-smart-venice" });
    assert.equal(venicePreset.activePreset, "cache-smart-venice");
    assert.equal(venicePreset.roles.find((r) => r.id === "architect")?.model, "venice/qwen-4-max");

    const googlePreset = updateSubagentsConfig(fakeCfg, { preset: "cache-smart-google" });
    assert.equal(googlePreset.activePreset, "cache-smart-google");
    assert.equal(googlePreset.roles.find((r) => r.id === "architect")?.model, "google/gemini-4-hydrogen");

    const free = updateSubagentsConfig(fakeCfg, { preset: "zero-cost" });
    assert.equal(free.activePreset, "zero-cost");
    assert.equal(
      free.roles.find((r) => r.id === "explore")?.model,
      "opencode/deepseek-v4.1-flash-free"
    );

    const restored = updateSubagentsConfig(fakeCfg, { preset: "opencode-go-smart" });
    assert.deepEqual(
      restored.roles.filter((r) => r.model === "opencode-go/deepseek-v4.1-flash").map((r) => r.id).sort(),
      ["coder", "explore", "general", "researcher", "tester"]
    );

    const custom = updateSubagentsConfig(fakeCfg, {
      updates: [{ id: "coder", model: "nano-gpt/qwen/qwen3-coder-next", steps: 14 }],
    });
    assert.equal(custom.activePreset, "custom");
    assert.equal(custom.roles.find((r) => r.id === "coder")?.model, "nano-gpt/qwen/qwen3-coder-next");
    assert.equal(custom.roles.find((r) => r.id === "coder")?.steps, 14);

    // Verify unrelated fields in config were never lost
    const rawOnDisk = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    assert.equal(rawOnDisk.default_agent, "build");
    assert.equal(rawOnDisk.mcp.Context7.url, "https://mcp.context7.com/mcp");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("subagent config preserves configured role variant without real config reads", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-role-variant-"));
  const cfgPath = path.join(tmpDir, "opencode.test.json");
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({
      agent: {
        coder: {
          mode: "subagent",
          model: "opencode-go/deepseek-v4.1-flash",
          steps: 20,
          variant: "thinking",
        },
        explore: { mode: "subagent", model: "opencode-go/deepseek-v4.1-flash" },
      },
    }),
    "utf8"
  );
  try {
    const out = getSubagentsConfig({ opencodeConfigPath: cfgPath });
    assert.equal(out.roles.find((r) => r.id === "coder")?.variant, "thinking");
    assert.equal(out.roles.find((r) => r.id === "explore")?.variant, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("session prefs roundtrip keeps legacy fields and normalizes tools safely", () => {
  const prev = {
    sessionId: "ses_r1",
    updatedAt: 10,
    model: { providerID: "openai", modelID: "gpt-5.4" },
    customLegacy: { keep: true },
  };
  const next = mergeSessionPrefs(prev, {
    sessionId: "ses_r1",
    toolsPreset: "custom",
    disabledTools: [
      " mcp_A_* ",
      "bad id",
      "mcp_A_*",
      "__proto__",
      "constructor",
      42,
      "bash",
      "x\n",
    ],
  });
  assert.equal(next.toolsPreset, "custom");
  assert.deepEqual(next.disabledTools, ["mcp_A_*", "bash"]);
  assert.deepEqual(next.model, { providerID: "openai", modelID: "gpt-5.4" });
  assert.deepEqual(next.customLegacy, { keep: true });
  assert.ok(next.updatedAt > 10);
});

test("legacy session prefs default toolsPreset to all without dropping saved fields", () => {
  const entry = withSessionPrefsDefaults({
    sessionId: "ses_legacy",
    updatedAt: 123,
    reasoningEffort: "high",
    legacyFlag: "keep",
  });
  assert.equal(entry.toolsPreset, "all");
  assert.deepEqual(entry.disabledTools, []);
  assert.equal(entry.reasoningEffort, "high");
  assert.equal(entry.legacyFlag, "keep");
  assert.equal(withSessionPrefsDefaults(null), null);
});

test("session prefs partial merge does not erase saved tools fields", () => {
  const saved = mergeSessionPrefs(
    { sessionId: "ses_p", updatedAt: 1 },
    { sessionId: "ses_p", toolsPreset: "no-mcp", disabledTools: ["websearch", "Context7_*"] }
  );
  const patched = mergeSessionPrefs(saved, {
    sessionId: "ses_p",
    model: { providerID: "x", modelID: "y" },
  });
  assert.equal(patched.toolsPreset, "no-mcp");
  assert.deepEqual(patched.disabledTools, ["websearch", "Context7_*"]);
  assert.deepEqual(patched.model, { providerID: "x", modelID: "y" });
});

test("session prefs reject invalid tools field types explicitly", () => {
  assert.equal(validateSessionPrefsPatch({ toolsPreset: "all" }), null);
  assert.equal(validateSessionPrefsPatch({ disabledTools: ["bash"] }), null);
  assert.match(String(validateSessionPrefsPatch({ toolsPreset: 5 })), /toolsPreset/i);
  assert.match(String(validateSessionPrefsPatch({ toolsPreset: "everything" })), /toolsPreset/i);
  assert.match(String(validateSessionPrefsPatch({ disabledTools: "bash" })), /disabledTools/i);
});

test("tools catalog whitelists name/status/prefix and drops runtime secrets", async () => {
  let seenUrl = "";
  const fetchImpl = async (url) => {
    seenUrl = String(url);
    return new Response(
      JSON.stringify({
        mcp: [
          {
            name: "My_Server",
            status: "connected",
            command: "run --token=CMD_SECRET",
            env: { TOKEN: "ENV_SECRET" },
            url: "https://secret.example",
            headers: { authorization: "Bearer HEADER_SECRET" },
            error: "ERROR_SECRET",
          },
          { id: "lower_case", enabled: true, command: "CMD_SECRET" },
          { name: "__proto__", status: "failed" },
          { name: "bad\nname", status: "failed" },
        ],
      }),
      { status: 200 }
    );
  };
  const catalog = await buildToolsCatalog("C:/work/Demo App", {
    engineUrl: "http://127.0.0.1:4096",
    fetchImpl,
  });
  const parsed = new URL(seenUrl);
  assert.equal(parsed.pathname, "/mcp");
  assert.equal(parsed.searchParams.get("directory"), "C:/work/Demo App");
  assert.deepEqual(catalog.mcpServers, [
    { name: "My_Server", status: "connected", prefix: "My_Server_*" },
    { name: "lower_case", status: "enabled", prefix: "lower_case_*" },
  ]);
  assert.deepEqual(
    catalog.groups.map((g) => g.id),
    ["ctx", "subagents", "edit", "web", "shell"]
  );
  const serialized = JSON.stringify(catalog);
  for (const secret of [
    "CMD_SECRET",
    "ENV_SECRET",
    "HEADER_SECRET",
    "ERROR_SECRET",
    "secret.example",
  ]) {
    assert.ok(!serialized.includes(secret), `leaked ${secret}`);
  }
});

test("tools catalog falls back to configured MCP names when runtime is unavailable", async () => {
  const catalog = await buildToolsCatalog(null, {
    engineUrl: "http://127.0.0.1:1",
    fetchImpl: async () => {
      throw new Error("offline");
    },
    configuredNames: ["Fallback_Server", "__proto__", "Cmd", "Cmd"],
  });
  assert.deepEqual(catalog.mcpServers, [
    { name: "Cmd", status: "configured", prefix: "Cmd_*" },
    { name: "Fallback_Server", status: "configured", prefix: "Fallback_Server_*" },
  ]);
});

test("tools catalog timeout falls back without aborting upstream /mcp (prevents OpenCode 499 instance poison)", async () => {
  let receivedSignal = null;
  let resolveFetch = null;
  const fetchImpl = (_url, init) => {
    receivedSignal = init?.signal ?? null;
    return new Promise((resolve) => {
      resolveFetch = resolve;
    });
  };
  const catalog = await buildToolsCatalog("C:/work/ColdProject", {
    engineUrl: "http://127.0.0.1:4096",
    fetchImpl,
    timeoutMs: 25,
    configuredNames: ["Exa", "Context7"],
  });
  assert.equal(receivedSignal, null, "must not pass an aborting AbortSignal to GET /mcp");
  assert.deepEqual(catalog.mcpServers, [
    { name: "Context7", status: "configured", prefix: "Context7_*" },
    { name: "Exa", status: "configured", prefix: "Exa_*" },
  ]);
  // Cleanly settle the background fetch
  resolveFetch?.(new Response(JSON.stringify({}), { status: 200 }));
});

test("studio tools catalog route requires auth, forwards directory, and keeps prefs isolated", async () => {
  let seenMcpUrl = "";
  const engineSrv = http.createServer((req, res) => {
    if (req.url?.startsWith("/mcp")) {
      seenMcpUrl = req.url;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          servers: [
            {
              name: "Runtime_MCP",
              status: "connected",
              command: "SECRET_CMD",
              env: { TOKEN: "SECRET_TOKEN" },
            },
          ],
        })
      );
      return;
    }
    res.writeHead(404);
    res.end("nope");
  });
  await new Promise((resolve) => engineSrv.listen(0, "127.0.0.1", resolve));
  const enginePort = engineSrv.address().port;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-catalog-"));
  let gw;
  try {
    fs.mkdirSync(path.join(root, "ui"), { recursive: true });
    fs.mkdirSync(path.join(root, "state"), { recursive: true });
    const cfgPath = path.join(root, "opencode.runtime.json");
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({ mcp: { Config_MCP: { command: "CONFIG_SECRET" } } }),
      "utf8"
    );
    const cfg = {
      rootDir: root,
      stateDir: path.join(root, "state"),
      uiDistDir: path.join(root, "ui"),
      opencodeConfigPath: cfgPath,
      projectsRoot: root,
      allowedRoots: [root],
      skillsDir: path.join(root, "skills"),
      contextModeDir: path.join(root, "ctx"),
      queueDir: path.join(root, "queue"),
      engineHost: "127.0.0.1",
      enginePort,
      studioPort: 0,
      tailscaleHost: null,
      machineName: "TEST-HOST",
      peerName: null,
      peerUrl: null,
      authToken: "route-secret-token",
      peerAuthToken: null,
      noSpawnEngine: true,
    };
    const engine = new EngineManager(cfg);
    const handler = createStudioRequestHandler(cfg, engine);
    gw = http.createServer((req, res) => void handler(req, res));
    await new Promise((resolve) => gw.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${gw.address().port}`;
    const directory = "C:/work/Demo";
    const authHeaders = { authorization: "Bearer route-secret-token" };

    const unauth = await fetch(
      `${base}/api/studio/tools-catalog?directory=${encodeURIComponent(directory)}`
    );
    assert.equal(unauth.status, 401);

    const res = await fetch(
      `${base}/api/studio/tools-catalog?directory=${encodeURIComponent(directory)}`,
      { headers: authHeaders }
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.mcpServers, [
      { name: "Runtime_MCP", status: "connected", prefix: "Runtime_MCP_*" },
    ]);
    assert.equal(
      new URL(`http://x${seenMcpUrl}`).searchParams.get("directory"),
      directory
    );
    assert.ok(!JSON.stringify(body).includes("SECRET"));

    const putPrefs = async (payload) =>
      fetch(`${base}/api/studio/session-prefs`, {
        method: "PUT",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
    assert.equal((await putPrefs({ sessionId: "ses_a", toolsPreset: "lite", disabledTools: ["websearch"] })).status, 200);
    assert.equal((await putPrefs({ sessionId: "ses_b", toolsPreset: "custom", disabledTools: ["bash"] })).status, 200);
    assert.equal((await putPrefs({ sessionId: "ses_a", model: { providerID: "openai", modelID: "gpt-5.4" } })).status, 200);
    const getPrefs = async (sessionId) =>
      (
        await fetch(`${base}/api/studio/session-prefs?sessionId=${sessionId}`, {
          headers: authHeaders,
        })
      ).json();
    const a = await getPrefs("ses_a");
    const b = await getPrefs("ses_b");
    assert.equal(a.prefs.toolsPreset, "lite");
    assert.deepEqual(a.prefs.disabledTools, ["websearch"]);
    assert.deepEqual(a.prefs.model, { providerID: "openai", modelID: "gpt-5.4" });
    assert.equal(b.prefs.toolsPreset, "custom");
    assert.deepEqual(b.prefs.disabledTools, ["bash"]);
    assert.equal(b.prefs.model, undefined);

    const badPreset = await putPrefs({ sessionId: "ses_a", toolsPreset: 5 });
    assert.equal(badPreset.status, 400);
  } finally {
    if (gw) await new Promise((resolve) => gw.close(resolve));
    await new Promise((resolve) => engineSrv.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("tools reset sticky marker defaults false, preserves legacy fields, and cannot be erased", () => {
  const legacy = withSessionPrefsDefaults({
    sessionId: "ses_marker_legacy",
    updatedAt: 1,
    legacyFlag: "keep",
  });
  assert.equal(legacy.toolsFilterApplied, false);
  assert.equal(legacy.legacyFlag, "keep");
  assert.equal(
    withSessionPrefsDefaults({ toolsFilterApplied: true }).toolsFilterApplied,
    true
  );
  assert.equal(
    withSessionPrefsDefaults({ toolsFilterApplied: "yes" }).toolsFilterApplied,
    false
  );

  const applied = mergeSessionPrefs(
    { sessionId: "ses_marker", updatedAt: 1 },
    { sessionId: "ses_marker", toolsFilterApplied: true, toolsPreset: "lite" }
  );
  assert.equal(applied.toolsFilterApplied, true);
  assert.equal(applied.toolsPreset, "lite");

  const staleFalse = mergeSessionPrefs(applied, {
    sessionId: "ses_marker",
    toolsFilterApplied: false,
  });
  assert.equal(staleFalse.toolsFilterApplied, true);
  assert.equal(staleFalse.toolsPreset, "lite");

  const omitted = mergeSessionPrefs(applied, {
    sessionId: "ses_marker",
    model: { providerID: "openai", modelID: "gpt-5.4" },
  });
  assert.equal(omitted.toolsFilterApplied, true);
  assert.deepEqual(omitted.model, { providerID: "openai", modelID: "gpt-5.4" });

  const freshFalse = mergeSessionPrefs(
    { sessionId: "ses_fresh", updatedAt: 1 },
    { sessionId: "ses_fresh", toolsFilterApplied: false }
  );
  assert.equal(freshFalse.toolsFilterApplied, false);

  assert.equal(validateSessionPrefsPatch({ toolsFilterApplied: true }), null);
  assert.equal(validateSessionPrefsPatch({ toolsFilterApplied: false }), null);
  assert.match(
    String(validateSessionPrefsPatch({ toolsFilterApplied: "true" })),
    /toolsFilterApplied/i
  );
  assert.match(
    String(validateSessionPrefsPatch({ toolsFilterApplied: 1 })),
    /toolsFilterApplied/i
  );
});

test("tools reset safety evaluator fails closed and honors permission ordering", () => {
  assert.equal(evaluateToolsResetSafety(null), false);
  assert.equal(evaluateToolsResetSafety({}), false);
  assert.equal(evaluateToolsResetSafety({ permission: "ask" }), true);
  assert.equal(evaluateToolsResetSafety({ permission: "deny" }), true);
  assert.equal(evaluateToolsResetSafety({ permission: "allow" }), false);
  assert.equal(evaluateToolsResetSafety({ permission: "unknown" }), false);

  assert.equal(
    evaluateToolsResetSafety({
      permission: { edit: "ask", bash: "ask", external_directory: "ask" },
    }),
    true
  );
  assert.equal(
    evaluateToolsResetSafety({
      permission: { edit: "deny", bash: "deny", external_directory: "deny" },
    }),
    true
  );
  assert.equal(
    evaluateToolsResetSafety({
      permission: {
        edit: "ask",
        bash: "ask",
        external_directory: "ask",
        read: "allow",
      },
    }),
    true
  );
  assert.equal(
    evaluateToolsResetSafety({ permission: { edit: "ask", bash: "ask" } }),
    false
  );

  // Last matching key wins when '*' competes with an explicit permission.
  assert.equal(
    evaluateToolsResetSafety({
      permission: {
        edit: "allow",
        "*": "ask",
        bash: "ask",
        external_directory: "ask",
      },
    }),
    true
  );
  assert.equal(
    evaluateToolsResetSafety({
      permission: {
        "*": "ask",
        edit: "allow",
        bash: "ask",
        external_directory: "ask",
      },
    }),
    false
  );

  // Nested command-specific rules fail closed if any allow is reachable.
  assert.equal(
    evaluateToolsResetSafety({
      permission: {
        edit: "ask",
        external_directory: "ask",
        bash: { "*": "ask", "git *": "allow" },
      },
    }),
    false
  );
  assert.equal(
    evaluateToolsResetSafety({
      permission: {
        edit: "ask",
        external_directory: "ask",
        bash: { "*": "deny", "git *": "ask" },
      },
    }),
    true
  );
  assert.equal(
    evaluateToolsResetSafety({
      permission: { edit: "ask", external_directory: "ask", bash: {} },
    }),
    false
  );
  assert.equal(
    evaluateToolsResetSafety({
      permission: {
        edit: "ask",
        external_directory: "ask",
        bash: { "*": "maybe" },
      },
    }),
    false
  );

  // Wrapped effective-config payloads and malformed values stay fail-closed.
  assert.equal(
    evaluateToolsResetSafety({
      config: {
        permission: { edit: "ask", bash: "ask", external_directory: "ask" },
      },
    }),
    true
  );
  assert.equal(
    evaluateToolsResetSafety({
      permission: { edit: true, bash: "ask", external_directory: "ask" },
    }),
    false
  );
});

test("tools reset safety fetch forwards directory and fails closed on errors", async () => {
  let seenUrl = "";
  const safe = await checkToolsResetSafety("C:/work/Demo App", {
    engineUrl: "http://127.0.0.1:4096/",
    fetchImpl: async (url) => {
      seenUrl = String(url);
      return new Response(
        JSON.stringify({
          permission: { edit: "ask", bash: "ask", external_directory: "ask" },
        }),
        { status: 200 }
      );
    },
  });
  assert.equal(safe, true);
  const parsed = new URL(seenUrl);
  assert.equal(parsed.pathname, "/config");
  assert.equal(parsed.searchParams.get("directory"), "C:/work/Demo App");

  const unsafe = await checkToolsResetSafety("C:/work/Demo", {
    engineUrl: "http://127.0.0.1:4096",
    fetchImpl: async () =>
      new Response(JSON.stringify({ permission: { edit: "allow" } }), {
        status: 200,
      }),
  });
  assert.equal(unsafe, false);

  const failing = [
    async () => {
      throw new Error("offline");
    },
    async () => new Response("nope", { status: 500 }),
    async () => new Response("{not json", { status: 200 }),
    async () => ({
      ok: true,
      json: async () => {
        throw new Error("bad payload");
      },
    }),
  ];
  for (const fetchImpl of failing) {
    assert.equal(
      await checkToolsResetSafety("C:/work/Demo", {
        engineUrl: "http://127.0.0.1:4096",
        fetchImpl,
      }),
      false
    );
  }

  const timedOut = await checkToolsResetSafety("C:/work/Demo", {
    engineUrl: "http://127.0.0.1:4096",
    timeoutMs: 5,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  });
  assert.equal(timedOut, false);
});

test("studio tools reset safety route is authenticated and exposes only safe boolean", async () => {
  let enginePermission = {
    edit: "ask",
    bash: "ask",
    external_directory: "ask",
  };
  let seenConfigUrl = "";
  const engineSrv = http.createServer((req, res) => {
    if (req.url?.startsWith("/config")) {
      seenConfigUrl = req.url;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          permission: enginePermission,
          model: "ENGINE_SECRET_MODEL",
          env: { TOKEN: "ENGINE_SECRET_TOKEN" },
        })
      );
      return;
    }
    res.writeHead(404);
    res.end("nope");
  });
  await new Promise((resolve) => engineSrv.listen(0, "127.0.0.1", resolve));
  const enginePort = engineSrv.address().port;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-reset-safety-"));
  let gw;
  try {
    fs.mkdirSync(path.join(root, "ui"), { recursive: true });
    fs.mkdirSync(path.join(root, "state"), { recursive: true });
    const cfgPath = path.join(root, "opencode.runtime.json");
    fs.writeFileSync(cfgPath, JSON.stringify({}), "utf8");
    const cfg = {
      rootDir: root,
      stateDir: path.join(root, "state"),
      uiDistDir: path.join(root, "ui"),
      opencodeConfigPath: cfgPath,
      projectsRoot: root,
      allowedRoots: [root],
      skillsDir: path.join(root, "skills"),
      contextModeDir: path.join(root, "ctx"),
      queueDir: path.join(root, "queue"),
      engineHost: "127.0.0.1",
      enginePort,
      studioPort: 0,
      tailscaleHost: null,
      machineName: "TEST-HOST",
      peerName: null,
      peerUrl: null,
      authToken: "reset-safety-token",
      peerAuthToken: null,
      noSpawnEngine: true,
    };
    const engine = new EngineManager(cfg);
    const handler = createStudioRequestHandler(cfg, engine);
    gw = http.createServer((req, res) => void handler(req, res));
    await new Promise((resolve) => gw.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${gw.address().port}`;
    const directory = "C:/work/Reset Demo";
    const authHeaders = { authorization: "Bearer reset-safety-token" };
    const url = `${base}/api/studio/tools-reset-safety?directory=${encodeURIComponent(directory)}`;

    const unauth = await fetch(url);
    assert.equal(unauth.status, 401);

    const safeRes = await fetch(url, { headers: authHeaders });
    assert.equal(safeRes.status, 200);
    const safeBody = await safeRes.json();
    assert.deepEqual(safeBody, { safe: true });
    assert.equal(
      new URL(`http://x${seenConfigUrl}`).searchParams.get("directory"),
      directory
    );

    enginePermission = { edit: "allow", bash: "ask", external_directory: "ask" };
    const unsafeRes = await fetch(url, { headers: authHeaders });
    assert.equal(unsafeRes.status, 200);
    const unsafeText = await unsafeRes.text();
    assert.deepEqual(JSON.parse(unsafeText), { safe: false });
    assert.ok(!unsafeText.includes("ENGINE_SECRET"));

    const putPrefs = async (payload) =>
      fetch(`${base}/api/studio/session-prefs`, {
        method: "PUT",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
    const getPrefs = async (sessionId) =>
      (
        await fetch(`${base}/api/studio/session-prefs?sessionId=${sessionId}`, {
          headers: authHeaders,
        })
      ).json();

    assert.equal(
      (await putPrefs({ sessionId: "ses_reset", toolsFilterApplied: true })).status,
      200
    );
    assert.equal((await getPrefs("ses_reset")).prefs.toolsFilterApplied, true);
    assert.equal(
      (await putPrefs({ sessionId: "ses_reset", toolsFilterApplied: false })).status,
      200
    );
    const afterStaleClear = await getPrefs("ses_reset");
    assert.equal(afterStaleClear.prefs.toolsFilterApplied, true);
    assert.equal(
      (await putPrefs({ sessionId: "ses_reset", toolsFilterApplied: "true" })).status,
      400
    );

    await new Promise((resolve) => engineSrv.close(resolve));
    const downRes = await fetch(url, { headers: authHeaders });
    assert.equal(downRes.status, 200);
    assert.deepEqual(await downRes.json(), { safe: false });
  } finally {
    if (gw) await new Promise((resolve) => gw.close(resolve));
    await new Promise((resolve) => engineSrv.close(resolve)).catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("sanitizePluginList strips inactive go-pool and dead file:// plugin URLs across upgrades", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-plugins-test-"));
  try {
    const existingPlugin = path.join(tmpDir, "custom.js");
    fs.writeFileSync(existingPlugin, "export default {};\n", "utf8");
    const existingUrl = `file://${existingPlugin.startsWith("/") ? "" : "/"}${existingPlugin.replace(/\\/g, "/")}`;
    const missingUrl = `file://${tmpDir.startsWith("/") ? "" : "/"}${path.join(tmpDir, "deleted-old-folder", "opencode-go-pool.js").replace(/\\/g, "/")}`;
    const activeGoPool = path.join(tmpDir, "opencode-go-pool.js");
    fs.writeFileSync(activeGoPool, "export default {};\n", "utf8");
    const goPoolUrl = `file://${activeGoPool.startsWith("/") ? "" : "/"}${activeGoPool.replace(/\\/g, "/")}`;

    assert.deepEqual(
      sanitizePluginList([goPoolUrl, missingUrl, existingUrl, existingUrl], {
        goPoolActive: false,
      }),
      [existingUrl]
    );

    assert.deepEqual(
      sanitizePluginList([goPoolUrl, missingUrl, existingUrl], {
        goPoolActive: true,
      }),
      [goPoolUrl, existingUrl]
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("preparePortableOpencodeConfig keeps plugin=[] on clean install and strips stale go-pool/moved paths", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "studio-portable-cfg-"));
  const stateDir = path.join(tmpRoot, "state");
  try {
    fs.mkdirSync(path.join(tmpRoot, "config"), { recursive: true });
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(
      path.join(tmpRoot, "config", "opencode.portable.json"),
      JSON.stringify({ autoupdate: false, plugin: [] }),
      "utf8"
    );
    fs.writeFileSync(
      path.join(tmpRoot, "config", "STUDIO_INSTRUCTIONS.portable.md"),
      "# Instructions\n",
      "utf8"
    );
    // Simulate upgraded/moved install with stale dead file:// plugin URL
    fs.writeFileSync(
      path.join(stateDir, "opencode.runtime.json"),
      JSON.stringify({
        plugin: ["file:///C:/OldMovedFolder/plugins/opencode-go-pool.js"],
      }),
      "utf8"
    );

    const runtimePath = preparePortableOpencodeConfig(tmpRoot, stateDir);
    const parsed = JSON.parse(fs.readFileSync(runtimePath, "utf8"));
    assert.deepEqual(parsed.plugin, []);
    assert.equal(parsed.instructions.length, 1);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("syncGoPoolPluginRegistration registers go-pool only when active and removes it when disabled", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "studio-gopool-reg-"));
  try {
    fs.mkdirSync(path.join(tmpRoot, "plugins"), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, "plugins", "opencode-go-pool.js"), "export default {};\n", "utf8");
    const cfgPath = path.join(tmpRoot, "opencode.runtime.json");
    fs.writeFileSync(cfgPath, JSON.stringify({ plugin: [] }), "utf8");

    const fakeCfg = { rootDir: tmpRoot, opencodeConfigPath: cfgPath };

    assert.equal(syncGoPoolPluginRegistration(fakeCfg, false), false);
    assert.deepEqual(JSON.parse(fs.readFileSync(cfgPath, "utf8")).plugin, []);

    assert.equal(syncGoPoolPluginRegistration(fakeCfg, true), true);
    const afterEnable = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    assert.equal(afterEnable.plugin.length, 1);
    assert.match(afterEnable.plugin[0], /opencode-go-pool\.js$/);

    assert.equal(syncGoPoolPluginRegistration(fakeCfg, false), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(cfgPath, "utf8")).plugin, []);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("shouldPreserveUpstreamOnClientClose protects read-only cold init probes from 499 poisoning", () => {
  assert.equal(shouldPreserveUpstreamOnClientClose("GET", "/provider"), true);
  assert.equal(shouldPreserveUpstreamOnClientClose("GET", "/provider?directory=%2Ftmp%2Fproj"), true);
  assert.equal(shouldPreserveUpstreamOnClientClose("GET", "/provider/auth?directory=%2Ftmp"), true);
  assert.equal(shouldPreserveUpstreamOnClientClose("GET", "/mcp?directory=%2Ftmp"), true);
  assert.equal(shouldPreserveUpstreamOnClientClose("GET", "/config?directory=%2Ftmp"), true);
  assert.equal(shouldPreserveUpstreamOnClientClose("GET", "/agent?directory=%2Ftmp"), true);
  assert.equal(shouldPreserveUpstreamOnClientClose("GET", "/event"), false);
  assert.equal(shouldPreserveUpstreamOnClientClose("POST", "/session/s1/prompt_async"), false);
});

test("subagent model overrides persist in state/subagent-models.json and reapply on portable config regeneration", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-subagent-models-"));
  try {
    const stateDir = path.join(tmp, "state");
    fs.mkdirSync(stateDir, { recursive: true });
    const cfgPath = path.join(tmp, "opencode.test.json");
    fs.writeFileSync(cfgPath, JSON.stringify({ agent: {} }), "utf8");
    const fakeCfg = { opencodeConfigPath: cfgPath, stateDir };
    const modelsPath = path.join(stateDir, "subagent-models.json");

    updateSubagentsConfig(fakeCfg, { preset: "opencode-go-smart" });
    assert.deepEqual(JSON.parse(fs.readFileSync(modelsPath, "utf8")), {});

    updateSubagentsConfig(fakeCfg, {
      updates: [{ id: "coder", model: "nano-gpt/qwen/coder" }],
    });
    assert.deepEqual(JSON.parse(fs.readFileSync(modelsPath, "utf8")), {
      coder: "nano-gpt/qwen/coder",
    });

    updateSubagentsConfig(fakeCfg, {
      updates: [{ id: "coder", model: "opencode-go/deepseek-v4.1-flash" }],
    });
    assert.deepEqual(JSON.parse(fs.readFileSync(modelsPath, "utf8")), {});

    const root = path.join(tmp, "app");
    fs.mkdirSync(path.join(root, "config"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "config", "opencode.portable.json"),
      JSON.stringify({
        agent: {
          coder: { mode: "subagent", model: "opencode-go/deepseek-v4.1-flash" },
        },
      }),
      "utf8"
    );
    fs.writeFileSync(
      path.join(root, "config", "STUDIO_INSTRUCTIONS.portable.md"),
      "instructions",
      "utf8"
    );
    fs.writeFileSync(
      modelsPath,
      JSON.stringify({ coder: "nano-gpt/qwen/coder" }),
      "utf8"
    );
    const runtimePath = preparePortableOpencodeConfig(root, stateDir);
    const runtime = JSON.parse(fs.readFileSync(runtimePath, "utf8"));
    assert.equal(runtime.agent.coder.mode, "subagent");
    assert.equal(runtime.agent.coder.model, "nano-gpt/qwen/coder");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
