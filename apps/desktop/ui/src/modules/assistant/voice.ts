import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import { tr } from "../../i18n";

/** Запись — до минуты: столько принимает распознавание за один раз. */
const MAX_SECONDS = 60;
/** Речь уходит на сервер звуком 16 кГц, моно, 16 бит. */
const RATE = 16_000;

/** WAV из отсчётов −1…1. */
export function wav(samples: Float32Array): Blob {
  const v = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, "data");
  v.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Blob([v.buffer as ArrayBuffer], { type: "audio/wav" });
}

/** Запись микрофона (на Mac — mp4, на Windows — webm) в WAV для сервера. */
async function toWav(record: Blob): Promise<Blob> {
  const ctx = new AudioContext();
  try {
    const sound = await ctx.decodeAudioData(await record.arrayBuffer());
    const length = Math.max(1, Math.min(MAX_SECONDS * RATE, Math.ceil(sound.duration * RATE)));
    const off = new OfflineAudioContext(1, length, RATE);
    const src = off.createBufferSource();
    src.buffer = sound;
    src.connect(off.destination);
    src.start();
    return wav((await off.startRendering()).getChannelData(0));
  } finally {
    void ctx.close();
  }
}

/** Голосовой ввод: первое нажатие — запись, второе — текст в поле; отправляет сотрудник сам, проверив текст. */
export function useVoice(session: string, onText: (text: string) => void, onError: (text: string) => void) {
  const [state, setState] = useState<"idle" | "recording" | "working">("idle");
  const [seconds, setSeconds] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const keep = useRef(false);
  const live = useRef(true);
  const out = useRef({ onText, onError });
  out.current = { onText, onError };

  const stop = useCallback((send: boolean) => {
    keep.current = send;
    if (rec.current?.state === "recording") rec.current.stop();
  }, []);

  // Ушли с экрана — микрофон выключается.
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      stop(false);
    };
  }, [stop]);

  useEffect(() => {
    if (state !== "recording") return;
    const started = Date.now();
    setSeconds(0);
    const t = window.setInterval(() => {
      const s = Math.floor((Date.now() - started) / 1000);
      setSeconds(s);
      if (s >= MAX_SECONDS) stop(true);
    }, 250);
    return () => window.clearInterval(t);
  }, [state, stop]);

  const start = async () => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, noiseSuppression: true } });
    } catch {
      out.current.onError(tr("assistant.no_microphone"));
      return;
    }
    const off = () => stream.getTracks().forEach((t) => t.stop());
    if (!live.current) return off();
    const r = new MediaRecorder(stream);
    const parts: Blob[] = [];
    r.ondataavailable = (e) => parts.push(e.data);
    r.onstop = () => {
      off();
      rec.current = null;
      if (!live.current) return;
      if (!keep.current) return setState("idle");
      setState("working");
      void toWav(new Blob(parts, { type: r.mimeType }))
        .then((w) => api.speechText(session, w))
        .then((t) => live.current && (t.text.trim() ? out.current.onText(t.text.trim()) : out.current.onError(tr("assistant.voice_empty"))))
        .catch((e: unknown) => live.current && out.current.onError(e instanceof Error && e.message ? e.message : tr("assistant.voice_failed")))
        .finally(() => live.current && setState("idle"));
    };
    rec.current = r;
    r.start();
    setState("recording");
  };

  return { state, seconds, onToggle: () => (state === "recording" ? stop(true) : void start()), onCancel: () => stop(false) };
}
