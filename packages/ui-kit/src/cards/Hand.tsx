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
import {
  moveCard,
  reorderCards,
  sortHand,
  type CardComparator,
  type PlayingCard,
} from './model.js';

export interface HandSortOption {
  id: string;
  label: string;
  comparator: CardComparator;
}

export interface HandProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange' | 'onSelect'> {
  cards: readonly PlayingCard[];
  selectedIds?: readonly string[];
  defaultSelectedIds?: readonly string[];
  onSelect?: (selectedIds: string[]) => void;
  onChange?: (cards: PlayingCard[]) => void;
  /** Optional single sort comparator rendered as a sort button. */
  comparator?: CardComparator;
  sortLabel?: string;
  /** Optional multiple sort comparator buttons. */
  sortOptions?: readonly HandSortOption[];
  disabled?: boolean;
  label?: string;
}

interface DragState {
  cardId: string;
  pointerId: number;
  startIndex: number;
  startX: number;
  currentX: number;
  active: boolean;
}

const DRAG_THRESHOLD_PX = 8;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Fan/overlap card hand supporting 13 cards at 360px, multi-select tap, sort buttons, pointer drag, and keyboard reorder. */
export function Hand({
  cards,
  selectedIds: controlledSelectedIds,
  defaultSelectedIds = [],
  onSelect,
  onChange,
  comparator,
  sortLabel = 'Sort',
  sortOptions,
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

  const isCompact = containerWidth < 460;
  const cardWidth = isCompact ? 50 : 64;
  const cardHeight = isCompact ? 72 : 92;
  const count = cards.length;
  // Reserve 10px so edge card fan rotation never expands past container width.
  const usableWidth = Math.max(cardWidth, containerWidth - 10);
  const maxStep = Math.round(cardWidth * 0.72);
  const step =
    count <= 1
      ? cardWidth
      : Math.min(maxStep, Math.max(14, (usableWidth - cardWidth) / (count - 1)));
  const trackWidth = count === 0 ? 0 : cardWidth + (count - 1) * step;

  const toggleSelect = useCallback(
    (cardId: string) => {
      if (disabled) {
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
    [disabled, isControlledSelection, onSelect, selectedIds, selectedSet],
  );

  const commitOrder = useCallback(
    (nextCards: PlayingCard[]) => {
      onChange?.(nextCards);
    },
    [onChange],
  );

  // Compute drag preview target index
  const dragDeltaX = dragState?.active ? dragState.currentX - dragState.startX : 0;
  const dragTargetIndex = useMemo(() => {
    if (!dragState || !dragState.active || count <= 1) {
      return dragState?.startIndex ?? 0;
    }
    const offsetCards = Math.round(dragDeltaX / step);
    return clamp(dragState.startIndex + offsetCards, 0, count - 1);
  }, [count, dragDeltaX, dragState, step]);

  const stepRef = useRef(step);
  stepRef.current = step;
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  const hasDragCandidate = dragState !== null;

  useEffect(() => {
    if (!hasDragCandidate) {
      return;
    }

    const matchesPointer = (e: globalThis.PointerEvent, current: DragState) =>
      e.pointerId === undefined ||
      current.pointerId === undefined ||
      e.pointerId === current.pointerId;

    const handlePointerMove = (e: globalThis.PointerEvent) => {
      const current = dragRef.current;
      if (!current || !matchesPointer(e, current)) {
        return;
      }
      const dx = e.clientX - current.startX;
      const active = current.active || Math.abs(dx) >= DRAG_THRESHOLD_PX;
      if (active) {
        didDragRef.current = true;
      }
      const nextState: DragState = {
        ...current,
        currentX: e.clientX,
        active,
      };
      dragRef.current = nextState;
      setDragState(nextState);
    };

    const handlePointerFinish = (e: globalThis.PointerEvent) => {
      const current = dragRef.current;
      if (!current || !matchesPointer(e, current)) {
        return;
      }
      if (current.active) {
        const currentCards = cardsRef.current;
        const delta = e.clientX - current.startX;
        const target = clamp(
          current.startIndex + Math.round(delta / Math.max(1, stepRef.current)),
          0,
          currentCards.length - 1,
        );
        if (target !== current.startIndex) {
          commitOrder(reorderCards(currentCards, current.startIndex, target));
        }
      }
      dragRef.current = null;
      setDragState(null);
      if (didDragRef.current) {
        setTimeout(() => {
          didDragRef.current = false;
        }, 0);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerFinish);
    window.addEventListener('pointercancel', handlePointerFinish);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerFinish);
      window.removeEventListener('pointercancel', handlePointerFinish);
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
    const next: DragState = {
      cardId: card.id,
      pointerId: e.pointerId,
      startIndex: index,
      startX: e.clientX,
      currentX: e.clientX,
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
    if ((e.shiftKey || e.altKey) && onChange) {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (index > 0) {
          commitOrder(moveCard(cards, index, -1));
          setActiveCardId(card.id);
          requestAnimationFrame(() => cardRefs.current.get(card.id)?.focus());
        }
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (index < cards.length - 1) {
          commitOrder(moveCard(cards, index, 1));
          setActiveCardId(card.id);
          requestAnimationFrame(() => cardRefs.current.get(card.id)?.focus());
        }
        return;
      }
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

  // Determine which card is targeted by Move Left / Move Right buttons
  const reorderTargetId =
    activeCardId && cards.some((c) => c.id === activeCardId)
      ? activeCardId
      : selectedIds.length === 1
        ? (selectedIds[0] ?? null)
        : null;
  const reorderTargetIndex = reorderTargetId
    ? cards.findIndex((c) => c.id === reorderTargetId)
    : -1;

  const canMoveLeft = Boolean(onChange) && !disabled && reorderTargetIndex > 0;
  const canMoveRight =
    Boolean(onChange) && !disabled && reorderTargetIndex >= 0 && reorderTargetIndex < count - 1;

  const handleMoveButton = (delta: -1 | 1) => {
    if (!onChange || reorderTargetIndex < 0) {
      return;
    }
    const targetCard = cards[reorderTargetIndex];
    if (!targetCard) {
      return;
    }
    commitOrder(moveCard(cards, reorderTargetIndex, delta));
    setActiveCardId(targetCard.id);
    requestAnimationFrame(() => cardRefs.current.get(targetCard.id)?.focus());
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

  const showControls = Boolean(onChange) && (resolvedSortOptions.length > 0 || count > 1);
  const mid = (count - 1) / 2;

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={label}
      data-testid="card-hand"
      className={['flex w-full min-w-0 flex-col gap-2', className].filter(Boolean).join(' ')}
      {...props}
    >
      {showControls ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {resolvedSortOptions.map((option) => (
              <Button
                key={option.id}
                size="sm"
                variant="secondary"
                disabled={disabled || count < 2}
                onClick={() => commitOrder(sortHand(cards, option.comparator))}
              >
                <SortIcon size={16} />
                <span>{option.label}</span>
              </Button>
            ))}
          </div>

          <div
            className={`flex items-center gap-1.5 ${count > 1 ? '' : 'invisible'}`}
            role="group"
            aria-label="Reorder card"
            aria-hidden={count <= 1}
          >
            <Button
              size="sm"
              variant="secondary"
              aria-label="Move card left"
              title="Move card left (Shift+Left)"
              disabled={!canMoveLeft}
              onClick={() => handleMoveButton(-1)}
              className="min-w-[44px] px-2.5"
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
              className="min-w-[44px] px-2.5"
            >
              <ChevronRightIcon size={18} />
            </Button>
          </div>
        </div>
      ) : null}

      {count === 0 ? (
        <div
          className="flex items-center justify-center rounded-[14px] border border-dashed border-(--pg-overlay)/15 bg-(--pg-inset)/60 px-4 text-sm text-(--pg-text-muted)"
          style={{ height: cardHeight + 26 }}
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
              height: `${cardHeight + 16}px`,
            }}
          >
            {cards.map((card, index) => {
              const isSelected = selectedSet.has(card.id);
              const isDraggingThis = Boolean(dragState?.active && dragState.cardId === card.id);

              // Shift other cards smoothly to preview drop slot during pointer drag
              let visualIndex = index;
              if (dragState?.active) {
                const from = dragState.startIndex;
                const to = dragTargetIndex;
                if (index === from) {
                  visualIndex = to;
                } else if (from < to && index > from && index <= to) {
                  visualIndex = index - 1;
                } else if (from > to && index >= to && index < from) {
                  visualIndex = index + 1;
                }
              }

              const distFromMid = visualIndex - mid;
              const angleDeg = count > 2 ? clamp(distFromMid * 1.1, -7, 7) : 0;
              const arcY = count > 2 ? Math.min(10, distFromMid * distFromMid * 0.24) : 0;

              const leftPx = isDraggingThis
                ? clamp(index * step + dragDeltaX, -8, Math.max(0, trackWidth - cardWidth + 8))
                : visualIndex * step;

              return (
                <div
                  key={card.id}
                  style={{
                    position: 'absolute',
                    left: `${leftPx}px`,
                    top: `${arcY}px`,
                    zIndex: isDraggingThis ? 50 : visualIndex + 1,
                    transform: isDraggingThis
                      ? 'scale(1.06) translateY(-10px)'
                      : `rotate(${angleDeg}deg)`,
                    transition: isDraggingThis
                      ? 'none'
                      : 'left 150ms cubic-bezier(0.22, 1, 0.36, 1), transform 150ms cubic-bezier(0.22, 1, 0.36, 1)',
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
                    size={isCompact ? 'sm' : 'md'}
                    selected={isSelected}
                    disabled={disabled}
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
