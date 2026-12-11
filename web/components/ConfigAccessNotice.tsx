import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useCurrentUser, useReadOnly } from '../auth.ts';
import { type ConfigAccess, type ConfigAccessInput, configAccess } from '../configAccess.ts';
import { hostsQuery } from '../hosts.ts';
import { Notice } from './ui.tsx';

// The access check for one instance, with what the signed-in user and the server allow
export function useConfigAccess(
  hostId: number,
  input: Pick<ConfigAccessInput, 'purpose' | 'persistable' | 'writable'>,
) {
  const { role } = useCurrentUser();
  const readOnly = useReadOnly();
  const host = useQuery(hostsQuery).data?.hosts.find((h) => h.id === hostId);
  return configAccess({ ...input, role, readOnly, host });
}

// Says whether a jail can be changed or created here, and if not fully, what is missing and how to
// fix it: green when everything is in place, amber otherwise
export function ConfigAccessNotice({
  access,
  purpose,
}: Readonly<{ access: ConfigAccess; purpose: 'edit' | 'create' }>) {
  const { t } = useTranslation();
  const issues = access.blocked.length > 0 ? access.blocked : access.warnings;
  if (issues.length === 0) {
    return (
      <Notice tone="ok" dismiss={`configAccess.full.${purpose}`}>
        {t(`configAccess.full.${purpose}`)}
      </Notice>
    );
  }
  const title = access.blocked.length > 0 ? `configAccess.blocked.${purpose}` : 'configAccess.partial';
  return (
    <Notice>
      <span className="block font-semibold">{t(title)}</span>
      <span className="mt-1 block space-y-1">
        {issues.map((issue) => (
          <span key={issue} className="block">
            · {t(`configAccess.issues.${issue}`)}
          </span>
        ))}
      </span>
    </Notice>
  );
}
