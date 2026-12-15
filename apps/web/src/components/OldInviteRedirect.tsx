import { Navigate, useSearchParams } from 'react-router-dom';

/** Old invite links (/join/<token>?room=CODE) still get people to their room. */
export function OldInviteRedirect() {
  const room = useSearchParams()[0].get('room') ?? '';
  // The value comes from the URL, so only a plain code may become a path.
  return <Navigate to={/^[a-z]{4}$/i.test(room) ? `/r/${room.toUpperCase()}` : '/'} replace />;
}
