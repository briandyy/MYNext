# Asset sources and provenance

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

**Rights:** the owner states the tapir is original to the project. No trademark or ownership clearance has been performed (PRD §17). The interactive Hi3D tapir (R29) is not implemented, and no Hi3D asset is included.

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
| rrule | BSD-3-Clause |
| ical.js | MPL-2.0 (used unmodified for local ICS parsing) |

Exact versions are in `package.json` and `package-lock.json`.

## Data
- **Transit, route, weather and place fixtures** (`src/data/fixtures/*`) are **synthetic**. Stop names refer to real Klang Valley places for realism, but the coordinates are approximate. Lines, frequencies, departures, transfers and weather values are invented for testing. The UI labels them "Demo data", and the map is labelled "Demo map · synthetic stops, not real coverage".
- The supplied *Klang Valley Integrated Transit Map* PDF was **not** used to draw anything. It is git-ignored and not redistributed.
- **Test files** in `tests/e2e/files/` (`timetable.pdf`, `classes.ics`, `renamed.pdf`) were written for this project and contain only synthetic content.

## Reference products
Reference products (Structured, Sunsama, Citymapper, Transit) informed interaction ideas only; see `docs/DESIGN.md` §2. No code, assets, screenshots or paid components were copied.
