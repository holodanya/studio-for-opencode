import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { syncLocalProvidersIntoConfig } from "../dist/providers.js";
import { probeLmStudio } from "../dist/telemetry.js";

test("syncLocalProvidersIntoConfig NEVER invokes lms CLI when LM Studio HTTP :1234 is offline (prevents local LM Studio server/daemon auto-start)", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-lms-guard-"));
  const ocConfigPath = path.join(tmpDir, "opencode.test.json");
  fs.writeFileSync(
    ocConfigPath,
    JSON.stringify({
      provider: {
        lmstudio: {
          npm: "@ai-sdk/openai-compatible",
          name: "LM Studio",
          env: ["LM_API_TOKEN"],
          options: { baseURL: "http://127.0.0.1:4097/api/lms-compat/v1" },
          whitelist: ["qwen-27b"],
          models: {
            "qwen-27b": { name: "qwen-27b (LM Studio)", limit: { context: 65536, output: 16384 } },
          },
        },
      },
    }),
    "utf8"
  );

  let loadedCalls = 0;
  let catalogCalls = 0;

  try {
    const res = await syncLocalProvidersIntoConfig(
      { studioPort: 4097, opencodeConfigPath: ocConfigPath },
      {
        force: true,
        deps: {
          fetchHttpModels: async () => ({ online: false, models: [] }),
          listLoaded: async () => {
            loadedCalls++;
            return [];
          },
          listCatalog: async () => {
            catalogCalls++;
            return [];
          },
        },
      }
    );

    assert.equal(loadedCalls, 0, "must not call lms ps when :1234 is offline");
    assert.equal(catalogCalls, 0, "must not call lms ls when :1234 is offline");
    assert.equal(res.lmstudio.online, false);
    assert.deepEqual(res.lmstudio.models, ["qwen-27b"], "must preserve sticky previous whitelist");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("syncLocalProvidersIntoConfig calls lms CLI normally when LM Studio HTTP :1234 is online", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-lms-online-"));
  const ocConfigPath = path.join(tmpDir, "opencode.test.json");
  fs.writeFileSync(ocConfigPath, JSON.stringify({ provider: {} }), "utf8");

  let loadedCalls = 0;
  let catalogCalls = 0;

  try {
    const res = await syncLocalProvidersIntoConfig(
      { studioPort: 4097, opencodeConfigPath: ocConfigPath },
      {
        force: true,
        deps: {
          fetchHttpModels: async () => ({ online: true, models: ["qwen-27b"] }),
          listLoaded: async () => {
            loadedCalls++;
            return [{ id: "qwen-27b", contextLength: 90112 }];
          },
          listCatalog: async () => {
            catalogCalls++;
            return [{ id: "qwen-27b", maxContextLength: 131072 }];
          },
        },
      }
    );

    assert.equal(loadedCalls, 1);
    assert.equal(catalogCalls, 1);
    assert.equal(res.lmstudio.online, true);
    assert.deepEqual(res.lmstudio.loaded, ["qwen-27b"]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("probeLmStudio NEVER invokes lms ps when HTTP :1234 refuses connection, and enriches models when :1234 responds", async () => {
  let cliCalls = 0;

  const offline = await probeLmStudio({
    fetchFn: async () => {
      throw new Error("ECONNREFUSED");
    },
    execLmsPs: async () => {
      cliCalls++;
      return "[]";
    },
  });
  assert.equal(offline.online, false);
  assert.deepEqual(offline.loadedModels, []);
  assert.equal(cliCalls, 0, "must not spawn lms ps when :1234 is closed");

  const online = await probeLmStudio({
    fetchFn: async () => ({ status: 401 }),
    execLmsPs: async () => {
      cliCalls++;
      return JSON.stringify([
        { identifier: "qwen-27b", sizeBytes: 17_500_000_000, contextLength: 65536 },
      ]);
    },
  });
  assert.equal(online.online, true);
  assert.equal(cliCalls, 1);
  assert.deepEqual(online.loadedModels, [
    { id: "qwen-27b", sizeGb: 17.5, contextLength: 65536 },
  ]);
});
