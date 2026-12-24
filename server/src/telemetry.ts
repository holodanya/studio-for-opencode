import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { StudioConfig, readJsonSafe } from "./config.js";
import { resolveLmsBinary } from "./providers.js";

const execFileAsync = promisify(execFile);

export interface TelemetrySnapshot {
  timestamp: string;
  host: {
    hostname: string;
    platform: string;
    tailscaleIp: string | null;
    studioUrlTailscale: string | null;
    cpuCount: number;
    ramUsedGb: number;
    ramTotalGb: number;
  };
  gpu: {
    name: string;
    utilizationPct: number | null;
    vramUsedMb: number | null;
    vramTotalMb: number | null;
    source: string;
  };
  lmStudio: {
    online: boolean;
    loadedModels: Array<{ id: string; sizeGb?: number; contextLength?: number }>;
  };
  rtk: {
    available: boolean;
    summary: string | null;
    savedTokens: string | null;
    savedPct: string | null;
  };
  contextMode: {
    available: boolean;
    dbCount: number;
    totalKb: number;
  };
  queue: {
    available: boolean;
    pendingCount: number;
    lastJob: {
      file?: string;
      exitCode?: number;
      finishedAt?: string;
    } | null;
  };
}

let cachedTelemetry: { at: number; data: TelemetrySnapshot } | null = null;

async function probeWindowsGpu(): Promise<TelemetrySnapshot["gpu"]> {
  if (process.platform !== "win32") {
    return {
      name: os.cpus()[0]?.model || "Host GPU",
      utilizationPct: null,
      vramUsedMb: null,
      vramTotalMb: null,
      source: "non-windows",
    };
  }

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$adapter = Get-CimInstance Win32_VideoController | Where-Object { $_.Name -notmatch 'Basic|Virtual|Remote' } | Select-Object -First 1
$name = if ($adapter) { $adapter.Name } else { 'AMD Radeon GPU' }
$vramTotalMb = 16384
try {
  $reg = Get-ItemProperty 'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -Name 'HardwareInformation.qwMemorySize','DriverDesc'
  $match = $reg | Where-Object { $_.DriverDesc -match 'Radeon|RX|NVIDIA|RTX' } | Select-Object -First 1
  if ($match -and $match.'HardwareInformation.qwMemorySize') {
    $vramTotalMb = [math]::Round(([double]$match.'HardwareInformation.qwMemorySize') / 1MB)
  }
} catch {}
$util = $null
try {
  $eng = (Get-Counter '\\GPU Engine(*engtype_3D)\\Utilization Percentage').CounterSamples | Measure-Object CookedValue -Sum
  if ($eng) { $util = [math]::Min(100, [math]::Round($eng.Sum, 1)) }
} catch {}
$vramUsedMb = $null
try {
  $mem = (Get-Counter '\\GPU Adapter Memory(*)\\Dedicated Usage').CounterSamples | Measure-Object CookedValue -Maximum
  if ($mem) { $vramUsedMb = [math]::Round($mem.Maximum / 1MB) }
} catch {}
[ordered]@{ name = $name; util = $util; vramUsedMb = $vramUsedMb; vramTotalMb = $vramTotalMb } | ConvertTo-Json -Compress
`;

  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psScript],
      { timeout: 3500, windowsHide: true }
    );
    const parsed = JSON.parse(stdout.trim());
    return {
      name: parsed.name || "GPU",
      utilizationPct: typeof parsed.util === "number" ? parsed.util : null,
      vramUsedMb: typeof parsed.vramUsedMb === "number" ? parsed.vramUsedMb : null,
      vramTotalMb: typeof parsed.vramTotalMb === "number" ? parsed.vramTotalMb : null,
      source: "win-pdh",
    };
  } catch {
    return {
      name: "GPU",
      utilizationPct: null,
      vramUsedMb: null,
      vramTotalMb: null,
      source: "fallback",
    };
  }
}

export async function probeLmStudio(deps?: {
  fetchFn?: typeof fetch;
  execLmsPs?: () => Promise<string>;
}): Promise<TelemetrySnapshot["lmStudio"]> {
  const loadedModels: Array<{ id: string; sizeGb?: number; contextLength?: number }> = [];
  const doFetch = deps?.fetchFn ?? fetch;

  // CRITICAL: Passive HTTP check FIRST — NEVER invoke `lms` / `lms.exe` unless
  // the local LM Studio server/daemon is already listening on :1234, because
  // `lms.exe` can auto-start the LM Studio background service when no local server is running.
  let online = false;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 1200);
  try {
    const res = await doFetch("http://127.0.0.1:1234/v1/models", { signal: ctrl.signal });
    if (res.status === 200 || res.status === 401 || res.status === 403) {
      online = true;
    }
  } catch {
    online = false;
  } finally {
    clearTimeout(t);
  }

  if (!online) {
    return { online: false, loadedModels };
  }

  try {
    const stdout = deps?.execLmsPs
      ? await deps.execLmsPs()
      : (
          await execFileAsync(resolveLmsBinary(), ["ps", "--json"], {
            timeout: 2500,
            windowsHide: true,
          })
        ).stdout;
    const parsed = JSON.parse(stdout);
    if (Array.isArray(parsed)) {
      for (const m of parsed) {
        const id = m?.identifier || m?.modelKey || m?.path;
        if (typeof id === "string" && id) {
          loadedModels.push({
            id,
            sizeGb:
              typeof m?.sizeBytes === "number"
                ? Math.round((m.sizeBytes / 1e9) * 10) / 10
                : undefined,
            contextLength:
              typeof m?.contextLength === "number" ? m.contextLength : undefined,
          });
        }
      }
    }
  } catch {
    // HTTP server is live; lms CLI metadata is optional
  }

  return { online, loadedModels };
}

async function probeRtk(rtkPath: string): Promise<TelemetrySnapshot["rtk"]> {
  if (!rtkPath) return { available: false, summary: null, savedTokens: null, savedPct: null };
  try {
    const { stdout } = await execFileAsync(rtkPath, ["gain"], {
      timeout: 2500,
      windowsHide: true,
    });
    const text = stdout.trim();
    const pctMatch = text.match(/(\d+(?:\.\d+)?%)/);
    const savedMatch = text.match(/saved[:\s]+([0-9.,]+\s*[KMBkmb]?)/i);
    return {
      available: true,
      summary: text.slice(0, 600),
      savedTokens: savedMatch ? savedMatch[1] : null,
      savedPct: pctMatch ? pctMatch[1] : null,
    };
  } catch {
    return {
      available: fs.existsSync(rtkPath),
      summary: null,
      savedTokens: null,
      savedPct: null,
    };
  }
}

function probeContextMode(dir: string): TelemetrySnapshot["contextMode"] {
  if (!dir || !fs.existsSync(dir)) {
    return { available: false, dbCount: 0, totalKb: 0 };
  }
  let dbCount = 0;
  let totalBytes = 0;
  try {
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith(".db") || f.endsWith(".sqlite")) {
        dbCount++;
        try {
          totalBytes += fs.statSync(path.join(dir, f)).size;
        } catch {
          // ignore
        }
      }
    }
    return { available: true, dbCount, totalKb: Math.round(totalBytes / 1024) };
  } catch {
    return { available: false, dbCount: 0, totalKb: 0 };
  }
}

function probeQueue(queueDir: string): TelemetrySnapshot["queue"] {
  if (!queueDir || !fs.existsSync(queueDir)) {
    return { available: false, pendingCount: 0, lastJob: null };
  }
  let pendingCount = 0;
  try {
    const pendingDir = path.join(queueDir, "pending");
    if (fs.existsSync(pendingDir)) {
      pendingCount = fs
        .readdirSync(pendingDir)
        .filter((f) => f.endsWith(".ps1") || f.endsWith(".cmd")).length;
    }
  } catch {
    // ignore
  }
  const lastJson = readJsonSafe<Record<string, unknown> | null>(
    path.join(queueDir, "out", "_last.json"),
    null
  );
  return {
    available: true,
    pendingCount,
    lastJob: lastJson
      ? {
          file: typeof lastJson.file === "string" ? lastJson.file : undefined,
          exitCode: typeof lastJson.exit_code === "number" ? lastJson.exit_code : undefined,
          finishedAt: typeof lastJson.finished === "string" ? lastJson.finished : undefined,
        }
      : null,
  };
}

export async function collectTelemetry(cfg: StudioConfig, force = false): Promise<TelemetrySnapshot> {
  const now = Date.now();
  if (!force && cachedTelemetry && now - cachedTelemetry.at < 4500) {
    return cachedTelemetry.data;
  }

  const [gpu, lmStudio, rtk] = await Promise.all([
    probeWindowsGpu(),
    probeLmStudio(),
    probeRtk(cfg.rtkPath),
  ]);

  const totalMem = os.totalmem();
  const freeMem = os.freemem();

  const snapshot: TelemetrySnapshot = {
    timestamp: new Date().toISOString(),
    host: {
      hostname: os.hostname(),
      platform: process.platform,
      tailscaleIp: cfg.tailscaleHost,
      studioUrlTailscale: cfg.tailscaleHost
        ? `http://${cfg.tailscaleHost}:${cfg.studioPort}`
        : null,
      cpuCount: os.cpus().length,
      ramUsedGb: Math.round(((totalMem - freeMem) / 1073741824) * 10) / 10,
      ramTotalGb: Math.round((totalMem / 1073741824) * 10) / 10,
    },
    gpu,
    lmStudio,
    rtk,
    contextMode: probeContextMode(cfg.contextModeDir),
    queue: probeQueue(cfg.queueDir),
  };

  cachedTelemetry = { at: now, data: snapshot };
  return snapshot;
}
