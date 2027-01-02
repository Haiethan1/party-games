/** Owner-only, read-only snapshot of the running server, on its own port that nothing proxies. */
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer as createHttpServer, type Server } from 'node:http';
import type { LogEntry, Logger } from './log.js';
import type { ServerInstance } from './server.js';

const MIN_PASSWORD_LENGTH = 16;
const DEFAULT_PORT = 3002;
/** Warnings that mean the server is in trouble. Others can be set off by any player. */
const OPERATIONAL_WARNINGS = new Set([
  'gamelog.restore_failed',
  'game.bot.error',
  'game.timeout.error',
]);

export interface Problem {
  ts: string;
  level: string;
  msg: string;
  event?: string;
  reason?: string;
}

export interface RecentProblems {
  /** Takes one redacted logger line. */
  add(line: string): void;
  /** Newest first. */
  list(): Problem[];
}

/**
 * Keeps an allowlist of fields: error text, stacks and room codes can all give away hidden cards
 * or a way into a room, and key-based redaction does not catch free text.
 */
export function createRecentProblems(max = 50): RecentProblems {
  const problems: Problem[] = [];
  const codeLike = (value: unknown): value is string =>
    typeof value === 'string' && /^[\w:.-]{1,40}$/.test(value);
  return {
    add(line) {
      const { ts, level, msg, event, reason } = JSON.parse(line) as LogEntry;
      if (level !== 'error' && !(level === 'warn' && OPERATIONAL_WARNINGS.has(msg))) return;
      problems.unshift({
        ts,
        level,
        msg,
        ...(codeLike(event) ? { event } : {}),
        ...(codeLike(reason) ? { reason } : {}),
      });
      if (problems.length > max) problems.pop();
    },
    list: () => [...problems],
  };
}

export interface OpsDeps {
  server: ServerInstance;
  problems: RecentProblems;
  storage: string;
  logger: Logger;
}

const escapeHtml = (value: unknown): string =>
  String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const table = (caption: string, head: string[], rows: unknown[][]): string =>
  `<table><caption>${caption}</caption>${
    head.length ? `<tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr>` : ''
  }${rows
    .map(
      ([label, ...cells]) =>
        `<tr><th scope="row">${escapeHtml(label)}</th>${cells
          .map((cell) => `<td>${escapeHtml(cell)}</td>`)
          .join('')}</tr>`,
    )
    .join('')}</table>`;

function renderPage({ server, problems, storage }: OpsDeps): string {
  const games = Object.entries(server.manager.roomCounts());
  const recent = problems.list();
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Game server</title>
<style>body{font:16px system-ui;margin:1rem;max-width:40rem;color-scheme:light dark}
table{border-collapse:collapse;width:100%;margin-bottom:1.5rem}
caption{text-align:left;font-weight:700}
th,td{text-align:left;padding:.25rem .5rem .25rem 0;border-bottom:1px solid #8886;overflow-wrap:anywhere}</style>
<h1>Game server</h1><p>Snapshot at ${new Date().toISOString()}. Reload to refresh.</p>
${table(
  'Health',
  [],
  [
    ['Uptime (minutes)', Math.floor(process.uptime() / 60)],
    ['Memory (MB)', Math.round(process.memoryUsage.rss() / 1e6)],
    ['Storage', storage],
    ['Connected players', server.manager.connectedPlayerCount],
    ['Spectators', server.spectatorCount()],
  ],
)}
${table(
  'Rooms',
  ['Game', 'In progress', 'Waiting'],
  games.map(([id, c]) => [id, c.playing, c.waiting]),
)}
${table(
  'Recent problems',
  ['Time (UTC)', 'Level', 'What', 'Detail'],
  recent.map((p) => [p.ts, p.level, p.msg, [p.event, p.reason].filter(Boolean).join(' ')]),
)}
${recent.length ? '' : '<p>None since the server started.</p>'}</html>`;
}

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

function authorized(header: string | undefined, password: string): boolean {
  const encoded = header?.match(/^Basic (.+)$/i)?.[1];
  if (!encoded) return false;
  const pair = Buffer.from(encoded, 'base64').toString('utf8');
  // Any username; the password is everything after the first colon.
  const colon = pair.indexOf(':');
  return colon >= 0 && timingSafeEqual(digest(pair.slice(colon + 1)), digest(password));
}

/** Starts the view when `OPS_PASSWORD` is set. It never stops the game server from running. */
export async function startOps(env: NodeJS.ProcessEnv, deps: OpsDeps): Promise<Server | undefined> {
  const password = env['OPS_PASSWORD'];
  if (!password) return undefined;
  if (password.length < MIN_PASSWORD_LENGTH) {
    deps.logger.error('ops.disabled', { reason: 'password-too-short' });
    return undefined;
  }
  const server = createHttpServer((req, res) => {
    const send = (status: number, body: string, headers: Record<string, string> = {}) => {
      res.writeHead(status, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
        'X-Content-Type-Options': 'nosniff',
        ...headers,
      });
      res.end(body);
    };
    try {
      if (!authorized(req.headers.authorization, password)) {
        send(401, 'Unauthorized', { 'WWW-Authenticate': 'Basic realm="operator"' });
      } else if (req.method !== 'GET') {
        send(405, 'Method Not Allowed', { Allow: 'GET' });
      } else if (req.url !== '/') {
        send(404, 'Not Found');
      } else {
        send(200, renderPage(deps), { 'Content-Type': 'text/html; charset=utf-8' });
      }
    } catch (err) {
      deps.logger.error('ops.request_failed', { error: String(err) });
      send(500, 'Internal Server Error');
    }
  });
  const port = Number(env['OPS_PORT']?.trim() || DEFAULT_PORT);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      // Loopback unless told otherwise; in Docker the compose file limits who can reach it.
      server.listen(port, env['OPS_HOST']?.trim() || '127.0.0.1', () => {
        server.off('error', reject);
        server.on('error', (err) => deps.logger.error('ops.server_error', { error: String(err) }));
        resolve();
      });
    });
  } catch (err) {
    deps.logger.error('ops.disabled', { reason: 'listen-failed', error: String(err) });
    return undefined;
  }
  deps.logger.info('ops.listening', { port });
  return server;
}
