export const themes = ['dark', 'light', 'warm', 'warm-dark'] as const;
export type Theme = (typeof themes)[number];
export const reducedMotionModes = ['system', 'reduce', 'full'] as const;
export type ReducedMotion = (typeof reducedMotionModes)[number];
const key = 'party-games:settings';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

// Keeps in-session changes working when localStorage throws.
let memorySettings: Record<string, unknown> = {};

function readSettings(): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    const parsed =
      value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    return { ...parsed, ...memorySettings };
  } catch {
    return { ...memorySettings };
  }
}

function saveSetting(field: string, value: unknown): void {
  const next = { ...readSettings(), [field]: value };
  // Only unsaved fields, so other stored keys keep being read from storage.
  memorySettings = { ...memorySettings, [field]: value };
  try {
    localStorage.setItem(key, JSON.stringify(next));
    memorySettings = {};
  } catch {
    // The choice still applies for this session when storage is unavailable.
  }
}

export function loadTheme(): Theme {
  const theme = readSettings().theme;
  return themes.find((item) => item === theme) ?? 'warm-dark';
}

export function saveTheme(theme: Theme): void {
  saveSetting('theme', theme);
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  const light = theme === 'light' || theme === 'warm';
  document
    .querySelector('meta[name="color-scheme"]')
    ?.setAttribute('content', light ? 'light' : 'dark');
  const color = getComputedStyle(document.documentElement).getPropertyValue('--pg-bg').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
}

export function loadTurnAlerts(): boolean {
  const value = readSettings().turnAlerts;
  return typeof value === 'boolean' ? value : true;
}

export function saveTurnAlerts(enabled: boolean): void {
  saveSetting('turnAlerts', enabled);
}

export function loadSoundEffects(): boolean {
  const value = readSettings().soundEffects;
  return typeof value === 'boolean' ? value : true;
}

export function saveSoundEffects(enabled: boolean): void {
  saveSetting('soundEffects', enabled);
}

export function loadReducedMotion(): ReducedMotion {
  const value = readSettings().reducedMotion;
  return reducedMotionModes.find((item) => item === value) ?? 'system';
}

export function saveReducedMotion(mode: ReducedMotion): void {
  saveSetting('reducedMotion', mode);
}

function getSystemPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

export function resolveReducedMotion(mode: ReducedMotion, systemPrefersReduced: boolean): boolean {
  if (mode === 'reduce') return true;
  if (mode === 'full') return false;
  return systemPrefersReduced;
}

export function applyReducedMotion(mode: ReducedMotion): void {
  if (resolveReducedMotion(mode, getSystemPrefersReducedMotion())) {
    document.documentElement.dataset.reduceMotion = 'true';
  } else {
    delete document.documentElement.dataset.reduceMotion;
  }
}

export function installReducedMotionListener(): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const media = window.matchMedia(REDUCED_MOTION_QUERY);
  const onChange = () => {
    applyReducedMotion(loadReducedMotion());
  };
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

export function loadReadableCards(): boolean {
  const value = readSettings().readableCards;
  return typeof value === 'boolean' ? value : false;
}

export function saveReadableCards(enabled: boolean): void {
  saveSetting('readableCards', enabled);
}

export function applyReadableCards(enabled: boolean): void {
  if (enabled) {
    document.documentElement.dataset.readableCards = 'true';
  } else {
    delete document.documentElement.dataset.readableCards;
  }
}
