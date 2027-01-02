// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Challenge24View } from '@party-games/challenge24';
import type { LobbyInfo } from '@party-games/platform';
import { AppHeader } from './AppHeader.js';
import { Challenge24Screen } from './Challenge24Screen.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.reduceMotion;
  delete document.documentElement.dataset.readableCards;
});

describe('Preferences', () => {
  it('opens a dialog with theme, sound, motion, readable cards, and keyboard shortcuts', () => {
    render(
      <MemoryRouter>
        <AppHeader compact />
      </MemoryRouter>,
    );

    const trigger = screen.getByRole('button', { name: 'Preferences' });
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Preferences' });
    expect(dialog).toBeVisible();

    fireEvent.change(within(dialog).getByLabelText('Theme'), { target: { value: 'light' } });
    expect(document.documentElement.dataset.theme).toBe('light');

    const mute = within(dialog).getByRole('button', { name: 'Mute sound' });
    expect(mute).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(mute);
    expect(mute).toHaveAttribute('aria-pressed', 'true');

    const turnAlerts = within(dialog).getByLabelText('Turn alerts');
    const soundEffects = within(dialog).getByLabelText('Sound effects');
    expect(turnAlerts).toBeChecked();
    expect(soundEffects).toBeChecked();
    fireEvent.click(turnAlerts);
    fireEvent.click(soundEffects);
    expect(turnAlerts).not.toBeChecked();
    expect(soundEffects).not.toBeChecked();

    fireEvent.change(within(dialog).getByLabelText('Reduce motion'), {
      target: { value: 'reduce' },
    });
    expect(document.documentElement.dataset.reduceMotion).toBe('true');

    const readable = within(dialog).getByLabelText('Readable cards');
    fireEvent.click(readable);
    expect(document.documentElement.dataset.readableCards).toBe('true');

    expect(within(dialog).getByText('Keyboard shortcuts')).toBeInTheDocument();
    expect(within(dialog).getByText(/Challenge 24/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/Game 13/i)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Preferences' })).not.toBeInTheDocument();
  });

  it('keeps a half-built Challenge 24 expression intact while the dialog is open and closed with Escape', () => {
    const room: LobbyInfo = {
      code: 'ABCD',
      gameId: 'challenge24',
      host: 'p1',
      players: [{ id: 'p1', name: 'Alice', avatar: '🐱', connected: true, isBot: false }],
      started: true,
      version: 1,
    };
    const view: Challenge24View = {
      players: ['p1'],
      hand: [1, 2, 3, 4],
      round: 0,
      rounds: 5,
      pool: 0,
      wins: { p1: 0 },
      over: false,
    };
    const onSubmitAnswer = vi.fn(async () => ({ ok: true }));

    render(
      <MemoryRouter>
        <AppHeader compact />
        <Challenge24Screen
          room={room}
          playerId="p1"
          view={view}
          version={1}
          bumpedPlayerId={null}
          onSubmitAnswer={onSubmitAnswer}
        />
      </MemoryRouter>,
    );

    // Build part of an expression: 1 +
    fireEvent.click(screen.getByTestId('number-tile-0'));
    fireEvent.click(screen.getByRole('button', { name: 'Plus' }));
    expect(screen.getByTestId('expression-bar')).toHaveTextContent('1 +');

    // Open Preferences and press keys that Challenge24Screen handles on window.
    fireEvent.click(screen.getByRole('button', { name: 'Preferences' }));
    const dialog = screen.getByRole('dialog', { name: 'Preferences' });
    fireEvent.keyDown(dialog, { key: 'Backspace' });
    fireEvent.keyDown(dialog, { key: '+' });
    fireEvent.keyDown(dialog, { key: 'Enter' });
    fireEvent.keyDown(dialog, { key: 'Escape' });
    // jsdom does not turn Escape into the dialog's native cancel; the e2e spec presses the real key.
    fireEvent(dialog, new Event('cancel', { cancelable: true }));

    expect(screen.queryByRole('dialog', { name: 'Preferences' })).not.toBeInTheDocument();
    expect(onSubmitAnswer).not.toHaveBeenCalled();
    expect(screen.getByTestId('expression-bar')).toHaveTextContent('1 +');
  });
});
