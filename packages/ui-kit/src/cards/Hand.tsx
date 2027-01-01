import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Button } from '../Button.js';
import { ChevronLeftIcon, ChevronRightIcon, SortIcon } from '../icons.js';
import { Card } from './Card.js';
import { moveCardGroup, sortHand, type CardComparator, type PlayingCard } from './model.js';

export interface HandSortOption {
  id: string;
  label: string;
  comparator: CardComparator;
}

export type HandMove = { type: 'sort' } | { type: 'move'; from: number[]; to: number };

export interface HandProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange' | 'onSelect'> {
  cards: readonly PlayingCard[];
  selectedIds?: readonly string[];
  raisedIds?: readonly string[];
  onRaisedChange?: (raisedIds: string[]) => void;
  disabledIds?: readonly string[];
  defaultSelectedIds?: readonly string[];
  onSelect?: (selectedIds: string[]) => void;
  onChange?: (cards: PlayingCard[], move: HandMove) => void;
  /** Optional single sort comparator rendered as a sort button. */
  comparator?: CardComparator;
  sortLabel?: string;
  /** Optional multiple sort comparator buttons. */
  sortOptions?: readonly HandSortOption[];
  hideControls?: boolean;
  disabled?: boolean;
  label?: string;
}

interface DragState {
  cardId: string;
  pointerId: number;
  startIndex: number;
  startX: number;
  currentX: number;
  startY: number;
  currentY: number;
  movingIds: string[];
  active: boolean;
}

const DRAG_THRESHOLD_PX = 8;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Card hand in one or two rows, with multi-select, sorting, pointer drag, and keyboard reorder. */
export function Hand({
  cards,
  selectedIds: controlledSelectedIds,
  raisedIds = [],
  onRaisedChange,
  disabledIds = [],
  defaultSelectedIds = [],
  onSelect,
  onChange,
  comparator,
  sortLabel = 'Sort',
  sortOptions,
  hideControls = false,
  disabled = false,
  label = 'Your hand',
  className = '',
  ...props
}: HandProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const didDragRef = useRef(false);

  // Mobile-safe default width so 13 cards fit cleanly at 360px even before ResizeObserver fires.
  const [containerWidth, setContainerWidth] = useState<number>(308);
  const [internalSelected, setInternalSelected] = useState<string[]>(() => [...defaultSelectedIds]);
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const isControlledSelection = controlledSelectedIds !== undefined;
  const selectedIds = isControlledSelection ? controlledSelectedIds : internalSelected;
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const raisedSet = useMemo(() => new Set(raisedIds), [raisedIds]);
  const disabledSet = useMemo(() => new Set(disabledIds), [disabledIds]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return;
    }
    const updateWidth = () => {
      if (el.clientWidth > 0) {
        setContainerWidth(el.clientWidth);
      }
    };
    updateWidth();
    const observer = new ResizeObserver(() => updateWidth());
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const gap = 2;
  const isCompact = containerWidth < 13 * 44 + 12 * gap;
  const columns = isCompact ? 7 : 13;
  const cardWidth = Math.min(64, Math.max(0, (containerWidth - (columns - 1) * gap) / columns));
  const cardHeight = isCompact ? 78 : 92;
  const step = cardWidth + gap;
  const rowStep = cardHeight + 12;
  const count = cards.length;
  const trackWidth = Math.min(count, columns) * step - gap;
  const trackHeight = isCompact ? cardHeight * 2 + 12 + 16 : cardHeight + 16;

  const toggleSelect = useCallback(
    (cardId: string) => {
      if (disabled || (disabledSet.has(cardId) && !selectedSet.has(cardId))) {
        return;
      }
      const next = selectedSet.has(cardId)
        ? selectedIds.filter((id) => id !== cardId)
        : [...selectedIds, cardId];
      if (!isControlledSelection) {
        setInternalSelected(next);
      }
      onSelect?.(next);
    },
    [disabled, disabledSet, isControlledSelection, onSelect, selectedIds, selectedSet],
  );

  const commitOrder = useCallback(
    (nextCards: PlayingCard[], move: HandMove) => {
      onChange?.(nextCards, move);
    },
    [onChange],
  );

  const dragDeltaX = dragState?.active ? dragState.currentX - dragState.startX : 0;
  const dragDeltaY = dragState?.active ? dragState.currentY - dragState.startY : 0;
  const targetIndex = (drag: DragState, x: number, y: number) => {
    const col = clamp(
      (drag.startIndex % columns) + Math.round((x - drag.startX) / step),
      0,
      columns - 1,
    );
    const row = clamp(
      Math.floor(drag.startIndex / columns) + Math.round((y - drag.startY) / rowStep),
      0,
      Math.floor((count - 1) / columns),
    );
    return clamp(row * columns + col, 0, count - 1);
  };
  const reordered = (
    drag: DragState,
    x: number,
    y: number,
    currentCards: readonly PlayingCard[],
  ) => {
    const target = targetIndex(drag, x, y);
    if (target === drag.startIndex) return [...currentCards];
    const moving = new Set(drag.movingIds);
    const insertion = currentCards
      .slice(0, target + (target > drag.startIndex ? 1 : 0))
      .filter((card) => !moving.has(card.id)).length;
    return moveCardGroup(currentCards, drag.movingIds, insertion);
  };
  const preview = dragState?.active
    ? reordered(dragState, dragState.currentX, dragState.currentY, cards)
    : cards;
  const latest = useRef({ cards, reordered });
  latest.current = { cards, reordered };
  const hasDragCandidate = dragState !== null;

  useEffect(() => {
    if (!hasDragCandidate) return;
    const matches = (e: globalThis.PointerEvent, drag: DragState) =>
      e.pointerId === undefined || drag.pointerId === undefined || e.pointerId === drag.pointerId;
    const move = (e: globalThis.PointerEvent) => {
      const current = dragRef.current;
      if (!current || !matches(e, current)) return;
      const active =
        current.active ||
        Math.hypot(e.clientX - current.startX, e.clientY - current.startY) >= DRAG_THRESHOLD_PX;
      if (active) didDragRef.current = true;
      const next = { ...current, currentX: e.clientX, currentY: e.clientY, active };
      dragRef.current = next;
      setDragState(next);
    };
    const finish = (e: globalThis.PointerEvent) => {
      const current = dragRef.current;
      if (!current || !matches(e, current)) return;
      if (current.active && e.type !== 'pointercancel') {
        const next = latest.current.reordered(current, e.clientX, e.clientY, latest.current.cards);
        if (next.some((card, index) => card.id !== latest.current.cards[index]?.id))
          commitOrder(next, {
            type: 'move',
            from: latest.current.cards.flatMap((card, i) =>
              current.movingIds.includes(card.id) ? [i] : [],
            ),
            to: next.findIndex((card) => current.movingIds.includes(card.id)),
          });
      }
      dragRef.current = null;
      setDragState(null);
      if (didDragRef.current)
        setTimeout(() => {
          didDragRef.current = false;
        }, 0);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
  }, [commitOrder, hasDragCandidate]);

  const handleCardPointerDown = (
    e: ReactPointerEvent<HTMLButtonElement>,
    card: PlayingCard,
    index: number,
  ) => {
    if (disabled || !onChange) {
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) {
      return;
    }
    didDragRef.current = false;
    let start = index;
    let end = index;
    if (!selectedSet.has(card.id) && raisedSet.has(card.id)) {
      while (start > 0 && raisedSet.has(cards[start - 1]!.id)) start--;
      while (end + 1 < cards.length && raisedSet.has(cards[end + 1]!.id)) end++;
    }
    const next: DragState = {
      cardId: card.id,
      pointerId: e.pointerId,
      startIndex: index,
      startX: e.clientX,
      currentX: e.clientX,
      startY: e.clientY,
      currentY: e.clientY,
      movingIds: selectedSet.has(card.id)
        ? cards.filter((item) => selectedSet.has(item.id)).map((item) => item.id)
        : cards.slice(start, end + 1).map((item) => item.id),
      active: false,
    };
    dragRef.current = next;
    setDragState(next);
  };

  const handleCardKeyDown = (
    e: KeyboardEvent<HTMLButtonElement>,
    card: PlayingCard,
    index: number,
  ) => {
    if (disabled) {
      return;
    }
    if ((e.shiftKey || e.altKey) && onChange && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      const ids = selectedSet.has(card.id)
        ? cards.filter((item) => selectedSet.has(item.id)).map((item) => item.id)
        : [card.id];
      moveBy(ids, e.key === 'ArrowLeft' ? -1 : 1);
      setActiveCardId(card.id);
      requestAnimationFrame(() => cardRefs.current.get(card.id)?.focus());
      return;
    }

    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = cards[index - 1];
      if (prev) {
        cardRefs.current.get(prev.id)?.focus();
      }
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = cards[index + 1];
      if (next) {
        cardRefs.current.get(next.id)?.focus();
      }
    }
  };

  const selectedInHand = cards.filter((card) => selectedSet.has(card.id)).map((card) => card.id);
  const reorderIds = selectedInHand.length
    ? selectedInHand
    : activeCardId && cards.some((card) => card.id === activeCardId)
      ? [activeCardId]
      : [];
  const allRaised = reorderIds.length > 0 && reorderIds.every((id) => raisedSet.has(id));
  const nextOrder = (ids: string[], delta: -1 | 1) => {
    if (!ids.length) return [...cards];
    const moving = new Set(ids);
    const first = cards.findIndex((card) => moving.has(card.id));
    if (first < 0) return [...cards];
    const last = cards.length - 1 - [...cards].reverse().findIndex((card) => moving.has(card.id));
    const boundary = delta < 0 ? first : last + 1;
    const before = cards.slice(0, boundary).filter((card) => !moving.has(card.id)).length;
    return moveCardGroup(cards, ids, before + delta);
  };
  const moveBy = (ids: string[], delta: -1 | 1) => {
    if (!ids.length) return;
    const next = nextOrder(ids, delta);
    if (next.some((card, index) => card.id !== cards[index]?.id))
      commitOrder(next, {
        type: 'move',
        from: cards.flatMap((card, i) => (ids.includes(card.id) ? [i] : [])),
        to: next.findIndex((card) => ids.includes(card.id)),
      });
  };
  const changesOrder = (delta: -1 | 1) =>
    nextOrder(reorderIds, delta).some((card, index) => card.id !== cards[index]?.id);
  const canMoveLeft = Boolean(onChange) && !disabled && changesOrder(-1);
  const canMoveRight = Boolean(onChange) && !disabled && changesOrder(1);
  const handleMoveButton = (delta: -1 | 1) => {
    const target = activeCardId && reorderIds.includes(activeCardId) ? activeCardId : reorderIds[0];
    if (!onChange || !target) return;
    moveBy(reorderIds, delta);
    setActiveCardId(target);
    requestAnimationFrame(() => cardRefs.current.get(target)?.focus());
  };

  const resolvedSortOptions: HandSortOption[] = useMemo(() => {
    const list: HandSortOption[] = [];
    if (sortOptions) {
      list.push(...sortOptions);
    }
    if (comparator) {
      list.push({ id: 'default-sort', label: sortLabel, comparator });
    }
    return list;
  }, [comparator, sortLabel, sortOptions]);

  const showControls =
    Boolean(onChange) &&
    (resolvedSortOptions.length > 0 || count > 1 || Boolean(onRaisedChange && count));

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={label}
      data-testid="card-hand"
      className={['flex w-full min-w-0 flex-col gap-2', className].filter(Boolean).join(' ')}
      {...props}
    >
      {showControls && !hideControls ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {resolvedSortOptions.map((option) => (
              <Button
                key={option.id}
                size="sm"
                variant="secondary"
                className="max-sm:px-2 max-sm:text-xs"
                disabled={disabled || count < 2}
                onClick={() => {
                  const next = sortHand(cards, option.comparator);
                  if (next.some((card, index) => card.id !== cards[index]?.id))
                    commitOrder(next, { type: 'sort' });
                }}
              >
                <SortIcon size={16} />
                <span>{option.label}</span>
              </Button>
            ))}
          </div>

          <div
            className={`flex items-center gap-1.5 ${count > 1 || (onRaisedChange && reorderIds.length) ? '' : 'invisible'}`}
            role="group"
            aria-label="Reorder card"
            aria-hidden={count <= 1 && !(onRaisedChange && reorderIds.length)}
          >
            {onRaisedChange ? (
              <Button
                size="sm"
                variant="secondary"
                aria-label={allRaised ? 'Lower cards' : 'Raise cards'}
                title={allRaised ? 'Lower cards' : 'Raise cards'}
                disabled={disabled || reorderIds.length === 0}
                onClick={() =>
                  onRaisedChange(
                    allRaised
                      ? raisedIds.filter((id) => !reorderIds.includes(id))
                      : [...new Set([...raisedIds, ...reorderIds])],
                  )
                }
                className={`min-w-[44px] px-2.5 max-sm:px-2 ${reorderIds.length === 0 ? 'invisible' : ''}`}
              >
                <svg
                  aria-hidden="true"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d={allRaised ? 'M6 10l6 6 6-6' : 'M6 14l6-6 6 6'} />
                </svg>
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              aria-label="Move card left"
              title="Move card left (Shift+Left)"
              disabled={!canMoveLeft}
              onClick={() => handleMoveButton(-1)}
              className="min-w-[44px] px-2.5 max-sm:px-2"
            >
              <ChevronLeftIcon size={18} />
            </Button>
            <Button
              size="sm"
              variant="secondary"
              aria-label="Move card right"
              title="Move card right (Shift+Right)"
              disabled={!canMoveRight}
              onClick={() => handleMoveButton(1)}
              className="min-w-[44px] px-2.5 max-sm:px-2"
            >
              <ChevronRightIcon size={18} />
            </Button>
          </div>
        </div>
      ) : null}

      {count === 0 ? (
        <div
          className="flex items-center justify-center rounded-[14px] border border-dashed border-(--pg-overlay)/15 bg-(--pg-inset)/60 px-4 text-sm text-(--pg-text-muted)"
          style={{ height: trackHeight + 10 }}
        >
          No cards in hand
        </div>
      ) : (
        <div className="flex w-full justify-center pt-2 pb-0.5">
          <div
            data-testid="card-hand-track"
            className="relative touch-pan-y select-none"
            style={{
              width: `${trackWidth}px`,
              height: `${trackHeight}px`,
            }}
          >
            {cards.map((card, index) => {
              const isSelected = selectedSet.has(card.id);
              const isRaised = raisedSet.has(card.id);
              const isDraggingThis = Boolean(dragState?.active && dragState.cardId === card.id);

              const visualIndex = preview.findIndex((item) => item.id === card.id);
              const leftPx = isDraggingThis
                ? (index % columns) * step + dragDeltaX
                : (visualIndex % columns) * step;
              const topPx = isDraggingThis
                ? Math.floor(index / columns) * rowStep + dragDeltaY
                : Math.floor(visualIndex / columns) * rowStep;

              return (
                <div
                  key={card.id}
                  className={
                    !disabled && onChange && (isSelected || isRaised) ? 'touch-none' : undefined
                  }
                  style={{
                    position: 'absolute',
                    left: `${leftPx}px`,
                    top: `${topPx - (isRaised ? 6 : 0)}px`,
                    zIndex: isDraggingThis ? 50 : visualIndex + 1,
                    transition: isDraggingThis
                      ? 'none'
                      : 'left 150ms cubic-bezier(0.22, 1, 0.36, 1), top 150ms cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                >
                  <Card
                    ref={(node) => {
                      if (node) {
                        cardRefs.current.set(card.id, node);
                      } else {
                        cardRefs.current.delete(card.id);
                      }
                    }}
                    card={card}
                    size={cardWidth < 54 ? 'sm' : 'md'}
                    style={{ width: cardWidth, height: cardHeight }}
                    selected={isSelected}
                    data-raised={isRaised ? 'true' : undefined}
                    aria-description={isRaised ? 'Raised' : undefined}
                    disabled={disabled}
                    aria-disabled={(disabledSet.has(card.id) && !isSelected) || undefined}
                    className={
                      disabledSet.has(card.id) && !isSelected
                        ? 'opacity-45 grayscale-[30%] !cursor-not-allowed hover:!translate-y-0'
                        : undefined
                    }
                    interactive
                    onFocus={() => setActiveCardId(card.id)}
                    onPointerDown={(e) => handleCardPointerDown(e, card, index)}
                    onKeyDown={(e) => handleCardKeyDown(e, card, index)}
                    onClick={() => {
                      if (didDragRef.current) {
                        didDragRef.current = false;
                        return;
                      }
                      setActiveCardId(card.id);
                      toggleSelect(card.id);
                    }}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
