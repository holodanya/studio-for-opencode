import { ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { StudioConfig } from "./config.js";
import { resolveSafeFilePath } from "./security.js";

/**
 * Python 3 POSIX PTY bridge for macOS / Linux:
 * Runs the user's real login shell (zsh/bash) attached to a genuine pseudo-terminal
 * with full ANSI color, tab completion, Ctrl+C, vim/htop support, and live TIOCSWINSZ resize.
 * Protocol on stdin: JSON lines `{"t":"i","d":"..."}` (input) or `{"t":"r","c":cols,"r":rows}` (resize).
 * Protocol on stdout: raw base64 chunks per line `{"t":"o","d":"<b64>"}` or `{"t":"x","c":code}`.
 */
const POSIX_PTY_BRIDGE_PY = `
import base64, errno, fcntl, json, os, pty, select, signal, struct, sys, termios

shell = os.environ.get("STUDIO_TERM_SHELL") or os.environ.get("SHELL") or "/bin/zsh"
cols = max(20, min(400, int(os.environ.get("STUDIO_TERM_COLS", "100"))))
rows = max(5, min(120, int(os.environ.get("STUDIO_TERM_ROWS", "26"))))

pid, master_fd = pty.fork()
if pid == 0:
    os.environ["TERM"] = "xterm-256color"
    os.environ["COLORTERM"] = "truecolor"
    os.environ["LANG"] = os.environ.get("LANG", "en_US.UTF-8")
    args = [shell, "-i"]
    os.execvp(shell, args)

def set_size(fd, r, c):
    try:
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))
        os.kill(pid, signal.SIGWINCH)
    except OSError:
        pass

set_size(master_fd, rows, cols)
stdin_fd = sys.stdin.fileno()
fl = fcntl.fcntl(stdin_fd, fcntl.F_GETFL)
fcntl.fcntl(stdin_fd, fcntl.F_SETFL, fl | os.O_NONBLOCK)

in_buf = b""
def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\\n")
    sys.stdout.flush()

exit_code = 0
running = True
while running:
    rlist = [master_fd, stdin_fd]
    try:
        ready, _, _ = select.select(rlist, [], [], 0.25)
    except InterruptedError:
        continue
    if master_fd in ready:
        try:
            data = os.read(master_fd, 16384)
            if not data:
                running = False
            else:
                emit({"t": "o", "d": base64.b64encode(data).decode("ascii")})
        except OSError as e:
            if e.errno == errno.EIO:
                running = False
            else:
                raise
    if stdin_fd in ready:
        try:
            chunk = os.read(stdin_fd, 16384)
            if not chunk:
                running = False
            else:
                in_buf += chunk
                while b"\\n" in in_buf:
                    line, in_buf = in_buf.split(b"\\n", 1)
                    if not line.strip():
                        continue
                    try:
                        msg = json.loads(line.decode("utf-8"))
                        mt = msg.get("t")
                        if mt == "i":
                            os.write(master_fd, msg.get("d", "").encode("utf-8"))
                        elif mt == "r":
                            c = max(20, min(400, int(msg.get("c", cols))))
                            r = max(5, min(120, int(msg.get("r", rows))))
                            set_size(master_fd, r, c)
                    except Exception:
                        pass
        except BlockingIOError:
            pass
    try:
        wpid, status = os.waitpid(pid, os.WNOHANG)
        if wpid == pid:
            exit_code = os.waitstatus_to_exitcode(status) if hasattr(os, "waitstatus_to_exitcode") else (status >> 8)
            # Drain remaining PTY output
            while True:
                r2, _, _ = select.select([master_fd], [], [], 0.05)
                if not r2:
                    break
                try:
                    data = os.read(master_fd, 16384)
                    if not data:
                        break
                    emit({"t": "o", "d": base64.b64encode(data).decode("ascii")})
                except OSError:
                    break
            running = False
    except ChildProcessError:
        running = False

try:
    os.close(master_fd)
except OSError:
    pass
try:
    os.kill(pid, signal.SIGTERM)
except OSError:
    pass
emit({"t": "x", "c": exit_code})
`;

interface TerminalSession {
  id: string;
  cwd: string;
  shell: string;
  isPosixPty: boolean;
  proc: ChildProcessWithoutNullStreams;
  scrollback: string;
  clients: Set<ServerResponse>;
  exited: boolean;
  exitCode: number | null;
  lineBuf: string;
  cleanupTimer?: ReturnType<typeof setTimeout>;
}

const MAX_TERMINALS = 6;
const MAX_SCROLLBACK_CHARS = 64_000;

export class TerminalManager {
  private sessions = new Map<string, TerminalSession>();

  create(
    cfg: StudioConfig,
    opts: { cwd?: string; cols?: number; rows?: number } = {}
  ): { ok: true; id: string; cwd: string; shell: string } | { ok: false; error: string } {
    if (this.sessions.size >= MAX_TERMINALS) {
      // Evict oldest exited session first
      for (const [sid, s] of this.sessions.entries()) {
        if (s.exited) {
          this.dispose(sid);
          break;
        }
      }
      if (this.sessions.size >= MAX_TERMINALS) {
        return { ok: false, error: `Maximum ${MAX_TERMINALS} open terminals reached` };
      }
    }

    const requestedCwd = (opts.cwd || "").trim() || cfg.projectsRoot || os.homedir();
    const safe = resolveSafeFilePath(requestedCwd, [...cfg.allowedRoots, os.homedir()]);
    if (!safe.ok) return safe;
    const cwd = fs.existsSync(safe.resolved) && fs.statSync(safe.resolved).isDirectory()
      ? safe.resolved
      : cfg.projectsRoot && fs.existsSync(cfg.projectsRoot)
        ? cfg.projectsRoot
        : os.homedir();

    const cols = Math.min(400, Math.max(20, Number(opts.cols) || 100));
    const rows = Math.min(120, Math.max(5, Number(opts.rows) || 26));
    const id = `term_${crypto.randomBytes(6).toString("hex")}`;
    const isWin = process.platform === "win32";

    let proc: ChildProcessWithoutNullStreams;
    let shellLabel: string;
    let isPosixPty = false;

    if (!isWin) {
      const userShell = process.env.SHELL || "/bin/zsh";
      shellLabel = path.basename(userShell);
      const pythonBin = fs.existsSync("/usr/bin/python3") ? "/usr/bin/python3" : "python3";
      const extraPath = ["/opt/homebrew/bin", "/usr/local/bin", path.join(os.homedir(), ".local", "bin")];
      const mergedPath = Array.from(
        new Set([...extraPath, ...(process.env.PATH || "").split(":")])
      )
        .filter(Boolean)
        .join(":");
      proc = spawn(pythonBin, ["-u", "-c", POSIX_PTY_BRIDGE_PY], {
        cwd,
        env: {
          ...process.env,
          PATH: mergedPath,
          STUDIO_TERM_SHELL: userShell,
          STUDIO_TERM_COLS: String(cols),
          STUDIO_TERM_ROWS: String(rows),
        },
        stdio: ["pipe", "pipe", "pipe"],
      });
      isPosixPty = true;
    } else {
      shellLabel = "powershell";
      proc = spawn(
        "powershell.exe",
        ["-NoLogo", "-NoProfile", "-NoExit", "-Command", "-"],
        {
          cwd,
          env: process.env,
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        }
      );
    }

    const session: TerminalSession = {
      id,
      cwd,
      shell: shellLabel,
      isPosixPty,
      proc,
      scrollback: "",
      clients: new Set(),
      exited: false,
      exitCode: null,
      lineBuf: "",
    };
    this.sessions.set(id, session);

    const broadcastChunk = (text: string) => {
      if (!text) return;
      session.scrollback += text;
      if (session.scrollback.length > MAX_SCROLLBACK_CHARS) {
        session.scrollback = session.scrollback.slice(-MAX_SCROLLBACK_CHARS);
      }
      const payload = `event: data\ndata: ${JSON.stringify({ chunk: text })}\n\n`;
      for (const client of session.clients) {
        try {
          client.write(payload);
        } catch {
          session.clients.delete(client);
        }
      }
    };

    const markExited = (code: number | null) => {
      if (session.exited) return;
      session.exited = true;
      session.exitCode = code;
      const payload = `event: exit\ndata: ${JSON.stringify({ code })}\n\n`;
      for (const client of session.clients) {
        try {
          client.write(payload);
          client.end();
        } catch {
          // ignore
        }
      }
      session.clients.clear();
      session.cleanupTimer = setTimeout(() => {
        this.sessions.delete(id);
      }, 60_000);
      session.cleanupTimer.unref?.();
    };

    if (isPosixPty) {
      proc.stdout.on("data", (chunk: Buffer) => {
        session.lineBuf += chunk.toString("utf8");
        const lines = session.lineBuf.split("\n");
        session.lineBuf = lines.pop() || "";
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const msg = JSON.parse(line) as { t?: string; d?: string; c?: number };
            if (msg.t === "o" && typeof msg.d === "string") {
              broadcastChunk(Buffer.from(msg.d, "base64").toString("utf8"));
            } else if (msg.t === "x") {
              markExited(typeof msg.c === "number" ? msg.c : 0);
            }
          } catch {
            // ignore
          }
        }
      });
      proc.stderr.on("data", (chunk: Buffer) => {
        broadcastChunk(chunk.toString("utf8"));
      });
    } else {
      proc.stdout.on("data", (chunk: Buffer) => broadcastChunk(chunk.toString("utf8")));
      proc.stderr.on("data", (chunk: Buffer) => broadcastChunk(chunk.toString("utf8")));
    }

    proc.on("exit", (code) => markExited(code));
    proc.on("error", (err) => {
      broadcastChunk(`\r\n[terminal error: ${err.message}]\r\n`);
      markExited(1);
    });

    return { ok: true, id, cwd, shell: shellLabel };
  }

  attachStream(id: string, res: ServerResponse): boolean {
    const session = this.sessions.get(id);
    if (!session) return false;

    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });

    if (session.scrollback) {
      res.write(`event: data\ndata: ${JSON.stringify({ chunk: session.scrollback })}\n\n`);
    }
    if (session.exited) {
      res.write(`event: exit\ndata: ${JSON.stringify({ code: session.exitCode })}\n\n`);
      res.end();
      return true;
    }

    session.clients.add(res);
    const heartbeat = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        clearInterval(heartbeat);
        session.clients.delete(res);
      }
    }, 20_000);
    heartbeat.unref?.();

    res.on("close", () => {
      clearInterval(heartbeat);
      session.clients.delete(res);
    });
    return true;
  }

  writeInput(id: string, data: string): boolean {
    const session = this.sessions.get(id);
    if (!session || session.exited || session.proc.killed) return false;
    try {
      if (session.isPosixPty) {
        session.proc.stdin.write(JSON.stringify({ t: "i", d: data }) + "\n");
      } else {
        // Pipe-backed Windows PowerShell expects CRLF newlines instead of bare CR from xterm.js
        const normalized = data.replace(/\r(?!\n)/g, "\r\n");
        session.proc.stdin.write(normalized);
      }
      return true;
    } catch {
      return false;
    }
  }

  resize(id: string, cols: number, rows: number): boolean {
    const session = this.sessions.get(id);
    if (!session || session.exited || session.proc.killed) return false;
    if (!session.isPosixPty) return true;
    try {
      const c = Math.min(400, Math.max(20, Math.floor(cols)));
      const r = Math.min(120, Math.max(5, Math.floor(rows)));
      session.proc.stdin.write(JSON.stringify({ t: "r", c, r }) + "\n");
      return true;
    } catch {
      return false;
    }
  }

  dispose(id: string): boolean {
    const session = this.sessions.get(id);
    if (!session) return false;
    session.exited = true;
    if (session.cleanupTimer) clearTimeout(session.cleanupTimer);
    this.sessions.delete(id);
    for (const client of session.clients) {
      try {
        client.end();
      } catch {
        // ignore
      }
    }
    session.clients.clear();
    try {
      session.proc.stdin.end();
    } catch {
      // ignore
    }
    try {
      session.proc.stdout.destroy();
      session.proc.stderr.destroy();
    } catch {
      // ignore
    }
    try {
      session.proc.kill(process.platform === "win32" ? undefined : "SIGTERM");
    } catch {
      // ignore
    }
    session.proc.unref?.();
    return true;
  }

  disposeAll(): void {
    for (const id of Array.from(this.sessions.keys())) {
      this.dispose(id);
    }
  }

  getRecentOutput(maxLines = 60, id?: string): {
    hasSession: boolean;
    id: string | null;
    cwd: string | null;
    shell: string | null;
    text: string;
  } {
    const session = id
      ? this.sessions.get(id)
      : Array.from(this.sessions.values()).reverse()[0];
    if (!session) {
      return { hasSession: false, id: null, cwd: null, shell: null, text: "" };
    }
    const stripped = stripAnsiSequences(session.scrollback).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const lines = stripped.split("\n");
    const clamped = Math.min(200, Math.max(5, Math.floor(maxLines) || 60));
    return {
      hasSession: true,
      id: session.id,
      cwd: session.cwd,
      shell: session.shell,
      text: lines.slice(-clamped).join("\n").trim(),
    };
  }
}

export function stripAnsiSequences(raw: string): string {
  // Strip CSI, OSC, and single-char ESC sequences cleanly
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[@-Z\\-_]/g, "");
}
