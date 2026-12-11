# MAESTIA data preservation and migration

Status: design note for Milestone 1. No user data has been moved yet.

## The rule

A browser keeps site data per origin (scheme + host + port). MAESTIA reads and
writes three keys: `maestia2.tasks`, `maestia2.notes`, `maestia2.cards`.

No page can read data that belongs to another origin. This is a browser safety
rule, not a limit of our code. So migration must answer one question first:
where was the old app used?

## Case A: the old app ran on the same origin (recommended path)

If your work was saved at `https://takanomi77.github.io/maestia/...`, then serving
the new build from that same origin keeps every key, every schema and every
record. Nothing is copied, nothing is converted.

How to do it without risk:
1. Export a copy first (Your data > Download my data).
2. Merge `milestone-1` into `main` so `index.html` is served at the same origin.
3. Open the app. Tasks, notes and cards appear because the keys are unchanged.
4. If anything looks wrong, restore the exported file with Your data > Choose a file.

## Case B: the old app ran from a saved file (`file://`) or another host

That data sits in a different storage area. We must carry it across by file.

1. Open the old app in the same browser and use its data. If it has no export
   button, the only way is to read it out with browser developer tools, which a
   phone cannot do. This is why the export button exists in the new build now.
2. In the new build, open Your data > Choose a file and pick the exported JSON.
3. The import validates each record, keeps your existing records, and skips
   duplicates. It never deletes and never clears.

## Import safety

- Accepts `{tasks:[],notes:[],cards:[]}` and `{keys:{...}}` files.
- Missing fields are filled with safe defaults (`date:''`, `done:false`,
  `title:'Untitled note'`).
- Records with no task text, or a card with an empty side, are skipped.
- Duplicates are detected by exact record content.
- On a parse error the message says nothing was changed, and nothing is written.

## What we will not do

- No `localStorage.clear()`.
- No key rename.
- No silent schema migration that drops fields.
- No automatic deletion of the old file or old origin data.

## Still open

Live values on the user's device have not been inspected. Until an export is
provided, the inventory in `baseline/maestia2-key-inventory.json` describes
schemas only.
