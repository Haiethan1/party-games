# Visual direction

A warm, contemporary card room, shared by the hub, rooms, both games and results (#302).

- **Default theme:** `warm-dark`. A saved choice always wins; all four themes stay.
- **Type:** Fredoka (`font-display`) for titles, room codes and the countdown timer. Inter for names, card ranks, numbers and scores, with tabular numerals.
- **Focus of the screen:** the deck in Game 13, the puzzle in Challenge 24. Chrome around them stays quiet.
- **Hierarchy:** spacing and type size before panel outlines, glows or pills. One surface level per section; rows inside use spacing or dividers, not nested outlined boxes.
- **Accent:** solid gold only for actionable states ("your turn"). Room codes, scores, pools and counters use neutral text. Primary buttons use the primary colour, without a glow.
- **Icons:** one set, `packages/ui-kit/src/icons.tsx`, for controls. Emoji only for what players pick (avatars, reactions).
- **Words:** no implementation labels (versions, "Board v2") in player-facing text.
- **Layouts:** phone and desktop are composed separately. Check a short laptop (1280×640) and a narrow phone (320px).
- **Access:** visible focus on every control, WCAG AA contrast in all themes, and reduced motion respected.
