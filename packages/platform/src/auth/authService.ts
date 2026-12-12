import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { SqlExecutor } from '../ledger/types.js';

export type AuthErrorCode = 'invalid-invite' | 'name-taken' | 'invalid-name';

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

/**
 * Invite-link accounts. Tokens are random 256-bit values; only their SHA-256 is stored,
 * so a database leak does not yield usable sessions or invites.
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
  async redeem(invite: string, rawName: string): Promise<{ token: string; member: Member }> {
    const name = normalizeMemberName(rawName);
    if (typeof invite !== 'string' || invite.length === 0 || invite.length > 128) {
      throw new AuthError('invalid-invite', 'Invite is invalid or expired');
    }
    const token = newToken();
    const id = `m_${randomUUID()}`;
    return await this.db.transaction(async (tx) => {
      const spent = await tx.query<{ group_id: string }>(
        `UPDATE invites SET uses = uses + 1
         WHERE token_hash = $1 AND expires_at > $2 AND uses < max_uses
         RETURNING group_id`,
        [hashToken(invite), new Date(this.now())],
      );
      const groupId = spent.rows[0]?.group_id;
      if (groupId === undefined)
        throw new AuthError('invalid-invite', 'Invite is invalid or expired');
      try {
        await tx.query(
          'INSERT INTO members (id, group_id, display_name, session_hash, session_expires_at) VALUES ($1, $2, $3, $4, $5)',
          [id, groupId, name, hashToken(token), new Date(this.now() + SESSION_TTL_MS)],
        );
      } catch (err) {
        if ((err as { code?: string }).code === '23505') {
          throw new AuthError('name-taken', 'That name is already taken in this group');
        }
        throw err;
      }
      const g = await tx.query<{ name: string }>('SELECT name FROM groups WHERE id = $1', [
        groupId,
      ]);
      return { token, member: { id, name, groupId, groupName: g.rows[0]?.name ?? '' } };
    });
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
