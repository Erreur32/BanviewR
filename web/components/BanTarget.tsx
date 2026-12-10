// The site and path a ban was about, as fail2ban's matched lines named them (domain '' or null: none)
export function BanTarget({
  domain,
  path,
  className = '',
}: Readonly<{ domain?: string | null | undefined; path?: string | null | undefined; className?: string }>) {
  if (!domain && !path) return null;
  return (
    <span className={`truncate font-mono text-xs ${className}`} title={`${domain ?? ''}${path ?? ''}`}>
      {domain}
      <span className="text-muted">{path}</span>
    </span>
  );
}
