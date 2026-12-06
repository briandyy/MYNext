# Implementation status — Session A (frontend, fixtures only)

> **Session B update (2026-12-06):** the Worker backend now implements every `/api/v1` endpoint against the real providers: Mapbox, OTP, the rapid-rail-kl GTFS artifact, Open-Meteo and W&B vision/AI. It is deployed (2026-12-06) and was verified locally and in production. The rows below describe the Session A fixture build. For the live behaviour, evidence and known gaps (OTP stop boards return no stoptimes live), see [BACKEND_HANDOFF.md](BACKEND_HANDOFF.md).

Date: 2026-12-05 · Contract `v1` · Mode: `VITE_API_MODE=fixture` (no live provider, no AI model). The static frontend is deployed: see R22.

Status legend (PRD §19):
- **PASS:** implemented and verified by an automated test or an inspected screenshot.
- **PARTIAL:** implemented in part, or verified only in part.
- **FAIL:** implemented but broken.
- **NOT TESTED:** not verified. The notes column says whether it is implemented at all.

"Fixture" means deterministic, local, demo-labelled data from `src/data/fixtures/*`. Fixture results never count as evidence of provider support or AI quality.

Evidence keys:
- **E2E:** `tests/e2e/app.spec.ts`, run on desktop-light, desktop-dark, mobile-light and mobile-dark.
- **U:** `tests/domain/domain.test.ts`.
- **C:** `tests/contracts/contracts.test.ts`.
- **I:** `tests/i18n.test.ts`.
- **S:** `docs/screenshots/<project>/NN-*.png`.

| ID | Pri | Status | Evidence | Gap / next action |
|---|---|---|---|---|
| R01 | P0 | PARTIAL | E2E "Next" (blank state, then example data). S 01, 02 in all 4 projects. | Leave-by advice only appears when a travel block is linked, and no E2E test asserts the leave-by row yet. Add one. |
| R02 | P0 | PARTIAL | E2E creates an event through the editor. U "transactions" covers update, cancel confirmation and atomic rejection. Task and event editors have progressive "More options". | Event edit, cancel and task edit flows are not driven by E2E. Add tests for them. |
| R03 | P0 | PASS | E2E "Plan": FullCalendar week/day with AM/PM slot labels. S 03 desktop (week) and mobile (day with week strip). Date picker, Today, prev/next. | — |
| R04 | P0 | PARTIAL | U "recurrence": RRULE expansion, exclusions, overrides, this-and-following split, series target requires scope. The ScopeChooser modal is wired to drag, resize and edit. | No E2E test for editing a series occurrence. Add one. |
| R05 | P0 | PARTIAL | E2E opens the task drawer (S 05). U "scheduler" keeps unallocated minutes visible. Partial completion ("30 of 180 min done") is shown in S 02. | Task create, complete and partial-complete flows are not driven by E2E. |
| R06 | P0 | PASS (fixture extraction) | E2E: PDF with 2 page thumbnails, an unsupported renamed file is rejected by magic bytes, consent, then candidate review with "Needs term range" (S 14, 15). E2E: ICS parsed locally with no consent, then imported. E2E: an LMS (Moodle) export with zero-length deadlines imports them as tasks. U "parses ICS and CSV deterministically". U "importing twice is a no-op". | Image and PDF extraction is a **demo fixture**: the file is not read. Real vision is Session B. CSV is not exercised by E2E. |
| R07 | P0 | PARTIAL (fixture) | E2E "Plan my week" returns a fixture proposal, then review and apply (S 13). The local scheduler fills free time without inventing obligations (U). | No real AI. W&B DeepSeek integration is Session B/C. |
| R08 | P0 | PARTIAL (fixture) | E2E: proposal, review, Apply, "Changes applied", Undo, "Undone". The same validated transaction path is used as for manual edits. Destructive rows need a tick (guard, C). | The natural-language understanding is keyword rules (`fixtures/assistant.ts`), labelled "Demo assistant". |
| R09 | P0 | PARTIAL | Five strategies exist in the local scheduler. U "strategies are deterministic and differ by ordering". They are progressively disclosed in the "Plan time" popover and in Settings › Advanced. | E2E only previews the default strategy. |
| R10 | P0 | PARTIAL | Day start/end, break between blocks and arrive-early buffer are in Settings. The scheduler respects fixed events, the past and breaks (U). | Weekly availability editing UI is minimal. Travel buffers inside the scheduler are not E2E-verified. |
| R11 | P0 | PARTIAL | E2E Explore: search with an autocomplete place, swap, route compare (S 07–09). The geolocation consent modal is implemented. The demo SVG map has pan, zoom and a stop selector. | The **Mapbox adapter (`MapboxMap.tsx`) is untested**: it needs a token and http mode. Picking a point by tapping the map is not implemented. |
| R12 | P0 | PARTIAL (fixture) | Best, Transit, Walk, Car and Bike chips. A multimodal transit itinerary with walk, wait and rail legs (S 09). Per-mode errors are kept separately. | Fixture routes only. OTP and Mapbox are Session B. |
| R13 | P0 | PARTIAL | Leave now, Leave at and Arrive by are implemented. "Save to plan" does a conflict check and creates a travel block linked to the event. | Save-to-plan and the arrive-by buffer are not E2E-driven. |
| R14 | P0 | PASS (fixture) | E2E: the bus board shows "8 min", "9:48 AM" and "Estimated" from a single instant. The rail board shows "Every 4–5 min" with no clock (S 10, 11). U "countdown and clock share one instant", "frequency rows never produce a clock". | Real feed is Session B. |
| R15 | P0 | PARTIAL (fixture) | Weather row with a "Demo data" badge (S 09). `predictTravel` contract and fixture exist. | No traffic comparison UI beyond route detail. Real providers are Session B. |
| R16 | P0 | PARTIAL | Route detail with legs, time basis and a frequency note. Missed-bus replanning goes through the assistant ("I missed my bus"). Ephemeral step tracker ("Start"). | The tracker is **ephemeral** (not persisted). ETA confidence and timestamp are shown only via basis labels. |
| R17 | P0 | PASS | E2E: switch to Dark, reload, still dark. All flows were captured in light and dark (S desktop-dark, mobile-dark). System mode follows `prefers-color-scheme`. | — |
| R18 | P0 | PASS | I: manifest, key parity, interpolation parity, every source key exists, no hardcoded "JadualKu". E2E: switch to Bahasa Melayu, then reload (S 17). E2E: Chinese UI keeps the 12-hour clock (S 18). Runtime manifest at `public/locales/manifest.json`. | The ms, id and zh-Hans packs were machine-authored. They need native-speaker review. |
| R19 | P0 | PARTIAL | Original tapir crops (see ASSET_SOURCES), 3 destinations, responsive layouts inspected at 1366×768 and 393×870. Roles and labels are used by the E2E selectors. | No automated accessibility audit (axe) and no screen-reader pass. Branding and trademark clearance is still open (PRD §17). |
| R20 | P0 | PARTIAL | localStorage persistence (E2E reloads). Revisioned change sets with undo (U). Export, restore and delete-all are in Settings. | Backup and restore are not E2E-driven. No UI that lists revision history. |
| R21 | P0 | PASS (frontend side) | Zod contracts in `shared/contracts`. `ApiClient` with `FixtureApi` and `HttpApi`. C validates fixtures against schemas, malformed output gives `SCHEMA_INVALID`, offline gives typed errors, and every error code has an envelope and an English message. | `HttpApi` (timeout, non-JSON/HTML fall-through gives `SCHEMA_INVALID`) has **no unit test** yet. Add a mocked-`fetch` test. Session B must implement the same endpoints (API_CONTRACT.md). |
| R22 | P0 | PARTIAL | With the owner's approval on 2026-12-05, the code was pushed to GitHub (`briandyy/MYNext`) and the **static frontend** was deployed to Cloudflare Workers at https://mynext.afiffebriandy-e59.workers.dev (assets only, SPA fallback, fixture mode). curl confirmed HTTP 200 for `/`, deep links `/plan` and `/explore`, the locale files and the favicon. The full E2E suite was run against the live URL (see TEST_REPORT). | No API Worker yet: `/api/*` currently falls back to `index.html`, which is harmless in fixture mode. Session C adds the Hono Worker, `/api/*` routing, secrets, and submission evidence. |
| R23 | P1 | NOT TESTED | Not implemented. | Deferred. |
| R24 | P1 | NOT TESTED | `VehiclePosition` contract only. | Deferred. |
| R25 | P1 | NOT TESTED | Not implemented (contract `predictTravel` only). | Deferred. |
| R26 | P1 | NOT TESTED | Not implemented. | Deferred. |
| R27 | P1 | PARTIAL | Rubric and weight fields in the task editor. | No focus timer. Allocation by rubric is not verified. |
| R28 | P1 | NOT TESTED | Not implemented: no ICS export, no PWA, no reminders. | Deferred. |
| R29 | P1 | NOT TESTED | Not implemented. Static mascot only. | Deferred. |
| R30 | P2 | NOT TESTED | Not implemented. | — |
| R31 | P1 | NOT TESTED | **Not implemented.** The Explore demo map draws synthetic fixture lines. It is not the R31 network schematic and makes no network claim (badge: "Demo map · synthetic stops, not real coverage"). | Build only from verified catalog data in Session B/C. |
| R32 | P0 | PARTIAL | `ManualJourneyForm` (no-route fallback and from event details), labelled "Entered by you". | Not E2E-driven. Recurring manual travel is not verified. |
| R33 | P0 | PARTIAL | Station panel: direction select, Today/Tomorrow, 30 s refresh, trip detail (E2E S 10, 11). | No "use as start or end" board actions yet. |
| R34 | P0 | PARTIAL | Feed validity line ("Timetable valid until…"). A stale-stop fixture never counts down (U). `UNSUPPORTED_COVERAGE` and `NO_ROUTE` are distinct. | The stale and unsupported UI states are not E2E-captured. |
| R35 | P1 | PARTIAL (fixture) | Trip detail with ordered stops for timed trips. Frequency trips show no per-stop clock. | Fixture only. |
| R36 | P0 | PARTIAL (fixture) | E2E: multiple attachments in one turn, page thumbnails with per-page selection, consent dialog, progress, rejection of invalid files. Paste and drop are supported. Import from the Add menu opens the same panel. | The vision step is a fixture. Cancel and retry exist (`fail` scenario) but are not E2E-driven. |
| R37 | P0 | PARTIAL | U: a recurring candidate needs a term range, importing twice is a no-op, an ambiguous notice is not actioned, and missing rows never remove events. Candidate review shows source evidence (page and quote). | Real document reconciliation quality depends on Session B vision. |
| R38 | P0 | PARTIAL (fixture) | Document intent goes to `aiCommand` with `documentContext`, then a proposal with `documentEvidence`, then a guarded apply and undo (C "assistant plan → guard → expand → apply"). | Fixture responses only. |
| R39 | P0 | PARTIAL (fixture) | `compare`, `replace` and `inject` fixture scenarios. Conversation context (≤12 turns) is sent without re-uploading binaries. One page per request. | Not E2E-driven. Real model is Session B. |

## Honest notes
- **Assistant and extraction are simulated.** Every assistant reply is labelled "Demo assistant", and every extraction is labelled "Demo extraction — your file was not read". Nothing here is a DeepSeek or W&B response.
- **Network schematic (R31) is not implemented.** The demo map is a synthetic, fixture-only geographic sketch.
- **Journey tracker is ephemeral.** It resets on reload.
- **Mapbox adapter is untested.** It is only loaded when `VITE_API_MODE=http` and `VITE_MAPBOX_PUBLIC_TOKEN` are both set.
- **Main bundle is large:** `index-*.js` is 1.11 MB (349 kB gzip). Mantine, the domain layer and rrule are in the entry chunk. PDF.js (444 kB) and mapbox-gl (1.9 MB) are lazy chunks. Further splitting is a known follow-up.
- **Failure-state screenshots:** only "unsupported file" is captured (S 14). No-route, offline and stale states are covered by unit and contract tests but have no screenshots.
