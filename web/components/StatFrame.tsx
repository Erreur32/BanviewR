import { Link, type LinkProps } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { factValueClass, frameClass } from './ui.tsx';

export type Target = Pick<LinkProps, 'to' | 'params' | 'search'>;

// Same chart and same least height on every page, so that the frame does not move from one to the next
export const STAT_CHART_HEIGHT = 160;

// The figures of a page in one frame: a chart on the left, then a heading and the other figures as a
// list (FigureRow) on its right; below it on a small screen
export function StatFrame({
  chart,
  heading,
  children,
}: Readonly<{ chart: ReactNode; heading: ReactNode; children: ReactNode }>) {
  return (
    <section className={`${frameClass} grid lg:min-h-72 lg:grid-cols-[minmax(0,1fr)_22rem]`}>
      <div className="min-w-0 p-5">{chart}</div>
      <div className="flex min-w-0 flex-col border-border border-t lg:border-t-0 lg:border-l">
        <div className="border-border border-b bg-bg2/40 px-5 py-4 lg:rounded-tr-md">{heading}</div>
        <ul className="flex flex-1 flex-col divide-y divide-border">{children}</ul>
      </div>
    </section>
  );
}

// The main figure, above the chart
export function MainFigure({ value, label }: Readonly<{ value: ReactNode; label: string }>) {
  return (
    <span className="flex items-baseline gap-3">
      <span className="font-bold text-5xl tabular-nums leading-none">{value}</span>
      <span className="text-sm text-muted group-hover:text-accent">{label}</span>
    </span>
  );
}

// A figure on its own line. link: the page behind it. danger: the figure is a problem
export function FigureRow({
  label,
  value,
  link,
  danger = false,
}: Readonly<{ label: string; value: ReactNode; link?: Target; danger?: boolean }>) {
  const look = 'flex min-h-11 flex-1 items-center justify-between gap-4 px-5 py-1.5';
  const content = (
    <>
      <span className="text-sm text-muted group-hover:text-text">{label}</span>
      <span className={`${factValueClass} text-right ${danger ? 'text-danger' : ''}`}>{value}</span>
    </>
  );
  return (
    <li className="flex flex-1">
      {link ? (
        <Link {...link} className={`group ${look} transition-colors hover:bg-bg2/60`}>
          {content}
        </Link>
      ) : (
        <div className={look}>{content}</div>
      )}
    </li>
  );
}
