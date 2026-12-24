import { ChildProcess, spawn } from "node:child_process";
import crypto from "node:crypto";
import { StudioConfig } from "./config.js";
import { resolveSafeFilePath } from "./security.js";
import { evaluateHardSafetyPolicy } from "./autoReview.js";

export interface BackgroundTaskSummary {
  id: string;
  label: string;
  command: string;
  cwd: string;
  status: "running" | "completed" | "failed" | "killed";
  exitCode: number | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number;
  tail: string;
}

interface ManagedBgTask {
  id: string;
  label: string;
  command: string;
  cwd: string;
  status: "running" | "completed" | "failed" | "killed";
  exitCode: number | null;
  startedAtMs: number;
  startedAt: string;
  finishedAt: string | null;
  output: string;
  proc: ChildProcess | null;
}

const MAX_TASKS = 20;
const MAX_OUTPUT_CHARS = 80_000;

export class BackgroundTaskManager {
  private tasks = new Map<string, ManagedBgTask>();

  start(
    cfg: StudioConfig,
    opts: { command: string; cwd?: string; label?: string }
  ): BackgroundTaskSummary {
    const command = (opts.command || "").trim();
    if (!command) throw new Error("Command is required");

    const verdict = evaluateHardSafetyPolicy({
      permission: "bash",
      patterns: [command],
      directory: opts.cwd || cfg.projectsRoot,
    });
    if (verdict && verdict.decision === "reject") {
      throw new Error(verdict.reason || "Command blocked by hard safety policy");
    }

    const targetDir = (opts.cwd || "").trim() || cfg.projectsRoot;
    const safe = resolveSafeFilePath(targetDir, cfg.allowedRoots);
    if (!safe.ok) throw new Error(safe.error);

    // Prune oldest finished tasks if over limit
    if (this.tasks.size >= MAX_TASKS) {
      for (const [tid, t] of this.tasks.entries()) {
        if (t.status !== "running") {
          this.tasks.delete(tid);
          if (this.tasks.size < MAX_TASKS) break;
        }
      }
    }

    const id = `bg_${crypto.randomBytes(5).toString("hex")}`;
    const isWin = process.platform === "win32";
    const shell = isWin ? "cmd.exe" : "/bin/zsh";
    const shellArgs = isWin ? ["/c", command] : ["-lc", command];

    const proc = spawn(shell, shellArgs, {
      cwd: safe.resolved,
      env: {
        ...process.env,
        PATH: isWin
          ? process.env.PATH
          : `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ""}`,
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    const task: ManagedBgTask = {
      id,
      label: (opts.label || command.slice(0, 48)).trim(),
      command,
      cwd: safe.resolved,
      status: "running",
      exitCode: null,
      startedAtMs: Date.now(),
      startedAt: new Date().toISOString(),
      finishedAt: null,
      output: "",
      proc,
    };
    this.tasks.set(id, task);

    const append = (chunk: Buffer) => {
      task.output += chunk.toString("utf8");
      if (task.output.length > MAX_OUTPUT_CHARS) {
        task.output = task.output.slice(-MAX_OUTPUT_CHARS);
      }
    };

    proc.stdout?.on("data", append);
    proc.stderr?.on("data", append);

    proc.on("exit", (code) => {
      task.proc = null;
      task.exitCode = typeof code === "number" ? code : 1;
      task.finishedAt = new Date().toISOString();
      if (task.status === "running") {
        task.status = task.exitCode === 0 ? "completed" : "failed";
      }
    });

    proc.on("error", (err) => {
      task.proc = null;
      task.output += `\n[error: ${err.message}]\n`;
      task.exitCode = 1;
      task.finishedAt = new Date().toISOString();
      if (task.status === "running") task.status = "failed";
    });

    return this.toSummary(task);
  }

  list(): BackgroundTaskSummary[] {
    return Array.from(this.tasks.values())
      .sort((a, b) => b.startedAtMs - a.startedAtMs)
      .map((t) => this.toSummary(t));
  }

  getLog(id: string): { summary: BackgroundTaskSummary; output: string } | null {
    const task = this.tasks.get(id);
    if (!task) return null;
    return { summary: this.toSummary(task), output: task.output };
  }

  kill(id: string): BackgroundTaskSummary | null {
    const task = this.tasks.get(id);
    if (!task) return null;
    if (task.proc && !task.proc.killed) {
      task.status = "killed";
      task.finishedAt = new Date().toISOString();
      try {
        task.proc.kill(process.platform === "win32" ? undefined : "SIGTERM");
      } catch {
        // ignore
      }
      task.proc = null;
    }
    return this.toSummary(task);
  }

  remove(id: string): boolean {
    const task = this.tasks.get(id);
    if (!task) return false;
    if (task.status === "running") {
      this.kill(id);
    }
    return this.tasks.delete(id);
  }

  disposeAll(): void {
    for (const id of Array.from(this.tasks.keys())) {
      this.kill(id);
    }
  }

  private toSummary(task: ManagedBgTask): BackgroundTaskSummary {
    const endMs = task.finishedAt ? Date.parse(task.finishedAt) : Date.now();
    const lines = task.output.replace(/\r\n/g, "\n").trim().split("\n");
    return {
      id: task.id,
      label: task.label,
      command: task.command,
      cwd: task.cwd,
      status: task.status,
      exitCode: task.exitCode,
      startedAt: task.startedAt,
      finishedAt: task.finishedAt,
      durationMs: Math.max(0, endMs - task.startedAtMs),
      tail: lines.slice(-6).join("\n"),
    };
  }
}
