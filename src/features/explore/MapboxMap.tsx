import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import type { Coordinates, RouteEstimate, TransitCatalog } from '@shared/contracts';
import type { MapStop } from './DemoMap';
import classes from './Explore.module.css';

/**
 * Live basemap (HTTP mode only, loaded lazily). Uses the browser-visible, URL-restricted public token (pk.*);
 * the secret server token never reaches the client. Draws the selected route per leg (line colour for transit,
 * dashed walking), origin/destination, and the real rail stations from /transit/catalog — tapping a station
 * opens the same departure panel as the demo map.
 */
interface Props {
  token: string;
  route: RouteEstimate | null;
  origin?: Coordinates;
  destination?: Coordinates;
  catalog: TransitCatalog | null;
  dark: boolean;
  onStop: (s: MapStop) => void;
}

/** Map paint needs concrete colours: read them from the design tokens so both themes stay in sync. */
function token(name: string, fallbackVar = '--mn-text'): string {
  const css = getComputedStyle(document.documentElement);
  return css.getPropertyValue(name).trim() || css.getPropertyValue(fallbackVar).trim();
}

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };

function routeFeatures(route: RouteEstimate | null, accent: string, walk: string): FeatureCollection {
  if (!route) return EMPTY;
  const feats: Feature<LineString>[] = [];
  for (const l of route.legs) {
    if (!l.geometry || l.geometry.coordinates.length < 2) continue;
    const walking = l.mode === 'walk' || l.mode === 'transfer';
    feats.push({ type: 'Feature', properties: { color: l.routeColor ?? (walking ? walk : accent), dashed: walking ? 1 : 0 }, geometry: l.geometry });
  }
  if (!feats.length && route.geometry) {
    const lines = route.geometry.type === 'LineString' ? [route.geometry.coordinates] : route.geometry.coordinates;
    for (const c of lines) if (c.length >= 2) feats.push({ type: 'Feature', properties: { color: accent, dashed: 0 }, geometry: { type: 'LineString', coordinates: c } });
  }
  return { type: 'FeatureCollection', features: feats };
}

function stationFeatures(catalog: TransitCatalog | null): FeatureCollection {
  if (!catalog) return EMPTY;
  const colorByRoute = new Map(catalog.patterns.map((p) => [p.routeRef.id, p.color]));
  const feats: Feature<Point>[] = catalog.stops
    .filter((s) => s.coordinates)
    .map((s) => ({
      type: 'Feature',
      properties: { feedId: s.ref.feedId, stopId: s.ref.id, name: s.name, color: colorByRoute.get(s.routeRefs[0]?.id ?? '') ?? null },
      geometry: { type: 'Point', coordinates: [s.coordinates!.lon, s.coordinates!.lat] },
    }));
  return { type: 'FeatureCollection', features: feats };
}

export default function MapboxMap({ token: accessToken, route, origin, destination, catalog, dark, onStop }: Props) {
  const { t } = useTranslation();
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import('mapbox-gl').Map | null>(null);
  const onStopRef = useRef(onStop);
  onStopRef.current = onStop;
  // bumps when a (re)created map finished loading its style, so data effects re-run against the new map
  const [ready, setReady] = useState(0);

  useEffect(() => {
    let disposed = false;
    (async () => {
      const [{ default: mapboxgl }] = await Promise.all([import('mapbox-gl'), import('mapbox-gl/dist/mapbox-gl.css')]);
      if (disposed || !el.current) return;
      mapboxgl.accessToken = accessToken;
      const map = new mapboxgl.Map({
        container: el.current,
        style: dark ? 'mapbox://styles/mapbox/dark-v11' : 'mapbox://styles/mapbox/light-v11',
        center: [101.7, 3.1],
        zoom: 10.5,
        attributionControl: true,
        cooperativeGestures: false,
      });
      mapRef.current = map;
      map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');
      map.on('load', () => {
        if (disposed) return;
        const surface = token('--mn-surface');
        const text = token('--mn-text');
        map.addSource('stations', { type: 'geojson', data: EMPTY });
        map.addSource('route', { type: 'geojson', data: EMPTY });
        map.addSource('ends', { type: 'geojson', data: EMPTY });
        map.addLayer({
          id: 'stations',
          type: 'circle',
          source: 'stations',
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2.5, 13, 6, 16, 9],
            'circle-color': surface,
            'circle-stroke-color': ['coalesce', ['get', 'color'], text],
            'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 9, 1.5, 14, 3],
          },
        });
        map.addLayer({ id: 'station-labels', type: 'symbol', source: 'stations', minzoom: 13, layout: { 'text-field': ['get', 'name'], 'text-size': 11, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': text, 'text-halo-color': surface, 'text-halo-width': 1.2 } });
        map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': surface, 'line-width': 9 } });
        map.addLayer({ id: 'route', type: 'line', source: 'route', filter: ['==', ['get', 'dashed'], 0], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 5 } });
        map.addLayer({ id: 'route-walk', type: 'line', source: 'route', filter: ['==', ['get', 'dashed'], 1], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 4, 'line-dasharray': [0.1, 1.8] } });
        map.addLayer({ id: 'ends', type: 'circle', source: 'ends', paint: { 'circle-radius': 8, 'circle-color': ['get', 'color'], 'circle-stroke-color': surface, 'circle-stroke-width': 3 } });
        map.on('click', 'stations', (e) => {
          const p = e.features?.[0]?.properties as { feedId?: string; stopId?: string; name?: string } | undefined;
          if (p?.feedId && p.stopId) onStopRef.current({ feedId: p.feedId, stopId: p.stopId, name: p.name ?? p.stopId });
        });
        map.on('mouseenter', 'stations', () => (map.getCanvas().style.cursor = 'pointer'));
        map.on('mouseleave', 'stations', () => (map.getCanvas().style.cursor = ''));
        setReady((n) => n + 1);
      });
    })();
    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [accessToken, dark]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (map.getSource('stations') as import('mapbox-gl').GeoJSONSource | undefined)?.setData(stationFeatures(catalog));
  }, [catalog, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const accent = token('--mn-accent');
    const routeData = routeFeatures(route, accent, token('--mn-text-muted'));
    (map.getSource('route') as import('mapbox-gl').GeoJSONSource | undefined)?.setData(routeData);
    const ends: Feature<Point>[] = [];
    if (origin) ends.push({ type: 'Feature', properties: { color: token('--mn-text') }, geometry: { type: 'Point', coordinates: [origin.lon, origin.lat] } });
    if (destination) ends.push({ type: 'Feature', properties: { color: accent }, geometry: { type: 'Point', coordinates: [destination.lon, destination.lat] } });
    (map.getSource('ends') as import('mapbox-gl').GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: ends });
    // frame the whole route (not just the endpoints: a detour can leave the straight-line box)
    const pts: [number, number][] = [...ends.map((f) => f.geometry.coordinates as [number, number])];
    for (const f of routeData.features) if (f.geometry.type === 'LineString') pts.push(...(f.geometry.coordinates as [number, number][]));
    if (pts.length >= 2) {
      const lons = pts.map((p) => p[0]);
      const lats = pts.map((p) => p[1]);
      map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 64, maxZoom: 16, duration: 500 });
    } else if (pts.length === 1) map.easeTo({ center: pts[0], zoom: 14, duration: 500 });
  }, [route, origin, destination, ready]);

  // the outer box keeps the layout position; mapbox-gl.css sets .mapboxgl-map{position:relative} on the inner one
  return (
    <div className={classes.mapWrap} role="region" aria-label={t('explore.liveMapAria')} title={t('explore.stationHint')}>
      <div ref={el} className={classes.mapCanvas} />
    </div>
  );
}
