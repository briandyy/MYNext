import { useEffect, useMemo, useRef, useState } from 'react';
import { ActionIcon } from '@mantine/core';
import { Maximize2, Minus, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Coordinates, RouteEstimate, TransitCatalog } from '@shared/contracts';
import classes from './Explore.module.css';

export interface MapStop {
  feedId: string;
  stopId: string;
  name: string;
}

interface Props {
  catalog: TransitCatalog | null;
  route: RouteEstimate | null;
  origin?: Coordinates;
  destination?: Coordinates;
  selectedStopId?: string;
  onStop: (s: MapStop) => void;
}

const W = 1000;
const H = 800;
const PAD = 60;

/**
 * Session A map: a labelled, synthetic SVG rendering of the demo catalog (approximate coordinates, equirectangular
 * projection). It is NOT a basemap and makes no coverage claim. With a public Mapbox token in HTTP mode the
 * MapboxMap adapter replaces it (Session C).
 */
export function DemoMap({ catalog, route, origin, destination, selectedStopId, onStop }: Props) {
  const { t } = useTranslation();

  const stopsById = useMemo(() => new Map((catalog?.stops ?? []).map((s) => [s.ref.id, s])), [catalog]);

  const project = useMemo(() => {
    const pts: Coordinates[] = [];
    if (route?.geometry) {
      const lines = route.geometry.type === 'LineString' ? [route.geometry.coordinates] : route.geometry.coordinates;
      for (const l of lines) for (const [lon, lat] of l) pts.push({ lat, lon });
    }
    if (origin) pts.push(origin);
    if (destination) pts.push(destination);
    if (pts.length < 2) for (const s of catalog?.stops ?? []) if (s.coordinates) pts.push(s.coordinates);
    if (pts.length === 0) pts.push({ lat: 3.0, lon: 101.6 }, { lat: 3.2, lon: 101.8 });
    let minLat = Math.min(...pts.map((p) => p.lat));
    let maxLat = Math.max(...pts.map((p) => p.lat));
    let minLon = Math.min(...pts.map((p) => p.lon));
    let maxLon = Math.max(...pts.map((p) => p.lon));
    // keep a minimum span so short trips are not over-zoomed
    const minSpan = 0.02;
    if (maxLat - minLat < minSpan) [minLat, maxLat] = [(minLat + maxLat) / 2 - minSpan / 2, (minLat + maxLat) / 2 + minSpan / 2];
    if (maxLon - minLon < minSpan) [minLon, maxLon] = [(minLon + maxLon) / 2 - minSpan / 2, (minLon + maxLon) / 2 + minSpan / 2];
    const k = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
    const spanX = (maxLon - minLon) * k;
    const spanY = maxLat - minLat;
    const scale = Math.min((W - 2 * PAD) / spanX, (H - 2 * PAD) / spanY);
    const ox = (W - spanX * scale) / 2;
    const oy = (H - spanY * scale) / 2;
    return (c: Coordinates) => [ox + (c.lon - minLon) * k * scale, oy + (maxLat - c.lat) * scale] as const;
  }, [catalog, route, origin, destination]);

  // ---- pan / zoom (viewBox) ----
  const full = { x: 0, y: 0, w: W, h: H };
  // initial frame: whole trip when there is one, otherwise the densest part of the network (labels stay legible)
  const initial = useMemo(() => {
    if (route || origin || destination) return full;
    const pts = (catalog?.stops ?? []).filter((st) => st.coordinates).map((st) => project(st.coordinates!));
    if (pts.length < 4) return full;
    const mx = [...pts].sort((a, b) => a[0] - b[0])[Math.floor(pts.length / 2)]![0];
    const my = [...pts].sort((a, b) => a[1] - b[1])[Math.floor(pts.length / 2)]![1];
    const core = [...pts].sort((a, b) => Math.hypot(a[0] - mx, a[1] - my) - Math.hypot(b[0] - mx, b[1] - my)).slice(0, Math.ceil(pts.length * 0.7));
    const x0 = Math.min(...core.map((q) => q[0])), x1 = Math.max(...core.map((q) => q[0]));
    const y0 = Math.min(...core.map((q) => q[1])), y1 = Math.max(...core.map((q) => q[1]));
    const w = Math.min(W, Math.max((x1 - x0) * 1.5, ((y1 - y0) * 1.4 * W) / H, W / 6));
    const h = (w / W) * H;
    return { x: (x0 + x1) / 2 - w / 2 + w * 0.08, y: (y0 + y1) / 2 - h / 2, w, h };
  }, [catalog, project, route, origin, destination]); // eslint-disable-line react-hooks/exhaustive-deps
  const [view, setView] = useState(initial);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean; v: typeof full } | null>(null);
  useEffect(() => setView(initial), [initial]);
  const zoom = (factor: number, cx = view.x + view.w / 2, cy = view.y + view.h / 2) =>
    setView((v) => {
      const w = Math.min(W, Math.max(W / 12, v.w * factor));
      const h = (w / W) * H;
      return { x: cx - ((cx - v.x) / v.w) * w, y: cy - ((cy - v.y) / v.h) * h, w, h };
    });
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      setView((v) => {
        const scale = Math.max(v.w / r.width, v.h / r.height);
        const cx = v.x + (e.clientX - r.left - (r.width - v.w / scale) / 2) * scale;
        const cy = v.y + (e.clientY - r.top - (r.height - v.h / scale) / 2) * scale;
        const w = Math.min(W, Math.max(W / 12, v.w * (e.deltaY > 0 ? 1.15 : 1 / 1.15)));
        const h = (w / W) * H;
        return { x: cx - ((cx - v.x) / v.w) * w, y: cy - ((cy - v.y) / v.h) * h, w, h };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  // measured size of the SVG, so markers and labels keep a constant on-screen size on any screen and zoom level
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = svgRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => e && setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const unitsPerPx = box && box.w > 0 && box.h > 0 ? Math.max(view.w / box.w, view.h / box.h) : (view.w / W) * 1.1;
  const k = unitsPerPx * 0.9;

  // greedy label placement: interchanges first, skip labels that would collide on screen
  const labels = useMemo(() => {
    const out = new Set<string>();
    const all = (catalog?.stops ?? []).filter((st) => st.coordinates);
    // every stop marker is an obstacle, so labels never cover another station
    const markers = all.map((st) => {
      const [x, y] = project(st.coordinates!);
      return { id: st.ref.id, x: x - 8 * k, y: y - 8 * k, w: 16 * k, h: 16 * k };
    });
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    const hit = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    const stops = [...all].sort((a, b) => b.routeRefs.length - a.routeRefs.length);
    for (const st of stops) {
      const [x, y] = project(st.coordinates!);
      if (x < view.x || x > view.x + view.w || y < view.y || y > view.y + view.h) continue;
      const box = { x: x + 10 * k, y: y - 11 * k, w: (st.name.length * 8.4 + 6) * k, h: 20 * k };
      if (placed.some((b) => hit(box, b)) || markers.some((m) => m.id !== st.ref.id && hit(box, m))) continue;
      placed.push(box);
      out.add(st.ref.id);
    }
    return out;
  }, [catalog, project, view, k]);

  const path = (coords: [number, number][]) => coords.map(([lon, lat], i) => `${i ? 'L' : 'M'}${project({ lat, lon }).map((n) => n.toFixed(1)).join(' ')}`).join('');

  const dim = !!route;
  return (
    <div className={classes.mapWrap}>
      <svg
        ref={svgRef}
        className={classes.map}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        preserveAspectRatio="xMidYMid meet"
        role="group"
        aria-label={t('explore.mapAria')}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY, moved: false, v: view };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || !svgRef.current) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          if (!d.moved && Math.hypot(dx, dy) < 5) return;
          if (!d.moved) svgRef.current.setPointerCapture(e.pointerId);
          d.moved = true;
          const r = svgRef.current.getBoundingClientRect();
          const scale = Math.max(d.v.w / r.width, d.v.h / r.height);
          setView({ ...d.v, x: d.v.x - dx * scale, y: d.v.y - dy * scale });
        }}
        onPointerUp={() => {
          setTimeout(() => (drag.current = null));
        }}
        onClickCapture={(e) => {
          if (drag.current?.moved) {
            e.stopPropagation();
            e.preventDefault();
          }
        }}
      >
        <defs>
          <pattern id="mn-grid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M40 0H0V40" fill="none" stroke="var(--mn-map-grid)" strokeWidth="1" />
          </pattern>
        </defs>
        <rect x={-W} y={-H} width={W * 3} height={H * 3} fill="var(--mn-map-bg)" />
        <rect x={-W} y={-H} width={W * 3} height={H * 3} fill="url(#mn-grid)" />
        {catalog?.patterns.map((p) => {
          const coords = p.orderedStops.map((r) => stopsById.get(r.id)?.coordinates).filter((c): c is Coordinates => !!c);
          return (
            <path
              key={p.id}
              d={coords.map((c, i) => `${i ? 'L' : 'M'}${project(c).map((n) => n.toFixed(1)).join(' ')}`).join('')}
              fill="none"
              stroke={p.color ?? 'var(--mn-text-faint)'}
              strokeWidth={(dim ? 4 : 6) * Math.max(k, 0.35)}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={dim ? 0.25 : 0.9}
            />
          );
        })}
        {route &&
          route.legs.map((l) =>
            l.geometry ? (
              <path
                key={l.id}
                d={path(l.geometry.coordinates)}
                fill="none"
                stroke={l.routeColor ?? (l.mode === 'walk' ? 'var(--mn-text-muted)' : 'var(--mn-accent)')}
                strokeWidth={(l.mode === 'walk' ? 5 : 9) * Math.max(k, 0.35)}
                strokeDasharray={l.mode === 'walk' ? `${2 * k} ${12 * k}` : undefined}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null,
          )}
        {catalog?.stops.map((s) => {
          if (!s.coordinates) return null;
          const [x, y] = project(s.coordinates);
          const bus = s.routeRefs.length === 0;
          const sel = s.ref.id === selectedStopId;
          return (
            <g
              key={s.ref.id}
              className={classes.stop}
              role="button"
              tabIndex={0}
              aria-label={t('explore.openStation', { name: s.name })}
              onClick={() => onStop({ feedId: s.ref.feedId, stopId: s.ref.id, name: s.name })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onStop({ feedId: s.ref.feedId, stopId: s.ref.id, name: s.name });
                }
              }}
            >
              <circle cx={x} cy={y} r={18 * k} fill="transparent" />
              {bus ? (
                <rect x={x - 7 * k} y={y - 7 * k} width={14 * k} height={14 * k} rx={3 * k} fill="var(--mn-surface)" stroke="var(--mn-travel)" strokeWidth={3 * k} />
              ) : (
                <circle cx={x} cy={y} r={(sel ? 9 : 6) * k} fill="var(--mn-surface)" stroke="var(--mn-text)" strokeWidth={(sel ? 4 : 2.5) * k} opacity={dim ? 0.6 : 1} />
              )}
              {!dim && labels.has(s.ref.id) && (
                <text x={x + 12 * k} y={y + 5 * k} className={classes.stopLabel} style={{ fontSize: 15 * k, strokeWidth: 4 * k }}>
                  {s.name}
                </text>
              )}
            </g>
          );
        })}
        {origin && <Pin at={project(origin)} kind="origin" k={k} />}
        {destination && <Pin at={project(destination)} kind="destination" k={k} />}
      </svg>
      <div className={classes.mapControls}>
        <ActionIcon variant="default" size={36} aria-label={t('explore.zoomIn')} onClick={() => zoom(1 / 1.5)}>
          <Plus size={18} />
        </ActionIcon>
        <ActionIcon variant="default" size={36} aria-label={t('explore.zoomOut')} onClick={() => zoom(1.5)}>
          <Minus size={18} />
        </ActionIcon>
        <ActionIcon variant="default" size={36} aria-label={t('explore.zoomFit')} onClick={() => setView(full)}>
          <Maximize2 size={16} />
        </ActionIcon>
      </div>
      <div className={classes.mapBadge}>{t('explore.demoMap')}</div>
    </div>
  );
}

function Pin({ at: [x, y], kind, k }: { at: readonly [number, number]; kind: 'origin' | 'destination'; k: number }) {
  return kind === 'origin' ? (
    <g transform={`translate(${x} ${y}) scale(${k}) translate(${-x} ${-y})`}>
      <circle cx={x} cy={y} r={13} fill="var(--mn-accent)" opacity={0.2} />
      <circle cx={x} cy={y} r={8} fill="var(--mn-accent)" stroke="var(--mn-surface)" strokeWidth={3} />
    </g>
  ) : (
    <g transform={`translate(${x} ${y}) scale(${k})`}>
      <path d="M0 0 C -12 -16 -14 -22 -14 -28 A 14 14 0 1 1 14 -28 C 14 -22 12 -16 0 0Z" fill="var(--mn-danger)" stroke="var(--mn-surface)" strokeWidth={3} />
      <circle cx={0} cy={-28} r={5} fill="var(--mn-surface)" />
    </g>
  );
}
