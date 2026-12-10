import { type MouseEvent, type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocatedBan } from '../../shared/fail2ban.ts';
import type { CountryCount, IpGeo, PlaceCount } from '../../shared/geoip.ts';
import { useFormatDateTime } from '../auth.ts';
import { countryCentres, dotRadius, project } from '../mapPoints.ts';
import { dotScale, fullView, panBy, type View, ZOOM_STEP, zoomAt, zoomCentre, zoomOf } from '../mapZoom.ts';
import { usePersisted } from '../persisted.ts';
import world from '../world.json';
import { SEQ_EMPTY as EMPTY, SEQ_RAMP as RAMP } from './charts.tsx';
import { CountryLabel, Flag, useCountryName } from './IpOrigin.tsx';
import { Button, Segmented } from './ui.tsx';

// Small countries (Singapore, Hong Kong...) have no outline at this scale
const ON_MAP = new Set(world.countries.map((c) => c.code));

// Log scale: a few countries usually hold most bans, linear would leave the rest blank
const level = (bans: number, max: number) =>
  max <= 1 ? RAMP.length - 1 : Math.min(RAMP.length - 1, Math.floor((Math.log(bans) / Math.log(max)) * RAMP.length));

type Hovered = { code: string | null; row: CountryCount | undefined };
// country and name: the tooltip title (flag, then the city or the country)
type Dot = {
  key: string;
  x: number;
  y: number;
  bans: number;
  ips: number;
  label: string;
  country: string | null;
  name: string;
};
// Pointer position inside the map frame, for the floating tooltip
type Cursor = { x: number; y: number; width: number };
const SIDE = ['shown', 'hidden'] as const;
// Wide enough for an address, its jail, flag and date on one line
const TIP_WIDTH = 340;
const MODES = ['areas', 'points'] as const;
const DOT_COLOR = RAMP.at(-1);
const FULL = fullView(world.width, world.height);

// "Paris, France", or the country alone when the database has no city there
function placeName(p: PlaceCount, countryName: (code: string) => string) {
  const country = p.country ? countryName(p.country) : '?';
  return p.city ? `${p.city}, ${country}` : country;
}

// Where a geo lands: its city with the city database, else the middle of its country
function placeOf(geo: IpGeo): [number, number] | null {
  if (geo?.lat != null && geo.lon != null) return project(geo.lat, geo.lon);
  return geo?.country ? (countryCentres(world.countries).get(geo.country) ?? null) : null;
}

// Floating box next to the pointer, flipped to its left near the right edge of the map
function MapTip({ cursor, border, children }: Readonly<{ cursor: Cursor; border: string; children: ReactNode }>) {
  const right = cursor.x + 14 + TIP_WIDTH > cursor.width;
  return (
    <div
      className={`pointer-events-none absolute z-10 rounded-md border bg-bg1/95 px-3 py-2 text-xs shadow-lg [&_p]:whitespace-nowrap ${border}`}
      style={{ width: TIP_WIDTH, left: right ? cursor.x - 14 - TIP_WIDTH : cursor.x + 14, top: cursor.y + 14 }}
    >
      {children}
    </div>
  );
}

// Lazy-loaded with its outlines (Natural Earth, public domain), built by scripts/world-map.mjs
// places: from the optional city database, points at the city; recent: bans of the last hour, pulsing
export default function WorldMap({
  countries,
  places = [],
  recent = [],
}: Readonly<{ countries: CountryCount[]; places?: PlaceCount[]; recent?: LocatedBan[] }>) {
  const { t, i18n } = useTranslation();
  const countryName = useCountryName();
  const [hovered, setHovered] = useState<Hovered | null>(null);
  const [mode, setMode] = useState<(typeof MODES)[number]>('areas');
  const [pointed, setPointed] = useState<Dot | null>(null);
  const [view, setView] = useState<View>(FULL);
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [pulsed, setPulsed] = useState<LocatedBan[] | null>(null);
  const formatDateTime = useFormatDateTime();
  // Ranked countries in a column left of the map, shown or folded, remembered in this browser
  const [side, setSide] = usePersisted('bvr.stats.mapBars', SIDE, 'shown');
  const toggleSide = () => setSide(side === 'shown' ? 'hidden' : 'shown');
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const zoom = zoomOf(view, world.width);
  const scale = dotScale(zoom);
  // Read by the wheel listener, set up once
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  // Screen pixels to map units, for the pointer position and drag distances
  const toMap = (clientX: number, clientY: number): [number, number] => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect?.width) return [view.x + view.w / 2, view.y + view.h / 2];
    return [
      view.x + ((clientX - rect.left) / rect.width) * view.w,
      view.y + ((clientY - rect.top) / rect.height) * view.h,
    ];
  };

  // The wheel zooms on the pointer. Turning it back on the whole map scrolls the page again, so the map
  // never traps the scroll. A native listener: React's wheel handler is passive and cannot stop it.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      const rect = svg.getBoundingClientRect();
      if (e.deltaY > 0 && zoomRef.current <= 1) return;
      e.preventDefault();
      setView((v) => {
        const px = v.x + ((e.clientX - rect.left) / rect.width) * v.w;
        const py = v.y + ((e.clientY - rect.top) / rect.height) * v.h;
        return zoomAt(v, e.deltaY < 0 ? 1.25 : 1 / 1.25, px, py, world.width, world.height);
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (zoom <= 1 || e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const start = drag.current;
    if (!start) return;
    const [x0, y0] = toMap(start.x, start.y);
    const [x1, y1] = toMap(e.clientX, e.clientY);
    drag.current = { x: e.clientX, y: e.clientY };
    setView((v) => panBy(v, x0 - x1, y0 - y1, world.width, world.height));
  };
  const onPointerUp = () => {
    drag.current = null;
  };
  const zoomButton = (factor: number) => setView((v) => zoomCentre(v, factor, world.width, world.height));
  const centres = countryCentres(world.countries);
  const dots: Dot[] =
    places.length > 0
      ? places.map((p) => {
          const [x, y] = project(p.lat, p.lon);
          const where = placeName(p, countryName);
          return {
            key: `${p.lat},${p.lon}`,
            x,
            y,
            bans: p.bans,
            ips: p.ips,
            label: t('stats.placeValue', { place: where, count: p.bans, ips: p.ips }),
            country: p.country,
            name: where,
          };
        })
      : countries.flatMap((c) => {
          const centre = centres.get(c.country);
          if (!centre) return [];
          const label = t('stats.countryValue', { country: countryName(c.country), count: c.bans, ips: c.ips });
          const name = countryName(c.country);
          return [
            { key: c.country, x: centre[0], y: centre[1], bans: c.bans, ips: c.ips, label, country: c.country, name },
          ];
        });
  const dotMax = Math.max(1, ...dots.map((d) => d.bans));
  // One pulse per place, with the bans of the last hour that landed there
  const pulseMap = new Map<string, { key: string; x: number; y: number; bans: LocatedBan[] }>();
  for (const ban of recent) {
    const at = placeOf(ban.geo);
    if (!at) continue;
    const key = `${at[0]},${at[1]}`;
    const pulse = pulseMap.get(key) ?? { key, x: at[0], y: at[1], bans: [] };
    pulse.bans.push(ban);
    pulseMap.set(key, pulse);
  }
  const pulses = [...pulseMap.values()];
  const recentCount = pulses.reduce((total, p) => total + p.bans.length, 0);
  const byCode = new Map(countries.map((c) => [c.country, c]));
  const max = countries[0]?.bans ?? 1;
  const top = countries[0];
  const offMap = countries.filter((c) => !ON_MAP.has(c.country));
  const describe = ({ code, row }: Hovered) =>
    row
      ? t('stats.countryValue', { country: countryName(row.country), count: row.bans, ips: row.ips })
      : t('stats.countryNone', { country: code ? countryName(code) : '?' });

  const located = countries.reduce((total, c) => total + c.bans, 0);
  const onFrameMove = (e: MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setCursor({ x: e.clientX - rect.left, y: e.clientY - rect.top, width: rect.width });
  };
  // The floating tooltip: the dot under the pointer first, else the country
  const tipCountry = hovered?.code ? hovered : null;
  const tip = pointed
    ? {
        title: pointed.country ? <CountryLabel code={pointed.country} label={pointed.name} /> : pointed.name,
        bans: pointed.bans,
        ips: pointed.ips,
      }
    : tipCountry && {
        title: <CountryLabel code={tipCountry.code ?? ''} />,
        bans: tipCountry.row?.bans ?? 0,
        ips: tipCountry.row?.ips ?? 0,
      };
  const share = (bans: number) =>
    located > 0 ? ((bans / located) * 100).toLocaleString(i18n.language, { maximumFractionDigits: 1 }) : '0';

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="h-5 text-xs text-muted">
          {mode === 'points' && pointed?.label}
          {mode === 'areas' && (hovered ? describe(hovered) : top && describe({ code: top.country, row: top }))}
        </p>
        <div className="flex items-center gap-2">
          <Button
            variant={side === 'shown' ? 'primary' : 'secondary'}
            size="sm"
            onClick={toggleSide}
            aria-pressed={side === 'shown'}
            title={t(`stats.mapBars.${side === 'shown' ? 'hide' : 'show'}`)}
          >
            {t('stats.mapBars.button')}
          </Button>
          <fieldset className="flex gap-1" aria-label={t('stats.mapZoom.label')}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => zoomButton(ZOOM_STEP)}
              aria-label={t('stats.mapZoom.in')}
              title={t('stats.mapZoom.in')}
            >
              +
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => zoomButton(1 / ZOOM_STEP)}
              disabled={zoom <= 1}
              aria-label={t('stats.mapZoom.out')}
              title={t('stats.mapZoom.out')}
            >
              −
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setView(FULL)}
              disabled={zoom <= 1}
              title={t('stats.mapZoom.reset')}
            >
              {t('stats.mapZoom.reset')}
            </Button>
          </fieldset>
          <Segmented
            label={t('stats.mapMode')}
            options={MODES.map((m) => ({ value: m, label: t(`stats.mapModes.${m}`) }))}
            value={mode}
            onChange={setMode}
          />
        </div>
      </div>
      <div className="mt-2 flex gap-2">
        {side === 'shown' && (
          // As tall as the map whatever its width: the list scrolls inside
          <div className="relative w-52 shrink-0">
            <ul className="absolute inset-0 space-y-1 overflow-y-auto pr-1" aria-label={t('stats.mapBars.title')}>
              {countries.map((c) => (
                <li
                  key={c.country}
                  className={`relative flex h-6 items-center gap-2 overflow-hidden rounded px-1.5 text-xs ${hovered?.code === c.country ? 'ring-1 ring-text' : ''}`}
                  onMouseEnter={() => setHovered({ code: c.country, row: c })}
                  onMouseLeave={() => setHovered(null)}
                  title={t('stats.countryValue', { country: countryName(c.country), count: c.bans, ips: c.ips })}
                >
                  <span
                    className="absolute inset-y-0 left-0 rounded bg-accent/25"
                    style={{ width: `${(c.bans / max) * 100}%` }}
                  />
                  <span className="relative w-9 shrink-0 font-mono font-semibold">{c.bans}</span>
                  <span className="relative min-w-0 truncate">
                    <CountryLabel code={c.country} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <button
          type="button"
          onClick={toggleSide}
          className="w-4 shrink-0 rounded border border-border text-xs text-muted hover:bg-bg2 hover:text-text"
          title={t(`stats.mapBars.${side === 'shown' ? 'hide' : 'show'}`)}
          aria-label={t(`stats.mapBars.${side === 'shown' ? 'hide' : 'show'}`)}
          aria-expanded={side === 'shown'}
        >
          {side === 'shown' ? '‹' : '›'}
        </button>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: pointer position for the tooltip only */}
        <div
          className="relative min-w-0 flex-1"
          onMouseMove={onFrameMove}
          onMouseLeave={() => {
            setCursor(null);
            setPointed(null);
            setPulsed(null);
          }}
        >
          <svg
            ref={svgRef}
            viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
            className={`max-h-[75vh] w-full touch-none select-none ${zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`}
            role="img"
            aria-label={top ? `${t('stats.map')}. ${describe({ code: top.country, row: top })}` : t('stats.map')}
            onMouseLeave={() => setHovered(null)}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDoubleClick={(e) => {
              const [px, py] = toMap(e.clientX, e.clientY);
              setView((v) => zoomAt(v, ZOOM_STEP * ZOOM_STEP, px, py, world.width, world.height));
            }}
          >
            {world.countries.map(({ code, d }, i) => {
              const row = code ? byCode.get(code) : undefined;
              return (
                // biome-ignore lint/a11y/noStaticElementInteractions: hover detail only, the countries table carries the data
                <path
                  key={code ?? `none-${i}`}
                  d={d}
                  style={{
                    fill: row && mode === 'areas' ? RAMP[level(row.bans, max)] : EMPTY,
                    stroke: hovered?.code === code && code ? 'var(--color-text)' : 'var(--color-bg0)',
                  }}
                  strokeWidth={0.5}
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                  onMouseEnter={() => setHovered({ code, row })}
                  onMouseLeave={() => setHovered(null)}
                />
              );
            })}
            {mode === 'points' &&
              dots.map((dot) => (
                // biome-ignore lint/a11y/noStaticElementInteractions: hover detail only, the table carries the data
                <circle
                  key={dot.key}
                  cx={dot.x}
                  cy={dot.y}
                  r={dotRadius(dot.bans, dotMax) * scale}
                  style={{ fill: DOT_COLOR, stroke: 'var(--color-bg0)' }}
                  fillOpacity={0.75}
                  strokeWidth={0.4}
                  vectorEffect="non-scaling-stroke"
                  onMouseEnter={() => setPointed(dot)}
                  onMouseLeave={() => setPointed(null)}
                />
              ))}
            {pulses.map((p) => (
              // biome-ignore lint/a11y/noStaticElementInteractions: hover detail only, the Live page lists these bans
              <circle
                key={`hit-${p.key}`}
                cx={p.x}
                cy={p.y}
                r={5 * scale}
                fill="transparent"
                onMouseEnter={() => setPulsed(p.bans)}
                onMouseLeave={() => setPulsed(null)}
              />
            ))}
            {pulses.map((p) => (
              <circle
                key={p.key}
                cx={p.x}
                cy={p.y}
                r={3 * scale}
                fill="none"
                stroke="#f85149"
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
                className="origin-center animate-ping [transform-box:fill-box] motion-reduce:animate-none"
              />
            ))}
          </svg>
          {pulsed && cursor && (
            <MapTip cursor={cursor} border="border-danger/60">
              <p className="mb-1 font-semibold text-danger">{t('stats.mapTip.recent', { count: pulsed.length })}</p>
              {pulsed.slice(0, 5).map((ban) => (
                <p key={`${ban.ip}-${ban.bannedAt}`} className="truncate">
                  {ban.geo?.country && <Flag code={ban.geo.country} />} <span className="font-mono">{ban.ip}</span>{' '}
                  <span className="text-muted">
                    {ban.jail} · {formatDateTime(ban.bannedAt)}
                  </span>
                </p>
              ))}
              {pulsed.length > 5 && (
                <p className="text-muted">{t('stats.mapTip.more', { count: pulsed.length - 5 })}</p>
              )}
            </MapTip>
          )}
          {!pulsed && tip && cursor && (
            <MapTip cursor={cursor} border="border-border">
              <p className="mb-1 truncate font-semibold">{tip.title}</p>
              {tip.bans > 0 ? (
                <>
                  <p>{t('stats.mapTip.bans', { count: tip.bans })}</p>
                  <p className="text-muted">{t('stats.mapTip.ips', { count: tip.ips })}</p>
                  <p className="text-muted">{t('stats.mapTip.share', { share: share(tip.bans) })}</p>
                </>
              ) : (
                <p className="text-muted">{t('stats.mapTip.none')}</p>
              )}
            </MapTip>
          )}
        </div>
      </div>
      <p className="mt-1 text-xs text-muted">{t('stats.mapZoom.hint')}</p>
      {recentCount > 0 && (
        <p className="mt-1 flex items-center gap-1.5 text-xs text-muted">
          <span className="inline-block size-2.5 rounded-full border-2 border-danger" />
          {t('stats.recentPulse', { count: recentCount })}
        </p>
      )}
      <div className="mt-2 flex items-center gap-2 text-xs text-muted">
        <span>1</span>
        <span className="flex">
          {RAMP.map((color) => (
            <span key={color} className="h-2.5 w-6" style={{ background: color }} />
          ))}
        </span>
        <span>{max.toLocaleString(i18n.language)}</span>
        <span>{t('stats.logScale')}</span>
      </div>
      {offMap.length > 0 && (
        <p className="mt-2 text-xs text-muted">
          {t('stats.offMap', { countries: offMap.map((c) => countryName(c.country)).join(', ') })}
        </p>
      )}
    </div>
  );
}
