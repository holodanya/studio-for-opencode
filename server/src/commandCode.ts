import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { readJsonSafe, readJsonStrict, writeJsonAtomic, type StudioConfig } from "./config.js";

export const upstream = "https://api.commandcode.ai/provider/v1";
export const commandPrefix = "/api/commandcode/v1";
type Entry = { id: string; name?: string; context_length?: number; supported_endpoints?: string[] };

export function catalogModels(entries: Entry[], baseURL: string) {
  return Object.fromEntries(entries.flatMap(m => {
    if (!m || typeof m.id !== "string" || !/^[\w.-][\w.:/-]*$/.test(m.id)) return [];
    const endpoints = m.supported_endpoints ?? ["/chat/completions"];
    const chat = endpoints.includes("/chat/completions");
    if (!chat && !endpoints.includes("/messages")) return [];
    const context = m.context_length && m.context_length > 0 ? m.context_length : 128000;
    return [[m.id, {
      name: m.name || m.id,
      provider: { api: baseURL, npm: chat ? "@ai-sdk/openai-compatible" : "@ai-sdk/anthropic" },
      limit: { context, output: Math.min(context, 32768) },
      tool_call: true,
    }]];
  }));
}

export async function configureCommandCode(cfg: StudioConfig, sync = false) {
  if (path.resolve(cfg.opencodeConfigPath) !== path.resolve(cfg.stateDir, "opencode.runtime.json")) {
    throw new Error("Command Code requires the generated Studio runtime config");
  }
  const cache = path.join(cfg.stateDir, "commandcode-models.json");
  let entries = readJsonSafe<Entry[]>(cache, []);
  if (!Array.isArray(entries)) entries = [];
  if (sync) {
    const response = await fetch(upstream + "/models", {
      headers: { "CommandCode-Session-Id": randomUUID() },
      signal: AbortSignal.timeout(12000), redirect: "error",
    });
    if (!response.ok) throw new Error("Command Code catalog HTTP " + response.status);
    const list = (await response.json() as { data: Entry[] }).data;
    if (!Array.isArray(list)) throw new Error("Invalid Command Code catalog");
    entries = list;
  }
  const baseURL = "http://127.0.0.1:" + cfg.studioPort + commandPrefix;
  const models = catalogModels(entries, baseURL);
  const ids = Object.keys(models);
  if (sync && !ids.length) throw new Error("No compatible Command Code models returned");
  const plugin = path.join(cfg.rootDir, "plugins", "commandcode.js");
  if (!fs.existsSync(plugin)) throw new Error("Missing Command Code plugin");
  const loaded = readJsonStrict<{
    plugin?: unknown[]; provider?: Record<string, Record<string, unknown>>;
  }>(cfg.opencodeConfigPath);
  if (!loaded.ok) throw new Error("Cannot load Studio config");
  const config = loaded.data;
  const url = pathToFileURL(plugin).href;
  config.plugin ??= [];
  if (!config.plugin.includes(url)) config.plugin.push(url);
  config.provider ??= {};
  const old = config.provider.commandcode ?? {};
  config.provider.commandcode = {
    ...old, name: "Command Code", api: baseURL,
    options: { ...(old.options ?? {}), baseURL },
    ...(ids.length ? { models, whitelist: ids } : {}),
  };
  writeJsonAtomic(cfg.opencodeConfigPath, config);
  if (sync) writeJsonAtomic(cache, entries);
  return ids.length;
}

let loggingIn = false;
export async function loginCommandCode(engineUrl: string) {
  if (loggingIn) throw new Error("Command Code login already running");
  loggingIn = true;
  try {
    const auth = path.join(os.homedir(), ".commandcode", "auth.json");
    // The CLI uses an interactive terminal. Only fixed arguments, no user input or secrets.
    const run = promisify(execFile);
    try {
      if (process.platform === "win32") {
        const cli = path.join(process.env.APPDATA || "", "npm", "cmdc.cmd");
        if (!fs.existsSync(cli)) throw new Error();
        await run("cmd.exe", ["/d", "/c", 'start "Command Code" /wait cmd.exe /d /c call "%APPDATA%\\npm\\cmdc.cmd" login'],
          { windowsHide: true, windowsVerbatimArguments: true, timeout: 240000, cwd: os.homedir() });
      } else if (process.platform === "darwin") {
        const cli = ["/opt/homebrew/bin/cmdc", "/usr/local/bin/cmdc"].find(file => fs.existsSync(file));
        if (!cli) throw new Error();
        await run("/usr/bin/script", ["-q", "/dev/null", cli, "login"], { timeout: 240000, cwd: os.homedir() });
      } else {
        await run("cmdc", ["login"], { timeout: 240000, cwd: os.homedir() });
      }
    } catch {
      throw new Error("Command Code login cancelled or failed. Check cmdc installation or use API Key.");
    }
    const key = readJsonSafe<{apiKey?: string}>(auth, {}).apiKey;
    if (!key || typeof key !== "string") throw new Error("No Command Code CLI key found. Try API Key.");
    const result = await fetch(engineUrl + "/auth/commandcode", {
      method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "api", key }), signal: AbortSignal.timeout(10000), redirect: "error",
    });
    if (!result.ok) throw new Error("OpenCode could not save Command Code credentials");
  } finally {
    loggingIn = false;
  }
}
