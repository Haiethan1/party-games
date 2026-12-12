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
  'name-taken': 409,
  'invalid-name': 400,
};

/** Handles /api/auth/*; returns false when the path is not an auth route. */
export async function handleAuthRoute(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  auth: AuthService,
  allowIp: () => boolean,
  dropSockets: (memberId: string) => void,
): Promise<boolean> {
  if (req.method === 'POST' && pathname === '/api/auth/redeem') {
    if (!allowIp()) {
      sendJson(res, 429, { error: { code: 'rate-limited', message: 'Too many attempts' } });
      return true;
    }
    const body = await readJsonBody(req);
    if (body === null || typeof body['invite'] !== 'string' || typeof body['name'] !== 'string') {
      sendJson(res, 400, {
        error: { code: 'invalid-payload', message: 'invite and name required' },
      });
      return true;
    }
    try {
      sendJson(res, 200, await auth.redeem(body['invite'], body['name']));
    } catch (err) {
      if (!(err instanceof AuthError)) throw err;
      sendJson(res, AUTH_STATUS[err.code], { error: { code: err.code, message: err.message } });
    }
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
