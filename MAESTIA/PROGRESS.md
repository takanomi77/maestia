# MAESTIA — progress

Date: 2026-12-18 (design preservation restoration)
Scope: frontend only (`site/public/index.html`). No backend, worker, D1, Wrangler, env, secret, Cloudflare or deployment change. `main` untouched: no commit, push or deploy.

## Current state: original MAESTIA design restored

The V3 "Nocturne × Chromatic" redesign changed the visual identity without approval. It is removed. The delivered frontend is the original file `backups/index.original.html` plus only these edits:

1. **Sheet buttons fix (kept).** `data-l` controls inside `#sheet` (create deck, add/edit/delete card, save task and similar) now run through `act()`. The original handler covered only `data-c`, so these buttons did nothing. No visual change.
2. **Weekly planning check-in (kept, restyled).** Same logic as before (Monday week key, one offer per week, form, plan with conflict detection, confirm adds only checked reminders, `wkplan` storage key). Its CSS was rewritten to use only the original design tokens (`--card`, `--line`, `--ink`, `--mut`, `--accent`, `--track`, `--peach`, `--lav`, `--r`, `--r2`, `--sh`). It hooks into the original Planner screen, original sheet and original buttons. It adds one glass card above the Planner heading and one offer sheet per week. Checked at 1440×900 and 390×844: no overflow, fits, matches the original look.
3. **Keyboard-friendly viewport (kept).** Viewport meta has `interactive-widget=resizes-content`.
4. **Short-viewport keyboard rule (kept).** On a phone with the keyboard open (max-width 560 px and max-height 600 px), the bottom dock hides and the bottom padding shrinks so the AI input stays reachable. Normal layout is not changed.

### Reverted to the original
- Whole `#nocturne` CSS layer (palette override, Fraunces headings, flat cards, sidebar layout, 5-tab bar, restyled screens, Phase 3 additions).
- `#nocturneShell` script (desktop sidebar with 11 destinations, active-state wrapper, keyboard handler).
- `NAVBAR` order/5 tabs and `navActive` change; original 4-tab floating dock (Statistics, AI, Time, Library) is back on desktop and mobile.
- Home: original circular progress ring; removed the linear bar, weekly goal bar and Recent activity list.
- Stats palette (`SKBARS`) and tile accent colours.
- PDF counter text back to the original `X / Y` (the `Page ` prefix was a visible text change, not a layout fix).
- Fraunces added to the Google Fonts link.

### Files and backups
- `backups/index.original.html` — untouched original (sha256 `f1696f7a…`).
- `backups/index.nocturne-v3.html` — the previous Nocturne file, kept for reference (sha256 `34f4a8d2…`).
- `backups/index.redesigned.html` — copy of the restored frontend (sha256 `6766bf5b…`), same as `site/public/index.html`.
- `COMPARISON_REPORT.md` — original vs current appearance, changed CSS layers, modified components, functional changes, potential regressions, result after restoration.
- `delivery/original-desktop-*.png` and `delivery/original-mobile-*.png` — captured from the original file (1440×900 and 390×844).
- `delivery/restored-desktop-*.png` and `delivery/restored-mobile-*.png` — captured from the restored file (same sizes).
- `delivery/current-desktop-*.png` and `delivery/current-mobile-*.png` — the previous Nocturne screenshots (reference only).
- `delivery/maestia-restored-v5.zip` — complete package (`site/`, `backups/`, docs, screenshots). Integrity tested; no temp files.

### Checks run on the restored file
- Syntax: 9 inline scripts, 0 errors. 13 style blocks, 0 unbalanced. No temp references. No `nocturne` or `--nc-` tokens left.
- Headless Chrome functional run: 32 pass / 0 fail. Covers: 4-tab dock, nav order, no sidebar, no Nocturne CSS, no Fraunces font link, keyboard meta, original PDF counter source; weekly first-open offer, saved week, offer-once flag, form, plan render, checkable rows, confirm adds reminders, existing reminders kept, sheet closes, no duplicate titles, reopen prefill, reload without a second prompt, reminders persist, Planner weekly card; `data-l` inside a sheet works, task edit sheet has `data-l`; dock navigation; drawer opens with items; mobile 390×844 no overflow and 4 tabs; short viewport hides dock and AI input stays reachable; dock returns at 844 height; no runtime exceptions.
- Weekly sheet fit: desktop sheet 640 px wide, mobile 390×844 sheet fits, 0 overflowing items.
- Unit tests: `site/tests/backup.test.js` 29 pass / 0 fail; `site/tests/memory-restore.test.js` 9 pass / 0 fail.
- QA scripts and temp files were removed before delivery.

### Not checked after restoration
- Full AI/PDF document test and full 100-check mobile suite from the Nocturne pass were not repeated. The original AI/PDF/mobile code is untouched except the reverted PDF counter text; those suites targeted Nocturne CSS behaviour.

## Archived: V3/V4 Nocturne pass (no longer the delivered design)
- Screenshot recapture at exact 1440×900 and 390×844, weekly planner fixes (weekday mapping, suggestion clashes, self-conflict, duplicate-on-reopen, stale draft, offer timing), mobile keyboard viewport fix, AI 503 analysis (server has no AI provider secret → `503 nocfg`; local preview mock returns 503; frontend handles it correctly; real AI answer never observed), PDF real-file check. Kept items are listed above; visual changes were removed. Details in the V4 records in `CHANGELOG.md` and in `COMPARISON_REPORT.md`.


## Independent review follow-up (2026-12-18)
- Found and fixed a missing script boundary between `weeklyCheckin` and `kbdAccess`; previously the final inline block was syntactically invalid.
- Synced `backups/index.redesigned.html` with the current frontend.
- See `REVIEW_REPORT.md` for exact hashes and AI architecture notes.


### Latest independent review (2026-12-18)
- Fixed the missing script boundary that had caused the weekly-planning and keyboard-accessibility blocks to be combined into one invalid JavaScript block.
- Both blocks now parse separately; all 10 inline script blocks and `site/worker.js` pass syntax checks.
- Unit tests: 29/29 and 9/9. Browser runtime, live AI responses and real PDF processing remain NOT TESTED in this review.
- `site/public/index.html` and `backups/index.redesigned.html` now match: `d691826b3c1948db91b8ab9d883359b33d82d8174a29ca629936f78b3ea722e5`. Original backup unchanged: `f1696f7aa74cda733d9686406e42d7315df8198a98d67efa9b7e3026e2a494da`.
- See `REVIEW_REPORT.md`.
