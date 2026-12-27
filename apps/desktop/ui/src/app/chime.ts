/**
 * Звук нового уведомления (ADR-0103): два коротких тона без звукового файла. Браузер и окно программы разрешают звук
 * только после первого нажатия — до него уведомление приходит молча.
 */
let audio: AudioContext | null = null;

function wake() {
  audio ??= new AudioContext();
  void audio.resume().catch(() => undefined);
}
if (typeof window !== "undefined" && "AudioContext" in window) window.addEventListener("pointerdown", wake, { once: true, capture: true });

export function chime() {
  const ctx = audio;
  if (!ctx) return;
  // iPhone останавливает звук свёрнутой программы; вернулись — включается снова.
  if (ctx.state !== "running") return wake();
  for (const [hz, at] of [
    [880, 0],
    [1175, 0.13],
  ]) {
    const tone = ctx.createOscillator();
    const volume = ctx.createGain();
    const from = ctx.currentTime + at;
    tone.frequency.value = hz;
    volume.gain.setValueAtTime(0.0001, from);
    volume.gain.exponentialRampToValueAtTime(0.12, from + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, from + 0.3);
    tone.connect(volume).connect(ctx.destination);
    tone.start(from);
    tone.stop(from + 0.32);
  }
}
