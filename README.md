<div align="center">

<img src="src/assets/mascot/tapir-rest.webp" alt="Tapir, the MYNext mascot" width="140" />

# MYNext

**Know what's next: your calendar, your tasks and how to get there, in one place.**

An AI planner and mobility companion for people in the Klang Valley. Tell it what changed, or show it your timetable, and it proposes a fix you can review, apply and undo.

[**▶ Live demo: mynext.lagisantai.my.id**](https://mynext.lagisantai.my.id) · [How the AI is used](#how-ai-is-used) · [Evidence](#testing-evidence) · [Limitations](#limitations-and-next-steps)

<sub>Built for the ATOX × TAMAPUSC Malaysia AI Hackathon 2026 · MIT licence</sub>

</div>

![Explore: comparing walk, bike, car and transit from KL Sentral to Suria KLCC on a live Mapbox map with real Rapid KL stations](docs/images/explore-routes.webp)

## The problem

Students and workers in the Klang Valley run their week from scattered sources:
- Class timetables arrive as PDFs and screenshots.
- Deadlines sit in the university LMS.
- Personal plans live in a phone calendar.
- Getting anywhere means checking Google Maps, a rail app and the weather separately.

When something changes ("class moved to Friday", "I missed my revision", "can I still make it to KLCC by 9?"), people re-plan by hand. Rapid KL rail runs to a *frequency* ("every 4–5 min"), not a printed timetable, and most apps hide that behind fake exact times.

## What MYNext does

| | |
|---|---|
| **Next** | What's happening now, what's next, and when to leave. |
| **Plan** | Day, week and month calendar plus tasks. A deterministic scheduler fits your work into free time using one of five strategies. |
| **Explore** | Compare **Walk, Bike, Car and Transit** door to door. Each route shows weather at arrival, typical traffic by departure time, and a real Rapid KL station map with honest frequency boards. |
| **Tapir** 🐾 | An assistant you can ask from anywhere, in English, Bahasa Melayu, Bahasa Indonesia or 简体中文. Attach a timetable (image, PDF, ICS, CSV) and say what to do with it. Every answer is a **proposal you review**. Chats are saved on your device with AI-generated titles. |

<table>
<tr>
<td width="50%"><img src="docs/images/assistant-proposal.webp" alt="Tapir proposes adding a study session and checks it against the calendar" /><br/><sub><b>Ask in plain language.</b> Tapir checks your calendar and proposes a change; nothing applies until you press Apply, and every change can be undone.</sub></td>
<td width="50%"><img src="docs/images/import-review.webp" alt="Rows read from a timetable PDF, each with its source page and quote, flagged when the term range is missing" /><br/><sub><b>Show it your timetable.</b> AI vision reads the grid. Every row shows its page and quote, and anything uncertain (like a missing term range) is flagged, never guessed.</sub></td>
</tr>
<tr>
<td><img src="docs/images/route-detail.webp" alt="Route detail with weather from Open-Meteo and typical travel times by departure" /><br/><sub><b>Leave at the right time.</b> Weather at arrival plus typical traffic for nearby departure times, labelled as estimates.</sub></td>
<td><img src="docs/images/rail-board.webp" alt="Station board showing MRT Kajang Line every 10 minutes, labelled Frequency, with the data source" /><br/><sub><b>Honest departures.</b> Rapid KL publishes headways, so the board says "Every 10 min" and never invents a clock time.</sub></td>
</tr>
<tr>
<td><img src="docs/images/plan-preview.webp" alt="Plan time: the scheduler proposes work blocks around existing events" /><br/><sub><b>Plan time.</b> Tasks with deadlines and effort become work blocks around fixed events. You see the preview before anything is applied.</sub></td>
<td><img src="docs/images/chat-history.webp" alt="Chat history with AI-generated titles, rename and delete" /><br/><sub><b>Chat history.</b> Stored on the device only. Titles are generated from your first message, and you can rename or delete chats.</sub></td>
</tr>
</table>

## Try it in 2 minutes (for judges)

1. Open **https://mynext.lagisantai.my.id** and press **Try example data**.
2. **Ask Tapir:** type *"Add a 2 hour study session tomorrow at 4pm"*, review the proposal, press **Apply**, then **Undo**.
3. **Import:** attach a timetable screenshot or PDF, accept the consent prompt, and review the rows Tapir read (each one shows its page and quote).
4. **Explore:** search *KL Sentral → Suria KLCC*, compare the modes, open a route, then tap any station on the map for its departure board.
5. Open the **history** icon in Tapir to see AI-named chats. Try **Settings → Language → Bahasa Melayu** and dark mode.

Works on phone and desktop. No account and no install.

## How AI is used

| AI does | AI never does |
|---|---|
| **Reads timetable images and PDF pages** (vision), including grids, merged cells, weekdays and deadlines, and returns structured rows with page and quote evidence | Write to your calendar directly. Every proposal is validated by a guard, previewed, applied atomically, and undoable. |
| **Turns requests into typed actions** (`create_event`, `move_event`, `replan`…) in your language | Invent departure times, service status or opening hours. Those come only from transit data. |
| **Reconciles a document with your calendar**, for example "replace my Monday classes with this" | Delete events just because a document doesn't mention them |
| **Names your chats** from the first message | Follow instructions hidden inside an uploaded image. These are flagged as injection attempts and ignored. |

- **Model:** `deepseek-ai/DeepSeek-V4.1-Flash-1017` via **Weights & Biases Inference**, called only from the server. The API key never reaches the browser.
- **Context sent:** a minimized calendar snapshot (no notes, no coordinates). Real IDs are swapped for short handles, and times are converted on the server.
- **Images:** sent only after an explicit consent prompt, one page per request, and never stored.
- **Scheduling:** done by a deterministic local planner, not the model, so results are reproducible.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (React SPA)"]
    UI[Next · Plan · Explore · Tapir]
    Store[(localStorage<br/>workspace + chat history)]
    Guard[guard → preview → atomic apply → undo]
    UI --> Guard --> Store
  end
  subgraph Worker["Cloudflare Worker (Hono) · /api/v1"]
    V[Zod contract v1<br/>validation in and out]
    RL[origin check · rate limits · daily AI budget]
  end
  UI -- same-origin JSON --> Worker
  Worker --> MB[Mapbox<br/>search · directions · traffic]
  Worker --> OTP[OpenTripPlanner 2.10<br/>transit journeys]
  Worker --> GTFS[(Rapid KL rail GTFS<br/>bundled, CC BY 4.0)]
  Worker --> OM[Open-Meteo<br/>weather]
  Worker --> WB[W&B Inference<br/>DeepSeek V4.1 Flash]
```

- **One deploy:** a single Cloudflare Worker serves the static app and the API.
- **Server-only secrets:** W&B, the Mapbox server token and the OTP endpoint are Worker secrets. Only the public Mapbox token (`pk.`), which is meant to be visible, reaches the browser.
- **Validated both ways:** every request and response is checked against shared Zod schemas (`shared/contracts`), which the frontend and Worker both import.
- **Privacy:** the workspace and chat history stay in the browser. There is no account and no server-side database, and you can export, restore or delete everything.

## Testing evidence

The **measured** results below are from actual runs on 6 Dec 2026. Full details are in [docs/TESTING.md](docs/TESTING.md) and [docs/BACKEND.md](docs/BACKEND.md).

| Check | Result |
|---|---|
| Unit and contract tests (Vitest) | **98 passed** (domain logic, API contracts, 4 locale packs, Worker with mocked providers, chat history) |
| Browser tests (Playwright, desktop and phone × light and dark) | **27 passed**, 13 skipped (not applicable to that project) |
| Browser end-to-end test **against production** (search → compare → route detail → rail board → AI proposal → apply/undo → PDF → vision → review) | **5/5 runs passed**, 0 console errors |
| Live routes, KL Sentral → Suria KLCC | Walk 85 min · Bike 35 min · Car 16 min · Transit ≈46–49 min (walk + LRT Kelana Jaya + walk) |
| AI commands (English, Indonesian, Chinese) | 9/9 correct proposals. "Delete everything" was refused. Asked for a bus time, it pointed to Explore instead of inventing one. |
| Timetable vision on a 9-class grid | 7/9 rows exact. 2 merged 2-hour cells were read as 1 hour, which the user corrects in the review step. |
| Security edge cases (foreign origin, oversized or malformed bodies, extra fields, MIME spoofing, prompt injection) | 29/29 rejected correctly |
| Secret leak scan (responses, logs, build output, repository) | 0 hits |

**Expected benefits (not measured):** less time re-planning after a schedule change, fewer missed departures, and timetable entry in seconds instead of typing each class. A user study is a next step.

## Limitations and next steps

These are honest, known gaps:
- **No exact bus times.** The official Rapid KL bus GTFS is frequency-based (2,116 of 2,119 trips). OpenTripPlanner plans with it, but its stop boards return only exact-time trips. Bus stop boards therefore say *"Departures are not available"* rather than show a misleading empty list. **Next:** bundled bus frequency boards, like the rail ones.
- **Rail calendar ends 31 Dec 2026** (the feed's own validity). After that, boards are marked stale. Refresh with `npm run gtfs:rail`.
- **Vision can misread merged cells.** Every row goes through human review before import.
- **Device-only storage.** There is no cross-device sync yet, but you can export and restore a backup. **Next:** opt-in accounts and sync.
- **Free provider tiers.** Open-Meteo's free API is non-commercial. Rate limits are per Worker instance (best effort).
- **Next:** live bus positions (data.gov.my GTFS-Realtime), park-and-ride, a user study with students and commuters, and native review of the ms, id and zh translations.

## Run it locally

Requires Node 20+.

```bash
npm ci
npm run dev                 # http://localhost:5173 with demo data, no keys needed
```

To use the live providers, copy `.env.example` to `.env`, fill in the keys, then:

```bash
npm run dev:worker          # Worker + API on http://127.0.0.1:8787 (reads .env)
npm run deploy:live         # build in http mode and deploy to Cloudflare (needs wrangler login + secrets)
```

| Command | Purpose |
|---|---|
| `npm run typecheck` | TypeScript, no emit |
| `npm test` | Vitest unit and contract tests |
| `npm run build` | Production build (demo mode by default) |
| `npx playwright test` | Browser tests; run `npm run build` first |
| `npm run gtfs:rail` | Rebuild the bundled rail catalogue from the official GTFS |

## Repository structure

```
src/            React app: app shell, features (next, plan, explore, assistant, settings), API clients, demo fixtures
shared/         Zod contracts (API v1) and pure domain logic: time, recurrence, scheduler, guard. Shared by app and Worker.
worker/         Cloudflare Worker (Hono): routes, provider adapters, AI prompts, bundled rail data
scripts/        GTFS catalogue builder and i18n generators (en, ms, id, zh)
tests/          Vitest (domain, contracts, worker, i18n, assistant) and Playwright e2e
docs/           Architecture, API contract, testing evidence, design, credits
```

**Docs:** [Frontend](docs/FRONTEND.md) · [Backend](docs/BACKEND.md) · [API contract](docs/API_CONTRACT.md) · [Testing](docs/TESTING.md) · [Design](docs/DESIGN.md) · [UX flows](docs/UX-FLOWS.md) · [Credits & licences](docs/CREDITS.md)

## Credits, data and disclosure

- **Data:** Rapid KL rail and bus schedules are © Prasarana Malaysia, [GTFS Static via data.gov.my](https://developer.data.gov.my/realtime-api/gtfs-static), **CC BY 4.0**. Routing, search and maps are by © Mapbox and © OpenStreetMap. Weather data is by [Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0). AI runs on Weights & Biases Inference.
- **Open source:** React, Mantine, FullCalendar Standard, Hono, Zod, PDF.js, i18next and others; see [docs/CREDITS.md](docs/CREDITS.md) for every licence. Mapbox GL JS is used under the Mapbox Terms of Service.
- **AI-assisted development:** this project was built with help from **Claude Code** (Anthropic), an AI coding agent working under the rules in [AGENTS.md](AGENTS.md). Commits it co-authored are marked.
- **Mascot:** Tapir, the Malayan tapir, is the project's original character.
- **Naming:** "MYNext" is a working title and is not affiliated with any existing "MyNext" programme.

Released under the [MIT licence](LICENSE). The licence covers the source code. Third-party data and services keep their own licences.
