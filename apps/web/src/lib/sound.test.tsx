// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppHeader } from '../components/AppHeader.js';
import { saveSoundEffects, saveTurnAlerts } from './settings.js';
import { playCues, setMuted } from './sound.js';

function openPreferences() {
  fireEvent.click(screen.getByRole('button', { name: 'Preferences' }));
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('sound', () => {
  it('remembers mute across header remounts', () => {
    const header = () => (
      <MemoryRouter>
        <AppHeader compact />
      </MemoryRouter>
    );
    const view = render(header());
    openPreferences();
    fireEvent.click(screen.getByRole('button', { name: 'Mute sound' }));
    view.unmount();
    render(header());
    openPreferences();
    expect(screen.getByRole('button', { name: 'Mute sound' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
  it('does not create audio when muted or the context is not running', () => {
    const starts: number[] = [];
    const frequencies: number[] = [];
    const peaks: number[] = [];
    const oscillators: { type: string }[] = [];
    const oscillator = vi.fn(() => {
      const node = {
        type: '',
        frequency: { setValueAtTime: (value: number) => frequencies.push(value) },
        connect: vi.fn(),
        start: (at: number) => starts.push(at),
        stop: vi.fn(),
      };
      oscillators.push(node);
      return node;
    });
    const status = { state: 'running' };
    class AudioMock {
      get state() {
        return status.state;
      }
      resume = vi.fn();
      createOscillator = oscillator;
      currentTime = 10;
      destination = {};
      createGain = () => ({
        gain: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: (value: number) => peaks.push(value),
        },
        connect: vi.fn(),
      });
    }
    vi.stubGlobal('AudioContext', AudioMock);
    setMuted(true);
    fireEvent.keyDown(window, { key: 'a' });
    playCues(['chop']);
    status.state = 'suspended';
    setMuted(false);
    playCues(['turn']);
    expect(oscillator).not.toHaveBeenCalled();
    status.state = 'running';
    playCues(['chop', 'turn']);
    expect(starts).toEqual([10, 10.075, 10.35, 10.424999999999999]);
    expect(frequencies).toEqual([220, 90, 660, 880]);
    expect(oscillators.map((node) => node.type)).toEqual(['sawtooth', 'sawtooth', 'sine', 'sine']);
    expect(peaks.filter((value) => value === 0.15)).toHaveLength(4);
  });

  it('filters turn alerts and sound effects independently before scheduling timing', async () => {
    vi.resetModules();
    const { playCues: playCuesFresh, setMuted: setMutedFresh } = await import('./sound.js');
    const starts: number[] = [];
    const frequencies: number[] = [];
    const oscillator = vi.fn(() => ({
      type: '',
      frequency: { setValueAtTime: (value: number) => frequencies.push(value) },
      connect: vi.fn(),
      start: (at: number) => starts.push(at),
      stop: vi.fn(),
    }));
    class AudioMock {
      state = 'running';
      resume = vi.fn();
      createOscillator = oscillator;
      currentTime = 20;
      destination = {};
      createGain = () => ({
        gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn(),
      });
    }
    vi.stubGlobal('AudioContext', AudioMock);
    setMutedFresh(false);
    fireEvent.keyDown(window, { key: 'a' });

    // Only turn alerts on: sound effects removed before scheduling, so 'turn' starts at currentTime.
    saveSoundEffects(false);
    saveTurnAlerts(true);
    playCuesFresh(['chop', 'turn']);
    expect(frequencies).toEqual([660, 880]);
    expect(starts).toEqual([20, 20.075]);

    // Only sound effects on: turn cue removed before scheduling.
    frequencies.length = 0;
    starts.length = 0;
    saveTurnAlerts(false);
    saveSoundEffects(true);
    playCuesFresh(['turn', 'chop']);
    expect(frequencies).toEqual([220, 90]);
    expect(starts).toEqual([20, 20.075]);

    // Both off: nothing scheduled even when master mute is off.
    oscillator.mockClear();
    saveTurnAlerts(false);
    saveSoundEffects(false);
    playCuesFresh(['turn', 'chop']);
    expect(oscillator).not.toHaveBeenCalled();

    // Master mute overrides both toggles.
    saveTurnAlerts(true);
    saveSoundEffects(true);
    setMutedFresh(true);
    playCuesFresh(['turn', 'chop']);
    expect(oscillator).not.toHaveBeenCalled();
  });
});
