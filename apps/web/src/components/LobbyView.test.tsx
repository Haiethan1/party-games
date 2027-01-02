// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import type { LobbyInfo } from '@party-games/platform';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LobbyView } from './LobbyView.js';

afterEach(() => {
  cleanup();
  Object.defineProperty(window.navigator, 'share', {
    configurable: true,
    value: undefined,
  });
});

function makeLobby(overrides: Partial<LobbyInfo> = {}): LobbyInfo {
  return {
    code: 'ABCD',
    gameId: 'thirteen',
    host: 'p1',
    started: false,
    version: 0,
    players: [{ id: 'p1', name: 'Alice', connected: true, isBot: false }],
    ...overrides,
  };
}

describe('LobbyView bot controls', () => {
  it('shows Add bot and Remove bot for host in thirteen and counts bots in the 4-player gate', () => {
    const onStart = vi.fn();
    const onAddBot = vi.fn();
    const onRemoveBot = vi.fn();

    const { rerender } = render(
      <LobbyView
        room={makeLobby({
          players: [
            { id: 'p1', name: 'Alice', connected: true, isBot: false },
            { id: 'p2', name: 'Bot 1', connected: true, isBot: true },
          ],
        })}
        playerId="p1"
        onStart={onStart}
        starting={false}
        startError={null}
        onAddBot={onAddBot}
        onRemoveBot={onRemoveBot}
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );

    const addBtn = screen.getByRole('button', { name: 'Add bot' });
    expect(addBtn).toBeEnabled();
    expect(screen.getByText('2 / 4')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start game' })).toBeDisabled();
    expect(screen.getByTestId('lobby-players')).toHaveTextContent('Bot 1');
    expect(screen.getByTestId('lobby-players')).toHaveTextContent('Bot');

    const diffControl = screen.getByLabelText('Bot difficulty');
    expect(diffControl).toHaveValue('normal');

    fireEvent.click(addBtn);
    expect(onAddBot).toHaveBeenCalledTimes(1);
    expect(onAddBot).toHaveBeenLastCalledWith('normal');

    fireEvent.change(diffControl, { target: { value: 'hard' } });
    fireEvent.click(addBtn);
    expect(onAddBot).toHaveBeenLastCalledWith('hard');

    fireEvent.click(screen.getByRole('button', { name: 'Remove Bot 1' }));
    expect(onRemoveBot).toHaveBeenCalledWith('p2');

    // Fill to 4 players (1 human + 3 bots) -> Start game enabled, Add bot disabled
    rerender(
      <LobbyView
        room={makeLobby({
          players: [
            { id: 'p1', name: 'Alice', connected: true, isBot: false },
            { id: 'p2', name: 'Bot 1', connected: true, isBot: true, difficulty: 'easy' },
            { id: 'p3', name: 'Bot 2', connected: true, isBot: true, difficulty: 'normal' },
            { id: 'p4', name: 'Bot 3', connected: true, isBot: true, difficulty: 'hard' },
          ],
        })}
        playerId="p1"
        onStart={onStart}
        starting={false}
        startError={null}
        onAddBot={onAddBot}
        onRemoveBot={onRemoveBot}
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );

    const playersList = screen.getByTestId('lobby-players');
    expect(playersList).toHaveTextContent('Easy');
    expect(playersList).toHaveTextContent('Normal');
    expect(playersList).toHaveTextContent('Hard');
    expect(screen.getByText('4 / 4')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start game' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Add bot' })).toBeDisabled();
  });

  it('hides bot controls for non-hosts and for games without bot support', () => {
    const { rerender } = render(
      <LobbyView
        room={makeLobby({
          players: [
            { id: 'p1', name: 'Alice', connected: true, isBot: false },
            { id: 'p2', name: 'Bob', connected: true, isBot: false },
            { id: 'p3', name: 'Bot 1', connected: true, isBot: true },
          ],
        })}
        playerId="p2"
        onStart={vi.fn()}
        starting={false}
        startError={null}
        onAddBot={vi.fn()}
        onRemoveBot={vi.fn()}
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Add bot' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove Bot 1' })).toBeNull();

    rerender(
      <LobbyView
        room={makeLobby({ gameId: 'challenge24' })}
        playerId="p1"
        onStart={vi.fn()}
        starting={false}
        startError={null}
        onAddBot={vi.fn()}
        onRemoveBot={vi.fn()}
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Add bot' })).toBeNull();
  });
});

describe('LobbyView invite link', () => {
  const view = (onCopied = vi.fn()) =>
    render(
      <LobbyView
        room={makeLobby()}
        playerId="p1"
        onStart={vi.fn()}
        starting={false}
        startError={null}
        onCopied={onCopied}
        onLeave={vi.fn()}
      />,
    );

  it('copies the room link', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const onCopied = vi.fn();
    view(onCopied);

    fireEvent.click(screen.getByRole('button', { name: 'Copy invite link' }));

    await screen.findByRole('button', { name: 'Copied link' });
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/r/ABCD`);
    expect(onCopied).toHaveBeenCalled();
  });

  it('shows the link to copy by hand when the clipboard is unavailable', async () => {
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: undefined });
    const onCopied = vi.fn();
    view(onCopied);

    fireEvent.click(screen.getByRole('button', { name: 'Copy invite link' }));

    expect(await screen.findByLabelText('Invite link')).toHaveValue(
      `${window.location.origin}/r/ABCD`,
    );
    expect(onCopied).not.toHaveBeenCalled();
  });

  it('uses navigator.share when available and does not copy or trigger onCopied', async () => {
    const share = vi.fn(async () => {});
    const writeText = vi.fn(async () => {});
    Object.defineProperty(window.navigator, 'share', { configurable: true, value: share });
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const onCopied = vi.fn();
    view(onCopied);

    fireEvent.click(screen.getByRole('button', { name: 'Share invite' }));

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({
        title: expect.stringMatching(/\S+/),
        url: `${window.location.origin}/r/ABCD`,
      }),
    );
    expect(writeText).not.toHaveBeenCalled();
    expect(onCopied).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Invite link')).toBeNull();
  });

  it('ignores AbortError when the user cancels the share sheet', async () => {
    const share = vi.fn(async () => {
      throw new DOMException('Share canceled', 'AbortError');
    });
    const writeText = vi.fn(async () => {});
    Object.defineProperty(window.navigator, 'share', { configurable: true, value: share });
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const onCopied = vi.fn();
    view(onCopied);

    fireEvent.click(screen.getByRole('button', { name: 'Share invite' }));

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(writeText).not.toHaveBeenCalled();
    expect(onCopied).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Invite link')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Share invite' })).toBeInTheDocument();
  });

  it('falls back to copying when navigator.share fails with a non-abort error', async () => {
    const share = vi.fn(async () => {
      throw new Error('Share failed');
    });
    const writeText = vi.fn(async () => {});
    Object.defineProperty(window.navigator, 'share', { configurable: true, value: share });
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const onCopied = vi.fn();
    view(onCopied);

    fireEvent.click(screen.getByRole('button', { name: 'Share invite' }));

    await screen.findByRole('button', { name: 'Copied link' });
    expect(share).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/r/ABCD`);
    expect(onCopied).toHaveBeenCalledTimes(1);
  });

  it('shows the room-code subtitle for public rooms and invite-only subtitle for private rooms', () => {
    const { rerender } = render(
      <LobbyView
        room={makeLobby()}
        playerId="p1"
        onStart={vi.fn()}
        starting={false}
        startError={null}
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );

    expect(screen.getByText('Share the room code so friends can hop in.')).toBeInTheDocument();

    rerender(
      <LobbyView
        room={makeLobby({ password: 'secret123' })}
        playerId="p1"
        onStart={vi.fn()}
        starting={false}
        startError={null}
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );

    expect(screen.queryByText(/share the room code/i)).toBeNull();
    expect(
      screen.getByText('Private room — friends can join by invite link only.'),
    ).toBeInTheDocument();
  });
});

describe('LobbyView scores and seat controls', () => {
  it('explains when points carry over and reset', () => {
    render(
      <LobbyView
        room={makeLobby()}
        playerId="p1"
        onStart={vi.fn()}
        starting={false}
        startError={null}
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );
    expect(
      screen.getByText(
        'Points carry over when you play again in this lobby. They reset in a new lobby, or if you leave and rejoin.',
      ),
    ).toBeInTheDocument();
  });

  it('shows running totals when score is defined and omits them otherwise', () => {
    const { rerender } = render(
      <LobbyView
        room={makeLobby({
          players: [
            { id: 'p1', name: 'Ann', connected: true, isBot: false },
            { id: 'p2', name: 'Bob', connected: true, isBot: false },
          ],
        })}
        playerId="p1"
        onStart={vi.fn()}
        starting={false}
        startError={null}
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );

    expect(screen.getByTestId('lobby-players')).not.toHaveTextContent(/point/);

    rerender(
      <LobbyView
        room={makeLobby({
          players: [
            { id: 'p1', name: 'Ann', connected: true, isBot: false, score: 3 },
            { id: 'p2', name: 'Bob', connected: true, isBot: false, score: 1 },
            { id: 'p3', name: 'Cara', connected: true, isBot: false, score: -2 },
            { id: 'p4', name: 'Dan', connected: true, isBot: false, score: 0 },
          ],
        })}
        playerId="p1"
        onStart={vi.fn()}
        starting={false}
        startError={null}
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );

    const list = screen.getByTestId('lobby-players');
    expect(list).toHaveTextContent('3 points');
    expect(list).toHaveTextContent('1 point');
    expect(list).toHaveTextContent('-2 points');
    expect(list).toHaveTextContent('0 points');
  });

  it('shows Shuffle seats and per-player move buttons for host with end buttons disabled', () => {
    const onShuffleSeats = vi.fn();
    const onMoveSeat = vi.fn();

    render(
      <LobbyView
        room={makeLobby({
          players: [
            { id: 'p1', name: 'Ann', connected: true, isBot: false },
            { id: 'p2', name: 'Bob', connected: true, isBot: false },
            { id: 'p3', name: 'Cara', connected: true, isBot: false },
          ],
        })}
        playerId="p1"
        onStart={vi.fn()}
        starting={false}
        startError={null}
        onShuffleSeats={onShuffleSeats}
        onMoveSeat={onMoveSeat}
        seatError="Could not reorder."
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Could not reorder.');

    fireEvent.click(screen.getByRole('button', { name: 'Shuffle seats' }));
    expect(onShuffleSeats).toHaveBeenCalledTimes(1);

    const annUp = screen.getByRole('button', { name: 'Move Ann up' });
    const annDown = screen.getByRole('button', { name: 'Move Ann down' });
    const bobUp = screen.getByRole('button', { name: 'Move Bob up' });
    const caraDown = screen.getByRole('button', { name: 'Move Cara down' });

    expect(annUp).toBeDisabled();
    expect(annDown).toBeEnabled();
    expect(bobUp).toBeEnabled();
    expect(caraDown).toBeDisabled();

    fireEvent.click(annDown);
    expect(onMoveSeat).toHaveBeenCalledWith('p1', 1);

    fireEvent.click(bobUp);
    expect(onMoveSeat).toHaveBeenCalledWith('p2', -1);
  });

  it('hides Shuffle seats and move buttons for non-hosts', () => {
    render(
      <LobbyView
        room={makeLobby({
          players: [
            { id: 'p1', name: 'Ann', connected: true, isBot: false },
            { id: 'p2', name: 'Bob', connected: true, isBot: false },
          ],
        })}
        playerId="p2"
        onStart={vi.fn()}
        starting={false}
        startError={null}
        onShuffleSeats={vi.fn()}
        onMoveSeat={vi.fn()}
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Shuffle seats' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Move Ann up' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Move Bob down' })).toBeNull();
  });
});

describe('LobbyView kick', () => {
  const players = [
    { id: 'p1', name: 'Alice', connected: true, isBot: false },
    { id: 'p2', name: 'Bob', connected: true, isBot: false },
  ];
  const renderAs = (playerId: string, onKick: () => void) =>
    render(
      <LobbyView
        room={makeLobby({ players })}
        playerId={playerId}
        onStart={vi.fn()}
        starting={false}
        startError={null}
        onKick={onKick}
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );

  it('lets the host remove another human but not themselves', () => {
    const onKick = vi.fn();
    renderAs('p1', onKick);
    expect(screen.queryByRole('button', { name: 'Remove Alice' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Bob' }));
    expect(onKick).toHaveBeenCalledWith('p2');
  });

  it('shows no remove buttons to a guest', () => {
    renderAs('p2', vi.fn());
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
  });
});

describe('LobbyView private invite', () => {
  it('puts the password in the link fragment, and none for a public room', async () => {
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: undefined });
    const props = {
      playerId: 'p1',
      onStart: vi.fn(),
      starting: false,
      startError: null,
      onCopied: vi.fn(),
      onLeave: vi.fn(),
    };
    for (const [overrides, tail] of [
      [{ password: 'abc123' }, '#abc123'],
      [{}, ''],
    ] as const) {
      const { unmount } = render(<LobbyView {...props} room={makeLobby(overrides)} />);
      fireEvent.click(screen.getByRole('button', { name: 'Copy invite link' }));
      expect(await screen.findByLabelText('Invite link')).toHaveValue(
        `${window.location.origin}/r/ABCD${tail}`,
      );
      unmount();
    }
  });
});

describe('LobbyView settings panel', () => {
  it('validates numeric text and blocks start for unsaved changes', () => {
    const update = vi.fn();
    const room = makeLobby({
      gameId: 'challenge24',
      players: [
        { id: 'p1', name: 'Alice', connected: true, isBot: false },
        { id: 'p2', name: 'Bob', connected: true, isBot: false },
      ],
    });
    const props = {
      room,
      playerId: 'p1',
      onStart: vi.fn(),
      starting: false,
      startError: null,
      onUpdateSettings: update,
      onCopied: vi.fn(),
      onLeave: vi.fn(),
    };
    const { rerender } = render(<LobbyView {...props} />);
    const start = screen.getByRole('button', { name: 'Start game' });
    const rounds = screen.getByLabelText('Rounds');
    expect(start).toBeEnabled();
    fireEvent.change(rounds, { target: { value: '010' } });
    expect(start).toBeEnabled();
    fireEvent.change(rounds, { target: { value: '' } });
    expect(start).toBeEnabled();
    for (const label of ['Rounds', 'Max number', 'Turn seconds']) {
      const input = screen.getByLabelText(label);
      for (const value of ['1e', '1.5', '-1']) {
        fireEvent.change(input, { target: { value } });
        expect(screen.getByRole('alert')).toBeInTheDocument();
        expect(start).toBeDisabled();
        expect(screen.getByText(/unsaved changes/i)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
        expect(update).not.toHaveBeenCalled();
      }
      fireEvent.change(input, {
        target: { value: label === 'Rounds' ? '10' : label === 'Max number' ? '9' : '' },
      });
    }
    fireEvent.change(rounds, { target: { value: '8' } });
    expect(start).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    rerender(<LobbyView {...props} room={{ ...room, config: { rounds: 8 } }} />);
    expect(start).toBeEnabled();
  });

  it('requires valid seconds when the Thirteen timer is enabled and ignores them when off', () => {
    const update = vi.fn();
    const players = ['p1', 'p2', 'p3', 'p4'].map((id) => ({
      id,
      name: id,
      connected: true,
      isBot: false,
    }));
    render(
      <LobbyView
        room={makeLobby({ gameId: 'thirteen', players })}
        playerId="p1"
        onStart={vi.fn()}
        starting={false}
        startError={null}
        onUpdateSettings={update}
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );
    const start = screen.getByRole('button', { name: 'Start game' });
    const toggle = screen.getByLabelText(/Turn timer/i);
    fireEvent.click(toggle);
    for (const value of ['', '1e', '30.5']) {
      fireEvent.change(screen.getByLabelText('Seconds per turn'), { target: { value } });
      expect(screen.getByRole('alert')).toBeInTheDocument();
      expect(start).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
      expect(update).not.toHaveBeenCalled();
    }
    fireEvent.click(toggle);
    expect(start).toBeEnabled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lets host edit and save Challenge 24 settings and shows server errors', () => {
    const onUpdateSettings = vi.fn();
    render(
      <LobbyView
        room={makeLobby({
          gameId: 'challenge24',
          turnMs: 120_000,
          config: { rounds: 8, maxNumber: 10 },
        })}
        playerId="p1"
        onStart={vi.fn()}
        starting={false}
        startError={null}
        onUpdateSettings={onUpdateSettings}
        settingsError="Invalid rounds"
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    const roundsInput = screen.getByLabelText('Rounds');
    const maxInput = screen.getByLabelText('Max number');
    const turnInput = screen.getByLabelText('Turn seconds');
    expect(roundsInput).toHaveValue('8');
    expect(maxInput).toHaveValue('10');
    expect(turnInput).toHaveValue('120');
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid rounds');

    fireEvent.change(roundsInput, { target: { value: '15' } });
    fireEvent.change(maxInput, { target: { value: '13' } });
    fireEvent.change(turnInput, { target: { value: '60' } });
    expect(onUpdateSettings).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(onUpdateSettings).toHaveBeenCalledWith({
      config: { rounds: 15, maxNumber: 13 },
      turnSeconds: 60,
    });
  });

  it('shows Challenge 24 defaults when config is unset and read-only text for non-hosts', () => {
    render(
      <LobbyView
        room={makeLobby({
          gameId: 'challenge24',
          turnMs: 90_000,
          players: [
            { id: 'p1', name: 'Alice', connected: true, isBot: false },
            { id: 'p2', name: 'Bob', connected: true, isBot: false },
          ],
        })}
        playerId="p2"
        onStart={vi.fn()}
        starting={false}
        startError={null}
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save settings' })).toBeNull();
    expect(screen.getByText(/10/)).toBeInTheDocument();
    expect(screen.getByText(/Max number: 9\b/)).toBeInTheDocument();
    expect(screen.getByText(/90s/)).toBeInTheDocument();
  });

  it('lets host toggle and save Thirteen turn timer', () => {
    const onUpdateSettings = vi.fn();
    render(
      <LobbyView
        room={makeLobby({ gameId: 'thirteen' })}
        playerId="p1"
        onStart={vi.fn()}
        starting={false}
        startError={null}
        onUpdateSettings={onUpdateSettings}
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );

    const toggle = screen.getByLabelText(/Turn timer/i);
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    const secondsInput = screen.getByLabelText('Seconds per turn');
    fireEvent.change(secondsInput, { target: { value: '45' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(onUpdateSettings).toHaveBeenCalledWith({ turnSeconds: 45 });

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(onUpdateSettings).toHaveBeenCalledWith({});
  });

  it('shows read-only Thirteen settings for non-hosts', () => {
    render(
      <LobbyView
        room={makeLobby({
          gameId: 'thirteen',
          turnMs: 30_000,
          players: [
            { id: 'p1', name: 'Alice', connected: true, isBot: false },
            { id: 'p2', name: 'Bob', connected: true, isBot: false },
          ],
        })}
        playerId="p2"
        onStart={vi.fn()}
        starting={false}
        startError={null}
        onCopied={vi.fn()}
        onLeave={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Save settings' })).toBeNull();
    expect(screen.getByText(/30s/)).toBeInTheDocument();
  });
});

it('keeps settings and start after the roster in the lobby reading order', () => {
  render(
    <LobbyView
      room={makeLobby()}
      playerId="p1"
      onStart={vi.fn()}
      starting={false}
      startError={null}
      onCopied={vi.fn()}
      onLeave={vi.fn()}
    />,
  );
  const roster = screen.getByRole('heading', { name: 'Players' });
  const settings = screen.getByRole('heading', { name: 'Settings' });
  const start = screen.getByRole('button', { name: 'Start game' });
  expect(roster.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(settings.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
