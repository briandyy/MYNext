# MYNext — UX flows (happy and failure paths)

Each flow lists the steps the user takes, what the system does, and how failure is shown. "Demo data" means fixture output from `FixtureApi`; "Local" means the deterministic in-browser engine.

## F1 — First launch → first event (PRD §4.5-1, R01/R02)
1. Open `/` → redirected to `/next`. No login, GPS, questionnaire or sample data.
2. Empty Next: date heading, resting tapir, "Nothing planned yet", actions **Add event**, **Import schedule**, quiet link **Try with example data**.
3. Add → Event/Task choice → Event editor (title, date, start, end prefilled to next half hour). Save.
4. Next shows the event as *Next up*; timeline lists it; a toast offers **Undo**.
- Failure: missing title → field error "Add a title"; end ≤ start → "End time must be after the start".

## F2 — Import schedule (R06, R36–R38)
1. Import (Next empty state, Plan toolbar, or assistant paperclip) → assistant opens with the import prompt.
2. Choose files: PNG/JPEG/WebP/PDF go to the vision path; ICS/CSV parse locally. Limits shown before picking: 10 MiB total, 10 pages/images total.
3. PDF → PDF.js renders thumbnails → user deselects pages. Consent checkbox: "Send selected pages for reading" (in Session A: *Demo extraction — no file leaves your device*).
4. Progress: Preparing document → Reading page X of Y → Checking your calendar → Review changes.
5. Review: summary counts, rows with checkbox, editable fields, source page + evidence, flags (needs date range, duplicate, conflict). Recurring rows ask for start/end dates before they can be selected.
6. **Apply** → one transaction → Next/Plan update → toast with **Undo**.
- Failures: wrong type → `UNSUPPORTED_FILE_TYPE`; > limit → limit message, nothing sent; encrypted/broken PDF → `INVALID_DOCUMENT`; a page fails → other pages kept, **Retry page N**; vision off → `VISION_UNAVAILABLE` + manual entry; re-import identical → rows marked "Already in your calendar" (no-op).

## F3 — Event → Directions → travel block (R13, scenario 1)
1. Event details → **Get directions** → Explore opens with destination = event place, time mode = Arrive by (event start − buffer, applied once).
2. Origin: search, saved place, or **Use my location** (permission prompt only on tap; denial → message + search).
3. Compare modes → select route → **Add to plan** → travel event linked to the event, conflict-checked → Next shows **Leave by h:mm AM**.
- Failures: no route → reason + **Try another mode** / **Add manual journey**; one mode errors → others remain, failed one labelled.

## F4 — Explore → departures (R14, R33, R34)
1. Search destination → results → route detail (legs) → tap a stop → Station panel.
2. Board rows: big countdown + AM/PM clock + basis label (Live/Estimated/Scheduled), or "Every 4–5 min · Frequency-based" with no clock; direction and date switchable; freshness line.
3. Stale data → "Last updated 3:02 PM · may be out of date", no countdown. No data → "Departures aren't available for this stop".

## F5 — "I can't do anything from 2 PM to 4 PM" (R08, R10)
1. Tapir → type message → (date ambiguous? → clarification chip "Today / Tomorrow").
2. Proposal: block 2–4 PM, move flexible items that overlap; fixed events flagged, never moved.
3. Review → Apply → Undo available. Source label: *Demo assistant (fixture)* in Session A.

## F6 — Missed activity / missed bus (R16, recovery)
1. Next shows past planned items with **Done** / **Missed** actions.
2. Mark missed → tapir (concern) offers **Find time for it** → recovery proposal → review/apply/undo.
3. Missed bus: Journey tracker → **I missed it** → **Find another route** (no automatic missed assumption).

## F7 — Unsupported shuttle → manual journey (R32, scenario 4)
1. Explore no-route state or Add → Travel or event → Add travel.
2. Title, date, departure + duration (or departure + arrival, or arrive by + duration), optional labels/mode/repeat.
3. If linked event: arrival target = event start − buffer; miss → conflict message, user adjusts.
4. Saved as travel event labelled **Entered by you**; countdown is to the user's departure, never a vehicle ETA.

## F8 — Transit network (R31, P1)
Explore → **Network** switch → original schematic built only from the catalog fixture's ordered patterns and explicit transfers, labelled *Not to scale · Demo data* → tap station → same Station panel → **Set as destination** → back to Street map with intent kept. List alternative always present.

## F9 — Recurrence editing (R04)
Open occurrence → edit → save → scope chooser (This event / This and following / All events) → transaction → undo restores overrides/exclusions.

## F10 — Settings
Dialog/sheet: Appearance (Light/Dark/System), Language (from manifest), Planning hours, Travel buffer & max walk, Strategy (collapsed), Auto-apply (off), Data: export, restore, load/clear example data, delete everything (confirmation).
