import { useCallback, useEffect, useRef, useState } from "react";
import { getStudioApi } from "../lib/api";
import type { VoiceStatus } from "../lib/types";

export type VoiceRecorderState = "idle" | "recording" | "transcribing";

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === "string" ? reader.result : "";
      const comma = res.indexOf(",");
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error("Failed to encode audio"));
    reader.readAsDataURL(blob);
  });
}

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c)) return c;
  }
  return "";
}

export function useVoiceRecorder(opts: {
  onTranscript: (text: string) => void;
  onNotice?: (msg: string) => void;
}) {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [state, setState] = useState<VoiceRecorderState>("idle");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [level, setLevel] = useState(0);

  const onTranscriptRef = useRef(opts.onTranscript);
  onTranscriptRef.current = opts.onTranscript;
  const onNoticeRef = useRef(opts.onNotice);
  onNoticeRef.current = opts.onNotice;

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const cancelledRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    let alive = true;
    void getStudioApi("local")
      .getVoiceStatus()
      .then((s) => {
        if (alive) setStatus(s);
      })
      .catch(() => {
        if (alive) {
          setStatus({
            available: false,
            engine: null,
            modelName: null,
            reason: "Voice endpoint unavailable",
          });
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  const cleanupMedia = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
    recorderRef.current = null;
    setLevel(0);
    setElapsedSec(0);
  }, []);

  useEffect(() => cleanupMedia, [cleanupMedia]);

  const start = useCallback(async () => {
    if (state !== "idle") return;
    if (status && !status.available) {
      onNoticeRef.current?.(status.reason || "Local Whisper is not installed");
      return;
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      onNoticeRef.current?.("Microphone API is unavailable in this browser");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;
      chunksRef.current = [];
      cancelledRef.current = false;

      const mimeType = pickRecorderMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const wasCancelled = cancelledRef.current;
        const mime = recorder.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: mime });
        chunksRef.current = [];
        cleanupMedia();

        if (wasCancelled || blob.size < 300) {
          setState("idle");
          return;
        }

        setState("transcribing");
        try {
          const audioBase64 = await blobToBase64(blob);
          const res = await getStudioApi("local").transcribeVoice({
            audioBase64,
            mimeType: mime,
            language: "auto",
          });
          if (!res.ok) {
            onNoticeRef.current?.(res.error || "Voice transcription failed");
          } else if (res.text && res.text.trim()) {
            onTranscriptRef.current(res.text.trim());
          } else {
            onNoticeRef.current?.("No speech detected");
          }
        } catch (err) {
          onNoticeRef.current?.(
            err instanceof Error ? err.message : "Voice transcription failed"
          );
        } finally {
          setState("idle");
        }
      };

      // Live volume meter
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            analyser.getByteTimeDomainData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i++) {
              const v = (data[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / data.length);
            setLevel(Math.min(1, rms * 4.5));
            rafRef.current = requestAnimationFrame(tick);
          };
          rafRef.current = requestAnimationFrame(tick);
        }
      } catch {
        // level meter is optional
      }

      const startedAt = Date.now();
      setElapsedSec(0);
      timerRef.current = window.setInterval(() => {
        setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
      }, 250);

      recorder.start(250);
      setState("recording");
    } catch (err) {
      cleanupMedia();
      setState("idle");
      onNoticeRef.current?.(
        err instanceof Error ? `Microphone error: ${err.message}` : "Microphone permission denied"
      );
    }
  }, [state, status, cleanupMedia]);

  const stop = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      cancelledRef.current = false;
      rec.stop();
    }
  }, []);

  const cancel = useCallback(() => {
    const rec = recorderRef.current;
    cancelledRef.current = true;
    if (rec && rec.state !== "inactive") {
      rec.stop();
    } else {
      cleanupMedia();
      setState("idle");
    }
  }, [cleanupMedia]);

  const toggle = useCallback(() => {
    if (state === "recording") stop();
    else if (state === "idle") void start();
  }, [state, start, stop]);

  return {
    status,
    state,
    elapsedSec,
    level,
    start,
    stop,
    cancel,
    toggle,
  };
}
