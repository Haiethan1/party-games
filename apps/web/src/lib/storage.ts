export interface StoredSeat {
  seatToken: string;
  code: string;
  name: string;
}

const SEAT_STORAGE_KEY = 'party-games:seat';
const CLIENT_ID_STORAGE_KEY = 'party-games:client-id';
// shortcut: cap stored seats at the 5 newest instead of adding eviction or TTL plumbing
const MAX_STORED_SEATS = 5;

function generateClientId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Return this browser's persistent random id, creating and saving one on first use. */
export function getClientId(): string {
  try {
    const existing = window.localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (existing && existing.length > 0 && existing.length <= 64) {
      return existing;
    }
  } catch {
    // Ignore storage errors and fall back to a fresh id.
  }
  const id = generateClientId();
  try {
    window.localStorage.setItem(CLIENT_ID_STORAGE_KEY, id);
  } catch {
    // Ignore storage quota or private-mode errors.
  }
  return id;
}

function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

function isValidSeat(value: unknown): value is StoredSeat {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const seat = value as StoredSeat;
  return (
    typeof seat.seatToken === 'string' &&
    typeof seat.code === 'string' &&
    typeof seat.name === 'string' &&
    seat.seatToken.length > 0 &&
    seat.code.length > 0
  );
}

/** Read all valid saved seats ordered newest first, honouring legacy single-seat storage. */
export function loadSeats(): StoredSeat[] {
  try {
    const raw = window.localStorage.getItem(SEAT_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(isValidSeat);
    }
    return isValidSeat(parsed) ? [parsed] : [];
  } catch {
    return [];
  }
}

/** Read saved { seatToken, code, name } for a room code from localStorage if valid. */
export function loadSeat(code: string): StoredSeat | null {
  const target = normalizeCode(code);
  if (!target) {
    return null;
  }
  return loadSeats().find((seat) => normalizeCode(seat.code) === target) ?? null;
}

/** Persist { seatToken, code, name } for its room and mark it newest. */
export function saveSeat(seat: StoredSeat): void {
  // A new seat replaces watching, or the room page would re-watch and drop the seat.
  setWatching(seat.code, false);
  try {
    const target = normalizeCode(seat.code);
    const rest = loadSeats().filter((existing) => normalizeCode(existing.code) !== target);
    const next = [seat, ...rest].slice(0, MAX_STORED_SEATS);
    window.localStorage.setItem(SEAT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

/** Clear stored seat credentials for one room when a token becomes invalid or user leaves. */
export function clearSeat(code: string): void {
  try {
    const target = normalizeCode(code);
    if (!target) {
      return;
    }
    const next = loadSeats().filter((seat) => normalizeCode(seat.code) !== target);
    if (next.length === 0) {
      window.localStorage.removeItem(SEAT_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SEAT_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage errors.
  }
}

/** Remember a watch in this tab without storing room credentials. */
export function isWatching(code: string): boolean {
  try {
    return window.sessionStorage.getItem(`party-games:watch:${normalizeCode(code)}`) === '1';
  } catch {
    return false;
  }
}

export function getWatchName(code: string): string | null {
  try {
    return window.sessionStorage.getItem(`party-games:watch-name:${normalizeCode(code)}`);
  } catch {
    return null;
  }
}

export function setWatching(code: string, watching: boolean, name?: string): void {
  try {
    const key = `party-games:watch:${normalizeCode(code)}`;
    const nameKey = `party-games:watch-name:${normalizeCode(code)}`;
    if (watching) {
      window.sessionStorage.setItem(key, '1');
      if (name) window.sessionStorage.setItem(nameKey, name);
      else window.sessionStorage.removeItem(nameKey);
    } else {
      window.sessionStorage.removeItem(key);
      window.sessionStorage.removeItem(nameKey);
    }
  } catch {
    // Storage may be unavailable in private mode.
  }
}
