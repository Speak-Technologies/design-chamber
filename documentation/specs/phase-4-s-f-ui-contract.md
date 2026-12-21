# Phase 4 WP-S-F: the UI contract (Files, Ask about this, component groups)

The backend of WP-S-F is built (PR 5, `feat/p4-5-canvas-depth`). This page is what the UI lane builds against.
Requirements: `phase-4-library-and-canvas.md` S2 to S4. Technical: `phase-4-library-and-canvas-technical.md` §L, §E row 6.

No new route: `GET /systems/:id/files` was a T0 stub and is now built; route count stays 172. Removing files is a new
op on the existing `POST /systems/:id/edits`, and Undo is the existing `POST /systems/:id/edits/:eid/undo`.

**S3 Ask about this is UI only** (§L): every panel row's ⋯ and Alt+Enter put a chip in the system ask bar, up to 10.
Nothing on the service side changed for it.

## The Files view reads: `GET /systems/:id/files`

```ts
type SystemFilesView = {
  files: SystemFileRow[];                 // path order; at most SYSTEM_FILES_MAX (1,000)
  totals: { files: number; bytes: number; maxFiles: number; maxBytes: number }; // "212 files, 48 MB of 256 MB"
  cut: boolean;                           // more files than were listed: show SYSTEM_FILES_CUT_SENTENCE
  readOnly: boolean;                      // repo-backed: no Move to trash at all
};
type SystemFileRow = {
  path: string;                           // system-relative, "/" separated: "assets/logos/mark.svg"
  kind: 'font' | 'logo' | 'icon' | 'picture' | 'video' | 'pdf' | 'source' | 'reference' | 'other';
  bytes: number;
  stamp: { size: number; mtime: IsoDate | null };   // send it back unchanged in files-trash
  uses: SystemFileUse[];                  // empty: nothing in the system uses it
  usedBy: { slug: string; title: string }[];        // designs whose copy carries it, ≤ 20, title order
  usedByCount: number;                    // all of them ("and 14 more")
  movable: boolean;                       // false: show the row, no Move to trash (name the trash refuses, or over 64 MB)
};
type SystemFileUse =
  | { kind: 'font'; family: string }
  | { kind: 'logo'; variant: string }
  | { kind: 'icon'; name: string }
  | { kind: 'group'; group: string; name: string; position: number }   // position from 0; the virtual Logos group counts, Other never
  | { kind: 'token'; name: string }
  | { kind: 'example'; entry: 'component' | 'pattern' | 'brand'; id: string; name: string };
```

- Errors: 404 "That design system is no longer in your Designs folder."; 400 `bad-path` for a bad id.
- Only names, sizes and times. Never put `path` or a name into markup: they are agent-written (bidi controls, `<`, any
  unicode). Render as text.
- Left out by the service: dot names, temp files, links and junctions, anything deeper than 6 folders.
- Constants and sentences to import from `src/shared/system-files.ts`: `SYSTEM_FILES_CUT_SENTENCE`,
  `SYSTEM_FILES_TRASH_MAX` (100), `SYSTEM_FILE_USED_BY_SHOWN` (20), `usedFilesQuestion(files)` (the same ask sentence
  the service answers, if the panel wants to ask before the first try), `systemFileKindOf(path)`.

## Move to trash: `POST /systems/:id/edits` `op: 'files-trash'`

```ts
{ op: 'files-trash', files: { path: string; stamp: { size: number; mtime: IsoDate } }[], confirmUsed: boolean }
// 200: SystemEditResponse (edit.id for Undo, edit.label "Moved mark.svg to the trash" / "Moved 3 files to the trash")
```

The flow:
1. Send with `confirmUsed: false`. If any file is still used, the answer is **409 `conflict`** with the question as
   `message`, and nothing moved:
   - one file: "mark.svg is the Logos group's first item. Remove it anyway?" (plus "It's used in 2 more places." when
     there are more uses). The name is the file's own, never capitalised.
   - several: "2 of these files are still used in this design system. Remove them anyway?"
2. Show the question with **Remove anyway** and **Cancel**. On Remove anyway send the same files with `confirmUsed: true`.
3. On 200, reload the view (`GET /systems/:id/files`) and the detail; show the usual Undo toast for 30 minutes
   (`POST /systems/:id/edits/:eid/undo`, the existing system Undo).

Other answers (show `message` as it is):

| Status | When | Sentence |
|---|---|---|
| 409 `stale` | a file changed, moved or was renamed since the view (size, time or exact name) | "A file changed or moved while you were looking. Nothing was moved. Reload and try again." |
| 400 | 0 files, over 100, a file twice, a bad stamp, an unknown key | "Design Chamber couldn't read that request. Nothing was moved." / "Move up to 100 files to the trash at a time." |
| 422 `invalid` | a path the trash refuses (outside assets/ and sources/, device name, trailing dot or space, `:`) | "Design Chamber won't move a file with that name. Rename it in your file manager first." |
| 422 or 400 | a link put there since the view (the view never lists one) | "This file is a link, so Design Chamber can't edit it here. Ask the agent instead." (or the bad-path sentence) |
| 413 | a file over 64 MB | "<name> is too large for Design Chamber to move. Remove it in your file manager." |
| 422 `read-only` | repo-backed system | "Acme lives in shop. Change the values there, or ask the agent here." |

**The notice on a 200: `edit.detail`.** Show it with the Undo toast whenever it is there, as it is. It is set when:

| `edit.detail` | When |
|---|---|
| "This design system is too large to keep a version, so Undo covers the latest move for 30 minutes. After that, the files stay in the trash in your Designs folder." (`SYSTEM_FILES_NO_VERSION_NOTICE`) | the system is over 1,000 files or 100 MB, so no version was taken (`version` is null); Undo works |
| the same, plus "system.json still lists them because it is too long to change with Undo. The agent will be asked to take them out." (`SYSTEM_FILES_NO_VERSION_JSON_KEPT_NOTICE`) | as above, and system.json is over 262,144 characters, so it was left as it was |
| "This design system is too large to keep a version, and Undo couldn't be saved. The files are in the trash in your Designs folder." (`SYSTEM_FILES_NO_VERSION_NO_UNDO_NOTICE`) | no version and the Undo record couldn't be written (`undoable` false) |
| "Restore 'Before your edits' from Versions to undo." | a version was taken but Undo couldn't be kept (system.json over 262,144 characters) |

The sentences are exported from `src/shared/system-files.ts`; prefer showing `edit.detail` over matching them.

Undo of such a move (`POST /systems/:id/edits/:eid/undo`) works even while the system is still over the limit; its
answer then has `version: null`. Only the Undo of a move runs without a version: the Undo of any other change in a
system over the limit answers 422 "Couldn't save a version first, so nothing was changed. This design system is too
large to keep a version (more than 1,000 files or 100 MB)." A system keeps Undo for its 10 most recent changes within
30 minutes, fewer when the edits file passes 1 MiB (KI-168); the panel offers Undo for the latest move only.

What the service does on 200: a version of the system first (none when the system is too large to keep one, see above); the files go to `<root>/.trash` under safe names; each
file's own font, logo and icon entries and asset group places leave `system.json` (other keys untouched); one ledger
line per file for the agent. Undo brings back the files under their own names and `system.json` as it was; it answers
409 when a new file took the old name.

## Component groups: `GET /systems/:id` and `op: 'save'`

`SystemDetail` gains `componentGroups?: SystemComponentGroup[]` (`src/shared/types.ts`):

```ts
type SystemComponentGroup = { id: string; name: string; virtual: boolean; components: string[] };  // component ids
```

- **Empty list** (no `componentGroups` in `system.json`): no groups. Show the components as the one list they were.
- Otherwise the groups in order, then `_other` ("Other", `virtual: true`, last) with the ungrouped components, when
  there are any. Never save `_other`.
- Group problems come in `detail.problems` with `entry: "componentGroups[n]…"`.

Saving (full replacement, in the order shown; rides with `tokens`, `meta`, `texts` and `assetGroups` in one save):

```ts
{ op: 'save', stamps: { systemJson: detail.stamps.systemJson }, componentGroups: ComponentGroupInput[] }
type ComponentGroupInput = { id: string; name: string; components: string[] };
```

- `[]` removes every group. `stamps.systemJson` is required (400 without it).
- New group id: `newAssetGroupId(name, takenIds)` from `src/shared/asset-groups.ts`.
- Rules (`checkComponentGroups(groups, componentIds)` in `src/shared/component-groups.ts`, so the panel can check
  before sending): at most 24 groups ("A design system holds up to 24 component groups."); names 1 to 40 characters,
  one line, unique ignoring case (`COMPONENT_GROUP_NAME_SENTENCE`, `COMPONENT_GROUP_NAME_TAKEN`); a component in one
  group only ("A component can be in one group only."); a component that is gone is 409 `stale` ("A component in these
  groups is no longer in this design system. Reload and try again.").
- A stale stamp is the usual 409 "Acme changed while you were editing. Nothing was saved."

The board draws the groups itself (each under its name, Other last, an empty group shows nothing). No UI work there.

## Harness fakes

- `src/guest/fakes/systems-files.ts` answers `GET /systems/:id/files` in the guest fake service: `acme` (six files,
  `assets/logos/mark.svg` used twice and carried by two designs) and `calm` (read only). `fakeFileRow(path, bytes,
  more)` builds a row; the returned `views` map lets a test change them.
- `files-trash` and `componentGroups` saves go through `POST /systems/:id/edits` in `test/ui/visual/fake-systems.ts`
  (UI lane): to fake them, check `componentGroups` with `checkComponentGroups`, and for `files-trash` answer 409
  `conflict` with `usedFilesQuestion(...)` when `confirmUsed` is false and a file has uses, else drop the rows.
