export const AVATARS = [
  { value: '🐱', label: 'Cat' },
  { value: '🐶', label: 'Dog' },
  { value: '🦊', label: 'Fox' },
  { value: '🐼', label: 'Panda' },
  { value: '🐸', label: 'Frog' },
  { value: '🐻', label: 'Bear' },
  { value: '🐙', label: 'Octopus' },
  { value: '🦉', label: 'Owl' },
] as const;

export type Avatar = (typeof AVATARS)[number]['value'];
export function isAvatar(value: unknown): value is Avatar {
  return AVATARS.some((avatar) => avatar.value === value);
}
