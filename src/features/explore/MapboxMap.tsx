import { useEffect, useRef } from 'react';
import type { FeatureCollection } from 'geojson';
import type { Coordinates, RouteEstimate } from '@shared/contracts';
import classes from './Explore.module.css';

/**
 * Live basemap adapter (Session C). Loaded lazily and ONLY when VITE_MAPBOX_PUBLIC_TOKEN is set and the API runs in
 * HTTP mode, so Session A never contacts Mapbox. The token must be a URL-restricted public token (pk.*), never a
 * secret token. Not exercised by Session A tests.
 */
export default function MapboxMap({ token, route, origin, destination, dark }: { token: string; route: RouteEstimate | null; origin?: Coordinates; destination?: Coordinates; dark: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import('mapbox-gl').Map | null>(null);

  useEffect(() => {
    let disposed = false;
    (async () => {
      const [{ default: mapboxgl }] = await Promise.all([import('mapbox-gl'), import('mapbox-gl/dist/mapbox-gl.css')]);
      if (disposed || !el.current) return;
      mapboxgl.accessToken = token;
      mapRef.current = new mapboxgl.Map({
        container: el.current,
        style: dark ? 'mapbox://styles/mapbox/dark-v11' : 'mapbox://styles/mapbox/light-v11',
        center: [101.7, 3.1],
        zoom: 10.5,
        attributionControl: true,
      });
    })();
    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [token, dark]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = () => {
      const data: FeatureCollection = {
        type: 'FeatureCollection',
        features: route?.geometry ? [{ type: 'Feature', properties: {}, geometry: route.geometry }] : [],
      };
      const src = map.getSource('route') as import('mapbox-gl').GeoJSONSource | undefined;
      if (src) src.setData(data);
      else {
        map.addSource('route', { type: 'geojson', data });
        map.addLayer({ id: 'route', type: 'line', source: 'route', paint: { 'line-color': '#2D55D8', 'line-width': 5 } });
      }
      const pts = [origin, destination].filter((p): p is Coordinates => !!p);
      if (pts.length === 2) map.fitBounds([[Math.min(pts[0]!.lon, pts[1]!.lon), Math.min(pts[0]!.lat, pts[1]!.lat)], [Math.max(pts[0]!.lon, pts[1]!.lon), Math.max(pts[0]!.lat, pts[1]!.lat)]], { padding: 60 });
    };
    if (map.isStyleLoaded()) apply();
    else map.once('load', apply);
  }, [route, origin, destination]);

  return <div ref={el} className={classes.mapWrap} />;
}
