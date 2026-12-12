import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { RoomSocketProvider } from './lib/RoomSocketContext.js';
import { HubPage } from './pages/HubPage.js';
import { KitShowcasePage } from './pages/KitShowcasePage.js';
import { RoomPage } from './pages/RoomPage.js';

export function App() {
  return (
    <RoomSocketProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<HubPage />} />
          <Route path="/r/:code" element={<RoomPage />} />
          {import.meta.env.DEV ? <Route path="/kit" element={<KitShowcasePage />} /> : null}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </RoomSocketProvider>
  );
}
