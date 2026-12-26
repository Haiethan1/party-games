const KEY = 'party-games-thirteen-beginner-hints';
let fallback = false;

export function getBeginnerHints(): boolean {
  try {
    return localStorage.getItem(KEY) === 'true';
  } catch {
    return fallback;
  }
}

export function setBeginnerHints(enabled: boolean): void {
  fallback = enabled;
  try {
    localStorage.setItem(KEY, String(enabled));
  } catch {
    /* Storage may be unavailable. */
  }
}
