# Phase 4 technical design: library types, the free design canvas, design system gaps

Status: technical design (architect, 2026-12-19), branch `feat/phase-3`. Requirement specs:
`documentation/specs/phase-4-library-and-canvas.md` (V1 library types, V2 free canvas, V3 design systems; slices
L-1, S-A to S-F, C-1 to C-7) and `documentation/specs/phase-4-design-systems-audit.md` (items A1 to A8). Owner
answers: `docs/BRIEF.md`, "Owner decisions (2026-12-19, Phase 4 and Phase 5)": full hand styling (C-5a and C-5b)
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
| systems | copy | copy | n/a (`none`) | its design (expected `reads`) | its design |
| thumbnail | render-html | render-html | plate | its design (expected `render-trusted`) | its design (expected `render-trusted`) |
| projects and folders | both | both | project | its design | its design |
| linked chat, references, mentions | yes, yes, yes | yes, yes, yes | yes, no, no | its design | its design |
| trash, rename | yes, yes | yes, yes | yes, yes | yes, yes (required) | yes, yes (required) |

`trash`, `rename` and `linkedChat` are **required** for every `artifact-json` type (the library's ⋯ and Continue in
chat rely on them); a type that cannot offer them is a design defect, not a flag.

### A.4 How the service handles a type generically

One adapter per type on the service side (`src/service/artifacts/registry.ts`, new):

```ts
type ArtifactAdapter = {
  spec: ArtifactTypeSpec;
  /** Extra file classes inside the folder (e.g. a type cache that is not content). Default: designFileClass. */
  fileClass?: (rel: string, foldsCase: boolean) => DesignFileClass;
  /** Summary facts from the type's own files, bounded reads only (≤ ARTIFACT_SUMMARY_READ_BYTES 1 MiB). Never throws. */
  summarize: (dir: string, state: ArtifactState, signal: AbortSignal) => Promise<ArtifactFacts>;
  /** Files to write for a new item (paths relative to the folder, contained), after artifact.json and the state. */
  scaffold: (input: { title: string; brief: string; now: IsoDate }) => { rel: string; bytes: Uint8Array }[];
  /** Validates one stored comment anchor; null drops the comment with a warning. */
  parseAnchor?: (raw: unknown) => JsonObject | null;
  /** Trusted render for thumbnails and checks (A.6); the HTML it returns holds no agent markup. */
  renderTrusted?: (dir: string, signal: AbortSignal) => Promise<{ html: string; width: number; height: number }>;
  check?: CheckAdapter;   // the type's static and render checks, run by the existing check engine shell
};
type ArtifactFacts = { pending: boolean; counts: { label: string; n: number }[]; warnings: DesignWarning[] };
```

| Concern | Generic rule | Existing code it extends |
|---|---|---|
| **List** | `GET /designs` keeps `designs: DesignSummary[]` for page and canvas only (so nothing that iterates designs meets another type) and gains `artifacts: ArtifactSummary[]` for every `artifact-json` folder, known or unknown. Systems keep `GET /systems`. The library model merges the three | `store.ts:599-626`; `DesignListResponse` (`api.ts:174`) |
| **Read** | `classifyFolder` (A.1) runs first for every slug folder; `artifact-json` folders go to `createArtifactStore` (new), designs to today's store | `store.ts:269-352` unchanged for designs |
| **Create** | `POST /artifacts` `{ type, title, brief, projectDirectory, sessionId? }`: slug minted like designs (`SLUG_PATTERN`, unique across all types, one namespace), writes `artifact-state.json`, then `artifact.json`, then `scaffold()` files, each atomic after `resolveInside`; refuses a type with `shipped: false` or `create.*` off | `store.create` (`store.ts:633`) slug rules |
| **Watch** | No new watcher. Events for any slug folder already arrive (`watch.ts:94`, `:404`). The artifact store reconciles `added` and `files` events for its folders (P1/P2 adoption, the `folderRequest`/`systemChoice` acts), using the type's `fileClass` for "agent writing" and thumbnail triggers (`touchesDesign`) | `watch.ts`, `design-files.ts` `touchesDesign` |
| **Versions** | The version store is file-based on a folder (`versions.ts:93`, `:156`, `:253`). It gains a `VersionTarget = { dir, fileClass, liveState }` resolved through the registry instead of `store.get` (`versions.ts:609-612`); format of `.versions/` unchanged; tracked set = files the type's `fileClass` calls `design` (so `.chamber/**` and `artifact-state.json` are never versioned, `artifact.json` is). Turn snapshots: `design-index.ts` lists artifact items with a `sessionId` when `versions: 'turn+manual'` | `versions.ts`, `design-index.ts:42`, `turn-events.ts` |
| **Trash** | `DELETE /designs/:slug` works for every known type (folder move to `<root>/.trash/<slug>-<stamp>`, `store.ts:719-732`); refused `409` for unknown types | unchanged route |
| **Rename** | `PATCH /designs/:slug { title }` dispatches by type: design.json path today, `artifact.json` compare-and-swap for new types | unchanged route |
| **Thumbnails** | `render-html`: today's pipeline. `render-trusted`: the thumbnail queue renders `adapter.renderTrusted()` HTML in the same offline browser (`check/render.ts` memory document) with its own CSP `default-src 'none'; img-src blob: data:; style-src 'unsafe-inline'`, no script; `plate` and `none`: no render | `thumbnails.ts:328`, `:418` read through the registry |
| **Routes** | Generic routes keep the `/designs/:slug` prefix and dispatch by type: detail (answers `ArtifactDetail` for new types), rename, trash, versions (list, create, diff, restore), comments (when `comments` is not `none`), folders and memberships, reveal, link session, checks (when not `none`). Type-specific routes live under the type's own prefix (`/whiteboards/:slug/...`, `/data/:slug/...`), owned by that type's design | `api.ts` `ROUTE_OWNERS` |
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
  `openchamber.panel`). A type's slash command (`/whiteboard`, `/data`) is a manifest `commands` entry the main
  agent adds when that slice ships.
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

- **Skill and rules.** The skill gains a "Types" list (V1 text in §K): one line per shipped type with when to pick
  it and its contract file. A type not shipped in this build is never listed (built from `ARTIFACT_TYPES` with
  `shipped: true` at build time by `scripts/build.mjs` through `skill-doc.ts`).
- **Per-type guide.** Each `artifact-json` type ships a reference doc in the skill (`reference/<type>.md`, rules
  author) with: the `artifact.json` example, the content files and their schema, the write order (artifact.json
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
      comments, `renderTrusted` if its thumbnail is `render-trusted`, `check` if `checks: 'type'`.
- [ ] Its folder never holds `design.json`, `index.html`, `screens/` or `.chamber/state.json` at the top level; its
      scaffold and its agent guide say so; its check reports a violation.
- [ ] A `TypeView` with `newFlow` and `mount` for each surface its capabilities name, phone mode included.
- [ ] Host-code drawing that passes A.7 rules 1 to 6, with the hostile-fixture test.
- [ ] Its type-specific routes under its own prefix, each with the bearer check (`http.ts`, unchanged) and
      `resolveInside` containment, typed in `api.ts` with a route owner.
- [ ] A mark (icon) and names drawn from host tokens; never colour alone.
- [ ] Agent guidance: the Types line, the reference doc, and `dc check` behaviour.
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

---
