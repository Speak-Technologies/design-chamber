# Phase 4 WP-S-E: the UI contract (asset groups, media, cover)

The backend of WP-S-E is built (PR 5, `feat/p4-5-canvas-depth`). This page is what the UI lane builds against.
Requirements: `phase-4-library-and-canvas.md` S1 to S5. Technical: `phase-4-library-and-canvas-technical.md` §L.
Not in this work package: the files view, Ask about this and component groups (WP-S-F).

No new route. Route count is unchanged.

## What the panel reads: `GET /systems/:id`

`SystemDetail` gains two optional fields (`src/shared/types.ts`):

```ts
assetGroups?: SystemAssetGroup[];   // in the order to show them
cover?: SystemCover;

type SystemAssetGroup = { id: string; name: string; tile: 's' | 'm' | 'l'; virtual: boolean; items: SystemAssetItem[] };
type SystemAssetItem = { file: string; kind: 'picture' | 'video' | 'pdf'; bytes: number; pages: number | null };
type SystemCover = { name: string; description: string | null; plates: { name: string; value: string }[]; logo: string | null; updated: IsoDate };
```

- **Virtual groups.** `virtual: true` marks a group nothing has written yet:
  - `logos` ("Logos"): the logos, while `system.json` has no `assetGroups`. Nothing is rewritten until the user changes a group.
  - `_other` ("Other", always last): files in `assets/logos/` or `assets/media/` that no group lists. It is never saved: leave it out of a save.
- `file` is relative to the system folder (`assets/logos/x.svg`, `assets/media/x.mp4`). `pages` is a PDF's page count, null when it couldn't be counted.
- An empty `assetGroups` means no logos and no media: show the empty state.
- `cover.plates` are up to 6 colour tokens with a plain light value (brand group first). `cover.logo` is the first picture of the Logos group. `cover.description` is the description given at creation, else the overview's first non-heading line (≤160 characters), else null.
- Group problems (a missing file, a bad name, a duplicate) come in `detail.problems` with `entry: "assetGroups[n]…"`.

## Changing groups: `POST /systems/:id/edits` `op: 'save'`

```ts
{ op: 'save', stamps: { systemJson: detail.stamps.systemJson }, assetGroups: AssetGroupInput[] }
type AssetGroupInput = { id: string; name: string; tile: 's' | 'm' | 'l'; items: string[] };
```

- **Full replacement**, in the order shown. Send every group the user keeps (the virtual `logos` group too, with its id, once the user changes anything). Never send `_other`.
- Can ride with `tokens`, `meta` and `texts` in one save. `stamps.systemJson` is required. A system with no `system.json` can't save groups (422, the unreadable sentence; logged as KI-133).
- New group id: `newAssetGroupId(name, takenIds)` from `src/shared/asset-groups.ts` (the panel may import it).
- Rules (`checkAssetGroups`, shared, so the panel can check before sending):
  - at most 24 groups;
  - a name is 1 to 40 characters on one line, no invisible or bidi characters, unique ignoring case;
  - an item is a picture in `assets/logos/`, or a picture, MP4, WebM or PDF in `assets/media/`, in the system, in one group only.
- Deleting a group drops its files into Other. No file is ever removed by a save.
- Answer: the normal `SystemEditResponse` (a version first, **Undo**). The agent's hand-edit list gets one line, such as `the asset groups (renamed "Logos" to "Brand marks"; added "Shots")`.

| Status | `error` | Sentence (shown as is) |
|---|---|---|
| 400 | `bad-request` | The usual bad-edit sentence (wrong shape, unknown key, no `systemJson` stamp) |
| 409 | `stale` | "Acme changed while you were editing. Nothing was saved." (**Reload and try again**) |
| 409 | `stale` | "A file in these groups is no longer in this design system. Reload and try again." |
| 422 | `invalid` | "A design system holds up to 24 asset groups." |
| 422 | `invalid` | "A group name is 1 to 40 characters on one line, with no invisible characters." |
| 422 | `invalid` | "Another group already has that name." |
| 422 | `invalid` | "A file can be in one group only." |
| 422 | `invalid` | "Design Chamber couldn't read those groups. Nothing was saved." |
| 422 | `read-only` | The repo sentence: "Acme lives in shop. Change the values there, or ask the agent here." |

## Adding a file: `POST /systems/:id/assets`

```ts
{ uploadId, name, kind: 'font' | 'logo' | 'source' | 'media', group?: string }
→ { asset: { file, kind, bytes, group?: string | null }, refused: null }
```

- `kind: 'media'` puts a picture (SVG, PNG, JPEG, WebP, GIF), an MP4 or WebM video, or a PDF in `assets/media/`. `group` (an id, logos and media only) files it at the end of that group. Without `group` it shows in Other.
- Filing a logo or media file in the virtual Logos group writes that group with every logo in it.
- **Upload path.** Video and PDF are sent **staged on disk**: `POST /uploads { total, encoding: 'base64', purpose: 'media' }`, then the chunks (each under 60,000 characters), then this call. Pictures may use the in-memory upload. A staged upload is taken only as `kind: 'media'`.
- Limits: pictures 10 MB, video and PDF 32 MB, 1,000 files and 256 MB per system. At most 2 media uploads open at once.
- `group` in the answer is the id it was filed in, null when it went to Other. It is only present for media or when a group was asked for.

| Status | Sentence |
|---|---|
| 409 | "That group is no longer in this design system. Reload and try again." (nothing written) |
| 409 | "Other files are still uploading. Wait a moment and try again." (a third staged upload) |
| 409 | "That upload was made for something else. Add the file again." |
| 413 | "That file is larger than the 32 MB Design Chamber takes for a video, PDF or picture." (at `POST /uploads`) |
| 422 | "launch.mp4 isn't a real MP4 file." (content does not match the name; a renamed `.mov` or `.mkv` too) |
| 422 | "huge.png is too large. Pictures can be up to 10 MB." / "Videos can be up to 32 MB." |
| 422 | "face.woff2 can't go in an asset group. Use a picture, an MP4 or WebM video, or a PDF." |
| 422 | "clip.mp4 is a video. Add it to an asset group." (a video sent as a logo or source) |
| 422 | "launch.mp4 would take this design system over 256 MB of files." |
| 422 | The repo sentence (`read-only`); the staged file is removed |

The name the user gave is a suggestion only: the answer's `file` is the name used. A file already there is never replaced.

## What the board and the living page show (service-drawn, no UI work)

- **Board** (generator 12): once a group is written or a media file is in, Brand & marketing shows each group under its name, as a grid with small (120 px), medium (180 px) or large (320 px) tiles. Logos keep their card and entry key. A video plays muted and looping (paused under reduced motion, with controls) up to 32 MB of video per board; past that the card says "Not played here: the board plays up to 32 MB of video." A PDF is a card with "PDF, 12 pages". A system with only logos keeps its old Logos grid.
- **Living page:** the same groups; a video is its first frame as a picture ("Video, first frame"), never a video element, or "This video plays on the board. No still of it could be made." The header shows the cover: the logo, up to six colour plates, and the description.

## Harness fake

`test/ui/visual/fake-systems.ts` answers both routes with the shared rules: every system with logos starts with the virtual Logos group, a media upload lands in its group or Other, and a save with `assetGroups` is checked with `checkAssetGroups`. Seed a scenario's groups by saving through the fake.
