// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Card } from './Card.js';
import { Hand } from './Hand.js';
import { compareThirteenByRank, createDeck, makeCard, type PlayingCard } from './model.js';
import { StagingTray } from './StagingTray.js';

afterEach(() => {
  cleanup();
});

describe('Card', () => {
  it('renders accessible label, distinct suit shapes/colors, selected, disabled, and face-down states', () => {
    const onClick = vi.fn();
    const aceSpades = makeCard('A', 'spades');
    const tenHearts = makeCard('10', 'hearts');

    const { container, rerender } = render(
      <Card card={aceSpades} selected={false} onClick={onClick} />,
    );

    const spadeBtn = screen.getByRole('button', { name: 'Ace of spades' });
    expect(spadeBtn).toHaveAttribute('aria-pressed', 'false');
    expect(spadeBtn).toHaveAttribute('data-suit', 'spades');
    expect(container.querySelector('[data-suit-icon="spades"]')).not.toBeNull();
    expect(spadeBtn.innerHTML).toContain('text-[#161a2e]');

    fireEvent.click(spadeBtn);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(<Card card={tenHearts} selected onClick={onClick} />);
    const heartBtn = screen.getByRole('button', { name: '10 of hearts' });
    expect(heartBtn).toHaveAttribute('aria-pressed', 'true');
    expect(heartBtn).toHaveAttribute('data-selected', 'true');
    expect(container.querySelector('[data-suit-icon="hearts"]')).not.toBeNull();
    expect(heartBtn.innerHTML).toContain('text-[#c91f3b]');

    rerender(<Card card={tenHearts} disabled onClick={onClick} />);
    const disabledBtn = screen.getByRole('button', { name: '10 of hearts' });
    expect(disabledBtn).toBeDisabled();
    fireEvent.click(disabledBtn);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(<Card card={aceSpades} faceDown interactive={false} />);
    const hidden = screen.getByRole('img', { name: 'Face-down card' });
    expect(hidden).toHaveAttribute('data-face-down', 'true');
    expect(hidden.textContent).toBe('');
  });
});

describe('Hand', () => {
  it('supports multi-select by tap and sorting via supplied comparator', () => {
    const cards = [makeCard('2', 'hearts'), makeCard('3', 'spades'), makeCard('A', 'clubs')];
    const onSelect = vi.fn();
    const onChange = vi.fn();

    render(
      <Hand
        cards={cards}
        selectedIds={['3S']}
        onSelect={onSelect}
        onChange={onChange}
        comparator={compareThirteenByRank}
        sortLabel="Sort 13"
      />,
    );

    // Tap Ace of clubs -> multi-select adds it to existing selection
    fireEvent.click(screen.getByRole('button', { name: 'Ace of clubs' }));
    expect(onSelect).toHaveBeenCalledWith(['3S', 'AC']);

    // Tap already-selected 3 of spades -> deselects it
    fireEvent.click(screen.getByRole('button', { name: '3 of spades' }));
    expect(onSelect).toHaveBeenCalledWith([]);

    // Click Sort 13 button -> sorts 3S, AC, 2H
    fireEvent.click(screen.getByRole('button', { name: 'Sort 13' }));
    expect(onChange).toHaveBeenCalledWith([
      makeCard('3', 'spades'),
      makeCard('A', 'clubs'),
      makeCard('2', 'hearts'),
    ]);
  });

  it('reorders via keyboard buttons, Shift+Arrow keys, and pointer drag', () => {
    const initial = [makeCard('3', 'spades'), makeCard('4', 'clubs'), makeCard('5', 'hearts')];
    const onChangeSpy = vi.fn();

    function ControlledHand() {
      const [cards, setCards] = useState<PlayingCard[]>(initial);
      return (
        <Hand
          cards={cards}
          selectedIds={['4C']}
          onChange={(next) => {
            onChangeSpy(next);
            setCards(next);
          }}
        />
      );
    }

    render(<ControlledHand />);

    // Button alternative: move selected middle card left -> [4C, 3S, 5H]
    fireEvent.click(screen.getByRole('button', { name: 'Move card left' }));
    expect(onChangeSpy).toHaveBeenLastCalledWith([
      makeCard('4', 'clubs'),
      makeCard('3', 'spades'),
      makeCard('5', 'hearts'),
    ]);

    // Shift+ArrowRight on middle card (3S) moves it right -> [4C, 5H, 3S]
    const threeSpades = screen.getByRole('button', { name: '3 of spades' });
    fireEvent.keyDown(threeSpades, { key: 'ArrowRight', shiftKey: true });
    expect(onChangeSpy).toHaveBeenLastCalledWith([
      makeCard('4', 'clubs'),
      makeCard('5', 'hearts'),
      makeCard('3', 'spades'),
    ]);

    // Pointer drag: drag first card (4C) far right -> [5H, 3S, 4C]
    const fourClubs = screen.getByRole('button', { name: '4 of clubs' });
    const createPointer = (type: string, clientX: number) => {
      const evt = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 });
      Object.defineProperty(evt, 'pointerId', { value: 1 });
      Object.defineProperty(evt, 'pointerType', { value: 'mouse' });
      return evt;
    };
    fireEvent(fourClubs, createPointer('pointerdown', 0));
    fireEvent(window, createPointer('pointermove', 140));
    fireEvent(window, createPointer('pointerup', 140));

    expect(onChangeSpy).toHaveBeenLastCalledWith([
      makeCard('5', 'hearts'),
      makeCard('3', 'spades'),
      makeCard('4', 'clubs'),
    ]);
  });

  it('renders a full 13-card hand without throwing', () => {
    const thirteen = createDeck().slice(0, 13);
    render(<Hand cards={thirteen} />);
    expect(screen.getAllByRole('button')).toHaveLength(13);
  });
});

describe('StagingTray', () => {
  it('submits when fresh, clears, and refuses submit with Re-check state when version advances', () => {
    const staged = [makeCard('A', 'spades'), makeCard('A', 'hearts')];
    const onSubmit = vi.fn();
    const onClear = vi.fn();
    const onRecheck = vi.fn();

    const { rerender } = render(
      <StagingTray
        cards={staged}
        stateVersion={4}
        stagedAtVersion={4}
        onSubmit={onSubmit}
        onClear={onClear}
        onRecheck={onRecheck}
      />,
    );

    const tray = screen.getByTestId('staging-tray');
    expect(tray).toHaveAttribute('data-stale', 'false');

    const submitBtn = screen.getByRole('button', { name: 'Submit pre-move' });
    expect(submitBtn).toBeEnabled();
    fireEvent.click(submitBtn);
    expect(onSubmit).toHaveBeenCalledTimes(1);

    // Advance board stateVersion -> becomes stale with Re-check and blocks submit
    rerender(
      <StagingTray
        cards={staged}
        stateVersion={5}
        stagedAtVersion={4}
        onSubmit={onSubmit}
        onClear={onClear}
        onRecheck={onRecheck}
      />,
    );

    expect(screen.getByTestId('staging-tray')).toHaveAttribute('data-stale', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('v4 to v5');

    const blockedSubmit = screen.getByRole('button', { name: 'Submit pre-move' });
    expect(blockedSubmit).toBeDisabled();
    fireEvent.click(blockedSubmit);
    expect(onSubmit).toHaveBeenCalledTimes(1);

    const recheckBtn = screen.getByRole('button', { name: 'Re-check' });
    expect(recheckBtn).toBeEnabled();
    fireEvent.click(recheckBtn);
    expect(onRecheck).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onClear).toHaveBeenCalledTimes(1);

    rerender(
      <StagingTray
        cards={staged}
        stateVersion={5}
        stagedAtVersion={5}
        submitDisabled
        statusMessage="Wait for your turn"
        onSubmit={onSubmit}
        onClear={onClear}
        onRecheck={onRecheck}
      />,
    );
    expect(screen.getByRole('button', { name: 'Submit pre-move' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeEnabled();
    expect(screen.getByRole('status')).toHaveTextContent('Wait for your turn');
  });
});
