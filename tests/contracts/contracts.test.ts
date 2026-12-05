import { describe, expect, it, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import i18n from 'i18next';
import {
  DepartureBoard,
  ERROR_CODES,
  ImportVisionRequest,
  ImportVisionResult,
  PlanProposal,
  RouteComparison,
  StopDeparture,
  TransitCatalog,
  TripDetail,
  Workspace,
  envelope,
  validateCandidateRefs,
} from '@shared/contracts';
import { applyProposal, defaultPreferences, emptyWorkspace, guardProposal, sequentialIds } from '@shared/domain';
import { BUS_STOP, STALE_STOP, fixtureCatalog, fixtureDepartures, fixtureTrip } from '@/data/fixtures/transit';
import { FIXTURE_PLACES } from '@/data/fixtures/places';
import { fixtureCompare } from '@/data/fixtures/routes';
import { fixtureInterpret, registerFixtureDocument } from '@/data/fixtures/vision';
import { FixtureApi } from '@/data/fixtureApi';
import { expandProposal } from '@/features/assistant/expand';
import { sampleActions } from '@/data/storage';

const TZ = 'Asia/Kuala_Lumpur';
const NOW = '2026-12-07T00:00:00.000Z'; // Mon 8:00 AM MYT
const TODAY = '2026-12-07';
const place = (id: string) => FIXTURE_PLACES.find((p) => p.id === `fx_${id}`)!.coordinates!;

beforeAll(async () => {
  const en = JSON.parse(readFileSync(join(__dirname, '..', '..', 'public', 'locales', 'en', 'common.json'), 'utf8'));
  await i18n.init({ lng: 'en', resources: { en: { translation: en } }, interpolation: { escapeValue: false } });
});

describe('transit fixtures satisfy the shared contract', () => {
  it('catalog is partial, has no unresolved stops and no invented transfers', () => {
    const c = TransitCatalog.parse(fixtureCatalog(NOW));
    expect(c.partial).toBe(true);
    expect(c.stops.some((s) => s.ref.id === BUS_STOP.stopId)).toBe(true);
    // Masjid Jamek ↔ Merdeka is NOT a verified interchange in this fixture
    expect(c.transfers.some((t) => /masjidjamek/.test(t.from.id + t.to.id) && /merdeka/.test(t.from.id + t.to.id))).toBe(false);
  });

  it('rail departures are frequency-only, never an exact clock', () => {
    const b = DepartureBoard.parse(fixtureDepartures('trx', TODAY, NOW));
    expect(b.departures.length).toBeGreaterThan(0);
    for (const d of b.departures) {
      expect(d.basis).toBe('frequency');
      expect('departureAt' in d).toBe(false);
    }
  });

  it('bus departures carry basis labels; stale stop is flagged stale', () => {
    const b = DepartureBoard.parse(fixtureDepartures(BUS_STOP.stopId, TODAY, NOW));
    expect(b.departures.map((d) => d.basis)).toEqual(['estimated', 'scheduled', 'scheduled']);
    const s = DepartureBoard.parse(fixtureDepartures(STALE_STOP.stopId, TODAY, NOW));
    expect(s.departures.every((d) => d.stale)).toBe(true);
  });

  it('frequency rows cannot be given a clock (schema rejects it)', () => {
    const bad = { id: 'x', feedId: 'f', stopId: 's', routeId: 'r', routeLabel: 'R', serviceDate: TODAY, source: 'fixture', fetchedAt: NOW, stale: false, basis: 'frequency', frequencySeconds: { min: 240, max: 300 }, departureAt: NOW };
    expect(StopDeparture.safeParse(bad).success).toBe(false);
  });

  it('trip detail exists for timed bus trips and is null for unknown trips', () => {
    expect(TripDetail.parse(fixtureTrip('T569-a', TODAY, NOW)).stops.length).toBe(4);
    expect(fixtureTrip('nope', TODAY, NOW)).toBeNull();
  });
});

describe('route fixtures', () => {
  it('compares all modes with consistent durations', () => {
    const r = RouteComparison.parse(fixtureCompare({ origin: place('klsentral'), destination: place('klcc'), timeMode: 'now', at: NOW, timezone: TZ, modes: ['transit', 'walk', 'car', 'bike'] }, NOW));
    expect(r.routes.map((x) => x.mode).sort()).toEqual(['bike', 'car', 'transit', 'walk']);
    const car = r.routes.find((x) => x.mode === 'car')!;
    expect(car.warnings).toContain('HISTORICAL_TRAFFIC_ESTIMATE');
    const transit = r.routes.find((x) => x.mode === 'transit')!;
    expect(transit.legs.some((l) => l.mode === 'rail' && l.timeBasis === 'frequency')).toBe(true);
  });

  it('arrive-by routes arrive at or before the target', () => {
    const at = '2026-12-07T02:00:00.000Z';
    const r = fixtureCompare({ origin: place('klsentral'), destination: place('bukitbintang'), timeMode: 'arriveBy', at, timezone: TZ, modes: ['walk'] }, NOW);
    expect(Date.parse(r.routes[0]!.arrivalAt)).toBeLessThanOrEqual(Date.parse(at));
  });

  it('outside demo coverage transit returns a typed error, not a fake route', () => {
    const r = fixtureCompare({ origin: place('penang'), destination: place('klcc'), timeMode: 'now', at: NOW, timezone: TZ, modes: ['transit'] }, NOW);
    expect(r.routes).toEqual([]);
    expect(r.errors[0]!.mode).toBe('transit');
  });
});

describe('vision fixtures and import contract', () => {
  it('timetable extraction validates and every ref points at a processed page', () => {
    registerFixtureDocument('doc_a', 'timetable.pdf');
    const r = fixtureInterpret('doc_a', 1, NOW, TZ);
    expect(typeof r).toBe('object');
    const parsed = ImportVisionResult.parse(r);
    expect(validateCandidateRefs(parsed)).toEqual([]);
    expect(parsed.candidates.length).toBeGreaterThan(0);
  });

  it('injected instructions are reported and never become actions', () => {
    registerFixtureDocument('doc_i', 'inject.png');
    const r = ImportVisionResult.parse(fixtureInterpret('doc_i', 1, NOW, TZ));
    expect(r.warnings.some((w) => w.code === 'EMBEDDED_INSTRUCTION_IGNORED')).toBe(true);
  });

  it('request schema enforces consent, one page per request and base64', () => {
    const page = { pageNumber: 1, mimeType: 'image/jpeg' as const, base64: 'QUJDREVGR0hJSktMTU5PUA==' };
    expect(ImportVisionRequest.safeParse({ consent: true, documentId: 'd', pages: [page], locale: 'en', timezone: TZ }).success).toBe(true);
    expect(ImportVisionRequest.safeParse({ consent: false, documentId: 'd', pages: [page], locale: 'en', timezone: TZ }).success).toBe(false);
    expect(ImportVisionRequest.safeParse({ consent: true, documentId: 'd', pages: [page, { ...page, pageNumber: 2 }], locale: 'en', timezone: TZ }).success).toBe(false);
    expect(ImportVisionRequest.safeParse({ consent: true, documentId: 'd', pages: [{ ...page, base64: 'not base64!!' }], locale: 'en', timezone: TZ }).success).toBe(false);
  });

  it('malformed model output is rejected by the adapter as SCHEMA_INVALID', async () => {
    registerFixtureDocument('doc_m', 'malformed.png');
    const api = new FixtureApi();
    const r = await api.interpretImport({ consent: true, documentId: 'doc_m', pages: [{ pageNumber: 1, mimeType: 'image/jpeg', base64: 'QUJDREVGR0hJSktMTU5PUA==' }], locale: 'en', timezone: TZ });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('SCHEMA_INVALID');
  }, 10000);
});

describe('assistant fixture → guard → expand → apply', () => {
  const base = () => {
    const w = emptyWorkspace(defaultPreferences(TZ, 'en'));
    const ids = sequentialIds('s');
    return applyProposal(w, { proposalId: 'p0', baseRevision: 0, source: 'local', actions: sampleActions(w, NOW, ids), warnings: [], unallocated: [], requiresConfirmation: false }, { now: NOW, newId: ids }).workspace;
  };

  it('a plan request becomes concrete, valid task blocks and can be applied', async () => {
    const ws = base();
    const api = new FixtureApi();
    const r = await api.aiCommand({ revision: ws.revision, context: { revision: ws.revision, events: ws.events, series: ws.series, tasks: ws.tasks, allowedIds: [] }, command: 'Plan my week', now: NOW, locale: 'en', timezone: TZ });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.source).toBe('fixture');
    const g = guardProposal(ws, r.data);
    expect('error' in g).toBe(false);
    if ('error' in g) return;
    const p = expandProposal(ws, g.proposal, NOW);
    expect('error' in p).toBe(false);
    if ('error' in p) return;
    expect(p.actions.some((a) => a.type === 'REPLAN')).toBe(false);
    PlanProposal.parse(p);
    const after = applyProposal(ws, p, { now: NOW, newId: sequentialIds('a') });
    Workspace.parse(after.workspace);
  }, 10000);

  it('guard forces confirmation on destructive changes to fixed events', () => {
    const ws = base();
    const fixed = ws.events.find((e) => e.fixed && e.kind === 'event')!;
    const g = guardProposal(ws, { proposalId: 'p', baseRevision: ws.revision, source: 'ai', actions: [{ type: 'REMOVE_EVENT', target: { eventId: fixed.id }, confirmed: true }], warnings: [], unallocated: [], requiresConfirmation: false });
    expect('error' in g).toBe(false);
    if ('error' in g) return;
    expect(g.proposal.actions[0]).toMatchObject({ confirmed: false });
    expect(g.proposal.requiresConfirmation).toBe(true);
  });

  it('guard rejects stale revisions and unknown targets', () => {
    const ws = base();
    expect(guardProposal(ws, { proposalId: 'p', baseRevision: ws.revision - 1, source: 'ai', actions: [], warnings: [], unallocated: [], requiresConfirmation: false })).toEqual({ error: 'REVISION_CONFLICT' });
    const g = guardProposal(ws, { proposalId: 'p', baseRevision: ws.revision, source: 'ai', actions: [{ type: 'MARK_MISSED', target: { eventId: 'ghost' } }], warnings: [], unallocated: [], requiresConfirmation: false });
    expect('error' in g ? [] : g.issues.map((i) => i.code)).toEqual(['UNKNOWN_TARGET']);
  });

  it('offline and malformed assistant answers are typed errors', async () => {
    const ws = base();
    const api = new FixtureApi();
    const req = (command: string) => ({ revision: ws.revision, context: { revision: ws.revision, events: [], series: [], tasks: [], allowedIds: [] }, command, now: NOW, locale: 'en', timezone: TZ });
    const off = await api.aiCommand(req('plan #offline'));
    const bad = await api.aiCommand(req('plan #malformed'));
    expect(off.ok ? null : off.error.code).toBe('AI_UNAVAILABLE');
    expect(bad.ok ? null : bad.error.code).toBe('SCHEMA_INVALID');
  });
});

describe('envelopes', () => {
  it('every error code is a valid envelope error and has an English message', () => {
    const en = JSON.parse(readFileSync(join(__dirname, '..', '..', 'public', 'locales', 'en', 'common.json'), 'utf8'));
    for (const code of ERROR_CODES) {
      expect(envelope(TripDetail).safeParse({ ok: false, error: { code, retryable: false }, meta: { requestId: 'r', contractVersion: 'v1', source: 'test', fetchedAt: NOW } }).success).toBe(true);
      expect(en.errors.api[code], code).toBeTypeOf('string');
    }
  });
});
