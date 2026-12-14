import { useState, type FormEvent } from 'react';
import { Button, TextField } from '@party-games/ui-kit';
import {
  AuthApiError,
  formatAuthError,
  login,
  saveSession,
  type AuthSession,
} from '../lib/auth.js';

export interface LoginFormProps {
  onSuccess: (session: AuthSession) => void;
}

/** Username and password login form that saves the session on success. */
export function LoginForm({ onSuccess }: LoginFormProps) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const trimmedName = name.trim();
    if (trimmedName.length === 0 || password.length === 0) {
      setFormError('Enter your username and password.');
      return;
    }

    setSubmitting(true);
    try {
      const session = await login(trimmedName, password);
      saveSession(session);
      onSuccess(session);
    } catch (err) {
      if (err instanceof AuthApiError) {
        setFormError(formatAuthError(err.code, err.message));
      } else {
        setFormError('Could not log in. Check your connection and try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4">
      <TextField
        label="Username"
        placeholder="e.g. Alex"
        autoComplete="username"
        value={name}
        disabled={submitting}
        onChange={(e) => {
          setName(e.target.value);
          if (formError) setFormError(null);
        }}
      />

      <TextField
        label="Password"
        type="password"
        autoComplete="current-password"
        value={password}
        disabled={submitting}
        onChange={(e) => {
          setPassword(e.target.value);
          if (formError) setFormError(null);
        }}
      />

      {formError ? (
        <p
          role="alert"
          className="rounded-[14px] border border-[#ff6b81]/45 bg-[#ff6b81]/15 px-3.5 py-2.5 text-sm font-medium text-[#ff9ead]"
        >
          {formError}
        </p>
      ) : null}

      <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
        Log in
      </Button>
    </form>
  );
}
