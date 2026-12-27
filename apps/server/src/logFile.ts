import { appendFileSync, renameSync, statSync } from 'node:fs';
import type { Logger } from './log.js';

const DEFAULT_MAX_SIZE = 10 * 1024 * 1024;

/** Writes redacted log lines to a bounded file and its single rotated backup. */
export function createLogFile(path: string, maxSize = DEFAULT_MAX_SIZE): (line: string) => void {
  let warned = false;
  return (line) => {
    try {
      const entry = `${line}\n`;
      const bytes = Buffer.byteLength(entry);
      // A single oversized entry cannot fit without breaking the storage bound.
      if (bytes > maxSize) return;
      let size = 0;
      try {
        size = statSync(path).size;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
      if (size + bytes > maxSize) renameSync(path, `${path}.1`);
      appendFileSync(path, entry);
    } catch {
      if (!warned) {
        warned = true;
        try {
          process.stderr.write(
            'Unable to write server log file; continuing without this log entry.\n',
          );
        } catch {
          // Logging failures must never stop the server.
        }
      }
    }
  };
}

/** Records a crash. Anything can be thrown, `null` included, so this must not throw itself. */
export function logUncaught(logger: Logger, err: unknown): void {
  logger.error('server.uncaught_exception', {
    err,
    stack: err instanceof Error ? err.stack : undefined,
  });
}
