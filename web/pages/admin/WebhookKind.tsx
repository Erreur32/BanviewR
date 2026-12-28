import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { WebhookKind } from '../../../shared/notifications.ts';
import { ChoiceTiles } from '../../components/fields.tsx';

const KINDS: WebhookKind[] = ['generic', 'discord', 'telegram', 'mqtt'];

// Hand-drawn 24 px line icons (no icon library, no brand asset), tinted per kind
const KIND_ICONS: Record<WebhookKind, { color: string; paths: ReactNode }> = {
  generic: {
    color: 'var(--color-accent)',
    paths: (
      <path d="M8 4c-2 0-3 1-3 3v2c0 1.5-1 3-2 3 1 0 2 1.5 2 3v2c0 2 1 3 3 3M16 4c2 0 3 1 3 3v2c0 1.5 1 3 2 3-1 0-2 1.5-2 3v2c0 2-1 3-3 3" />
    ),
  },
  discord: {
    color: '#5865f2',
    paths: (
      <>
        <path d="M7 6.5C8.5 5.8 10 5.5 12 5.5s3.5.3 5 1c1.6 2.4 2.5 5 2.5 8.5-1.4 1.2-3 2-4.5 2.5l-1-2M7 6.5C5.4 8.9 4.5 11.5 4.5 15c1.4 1.2 3 2 4.5 2.5l1-2M8 15c2.6 1 5.4 1 8 0" />
        <circle cx="9.5" cy="11.5" r="1.2" />
        <circle cx="14.5" cy="11.5" r="1.2" />
      </>
    ),
  },
  telegram: {
    color: '#26a5e4',
    paths: <path d="M21 4 3 11l6 2.5M21 4l-3 16-6.5-5M21 4 9 13.5v5.5l2.5-4" />,
  },
  mqtt: {
    color: '#b665c9',
    paths: (
      <>
        <circle cx="5" cy="19" r="1.5" />
        <path d="M4 13a7 7 0 0 1 7 7M4 8a12 12 0 0 1 12 12M4 3a17 17 0 0 1 17 17" />
      </>
    ),
  },
};

export function KindIcon({ kind, size = 24 }: Readonly<{ kind: WebhookKind; size?: number }>) {
  const icon = KIND_ICONS[kind];
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke={icon.color}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {icon.paths}
    </svg>
  );
}

// One card per kind, with its icon, instead of a drop-down list
export function KindPicker({
  value,
  onChange,
}: Readonly<{ value: WebhookKind; onChange: (kind: WebhookKind) => void }>) {
  const { t } = useTranslation();
  return (
    <ChoiceTiles
      legend={t('notifications.kind')}
      className="grid-cols-2 sm:grid-cols-4"
      value={value}
      onChange={onChange}
      options={KINDS.map((kind) => ({
        value: kind,
        label: t(`notifications.kinds.${kind}`),
        hint: t(`notifications.kindHelp.${kind}`),
        icon: <KindIcon kind={kind} size={28} />,
      }))}
    />
  );
}
