import { ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import { StudioConfig } from "./config.js";

/**
 * Background (async) subagents are ON by default. They let the orchestrator keep
 * a rolling pool of workers instead of blocking on the slowest task of each wave.
 */
export function backgroundSubagentsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = String(env.STUDIO_BACKGROUND_SUBAGENTS ?? "").trim().toLowerCase();
  return !(raw === "0" || raw === "false" || raw === "off" || raw === "no");
}

export interface EngineState {
  running: boolean;
  healthy: boolean;
  version: string | null;
  pid: number | null;
  startedAt: string | null;
  restarts: number;
  lastError: string | null;
  url: string;
  recentLogs: string[];
}

export class EngineManager {
  private proc: ChildProcess | null = null;
  private stopping = false;
  private restarts = 0;
  private startedAt: string | null = null;
  private lastError: string | null = null;
  private version: string | null = null;
  private recentLogs: string[] = [];

  constructor(private readonly cfg: StudioConfig) {}

  get engineUrl(): string {
    return `http://${this.cfg.engineHost}:${this.cfg.enginePort}`;
  }

  private pushLog(line: string): void {
    const clean = line.replace(/\r/g, "").trim();
    if (!clean) return;
    this.recentLogs.push(`[${new Date().toISOString().slice(11, 19)}] ${clean}`);
    if (this.recentLogs.length > 80) {
      this.recentLogs.splice(0, this.recentLogs.length - 80);
    }
  }

  async checkHealth(): Promise<{ healthy: boolean; version: string | null }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    try {
      const res = await fetch(`${this.engineUrl}/global/health`, {
        signal: controller.signal,
      });
      if (!res.ok) return { healthy: false, version: this.version };
      const data = (await res.json()) as { healthy?: boolean; version?: string };
      if (data.version) this.version = data.version;
      return { healthy: Boolean(data.healthy), version: this.version };
    } catch {
      return { healthy: false, version: this.version };
    } finally {
      clearTimeout(timer);
    }
  }

  async start(): Promise<void> {
    if (this.cfg.noSpawnEngine) {
      this.pushLog("STUDIO_NO_SPAWN_ENGINE=1 — attaching to external OpenCode server");
      return;
    }

    // Reuse an already healthy local engine if running on the target port
    const existing = await this.checkHealth();
    if (existing.healthy) {
      this.pushLog(`Attached to running OpenCode engine v${existing.version || "?"} at ${this.engineUrl}`);
      return;
    }

    if (!fs.existsSync(this.cfg.engineBin)) {
      this.lastError = `OpenCode binary not found at ${this.cfg.engineBin}`;
      this.pushLog(this.lastError);
      return;
    }

    this.stopping = false;
    this.spawnEngine();

    // Wait up to 30s for health (first run on a clean Windows PC can take 10-25s under AV scan)
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 500));
      const h = await this.checkHealth();
      if (h.healthy) {
        this.lastError = null;
        this.pushLog(`OpenCode engine ready (v${h.version || "?"})`);
        return;
      }
      if (!this.proc) break;
    }
    this.lastError = "Engine did not respond healthy within 30s";
    this.pushLog(this.lastError);
  }

  private spawnEngine(): void {
    const args = [
      "serve",
      "--hostname",
      this.cfg.engineHost,
      "--port",
      String(this.cfg.enginePort),
    ];

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      OPENCODE_CONFIG: this.cfg.opencodeConfigPath,
      OPENCODE_STUDIO_RTK_PATH: this.cfg.rtkPath,
      // Async subagents: `task({ background: true })` returns immediately and the
      // engine injects a `<task state="completed">` notice into the parent session
      // when the child finishes, waking the orchestrator (rolling pipeline instead
      // of blocking fan-out waves). Opt out with STUDIO_BACKGROUND_SUBAGENTS=0.
      ...(backgroundSubagentsEnabled()
        ? { OPENCODE_EXPERIMENTAL_BACKGROUND_SUBAGENTS: "true" }
        : {}),
    };

    const child = spawn(this.cfg.engineBin, args, {
      cwd: this.cfg.projectsRoot && fs.existsSync(this.cfg.projectsRoot) ? this.cfg.projectsRoot : this.cfg.rootDir,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    this.proc = child;
    this.startedAt = new Date().toISOString();
    this.pushLog(`Spawned ${this.cfg.engineBin} ${args.join(" ")} (pid=${child.pid})`);

    child.stdout?.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString("utf8").split("\n")) this.pushLog(line);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString("utf8").split("\n")) this.pushLog(`[err] ${line}`);
    });
    child.on("error", (err) => {
      this.lastError = err.message;
      this.pushLog(`Spawn error: ${err.message}`);
    });
    child.on("exit", (code, signal) => {
      this.pushLog(`Engine exited (code=${code}, signal=${signal})`);
      this.proc = null;
      if (!this.stopping && this.restarts < 5) {
        this.restarts++;
        this.pushLog(`Restarting OpenCode engine (attempt ${this.restarts}/5) in 2s...`);
        setTimeout(() => {
          if (!this.stopping) this.spawnEngine();
        }, 2000);
      }
    });
  }

  async restart(): Promise<void> {
    await this.stop();
    this.restarts = 0;
    await this.start();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    const p = this.proc;
    if (!p) return;
    this.proc = null;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          p.kill("SIGKILL");
        } catch {
          // ignore
        }
        resolve();
      }, 3000);
      p.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        p.kill("SIGTERM");
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
  }

  async getState(): Promise<EngineState> {
    const health = await this.checkHealth();
    return {
      running: Boolean(this.proc) || health.healthy,
      healthy: health.healthy,
      version: health.version,
      pid: this.proc?.pid ?? null,
      startedAt: this.startedAt,
      restarts: this.restarts,
      lastError: this.lastError,
      url: this.engineUrl,
      recentLogs: this.recentLogs.slice(-40),
    };
  }
}
