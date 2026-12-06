# Backend handoff: Session B (Worker provider gateway)

Status on 2026-12-06: **deployed** to the `mynext` Worker (https://mynext.lagisantai.my.id) on the owner's request. Secrets `WANDB_API_KEY`, `MAPBOX_SERVER_TOKEN` and `OTP_GRAPHQL_URL` were uploaded with `wrangler secret put`. It was tested locally (`wrangler dev --local`) and then again in production; see "Production verification".
Deploying and running `wrangler secret put` need the owner's explicit go-ahead.

All evidence below is sanitized. No key, token or private URL appears in this file, the code, the fixtures or the logs.

## What runs where

One Cloudflare Worker (`wrangler.jsonc`, `main: worker/index.ts`) serves both parts:

- **The SPA:** static assets from `dist/`.
- **The Hono API:** under `/api/v1`. Only `/api/*` runs the Worker first (`assets.run_worker_first`); every other path is served as a static asset with no Worker invocation.

```
worker/
  index.ts            Hono app: middleware, validation, envelope, all 12 endpoints
  env.ts              bindings and server config (fixed upstream hosts)
  lib/errors.ts       ApiFailure → contract error envelope
  lib/http.ts         upstream fetch: timeout, no redirects, 429/Retry-After, concurrency gate, limiters, daily budget
  lib/cache.ts        edge cache for public, non-personal data only (weather, OTP bus boards)
  lib/geo.ts          polyline decoder, line cap, haversine, id sanitising
  providers/mapbox.ts Search Box forward/reverse, Directions walk/bike/car, predictions
  providers/otp.ts    OTP 2.10 GraphQL: fixed plan / departures / trip queries
  providers/rail.ts   rapid-rail-kl from the offline GTFS artifact (catalog, frequency departures)
  providers/weather.ts Open-Meteo hourly
  providers/wandb.ts  W&B Inference chat (JSON mode, fixed model)
  ai/vision.ts        one page image → strict ExtractedCandidate[]
  ai/command.ts       command/plan → guarded PlanProposal
  data/rail-kl.json   built by scripts/gtfs/build-rail-catalog.mjs (50 KiB)
scripts/gtfs/build-rail-catalog.mjs   offline GTFS → artifact (never parses a ZIP per request)
tests/worker/worker.test.ts           46 offline tests (mocked upstreams)
```

## Endpoints

| Endpoint | Provider | Notes |
|---|---|---|
| `GET /health` | none | Reports which capabilities have their config. Never shows secrets. |
| `GET /places/search` | Mapbox Search Box `/forward` | Biased to the Klang Valley, `country=my`, language from locale. `storagePolicy:'temporary'`. Near-duplicates removed. |
| `POST /places/reverse` | Mapbox Search Box `/reverse` | `types=poi,address,street,…` (a bare postcode is not a label). |
| `POST /routes/compare` | OTP `plan` + Mapbox Directions | Runs modes in parallel. Errors are reported per mode; see "Route rules". |
| `POST /routes/predict` | Mapbox `driving-traffic` + `depart_at` | Car only. A past slot or a slot that fails becomes `null`. Walk and bike get `basis:'none'` with no upstream call. |
| `GET /transit/catalog` | GTFS artifact | 187 stops, 16 ordered patterns with line colours, `transfers: []`. Includes provenance and validity dates. |
| `GET /transit/departures` | Rail: artifact. Bus: OTP `stoptimesForPatterns` | Rail rows are **frequency windows only**, and this includes OTP's rail feed id `prasarana-rapid-rail-kl`. Bus rows are `scheduled`. If OTP returns no stoptimes, the response is `DEPARTURES_UNAVAILABLE` rather than an empty board; see below. |
| `GET /transit/trip` | OTP `trip.stoptimesForDate` | |
| `GET /weather` | Open-Meteo hourly | Nearest hour. WMO code → `conditionCode`. Beyond about 15 days → `outsideHorizon`. |
| `POST /import/interpret` | W&B vision (DeepSeek V4.1 Flash) | One page. Magic bytes must match the declared MIME type. Strict schema plus `validateCandidateRefs`. |
| `POST /ai/command` | W&B chat | Handles, local time → server conversion → `guardProposal`. |
| `POST /ai/plan` | W&B chat | Same pipeline, phrased as a planning goal. |
| `POST /ai/title` | W&B chat (≤120 tokens) | A 2–6 word topic title for a locally saved chat. It is called once, with the first message only, and shares the AI rate limit and daily budget. Its output is cleaned (no quotes or trailing punctuation, ≤60 chars), and the message is the fallback. The server stores nothing. |

## Rules the code enforces (PRD mapping)

**Validation and security (§12)**
- Every query and body is validated with the frozen `v1` Zod schemas. Every response is validated again before it is sent, so a mapping bug becomes `SCHEMA_INVALID`, never a malformed "ok".
- Methods are GET/POST only. Body limits:

  | Endpoints | Limit |
  |---|---|
  | Default | 64 KiB |
  | AI | 1 MiB |
  | Vision | 6 MiB |

  JSON content type only.
- Browser `Origin` must be same-origin or listed in `ALLOWED_ORIGIN`; anything else gets 403. No CORS headers are sent.
- No URL ever comes from the client: upstream hosts are fixed server config, so there is no SSRF. `redirect:'manual'` and any 3xx is refused.
- Provider error bodies, URLs and tokens never reach the client. Logs record the request ID, path, status and duration only. The upstream error log redacts `access_token`.
- Rate limits are per isolate: 120 requests/min per IP, and 20/min per IP for AI and vision. There is a daily AI and vision budget (`AI_MAX_REQUESTS_PER_DAY`, `AI_MAX_VISION_PAGES_PER_DAY`). Workers isolates are not global, so these are **best effort**. For a hard account-wide quota, add a Durable Object or a Cloudflare rate-limiting rule.
- `/api/*` responses send `Cache-Control: no-store`, except the public catalog. They also send `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.

**Routes (§9.1, §9.4)**
- OTP is called with three fixed GraphQL templates (`plan`, `stop.stoptimesForPatterns`, `trip.stoptimesForDate`). There is no passthrough, and field names were checked against the official OTP **v2.10.0** `schema.graphqls`.
- GraphQL `errors` on HTTP 200 count as a failure: the result is `CATALOG_UNAVAILABLE`, never an empty "no route".
- OTP calls are limited to 40/min per isolate with at most 3 concurrent. That is below the server's 60/min per IP. An upstream 429 becomes `RATE_LIMITED` with `retryAfterSeconds`.
- `routingErrors` mapping: `OUTSIDE_BOUNDS`, `LOCATION_NOT_FOUND` and `NO_STOPS_IN_RANGE` become `UNSUPPORTED_COVERAGE`. `NO_TRANSIT_CONNECTION*` and `WALKING_BETTER_THAN_TRANSIT` become `NO_ROUTE`. `OUTSIDE_SERVICE_PERIOD` becomes `NO_SERVICE`. Coverage errors stay distinct from no-route errors.
- Itineraries without a transit leg are not offered as transit.
- Rail legs that match rapid-rail-kl get `timeBasis:'frequency'` and the `FREQUENCY_BASED_TIMES` warning. An explicit `wait` leg is inserted before them. Bus legs stay `scheduled`.
- Endpoints are labelled with the literals `'origin'` and `'destination'`.
- Mapbox walk/bike/car use `geometries=geojson&overview=full`.
- Car departing now uses `driving-traffic` with `trafficBasis:'unknown'` (a live/typical mix).
- Car at a future time:
  - Depart-at uses `driving-traffic` with `depart_at`.
  - Arrive-by uses `driving` with `arrive_by` (the only profile that has it).
  - Both get `trafficBasis:'historical'` and the `HISTORICAL_TRAFFIC_ESTIMATE` warning.
- Mapbox time format must be `YYYY-MM-DDThh:mm:ssZ`. Live-tested: `hh:mmZ` is rejected with `InvalidInput`.
- Mapbox `NoRoute` → `NO_ROUTE`. `NoSegment` → `UNSUPPORTED_COVERAGE`. A walk over 30 km or a ride over 100 km is refused locally, with no upstream call.

**Rail GTFS (§9.2, §9.3)**
- Source: data.gov.my GTFS Static `prasarana?category=rapid-rail-kl`.
- The artifact is preprocessed offline and keeps:
  - feed version (`sha256` of the ZIP)
  - generation time
  - `validFrom 2019-01-01` / `validThrough 2026-12-31`
  - attribution: "Prasarana Malaysia · GTFS Static via data.gov.my"
- `frequencies.txt` has no `exact_times` column, so **every trip is frequency-based**. Departures are headway windows, offset to the stop by its running time, with no `departureAt` and no countdown.
- The feed has no `transfers.txt`, so `transfers: []` and the catalog warns `NO_PUBLISHED_TRANSFERS`. No interchange is inferred.
- After 2026-12-31: the catalog is marked `stale` and departures return `STALE_DATA`. **The bundled calendar ends on 2026-12-31. Rebuild the artifact when Prasarana publishes the next feed:** `node scripts/gtfs/build-rail-catalog.mjs`.

**Vision import (§7.1)**
- One page per request, PNG/JPEG/WebP only, at most 4 MiB decoded. The declared MIME type must match the magic bytes. PDFs are rasterised in the browser (pdf.js) before upload. No OCR.
- The model returns a small row format. The server owns:
  - candidate IDs (`<doc>.p<page>.r<n>`)
  - `sourceRefs`
  - evidence, trimmed to 160 characters
  - the ambiguity-code whitelist
  - the server-side facts `MISSING_DATE`, `MISSING_TIME`, `MISSING_END_TIME`, `MISSING_TERM_RANGE` and `UNCLEAR_TEXT`
  - weekly `recurrenceSuggestion`
  - `endDayOffset` for rows that cross midnight
- Instructions inside a document become an `unknown` row plus the `EMBEDDED_INSTRUCTION_IGNORED` warning. They are never followed.
- **Exactly one model call per request.** The browser client does the single bounded retry for retryable codes, so a page costs at most 2 calls.
- `finish_reason:'length'` or non-JSON output → `VISION_UNAVAILABLE` (retryable). It is never patched into a partial answer.

**Assistant (§7.6, §8.3)**
- The model sees handles (`E1`, `T1`), never real IDs. It returns local dates and times; the server converts them with `zonedToInstant` in the user's timezone, generates the IDs, validates with `PlanProposal`, then runs **the same `guardProposal`** the client runs.
- Destructive actions are always `confirmed:false`. Unknown handles are dropped and counted in the `TRUNCATED` warning. The model cannot enable `autoApply` or emit `UNDO`, because no such op exists.
- The model never produces transit departure times. If asked, it says routes are in Explore.
- `CONFLICT` and `FIXED_IN_BLOCK` warnings are computed from the snapshot.
- Document turns use the deterministic `reconcile()` from `shared/domain`. The model only picks the intent (when the UI left it `unspecified`), whether planning is wanted, and the wording.
- Cancellations come only from explicit change-notice rows, never from rows missing in a document.
- `replace` or `cancel` with an incomplete document removes nothing and adds `IMPORT_INCOMPLETE`. `replacementScope` is honoured when it is sent.
- The reply text uses the user's language and 12-hour AM/PM times, and says "I can…" rather than "I've…", because nothing is applied before review.

## Frontend changes made during integration

- **The live Mapbox map was blank.** `mapbox-gl.css` sets `.mapboxgl-map{position:relative}`, which overrode the absolute layout, so the container was 0 px tall. Fixed with an outer layout box plus an inner map node.
- `MapboxMap.tsx` now draws per-leg route lines (line colour for transit, dashed for walking), origin and destination dots, and the real rail stations from the catalog. Tapping a station opens the same departure panel as the demo map. Colours come from the `--mn-*` tokens, so both themes work. New i18n keys `explore.liveMapAria` and `explore.stationHint` exist in all four locales.

## Configuration

`wrangler.jsonc` `vars` (not secret):
- `WANDB_BASE_URL`, `WANDB_MODEL`
- `OPEN_METEO_BASE_URL`
- `APP_TIMEZONE`, `ALLOWED_ORIGIN`
- `AI_MAX_REQUESTS_PER_DAY`, `AI_MAX_VISION_PAGES_PER_DAY`, `PROVIDER_TIMEOUT_MS`

Secrets for production, set **only with the owner's approval**:
```bash
npx wrangler secret put WANDB_API_KEY
npx wrangler secret put MAPBOX_SERVER_TOKEN      # sk.* — server only
npx wrangler secret put OTP_GRAPHQL_URL          # kept out of the public repo; without it transit reports CATALOG_UNAVAILABLE
# optional: OTP_AUTH_TOKEN, OPEN_METEO_API_KEY, WANDB_PROJECT
```
Locally, `wrangler dev` reads the git-ignored `.env`.

**Deploy with the live API:** the frontend must be built in HTTP mode, otherwise it keeps using fixtures.
```bash
npm run deploy:live      # VITE_API_MODE=http vite build + wrangler deploy
```
`VITE_MAPBOX_PUBLIC_TOKEN` (pk.*, URL-restricted) is the only browser-visible key.

## Evidence (sanitized)

### Live provider checks via the local Worker (2026-12-06)

| Check | Result |
|---|---|
| Search "KL Sentral" / "Suria KLCC" / "Mid Valley" | Real POIs with coordinates. Server time 30–600 ms. |
| Compare KL Sentral → Suria KLCC, now | Walk 85 min (435-point geometry), bike 34 min, car 14 min |
| Car arrive-by tomorrow 9:00 AM MYT, KL Sentral → UPM area | Depart 8:33 AM, 26 min, historical warning |
| Predict car | Past slot `null`; night ≈ 25 min; midday ≈ 31 min |
| Weather | 29.6 °C, 100 % rain, `rain`; 45 days ahead → `outsideHorizon` |
| Catalog / KL Sentral (KJ15) departures | 187 stops / 16 patterns. "Every 7 min" then "Every 4 min" windows, no clock |
| Vision: 9-class grid (JPEG) | 7/9 exact. Two merged 2-hour cells read as 1 hour; the user reviews candidates before import. |
| Vision: deadlines page with an injected instruction | Task 18 Dec 11:59 PM; exam 12 Jan 2027 9:00–10:30 AM; injection flagged and ignored |
| Vision: MIME mismatch / PDF bytes as PNG | `INVALID_DOCUMENT` / `UNSUPPORTED_FILE_TYPE` |
| AI, 9 commands (en/id/zh) | Move, create (with conflict), complete, cancel (needs confirmation), replan (`urgency`/`recovery`), block time, clarification, no invented transit times, injection refused |
| AI document turns | Duplicate row skipped; incomplete "replace" removes nothing; stale revision → 409 |

### Security checks (29 cases)

- Foreign origin → 403. Bad method → 405. Unknown path or GraphQL passthrough attempt → 404.
- Oversize body → 413. Wrong content type → 415. Malformed JSON, extra field or out-of-range coordinates → 400.
- No consent, two pages, or MIME mismatch → `INVALID_DOCUMENT`.
- **Key-leak scan:** the literal secret values were searched in every API response, the Worker log, `dist/`, `src/`, `worker/`, `docs/` and `wrangler.jsonc`. **0 hits.**

### Frontend ↔ backend integration (browser, HTTP mode, 5 consecutive runs)

Each run covers:
1. Load the app.
2. Check that no demo labels appear.
3. Run a real Mapbox search.
4. Compare routes.
5. Open the route detail, with weather and travel-time samples.
6. Check the live map: route drawn; tapping a rail station shows frequency departures.
7. AI proposal → apply → undo.
8. PDF → consent → live vision → candidate review.

**5/5 runs passed 8/8 steps, with 0 console errors and 0 secrets in any request or response.** Light and dark live-map screenshots were checked by eye.

### Production verification (after deploy, 2026-12-06)

The development network does TLS interception on the OTP host only (a corporate firewall CA, so `UnknownIssuer`), and TLS verification was **not** disabled. OTP was therefore verified for the first time from the deployed Worker, which reaches OTP from Cloudflare.

- **OTP planning works live.**
  - KL Sentral → Suria KLCC returned walk → wait → rail (KJ, frequency-based) → walk, about 46–49 min.
  - Mentari → Bangsar returned BRT/bus legs.
  - These sit alongside live walk (85 min), bike (35 min) and car (16 min) routes.
- **Feed ids:**
  - OTP loads the feeds as `prasarana-rapid-rail-kl` and `prasarana-rapid-bus-kl`. Rail legs therefore carry the `prasarana-rapid-rail-kl` feed id.
  - Rail stops under that id are now answered from the bundled frequency board, and the requested feed id is echoed back. For example, KJ21 Asia Jaya gives 4 rows in both directions.
- **Known gap: OTP stop departures.**
  - The production OTP returned **no stoptimes** at every stop tried, for any date (today, tomorrow and Tuesday). That includes BRT Mentari, where its own planner boards a bus a few minutes later.
  - A whole-day `stoptimesForServiceDate` was tried as a fallback. It was empty too and timed out once (20 s), so it was rolled back.
  - Because an empty list is not evidence of "no service", bus stop boards now return `DEPARTURES_UNAVAILABLE` (retryable). The UI shows "Departures are not available for this stop." instead of an empty board.
  - The cause is on the OTP server side and is not diagnosable from this network. The OTP VPS is out of scope (AGENTS.md).
- **Browser integration against production:** the 8-step script was run 5 times on https://mynext.lagisantai.my.id. All 5 runs passed 8/8 steps, with 0 console errors and 0 secrets in any request or response. Every API call returned 200.
- `dist` (built in HTTP mode) was leak-scanned before each deploy: 0 hits.
- A foreign `Origin` gets 403.

### Test commands

```bash
NODE_OPTIONS=--max-old-space-size=1500 npm run typecheck && npm test && npm run build && npx playwright test
# typecheck: 0 errors; vitest: 90 passed; playwright (fixture mode): 27 passed, 13 skipped
```
