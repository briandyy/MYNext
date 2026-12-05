import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { z } from 'zod';

/**
 * Runtime language loading. The selector is generated from /locales/manifest.json; packs are fetched from
 * /locales/{id}/common.json. Adding/removing a language = edit manifest + add/remove pack. No code change.
 */
export const LocaleEntry = z.object({
  id: z.string().min(2).max(20),
  label: z.string().min(1).max(60),
  dir: z.enum(['ltr', 'rtl']),
  intl: z.string().min(2).max(20),
  timeLocale: z.string().min(2).max(20),
  weekStartsOn: z.number().int().min(0).max(6).default(1),
});
export const Manifest = z.object({ defaultLocale: z.string(), locales: z.array(LocaleEntry).min(1) });
export type LocaleEntry = z.infer<typeof LocaleEntry>;
export type Manifest = z.infer<typeof Manifest>;

const FALLBACK: Manifest = {
  defaultLocale: 'en',
  locales: [{ id: 'en', label: 'English', dir: 'ltr', intl: 'en', timeLocale: 'en-US', weekStartsOn: 1 }],
};
const LOCALE_KEY = 'mynext.locale';
let manifest: Manifest = FALLBACK;

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${url} ${res.status}`);
  return res.json();
}

async function loadPack(id: string): Promise<Record<string, unknown> | null> {
  try {
    const data = await fetchJson(`/locales/${encodeURIComponent(id)}/common.json`);
    return z.record(z.string(), z.unknown()).parse(data);
  } catch {
    return null;
  }
}

export function getManifest(): Manifest {
  return manifest;
}
export function localeEntry(id: string): LocaleEntry {
  return manifest.locales.find((l) => l.id === id) ?? manifest.locales.find((l) => l.id === manifest.defaultLocale) ?? FALLBACK.locales[0]!;
}

function applyDocumentLocale(e: LocaleEntry) {
  document.documentElement.lang = e.id;
  document.documentElement.dir = e.dir;
}

export async function initI18n(): Promise<void> {
  try {
    manifest = Manifest.parse(await fetchJson('/locales/manifest.json'));
  } catch {
    manifest = FALLBACK;
  }
  const stored = localStorage.getItem(LOCALE_KEY);
  // removed/invalid locale → default
  const active = stored && manifest.locales.some((l) => l.id === stored) ? stored : manifest.defaultLocale;
  const [fallbackPack, activePack] = await Promise.all([loadPack('en'), active === 'en' ? null : loadPack(active)]);
  await i18n.use(initReactI18next).init({
    lng: active,
    fallbackLng: 'en',
    supportedLngs: manifest.locales.map((l) => l.id),
    defaultNS: 'common',
    ns: ['common'],
    resources: {
      en: { common: fallbackPack ?? {} },
      ...(activePack ? { [active]: { common: activePack } } : {}),
    },
    interpolation: { escapeValue: false }, // React escapes
    returnNull: false,
    saveMissing: import.meta.env.DEV,
    missingKeyHandler: import.meta.env.DEV ? (_l, _ns, key) => console.warn(`[i18n] missing key: ${key}`) : undefined,
  });
  applyDocumentLocale(localeEntry(active));
}

export async function changeLanguage(id: string): Promise<void> {
  const entry = localeEntry(id);
  if (!i18n.hasResourceBundle(entry.id, 'common')) {
    const pack = await loadPack(entry.id);
    if (pack) i18n.addResourceBundle(entry.id, 'common', pack, true, true);
  }
  await i18n.changeLanguage(entry.id);
  localStorage.setItem(LOCALE_KEY, entry.id);
  applyDocumentLocale(entry);
}

export default i18n;
