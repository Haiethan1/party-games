import type { IncomingMessage, ServerResponse } from 'node:http';
import { AuthError, type AuthService, type Member } from '@party-games/platform';

const MAX_BODY_BYTES = 4 * 1024;

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk as Buffer);
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function bearerToken(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  return typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : undefined;
}

export async function memberFromRequest(
  auth: AuthService,
  req: IncomingMessage,
): Promise<Member | null> {
  return await auth.authenticate(bearerToken(req));
}

const AUTH_STATUS: Record<AuthError['code'], number> = {
  'invalid-invite': 401,
  'invalid-login': 401,
  'invalid-name': 400,
  'weak-password': 400,
  'name-taken': 409,
};

/** Runs an auth call, answering AuthErrors with their status. */
async function reply(res: ServerResponse, call: () => Promise<unknown>): Promise<void> {
  try {
    sendJson(res, 200, await call());
  } catch (err) {
    if (!(err instanceof AuthError)) throw err;
    sendJson(res, AUTH_STATUS[err.code], { error: { code: err.code, message: err.message } });
  }
}

const tooMany = (res: ServerResponse): void => {
  sendJson(res, 429, { error: { code: 'rate-limited', message: 'Too many attempts' } });
};

/** Handles /api/auth/*; returns false when the path is not an auth route. */
export async function handleAuthRoute(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  auth: AuthService,
  allowIp: () => boolean,
  dropSockets: (memberId: string) => void,
  /** Disconnects a member's other devices, leaving their seats in place. */
  kickSockets: (memberId: string) => void,
  /** Per-account limit on password guesses, whatever address they come from. */
  allowName: (name: string) => boolean,
): Promise<boolean> {
  if (req.method === 'POST' && pathname === '/api/auth/redeem') {
    if (!allowIp()) {
      tooMany(res);
      return true;
    }
    const body = await readJsonBody(req);
    const { invite, name, password } = body ?? {};
    if (typeof invite !== 'string' || typeof name !== 'string' || typeof password !== 'string') {
      sendJson(res, 400, {
        error: { code: 'invalid-payload', message: 'invite, name and password required' },
      });
      return true;
    }
    await reply(res, () => auth.redeem(invite, name, password));
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/auth/login') {
    if (!allowIp()) {
      tooMany(res);
      return true;
    }
    const body = await readJsonBody(req);
    const { name, password } = body ?? {};
    if (typeof name !== 'string' || typeof password !== 'string') {
      sendJson(res, 400, {
        error: { code: 'invalid-payload', message: 'name and password required' },
      });
      return true;
    }
    if (!allowName(name)) tooMany(res);
    else {
      await reply(res, async () => {
        const session = await auth.login(name, password);
        kickSockets(session.member.id);
        return session;
      });
    }
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/auth/password') {
    if (!allowIp()) {
      tooMany(res);
      return true;
    }
    const member = await memberFromRequest(auth, req);
    if (!member) {
      sendJson(res, 401, { error: { code: 'unauthorized', message: 'Not logged in' } });
      return true;
    }
    const body = await readJsonBody(req);
    const { current, next } = body ?? {};
    if (typeof current !== 'string' || typeof next !== 'string') {
      sendJson(res, 400, {
        error: { code: 'invalid-payload', message: 'current and next required' },
      });
      return true;
    }
    if (!allowName(member.name)) {
      tooMany(res);
      return true;
    }
    await reply(res, async () => {
      await auth.changePassword(member.id, current, next);
      return { ok: true };
    });
    return true;
  }
  if (req.method === 'GET' && pathname === '/api/auth/me') {
    const member = await memberFromRequest(auth, req);
    if (member) sendJson(res, 200, { member });
    else sendJson(res, 401, { error: { code: 'unauthorized', message: 'Not logged in' } });
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/auth/logout') {
    const member = await memberFromRequest(auth, req);
    if (!member) {
      sendJson(res, 401, { error: { code: 'unauthorized', message: 'Not logged in' } });
    } else {
      await auth.logout(member.id);
      dropSockets(member.id);
      sendJson(res, 200, { ok: true });
    }
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/auth/invites') {
    const member = await memberFromRequest(auth, req);
    if (!member) {
      sendJson(res, 401, { error: { code: 'unauthorized', message: 'Not logged in' } });
    } else if (!allowIp()) {
      sendJson(res, 429, { error: { code: 'rate-limited', message: 'Too many requests' } });
    } else {
      sendJson(res, 200, { invite: await auth.createInvite(member.groupId, member.id) });
    }
    return true;
  }
  return false;
}
