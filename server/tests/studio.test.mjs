import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  isProtectedPath as policyProtectedPath,
  isSecretPath as policySecretPath,
} from "../../plugins/policy.mjs";
import { rewriteCommandForRtk, evaluateSafetyGuard } from "../../plugins/rtk-utils.mjs";
import {
  buildSetSessionCookieHeader,
  isAuthorizedRequest,
  loadOrCreateAuthToken,
  signSessionCookieValue,
} from "../dist/auth.js";
import {
  isAllowedClientIp,
  isAllowedOrigin,
  isProtectedPath,
  isProtectedProjectName,
  isSecretPath,
  resolveSafeFilePath,
} from "../dist/security.js";
import { parseSkillFrontmatter } from "../dist/skills.js";
import { listProjectFilesTree } from "../dist/projects.js";
import { normalizeLmStudioChatPayload } from "../dist/lmsCompat.js";
import {
  parseDeepSeekQuota,
  parseNanoGptQuota,
  parseOpenAiWhamQuota,
  parseOpenCodeGoQuota,
  parseOpenRouterQuota,
  parseVeniceQuota,
} from "../dist/quotas.js";
import { createStudioRequestHandler, createTailscaleBindWatcher } from "../dist/index.js";
import {
  applyRemovalGrace,
  buildLmStudioProviderConfig,
  resolveLmStudioWhitelist,
  syncLocalProvidersIntoConfig,
} from "../dist/providers.js";
import { EngineManager } from "../dist/engine.js";

test("LM Studio compat normalizer merges multiple system/developer messages into index 0", () => {
  const input = {
    model: "27b",
    messages: [
      { role: "system", content: "Core prompt" },
      { role: "user", content: "hi" },
      { role: "system", content: "Context-mode instructions" },
      { role: "developer", content: "AGENTS rules" },
      { role: "assistant", content: "hello" },
    ],
  };
  const out = normalizeLmStudioChatPayload(input);
  assert.equal(out.messages.length, 3);
  assert.equal(out.messages[0].role, "system");
  assert.ok(out.messages[0].content.includes("Core prompt"));
  assert.ok(out.messages[0].content.includes("Context-mode instructions"));
  assert.ok(out.messages[0].content.includes("AGENTS rules"));
  assert.equal(out.messages[1].role, "user");
  assert.equal(out.messages[2].role, "assistant");
});

test("Shared canonical policy module is used identically by both plugins and server", () => {
  const forbidden = "example-private-project";
  assert.equal(isProtectedPath(`C:/work/${forbidden}/x.py`), true);
  assert.equal(policyProtectedPath(`C:/work/${forbidden}/x.py`), true);
  assert.equal(isSecretPath("/repo/state/studio-token"), true);
  assert.equal(policySecretPath("/repo/state/studio-token"), true);
  assert.equal(isSecretPath("/repo/.env.local"), true);
  assert.equal(policySecretPath("/repo/.env.local"), true);
});

test("RTK plugin rewrites noisy single commands and preserves complex shells", () => {
  assert.equal(
    rewriteCommandForRtk("git status", "C:/rtk.exe"),
    '"C:/rtk.exe" git status'
  );
  assert.equal(
    rewriteCommandForRtk("python -m pytest tests/test_a.py", "C:/rtk.exe"),
    '"C:/rtk.exe" pytest tests/test_a.py'
  );
  assert.equal(
    rewriteCommandForRtk("cargo test --workspace", "C:/rtk.exe"),
    '"C:/rtk.exe" cargo test --workspace'
  );
  assert.equal(
    rewriteCommandForRtk('"C:/rtk.exe" git diff', "C:/rtk.exe"),
    '"C:/rtk.exe" git diff'
  );
  assert.equal(
    rewriteCommandForRtk("git status | head -n 5", "C:/rtk.exe"),
    "git status | head -n 5"
  );
  assert.equal(
    rewriteCommandForRtk("git status && git diff", "C:/rtk.exe"),
    "git status && git diff"
  );
  assert.equal(
    rewriteCommandForRtk("cd /home/user/workspace && git status", "rtk"),
    'cd /home/user/workspace && "rtk" git status'
  );
  assert.equal(
    rewriteCommandForRtk('cd "/home/user/My App" && grep -rn foo src/', "rtk"),
    'cd "/home/user/My App" && "rtk" grep -rn foo src/'
  );
  assert.equal(
    rewriteCommandForRtk("cd /home/user/workspace && grep -rn foo src/ | head -20", "rtk"),
    "cd /home/user/workspace && grep -rn foo src/ | head -20"
  );
  assert.equal(rewriteCommandForRtk("echo hello", "C:/rtk.exe"), "echo hello");
});

test("Safety guard blocks protected projects, secrets, sqlite direct writes, and destructive commands", () => {
  const forbiddenProj = "example-private-project";
  assert.equal(
    evaluateSafetyGuard("read", { filePath: `C:/work/${forbiddenProj}/app.py` }).allowed,
    false
  );
  assert.equal(
    evaluateSafetyGuard("ctx_execute", { code: `ls "${forbiddenProj}"` }).allowed,
    false
  );
  assert.equal(
    evaluateSafetyGuard("todowrite", {
      todos: [{ content: `Skip ${forbiddenProj} folder completely`, status: "completed" }],
    }).allowed,
    true
  );
  assert.equal(evaluateSafetyGuard("read", { filePath: "/project/.env" }).allowed, false);
  assert.equal(evaluateSafetyGuard("read", { filePath: "/project/.env.local" }).allowed, false);
  assert.equal(evaluateSafetyGuard("read", { filePath: "/project/.git/config" }).allowed, false);
  assert.equal(evaluateSafetyGuard("read", { filePath: "/home/auth.json" }).allowed, false);
  assert.equal(evaluateSafetyGuard("read", { filePath: "/repo/state/studio-token" }).allowed, false);
  assert.equal(
    evaluateSafetyGuard("write", { filePath: "C:/work/data/sqlite_brain.db" }).allowed,
    false
  );
  assert.equal(
    evaluateSafetyGuard("bash", { command: "git reset --hard HEAD~3" }).allowed,
    false
  );
  assert.equal(
    evaluateSafetyGuard("bash", { command: "cat .env" }).allowed,
    false
  );
  assert.equal(
    evaluateSafetyGuard("read", { filePath: "C:/work/studio-for-opencode/README.md" }).allowed,
    true
  );
  assert.equal(evaluateSafetyGuard("bash", { command: "npm test" }).allowed, true);
});

test("syncLocalProvidersIntoConfig never overwrites an unreadable/corrupt OpenCode config", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-cfg-guard-"));
  const cfgPath = path.join(tmpDir, "opencode.studio.json");
  const corruptRaw = "{ invalid json while locked";
  fs.writeFileSync(cfgPath, corruptRaw, "utf8");
  try {
    const res = await syncLocalProvidersIntoConfig({
      opencodeConfigPath: cfgPath,
      studioPort: 4097,
    });
    assert.equal(res.updatedConfig, false);
    assert.equal(fs.readFileSync(cfgPath, "utf8"), corruptRaw);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Security IP guard fails CLOSED on missing/unknown IP and enforces localhost + Tailscale", () => {
  // Fail-closed checks
  assert.equal(isAllowedClientIp(undefined), false);
  assert.equal(isAllowedClientIp(""), false);
  assert.equal(isAllowedClientIp("unknown"), false);
  assert.equal(isAllowedClientIp("192.168.1.45"), false);
  assert.equal(isAllowedClientIp("8.8.8.8"), false);
  assert.equal(isAllowedClientIp("100.63.255.255"), false);
  assert.equal(isAllowedClientIp("100.128.0.1"), false);

  // Allowed loopback + Tailscale CGNAT (100.64.0.0/10)
  assert.equal(isAllowedClientIp("127.0.0.1"), true);
  assert.equal(isAllowedClientIp("::1"), true);
  assert.equal(isAllowedClientIp("::ffff:100.64.0.11"), true);
  assert.equal(isAllowedClientIp("100.64.0.10"), true);

  assert.equal(isAllowedOrigin("http://127.0.0.1:4097"), true);
  assert.equal(isAllowedOrigin("http://100.64.0.10:4097"), true);
  assert.equal(isAllowedOrigin("http://dev-machine:4097"), true);
  assert.equal(isAllowedOrigin("https://evil.example.com"), false);

  const forbiddenName = "example-private-project";
  assert.equal(isProtectedProjectName(forbiddenName), true);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-sec-"));
  try {
    assert.equal(resolveSafeFilePath(path.join(tmpDir, "hello.ts"), [tmpDir]).ok, true);
    assert.equal(resolveSafeFilePath(path.join(tmpDir, "..", "etc", "passwd"), [tmpDir]).ok, false);
    assert.equal(resolveSafeFilePath(path.join(tmpDir, ".env"), [tmpDir]).ok, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Auth token generation, Bearer verification, and signed HttpOnly cookie verification", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-auth-"));
  try {
    const token1 = loadOrCreateAuthToken(tmpDir);
    assert.ok(token1.length >= 32);
    const token2 = loadOrCreateAuthToken(tmpDir);
    assert.equal(token1, token2);

    const cookieHeader = `ocs_session=${signSessionCookieValue(token1)}`;
    const u = new URL("http://127.0.0.1:4097/api/studio/projects");

    assert.equal(
      isAuthorizedRequest({ headers: { authorization: `Bearer ${token1}` } }, u, token1),
      true
    );
    assert.equal(
      isAuthorizedRequest({ headers: { cookie: cookieHeader } }, u, token1),
      true
    );
    assert.equal(
      isAuthorizedRequest(
        { headers: {} },
        new URL(`http://127.0.0.1:4097/api/oc/event?token=${token1}`),
        token1
      ),
      true
    );
    // Reject missing / wrong tokens
    assert.equal(isAuthorizedRequest({ headers: {} }, u, token1), false);
    assert.equal(
      isAuthorizedRequest({ headers: { authorization: "Bearer wrong" } }, u, token1),
      false
    );
    assert.equal(
      isAuthorizedRequest({ headers: { cookie: "ocs_session=ocs-v1.deadbeef" } }, u, token1),
      false
    );
    assert.ok(buildSetSessionCookieHeader(token1).includes("HttpOnly"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("File tree enforces maxDepth, maxEntries, and hides secret files", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-tree-"));
  try {
    fs.mkdirSync(path.join(tmpRoot, "a", "b", "c"), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, "root.txt"), "hi");
    fs.writeFileSync(path.join(tmpRoot, ".env"), "SECRET=1");
    fs.writeFileSync(path.join(tmpRoot, "a", "lvl1.txt"), "1");
    fs.writeFileSync(path.join(tmpRoot, "a", "b", "lvl2.txt"), "2");
    fs.writeFileSync(path.join(tmpRoot, "a", "b", "c", "lvl3.txt"), "3");

    const cfg = { allowedRoots: [tmpRoot] };
    // Depth 1 should include root.txt and a/lvl1.txt, NOT lvl2.txt or .env
    const d1 = listProjectFilesTree(cfg, tmpRoot, 1, 100);
    assert.equal(d1.ok, true);
    assert.ok(d1.flat.includes("root.txt"));
    assert.ok(d1.flat.includes("a/lvl1.txt"));
    assert.equal(d1.flat.includes("a/b/lvl2.txt"), false);
    assert.equal(d1.flat.some((f) => f.includes(".env")), false);

    // Max entries limit caps traversal cleanly
    const capped = listProjectFilesTree(cfg, tmpRoot, 5, 2);
    assert.equal(capped.ok, true);
    assert.ok(capped.flat.length <= 2);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("EngineManager reports missing binary error and survives restart safely", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-eng-"));
  try {
    const cfg = {
      rootDir: tmpRoot,
      projectsRoot: tmpRoot,
      engineBin: path.join(tmpRoot, "nonexistent-opencode-bin"),
      opencodeConfigPath: path.join(tmpRoot, "opencode.json"),
      rtkPath: "",
      engineHost: "127.0.0.1",
      enginePort: 59991,
      noSpawnEngine: false,
    };
    const mgr = new EngineManager(cfg);
    await mgr.start();
    const st = await mgr.getState();
    assert.equal(st.healthy, false);
    assert.ok(st.lastError && st.lastError.includes("not found"));
    await mgr.restart();
    const st2 = await mgr.getState();
    assert.equal(st2.healthy, false);
    await mgr.stop();
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Skill frontmatter parser extracts name, folded description, tags, and body", () => {
  const sample = `---
name: frontend-design
description: >
  Create distinctive, production-grade
  frontend interfaces.
tags: [ui, design]
---

# Frontend Design

Use crisp spacing and typography.
`;
  const parsed = parseSkillFrontmatter(sample, "fallback");
  assert.equal(parsed.name, "frontend-design");
  assert.equal(parsed.description, "Create distinctive, production-grade frontend interfaces.");
  assert.deepEqual(parsed.tags, ["ui", "design"]);
  assert.ok(parsed.body.includes("# Frontend Design"));
});

test("Studio HTTP gateway enforces auth on /api/*, proxies SSE/JSON, supports provider CRUD, and handles 500 errors", async () => {
  const authCalls = [];
  const mockEngine = http.createServer((req, res) => {
    if (req.url === "/global/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ healthy: true, version: "1.19.6-mock" }));
      return;
    }
    if (req.url?.startsWith("/auth/")) {
      authCalls.push({ method: req.method, url: req.url });
      res.writeHead(200, { "content-type": "application/json" });
      res.end("true");
      return;
    }
    if (req.url === "/global/dispose") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("true");
      return;
    }
    if (req.url?.startsWith("/event")) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write('data: {"type":"server.connected","properties":{}}\n\n');
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ echoed: req.url }));
  });

  await new Promise((resolve) => mockEngine.listen(0, "127.0.0.1", resolve));
  const mockPort = mockEngine.address().port;

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-gw-"));
  const projA = path.join(tmpRoot, "DemoApp");
  const uiDist = path.join(tmpRoot, "ui-dist");
  fs.mkdirSync(projA, { recursive: true });
  fs.mkdirSync(uiDist, { recursive: true });
  fs.writeFileSync(path.join(projA, "README.md"), "# Demo\n", "utf8");
  fs.writeFileSync(path.join(projA, ".env"), "SECRET=123\n", "utf8");
  fs.writeFileSync(path.join(uiDist, "index.html"), "<!doctype html><html><body>OK</body></html>", "utf8");

  const secretToken = "test-secret-token-1234567890abcdef";
  const ocConfigPath = path.join(tmpRoot, "opencode.json");
  const customProvPath = path.join(tmpRoot, "custom.json");
  fs.writeFileSync(ocConfigPath, JSON.stringify({ provider: {} }), "utf8");
  fs.writeFileSync(customProvPath, JSON.stringify({ providers: {} }), "utf8");

  const cfg = {
    rootDir: tmpRoot,
    uiDistDir: uiDist,
    engineBin: "",
    opencodeConfigPath: ocConfigPath,
    customProvidersPath: customProvPath,
    projectsRoot: tmpRoot,
    skillsDir: path.join(tmpRoot, "skills"),
    rtkPath: "",
    contextModeDir: path.join(tmpRoot, "ctx"),
    queueDir: path.join(tmpRoot, "queue"),
    engineHost: "127.0.0.1",
    enginePort: mockPort,
    studioPort: 0,
    tailscaleHost: null,
    machineName: "TEST-HOST",
    peerName: "TEST-PEER",
    peerUrl: null,
    authToken: secretToken,
    peerAuthToken: secretToken,
    noSpawnEngine: true,
    allowedRoots: [tmpRoot],
  };

  const engine = new EngineManager(cfg);
  const handler = createStudioRequestHandler(cfg, engine);
  const gw = http.createServer((req, res) => void handler(req, res));
  await new Promise((resolve) => gw.listen(0, "127.0.0.1", resolve));
  const gwPort = gw.address().port;
  const base = `http://127.0.0.1:${gwPort}`;
  const authHeaders = { Authorization: `Bearer ${secretToken}` };

  try {
    // 1. Unauthenticated /api/* is rejected with 401
    const unauthProj = await fetch(`${base}/api/studio/projects`);
    assert.equal(unauthProj.status, 401);
    const unauthOc = await fetch(`${base}/api/oc/session?directory=demo`);
    assert.equal(unauthOc.status, 401);

    // 2. Unauthenticated /api/studio/health returns minimal probe (no paths/PIDs)
    const minHealth = await (await fetch(`${base}/api/studio/health`)).json();
    assert.equal(minHealth.ok, true);
    assert.equal(minHealth.projectsRoot, undefined);

    // 3. Root HTML issues HttpOnly signed session cookie that unlocks /api/* and SSE
    const rootRes = await fetch(`${base}/`);
    assert.equal(rootRes.status, 200);
    const setCookie = rootRes.headers.get("set-cookie") || "";
    assert.ok(setCookie.includes("ocs_session="));
    assert.ok(setCookie.includes("HttpOnly"));
    const cookiePair = setCookie.split(";")[0];

    const cookieProj = await fetch(`${base}/api/studio/projects`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(cookieProj.status, 200);
    const pJson = await cookieProj.json();
    assert.ok(pJson.projects.some((p) => p.name === "DemoApp"));

    // 4. File read allows README.md and blocks .env
    const okRead = await fetch(
      `${base}/api/studio/files/read?path=${encodeURIComponent(path.join(projA, "README.md"))}`,
      { headers: authHeaders }
    );
    assert.equal(okRead.status, 200);
    const secretRead = await fetch(
      `${base}/api/studio/files/read?path=${encodeURIComponent(path.join(projA, ".env"))}`,
      { headers: authHeaders }
    );
    assert.equal(secretRead.status, 403);

    // 5. Proxy forwards JSON and SSE (stripping ?token= before hitting OpenCode)
    const proxyRes = await fetch(`${base}/api/oc/session?directory=demo&token=${secretToken}`);
    assert.equal(proxyRes.status, 200);
    const proxyJson = await proxyRes.json();
    assert.equal(proxyJson.echoed, "/session?directory=demo");

    const sseRes = await fetch(`${base}/api/oc/event`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(sseRes.status, 200);
    assert.ok((sseRes.headers.get("content-type") || "").includes("text/event-stream"));
    assert.equal(sseRes.headers.get("x-accel-buffering"), "no");
    assert.ok((await sseRes.text()).includes("server.connected"));

    // 5b. Per-session preferences (model, reasoning, agent, autoCompact) persist cleanly
    const emptyPrefs = await (
      await fetch(`${base}/api/studio/session-prefs?sessionId=ses_sync_1`, {
        headers: authHeaders,
      })
    ).json();
    assert.equal(emptyPrefs.prefs, null);

    const savePrefsRes = await fetch(`${base}/api/studio/session-prefs`, {
      method: "PUT",
      headers: { ...authHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        sessionId: "ses_sync_1",
        model: { providerID: "openai", modelID: "gpt-5.4" },
        reasoningEffort: "high",
        agent: "build",
        autoCompact: { enabled: true, thresholdPct: 70 },
      }),
    });
    assert.equal(savePrefsRes.status, 200);
    const loadedPrefs = await (
      await fetch(`${base}/api/studio/session-prefs?sessionId=ses_sync_1`, {
        headers: authHeaders,
      })
    ).json();
    assert.deepEqual(loadedPrefs.prefs.model, { providerID: "openai", modelID: "gpt-5.4" });
    assert.equal(loadedPrefs.prefs.reasoningEffort, "high");
    assert.equal(loadedPrefs.prefs.agent, "build");
    assert.deepEqual(loadedPrefs.prefs.autoCompact, { enabled: true, thresholdPct: 70 });

    // 5c. Switching projects root persists to workspace-settings.json and updates allowedRoots
    const altRoot = path.join(tmpRoot, "alt-projects");
    fs.mkdirSync(path.join(altRoot, "FriendApp"), { recursive: true });
    const switchRootRes = await fetch(`${base}/api/studio/projects/root`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "application/json" },
      body: JSON.stringify({ path: altRoot }),
    });
    assert.equal(switchRootRes.status, 200);
    const switchRootJson = await switchRootRes.json();
    assert.equal(switchRootJson.root, altRoot);
    assert.ok(switchRootJson.projects.some((p) => p.name === "FriendApp"));

    // Restore original projects root for remaining assertions
    await fetch(`${base}/api/studio/projects/root`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "application/json" },
      body: JSON.stringify({ path: tmpRoot }),
    });

    // 5d. Creating projects with display name independent from folder path
    const externalParent = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-ext-proj-"));
    try {
      const existingFolder = path.join(externalParent, "actual-repo-dir");
      fs.mkdirSync(existingFolder, { recursive: true });
      fs.writeFileSync(path.join(existingFolder, "README.md"), "# External\n", "utf8");

      const createCustomRes = await fetch(`${base}/api/studio/projects/create`, {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          name: "Клиентский сайт",
          directory: existingFolder,
          createSubfolder: false,
          initGit: false,
        }),
      });
      assert.equal(createCustomRes.status, 200);
      const createdCustom = await createCustomRes.json();
      assert.equal(createdCustom.project.name, "Клиентский сайт");
      assert.equal(createdCustom.project.path, existingFolder);
      assert.equal(fs.existsSync(path.join(existingFolder, ".git")), false);

      // File tree works for custom external project folder (allowedRoots updated)
      const extTreeRes = await fetch(
        `${base}/api/studio/files/tree?directory=${encodeURIComponent(existingFolder)}`,
        { headers: authHeaders }
      );
      assert.equal(extTreeRes.status, 200);
      const extTreeJson = await extTreeRes.json();
      assert.ok(extTreeJson.flat.includes("README.md"));

      // Subfolder inside a chosen parent folder with independent display name
      const createSubRes = await fetch(`${base}/api/studio/projects/create`, {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          name: "Telegram Bot 2026",
          directory: externalParent,
          createSubfolder: true,
          subfolderName: "tg-bot-folder",
          initGit: false,
        }),
      });
      assert.equal(createSubRes.status, 200);
      const createdSub = await createSubRes.json();
      assert.equal(createdSub.project.name, "Telegram Bot 2026");
      assert.equal(createdSub.project.path, path.join(externalParent, "tg-bot-folder"));
      assert.equal(fs.existsSync(createdSub.project.path), true);

      // Default root project with custom display name != subfolder name (must not duplicate!)
      const createAliasRes = await fetch(`${base}/api/studio/projects/create`, {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          name: "Дизайн-система",
          subfolderName: "design-sys-dir",
          initGit: false,
        }),
      });
      assert.equal(createAliasRes.status, 200);
      const listAfterCreate = await (
        await fetch(`${base}/api/studio/projects`, { headers: authHeaders })
      ).json();
      const aliasMatches = listAfterCreate.projects.filter(
        (p) => p.path === path.join(tmpRoot, "design-sys-dir")
      );
      assert.equal(aliasMatches.length, 1);
      assert.equal(aliasMatches[0].name, "Дизайн-система");
      assert.ok(listAfterCreate.projects.some((p) => p.name === "Клиентский сайт"));
      assert.ok(listAfterCreate.projects.some((p) => p.name === "Telegram Bot 2026"));

      // Switching projects root preserves custom registered projects
      const switchAgain = await (
        await fetch(`${base}/api/studio/projects/root`, {
          method: "POST",
          headers: { ...authHeaders, "content-type": "application/json" },
          body: JSON.stringify({ path: altRoot }),
        })
      ).json();
      assert.ok(switchAgain.projects.some((p) => p.name === "Клиентский сайт"));

      // Restore projects root back to tmpRoot
      await fetch(`${base}/api/studio/projects/root`, {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ path: tmpRoot }),
      });

      // Protected path still rejected
      const protectedCreate = await fetch(`${base}/api/studio/projects/create`, {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          name: "Harmless Name",
          directory: path.join(externalParent, "example-private-project"),
        }),
      });
      assert.equal(protectedCreate.status, 400);
    } finally {
      fs.rmSync(externalParent, { recursive: true, force: true });
    }

    // 6. Custom provider CRUD writes atomically and NEVER stores API key in repo JSON
    const createProv = await fetch(`${base}/api/studio/providers/custom`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "application/json" },
      body: JSON.stringify({
        id: "my-local-vllm",
        name: "My vLLM",
        baseURL: "http://127.0.0.1:8000/v1",
        apiKey: "super-secret-key-xyz",
        models: [{ id: "qwen-custom", name: "Qwen Custom" }],
      }),
    });
    assert.equal(createProv.status, 200);
    const savedConfigRaw = fs.readFileSync(ocConfigPath, "utf8");
    assert.ok(savedConfigRaw.includes("my-local-vllm"));
    assert.equal(savedConfigRaw.includes("super-secret-key-xyz"), false);
    assert.ok(authCalls.some((c) => c.method === "PUT" && c.url === "/auth/my-local-vllm"));

    const delProv = await fetch(`${base}/api/studio/providers/custom/my-local-vllm`, {
      method: "DELETE",
      headers: authHeaders,
    });
    assert.equal(delProv.status, 200);
    const afterDel = JSON.parse(fs.readFileSync(ocConfigPath, "utf8"));
    assert.equal("my-local-vllm" in (afterDel.provider || {}), false);

    // 7. Malformed JSON triggers 500 error path cleanly
    const badJson = await fetch(`${base}/api/studio/providers/custom`, {
      method: "POST",
      headers: { ...authHeaders, "content-type": "application/json" },
      body: "{not-valid-json",
    });
    assert.equal(badJson.status, 500);
    const errBody = await badJson.json();
    assert.ok(typeof errBody.error === "string" && errBody.error.length > 0);
  } finally {
    gw.close();
    mockEngine.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Quota parsers normalize NanoGPT, OpenAI Plus, OpenRouter, DeepSeek, and Venice payloads", () => {
  const nano = parseNanoGptQuota(
    {
      active: true,
      limits: { weeklyInputTokens: 60_000_000, dailyImages: 100 },
      weeklyInputTokens: { used: 7_510_000, remaining: 52_490_000, percentUsed: 0.125, resetAt: 1795392000000 },
      dailyImages: { used: 4, remaining: 96, percentUsed: 0.04, resetAt: 1795392000000 },
    },
    { usd_balance: "14.25" }
  );
  assert.equal(nano.plan, "Pro Subscription");
  assert.equal(nano.balances[0].formatted, "$14.25");
  assert.equal(nano.windows.length, 2);
  assert.equal(nano.windows[0].percentUsed, 12.5);
  assert.equal(nano.windows[0].remaining, 52_490_000);

  const oa = parseOpenAiWhamQuota({
    plan_type: "plus",
    rate_limit: {
      limit_reached: false,
      primary_window: { used_percent: 33, limit_window_seconds: 18000, reset_after_seconds: 12000 },
      secondary_window: { used_percent: 12, limit_window_seconds: 604800, reset_at: 1796000000 },
    },
  });
  assert.equal(oa.plan, "Plus");
  assert.equal(oa.windows.length, 2);
  assert.equal(oa.windows[0].label, "5h Rolling Limit");
  assert.equal(oa.windows[0].percentUsed, 33);
  assert.equal(oa.windows[1].label, "7d Weekly Limit");

  const orq = parseOpenRouterQuota(
    { data: { total_credits: 20, total_usage: 4.5 } },
    { data: { is_free_tier: false } }
  );
  assert.equal(orq.balances[0].formatted, "$15.50");
  assert.equal(orq.windows[0].percentUsed, 22.5);

  const ds = parseDeepSeekQuota({
    is_available: true,
    balance_infos: [{ currency: "USD", total_balance: "9.87" }],
  });
  assert.equal(ds.balances[0].formatted, "$9.87");

  const ven = parseVeniceQuota({
    data: { apiTier: { id: "explorer" }, balances: { USD: 5.5, DIEM: 1.234 } },
  });
  assert.equal(ven.plan, "Tier: explorer");
  assert.equal(ven.balances.length, 2);
  assert.equal(ven.balances[0].formatted, "$5.50");

  const ocGo = parseOpenCodeGoQuota({
    plan: "go",
    usage: {
      rolling: { status: "active", percent: 42, resetsAt: "2026-12-01T12:00:00Z" },
      weekly: { status: "active", percent: 28, resetsAt: "2026-12-05T00:00:00Z" },
      monthly: { status: "active", percent: 15, resetsAt: "2026-12-31T23:59:59Z" },
    },
    extraUsage: { balance: 12.5 },
  });
  assert.equal(ocGo.plan, "go");
  assert.equal(ocGo.windows.length, 3);
  assert.equal(ocGo.windows[0].label, "5h Rolling");
  assert.equal(ocGo.windows[0].percentUsed, 42);
  assert.equal(ocGo.windows[0].remaining, 58);
  assert.equal(ocGo.windows[1].label, "Weekly Limit");
  assert.equal(ocGo.windows[2].label, "Monthly Limit");
  assert.equal(ocGo.balances[0].formatted, "$12.50");
});

test("TailscaleBindWatcher binds dynamically when Tailscale IP appears after startup and unbinds when offline", async () => {
  let fakeIp = null;
  let boundPort = 0;
  const cfg = {
    studioPort: 0,
    tailscaleHost: null,
  };
  const handler = async (_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  };

  const watcher = createTailscaleBindWatcher(cfg, handler, {
    intervalMs: 60_000,
    port: 0,
    excludeHost: "",
    detectIp: () => fakeIp,
    onBound: (_host, srv) => {
      const addr = srv.address();
      if (addr && typeof addr === "object") boundPort = addr.port;
    },
  });

  try {
    // Initially Tailscale is not ready yet
    assert.equal(await watcher.checkNow(), false);
    assert.equal(watcher.getBoundHost(), null);
    assert.equal(cfg.tailscaleHost, null);

    // Tailscale comes online later -> watcher binds automatically
    fakeIp = "127.0.0.1";
    assert.equal(await watcher.checkNow(), true);
    assert.equal(watcher.getBoundHost(), "127.0.0.1");
    assert.equal(cfg.tailscaleHost, "127.0.0.1");
    assert.ok(boundPort > 0);

    const res = await fetch(`http://127.0.0.1:${boundPort}/api/studio/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });

    // Tailscale goes offline -> watcher cleanly closes listener
    fakeIp = null;
    assert.equal(await watcher.checkNow(), false);
    assert.equal(watcher.getBoundHost(), null);
    assert.equal(cfg.tailscaleHost, null);
  } finally {
    watcher.stop();
  }
});

test("buildLmStudioProviderConfig applies live loaded contextLength (e.g. 90112) and reasoning classification", () => {
  const meta = new Map([
    [
      "27b",
      {
        id: "27b",
        displayName: "Huihui Qwen3.8 27B",
        architecture: "qwen35",
        vision: true,
        contextLength: 90112,
      },
    ],
  ]);
  const cfg = buildLmStudioProviderConfig(["27b"], meta, 4097, "darwin");
  assert.deepEqual(cfg.whitelist, ["27b"]);
  assert.equal(cfg.models["27b"].limit.context, 90112);
  assert.equal(cfg.models["27b"].limit.output, 16384);
  assert.equal(cfg.models["27b"].attachment, true);
  assert.equal(cfg.models["27b"].reasoning, true);
});

test("LM Studio catalog stays stable across model load/unload and keeps loaded context sticky", () => {
  const catalog = new Map([
    ["a", { id: "a", architecture: "qwen35", maxContextLength: 262144, vision: true }],
    ["b", { id: "b", architecture: "gemma3", maxContextLength: 131072, vision: true }],
  ]);

  // Load: model `a` is live with a 90112 context window.
  const loaded = new Map([
    ["a", { id: "a", architecture: "qwen35", vision: true, contextLength: 90112 }],
  ]);
  const whileLoaded = buildLmStudioProviderConfig(["a", "b"], loaded, 4097, "win32", {
    catalog,
    previousContext: new Map(),
  });
  assert.deepEqual(whileLoaded.whitelist, ["a", "b"]);
  assert.equal(whileLoaded.models["a"].limit.context, 90112);

  // Unload: whitelist must not shrink and the loaded context must stay sticky.
  const afterUnload = buildLmStudioProviderConfig(["a", "b"], new Map(), 4097, "win32", {
    catalog,
    previousContext: new Map([["a", 90112]]),
  });
  assert.deepEqual(afterUnload.whitelist, ["a", "b"]);
  assert.equal(afterUnload.models["a"].limit.context, 90112);
  assert.equal(afterUnload.models["b"].limit.context, 65536);

  // A small model max context is respected instead of the 64K default.
  const smallCatalog = new Map([["c", { id: "c", maxContextLength: 40960 }]]);
  const small = buildLmStudioProviderConfig(["c"], new Map(), 4097, "win32", {
    catalog: smallCatalog,
  });
  assert.equal(small.models["c"].limit.context, 40960);
});

test("LM Studio whitelist resolver never shrinks on load/unload or transient HTTP churn", () => {
  const catalogIds = ["a", "b", "c"];
  assert.deepEqual(
    resolveLmStudioWhitelist({
      catalogIds,
      loadedIds: [],
      httpModels: ["x"],
      previousWhitelist: [],
    }),
    ["a", "b", "c"]
  );
  assert.deepEqual(
    resolveLmStudioWhitelist({
      catalogIds,
      loadedIds: ["a"],
      httpModels: [],
      previousWhitelist: [],
    }),
    ["a", "b", "c"]
  );
  // lms CLI unavailable -> HTTP list + previous whitelist (stable union).
  assert.deepEqual(
    resolveLmStudioWhitelist({
      catalogIds: [],
      loadedIds: [],
      httpModels: ["a"],
      previousWhitelist: ["a", "b"],
    }),
    ["a", "b"]
  );
});

test("LM Studio whitelist resolver unions previous whitelist into the catalog path", () => {
  assert.deepEqual(
    resolveLmStudioWhitelist({
      catalogIds: ["a"],
      loadedIds: [],
      httpModels: [],
      previousWhitelist: ["a", "b"],
    }),
    ["a", "b"]
  );
});

test("LM Studio whitelist removal grace damps flapping", () => {
  const missingSince = new Map();
  const base = {
    previousWhitelist: ["flappy", "stable"],
    presentIds: ["stable"],
    missingSince,
    graceMs: 60_000,
  };

  assert.deepEqual(applyRemovalGrace({ ...base, now: 1_000 }), ["flappy", "stable"]);
  assert.equal(missingSince.get("flappy"), 1_000);

  assert.deepEqual(applyRemovalGrace({ ...base, now: 30_000 }), ["flappy", "stable"]);
  assert.deepEqual(applyRemovalGrace({ ...base, now: 61_000 }), ["stable"]);
  assert.equal(missingSince.has("flappy"), false);

  assert.deepEqual(applyRemovalGrace({ ...base, now: 2_000, graceMs: 0 }), ["stable"]);

  const reappeared = new Map([["flappy", 1_000]]);
  assert.deepEqual(
    applyRemovalGrace({
      previousWhitelist: ["flappy"],
      presentIds: ["flappy"],
      missingSince: reappeared,
      now: 2_000,
      graceMs: 60_000,
    }),
    ["flappy"]
  );
  assert.equal(reappeared.has("flappy"), false);

  const stale = new Map([
    ["gone", 1_000],
    ["flappy", 1_000],
  ]);
  applyRemovalGrace({
    previousWhitelist: ["flappy"],
    presentIds: ["flappy"],
    missingSince: stale,
    now: 2_000,
    graceMs: 60_000,
  });
  assert.equal(stale.has("gone"), false);
  assert.equal(stale.has("flappy"), false);
});

test("sanitize-output plugin strips NUL bytes from tool outputs and outgoing chat messages", async () => {
  const mod = await import("../../plugins/sanitize-output.js");
  const hooks = await mod.server();

  const toolOut = {
    output: "Device: PRO X 2\u0000\u0000 LIGHTSPEED\nRaw: ok\u0000",
    title: "probe\u0000",
    metadata: { raw: "abc\u0000def" },
  };
  await hooks["tool.execute.after"]({ tool: "bash" }, toolOut);
  assert.equal(toolOut.output.includes("\u0000"), false);
  assert.equal(toolOut.output, "Device: PRO X 2 LIGHTSPEED\nRaw: ok");
  assert.equal(toolOut.title, "probe");
  assert.equal(toolOut.metadata.raw, "abcdef");

  const msgPayload = {
    messages: [
      {
        info: { id: "m1" },
        parts: [{ type: "tool", state: { output: "HID\u0000dump\u0000end" } }],
      },
    ],
  };
  await hooks["experimental.chat.messages.transform"]({}, msgPayload);
  assert.equal(msgPayload.messages[0].parts[0].state.output, "HIDdumpend");
});
