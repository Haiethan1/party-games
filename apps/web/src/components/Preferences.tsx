import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CloseIcon, VolumeIcon, VolumeMuteIcon } from '@party-games/ui-kit';
import {
  applyReadableCards,
  applyReducedMotion,
  applyTheme,
  loadReadableCards,
  loadReducedMotion,
  loadSoundEffects,
  loadTheme,
  loadTurnAlerts,
  reducedMotionModes,
  saveReadableCards,
  saveReducedMotion,
  saveSoundEffects,
  saveTheme,
  saveTurnAlerts,
  themes,
  type ReducedMotion,
  type Theme,
} from '../lib/settings.js';
import { getMuted, setMuted } from '../lib/sound.js';

const THEME_LABELS: Record<Theme, string> = {
  dark: 'Dark',
  light: 'Light',
  warm: 'Warm',
  'warm-dark': 'Warm dark',
};

const MOTION_LABELS: Record<ReducedMotion, string> = {
  system: 'Follow device',
  reduce: 'Reduce',
  full: 'Full motion',
};

const CONTROL_FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)';

const SELECT_CLASSES = `min-h-[44px] w-full rounded-[10px] border border-(--pg-border-strong) bg-(--pg-surface-2) px-3 text-sm text-(--pg-text) ${CONTROL_FOCUS}`;

const TOGGLE_ROW_CLASSES = `flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-[10px] px-1 text-sm text-(--pg-text) focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-(--pg-focus-ring)`;

function SlidersIcon() {
  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 6h16" />
      <path d="M4 12h16" />
      <path d="M4 18h16" />
      <circle cx="9" cy="6" r="2" fill="var(--pg-surface-1)" />
      <circle cx="15" cy="12" r="2" fill="var(--pg-surface-1)" />
      <circle cx="10" cy="18" r="2" fill="var(--pg-surface-1)" />
    </svg>
  );
}

/** Shared modal preferences button and dialog used in both hero and compact headers. */
export function Preferences() {
  const titleId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [open, setOpen] = useState(false);
  const [theme, setThemeState] = useState<Theme>(loadTheme);
  const [muted, setMutedState] = useState<boolean>(getMuted);
  const [turnAlerts, setTurnAlertsState] = useState<boolean>(loadTurnAlerts);
  const [soundEffects, setSoundEffectsState] = useState<boolean>(loadSoundEffects);
  const [reducedMotion, setReducedMotionState] = useState<ReducedMotion>(loadReducedMotion);
  const [readableCards, setReadableCardsState] = useState<boolean>(loadReadableCards);

  const closeDialog = useCallback(() => {
    const dialog = dialogRef.current;
    if (dialog) {
      if (typeof dialog.close === 'function' && dialog.open) {
        dialog.close();
      }
      dialog.removeAttribute('open');
    }
    setOpen(false);
    triggerRef.current?.focus();
  }, []);

  const openDialog = () => {
    setThemeState(loadTheme());
    setMutedState(getMuted());
    setTurnAlertsState(loadTurnAlerts());
    setSoundEffectsState(loadSoundEffects());
    setReducedMotionState(loadReducedMotion());
    setReadableCardsState(loadReadableCards());
    setOpen(true);
  };

  // After the contents render, so the modal can focus its first control.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog || dialog.open) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }, [open]);

  // Keeps game shortcuts on window from acting behind the modal. Native Escape and form keys
  // are default actions, so they still work.
  useEffect(() => {
    if (!open) return;
    const block = (event: KeyboardEvent) => event.stopPropagation();
    window.addEventListener('keydown', block, true);
    return () => window.removeEventListener('keydown', block, true);
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label="Preferences"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={openDialog}
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-(--pg-text) hover:bg-(--pg-overlay)/8 ${CONTROL_FOCUS}`}
      >
        <SlidersIcon />
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        onCancel={(event) => {
          event.preventDefault();
          closeDialog();
        }}
        onClose={() => {
          setOpen(false);
          triggerRef.current?.focus();
        }}
        onClick={(event) => {
          if (event.target === dialogRef.current) {
            closeDialog();
          }
        }}
        className="m-auto w-[min(28rem,calc(100vw-1.5rem))] max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-[18px] border border-(--pg-border-strong) bg-(--pg-surface-1) p-0 text-(--pg-text) shadow-(--pg-shadow-lg) backdrop:bg-(--pg-bg)/80"
      >
        {/* Rendered only while open, so hidden text does not sit in every page. */}
        {open ? (
          <div className="p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-(--pg-border)">
              <h2 id={titleId} className="font-display text-lg font-bold text-(--pg-text)">
                Preferences
              </h2>
              <button
                type="button"
                aria-label="Close"
                onClick={closeDialog}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-(--pg-text) hover:bg-(--pg-overlay)/8 ${CONTROL_FOCUS}`}
              >
                <CloseIcon size={18} />
              </button>
            </div>

            <div className="mt-4 flex flex-col gap-5">
              {/* Display */}
              <section className="flex flex-col gap-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-(--pg-text-muted)">
                  Display
                </h3>
                <label className="flex flex-col gap-1.5 text-sm text-(--pg-text)">
                  <span>Theme</span>
                  <select
                    value={theme}
                    onChange={(event) => {
                      const next = event.target.value as Theme;
                      setThemeState(next);
                      saveTheme(next);
                      applyTheme(next);
                    }}
                    className={SELECT_CLASSES}
                  >
                    {themes.map((value) => (
                      <option key={value} value={value}>
                        {THEME_LABELS[value]}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1.5 text-sm text-(--pg-text)">
                  <span>Reduce motion</span>
                  <select
                    value={reducedMotion}
                    onChange={(event) => {
                      const next = event.target.value as ReducedMotion;
                      setReducedMotionState(next);
                      saveReducedMotion(next);
                      applyReducedMotion(next);
                    }}
                    className={SELECT_CLASSES}
                  >
                    {reducedMotionModes.map((value) => (
                      <option key={value} value={value}>
                        {MOTION_LABELS[value]}
                      </option>
                    ))}
                  </select>
                </label>

                <label className={TOGGLE_ROW_CLASSES}>
                  <span>Readable cards</span>
                  <input
                    type="checkbox"
                    checked={readableCards}
                    onChange={(event) => {
                      const next = event.target.checked;
                      setReadableCardsState(next);
                      saveReadableCards(next);
                      applyReadableCards(next);
                    }}
                    className="h-5 w-5 shrink-0 accent-(--pg-primary)"
                  />
                </label>
              </section>

              {/* Sound */}
              <section className="flex flex-col gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-(--pg-text-muted)">
                  Sound
                </h3>
                <div className="flex min-h-[44px] items-center justify-between gap-3 px-1">
                  <span className="text-sm text-(--pg-text)">Mute sound</span>
                  <button
                    type="button"
                    aria-label="Mute sound"
                    aria-pressed={muted}
                    onClick={() => {
                      const next = !muted;
                      setMuted(next);
                      setMutedState(next);
                    }}
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-(--pg-border-strong) bg-(--pg-surface-2) text-(--pg-text) hover:bg-(--pg-surface-3) ${CONTROL_FOCUS}`}
                  >
                    {muted ? <VolumeMuteIcon size={18} /> : <VolumeIcon size={18} />}
                  </button>
                </div>

                <label className={TOGGLE_ROW_CLASSES}>
                  <span>Turn alerts</span>
                  <input
                    type="checkbox"
                    checked={turnAlerts}
                    onChange={(event) => {
                      const next = event.target.checked;
                      setTurnAlertsState(next);
                      saveTurnAlerts(next);
                    }}
                    className="h-5 w-5 shrink-0 accent-(--pg-primary)"
                  />
                </label>

                <label className={TOGGLE_ROW_CLASSES}>
                  <span>Sound effects</span>
                  <input
                    type="checkbox"
                    checked={soundEffects}
                    onChange={(event) => {
                      const next = event.target.checked;
                      setSoundEffectsState(next);
                      saveSoundEffects(next);
                    }}
                    className="h-5 w-5 shrink-0 accent-(--pg-primary)"
                  />
                </label>
              </section>

              {/* Keyboard shortcuts */}
              <section className="flex flex-col gap-2.5 border-t border-(--pg-border) pt-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-(--pg-text-muted)">
                  Keyboard shortcuts
                </h3>
                <div className="flex flex-col gap-2 text-xs text-(--pg-text-muted)">
                  <p className="font-semibold text-(--pg-text)">Challenge 24</p>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
                    <dt className="font-mono text-(--pg-text)">+ - * / ( )</dt>
                    <dd>Add operator</dd>
                    <dt className="font-mono text-(--pg-text)">Backspace</dt>
                    <dd>Remove last entry</dd>
                    <dt className="font-mono text-(--pg-text)">Enter</dt>
                    <dd>Submit answer</dd>
                    <dt className="font-mono text-(--pg-text)">Escape</dt>
                    <dd>Clear answer</dd>
                  </dl>
                  <p className="mt-1 font-semibold text-(--pg-text)">Game 13 hand</p>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
                    <dt className="font-mono text-(--pg-text)">← / →</dt>
                    <dd>Move between cards</dd>
                    <dt className="font-mono text-(--pg-text)">Shift or Alt + ← / →</dt>
                    <dd>Reorder card</dd>
                    <dt className="font-mono text-(--pg-text)">Space / Enter</dt>
                    <dd>Select card</dd>
                  </dl>
                </div>
              </section>
            </div>
          </div>
        ) : null}
      </dialog>
    </>
  );
}
