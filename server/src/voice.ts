import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface VoiceStatus {
  available: boolean;
  engine: "whisper-cpp" | null;
  binaryPath: string | null;
  modelPath: string | null;
  modelName: string | null;
  ffmpegPath: string | null;
  reason?: string;
}

export interface VoiceTranscribeResult {
  ok: true;
  text: string;
  durationMs: number;
  model: string;
  language: string;
}

export interface VoiceTranscribeError {
  ok: false;
  error: string;
}

const MAX_AUDIO_BYTES = 16 * 1024 * 1024;

function findFirstExisting(candidates: Array<string | undefined | null>): string | null {
  for (const c of candidates) {
    if (!c) continue;
    const trimmed = c.trim();
    if (!trimmed) continue;
    if (fs.existsSync(trimmed)) return trimmed;
  }
  return null;
}

export function detectVoiceStatus(): VoiceStatus {
  const home = os.homedir();
  const isWin = process.platform === "win32";

  const binaryPath = findFirstExisting([
    process.env.STUDIO_WHISPER_BIN,
    isWin ? path.join(home, ".local", "bin", "whisper-cli.exe") : "/opt/homebrew/bin/whisper-cli",
    isWin ? undefined : "/usr/local/bin/whisper-cli",
    isWin ? undefined : path.join(home, ".local", "bin", "whisper-cli"),
  ]);

  const ffmpegPath = findFirstExisting([
    process.env.STUDIO_FFMPEG_BIN,
    isWin ? "C:\\ffmpeg\\bin\\ffmpeg.exe" : "/opt/homebrew/bin/ffmpeg",
    isWin ? undefined : "/usr/local/bin/ffmpeg",
  ]);

  const modelDirs = [
    path.join(home, ".local", "share", "whisper-cpp"),
    path.join(home, ".cache", "whisper"),
    "/opt/homebrew/share/whisper-cpp",
  ];
  const preferredModels = [
    "ggml-small-q5_1.bin",
    "ggml-small.bin",
    "ggml-medium-q5_0.bin",
    "ggml-large-v3-turbo-q5_0.bin",
    "ggml-base.bin",
    "ggml-tiny.bin",
  ];

  const modelCandidates: Array<string | undefined> = [process.env.STUDIO_WHISPER_MODEL];
  for (const dir of modelDirs) {
    for (const file of preferredModels) {
      modelCandidates.push(path.join(dir, file));
    }
  }
  let modelPath = findFirstExisting(modelCandidates);

  // Fallback: scan modelDirs for any ggml-*.bin
  if (!modelPath) {
    for (const dir of modelDirs) {
      if (!fs.existsSync(dir)) continue;
      try {
        const hit = fs.readdirSync(dir).find((f) => /^ggml-.*\.bin$/i.test(f));
        if (hit) {
          modelPath = path.join(dir, hit);
          break;
        }
      } catch {
        // ignore
      }
    }
  }

  if (!binaryPath) {
    return {
      available: false,
      engine: null,
      binaryPath: null,
      modelPath,
      modelName: modelPath ? path.basename(modelPath) : null,
      ffmpegPath,
      reason: "whisper-cli not installed (run: brew install whisper-cpp)",
    };
  }
  if (!modelPath) {
    return {
      available: false,
      engine: null,
      binaryPath,
      modelPath: null,
      modelName: null,
      ffmpegPath,
      reason: "No Whisper GGML model found in ~/.local/share/whisper-cpp",
    };
  }
  if (!ffmpegPath) {
    return {
      available: false,
      engine: null,
      binaryPath,
      modelPath,
      modelName: path.basename(modelPath),
      ffmpegPath: null,
      reason: "ffmpeg not found for audio normalization",
    };
  }

  return {
    available: true,
    engine: "whisper-cpp",
    binaryPath,
    modelPath,
    modelName: path.basename(modelPath),
    ffmpegPath,
  };
}

export function cleanWhisperTranscript(raw: string): string {
  return raw
    .replace(/\[BLANK_AUDIO\]/gi, " ")
    .replace(/\(blank audio\)/gi, " ")
    .replace(/\[(?:MUSIC|APPLAUSE|LAUGHTER|SILENCE|INAUDIBLE)\]/gi, " ")
    .replace(/\((?:music|applause|laughter|silence)\)/gi, " ")
    .replace(/\r?\n+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function extensionForMime(mimeType?: string): string {
  const m = String(mimeType || "").toLowerCase();
  if (m.includes("wav")) return ".wav";
  if (m.includes("ogg") || m.includes("opus")) return ".ogg";
  if (m.includes("mp4") || m.includes("m4a") || m.includes("aac")) return ".m4a";
  if (m.includes("mpeg") || m.includes("mp3")) return ".mp3";
  return ".webm";
}

export async function transcribeAudioBuffer(
  audioBuf: Buffer,
  opts: { mimeType?: string; language?: string } = {}
): Promise<VoiceTranscribeResult | VoiceTranscribeError> {
  const started = Date.now();
  if (!Buffer.isBuffer(audioBuf) || audioBuf.length < 256) {
    return { ok: false, error: "Recording is too short or empty" };
  }
  if (audioBuf.length > MAX_AUDIO_BYTES) {
    return { ok: false, error: "Audio clip exceeds 16 MB limit" };
  }

  const status = detectVoiceStatus();
  if (!status.available || !status.binaryPath || !status.modelPath || !status.ffmpegPath) {
    return { ok: false, error: status.reason || "Local Whisper transcription is not available" };
  }

  const lang =
    typeof opts.language === "string" && /^[a-z]{2,5}$/i.test(opts.language.trim())
      ? opts.language.trim().toLowerCase()
      : "auto";

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocs-voice-"));
  const inputPath = path.join(workDir, `input${extensionForMime(opts.mimeType)}`);
  const wavPath = path.join(workDir, "audio16k.wav");

  try {
    fs.writeFileSync(inputPath, audioBuf);

    // Normalize browser MediaRecorder audio -> 16kHz mono PCM WAV for whisper-cli
    await execFileAsync(
      status.ffmpegPath,
      [
        "-y",
        "-loglevel",
        "error",
        "-i",
        inputPath,
        "-ar",
        "16000",
        "-ac",
        "1",
        "-c:a",
        "pcm_s16le",
        wavPath,
      ],
      { timeout: 15_000, maxBuffer: 4 * 1024 * 1024 }
    );

    const { stdout } = await execFileAsync(
      status.binaryPath,
      [
        "-m",
        status.modelPath,
        "-f",
        wavPath,
        "-l",
        lang,
        "-nt",
        "-np",
        "-t",
        String(Math.min(8, Math.max(2, os.cpus().length))),
      ],
      { timeout: 40_000, maxBuffer: 4 * 1024 * 1024 }
    );

    const text = cleanWhisperTranscript(stdout || "");
    return {
      ok: true,
      text,
      durationMs: Date.now() - started,
      model: status.modelName || "whisper",
      language: lang,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Transcription failed";
    return { ok: false, error: msg.slice(0, 260) };
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}
