# WP-C6 for the UI: Link to..., Show links, Play from here, Find and replace

What the backend half of WP-C6 gives the page, so the find bar, the link picker, connectors and Play from here can be
built against it without reading the service. Design decisions are in
`phase-4-library-and-canvas-technical.md` AD-H7 and threat T5; this page is the contract as built.

Both ops go through the one edit route, `POST /designs/:slug/edits` (no new route). Every refusal is an
`ApiErrorBody` whose `message` is a sentence the page shows as it is.

## Modules the page uses

| Module | What the page calls |
|---|---|
| `src/shared/find-text.ts` | `findInSource(text, find, options, locks)` per screen; `findInText(text, find, options)` per note; `findTextProblem(text, 'find' \| 'replace')` while the user types; `FIND_TEXT_MAX`, `FIND_MATCHES_MAX` |
| `src/shared/find-notes.ts` | `noteTextsOf(layout, design.notes)`: every note and sticky with the text it shows now and its wall |
| `src/shared/goto-edit.ts` | `destinationsOf(tree, file, screenIds)` for Show links and connectors; `GOTO_ATTRIBUTE` |
| `src/shared/walls.ts` (PR 5) | `resolveWalls`, `screensOfWall`, `screensByWall` for the scope |
| `src/guest/fakes/find.ts` | the harness fake runs the same planners with the same sentences |

## Find

1. **Scope.** This screen: one file. This wall: `screensOfWall(design.screens, resolveWalls(design, layout), wallId)`.
   All walls: every listed screen. A page: `index.html` only, no notes.
2. **Sources.** `GET /designs/:slug/source?screen=<id>` (or no `screen` on a page) per file. Keep each answer's
   `sha256`: it is that file's `base`. A file that answers an error is listed as "couldn't be searched", never
   silently skipped.
3. **Search.** `findInSource(text, find, { matchCase, wholeWord }, locks)` where `locks` are the selectors of
   layout.json `locks.elements` for that screen. It returns `matches` (raw `from`/`to`, the decoded `text`, the
   element index, its `selector` and `locked`), `capped` and `unreadable`.
4. **Notes** (canvas only). `noteTextsOf(layout, design.notes)`; for "this wall" keep a note whose `wall` is this wall,
   null, or not a wall of the design (the page shows those on every wall). Count with `findInText(note.text, ...)`.
   Keep layout.json's `sha` from `LayoutView` when any note matched.

### Counting rules (the service counts the same way)

- Visible text only: a text node whose parent has an explicit end tag and is not inert (`head`, `title`, `script`,
  `style`, `textarea`, `template`, `noscript`, `iframe` and the like) or foreign (`svg`, `math`). Never an attribute, a
  comment or CDATA.
- One text node at a time: a match never spans a tag, a comment or a stray end tag. "Sign <b>in</b>" is not "Sign in".
- References are decoded first: "&" finds `&amp;` and `&#38;`. A text node holding a reference that can't be decoded
  is skipped and counted in `unreadable` (say "N places couldn't be read").
- Whitespace as the browser shows it: any run of spaces, tabs or line breaks (CRLF too), or a no-break space, is one
  space, in the source and in the query.
- Literal: no patterns. `.*` finds a dot and a star.
- Match case off folds with a plain one-to-one lower case, no locale: `I` finds `i`, never `ı`; `İ` finds only `İ`;
  `ß` never finds `ss`. The query is tried as typed, NFC and NFD, so `é` finds `e` + combining accent and back. A
  match never stops before a combining mark or a joiner.
- Whole word: the characters on both sides are not letters, digits, marks or `_`.
- Locked: a match inside a locked part (the lock's own part or any part inside it) is listed with `locked: true`.
  Show it, but Replace all leaves it, and `expectCount` must not count it.
- Bounds: `capped: true` past 10,000 places or a fixed amount of work. Say "More than 10,000 places. Narrow the
  search." and offer no Replace all.

### Refusals while typing (`findTextProblem`)

| Result | Show |
|---|---|
| `'empty'` (find is blank) | nothing to search |
| `'long'` (past 5,000 characters) | "That's too long to find or replace here. Ask the agent instead." |
| `'characters'` (a control other than tab, a line break, a bidi control, a broken surrogate) | "That text has characters that can't be saved." |

An empty replacement is allowed: it deletes the matched text.

## Replace all: op `replace-text`

```ts
{ op: 'replace-text',
  files: { file: string; base: string }[],   // design-relative: 'screens/<id>.html', 'index.html' (page), 'layout.json'
  find: string, replace: string, matchCase: boolean, wholeWord: boolean,
  expectCount: number,                        // the unlocked places the page showed, screens and notes together, at least 1
  notes: string[],                            // ids of the notes that matched (canvas only)
  at?: { file: string; index: number } }      // Replace one place; leave it out for Replace all
```

- Send only files with at least one unlocked match, each with the `sha256` it was searched at. Send `layout.json` with
  `LayoutView.sha` when `notes` is not empty and layout.json exists (leave it out when there is none yet).
- At most 121 files and unique; at least one file or one note.
- The service reads every file again, refuses any whose sha256 is not its `base`, finds again with the same rules,
  and refuses unless the total equals `expectCount`. Then it writes each file in order as a compare-and-swap; if any
  write fails, the ones done are rolled back. **Whole or nothing.**
- Answer: `edit.label` is `Replaced "<find>" with "<replace>" in N places`; `edit.detail`, when present, says how many
  locked places were left ("1 place in locked parts was left as it was."). `edit.files` lists every file written.
  `stamps.file` is only the last file's sha256, so **search again** after a Replace all (and after its Undo) rather
  than reusing bases.
- One version, one Undo, one ledger line for the agent: `Replaced "x" with "y" in N places on M screens` (or "in
  notes on the wall" when only notes changed).

### Replace all sentences

| Status | Sentence | When |
|---|---|---|
| 409 | A file changed since you searched. Search again; nothing was replaced. | a base moved, the count moved, a note is gone, or another Replace won the race |
| 413 | That's more than 10,000 places. Replace on fewer screens, or ask the agent. | too many places |
| 413 | That's too much text to undo in one step. Replace in fewer screens at a time, or replace one place at a time. | the Undo would take more than 128 KB in `.chamber/edits.json` (half its cap, so earlier Undos keep their room): about 1,000 places of short text, or less when the places are long. Checked before anything is written |
| 413 | Replacing would make a screen too large to edit here. Nothing was replaced. | a screen would pass 2,000,000 characters |
| 413 | Replacing would make a note longer than it can be. Nothing was replaced. | a note past 2,000 or a sticky past 500 characters |
| 422 | Replacing would leave a note empty. Notes can't be empty, so nothing was replaced. | |
| 422 | Design Chamber couldn't replace this text exactly. Nothing was replaced. Ask the agent to make this change. | the result would read differently (a replacement next to a stray `&` or `<` that would join into markup) |
| 422 | Your arrangement couldn't be read, so notes can't be changed here. Nothing was replaced. | layout.json unreadable and notes sent |
| 413 / 422 | the text editor's file sentences | a screen past the size cap, not UTF-8, or a link |
| 400 | Design Chamber couldn't read that edit. Nothing was saved. | a body the page should never send |

## Replace one place: the same op with `at`

- `at.file` is the screen file (or `index.html` on a page) and `at.index` the place's position in that file's
  `findInSource(...).matches`: document order, **locked matches counted**, so it is the index into the list the page
  already holds. Send `files` with that one file and its `base`, `notes: []` and `expectCount: 1`.
- The service checks the base (409 stale if the file moved), finds again, and replaces only the match at `index`,
  written as text and re-scanned. One version, one Undo, one ledger line (`... in 1 place on 1 screen`).
- Notes have no single-place Replace: the user edits the note itself, or uses Replace all.
- After it, search again: every later place in that file has moved.

| Status | Sentence | When |
|---|---|---|
| 409 | A file changed since you searched. Search again; nothing was replaced. | the file's sha256 is not `base` |
| 422 | That place isn't there any more. Search again; nothing was replaced. | no match at `index` in the same bytes (another query or options than the search) |
| 422 | This part is locked. Unlock it to change it. | the match is in a locked part |
| 400 | Design Chamber couldn't read that edit. Nothing was saved. | `index` not a whole number from 0 to 9,999, other keys in `at`, `at.file` not the one file sent, `layout.json`, notes sent, or `expectCount` not 1 |

## Link to... and Remove link: op `goto`

```ts
{ op: 'goto', screen: string, base: string, target: ElementTarget, to: string | null }
```

- Canvas only. `screen` is the screen being edited, `base` its source sha256, `target` the bridge's `ElementTarget`
  for the chosen part, `to` a screen id of this canvas (null removes the link).
- Writes `data-dc-goto="<id>"` on that element's start tag, nothing else in the tag moves; null removes the attribute.
- Answer: `Linked to <Screen> in <Screen>` or `Link removed in <Screen>`; `stamps.file` is the new base.

| Status | Sentence |
|---|---|
| 422 | Links to screens work on a canvas. |
| 422 | That screen isn't on this canvas any more. Pick another one. |
| 422 | This part is locked. Unlock it to change it. (the part or a part around it is locked) |
| 422 | This part already links there. Nothing was saved. |
| 422 | This part has no link to remove. Nothing was saved. |
| 422 | This link is written in the page itself, so it can only be changed by the agent. Ask the agent. (an `<a href>` to a screen) |
| 422 | This part is made or moved by a script, so it can't be edited here. Ask the agent. |
| 422 | This part can't take a link. Pick another part. |
| 409 | This file changed while you were editing. Nothing was saved. |

## Show links and connectors

`destinationsOf(scanHtml(text), 'screens/<id>.html', screenIds)` lists, in document order, each element with a
`data-dc-goto` (`kind: 'goto'`, `to` its screen, or null when that screen is gone) and each `<a>` or `<area>` whose
href reaches a screen of this canvas (`kind: 'href'`). Each has the element index and its `selector`; draw the
connector from the frame's rect for that selector (`inspect`) to the target board. An `href` link is the agent's:
show it, but Remove link answers "Ask the agent".

## Play from here

No backend. The bridge already turns a click on `[data-dc-goto]` (checked before an href on the same element) into
`{ kind: 'navigate', href: 'screens/<id>.html' }` (`classifyGoto`, `src/guest/bridge/links.ts`). On the page in Play
mode, when that id is a screen on the open wall, move the camera to its placed box instead of swapping the frame
(AD-H7). A screen on another wall, or the rail, swaps the frame as today.

## Undo

Both ops are one Undo. A Replace writes each file once, and its Undo keeps only what each place held before (its
raw text and where the new text sits), never the file around it, so a realistic Replace all (30 screens, 200 places,
about 26 KB) stays undoable and the earlier Undos are kept. Undo of a Replace all puts back every file and layout.json byte for byte, as long as nobody
changed them since; if one did, the usual "changed since" Undo refusal applies to the whole edit.
