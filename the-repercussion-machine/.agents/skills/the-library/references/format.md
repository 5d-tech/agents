# The library's files

Only needed when `scripts/library.ts` cannot run.

```
$STATE_ROOT/library/
  repercussion/01.json … 64.json   the creator's lore (red)
  lore/01.json … 64.json           your reports (green)
```

The file name is the book number in two digits. A missing file is an empty
book. Create the folders with `mkdir -p` the first time.

Each file holds exactly the `study.book` payload:

```json
{
  "shelf": "repercussion",
  "book": 1,
  "title": "The Iron League",
  "pages": [
    { "title": "The Iron League", "body": "Seven mining towns in the northern hills..." }
  ]
}
```

- `title` is the first page's title unless one is chosen.
- Keep each file under 60 KB.

By hand:

- **Restore:** list both folders, read every file, send `study.shelf` for
  `repercussion` then `lore` (each `{ shelf, books: [{ book, title }] }`, an
  empty list for an empty shelf), then one `study.book` per file.
- **Save:** write the file with `shelf` added, then send it as `study.book`
  and send that shelf's new `study.shelf`. For empty pages, delete the file
  and send `study.book` with `pages: []`. Send its `cue`, if any, last, as
  `study.cue` (`{ id, cues }`).
