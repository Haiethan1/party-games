import { AVATARS, type Avatar } from '@party-games/platform/avatars';

export function AvatarPicker({
  value,
  onChange,
}: {
  value: Avatar | undefined;
  onChange: (value: Avatar | undefined) => void;
}) {
  return (
    <fieldset>
      <legend>Avatar (optional)</legend>
      <div className="flex flex-wrap gap-1">
        <label className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-1">
          <input
            type="radio"
            name="avatar"
            checked={value === undefined}
            onChange={() => onChange(undefined)}
          />
          None
        </label>
        {AVATARS.map((avatar) => (
          <label
            key={avatar.value}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-1"
          >
            <input
              type="radio"
              name="avatar"
              aria-label={avatar.label}
              checked={value === avatar.value}
              onChange={() => onChange(avatar.value)}
            />
            <span aria-hidden="true">{avatar.value}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
