# Testing and evidence

## Latest results (2026-12-06, final build)

| Check | Result |
|---|---|
| `npm run typecheck` | 0 errors |
| `npm test` (Vitest) | **98 passed**: domain, contracts, i18n, the Worker (mocked providers), chat history |
| `npx playwright test` (fixture mode, 4 browser projects) | **27 passed**, 13 skipped (projects that don't apply) |
| Browser integration against **production** (8 steps: search → compare → route detail with weather and traffic → rail board → AI proposal → apply/undo → PDF → vision → review) | **5/5 runs passed**, 0 console errors, every API call 200 |
| Secret leak scan (responses, logs, `dist/`, source, docs) | 0 hits |
| Security edge cases (foreign origin, oversized bodies, malformed JSON, extra fields, MIME spoofing, prompt injection in documents) | 29/29 handled |
| Chat history (local Worker + real AI titles; desktop light and phone dark) | create, AI title, rename, delete, reload: all pass |

Detailed evidence for the live providers is in [BACKEND.md](BACKEND.md) under "Production verification". The sections below are the original fixture-mode report.

---

Run date: 2026-12-05.
- Environment: Linux, Node v24.23.0, Playwright 1.65.2 (Chromium), Vitest 5.1.2.
- Mode: `fixture`, with no network calls to providers.
- All numbers below are from actual runs in this session. Nothing is extrapolated.

## Commands and results

| Command | Result |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` (`npm run typecheck`) | **0 errors** |
| `npm test` (Vitest) | **42 passed / 42**, in 3 files: domain, contracts, i18n. Re-run on 2026-12-06 after the ICS deadline fix. |
| `npm run build` (`tsc -b && vite build`) | **Success**. Warning: `index-*.js` is 1,109.77 kB (349.20 kB gzip), which exceeds the 900 kB advisory limit. |
| `npm run build && npx playwright test` | **27 passed, 0 failed, 13 skipped** (2.8 min, 1 worker). Re-run on 2026-12-06 after adding the LMS-deadline test; the first run had 25 passed and 11 skipped. |

Playwright starts `vite preview` on the built `dist/`, so run `npm run build` first. Low-memory machines may need `NODE_OPTIONS=--max-old-space-size=1500`.

### Why 11 are skipped
The suite has 9 tests across 4 projects, which makes 36 slots. The skips are deliberate and declared in the spec with `test.skip(condition, reason)`:
- **Task drawer and event editor:** light projects only (2 skips).
- **PDF attachment:** skipped on desktop-dark only (1 skip).
- **ICS local import:** desktop-light only (3 skips).
- **Settings persistence:** desktop-light and mobile-light only (2 skips).
- **Chinese 12-hour clock:** desktop-light only (3 skips).

## Live deployment check (2026-12-05)
- **URL:** https://mynext.afiffebriandy-e59.workers.dev. Cloudflare Workers static assets, version `3bf7b3bb-3bbe-44fb-b7d1-56c38c596c1b`.
- **curl:** `/`, `/plan`, `/explore`, `/locales/manifest.json`, `/locales/zh-Hans/common.json` and `/favicon.png` all return 200 with the correct content types. The first requests returned 404 for about a minute while the new `workers.dev` subdomain propagated.
- **Full E2E suite against the live URL** (`E2E_BASE_URL=<url> npx playwright test`):
  - First run: **23 passed, 2 failed, 11 skipped.** Both failures were "PDF attachment" (desktop-light and mobile-light). The page thumbnails did not appear within the 8 s expect timeout, because the 1.3 MB PDF.js worker loaded slowly from a cold edge cache.
  - Re-running that test passed **3/3**. The thumbnail assertion now allows 20 s. No functional difference from the local build was found.

## Session B: Worker backend (2026-12-06, local)

- `tests/worker/worker.test.ts`: **46 tests**, offline, with mocked Mapbox / OTP 2.10 / Open-Meteo / W&B responses. They cover the envelope, validation, origin, body limits, rate limits, error mapping, rail frequency rules, vision mapping and the AI guard. The full Vitest run is **88 passed**.
- Live checks through `wrangler dev --local`, plus 5 consecutive browser runs of the HTTP-mode frontend against the local Worker: **5/5 runs passed 8/8 steps**, with no console errors and no secrets in traffic. Details and the OTP network caveat are in [BACKEND.md](BACKEND.md#evidence-sanitized).

## Browser projects
All four projects use timezone `Asia/Kuala_Lumpur` and a fixed clock of **Mon 7 Dec 2026, 9:40 AM**. The suite fails if anything is written to the browser console with error level.

| Project | Viewport | Theme |
|---|---|---|
| desktop-light | 1366×768 | light |
| desktop-dark | 1366×768 | dark |
| mobile-light | 393×870, touch, DPR 2.625 | light |
| mobile-dark | 393×870, touch, DPR 2.625 | dark |

## What the E2E suite asserts
1. **Next:** blank state, then example data loads and the "Next up" region appears.
2. **Plan:** FullCalendar renders events with AM/PM slot labels. Plan time, then Preview plan, shows a proposal. Apply shows the "Plan applied" toast, and Undo shows "Undone".
3. **Plan editors:** the task drawer dialog opens. In the new event dialog the user fills the title. The place autocomplete must stay **inside the viewport** (regression test). Saving shows "Event added".
4. **Explore:**
   - From and To autocomplete, then compare routes.
   - The transit card opens the detail with the frequency note.
   - "Departures at KL Sentral" shows "Every N–M min".
   - The bus stop board shows "8 min", "9:48 AM" and "Estimated".
5. **Assistant proposal:** the drawer is a dialog named "Tapir" with a "Demo assistant" label. "Plan my week", then Apply, shows "Changes applied", and Undo shows "Undone".
6. **Assistant PDF import:**
   - A 2-page PDF shows page thumbnails.
   - A renamed non-PDF is rejected.
   - The consent dialog ("Nothing leaves this device" in fixture mode) leads to candidate review with a "Demo extraction" label.
7. **Assistant ICS import:** the file is parsed locally with no consent dialog, then 1 change is imported.
8. **Settings:** Dark plus Bahasa Melayu survive a reload.
9. **Chinese:** the zh-Hans UI shows 上午/下午 times.

## Unit and contract coverage (Vitest)
- **Time:** 12-hour formatting, DST wall-time conversion, date arithmetic.
- **Recurrence:** weekly multi-day with exclusions and overrides, monthly on the 31st, this-and-following split, scope required.
- **Transactions:** atomic rejection, undo with exceptions, stale proposal rejected, cancel needs confirmation.
- **Scheduler:** no overlap with fixed events or the past, unallocated work visible, deterministic strategies.
- **Departures:**
  - Countdown and clock come from one instant.
  - Frequency rows never get a clock.
  - Stale rows never count down.
  - No countdown across service days.
- **Import:**
  - A term range is required.
  - Importing twice is a no-op.
  - Ambiguous notices are not actioned.
  - Missing rows never remove events.
  - ICS and CSV parsing.
- **Contracts:**
  - Catalog: partial, with no invented transfers.
  - Route compare and arrive-by.
  - Typed coverage error.
  - Extraction refs point at processed pages.
  - Injected instruction is ignored.
  - Request schema: consent, 1 page, base64.
  - Malformed output gives `SCHEMA_INVALID`.
  - Plan proposal is valid and appliable.
  - Guard: destructive changes need confirmation; stale or unknown targets are rejected.
  - Offline gives a typed error.
  - Every error code has a message.
- **i18n:**
  - Manifest.
  - 12-hour formatting in all locales.
  - Key and interpolation parity.
  - Every `t()` key exists.
  - Dynamic key families.
  - No legacy brand text.

## Visual inspection
Screenshots in `docs/screenshots/<project>/` were opened and reviewed after the final run. Defects found and fixed during this session:
- The assistant drawer covered the whole viewport with white. The cause was a `className` on `Drawer.Content` landing on the full-screen inner element.
- Dropdowns inside full-screen mobile sheets were mispositioned (shifted half a field right) or hidden behind the sheet. The fix is a theme-level `bottom-start` placement and `zIndex: 3500`, plus a regression test.
- A `useMediaQuery` first-render flash opened sheets at desktop size on phones. The fix is a synchronous `usePhone()` hook.
- Toasts covered the mobile tab bar and the assistant composer. Toasts now appear at the top on phones.
- Filled primary buttons in dark mode had white text on a light accent. They now use `--mn-accent-ink`.
- Demo-map station labels overlapped in central KL, and were unreadable (~6 px) on phones. The fix adds pan and zoom, collision-avoiding labels, and screen-constant label size.
- **Found by a user (2026-12-06):** importing a real Moodle (PutraBLAST) calendar export rejected every deadline with "Ends before it starts". Moodle writes deadlines and quiz open/close markers as `DTEND = DTSTART`. These zero-length events are now imported as **tasks due at that time**, with the label "Deadline — added as a task". The review UI shows a due date and time for task rows. Re-importing the same file is a no-op, because the duplicate check now compares `dueAt`. Evidence shows the course code and title instead of the UID. Covered by a unit test and by the E2E test `lms-deadlines.ics`. The user's real export (20 events) was checked locally: all 20 became "new" with correct MYT times. The file is git-ignored and was not committed.
- A 0 m walking leg was shown when the origin is the station. Such legs are now dropped.
- Choosing an autocomplete place did not attach its coordinates, so no route was computed. Fixed.

## Not tested
- **Real providers:** OTP, Mapbox, weather and W&B/DeepSeek vision and text. These are Session B.
- **Mapbox GL rendering path:** no token was used.
- **Engines and browsers:** Firefox, WebKit, and real phones.
- **Accessibility:** no axe audit and no screen-reader pass.
- **Deployment:** Cloudflare Workers and HTTPS. This is Session C.
- **Performance:** no Lighthouse run.
