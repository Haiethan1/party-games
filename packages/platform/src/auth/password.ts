import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

// OWASP's scrypt floor: N=2^17, r=8, p=1, which needs 128 MiB per hash.
const N = 2 ** 17;
const R = 8;
const P = 1;
const KEY_BYTES = 32;

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

// shortcut: a few of the most common passwords, swap in a breached-password list if strangers can register
const COMMON = new Set(
  `password password1 password123 passw0rd 12345678 123456789 1234567890 11111111 00000000
  qwertyui qwerty123 qwertyuiop 1q2w3e4r iloveyou sunshine princess football baseball
  abc12345 abcd1234 letmein1 welcome1 trustno1 superman starwars whatever partygames`.split(/\s+/),
);

const derive = (password: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(
      password.normalize('NFC'),
      salt,
      KEY_BYTES,
      { ...options, maxmem: 256 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    );
  });

/** Length and blocklist only: composition rules push people to predictable passwords. */
export function isAcceptablePassword(password: unknown, name: string): password is string {
  if (typeof password !== 'string') return false;
  const lower = password.toLowerCase();
  return (
    password.length >= MIN_PASSWORD_LENGTH &&
    password.length <= MAX_PASSWORD_LENGTH &&
    lower !== name.toLowerCase() &&
    !COMMON.has(lower)
  );
}

/** A self-describing `scrypt$N$r$p$salt$hash`, so the cost can be raised later. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, { N, r: R, p: P });
  return ['scrypt', N, R, P, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, n, r, p, salt = '', hash = ''] = stored.split('$');
  const expected = Buffer.from(hash, 'base64url');
  const actual = await derive(password, Buffer.from(salt, 'base64url'), {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
