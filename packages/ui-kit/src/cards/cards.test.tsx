// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Card } from './Card.js';
import { Hand } from './Hand.js';
import {
  compareThirteenByRank,
  compareThirteenBySuit,
  createDeck,
  makeCard,
  type PlayingCard,
} from './model.js';
import { OpponentHand } from './OpponentHand.js';
import { StagingTray } from './StagingTray.js';

afterEach(() => {
  cleanup();
});

describe('Card', () => {
  it('keeps hint-disabled cards focusable and reorderable without selecting them', () => {
    const cards = [makeCard('3', 'spades'), makeCard('4', 'spades'), makeCard('5', 'spades')];
    const onChange = vi.fn();
    const onSelect = vi.fn();
    render(<Hand cards={cards} disabledIds={['4S']} onChange={onChange} onSelect={onSelect} />);
    const first = screen.getByRole('button', { name: '3 of spades' });
    const middle = screen.getByRole('button', { name: '4 of spades' });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(middle).toHaveFocus();
    expect(middle).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(middle);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(middle, { key: 'ArrowRight', shiftKey: true });
    expect(onChange.mock.calls[0]![0].map((card: PlayingCard) => card.id)).toEqual([
      '3S',
      '5S',
      '4S',
    ]);
  });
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

  it('supports faceDown without a card prop, omits card identity attributes, and generates unique SVG pattern IDs', () => {
    const { container } = render(
      <div>
        <Card faceDown interactive={false} />
        <Card faceDown interactive={false} />
        <Card faceDown interactive={false} />
      </div>,
    );

    const hiddenCards = screen.getAllByRole('img', { name: 'Face-down card' });
    expect(hiddenCards).toHaveLength(3);
    for (const el of hiddenCards) {
      expect(el).toHaveAttribute('data-face-down', 'true');
      expect(el).not.toHaveAttribute('data-card-id');
      expect(el).not.toHaveAttribute('data-suit');
      expect(el).not.toHaveAttribute('data-rank');
      expect(el.textContent).toBe('');
    }

    const patternIds = Array.from(container.querySelectorAll('svg pattern')).map((p) => p.id);
    expect(patternIds).toHaveLength(3);
    expect(new Set(patternIds).size).toBe(3);
  });
});

describe('OpponentHand', () => {
  it('shows raised backs and marks the destination of a move', () => {
    render(
      <OpponentHand count={3} raised={[1]} motion={{ type: 'move', from: [0], to: 2, seq: 1 }} />,
    );
    expect(screen.getByRole('img', { name: 'Face-down card, raised' })).toBeInTheDocument();
    expect(screen.getAllByTestId('opponent-card-back')[2]).toHaveAttribute('data-motion', 'move');
  });

  it('marks a new motion in the first committed render', () => {
    const observed: (string | undefined)[] = [];
    function HandWithObserver({ seq }: { seq: number }) {
      useLayoutEffect(() => {
        observed.push(screen.getAllByTestId('opponent-card-back')[2]?.dataset.motion);
      }, [seq]);
      return <OpponentHand count={3} motion={{ type: 'move', from: [0], to: 2, seq }} />;
    }
    const { rerender } = render(<HandWithObserver seq={1} />);
    rerender(<HandWithObserver seq={2} />);
    expect(observed).toEqual(['move', 'move']);
  });

  it('marks all backs for a generic sort', () => {
    render(<OpponentHand count={3} motion={{ type: 'sort', seq: 1 }} />);
    expect(
      screen.getAllByTestId('opponent-card-back').every((card) => card.dataset.motion === 'sort'),
    ).toBe(true);
  });
  it('paints card backs on a solid color so a dropped gradient cannot leave them transparent', () => {
    render(
      <div>
        <OpponentHand count={2} />
        <OpponentHand count={2} orientation="vertical" />
      </div>,
    );

    for (const back of screen.getAllByTestId('opponent-card-back')) {
      expect(back).toHaveClass('bg-[#1e1848]');
    }
  });

  it('renders exact face-down card-back count across 13, 8, 1, 0, and clamped edge values', () => {
    const { rerender } = render(<OpponentHand count={13} label="Bob hand" />);

    const hand = screen.getByTestId('opponent-hand');
    expect(hand).toHaveAttribute('role', 'region');
    expect(hand).toHaveAttribute('aria-label', 'Bob hand');
    expect(hand).toHaveAttribute('data-orientation', 'horizontal');
    expect(hand).toHaveAttribute('data-card-count', '13');
    expect(screen.getAllByTestId('opponent-card-back')).toHaveLength(13);
    expect(hand.textContent).toBe('');

    for (const count of [8, 1]) {
      rerender(<OpponentHand count={count} />);
      expect(screen.getByTestId('opponent-hand')).toHaveAttribute('data-card-count', String(count));
      expect(screen.getAllByTestId('opponent-card-back')).toHaveLength(count);
    }

    rerender(<OpponentHand count={0} />);
    const emptyHand = screen.getByTestId('opponent-hand');
    expect(emptyHand).toHaveAttribute('data-card-count', '0');
    expect(screen.queryAllByTestId('opponent-card-back')).toHaveLength(0);
    expect(emptyHand.textContent).toBe('');

    rerender(<OpponentHand count={-4} />);
    expect(screen.getByTestId('opponent-hand')).toHaveAttribute('data-card-count', '0');
    expect(screen.queryAllByTestId('opponent-card-back')).toHaveLength(0);

    rerender(<OpponentHand count={3.9} />);
    expect(screen.getByTestId('opponent-hand')).toHaveAttribute('data-card-count', '3');
    expect(screen.getAllByTestId('opponent-card-back')).toHaveLength(3);
  });

  it('supports horizontal xs/sm and rotated vertical xs/sm orientations without exposing card identities or duplicate SVG IDs', () => {
    const { container, rerender } = render(
      <div>
        <OpponentHand count={13} orientation="horizontal" size="xs" />
        <OpponentHand count={13} orientation="vertical" size="sm" />
        <OpponentHand count={13} orientation="vertical" size="xs" />
      </div>,
    );

    const hands = screen.getAllByTestId('opponent-hand');
    expect(hands).toHaveLength(3);
    expect(hands[0]).toHaveAttribute('data-orientation', 'horizontal');
    expect(hands[1]).toHaveAttribute('data-orientation', 'vertical');
    expect(hands[2]).toHaveAttribute('data-orientation', 'vertical');

    const backs = screen.getAllByTestId('opponent-card-back');
    expect(backs).toHaveLength(39);
    for (const back of backs) {
      expect(back).toHaveAttribute('role', 'img');
      expect(back).toHaveAttribute('aria-label', 'Face-down card');
      expect(back).toHaveAttribute('data-face-down', 'true');
      expect(back).not.toHaveAttribute('data-card-id');
      expect(back).not.toHaveAttribute('data-suit');
      expect(back).not.toHaveAttribute('data-rank');
    }

    // Vertical orientation uses rotated 90-degree landscape viewBox (88x60)
    const verticalSvgs = hands[1]!.querySelectorAll('svg');
    expect(verticalSvgs).toHaveLength(13);
    expect(verticalSvgs[0]).toHaveAttribute('viewBox', '0 0 88 60');

    // All 39 SVG pattern IDs must be unique in the DOM
    const patternIds = Array.from(container.querySelectorAll('svg pattern')).map((p) => p.id);
    expect(patternIds).toHaveLength(39);
    expect(new Set(patternIds).size).toBe(39);

    // Compact horizontal xs fallback keeps track width bounded for narrow mobile seats
    const horizontalTrack = hands[0]!.firstElementChild as HTMLElement;
    expect(parseFloat(horizontalTrack.style.width)).toBeLessThanOrEqual(76);

    const xsHorizontalBack = hands[0]!.querySelector(
      '[data-testid="opponent-card-back"]',
    ) as HTMLElement;
    expect(xsHorizontalBack.style.width).toBe('30px');
    expect(xsHorizontalBack.style.height).toBe('42px');

    const smVerticalBack = hands[1]!.querySelector(
      '[data-testid="opponent-card-back"]',
    ) as HTMLElement;
    expect(smVerticalBack.style.width).toBe('64px');
    expect(smVerticalBack.style.height).toBe('46px');

    const xsVerticalBack = hands[2]!.querySelector(
      '[data-testid="opponent-card-back"]',
    ) as HTMLElement;
    expect(xsVerticalBack.style.width).toBe('42px');
    expect(xsVerticalBack.style.height).toBe('30px');

    rerender(<OpponentHand count={13} orientation="horizontal" size="sm" />);
    const smHorizontalBack = screen
      .getByTestId('opponent-hand')
      .querySelector('[data-testid="opponent-card-back"]') as HTMLElement;
    expect(smHorizontalBack.style.width).toBe('46px');
    expect(smHorizontalBack.style.height).toBe('64px');

    // Vertical empty state renders placeholder with zero card backs and no text
    rerender(<OpponentHand count={0} orientation="vertical" size="sm" />);
    expect(screen.getByTestId('opponent-hand')).toHaveAttribute('data-orientation', 'vertical');
    expect(screen.queryAllByTestId('opponent-card-back')).toHaveLength(0);
    expect(screen.getByTestId('opponent-hand').textContent).toBe('');
  });
});

describe('Hand', () => {
  it('reports both sort buttons generically and ignores unchanged sorts', () => {
    const cards = [makeCard('4', 'clubs'), makeCard('3', 'spades')];
    const onChange = vi.fn();
    const options = [
      { id: 'rank', label: 'Rank', comparator: compareThirteenByRank },
      { id: 'suit', label: 'Suit', comparator: compareThirteenBySuit },
    ];
    const { rerender } = render(<Hand cards={cards} sortOptions={options} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rank' }));
    fireEvent.click(screen.getByRole('button', { name: 'Suit' }));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls.map((call) => call[1])).toEqual([
      { type: 'sort' },
      { type: 'sort' },
    ]);
    rerender(<Hand cards={[cards[1]!, cards[0]!]} sortOptions={options} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rank' }));
    expect(onChange).toHaveBeenCalledTimes(2);
  });
  it('raises selected and unselected cards by the same offset', () => {
    const cards = [makeCard('3', 'spades'), makeCard('4', 'clubs')];
    const onRaisedChange = vi.fn();
    const onChange = vi.fn();
    const { rerender } = render(
      <Hand
        cards={cards}
        selectedIds={['3S']}
        onChange={onChange}
        onRaisedChange={onRaisedChange}
      />,
    );
    const selected = screen.getByRole('button', { name: '3 of spades' }).parentElement;
    const unselected = screen.getByRole('button', { name: '4 of clubs' }).parentElement;
    expect(selected).toHaveStyle({ top: '0px' });
    expect(unselected).toHaveStyle({ top: '0px' });
    fireEvent.click(screen.getByRole('button', { name: 'Raise cards' }));
    expect(onRaisedChange).toHaveBeenCalledWith(['3S']);
    rerender(
      <Hand
        cards={cards}
        selectedIds={['3S']}
        raisedIds={['3S', '4C']}
        onChange={onChange}
        onRaisedChange={onRaisedChange}
      />,
    );
    expect(selected).toHaveStyle({ top: '-6px' });
    expect(unselected).toHaveStyle({ top: '-6px' });
  });

  it('only prevents touch scrolling on selected or raised cards when dragging is enabled', () => {
    const cards = [makeCard('3', 'spades')];
    const onChange = vi.fn();
    const { rerender } = render(<Hand cards={cards} raisedIds={['3S']} onChange={onChange} />);
    const wrapper = screen.getByRole('button', { name: '3 of spades' }).parentElement;
    expect(wrapper).toHaveClass('touch-none');
    rerender(<Hand cards={cards} raisedIds={['3S']} onChange={onChange} disabled />);
    expect(wrapper).not.toHaveClass('touch-none');
    rerender(<Hand cards={cards} selectedIds={['3S']} />);
    expect(wrapper).not.toHaveClass('touch-none');
    rerender(<Hand cards={cards} selectedIds={['3S']} onChange={onChange} />);
    expect(wrapper).toHaveClass('touch-none');
  });

  it('reserves space for the raise button until a card is selected', () => {
    const cards = [makeCard('3', 'spades'), makeCard('4', 'clubs')];
    const onRaisedChange = vi.fn();
    const onChange = vi.fn();
    const { container, rerender } = render(
      <Hand cards={cards} onChange={onChange} onRaisedChange={onRaisedChange} />,
    );
    const button = container.querySelector('[aria-label="Raise cards"]');
    expect(button).toBeInTheDocument();
    expect(button).toHaveClass('invisible');
    expect(button).toBeDisabled();
    rerender(
      <Hand
        cards={cards}
        selectedIds={['3S']}
        onChange={onChange}
        onRaisedChange={onRaisedChange}
      />,
    );
    expect(screen.getByRole('button', { name: 'Raise cards' })).toBe(button);
    expect(button).not.toHaveClass('invisible');
    expect(button).toBeEnabled();
    fireEvent.click(button!);
    expect(onRaisedChange).toHaveBeenCalledWith(['3S']);
  });

  it('drags an unselected raised run together in hand order', () => {
    const cards = [
      makeCard('3', 'spades'),
      makeCard('4', 'clubs'),
      makeCard('5', 'hearts'),
      makeCard('6', 'hearts'),
    ];
    const onChange = vi.fn();
    render(<Hand cards={cards} raisedIds={['4C', '5H']} onChange={onChange} />);
    const pointer = (type: string, clientX: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY: 0, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      return event;
    };
    fireEvent(screen.getByRole('button', { name: '4 of clubs' }), pointer('pointerdown', 45));
    fireEvent(window, pointer('pointermove', 0));
    fireEvent(window, pointer('pointerup', 0));
    expect(onChange.mock.lastCall?.[0].map((card: PlayingCard) => card.id)).toEqual([
      '4C',
      '5H',
      '3S',
      '6H',
    ]);
  });
  it('keeps a short hand in its row when a sideways drag drifts down', () => {
    const cards = createDeck().slice(0, 7);
    const onChange = vi.fn();
    render(<Hand cards={cards} onChange={onChange} />);
    const pointer = (type: string, clientX: number, clientY: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      return event;
    };
    fireEvent(screen.getByRole('button', { name: 'Ace of spades' }), pointer('pointerdown', 0, 0));
    fireEvent(window, pointer('pointermove', 45, 60));
    fireEvent(window, pointer('pointerup', 45, 60));
    expect(onChange).toHaveBeenCalledWith([cards[1], cards[0], ...cards.slice(2)], {
      type: 'move',
      from: [0],
      to: 1,
    });
  });

  it('does not report keyboard moves beyond either boundary', () => {
    const cards = [makeCard('3', 'spades'), makeCard('4', 'clubs')];
    const onChange = vi.fn();
    render(<Hand cards={cards} onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole('button', { name: '3 of spades' }), {
      key: 'ArrowLeft',
      shiftKey: true,
    });
    fireEvent.keyDown(screen.getByRole('button', { name: '4 of clubs' }), {
      key: 'ArrowRight',
      altKey: true,
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('gathers selected first and last cards at the front when moved left', () => {
    const cards = [makeCard('3', 'spades'), makeCard('4', 'clubs'), makeCard('5', 'hearts')];
    const onChange = vi.fn();
    render(<Hand cards={cards} selectedIds={['3S', '5H']} onChange={onChange} />);

    const moveLeft = screen.getByRole('button', { name: 'Move card left' });
    expect(moveLeft).toBeEnabled();
    fireEvent.click(moveLeft);
    expect(onChange).toHaveBeenCalledWith([cards[0], cards[2], cards[1]], {
      type: 'move',
      from: [0, 2],
      to: 0,
    });
  });

  it('focuses a moved card after using a move button', async () => {
    const cards = [makeCard('3', 'spades'), makeCard('4', 'clubs'), makeCard('5', 'hearts')];
    render(<Hand cards={cards} selectedIds={['4C', '5H']} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Move card left' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '4 of clubs' })).toHaveFocus());

    const activeCard = screen.getByRole('button', { name: '5 of hearts' });
    activeCard.focus();
    fireEvent.click(screen.getByRole('button', { name: 'Move card left' }));
    await waitFor(() => expect(activeCard).toHaveFocus());
  });

  it('moves selected cards together using buttons, keyboard and drag, and cancels drags', () => {
    const cards = [
      makeCard('3', 'spades'),
      makeCard('4', 'clubs'),
      makeCard('5', 'hearts'),
      makeCard('6', 'hearts'),
    ];
    const onChange = vi.fn();
    render(<Hand cards={cards} selectedIds={['4C', '6H']} onChange={onChange} />);
    fireEvent.focus(screen.getByRole('button', { name: '3 of spades' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move card left' }));
    expect(onChange.mock.lastCall?.[0].map((c: PlayingCard) => c.id)).toEqual([
      '4C',
      '6H',
      '3S',
      '5H',
    ]);
    fireEvent.keyDown(screen.getByRole('button', { name: '4 of clubs' }), {
      key: 'ArrowLeft',
      shiftKey: true,
    });
    expect(onChange.mock.lastCall?.[0].map((c: PlayingCard) => c.id)).toEqual([
      '4C',
      '6H',
      '3S',
      '5H',
    ]);
    fireEvent.keyDown(screen.getByRole('button', { name: '5 of hearts' }), {
      key: 'ArrowLeft',
      altKey: true,
    });
    expect(onChange.mock.lastCall?.[0].map((c: PlayingCard) => c.id)).toEqual([
      '3S',
      '5H',
      '4C',
      '6H',
    ]);
    onChange.mockClear();
    const card = screen.getByRole('button', { name: '4 of clubs' });
    const pointer = (type: string, clientX: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY: 0, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      return event;
    };
    fireEvent(card, pointer('pointerdown', 60));
    fireEvent(window, pointer('pointermove', 0));
    fireEvent(window, pointer('pointerup', 0));
    expect(onChange.mock.lastCall?.[0].map((c: PlayingCard) => c.id)).toEqual([
      '4C',
      '6H',
      '3S',
      '5H',
    ]);
    onChange.mockClear();
    fireEvent(card, pointer('pointerdown', 60));
    fireEvent(window, pointer('pointermove', 0));
    fireEvent(window, pointer('pointercancel', 0));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('previews and moves a card between rows with vertical drag, including an unselected card', () => {
    const cards = createDeck().slice(0, 13);
    const onChange = vi.fn();
    render(<Hand cards={cards} selectedIds={[cards[0]!.id, cards[2]!.id]} onChange={onChange} />);
    const card = screen.getByRole('button', { name: '2 of spades' });
    const pointer = (type: string, y: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX: 0, clientY: y });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      return event;
    };
    fireEvent(card, pointer('pointerdown', 0));
    fireEvent(window, pointer('pointermove', 90));
    expect(
      (screen.getByRole('button', { name: '9 of spades' }).parentElement as HTMLElement).style.left,
    ).toBe('0px');
    fireEvent(window, pointer('pointerup', 90));
    expect(onChange.mock.lastCall?.[0].map((item: PlayingCard) => item.id)).toEqual([
      ...cards.slice(0, 1).map((item) => item.id),
      ...cards.slice(2, 9).map((item) => item.id),
      cards[1]!.id,
      ...cards.slice(9).map((item) => item.id),
    ]);
  });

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
    expect(onChange).toHaveBeenCalledWith(
      [makeCard('3', 'spades'), makeCard('A', 'clubs'), makeCard('2', 'hearts')],
      { type: 'sort' },
    );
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
  it('renders a pass-only stage as non-empty with remove and clear enabled', () => {
    const onRemoveStage = vi.fn();
    const onClear = vi.fn();
    render(
      <StagingTray
        cards={[]}
        stages={[{ cards: [], when: 'pass' }]}
        stateVersion={2}
        stagedAtVersion={null}
        onRemoveStage={onRemoveStage}
        onClear={onClear}
      />,
    );
    const tray = screen.getByTestId('staging-tray');
    expect(tray).not.toHaveTextContent('Empty');
    expect(tray).toHaveTextContent('1. pass');
    const clear = screen.getByRole('button', { name: 'Clear' });
    expect(clear).toBeEnabled();
    fireEvent.click(clear);
    expect(onClear).toHaveBeenCalledTimes(1);
    const remove = screen.getByRole('button', { name: 'Remove stage 1' });
    expect(remove).toBeEnabled();
    fireEvent.click(remove);
    expect(onRemoveStage).toHaveBeenCalledWith(0);
  });

  it('shows a hint in the compact empty tray', () => {
    render(<StagingTray compactEmpty cards={[]} stateVersion={1} stagedAtVersion={null} />);
    expect(screen.getByTestId('staging-tray')).toHaveTextContent('Stage a pre-move from your hand');
  });
  it('renders a compact empty tray with its cancellation message only when opted in', () => {
    const { rerender } = render(
      <StagingTray
        compactEmpty
        cards={[]}
        stateVersion={1}
        stagedAtVersion={null}
        statusMessage="Pre-move cancelled: missed a table update"
      />,
    );
    expect(screen.getByTestId('staging-tray')).toHaveTextContent('Empty');
    expect(screen.getByTestId('staging-tray')).toHaveTextContent(
      'Pre-move cancelled: missed a table update',
    );
    expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument();
    rerender(<StagingTray cards={[]} stateVersion={1} stagedAtVersion={null} />);
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument();
  });
  it('disables stage removal when the tray is disabled', () => {
    const cards = [makeCard('A', 'spades')];
    const onRemoveStage = vi.fn();
    render(
      <StagingTray
        cards={cards}
        stages={[{ cards, when: 'lead' }]}
        stateVersion={1}
        stagedAtVersion={1}
        disabled
        onRemoveStage={onRemoveStage}
      />,
    );
    const remove = screen.getByRole('button', { name: 'Remove stage 1' });
    expect(remove).toBeDisabled();
    fireEvent.click(remove);
    expect(onRemoveStage).not.toHaveBeenCalled();
  });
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
    expect(tray.textContent).not.toMatch(/\bv\d+\b/i);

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
    expect(screen.getByRole('status')).toHaveTextContent(/table changed/i);
    expect(screen.getByTestId('staging-tray').textContent).not.toMatch(/\bv\d+\b/i);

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
