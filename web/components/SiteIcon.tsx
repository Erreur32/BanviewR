import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { faviconQuery, faviconsQuery } from '../favicons.ts';

// A site's icon, fetched by the server from the site itself when an admin allowed it; the first
// letter of its name otherwise
export function SiteIcon({ domain }: Readonly<{ domain: string }>) {
  const enabled = useQuery(faviconsQuery).data === true;
  const icon = useQuery({ ...faviconQuery(domain), enabled });
  const [broken, setBroken] = useState(false);
  const src = enabled && !broken ? icon.data : null;
  if (src) {
    return (
      <img
        src={src}
        alt=""
        width={16}
        height={16}
        className="size-4 shrink-0 rounded-sm"
        onError={() => setBroken(true)}
      />
    );
  }
  const letter =
    domain
      .replace(/^(www|m)\./, '')
      .charAt(0)
      .toUpperCase() || '?';
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm bg-bg2 text-[10px] font-bold text-muted"
    >
      {letter}
    </span>
  );
}
