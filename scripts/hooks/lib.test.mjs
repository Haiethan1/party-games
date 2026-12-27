import { describe, expect, it } from 'vitest';
import {
  agyEditedRepo,
  buildBlockOutput,
  buildPnpmSpawnSpec,
  editedFilePath,
  guardVerdict,
  lastAssistantText,
  needsOwner,
  shouldRunStop,
  shouldVerify,
  shouldVerifyPaths,
} from './lib.mjs';

describe('shouldVerifyPaths', () => {
  it('returns false for empty or exempt-only path lists', () => {
    expect(shouldVerifyPaths('')).toBe(false);
    expect(shouldVerifyPaths([])).toBe(false);
    expect(shouldVerifyPaths('README.md\ndocs/PLAN.md\n.github/ISSUE_TEMPLATE/task.md\n')).toBe(
      false,
    );
  });

  it('returns true when any non-exempt path appears in a name list', () => {
    expect(shouldVerifyPaths('README.md\npackages/verify/src/analyze.ts\n')).toBe(true);
    expect(shouldVerifyPaths(['docs/VERIFICATION.md', 'a.ts'])).toBe(true);
  });
});

describe('shouldVerify', () => {
  it('returns false when working tree is clean', () => {
    expect(shouldVerify('')).toBe(false);
    expect(shouldVerify('   \n')).toBe(false);
  });

  it('returns false when only markdown, docs, and issue templates changed', () => {
    const porcelain = [
      ' M README.md',
      ' M AGENTS.md',
      '?? docs/NOTES.md',
      ' M docs/VERIFICATION.md',
      'A  .github/ISSUE_TEMPLATE/bug.yml',
    ].join('\n');

    expect(shouldVerify(porcelain)).toBe(false);
  });

  it('returns true when any code or config file changed', () => {
    const porcelain = [' M README.md', ' M packages/verify/src/analyze.ts'].join('\n');
    expect(shouldVerify(porcelain)).toBe(true);
  });

  it('returns true for untracked source files', () => {
    expect(shouldVerify('?? packages/core/index.ts\n')).toBe(true);
  });

  it('checks renamed paths properly', () => {
    expect(shouldVerify('R  docs/old.md -> docs/new.md\n')).toBe(false);
    expect(shouldVerify('R  docs/old.md -> src/new.ts\n')).toBe(true);
  });
});

describe('lastAssistantText', () => {
  it('returns empty string for empty or invalid input', () => {
    expect(lastAssistantText('')).toBe('');
    expect(lastAssistantText('not json\n{"role":"user","content":"hi"}\n')).toBe('');
  });

  it('extracts text from top-level role=assistant string content', () => {
    const jsonl = [
      JSON.stringify({ role: 'user', content: 'hello' }),
      JSON.stringify({ role: 'assistant', content: 'first reply' }),
      JSON.stringify({ role: 'assistant', content: 'NEEDS-OWNER: API key' }),
    ].join('\n');

    expect(lastAssistantText(jsonl)).toBe('NEEDS-OWNER: API key');
  });

  it('extracts and joins text blocks from nested message.content arrays', () => {
    const jsonl = [
      JSON.stringify({
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Checking status.' },
            { type: 'tool_use', id: '1', name: 'Read', input: {} },
            { type: 'text', text: 'NEEDS-OWNER: missing secret' },
          ],
        },
      }),
      JSON.stringify({ type: 'user', message: { role: 'user', content: 'ok' } }),
    ].join('\n');

    expect(lastAssistantText(jsonl)).toBe('Checking status.\nNEEDS-OWNER: missing secret');
  });

  it('keeps scanning backwards when the last assistant record has no text blocks', () => {
    const jsonl = [
      JSON.stringify({
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'Previous text\nNEEDS-OWNER: token' }],
        },
      }),
      JSON.stringify({
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'hmm' },
            { type: 'tool_use', id: '2', name: 'Bash', input: {} },
          ],
        },
      }),
    ].join('\n');

    expect(lastAssistantText(jsonl)).toBe('Previous text\nNEEDS-OWNER: token');
  });
});

describe('needsOwner', () => {
  it('returns true only when the last non-empty line starts with NEEDS-OWNER:', () => {
    expect(needsOwner('Blocked.\nNEEDS-OWNER: API key\n\n')).toBe(true);
    expect(needsOwner('  NEEDS-OWNER: run pnpm install')).toBe(true);
  });

  it('returns false for incidental mentions or when another line follows', () => {
    expect(needsOwner('')).toBe(false);
    expect(needsOwner('Do not include NEEDS-OWNER: unless blocked.')).toBe(false);
    expect(needsOwner('NEEDS-OWNER: something\nFixed it myself.')).toBe(false);
  });
});

describe('buildPnpmSpawnSpec', () => {
  it('uses cmd.exe /d /s /c pnpm on win32 and pnpm elsewhere', () => {
    expect(buildPnpmSpawnSpec(['-s', 'verify:fast'], 'win32')).toEqual({
      command: 'cmd.exe',
      args: ['/d', '/s', '/c', 'pnpm', '-s', 'verify:fast'],
    });
    expect(buildPnpmSpawnSpec(['-s', 'verify:fast'], 'linux')).toEqual({
      command: 'pnpm',
      args: ['-s', 'verify:fast'],
    });
  });
});

describe('buildBlockOutput', () => {
  it('prefixes reason and keeps only the last 60 lines', () => {
    const lines = Array.from({ length: 80 }, (_, idx) => `line-${idx + 1}`);
    const result = buildBlockOutput(lines.join('\n'));

    expect(result.decision).toBe('block');
    expect(result.reason).toContain(
      'verify:fast failed. Fix it, do not weaken tests. If you are blocked on the owner, end your message with NEEDS-OWNER: <what you need>.',
    );
    expect(result.reason).not.toContain('line-20\n');
    expect(result.reason).toContain('line-21');
    expect(result.reason).toContain('line-80');
  });

  it('handles empty output cleanly', () => {
    const result = buildBlockOutput('');
    expect(result).toEqual({
      decision: 'block',
      reason:
        'verify:fast failed. Fix it, do not weaken tests. If you are blocked on the owner, end your message with NEEDS-OWNER: <what you need>.',
    });
  });
});

describe('Antigravity input', () => {
  const stop = { hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL', executionNum: 0 };

  it('reads the edited path from either agent', () => {
    expect(editedFilePath({ tool_input: { file_path: 'a.ts' } })).toBe('a.ts');
    expect(
      editedFilePath({ hookEventName: 'PostToolUse', toolCall: { args: { Path: 'b.ts' } } }),
    ).toBe('b.ts');
  });

  it('reads the last reply from an Antigravity transcript', () => {
    const jsonl = [
      JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', content: 'NEEDS-OWNER: x' }),
      JSON.stringify({ source: 'MODEL', type: 'GENERIC', content: 'tool output' }),
    ].join('\n');
    expect(lastAssistantText(jsonl)).toBe('NEEDS-OWNER: x');
  });

  it('verifies only a normal finish, a limited number of times', () => {
    expect(shouldRunStop({})).toBe(true);
    expect(shouldRunStop(stop)).toBe(true);
    expect(shouldRunStop({ ...stop, terminationReason: 'USER_CANCELED' })).toBe(false);
    expect(shouldRunStop({ ...stop, executionNum: 8 })).toBe(false);
  });

  it('counts only file edits inside the repo', () => {
    const call = (name, path) => JSON.stringify({ tool_calls: [{ name, args: { Path: path } }] });
    const edited = (line) => agyEditedRepo(line, 'C:\\repo');
    expect(edited(call('edit_file', 'C:\\repo\\a.ts'))).toBe(true);
    expect(edited(call('write_file', 'C:/Repo/b.ts'))).toBe(true);
    expect(edited(call('write_file', 'C:\\Users\\x\\.gemini\\plan.md'))).toBe(false);
    expect(edited(call('read_file', 'C:\\repo\\a.ts'))).toBe(false);
  });
});

describe('guardVerdict', () => {
  const findings = { status: 1, stdout: 'Found 1 potential test-weakening change(s):\n- x' };

  it('passes a clean run', () => {
    expect(guardVerdict({ status: 0, stdout: 'No test-weakening findings.' }, '')).toBeUndefined();
  });

  it('blocks unexplained findings, including an empty reason', () => {
    expect(guardVerdict(findings, 'done').action).toBe('block');
    expect(guardVerdict(findings, 'TEST-CHANGES:  ').action).toBe('block');
  });

  it('only warns once explained or waiting on the owner', () => {
    const explained = 'Done.\nTEST-CHANGES: the rule was removed\nMore.';
    expect(guardVerdict(findings, explained).action).toBe('warn');
    expect(guardVerdict(findings, 'NEEDS-OWNER: confirm the removal').action).toBe('warn');
  });

  it('reports a guard that could not run instead of blocking', () => {
    expect(guardVerdict({ status: 2, stderr: 'no origin/develop' }, '').action).toBe('error');
    expect(guardVerdict({ status: 1, stdout: '', stderr: 'tsx not found' }, '').action).toBe(
      'error',
    );
  });
});
