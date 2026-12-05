import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Manifest } from '@/app/i18n';

const ROOT = join(__dirname, '..');
const LOCALES = join(ROOT, 'public', 'locales');

type Tree = { [k: string]: string | Tree };
const flatten = (t: Tree, p = ''): Record<string, string> =>
  Object.entries(t).reduce<Record<string, string>>((o, [k, v]) => (typeof v === 'string' ? { ...o, [p + k]: v } : { ...o, ...flatten(v, `${p}${k}.`) }), {});
const base = (k: string) => k.replace(/_(zero|one|two|few|many|other)$/, '');
const vars = (s: string) => [...s.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]).sort();

const manifest = Manifest.parse(JSON.parse(readFileSync(join(LOCALES, 'manifest.json'), 'utf8')));
const packs = Object.fromEntries(manifest.locales.map((l) => [l.id, flatten(JSON.parse(readFileSync(join(LOCALES, l.id, 'common.json'), 'utf8')))]));
const en = packs.en!;
const enBases = new Map<string, string>();
for (const [k, v] of Object.entries(en)) enBases.set(base(k), v);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? sourceFiles(join(dir, d.name)) : /\.(ts|tsx)$/.test(d.name) ? [join(dir, d.name)] : []));
}

describe('i18n packs', () => {
  it('manifest lists en default plus ms, id, zh-Hans with 12-hour time locales', () => {
    expect(manifest.defaultLocale).toBe('en');
    expect(manifest.locales.map((l) => l.id)).toEqual(['en', 'ms', 'id', 'zh-Hans']);
    for (const l of manifest.locales) {
      const s = new Intl.DateTimeFormat(l.timeLocale, { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 1, 15, 5)));
      expect(s).toMatch(/PM|下午/);
    }
  });

  it('every pack has every English key with the same interpolation variables', () => {
    for (const [id, pack] of Object.entries(packs)) {
      if (id === 'en') continue;
      const have = new Map<string, string>();
      for (const [k, v] of Object.entries(pack)) have.set(base(k), v);
      const missing = [...enBases.keys()].filter((k) => !have.has(k));
      const extra = [...have.keys()].filter((k) => !enBases.has(k));
      expect(missing, `${id} missing`).toEqual([]);
      expect(extra, `${id} extra`).toEqual([]);
      const mismatch = [...enBases].filter(([k, v]) => JSON.stringify(vars(v)) !== JSON.stringify(vars(have.get(k)!))).map(([k]) => k);
      expect(mismatch, `${id} interpolation mismatch`).toEqual([]);
    }
  });

  it('every static key used in source exists in English', () => {
    const files = [...sourceFiles(join(ROOT, 'src')), ...sourceFiles(join(ROOT, 'shared'))];
    const used = new Set<string>();
    for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/\bt\(\s*['"]([a-zA-Z0-9_.]+)['"]/g)) used.add(m[1]!);
    expect(used.size).toBeGreaterThan(300);
    expect([...used].filter((k) => !enBases.has(k))).toEqual([]);
  });

  it('dynamic key families are complete', () => {
    const families: Record<string, readonly string[]> = {
      'nav.': ['next', 'plan', 'explore'],
      'mode.': ['best', 'transit', 'walk', 'car', 'bike'],
      'source.': ['demo', 'manual', 'local', 'live', 'estimated', 'scheduled', 'frequency', 'unavailable', 'stale', 'historical', 'demoAssistant', 'demoExtraction'],
      'kind.': ['event', 'travel', 'taskBlock', 'unavailable'],
      'status.': ['planned', 'completed', 'missed', 'cancelled'],
      'weather.': ['clear', 'cloudy', 'rain', 'storm', 'fog', 'unknown'],
      'import.status.': ['new', 'duplicate', 'move', 'update', 'cancel', 'unresolved'],
    };
    for (const [prefix, keys] of Object.entries(families)) for (const k of keys) expect(enBases.has(prefix + k), prefix + k).toBe(true);
  });

  it('no pack contains JadualKu branding', () => {
    for (const pack of Object.values(packs)) expect(Object.values(pack).join(' ')).not.toMatch(/jadualku/i);
  });
});
