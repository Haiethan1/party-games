import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { Socket } from 'socket.io-client';
import { clearSession, loadSession } from './auth.js';
import { createGameSocket } from './socket.js';

interface SocketContextValue {
  socket: Socket;
  connected: boolean;
  everConnected: boolean;
  authRejected: boolean;
  refreshSocketAuth: () => void;
}

const RoomSocketContext = createContext<SocketContextValue | null>(null);

/** Provides a single auto-reconnecting Socket.IO client across routes. */
export function RoomSocketProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const pathnameRef = useRef(location.pathname);
  pathnameRef.current = location.pathname;

  const [socket] = useState<Socket>(() => createGameSocket());
  const [connected, setConnected] = useState<boolean>(() => socket.connected);
  const [everConnected, setEverConnected] = useState<boolean>(() => socket.connected);
  const [authRejected, setAuthRejected] = useState(false);

  const refreshSocketAuth = useCallback(() => {
    const token = loadSession()?.token;
    socket.auth = token ? { token } : {};
    setAuthRejected(false);
    socket.disconnect();
    socket.connect();
  }, [socket]);

  useEffect(() => {
    const onConnect = () => {
      setConnected(true);
      setEverConnected(true);
      setAuthRejected(false);
    };
    const onDisconnect = (reason?: string) => {
      setConnected(false);
      // Socket.IO stays down after a server-side drop (logged in elsewhere, shutdown): retry,
      // which either reconnects or reports the login as over.
      if (reason === 'io server disconnect') {
        const token = loadSession()?.token;
        socket.auth = token ? { token } : {};
        socket.connect();
      }
    };
    const onConnectError = (err: Error) => {
      if (err?.message === 'unauthorized') {
        clearSession();
        setAuthRejected(true);
        socket.disconnect();
        const path = pathnameRef.current;
        if (path !== '/' && !path.startsWith('/join/')) {
          void navigateRef.current('/', { replace: true });
        }
      }
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);

    if (!socket.connected) {
      socket.connect();
    } else {
      setConnected(true);
      setEverConnected(true);
    }

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.disconnect();
    };
  }, [socket]);

  return (
    <RoomSocketContext.Provider
      value={{ socket, connected, everConnected, authRejected, refreshSocketAuth }}
    >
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
