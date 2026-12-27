import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Socket } from 'socket.io-client';
import { clearReportSocket, setReportSocket } from './report.js';
import { createGameSocket } from './socket.js';

interface SocketContextValue {
  socket: Socket;
  connected: boolean;
  everConnected: boolean;
}

const RoomSocketContext = createContext<SocketContextValue | null>(null);

/** Provides a single auto-reconnecting Socket.IO client across routes. */
export function RoomSocketProvider({ children }: { children: ReactNode }) {
  const [socket] = useState<Socket>(() => createGameSocket());
  const [connected, setConnected] = useState<boolean>(() => socket.connected);
  const [everConnected, setEverConnected] = useState<boolean>(() => socket.connected);
  useEffect(() => {
    setReportSocket(socket);
    const onConnect = () => {
      setConnected(true);
      setEverConnected(true);
    };
    const onDisconnect = (reason?: string) => {
      setConnected(false);
      // Socket.IO stays down after a server-side drop (shutdown), so retry.
      if (reason === 'io server disconnect') socket.connect();
    };
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);

    if (!socket.connected) {
      socket.connect();
    } else {
      setConnected(true);
      setEverConnected(true);
    }

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.disconnect();
      clearReportSocket(socket);
    };
  }, [socket]);

  return (
    <RoomSocketContext.Provider value={{ socket, connected, everConnected }}>
      {children}
    </RoomSocketContext.Provider>
  );
}

/** Access the shared Socket.IO client and connection state. */
export function useRoomSocket(): SocketContextValue {
  const ctx = useContext(RoomSocketContext);
  if (!ctx) {
    throw new Error('useRoomSocket must be used within RoomSocketProvider');
  }
  return ctx;
}
