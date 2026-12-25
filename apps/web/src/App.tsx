import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { OldInviteRedirect } from './components/OldInviteRedirect.js';
import { RoomSocketProvider } from './lib/RoomSocketContext.js';
import { HubPage } from './pages/HubPage.js';
import { KitShowcasePage } from './pages/KitShowcasePage.js';
import { RoomPage } from './pages/RoomPage.js';

export function App() {
  return (
    <BrowserRouter>
      <RoomSocketProvider>
        <Routes>
          <Route path="/" element={<HubPage />} />
          <Route path="/join/:invite" element={<OldInviteRedirect />} />
          <Route path="/r/:code" element={<RoomPage />} />
          {import.meta.env.DEV ? <Route path="/kit" element={<KitShowcasePage />} /> : null}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <footer className="px-4 pb-2 text-center text-xs text-(--pg-text-muted)">
          Points are for fun only and have no cash value.
        </footer>
      </RoomSocketProvider>
    </BrowserRouter>
  );
}
