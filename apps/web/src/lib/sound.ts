import type { Cue } from '../games/types.js';
import { loadSoundEffects, loadTurnAlerts } from './settings.js';

const KEY = 'party-games-muted';
let context: AudioContext | null = null;
let fallbackMuted = false;
export function getMuted(): boolean {
  try {
    return localStorage.getItem(KEY) === 'true';
  } catch {
    return fallbackMuted;
  }
}
export function setMuted(muted: boolean): void {
  fallbackMuted = muted;
  try {
    localStorage.setItem(KEY, String(muted));
  } catch {
    /* Storage may be unavailable. */
  }
}
function unlock(): void {
  if (typeof AudioContext === 'undefined') return;
  try {
    context ??= new AudioContext();
    if (context.state !== 'running') void context.resume().catch(() => {});
  } catch {
    /* Audio is optional. */
  }
}
if (typeof window !== 'undefined') {
  for (const event of ['pointerup', 'click', 'keydown']) window.addEventListener(event, unlock);
}
const notes: Record<Cue, number[]> = {
  deal: [440, 550, 660],
  play: [440, 330],
  pass: [260, 180],
  chop: [220, 90],
  win: [523, 659, 784, 1047],
  turn: [660, 880],
};
export function playCues(cues: Cue[]): void {
  if (getMuted() || !context || context.state !== 'running') return;
  const turnAlerts = loadTurnAlerts();
  const soundEffects = loadSoundEffects();
  const audible = cues.filter((cue) => (cue === 'turn' ? turnAlerts : soundEffects));
  if (!audible.length) return;
  const audio = context;
  try {
    audible.forEach((cue, cueIndex) => {
      const start = audio.currentTime + cueIndex * 0.35;
      notes[cue].forEach((frequency, index) => {
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        const at = start + index * 0.075;
        oscillator.type = cue === 'chop' ? 'sawtooth' : 'sine';
        oscillator.frequency.setValueAtTime(frequency, at);
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.15, at + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.14);
        oscillator.connect(gain);
        gain.connect(audio.destination);
        oscillator.start(at);
        oscillator.stop(at + 0.15);
      });
    });
  } catch {
    /* Audio can disappear when the device suspends. */
  }
}
