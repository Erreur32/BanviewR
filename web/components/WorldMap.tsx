import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CountryCount, IpGeo, PlaceCount } from '../../shared/geoip.ts';
import { countryCentres, dotRadius, project } from '../mapPoints.ts';
import { dotScale, fullView, panBy, type View, ZOOM_STEP, zoomAt, zoomCentre, zoomOf } from '../mapZoom.ts';
import world from '../world.json';
import { SEQ_EMPTY as EMPTY, SEQ_RAMP as RAMP } from './charts.tsx';
import { useCountryName } from './IpOrigin.tsx';
import { Button, Segmented } from './ui.tsx';

// Small countries (Singapore, Hong Kong...) have no outline at this scale
const ON_MAP = new Set(world.countries.map((c) => c.code));

// Log scale: a few countries usually hold most bans, linear would leave the rest blank
const level = (bans: number, max: number) =>
  max <= 1 ? RAMP.length - 1 : Math.min(RAMP.length - 1, Math.floor((Math.log(bans) / Math.log(max)) * RAMP.length));

type Hovered = { code: string | null; row: CountryCount | undefined };
type Dot = { key: string; x: number; y: number; bans: number; label: string };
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

// Lazy-loaded with its outlines (Natural Earth, public domain), built by scripts/world-map.mjs
// places: from the optional city database, points at the city; recent: bans of the last hour, pulsing
export default function WorldMap({
  countries,
  places = [],
  recent = [],
}: Readonly<{ countries: CountryCount[]; places?: PlaceCount[]; recent?: IpGeo[] }>) {
  const { t, i18n } = useTranslation();
  const countryName = useCountryName();
  const [hovered, setHovered] = useState<Hovered | null>(null);
  const [mode, setMode] = useState<(typeof MODES)[number]>('areas');
  const [pointed, setPointed] = useState<Dot | null>(null);
  const [view, setView] = useState<View>(FULL);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const zoom = zoomOf(view, world.width);
  const scale = dotScale(zoom);

  // Screen pixels to map units, for the pointer position and drag distances
  const toMap = (clientX: number, clientY: number): [number, number] => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect?.width) return [view.x + view.w / 2, view.y + view.h / 2];
    return [
      view.x + ((clientX - rect.left) / rect.width) * view.w,
      view.y + ((clientY - rect.top) / rect.height) * view.h,
    ];
  };

  // Ctrl (or Cmd) + wheel zooms; the plain wheel keeps scrolling the page.
  // A native listener: React's wheel handler is passive and cannot stop the browser zoom.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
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
            label: t('stats.placeValue', { place: where, count: p.bans, ips: p.ips }),
          };
        })
      : countries.flatMap((c) => {
          const centre = centres.get(c.country);
          if (!centre) return [];
          const label = t('stats.countryValue', { country: countryName(c.country), count: c.bans, ips: c.ips });
          return [{ key: c.country, x: centre[0], y: centre[1], bans: c.bans, label }];
        });
  const dotMax = Math.max(1, ...dots.map((d) => d.bans));
  const pulses = recent.flatMap((geo, i) => {
    const at = placeOf(geo);
    return at ? [{ key: String(i), x: at[0], y: at[1] }] : [];
  });
  const byCode = new Map(countries.map((c) => [c.country, c]));
  const max = countries[0]?.bans ?? 1;
  const top = countries[0];
  const offMap = countries.filter((c) => !ON_MAP.has(c.country));
  const describe = ({ code, row }: Hovered) =>
    row
      ? t('stats.countryValue', { country: countryName(row.country), count: row.bans, ips: row.ips })
      : t('stats.countryNone', { country: code ? countryName(code) : '?' });

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="h-5 text-xs text-muted">
          {mode === 'points' && pointed?.label}
          {mode === 'areas' && (hovered ? describe(hovered) : top && describe({ code: top.country, row: top }))}
        </p>
        <div className="flex items-center gap-2">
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
      <svg
        ref={svgRef}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        className={`mt-2 w-full touch-none select-none ${zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`}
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
            className="origin-center animate-ping [transform-box:fill-box] motion-reduce:animate-none"
          />
        ))}
      </svg>
      <p className="mt-1 text-xs text-muted">{t('stats.mapZoom.hint')}</p>
      {pulses.length > 0 && (
        <p className="mt-1 text-xs text-muted">{t('stats.recentPulse', { count: pulses.length })}</p>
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
