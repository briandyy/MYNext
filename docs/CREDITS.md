# Credits, licences and data sources

MYNext's own source code is released under the [MIT licence](../LICENSE). Third-party data, services and libraries keep their own licences, listed below.

## Tapir mascot
The project owner supplied three local reference images of their original tapir character: `referensi maskot 1.jpg`, `2.jpg` and `3.jpg` in the repository root. They are **not committed**; see `.gitignore`. Image 1 contains a legacy kiosk sign with the old "JadualKu" branding. The PRD forbids that branding, so it was cropped out and the source photos stay local.

The derived crops below were produced with a local Pillow script in Session A. Only cropping, background knock-out, resizing and WebP encoding were done. Nothing was generated or traced, and no third-party art was used.

| File | Source | Processing |
|---|---|---|
| `src/assets/mascot/tapir-rest.webp` | clean transparent PNG of the same tapir, supplied by the owner on 2026-12-06 (replaces the reference-1 cutout, which had holes and cropped feet) | trimmed to the tapir, 480 px wide, body alpha set to fully opaque |
| `src/assets/mascot/tapir-worried.webp` | reference 2 | background knock-out, trim, 360 px wide |
| `src/assets/mascot/tapir-worried-avatar.webp` | reference 2, face area | crop, 192×192 (round mask in CSS) |
| `src/assets/mascot/tapir-hello.webp` | reference 3 | crop, 360×360 (dark studio background kept, because a black tapir cannot be keyed off black) |
| `src/assets/mascot/tapir-hello-avatar.webp` | reference 3 | crop, 192×192 |
| `public/favicon.png` | reference 3, head | crop, 64×64 PNG |

**Rights:** the owner states the tapir is original to the project. No trademark or ownership clearance has been performed (PRD §17).

**How it was made:** the tapir mascot images were created by the team with **Hi3D** (AI 3D generation) and supplied as reference renders. The files above are crops and cut-outs of those renders. No interactive 3D model is embedded in the app.

## Icons and fonts
- **Icons:** [Lucide](https://lucide.dev/) via `lucide-react` (ISC licence).
- **Fonts:** the system font stack (`--mn-font` in `src/styles/tokens.css`). No webfont is bundled.

## Libraries (free core versions only)
| Library | Licence |
|---|---|
| React | MIT |
| Vite | MIT |
| Mantine (core, dates, hooks, notifications) | MIT |
| FullCalendar **Standard** (core, daygrid, timegrid, interaction, react) | MIT. No Premium plugins. |
| Motion | MIT |
| i18next and react-i18next | MIT |
| Zod | MIT |
| pdfjs-dist | Apache-2.0 |
| mapbox-gl | Mapbox Terms of Service. Version 3 is not OSI-open. It is loaded only in http mode with an owner-supplied token, and usage is metered by Mapbox. |
| dayjs | MIT |
| Hono (Worker API) | MIT |
| rrule | BSD-3-Clause |
| ical.js | MPL-2.0 (used unmodified for local ICS parsing) |

Exact versions are in `package.json` and `package-lock.json`.

## Data and live services

| Source | Used for | Licence / terms | Attribution in the app |
|---|---|---|---|
| **Prasarana Malaysia GTFS Static** via [data.gov.my](https://developer.data.gov.my/realtime-api/gtfs-static) (`rapid-rail-kl`) | `worker/data/rail-kl.json`, the bundled rail catalogue and frequency boards | **CC BY 4.0** ("All GTFS Static feeds are licensed under CC BY 4.0") | "Prasarana Malaysia · GTFS Static via data.gov.my" on every rail board |
| OpenTripPlanner 2.10 (project-operated server), loaded with the same official Prasarana GTFS feeds | Transit journey planning | OTP is LGPL-3.0 server software; it is called over HTTP and not redistributed. Feed data is CC BY 4.0, as above. | "Schedule via OpenTripPlanner (static GTFS)" |
| [Mapbox](https://www.mapbox.com/) Search Box, Directions and GL JS | Place search, walk/bike/car routes, typical traffic, basemap | Mapbox Terms of Service. Search results are marked `temporary` and their coordinates are not stored. | Mapbox and © OpenStreetMap attribution on the map |
| [Open-Meteo](https://open-meteo.com/) Forecast API | Weather at the arrival time | Data under **CC BY 4.0**. The free API is for **non-commercial use only**, which fits a hackathon prototype. A commercial launch needs an Open-Meteo subscription. | "Weather data by Open-Meteo.com (CC BY 4.0)" under the weather line |
| [Weights & Biases Inference](https://wandb.ai/) using `deepseek-ai/DeepSeek-V4.1-Flash-1017` | Reading timetable images, assistant proposals, chat titles | W&B terms. Images are sent only after explicit consent. | The UI labels live AI output, and every proposal is reviewed before it applies |

**Changes made to the GTFS data (CC BY 4.0 §3(a)(1)(B)):** `scripts/gtfs/build-rail-catalog.mjs` converts the official zip into a compact JSON file (routes, stops, stop patterns, frequency windows, service calendar). It title-cases station names and keeps the content otherwise unchanged. The file records its source, version hash and validity dates (`validThrough` 2026-12-31).

**Demo fixtures** (`src/data/fixtures/*`) are **synthetic**. Stop names refer to real Klang Valley places for realism, but coordinates are approximate, and lines, departures and weather values are invented. Fixture mode labels them "Demo data" / "Demo map". The supplied *Klang Valley Integrated Transit Map* PDF was **not** used and is not redistributed. Test files in `tests/e2e/files/` contain only synthetic content.

## AI tools used to build this project
In line with the hackathon's disclosure rule:

| Tool | Used for |
|---|---|
| **Claude Code** (Anthropic) | AI coding agent: code, tests, documentation, the demo video script and the cover image. Commits it co-authored carry a `Co-Authored-By: Claude` trailer. The rules it worked under are in [`AGENTS.md`](../AGENTS.md). |
| **Hi3D** | Generating the Tapir mascot renders (see *Mascot* above). |
| **W&B Inference** (`deepseek-ai/DeepSeek-V4.1-Flash-1017`) | The AI features *inside* the product: commands, timetable vision and chat titles. Not used to write the code. |

Product decisions, the mascot concept and testing direction came from the team. The demo video (`public/demo/mynext-demo.mp4`) is a scripted Playwright recording of the live site, with captions added during recording.

## Reference products
Reference products (Structured, Sunsama, Citymapper, Transit) informed interaction ideas only; see `docs/DESIGN.md` §2. No code, assets, screenshots or paid components were copied.
