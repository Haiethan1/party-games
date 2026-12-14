import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { createPgliteExecutor } from '../ledger/pgliteExecutor.js';
import { migrate } from '../ledger/migrations.js';
import {
  AuthError,
  AuthService,
  INVITE_MAX_USES,
  INVITE_TTL_MS,
  SESSION_TTL_MS,
} from './authService.js';

const PASSWORD = 'correct horse';

async function setup(now = () => Date.now()) {
  const db = createPgliteExecutor(new PGlite());
  await migrate(db);
  return { db, auth: new AuthService(db, now) };
}

const codeOf = async (p: Promise<unknown>): Promise<string> =>
  await p.then(
    () => 'no-error',
    (e: unknown) => (e instanceof AuthError ? e.code : 'other'),
  );

describe('AuthService', () => {
  it('redeems an invite into a member whose session token authenticates', async () => {
    const { auth, db } = await setup();
    const { groupId, invite } = await auth.createGroup('Friends');
    const { token, member } = await auth.redeem(invite, '  Alice ', PASSWORD);
    expect(member).toMatchObject({ name: 'Alice', groupId, groupName: 'Friends' });
    expect(await auth.authenticate(token)).toEqual(member);
    expect(await auth.authenticate(token + 'x')).toBeNull();
    expect(await auth.authenticate(undefined)).toBeNull();
    // Only hashes are stored: neither the session token nor the invite appear in the database.
    const dump = JSON.stringify([
      (await db.query('SELECT * FROM members')).rows,
      (await db.query('SELECT * FROM invites')).rows,
    ]);
    expect(dump).not.toContain(token);
    expect(dump).not.toContain(invite);
  });

  it('rejects unknown, exhausted and expired invites', async () => {
    let t = 1_000_000;
    const { auth } = await setup(() => t);
    const { invite } = await auth.createGroup('G');
    expect(await codeOf(auth.redeem('nope', 'A', PASSWORD))).toBe('invalid-invite');
    for (let i = 0; i < INVITE_MAX_USES; i++) await auth.redeem(invite, `P${i}`, PASSWORD);
    expect(await codeOf(auth.redeem(invite, 'Extra', PASSWORD))).toBe('invalid-invite');
    const { invite: second } = await auth.createGroup('H');
    t += INVITE_TTL_MS + 1;
    expect(await codeOf(auth.redeem(second, 'Late', PASSWORD))).toBe('invalid-invite');
  });

  it('keeps usernames unique across groups, ignoring case, without spending the invite', async () => {
    const { auth, db } = await setup();
    const a = await auth.createGroup('A');
    const b = await auth.createGroup('B');
    await auth.redeem(a.invite, 'Alice', PASSWORD);
    expect(await codeOf(auth.redeem(a.invite, 'alice', PASSWORD))).toBe('name-taken');
    expect(await codeOf(auth.redeem(b.invite, 'ALICE', PASSWORD))).toBe('name-taken');
    const uses = await db.query<{ uses: number }>('SELECT uses FROM invites ORDER BY uses');
    expect(uses.rows.map((r) => r.uses)).toEqual([0, 1]);
  });

  it('validates usernames and passwords', async () => {
    const { auth } = await setup();
    const { invite } = await auth.createGroup('G');
    for (const name of ['', 'x'.repeat(25), 'bad\u0007name'])
      expect(await codeOf(auth.redeem(invite, name, PASSWORD))).toBe('invalid-name');
    for (const password of ['short77', 'x'.repeat(129), 'password', 'Samantha1', 12345678])
      expect(await codeOf(auth.redeem(invite, 'samantha1', password as string))).toBe(
        'weak-password',
      );
  });

  it('logs back into the same account with a new token, ending the old session', async () => {
    const { auth, db } = await setup();
    const { invite } = await auth.createGroup('G');
    const first = await auth.redeem(invite, 'Alice', PASSWORD);
    const again = await auth.login(' aLiCe ', PASSWORD);
    expect(again.member).toEqual(first.member);
    expect(await auth.authenticate(again.token)).toEqual(first.member);
    expect(await auth.authenticate(first.token)).toBeNull();
    expect(await codeOf(auth.login('Alice', 'wrong horse'))).toBe('invalid-login');
    expect(await codeOf(auth.login('Nobody', PASSWORD))).toBe('invalid-login');
    const rows = (await db.query<{ password_hash: string }>('SELECT password_hash FROM members'))
      .rows;
    expect(rows[0]?.password_hash).toMatch(/^scrypt\$131072\$8\$1\$/);
    expect(JSON.stringify(rows)).not.toContain(PASSWORD);
  });

  it('salts every hash', async () => {
    const { auth, db } = await setup();
    const { invite } = await auth.createGroup('G');
    await auth.redeem(invite, 'A', PASSWORD);
    await auth.redeem(invite, 'B', PASSWORD);
    const rows = await db.query<{ password_hash: string }>('SELECT password_hash FROM members');
    expect(new Set(rows.rows.map((r) => r.password_hash)).size).toBe(2);
  });

  it('changes a password only with the current one', async () => {
    const { auth } = await setup();
    const { invite } = await auth.createGroup('G');
    const { member, token } = await auth.redeem(invite, 'A', PASSWORD);
    expect(await codeOf(auth.changePassword(member.id, 'wrong horse', 'battery staple'))).toBe(
      'invalid-login',
    );
    expect(await codeOf(auth.changePassword(member.id, PASSWORD, 'short'))).toBe('weak-password');
    await auth.changePassword(member.id, PASSWORD, 'battery staple');
    expect(await auth.authenticate(token)).not.toBeNull();
    expect(await codeOf(auth.login('A', PASSWORD))).toBe('invalid-login');
    expect((await auth.login('A', 'battery staple')).member.id).toBe(member.id);
  });

  it('resets a forgotten password to a temporary one and ends the session', async () => {
    const { auth } = await setup();
    const { invite } = await auth.createGroup('G');
    const { token } = await auth.redeem(invite, 'Alice', PASSWORD);
    expect(await auth.resetPassword('Nobody')).toBeNull();
    const temporary = await auth.resetPassword('alice');
    expect(await auth.authenticate(token)).toBeNull();
    expect(await codeOf(auth.login('Alice', PASSWORD))).toBe('invalid-login');
    expect(await auth.login('Alice', temporary!)).toBeTruthy();
  });

  it('expires a session after 90 idle days and renews it on use', async () => {
    let t = 1_000_000;
    const { auth } = await setup(() => t);
    const { invite } = await auth.createGroup('G');
    const { token } = await auth.redeem(invite, 'A', PASSWORD);
    t += SESSION_TTL_MS - 1;
    expect(await auth.authenticate(token)).not.toBeNull();
    t += SESSION_TTL_MS - 1;
    expect(await auth.authenticate(token)).not.toBeNull();
    t += SESSION_TTL_MS + 1;
    expect(await auth.authenticate(token)).toBeNull();
  });

  it('logout ends only that member session', async () => {
    const { auth } = await setup();
    const { invite } = await auth.createGroup('G');
    const a = await auth.redeem(invite, 'A', PASSWORD);
    const b = await auth.redeem(invite, 'B', PASSWORD);
    await auth.logout(a.member.id);
    expect(await auth.authenticate(a.token)).toBeNull();
    expect(await auth.authenticate(b.token)).not.toBeNull();
  });

  it('serializes concurrent redemptions of a nearly-used invite', async () => {
    const { auth, db } = await setup();
    const { invite } = await auth.createGroup('G');
    const results = await Promise.allSettled(
      Array.from({ length: INVITE_MAX_USES + 5 }, (_, i) => auth.redeem(invite, `P${i}`, PASSWORD)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(INVITE_MAX_USES);
    const members = await db.query('SELECT 1 FROM members');
    expect(members.rows).toHaveLength(INVITE_MAX_USES);
  });
});
