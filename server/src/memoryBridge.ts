import { ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readJsonSafe, StudioConfig } from "./config.js";

export interface MemoryItem {
  content: string;
  content_hash: string;
  tags: string[];
  memory_type: string;
  created_at_iso: string;
  updated_at_iso?: string;
}

export interface MemoryHealthSummary {
  available: boolean;
  status: "healthy" | "degraded" | "unhealthy" | "unavailable";
  message: string;
  totalMemories: number;
  missingEmbeddings: number;
  embeddingModel: string | null;
  backend: string | null;
  version: string | null;
}

export interface MemoryListResponse {
  memories: MemoryItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
  tags: string[];
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface MemoryServerSpec {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
}

function resolveMemoryServerSpec(cfg: StudioConfig): MemoryServerSpec | null {
  const ocCfg = readJsonSafe<{
    mcp?: Record<
      string,
      { command?: string[]; cwd?: string; environment?: Record<string, string> }
    >;
  }>(cfg.opencodeConfigPath, {});

  type McpEntry = { command?: string[]; cwd?: string; environment?: Record<string, string> };
  const mcpEntries: Record<string, McpEntry> = ocCfg?.mcp || {};
  const configuredName = process.env.STUDIO_MEMORY_MCP_NAME || "memory";
  let fromCfg: McpEntry | undefined = mcpEntries[configuredName];
  if (!fromCfg) {
    // Fall back to any MCP server whose command basename is `memory`/`memory.exe`
    // so existing setups keep working without requiring a specific entry name.
    fromCfg = Object.values(mcpEntries).find((entry) => {
      const cmd = Array.isArray(entry?.command) ? entry.command[0] : "";
      if (!cmd) return false;
      const base = path.basename(cmd).toLowerCase();
      return base === "memory" || base === "memory.exe";
    });
  }
  if (fromCfg && Array.isArray(fromCfg.command) && fromCfg.command[0]) {
    const bin = fromCfg.command[0];
    if (!path.isAbsolute(bin) || fs.existsSync(bin)) {
      return {
        command: bin,
        args: fromCfg.command.slice(1),
        cwd: fromCfg.cwd && fs.existsSync(fromCfg.cwd) ? fromCfg.cwd : cfg.rootDir,
        env: {
          ...(fromCfg.environment || {}),
          MCP_MEMORY_USE_ONNX: "1",
          MCP_MEMORY_ONNX_PROVIDERS: "CPUExecutionProvider",
        },
      };
    }
  }

  const home = os.homedir();
  const isWin = process.platform === "win32";
  const defaultBin = isWin
    ? path.join(home, ".local", "bin", "memory.exe")
    : path.join(home, ".local", "bin", "memory");
  if (!fs.existsSync(defaultBin)) return null;

  const defaultDir = process.env.STUDIO_MEMORY_DIR || path.join(home, ".local", "share", "opencode-memory");
  const dbPath = path.join(defaultDir, "memory.db");

  return {
    command: defaultBin,
    args: ["server", "--storage-backend", "sqlite_vec"],
    cwd: fs.existsSync(defaultDir) ? defaultDir : home,
    env: {
      MCP_MEMORY_STORAGE_BACKEND: "sqlite_vec",
      MCP_MEMORY_SQLITE_PATH: dbPath,
      MCP_MEMORY_USE_ONNX: "1",
      MCP_MEMORY_ONNX_PROVIDERS: "CPUExecutionProvider",
    },
  };
}

/**
 * Parses `memory_health` MCP text output into a structured summary.
 */
export function parseMemoryHealthOutput(rawText: string): MemoryHealthSummary {
  const firstBrace = rawText.indexOf("{");
  const lastBrace = rawText.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const obj = JSON.parse(rawText.slice(firstBrace, lastBrace + 1)) as {
        version?: string;
        validation?: { status?: string; message?: string };
        statistics?: {
          status?: string;
          backend?: string;
          total_memories?: number;
          missing_embeddings?: number;
          embedding_model?: string;
        };
      };
      const valStatus = String(obj.validation?.status || "").toLowerCase();
      const statStatus = String(obj.statistics?.status || "").toLowerCase();
      const status: MemoryHealthSummary["status"] =
        valStatus === "unhealthy"
          ? "unhealthy"
          : statStatus === "degraded"
            ? "degraded"
            : valStatus === "healthy"
              ? "healthy"
              : "degraded";
      return {
        available: true,
        status,
        message: obj.validation?.message || "OK",
        totalMemories: Number(obj.statistics?.total_memories || 0),
        missingEmbeddings: Number(obj.statistics?.missing_embeddings || 0),
        embeddingModel: obj.statistics?.embedding_model || null,
        backend: obj.statistics?.backend || "sqlite-vec",
        version: obj.version || null,
      };
    } catch {
      // fall through
    }
  }
  return {
    available: true,
    status: "degraded",
    message: rawText.slice(0, 200) || "Unknown health status",
    totalMemories: 0,
    missingEmbeddings: 0,
    embeddingModel: null,
    backend: "sqlite-vec",
    version: null,
  };
}

/**
 * Parses `memory_search` MCP text output (numbered entries with Hash + Created + [tags])
 * into structured MemoryItem[] records.
 */
export function parseMemorySearchOutput(rawText: string): MemoryItem[] {
  const trimmed = (rawText || "").trim();
  if (!trimmed) return [];
  // Handle JSON response if a future version returns JSON directly
  if (trimmed.startsWith("{")) {
    try {
      const obj = JSON.parse(trimmed) as { memories?: MemoryItem[]; results?: MemoryItem[] };
      const arr = obj.memories || obj.results;
      if (Array.isArray(arr)) return arr;
    } catch {
      // fall through to text parser
    }
  }

  const items: MemoryItem[] = [];
  const blocks = trimmed.split(/\r?\n(?=\d+\.\s)/);
  for (const block of blocks) {
    const match = block.match(/^\d+\.\s+([\s\S]+)$/);
    if (!match) continue;
    const body = match[1];
    const hashMatch = body.match(/^\s*Hash:\s*([a-f0-9]+)\s*$/im);
    const createdMatch = body.match(/^\s*Created:\s*([^\s\[]+)(?:\s*\[([^\]]*)\])?\s*$/im);

    const contentLines = body
      .split(/\r?\n/)
      .filter((line) => !/^\s*(?:Hash|Created|Updated|Score|Relevance|Type):/i.test(line));
    const content = contentLines.join("\n").trim();
    if (!content) continue;

    const tags = createdMatch?.[2]
      ? createdMatch[2]
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : [];

    items.push({
      content,
      content_hash: hashMatch?.[1] || `search-${items.length}`,
      tags,
      memory_type: "observation",
      created_at_iso: createdMatch?.[1] || "",
    });
  }
  return items;
}

/**
 * Persistent stdio MCP client for the configured memory MCP server (enforces single-writer safety:
 * Studio for OpenCode NEVER touches memory.db directly — all operations go through MCP).
 */
class MemoryMcpBridge {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private initPromise: Promise<void> | null = null;
  private buffer = "";
  private nextId = 1;
  private pending = new Map<number, PendingRpc>();
  private specKey = "";

  private rejectAll(reason: string): void {
    for (const [, p] of this.pending.entries()) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
    this.pending.clear();
  }

  close(): void {
    this.rejectAll("Memory MCP bridge closed");
    if (this.proc) {
      try {
        this.proc.kill("SIGTERM");
      } catch {
        // ignore
      }
      this.proc = null;
    }
    this.initPromise = null;
    this.buffer = "";
  }

  private async ensureConnected(cfg: StudioConfig): Promise<void> {
    const spec = resolveMemoryServerSpec(cfg);
    if (!spec) {
      throw new Error("memory MCP server binary is not installed on this machine");
    }
    const nextKey = `${spec.command}|${spec.env.MCP_MEMORY_SQLITE_PATH || ""}`;
    if (this.proc && !this.proc.killed && this.specKey === nextKey && this.initPromise) {
      return this.initPromise;
    }

    this.close();
    this.specKey = nextKey;

    const proc = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: { ...process.env, ...spec.env },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.proc = proc;

    proc.stdout.on("data", (chunk: Buffer) => {
      this.buffer += chunk.toString("utf8");
      const lines = this.buffer.split(/\r?\n/);
      this.buffer = lines.pop() || "";
      for (const line of lines) {
        const t = line.trim();
        if (!t.startsWith("{")) continue;
        try {
          const msg = JSON.parse(t) as {
            id?: number;
            result?: unknown;
            error?: { message?: string };
          };
          if (typeof msg.id === "number" && this.pending.has(msg.id)) {
            const p = this.pending.get(msg.id)!;
            this.pending.delete(msg.id);
            clearTimeout(p.timer);
            if (msg.error) {
              p.reject(new Error(msg.error.message || "Memory MCP error"));
            } else {
              p.resolve(msg.result);
            }
          }
        } catch {
          // ignore non-JSON log line
        }
      }
    });

    proc.on("exit", () => {
      if (this.proc === proc) {
        this.proc = null;
        this.initPromise = null;
        this.rejectAll("memory MCP server exited");
      }
    });

    proc.on("error", (err) => {
      if (this.proc === proc) {
        this.proc = null;
        this.initPromise = null;
        this.rejectAll(`memory MCP server spawn error: ${err.message}`);
      }
    });

    this.initPromise = this.rpc(
      "initialize",
      {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "studio-for-opencode", version: "1.0.0" },
      },
      25_000
    ).then(() => {
      this.notify("notifications/initialized", {});
    });

    return this.initPromise;
  }

  private notify(method: string, params: Record<string, unknown>): void {
    if (!this.proc || this.proc.killed) return;
    this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  private rpc(method: string, params: Record<string, unknown>, timeoutMs = 20_000): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.proc || this.proc.killed) {
        reject(new Error("memory MCP server process is not running"));
        return;
      }
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`memory MCP server RPC timed out (${method})`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  async callTool(
    cfg: StudioConfig,
    name: string,
    args: Record<string, unknown>,
    timeoutMs = 25_000
  ): Promise<string> {
    await this.ensureConnected(cfg);
    const res = (await this.rpc("tools/call", { name, arguments: args }, timeoutMs)) as {
      isError?: boolean;
      content?: Array<{ type?: string; text?: string }>;
    };
    const text = (res?.content || [])
      .filter((c) => c && typeof c.text === "string")
      .map((c) => c.text as string)
      .join("\n");
    if (res?.isError) {
      throw new Error(text || `memory MCP server tool ${name} failed`);
    }
    return text;
  }
}

const bridge = new MemoryMcpBridge();

export function closeMemoryBridge(): void {
  bridge.close();
}

export async function getMemoryHealth(cfg: StudioConfig): Promise<MemoryHealthSummary> {
  try {
    const raw = await bridge.callTool(cfg, "memory_health", {}, 25_000);
    return parseMemoryHealthOutput(raw);
  } catch (err) {
    return {
      available: false,
      status: "unavailable",
      message: err instanceof Error ? err.message : "memory MCP server unavailable",
      totalMemories: 0,
      missingEmbeddings: 0,
      embeddingModel: null,
      backend: null,
      version: null,
    };
  }
}

export async function listMemories(
  cfg: StudioConfig,
  opts: { page?: number; pageSize?: number; tag?: string } = {}
): Promise<MemoryListResponse> {
  const page = Math.max(1, Number(opts.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(opts.pageSize) || 30));
  const args: Record<string, unknown> = { page, page_size: pageSize };
  if (opts.tag && opts.tag.trim()) {
    args.tags = [opts.tag.trim()];
  }

  const raw = await bridge.callTool(cfg, "memory_list", args, 25_000);
  const parsed = JSON.parse(raw) as {
    memories?: MemoryItem[];
    page?: number;
    page_size?: number;
    total?: number;
    total_pages?: number;
    has_more?: boolean;
  };
  const memories = Array.isArray(parsed.memories) ? parsed.memories : [];
  const tagSet = new Set<string>();
  for (const m of memories) {
    for (const t of m.tags || []) {
      if (t) tagSet.add(t);
    }
  }
  return {
    memories,
    page: Number(parsed.page || page),
    pageSize: Number(parsed.page_size || pageSize),
    total: Number(parsed.total ?? memories.length),
    totalPages: Number(parsed.total_pages || 1),
    hasMore: Boolean(parsed.has_more),
    tags: Array.from(tagSet).sort(),
  };
}

export async function searchMemories(
  cfg: StudioConfig,
  opts: { query: string; tag?: string; mode?: "semantic" | "exact" | "hybrid"; limit?: number }
): Promise<{ memories: MemoryItem[]; rawCount: number }> {
  const query = (opts.query || "").trim();
  if (!query) {
    const listed = await listMemories(cfg, { page: 1, pageSize: opts.limit || 25, tag: opts.tag });
    return { memories: listed.memories, rawCount: listed.total };
  }
  const args: Record<string, unknown> = {
    query,
    mode: opts.mode || "semantic",
    limit: Math.min(50, Math.max(1, Number(opts.limit) || 20)),
  };
  if (opts.tag && opts.tag.trim()) {
    args.tags = [opts.tag.trim()];
  }
  const raw = await bridge.callTool(cfg, "memory_search", args, 25_000);
  const memories = parseMemorySearchOutput(raw);
  return { memories, rawCount: memories.length };
}

export async function storeMemory(
  cfg: StudioConfig,
  opts: { content: string; tags?: string[]; type?: string }
): Promise<{ ok: true; message: string }> {
  const content = (opts.content || "").trim();
  if (!content) {
    throw new Error("Memory content cannot be empty");
  }
  const tags = Array.isArray(opts.tags)
    ? opts.tags.map((t) => String(t).trim()).filter(Boolean)
    : [];
  const metadata: Record<string, unknown> = {};
  if (tags.length > 0) metadata.tags = tags;
  if (opts.type && opts.type.trim()) metadata.type = opts.type.trim();
  const raw = await bridge.callTool(
    cfg,
    "memory_store",
    { content, ...(Object.keys(metadata).length > 0 ? { metadata } : {}) },
    25_000
  );
  return { ok: true, message: raw.slice(0, 300) || "Memory saved" };
}

export async function deleteMemory(
  cfg: StudioConfig,
  contentHash: string
): Promise<{ ok: true; message: string }> {
  const clean = (contentHash || "").trim();
  if (!clean) {
    throw new Error("content_hash is required");
  }
  const raw = await bridge.callTool(cfg, "memory_delete", { content_hash: clean }, 25_000);
  return { ok: true, message: raw.slice(0, 300) || "Memory deleted" };
}
