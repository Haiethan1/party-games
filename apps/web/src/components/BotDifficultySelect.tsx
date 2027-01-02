import type { BotDifficulty } from '@party-games/platform';

export const BOT_DIFFICULTY_OPTIONS: readonly { value: BotDifficulty; label: string }[] = [
  { value: 'easy', label: 'Easy' },
  { value: 'normal', label: 'Normal' },
  { value: 'hard', label: 'Hard' },
];

export function formatBotDifficulty(difficulty: BotDifficulty = 'normal'): string {
  return BOT_DIFFICULTY_OPTIONS.find((option) => option.value === difficulty)?.label ?? 'Normal';
}

export interface BotDifficultySelectProps {
  value: BotDifficulty;
  onChange: (value: BotDifficulty) => void;
  disabled?: boolean;
  className?: string;
}

/** Labelled Easy/Normal/Hard selector for bot seats and practice games. */
export function BotDifficultySelect({
  value,
  onChange,
  disabled = false,
  className = '',
}: BotDifficultySelectProps) {
  return (
    <label
      className={[
        'inline-flex min-h-[44px] items-center gap-2 text-sm text-(--pg-text-secondary)',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span>Bot difficulty</span>
      <select
        aria-label="Bot difficulty"
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value as BotDifficulty)}
        className="min-h-[44px] rounded-[12px] border border-(--pg-overlay)/20 bg-(--pg-surface-2) px-2.5 py-1 text-sm font-medium text-(--pg-text) focus-visible:outline focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring) disabled:opacity-60"
      >
        {BOT_DIFFICULTY_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
