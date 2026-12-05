import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TotpSetup, TotpStatus } from '../../shared/auth.ts';
import { api } from '../api.ts';
import { authStatusQuery } from '../auth.ts';
import { errorText } from '../errors.ts';
import { notify } from '../stores/notificationStore.ts';
import { Badge, Button, Card, ConfirmButton, ErrorText, TextField } from './ui.tsx';

const statusKey = ['auth', 'totp'];

// The code field: 6 digits from the app, or a recovery code
function CodeField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <TextField
      label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      autoComplete="one-time-code"
      inputMode="text"
      maxLength={32}
      required
    />
  );
}

// Shown once, after turning it on or asking for new ones
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const { t } = useTranslation();
  async function copy() {
    await navigator.clipboard.writeText(codes.join('\n'));
    notify('success', t('totp.codesCopied'));
  }
  return (
    <div className="space-y-3">
      <p className="text-sm">{t('totp.codesIntro')}</p>
      <ul className="grid grid-cols-2 gap-2 rounded-md border border-border bg-bg0 p-3 font-mono text-sm sm:grid-cols-5">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={copy}>
          {t('totp.copyCodes')}
        </Button>
        <Button onClick={onDone}>{t('totp.codesSaved')}</Button>
      </div>
    </div>
  );
}

// Two-factor sign-in of the signed-in user: set up with a QR code, turned off or new recovery
// codes with a code. The password is asked again by the API client when the server wants it.
export function TwoFactorCard() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: statusKey, queryFn: () => api.get<TotpStatus>('/auth/totp') });
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState('');

  const refresh = () => {
    setCode('');
    void queryClient.invalidateQueries({ queryKey: statusKey });
    void queryClient.invalidateQueries({ queryKey: authStatusQuery.queryKey });
  };
  const start = useMutation({ mutationFn: () => api.post<TotpSetup>('/auth/totp/setup'), onSuccess: setSetup });
  const enable = useMutation({
    mutationFn: () => api.post<{ recoveryCodes: string[] }>('/auth/totp/enable', { code }),
    onSuccess: ({ recoveryCodes }) => {
      setSetup(null);
      setCodes(recoveryCodes);
      notify('success', t('totp.enabled'));
      refresh();
    },
  });
  const renew = useMutation({
    mutationFn: () => api.post<{ recoveryCodes: string[] }>('/auth/totp/recovery-codes', { code }),
    onSuccess: ({ recoveryCodes }) => {
      setCodes(recoveryCodes);
      refresh();
    },
  });
  const disable = useMutation({
    mutationFn: () => api.post('/auth/totp/disable', { code }),
    onSuccess: () => {
      notify('success', t('totp.disabled'));
      refresh();
    },
  });
  const error = status.error ?? start.error ?? enable.error ?? renew.error ?? disable.error;
  const on = status.data?.enabled ?? false;

  function confirmSetup(e: FormEvent) {
    e.preventDefault();
    enable.mutate();
  }

  let body: ReactNode;
  if (codes) {
    body = <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />;
  } else if (setup) {
    body = (
      <form onSubmit={confirmSetup} className="space-y-3">
        <p className="text-sm">{t('totp.scan')}</p>
        <div className="flex flex-wrap items-center gap-4">
          <img
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(setup.qrSvg)}`}
            alt={t('totp.qrAlt')}
            className="size-48 rounded-md bg-white"
          />
          <div className="min-w-0 space-y-1 text-sm">
            <p className="text-muted">{t('totp.manual')}</p>
            <code className="block break-all font-mono">{setup.secret.match(/.{1,4}/g)?.join(' ')}</code>
          </div>
        </div>
        <CodeField label={t('totp.firstCode')} value={code} onChange={setCode} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={enable.isPending}>
            {t('totp.confirm')}
          </Button>
          <Button type="button" variant="secondary" onClick={() => setSetup(null)}>
            {t('common.cancel')}
          </Button>
        </div>
      </form>
    );
  } else if (on) {
    body = (
      <div className="space-y-3">
        <p className="text-sm text-muted">
          {t('totp.codesLeft', { count: status.data?.recoveryCodesLeft ?? 0 })} {t('totp.onIntro')}
        </p>
        <CodeField label={t('totp.codeToChange')} value={code} onChange={setCode} />
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={!code || renew.isPending} onClick={() => renew.mutate()}>
            {t('totp.newCodes')}
          </Button>
          <ConfirmButton
            variant="danger"
            disabled={!code || disable.isPending}
            confirmLabel={t('totp.disableConfirm')}
            onConfirm={() => disable.mutate()}
          >
            {t('totp.disable')}
          </ConfirmButton>
        </div>
      </div>
    );
  } else {
    body = (
      <div className="space-y-3">
        <p className="text-sm text-muted">{t('totp.offIntro')}</p>
        <Button onClick={() => start.mutate()} disabled={start.isPending || status.isPending}>
          {t('totp.enable')}
        </Button>
      </div>
    );
  }

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          {t('totp.title')} <Badge tone={on ? 'ok' : 'neutral'}>{on ? t('totp.on') : t('totp.off')}</Badge>
        </span>
      }
    >
      <ErrorText>{error && errorText(t, error)}</ErrorText>
      {body}
    </Card>
  );
}
