import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { RoomSocketProvider } from './lib/RoomSocketContext.js';
import { HubPage } from './pages/HubPage.js';
import { JoinPage } from './pages/JoinPage.js';
import { KitShowcasePage } from './pages/KitShowcasePage.js';
import { RoomPage } from './pages/RoomPage.js';

export function App() {
  return (
    <BrowserRouter>
      <RoomSocketProvider>
        <Routes>
          <Route path="/" element={<HubPage />} />
          <Route path="/join/:invite" element={<JoinPage />} />
          <Route path="/r/:code" element={<RoomPage />} />
          {import.meta.env.DEV ? <Route path="/kit" element={<KitShowcasePage />} /> : null}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </RoomSocketProvider>
    </BrowserRouter>
  );
}
