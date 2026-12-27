// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it } from 'vitest';
import { OldInviteRedirect } from './OldInviteRedirect.js';

afterEach(cleanup);

it.each([
  ['/join/tok?room=abcd', 'room page'],
  ['/join/tok?room=../x', 'hub page'],
  ['/join/tok', 'hub page'],
])('sends %s to the %s', (from, expected) => {
  render(
    <MemoryRouter initialEntries={[from]}>
      <Routes>
        <Route path="/join/:invite" element={<OldInviteRedirect />} />
        <Route path="/r/ABCD" element={<div>room page</div>} />
        <Route path="/" element={<div>hub page</div>} />
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.getByText(expected)).toBeInTheDocument();
});
