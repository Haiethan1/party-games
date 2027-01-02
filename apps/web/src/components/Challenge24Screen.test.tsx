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

  it('shows lastRound result line for spectators too without using "got it!"', () => {
    render(
      <Challenge24Screen
        room={{
          code: 'ABCD',
          gameId: 'challenge24',
          host: 'p1',
          started: true,
          version: 3,
          players: [{ id: 'p1', name: 'Alice', connected: true, isBot: false }],
        }}
        playerId=""
        spectating
        view={{
          players: ['p1'],
          round: 2,
          rounds: 10,
          hand: [6, 4, 1, 1],
          wins: { p1: 1 },
          pool: 2,
          over: false,
          lastRound: { winner: 'p1', expression: '8 * 3 / (2 - 1)' },
        }}
        version={3}
        bumpedPlayerId={null}
        onSubmitAnswer={vi.fn()}
      />,
    );

    const result = screen.getByTestId('last-round-result');
    expect(result).toHaveTextContent('Alice solved round 2: 8 × 3 ÷ (2 − 1)');
    expect(result.textContent).not.toMatch(/got it!/i);
    expect(result).not.toHaveAttribute('aria-live');
    expect(result).not.toHaveAttribute('role', 'status');
  });
});

describe('Challenge24Screen keyboard-first interactions', () => {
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

  it('supports digit keys, x/X as multiply, pending prefix display, and key hints/aria-keyshortcuts', async () => {
    const onSubmitAnswer = vi.fn(async () => ({ ok: true }));
    render(
      <Challenge24Screen
        room={baseRoom}
        playerId="p1"
        view={{
          players: ['p1', 'p2'],
          round: 1,
          rounds: 10,
          hand: [10, 6, 4, 2],
          wins: { p1: 0, p2: 0 },
          pool: 2,
          over: false,
        }}
        version={2}
        bumpedPlayerId={null}
        onSubmitAnswer={onSubmitAnswer}
      />,
    );

    expect(screen.getByTestId('expression-bar')).toHaveTextContent(/type/i);
    expect(screen.getByTestId('number-tile-0')).not.toHaveAttribute('aria-keyshortcuts');
    expect(screen.getByTestId('number-tile-1')).toHaveAttribute('aria-keyshortcuts', '6');
    expect(screen.getByRole('button', { name: 'Plus' })).toHaveAttribute(
      'aria-keyshortcuts',
      'Plus',
    );
    expect(screen.getByRole('button', { name: 'Multiply' })).toHaveAttribute(
      'aria-keyshortcuts',
      '* x X',
    );
    expect(screen.getByRole('button', { name: 'Submit' })).toHaveAttribute(
      'aria-keyshortcuts',
      'Enter',
    );

    // Number tile textContent remains strictly the number
    expect(screen.getByTestId('number-tile-0').textContent?.trim()).toBe('10');

    const board = screen.getByRole('group', { name: 'Puzzle' });
    expect(board).toHaveFocus();

    // Pending prefix visible in expression bar
    fireEvent.keyDown(board, { key: '1' });
    expect(screen.getByTestId('expression-bar')).toHaveTextContent('1…');
    fireEvent.keyDown(board, { key: '0' });
    expect(screen.getByTestId('expression-bar')).toHaveTextContent('10');

    fireEvent.keyDown(board, { key: 'x' });
    fireEvent.keyDown(board, { key: '6' });
    fireEvent.keyDown(board, { key: 'X' });
    fireEvent.keyDown(board, { key: '4' });
    expect(screen.getByTestId('expression-bar')).toHaveTextContent('10 × 6 × 4');

    fireEvent.keyDown(board, { key: 'Enter' });
    await waitFor(() => {
      expect(onSubmitAnswer).toHaveBeenCalledWith('10 * 6 * 4', 2);
    });
  });

  it('disables Submit and ignores Enter while a digit prefix is pending', () => {
    const onSubmitAnswer = vi.fn(async () => ({ ok: true }));
    render(
      <Challenge24Screen
        room={baseRoom}
        playerId="p1"
        view={{
          players: ['p1', 'p2'],
          round: 0,
          rounds: 10,
          hand: [10, 6, 4, 2],
          wins: { p1: 0, p2: 0 },
          pool: 2,
          over: false,
        }}
        version={2}
        bumpedPlayerId={null}
        onSubmitAnswer={onSubmitAnswer}
      />,
    );

    const board = screen.getByRole('group', { name: 'Puzzle' });
    fireEvent.keyDown(board, { key: '6' });
    fireEvent.keyDown(board, { key: '+' });
    expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled();

    fireEvent.keyDown(board, { key: '1' });
    expect(screen.getByTestId('expression-bar')).toHaveTextContent('6 + 1…');
    expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled();
    fireEvent.keyDown(board, { key: 'Enter' });
    expect(onSubmitAnswer).not.toHaveBeenCalled();

    fireEvent.keyDown(board, { key: '0' });
    expect(screen.getByTestId('expression-bar')).toHaveTextContent('6 + 10');
    expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled();
  });

  it('ignores single-character shortcuts when focus is outside the board', () => {
    render(
      <>
        <button>Outside button</button>
        <Challenge24Screen
          room={baseRoom}
          playerId="p1"
          view={{
            players: ['p1', 'p2'],
            round: 0,
            rounds: 10,
            hand: [6, 4, 1, 1],
            wins: { p1: 0, p2: 0 },
            pool: 2,
            over: false,
          }}
          version={2}
          bumpedPlayerId={null}
          onSubmitAnswer={vi.fn()}
        />
      </>,
    );

    const outside = screen.getByRole('button', { name: 'Outside button' });
    outside.focus();
    fireEvent.keyDown(outside, { key: '6' });
    fireEvent.keyDown(outside, { key: 'x' });
    fireEvent.keyDown(outside, { key: '4' });
    expect(screen.getByTestId('expression-bar')).not.toHaveTextContent('6');
    expect(screen.getByTestId('expression-bar')).not.toHaveTextContent('×');
  });

  it('focuses the board on mount and round change without stealing outside focus', () => {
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
      <>
        <button>Outside button</button>
        <Challenge24Screen
          room={baseRoom}
          playerId="p1"
          view={baseView}
          version={1}
          bumpedPlayerId={null}
          onSubmitAnswer={vi.fn()}
        />
      </>,
    );

    const board = screen.getByRole('group', { name: 'Puzzle' });
    expect(board).toHaveFocus();

    // Keyboard play works right after load
    fireEvent.keyDown(document.activeElement!, { key: '6' });
    expect(screen.getByTestId('expression-bar')).toHaveTextContent('6');

    // Focus moves outside; round change must NOT steal it
    const outside = screen.getByRole('button', { name: 'Outside button' });
    outside.focus();
    rerender(
      <>
        <button>Outside button</button>
        <Challenge24Screen
          room={baseRoom}
          playerId="p1"
          view={{ ...baseView, round: 1, hand: [8, 3, 2, 1] }}
          version={2}
          bumpedPlayerId={null}
          onSubmitAnswer={vi.fn()}
        />
      </>,
    );
    expect(outside).toHaveFocus();

    // Round change with focus on body focuses the board so keyboard play works
    outside.blur();
    rerender(
      <>
        <button>Outside button</button>
        <Challenge24Screen
          room={baseRoom}
          playerId="p1"
          view={{ ...baseView, round: 2, hand: [9, 3, 2, 1] }}
          version={3}
          bumpedPlayerId={null}
          onSubmitAnswer={vi.fn()}
        />
      </>,
    );
    expect(board).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: '9' });
    expect(screen.getByTestId('expression-bar')).toHaveTextContent('9');
  });

  it('restores focus to the board when keyboard activation disables a button inside the board', () => {
    render(
      <Challenge24Screen
        room={baseRoom}
        playerId="p1"
        view={{
          players: ['p1', 'p2'],
          round: 0,
          rounds: 10,
          hand: [6, 4, 1, 1],
          wins: { p1: 0, p2: 0 },
          pool: 2,
          over: false,
        }}
        version={1}
        bumpedPlayerId={null}
        onSubmitAnswer={vi.fn()}
      />,
    );

    const board = screen.getByRole('group', { name: 'Puzzle' });
    const tile0 = screen.getByTestId('number-tile-0');
    tile0.focus();
    fireEvent.click(tile0);
    expect(tile0).toBeDisabled();
    expect(board).toHaveFocus();

    const clearBtn = screen.getByRole('button', { name: 'Clear' });
    clearBtn.focus();
    fireEvent.click(clearBtn);
    expect(clearBtn).toBeDisabled();
    expect(board).toHaveFocus();
  });

  it('restores focus to the board when a digit shortcut disables the focused tile', () => {
    render(
      <Challenge24Screen
        room={baseRoom}
        playerId="p1"
        view={{
          players: ['p1', 'p2'],
          round: 0,
          rounds: 10,
          hand: [6, 4, 1, 1],
          wins: { p1: 0, p2: 0 },
          pool: 2,
          over: false,
        }}
        version={1}
        bumpedPlayerId={null}
        onSubmitAnswer={vi.fn()}
      />,
    );

    const board = screen.getByRole('group', { name: 'Puzzle' });
    const tile0 = screen.getByTestId('number-tile-0');
    tile0.focus();
    expect(tile0).toHaveFocus();

    fireEvent.keyDown(tile0, { key: '6' });
    expect(tile0).toBeDisabled();
    expect(board).toHaveFocus();
    expect(screen.getByTestId('expression-bar')).toHaveTextContent('6');

    fireEvent.keyDown(document.activeElement!, { key: 'x' });
    fireEvent.keyDown(document.activeElement!, { key: '4' });
    expect(screen.getByTestId('expression-bar')).toHaveTextContent('6 × 4');
  });

  it('moves focus off a tabbed operator button when an expression is typed, so Enter submits', () => {
    const onSubmitAnswer = vi.fn().mockResolvedValue({ ok: true });
    render(
      <Challenge24Screen
        room={baseRoom}
        playerId="p1"
        view={{
          players: ['p1', 'p2'],
          round: 0,
          rounds: 10,
          hand: [6, 4, 1, 1],
          wins: { p1: 0, p2: 0 },
          pool: 2,
          over: false,
        }}
        version={1}
        bumpedPlayerId={null}
        onSubmitAnswer={onSubmitAnswer}
      />,
    );

    const multiply = screen.getByRole('group', { name: 'Puzzle' }).querySelectorAll('button');
    const times = [...multiply].find((b) =>
      /×|multiply/i.test(b.getAttribute('aria-label') ?? b.textContent ?? ''),
    )!;
    times.focus();
    for (const key of ['6', 'x', '4']) fireEvent.keyDown(document.activeElement!, { key });
    const board = screen.getByRole('group', { name: 'Puzzle' });
    expect(board).toHaveFocus();
    fireEvent.keyDown(board, { key: 'Enter' });
    expect(onSubmitAnswer).toHaveBeenCalledWith(expect.any(String), 1);
  });

  it('does not focus the board for spectators', () => {
    render(
      <Challenge24Screen
        room={baseRoom}
        playerId=""
        spectating
        view={{
          players: ['p1', 'p2'],
          round: 0,
          rounds: 10,
          hand: [6, 4, 1, 1],
          wins: { p1: 0, p2: 0 },
          pool: 2,
          over: false,
        }}
        version={1}
        bumpedPlayerId={null}
        onSubmitAnswer={vi.fn()}
      />,
    );

    expect(screen.getByRole('group', { name: 'Puzzle' })).not.toHaveFocus();
  });

  it('focuses the board on mousedown on tiles/keypad so Enter submits after clicking, while Tab-focused buttons/links/summaries still work', async () => {
    const onSubmitAnswer = vi.fn(async () => ({ ok: true }));
    render(
      <>
        <a href="#help">Help link</a>
        <details>
          <summary>Spectators</summary>
        </details>
        <Challenge24Screen
          room={baseRoom}
          playerId="p1"
          view={{
            players: ['p1', 'p2'],
            round: 0,
            rounds: 10,
            hand: [6, 4, 1, 1],
            wins: { p1: 0, p2: 0 },
            pool: 2,
            over: false,
          }}
          version={2}
          bumpedPlayerId={null}
          onSubmitAnswer={onSubmitAnswer}
        />
      </>,
    );

    // Focus a tile first, then click via mouseDown + click: mouseDown must preventDefault and blur
    const tile0 = screen.getByTestId('number-tile-0');
    tile0.focus();
    const md0 = fireEvent.mouseDown(tile0);
    expect(md0).toBe(false);
    expect(document.activeElement).not.toBe(tile0);
    fireEvent.click(tile0);

    const mulBtn = screen.getByRole('button', { name: 'Multiply' });
    mulBtn.focus();
    const mdMul = fireEvent.mouseDown(mulBtn);
    expect(mdMul).toBe(false);
    expect(document.activeElement).not.toBe(mulBtn);
    fireEvent.click(mulBtn);

    const tile1 = screen.getByTestId('number-tile-1');
    fireEvent.mouseDown(tile1);
    fireEvent.click(tile1);

    // Enter on a focused link or summary must not submit
    fireEvent.keyDown(screen.getByRole('link', { name: 'Help link' }), { key: 'Enter' });
    fireEvent.keyDown(screen.getByText('Spectators'), { key: 'Enter' });
    expect(onSubmitAnswer).not.toHaveBeenCalled();

    // Enter after mouse clicks submits the built expression
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Enter' });
    await waitFor(() => {
      expect(onSubmitAnswer).toHaveBeenCalledWith('6 * 4', 2);
    });
  });

  it('ignores keys inside role="dialog" and role="menu"', () => {
    render(
      <>
        <div role="dialog">
          <button>Dialog button</button>
        </div>
        <div role="menu">
          <button>Menu item</button>
        </div>
        <Challenge24Screen
          room={baseRoom}
          playerId="p1"
          view={{
            players: ['p1', 'p2'],
            round: 0,
            rounds: 10,
            hand: [6, 4, 1, 1],
            wins: { p1: 0, p2: 0 },
            pool: 2,
            over: false,
          }}
          version={2}
          bumpedPlayerId={null}
          onSubmitAnswer={vi.fn()}
        />
      </>,
    );

    const board = screen.getByRole('group', { name: 'Puzzle' });
    fireEvent.keyDown(board, { key: '6' });
    expect(screen.getByTestId('expression-bar')).toHaveTextContent('6');

    fireEvent.keyDown(screen.getByRole('button', { name: 'Dialog button' }), { key: 'Escape' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Menu item' }), { key: 'Escape' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Dialog button' }), { key: '4' });
    expect(screen.getByTestId('expression-bar')).toHaveTextContent('6');
  });

  it('shows "You solved round N" for self, "Nobody solved round N" for timeout, and reserves space when absent', () => {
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
        room={baseRoom}
        playerId="p1"
        view={baseView}
        version={1}
        bumpedPlayerId={null}
        onSubmitAnswer={vi.fn()}
      />,
    );
    expect(screen.getByTestId('last-round-result')).toBeInTheDocument();
    expect(screen.getByTestId('last-round-result').textContent?.trim()).toBe('');

    rerender(
      <Challenge24Screen
        room={baseRoom}
        playerId="p1"
        view={{
          ...baseView,
          round: 1,
          lastRound: { winner: 'p1', expression: '6 * 4 * (1 / 1)' },
        }}
        version={2}
        bumpedPlayerId={null}
        onSubmitAnswer={vi.fn()}
      />,
    );
    expect(screen.getByTestId('last-round-result')).toHaveTextContent(
      'You solved round 1: 6 × 4 × (1 ÷ 1)',
    );

    rerender(
      <Challenge24Screen
        room={baseRoom}
        playerId="p1"
        view={{
          ...baseView,
          round: 2,
          lastRound: { winner: null, expression: null },
        }}
        version={3}
        bumpedPlayerId={null}
        onSubmitAnswer={vi.fn()}
      />,
    );
    expect(screen.getByTestId('last-round-result')).toHaveTextContent('Nobody solved round 2');
  });
});
