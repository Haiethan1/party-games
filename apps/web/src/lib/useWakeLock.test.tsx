// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useWakeLock } from './useWakeLock.js';

function Harness({ active }: { active: boolean }) {
  useWakeLock(active);
  return null;
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function stubWakeLock(request: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: { request },
  });
}

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, 'wakeLock');
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('useWakeLock', () => {
  it('requests wake lock only when active', () => {
    const sentinel = { release: vi.fn().mockResolvedValue(undefined) };
    const request = vi.fn().mockResolvedValue(sentinel);
    stubWakeLock(request);

    const { rerender } = render(<Harness active={false} />);
    expect(request).not.toHaveBeenCalled();

    rerender(<Harness active={true} />);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('screen');
  });

  it('releases wake lock when active flips false', async () => {
    const sentinel = { release: vi.fn().mockResolvedValue(undefined) };
    const request = vi.fn().mockResolvedValue(sentinel);
    stubWakeLock(request);

    const { rerender } = render(<Harness active={true} />);
    await act(async () => {});

    rerender(<Harness active={false} />);
    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });

  it('releases wake lock on unmount', async () => {
    const sentinel = { release: vi.fn().mockResolvedValue(undefined) };
    const request = vi.fn().mockResolvedValue(sentinel);
    stubWakeLock(request);

    const { unmount } = render(<Harness active={true} />);
    await act(async () => {});

    unmount();
    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });

  it('re-requests wake lock on visible visibilitychange', async () => {
    const sentinel = { release: vi.fn().mockResolvedValue(undefined) };
    const request = vi.fn().mockResolvedValue(sentinel);
    stubWakeLock(request);

    render(<Harness active={true} />);
    await act(async () => {});
    expect(request).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(request).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith('screen');
  });

  it('releases sentinel if request resolves after unmount', async () => {
    const deferred = createDeferred<{ release: ReturnType<typeof vi.fn> }>();
    const request = vi.fn().mockReturnValue(deferred.promise);
    stubWakeLock(request);

    const { unmount } = render(<Harness active={true} />);
    expect(request).toHaveBeenCalledTimes(1);

    unmount();

    const sentinel = { release: vi.fn().mockResolvedValue(undefined) };
    await act(async () => {
      deferred.resolve(sentinel);
      await deferred.promise;
    });
    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });

  it('does not leak sentinels when multiple requests are in flight', async () => {
    const first = createDeferred<{ release: ReturnType<typeof vi.fn> }>();
    const second = createDeferred<{ release: ReturnType<typeof vi.fn> }>();
    const request = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    stubWakeLock(request);

    const { unmount } = render(<Harness active={true} />);

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(request).toHaveBeenCalledTimes(2);

    const sentinel1 = { release: vi.fn().mockResolvedValue(undefined) };
    const sentinel2 = { release: vi.fn().mockResolvedValue(undefined) };

    await act(async () => {
      first.resolve(sentinel1);
      await first.promise;
    });
    expect(sentinel1.release).toHaveBeenCalledTimes(1);

    await act(async () => {
      second.resolve(sentinel2);
      await second.promise;
    });
    expect(sentinel2.release).not.toHaveBeenCalled();

    unmount();
    expect(sentinel2.release).toHaveBeenCalledTimes(1);
  });

  it('does not throw when wakeLock API is missing or request/release rejects', async () => {
    const { unmount: unmountMissing } = render(<Harness active={true} />);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    unmountMissing();

    const rejectingRequest = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    stubWakeLock(rejectingRequest);
    const { unmount: unmountRejectedReq } = render(<Harness active={true} />);
    await act(async () => {});
    unmountRejectedReq();

    const sentinel = { release: vi.fn().mockRejectedValue(new Error('ReleaseFailed')) };
    const okRequest = vi.fn().mockResolvedValue(sentinel);
    stubWakeLock(okRequest);
    const { unmount: unmountRejectedRel } = render(<Harness active={true} />);
    await act(async () => {});
    unmountRejectedRel();
    await act(async () => {});
    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });
});
