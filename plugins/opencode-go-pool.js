import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Routes every built-in `opencode-go` model through the Studio's local key-pool
 * proxy. The proxy (server/src/opencodeGoProxy.ts) picks the first healthy key
 * and retries with the next subscription on 401/402/403/429.
 *
 * The original per-model API path is preserved: most Go models use
 * `/inference/go/openai/v1`, but e.g. minimax-m3 uses
 * `/inference/go/anthropic/v1` with the Anthropic wire format. Rewriting every
 * model to the OpenAI path makes the upstream return 403.
 *
 * The hook is inert unless state/opencode-go-pool.json has `enabled: true` and
 * at least one key. Enabling the pool requires an engine reload; the Studio
 * server requests an idle-safe reload automatically.
 */

const PLUGIN_ID = "studio-for-opencode.opencode-go-pool";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPSTREAM_MARKER = "/inference/go";

function poolFilePath() {
  const stateDir = process.env.STUDIO_STATE_DIR || path.join(__dirname, "..", "state");
  return path.join(stateDir, "opencode-go-pool.json");
}

function readPoolState() {
  try {
    const raw = fs.readFileSync(poolFilePath(), "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.enabled !== true) return null;
    if (!Array.isArray(parsed.keys) || parsed.keys.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

function proxyModelUrl(originalUrl, proxyBase) {
  let suffix = "/openai/v1";
  try {
    const parsed = new URL(String(originalUrl || ""));
    const index = parsed.pathname.indexOf(UPSTREAM_MARKER);
    if (index >= 0) {
      const after = parsed.pathname.slice(index + UPSTREAM_MARKER.length);
      if (after && after !== "/") suffix = after;
    }
  } catch {
    // fall back to the OpenAI-compatible path
  }
  if (!suffix.startsWith("/")) suffix = `/${suffix}`;
  return `${proxyBase.replace(/\/+$/, "")}${suffix}`;
}

export function buildPooledModels(provider, proxyBase) {
  const models = provider && typeof provider.models === "object" ? provider.models : {};
  const out = {};
  for (const [id, model] of Object.entries(models)) {
    if (!model || typeof model !== "object") continue;
    const api = model.api && typeof model.api === "object" ? model.api : {};
    out[id] = {
      ...model,
      api: {
        ...api,
        url: proxyModelUrl(api.url, proxyBase),
      },
    };
  }
  return out;
}

export async function server() {
  const pool = readPoolState();
  if (!pool) return {};

  const port = String(process.env.STUDIO_PORT || "4097").trim() || "4097";
  const proxyBase = `http://127.0.0.1:${port}/api/opencode-go`;
  console.error(
    `[go-pool] routing opencode-go through ${proxyBase} (${pool.keys.length} key${pool.keys.length === 1 ? "" : "s"}, enabled)`
  );

  return {
    provider: {
      id: "opencode-go",
      models: async (provider) => buildPooledModels(provider, proxyBase),
    },
  };
}

export const id = PLUGIN_ID;
export default { id: PLUGIN_ID, server };
