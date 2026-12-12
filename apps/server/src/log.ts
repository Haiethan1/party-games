export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  ts: string;
  level: LogLevel;
  msg: string;
  [key: string]: unknown;
}

export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
}

export interface LoggerOptions {
  level?: LogLevel | undefined;
  write?: ((line: string) => void) | undefined;
  now?: (() => Date) | undefined;
}

const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const EXACT_SENSITIVE_KEYS = new Set([
  'seed',
  'seattoken',
  'seat_token',
  'token',
  'hand',
  'hands',
  'state',
  'view',
  'action',
  'actions',
  'payload',
  'payloads',
  'secret',
  'secrets',
  'password',
  'authorization',
]);

const SENSITIVE_KEY_PATTERN = /token|secret|password|seed|payload/i;

function isSensitiveKey(key: string): boolean {
  return EXACT_SENSITIVE_KEYS.has(key.toLowerCase()) || SENSITIVE_KEY_PATTERN.test(key);
}

function redactValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, seen));
  }

  if (value instanceof Error) {
    const out: Record<string, unknown> = {
      name: value.name,
      message: value.message,
    };
    for (const [k, v] of Object.entries(value)) {
      if (!isSensitiveKey(k)) {
        out[k] = redactValue(v, seen);
      }
    }
    return out;
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value)) {
    if (isSensitiveKey(key) || val === undefined) {
      continue;
    }
    out[key] = redactValue(val, seen);
  }
  return out;
}

/** Recursively strips sensitive game-state, credential, and action-payload keys from log data. */
export function redactLogData<T>(value: T): unknown {
  return redactValue(value, new WeakSet<object>());
}

/** Creates a minimal structured JSON logger that redacts sensitive fields before serializing. */
export function createLogger(opts: LoggerOptions = {}): Logger {
  const minLevel = opts.level ?? 'info';
  const minPriority = LOG_LEVEL_PRIORITY[minLevel];
  const write = opts.write ?? ((line: string) => process.stdout.write(`${line}\n`));
  const now = opts.now ?? (() => new Date());

  const emit = (level: LogLevel, msg: string, fields?: Record<string, unknown>): void => {
    if (LOG_LEVEL_PRIORITY[level] < minPriority) {
      return;
    }
    const safeFields =
      fields !== undefined ? (redactLogData(fields) as Record<string, unknown>) : {};
    const entry: LogEntry = {
      ...safeFields,
      ts: now().toISOString(),
      level,
      msg,
    };
    write(JSON.stringify(entry));
  };

  return {
    debug: (msg, fields) => emit('debug', msg, fields),
    info: (msg, fields) => emit('info', msg, fields),
    warn: (msg, fields) => emit('warn', msg, fields),
    error: (msg, fields) => emit('error', msg, fields),
  };
}

/** Returns a no-op logger for tests or silenced runs. */
export function createNoopLogger(): Logger {
  const noop = (): void => {};
  return { debug: noop, info: noop, warn: noop, error: noop };
}
