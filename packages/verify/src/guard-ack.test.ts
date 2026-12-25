import { describe, expect, it } from 'vitest';
import { ACK_LABEL, isAcknowledged, type IssueEvent } from './guard-ack.js';

const PUSHED = ['2026-01-02T00:00:00Z', '2026-01-03T00:00:00Z'];

function labelEvent(event: string, day: string, login = 'owner', name = ACK_LABEL): IssueEvent {
  return { event, created_at: `2026-01-${day}T12:00:00Z`, actor: { login }, label: { name } };
}

describe('isAcknowledged', () => {
  it('accepts the label added by the owner after the push', () => {
    expect(isAcknowledged([labelEvent('labeled', '02')], PUSHED, 'owner')).toBe(true);
  });

  it('rejects a label that predates the push, so it does not cover later commits', () => {
    expect(isAcknowledged([labelEvent('labeled', '01')], PUSHED, 'owner')).toBe(false);
  });

  it('rejects a label that was removed again', () => {
    const events = [labelEvent('unlabeled', '04'), labelEvent('labeled', '03')];
    expect(isAcknowledged(events, PUSHED, 'owner')).toBe(false);
  });

  it('rejects other people, other labels, and an unknown push time', () => {
    expect(isAcknowledged([labelEvent('labeled', '03', 'someone')], PUSHED, 'owner')).toBe(false);
    const other = labelEvent('labeled', '03', 'owner', 'needs-human');
    expect(isAcknowledged([other], PUSHED, 'owner')).toBe(false);
    expect(isAcknowledged([labelEvent('labeled', '03')], [], 'owner')).toBe(false);
  });
});
