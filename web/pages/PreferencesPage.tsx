import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, type FormEvent, type ReactNode, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SessionRow, UserInfo } from '../../shared/auth.ts';
import { describeAgent } from '../agent.ts';
import { ApiError, api } from '../api.ts';
import { authStatusQuery, useCurrentUser, useFormatDateTime } from '../auth.ts';
import { squarePicture } from '../avatar.ts';
import { Avatar } from '../components/Avatar.tsx';
import { NavIcon } from '../components/NavIcon.tsx';
import { TwoFactorCard } from '../components/TwoFactorCard.tsx';
import {
  Badge,
  Button,
  Card,
  CheckboxField,
  ConfirmButton,
  ErrorText,
  Intro,
  PageTitle,
  SelectField,
  Table,
  TextField,
} from '../components/ui.tsx';
import { browserTimeZone, formatDateTime } from '../dates.ts';
import { errorText } from '../errors.ts';
import { LANGUAGES, setLanguage } from '../i18n.ts';
import { useLogout } from '../logout.ts';
import { showClosedNotices } from '../persisted.ts';
import { notify } from '../stores/notificationStore.ts';
import { setTheme, storedTheme, THEME_SWATCHES, THEMES, type Theme } from '../theme.ts';

const LANGUAGE_NAMES: Record<(typeof LANGUAGES)[number], string> = { fr: 'Français', en: 'English' };

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

// Four cards with swatches, applied at once and remembered in this browser
function ThemePicker() {
  const { t } = useTranslation();
  const [theme, pick] = useState<Theme>(storedTheme);
  const choose = (next: Theme) => {
    pick(next);
    setTheme(next);
  };
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{t('prefs.theme')}</legend>
      <p className="text-xs text-muted">{t('prefs.themeHint')}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {THEMES.map((option) => (
          <label
            key={option}
            className={`flex cursor-pointer flex-col gap-2 rounded-md border p-3 has-[:focus-visible]:outline ${option === theme ? 'border-accent bg-accent/10' : 'border-border hover:bg-bg2'}`}
          >
            <span className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="theme"
                value={option}
                checked={option === theme}
                onChange={() => choose(option)}
              />
              {t(`prefs.themes.${option}`)}
            </span>
            <span className="flex gap-1" aria-hidden="true">
              {THEME_SWATCHES[option].map((color) => (
                <span
                  key={color}
                  className="h-4 flex-1 rounded-sm border border-border"
                  style={{ background: color }}
                />
              ))}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function DisplayCard() {
  const { t, i18n } = useTranslation();
  const user = useCurrentUser();
  const queryClient = useQueryClient();
  const [timezone, setTimezone] = useState(user.timezone);
  const zones = useMemo(() => Intl.supportedValuesOf('timeZone'), []);
  const now = useNow(1000);

  const save = useMutation({
    mutationFn: () => api.patch<{ user: UserInfo }>('/auth/preferences', { timezone }),
    onSuccess: ({ user: updated }) => {
      queryClient.setQueryData(authStatusQuery.queryKey, (old) => old && { ...old, user: updated });
      notify('success', t('prefs.saved'));
    },
  });

  return (
    <Card title={t('prefs.displayCard')}>
      <SelectField
        label={t('prefs.language')}
        value={i18n.language}
        onChange={(e) => setLanguage(e.target.value as (typeof LANGUAGES)[number])}
      >
        {LANGUAGES.map((lang) => (
          <option key={lang} value={lang}>
            {LANGUAGE_NAMES[lang]}
          </option>
        ))}
      </SelectField>

      <div className="mb-4">
        <ThemePicker />
      </div>

      <SelectField
        label={t('prefs.timezone')}
        hint={t('prefs.timezonePreview', { time: formatDateTime(now.toISOString(), timezone, i18n.language) })}
        value={timezone}
        onChange={(e) => setTimezone(e.target.value)}
      >
        <option value="browser">{t('prefs.timezoneBrowser', { zone: browserTimeZone() })}</option>
        {zones.map((zone) => (
          <option key={zone} value={zone}>
            {zone}
          </option>
        ))}
      </SelectField>

      <ErrorText>{save.error && errorText(t, save.error)}</ErrorText>
      <Button onClick={() => save.mutate()} disabled={save.isPending || timezone === user.timezone}>
        {t('common.save')}
      </Button>
    </Card>
  );
}

// Notes closed with their cross, brought back
function NotesCard() {
  const { t } = useTranslation();
  return (
    <Card title={t('prefs.closedNotes')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 text-sm text-muted">{t('prefs.closedNotesHint')}</p>
        <Button
          variant="secondary"
          onClick={() => notify('success', t('prefs.closedNotesShown', { count: showClosedNotices() }))}
        >
          {t('prefs.closedNotesShow')}
        </Button>
      </div>
    </Card>
  );
}

// Larger files are refused before decoding them
const SOURCE_MAX_BYTES = 10 * 1024 * 1024;

// Who is signed in: picture, role, and the way out
function ProfileCard() {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const queryClient = useQueryClient();
  const [tooBig, setTooBig] = useState(false);
  const logout = useLogout();

  const onSaved = ({ avatarAt }: { avatarAt: string | null }) => {
    queryClient.setQueryData(authStatusQuery.queryKey, (old) =>
      old?.user ? { ...old, user: { ...old.user, avatarAt } } : old,
    );
    queryClient.invalidateQueries({ queryKey: ['users'] });
  };
  const upload = useMutation({
    // A 256 px square stays far below the server limit, which checks it again
    mutationFn: async (file: File) =>
      api.post<{ avatarAt: string | null }>('/auth/avatar', { image: await squarePicture(file) }),
    onSuccess: (saved) => {
      onSaved(saved);
      notify('success', t('prefs.avatarSaved'));
    },
  });
  const remove = useMutation({
    mutationFn: () => api.delete<{ avatarAt: string | null }>('/auth/avatar'),
    onSuccess: (saved) => {
      onSaved(saved);
      notify('success', t('prefs.avatarRemoved'));
    },
  });

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    setTooBig(!!file && file.size > SOURCE_MAX_BYTES);
    if (file && file.size <= SOURCE_MAX_BYTES) upload.mutate(file);
  }

  const busy = upload.isPending || remove.isPending;
  const error = upload.error ?? remove.error;
  return (
    <section className="rounded-xl border border-border bg-bg1 p-6">
      <div className="flex flex-wrap items-center gap-5">
        <Avatar user={user} size={88} />
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="flex flex-wrap items-center gap-2 font-semibold text-xl">
            {user.username}
            <Badge tone="accent">{t(`roles.${user.role}`)}</Badge>
          </h2>
          <Intro>{t('prefs.avatarIntro')}</Intro>
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="cursor-pointer rounded-md border border-border bg-bg2 px-4 py-2 font-medium text-sm hover:bg-border has-[:focus-visible]:outline has-[:disabled]:opacity-50">
            {t('prefs.avatarPick')}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              onChange={pick}
              disabled={busy}
            />
          </label>
          {user.avatarAt && (
            <Button variant="secondary" onClick={() => remove.mutate()} disabled={busy}>
              {t('prefs.avatarRemove')}
            </Button>
          )}
          <Button variant="danger" onClick={() => logout.mutate()} disabled={logout.isPending}>
            <span className="inline-flex items-center gap-2">
              <NavIcon name="logout" />
              {t('auth.logout')}
            </span>
          </Button>
        </div>
      </div>
      {(tooBig || error) && (
        <div className="mt-4">
          <ErrorText>
            {tooBig
              ? t('prefs.avatarTooBig')
              : error && (error instanceof ApiError ? errorText(t, error) : t('prefs.avatarUnreadable'))}
          </ErrorText>
        </div>
      )}
    </section>
  );
}

// Also the whole page when an admin chose the password (onDone then opens the app)
export function PasswordCard({ onDone }: { onDone?: () => void }) {
  const { t } = useTranslation();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mismatch, setMismatch] = useState(false);
  // Only admins create API tokens; not offered on the forced first change
  const offerTokens = useCurrentUser().role === 'admin' && !onDone;
  const [revokeTokens, setRevokeTokens] = useState(false);

  const change = useMutation({
    mutationFn: () =>
      api.post<{ revokedTokens: number }>('/auth/password', {
        currentPassword,
        newPassword,
        revokeTokens: offerTokens && revokeTokens,
      }),
    onSuccess: ({ revokedTokens }) => {
      setCurrentPassword('');
      setNewPassword('');
      setConfirm('');
      setRevokeTokens(false);
      notify('success', t('prefs.passwordChanged'));
      if (revokedTokens > 0) notify('warning', t('prefs.tokensRevoked', { count: revokedTokens }));
      onDone?.();
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setMismatch(newPassword !== confirm);
    if (newPassword === confirm) change.mutate();
  }

  const form = (
    <form onSubmit={submit}>
      <ErrorText>{mismatch ? t('auth.passwordMismatch') : change.error && errorText(t, change.error)}</ErrorText>
      <TextField
        label={t('prefs.currentPassword')}
        type="password"
        value={currentPassword}
        onChange={(e) => setCurrentPassword(e.target.value)}
        autoComplete="current-password"
        required
      />
      <TextField
        label={t('prefs.newPassword')}
        hint={t('auth.passwordHint')}
        type="password"
        value={newPassword}
        onChange={(e) => setNewPassword(e.target.value)}
        autoComplete="new-password"
        minLength={10}
        required
      />
      <TextField
        label={t('auth.passwordConfirm')}
        type="password"
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        autoComplete="new-password"
        required
      />
      {offerTokens && (
        <div className="mb-4">
          <CheckboxField
            label={t('prefs.revokeTokens')}
            checked={revokeTokens}
            onChange={(e) => setRevokeTokens(e.target.checked)}
          />
          <p className="mt-1 text-xs text-muted">{t('prefs.revokeTokensHint')}</p>
        </div>
      )}
      <Button type="submit" disabled={change.isPending}>
        {t('prefs.passwordSubmit')}
      </Button>
    </form>
  );
  // On the forced change page the surrounding shell is the card already
  if (onDone) return form;
  return (
    <Card title={t('prefs.passwordTitle')}>
      <Intro className="mb-4">{t('prefs.passwordIntro')}</Intro>
      {form}
    </Card>
  );
}

const sessionsKey = ['auth', 'sessions'];

function SessionsCard() {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: sessionsKey,
    queryFn: () => api.get<{ sessions: SessionRow[] }>('/auth/sessions'),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: sessionsKey });
  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/auth/sessions/${id}`),
    onSuccess: () => {
      notify('success', t('prefs.sessionRevoked'));
      refresh();
    },
  });
  const revokeOthers = useMutation({
    mutationFn: () => api.post('/auth/sessions/revoke-others'),
    onSuccess: () => {
      notify('success', t('prefs.sessionsRevoked'));
      refresh();
    },
  });
  const sessions = list.data?.sessions ?? [];
  const error = list.error ?? revoke.error ?? revokeOthers.error;

  return (
    <Card title={t('prefs.sessionsTitle')}>
      <Intro className="mb-4">{t('prefs.sessionsIntro')}</Intro>
      <ErrorText>{error && errorText(t, error)}</ErrorText>
      <Table columns={[t('prefs.sessionDevice'), t('prefs.sessionSince'), '']}>
        {sessions.map((session) => (
          <tr key={session.id}>
            <td>
              <span className="block">
                {describeAgent(session.userAgent)}{' '}
                {session.current && <Badge tone="accent">{t('prefs.sessionCurrent')}</Badge>}
              </span>
              <span className="font-mono text-xs text-muted">{session.ip}</span>
            </td>
            <td className="whitespace-nowrap text-muted">{formatDate(session.createdAt)}</td>
            <td className="text-right">
              {!session.current && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => revoke.mutate(session.id)}
                  disabled={revoke.isPending}
                >
                  {t('prefs.sessionRevoke')}
                </Button>
              )}
            </td>
          </tr>
        ))}
      </Table>
      {sessions.length > 1 && (
        <ConfirmButton
          className="mt-4"
          confirmLabel={t('common.confirm')}
          onConfirm={() => revokeOthers.mutate()}
          disabled={revokeOthers.isPending}
        >
          {t('prefs.sessionRevokeOthers')}
        </ConfirmButton>
      )}
    </Card>
  );
}

function Section({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <section className="space-y-4">
      <h2 className="font-semibold text-lg">{title}</h2>
      {children}
    </section>
  );
}

export function PreferencesPage() {
  const { t } = useTranslation();
  return (
    <div className="page space-y-4">
      <PageTitle icon="preferences">{t('prefs.title')}</PageTitle>
      <ProfileCard />
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Section title={t('prefs.display')}>
          <DisplayCard />
          <NotesCard />
        </Section>
        <Section title={t('prefs.security')}>
          <TwoFactorCard />
          <PasswordCard />
        </Section>
      </div>
      <SessionsCard />
    </div>
  );
}
