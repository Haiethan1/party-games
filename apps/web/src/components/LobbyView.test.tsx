// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import type { LobbyInfo } from '@party-games/platform';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LobbyView } from './LobbyView.js';

afterEach(() => {
  cleanup();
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

    fireEvent.click(addBtn);
    expect(onAddBot).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Bot 1' }));
    expect(onRemoveBot).toHaveBeenCalledWith('p2');

    // Fill to 4 players (1 human + 3 bots) -> Start game enabled, Add bot disabled
    rerender(
      <LobbyView
        room={makeLobby({
          players: [
            { id: 'p1', name: 'Alice', connected: true, isBot: false },
            { id: 'p2', name: 'Bot 1', connected: true, isBot: true },
            { id: 'p3', name: 'Bot 2', connected: true, isBot: true },
            { id: 'p4', name: 'Bot 3', connected: true, isBot: true },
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
  const view = (inviteUrl: string, onCopied = vi.fn()) =>
    render(
      <LobbyView
        room={makeLobby()}
        playerId="p1"
        onStart={vi.fn()}
        starting={false}
        startError={null}
        inviteUrl={inviteUrl}
        onCopied={onCopied}
        onLeave={vi.fn()}
      />,
    );

  it('copies the invite url it is given', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const onCopied = vi.fn();
    view('http://x/join/t?room=ABCD', onCopied);

    fireEvent.click(screen.getByRole('button', { name: 'Copy invite link' }));

    await screen.findByRole('button', { name: 'Copied link' });
    expect(writeText).toHaveBeenCalledWith('http://x/join/t?room=ABCD');
    expect(onCopied).toHaveBeenCalled();
  });

  it('shows the link to copy by hand when the clipboard is unavailable', async () => {
    Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: undefined });
    const onCopied = vi.fn();
    view('http://x/join/t?room=ABCD', onCopied);

    fireEvent.click(screen.getByRole('button', { name: 'Copy invite link' }));

    expect(await screen.findByLabelText('Invite link')).toHaveValue('http://x/join/t?room=ABCD');
    expect(onCopied).not.toHaveBeenCalled();
  });
});
