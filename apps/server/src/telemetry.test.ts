import type { AddressInfo } from 'node:net';
import { solve, type Challenge24View } from '@party-games/challenge24';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { io as createClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import { createNoopLogger } from './log.js';
import { createServer, type AckError, type ServerInstance } from './server.js';
import { createOtelTelemetry, initTelemetry, type ServerTelemetry } from './telemetry.js';

interface FakeTelemetry extends ServerTelemetry {
  activeRooms: () => number;
  connectedPlayersHistory: number[];
  actionDurations: { durationSeconds: number; game: string }[];
  reconnects: number;
  rejectedActions: string[];
  spans: { attributes: Record<string, string | number | boolean>; rejectedReason?: string }[];
}

function createFakeTelemetry(): FakeTelemetry {
  let roomsGetter: () => number = () => 0;
  const fake: FakeTelemetry = {
    activeRooms: () => roomsGetter(),
    connectedPlayersHistory: [],
    actionDurations: [],
    reconnects: 0,
    rejectedActions: [],
    spans: [],
    observeActiveRooms(getter) {
      roomsGetter = getter;
    },
    setConnectedPlayers(count) {
      fake.connectedPlayersHistory.push(count);
    },
    recordActionDuration(durationSeconds, game) {
      fake.actionDurations.push({ durationSeconds, game });
    },
    recordReconnect() {
      fake.reconnects += 1;
    },
    recordRejectedAction(reason) {
      fake.rejectedActions.push(reason);
    },
    withActionSpan(fn) {
      const spanRecord: FakeTelemetry['spans'][number] = { attributes: {} };
      fake.spans.push(spanRecord);
      return fn({
        setGame(game) {
          spanRecord.attributes['game.id'] = game;
        },
        setAttribute(key, value) {
          spanRecord.attributes[key] = value;
        },
        recordSuccess(version) {
          spanRecord.attributes['action.ok'] = true;
          spanRecord.attributes['room.version'] = version;
        },
        recordRejection(reason) {
          spanRecord.attributes['action.ok'] = false;
          spanRecord.attributes['action.error_code'] = reason;
          spanRecord.rejectedReason = reason;
        },
      });
    },
  };
  return fake;
}

describe('Telemetry unit tests', () => {
  it('initTelemetry returns disabled no-op when OTEL_EXPORTER_OTLP_ENDPOINT is unset', async () => {
    const prev = process.env['OTEL_EXPORTER_OTLP_ENDPOINT'];
    delete process.env['OTEL_EXPORTER_OTLP_ENDPOINT'];
    try {
      const handle = initTelemetry({ endpoint: '' });
      expect(handle.enabled).toBe(false);
      await expect(handle.shutdown()).resolves.toBeUndefined();
    } finally {
      if (prev !== undefined) {
        process.env['OTEL_EXPORTER_OTLP_ENDPOINT'] = prev;
      }
    }
  });

  it('records all metrics and spans via OpenTelemetry SDK without leaking sensitive attributes', async () => {
    const metricExporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const metricReader = new PeriodicExportingMetricReader({ exporter: metricExporter });
    const meterProvider = new MeterProvider({ readers: [metricReader] });

    const spanExporter = new InMemorySpanExporter();
    const tracerProvider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter: spanExporter })],
    });

    const telemetry = createOtelTelemetry(
      meterProvider.getMeter('test'),
      tracerProvider.getTracer('test'),
    );

    telemetry.observeActiveRooms(() => 2);
    telemetry.setConnectedPlayers(5);
    telemetry.recordReconnect();
    telemetry.recordRejectedAction('stale');
    telemetry.recordActionDuration(0.012, 'challenge24');
    telemetry.withActionSpan((span) => {
      span.setGame('challenge24');
      span.setAttribute('room.code', 'WXYZ');
      span.setAttribute('player.id', 'p1');
      span.recordSuccess(1);
    });

    await meterProvider.forceFlush();
    await tracerProvider.forceFlush();

    const exportedMetrics = metricExporter
      .getMetrics()
      .flatMap((rm) => rm.scopeMetrics)
      .flatMap((sm) => sm.metrics);
    const byName = new Map(exportedMetrics.map((m) => [m.descriptor.name, m]));

    expect(byName.get('pg_active_rooms')?.dataPoints[0]?.value).toBe(2);
    expect(byName.get('pg_connected_players')?.dataPoints[0]?.value).toBe(5);
    expect(byName.get('pg_reconnects_total')?.dataPoints[0]?.value).toBe(1);
    expect(byName.get('pg_rejected_actions_total')?.dataPoints[0]?.value).toBe(1);
    expect(byName.get('pg_rejected_actions_total')?.dataPoints[0]?.attributes).toEqual({
      reason: 'stale',
    });
    expect(byName.get('pg_action_duration_seconds')?.dataPoints[0]?.attributes).toEqual({
      game: 'challenge24',
    });

    const spans = spanExporter.getFinishedSpans();
    expect(spans).toHaveLength(1);
    expect(spans[0]?.name).toBe('game:action');
    expect(spans[0]?.attributes).toEqual({
      'game.id': 'challenge24',
      'room.code': 'WXYZ',
      'player.id': 'p1',
      'action.ok': true,
      'room.version': 1,
    });

    await Promise.all([meterProvider.shutdown(), tracerProvider.shutdown()]);
  });
});

describe('Server telemetry hooks', () => {
  const servers: ServerInstance[] = [];
  const sockets: ClientSocket[] = [];

  afterEach(async () => {
    for (const s of sockets.splice(0)) {
      if (s.connected) {
        s.disconnect();
      }
      s.close();
    }
    for (const srv of servers.splice(0)) {
      await srv.close();
    }
  });

  it('tracks active rooms, connected players, action duration, reconnects, rejections, and spans', async () => {
    const fake = createFakeTelemetry();
    const srv = await createServer({
      port: 0,
      telemetry: fake,
      logger: createNoopLogger(),
    });
    servers.push(srv);
    const addr = srv.httpServer.address() as AddressInfo;
    const url = `http://127.0.0.1:${addr.port}`;

    const connect = async (): Promise<ClientSocket> => {
      const sock = createClient(url, { transports: ['websocket'], reconnection: false });
      sockets.push(sock);
      await new Promise<void>((resolve, reject) => {
        sock.once('connect', () => resolve());
        sock.once('connect_error', (err) => reject(err));
      });
      return sock;
    };

    const emitAck = <T>(sock: ClientSocket, event: string, payload: unknown): Promise<T> =>
      new Promise<T>((resolve) => {
        sock.emit(event, payload, (res: T) => resolve(res));
      });

    expect(fake.activeRooms()).toBe(0);
    expect(fake.connectedPlayersHistory).toEqual([0]);

    const alice = await connect();
    const bob = await connect();
    const aliceViews: { version: number; view: Challenge24View }[] = [];
    alice.on('game:view', (v: { version: number; view: Challenge24View }) => aliceViews.push(v));

    const created = await emitAck<{ ok: true; code: string; seatToken: string }>(
      alice,
      'room:create',
      { gameId: 'challenge24', name: 'Alice', config: { rounds: 2 } },
    );
    expect(fake.activeRooms()).toBe(1);

    const joined = await emitAck<{ ok: true; seatToken: string }>(bob, 'room:join', {
      code: created.code,
      name: 'Bob',
    });
    expect(fake.connectedPlayersHistory.at(-1)).toBe(2);

    await emitAck(alice, 'room:start', {});
    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (aliceViews.length >= 1) {
          clearInterval(check);
          resolve();
        }
      }, 10);
    });

    const view0 = aliceViews[aliceViews.length - 1]!;
    const expr = solve(view0.view.hand);
    expect(expr).not.toBeNull();

    await emitAck(alice, 'game:action', {
      action: { type: 'answer', expression: expr },
      expectedVersion: view0.version,
    });
    const staleAck = await emitAck<AckError>(bob, 'game:action', {
      action: { type: 'answer', expression: expr },
      expectedVersion: 0,
    });
    expect(staleAck.error.code).toBe('stale');

    expect(fake.actionDurations).toHaveLength(2);
    expect(
      fake.actionDurations.every((d) => d.game === 'challenge24' && d.durationSeconds >= 0),
    ).toBe(true);
    expect(fake.rejectedActions).toEqual(['stale']);
    expect(fake.spans).toHaveLength(2);
    expect(fake.spans[0]?.attributes['action.ok']).toBe(true);
    expect(fake.spans[1]?.rejectedReason).toBe('stale');

    bob.disconnect();
    await new Promise<void>((resolve) => {
      const check = setInterval(() => {
        if (fake.connectedPlayersHistory.at(-1) === 1) {
          clearInterval(check);
          resolve();
        }
      }, 10);
    });

    const bobNew = await connect();
    await emitAck(bobNew, 'room:reconnect', { seatToken: joined.seatToken });
    expect(fake.reconnects).toBe(1);
    expect(fake.connectedPlayersHistory.at(-1)).toBe(2);
  });
});
