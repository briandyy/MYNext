# AGENTS.md: rules for coding agents working on MYNext

Read these before changing anything. The authoritative product spec is the local PRD (`MYNext-PRD-v5.3.md`, git-ignored). If it is missing, ask the owner for it rather than guessing.

## Session boundaries
- **Session A (frontend on fixtures):** done. See `docs/IMPLEMENTATION_STATUS.md`.
- **Session B (Worker provider gateway):** implemented on the owner's request (2026-12-06), tested locally, **not deployed**. See `docs/BACKEND_HANDOFF.md`. Do not deploy or upload secrets without the owner's explicit go-ahead.
- Before implementing B or C:
  1. Read `docs/FRONTEND_HANDOFF.md` and `docs/API_CONTRACT.md`.
  2. Run the test commands.
  3. Confirm the contract against `shared/contracts/*.ts`.
- Contracts are frozen at `v1`. A change must update the schemas, the fixtures, `docs/API_CONTRACT.md` and the tests in the same commit.

## Never
- Never push to GitHub, deploy to Cloudflare, buy services or create accounts without explicit owner permission.
- Never touch the production OTP VPS, rebuild OTP, create custom GTFS feeds, scrape operators, or add a new transit provider.
- Never put secrets in the client, the repository, fixtures, screenshots or logs. Only `VITE_MAPBOX_PUBLIC_TOKEN`, URL-restricted, may be browser-visible.
- Never present fixture or demo output as a real AI or provider response. The "Demo assistant", "Demo extraction", "Demo data" and "Demo map" labels must stay wherever fixture data is shown.
- Never let a model write the workspace directly. Everything goes through guard, preview, atomic transaction and undo.
- Never infer cancellations or removals from rows missing in a document.
- Never show an exact clock for frequency-only service, or a countdown for stale data or another service day.
- Never add OCR, Tailwind, shadcn/ui, another UI framework, paid or premium components (for example FullCalendar Premium), or unnecessary dependencies.
- Never reintroduce the legacy "JadualKu" branding. `tests/i18n.test.ts` checks for it.
- Never commit the git-ignored reference files: handbook, network map PDF, PRD, and mascot source photos.
- Never claim progress or test results you did not observe. Report failures with their output.

## Always
- **User-facing text:** every string goes through i18next. Add keys to `scripts/i18n/en.py`, `ms.py`, `id.py` and `zh.py`, then run `python3 scripts/i18n/<file>.py` for each. Times are always 12-hour AM/PM, including in Chinese.
- **Styling:**
  - Use CSS Modules (camelCase class names) and `--mn-*` tokens from `src/styles/tokens.css`. Do not hardcode colours.
  - Keep both themes working.
  - Mantine dropdowns already default to `zIndex: 3500` and `bottom-start` via the theme. Do not lower them.
- **Phone layout:** use `usePhone()` from `src/app/useBreakpoint.ts`, not a bare `useMediaQuery(...)`.
- **Data access:** UI code reaches data only through `api()` (`ApiClient`). Persist places with `persistablePlace()`.
- **Before handing off,** run:
  ```bash
  npm run typecheck && npm test && npm run build && npx playwright test
  ```
  Then open the screenshots in `docs/screenshots/` and look at them. Typecheck and build alone are not evidence of visual quality.
- **Low-memory hosts:** prefix the commands with `NODE_OPTIONS=--max-old-space-size=1500`. Playwright already uses 1 worker.

## Where things are
See the architecture section of `docs/FRONTEND_HANDOFF.md`.
