import { createServer as createHttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger } from './log.js';
import { initTelemetry } from './telemetry.js';

describe('OTLP log export', () => {
  const requests: { url: string; body: string }[] = [];
  const collector = createHttpServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      requests.push({ url: req.url ?? '', body });
      res.end('{}');
    });
  });

  afterEach(() => void collector.close());

  it('sends the redacted log line to the collector', async () => {
    await new Promise<void>((resolve) => collector.listen(0, '127.0.0.1', resolve));
    const { port } = collector.address() as AddressInfo;
    const otel = initTelemetry({ endpoint: `http://127.0.0.1:${port}` });
    const logger = createLogger({ write: (line) => otel.exportLog(line) });

    logger.warn('room.error', { code: 'ABCD', seatToken: 'do-not-ship' });
    await otel.shutdown();

    const logs = requests.filter((r) => r.url === '/v1/logs').map((r) => r.body);
    expect(logs.join('')).toContain('room.error');
    expect(logs.join('')).toContain('"severityText":"WARN"');
    expect(logs.join('')).not.toContain('do-not-ship');
  });
});
