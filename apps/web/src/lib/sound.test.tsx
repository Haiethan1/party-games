// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppHeader } from '../components/AppHeader.js';
import { playCues, setMuted } from './sound.js';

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
    fireEvent.click(screen.getByRole('button', { name: 'Mute sound' }));
    view.unmount();
    render(header());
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
    frequencies.length = 0;
    playCues(['otherTurn']);
    expect(frequencies).toEqual([330]);
    expect(frequencies).not.toContain(660);
    expect(frequencies).not.toContain(880);
  });
});
