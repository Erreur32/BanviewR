import type { AllowInfo } from '../../shared/allowlist.ts';
import { brandOf, logoPath } from '../providers.ts';

const BOX = 'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-xs font-bold';

// Who an address belongs to, at a glance: the operator's logo or initial on its colour, the
// organisation's initial in grey when it is not a known one, a network for local addresses.
// Decoration only: the name is written next to it.
export function ProviderIcon({ info }: Readonly<{ info: AllowInfo }>) {
  const brand = brandOf(info);
  if (brand) {
    const path = logoPath(brand);
    return (
      <span aria-hidden="true" className={`${BOX} text-white`} style={{ backgroundColor: brand.color }}>
        {path ? (
          <svg viewBox="0 0 24 24" className="size-4 fill-current" aria-hidden="true">
            <path d={path} />
          </svg>
        ) : (
          brand.letter
        )}
      </span>
    );
  }
  if (info.kind === 'public') {
    return (
      <span aria-hidden="true" className={`${BOX} bg-bg2 text-muted`}>
        {info.org?.charAt(0).toUpperCase() || '?'}
      </span>
    );
  }
  return (
    <span aria-hidden="true" className={`${BOX} bg-ok/10 text-ok`}>
      <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current stroke-2" aria-hidden="true">
        <path d="M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4" />
      </svg>
    </span>
  );
}
