// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Challenge24Screen } from './Challenge24Screen.js';
import { CodeInput } from './CodeInput.js';

afterEach(() => {
  cleanup();
});

describe('CodeInput', () => {
  it('uppercases input, auto-advances focus, and supports 4-letter paste', () => {
    const onChange = vi.fn();
    render(<CodeInput value="" onChange={onChange} />);

    const c1 = screen.getByLabelText('Room code character 1');
    const c2 = screen.getByLabelText('Room code character 2');

    c1.focus();
    fireEvent.change(c1, { target: { value: 'k' } });
    expect(onChange).toHaveBeenCalledWith('K');
    expect(c2).toHaveFocus();

    fireEvent.paste(c1, {
      clipboardData: { getData: () => 'abcd' },
    });
    expect(onChange).toHaveBeenLastCalledWith('ABCD');
  });
});

describe('Challenge24Screen', () => {
  it('lets player build an expression with tiles/keypad, submits ASCII * /, and displays server error on invalid', async () => {
    const onSubmitAnswer = vi
      .fn<
        (
          expression: string,
          expectedVersion: number,
        ) => Promise<{
          ok: boolean;
          errorMessage?: string;
        }>
      >()
      .mockResolvedValueOnce({
        ok: false,
        errorMessage: 'Expression evaluates to 10, expected 24',
      });

    render(
      <Challenge24Screen
        room={{
          code: 'ABCD',
          gameId: 'challenge24',
          host: 'p1',
          started: true,
          version: 2,
          players: [
            { id: 'p1', name: 'Alice', connected: true, isBot: false },
            { id: 'p2', name: 'Bob', connected: true, isBot: false },
          ],
        }}
        playerId="p1"
        view={{
          players: ['p1', 'p2'],
          round: 1,
          rounds: 10,
          hand: [6, 4, 1, 1],
          wins: { p1: 1, p2: 0 },
          pool: 2,
          over: false,
        }}
        version={2}
        bumpedPlayerId={null}
        onSubmitAnswer={onSubmitAnswer}
      />,
    );

    expect(screen.getByTestId('round-indicator')).toHaveTextContent('Round 2 / 10');
    expect(screen.getByTestId('pool-display')).toHaveTextContent('2');

    fireEvent.click(screen.getByTestId('number-tile-0'));
    fireEvent.click(screen.getByRole('button', { name: 'Multiply' }));
    fireEvent.click(screen.getByTestId('number-tile-1'));

    expect(screen.getByTestId('number-tile-0')).toBeDisabled();
    expect(screen.getByTestId('expression-bar')).toHaveTextContent('6 × 4');

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => {
      expect(onSubmitAnswer).toHaveBeenCalledWith('6 * 4', 2);
      expect(screen.getByTestId('answer-error')).toHaveTextContent(
        'Expression evaluates to 10, expected 24',
      );
    });
  });

  it('preserves an in-progress expression across re-emitted equal views and resets on a new round', () => {
    const onSubmitAnswer = vi.fn(async () => ({ ok: true }));
    const baseRoom = {
      code: 'ABCD',
      gameId: 'challenge24',
      host: 'p1',
      started: true,
      version: 2,
      players: [
        { id: 'p1', name: 'Alice', connected: true, isBot: false },
        { id: 'p2', name: 'Bob', connected: true, isBot: false },
      ],
    };

    const { rerender } = render(
      <Challenge24Screen
        room={baseRoom}
        playerId="p1"
        view={{
          players: ['p1', 'p2'],
          round: 1,
          rounds: 10,
          hand: [6, 4, 1, 1],
          wins: { p1: 1, p2: 0 },
          pool: 2,
          over: false,
        }}
        version={2}
        bumpedPlayerId={null}
        onSubmitAnswer={onSubmitAnswer}
      />,
    );

    fireEvent.click(screen.getByTestId('number-tile-0'));
    fireEvent.click(screen.getByRole('button', { name: 'Multiply' }));
    fireEvent.click(screen.getByTestId('number-tile-1'));
    expect(screen.getByTestId('expression-bar')).toHaveTextContent('6 × 4');

    // Rerender with a brand new view object and hand array reference (e.g. player disconnect)
    rerender(
      <Challenge24Screen
        room={{
          ...baseRoom,
          players: [
            { id: 'p1', name: 'Alice', connected: true, isBot: false },
            { id: 'p2', name: 'Bob', connected: false, isBot: false },
          ],
        }}
        playerId="p1"
        view={{
          players: ['p1', 'p2'],
          round: 1,
          rounds: 10,
          hand: [6, 4, 1, 1],
          wins: { p1: 1, p2: 0 },
          pool: 2,
          over: false,
        }}
        version={2}
        bumpedPlayerId={null}
        onSubmitAnswer={onSubmitAnswer}
      />,
    );

    expect(screen.getByTestId('expression-bar')).toHaveTextContent('6 × 4');
    expect(screen.getByTestId('number-tile-0')).toBeDisabled();

    // Advance to a real new round
    rerender(
      <Challenge24Screen
        room={baseRoom}
        playerId="p1"
        view={{
          players: ['p1', 'p2'],
          round: 2,
          rounds: 10,
          hand: [8, 3, 2, 1],
          wins: { p1: 1, p2: 1 },
          pool: 2,
          over: false,
        }}
        version={3}
        bumpedPlayerId="p2"
        onSubmitAnswer={onSubmitAnswer}
      />,
    );

    expect(screen.getByTestId('round-indicator')).toHaveTextContent('Round 3 / 10');
    expect(screen.getByTestId('expression-bar')).not.toHaveTextContent('6 × 4');
    expect(screen.getByTestId('number-tile-0')).toBeEnabled();
  });
});

describe('Challenge24Screen screen-reader announcements', () => {
  const room = {
    code: 'ABCD',
    gameId: 'challenge24',
    host: 'p1',
    started: true,
    version: 2,
    players: [
      { id: 'p1', name: 'Alice', connected: true, isBot: false },
      { id: 'p2', name: 'Bob', connected: true, isBot: false },
    ],
  };
  const view = (round: number, hand: number[], over = false) => ({
    players: ['p1', 'p2'],
    round,
    rounds: 10,
    hand,
    wins: { p1: 0, p2: 0 },
    pool: 2,
    over,
  });
  const show = (v: ReturnType<typeof view>, bumpedPlayerId: string | null = null) => (
    <Challenge24Screen
      room={room}
      playerId="p1"
      view={v}
      version={2}
      bumpedPlayerId={bumpedPlayerId}
      onSubmitAnswer={vi.fn(async () => ({ ok: true }))}
    />
  );

  it('announces each new hand in a polite live region', () => {
    const { rerender } = render(show(view(0, [6, 4, 1, 1])));
    const announcer = screen.getByTestId('challenge24-announcer');

    expect(announcer).toHaveAttribute('role', 'status');
    expect(announcer).toHaveAttribute('aria-live', 'polite');
    expect(announcer).toHaveAttribute('aria-atomic', 'true');
    expect(announcer).toHaveTextContent('Round 1 of 10. Numbers: 6, 4, 1, 1.');

    rerender(show(view(1, [8, 3, 8, 3])));
    expect(announcer).toHaveTextContent('Round 2 of 10. Numbers: 8, 3, 8, 3.');
  });

  it('keeps the message unchanged while the score-bump animation runs and clears it at game over', () => {
    const { rerender } = render(show(view(1, [8, 3, 8, 3])));
    const announcer = screen.getByTestId('challenge24-announcer');
    const before = announcer.textContent;

    rerender(show(view(1, [8, 3, 8, 3]), 'p2'));
    expect(announcer.textContent).toBe(before);

    rerender(show(view(9, [8, 3, 8, 3], true)));
    expect(announcer).toBeEmptyDOMElement();
  });
});
