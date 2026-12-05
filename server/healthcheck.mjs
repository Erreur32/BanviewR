// Docker HEALTHCHECK: asks the server for /api/health on the address it listens on.
// Plain JavaScript so the check does not load tsx every 30 seconds.

// HOST is a bind address: a wildcard is reached on loopback, an IPv6 literal needs brackets
export function healthUrl(env) {
  let host = env.HOST || '127.0.0.1';
  if (host === '0.0.0.0' || host === '::') host = '127.0.0.1';
  else if (host.includes(':')) host = `[${host}]`;
  return `http://${host}:${env.PORT || 3025}/api/health`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  fetch(healthUrl(process.env), { signal: AbortSignal.timeout(4000) }).then(
    (res) => process.exit(res.ok ? 0 : 1),
    () => process.exit(1),
  );
}
