import { WORKSPACE_SCHEMA_VERSION, type Preferences, type Workspace } from '../contracts';
import { browserTimezone } from './time';

export function defaultPreferences(tz = browserTimezone(), locale = 'en'): Preferences {
  return {
    locale,
    appearance: 'system',
    timezone: tz,
    allowedModes: ['walk', 'transit', 'car', 'bike'],
    arrivalBufferMinutes: 10,
    maxWalkMeters: 1200,
    availability: { dayStart: '08:00', dayEnd: '22:00', protected: [], dateExceptions: [], restMinutesBetween: 10 },
    strategy: 'balanced',
    autoApply: false,
  };
}

export function emptyWorkspace(prefs: Preferences = defaultPreferences()): Workspace {
  return { schemaVersion: WORKSPACE_SCHEMA_VERSION, revision: 0, events: [], series: [], tasks: [], places: [], journeys: [], preferences: prefs, history: [] };
}

let counter = 0;
/** Stable-format opaque IDs. Deterministic in tests via `seedIds`. */
export function newId(prefix: string): string {
  counter = (counter + 1) % 1_000_000;
  const rand = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${rand}`;
}
export function sequentialIds(seed = 'id'): (prefix: string) => string {
  let n = 0;
  return (prefix: string) => `${prefix}_${seed}${++n}`;
}
