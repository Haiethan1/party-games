// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import type { Challenge24View } from '@party-games/challenge24';
import type { LobbyInfo } from '@party-games/platform';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameOverScreen } from './GameOverScreen.js';

afterEach(() => {
  cleanup();
});

function makeRoom(hostConnected = true): LobbyInfo {
  return {
    code: 'ABCD',
    gameId: 'challenge24',
    host: 'p1',
    started: true,
    version: 1,
    players: [
      { id: 'p1', name: 'Alice', connected: hostConnected, isBot: false },
      { id: 'p2', name: 'Bob', connected: true, isBot: false },
    ],
  };
}

const VIEW: Challenge24View = {
  players: ['p1', 'p2'],
  round: 10,
  rounds: 10,
  hand: [1, 2, 3, 4],
  wins: { p1: 6, p2: 4 },
  pool: 0,
  over: true,
};

describe('GameOverScreen', () => {
  it('shows wins in the standings and lobby totals in a separate scoreboard', () => {
    const room = makeRoom();
    room.players = room.players.map((player, index) => ({ ...player, score: index === 0 ? 2 : 9 }));
    render(<GameOverScreen room={room} playerId="p1" view={VIEW} onBackToHub={vi.fn()} />);
    const standings = screen.getByTestId('final-standings');
    expect(standings).toHaveTextContent('6 wins');
    expect(standings.querySelector('li')).toHaveTextContent('Alice');
    const stacks = screen.getByTestId('scoreboard');
    expect(stacks).toHaveTextContent('Point stacks');
    expect(stacks.querySelector('li')).toHaveTextContent('Bob');
    expect(stacks.querySelector('li')).toHaveTextContent('9');
  });

  it('shows Play again for the host and surfaces playAgainError', () => {
    const onPlayAgain = vi.fn();
    const onBackToHub = vi.fn();

    render(
      <GameOverScreen
        room={makeRoom(true)}
        playerId="p1"
        view={VIEW}
        onPlayAgain={onPlayAgain}
        playAgainError="Failed to reset room."
        onBackToHub={onBackToHub}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Failed to reset room.');
    fireEvent.click(screen.getByRole('button', { name: 'Play again' }));
    expect(onPlayAgain).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Back to Hub' }));
    expect(onBackToHub).toHaveBeenCalledTimes(1);
  });

  it('shows Waiting for the host for non-hosts when host is connected, and Play again when host is disconnected', () => {
    const { rerender } = render(
      <GameOverScreen
        room={makeRoom(true)}
        playerId="p2"
        view={VIEW}
        onPlayAgain={vi.fn()}
        onBackToHub={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Play again' })).toBeNull();
    expect(screen.getByText(/Waiting for the host/i)).toBeInTheDocument();

    rerender(
      <GameOverScreen
        room={makeRoom(false)}
        playerId="p2"
        view={VIEW}
        onPlayAgain={vi.fn()}
        onBackToHub={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Play again' })).toBeEnabled();
    expect(screen.queryByText(/Waiting for the host/i)).toBeNull();
  });
});

describe('GameOverScreen while spectating', () => {
  it('offers no play again', () => {
    render(
      <GameOverScreen room={makeRoom()} playerId="" spectating view={VIEW} onBackToHub={vi.fn()} />,
    );
    expect(screen.queryByRole('button', { name: 'Play again' })).not.toBeInTheDocument();
  });
});

describe('GameOverScreen final round result', () => {
  it('shows the final round solver and accepted expression when lastRound is present', () => {
    render(
      <GameOverScreen
        room={makeRoom()}
        playerId="p2"
        view={{ ...VIEW, lastRound: { winner: 'p1', expression: '8 * (6 - 3)' } }}
        onBackToHub={vi.fn()}
      />,
    );
    expect(screen.getByTestId('last-round-result')).toHaveTextContent(
      'Alice solved round 10: 8 × (6 − 3)',
    );
  });

  it('shows Nobody solved round N when the final round timed out', () => {
    render(
      <GameOverScreen
        room={makeRoom()}
        playerId="p1"
        view={{ ...VIEW, lastRound: { winner: null, expression: null } }}
        onBackToHub={vi.fn()}
      />,
    );
    expect(screen.getByTestId('last-round-result')).toHaveTextContent('Nobody solved round 10');
  });
});
