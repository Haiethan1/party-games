import { useEffect } from 'react';

/** Keep the screen awake while `active` is true via the Screen Wake Lock API. */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;

    let cancelled = false;
    let latestRequestId = 0;
    let sentinel: WakeLockSentinel | null = null;

    const acquire = () => {
      const requestId = ++latestRequestId;
      navigator.wakeLock
        .request('screen')
        .then((next) => {
          if (cancelled || requestId !== latestRequestId) {
            next.release().catch(() => {});
            return;
          }
          if (sentinel && sentinel !== next) {
            sentinel.release().catch(() => {});
          }
          sentinel = next;
        })
        .catch(() => {});
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') acquire();
    };

    acquire();
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      sentinel?.release().catch(() => {});
      sentinel = null;
    };
  }, [active]);
}
