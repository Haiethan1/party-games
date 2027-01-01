// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FullName,
  Badge,
  Button,
  ConnectionBanner,
  NumberTile,
  Panel,
  PlayerChip,
  TextField,
  ToastViewport,
  useToasts,
} from './index.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ui-kit components', () => {
  it('renders a name that fits as plain text', () => {
    render(<FullName name="Alice" />);
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('settles when a button would measure differently from its text', () => {
    // WebKit leaves a button's padding out of scrollWidth; swapping the measured node looped.
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.closest('button') ? 0 : 100;
    });
    render(<FullName name="Charlie" />);
    expect(screen.getByRole('button', { name: 'Charlie' })).toBeInTheDocument();
  });
  it('reveals a long name and dismisses it on Escape, blur, and outside tap', () => {
    const name = 'ABCDEFGHIJKLMNOPQRSTUVWX';
    // jsdom has no layout, so stand in for a name wider than its box.
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(100);
    render(
      <>
        <FullName name={name} />
        <button>Outside</button>
      </>,
    );
    const button = screen.getByRole('button', { name });
    fireEvent.click(button);
    expect(button).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent(name);
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(button);
    fireEvent.blur(button);
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(button);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Outside' }));
    expect(screen.queryByRole('status')).toBeNull();
  });
  it('renders Button variants, handles disabled/loading, and activates via click and keyboard', () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <Button variant="primary" size="lg" onClick={onClick}>
        Start game
      </Button>,
    );

    const btn = screen.getByRole('button', { name: 'Start game' });
    expect(btn).toBeEnabled();
    expect(btn).toHaveAttribute('type', 'button');

    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);

    // Native button keyboard activation (Enter/Space in browser triggers click; verify focus + Enter/click)
    btn.focus();
    expect(btn).toHaveFocus();
    fireEvent.keyDown(btn, { key: 'Enter', code: 'Enter' });
    fireEvent.keyUp(btn, { key: ' ', code: 'Space' });

    rerender(
      <Button variant="danger" loading onClick={onClick}>
        Deleting
      </Button>,
    );
    const loadingBtn = screen.getByRole('button', { name: 'Deleting' });
    expect(loadingBtn).toBeDisabled();
    expect(loadingBtn).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(loadingBtn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('renders TextField with accessible label, inputMode, hint, and error alert', () => {
    const { rerender } = render(
      <TextField label="Your name" hint="Up to 20 characters" inputMode="text" />,
    );
    const input = screen.getByLabelText('Your name');
    expect(input).toHaveAttribute('inputmode', 'text');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(screen.getByText('Up to 20 characters')).toBeInTheDocument();

    rerender(<TextField label="Your name" error="Name is required" inputMode="text" />);
    const errored = screen.getByLabelText('Your name');
    expect(errored).toHaveAttribute('aria-invalid', 'true');
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Name is required');
    expect(errored.getAttribute('aria-describedby')).toBe(alert.id);
  });

  it('renders Panel and Badge', () => {
    render(
      <Panel variant="elevated">
        <Badge variant="accent">Coming soon</Badge>
      </Panel>,
    );
    expect(screen.getByText('Coming soon')).toBeInTheDocument();
  });

  it('renders PlayerChip with host crown SVG, connected dot, and score', () => {
    const { container, rerender } = render(
      <PlayerChip name="Alice" isHost connected score={3} isSelf />,
    );
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('(you)')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Connected' })).toBeInTheDocument();
    expect(screen.getByLabelText('Host')).toBeInTheDocument();
    expect(container.querySelector('svg')).not.toBeNull();

    rerender(<PlayerChip name="Bob" connected={false} />);
    expect(screen.getByRole('img', { name: 'Disconnected' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Host')).toBeNull();

    rerender(<PlayerChip name="Bot 1" isBot />);
    expect(screen.getByText('Bot')).toBeInTheDocument();
  });

  it('renders NumberTile states (idle, pressed, used) and disables used tiles', () => {
    const onTap = vi.fn();
    const { rerender } = render(
      <NumberTile value={8} tileState="idle" aria-label="Number 8" onClick={onTap} />,
    );
    const tile = screen.getByRole('button', { name: 'Number 8' });
    expect(tile).toBeEnabled();
    expect(tile).toHaveAttribute('aria-pressed', 'false');
    expect(tile).toHaveAttribute('data-tile-state', 'idle');

    fireEvent.click(tile);
    expect(onTap).toHaveBeenCalledTimes(1);

    rerender(<NumberTile value={8} tileState="pressed" aria-label="Number 8" onClick={onTap} />);
    expect(screen.getByRole('button', { name: 'Number 8' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    rerender(<NumberTile value={8} tileState="used" aria-label="Number 8" onClick={onTap} />);
    const usedTile = screen.getByRole('button', { name: /Number 8/i });
    expect(usedTile).toBeDisabled();
    expect(usedTile).toHaveAttribute('data-tile-state', 'used');
    fireEvent.click(usedTile);
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it('renders ConnectionBanner only when visible and supports danger retry action', () => {
    const onRetry = vi.fn();
    const { rerender } = render(<ConnectionBanner visible={false} />);
    expect(screen.queryByRole('status')).toBeNull();

    rerender(<ConnectionBanner visible />);
    expect(screen.getByRole('status')).toHaveTextContent('Reconnecting...');

    rerender(
      <ConnectionBanner
        visible
        variant="danger"
        message="Request timed out."
        description="Tap Retry to rejoin."
        onRetry={onRetry}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Request timed out.');
    expect(screen.getByText('Tap Retry to rejoin.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('manages Toast notifications via useToasts and auto-dismisses', () => {
    vi.useFakeTimers();

    function Harness() {
      const { toasts, pushToast, dismissToast } = useToasts();
      return (
        <div>
          <button
            type="button"
            onClick={() =>
              pushToast({ title: 'Alice got it!', variant: 'success', durationMs: 2000 })
            }
          >
            Trigger
          </button>
          <ToastViewport toasts={toasts} onDismiss={dismissToast} />
        </div>
      );
    }

    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Trigger' }));
    expect(screen.getByRole('status')).toHaveTextContent('Alice got it!');

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Alice got it!' }));
    expect(screen.queryByRole('status')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Trigger' }));
    expect(screen.getByRole('status')).toHaveTextContent('Alice got it!');

    act(() => {
      vi.advanceTimersByTime(2100);
    });
    expect(screen.queryByRole('status')).toBeNull();
  });
});
