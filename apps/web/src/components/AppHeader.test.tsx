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
