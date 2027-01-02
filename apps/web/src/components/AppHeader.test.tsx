// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { AppHeader } from './AppHeader.js';

afterEach(() => {
  cleanup();
});

describe('AppHeader', () => {
  it('places the hero theme picker in a top-right utility position, not between title and subtitle', () => {
    render(
      <MemoryRouter>
        <AppHeader subtitle="Pick a table." />
      </MemoryRouter>,
    );
    const picker = screen.getByRole('combobox', { name: 'Theme' });
    const title = screen.getByRole('heading', { name: 'Party Games' });
    const subtitle = screen.getByText('Pick a table.');

    // Theme picker appears before title and subtitle in DOM order (top-right utility row)
    expect(picker.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(title.compareDocumentPosition(subtitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(picker.closest('label')?.parentElement).toHaveClass('justify-between');
  });

  it('uses an SVG icon instead of emoji for the compact mute button', () => {
    render(
      <MemoryRouter>
        <AppHeader compact />
      </MemoryRouter>,
    );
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
