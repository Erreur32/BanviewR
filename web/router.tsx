import { QueryCache, QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, createRoute, createRouter, Outlet, redirect } from '@tanstack/react-router';
import { ApiError } from './api.ts';
import { authStatusQuery } from './auth.ts';
import { checkSearch } from './checkSearch.ts';
import { Toasts } from './components/Toasts.tsx';
import i18n from './i18n.ts';
import { addressesSearch, type TabPath, tabRedirect } from './linkSearch.ts';
import { AllowlistPage } from './pages/AllowlistPage.tsx';
import { AppLayout } from './pages/AppLayout.tsx';
import { ApprovalsPage } from './pages/ApprovalsPage.tsx';
import { AuditPage } from './pages/admin/AuditPage.tsx';
import { CloudflarePage } from './pages/admin/CloudflarePage.tsx';
import { GeoIpPage } from './pages/admin/GeoIpPage.tsx';
import { NotificationsPage } from './pages/admin/NotificationsPage.tsx';
import { TokensPage } from './pages/admin/TokensPage.tsx';
import { UpdatesPage } from './pages/admin/UpdatesPage.tsx';
import { UsersPage } from './pages/admin/UsersPage.tsx';
import { BlocklistsPage } from './pages/BlocklistsPage.tsx';
import { ChangePasswordPage } from './pages/ChangePasswordPage.tsx';
import { ConfigPage } from './pages/ConfigPage.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { FirewallPage } from './pages/FirewallPage.tsx';
import { HelpPage } from './pages/HelpPage.tsx';
import { InstancesPage } from './pages/InstancesPage.tsx';
import { IpPage } from './pages/IpPage.tsx';
import { JailPage } from './pages/JailPage.tsx';
import { JailsPage } from './pages/JailsPage.tsx';
import { LibraryPage } from './pages/LibraryPage.tsx';
import { LivePage } from './pages/LivePage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { LogPage } from './pages/LogPage.tsx';
import { PreferencesPage } from './pages/PreferencesPage.tsx';
import { SetupPage } from './pages/SetupPage.tsx';
import { StatsPage } from './pages/StatsPage.tsx';
import { returnSearch } from './returnTo.ts';
import { notify } from './stores/notificationStore.ts';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // An error the server answered (bad input, fail2ban down) comes back the same on retry.
      // Network failures and HTTP errors (INTERNAL, e.g. a proxy while the server restarts) are retried.
      retry: (failures, err) => failures < 3 && !(err instanceof ApiError && err.code !== 'INTERNAL'),
    },
  },
  queryCache: new QueryCache({
    // A session that expires while the app is open sends the user back to the sign-in page
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'UNAUTHORIZED') {
        notify('info', i18n.t('auth.sessionExpired'));
        queryClient.clear();
        // Back to the same page once signed in again
        router.navigate({ to: '/login', search: returnSearch({ next: router.state.location.href }) });
      }
    },
  }),
});

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: () => (
    <>
      <Outlet />
      <Toasts />
    </>
  ),
});

const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/setup',
  beforeLoad: async ({ context }) => {
    const status = await context.queryClient.ensureQueryData(authStatusQuery);
    if (!status.setupRequired) throw redirect({ to: '/' });
  },
  component: SetupPage,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: returnSearch,
  beforeLoad: async ({ context, search }) => {
    const status = await context.queryClient.ensureQueryData(authStatusQuery);
    if (status.setupRequired) throw redirect({ to: '/setup' });
    if (status.user) throw redirect({ href: search.next ?? '/' });
  },
  component: LoginPage,
});

// Every signed-in page lives under this layout
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: async ({ context, location }) => {
    const status = await context.queryClient.ensureQueryData(authStatusQuery);
    if (status.setupRequired) throw redirect({ to: '/setup' });
    // The page asked for (a link from another tool, a bookmark) opens once signed in
    const search = returnSearch({ next: location.href });
    if (!status.user) throw redirect({ to: '/login', search });
    if (status.user.mustChangePassword) throw redirect({ to: '/change-password', search });
  },
  component: AppLayout,
});

const changePasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/change-password',
  validateSearch: returnSearch,
  beforeLoad: async ({ context, search }) => {
    const status = await context.queryClient.ensureQueryData(authStatusQuery);
    if (!status.user) throw redirect({ to: '/login', search });
    if (!status.user.mustChangePassword) throw redirect({ href: search.next ?? '/' });
  },
  component: ChangePasswordPage,
});

// Sends an unknown tab to the page itself, and ?tab= to the tab's own address
const checkTab =
  (page: TabPath) =>
  ({ params, location }: { params: { tab?: string }; location: { search: object } }) => {
    const { tab: oldTab, ...search } = location.search as Record<string, unknown>;
    const moved = tabRedirect(page, params.tab, oldTab);
    if (moved) throw redirect({ to: `${page}/{-$tab}`, params: moved, search, replace: true });
  };

const dashboardRoute = createRoute({ getParentRoute: () => appRoute, path: '/', component: DashboardPage });
const instancesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/instances/{-$tab}',
  beforeLoad: checkTab('/instances'),
  validateSearch: checkSearch,
  component: InstancesPage,
});
const jailsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/jails/{-$tab}',
  beforeLoad: checkTab('/jails'),
  component: JailsPage,
});
const statsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/stats/{-$tab}',
  beforeLoad: checkTab('/stats'),
  validateSearch: addressesSearch,
  component: StatsPage,
});
// Now a tab of the statistics: old links and bookmarks still work
const addressesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/addresses',
  validateSearch: addressesSearch,
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/stats/{-$tab}', params: { tab: 'addresses' }, search, replace: true });
  },
});
const liveRoute = createRoute({ getParentRoute: () => appRoute, path: '/live', component: LivePage });
const logRoute = createRoute({ getParentRoute: () => appRoute, path: '/log', component: LogPage });
const firewallRoute = createRoute({ getParentRoute: () => appRoute, path: '/firewall', component: FirewallPage });
const blocklistsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/blocklists/{-$tab}',
  beforeLoad: checkTab('/blocklists'),
  component: BlocklistsPage,
});
const configRoute = createRoute({ getParentRoute: () => appRoute, path: '/config', component: ConfigPage });
const libraryRoute = createRoute({ getParentRoute: () => appRoute, path: '/templates', component: LibraryPage });
// Its address until v0.69.0
const oldLibraryRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/library',
  beforeLoad: () => {
    throw redirect({ to: '/templates', replace: true });
  },
});
const allowlistRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/allowlist/{-$tab}',
  beforeLoad: checkTab('/allowlist'),
  component: AllowlistPage,
});
const helpRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/help/{-$tab}',
  beforeLoad: checkTab('/help'),
  component: HelpPage,
});
const approvalsRoute = createRoute({ getParentRoute: () => appRoute, path: '/approvals', component: ApprovalsPage });
const ipRoute = createRoute({ getParentRoute: () => appRoute, path: '/hosts/$hostId/ips/$ip', component: IpPage });
const jailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/hosts/$hostId/jails/$jail',
  component: JailPage,
});
const preferencesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/preferences',
  component: PreferencesPage,
});

// Admin pages, the server enforces the same rule on every admin route
async function adminOnly({ context }: { context: { queryClient: QueryClient } }) {
  const status = await context.queryClient.ensureQueryData(authStatusQuery);
  if (status.user?.role !== 'admin') throw redirect({ to: '/' });
}
const adminRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/admin',
  beforeLoad: adminOnly,
});
// Services outside the machine (menu group "External services"), same rule
const externalRoute = createRoute({ getParentRoute: () => appRoute, path: '/external', beforeLoad: adminOnly });
const usersRoute = createRoute({ getParentRoute: () => adminRoute, path: '/users', component: UsersPage });
const tokensRoute = createRoute({ getParentRoute: () => adminRoute, path: '/tokens', component: TokensPage });
const auditRoute = createRoute({ getParentRoute: () => adminRoute, path: '/audit', component: AuditPage });
const geoipRoute = createRoute({ getParentRoute: () => externalRoute, path: '/geoip', component: GeoIpPage });
const updatesRoute = createRoute({ getParentRoute: () => adminRoute, path: '/updates', component: UpdatesPage });
const cloudflareRoute = createRoute({
  getParentRoute: () => externalRoute,
  path: '/cloudflare',
  validateSearch: checkSearch,
  component: CloudflarePage,
});
// Under /admin until v0.69.0: old links and bookmarks still work
const oldGeoipRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/geoip',
  beforeLoad: () => {
    throw redirect({ to: '/external/geoip', replace: true });
  },
});
const oldCloudflareRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/cloudflare',
  validateSearch: checkSearch,
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/external/cloudflare', search, replace: true });
  },
});
const notificationsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/notifications',
  component: NotificationsPage,
});

const routeTree = rootRoute.addChildren([
  setupRoute,
  loginRoute,
  changePasswordRoute,
  appRoute.addChildren([
    dashboardRoute,
    instancesRoute,
    jailsRoute,
    statsRoute,
    addressesRoute,
    liveRoute,
    firewallRoute,
    blocklistsRoute,
    logRoute,
    approvalsRoute,
    configRoute,
    libraryRoute,
    oldLibraryRoute,
    allowlistRoute,
    helpRoute,
    ipRoute,
    jailRoute,
    preferencesRoute,
    adminRoute.addChildren([
      usersRoute,
      tokensRoute,
      auditRoute,
      updatesRoute,
      notificationsRoute,
      oldGeoipRoute,
      oldCloudflareRoute,
    ]),
    externalRoute.addChildren([cloudflareRoute, geoipRoute]),
  ]),
]);

export const router = createRouter({ routeTree, context: { queryClient } });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
