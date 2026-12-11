import { describe, expect, it } from 'vitest';
import { buildPrompt, MAX_DIFF_CHARS, parseVerdict } from './review-pr.js';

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
