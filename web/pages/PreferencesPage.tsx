import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, type FormEvent, type ReactNode, useEffect, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SessionRow, UserInfo } from '../../shared/auth.ts';
import { describeAgent } from '../agent.ts';
import { ApiError, api } from '../api.ts';
import { authStatusQuery, useCurrentUser, useFormatDateTime } from '../auth.ts';
import { squarePicture } from '../avatar.ts';
import { Avatar } from '../components/Avatar.tsx';
import { PasswordField, Picker } from '../components/fields.tsx';
import { NavIcon } from '../components/NavIcon.tsx';
import { SettingRow, SettingsCard } from '../components/settings.tsx';
import { TwoFactorRow } from '../components/TwoFactorCard.tsx';
import {
  Badge,
  Button,
  Card,
  CheckboxField,
  ConfirmButton,
  ErrorText,
  Intro,
  Modal,
  Notice,
  PageTitle,
  Segmented,
  Table,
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

// Four tiles with swatches, applied at once and remembered in this browser
function ThemePicker() {
  const { t } = useTranslation();
  const [theme, pick] = useState<Theme>(storedTheme);
  const choose = (next: Theme) => {
    pick(next);
    setTheme(next);
  };
  return (
    <fieldset className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <legend className="sr-only">{t('prefs.theme')}</legend>
      {THEMES.map((option) => (
        <label
          key={option}
          className={`cursor-pointer overflow-hidden rounded-lg border-2 transition-colors has-[:focus-visible]:outline ${option === theme ? 'border-accent' : 'border-border hover:border-muted/60'}`}
        >
          <input
            type="radio"
            name="theme"
            value={option}
            checked={option === theme}
            onChange={() => choose(option)}
            className="sr-only"
          />
          <span className="flex h-9" aria-hidden="true">
            {THEME_SWATCHES[option].map((color) => (
              <span key={color} className="flex-1" style={{ background: color }} />
            ))}
          </span>
          <span
            className={`block truncate px-2 py-1.5 text-center text-xs ${option === theme ? 'bg-accent/15 font-semibold text-text' : 'text-muted'}`}
          >
            {t(`prefs.themes.${option}`)}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

// Every choice applies at once: no button to look for
function DisplayCard() {
  const { t, i18n } = useTranslation();
  const user = useCurrentUser();
  const queryClient = useQueryClient();
  const zoneId = useId();
  const zones = useMemo(() => Intl.supportedValuesOf('timeZone'), []);
  const now = useNow(1000);
  const save = useMutation({
    mutationFn: (timezone: string) => api.patch<{ user: UserInfo }>('/auth/preferences', { timezone }),
    onSuccess: ({ user: updated }) => {
      queryClient.setQueryData(authStatusQuery.queryKey, (old) => old && { ...old, user: updated });
      notify('success', t('prefs.saved'));
    },
    onError: (err) => notify('error', errorText(t, err)),
  });
  // Refused: the list goes back to the zone still in use
  const timezone = save.isPending ? save.variables : user.timezone;

  return (
    <SettingsCard>
      <SettingRow label={t('prefs.language')}>
        <Segmented
          label={t('prefs.language')}
          options={LANGUAGES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }))}
          value={i18n.language as (typeof LANGUAGES)[number]}
          onChange={setLanguage}
        />
      </SettingRow>
      <SettingRow label={t('prefs.theme')} hint={t('prefs.themeHint')} stacked>
        <ThemePicker />
      </SettingRow>
      <SettingRow
        label={t('prefs.timezone')}
        hint={t('prefs.timezonePreview', { time: formatDateTime(now.toISOString(), timezone, i18n.language) })}
        htmlFor={zoneId}
      >
        <Picker id={zoneId} value={timezone} disabled={save.isPending} onChange={(e) => save.mutate(e.target.value)}>
          <option value="browser">{t('prefs.timezoneBrowser', { zone: browserTimeZone() })}</option>
          {zones.map((zone) => (
            <option key={zone} value={zone}>
              {zone}
            </option>
          ))}
        </Picker>
      </SettingRow>
      <SettingRow label={t('prefs.closedNotes')} hint={t('prefs.closedNotesHint')}>
        <Button
          variant="secondary"
          onClick={() => notify('success', t('prefs.closedNotesShown', { count: showClosedNotices() }))}
        >
          {t('prefs.closedNotesShow')}
        </Button>
      </SettingRow>
    </SettingsCard>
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

// Also the whole page when an admin chose the password: tokens are not offered there
export function PasswordForm({ onDone, forced = false }: Readonly<{ onDone: () => void; forced?: boolean }>) {
  const { t } = useTranslation();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mismatch, setMismatch] = useState(false);
  // Only admins create API tokens
  const offerTokens = useCurrentUser().role === 'admin' && !forced;
  const [revokeTokens, setRevokeTokens] = useState(false);

  const change = useMutation({
    mutationFn: () =>
      api.post<{ revokedTokens: number }>('/auth/password', {
        currentPassword,
        newPassword,
        revokeTokens: offerTokens && revokeTokens,
      }),
    onSuccess: ({ revokedTokens }) => {
      notify('success', t('prefs.passwordChanged'));
      if (revokedTokens > 0) notify('warning', t('prefs.tokensRevoked', { count: revokedTokens }));
      onDone();
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setMismatch(newPassword !== confirm);
    if (newPassword === confirm) change.mutate();
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {change.error && <Notice tone="danger">{errorText(t, change.error)}</Notice>}
      <PasswordField
        label={t('prefs.currentPassword')}
        value={currentPassword}
        onChange={(e) => setCurrentPassword(e.target.value)}
        autoComplete="current-password"
        required
      />
      <PasswordField
        label={t('prefs.newPassword')}
        hint={t('auth.passwordHint')}
        value={newPassword}
        onChange={(e) => setNewPassword(e.target.value)}
        autoComplete="new-password"
        minLength={10}
        required
      />
      <PasswordField
        label={t('auth.passwordConfirm')}
        error={mismatch && newPassword !== confirm ? t('auth.passwordMismatch') : undefined}
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        autoComplete="new-password"
        required
      />
      {offerTokens && (
        <div className="rounded-lg border border-border bg-bg0 p-3">
          <CheckboxField
            label={t('prefs.revokeTokens')}
            checked={revokeTokens}
            onChange={(e) => setRevokeTokens(e.target.checked)}
          />
          <p className="mt-1.5 text-muted text-xs">{t('prefs.revokeTokensHint')}</p>
        </div>
      )}
      <div className="flex justify-end">
        <Button type="submit" disabled={change.isPending}>
          {t('prefs.passwordSubmit')}
        </Button>
      </div>
    </form>
  );
}

function PasswordRow() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <SettingRow label={t('prefs.passwordTitle')} hint={<Intro className="text-xs">{t('prefs.passwordIntro')}</Intro>}>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {t('prefs.passwordChange')}
      </Button>
      <Modal open={open} title={t('prefs.passwordSubmit')} onClose={() => setOpen(false)}>
        <PasswordForm onDone={() => setOpen(false)} />
      </Modal>
    </SettingRow>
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
        </Section>
        <Section title={t('prefs.security')}>
          <SettingsCard>
            <PasswordRow />
            <TwoFactorRow />
          </SettingsCard>
        </Section>
      </div>
      <SessionsCard />
    </div>
  );
}
