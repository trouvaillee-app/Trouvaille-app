/**
 * Lightweight procedural mechanical film camera sound synthesizer (Web Audio API).
 * Zero external audio assets; respects user soundEnabled preference.
 */

let audioCtx: AudioContext | null = null;
let enabled = true;

export function setCameraSoundEnabled(value: boolean): void {
  enabled = value;
}

export function isCameraSoundEnabled(): boolean {
  return enabled;
}

function getContext(): AudioContext | null {
  if (!enabled || typeof window === "undefined") return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  const state = audioCtx.state as string;
  if (state === "suspended" || state === "interrupted") void audioCtx.resume().catch(() => undefined);
  return audioCtx;
}

/**
 * Crisp 2-stage 35mm mechanical shutter click (opening + closing curtain).
 */
export function playShutterSound(): void {
  const ctx = getContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;

    // 1. Short filtered noise burst (mechanical curtain snap)
    const bufferSize = Math.floor(ctx.sampleRate * 0.045);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      const env = Math.exp(-i / (bufferSize * 0.18));
      data[i] = (Math.random() * 2 - 1) * env;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1650, now);
    filter.Q.setValueAtTime(1.1, now);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.28, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(now);

    // 2. Subtle warm body thump (mirror/housing resonance)
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(165, now);
    osc.frequency.exponentialRampToValueAtTime(58, now + 0.05);

    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(0.18, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);

    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  } catch {
    // Ignore audio errors on restricted devices.
  }
}

/**
 * Subtle mechanical detent tick when scrolling dial rulers.
 */
export function playDialTick(): void {
  const ctx = getContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(1920, now);
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.009);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.01);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.012);
  } catch {
    // Ignore audio errors.
  }
}

/**
 * Tactile 3-click mechanical film advance when switching rolls or completing 24 frames.
 */
export function playFilmAdvance(): void {
  const ctx = getContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    for (let step = 0; step < 3; step++) {
      const t = now + step * 0.045;
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(920 + step * 110, t);
      osc.frequency.exponentialRampToValueAtTime(340, t + 0.02);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.075, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.024);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.028);
    }
  } catch {
    // Ignore audio errors.
  }
}
