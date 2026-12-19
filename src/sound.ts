/**
 * Tiny Web Audio chimes for job events. No files, no dependencies.
 * Browsers only allow audio after a user gesture, so call unlockAudio() from a
 * click handler (Plot, Frame box, Trace, Continue) before playback is needed.
 */
let ctx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!ctx) ctx = new Ctor();
    return ctx;
  } catch {
    return null;
  }
}

export function unlockAudio(): void {
  const c = getCtx();
  if (c && c.state === 'suspended') void c.resume().catch(() => undefined);
}

function note(
  c: AudioContext,
  freq: number,
  startSec: number,
  durSec: number,
  peak = 0.085,
  type: OscillatorType = 'sine',
): void {
  try {
    const t0 = c.currentTime + startSec;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + durSec);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + durSec + 0.03);
  } catch {
    /* audio is best-effort */
  }
}

/** Soft two-note descending chime: plotting paused (between pieces / Pause row). */
export function playPauseChime(): void {
  const c = getCtx();
  if (!c) return;
  if (c.state === 'suspended') void c.resume().catch(() => undefined);
  note(c, 659.25, 0, 0.34, 0.085); // E5
  note(c, 493.88, 0.17, 0.5, 0.08); // B4
}

/** Bright three-note rising chime: job finished. */
export function playDoneChime(): void {
  const c = getCtx();
  if (!c) return;
  if (c.state === 'suspended') void c.resume().catch(() => undefined);
  note(c, 523.25, 0, 0.28, 0.08); // C5
  note(c, 659.25, 0.14, 0.28, 0.085); // E5
  note(c, 783.99, 0.28, 0.6, 0.09); // G5
  note(c, 1046.5, 0.28, 0.6, 0.035); // C6 shimmer
}
