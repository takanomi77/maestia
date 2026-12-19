# MAESTIA — design preservation comparison report

Date: 2026-12-18
Reference: `backups/index.original.html` (sha256 `f1696f7a…`, unchanged).
Compared against: the V3/V4 frontend that was in `site/public/index.html` (sha256 `34f4a8d2…`, kept as `backups/index.nocturne-v3.html`).
Method: line diff of the two files after removing the four inserted blocks, plus direct inspection of the running app in headless Chrome (1440×900 and 390×844).

## 1. Original appearance (the reference)

- **Look and feel:** soft "glass" style on a pale lavender-white canvas. Large blurred 3D-style bubbles float behind the page. White, softly beveled cards with rounded corners (18 px) and soft shadows.
- **Colour:** light background around `#F0F2FA`; ink near-black `#101014`; secondary text grey-blue; accent red `#B3121C`. Pastel tile tones: lavender `#E7E3F9`, peach `#FCE4D4`, mint `#DCEFE3`, sky `#DDEAFB`. Subject cards use lavender, pink and orange pastel fills. Dark theme (original): deep indigo glass with purple glow.
- **Typography:** Urbanist / Plus Jakarta Sans display and Inter body; bold, tight headings. No serif font anywhere.
- **Navigation:** hamburger button top-left; floating rounded bottom dock with **4** tabs — Statistics, AI, Time, Library — with a soft pill on the active tab and a red icon/label. Every other screen (Home, Notes, Practice, Visual, Profile, Account, Settings, old chats) sits in the side drawer and behind the avatar/menu. Same dock on desktop and mobile. No sidebar.
- **Screens:** Home = greeting with round logo avatar, "Your progress" card with circular ring and 0 %, three stat tiles (Sessions, Day streak, Materials), "Continue learning" card with a purple play button, today's tasks. Planner = page heading, "Your personalised plan" card with beveled CTA, calendar card, Today/focus section, tasks. Library = two-column pastel subject cards, add-subject tile, upload tiles. Study AI = centered logo medallion, greeting, "MAESTIA TUTOR" card with input, arrow button, four suggestion rows, chips.
- **Screenshots (captured from the original file):** `delivery/original-desktop-home.png`, `original-desktop-ai.png`, `original-desktop-library.png`, `original-desktop-planner.png` (1440×900); `delivery/original-mobile-home.png`, `original-mobile-ai.png`, `original-mobile-library.png`, `original-mobile-planner.png` (390×844).

## 2. Current (Nocturne × Chromatic) appearance

- **Look and feel:** flat editorial theme. Light: pale sage-grey background `#ECEFE9`, white flat cards with small radius (14–16 px) and almost no shadow. Dark: deep cypress green `#0D1916`. No background bubbles.
- **Colour:** Cypress/Bronze/Titanium/Saffron/Magenta/Viridian palette. Accent becomes dark gold `#775800` on saffron `#F2B705`. Pastel tiles become saffron/mint/cypress/magenta tints. Active navigation is gold, not red. Subject cards lose their lavender/pink/peach fills and become tinted neutral cards.
- **Typography:** headings in **Fraunces** serif (a new Google font), body Inter. Section labels become uppercase letterspaced.
- **Navigation:** desktop gets a **260 px dark sidebar** (brand block, 3 groups, 11 destinations: Home, Study AI, Library, Notes, Practice & Flashcards, Visual learning, Planner, Statistics, Profile, Account, Settings, footer buttons for theme/calendar/settings). Mobile gets a **5-tab dark bar** (Home, AI, Library, Time, Stats) instead of 4. The hamburger stays on mobile only.
- **Home:** progress ring replaced by a dark "Your progress" banner + a linear bar; new "Weekly focus goal" bar; new "Recent activity" list; stat tile colours changed; heading serif.
- **Screens:** every screen restyled (cards, inputs, pills, sheets, reader, AI, planner, library, practice, profile, settings, onboarding).
- **Screenshots (captured from the Nocturne file):** `delivery/current-desktop-home.png` etc. are the earlier `delivery/desktop-*.png` / `delivery/mobile-*.png` set, moved aside to `delivery/current-*.png`.

## 3. Changed CSS layers

| Layer | Where (Nocturne file) | What it changed |
|---|---|---|
| `<style id="nocturne">` — semantic shell + palette + every screen | ~1,007 lines, last in `<head>` | New semantic token set (`--nc-*`); forces old tokens (`--bg`, `--card`, `--ink`, `--accent`, `--sk-*`, `--rd-*`, `--sh`, `--r`) to the Nocturne palette with `!important`; loads Fraunces in the font link and uses it for all headings/display (the original CSS names Fraunces in two rules but the original font link does not load it, so the original renders Georgia there); restyles base canvas, content column, headings, cards, Home, Library, Notes, AI, buttons/inputs/pills, bottom nav, desktop sidebar, sheets/drawer/toast, onboarding, reader tokens, Smart Memory, small screens, reduced motion, screen-level fixes, toggles/chips/dark surfaces, account buttons; Phase 3 block (Home linear bars, reader metadata, AI hierarchy, Library cards, Practice cards, Planner rhythm, Profile/Account/Settings rows, keyboard rule, weekly CSS). |
| `<script id="nocturneShell">` | ~138 lines before `</body>` | Builds the desktop sidebar `#nside` with 11 destinations and wraps `navr()` to keep it active; adds a `MutationObserver` + key handler that makes every `role="button"` focusable and clickable with Enter/Space. |
| Weekly CSS inside `#nocturne` (lines 6427–6455) + `<style id="nocturneWeekly">` | end of head / before weekly script | Styles for weekly check-in card, form, plan rows, conflict flags. |
| Phase 3 selectors inside `#nocturne` | part of the block above | Include Home bars, reader metadata, AI hierarchy, subject/upload workspace, practice surfaces, planner rhythm, profile/settings rows, short-viewport keyboard rule. |

There are no CSS changes outside these blocks (the original `<style>` layers are byte-identical).

## 4. Modified components (visual)

- **Global tokens/theme:** light and dark palettes, accent, shadows, radii, fonts (Fraunces added to the font link).
- **Navigation:** `NAVBAR` JS changed from 4 tabs (Stats/AI/Planner/Library) to 5 (Home/Study AI/Library/Planner/Stats); `navActive()` logic rewritten; desktop sidebar added; mobile bottom bar restyled.
- **Home:** original ring card replaced by `v7bar`; extra weekly goal bar (`v8goal`) and Recent activity (`v8act`, `v8th`, `v8task`, `v8arow`); stat tile accent colours changed.
- **Stats:** `SKBARS` chart palette changed from purple/pink/teal/gold/blue/orange to saffron/magenta/viridian/cypress/grey/saffron; stat tile accent colours changed.
- **Library, Notes, Practice, Visual, Study AI, Reader, Planner, Profile, Account, Settings, onboarding/quiz/tour/sheets:** restyled only through the Nocturne CSS layer (their HTML structure is otherwise unchanged).
- **Sheet buttons:** see functional changes below.

## 5. Functional changes found in the legacy code

| Change | Kind | Decision |
|---|---|---|
| Click handler runs `data-l` controls inside `#sheet` (create deck, add/edit/delete card, save task, etc.) through `act()`. Original handler only covered `data-c`, so those buttons did nothing. | Bug fix, no visual change | **Keep** in the restored file. |
| PDF counter text changed from `X / Y` to `Page X / Y`. | Visible text change | **Revert** to the original `X / Y`; original design is the reference. |
| Weekly planning check-in (new script, ~269 lines): Monday-based week key, offer once per week, form, plan builder with conflict detection, confirm adds chosen reminders to the existing reminder list, Planner entry card. | New feature (V3/V4) | **Keep, restyled** to the original design tokens. It uses the original sheet, buttons, fields, card style and storage (`wkplan` only). It adds one card above the Planner heading and one offer sheet per week. It can be removed cleanly (one style block + one script block) if it is not wanted. |
| Viewport meta `interactive-widget=resizes-content`. | Keyboard behaviour fix, no normal-view change | **Keep**. |
| On viewports ≤560×600 px (phone keyboard open), hide the bottom bar and reduce bottom padding so the AI input stays reachable. | Keyboard behaviour fix, only with keyboard open | **Keep** as a small standalone rule; it does not change the normal layout. |
| `NAVBAR` reorder/5 tabs, `navActive`, Home bars/goal/activity, `SKBARS` palette, stat tile colours, Fraunces font, dark sidebar. | Visual redesign | **Revert** to original. |

## 6. Potential regressions of the restoration

- **Mobile navigation returns to the original 4-tab dock + hamburger drawer.** Home, Notes, Practice, Visual, Profile, Account and Settings are again one tap further away (in the drawer), as in the original design. The weekly card is no longer in a top-level tab; it stays in Planner. This is intended.
- **Home loses the weekly goal bar and Recent activity list; the circular ring returns.** The V4 screenshots and `PROGRESS.md` statements about those additions no longer describe the restored frontend.
- **Desktop has no sidebar.** The desktop view uses the original centered column + floating dock. 11 sidebar destinations are gone with the sidebar.
- **Keyboard activation of `role="button"` controls** (Enter/Space handler in `#nocturneShell`) was removed with the shell. Mouse/touch behaviour is the original one.
- **Reader/AI/Planner styling** returns to the original glass look. Earlier V3/V4 CSS-only fixes that were inside `#nocturne` (for example reader metadata selection guard, planner rhythm, section spacing) go away with that layer.
- **Dark theme** returns to the original indigo-glass palette.
- **Weekly check-in on original DOM:** the script relies on original `openSheet`/`closeSheet`, `[data-sh="close"]` handling, `#screen` mutations and `go()`. Restyling uses `--card/--line/--ink/--mut/--accent/track` tokens so it follows both original light and dark themes. Regression risk is the sheet closing or duplicate cards; it is checked after restoration.
- **PDF pager** shows the original `X / Y` counter again.

## 7. Result after restoration (checked)

- `site/public/index.html` = original file + 5 small edits: viewport meta keyword, `#sheet` `data-l` click delegation, weekly check-in script (unchanged logic), weekly CSS rewritten with original tokens, short-viewport keyboard rule. No Nocturne layer, no sidebar script, no Fraunces font link, no palette override, no `NAVBAR`/Home/Stats changes.
- File diff against the original shows only these blocks; sha256 of the restored file is `6766bf5b…` (also copied to `backups/index.redesigned.html`). `backups/index.nocturne-v3.html` keeps the previous V3/V4 file (`34f4a8d2…`). `backups/index.original.html` is unchanged (`f1696f7a…`).
- Restored screenshots: `delivery/restored-desktop-*.png` (1440×900) and `delivery/restored-mobile-*.png` (390×844). Original screenshots: `delivery/original-*.png`. Previous Nocturne screenshots: `delivery/current-*.png`. All PNG sizes were verified from the file header.
- Visual result: Home, Study AI and Library are pixel-close to the original (the demo data is seeded in the same way). Planner is the original screen plus one white glass card at the top: "Weekly planning · Planned · open to review · Open weekly check-in". The weekly offer/plan sheets use the original sheet container, close button, card, field and button styles; checked at 1440×900 and 390×844, no overflow.
- Functional checks in headless Chrome on the restored file: 32 pass / 0 fail (4-tab dock order, no sidebar, no Nocturne CSS, no Fraunces link, keyboard meta, original PDF counter source, first-open weekly offer once, offered saved, form, plan render, checked rows, confirm adds reminders, existing reminders kept, sheet closes, no duplicate titles, reopen prefill, `data-l` button inside a sheet runs, task edit sheet has `data-l`, dock navigation, drawer opens with its items, no second prompt after reload, reminders persist, Planner weekly card, mobile no overflow, 4 mobile tabs, short viewport hides dock and AI input stays reachable, dock returns at normal height, no runtime exceptions).
- `tests/backup.test.js` 29/0, `tests/memory-restore.test.js` 9/0. Inline scripts: 9, syntax errors 0. Style blocks: 13, unbalanced 0.
- Not checked again after restoration: full AI/PDF document test and the full 100-check mobile suite from the Nocturne pass. Those suites exercised Nocturne CSS behaviour that is no longer present. The original app code for AI and PDF is unchanged except the reverted counter text.


## Independent review correction — 2026-12-18
The earlier report's frontend hash and verification status predate the later keyboard-accessibility edit. Review found a missing closing script tag between `weeklyCheckin` and `kbdAccess`, which made the combined inline block syntactically invalid. The tag was inserted and the two scripts now parse independently. Current frontend and `backups/index.redesigned.html` are identical at SHA-256 `d691826b3c1948db91b8ab9d883359b33d82d8174a29ca629936f78b3ea722e5`; `backups/index.original.html` remains unchanged at `f1696f7aa74cda733d9686406e42d7315df8198a98d67efa9b7e3026e2a494da`. Browser runtime and live AI/PDF integrations were not verified in this review. See `REVIEW_REPORT.md` for the complete results.
