# MYNext — Design system (Session A)

Status: **proposed direction, pending product-owner approval from rendered screens** (PRD §5, §17). Screenshots referenced below are actual app output produced by `tests/e2e/screens.spec.ts` (see `docs/TESTING.md`).

## 1. Principles

1. **Answer one question per screen.** Next = *what now / when do I leave*; Plan = *how is my time arranged*; Explore = *how do I get there*. Anything that does not serve that question is behind a tap.
2. **Lists and rows before cards.** Information is grouped with spacing, hairline dividers and type weight. Elevation is reserved for transient overlays (menus, sheets, dialogs, toasts).
3. **One primary action per context.** Filled accent button appears at most once per view region.
4. **Plain words.** "Can move", "Keep this time", "How long will it take?", "Leave by 9:15 AM". No "AI-powered", no strategy jargon up front.
5. **Honest data.** Every external datum carries its basis (Live / Estimated / Scheduled / Every N min / Unavailable / Demo data / Entered by you).
6. **Tapir is a companion, not decoration.** It appears in empty states, the assistant, success, conflict and recovery moments — small, never as a hero on functional screens.

## 2. References — what was taken from each (interaction ideas only; no code, assets or paid components copied)

| Reference | Problem it informs | What MYNext adopts |
|---|---|---|
| Structured | Daily timeline, quick capture | Vertical chronological day list with a time column and a "now" marker; past rows subdued, not removed. |
| Google Calendar | Grid navigation, recurrence editing | Today / ‹ › / date title / Day·Week·Month segmented control; recurrence edit asks *This event · This and following · All events* before mutating. |
| Sunsama | Reviewable planning | Plan proposals shown as a before/after list that the user confirms; unallocated work stays visible. |
| Todoist | Natural quick capture | Single-line quick add that turns free text into an assistant request; details optional. |
| Citymapper | Multimodal comparison | Route rows: duration big, departure→arrival clocks, leg chips with transfers; mode filter row. |
| Transit | Departure boards | Large countdown + small AM/PM clock + basis label, one instant for both; frequency rows show "Every 4–5 min" only. |
| Google Maps | Map-first, bottom sheet | Map fills viewport; desktop side panel ≤ 400px; mobile draggable sheet with 3 snap heights. |
| ui.mantine.dev (MIT) | Mantine composition | Confirms light/dark side-by-side review habit; components themed through tokens, not defaults. |
| BoardUI / affectUI / Skiper UI / React Bits / Animate UI / Bencho | Interaction quality benchmarks | Pages were read as text only (CSS not visible to the fetcher). Takeaways: inline free/pro honesty, hairline dividers, command-palette affordances, restrained micro-interactions. **Their paid tiers were not used; no component code was copied.** Decorative 3D tilt, orbiting loaders, count-up numbers and gradient/frosted surfaces were explicitly rejected (PRD §5.2). |

## 3. Tokens (`src/styles/tokens.css`)

All colour is consumed through CSS custom properties; Mantine's theme maps onto them (`src/app/theme.ts`). Light and dark are defined separately — dark is not an inversion.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--mn-canvas` | `#F6F5F2` | `#121214` | App background |
| `--mn-surface` | `#FFFFFF` | `#1B1B1E` | Panels, sheets, calendar |
| `--mn-surface-2` | `#EFEEEA` | `#242428` | Hover, selected rows, inputs |
| `--mn-border` | `#E2E0DA` | `#2E2E33` | Hairlines |
| `--mn-text` | `#1A1A1C` | `#ECECEE` | Primary text |
| `--mn-text-muted` | `#5F5E66` | `#A2A2AB` | Secondary text (≥4.5:1 on surface) |
| `--mn-accent` | `#2D55D8` | `#8AA6FF` | The single accent (ink blue) |
| `--mn-accent-ink` | `#FFFFFF` | `#0E1530` | Text on accent |
| `--mn-focus` | `#2D55D8` | `#A9BEFF` | 2px focus ring + 2px offset |
| `--mn-event` / `--mn-travel` / `--mn-task` / `--mn-unavailable` | ink / teal / amber / grey | lifted variants | Category edge colour (3px left rule), never full-bleed fills |
| `--mn-ok` / `--mn-warn` / `--mn-danger` | green / amber / red | lifted variants | Status text + icons only |

Accent choice: ink blue was chosen because it reads as "action" in both modes, sits apart from the tapir's black/white and lavender backpack, and keeps transit line colours (which are provider-supplied) distinguishable.

**Type:** system UI stack with CJK fallbacks (`system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "PingFang SC", "Microsoft YaHei", sans-serif`). No webfont download (performance on low-power phones). Scale: 12 / 13 / 14 (body) / 16 / 20 / 28. Times use `font-variant-numeric: tabular-nums`. Weight carries hierarchy (400/500/650), no all-caps labels.

**Shape:** radius 6 (chips), 8 (inputs/buttons), 14 (sheets/dialog). No pills except segmented controls. **Spacing:** 4-pt grid; row height ≥ 44px for primary touch targets.

**Motion (`motion/react`):** 140–200 ms ease-out for sheet open, route selection, row insert/remove, expand/collapse. `useReducedMotion()` → instant. No looping animation, no mascot float.

## 4. Layout

- **Desktop ≥ 62em:** one 56px top bar — wordmark, three tabs (Next / Plan / Explore), then Add, Tapir, Settings. No sidebar. Content uses full width; Plan calendar scrolls inside its own region; Explore map fills the rest with a 380px route/station panel on the left.
- **Mobile < 62em:** compact header (date/title + Tapir + Add) and labelled bottom navigation (3 items, safe-area aware). Explore uses a bottom sheet over the map.
- **Assistant:** right drawer (420px) on desktop; full-height sheet on mobile. Opening it never changes the current route, calendar date or map selection.

## 5. Components (purpose-built compositions)

`TimelineRow`, `NextUpBlock`, `TaskRow`, `CalendarToolbar`, `EventEditor`, `TaskEditor`, `ScopeChooser`, `RouteRow`, `LegStrip`, `DepartureTime`, `StationPanel`, `ManualJourneyForm`, `JourneyTracker`, `ProposalReview`, `AttachmentChip`, `CandidateRow`, `SourceBadge`, `Mascot`. States for each: default, hover, focus-visible, pressed, disabled, loading (skeleton only while truly loading), empty, error (message names the problem + one corrective action).

## 6. Mascot usage

| State | Asset | Where |
|---|---|---|
| ready | `tapir-hello-avatar.webp` | Assistant header, "Change my plans" row |
| rest / welcome | `tapir-rest.webp` | Next empty state, Plan empty week |
| concern | `tapir-worried(-avatar).webp` | Conflict warnings, missed-activity recovery, failed extraction |
| success | `tapir-hello-avatar.webp` + text | After apply ("Done — you can undo") |

Sources and processing: `docs/CREDITS.md`.

## 7. Screens

These are rendered screenshots, regenerated by `npx playwright test`. They are written to `docs/screenshots/<project>/` (git-ignored; curated README images are in `docs/images/`), where `<project>` is one of `desktop-light`, `desktop-dark`, `mobile-light` or `mobile-dark`. They are actual app output with a fixed clock (Mon 7 Dec 2026, 9:40 AM, Asia/Kuala_Lumpur), not mockups. Not every project captures every screen, because some tests run on a subset of projects (see TESTING).

| # | Screen | Desktop light | Desktop dark | Mobile light | Mobile dark |
|---|---|---|---|---|---|
| 01 | Next, blank state | [png](screenshots/desktop-light/01-next-empty.png) | [png](screenshots/desktop-dark/01-next-empty.png) | [png](screenshots/mobile-light/01-next-empty.png) | [png](screenshots/mobile-dark/01-next-empty.png) |
| 02 | Next with example data | [png](screenshots/desktop-light/02-next.png) | [png](screenshots/desktop-dark/02-next.png) | [png](screenshots/mobile-light/02-next.png) | [png](screenshots/mobile-dark/02-next.png) |
| 03 | Plan (week on desktop, day and week strip on mobile) | [png](screenshots/desktop-light/03-plan.png) | [png](screenshots/desktop-dark/03-plan.png) | [png](screenshots/mobile-light/03-plan.png) | [png](screenshots/mobile-dark/03-plan.png) |
| 04 | Plan time, proposal preview | [png](screenshots/desktop-light/04-plan-preview.png) | [png](screenshots/desktop-dark/04-plan-preview.png) | [png](screenshots/mobile-light/04-plan-preview.png) | [png](screenshots/mobile-dark/04-plan-preview.png) |
| 05 | Task drawer | [png](screenshots/desktop-light/05-plan-tasks.png) | — | [png](screenshots/mobile-light/05-plan-tasks.png) | — |
| 06 | New event editor | [png](screenshots/desktop-light/06-event-editor.png) | — | [png](screenshots/mobile-light/06-event-editor.png) | — |
| 07 | Explore start (demo map) | [png](screenshots/desktop-light/07-explore-start.png) | [png](screenshots/desktop-dark/07-explore-start.png) | [png](screenshots/mobile-light/07-explore-start.png) | [png](screenshots/mobile-dark/07-explore-start.png) |
| 08 | Route comparison | [png](screenshots/desktop-light/08-explore-routes.png) | [png](screenshots/desktop-dark/08-explore-routes.png) | [png](screenshots/mobile-light/08-explore-routes.png) | [png](screenshots/mobile-dark/08-explore-routes.png) |
| 09 | Route detail | [png](screenshots/desktop-light/09-explore-route-detail.png) | [png](screenshots/desktop-dark/09-explore-route-detail.png) | [png](screenshots/mobile-light/09-explore-route-detail.png) | [png](screenshots/mobile-dark/09-explore-route-detail.png) |
| 10 | Rail departures (frequency only) | [png](screenshots/desktop-light/10-explore-rail-departures.png) | [png](screenshots/desktop-dark/10-explore-rail-departures.png) | [png](screenshots/mobile-light/10-explore-rail-departures.png) | [png](screenshots/mobile-dark/10-explore-rail-departures.png) |
| 11 | Bus board (countdown, clock and basis) | [png](screenshots/desktop-light/11-explore-bus-board.png) | [png](screenshots/desktop-dark/11-explore-bus-board.png) | [png](screenshots/mobile-light/11-explore-bus-board.png) | [png](screenshots/mobile-dark/11-explore-bus-board.png) |
| 12 | Assistant welcome | [png](screenshots/desktop-light/12-assistant-welcome.png) | [png](screenshots/desktop-dark/12-assistant-welcome.png) | [png](screenshots/mobile-light/12-assistant-welcome.png) | [png](screenshots/mobile-dark/12-assistant-welcome.png) |
| 13 | Assistant proposal | [png](screenshots/desktop-light/13-assistant-proposal.png) | [png](screenshots/desktop-dark/13-assistant-proposal.png) | [png](screenshots/mobile-light/13-assistant-proposal.png) | [png](screenshots/mobile-dark/13-assistant-proposal.png) |
| 14 | Attachments (PDF pages and an invalid file) | [png](screenshots/desktop-light/14-assistant-attachments.png) | — | [png](screenshots/mobile-light/14-assistant-attachments.png) | [png](screenshots/mobile-dark/14-assistant-attachments.png) |
| 15 | Import candidate review | [png](screenshots/desktop-light/15-assistant-import-review.png) | — | [png](screenshots/mobile-light/15-assistant-import-review.png) | [png](screenshots/mobile-dark/15-assistant-import-review.png) |
| 16 | Settings | [png](screenshots/desktop-light/16-settings.png) | — | [png](screenshots/mobile-light/16-settings.png) | — |
| 17 | Next in Bahasa Melayu, dark, after reload | [png](screenshots/desktop-light/17-next-ms-dark.png) | — | [png](screenshots/mobile-light/17-next-ms-dark.png) | — |
| 18 | Next in 简体中文 (12-hour clock) | [png](screenshots/desktop-light/18-next-zh.png) | — | — | — |

### Overlay rules learned from the screenshots
- Toasts sit at bottom-centre on desktop and top-centre on phones, where the bottom belongs to the tab bar and the assistant composer.
- Dropdowns (select, autocomplete, date picker) always render above sheets and dialogs, and start at the field's left edge.
- Map markers and labels keep a constant on-screen size across zoom levels and screen sizes. Labels that would collide are hidden, with interchanges labelled first.
- Filled primary buttons use `--mn-accent-ink` for text, which is dark ink on the light dark-mode accent.
