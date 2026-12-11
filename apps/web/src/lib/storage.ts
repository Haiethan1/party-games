export interface StoredSeat {
  seatToken: string;
  code: string;
  name: string;
}

const SEAT_STORAGE_KEY = 'party-games:seat';

/** Read saved { seatToken, code, name } from localStorage if valid. */
export function loadSeat(): StoredSeat | null {
  try {
    const raw = window.localStorage.getItem(SEAT_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed !== null &&
      typeof parsed === 'object' &&
      typeof (parsed as StoredSeat).seatToken === 'string' &&
      typeof (parsed as StoredSeat).code === 'string' &&
      typeof (parsed as StoredSeat).name === 'string'
    ) {
      const seat = parsed as StoredSeat;
      if (seat.seatToken.length > 0 && seat.code.length > 0) {
        return seat;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** Persist { seatToken, code, name } to localStorage for seamless reload reconnect. */
export function saveSeat(seat: StoredSeat): void {
  try {
    window.localStorage.setItem(SEAT_STORAGE_KEY, JSON.stringify(seat));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

/** Clear stored seat credentials when a token becomes invalid or user leaves. */
export function clearSeat(): void {
  try {
    window.localStorage.removeItem(SEAT_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}
