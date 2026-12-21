import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildPrompt,
  buildShortReviewerArg,
  getPromptFilePaths,
  MAX_DIFF_CHARS,
  parseVerdict,
  reviewFooter,
  runReviewer,
} from './review-pr.js';

describe('buildPrompt', () => {
  it('includes rubric, PR metadata, and untruncated diff when within limit', () => {
    const prompt = buildPrompt('Check secrets', 'PG-4: Add guard', 'Closes #4', '+const x = 1;');

    expect(prompt).toContain('Check secrets');
    expect(prompt).toContain('Title: PG-4: Add guard');
    expect(prompt).toContain('Closes #4');
    expect(prompt).toContain('+const x = 1;');
    expect(prompt).not.toContain('diff truncated');
  });

  it('truncates diffs over 120k chars with a visible marker', () => {
    const oversizedDiff = 'a'.repeat(MAX_DIFF_CHARS + 500);
    const prompt = buildPrompt('Rubric', 'Title', 'Body', oversizedDiff);

    expect(prompt).toContain('[... diff truncated at 120000 chars ...]');
    expect(prompt).not.toContain('a'.repeat(MAX_DIFF_CHARS + 1));
  });
});

describe('parseVerdict', () => {
  it('parses ok variants', () => {
    expect(parseVerdict('No findings.\nVERDICT: ok')).toBe('ok');
    expect(parseVerdict('No findings.\nVERDICT: OK\n')).toBe('ok');
    expect(parseVerdict('**VERDICT: ok**')).toBe('ok');
    expect(parseVerdict('`VERDICT: ok`.')).toBe('ok');
  });

  it('parses changes needed variants', () => {
    expect(parseVerdict('major | a.ts:1 | bug | fix\nVERDICT: changes needed')).toBe('changes');
    expect(parseVerdict('VERDICT: CHANGES NEEDED')).toBe('changes');
    expect(parseVerdict('VERDICT: changes')).toBe('changes');
    expect(parseVerdict('VERDICT: changes-needed')).toBe('changes');
    expect(parseVerdict('**VERDICT: changes_needed**')).toBe('changes');
  });

  it('uses the last VERDICT line when earlier text mentions a verdict', () => {
    const text = [
      'Rubric requires VERDICT: ok or VERDICT: changes needed.',
      'VERDICT: ok was considered, however:',
      'blocker | auth.ts:10 | leaks token | redact',
      'VERDICT: changes needed',
    ].join('\n');

    expect(parseVerdict(text)).toBe('changes');
  });

  it('returns unknown when verdict is missing or unrecognized', () => {
    expect(parseVerdict('')).toBe('unknown');
    expect(parseVerdict('Looks mostly fine, needs review.')).toBe('unknown');
    expect(parseVerdict('VERDICT: maybe')).toBe('unknown');
  });
});

describe('reviewFooter', () => {
  it('names the writer: REVIEWER_NAME, else Gemini via AGY_RUN, else AI', () => {
    expect(reviewFooter({ REVIEWER_NAME: 'Claude' })).toContain('Written by Claude,');
    expect(reviewFooter({ AGY_RUN: '/x/agy-run.sh' })).toContain('Written by Gemini,');
    expect(reviewFooter({})).toContain('Written by AI,');
    expect(reviewFooter({})).toContain('not read by a human');
  });
});

describe('getPromptFilePaths', () => {
  it('returns POSIX relative path and repo-rooted absolute path for the PR prompt', () => {
    const repoRoot = path.resolve('/tmp/party-games');
    const paths = getPromptFilePaths(repoRoot, '42');

    expect(paths.relativePath).toBe('.review-tmp/prompt-42.md');
    expect(paths.absolutePath).toBe(path.join(repoRoot, '.review-tmp', 'prompt-42.md'));
  });
});

describe('buildShortReviewerArg', () => {
  it('instructs the reviewer to read the relative prompt file', () => {
    const { relativePath } = getPromptFilePaths('/repo', '7');

    expect(buildShortReviewerArg(relativePath)).toBe(
      'Read the file .review-tmp/prompt-7.md (relative to the current directory) and follow the instructions in it exactly. Output only the review.',
    );
  });
});

describe('runReviewer', () => {
  it('refuses to guess a reviewer when none is configured', () => {
    vi.stubEnv('REVIEWER_CMD', '');
    vi.stubEnv('AGY_RUN', '');
    try {
      expect(() => runReviewer('prompt', '/nonexistent', '1')).toThrow(/REVIEWER_CMD/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
