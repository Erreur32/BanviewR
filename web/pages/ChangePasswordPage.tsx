import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { authStatusQuery } from '../auth.ts';
import { AuthShell, Intro } from '../components/ui.tsx';
import { useLogout } from '../logout.ts';
import { PasswordForm } from './PreferencesPage.tsx';

// An admin chose this password (new account, reset): the server refuses everything else until it is replaced
export function ChangePasswordPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { next } = useSearch({ from: '/change-password' });
  const logout = useLogout();

  function done() {
    queryClient.setQueryData(authStatusQuery.queryKey, (old) =>
      old?.user ? { ...old, user: { ...old.user, mustChangePassword: false } } : old,
    );
    navigate({ href: next ?? '/' });
  }

  return (
    <AuthShell title={t('prefs.mustChangeTitle')}>
      <Intro className="mb-4">{t('prefs.mustChangeIntro')}</Intro>
      <PasswordForm onDone={done} forced />
      <button
        type="button"
        onClick={() => logout.mutate()}
        className="mt-4 w-full text-center text-sm text-muted hover:text-text"
      >
        {t('auth.logout')}
      </button>
    </AuthShell>
  );
}
