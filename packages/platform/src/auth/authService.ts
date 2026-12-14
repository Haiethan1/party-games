import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { SqlExecutor } from '../ledger/types.js';
import {
  MAX_PASSWORD_LENGTH,
  hashPassword,
  isAcceptablePassword,
  verifyPassword,
} from './password.js';

export type AuthErrorCode =
  'invalid-invite' | 'invalid-name' | 'name-taken' | 'weak-password' | 'invalid-login';

export class AuthError extends Error {
  constructor(
    readonly code: AuthErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

export interface Member {
  id: string;
  name: string;
  groupId: string;
  groupName: string;
}

export const MAX_MEMBER_NAME_LENGTH = 24;
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const INVITE_MAX_USES = 10;
export const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');
const newToken = (): string => randomBytes(32).toString('base64url');
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** Accepts printable names of 1-24 chars; no control characters. */
export function normalizeMemberName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (name.length < 1 || name.length > MAX_MEMBER_NAME_LENGTH || CONTROL_CHARS.test(name)) {
    throw new AuthError(
      'invalid-name',
      `Name must be 1-${MAX_MEMBER_NAME_LENGTH} printable characters`,
    );
  }
  return name;
}

const weakPassword = (): AuthError =>
  new AuthError(
    'weak-password',
    'Password must be 8-128 characters, not your name or a very common one',
  );
const invalidLogin = (): AuthError => new AuthError('invalid-login', 'Wrong username or password');
const nameTaken = (): AuthError => new AuthError('name-taken', 'That username is taken');

/** Hashed against when no account matches, so a missing name takes as long as a wrong password. */
let decoyHash: Promise<string> | undefined;

/**
 * Invite-link accounts with a password. Tokens are random 256-bit values; only their SHA-256 is stored,
 * so a database leak does not yield usable sessions or invites. Passwords are salted scrypt hashes.
 */
export class AuthService {
  constructor(
    private readonly db: SqlExecutor,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Bootstrap: makes a group and its first invite (used by the create-group CLI). */
  async createGroup(name: string): Promise<{ groupId: string; invite: string }> {
    const trimmed = name.trim();
    if (trimmed.length === 0) throw new AuthError('invalid-name', 'Group name is required');
    const groupId = `g_${randomUUID()}`;
    await this.db.query('INSERT INTO groups (id, name) VALUES ($1, $2)', [groupId, trimmed]);
    return { groupId, invite: await this.createInvite(groupId, null) };
  }

  async createInvite(groupId: string, createdBy: string | null): Promise<string> {
    const token = newToken();
    await this.db.query(
      'INSERT INTO invites (token_hash, group_id, created_by, expires_at, max_uses) VALUES ($1, $2, $3, $4, $5)',
      [hashToken(token), groupId, createdBy, new Date(this.now() + INVITE_TTL_MS), INVITE_MAX_USES],
    );
    return token;
  }

  /** Spends one invite use and creates the member; both succeed or neither does. */
  async redeem(
    invite: string,
    rawName: string,
    password: string,
  ): Promise<{ token: string; member: Member }> {
    const name = normalizeMemberName(rawName);
    if (!isAcceptablePassword(password, name)) throw weakPassword();
    if (typeof invite !== 'string' || invite.length === 0 || invite.length > 128) {
      throw new AuthError('invalid-invite', 'Invite is invalid or expired');
    }
    const token = newToken();
    const id = `m_${randomUUID()}`;
    // Check the invite before the costly hash; the transaction below is what spends it.
    const usable = await this.db.query(
      'SELECT 1 FROM invites WHERE token_hash = $1 AND expires_at > $2 AND uses < max_uses',
      [hashToken(invite), new Date(this.now())],
    );
    if (usable.rows.length === 0) {
      throw new AuthError('invalid-invite', 'Invite is invalid or expired');
    }
    const passwordHash = await hashPassword(password);
    const insert = this.db.transaction(async (tx) => {
      const spent = await tx.query<{ group_id: string }>(
        `UPDATE invites SET uses = uses + 1
         WHERE token_hash = $1 AND expires_at > $2 AND uses < max_uses
         RETURNING group_id`,
        [hashToken(invite), new Date(this.now())],
      );
      const groupId = spent.rows[0]?.group_id;
      if (groupId === undefined)
        throw new AuthError('invalid-invite', 'Invite is invalid or expired');
      const taken = await tx.query(
        'SELECT 1 FROM members WHERE lower(display_name) = lower($1) AND password_hash IS NOT NULL',
        [name],
      );
      if (taken.rows.length > 0) throw nameTaken();
      await tx.query(
        'INSERT INTO members (id, group_id, display_name, session_hash, session_expires_at, password_hash) VALUES ($1, $2, $3, $4, $5, $6)',
        [id, groupId, name, hashToken(token), new Date(this.now() + SESSION_TTL_MS), passwordHash],
      );
      const g = await tx.query<{ name: string }>('SELECT name FROM groups WHERE id = $1', [
        groupId,
      ]);
      return { token, member: { id, name, groupId, groupName: g.rows[0]?.name ?? '' } };
    });
    try {
      return await insert;
    } catch (err) {
      // Two sign-ups racing for a name: the unique index catches the loser.
      if ((err as { code?: unknown }).code === '23505') throw nameTaken();
      throw err;
    }
  }

  /**
   * Starts a new session for an existing account.
   * shortcut: one session per member, so this logs out other devices; add a sessions table if that annoys.
   */
  async login(rawName: unknown, password: unknown): Promise<{ token: string; member: Member }> {
    if (typeof rawName !== 'string' || typeof password !== 'string') throw invalidLogin();
    if (password.length > MAX_PASSWORD_LENGTH) throw invalidLogin();
    const found = await this.db.query<{
      id: string;
      display_name: string;
      group_id: string;
      gname: string;
      password_hash: string;
    }>(
      `SELECT m.id, m.display_name, m.group_id, g.name AS gname, m.password_hash
       FROM members m JOIN groups g ON g.id = m.group_id
       WHERE lower(m.display_name) = lower($1) AND m.password_hash IS NOT NULL`,
      [rawName.trim()],
    );
    const row = found.rows[0];
    decoyHash ??= hashPassword(newToken());
    const ok = await verifyPassword(password, row?.password_hash ?? (await decoyHash));
    if (!row || !ok) throw invalidLogin();
    const token = newToken();
    await this.db.query(
      'UPDATE members SET session_hash = $2, session_expires_at = $3 WHERE id = $1',
      [row.id, hashToken(token), new Date(this.now() + SESSION_TTL_MS)],
    );
    return {
      token,
      member: { id: row.id, name: row.display_name, groupId: row.group_id, groupName: row.gname },
    };
  }

  /** Replaces the password of a logged-in member who knows the current one. */
  async changePassword(memberId: string, current: unknown, next: unknown): Promise<void> {
    const found = await this.db.query<{ display_name: string; password_hash: string | null }>(
      'SELECT display_name, password_hash FROM members WHERE id = $1',
      [memberId],
    );
    const row = found.rows[0];
    if (
      !row?.password_hash ||
      typeof current !== 'string' ||
      current.length > MAX_PASSWORD_LENGTH ||
      !(await verifyPassword(current, row.password_hash))
    ) {
      throw invalidLogin();
    }
    if (!isAcceptablePassword(next, row.display_name)) throw weakPassword();
    await this.db.query('UPDATE members SET password_hash = $2 WHERE id = $1', [
      memberId,
      await hashPassword(next),
    ]);
  }

  /** Admin reset from the server shell: a random temporary password, and the session ends. */
  async resetPassword(name: string): Promise<string | null> {
    const password = randomBytes(12).toString('base64url');
    const res = await this.db.query(
      `UPDATE members SET password_hash = $2, session_expires_at = $3
       WHERE lower(display_name) = lower($1) AND password_hash IS NOT NULL RETURNING id`,
      [name.trim(), await hashPassword(password), new Date(0)],
    );
    return res.rows.length > 0 ? password : null;
  }

  /** Resolves a live session and renews its idle expiry. */
  async authenticate(token: unknown): Promise<Member | null> {
    if (typeof token !== 'string' || token.length === 0 || token.length > 128) return null;
    const res = await this.db.query<{
      id: string;
      display_name: string;
      group_id: string;
      gname: string;
    }>(
      `UPDATE members m SET session_expires_at = $3 FROM groups g
       WHERE g.id = m.group_id AND m.session_hash = $1 AND m.session_expires_at > $2
       RETURNING m.id, m.display_name, m.group_id, g.name AS gname`,
      [hashToken(token), new Date(this.now()), new Date(this.now() + SESSION_TTL_MS)],
    );
    const row = res.rows[0];
    return row
      ? { id: row.id, name: row.display_name, groupId: row.group_id, groupName: row.gname }
      : null;
  }

  /** Ends the member's session for good; the member row stays for the ledger. */
  async logout(memberId: string): Promise<void> {
    await this.db.query('UPDATE members SET session_expires_at = $2 WHERE id = $1', [
      memberId,
      new Date(0),
    ]);
  }

  /** Display names by member id, for leaderboard rendering. */
  async namesFor(groupId: string): Promise<Map<string, string>> {
    const res = await this.db.query<{ id: string; display_name: string }>(
      'SELECT id, display_name FROM members WHERE group_id = $1',
      [groupId],
    );
    return new Map(res.rows.map((r) => [r.id, r.display_name]));
  }
}
