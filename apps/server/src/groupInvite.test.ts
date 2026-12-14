import type { AddressInfo } from 'node:net';
import { AuthService } from '@party-games/platform';
import { PGlite } from '@electric-sql/pglite';
import { io as createClient } from 'socket.io-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { migrate } from '../../../packages/platform/src/ledger/migrations.js';
import { createPgliteExecutor } from '../../../packages/platform/src/ledger/pgliteExecutor.js';
import { inviteToGroup } from './groupInvite.js';
import { createServer } from './server.js';

afterEach(() => vi.unstubAllEnvs());

describe('inviteToGroup', () => {
  it('invites into the existing group of that name, so its leaderboard survives a new address', async () => {
    const db = createPgliteExecutor(new PGlite());
    await migrate(db);
    const first = await inviteToGroup(db, 'Friends');
    const again = await inviteToGroup(db, ' Friends ');
    expect(again.groupId).toBe(first.groupId);
    expect(again.invite).not.toBe(first.invite);
    const joined = await new AuthService(db).redeem(again.invite, 'Sam', 'correct horse');
    expect(joined.member.groupId).toBe(first.groupId);
    expect((await inviteToGroup(db, 'Others')).groupId).not.toBe(first.groupId);
  });
});

describe('a random tunnel address', () => {
  it('connects without being listed in ALLOWED_ORIGINS', async () => {
    vi.stubEnv('ALLOWED_ORIGINS', 'http://localhost:8080');
    const srv = await createServer({ port: 0 });
    const socket = createClient(
      `http://127.0.0.1:${(srv.httpServer.address() as AddressInfo).port}`,
      { reconnection: false, extraHeaders: { Origin: 'https://random.trycloudflare.com' } },
    );
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve());
        socket.once('connect_error', reject);
      });
    } finally {
      socket.close();
      await srv.close();
    }
  });
});
