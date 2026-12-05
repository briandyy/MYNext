import { useSyncExternalStore } from 'react';

/** Minimal URL router for the three destinations (/next, /plan, /explore). SPA fallback is served by the host. */
export type Destination = 'next' | 'plan' | 'explore';
export const DESTINATIONS: Destination[] = ['next', 'plan', 'explore'];

function read(): { dest: Destination; params: URLSearchParams } {
  const seg = window.location.pathname.replace(/^\/+/, '').split('/')[0] as Destination;
  return { dest: DESTINATIONS.includes(seg) ? seg : 'next', params: new URLSearchParams(window.location.search) };
}

let snapshot = read();
const listeners = new Set<() => void>();
function emit() {
  snapshot = read();
  listeners.forEach((l) => l());
}
window.addEventListener('popstate', emit);

export function navigate(dest: Destination, params?: Record<string, string | undefined>, replace = false) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined && v !== '') q.set(k, v);
  const url = `/${dest}${q.size ? `?${q}` : ''}`;
  if (url === `${window.location.pathname}${window.location.search}`) return;
  if (replace) window.history.replaceState(null, '', url);
  else window.history.pushState(null, '', url);
  emit();
}

export function useRoute() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
  );
}

if (!DESTINATIONS.includes(window.location.pathname.replace(/^\/+/, '').split('/')[0] as Destination)) {
  window.history.replaceState(null, '', `/next${window.location.search}`);
  snapshot = read();
}
