import { useTranslation } from 'react-i18next';
import type { SafeRangeId } from '../../shared/safeRanges.ts';
import { JailsByHost } from '../components/HostTag.tsx';
import { Notice } from '../components/ui.tsx';
import { IpLink } from './JailsPage.tsx';

type Ban = { ip: string; jail: string; safe?: SafeRangeId | null };

// Bans that cut off more than an attacker: what each one breaks, and what to do about it
export function SafeBans({ hostId, bans }: Readonly<{ hostId: number; bans: Ban[] }>) {
  const { t } = useTranslation();
  const byRange = new Map<SafeRangeId, Map<string, string[]>>();
  for (const { ip, jail, safe } of bans) {
    if (!safe) continue;
    const ips = byRange.get(safe) ?? new Map<string, string[]>();
    ips.set(ip, [...(ips.get(ip) ?? []), jail]);
    byRange.set(safe, ips);
  }
  if (byRange.size === 0) return null;
  const count = [...byRange.values()].reduce((sum, ips) => sum + ips.size, 0);
  return (
    <Notice>
      <p className="font-semibold">{t('safeRanges.bannedTitle', { count })}</p>
      {[...byRange].map(([safe, ips]) => (
        <div key={safe} className="mt-2 space-y-1">
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {[...ips].map(([ip, jails]) => (
              <span key={ip} className="inline-flex flex-wrap items-center gap-x-1.5">
                <span className="font-mono">
                  <IpLink hostId={hostId} ip={ip} />
                </span>
                <JailsByHost names={jails} linkFrom={hostId} />
              </span>
            ))}
          </p>
          <p className="text-text">{t(`safeRanges.why.${safe}`)}</p>
        </div>
      ))}
      <p className="mt-2 text-text">{t('safeRanges.bannedTodo')}</p>
    </Notice>
  );
}
