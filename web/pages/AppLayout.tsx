import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UpdateStatus } from '../../shared/updates.ts';
import { api } from '../api.ts';
import { healthQuery, useCurrentUser, useReadOnly } from '../auth.ts';
import { Avatar } from '../components/Avatar.tsx';
import { CommandPalette } from '../components/CommandPalette.tsx';
import { HostPicker } from '../components/HostSwitch.tsx';
import { NavIcon } from '../components/NavIcon.tsx';
import { ReauthDialog } from '../components/ReauthDialog.tsx';
import { Logo } from '../components/ui.tsx';
import { NAV_GROUPS, navItems } from '../nav.ts';
import { type NavBadge, useNavBadges } from '../navBadges.ts';
import { usePersisted } from '../persisted.ts';
import { DISMISS_KEY, updatesQuery } from '../updates.ts';

type NavGroupDef = (typeof NAV_GROUPS)[number];

const FOLDS = ['open', 'shut'] as const;
const SIZES = ['full', 'rail'] as const;

const linkClass =
  'flex items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm text-muted hover:bg-bg2 hover:text-text';
const iconButton = 'rounded-md p-1.5 text-muted hover:bg-bg2 hover:text-text';

const BADGE_TONE: Record<NavBadge['tone'], string> = {
  danger: 'bg-danger/15 text-[#ffa198]',
  warn: 'bg-[#bb800926] text-[#e3b341]',
  ok: 'bg-ok',
};
const DOT_TONE: Record<NavBadge['tone'], string> = { danger: 'bg-danger', warn: 'bg-[#d29922]', ok: 'bg-ok' };

// A count in a pill, or a dot when there is nothing to count (and always in the rail)
function Badge({ badge, rail }: { badge: NavBadge; rail: boolean }) {
  if (rail || badge.count === undefined) {
    return (
      <span
        aria-hidden="true"
        className={`size-1.5 shrink-0 rounded-full ${DOT_TONE[badge.tone]} ${rail ? 'md:absolute md:top-1.5 md:right-2.5' : 'ml-auto'}`}
      />
    );
  }
  return (
    <span className={`ml-auto rounded-full px-1.5 text-[11px] leading-[18px] ${BADGE_TONE[badge.tone]}`}>
      {badge.count}
    </span>
  );
}

// Served by the API server, outside the SPA router
function ApiDocsLink({ rail }: Readonly<{ rail: boolean }>) {
  const { t } = useTranslation();
  return (
    <a
      href="/api/docs/"
      target="_blank"
      rel="noreferrer"
      title={rail ? t('nav.apiDocs') : undefined}
      className={`${linkClass} ${rail ? 'md:justify-center md:px-0' : ''}`}
    >
      <NavIcon name="apiDocs" />
      <span className={rail ? 'md:sr-only' : ''}>{t('nav.apiDocs')}</span>
    </a>
  );
}

// Folded until someone opens them: not used every day
const SHUT_AT_FIRST: string[] = ['admin', 'help'];

function NavGroup({
  group,
  rail,
  isAdmin,
  badges,
}: {
  group: NavGroupDef;
  rail: boolean;
  isAdmin: boolean;
  badges: Record<string, NavBadge | undefined>;
}) {
  const { t } = useTranslation();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [fold, setFold] = usePersisted(
    `bvr.nav.${group.id}`,
    FOLDS,
    SHUT_AT_FIRST.includes(group.id) ? 'shut' : 'open',
  );
  const items = group.items.filter((item) => isAdmin || !('adminOnly' in item));
  // The group of the page on screen stays open, and the rail always shows every icon
  const shut = fold === 'shut' && !rail && !items.some((item) => item.to === path);
  // A folded group takes the colour of what waits inside
  const waiting = items.map((item) => badges[item.to]).find(Boolean);

  return (
    <div
      className={`flex gap-1 md:flex-col md:gap-0.5 ${rail ? 'md:border-border md:border-t md:pt-2 md:first:border-t-0 md:first:pt-0' : ''}`}
    >
      {!rail && (
        <button
          type="button"
          aria-expanded={!shut}
          onClick={() => setFold(shut ? 'open' : 'shut')}
          className="hidden items-center justify-between rounded-md px-3 py-1 text-xs font-medium text-muted hover:text-text md:flex"
        >
          {t(`nav.groups.${group.id}`)}
          <span className="flex items-center gap-1.5">
            {shut && (
              <span
                className={`rounded-full px-1.5 text-[11px] leading-[18px] ${waiting ? BADGE_TONE[waiting.tone === 'ok' ? 'warn' : waiting.tone] : 'bg-bg2'}`}
              >
                {items.length + (group.id === 'help' ? 1 : 0)}
              </span>
            )}
            <NavIcon name="chevron" size={14} className={`transition-transform ${shut ? '-rotate-90' : ''}`} />
          </span>
        </button>
      )}
      <div className={`flex gap-1 md:flex-col md:gap-0.5 ${shut ? 'md:hidden' : ''}`}>
        {items.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            title={rail ? t(item.label) : undefined}
            activeOptions={{ exact: true }}
            className={`${linkClass} relative ${rail ? 'md:justify-center md:px-0' : ''}`}
            activeProps={{ className: 'bg-accent/15 font-medium text-accent' }}
          >
            <NavIcon name={item.icon} />
            <span className={rail ? 'md:sr-only' : ''}>{t(item.label)}</span>
            {badges[item.to] && <Badge badge={badges[item.to] as NavBadge} rail={rail} />}
          </Link>
        ))}
        {group.id === 'help' && <ApiDocsLink rail={rail} />}
      </div>
    </div>
  );
}

// Who is signed in, at the foot of the menu: opens the preferences, signs out, folds the menu into a rail
function UserBlock({ rail, toggleRail }: { rail: boolean; toggleRail: () => void }) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const logout = useMutation({
    mutationFn: () => api.post('/auth/logout'),
    onSettled: () => {
      queryClient.clear();
      navigate({ to: '/login' });
    },
  });

  return (
    <div className={`flex items-center gap-1 border-border border-t px-3 py-3 ${rail ? 'md:flex-col md:px-2' : ''}`}>
      <Link
        to="/preferences"
        title={rail ? user.username : undefined}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md p-1 hover:bg-bg2"
      >
        <Avatar user={user} size={30} />
        <span className={`flex min-w-0 flex-col leading-tight ${rail ? 'md:sr-only' : ''}`}>
          <span className="truncate text-sm">{user.username}</span>
          <span className="text-xs text-muted">{t(`roles.${user.role}`)}</span>
        </span>
      </Link>
      <button
        type="button"
        onClick={() => logout.mutate()}
        title={t('auth.logout')}
        className={`${iconButton} inline-flex`}
      >
        <NavIcon name="logout" />
        <span className="sr-only">{t('auth.logout')}</span>
      </button>
      <button
        type="button"
        onClick={toggleRail}
        title={t(rail ? 'nav.expand' : 'nav.collapse')}
        className={`${iconButton} hidden md:inline-flex`}
      >
        <NavIcon name={rail ? 'expand' : 'collapse'} />
        <span className="sr-only">{t(rail ? 'nav.expand' : 'nav.collapse')}</span>
      </button>
    </div>
  );
}

// A pulsing dot: still for those who ask for less motion
function UpdateDot({ className = '' }: Readonly<{ className?: string }>) {
  return (
    <span className={`relative flex size-2 ${className}`} aria-hidden>
      <span className="absolute inline-flex size-full rounded-full bg-accent opacity-75 motion-safe:animate-ping" />
      <span className="relative inline-flex size-2 rounded-full bg-accent" />
    </span>
  );
}

// A newer release, for admins, once the opt-in check found one; closed for that version only
function UpdateBanner({ status }: Readonly<{ status: UpdateStatus }>) {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(DISMISS_KEY);
    } catch {
      return null;
    }
  });
  if (!status.newer || !status.latest || dismissed === status.latest) return null;
  const close = () => {
    try {
      localStorage.setItem(DISMISS_KEY, status.latest ?? '');
    } catch {
      // Private window: closed for this page only
    }
    setDismissed(status.latest);
  };
  return (
    <div
      role="status"
      className="mb-4 flex items-center gap-3 rounded-md border border-accent/50 bg-accent/10 px-4 py-2 text-sm"
    >
      <UpdateDot />
      <p className="flex-1">
        <span className="font-semibold">{t('updates.bannerTitle', { version: status.latest })}</span>{' '}
        <span className="text-muted">{t('updates.bannerText', { current: status.current })}</span>{' '}
        {status.url && (
          <a className="text-accent hover:underline" href={status.url} target="_blank" rel="noreferrer">
            {t('updates.notes', { version: status.latest })}
          </a>
        )}
      </p>
      <button
        type="button"
        onClick={close}
        aria-label={t('updates.close')}
        title={t('updates.close')}
        className="rounded p-1 text-muted hover:bg-bg2 hover:text-text"
      >
        <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
          <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}

const REPO_URL = 'https://github.com/Erreur32/BanviewR';
const CHANGELOG_URL = `${REPO_URL}/blob/main/CHANGELOG.md`;

export function AppLayout() {
  const { t } = useTranslation();
  const readOnly = useReadOnly();
  const version = useQuery(healthQuery).data?.version;
  const isAdmin = useCurrentUser().role === 'admin';
  const update = useQuery({ ...updatesQuery, enabled: isAdmin }).data;
  const newer = isAdmin && update?.newer && update.latest ? update : null;
  const [size, setSize] = usePersisted('bvr.nav.size', SIZES, 'full');
  const rail = size === 'rail';
  const badges = useNavBadges();
  const [searching, setSearching] = useState(false);

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside
        className={`flex flex-col border-border border-b bg-bg1 md:sticky md:top-0 md:h-screen md:shrink-0 md:border-r md:border-b-0 ${rail ? 'md:w-16' : 'md:w-60'}`}
      >
        <div className={`flex flex-col items-start gap-1 px-5 py-4 ${rail ? 'md:items-center md:px-0' : ''}`}>
          <Logo size={22} className={`text-lg ${rail ? 'md:hidden' : ''}`} />
          {rail && <Logo size={22} iconOnly className="hidden md:inline-flex" />}
          {/* The running version, opening the changelog on GitHub (a link the user follows, nothing
              fetched); with a newer release found, its notes, in the accent colour with a dot */}
          {version && (
            <a
              href={newer?.url ?? CHANGELOG_URL}
              target="_blank"
              rel="noreferrer"
              title={newer ? t('updates.linkTitle', { version: newer.latest, current: version }) : t('nav.changelog')}
              className={`inline-flex items-center gap-1.5 font-mono hover:text-text hover:underline ${newer ? 'text-accent' : 'text-muted'} ${rail ? 'text-xs md:text-[10px]' : 'text-xs'}`}
            >
              v{version}
              {newer && <UpdateDot />}
            </a>
          )}
        </div>
        {/* The rail has no room for the picker: unfold the menu to change instance */}
        <div className={rail ? 'md:hidden' : ''}>
          <HostPicker />
        </div>
        <button
          type="button"
          onClick={() => setSearching(true)}
          title={t('search.title')}
          className={`mx-3 mb-3 hidden items-center gap-2 rounded-md border border-border px-3 py-1.5 text-xs text-muted hover:text-text md:flex ${rail ? 'md:mx-2 md:justify-center md:px-0' : ''}`}
        >
          <NavIcon name="search" size={14} />
          <span className={rail ? 'md:sr-only' : 'flex-1 text-left'}>{t('search.button')}</span>
          {!rail && <kbd className="rounded border border-border px-1 font-mono text-[11px]">Ctrl K</kbd>}
        </button>
        <nav
          aria-label={t('nav.menu')}
          className={`flex gap-1 overflow-x-auto px-3 pb-3 md:flex-1 md:flex-col md:gap-3 md:overflow-y-auto ${rail ? 'md:px-2' : ''}`}
        >
          {NAV_GROUPS.filter((group) => isAdmin || !('adminOnly' in group)).map((group) => (
            <NavGroup key={group.id} group={group} rail={rail} isAdmin={isAdmin} badges={badges} />
          ))}
        </nav>
        <UserBlock rail={rail} toggleRail={() => setSize(rail ? 'full' : 'rail')} />
      </aside>

      <main className="min-w-0 flex-1 px-4 py-6 md:px-8">
        {readOnly && (
          <p role="status" className="mb-4 rounded-md border border-border bg-bg1 px-4 py-2 text-sm text-muted">
            <span className="font-semibold text-text">{t('readOnly.title')}</span> {t('readOnly.text')}
          </p>
        )}
        {newer && <UpdateBanner status={newer} />}
        <Outlet />
      </main>
      <ReauthDialog />
      <CommandPalette items={navItems(isAdmin)} open={searching} setOpen={setSearching} />
    </div>
  );
}
