import type { SVGProps } from 'react';
import type { Suit } from './model.js';

export interface SuitIconProps extends SVGProps<SVGSVGElement> {
  suit: Suit;
  size?: number;
}

/** Distinct geometric SVG icon for each playing card suit (never emoji). */
export function SuitIcon({ suit, size = 16, ...props }: SuitIconProps) {
  const shared: SVGProps<SVGSVGElement> = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'currentColor',
    'aria-hidden': true,
    ...props,
  };

  switch (suit) {
    case 'spades':
      return (
        <svg {...shared} data-suit-icon="spades">
          <path d="M12 2.5C8.2 6.8 3.5 10.6 3.5 14.4c0 2.7 2.1 4.6 4.7 4.6 1.4 0 2.6-.6 3.4-1.6-.2 1.8-.9 3.1-2.3 4.1h5.4c-1.4-1-2.1-2.3-2.3-4.1.8 1 2 1.6 3.4 1.6 2.6 0 4.7-1.9 4.7-4.6C20.5 10.6 15.8 6.8 12 2.5Z" />
        </svg>
      );
    case 'clubs':
      return (
        <svg {...shared} data-suit-icon="clubs">
          <path d="M12 2.8a4.2 4.2 0 0 0-4.2 4.2c0 1.2.5 2.2 1.3 3a4.3 4.3 0 0 0-5.6 4.1A4.3 4.3 0 0 0 7.8 18.4c1.3 0 2.5-.6 3.3-1.5-.2 1.9-1 3.3-2.3 4.3h6.4c-1.3-1-2.1-2.4-2.3-4.3.8.9 2 1.5 3.3 1.5a4.3 4.3 0 0 0 4.3-4.3 4.3 4.3 0 0 0-5.6-4.1c.8-.8 1.3-1.8 1.3-3A4.2 4.2 0 0 0 12 2.8Z" />
        </svg>
      );
    case 'diamonds':
      return (
        <svg {...shared} data-suit-icon="diamonds">
          <path d="M12 2.2 20.5 12 12 21.8 3.5 12 12 2.2Z" />
        </svg>
      );
    case 'hearts':
      return (
        <svg {...shared} data-suit-icon="hearts">
          <path d="M12 21.2 4.3 13.5a5 5 0 0 1 7.1-7.1l.6.6.6-.6a5 5 0 0 1 7.1 7.1L12 21.2Z" />
        </svg>
      );
  }
}
