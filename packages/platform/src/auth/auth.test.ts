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
    const { token, member } = await auth.redeem(invite, '  Alice ');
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
    expect(await codeOf(auth.redeem('nope', 'A'))).toBe('invalid-invite');
    for (let i = 0; i < INVITE_MAX_USES; i++) await auth.redeem(invite, `P${i}`);
    expect(await codeOf(auth.redeem(invite, 'Extra'))).toBe('invalid-invite');
    const { invite: second } = await auth.createGroup('H');
    t += INVITE_TTL_MS + 1;
    expect(await codeOf(auth.redeem(second, 'Late'))).toBe('invalid-invite');
  });

  it('lets two members of a group share a name, as separate accounts', async () => {
    const { auth } = await setup();
    const { invite } = await auth.createGroup('G');
    const first = await auth.redeem(invite, 'Alice');
    const second = await auth.redeem(invite, 'alice');
    expect(second.member.id).not.toBe(first.member.id);
    expect((await auth.authenticate(first.token))?.id).toBe(first.member.id);
  });

  it('allows the same name in different groups and validates names', async () => {
    const { auth } = await setup();
    const a = await auth.createGroup('A');
    const b = await auth.createGroup('B');
    await auth.redeem(a.invite, 'Sam');
    await auth.redeem(b.invite, 'Sam');
    expect(await codeOf(auth.redeem(a.invite, ''))).toBe('invalid-name');
    expect(await codeOf(auth.redeem(a.invite, 'x'.repeat(25)))).toBe('invalid-name');
    expect(await codeOf(auth.redeem(a.invite, 'bad\u0007name'))).toBe('invalid-name');
  });

  it('expires a session after 90 idle days and renews it on use', async () => {
    let t = 1_000_000;
    const { auth } = await setup(() => t);
    const { invite } = await auth.createGroup('G');
    const { token } = await auth.redeem(invite, 'A');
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
    const a = await auth.redeem(invite, 'A');
    const b = await auth.redeem(invite, 'B');
    await auth.logout(a.member.id);
    expect(await auth.authenticate(a.token)).toBeNull();
    expect(await auth.authenticate(b.token)).not.toBeNull();
  });

  it('serializes concurrent redemptions of a nearly-used invite', async () => {
    const { auth, db } = await setup();
    const { invite } = await auth.createGroup('G');
    const results = await Promise.allSettled(
      Array.from({ length: INVITE_MAX_USES + 5 }, (_, i) => auth.redeem(invite, `P${i}`)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(INVITE_MAX_USES);
    const members = await db.query('SELECT 1 FROM members');
    expect(members.rows).toHaveLength(INVITE_MAX_USES);
  });
});
