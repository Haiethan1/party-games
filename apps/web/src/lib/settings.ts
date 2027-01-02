export const themes = ['dark', 'light', 'warm', 'warm-dark'] as const;
export type Theme = (typeof themes)[number];
const key = 'party-games:settings';

function readSettings(): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function loadTheme(): Theme {
  const theme = readSettings().theme;
  return themes.find((item) => item === theme) ?? 'warm-dark';
}

export function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(key, JSON.stringify({ ...readSettings(), theme }));
  } catch {
    // The choice still applies for this session when storage is unavailable.
  }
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
