import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Role, UserRow } from '../../../shared/auth.ts';
import { api } from '../../api.ts';
import { useCurrentUser, useFormatDateTime } from '../../auth.ts';
import { Avatar } from '../../components/Avatar.tsx';
import { ChoiceTiles, Picker } from '../../components/fields.tsx';
import { QueryStatus } from '../../components/QueryStatus.tsx';
import { SettingFields, SettingsCard } from '../../components/settings.tsx';
import {
  Badge,
  Button,
  ConfirmButton,
  ErrorText,
  Intro,
  Modal,
  PageTitle,
  Table,
  TextField,
} from '../../components/ui.tsx';
import { errorText } from '../../errors.ts';
import { notify } from '../../stores/notificationStore.ts';

const ROLES: Role[] = ['viewer', 'operator', 'admin'];
const usersKey = ['users'];

function RoleOptions() {
  const { t } = useTranslation();
  return ROLES.map((r) => (
    <option key={r} value={r}>
      {t(`roles.${r}`)}
    </option>
  ));
}

function CreateUserForm({ onDone }: Readonly<{ onDone: () => void }>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('viewer');

  const create = useMutation({
    mutationFn: () => api.post('/users', { username, password, role }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: usersKey });
      notify('success', t('users.created', { username }));
      onDone();
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate();
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <ErrorText>{create.error && errorText(t, create.error)}</ErrorText>
      <SettingsCard title={t('users.account')}>
        <SettingFields>
          <div className="grid gap-x-5 sm:grid-cols-2">
            <TextField
              label={t('auth.username')}
              hint={t('auth.usernameHint')}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="off"
              required
            />
            <TextField
              label={t('users.firstPassword')}
              hint={t('users.firstPasswordHint')}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              minLength={10}
              required
            />
          </div>
        </SettingFields>
      </SettingsCard>
      <ChoiceTiles
        legend={t('users.role')}
        className="sm:grid-cols-3"
        value={role}
        onChange={setRole}
        options={ROLES.map((r) => ({ value: r, label: t(`roles.${r}`), hint: t(`users.roleHint.${r}`) }))}
      />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {t('users.createSubmit')}
        </Button>
      </div>
    </form>
  );
}

function PasswordReset({ user, onDone }: { user: UserRow; onDone: () => void }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const reset = useMutation({
    mutationFn: () => api.patch(`/users/${user.id}`, { password }),
    onSuccess: () => {
      notify('success', t('users.passwordReset', { username: user.username }));
      onDone();
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    reset.mutate();
  }

  return (
    <form onSubmit={submit}>
      <ErrorText>{reset.error && errorText(t, reset.error)}</ErrorText>
      <TextField
        label={t('users.newPasswordFor', { username: user.username })}
        hint={t('users.passwordResetHint')}
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="new-password"
        minLength={10}
        required
        autoFocus
      />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={reset.isPending}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}

function UserRowView({ user, isSelf }: { user: UserRow; isSelf: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const formatDate = useFormatDateTime();
  const [resetting, setResetting] = useState(false);
  const onError = (err: Error) => notify('error', errorText(t, err));
  const refresh = () => queryClient.invalidateQueries({ queryKey: usersKey });

  const changeRole = useMutation({
    mutationFn: (role: Role) => api.patch(`/users/${user.id}`, { role }),
    onSuccess: () => {
      refresh();
      notify('success', t('users.roleChanged', { username: user.username }));
    },
    onError,
  });
  const setDisabled = useMutation({
    mutationFn: (disabled: boolean) => api.patch(`/users/${user.id}`, { disabled }),
    onSuccess: (_, disabled) => {
      refresh();
      notify('success', t(disabled ? 'users.disabledDone' : 'users.enabledDone', { username: user.username }));
    },
    onError,
  });
  const dropAvatar = useMutation({
    mutationFn: () => api.delete(`/users/${user.id}/avatar`),
    onSuccess: () => {
      refresh();
      notify('success', t('users.avatarRemoved', { username: user.username }));
    },
    onError,
  });
  const resetTotp = useMutation({
    mutationFn: () => api.delete(`/users/${user.id}/totp`),
    onSuccess: () => {
      refresh();
      notify('success', t('users.totpReset', { username: user.username }));
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/users/${user.id}`),
    onSuccess: () => {
      refresh();
      notify('success', t('users.deleted', { username: user.username }));
    },
    onError,
  });

  return (
    <>
      <tr>
        <td className="font-medium">
          <span className="inline-flex items-center gap-2">
            <Avatar user={user} size={32} />
            {user.username} {isSelf && <Badge tone="accent">{t('users.you')}</Badge>}
            {user.disabledAt && <Badge tone="danger">{t('users.disabled')}</Badge>}
            {user.mustChangePassword && !user.disabledAt && <Badge>{t('users.mustChange')}</Badge>}
            {user.totp && <Badge tone="ok">{t('users.totp')}</Badge>}
          </span>
        </td>
        <td>
          {isSelf ? (
            <Badge>{t(`roles.${user.role}`)}</Badge>
          ) : (
            <Picker
              aria-label={t('users.role')}
              value={user.role}
              disabled={changeRole.isPending}
              onChange={(e) => changeRole.mutate(e.target.value as Role)}
              className="w-44"
            >
              <RoleOptions />
            </Picker>
          )}
        </td>
        <td className="whitespace-nowrap text-muted">{formatDate(user.createdAt)}</td>
        <td className="whitespace-nowrap text-muted">{formatDate(user.lastLoginAt) || t('users.never')}</td>
        <td>
          {!isSelf && (
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => setResetting(true)}>
                {t('users.resetPassword')}
              </Button>
              {user.disabledAt ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setDisabled.mutate(false)}
                  disabled={setDisabled.isPending}
                >
                  {t('users.enable')}
                </Button>
              ) : (
                <ConfirmButton
                  size="sm"
                  confirmLabel={t('common.confirm')}
                  onConfirm={() => setDisabled.mutate(true)}
                  disabled={setDisabled.isPending}
                >
                  {t('users.disable')}
                </ConfirmButton>
              )}
              {user.totp && (
                <ConfirmButton
                  size="sm"
                  confirmLabel={t('common.confirm')}
                  onConfirm={() => resetTotp.mutate()}
                  disabled={resetTotp.isPending}
                  title={t('users.totpResetHint')}
                >
                  {t('users.totpResetButton')}
                </ConfirmButton>
              )}
              {user.avatarAt && (
                <ConfirmButton
                  size="sm"
                  confirmLabel={t('common.confirm')}
                  onConfirm={() => dropAvatar.mutate()}
                  disabled={dropAvatar.isPending}
                >
                  {t('users.removeAvatar')}
                </ConfirmButton>
              )}
              <ConfirmButton
                size="sm"
                confirmLabel={t('common.confirm')}
                onConfirm={() => remove.mutate()}
                disabled={remove.isPending}
              >
                {t('common.delete')}
              </ConfirmButton>
            </div>
          )}
        </td>
      </tr>
      <Modal open={resetting} title={t('users.resetPassword')} onClose={() => setResetting(false)}>
        {resetting && <PasswordReset user={user} onDone={() => setResetting(false)} />}
      </Modal>
    </>
  );
}

export function UsersPage() {
  const { t } = useTranslation();
  const me = useCurrentUser();
  const users = useQuery({ queryKey: usersKey, queryFn: () => api.get<{ users: UserRow[] }>('/users') });
  const [creating, setCreating] = useState(false);

  return (
    <div className="page space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle icon="users">{t('users.title')}</PageTitle>
        <Button onClick={() => setCreating(true)}>{t('users.addButton')}</Button>
      </div>
      <Intro lead>{t('users.intro')}</Intro>
      <QueryStatus query={users} />
      {users.data && (
        <Table columns={[t('auth.username'), t('users.role'), t('users.createdAt'), t('users.lastLogin'), '']}>
          {users.data.users.map((user) => (
            <UserRowView key={user.id} user={user} isSelf={user.id === me.id} />
          ))}
        </Table>
      )}
      <Modal open={creating} title={t('users.createTitle')} size="lg" onClose={() => setCreating(false)}>
        {creating && <CreateUserForm onDone={() => setCreating(false)} />}
      </Modal>
    </div>
  );
}
