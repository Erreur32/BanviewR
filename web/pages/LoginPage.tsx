import { useMutation } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LoginResult, UserInfo } from '../../shared/auth.ts';
import { ApiError, api } from '../api.ts';
import { useSignedIn } from '../auth.ts';
import { AuthShell, Button, ErrorText, TextField } from '../components/ui.tsx';
import { errorText } from '../errors.ts';

export function LoginPage() {
  const { t } = useTranslation();
  const { next } = useSearch({ from: '/login' });
  const signedIn = useSignedIn(next);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  // Two-factor: after the right password, the server waits for the code with this challenge
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');

  const login = useMutation({
    mutationFn: () => api.post<LoginResult>('/auth/login', { username, password }),
    onSuccess: (result) => {
      setPassword('');
      if (result.user) signedIn({ user: result.user });
      else setChallenge(result.challenge);
    },
    onError: () => setPassword(''),
  });
  const verify = useMutation({
    mutationFn: () => api.post<{ user: UserInfo }>('/auth/login/code', { challenge, code }),
    onSuccess: signedIn,
    onError: (err) => {
      setCode('');
      // Expired or too many wrong codes: back to the password
      if (err instanceof ApiError && !['INVALID_CODE', 'TOTP_KEY_LOST'].includes(err.code)) setChallenge(null);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    login.mutate();
  }
  function submitCode(e: FormEvent) {
    e.preventDefault();
    verify.mutate();
  }

  if (challenge) {
    return (
      <AuthShell title={t('auth.codeTitle')}>
        <form onSubmit={submitCode}>
          <p className="mb-4 text-sm text-muted">{t('auth.codeIntro')}</p>
          <ErrorText>{verify.error && errorText(t, verify.error)}</ErrorText>
          <TextField
            label={t('auth.code')}
            hint={t('auth.codeHint')}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoComplete="one-time-code"
            maxLength={32}
            required
            autoFocus
          />
          <Button type="submit" className="w-full" disabled={verify.isPending}>
            {t('auth.codeSubmit')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="mt-2 w-full"
            onClick={() => {
              setChallenge(null);
              setCode('');
              verify.reset();
            }}
          >
            {t('auth.codeBack')}
          </Button>
        </form>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={t('auth.loginTitle')}>
      <form onSubmit={submit}>
        <ErrorText>
          {(login.error && errorText(t, login.error)) || (verify.error && errorText(t, verify.error))}
        </ErrorText>
        <TextField
          label={t('auth.username')}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
          required
          autoFocus
        />
        <TextField
          label={t('auth.password')}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          required
        />
        <Button type="submit" className="w-full" disabled={login.isPending}>
          {t('auth.loginSubmit')}
        </Button>
      </form>
    </AuthShell>
  );
}
