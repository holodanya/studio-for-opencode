import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import EventEmitter from "node:events";
import fs from "node:fs";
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

2. Single-writer rule for sqlite_brain.db
   Hash: 0987654321fedcba
   Created: 2026-11-26T09:15:00Z [memory-ai, safety]
`;
  const items = parseMemorySearchOutput(searchRaw);
  assert.equal(items.length, 2);
  assert.equal(items[0].content, "Studio for OpenCode runs on port 4097");
  assert.equal(items[0].content_hash, "abcdef1234567890");
  assert.deepEqual(items[0].tags, ["studio-for-opencode", "infra"]);
  assert.equal(items[1].content_hash, "0987654321fedcba");
  assert.deepEqual(items[1].tags, ["memory-ai", "safety"]);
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
          coder: { mode: "subagent", model: "opencode-go/mimo-v2.6-pro", steps: 28 },
          architect: { mode: "subagent", model: "opencode-go/deepseek-v4-pro", steps: 22 },
          reviewer: { mode: "subagent", model: "opencode-go/glm-5.3", steps: 24 },
          tester: { mode: "subagent", model: "opencode-go/deepseek-v4.1-flash", steps: 24 },
          general: { mode: "subagent", model: "opencode-go/deepseek-v4.1-flash", steps: 28 },
          "nano-coder": { mode: "subagent", model: "opencode-go/deepseek-v4.1-flash", steps: 14 },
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
