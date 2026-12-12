import {
  context,
  metrics,
  SeverityNumber,
  SpanStatusCode,
  trace,
  type Meter,
  type Tracer,
} from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchLogRecordProcessor, LoggerProvider } from '@opentelemetry/sdk-logs';
import { MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { BatchSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';
import type { LogEntry, LogLevel } from './log.js';

const INSTRUMENTATION_NAME = 'party-games-server';
const ACTION_DURATION_BUCKETS = [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

const SEVERITY: Record<LogLevel, SeverityNumber> = {
  debug: SeverityNumber.DEBUG,
  info: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
};

export interface ActionSpanHandle {
  setGame(game: string): void;
  setAttribute(key: string, value: string | number | boolean): void;
  recordSuccess(version: number): void;
  recordRejection(reason: string): void;
}

export interface ServerTelemetry {
  observeActiveRooms(getter: () => number): void;
  setConnectedPlayers(count: number): void;
  recordActionDuration(durationSeconds: number, game: string): void;
  recordReconnect(): void;
  recordRejectedAction(reason: string): void;
  withActionSpan<T>(fn: (span: ActionSpanHandle) => T): T;
}

export interface TelemetryHandle {
  enabled: boolean;
  telemetry: ServerTelemetry;
  /** Ships one already-redacted logger line over OTLP. No-op when disabled. */
  exportLog(line: string): void;
  shutdown(): Promise<void>;
}

export interface InitTelemetryOptions {
  endpoint?: string | undefined;
  serviceName?: string | undefined;
  exportIntervalMillis?: number | undefined;
}

const NOOP_SPAN_HANDLE: ActionSpanHandle = {
  setGame() {},
  setAttribute() {},
  recordSuccess() {},
  recordRejection() {},
};

/** Returns a zero-overhead telemetry implementation when OTel is disabled. */
export function createNoopTelemetry(): ServerTelemetry {
  return {
    observeActiveRooms() {},
    setConnectedPlayers() {},
    recordActionDuration() {},
    recordReconnect() {},
    recordRejectedAction() {},
    withActionSpan(fn) {
      return fn(NOOP_SPAN_HANDLE);
    },
  };
}

/** Creates an OpenTelemetry-backed ServerTelemetry instance from the given Meter and Tracer. */
export function createOtelTelemetry(
  meter: Meter = metrics.getMeter(INSTRUMENTATION_NAME),
  tracer: Tracer = trace.getTracer(INSTRUMENTATION_NAME),
): ServerTelemetry {
  let activeRoomsGetter: (() => number) | undefined;

  const activeRoomsGauge = meter.createObservableGauge('pg_active_rooms', {
    description: 'Number of active game rooms on the server',
  });
  activeRoomsGauge.addCallback((result) => {
    if (activeRoomsGetter) {
      result.observe(activeRoomsGetter());
    }
  });

  const connectedPlayersGauge = meter.createGauge('pg_connected_players', {
    description: 'Number of currently connected players in rooms',
  });

  const actionDurationHistogram = meter.createHistogram('pg_action_duration_seconds', {
    description: 'Duration of game:action handling in seconds',
    unit: 's',
    advice: {
      explicitBucketBoundaries: ACTION_DURATION_BUCKETS,
    },
  });

  const reconnectsCounter = meter.createCounter('pg_reconnects_total', {
    description: 'Total successful player room reconnects',
  });

  const rejectedActionsCounter = meter.createCounter('pg_rejected_actions_total', {
    description: 'Total rejected game actions by reason',
  });

  return {
    observeActiveRooms(getter) {
      activeRoomsGetter = getter;
    },
    setConnectedPlayers(count) {
      connectedPlayersGauge.record(count);
    },
    recordActionDuration(durationSeconds, game) {
      actionDurationHistogram.record(durationSeconds, { game });
    },
    recordReconnect() {
      reconnectsCounter.add(1);
    },
    recordRejectedAction(reason) {
      rejectedActionsCounter.add(1, { reason });
    },
    withActionSpan(fn) {
      return tracer.startActiveSpan('game:action', (span) => {
        const handle: ActionSpanHandle = {
          setGame(game) {
            span.setAttribute('game.id', game);
          },
          setAttribute(key, value) {
            span.setAttribute(key, value);
          },
          recordSuccess(version) {
            span.setAttribute('action.ok', true);
            span.setAttribute('room.version', version);
            span.setStatus({ code: SpanStatusCode.OK });
          },
          recordRejection(reason) {
            span.setAttribute('action.ok', false);
            span.setAttribute('action.error_code', reason);
            span.setStatus({ code: SpanStatusCode.ERROR, message: reason });
          },
        };
        try {
          const result = fn(handle);
          return result;
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Unexpected error';
          span.setStatus({ code: SpanStatusCode.ERROR, message });
          throw err;
        } finally {
          span.end();
        }
      });
    },
  };
}

/**
 * Initializes OpenTelemetry OTLP HTTP tracing and metrics when OTEL_EXPORTER_OTLP_ENDPOINT is set.
 * Returns a no-op handle when unset so local runs and tests are unaffected.
 */
export function initTelemetry(opts: InitTelemetryOptions = {}): TelemetryHandle {
  const rawEndpoint = opts.endpoint ?? process.env['OTEL_EXPORTER_OTLP_ENDPOINT'];
  const endpoint = rawEndpoint?.trim();
  if (!endpoint) {
    return {
      enabled: false,
      telemetry: createNoopTelemetry(),
      exportLog() {},
      shutdown: async () => {},
    };
  }

  const normalizedEndpoint = endpoint.replace(/\/+$/, '');
  const resource = resourceFromAttributes({
    [ATTR_SERVICE_NAME]: opts.serviceName ?? 'party-games-server',
  });

  const contextManager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(contextManager);

  const traceExporter = new OTLPTraceExporter({
    url: `${normalizedEndpoint}/v1/traces`,
  });
  const tracerProvider = new TracerProvider({
    resource,
    spanProcessors: [new BatchSpanProcessor({ exporter: traceExporter })],
  });
  trace.setGlobalTracerProvider(tracerProvider);

  const metricExporter = new OTLPMetricExporter({
    url: `${normalizedEndpoint}/v1/metrics`,
  });
  const metricReader = new PeriodicExportingMetricReader({
    exporter: metricExporter,
    ...(opts.exportIntervalMillis !== undefined
      ? { exportIntervalMillis: opts.exportIntervalMillis }
      : {}),
  });
  const meterProvider = new MeterProvider({
    resource,
    readers: [metricReader],
  });
  metrics.setGlobalMeterProvider(meterProvider);

  const loggerProvider = new LoggerProvider({
    resource,
    processors: [
      new BatchLogRecordProcessor({
        exporter: new OTLPLogExporter({ url: `${normalizedEndpoint}/v1/logs` }),
      }),
    ],
  });
  const otelLogger = loggerProvider.getLogger(INSTRUMENTATION_NAME);

  const telemetry = createOtelTelemetry(
    meterProvider.getMeter(INSTRUMENTATION_NAME),
    tracerProvider.getTracer(INSTRUMENTATION_NAME),
  );

  return {
    enabled: true,
    telemetry,
    exportLog(line) {
      const { level } = JSON.parse(line) as LogEntry;
      otelLogger.emit({
        severityNumber: SEVERITY[level],
        severityText: level.toUpperCase(),
        body: line,
      });
    },
    shutdown: async () => {
      await Promise.all([
        tracerProvider.shutdown(),
        meterProvider.shutdown(),
        loggerProvider.shutdown(),
      ]);
      context.disable();
    },
  };
}
