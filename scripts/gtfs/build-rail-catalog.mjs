#!/usr/bin/env node
/**
 * Offline builder for the Worker's rail catalog artifact (PRD §9.3: "preprocess outside request handling").
 *
 *   node scripts/gtfs/build-rail-catalog.mjs [path/to/rapid-rail-kl.zip]
 *
 * Without an argument it downloads the official feed once from data.gov.my
 * (GTFS Static, Prasarana `rapid-rail-kl`; the API allows 4 requests/minute, so run it by hand, not in CI).
 * Output: worker/data/rail-kl.json — a display index (stops, ordered patterns, service calendar, frequency
 * windows and per-stop running offsets). It is NOT a new feed: no stop, time or transfer is invented, and the
 * feed's own validity dates are kept so the Worker can mark the data stale once the calendar runs out.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'worker', 'data', 'rail-kl.json');
const URL = 'https://api.data.gov.my/gtfs-static/prasarana?category=rapid-rail-kl';

/** Minimal ZIP reader (central directory + stored/deflate entries) — enough for GTFS archives. */
function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip archive');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = {};
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/') || name.startsWith('__MACOSX') || name.includes('/._')) continue;
    const lNameLen = buf.readUInt16LE(local + 26);
    const lExtraLen = buf.readUInt16LE(local + 28);
    const data = buf.subarray(local + 30 + lNameLen + lExtraLen, local + 30 + lNameLen + lExtraLen + csize);
    const base = name.split('/').pop();
    if (method === 0) files[base] = data.toString('utf8');
    else if (method === 8) files[base] = inflateRawSync(data).toString('utf8');
    else throw new Error(`unsupported zip method ${method} for ${name}`);
  }
  return files;
}

/** RFC 4180-ish CSV (quoted fields, BOM, CRLF). */
function csv(text) {
  if (!text) return [];
  const rows = [];
  let row = [], field = '', q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') q = false;
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c !== '')) rows.push(row);
  const head = rows.shift().map((h) => h.trim());
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

const secs = (t) => { const [h, m, s] = t.split(':').map(Number); return h * 3600 + m * 60 + (s || 0); };
const ymd = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

/** Station names arrive in capitals ("KL SENTRAL"); title-case them but keep acronyms and codes. */
const ACRONYMS = new Set(['KL', 'KLCC', 'LRT', 'MRT', 'BRT', 'KTM', 'KLIA', 'USJ', 'SS', 'PJ', 'UPM', 'IOI', 'TTDI', 'PPR', 'IPK', 'MRR', 'UKM', 'IIUM', 'PWTC', 'TRX', 'BU', 'UITM', 'MSU', 'TPM', 'SEGI', 'KPJ', 'HKL', 'TBS', 'PKNS', 'SPK', 'II', 'III', 'UOB', 'MIECC', 'LCCT']);
function tidyName(n) {
  return n
    .split(/(\s+|-|\/|\(|\))/)
    .map((w) => {
      if (!/[A-Za-z]/.test(w)) return w;
      const up = w.toUpperCase();
      if (ACRONYMS.has(up) || /\d/.test(w)) return up;
      return up.charAt(0) + up.slice(1).toLowerCase();
    })
    .join('');
}

async function main() {
  const arg = process.argv[2];
  let zip;
  if (arg) zip = readFileSync(arg);
  else {
    const res = await fetch(URL);
    if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
    zip = Buffer.from(await res.arrayBuffer());
  }
  const f = unzip(zip);
  for (const need of ['agency.txt', 'routes.txt', 'stops.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt']) if (!f[need]) throw new Error(`missing ${need}`);

  const agency = csv(f['agency.txt'])[0];
  const routesRaw = csv(f['routes.txt']);
  const stopsRaw = csv(f['stops.txt']);
  const tripsRaw = csv(f['trips.txt']);
  const stopTimes = csv(f['stop_times.txt']);
  const calendar = csv(f['calendar.txt']);
  const calendarDates = csv(f['calendar_dates.txt']);
  const freqRaw = csv(f['frequencies.txt']);

  const routes = routesRaw.map((r) => ({
    id: r.route_id,
    short: r.route_short_name || r.route_id,
    long: r.route_long_name || r.route_short_name || r.route_id,
    color: /^[0-9a-fA-F]{6}$/.test(r.route_color) ? `#${r.route_color.toUpperCase()}` : undefined,
    type: Number(r.route_type),
    category: r.category || undefined,
  }));
  const routeIds = new Set(routes.map((r) => r.id));
  // stop_times.route_id (non-standard column) uses short names in this feed; trips.txt is authoritative
  const tripRoute = new Map(tripsRaw.map((t) => [t.trip_id, t.route_id]));

  const byTrip = new Map();
  for (const st of stopTimes) {
    if (!byTrip.has(st.trip_id)) byTrip.set(st.trip_id, []);
    byTrip.get(st.trip_id).push({ stopId: st.stop_id, seq: Number(st.stop_sequence), arr: secs(st.arrival_time || st.departure_time), dep: secs(st.departure_time || st.arrival_time) });
  }
  for (const list of byTrip.values()) list.sort((a, b) => a.seq - b.seq);

  const exactTimes = new Set(freqRaw.filter((x) => x.exact_times === '1').map((x) => x.trip_id));
  const trips = tripsRaw
    .filter((t) => byTrip.has(t.trip_id) && routeIds.has(t.route_id))
    .map((t) => {
      const st = byTrip.get(t.trip_id);
      const t0 = st[0].dep;
      const toName = /\bto\s+(.+)$/i.exec(t.trip_headsign ?? '')?.[1]?.trim();
      return {
        id: t.trip_id,
        routeId: t.route_id,
        serviceId: t.service_id,
        directionId: Number(t.direction_id || 0),
        headsign: t.trip_headsign || '',
        towards: toName ? tidyName(toName) : tidyName(stopsRaw.find((s) => s.stop_id === st.at(-1).stopId)?.stop_name ?? ''),
        stops: st.map((x) => x.stopId),
        // running offsets from the trip's first departure (seconds) — used to place headway windows at a stop
        arr: st.map((x) => x.arr - t0),
        dep: st.map((x) => x.dep - t0),
        start: t0,
        frequencyBased: freqRaw.some((x) => x.trip_id === t.trip_id) && !exactTimes.has(t.trip_id),
      };
    });

  const freq = {};
  for (const x of freqRaw) {
    (freq[x.trip_id] ??= []).push([secs(x.start_time), secs(x.end_time), Number(x.headway_secs)]);
  }
  for (const k of Object.keys(freq)) freq[k].sort((a, b) => a[0] - b[0]);

  const stopRoutes = new Map();
  for (const t of trips) for (const s of t.stops) { if (!stopRoutes.has(s)) stopRoutes.set(s, new Set()); stopRoutes.get(s).add(t.routeId); }
  const stops = stopsRaw
    .filter((s) => stopRoutes.has(s.stop_id))
    .map((s) => ({ id: s.stop_id, name: tidyName(s.stop_name), lat: Number(Number(s.stop_lat).toFixed(6)), lon: Number(Number(s.stop_lon).toFixed(6)), routes: [...stopRoutes.get(s.stop_id)] }));
  const ids = new Set();
  for (const s of stops) { if (ids.has(s.id)) throw new Error(`duplicate stop_id ${s.id}`); ids.add(s.id); }

  // one ordered pattern per route + direction, from the longest trip (stop order does not vary by service day here)
  const patterns = [];
  for (const r of routes) for (const dir of [0, 1]) {
    const cands = trips.filter((t) => t.routeId === r.id && t.directionId === dir);
    if (!cands.length) continue;
    const t = cands.reduce((a, b) => (b.stops.length > a.stops.length ? b : a));
    patterns.push({ id: `${r.id}-${dir}`, routeId: r.id, directionId: dir, towards: t.towards, stops: t.stops });
  }

  const services = calendar.map((c) => ({
    id: c.service_id,
    days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => c[d] === '1'),
    start: ymd(c.start_date),
    end: ymd(c.end_date),
  }));
  const exceptions = calendarDates.map((d) => ({ serviceId: d.service_id, date: ymd(d.date), type: Number(d.exception_type) }));
  const validFrom = services.map((s) => s.start).sort()[0];
  const validThrough = services.map((s) => s.end).sort().at(-1);

  const out = {
    feedId: 'rapid-rail-kl',
    version: `sha256:${createHash('sha256').update(zip).digest('hex').slice(0, 16)}`,
    generatedAt: new Date().toISOString(),
    timezone: agency.agency_timezone || 'Asia/Kuala_Lumpur',
    attribution: 'Prasarana Malaysia · GTFS Static via data.gov.my',
    validFrom,
    validThrough,
    routes,
    stops,
    patterns,
    trips,
    frequencies: freq,
    services,
    exceptions,
    notes: {
      transfers: 'feed has no transfers.txt — no interchange is published, none is inferred',
      exactTimes: exactTimes.size ? 'some trips have exact_times=1' : 'all frequency entries are exact_times=0/absent → frequency service, not exact departures',
    },
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(out));
  console.log(`wrote ${OUT}: ${routes.length} routes, ${stops.length} stops, ${patterns.length} patterns, ${trips.length} trips, ${Object.keys(freq).length} frequency trips, valid ${validFrom} → ${validThrough}, ${(JSON.stringify(out).length / 1024).toFixed(1)} KiB`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
