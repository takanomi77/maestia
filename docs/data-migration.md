# MAESTIA data preservation and migration

Status: Milestone 1 candidate. No user data has been moved by us. The import
code is written and reviewed, but the browser tests are not run yet.

## The rule: storage belongs to an origin, not to a project name

A browser keeps site data per origin. An origin is scheme + host + port. For
example `https://takanomi77.github.io:443`.

So these two addresses share one storage area, because they share one origin:

- `https://takanomi77.github.io/maestia/`
- `https://takanomi77.github.io/maestia/index.html`

These do not share storage, because the host differs:

- `https://takanomi77.github.io/maestia/`
- `https://cdn.jsdelivr.net/gh/takanomi77/maestia@<hash>/index.html`

And a file opened as `file://...` on a phone has a third, separate storage area.

Renaming a file, renaming a folder or giving the app a new name moves nothing.
Two pages on the same origin see the same three keys. Pages on different origins
see nothing of each other. This is a browser safety rule, not a limit of our code.

MAESTIA reads and writes three keys, with the same schemas as before:

- `maestia2.tasks` — `{text,date,done}`
- `maestia2.notes` — `{title,text,date}`
- `maestia2.cards` — `{front,back}`

## Case A: the old app ran on the same origin

If your work was saved at `https://takanomi77.github.io/maestia/...`, then serving
the new build from that same origin keeps every key, every schema and every
record. Nothing is copied and nothing is converted.

1. Open the old app. Use Your data > Download my data. Keep the file.
2. Merge `milestone-1` into `main` so `index.html` is served on that origin.
3. Open the app. Tasks, notes and cards appear because the keys did not change.
4. Reload once. The same records must still be there.
5. If anything looks wrong, use Your data > Choose a file with the file from step 1.

## Case B: moving data from the old origin to the preview

The preview address and the old address are different origins, so the data does
not travel by itself. Carry it by file, on the same phone and the same browser.

1. Open the **old** app at its original address. Go to its data export, or use
   Your data > Download my data if that build has it. Save the JSON file to
   Files or Drive.
2. Open the **preview** address in the same browser.
3. Go to Your data > Choose a file. Pick the JSON file.
4. Read the preview panel:
   - **New records** — records that are not here yet.
   - **Exact copies** — records that match a stored record in every field.
5. Press **Add new records**. This keeps everything already here and adds the rest.
   If the file holds records that look like exact copies but are real separate
   items, press **Add all, including exact copies** instead. Nothing is deleted
   in either case.
6. Reload. Open Planner, Notes and Flashcards. Every old record must still be there.
7. Export again. The new file must hold the old records plus the new ones, and
   no duplicates that you did not choose.

Do not clear site data for an origin until the export file is saved in two places.

## What the export contains

One JSON file, written by Your data > Download my data:

```json
{
  "app": "maestia",
  "schema": 2,
  "exportedAt": "2026-12-11T00:00:00.000Z",
  "tasks": [{"text": "Read chapter 4", "date": "2026-12-12", "done": false}],
  "notes": [{"title": "Cell theory", "text": "All cells come from cells.", "date": "..."}],
  "cards": [{"front": "Mitochondria", "back": "Energy for the cell"}]
}
```

All three collections are always present. `exportedAt` is an ISO timestamp.

## Import rules

- Accepted shapes: `{tasks,notes,cards}` or `{keys:{tasks,notes,cards}}`.
- The whole file is checked before the first write. Any failure stops the import
  and writes nothing.
- Rejected without a write: invalid JSON, a top level that is not an object, a
  collection that is not a list, a record that is not an object, a task with no
  text, a card with an empty side, a field of the wrong type.
- Unknown extra fields are dropped. Stored records keep the original schema.
- Missing fields get the old safe values: task `date:''`, task `done:false`,
  note `title:'Untitled note'`, note `date:''`.
- A record is an **exact copy** only when every field is equal to a stored record.
  Two tasks with the same text and the same date but a different `done` flag are
  two records, and both are kept. Records inside the new file are never compared
  with each other, so two identical tasks in one file both arrive.
- A collection absent from the file is not written. A missing key stays missing.
  An empty list in the file adds nothing and does not create the key.
- No `localStorage.clear()`. No key rename. No deletion of user records.

## What happens when a write fails

A browser gives no transaction across keys. Each key is written on its own, so a
write can fail after an earlier key succeeded. The import reports one of three
states, and never more:

1. **Complete** — every write succeeded and was read back and compared.
2. **Rolled back** — a write failed, the snapshot was written back, and all three
   keys were read back and compared with the snapshot.
3. **Recovery needed** — the restore could not be verified. The app stops all
   writes and opens the recovery panel.

The app never says that stored data is unchanged unless it read the values back.

## The three recovery files

Each file has its own button. A failed or cancelled download does not affect the
other two. The panel stays open until you press Close.

1. `maestia-import-original-<timestamp>.json` — the file you chose, byte for byte.
   The text is copied into memory when the file is read, so this does not depend
   on the file input after a reload.
2. `maestia-merge-intended-<timestamp>.json` — header `"dataset":"intended-merge"`.
   What the import tried to write. It is not a reading of storage.
3. `maestia-storage-observed-<timestamp>.json` — header `"dataset":"storage-observed"`.
   Read back from storage after the failed rollback. A key that reads as empty is
   written as `"absent"`. If storage cannot be read at all, this file is not
   offered and the panel says so.

Known limit: the page cannot see whether a download reached your phone. If no file
appeared, tap the button again before you reload.

## What we will not do

- No automatic deletion of the old origin data or the old file.
- No silent schema migration that drops fields.
- No invented records, counts or test results.

## Still open

- Browser tests at 390px and 1440px are not run yet.
- Live values on the user's device have not been inspected. The inventory in
  `baseline/maestia2-key-inventory.json` describes schemas only.
