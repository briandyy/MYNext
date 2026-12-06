# API contract — `v1` (frozen at the end of Session A)

The source of truth is the Zod schemas in [`shared/contracts/`](../shared/contracts). This document is a map of them; if the two disagree, the schemas win. The frontend talks to data only through `ApiClient` (`src/data/api.ts`), which has two implementations:
- **`FixtureApi`:** `src/data/fixtureApi.ts`. Deterministic and local. It validates its own output against the same schemas.
- **`HttpApi`:** `src/data/httpApi.ts`. Same-origin `/api/v1`. It parses every response with `envelope(schema)` and turns anything else into a typed client error.

Select the adapter with `VITE_API_MODE=fixture|http`. There is no hidden fallback from http to fixture.

## Envelope

Every endpoint returns JSON with `Content-Type: application/json`:

```ts
{ ok: true,  data: T,                                    meta: Meta }
{ ok: false, error: { code, retryable, params? },        meta: Meta }
Meta = { requestId: string≤80, contractVersion: 'v1', source: string≤40, fetchedAt: ISO instant, expiresAt?: ISO instant }
```

All objects are `strictObject`, so **unknown keys are rejected**. Behaviour of `HttpApi`:
- **Timeout:** 30 s. It returns `PROVIDER_TIMEOUT` with `retryable: true`.
- **Non-JSON response:** returns `SCHEMA_INVALID`. This catches the SPA `index.html` falling through for `/api/*`.
- **Schema failure:** returns `SCHEMA_INVALID`.
- **Fetch failure:** returns `NETWORK_ERROR`.

Request bodies are validated on the client before sending (`INVALID_REQUEST` or `INVALID_DOCUMENT`). **The Worker must validate them again.**

### Error codes (`ERROR_CODES` in `api.ts`)

| Group | Codes |
|---|---|
| General | `INVALID_REQUEST`, `SCHEMA_INVALID`, `REVISION_CONFLICT`, `RATE_LIMITED`, `PROVIDER_TIMEOUT`, `BUDGET_EXHAUSTED` |
| Routing | `NO_ROUTE`, `UNSUPPORTED_COVERAGE` (outside supported area ≠ no route) |
| Transit | `NO_SERVICE`, `STALE_DATA`, `CATALOG_UNAVAILABLE`, `DEPARTURES_UNAVAILABLE` |
| AI | `AI_UNAVAILABLE` |
| Import | `VISION_UNAVAILABLE`, `IMPORT_AMBIGUOUS`, `INVALID_DOCUMENT`, `UNSUPPORTED_FILE_TYPE`, `IMPORT_INCOMPLETE`, `AMBIGUOUS_MATCH`, `DUPLICATE_CANDIDATE`, `INVALID_EVIDENCE` |
| Client-only (never sent by the server) | `NETWORK_ERROR`, `ABORTED`, `TRIP_UNAVAILABLE` |

The UI translates codes through `errors.<CODE>` in every locale pack. **Do not return provider messages or stack traces** in `params`.

## Endpoints

| Method | Path | Request schema | Response `data` schema |
|---|---|---|---|
| GET | `/api/v1/health` | — | `Health { contractVersion, capabilities: Record<string,'available'\|'degraded'\|'unavailable'\|'fixture'> }` |
| GET | `/api/v1/places/search` | `PlaceSearchQuery { q≤120, country?, bbox?, locale?, session? }` | `PlaceCandidate[] ≤20` |
| POST | `/api/v1/places/reverse` | `ReverseRequest { coordinates, locale? }` | `PlaceCandidate[] ≤20` |
| POST | `/api/v1/routes/compare` | `RouteRequest { origin, destination, timeMode: now\|departAt\|arriveBy, at, timezone, modes[1..4], maxWalkMeters? }` | `RouteComparison` (per-mode `RouteEstimate[]` plus per-mode `ModeError[]`) |
| POST | `/api/v1/routes/predict` | `PredictRequest { origin, destination, timestamps[1..6], profile: car\|walk\|bike, timezone }` | `TravelPrediction` |
| GET | `/api/v1/transit/catalog` | `CatalogQuery { serviceDate, bbox?, feedId?, lineId?, stopId?, view? }` | `TransitCatalog` (stops, patterns, confirmed transfers, provenance) |
| GET | `/api/v1/transit/departures` | `DeparturesQuery { feedId, stopId, serviceDate, after, routeId?, direction? }` | `DepartureBoard` |
| GET | `/api/v1/transit/trip` | `TripQuery { feedId, tripId, serviceDate }` | `TripDetail` |
| GET | `/api/v1/weather` | `WeatherQuery { coordinates, at, timezone }` | `WeatherResult` |
| POST | `/api/v1/import/interpret` | `ImportVisionRequest` (below) | `ImportVisionResult` |
| POST | `/api/v1/ai/command` | `AiCommandRequest` | `PlanProposal` |
| POST | `/api/v1/ai/plan` | `AiPlanRequest` | `PlanProposal` |
| POST | `/api/v1/ai/title` | `AiTitleRequest { text 1..500, locale }`: the first message of a locally saved conversation, sent once | `AiTitle { title 1..60 }`: a topic label only, never an answer or an action. Fixture mode uses the first words instead of a model. |

GET parameters are sent as a query string. Object and array values are JSON-encoded, for example `bbox=[...]`.

## Mobility semantics (`mobility.ts`)

### Time basis
`TimeBasis` is one of `live | estimated | scheduled | frequency | unavailable`. Every leg and departure carries one.
- **`frequency` rows must not carry a clock time.** The schema rejects them.
- The UI never computes a countdown for `frequency`, `stale` or another service day.

### Departures
`StopDeparture` is a union discriminated by `basis`:
- **Timed** (`live`, `estimated` or `scheduled`): carries `arrivalAt` and/or `departureAt`. At least one is required.
- **`frequency`:** carries `frequencySeconds {min,max}` and an optional `serviceWindow`. It has no instant.
- **`unavailable`:** carries `reasonCode`.

The countdown and the AM/PM clock are both derived from that **one** instant. The server never sends a separate "minutes" value.

### Places
`Place.storagePolicy` is one of `user | permitted | temporary`.
- **`temporary`:** for example Mapbox Search without permanent storage rights. The client strips coordinates before persisting it (`persistablePlace`).
- **`permitted`:** the provider allows storage.

### Coverage
`UNSUPPORTED_COVERAGE` (outside the installed graph or feed) must be distinct from `NO_ROUTE`.

### Catalog
`TransitCatalog.transfers` contains **only confirmed** interchanges. Never infer an interchange from proximity or from the PDF map.

### Provenance
`TransitProvenance` has `validFrom`, `validThrough`, `stale` and `attribution`. The UI shows "Timetable valid until …" and stale states from these fields.

## Import pipeline (`import.ts`)

`IMPORT_LIMITS` holds a conservative MVP policy, not provider limits; B verifies the real limits:

| Limit | Value |
|---|---|
| Original bytes per turn | 10 MiB |
| Pages per turn | 10 |
| Pages per request | **1** |
| Decoded image size | 4 MiB |
| Long image edge | 2400 px |
| Candidates per document | 200 |
| Evidence length | 160 characters |
| Vision MIME types | `image/png`, `image/jpeg`, `image/webp` |

The browser does the following:
1. Sniffs magic bytes.
2. Renders PDF pages with PDF.js.
3. Downscales the page to JPEG.
4. Asks for consent.
5. Sends **one page per request**:

```ts
ImportVisionRequest { consent: true, documentId, pages: [{ pageNumber, mimeType, base64 }] /*len 1*/, locale, timezone }
ImportVisionResult  { documentId, processedPageNumbers[], candidates: ExtractedCandidate[], warnings: Warning[] }
```

What is never sent:
- The raw PDF.
- OCR text.
- The original filename. The fixture registers the filename locally only, to pick a demo scenario.

ICS and CSV files are parsed locally (`shared/domain/importers.ts`) and never sent.

### `ExtractedCandidate`
Fields left blank by the model must be `null`, never guessed.

| Field | Values |
|---|---|
| `kind` | `event \| task \| changeNotice \| travel \| unknown` |
| Nullable date and time | `title`, `localDate`, `weekday` (1–7), `startLocal`, `endLocal`, `endDayOffset` (0\|1), `allDay`, `timezone`, `locationLabel`, `dueDate`, `dueLocal` |
| `recurrenceSuggestion` | `{ rule, startDate, endDate }` or null. A missing term range is flagged `MISSING_TERM_RANGE`, never invented. |
| `notice` | `{ operation: move\|cancel\|update\|unknown, originalLocalDate?, originalStartLocal? }` |
| `sourceRefs` | 1 to 10 items: `{ documentId, pageNumber, evidence≤160, region? }`. They must reference this document and processed pages (`validateCandidateRefs`, which B must run server-side too). |
| `ambiguityCodes` | `AMBIGUITY_CODES` |

### Embedded instructions
Text in a document is data. Instructions found inside a document produce the warning `EMBEDDED_INSTRUCTION_IGNORED` and **never** produce actions.

### Follow-up commands
After review, follow-up commands carry `AiCommandRequest.documentContext: ReviewedDocumentContext`, which contains:
- `documents[]` with `{ selectedPages, processedPages, complete }`.
- The reviewed `candidates`.
- `intent`, one of `add | reconcile | compare | cancel | planAround | replace | unspecified`.
- An optional explicit `replacementScope { from, through, targetIds }`.

**An incomplete document (`complete: false`) must not authorise removals or replacement.**

## AI endpoints (`api.ts`, `actions.ts`)

### Request
The request carries a **minimised snapshot**:
- `WorkspaceSnapshot { revision, events, series, tasks, allowedIds }`. It contains no notes and no precise coordinates.
- `command` or `goal`.
- `now`, `locale`, `timezone` and an optional `strategy`.
- `conversation`: up to 12 turns of ≤2000 characters each.

### Response
The response is a `PlanProposal`:

```ts
{ proposalId, baseRevision, source: 'ai'|'local'|'fixture', actions: Action[≤120], warnings, unallocated[],
  requiresConfirmation, explanation?≤1200 (plain text), clarification?{question, options?≤6},
  documentEvidence?[{actionIndex, candidateIds, rationaleCode}], documentSummary?{added,updated,moved,cancelled,unresolved} }
```

### `Action` types
- **Events:** `CREATE_EVENT`, `MOVE_EVENT`, `RESIZE_EVENT`, `UPDATE_EVENT`, `CANCEL_EVENT`, `REMOVE_EVENT`.
- **Tasks:** `CREATE_TASK`, `UPDATE_TASK`, `CANCEL_TASK`.
- **Status:** `MARK_COMPLETE`, `MARK_MISSED`.
- **Availability:** `BLOCK_TIME`, `UNBLOCK_TIME`.
- **Other:** `UPDATE_PREFERENCES`, `REPLAN`, `UNDO`.

`RESTORE` is internal only and is rejected if it arrives from the network.

### Client-side guarantees
The client enforces these even when the server is correct:
- **Proposal guard:** `shared/domain/guard.ts` checks:
  - The proposal parses strictly and has ≤120 actions. Otherwise it returns `SCHEMA_INVALID`.
  - `baseRevision` equals the current revision. A stale proposal gets `REVISION_CONFLICT`.
  - Event targets and task IDs exist in the workspace or are created earlier in the same proposal. Otherwise the row is dropped as `UNKNOWN_TARGET` or `UNKNOWN_TASK`.
  - `CANCEL_EVENT` or `REMOVE_EVENT` on a fixed event, a series, or with scope `all`/`following` is forced to `confirmed: false`, so the user must tick it. The only exception is a flexible, scheduler-owned task block.
  - `UNDO` and `UPDATE_PREFERENCES.autoApply` are `FORBIDDEN` from a proposal.
  - Session B should run the same guard server-side before returning a proposal.
- **`REPLAN` expansion:** `REPLAN` is expanded **on the client** by the deterministic scheduler, and the user previews the result. The model chooses intent; the solver places blocks.
- **Atomic apply:** apply is one atomic transaction (`shared/domain/transactions.ts`) with an undoable `ChangeSet`.
- **Auto-apply:** auto-apply is off by default.
- **Free text:** free text is never rendered as HTML.

## Versioning
`CONTRACT_VERSION = 'v1'`, and `Meta.contractVersion` must equal it. A breaking change needs `v2` paths plus a coordinated frontend change. Additive optional fields are allowed only if all three of these are updated in the same change: the schemas in `shared/contracts`, the fixtures, and this document.
