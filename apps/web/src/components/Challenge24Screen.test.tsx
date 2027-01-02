// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Challenge24Screen } from './Challenge24Screen.js';
import { CodeInput } from './CodeInput.js';

afterEach(() => {
  cleanup();
});

describe('CodeInput', () => {
  function ControlledCodeInput() {
    const [value, setValue] = useState('ABCD');
    return <CodeInput value={value} onChange={setValue} />;
  }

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

  it('preserves later slots when deleting and replacing a letter', () => {
    render(<ControlledCodeInput />);
    const inputs = screen.getAllByRole('textbox');
    fireEvent.keyDown(inputs[1]!, { key: 'Backspace' });
    expect(inputs.map((input) => (input as HTMLInputElement).value)).toEqual(['A', '', 'C', 'D']);
    fireEvent.change(inputs[1]!, { target: { value: 'x' } });
    expect(inputs.map((input) => (input as HTMLInputElement).value)).toEqual(['A', 'X', 'C', 'D']);
  });

  it('preserves later slots when a change clears a letter', () => {
    render(<ControlledCodeInput />);
    const inputs = screen.getAllByRole('textbox');
    fireEvent.change(inputs[1]!, { target: { value: '' } });
    expect(inputs.map((input) => (input as HTMLInputElement).value)).toEqual(['A', '', 'C', 'D']);
  });

  it('replaces every slot when pasting over a gap', () => {
    render(<ControlledCodeInput />);
    const inputs = screen.getAllByRole('textbox');
    fireEvent.keyDown(inputs[1]!, { key: 'Backspace' });
    fireEvent.paste(inputs[1]!, { clipboardData: { getData: () => 'WXYZ' } });
    expect(inputs.map((input) => (input as HTMLInputElement).value)).toEqual(['W', 'X', 'Y', 'Z']);
    fireEvent.keyDown(inputs[1]!, { key: 'Backspace' });
    fireEvent.paste(inputs[1]!, { clipboardData: { getData: () => 'HI' } });
    expect(inputs.map((input) => (input as HTMLInputElement).value)).toEqual(['H', 'I', '', '']);
  });

  it('backspaces from an empty slot and moves focus with arrow keys', () => {
    render(<ControlledCodeInput />);
    const inputs = screen.getAllByRole('textbox');
    inputs[1]!.focus();
    fireEvent.keyDown(inputs[1]!, { key: 'Backspace' });
    fireEvent.keyDown(inputs[1]!, { key: 'Backspace' });
    expect(inputs.map((input) => (input as HTMLInputElement).value)).toEqual(['', '', 'C', 'D']);
    expect(inputs[0]).toHaveFocus();
    fireEvent.keyDown(inputs[0]!, { key: 'ArrowRight' });
    expect(inputs[1]).toHaveFocus();
    fireEvent.keyDown(inputs[1]!, { key: 'ArrowLeft' });
    expect(inputs[0]).toHaveFocus();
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
          gameNumber: 1,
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

  it('ignores game shortcuts originating in the chat panel', () => {
    render(
      <>
        <section aria-label="Room chat" tabIndex={-1}>
          <button>Chat control</button>
        </section>
        <Challenge24Screen
          room={{
            code: 'ABCD',
            gameId: 'challenge24',
            host: 'p1',
            started: true,
            version: 2,
            gameNumber: 1,
            players: [{ id: 'p1', name: 'Alice', connected: true, isBot: false }],
          }}
          playerId="p1"
          view={{
            players: ['p1'],
            round: 1,
            rounds: 10,
            hand: [6, 4, 1, 1],
            wins: { p1: 0 },
            pool: 2,
            over: false,
          }}
          version={2}
          bumpedPlayerId={null}
          onSubmitAnswer={vi.fn()}
        />
      </>,
    );
    fireEvent.click(screen.getByTestId('number-tile-0'));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Chat control' }), { key: 'Backspace' });
    expect(screen.getByTestId('expression-bar')).toHaveTextContent('6');
  });

  it('preserves an in-progress expression across re-emitted equal views and resets on a new round', () => {
    const onSubmitAnswer = vi.fn(async () => ({ ok: true }));
    const baseRoom = {
      code: 'ABCD',
      gameId: 'challenge24',
      host: 'p1',
      started: true,
      version: 2,
      gameNumber: 1,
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

  it('shows the countdown timer only when turnMs and turnLeftMs are present and game is active', () => {
    const baseRoom = {
      code: 'ABCD',
      gameId: 'challenge24',
      host: 'p1',
      started: true,
      version: 1,
      gameNumber: 1,
      players: [
        { id: 'p1', name: 'Alice', connected: true, isBot: false },
        { id: 'p2', name: 'Bob', connected: true, isBot: false },
      ],
    };
    const baseView = {
      players: ['p1', 'p2'],
      round: 0,
      rounds: 10,
      hand: [6, 4, 1, 1],
      wins: { p1: 0, p2: 0 },
      pool: 2,
      over: false,
    };

    const { rerender } = render(
      <Challenge24Screen
        room={{ ...baseRoom, turnMs: 120_000, turnLeftMs: 90_000 }}
        playerId="p1"
        view={baseView}
        version={1}
        bumpedPlayerId={null}
        onSubmitAnswer={vi.fn()}
      />,
    );
    expect(screen.getByTestId('game24-turn-timer')).toBeInTheDocument();

    rerender(
      <Challenge24Screen
        room={baseRoom}
        playerId="p1"
        view={baseView}
        version={1}
        bumpedPlayerId={null}
        onSubmitAnswer={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('game24-turn-timer')).toBeNull();

    rerender(
      <Challenge24Screen
        room={{ ...baseRoom, turnMs: 120_000, turnLeftMs: 90_000 }}
        playerId="p1"
        view={{ ...baseView, over: true }}
        version={1}
        bumpedPlayerId={null}
        onSubmitAnswer={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('game24-turn-timer')).toBeNull();
  });
});

describe('Challenge24Screen while spectating', () => {
  it('shows the numbers with no way to answer', () => {
    const onSubmitAnswer = vi.fn();
    render(
      <Challenge24Screen
        room={{
          code: 'ABCD',
          gameId: 'challenge24',
          host: 'p1',
          started: true,
          version: 2,
          gameNumber: 1,
          players: [{ id: 'p1', name: 'Alice', connected: true, isBot: false }],
        }}
        playerId=""
        spectating
        view={{
          players: ['p1'],
          round: 1,
          rounds: 10,
          hand: [6, 4, 1, 1],
          wins: { p1: 0 },
          pool: 2,
          over: false,
        }}
        version={2}
        bumpedPlayerId={null}
        onSubmitAnswer={onSubmitAnswer}
      />,
    );

    expect(screen.getByRole('group', { name: 'Hand numbers' })).toHaveTextContent('6411');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: '+' });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onSubmitAnswer).not.toHaveBeenCalled();
  });
});
