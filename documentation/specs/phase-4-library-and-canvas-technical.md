# Phase 4 technical design: library types, the free design canvas, design system gaps

Status: technical design (architect, 2026-12-19), branch `feat/phase-3`. Requirement specs:
`documentation/specs/phase-4-library-and-canvas.md` (V1 library types, V2 free canvas, V3 design systems; slices
L-1, S-A to S-F, C-1 to C-7) and `documentation/specs/phase-4-design-systems-audit.md` (items A1 to A8). Owner
answers: `docs/BRIEF.md`, "Owner decisions (2026-12-19, Phase 4, Phase 5 and Phase 5.5)": full hand styling (C-5a and C-5b)
ships; Claude's pages are **walls**; 40 screens per wall and 120 per canvas; no extra theme modes (notice only);
system limits 1,000 files, 256 MB per system, 32 MB per file for video and PDF.

This document owns the **Artifact type contract** (§A). The Data (`phase-4-data-technical.md`) and Whiteboard
(`phase-4-whiteboard-technical.md`) designs conform to it. §A is self-contained and was committed first.

House style follows `phase-2-5-technical.md` and `phase-3-technical.md`: numbered decisions, then contracts,
modules, threat model, tests and work packages. No production code: shapes and pseudocode only.

---

## A. Artifact type contract (shared with Data and Whiteboard)

### A.0 Verified ground

| Fact | Source | Consequence |
|---|---|---|
| A folder is a design when it has `design.json`, `.chamber/state.json`, `index.html` or a `screens/` folder | `src/service/root.ts:55-59` (`isDesignFolder`) | Any of these four files makes every shipped build treat the folder as a page or canvas |
| With no `state.json`, the kind is guessed from files (`index.html` → page, else canvas), and the agent's `kind` only wins when `normalizeKind` knows it | `src/service/store.ts:302`, `:307-308`; `src/shared/design-json.ts:126-130` | An unknown `kind` string is ignored and the folder becomes a canvas |
| Reconcile seeds `state.json` from that guess, then rewrites the `design.json` mirror when a service field differs; `kind` is compared through `normalizeKind(raw.kind) ?? raw.kind` | `store.ts:560-565`, `:461-462`; `design-json.ts:1213-1225`, `:1239-1262` | **A shipped build rewrites `"kind": "whiteboard"` to `"canvas"`, drops `entry`, adds `comments: []`, and writes `state.json` with kind canvas.** Traced: `store.ts:302` → `:564` → `:538` → `:461` → `mergeServiceFields`. The folder is a canvas from then on, also for newer builds, because `state.json` is authoritative (`design-json.ts:962-963`) |
| The list walks every slug-named folder and skips non-design folders | `store.ts:609-614` | A folder without the four design files is invisible to a shipped build: never read, never written |
| The watcher emits `added`/`files` for any slug folder; reconcile of a non-design folder ends in `not-found` and writes nothing | `src/service/watch.ts:94`, `:404`, `:482-485`; `store.ts:269-276`, `:529-532` | New-type folders are safe under shipped builds' watchers |
| `_systems` never matches `SLUG_PATTERN` | `src/shared/limits.ts:8` (`/^[a-z0-9][a-z0-9-]{0,62}$/`) | Systems keep their own home; type registry lists them from the systems store |
| File classes are one pure rule shared by versions, exports, watcher, checks, thumbnails | `src/shared/design-files.ts` (Phase 3 AD-8, in progress on this branch) | Each type extends file classes there instead of inventing its own walk |
| Guests reach the service only through the host's `serviceRequest`; the token stays in the host | `src/guest/service-client.ts:1-8` | Script running in our panel or page document can call every route and the host bridge (send to chat, start sessions). That is the asset a host-code editor must protect |
| Every host string reaches the DOM through `textContent` / `setAttribute`, never `innerHTML` | `src/ui/components/dom.ts:1-2` | The rule host-code editors inherit and a test now enforces (A.7) |
| Agent HTML renders only with `sandbox="allow-scripts"` | `src/guest/frame-doc.ts:7`, `:12` (`ARTBOARD_SANDBOX`) | Agent-written HTML inside a new type (a data app, a whiteboard embed) uses this same frame, nothing new |

### A.1 Decision: new types declare themselves in `artifact.json`, never in `design.json`

**Decision.** `design.json` `kind` stays `"page" | "canvas"` (and the read alias `"artifact"`) for ever. Every new
type is a folder under the Designs root whose contract file is **`artifact.json`**:

```
<root>/<slug>/
  artifact.json                     agent-written contract (A.2)
  .chamber/artifact-state.json      service-owned truth (A.2); never .chamber/state.json
  <type content files>              named by the type's own design (e.g. board.json, data files)
  assets/                           optional, type rules
  .versions/                        the existing version store, same format
```

A new-type folder must not contain, at its top level, `design.json`, `index.html`, a `screens/` folder, or
`.chamber/state.json` (the four markers of `isDesignFolder`). That single rule is what keeps every shipped build
from reading, reconciling and corrupting it (A.0 row 3).

Rejected: **`design.json` `kind` extension** (`"kind": "whiteboard"`). Every build released before Phase 4 rewrites
the kind to `canvas` on first sight (A.0, traced) and the folder stays a canvas after an upgrade. A sibling file is
the only declaration an old build cannot damage. Rejected: **a type field inside `.chamber/`** (the agent writes
the contract, `.chamber/` is service-owned and hidden).

**Precedence inside one folder** (pure, `classifyFolder` in `src/shared/artifact-types.ts`, new):

| Files present | This build | Why |
|---|---|---|
| `design.json` or another design marker, no `artifact.json` | a page or canvas, exactly as today | nothing existing changes |
| Design marker and `artifact.json` | page or canvas as today; warning `artifact-json-ignored` ("This folder has design.json, so artifact.json is ignored.") | an existing design never becomes inert because an agent wrote a stray file |
| `artifact.json` with a type this build knows, no design marker | that type | |
| `artifact.json` with an unknown but well-formed type id | **unknown-type card** (A.5) | newer build or a later type |
| `artifact.json` that is not JSON, too large, or has no usable `type` | unknown-type card, reason `unreadable`, type mark "Unknown" | |
| No `state.json`, `design.json` whose `kind` is a string that is not `page`, `canvas` or `artifact` after trim and lower-case | **unknown-type card**, nothing written | Phase 4 hardening: an agent that writes `"kind": "whiteboard"` into design.json by mistake is no longer turned into a canvas by this build. A design with a valid `state.json` keeps today's rule (state wins, P5) |

The hardening row changes behaviour only for a folder that has never been reconciled by any build (no
`state.json`): every existing design already carries a valid `state.json` (written on first reconcile,
`store.ts:538`), so no existing design becomes inert.

### A.2 The two files

**`artifact.json`** (agent-owned, schema `design-chamber/artifact@1`, ≤ `ARTIFACT_JSON_MAX_BYTES` 64 KiB; a type's
content lives in its own files, not here):

```ts
type ArtifactJson = {
  schema: 'design-chamber/artifact@1';
  type: string;             // ARTIFACT_TYPE_PATTERN /^[a-z][a-z0-9-]{1,23}$/
  title: string;            // 1..TITLE_MAX, as design.json
  updated?: IsoDate;
  systemChoice?: string;    // only for types with capability systems: 'copy' (A.3)
  folderRequest?: FolderRequest;  // same shape and rules as design.json (Phase 2.6 AD-16)
  // Unknown keys are preserved on every service write (same rule as design.json `extra`).
};
```

Read tolerantly (`parseArtifactJson`, pure, in `src/shared/artifact-types.ts`): invalid agent fields are dropped
with a `DesignWarning`, never fatal; unknown keys kept. The service writes `artifact.json` only for the user's
rename (title) and the `updated` bump, through the same compare-and-swap loop design.json uses
(`replaceDesignJson`, `store.ts:412-434`, generalised to take the file name), never over unparseable text.

**`.chamber/artifact-state.json`** (service-owned, `version: 1`), the `ServiceState` equivalent without the
design-only fields and **without a mirror** into `artifact.json` (the mirror exists for design.json's history;
new types do not need it, which removes the merge loop):

```ts
type ArtifactState = {
  version: 1;
  type: string;                    // fixed after creation (A.4 rule 4)
  created: IsoDate;
  brief: string;
  sessionId: string | null;
  projectDirectory: string | null;
  provisional?: true;              // seeded before artifact.json parsed, as P1/P2
  comments: TypedComment[];        // A.3 'comments' capability; [] otherwise
  systemDecision?: 'ask' | 'none' | 'system' | 'project';
  systemChoiceSeen?: string;
  systemChoiceProblem?: SystemChoiceProblem;
  folderRequestSeen?: string;
  folderRequestProblem?: { unknown: string[]; waiting?: true; reason?: 'write' };
};
type TypedComment = Omit<Comment, 'anchor' | 'screen' | 'viewport'> & {
  anchor: JsonObject;              // validated by the type's parseAnchor (A.4); ≤ ARTIFACT_ANCHOR_MAX_BYTES 4 KiB
};
```

Rules carried over unchanged from design.json (`docs/SPEC.md` §6.3): P1 (seed provisional from files when the
contract is missing or mid-write), P2 (adopt the agent's values once `artifact.json` parses), never write over an
unparseable contract, atomic temp-then-rename writes after `resolveInside`.

### A.3 Capability table

A type is one entry of `ARTIFACT_TYPES` (`src/shared/artifact-types.ts`, pure, imported by the service, the UI and
the `dc` CLI). A capability a type does not declare hides its control everywhere and its routes answer `409
unsupported` with the type's sentence ("Whiteboards don't have checks yet."); no control ever fails.

```ts
type ArtifactTypeId = 'canvas' | 'page' | 'system' | 'data' | 'whiteboard';   // grows by registration
type Surface = 'edit' | 'view' | 'none';
type ArtifactTypeSpec = {
  id: ArtifactTypeId;
  contract: 'design-json' | 'artifact-json' | 'system-json';
  name: { one: string; many: string };          // "Whiteboard", "Whiteboards"
  hint: string;                                 // tile second line, ≤ 40 chars
  mark: IconName;                               // src/ui/components/icons.ts name, drawn in host tokens
  order: number;                                // V1 rule: Canvas, Page, Design system, Data, Whiteboard, later
  shipped: boolean;                             // false hides tile, New entry, Type option (slice not shipped)
  capabilities: {
    create: { page: boolean; rail: boolean; phone: false | string };  // string = the "off" reason on a phone
    surfaces: { page: Surface; rail: Surface; phone: Surface };
    versions: 'turn+manual' | 'manual' | 'none';
    comments: 'element' | 'type-anchor' | 'board' | 'none';
    checks: 'design' | 'type' | 'system' | 'none';
    exports: readonly ExportKindName[];         // subset of Phase 3 kinds plus type kinds (A.6)
    present: boolean;
    handoff: boolean;
    systems: 'copy' | 'reads' | 'none';         // copy-on-link (canvas, page) | uses a system's tokens read-only | none
    thumbnail: 'render-html' | 'render-trusted' | 'plate' | 'none';
    projectsAndFolders: 'both' | 'project' | 'none';
    linkedChat: boolean;
    references: boolean;
    mentions: boolean;                          // @ mention and Work Status rows
    trash: boolean;
    rename: boolean;
  };
};
```

Filled for the existing types (values are today's behaviour; Data and Whiteboard fill their columns in their own
designs before their slices ship, A.8):

| Capability | Canvas | Page | Design system | Data | Whiteboard |
|---|---|---|---|---|---|
| contract | design-json | design-json | system-json | artifact-json | artifact-json |
| create (page / rail / phone) | yes / yes / yes | yes / yes / yes | yes / yes / yes | its design | its design |
| surfaces (page / rail / phone) | edit / edit / view | edit / edit / view | edit / view / view | its design | its design |
| versions | turn+manual | turn+manual | turn+manual (system versions) | its design | its design |
| comments | element | element | board | its design (type-anchor) | its design (type-anchor) |
| checks | design | design | system | its design | its design |
| exports | zip, html, png, wall, pdf, pptx | zip, html, png, pdf, pptx | tokens | its design | its design |
| present, handoff | yes, yes | yes, yes | no, no | its design | its design |
| systems | copy | copy | n/a (`none`) | **copy** (Data AD-D1, accepted A.11) | `none`, then `reads` from W5 |
| thumbnail | render-html | render-html | plate | render-trusted | render-trusted |
| projects and folders | both | both | project | its design | its design |
| linked chat, references, mentions | yes, yes, yes | yes, yes, yes | yes, no, no | its design | its design |
| trash, rename | yes, yes | yes, yes | yes, yes | yes, yes (required) | yes, yes (required) |

The Data and Whiteboard columns are filled in full in their designs (Data AD-D1, Whiteboard §3.1) and conform; the two
rows above are the ones this contract's first draft left open.

`trash`, `rename` and `linkedChat` are **required** for every `artifact-json` type (the library's ⋯ and Continue in
chat rely on them); a type that cannot offer them is a design defect, not a flag.

### A.4 How the service handles a type generically

One adapter per type on the service side (`src/service/artifacts/registry.ts`, new):

```ts
type ArtifactAdapter = {
  spec: ArtifactTypeSpec;
  /**
   * Extra file classes inside the folder. Default: designFileClass. `DesignFileClass` gains `incoming` (Data AD-D3, T0-D):
   * never versioned, exported, thumbnailed or a check trigger; the watcher hands it to the type. Only an adapter returns it.
   */
  fileClass?: (rel: string, foldsCase: boolean) => DesignFileClass;
  /** Summary facts from the type's own files, bounded reads only (≤ ARTIFACT_SUMMARY_READ_BYTES 1 MiB). Never throws. */
  summarize: (dir: string, state: ArtifactState, signal: AbortSignal) => Promise<ArtifactFacts>;
  /** Files to write for a new item (paths relative to the folder, contained), after artifact.json and the state. */
  scaffold: (input: { title: string; brief: string; now: IsoDate }) => { rel: string; bytes: Uint8Array }[];
  /** Validates one stored comment anchor; null drops the comment with a warning. */
  parseAnchor?: (raw: unknown) => JsonObject | null;
  /**
   * Trusted render for thumbnails, check pictures and `dc look` (A.6). No part = the thumbnail view. The HTML holds no
   * agent markup and no script; pictures, media and fonts only as `data:` URLs. Served as a trusted document (A.4 row
   * Thumbnails). `part` is the playbook PB-0 extension.
   */
  renderTrusted?: (dir: string, signal: AbortSignal, part?: LookPart) => Promise<{ html: string; width: number; height: number }>;
  /** What `dc look` can name for this type (playbook PB-0, C.3). */
  lookParts?: (dir: string, signal: AbortSignal) => Promise<LookPart[]>;
  /** Present when `checks: 'type'`. Run by the existing check engine shell (`runCheck`), in the CLI and the service. */
  check?: CheckAdapter;
  /** Present only to opt into media sharing in versions (A.4 row Versions). */
  versions?: { mediaRule?: 'link' };
};
/** Adopted from the whiteboard design (AD-26), with `only` and `inspect` added for Data (AD-D24). */
type CheckAdapter = {
  /** Files only, no browser; bounded by CHECK_STATIC_BUDGET_MS. Runs also when Chrome is missing. */
  static: (dir: string, signal: AbortSignal) => Promise<{ findings: CheckFindingData[] }>;
  /**
   * The parts to picture, plus what caps left out. `only` = the names given with `dc check --screen` or design_check's
   * `screens` (null = all); a type that has no such names, or does not know one, answers `refused` with its sentence
   * and the engine prints it and exits 2 (the whiteboard's `screens` refusal, Data's view names).
   */
  plan: (dir: string, signal: AbortSignal, only: readonly string[] | null) =>
    Promise<{ parts: LookPart[]; skipped: number; notes: CheckFindingData[] } | { refused: string }>;
  /**
   * Optional measure step per part, run on the loaded trusted document with today's `InspectPage`
   * (`src/service/check/render.ts:91`, isolated world, capture with clips), as the system check does. It returns
   * `InspectResult` (`render.ts:179`): measured findings and the PNGs it cut (Data cuts sections on measured row
   * boundaries). Absent = the engine takes one capture of the part at its width and height.
   */
  inspect?: (part: LookPart, page: InspectPage, signal: AbortSignal) => Promise<InspectResult>;
  /** Optional (added by the whiteboard check): how many parts one run draws. Absent = CHECK_ARTBOARDS_MAX. */
  partsMax?: number;
  /**
   * Optional (added by the whiteboard check): what the report records of the drawn parts, in plan order, instead of
   * one artboard each (a whiteboard keeps `artboards` empty and lists `render.board.pictures`). Absent = the
   * artboards as drawn.
   */
  record?: (drawn: readonly { part: LookPart; artboard: ArtboardCheck }[]) =>
    Pick<NonNullable<CheckReport['render']>, 'artboards' | 'board'>;
};
/** The envelope is the playbook PB-0's; every type's part carries at least these. */
type LookPart = { type: ArtifactTypeId; label: string } & JsonObject;
type ArtifactFacts = { pending: boolean; counts: { label: string; n: number }[]; warnings: DesignWarning[] };
```

| Concern | Generic rule | Existing code it extends |
|---|---|---|
| **List** | `GET /designs` keeps `designs: DesignSummary[]` for page and canvas only (so nothing that iterates designs meets another type) and gains `artifacts: ArtifactSummary[]` for every `artifact-json` folder, known or unknown. Systems keep `GET /systems`. The library model merges the three | `store.ts:599-626`; `DesignListResponse` (`api.ts:174`) |
| **Read** | `classifyFolder` (A.1) runs first for every slug folder; `artifact-json` folders go to `createArtifactStore` (new), designs to today's store | `store.ts:269-352` unchanged for designs |
| **Create** | One create function in the artifact store: slug minted like designs (`SLUG_PATTERN`, unique across all types, one namespace), writes `artifact-state.json`, then `artifact.json`, then `scaffold()` files, each atomic after `resolveInside`; refuses a type with `shipped: false` or `create.*` off. Two routes call it: `POST /artifacts` `{ type, title, brief, projectDirectory, sessionId? }` (made in Design Chamber, no chat) and `POST /chip` with `ChipBody.kind` widened to `DesignKind \| 'data' \| 'whiteboard'` (the New dialog and `/board`, `/data`: create, then the chip with the type's attached text from `rules-doc.ts`), as `POST /chip` creates a design today (`api.ts:336-346`) | `store.create` (`store.ts:633`) slug rules; `POST /chip` |
| **Watch** | No new watcher. Events for any slug folder already arrive (`watch.ts:94`, `:404`). The artifact store reconciles `added` and `files` events for its folders (P1/P2 adoption, the `folderRequest`/`systemChoice` acts), using the type's `fileClass` for "agent writing" and thumbnail triggers (`touchesDesign`) | `watch.ts`, `design-files.ts` `touchesDesign` |
| **Versions** | The version store is file-based on a folder (`versions.ts:93`, `:156`, `:253`). It gains a `VersionTarget = { dir, fileClass, liveState }` resolved through the registry instead of `store.get` (`versions.ts:609-612`); format of `.versions/` unchanged; tracked set = files the type's `fileClass` calls `design` (so `.chamber/**`, `incoming` files and `artifact-state.json` are never versioned, `artifact.json` is). Turn snapshots: `design-index.ts` lists artifact items with a `sessionId` when `versions: 'turn+manual'`. **`VersionTarget.mediaRule?: 'link'`** (Whiteboard AD-11, adopted): media files (under `assets/`, a picture or video type, ≥ `MEDIA_LINK_MIN_BYTES` 256 KiB) are kept in `.versions/objects/` without copying: clone first, else a hard link with the asset marked read-only (the price of sharing an inode), else a copy counted against the type's media copy cap (100 MB per version for the whiteboard), past it by reference only with the drawer's sentence; linked and cloned media count against the type's media cap instead of `SNAPSHOT_BYTES_MAX`; restore clears read-only before it replaces a file. Absent = today's behaviour for every other type. `.versions/index.json` format unchanged | `versions.ts`, `design-index.ts:42`, `turn-events.ts` |
| **Trash** | `DELETE /designs/:slug` works for every known type (folder move to `<root>/.trash/<slug>-<stamp>`, `store.ts:719-732`); refused `409` for unknown types | unchanged route |
| **Rename** | `PATCH /designs/:slug { title }` dispatches by type: design.json path today, `artifact.json` compare-and-swap for new types | unchanged route |
| **Thumbnails** | `render-html`: today's pipeline. `render-trusted`: the thumbnail queue, the check and `dc look` render `adapter.renderTrusted()` HTML in the same offline browser as a **trusted document** (`LoadedDocument.trusted`, `check/render.ts:69`), served with `TRUSTED_DOCUMENT_CSP` (`render.ts:75-84`: `default-src 'none'`, `script-src 'none'`, `style-src 'unsafe-inline'`, `img-src data:` and the document origin, **`font-src data:`**, `connect-src 'none'`, `form-action 'none'`; the sandbox keeps scripting on only for the render's own isolated-world step). One policy for every type; no type gets its own. `plate` and `none`: no render | `thumbnails.ts:328`, `:418` read through the registry; `render.ts` |
| **Routes** | Generic routes keep the `/designs/:slug` prefix and dispatch by type: detail (answers `ArtifactDetail` for new types), rename, trash, versions (list, create, diff, restore), comments (when `comments` is not `none`), folders and memberships, reveal, link session, checks (when not `none`). Type-specific routes live under the type's own prefix (`/whiteboards/:slug/...`, `/data/:slug/...`) or, for type data that belongs to no item, a root prefix named for the type (`/board-templates`, `/whiteboard-imports`), owned by that type's design. **Checks** for `checks: 'type'` go through `POST /designs/:slug/checks/run` and `GET /designs/:slug/checks`, and the engine dispatch (static, plan, render each part, optional inspect, `check.json`) is generic, built once by WP-L1; a type adds only its adapter. `CheckReport.kind` widens from `DesignKind` to `DesignKind \| 'data' \| 'whiteboard'` (one field for all; A.11 item 4) | `api.ts` `ROUTE_OWNERS`; `check/engine.ts:185` |
| **Unknown type** | Every mutation route answers `409 unsupported` "This item was made with a newer Design Chamber. Update to open it." before any read beyond `classifyFolder`; no version, no reconcile write, no thumbnail render | new guard `assertKnownType(slug)` in the artifact store |

Rules every type follows:
1. **One slug namespace.** A folder name is unique across canvas, page, data, whiteboard and later types.
2. **No folder moves, ever.** Nothing converts a design into an artifact or back; no migration exists or runs.
3. **Caps before allocation.** `summarize`, `renderTrusted` and checks read with byte caps; a content file over the
   type's cap is a warning card, never a crash of the list (`store.ts:615-620` already isolates one broken folder).
4. **Type is fixed after creation.** `artifact-state.json` `type` is truth. While the item is `pending` and has no
   comments the agent may still switch type in `artifact.json` (design.json's P5); afterwards a different
   `artifact.json` type is ignored with warning `type-changed` and the check names it.
5. **Paths.** Every file a route reads or writes is resolved with `resolveInside(root, [slug, ...segments])`
   (`src/service/paths.ts`), segments validated before joining; no link followed (`resolvePlainTarget`).

### A.5 Unknown and unreadable types (what each build does)

`ArtifactSummary` for an unknown or unreadable folder:

```ts
type ArtifactSummary =
  | { slug: string; type: ArtifactTypeId; title: string; created: IsoDate; updated: IsoDate; pending: boolean;
      sessionId: string | null; projectDirectory: string | null; openComments: number;
      thumb: { state: ThumbState; key: string | null }; facts: ArtifactFacts; warnings: DesignWarning[];
      system?: DesignSystemSummary | null }
  | { slug: string; type: 'unknown'; declared: string | null; title: string | null;
      reason: 'newer' | 'unreadable' | 'conflict'; updated: IsoDate };
```

`declared` is the raw type id only when it matches `ARTIFACT_TYPE_PATTERN` (else null); `title` is
`display-text.ts` cleaned (control, invisible and bidi characters removed) and capped at `TITLE_MAX`, or null.

| Build | What it does with a new-type folder |
|---|---|
| Shipped before Phase 4 | Not listed, not reconciled, not versioned, not thumbnailed, not trashed. `dc check <slug>` refuses it as not a design (`check/target.ts:78`). Nothing is written. It reappears intact after an upgrade. This is the best an old build can do and it is safe (A.0 row 4) |
| Phase 4, type known | The type's card and surfaces |
| Phase 4, type unknown (a later type) | Card with the neutral mark, title if readable, "Made with a newer Design Chamber. Update to open it." ⋯ holds **Reveal in folder** and **Copy path** only. Type filter lists it under "Other (n)". Never moved, rewritten, imported, versioned or trashed |
| Phase 4, `artifact.json` unreadable | Today's unreadable-design card and sentence, mark "Unknown", same ⋯ |
| A later build reads a Phase 4 `artifact.json` with fields it added | Unknown keys preserved by every service write (A.2) |

Downgrade note for `documentation/known-issues.md` style: "An older Design Chamber does not list Data or Whiteboard
items at all; they are untouched and come back after updating."

### A.6 How a type registers its surfaces

UI registry (`src/ui/types/registry.ts`, new; presentation, imports `ARTIFACT_TYPES`):

```ts
type TypeView = {
  id: ArtifactTypeId;
  newFlow: (ctx: LibraryContext, prefill: NewPrefill) => void;   // opens the type's New dialog or sheet
  mount: (host: HTMLElement, ctx: ItemContext) => ItemView;      // the editor or viewer for one item
};
type ItemContext = {
  slug: string; surface: 'page' | 'rail'; device: DeviceModel;   // phone = rail surface with device.form 'phone'
  call: ServiceClient['call']; host: HostBridge; theme: ThemeTokens; mode: Surface;  // mode from capabilities.surfaces
  onClose: () => void;
};
type ItemView = { dispose(): void; focus(): void; onChange(event: ChangeEvent): void };
```

- **Page** (`src/ui/page/page-app.ts`) and **rail** (`src/ui/rail/rail-app.ts`) open an item through one
  dispatcher `openItem(summaryOrSlug)` that looks up `TypeView.mount`. Canvas and page keep `design-view.ts`;
  systems keep `system-page.ts`; new types bring their own module folder (`src/ui/whiteboard/**`,
  `src/ui/data/**`).
- **Phone**: the rail surface with `device.form === 'phone'` (`src/ui/model/device-model.ts:20-25`); the mount gets
  `mode = capabilities.surfaces.phone` and must not show controls that `view` forbids.
- **No new manifest surface.** Types live inside the existing panel and page entries (`package.json`
  `openchamber.panel`). A type's slash command (`/board` for the whiteboard, `/data`; owner decision with the agent playbook) is a
  manifest `commands` entry the main agent adds when that slice ships.
- Library: type tiles, New entries, the Type select, marks and counts all come from `ARTIFACT_TYPES` filtered by
  `shipped` (V1, §B).

### A.7 Host-code editors and agent-written data

Data and Whiteboard are drawn by **Design Chamber's own code** in the panel or page document, from JSON the agent
wrote. That document can call every service route and the host bridge (A.0 row 8), so agent data reaching it as
markup would be a full compromise. Rules (normative for every type, tested):

1. **Agent data is data.** Strings reach the DOM only through `textContent`, `setAttribute` with a fixed attribute
   name, or `style.setProperty` with a validated value. Never `innerHTML`, `outerHTML`, `insertAdjacentHTML`,
   `document.write`, `DOMParser` or `Range.createContextualFragment` with agent input, and never an attribute name,
   tag name or event name taken from agent data.
2. **Styles.** Colours are palette names or values accepted by `src/shared/color.ts`; numbers are finite and
   bounded by the type's limits; fonts are names from the design's or system's list. No agent string becomes CSS
   text; no `url()` from agent data in host chrome.
3. **Links and media.** An agent `href` becomes a link only for `http:`, `https:`, `mailto:` (opened through the host,
   as `open-external` does today) or an in-item reference the type resolves itself. Pictures and video are fetched
   through a service route as bytes (content-sniffed, size-capped) and shown from `blob:` URLs the UI minted; SVG
   only ever as `<img src="blob:">`, never inline.
4. **Vector drawing.** Agent vectors are parsed into primitives by a pure parser (path data grammar, numeric caps)
   and drawn with `createElementNS` and a fixed attribute allow-list; never agent SVG markup.
5. **Agent HTML** inside a type (a data app, a whiteboard embed) renders only in the existing artboard frame:
   `sandbox="allow-scripts"`, the frame CSP, the srcdoc/blob feed and the checked bridge (`frame-doc.ts`,
   `frame-channel.ts`), with no new bridge message that carries a write.
6. **Bounded work.** Parsing and layout of agent data are capped before allocation (item counts, file bytes, string
   lengths per field), so a hostile file is refused with a sentence, not a frozen panel.
7. **Enforcement.** `test/ui/no-html-sinks.test.ts` (new) scans `src/ui/**` for the sinks in rule 1 and fails on
   any outside `src/ui/components/dom.ts`'s documented exceptions (today none); a type's own tests include a
   hostile-fixture test (script-looking titles, `javascript:` links, 1 MB strings, SVG with `onload`) asserting no
   element with an event attribute and no `script` element appears in the panel document.

### A.8 How the agent finds and edits a type

- **Skill and rules.** The skill's type lines are the playbook's chooser (`phase-4-agent-playbook.md` Appendix 1,
  source `rules/CHOOSER.md`, budget `SKILL_CHOOSER_MAX` 1,750): one line per shipped type with when to pick it and the
  reference doc to read. A type not shipped in this build is never listed: the build filters `[type]` and `[!type]`
  lines by `ARTIFACT_TYPES` `shipped` (playbook B.4, `src/shared/agent/type-filter.ts`, PB-2).
- **Per-type guide.** Each `artifact-json` type ships a reference doc in the skill (`reference/<type>.md`, rules
  author, on the playbook's B.2 outline, at most 12,000 characters, inside the 90,000 total) with: the `artifact.json` example, the content files and their schema, the write order (artifact.json
  first, then content, as design.json first today), the four forbidden top-level names (A.1), and what the user owns.
- **`dc check <slug>`** dispatches through the registry: design types as today; `checks: 'type'` runs the adapter's
  check; `checks: 'none'` prints "This <type> has no checks yet." and exits 0; an unknown type prints "This Design
  Chamber doesn't know the type "x". Use canvas or page." and exits 2. `dc check` resolves the folder through
  `classifyFolder`, not `isDesignFolder` alone.
- **`design_read`** (plugin read tool, `src/plugin/read-tools.ts`, `src/service/agent-read.ts`) answers the type
  and the adapter's facts; type-specific detail is each type's design.
- **`<root>/AGENTS.md`** guide (`src/shared/agent/guide.ts`) lists the shipped types the same way.

### A.9 Checklist: what a new type must provide before it ships

- [ ] An `ARTIFACT_TYPES` entry with every capability filled (A.3) and `shipped` set by its slice.
- [ ] Its content files named, with byte and item caps in `src/shared/limits.ts` (own section).
- [ ] A service adapter: `summarize`, `scaffold`, `fileClass` if it has non-content files, `parseAnchor` if it has
      comments, `renderTrusted(dir, signal, part?)` if its thumbnail is `render-trusted`, `lookParts` (playbook PB-0),
      `check: CheckAdapter` if `checks: 'type'` (static findings without a browser, a plan of parts, optional
      `inspect`), `versions.mediaRule` only if it keeps large media.
- [ ] Its trusted render passes under `TRUSTED_DOCUMENT_CSP` unchanged (fonts and pictures as `data:`).
- [ ] Its `ChipBody.kind` value and attached text, if the agent can make it from the New dialog or a slash command.
- [ ] Its folder never holds `design.json`, `index.html`, `screens/` or `.chamber/state.json` at the top level; its
      scaffold and its agent guide say so; its check reports a violation.
- [ ] A `TypeView` with `newFlow` and `mount` for each surface its capabilities name, phone mode included.
- [ ] Host-code drawing that passes A.7 rules 1 to 6, with the hostile-fixture test.
- [ ] Its type-specific routes under its own prefix, each with the bearer check (`http.ts`, unchanged) and
      `resolveInside` containment, typed in `api.ts` with a route owner.
- [ ] A mark (icon) and names drawn from host tokens; never colour alone.
- [ ] Agent guidance: its chooser lines (playbook Appendix 1), `reference/<type>.md` on the playbook's B.2 outline
      (≤ 12,000), its `dc check` and `dc look` behaviour.
- [ ] Versions: which files are content (`fileClass`), what a restore touches; Undo for user writes as E1 (version
      first, compare-and-swap, refused if stale, listed to the agent).
- [ ] Tests: `classifyFolder` fixture for the type, unknown-type and old-build fixtures (A.10), scaffold
      containment, summary caps, hostile fixture.
- [ ] Docs: `documentation/features/<type>.md`, the library page's type list, `known-issues.md` downgrade line.

### A.10 Tests the contract itself needs

| Test | What it proves | Mutation that must turn it red |
|---|---|---|
| `test/shared/artifact-types.test.ts` `classifyFolder` table | every row of A.1, incl. both files present and the hardening row | swap the order of the design-marker and artifact checks |
| `test/service/artifacts/old-build.test.ts` | a folder shaped like a whiteboard (artifact.json, board.json, assets/) under **today's** store: `list()` skips it, reconcile writes nothing (byte-compare the folder before and after), `isDesignFolder` false | add `artifact.json` to `isDesignFolder` |
| same file, corruption pin | a folder with `design.json` `"kind": "whiteboard"` and no state: the Phase 4 store lists it as unknown and writes nothing (byte-compare) | remove the hardening row |
| `test/service/artifacts/unknown-type.test.ts` | every mutation route answers 409 and the folder bytes are unchanged; reveal works | drop `assertKnownType` from one route |
| `test/service/artifacts/state.test.ts` | P1/P2 adoption, type fixed after content (rule 4), unknown keys kept on rename | write `artifact.json` with `JSON.stringify(normalized)` |
| `test/ui/no-html-sinks.test.ts` | A.7 rule 1 | add an `innerHTML =` line in a fixture file under `src/ui` |
| `test/service/check/type-dispatch.test.ts` | a fake `CheckAdapter`: static findings without Chrome; `refused` exits 2 with its sentence; parts rendered under `TRUSTED_DOCUMENT_CSP`; `inspect` PNGs and findings land in `check.json` with `kind` = the type; nothing written outside `<slug>/.chamber/` | serve the part with `CHECK_CSP`, or drop `font-src data:` (a `data:` font fails to load in the fixture) |
| `test/service/versions-media.test.ts` | `mediaRule: 'link'`: clone, else link plus read-only, else copy to the cap, then by reference; restore clears read-only; without the rule nothing changes; object hash verified | copy media without counting the cap; skip the read-only mark after a link |

### A.11 Amendments adopted from the Data and Whiteboard designs, and the check against both

Both designs were read against this contract (Data `phase-4-data-technical.md` at 1800b82, Whiteboard
`phase-4-whiteboard-technical.md` at 774aa7a). Adopted into A.3, A.4, A.9 and A.10 above:

1. **`font-src data:`** for trusted renders (Whiteboard §3.3 item 1). Settled by using the committed
   `TRUSTED_DOCUMENT_CSP` (`render.ts:75-84`), which already has it, for every `render-trusted` document; this
   contract's first CSP line (with `img-src blob:`, which a check document cannot use) is withdrawn. Data's check
   already names that policy (AD-D24), so both types now cite one constant.
2. **`VersionTarget.mediaRule`** (Whiteboard AD-11, §3.3 item 2), as written there. Implemented in `versions.ts` by
   Whiteboard W2, after WP-L1 lands `VersionTarget`.
3. **`CheckAdapter`** (Whiteboard AD-26, §3.3 item 3), plus two things Data needs that the whiteboard shape lacked:
   `only` (Data's `--screen dashboard|story|step:<n>`; the whiteboard answers `refused`) and an optional `inspect`
   on today's `InspectPage` (Data's measured layout findings and section cuts). The engine dispatch is generic and
   built once by WP-L1; Data's WP-D1g and Whiteboard's W1-C add adapters and their report text only.
   As built, the whiteboard check (W1-C) added two optional hooks (`src/service/artifacts/registry.ts`, read in
   `src/service/check/engine.ts`): **`partsMax`**, how many parts one run draws (the engine slices the plan to it and
   names it as `max` in `render-skipped`; a whiteboard passes `BOARD_CHECK_PNGS_MAX`), and **`record`**, which turns
   the drawn parts into the report's `artboards` and `board` fields (a whiteboard keeps `artboards` empty and lists
   `render.board.pictures`). Both are generic, not whiteboard-specific; unset, the engine uses `CHECK_ARTBOARDS_MAX`
   and records one artboard per drawn part, exactly as before.
4. **One report field.** Whiteboard widens `CheckReport.kind`; Data adds `CheckReport.type?: 'data'`. Settled on
   **`kind`** (`types.ts:673` already discriminates by it; one field, no state where the two disagree). Data's
   `type` becomes `kind: 'data'`; `ArtboardCheck.scheme`, `CheckParams.part` (Data) and `render.board`,
   `CheckFindingData.board` (Whiteboard) are additive and stay. No older build reads a new type's `check.json` (its
   folder is invisible to them, A.5).
5. **`systems: 'copy'` for Data** (AD-D1): accepted. Copy-on-link and the update path run on the folder the registry
   gives; Review updates (§L A5, routes 3 to 5) list data pages beside designs.
6. **`DesignFileClass` `incoming`** (Data AD-D3): accepted, returned only by the data adapter.
7. **Create path.** Data widens `ChipBody.kind` with `data`; the contract now states both creators (A.4 Create row),
   and the whiteboard's New dialog and `/board` use the same widening with `whiteboard`.
8. **Root type prefixes.** The whiteboard's `/board-templates` and `/whiteboard-imports` hold no item; A.4 Routes now
   allows a type-named root prefix for that.
9. **Uploads.** Three designs planned three upload paths. Data stages uploads on disk through `POST /uploads`
   `purpose: 'data-file'` (AD-D22, ≤ 50 MiB); the whiteboard has its own positional, parallel media upload routes
   staged inside the board (W2, ≤ 100 MB, so a finished file is renamed into `assets/` on the same volume). This
   design's own plan (raising the in-memory cap to 44.8 MB of base64) is withdrawn: design media and system files up to
   32 MiB use Data's disk staging with a new `purpose: 'media'` (AD-H6, §G). The whiteboard keeps its routes; merging
   them would cost it the parallel chunks and the same-volume rename.

Checked with no conflict: the forbidden top-level markers, one slug namespace, `artifact-state.json` for state and
comment anchors, unknown-type guards on every type route, A.7 host-code rules (both use `h()`-style building and the
sinks test), `shipped: false` at T0, capability values, `HandEdit` kind names (library: `layout`, `wall`, `note`,
`size`, `style`, `element`, `media`, `goto`, `replace-text`; Data: `data-text`, `data-layout`, `saved-rows`;
Whiteboard: `board`; no clash), `ChangeEvent` additions (Whiteboard `writer`, `sha`; Data `ChangeKind` `data`; this
design none), export kinds (`board-*`, `data-*`, no clash).

**Not settled (owner wording):** the owner's answer as relayed reads "read-only marking where hard links are
unavailable". In the whiteboard's AD-11, read-only marking is needed **because** a hard link is used (cloning is the
one unavailable), and where hard links are unavailable media are copied up to 100 MB. The contract follows AD-11; the
main agent should confirm the owner meant "where cloning is unavailable" (Whiteboard Q-W1).

---

## 0. Summary

| Slice | What ships | Main new code | Risk surfaces |
|---|---|---|---|
| L-1 | Type registry (§A), unknown-type card, Type select, marks, tile row, New types, Something else, Opened sort | `shared/artifact-types.ts`, `service/artifacts/**`, `ui/types/registry.ts`, `ui/page/make-row.ts` | filesystem reads and writes (new folders), untrusted contract files |
| C-1 | Free canvas core: `layout.json`, arranged boards, new lane, groups as units, move, multi-select, lock, snap, distances, align, board groups, Tidy up, Fit, minimap, layout versions, arranged wall.png and Whole wall, rail and phone display | `shared/layout-json.ts`, `shared/wall-place.ts`, `edits/ops-layout.ts`, `ui/wall/arrange-*.ts` | filesystem writes, untrusted `layout.json` |
| C-2 | Notes, stickies, sections, arrows | `shared/note-text.ts`, `ui/wall/notes-layer.ts` | agent text in host chrome |
| C-3 | Walls | `shared/walls.ts`, `edits/ops-walls.ts`, `ui/wall/wall-strip.ts` | multi-file writes |
| C-4 | Sizes: presets, responsive, print (paged PDF), Add size, Save as a size, Set as thumbnail | `edits/ops-sizes.ts`, Phase 3 PDF print path | writes, export render |
| C-5a | Properties panel, token pickers, copy and paste properties, flip and rotate, element move and resize | `shared/css-safe.ts`, `shared/element-target.ts`, `shared/style-edit.ts`, `edits/ops-style.ts`, `edits/ops-element.ts`, bridge `inspect` | **writes into agent HTML and CSS, bridge** |
| C-5b | Layers, code panel, element group and lock, Replace, picture slots, video, crop, layout guides | `shared/css-edit.ts`, `edits/ops-media.ts`, `ui/wall/layers-panel.ts`, `ui/wall/code-panel.ts` | **writes into agent HTML and CSS, media uploads** |
| C-6 | Destinations, Show links, Play from here, find and replace | `edits/ops-goto.ts`, `edits/ops-replace.ts` | multi-file writes into agent HTML |
| C-7 | Link cards (shapes, tables, pencil reuse the Whiteboard's tools later) | `ui/wall/link-card.ts` | nested untrusted frame |
| S-A to S-F | Audit A1 to A8, S1 to S5 | `check/system-fit.ts`, `systems/review-updates.ts`, `systems/files.ts`, `systems/asset-groups.ts` | multi-design writes, system files |

New routes: **7** (118 → 125), owner `P4L`. Data and Whiteboard add their own under their prefixes. New dependencies:
**none** (A recommendation for an MIT library was considered: §P). `design.json`: additive agent fields `walls`,
`notes`, `screens[].wall`, viewport `kind`/`paper`/`orientation`; new versioned file `layout.json` (user-owned,
written only by the service). Every addition is readable by older builds (§D.3). Rows and flows hold up to
**20** screens (was 12; owner decision for carousels, §G, §O). Agent guidance follows the agent playbook
(`phase-4-agent-playbook.md`): canvas rules live in `reference/canvas.md`, the type list is the playbook's chooser (§K).

---

## 1. Verified ground for the canvas (this session, file:line)

| Fact | Source | Consequence |
|---|---|---|
| Wall layout is computed, never stored: `planWall` → `wallRowPlans` → `layoutWall` → `spaceGroupRows` | `src/ui/wall/board-set.ts:869-893`; `src/guest/camera.ts:239-348`; `src/ui/model/directions-model.ts:211` | The agent layout stays exactly this pipeline; arrangement is an overlay applied after `spaceGroupRows` (AD-C2) |
| Group rows depend on per-surface "Show at" choices in `view:<slug>` | `board-set.ts:873`; `src/ui/wall/design-view.ts:131`, `:157` | Positions key on `artboardIdOf(screen, viewport)` (`bridge-protocol.ts` artboard id) so a Show at change shows the member's own position at that size |
| The rail passes `directionColumns: 2`; the page passes none | `camera.ts:206-217`; `board-set.ts:877-879` | "Rail keeps compact until arranged" is one flag on that call |
| Only the live budget loads frames: 12 on the page, 4 on the rail | `src/shared/limits.ts:186-188` | Frame cost does not grow with board count (§O) |
| The check's wall picture plans from `wallRowPlans(…, NO_CHOICES)` | `src/service/check/engine.ts:297-298`; `wall-picture.ts:198` | Arranged picture is a second planner over placed boxes, same caps |
| Present order: `presentSequence` over `planWall` rows | `src/shared/present-sequence.ts:35-51` | Wall filter = pass only the wall's screens (AD-C4) |
| Phase 3 Whole wall export is trusted HTML laid out with `planWall` geometry | `phase-3-technical.md` AD-4 (not coded yet: `src/service/export/` does not exist) | C-1's export half waits for WP-A2 |
| One pipeline for hand edits: plan from disk bytes, version first, compare-and-swap, rollback, ledger, Undo | `src/service/edits/pipeline.ts:1-22`, `op-module.ts:32-78` | Every Phase 4 hand edit is a new op module, never a new write path |
| The text editor's scanner: an element is a candidate only with an explicit matching end tag; the source decides, never the frame's DOM | `src/shared/source-edit.ts:1-14` | Style and element edits follow the same rule (AD-H1) |
| Edit probe reports tag, id, text, sameIndex, rect; advisory | `src/shared/bridge-protocol.ts:119-138` | `inspect` extends this pattern (§J) |
| The bundler turns `<link rel=stylesheet>` into `<style>` with no source mark | `src/service/bundle.ts:4`, `:534` | Matched rules need a `data-dc-src` mark to name their file (AD-H3) |
| Old builds list only the first 40 screens and keep unlisted raw entries in place on reorder, duplicate and trash | `src/shared/design-json.ts:744-746`; `src/shared/screen-ops.ts:43-71` | A 120-screen canvas is safe under an old build (§D.3) |
| Same-minute hand edits share one version; Undo lasts 30 min | `limits.ts:345` (`USER_EDIT_COALESCE_MS`), `:349` (`USER_UNDO_TTL_MS`) | "One version per minute of arranging" is today's coalescing, nothing new |
| Binary uploads cap at 28,000,000 base64 chars (21 MB) | `limits.ts:452-453` | Must rise for 32 MB video and PDF (§G) |
| Host storage: 64 KiB per value, 2,000 keys per extension namespace, shared by the extension's frames | `node_modules/@openchamber/sdk/API.md:266` | Opened times fit in one key (AD-L3) |
| Theme blocks other than light and dark are not counted; `codeThemes` counts theme *files* by name | `src/service/systems/candidates.ts:218-230` | A8 notice needs a new count from extraction (§L) |

---

## B. V1: library types (slice L-1)

### AD-L1 One registry drives every type surface
`ARTIFACT_TYPES` (§A.3) is the single list. Library tiles, New ▾, the Type select, marks, counts, the empty
states, the skill's chooser lines (playbook Appendix 1) and `dc check` read it, filtered by `shipped`. Order is `spec.order`, then Other.

### AD-L2 Type select replaces kind tabs
`list-model.ts` gains `type: 'all' | ArtifactTypeId | 'other'` stored under `list-type:<surface>`. Read order:
`list-type:<surface>`, else map the old `list-tab:<surface>` (`all`→`all`, `canvases`→`canvas`, `pages`→`page`,
`systems`→`system`), else `all`. A remembered type whose `shipped` is false or unknown falls back to `all` (the
"downgraded build" edge). The old key is left in place (never deleted, a downgrade still reads it).

### AD-L3 Opened is view state
Host storage key `opened` (instance scope, shared by the rail and the page): `{ [slug]: epochSeconds }`, at most
`OPENED_MAX` 1,000 entries (about 45 KB, under the 64 KiB value cap), least recent dropped. Written when an item
view mounts, debounced 2 s. Never in a design. Sort Opened: opened items newest first, then the rest by Updated.

### AD-L4 Something else
The New dialog with no type sends `POST /chip` with `kind` absent and `anyType: true` (WP0 change to `ChipBody`,
no new route). The service creates **no folder**; it answers a chip whose attachment lists the shipped types with one
line each, the Designs folder, both contract files, and asks the agent to pick one, say which in one line, and write
that type's contract with the chat's session id (adopted under P2, as an agent-created design is today). Nothing is
linked until the agent's folder appears; the chip card says "Waiting for the agent to pick a type."

### AD-L5 Systems in the library
Systems stay in `GET /systems`. The page library merges them as type `system` (today's tiles); the rail keeps the
pinned "Design systems, N" entry and never lists systems as rows (owner decision 2026-11-22).

### B.1 UI by file (L-1)
| File | Change |
|---|---|
| `src/ui/model/list-model.ts` | type filter, counts per type (follow scope, search, System), Opened sort, merge of designs, artifacts, systems; "Other (n)" for unknown |
| `src/ui/page/library-view.ts` | kind tabs (`:129-130` New entries) → Type select; tile row mount; type mark on cards; count line "31 items: 24 designs, 4 systems, 3 whiteboards" |
| `src/ui/page/make-row.ts` (new) | the "Make something new" row: one roving-tabindex group, arrow keys, Hide/Show (`library-make-row:page`), edge fade, `aria-label` "New canvas, several screens" |
| `src/ui/rail/list-view.ts` | kind choice → Type in Filters; 16 px mark before titles; New ▾ types (`:153-154`) |
| `src/ui/components/new-dialog.ts`, `src/ui/model/new-model.ts` | type preset from a tile; Something else mode (no type, brief only) |
| `src/ui/components/design-row.ts`, `thumb.ts` | type mark plate on cards and rows; tooltip and accessible name "Checkout, canvas, updated 2 hr. ago" |
| `src/ui/components/unknown-card.ts` (new) | the inert card: neutral mark, title, sentence, ⋯ Reveal in folder, Copy path |
| `src/ui/components/library-empty.ts` | first-run empty state uses the tile row; per-type empty states |
| `src/ui/components/icons.ts` | marks for canvas, page, system, data, whiteboard, unknown (host tokens only; never colour alone) |
| `src/ui/types/registry.ts` (new) | §A.6 |
Host tokens: tiles `--oc-sdk-*` button tokens, plate `color-mix(in oklab, var(--oc-surface) 85%, var(--oc-foreground))`,
mark `--oc-muted-foreground`, current tile `--oc-selection`, focus `--oc-focus`, edge fade a gradient from
`--oc-background` to transparent.

---

## C. V2: the free design canvas

### AD-C1 Layout lives in `layout.json`, user-owned, written only by the service
**Decision.** Everything the user arranges is in `<design>/layout.json` (schema `design-chamber/layout@1`): board
positions and sizes, the user's walls changes, user notes, stickies, sections, arrows, link cards, board groups,
locks, layout guides, the thumbnail choice. It is a **design file** (`designFileClass` → `design`): versioned,
restored, readable by the agent, included in ZIP export (harmless), ignored by older builds. The agent's own
contributions stay in `design.json` (walls, a screen's wall, agent notes), so each file has one writer: the agent
writes `design.json` and screens, Design Chamber writes `layout.json` for the user.

Rejected: positions in `design.json` (the agent's later write wins there by contract, BRIEF 2026-11-11, which is the
opposite of D-C1; a merge would make every agent turn a three-way merge); `.chamber/` (not versioned, hidden from the
agent, D-C1); host storage (per machine, not versioned).

### AD-C2 Placement: one pure function over the agent layout
`placeBoards(input) → Placement` in `src/shared/wall-place.ts` (new, pure; used by the wall, the rail, the check's
picture, the Phase 3 Whole wall export and `design_read`):

```
input:  agent  = spaceGroupRows(layoutWall(rows, viewports, page options), plan)   // today's page geometry
        plan   = planWall(screensOfWall(design, walls, wallId), viewports, choices)
        layout = parsed layout.json, wall = wallId, notes = agent notes ∪ user notes on this wall
output: boards: PlacedBoard[] { key, box, origin: 'agent' | 'arranged' | 'new-lane' | 'note', groupTag?, locked }
        heads:  group header boxes (following their unit)
        bounds, arrangedAny: boolean
```

Board keys: `a:<screen>@<viewport>` artboard, `r:<rowId>` a grouped row as a unit (rowId as `planWall` names it:
the root screen of a direction row, `flowRowId`, `rowGroupId`), `n:<noteId>` a note, sticky or section, `k:<arrowId>`,
`l:<cardId>` a link card.

Rules, in order, per artboard cell of the agent layout:
1. `a:` key arranged → its box (a **pulled-out** member when it belongs to a group: `groupTag` "Checkout · step 2").
2. Member of a unit with `r:` arranged → unit offset + the cell's offset inside the unit's agent box.
3. Otherwise the agent box. If the wall has any arranged board and that box (grown by `WALL_GAP / 2`) intersects an
   arranged box, it goes to the **new lane**: x = right edge of all arranged and agent-kept boxes + `WALL_GAP`, top =
   top of the arranged area, stacked in agent order with `WALL_GAP` between. Deterministic, so every surface agrees.
4. Locked boards (`locks.boards`) are placed by rules 1 to 3 and flagged.
5. Notes: user notes at their stored box; agent notes at `at: {x,y}` or `above: <screen>` (the box of the board or
   unit holding that screen, note bottom `NOTE_ABOVE_GAP` 24 px above it), unless overridden in `noteEdits`.
6. Boxes are clamped to the world bound `WORLD_HALF` 100,000 px each way.

A wall with no arranged board and no notes gives exactly today's geometry (test pins byte-equal boxes).

**New chip**: a board placed by rule 3's new lane shows **New** until it is moved, selected or tidied. Selection
clears it in view state (`view:<slug>.newSeen`, capped 500 keys), so a click writes nothing.

### AD-C3 Every user layout change is one edit op through the pipeline
New op `layout` (`src/service/edits/ops-layout.ts`, new) with a **patch**, not a file:

```ts
type LayoutPatchOp =
  | { set: LayoutPath; value: JsonValue }      // LayoutPath is a closed tuple union, e.g. ['boards', key], ['notes', id], ['walls', 'names', wallId]
  | { remove: LayoutPath };
type LayoutEditRequest = { op: 'layout'; base: string | null; patch: LayoutPatchOp[]; reason: LayoutReason };
type LayoutReason = 'move' | 'resize' | 'tidy' | 'lock' | 'group' | 'note' | 'guides' | 'thumbnail' | 'align';
```

- The module reads `layout.json` inside the versions chain, applies the patch to the parsed document, validates the
  result with `parseLayout` (strict for touched keys), and plans one `write` step with `expectSha` = the hash it just
  read (or `create` when absent). `base` is the hash the surface last saw: a mismatch is **not** a refusal for
  positions (two windows: the later patch wins per key, spec edge "Two Design Chamber windows"); it is a refusal only
  for `remove` of a note the other window edited (text loss).
- Undo stores the **inverse patch** (the previous value of each touched path) and is guarded per path: allowed while
  those paths still hold what this edit wrote, even after the agent rewrote `design.json` (positions are the user's);
  refused with today's sentence otherwise.
- Versions: today's coalescing (`USER_EDIT_COALESCE_MS` 60 s) gives "one version per minute of arranging". A drag
  writes once on drop; Alt+arrow nudges are debounced `NUDGE_COMMIT_MS` 400 ms into one patch.
- Ledger: one `layout` entry per wall per coalesce window, merged (`moved` count grows), rendered "Moved 4 boards on
  Main (layout only)." Never coordinates.

### AD-C4 Walls
- Agent: `design.json` `walls: [{ id, name }]` (`WALL_ID_PATTERN` = `SCREEN_ID_PATTERN`, name 1 to 40, flow-name
  character rules) and `screens[].wall`. No `walls` key = one wall `main` named "Main". A screen naming an unknown wall
  goes to the first wall with warning `unknown-wall`.
- User (in `layout.json`): `walls.added`, `walls.names` (renames win over the agent's), `walls.order`,
  `walls.removed` (agent walls the user deleted), `screenWall` (Move to wall, wins over the agent's `wall`).
- `resolveWalls(design, layout)` (pure, `src/shared/walls.ts`) answers the ordered walls, screen → wall, and
  problems for the check (agent screen on a removed wall → first wall, info finding; agent wall rename ignored, info).
- Groups never span walls: `screensOfWall` assigns a direction, flow or row group to the wall of its first member,
  and Move to wall moves the whole group (the op expands the selection with `rowScreenIdsOf`).
- Caps: `WALLS_MAX` 20, `SCREENS_PER_WALL_MAX` 40 (screens past 40 on one wall are not shown on it, warning
  `wall-full`), `SCREENS_MAX` 40 → **120** per canvas.
- Open wall: view state `view:<slug>.wall`; a deep link `open-request` gains `wall?: string` (name or id).
- Present, exports, check: callers filter screens with `screensOfWall` first; "All walls" passes every screen in wall
  order. Phase 3 caps still decide (`EXPORT_ARTBOARDS_MAX` 320; an All walls export past it is refused with the plan's
  `too-many` sentence naming the count).

Wall ops (op `wall`, `src/service/edits/ops-walls.ts`): add, rename, reorder are layout patches; **duplicate** =
layout patch plus one `duplicateRaw` per screen (Phase 2 rules, `<id>-copy`) and `create` steps for the files, all
or nothing, cap checked first; **delete** = layout patch plus either `trash-screen` steps for its screens or a
`screenWall` move to the first wall, per the confirm. One version, one Undo, one ledger line.

### AD-C5 Rail and phone
- Rail: `arrangedAny` false → today's compact call (`directionColumns: 2`); true → `placeBoards` page geometry, Fit.
  No drag handlers are attached on the rail (D-C4); selection works.
- Phone (`device.form === 'phone'`): view, pan, zoom, select, comment, Present. Arrange, Tidy up, hand styling, wall
  edits, notes editing are not mounted (D-C5).
- Minimap: page always; rail only at ≥ 400 px width; hidden state `minimap:<surface>`.

### AD-C6 Notes, stickies, sections, arrows (C-2)
- Host chrome, not frames. Text is parsed by `parseNoteText` (`src/shared/note-text.ts`, new, pure) into blocks
  (paragraph, list) and inline runs (bold, italic, code, link) and built with `h()`; links pass `markdownLinkUrl`
  (moved from `src/service/systems/markdown-html.ts:64` to `src/shared/markdown-link.ts`, re-exported there).
- Sticky colours: the seven names map to host-token mixes `color-mix(in oklab, var(--oc-surface) 78%, <hue token>)`
  with text `--oc-foreground`; a pure `stickyContrast(themeTokens)` test asserts ≥ 4.5:1 for every name in the light
  and dark fixture themes; hue tokens come from `--oc-chart-*` or status tokens when the host lacks chart tokens.
- Sections: `members: boardKey[]` derived at drop (a board whose centre lands inside joins); moving a section moves its
  members in the same patch. No nesting.
- Arrows: `{ from: boardKey, to: boardKey, label?, shape: 'straight' | 'elbow' }`, drawn as SVG built with
  `createElementNS`, endpoints recomputed from placed boxes.
- A user edit to an agent note writes `noteEdits[id] = { text?, box?, deleted? }`; the agent's later change to that
  note is ignored and the check says so (§K).
- Make a comment (sticky → pin): one `comments` create through `POST /designs/:slug/comments` plus a layout patch
  removing the sticky; the sticky is removed only after the comment exists.

### AD-C7 Sizes (C-4)
- Viewports gain optional `kind: 'fixed' | 'responsive' | 'print'` (absent = fixed) and, for print, `paper: 'letter'
  | 'a4'`, `orientation: 'portrait' | 'landscape'`; width and height are then fixed by the paper (Letter 816 × 1056,
  A4 794 × 1123 CSS px at 96 dpi). Old builds ignore the extra keys and show a fixed viewport of the same size.
- Presets are UI constants (`src/ui/model/size-presets.ts`, new) within today's viewport bounds.
- Responsive width: `boards['a:…'].w` (320 to 1920), not a viewport; label "Home · 1104 wide"; snaps at the design's
  viewport widths (`RESPONSIVE_SNAP_PX` 12).
- Add size, Change size, Save as a size: op `size` writes `design.json` `viewports` (and the screen's `viewports`
  subset) through the store's stamp-checked write (`ServiceWrite` gains `viewports`), version first, Undo; the
  agent's later write wins (as the screen list).
- Print on the wall: board height = pages × page height from the frame's `size` message, capped at
  `PRINT_WALL_PAGES_MAX` 20; page-break lines drawn by host chrome.
- Paged PDF (Phase 3 AD-5 writer): a print artboard is captured with `Emulation.setEmulatedMedia { media: 'print' }`
  for that artboard only, in strips of one page height, each strip one PDF page of the paper size in points; the
  existing length cap stops it with its note. No `printToPDF`, no merger (AD-5 holds).
- Set as thumbnail: layout patch `thumbnail: 'a:…'`; `thumbnails.ts` renders that artboard (screen file at that
  viewport) instead of the default; a key that no longer exists falls back to the default.

### AD-H1 Hand styling: the source decides (C-5a, C-5b)
Same rule as Phase 2 text edits: the frame's report only fills the panel; what is written is planned by the service
from the file's bytes. An element is identified by an **ElementTarget** the bridge computes and the service
re-finds in the source scan:

```ts
type ElementTarget = {
  steps: { tag: string; nth: number }[];   // from <body>, the nth same-tag element child; ≤ ELEMENT_DEPTH_MAX 64
  id: string | null;                       // ≤ EDIT_PROBE_ID_MAX
  className: string;                       // raw class attribute, ≤ 200
  textHead: string;                        // normalizeText(textContent) first 80 chars
};
```

`locateElement(tree, target)` (`src/shared/element-target.ts`, new, pure, built on `source-edit.ts`'s scan):
walks explicit elements from `body` by `steps` (an implicit `tbody` the browser inserted is skipped when the source
has none), and requires every element on the path to have an explicit matching end tag (void elements excepted at
the leaf), the same `id`, the same `class` attribute, and the same text head. Any mismatch → refused "This part is
made or moved by a script, so it can't be edited here. Ask the agent." (E2's sentence family). This keeps scripts
that rebuild the DOM from steering a write onto a different element.

### AD-H2 What a style edit may write
- **Own style**: the element's `style` attribute (`planStyleAttr`, `src/shared/style-edit.ts`, new): parse the existing
  value with `parseDeclarations`, set or remove properties, serialise `prop: value` joined by `; `, escape for a
  double-quoted attribute (`&` → `&amp;`, `"` → `&quot;`, `<` refused earlier), splice only the attribute's range in
  the start tag, or insert ` style="…"` before `>`/`/>`.
- **Shared rule** ("All 30 that share it"): a declaration inside an existing rule in the design's own stylesheet: a
  `<style>` block in the same screen file, or a design-relative `.css` file outside `system/` (`planRuleEdit`,
  `src/shared/css-edit.ts`, new: tolerant CSS tokenizer from `token-edit.ts`, locate the rule by normalised selector
  text and occurrence index, edit declarations only; selector text is never written).
- **Tokens**: picking a token writes `var(--name)` as the value; the token list is the linked system's copy, else the
  design's `tokens.css` variables. Tweaks and token pickers share `tokens.css` and the existing `tokens` op.
- **Flip and rotate** write the individual `scale` and `rotate` properties (no transform string parsing).
- **Absolute move and resize** write `left`/`top` or `width`/`height` in px on own style.
- Refused targets: elements inside `svg`/`math`, `head`, `template`, `noscript`, `script`, `style`; files under
  `system/` (read only, "Comes from the design system. Change it in Tweaks or the system."); a version on show.

### AD-H3 Reading what applies (inspect)
New bridge message pair `inspect` / `inspect-result` (§J). The frame answers, for the selected point:
`target: ElementTarget`, `computed` (a fixed list of `INSPECT_PROPS` ≈ 45 properties, values ≤ 200 chars), `rules`
(≤ `INSPECT_RULES_MAX` 50 matched style rules: `selectorText` ≤ 300, declarations ≤ 2,000 chars, `src`: the
`data-dc-src` of the owning `<style>` or `screen`, `matches` = `querySelectorAll(selectorText).length` capped at 999),
`ownStyle` (the attribute text ≤ 4,000), `layout` (parent display, flex/grid, own position), `media` (img/video
`currentSrc` kind, natural size). The bundler adds `data-dc-src="<design-relative path>"` to each `<style>` it creates
from a `<link>` (`bundle.ts:534`); in-file `<style>` blocks get no mark and read as "this screen". The page trusts
none of it for writing: file choice is the host's (the artboard's own file, or a `.css` file that `designFileClass`
calls `design`, exists, ends in `.css`, is not under `system/`), and the rule is re-found in that file by the service.

### AD-H4 The panels
- **Properties** (C-5a): the Comments/Versions drawer slot (320 px), Ctrl/⌘+\\. Groups as the spec lists. Live preview
  through `preview-style` (page → frame, inline style on the selected element, cleared on Esc or after a write's
  reload). Apply on Enter or blur writes one `style` op. Contrast line uses `src/shared/pair-contrast.ts`.
- **Layers** (C-5b): built from the **source scan** of the screen file (`GET /designs/:slug/source`, existing), not from
  the frame: rows are explicit elements (tag plus id or a text head), capped at `LAYERS_NODES_MAX` 5,000 with "Too many
  elements to list. Select on the artboard instead." Selecting a row sends today's `highlight` with a generated
  `:nth-of-type` path selector. Script-made elements do not appear (they can't be edited, AD-H1). Hide a layer is view
  state (a `highlight`-like `preview-style { display: none }` on that element).
- **Code** (C-5b): own style editable; matched rules shown, editable when their `src` is an editable file; syntax
  colours from `--oc-syntax-*` tokens (SDK `API.md:111`) through spans built with `h()`. Save runs `parseDeclarations`
  and refuses with the line number.
- **Copy and paste properties**: the visual subset (`PASTE_PROPS`: colour, background, border, radius, shadow, font,
  opacity, filter) from `computed` into one `style` op on the target.

### AD-H5 Element moves, group, lock, delete (op `element`)
- Swap with a sibling (flex or grid parent, or any normal flow): move the element's whole source range to before or
  after its neighbour's range; both must have explicit end tags and the same parent; re-scan must give the same
  element multiset.
- Group: wrap contiguous same-parent siblings in `<div data-dc-group="">`; Ungroup only unwraps a `div` whose only
  attribute is `data-dc-group` (a safe inverse).
- Delete (Layers, on the pressed row): remove the element's range; Undo restores it.
- Element lock: `layout.json` `locks.elements: { screen, anchor: CommentAnchor }[]` (reuses the pin anchoring code,
  `src/guest/bridge/anchor.ts`, resolved like pins). The UI refuses edits on a locked element. A lock whose anchor no
  longer resolves is dropped on the next layout write and listed to the agent. Locks are the user's guard against
  their own slips, not a security boundary.

### AD-H6 Media (op `media`, C-5b)
Bytes arrive through `POST /uploads` with `purpose: 'media'`, staged on disk as Data's `purpose: 'data-file'` is
(Data AD-D22: `<root>/.chamber/uploads/<id>.part`, swept, one open at a time, ≤ `DESIGN_VIDEO_BYTES_MAX`); the
in-memory upload path and its cap are unchanged. The op sniffs the
content (the brand-file signature checks, `src/service/systems/assets.ts`), refuses by name over the caps or bound
(§G), cleans the name (existing reserved-name, trailing-dot, NFD and case-clash rules), creates
`assets/<name>` with `create` (no-replace; a taken name gets `-2`, `-3`), and sets `src` (img, video) or `poster`
on the target in the same op. SVG only as `<img src>`; replacing an inline `<svg>` is refused ("Replace works on
pictures and video."). Picture slots: the agent marks `data-dc-slot="<name>"` on an `<img>` or `<video>`; filling one is
a Replace. Crop writes `object-fit: cover; object-position: x% y%` (and `aspect-ratio` when the frame shape changes).
Video plays muted in place (`muted` and `playsinline` attributes added when absent), controls in Play mode only (host
toggles nothing in the file).

### AD-H7 Destinations, Play from here, find and replace (C-6)
- Link to…: op `goto` sets `data-dc-goto="<screen id>"` (the wall already plays it, `src/guest/bridge/links.ts:57`); the
  id must be in `design.screens`. Removing the link removes the attribute. Connectors are host SVG from the element's
  rect (`inspect`) to the target board.
- Play from here: Play mode on that board; a `navigate` to a screen on this wall moves the camera to that board's
  placed box instead of swapping the frame (page only).
- Find: the page fetches `GET /designs/:slug/source` per screen file on the scope (wall or all), runs the shared
  scanner's decoded text over candidate elements (explicit end tag, not inert, not foreign) and notes text, matching
  within one text node only. Replace and Replace all: op `replace-text` `{ files: { file, base }[], find, replace,
  matchCase, wholeWord, expectCount }`: one `write` per file planned from disk bytes, `expectCount` must match or the
  op is refused as stale; replacement text is escaped as text; one version, one Undo, one ledger line.

### AD-C8 Link cards (C-7)
`layout.json` `notes` entry of kind `link` with `target: slug`. The card renders the target through the existing render
routes in its **own** artboard frame (`ARTBOARD_SANDBOX`, frame CSP, Play mode only, no edit or bridge writes); a
canvas target shows its thumbnail and title with Open, never a nested wall (no recursion). Target must classify as a
known page or canvas (or a later type that offers a `render-trusted` preview) under the current root; anything else
shows the placeholder "This design isn't there any more." with Remove card. Whole wall export draws the target's
thumbnail.

---

## D. Data changes

### D.1 Files

| Item | Where | Writer | Versioned | In exports |
|---|---|---|---|---|
| Contract of a new type | `<slug>/artifact.json` | agent (service: rename, `updated`) | yes | type's choice |
| Service state of a new type | `<slug>/.chamber/artifact-state.json` | service | no | no |
| Layout | `<slug>/layout.json` | service, for the user | yes | ZIP: yes (a design file); pictures: drawn, not shipped |
| Agent walls, notes, screen wall | `design.json` `walls`, `notes`, `screens[].wall` | agent | yes | no |
| Viewport kinds | `design.json` `viewports[].kind`, `paper`, `orientation` | agent; service for the user's size ops | yes | yes |
| Media | `<slug>/assets/*` | service (Replace), agent | yes | yes |
| Group wrapper, destinations, slots | screen HTML attributes `data-dc-group`, `data-dc-goto`, `data-dc-slot` | service, agent | yes | yes |
| Opened, Type, tile row, minimap, Show links, New seen, open wall | host storage `opened`, `list-type:*`, `library-make-row:page`, `minimap:*`, `view:<slug>` | guest | n/a | n/a |
| System asset groups, component groups, brand file role | `_systems/<id>/system.json` `assetGroups`, `componentGroups`, `logos[].role` (S1, S4, A4) | agent; service for the user's ops | system versions | living page |

### D.2 `layout.json` shape (`parseLayout`, `src/shared/layout-json.ts`, new, tolerant read, strict for patched paths)

```ts
type LayoutJson = {
  schema: 'design-chamber/layout@1';
  walls?: { added?: { id: string; name: string }[]; names?: Record<string, string>; order?: string[]; removed?: string[] };
  screenWall?: Record<string, string>;                      // screen id → wall id
  boards?: Record<string, { wall: string; x: number; y: number; w?: number; h?: number }>;
  groups?: { id: string; wall: string; members: string[] }[]; // board groups (Ctrl/⌘+G)
  notes?: LayoutNote[];                                      // user notes, stickies, sections, arrows, link cards
  noteEdits?: Record<string, { text?: string; box?: Box; deleted?: true }>;
  locks?: { boards?: string[]; elements?: { screen: string; anchor: CommentAnchor }[] };
  guides?: Record<string, { columns: number; gutter: number; margin: number }>;  // by artboard key
  thumbnail?: string | null;
};
type LayoutNote =
  | { id: string; kind: 'note' | 'sticky'; wall: string; x: number; y: number; w: number; h: number; text: string; color?: StickyColor; size?: 'h1' | 'h2' | 'h3' | 'body' }
  | { id: string; kind: 'section'; wall: string; x: number; y: number; w: number; h: number; title: string; members: string[] }
  | { id: string; kind: 'arrow'; wall: string; from: string; to: string; label?: string; shape: 'straight' | 'elbow' }
  | { id: string; kind: 'link'; wall: string; x: number; y: number; w: number; h: number; target: string };
```

Read rules: ≤ `LAYOUT_JSON_MAX_BYTES` 2 MiB; ids `LAYOUT_ID_PATTERN` `/^[a-z0-9][a-z0-9-]{0,40}$/`; numbers finite and
within `WORLD_HALF`; counts capped (§G); text with `stripDisplayControls`, bidi and invisible characters refused,
caps per kind. Unknown keys kept on write. Invalid entries are dropped with a warning; a file that does not parse
(or `schema` from a newer major) shows the agent layout with the banner (spec state "Layout data unreadable"), and
**no layout write happens** until the user confirms "Start a new arrangement? The old one stays in Versions.", which
snapshots first and then replaces the file.

Orphan keys (a screen or viewport that is gone) are kept, so a screen the agent restores gets its place back; they are
dropped by Tidy up of that wall or when the board cap would be passed (oldest first), and reported by the check as a
note.

### D.3 What an older build does

| New data | Build before Phase 4 |
|---|---|
| `artifact.json` folders | invisible, untouched (§A.5) |
| `layout.json` | an unknown design file: versioned, restored, zipped; ignored for layout. The wall shows the agent layout |
| `design.json` `walls`, `notes` | kept as unknown keys (`extra`) and preserved on every service write (`mergeServiceFields`, `design-json.ts:1239-1262`) |
| `screens[].wall`, viewport `kind`/`paper`/`orientation` | ignored by the parser; preserved in the raw list on screen actions (`screen-ops.ts:60-71`); a viewport write by an old build never happens (it has no size ops) |
| 41 to 120 screens | first 40 shown, warning "Only the first 40 screens are shown." (`design-json.ts:744-746`); reorder, duplicate and trash keep the unlisted entries in place (`screen-ops.ts:43-71`) |
| `data-dc-group`, `data-dc-goto`, `data-dc-slot` | inert attributes; `data-dc-goto` already plays |
| A row or flow of 13 to 20 screens | first 12 as the row or flow, the rest as normal screens, with the existing warning (`design-json.ts:365`, `:543`); the marks stay on disk (normalising is in memory; screen actions move raw entries verbatim, `screen-ops.ts:60-71`), so the full row returns after updating |

Known-issues entry text (WP-T0 adds it): "An older Design Chamber shows a canvas in the agent's layout and only its first
40 screens, and rows and flows of up to 12. Your arrangement and longer rows are kept and come back after updating."

---

## E. Routes (owner `P4L`, typed in `src/shared/api.ts`)

Every route: bearer check in `src/service/http.ts` before any handler (unchanged); `:slug` through `assertSlug` and
`classifyFolder` then `resolveInside(root, [slug])`; `:id` through `SYSTEM_ID_PATTERN` and the systems store's contained
resolution; every file name in a body validated before it is joined.

| # | Route | Body / query | Answer | Notes |
|---|---|---|---|---|
| 1 | `POST /artifacts` | `CreateArtifactBody { type, title, brief, projectDirectory, sessionId? }` | `{ slug, summary: ArtifactSummary }` | §A.4; 409 `unsupported` for a type not shipped |
| 2 | `GET /designs/:slug/versions/:vid/layout` | none | `{ layout: LayoutView }` | an old version's walls, notes and placements for "Viewing an old version shows its layout" |
| 3 | `GET /systems/:id/review-updates` | none | `ReviewUpdatesView` | designs on an older revision, token changes, kept overrides (≤ 60 rows + "N more", A5) |
| 4 | `POST /systems/:id/review-updates` | `{ revision, slugs: string[] }` (≤ 200) | `{ batchId, results: { slug, state: 'updated' \| 'skipped', reason? }[] }` | per design: version first, the existing single update (`POST /designs/:slug/system` logic), all or nothing per design |
| 5 | `POST /systems/:id/review-updates/undo` | `{ batchId }` | `{ results }` | each design's own undo, guarded; refused ones named |
| 6 | `GET /systems/:id/files` | none | `SystemFilesView` | S2: every file in `assets/` and `sources/` with kind, bytes, use, used by, totals |
| 7 | `GET /systems/:id/code-changed` | none | `{ changed: boolean; project: string \| null; files: number }` | A6 hint, bounded compare of recorded source files |

No route for layout writes, hand styling, media, links, find and replace, walls or sizes: they are new ops on the
existing `POST /designs/:slug/edits` and `POST /designs/:slug/edits/:id/undo`. S1, S2 removals, S4 are new ops on
`POST /systems/:id/edits`. `ROUTE_KEYS.length` 118 → **125**; `test/shared/api.test.ts` gains a P4L block asserting the 7
routes and that earlier owners did not change. Changed existing types (not routes): `DesignListResponse.artifacts`,
`DesignDetailResponse.layout: LayoutView | null` (parsed, with `walls`, `placements` not included: the UI computes
placement), `ChipBody.kind` widened to `DesignKind | 'data' | 'whiteboard'` and optional with `anyType?` (A.4
Create row), `CreateUploadBody.purpose: 'media'` (beside Data's `'data-file'`), `CheckReport.kind` widened (A.11), `EditRequest` gains the ops below, `ChecksRunBody { wall?: string }`,
`ExportWhat` gains `{ scope: 'wall'; wall: string }`, `OpenRequest.wall?`, `ChangeEvent` unchanged.

---

## F. Types (additions; WP0 files change only through T0)

```ts
// src/shared/types.ts
type Viewport = { …; kind?: 'fixed' | 'responsive' | 'print'; paper?: 'letter' | 'a4'; orientation?: 'portrait' | 'landscape' };
type Screen = { …; wall?: string };
type AgentWall = { id: string; name: string };
type AgentNote = { id: string; kind: 'note' | 'sticky' | 'section'; wall?: string; text: string;
                   at?: { x: number; y: number } | { above: string }; color?: StickyColor; size?: NoteSize };
type DesignJson = { …; walls?: AgentWall[]; notes?: AgentNote[] };   // absent stays absent
type HandEdit = … | { kind: 'layout'; wall: string; moved: number; resized: number; tidied: boolean }
  | { kind: 'wall'; action: 'add' | 'rename' | 'duplicate' | 'delete' | 'move'; name: string; count: number }
  | { kind: 'note'; action: 'add' | 'edit' | 'delete'; noteKind: 'note' | 'sticky' | 'section' | 'arrow' | 'link'; text: string; wall: string }
  | { kind: 'size'; screen: string; action: 'add' | 'change' | 'save-width'; label: string }
  | { kind: 'style'; screen: string | null; element: string; property: string; before: string; after: string; count: number }
  | { kind: 'element'; screen: string | null; element: string; action: 'move' | 'resize' | 'group' | 'ungroup' | 'delete' | 'lock' | 'unlock' }
  | { kind: 'media'; screen: string | null; element: string; file: string }
  | { kind: 'goto'; screen: string | null; element: string; target: string | null }
  | { kind: 'replace-text'; find: string; replace: string; count: number; screens: number };
// src/shared/api.ts
type EditRequest = … | LayoutEditRequest
  | { op: 'wall'; screens: string; base: string | null; action: WallAction }
  | { op: 'size'; screens: string; screen: string; action: SizeAction }
  | { op: 'style'; screen: string | null; base: string; target: ElementTarget; where: 'own' | { file: string; base: string; selector: string; index: number }; set: { prop: string; value: string }[]; remove: string[] }
  | { op: 'css'; screen: string | null; base: string; target: ElementTarget; where: 'own' | { file: string; base: string; selector: string; index: number }; text: string }
  | { op: 'element'; screen: string | null; base: string; targets: ElementTarget[]; action: 'before' | 'after' | 'group' | 'ungroup' | 'delete'; neighbour?: ElementTarget }
  | { op: 'media'; screen: string | null; base: string; target: ElementTarget; upload: { uploadId: string; name: string } | null; crop?: { x: number; y: number; aspect: number | null } }
  | { op: 'goto'; screen: string; base: string; target: ElementTarget; to: string | null }
  | { op: 'replace-text'; files: { file: string; base: string }[]; find: string; replace: string; matchCase: boolean; wholeWord: boolean; expectCount: number; notes: string[] };
```
Every body is validated in the route with the repo's validator style (strict keys, lengths from `limits.ts`), never
trusted from the guest's types.

---

## G. Limits (new section "Phase 4: library and canvas" in `src/shared/limits.ts`)

```
ARTIFACT_TYPE_PATTERN = /^[a-z][a-z0-9-]{1,23}$/   ARTIFACT_JSON_MAX_BYTES = 65_536
ARTIFACT_STATE_MAX_BYTES = 1_048_576               ARTIFACT_ANCHOR_MAX_BYTES = 4_096
ARTIFACT_SUMMARY_READ_BYTES = 1_048_576            OPENED_MAX = 1_000
SCREENS_MAX = 120 (was 40)                         SCREENS_PER_WALL_MAX = 40
FLOW_STEPS_MAX = 20 (was 12)                       ROW_SCREENS_MAX = 20 (was 12)
ROW_COLUMNS_MAX = 12 (unchanged: a 20-screen row wraps at 10, 5 or 4; more per line adds nothing)
WALLS_MAX = 20                                     WALL_NAME_MAX = 40
BOARDS_MAX = 3_000 (all walls: artboards, notes, stickies, sections, arrows, link cards)
AGENT_NOTES_MAX = 200                              LINK_CARDS_MAX = 50
NOTE_TEXT_MAX = 2_000                              STICKY_TEXT_MAX = 500
SECTION_TITLE_MAX = 120                            ARROW_LABEL_MAX = 120
BOARD_GROUPS_MAX = 200                             ELEMENT_LOCKS_MAX = 500
LAYOUT_JSON_MAX_BYTES = 2 * 1024 * 1024            WORLD_HALF = 100_000
NOTE_ABOVE_GAP = 24                                NUDGE_COMMIT_MS = 400
RESPONSIVE_WIDTH_MIN = 320                         RESPONSIVE_WIDTH_MAX = 1_920
RESPONSIVE_SNAP_PX = 12                            PRINT_WALL_PAGES_MAX = 20
ELEMENT_DEPTH_MAX = 64                             INSPECT_PROPS (≈ 45 names, constant list)
INSPECT_RULES_MAX = 50                             INSPECT_RULE_TEXT_MAX = 2_000
INSPECT_MESSAGE_MAX_BYTES = 65_536                 LAYERS_NODES_MAX = 5_000
CSS_VALUE_MAX = 2_000                              CSS_DECLARATIONS_MAX = 200
CSS_EDIT_TEXT_MAX = 20_000                         FIND_MATCHES_MAX = 2_000
DESIGN_PICTURE_BYTES_MAX = 10 * 1024 * 1024        DESIGN_VIDEO_BYTES_MAX = 32 * 1024 * 1024
DESIGN_MEDIA_BYTES_MAX = 200 * 1024 * 1024         MEDIA_PIXELS_MAX = 64_000_000 (and 16_384 a side)
BINARY_UPLOAD_TOTAL_MAX unchanged (28_000_000); media and 32 MiB system files use the disk-staged purpose 'media'
SYSTEM_FILES_MAX = 1_000 (was 400)                 SYSTEM_BYTES_MAX = 256 * 1024 * 1024 (was 100 MB)
SYSTEM_VIDEO_MAX_BYTES = 32 * 1024 * 1024          SYSTEM_DOCUMENT_MAX_BYTES = 32 * 1024 * 1024 (was 20 MB)
SYSTEM_FONT_MAX_BYTES, SYSTEM_IMAGE_MAX_BYTES unchanged (5 MB, 10 MB)
SYSTEM_ASSET_GROUPS_MAX = 24                       SYSTEM_COMPONENT_GROUPS_MAX = 24
REVIEW_UPDATES_ROWS = 60                           REVIEW_UPDATES_APPLY_MAX = 200
```

Rows and flows: both caps move together (decision R5 keeps them equal, `limits.ts:388-396`). Every message and check
derives from the constants (`screen-ops.ts:24-25`, `design-json.ts:365`, `:543`, `flow-rows-model.ts:82`,
`row-marks-model.ts:40`), so T0 changes two numbers and the tests that build a full row from the constant
(`test/guest/fake-flow-ops.test.ts:46`, `fake-row-ops.test.ts:54-65`, `test/ui/flow-rows-model.test.ts:74`, `:86`)
follow; `fake-row-ops.test.ts:64` fills `SCREENS_MAX - ROW_SCREENS_MAX` (100 after T0) and stays valid. A row of 20
fits a wall (40) twice. Design video follows the owner's 32 MB per file (the spec's proposed 50 MB is replaced to keep one upload cap; §21
amendment). `SCREENS_MAX` 120 also raises `listedSlots`; the check stays at `CHECK_ARTBOARDS_MAX` 24 per run and the
exports at their Phase 3 caps.

---

## H. Service modules (new unless marked)

| File | Purpose | Key exports |
|---|---|---|
| `src/shared/artifact-types.ts` | §A | `ARTIFACT_TYPES`, `classifyFolder`, `parseArtifactJson`, `parseArtifactState` |
| `src/shared/layout-json.ts` | D.2 | `parseLayout`, `applyLayoutPatch`, `inverseOf`, `serializeLayout` |
| `src/shared/walls.ts` | AD-C4 | `resolveWalls`, `screensOfWall` |
| `src/shared/wall-place.ts` | AD-C2 | `placeBoards`, `tidyPatch(wall, keys?)`, `boardKeyOf` |
| `src/shared/note-text.ts`, `src/shared/markdown-link.ts` | AD-C6 | `parseNoteText`, `markdownLinkUrl` (moved) |
| `src/shared/element-target.ts` | AD-H1 | `locateElement`, `targetSelector` (for `highlight`) |
| `src/shared/css-safe.ts` | §J | `parseDeclarations`, `isSafeValue`, `serializeDeclarations` |
| `src/shared/style-edit.ts` | AD-H2 | `planStyleAttr` |
| `src/shared/css-edit.ts` | AD-H2 | `findRule`, `planRuleEdit` |
| `src/shared/find-text.ts` | AD-H7 | `findInSource`, `planReplace` |
| `src/service/artifacts/registry.ts`, `store.ts`, `create.ts` | §A.4 | `createArtifactStore`, `assertKnownType` |
| `src/service/edits/ops-layout.ts`, `ops-walls.ts`, `ops-sizes.ts`, `ops-style.ts`, `ops-css.ts`, `ops-element.ts`, `ops-media.ts`, `ops-goto.ts`, `ops-replace.ts` | op modules (plan only) | each `{ plan }` |
| `src/service/check/system-fit.ts` | A1 | `systemFitFindings(design, copy, screens)` |
| `src/service/check/wall-picture.ts` (changed) | arranged picture | `planArrangedWallPicture(placement, …)`; one picture per wall: `wall.png` (first) and `wall-<id>.png` |
| `src/service/systems/review-updates.ts` | A5 | `planReviewUpdates`, `applyReviewUpdates` |
| `src/service/systems/files.ts` | S2 | `listSystemFiles` |
| `src/service/systems/asset-groups.ts` | S1, S4 | system edit ops |
| changed | `store.ts` (classify first; `artifacts` in list; `ServiceWrite.viewports`), `root.ts` (`classifyFolder` beside `isDesignFolder`), `versions.ts` (`VersionTarget`), `design-index.ts`, `thumbnails.ts` (type dispatch, thumbnail choice), `check/engine.ts` (walls, arranged picture, type dispatch), `check/target.ts`, `bundle.ts` (`data-dc-src`), `edits/pipeline.ts` (op map), `routes/edits.ts` (validators), `agent-read.ts`, `src/cli/dc.ts`, `systems/extract.ts` (other themes count), `systems/assets.ts` (video, role), `src/guest/fake-services.ts` | |

---

## I. Guest and UI changes by file (C slices)

| File | Change | Owner |
|---|---|---|
| `src/ui/wall/board-set.ts` | `rebuild()` (`:866-907`) calls `placeBoards` after `spaceGroupRows`; boards keyed by board key; culling with a grid index above 400 boards | ui-ux |
| `src/ui/wall/arrange-controller.ts` (new) | drag, Alt+arrows, multi-select box, snap (8 px grid and neighbour edges), Alt distances, commit on drop | ui-ux |
| `src/ui/wall/arrange-toolbar.ts` (new) | selection toolbar: align, distribute, group, lock, Tidy up, Move to wall | ui-ux |
| `src/ui/wall/minimap.ts` (new) | blocks from placed boxes, view frame, drag to pan | ui-ux |
| `src/ui/wall/notes-layer.ts` (new) | notes, stickies, sections, arrows, link cards; keyboard N, S, Shift+S | ui-ux |
| `src/ui/wall/wall-strip.ts` (new) | page segmented walls with ⋯; rail Wall select | ui-ux |
| `src/ui/wall/properties-panel.ts`, `layers-panel.ts`, `code-panel.ts` (new) | AD-H4 | ui-ux (Opus) |
| `src/ui/wall/selection-toolbar.ts` | Properties, Link to…, Replace | ui-ux |
| `src/ui/wall/find-bar.ts` (new) | Ctrl/⌘+F, scope, step, Replace | ui-ux |
| `src/ui/wall/design-view.ts` | wall in `view:<slug>`, panels in the drawer slot, version layout | ui-ux |
| `src/ui/model/arrange-model.ts`, `snap-model.ts`, `properties-model.ts`, `find-model.ts`, `size-presets.ts` (new, pure) | view models with tests in `test/ui/` | ui-ux |
| `src/ui/model/wall-input.ts` | new key map (C1 shortcuts listed in the spec) without clashing with Present's | ui-ux |
| `src/guest/bridge/bridge.ts`, `src/shared/bridge-protocol.ts` (T0) | `inspect`, `preview-style`, `ElementTarget` steps | backend (Opus) |
| `src/ui/styles.css` | host tokens only: board outline `--oc-border`, selection `--oc-selection`, guides `--oc-focus`, New chip `--oc-muted`, notes `--oc-surface`/`--oc-foreground`, stickies (AD-C6), minimap `--oc-elevated` | ui-ux |

---

## J. Bridge, sandbox and threat model

### J.1 Bridge changes (protocol version unchanged; both sides ship in one bundle)
**No change** to `ARTBOARD_SANDBOX` (`allow-scripts` only), the frame CSP, the srcdoc/blob feed, or the source and
origin checks (`frame-channel.ts`).

| Message | Direction | Payload | Validation | Effect |
|---|---|---|---|---|
| `inspect` | page → frame | `x, y` frame px | finite, bounded | frame answers `inspect-result` |
| `inspect-result` | frame → page | AD-H3 shape | every cap in §G; strings through `stripDisplayControls`; unknown props dropped; over `INSPECT_MESSAGE_MAX_BYTES` → ignored | fills the panels; never a write |
| `preview-style` | page → frame | `decls: { prop, value }[]` (≤ 50) or `clear: true` | `parseDeclarations` on the page before sending | inline preview on the selected element only |
| `edit-probe-result` | frame → page | gains `target: ElementTarget` | as above | text edits keep their own locator |

A design can forge `inspect-result` for its own artboard: it can mislabel its own elements, claim rules that do not
exist, or point `src` at another of the design's CSS files. Effect: the panel shows wrong values; any write is
re-planned from the file and refused when the rule or element is not there. It can never name a file outside the
design, reach a route, or trigger a write: writes start only from a click on our chrome.

### J.2 Threat model for hand edits into agent HTML and CSS (C-5a, C-5b, C-6)

Assets: the panel and page document (can call every route and the host bridge), the user's files under Documents,
the designs' own content.

| # | Vector | Mitigation (where, and the test that proves it) |
|---|---|---|
| T1 | A CSS value closes its declaration or block (`red; } body { … }`, `</style><script>`) | `parseDeclarations`/`isSafeValue` refuse `{`, `}`, `<`, `>` anywhere, `;` outside quoted strings, backslash escapes that decode to those, unbalanced quotes or brackets, comments containing `<`; `css-safe.test.ts` hostile table |
| T2 | A style attribute value breaks out of the attribute | serialised value escaped (`&`, `"`), always double-quoted; result re-scanned: same element count, same tags, only the target's `style` differs (`style-edit.test.ts`) |
| T3 | Remote fetch or tracking (`url(https://…)`, `@import`, `image-set(url(…))`, `src: url(//…)`) | `url()` allowed only for a relative path that `isStrictlyInside` the design or `data:image/(png|jpeg|webp|gif)`; `@` refused; frame CSP blocks remote anyway (defence in depth) |
| T4 | Script through CSS (`expression(`, `-moz-binding`, `behavior`, `javascript:`) | refused by name, case- and escape-insensitive |
| T5 | Markup through text (Find and replace, notes) | replacement escaped as text, matches inside one text node only; never inside `script`, `style`, attributes or comments (`find-text.test.ts`) |
| T6 | A script-built DOM steers a write onto another element | `locateElement` requires tag path, id, class attribute and text head to match the source; refuse otherwise (`element-target.test.ts` with a DOM that differs from source) |
| T7 | The frame names a file to write | it cannot: own-style writes go to the artboard's file from host state; rule writes go to a design `.css` file the host validated (exists, `design` class, not `system/`, contained by `resolveInside`) and the rule is re-found there |
| T8 | Media: polyglot or oversized files, SVG with script, name tricks | content sniffing, SVG only via `<img>` (no script runs), caps and pixel bound before decode, cleaned names, no-replace create, contained `assets/` |
| T9 | Group, move, delete produce broken markup | only explicit, matched ranges; re-scan verification; rollback on failure |
| T10 | Destinations point outside the design | `data-dc-goto` value must be an existing screen id (`SCREEN_ID_PATTERN`) |
| T11 | Undo replays bytes onto a file the agent changed | existing hash-guarded undo (E9); layout undo guarded per path |
| T12 | Values the frame reports reach host DOM as markup | text only through `h()`; code panel colouring by spans; `no-html-sinks.test.ts` |
| T13 | A hostile `layout.json` (agent-written or tampered) | 2 MiB cap, schema, id patterns, finite bounded numbers, counts, text rules; unreadable → banner, no write until confirm |
| T14 | Prompt injection through notes, sticky text, wall and group names reaching the agent | ledger stores structured fields capped at `HAND_EDIT_QUOTE_MAX`; rendered as quoted user text at prompt time (Phase 2 §7 rule); `design_read` frames notes as "the user's words" or "your note" |
| T15 | Resource abuse (3,000 boards, huge inspect, find over 120 screens) | caps checked before allocation (§G); find capped at `FIND_MATCHES_MAX`; culling on the wall |
| T16 | Link card loads the internet or a local address | target must be a slug under the root; rendered by the existing render route offline-bundled; no URL cards |
| T17 | Agent HTML in a host-code type editor | §A.7 rules and tests |

Authn and authz per role: **user** (panel, page) can call every op through the bearer-checked routes via the host;
**agent** writes files only, never calls routes (the `dc` launcher holds no token, `docs/SPEC.md` §9.9), cannot
write `layout.json` meaningfully (it can write the file like any file; the service treats it as untrusted input and the
check warns "layout.json is written by Design Chamber; your change may be lost"); **untrusted design** gets the three
messages above, none of which writes. Secrets: no new place sees the token; positions, notes and styles are never
logged (slug and op name only).

---

## K. Agent guidance (exact text; the rules author writes it into `rules/**`)

**Replaced by the agent playbook** (`phase-4-agent-playbook.md` §E item 1, owner decision): this design no longer adds a
Types list or a canvas paragraph to SKILL.md. The type lines are the playbook's chooser (its Appendix 1, source
`rules/CHOOSER.md`), and the canvas text below goes into `rules/reference/canvas.md` (playbook B.1, shipped as
`reference/canvas.md`, target ≤ 9,500 characters of the 12,000 per-doc cap; all reference docs together ≤ 90,000,
`SKILL_REFERENCE_TOTAL_MAX`). The skill's net growth from this design is about 0 (playbook B.3); its planned total is
about 18,620 of the 19,000 self budget. The rules author places the two blocks below under `canvas.md`'s B.2 outline
headings; the wording is final.

`canvas.md`, walls, arranging and notes (≈ 900 characters):

> Walls. A canvas can have walls: list them in design.json "walls": [{"id": "admin", "name": "Admin"}] and put "wall":
> "admin" on a screen. No walls means one wall, Main. Up to 40 screens per wall and 120 per canvas. A row or a flow
> holds 2 to 20 screens, so a 20-slide carousel fits in one row. The user may arrange boards by hand: positions live
> in layout.json, which only Design Chamber writes; never edit it, and never try to move a board the user placed. You
> may add notes in design.json "notes": [{"id", "kind": "note" | "sticky" | "section", "text", "above": "<screen
> id>"}]. A note the user edited is theirs. Elements the user locked are listed by design_read; leave them alone unless
> asked. To see each wall as the user arranged it, run dc check --wall <id> (or design_check) and open the wall
> picture it names; to read one row or screen up close, run dc look <design> row:<name> or design_look.

`canvas.md`, picture slots and links (≈ 200 characters):

> Mark a placeholder picture the user should fill with data-dc-slot="<name>" on an <img> or <video>. Link an element to
> another screen with data-dc-goto="<screen id>".

Linked system (A2), replacing in `rules-doc.ts:235` "and a component's note in system.json before you build that
component" (code text, backend lane) with:

> and, before you build a component, its note in system.json and its example in <folder>/components/<id>.html: start
> from that markup and the system's tokens.

(kept as today when the system has no examples.)

Check sentences (backend, `src/service/check/report-text.ts`): "layout.json is written by Design Chamber for the user;
your change may be lost." · "You put "pricing" on Admin, but the user moved it to Main. Yours is ignored." · "The user
edited the note "legal?"; your change to it is ignored." · "pricing had a position the user set; the screen is gone." ·
"This Design Chamber doesn't know the type "x". Use canvas or page." · A1: "Home uses the font "Inter", which the
system Acme doesn't have." (warning) · "Home hardcodes #1f6feb; use var(--brand-500)." (warning) · "Home has 6 spacing
values off the system's scale, for example 13px." (note).

Hand-edit lines (rendered by `src/shared/agent/hand-edits.ts`): "Moved 4 boards on Main (layout only)." · "Resized Home
to 1104 wide." · "Changed the font size of the "Get started" button on Home from 16 to 18 px." · "Replaced the hero
image on Home with assets/hero-2.jpg." · "Linked "Continue" on Cart to Shipping." · "Added a note "Needs legal review"
on Main." · "Added the wall Admin with 6 screens." · "Replaced "Sign in" with "Log in" in 6 places on 3 screens." ·
"Locked the hero heading on Home." Size tests are the playbook's (B.5): SKILL.md ≤ `SKILL_SELF_BUDGET`
19,000 with all types shipped and with none, `canvas.md` ≤ 12,000, all reference docs ≤ 90,000.

---

## L. V3: design systems (slices S-A to S-F)

| Item | Design | Files |
|---|---|---|
| A1 checks against the system | `systemFitFindings`: from the design's copy (`system/`): font families (`font-family` values in screen CSS and `style` attributes, first family normalised) not in the system's `type` families → **warning** `system-font`; colour literals equal (after `normaliseValue`, `drift.ts:41`) to a token value → **warning** `system-colour-token` naming the token (first by system order, "or" for a tie); spacing, radius and font-size literals off the scales → one **note** per kind with count and first 3 examples. Overrides in the design's `tokens.css` are never reported. "Follows the project" and no-system designs: skipped. Finding text carries token names, counts and file names only | `check/system-fit.ts`, `check/static.ts` |
| A2 examples in rules | §K | `rules-doc.ts` |
| A3 New design with this system | system page action and Mark ready toast open the New dialog with `system` preset; Draft: off "Mark it ready first."; system gone at Create: the dialog's existing fallback keeps the brief | `ui/systems/system-page.ts`, `new-dialog.ts` |
| A4 Logo or Reference | `logos[].role` absent = logo; Reference files land in `sources/references/`; never copied, exported or on the living page; guess: aspect within 1:3 and ≤ 512 px or SVG → logo, else reference | `new-system-model.ts:57-61`, `systems/assets.ts`, `living-html.ts` (filter) |
| A5 Review updates | routes 3 to 5; per design reuses the single update path (version first, overrides kept, `system-update` reason); a design whose `design.json` or copy changed since the plan is skipped with its reason; the batch record lives in memory 30 min (`batchId`); root change ends it | `systems/review-updates.ts`, `ui/systems/review-updates-sheet.ts` (new) |
| A6 code changed | route 7 compares the recorded source files' hashes (provenance already recorded, audit §12) within today's scan bounds, no link followed; page line and a folded **Code changed** badge in the list and tile, never re-syncs | `systems/drift.ts`, `systems-list.ts`, `system-tile.ts` |
| A7 board polish | KI-43, KI-36, KI-42, KI-35 per their fix prompts; row menu Continue in chat, Pin to project | as named in `known-issues.md:105-160` |
| A8 docs and themes notice | extraction counts selector blocks that look like themes but are not light or dark (`[data-theme=x]`, `.theme-x`, `[data-mode=x]`) and names up to 5 in the scan summary: "Found 2 other themes (ocean, contrast). Design Chamber reads light and dark; tell the agent if they matter." | `systems/extract.ts`, `token-edit.ts:366-367` |
| S1 asset groups | `system.json` `assetGroups: { id, name, tile: 's' \| 'm' \| 'l', items: string[] }[]` (≤ 24); existing logos show as a virtual "Logos" group with nothing rewritten until a user change; video (mp4, webm, ≤ 32 MB) plays muted on the board; the living page shows a still captured by the existing headless example pipeline (`living-examples.ts`); PDF shows icon and page count (Phase 3 `checkReference` counter) | `system-json.ts`, `systems/asset-groups.ts`, `systems/board-html.ts`, `living-html.ts` |
| S2 Files | route 6; removal = system edit op `files-trash` to `<root>/.trash` with Undo 30 min; a used file asks first | `systems/files.ts`, `ui/systems/files-view.ts` (new) |
| S3 Ask about this | UI only: every panel row's ⋯ and Alt+Enter put a chip in the system ask bar (up to 10) | `ui/systems/section-panel.ts`, `system-ask.ts` |
| S4 component groups | `system.json` `componentGroups` (≤ 24), user rename and order win (system edit op); "Other" for ungrouped | `system-json.ts`, board and panel |
| S5 cover | drawn from system data only (name, description, plates, first Logos item, updated) on the page (host chrome) and the living page (generated, escaped) | `ui/systems/system-board.ts`, `living-html.ts` |

Limits rise per §G; `SYSTEM_FILES_MAX` and `SYSTEM_BYTES_MAX` are read by the copy and resync paths too, so the
design's copy still carries only what it uses (unchanged rule).

---

## M. Failure and recovery (per mutation)

| Action | Fails how | User sees | Way back |
|---|---|---|---|
| Create a new type (`POST /artifacts`) | root missing, disk full, name taken | today's New dialog error, brief kept | retry; nothing half-made (state, contract, scaffold are each atomic; a failed scaffold removes the folder it created) |
| Layout write | `layout.json` unreadable | banner "Your arrangement couldn't be read. The agent's layout is showing." with Try again | confirm to start a new arrangement (old one in Versions) |
| Layout write | file busy (locked on Windows) | "Design Chamber couldn't save that move. Try again." board snaps back | bounded retries in the executor (`BUSY_MESSAGE`) |
| Style, element, media, goto, replace | stale file | "Pricing changed while you were editing. Nothing was saved." values kept, Reload and try again | reload |
| Same | script-made element | AD-H1 sentence | Ask the agent |
| Same | invalid CSS | "Line 3: a value can't contain "}"." | edit and save |
| Replace all | one file fails mid-way | "Nothing was changed." (rollback) | retry |
| Wall delete or duplicate | cap or one step fails | cap sentence, or "Nothing was changed." | none needed |
| Media | type, size, pixels | "hero.heic isn't a picture Design Chamber can use (png, jpg, webp, gif, svg, mp4, webm)." / limit named | another file |
| Review updates | one design changed meanwhile | "Updated 4 designs. 1 skipped: Pricing changed while you were reviewing." with Undo | Undo (per design guarded) |
| Service down | any write | moving and editing off, "Design Chamber's service isn't running"; viewing works | service restarts on next action (existing) |
| Chrome missing | wall pictures, Set as thumbnail, video stills | off with the browser reason | Settings browser path |

---

## N. Edge cases (rule-3 walk)

- **Concurrency.** Agent rewrites a screen while the user drags its board: the board keeps the user's position and
  reloads (layout and screen files are different files). Agent rewrites the file while a style edit is in flight: CAS
  refuses, values kept. Two windows: layout patches merge per key (later wins); style edits are file CAS (second
  refused as stale). Rail and page: the page writes, the rail re-reads on the `files` event for `layout.json`.
- **Partial writes by the agent while the watcher fires.** `layout.json` mid-write by a misbehaving agent reads as
  unreadable → banner, no write. `design.json` mid-write: today's rule (never written over); placement uses the last
  readable state read only ("design.json can't be read right now.").
- **Retries and idempotency.** A layout patch replayed sets the same values (idempotent). Media create never
  replaces. Review updates per design is version-first and skip-if-current.
- **Missing or changed Designs folder.** Positions travel in each design; link cards to designs outside the new
  root show the placeholder; Review updates sheet ends with "Your Designs folder changed. Nothing was changed."
- **Theme switch mid-render.** Notes, stickies and chrome use CSS variables only; sticky contrast is token-derived so
  it recomputes with the theme; nothing caches colours.
- **Malformed or huge files.** `design.json` with 10,000 notes → first 200 kept, warning; `layout.json` over 2 MiB →
  unreadable state; `artifact.json` over 64 KiB → unreadable card.
- **Headless Chrome missing.** Wall works; check pictures, video stills, Set as thumbnail off; thumbnails fall back.
- **Service restart.** No state beyond caches: placement is recomputed from files; undo records live in
  `.chamber/edits.json` as today; Review updates batch undo is lost after a restart (stated in the toast's tooltip:
  "Undo lasts 30 minutes or until Design Chamber restarts").
- **Windows paths.** Wall and note ids are ASCII patterns; media names cleaned; `data-dc-src` paths always `/`;
  `classifyFolder` checks `design.json` existence through the platform's case rules (`Design.json` on Windows and
  macOS is the same file, so it counts as a marker there; on Linux it does not, and the check warns about the case).
- **Groups.** Agent turns a flow into a row: unit key `r:` changes, the old unit's offset becomes an orphan; members
  fall back to rule 3 (new lane if their agent spot is taken). The user's `a:` member keys still apply.
- **Directions added to an arranged screen.** New direction boards follow the new-board rule; the root keeps its spot.
- **Tidy up with locked boards.** Locked keys stay; the notice counts them.
- **Board cap.** The 3,001st board (any kind) is refused before the write with "A canvas holds up to 3,000 boards."
- **Responsive below a fixed element.** Overflows inside the board as a page would; the existing wide-content check
  covers it.
- **Print with 60 pages.** Wall shows 20 with "and 40 more pages"; PDF stops at Phase 3's length cap with its note.
- **Downgrade with a remembered Type of Whiteboard.** Falls back to All types (AD-L2).
- **Unknown type later recognised.** Shows as its type; nothing on disk changed.

---

## O. Performance: 40 screens per wall, 120 per canvas, rows of 20, 3,000 boards

| Cost | Bound | Reasoning |
|---|---|---|
| Live frames (the expensive part: a document per frame) | 12 page, 4 rail (`limits.ts:186-188`) | Independent of board count; unchanged |
| Mounted artboard shells on the open wall | ≤ 40 screens × 8 viewports = 320, typical 80; about 8 nodes each | ≤ 2,560 nodes; other walls are not mounted |
| Notes and other boards on one wall | up to ~2,900 (canvas cap 3,000) | above 400 boards, only boxes within the view plus `FRAME_UNLOAD_MARGIN` are in the DOM (uniform grid index, 2,048 px cells); culling runs on camera settle, O(n) ≤ 3,000 box tests, well under 1 ms |
| Pan and zoom | one transform on the world layer | O(1) per frame, as today |
| Drag | one board's transform per pointer move; snap candidates from neighbouring grid cells | O(k) per move, k neighbours |
| Placement | `placeBoards` on every design or layout change | O(n log n) for the new lane and overlap tests with the grid; n ≤ 3,000 |
| `layout.json` | ≤ 2 MiB; typical 3,000 boards × ~80 bytes ≈ 240 KB | parse a few ms; written once per drop, not per move |
| Versions | one per minute of arranging (coalescing) | no growth from drags |
| Checks | `CHECK_ARTBOARDS_MAX` 24 per run, one picture per wall | 120 screens do not raise the run's work; more walls add pictures within `WALL_PICTURE_BUDGET_MS` split across walls (each wall at least 2 s, walls past the budget get "not drawn this run") |
| Exports | Phase 3 caps (320 artboards, 160 slides) | open wall ≤ 40 screens fits; All walls may be refused by name |
| A row or flow of 20 on one line | 20 × (viewport width + `WALL_GAP` 96): 1080 wide ≈ 23,500 px, 1920 wide ≈ 40,300 px | inside `WORLD_HALF` 100,000 and `CAMERA_PAN_MAX` 1e6 (`limits.ts:192`); shells are 20 more boxes, not frames. Zoomed to fit, more than 12 boards are visible but only 12 load live (4 on the rail), the rest keep their thumbnail, exactly as a 40-screen wall does today. On the rail the row wraps at `directionColumns` 2 (`camera.ts:152`), 10 lines |
| A row of 20 in pictures | whole-wall picture fits ≤ `WALL_EXPORT_SIDE_MAX` 16,384 (`limits.ts:733`) by scale, a 40,300 px row at about 0.4 | the overview stays an overview; the agent reads the row up close with `dc look row:<name>`, which splits below scale 0.5 (playbook C.3) |
| A row of 20 in a check | 20 artboards ≤ `CHECK_ARTBOARDS_MAX` 24 | one row at one viewport fits one run; larger walls use `dc check --wall` and `--from-screen` batches (playbook PB-3, §E item 7) |
| Present and exports of a carousel | 20 slides, 20 PNGs | under `PPTX_SLIDES_MAX` 160 and the 320 artboard cap |

Confirmation gate (WP-C1 acceptance, measured, not assumed): a visual-harness scenario `free-canvas-perf` loads a fake
canvas with one wall of 40 screens × 2 viewports (two of them 20-screen rows at 1080 × 1350, one on a single line)
and 500 notes, runs a scripted 3 s pan and zoom and a 2 s board drag in
headless Chrome, and records frame times with `requestAnimationFrame` deltas; acceptance is p95 ≤ 20 ms on the CI
Ubuntu runner and no long task over 50 ms (`PerformanceObserver` `longtask`). A second run with 3,000 notes spread over
20 walls checks wall switching under 300 ms. If the gate fails, the cap the owner approved stays and culling is tuned
before ship; the numbers are reported to the owner either way.

---

## P. Not building

- An MIT whiteboard or canvas library for the design canvas: the wall already has camera math, live budget and
  frames; a library would replace working code and still need our sandbox rules. Data and Whiteboard decide their own.
- An HTML or CSS parser dependency: the tolerant scanners in `source-edit.ts`, `html-tags.ts` and `token-edit.ts`
  already decide writes and refuse what they cannot place.
- Agent-written screen positions: the agent places through marks; only notes take positions (D-C2 allows more; not
  needed to meet the spec).
- Editing selectors or adding new CSS rules in the code panel: own style and existing rule declarations cover the spec.
- A layers tree of script-built DOM: those elements can't be edited safely.
- Rail drag, phone editing (D-C4, D-C5). Nested sections, cross-wall groups. URL link cards.
- Moving canvases or pages to `artifact.json`: no migration exists or will.

---

## Q. Test plan (tests that can fail; mutation named for each risk test)

| Test file | Proves | Mutation that must turn it red |
|---|---|---|
| §A.10 table | the contract | as listed there |
| `test/shared/layout-json.test.ts` | caps, ids, finite numbers, unknown keys kept, unreadable state, patch and inverse | allow `NaN` x; drop unknown keys on serialise |
| `test/shared/wall-place.test.ts` | no-layout geometry equals today's `spaceGroupRows` output byte for byte; arranged wins; new lane never overlaps an arranged box (property test over random layouts); units move members; pulled-out tag; world clamp; determinism | remove the overlap test in rule 3; place units without offset |
| `test/shared/design-json.test.ts` (add) | a row and a flow of 20 are whole; the 21st shows as a normal screen with the warning | set `ROW_SCREENS_MAX` back to 12 (the 20-row test goes red) |
| `test/shared/walls.test.ts` | agent walls, user renames win, removed walls, groups never split, caps 40/120/20 | let a flow split across walls |
| `test/service/edits/ops-layout.test.ts` | one write per patch, version coalescing, inverse undo after an agent `design.json` rewrite, per-path undo refusal, two-window merge | undo by whole-file bytes |
| `test/shared/element-target.test.ts` | locate by path, id, class, text; script-built DOM differing from source refused; implicit tbody | ignore `className` in the match |
| `test/shared/css-safe.test.ts` | T1, T3, T4 hostile table (≥ 40 inputs incl. escapes `\7d`, `\3c`, comments, quotes) | allow `}` inside an unquoted value |
| `test/shared/style-edit.test.ts`, `css-edit.test.ts` | only the attribute or declaration range changes; re-scan equality; quotes and `&` escaped | skip the re-scan |
| `test/service/edits/ops-style.test.ts` | stale refusal, `system/` refusal, rule re-found or refused, ledger entry | write to the `src` the request names without validation |
| `test/service/edits/ops-media.test.ts` | sniffing, caps, pixel bound, no-replace names, SVG only as img, containment (`..`, NFD, reserved names) | accept by extension only |
| `test/shared/find-text.test.ts`, `ops-replace.test.ts` | text nodes only, never script/style/attributes, expectCount stale refusal, one version | match across element boundaries |
| `test/service/edits/ops-walls.test.ts` | duplicate all or nothing at the cap, delete with trash or move, one undo | partial duplicate on cap |
| `test/guest/bridge-inspect.test.ts` | caps and dropping of oversized `inspect-result`; `preview-style` sanitised | accept 1 MB results |
| `test/ui/no-html-sinks.test.ts` | §A.7 | as listed |
| `test/ui/arrange-model.test.ts`, `snap-model.test.ts`, `properties-model.test.ts`, `list-model` additions | selection, nudge debounce, snap, Type mapping of old tabs, Opened sort, sticky contrast ≥ 4.5:1 | map `pages` to canvas |
| `test/service/check/system-fit.test.ts` | A1 findings, overrides never reported, tie names "or", no system → none | report overrides |
| `test/service/systems/review-updates.test.ts` | per design version first, skipped with reason, batch undo guarded, root change ends | apply without version |
| `test/service/check/wall-picture.test.ts` (add) | arranged plan within caps, one picture per wall, notes as glyph text | draw notes from raw text without the KI-44 fallback |
| playbook B.5 tests (PB-2) | SKILL.md ≤ 19,000 with all types and with none; `canvas.md` holds the §K text and ≤ 12,000 | n/a (owned by PB-2) |
| Visual harness `free-canvas-*`, `library-types`, `hand-styling`, `walls` | 320/480 rail, 1400 page, phone 390, light and dark | n/a (browser-tester) |
| `free-canvas-perf` | §O gate | n/a |

All filesystem tests run on `test/helpers/tmp-root.ts`, never the real Designs folder.

---

## R. Work packages

Dependencies on Phase 3: L-1 needs Phase 3's T0 (route count 118, already landed) only. C-1 display needs nothing from
Phase 3; C-1's Whole wall export follows arrangement only after **WP-A2** (wall-compose); C-1's Present wall filter
needs **WP-C1/C2** (`present-sequence.ts` exists untracked, Present UI not built). C-3's "Present, export sheet and check
default to the open wall" needs **WP-B** (export sheet) and **WP-C2**. C-4's paged PDF needs **WP-A2** (pdf-writer). C-6
"Play from here" is independent; Present in arranged order needs WP-C2. Handoff naming walls needs **WP-I**. S-* slices
are independent of Phase 3 except S-E video stills (none: they use the existing living-example renderer). C-7 needs the
Whiteboard's shape tools (V5).

Against the agent playbook's packages (`phase-4-agent-playbook.md` §D): PB-0 follows this T0 (it extends the adapter
interface §A.2/A.4 with `lookParts` and `renderTrusted(part)` and sets the skill constants); PB-1 and PB-2 replace this
design's skill text work (WP-K keeps only its code-text part); PB-3 (`dc look`, `design_look`, `--wall`,
`--from-screen`) is how a 120-screen canvas is seen, and its `--wall` batch needs WP-C3's `screensOfWall`; PB-5 (the
carousel example, 7 slides in one flow) is valid at either row cap.

### T0 Contracts and stubs (High | M) **Agent:** main agent (Opus medium) · **Blocks:** all
**Files:** `src/shared/{types,api,limits,bridge-protocol,design-json}.ts` (types §F, 7 routes with owner `P4L` and stub
handlers answering `NOT_BUILT_MESSAGE`, limits §G, `inspect`/`inspect-result`/`preview-style`, design.json additive
fields parsed and preserved with warnings), `src/shared/artifact-types.ts` (registry with canvas, page, system shipped;
data and whiteboard `shipped: false`), `test/shared/api.test.ts` (118 → 125), `src/guest/fake-services.ts` stubs,
`FLOW_STEPS_MAX` and `ROW_SCREENS_MAX` 12 → 20 (§G) with a 20-member row and flow test,
`documentation/known-issues.md` downgrade lines (§A.5, §D.3), `docs/SPEC.md` §14 pointer (already added by this design),
the contract's shared types used by every type (`CheckAdapter`, `LookPart` placeholder until PB-0, `VersionTarget`
with `mediaRule`, `ChipBody.kind`, `CheckReport.kind`, `DesignFileClass` `incoming`). Route counts and the order of
the three T0s: §V.
**Acceptance:** gates pass; old designs normalise exactly as before (existing tests green, the full-row tests now at 20);
new fields round-trip. The UI that names the cap ("A row holds up to 20 screens.") follows from the constant.

### WP-L1 Type contract service (High | M) **Agent:** backend-developer (**Opus**: filesystem writes, untrusted files)
`classifyFolder` wiring in `root.ts`, `store.ts`, `check/target.ts`, `dc.ts`; `service/artifacts/**`; `POST /artifacts`
and the `POST /chip` type widening; `VersionTarget` (the `mediaRule` field, honoured by Whiteboard W2); the generic
`checks: 'type'` engine dispatch (A.4, A.11 item 3) with `TRUSTED_DOCUMENT_CSP`; unknown-type guards; §A.10 tests. **Depends:** T0. **Docs:** `features/library-types.md`.

### WP-L2 Library UI (High | M) **Agent:** ui-ux-developer (Sonnet high; Opus for the tile row's first pass as a new flow)
§B.1. **Depends:** T0 (fake service), WP-L1 for the real list. **Docs:** `pages/library.md`, `rail.md`, `full-screen-page.md`.

### WP-C1a Layout core (High | L) **Agent:** backend-developer (**Opus high**)
`layout-json.ts`, `wall-place.ts`, `walls.ts` (resolve only), `ops-layout.ts`, detail `layout`, version layout route,
thumbnail choice, arranged check pictures, `design_read`. **Depends:** T0. **Parallel with:** WP-L1, WP-S*.

### WP-C1b Arrange UI (High | L) **Agent:** ui-ux-developer (**Opus**: new interaction model)
`board-set.ts` integration, arrange controller and toolbar, minimap, Tidy up, rail and phone display, perf gate
scenario. **Depends:** WP-C1a. **Shared file:** `board-set.ts`, `design-view.ts` (sequence C1b → C2 → C3 → C5).

### WP-C2 Notes (Med | M) **Agent:** ui-ux-developer (Sonnet high); `note-text.ts` and `markdown-link.ts` move by backend (Sonnet)
**Depends:** WP-C1b.

### WP-C3 Walls (Med | M) **Agent:** backend (Opus: multi-file op) for `ops-walls.ts`, `screensOfWall` callers in check,
export plan, present; ui-ux (Sonnet high) for the strip. **Depends:** WP-C1b; Phase 3 WP-B, WP-C2 for the defaults.
**Blocks:** PB-3's `--wall` batch and the `wall:<id>` look target.

### WP-C4 Sizes (Med | M) **Agent:** backend (Opus: writes, PDF path) for `ops-sizes.ts` and print capture; ui-ux (Sonnet)
for presets and responsive handles. The check pictures arranged responsive widths (at the stored width) and print
boards (one picture per page, ≤ `PRINT_WALL_PAGES_MAX`) (playbook §E item 6). **Depends:** WP-C1b; Phase 3 WP-A2; the
check half goes after PB-3 when PB-3 lands first (both touch `check/render.ts`).

### WP-C5a Style core (High | L) **Agent:** backend-developer (**Opus high**; QA on **Fable**)
`css-safe.ts`, `element-target.ts`, `style-edit.ts`, `ops-style.ts`, `ops-element.ts`, bridge `inspect` and
`preview-style`, `bundle.ts` `data-dc-src`. **Depends:** T0. Can start in parallel with C-1 (no shared files except
`pipeline.ts` op map, which T0 stubs).

### WP-C5a-UI Properties panel (High | L) **Agent:** ui-ux-developer (**Opus**: new flow) · **Depends:** WP-C5a, WP-C1b.

### WP-C5b Layers, code, media (High | L) **Agent:** backend (**Opus high**, QA on **Fable**) for `css-edit.ts`,
`ops-css.ts`, `ops-media.ts`, upload cap; ui-ux (Opus) for layers and code panels, drop and crop. **Depends:** WP-C5a.

### WP-C6 Prototyping and find (Med | M) **Agent:** backend (Opus) for `ops-goto.ts`, `find-text.ts`, `ops-replace.ts`;
ui-ux (Sonnet high) for find bar, connectors, Play from here. **Depends:** WP-C5a (target), WP-C3 for All walls.

### WP-C7 Link cards (Low | M) **Agent:** ui-ux (Sonnet high), backend review of target rules (Sonnet). **Depends:**
WP-C2; V5 tools for shapes.

### WP-S-A Quick wins A2, A3, A4, A8 (Med | S) **Agent:** backend (Sonnet) for A2, A4, A8; ui-ux (Sonnet) for A3, A4;
docs drift by a small model (Haiku high is enough: copy only). **Depends:** T0.
### WP-S-B A1 and A6 (Med | M) backend (Sonnet high; Opus for the A6 project-file read) + ui-ux (Sonnet) for the badge.
### WP-S-C A5 Review updates (High | M) backend (**Opus**: multi-design writes) + ui-ux (Sonnet high).
### WP-S-D A7 polish (Med | M) ui-ux (Sonnet) and backend (Sonnet) per KI fix prompt.
### WP-S-E S1 asset groups, S5 cover (Med | M) backend (Opus: limits, uploads) + ui-ux (Sonnet high).
### WP-S-F S2 Files, S3, S4 (Med | M) backend (Sonnet high) + ui-ux (Sonnet high). **Depends:** WP-S-E.

### WP-K Guidance code text (Med | S) **Agent:** backend-developer (Sonnet high) for `rules-doc.ts` (A2), `hand-edits.ts`,
`report-text.ts` check sentences (§K). **Depends:** T0. The skill text (chooser, `canvas.md` with the §K blocks) is
**PB-1** (rules author) and its build is **PB-2**; WP-K no longer edits `rules/**` or the skill build. `report-text.ts`
goes WP-K → PB-3 (playbook order).

### QA
qa-tester (Opus medium) after each WP; **Fable** for WP-C5a, WP-C5b, WP-L1 and any second round on a risk surface;
browser-tester (Sonnet) after every UI WP. Per the user's routing preference, S-sized copy and docs tasks may go to a
cheaper non-Anthropic model the main agent picks.

### Order and parallelism
```
T0 ─┬─ WP-L1 ── WP-L2
    ├─ WP-C1a ── WP-C1b ─┬─ WP-C2 ── WP-C7 (after V5 tools)
    │                    ├─ WP-C3 (after Phase 3 WP-B, WP-C2)
    │                    └─ WP-C4 (after Phase 3 WP-A2)
    ├─ WP-C5a ─┬─ WP-C5a-UI (after WP-C1b)
    │          ├─ WP-C5b
    │          └─ WP-C6 (after WP-C3 for All walls)
    ├─ WP-S-A, WP-S-B, WP-S-C, WP-S-D (parallel)
    ├─ WP-S-E ── WP-S-F
    ├─ WP-K (code text) ── PB-3 (report-text.ts)
    └─ PB-0 ─┬─ PB-2 (with PB-1's content; canvas.md carries §K)
             └─ PB-3 ── PB-4a, PB-4b (their types' WPs); PB-3 --wall after WP-C3
PB-1 (rules author) starts now; canvas.md's §K blocks are final in this design
```
Shared files to sequence (main agent): `src/ui/wall/board-set.ts` and `design-view.ts` (C1b → C2 → C3 → C5a-UI → C6 →
C7); `src/service/edits/pipeline.ts` op map (T0 stubs every op, each WP replaces only its module); `src/ui/main.ts` and
the page and rail apps (L2 first); `src/service/check/engine.ts` (C1a → C3 → S-B); `system.json` parser
(`system-json.ts`, S-A → S-E → S-F); `package.json` (`commands` `/data` and `/board`, main agent only);
`src/service/check/render.ts` (Phase 3 → PB-3 → WP-C4's check half); `src/service/check/report-text.ts` (WP-K → PB-3);
`rules/DESIGN-RULES.md` and `rules/reference/canvas.md` (PB-1 only, one rules author at a time).

---

## S. Risks

| Risk | Severity | Mitigation |
|---|---|---|
| A write into agent HTML or CSS corrupts a design or opens injection | High | source-decides locator, `css-safe` refusals, re-scan verification, version first, rollback, Fable QA |
| An old build corrupts a new type | High (removed) | `artifact.json` sibling contract; old-build fixture test |
| Placement disagrees between surfaces | Med | one pure `placeBoards`; rail uses page geometry once arranged |
| Performance at caps | Med | live budget, culling, measured gate (§O) |
| Agents write `layout.json` | Med | treated as untrusted, check warning, guidance says never |
| Host storage namespace (2,000 keys) fills with `view:<slug>`, `present:*`, `export:*` keys | Low (pre-existing) | 🔵 FYI for the main agent: a later cleanup of stale per-design keys |
| Upload of 32 MB through 75 KB chunks is slow (≈ 600 requests) | Low | progress in the drop layer; cancel; Data's disk-staged path (AD-D22) |

---

## T. Docs to update (§4 contract; each WP updates its own)

`documentation/features/library-types.md` (new, WP-L1/L2), `free-canvas.md`, `canvas-walls.md`, `hand-styling.md` (new,
C slices), `screens-and-directions.md`, `edit-on-canvas.md`, `design-systems.md`, `design-system-brand-files.md`,
`rendering-versions-export-thumbnails.md`, `phone.md`, `agent-instructions.md`, `design-checks.md`,
`projects-and-folders.md`; pages `library.md`, `full-screen-page.md`, `rail.md`, `rail-panel.md`, `viewer.md`,
`design-systems.md`; `documentation/specs/row-marks.md` R19 and Out of Scope pointer (WP-C1a); the row and flow cap
of 20 in `row-marks.md`, the flow rows spec and `features/screens-and-directions.md` (T0); `docs/SPEC.md` §6
(artifact contract, layout.json), §7 (routes), limits, after T0 lands (architect on the main agent's request);
`known-issues.md` downgrade lines (T0).

---

## U. Amendments to the requirement spec

1. Design video per file is **32 MB** (owner's system answer applied to designs too), not the proposed 50 MB; per
   design 200 MB stands. (PR 6a: until linked media (PR 6b, `mediaRule: 'link'`) reaches designs, a design holds at
   most 100 MB in all, the most it can keep versions of; a Replace past it is refused. KI-205.)
2. New-type folders are invisible to builds before Phase 4 (they cannot show an unknown-type card they don't know
   about); the card applies from Phase 4 on.
3. The agent does not write screen positions in Phase 4 (it may position its notes); the spec's open question on
   D-C2 is answered "marks only".
4. Check pictures: one per wall (`wall.png` for the first wall, `wall-<id>.png` for the others).
5. Rows and flows hold 2 to **20** screens (owner decision with the agent playbook, its Q1).
6. Agent guidance follows the agent playbook: no Types list or canvas paragraph in SKILL.md; the chooser carries the
   types and `reference/canvas.md` carries the canvas rules. The whiteboard command is `/board`; data's is `/data`.

## Open Questions

None for the owner. For the main agent: confirm the "Downgrade" and "older build" known-issues wording in T0; confirm
at WP-C1b start that host frames do not already pass a pointer-capture restriction that blocks board drag across the
iframe edge (the wall's Edit mode sets `pointer-events: none` on frames, `docs/SPEC.md:1265`, so it should not).

## V. Phase 4 combined order

Across this design (P4L), Data (`phase-4-data-technical.md`, P4D), Whiteboard (`phase-4-whiteboard-technical.md`,
P4W) and the agent playbook (`phase-4-agent-playbook.md`, PB). Each design's own order stays valid inside its lane;
this section fixes the order between lanes.

### V.1 Routes and `ROUTE_OWNERS`

| Lands in | Owner key | New routes | Total after | Prefixes |
|---|---|---|---|---|
| today (Phase 3 T0 landed) | | | **118** (`test/shared/api.test.ts:20`) | |
| Phase 4 T0 (this design) | `P4L` | 7 | **125** | `/artifacts`, `/designs/:slug/versions/:vid/layout`, `/systems/:id/review-updates` (3), `/systems/:id/files`, `/systems/:id/code-changed` |
| PB-0 (playbook) | none | 0 | 125 | `dc look` and `design_look` are CLI and plugin, no route |
| T0-D (Data) | `P4D` | 23 | **148** | `/data/:slug/...` |
| W-T0 (Whiteboard) | `P4W` | 24 | **172** | `/whiteboards/:slug/...`, `/board-templates`, `/whiteboard-imports` |

T0-D and W-T0 may land in either order; each bumps the asserted total by its own count from whatever the file holds,
and each adds its own owner block to `test/shared/api.test.ts` (the earlier-owners line keeps every prior block). Every
T0 registers its routes as stubs answering "Not built yet." through the real router with the bearer check. Changed
existing types that more than one design touches, and who adds each: `ChipBody.kind` (`P4L` T0 widens it to the three
values at once), `CheckReport.kind` (`P4L` T0), `DesignFileClass` `incoming` (T0-D), `ExportKind` and `ExportJobBody`
(T0-D data kinds, then W-T0 board kinds), `CreateUploadBody.purpose` (T0-D `data-file`, `P4L` T0 `media`; whichever
lands second adds its value), `ChangeEvent` (W-T0), `ChangeKind` (T0-D), `HandEdit` (all three, each its own kinds).

### V.2 Shared WP0 files (one writer at a time; the main agent sequences and notifies every lane)

| File | Writers, in order |
|---|---|
| `src/shared/limits.ts` | Phase 4 T0 (§G, row and flow cap 20) → PB-0 ("Agent look") → T0-D ("Phase 4: Data") → W-T0 ("Phase 4: whiteboard"); later changes only through the main agent |
| `src/shared/api.ts` | Phase 4 T0 (`P4L`, contract types) → T0-D (`P4D`) → W-T0 (`P4W`) |
| `src/shared/types.ts` | Phase 4 T0 (design.json fields, `HandEdit` library kinds, `CheckReport.kind`) → T0-D (`ChangeKind`, data `HandEdit`, `ArtboardCheck.scheme`, `CheckParams.part`) → W-T0 (`ChangeEvent`, `board` `HandEdit`, board check fields) |
| `src/shared/artifact-types.ts` | Phase 4 T0 (registry, canvas, page, system) → T0-D (data entry) → W-T0 (whiteboard entry); `shipped: true` flips are the main agent's, one per release |
| `src/shared/bridge-protocol.ts` | Phase 4 T0 (`inspect`, `preview-style`) → T0-D (`open-part`) → Whiteboard W8 (embed messages, after its gate) |
| `src/shared/design-files.ts` | T0-D only (`incoming`) |
| `src/shared/agent/skill-doc.ts` | PB-0 (constants) → PB-2 |
| `src/guest/fake-services.ts` | Phase 4 T0 → T0-D → W-T0, then each slice's backend WP in turn |
| `src/service/check/engine.ts` | WP-L1 (generic dispatch) → WP-C1a (arranged pictures) → W1-C and WP-D1g (adapters only; engine untouched beyond registration) → WP-C3 (walls) → WP-S-B (A1) |
| `src/service/check/render.ts` | Phase 3 → PB-3 → WP-C4 check half |
| `src/service/check/report-text.ts`, `src/cli/dc.ts` | WP-K → WP-L1 (`dc` dispatch) → PB-3 → W1-C and WP-D1g, one at a time |
| `src/service/versions.ts` | WP-L1 (`VersionTarget`) → Whiteboard W2 (`mediaRule` implementation) |
| `src/service/uploads.ts` | WP-D1d (disk staging) → WP-C5b (`media` purpose) |
| `src/service/routes/chat.ts`, `src/shared/agent/rules-doc.ts` | WP-K → W1-B / W1-G (`/board`) and WP-D1f (`/data`), never at once → WP-D3 → WP-D5 (WP-D3 and WP-D5 are Phase 5) |
| `src/ui/main.ts`, `src/ui/types/registry.ts` | WP-L2 (registry, library) → W1-E and WP-D1e (register their `TypeView`) |
| `src/ui/styles.css`, `src/ui/components/icons.ts` | WP-L2 → WP-C1b → W1-E and WP-D1e → later UI WPs in turn |
| `package.json`, `scripts/build.mjs` | main agent: `/board` with the whiteboard release, `/data` with Data D1, fonts copy (W1-A), snapshot entry (D8), `blocks` (D7), `sessionControl` (D5, Phase 5, after Q-D1) |
| `rules/**` | the rules author only: PB-1 → W1-G and WP-D1f texts → PB-5 |

### V.3 One dependency graph

```
Phase 3 (WP-A2, WP-B, WP-C2, WP-H, WP-I as named per node)
Phase 4 T0 (P4L, contract) ─┬─ PB-0 ─┬─ PB-2 (with PB-1 text) 
                            │        └─ PB-3 ─┬─ PB-4a (after W1-C)
                            │                 └─ PB-4b (after D1c, D1d, D1g)
                            ├─ WP-L1 ─── WP-L2
                            ├─ WP-K
                            ├─ WP-C1a ── WP-C1b ─┬─ WP-C2 ── WP-C7 (after Whiteboard W3 shapes)
                            │                    ├─ WP-C3 (Phase 3 WP-B, WP-C2) ── PB-3 --wall
                            │                    └─ WP-C4 (Phase 3 WP-A2; check half after PB-3)
                            ├─ WP-C5a ─┬─ WP-C5a-UI (after WP-C1b) ─ WP-C5b (media after WP-D1d uploads)
                            │          └─ WP-C6 (after WP-C3)
                            ├─ WP-S-A, S-B, S-C, S-D; WP-S-E ── WP-S-F
                            ├─ T0-D ─┬─ D1a ── D1b ─┐
                            │        └─ D1c ────────┴─ D1d (after WP-L1) ─┬─ D1e, D1f, D1g ── Data release 1
                            │                                             ├─ D6 (D6 after Phase 3 WP-C2), D7, D8 (Phase 3 WP-A2); D2, D3, D10 are Phase 5 (6c)
                            │                                             └─ D4 (Phase 3 WP-H) ── D5 (Q-D1) ── D9
                            └─ W-T0 ── W1-A ─┬─ W1-B ── W1-D ── W1-E (after WP-L2 registry) ── W4-B ─┐
                                             ├─ W1-C ── PB-4a                                       ├─ Whiteboard release 1
                                             ├─ W4-A                                                │
                                             └─ W1-G (after PB-2) ──────────────────────────────────┘
                                                Whiteboard W2 (after WP-L1 VersionTarget) ── W6 (Phase 3 WP-A2, WP-C2); W3, W5, W7, W9; W8 (gate)
PB-1 (rules author) starts now; PB-5 after PB-1
```

Hard cross-lane edges, the only ones: every type needs **WP-L1** (store, dispatch, `VersionTarget`) and **WP-L2**
(`TypeView` registry) before its editor mounts; **PB-2** before any type's reference doc ships; **PB-3** before PB-4a,
PB-4b and WP-C4's check half; **WP-D1d** (disk-staged uploads) before WP-C5b media; **Whiteboard W3** shapes before
WP-C7; **WP-C3** before PB-3's `--wall`.

### V.4 Recommended release order (slices the user gets)

| Release | Slices | Why this place |
|---|---|---|
| 1. Foundation | Phase 4 T0, L-1 (library types for canvas, page, system; unknown card; Type select; Opened), PB-0 to PB-3 (chooser, reference docs, `dc look`), WP-K, S-A, S-D | every later type and the canvas sit on it; no new type is visible yet; the agent gets the chooser and `dc look` at once |
| 2. Free canvas | C-1, C-2, S-B, S-C | the largest change to existing designs, shipped on its own so a regression is easy to place; needs nothing from new types |
| 3. Whiteboard | W1, W4, PB-4a (`shipped: true`, `/board`) | no Phase 3 dependency in its first release; reuses Release 1 whole |
| 4. Data | D1a to D1g, PB-4b (`shipped: true`, `/data`) | its first release has no Phase 3 dependency either; after the whiteboard because it brings the disk-staged uploads Release 5 reuses, and its own QA is longer (parsers, evaluator) |
| 5. Canvas depth | C-3 walls, C-4 sizes, C-5a hand styling, S-E, S-F | C-3 and C-4 wait for Phase 3 WP-A2, WP-B, WP-C2; C-5a is the highest-risk hand edit and ships alone with Fable QA |
| 6a. Second wave: canvas | C-5b, C-6 | builds on a shipped first release; C-5b's media needs Release 4's uploads |
| 6b. Second wave: whiteboard | Whiteboard W2, W3, W5 | builds on the shipped whiteboard (Release 3) |
| ~~6c. Second wave: data~~ | ~~Data D2, D3, D10~~ | Moved to Phase 5 by the owner (2026-12-21, PR 6c). Not part of Phase 4 |
| 7. Ways out (live data moved to Phase 5, 2026-12-21) | C-7 (after W3), Whiteboard W6, W7, W9, W8 (after its gate); Data D6, D7, D8 (D4, D5 and D9 are Phase 5) | the parts that wait on Phase 3 exports and Present, owner answers or the embed gate |

Releases 3 and 4 may swap if the Data lane finishes first; nothing else in the table depends on their order except
C-5b, which needs D1d's uploads whichever comes first. Releases 2, 3 and 4 can be built in parallel after Release 1;
they are released one at a time so each has its own QA and browser round.

## Handoff

Architecture Complete → main agent (task breakdown: T0 first, then WP-L1, WP-C1a, WP-C5a, WP-S-A..D, WP-K in parallel)
