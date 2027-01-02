// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { AppHeader } from './AppHeader.js';

afterEach(() => {
  cleanup();
});

describe('AppHeader', () => {
  it('places the hero Preferences trigger in a top-right utility position, not between title and subtitle', () => {
    render(
      <MemoryRouter>
        <AppHeader subtitle="Pick a table." />
      </MemoryRouter>,
    );
    const trigger = screen.getByRole('button', { name: 'Preferences' });
    const title = screen.getByRole('heading', { name: 'Party Games' });
    const subtitle = screen.getByText('Pick a table.');

    // Preferences trigger appears before title and subtitle in DOM order (top-right utility row)
    expect(trigger.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(title.compareDocumentPosition(subtitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(trigger.parentElement).toHaveClass('justify-between');

    fireEvent.click(trigger);
    expect(screen.getByRole('combobox', { name: 'Theme' })).toBeInTheDocument();
  });

  it('uses an SVG icon instead of emoji for the compact mute button inside Preferences', () => {
    render(
      <MemoryRouter>
        <AppHeader compact />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Preferences' }));
    const muteBtn = screen.getByRole('button', { name: 'Mute sound' });
    expect(muteBtn.querySelector('svg')).toBeInTheDocument();
    expect(muteBtn.textContent).toBe('');
  });

  it('links the Party Games title to "/" in both hero and compact modes', () => {
    const { rerender } = render(
      <MemoryRouter>
        <AppHeader />
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'Party Games' })).toHaveAttribute('href', '/');

    rerender(
      <MemoryRouter>
        <AppHeader compact />
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'Party Games' })).toHaveAttribute('href', '/');
  });
});
