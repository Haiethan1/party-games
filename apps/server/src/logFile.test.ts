import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from './log.js';
import { createLogFile, logUncaught } from './logFile.js';

const directories: string[] = [];
function logPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'server-log-'));
  directories.push(dir);
  return join(dir, 'server.log');
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('createLogFile', () => {
  it('appends across sink recreation and rotates based on the existing size', () => {
    const path = logPath();
    createLogFile(path, 12)('first');
    const write = createLogFile(path, 12);
    write('next');
    expect(readFileSync(path, 'utf8')).toBe('first\nnext\n');
    write('last');
    expect(readFileSync(`${path}.1`, 'utf8')).toBe('first\nnext\n');
    expect(readFileSync(path, 'utf8')).toBe('last\n');
  });

  it('bounds both files through repeated rotations and oversized lines', () => {
    const path = logPath();
    const write = createLogFile(path, 10);
    for (let i = 0; i < 20; i++) write('abc');
    write('x'.repeat(100));
    expect(statSync(path).size + statSync(`${path}.1`).size).toBeLessThanOrEqual(20);
  });

  it('never throws for an unwritable path and warns only once', () => {
    const path = join(logPath(), 'missing', 'server.log');
    const warn = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    expect(() => {
      const write = createLogFile(path, 10);
      write('first');
      write('second');
    }).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('logUncaught', () => {
  it('records an Error with its stack and survives a thrown null or undefined', () => {
    const lines: string[] = [];
    const logger = createLogger({ write: (line) => lines.push(line) });
    logUncaught(logger, new Error('boom'));
    logUncaught(logger, null);
    logUncaught(logger, undefined);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('"stack":"Error: boom');
  });
});
