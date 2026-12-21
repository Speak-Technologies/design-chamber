# Design Chamber Phase 4: spec review and build plan

Architect, 2026-12-20. Reviewed against `feat/phase-3` at `1aeb31a` (PR #55 open, Phase 3 built). Nothing in the
repository was edited. Sources: `docs/BRIEF.md`, `docs/SPEC.md` §12 and §14, and the Phase 4 specs in
`documentation/specs/` (library and canvas technical with contract §A and order §V, data technical, whiteboard
technical, agent playbook, Claude-native notes, the three requirement specs and the design systems audit).

Short names used below: **LIB** = `phase-4-library-and-canvas-technical.md`, **DATA** = `phase-4-data-technical.md`,
**WB** = `phase-4-whiteboard-technical.md`, **PB** = `phase-4-agent-playbook.md`.

Contents: Part 1 review (what was confirmed, 27 contradictions resolved) · Part 2 build plan (PRs 1 to 5, 6a, 6b and 7; live data and 6c data depth moved to Phase 5 on 2026-12-21) · Part 3 top 10
risks and open questions.

---

# Part 1. Spec review against the code

## 1.1 Confirmed as the specs say (checked this session)

| What the specs rely on | Where it is | State |
|---|---|---|
| Route count 118 | `test/shared/api.test.ts:20`, `ROUTE_OWNERS` `src/shared/api.ts:1214` | matches LIB §V.1 |
| `isDesignFolder` four markers | `src/service/root.ts:55-59` | matches LIB A.0 |
| `SLUG_PATTERN`, `SCREENS_MAX` 40, `FLOW_STEPS_MAX` 12, `ROW_SCREENS_MAX` 12, `ROW_COLUMNS_MAX` 12 | `src/shared/limits.ts:8`, `:48`, `:389`, `:396`, `:398` | matches |
| Live frame budget 12 and 4 | `limits.ts:186-187` (`PAGE_LIVE_FRAMES_MAX`, `RAIL_LIVE_FRAMES_MAX`) | matches |
| Upload caps (text 2,000,000; binary 28,000,000 base64; in memory) | `limits.ts:107-113`, `:453-454`; `src/service/uploads.ts` | matches |
| System caps 400 files, 100 MB, document 20 MB | `limits.ts:442-446` | matches (to be raised, see C9) |
| Phase 3 export engine | `src/service/export/{engine,jobs,plan,runners,capture,wall-compose,pdf-writer,pptx-writer,png-stream,deliver,comments-page,contracts,probe-sanitize}.ts`; `ExportKind`, `ExportWhat`, `ExportJobBody` at `api.ts:892-920`; caps `limits.ts:713-752` | **built** (specs call it planned, see C1) |
| Present | `src/shared/present-sequence.ts`, `src/ui/present/{present-view,present-stage,present-bar,present-comment}.ts`, `src/guest/bridge/present.ts` | **built** |
| References, handoff, capture | `src/service/references/**`, `src/service/handoff/**`, `src/service/capture/{address-policy,egress-proxy,run}.ts`, routes `references.ts`, `handoff.ts`, `capture.ts` | **built** |
| File classes | `src/shared/design-files.ts` (`designFileClass`, `touchesDesign`, classes `design`, `references`, `handoff`, `service`) | matches; `incoming` is new (PR 4) |
| Trusted render path | `src/service/check/render.ts`: `CHECK_CSP` `:21`, `LoadedDocument.trusted` `:69`, `TRUSTED_DOCUMENT_CSP` `:75` (has `font-src data:`), `InspectPage` `:91`, `InspectResult` `:179` | matches LIB A.4 and A.11 |
| Check engine, target, output | `check/engine.ts` (`runCheck` `:185`, 24-artboard cut `:203`, wall picture `:297`), `check/target.ts:78`, `check/output.ts` (`ensureNormalFolder`, `newRunId`, `cleanupRuns`) | matches |
| `dc` verbs `check`, `check --system`, `list`, `read` | `check/report-text.ts:32-115`, `src/cli/dc.ts` | matches PB §0; `look` is new |
| Watcher ignores `.chamber/**` except `check.json` | `src/service/watch.ts:8` (every dot path ignored), `:96-97`, `:137-139` | **confirmed**: a `.chamber/look/` run raises no event (PB's open question closed; PB-3 still adds the test) |
| Edit pipeline and op modules | `src/service/edits/pipeline.ts` (`DEFAULT_OPS` `:62`, `parseEditRequest` `:155`), `op-module.ts` (`OpModule`, `NOT_BUILT_MESSAGE` `:78`) | matches |
| Skill build | `src/shared/agent/skill-doc.ts` (`BUNDLED_SKILL_TEXT_MAX` 20,000, `SKILL_REFERENCE_DOC_MAX` 12,000, `SKILL_REFERENCE_TOTAL_MAX` 40,000, three docs), `scripts/build-skill.mjs`, `scripts/build-examples.mjs`; built SKILL.md is **19,563** characters | matches PB B.3 (16 over PB's 19,547 measure; the plan still fits) |
| Manifest | `package.json` `openchamber`: capabilities `prompt`, `sessions`; commands `design`, `page`, `design-system`; 3 blocks; no `sessionControl`; no runtime `dependencies` | matches DATA §1 |
| `sessionControl` in the pinned SDK | `node_modules/@openchamber/sdk/GUEST_SERVICES.md:194-199`, `DOCUMENTATION.md:63`, `:106` (re-approval when a version asks for more) | matches DATA AD-D10; `contributes.sessionControl: {}` is a valid shape |
| Host calls wrapper | `src/service/host-calls.ts` (`createHostCalls`, `setInstructions`, `setMark`) | matches; `sessions.*` are added in Phase 5 (live data) |
| Rules-doc line for A2 | `src/shared/agent/rules-doc.ts:235` | matches LIB §K |
| Known issues A7 names | `documentation/known-issues.md` KI-35 `:105`, KI-36 `:114`, KI-42 `:149`, KI-43 `:158`, KI-44 `:167` | present |
| Device model | `src/ui/model/device-model.ts:6` (`form: 'phone' \| 'tablet' \| 'desktop'`) | matches LIB A.6 |

## 1.2 Contradictions and stale points, each with the answer taken

The owner is asleep, so every item takes the recommended option. "Spec vs code" items follow the code (protocol §0).

| # | Where | What disagrees | Answer taken |
|---|---|---|---|
| C1 | LIB §1 row "Whole wall export" and §R; WB §1 row "export jobs are T0 stubs"; DATA §1 row "URL capture not built"; PB "Phase 3 edits to `render.ts` are uncommitted" | Phase 3 is built on this branch | Every "waits for Phase 3 WP-A2, WP-B, WP-C2, WP-H, WP-I" edge is **already satisfied**. C-1 ships its arranged Whole wall export and Present order in PR 2 (not later); C-3, C-4, W6, D6, D8 keep their place in the order for review size, not for a dependency |
| C2 | LIB A.4 Versions row: "`VersionTarget = { dir, fileClass, liveState }`" | `VersionTarget` already exists, keyed, with other members (`src/service/versions.ts:581-602`, `VersionTargetKind = 'design' \| 'system'` `:176`) | WP-L1 **extends** it: `VersionTargetKind` gains `'artifact'`; optional `fileClass?(key): (rel, foldsCase) => DesignFileClass` (absent = `designFileClass`); optional `mediaRule?: 'link'`. `liveState` answers null for artifact types (as systems). A new `artifactVersionTarget(store, hub)` beside `designVersionTarget` (`versions.ts:604`). No rewrite |
| C3 | DATA §18 T0-D and Open Questions: "export `resolveChecked` from `address-policy.ts`" | No such function. The module exports `checkCaptureUrl` `:249`, `judgeAnswers` `:275`, `judgeTarget` `:299`, `judgeConnection` `:333`; the checked connect lives in `egress-proxy.ts` (`Lookup`, `Connect` types `:34-36`) | WP-D4 calls `judgeConnection` per hop on its own lookup answers and connects to the judged address (the same split the proxy uses). Its sentences are its own: map `UrlCheck.rule` and `ConnectionVerdict.rule` to data wording, because the exported sentences say "can't be captured" (`address-policy.ts:204-212`). No change to the capture module unless WP-D4 needs `withScheme` style parsing without capture wording, then one small export added by the main agent |
| C4 | PB C.4 and DATA §1: trusted render CSP "`default-src 'none'; img-src blob: data:; style-src 'unsafe-inline'`" | LIB A.11 item 1 withdrew that line; the code constant is `TRUSTED_DOCUMENT_CSP` (`render.ts:75-84`, `img-src data:` and the document origin, `font-src data:`) | One policy: `TRUSTED_DOCUMENT_CSP`, unchanged. No `blob:` in any trusted document. The type-dispatch test (LIB A.10) pins it |
| C5 | LIB AD-L2: old tab values "`canvases`, `pages`, `systems`", key `list-tab:<surface>` | Stored values are `all`, `canvas`, `page`, `system` (`src/ui/model/list-model.ts:9`); surfaces are `panel` and `page` (`tabStorageKey` `:441`) | `list-type:<panel\|page>` reads the old key with an identity map (`canvas`→`canvas`, `page`→`page`, `system`→`system`); the mutation test becomes "map `page` to `canvas`" |
| C6 | LIB §1 and §I cite `src/ui/wall/board-set.ts:869-893` and `camera.ts:239-348` for `planWall` → `spaceGroupRows` | `planWall`, `wallRowPlans`, `NO_CHOICES` live in `src/shared/wall-rows.ts:152`, `:183`, `:113`; `rebuild()` is `board-set.ts:1070-1090`; `layoutWall` `src/guest/camera.ts:239` | Same design, new line numbers. `placeBoards` is called in `rebuild()` right after `spaceGroupRows` (`board-set.ts:1086`) |
| C7 | LIB §G and T0: `SCREENS_MAX` 40 → 120 at T0 | Walls (the thing that keeps 40 per wall) ship in release 5; between release 1 and 5 a canvas could show 120 screens on one wall, which the owner did not approve ("40 per wall, 120 per canvas, architect to confirm performance") | T0-1 adds `SCREENS_PER_WALL_MAX = 40` and `WALLS_MAX` but **leaves `SCREENS_MAX` at 40**. T0-5 (walls PR) raises it to 120 with the `wall-full` rule. Rows and flows go to 20 in T0-1 as specified (independent owner decision) |
| C8 | LIB §K `canvas.md` text names walls, notes, `layout.json`, `dc check --wall`, picture slots; PB-1 ships `canvas.md` in release 1 | Those features ship in releases 2, 5 and 6; the playbook's line filter only knows type markers | The guide never describes what the build can't do: PB-1's `canvas.md` in PR 1 carries the moved §7 only. Each canvas PR adds its paragraph from LIB §K in the same PR (PR 2: arranging, `layout.json`, notes; PR 5: walls, sizes, hand styling, `--wall`; 6a: picture slots, links, find). No new filter marker |
| C9 | LIB §G raises system limits at T0 (1,000 files, 256 MB, 32 MB video and PDF); LIB A.11 item 9 says 32 MiB files need Data's disk-staged upload (WP-D1d, release 4) | A 32 MB limit with a 21 MB upload path would advertise a size the drop cannot take | System limits rise in **T0-5** with S-E (PR 5, after PR 4's disk staging). `CreateUploadBody.purpose` gains `'data-file'` in T0-D (PR 4) and `'media'` in T0-5 (not in WP-C5b as LIB §V.2 says; S-E needs it first). `uploads.ts` writers: WP-D1d → WP-S-E → WP-C5b reuses |
| C10 | LIB WP-S-A lists A2; LIB WP-K also lists A2 (`rules-doc.ts`) | Two owners for one line | A2 is **WP-K's**. WP-S-A is A3, A4, A8 |
| C11 | WB AD-1: "a test fails the build at 2,000,000 bytes for `main.js`"; baseline "1,326,791" | No such test exists; `dist/panel/main.js` is **1,556,937** bytes today, so the board's 450 KB alone would pass 2,000,000, before Data and the canvas panels | No fixed 2 MB cap. T0-1 adds `test/package-size.test.ts`: `dist/panel/main.js` ≤ `PANEL_BUNDLE_MAX_BYTES` (new in `limits.ts`), set to 2,000,000 in PR 1 and raised only by the main agent with the measured size in the PR text (planned: 2,600,000 after PR 3, 3,200,000 after PR 4, 3,800,000 after 6a and 6b). The host's relay loader allows 40 MiB fetched (`DOCUMENTATION.md:147`), so this is a drift alarm, not a host limit. Each type lane keeps its own budget (board ≤ 450 KB, data ≤ 400 KB of source) |
| C12 | LIB §O perf gate "on the CI Ubuntu runner" | The visual harness is not part of `npm test` or CI (AGENTS.md Dev commands) | The `free-canvas-perf` and whiteboard budget scenarios run in the harness locally (browser-tester, numbers pasted in the QA report and the PR text). CI stays as it is |
| C13 | WB W-T0 "Agent: backend-developer through the main agent"; LIB T0 and DATA T0-D "main agent" | Who edits WP0 files | The main agent owns every T0. It may assign the typing to **one** backend builder per T0 (protocol §1), never two at once |
| C14 | LIB §V.1 totals 125 → 148 (Data) → 172 (Whiteboard); §V.4 ships the whiteboard first | Order of the two T0s | W-T0 lands first (PR 3): 125 → **149**. T0-D (PR 4): 149 → **172**. Each asserts its own count and block, as §V.1 allows |
| C15 | DATA §18 names `test/scripts/build-examples.test.ts` | The file is `test/build-examples.test.ts` (and `test/build-skill.test.ts`) | Use the real paths |
| C16 | PB PB-3 Docs "`documentation/features/agent-render-and-check.md`"; PB-5 Docs "`features/example-designs.md`" | Neither exists; the check page is `documentation/features/design-checks.md` | PB-3 updates `design-checks.md` and `agent-instructions.md`. PB-5 adds a section to `agent-instructions.md` (no new page for one example) |
| C17 | PB B.1 says `canvas-carousel` is "PB-6"; PB §D calls it PB-5 | Naming | It is **PB-5** |
| C18 | LIB §I names new wall files only (`arrange-controller.ts`, `notes-layer.ts`, …) and sequences every slice through `design-view.ts` | The wall is already split into feature modules: `src/ui/wall/feature-*.ts` imported by `design-view.ts:33-45` (1,142 lines) | Each canvas slice adds one `src/ui/wall/feature-<name>.ts` (`feature-arrange.ts`, `feature-notes.ts`, `feature-walls.ts`, `feature-sizes.ts`, `feature-properties.ts`, `feature-layers.ts`, `feature-find.ts`, `feature-link-cards.ts`) that owns its controllers and panels; `design-view.ts` gets one import and one mount line per slice. This is what lets two UI agents work on the wall in one PR |
| C19 | LIB §V.2 sequences `src/ui/styles.css` through every UI package | It is one 9,120-line file copied by `scripts/build.mjs:117`; five UI packages cannot share it | T0-1 (main agent, build lane): `build.mjs` concatenates `src/ui/styles.css` + `src/ui/styles/*.css` in name order into `dist/panel/styles.css` (still one static file, so relay inlining is unchanged). New files per lane: `styles/library-types.css`, `styles/free-canvas.css`, `styles/whiteboard.css`, `styles/data.css`, `styles/hand-styling.css`. `styles.css` itself is touched only by the main agent after PR 1. The copy test (`test/copy-no-em-dash.test.ts`) and the token rule (no raw hex) cover the new folder |
| C20 | LIB §V.2 sequences `src/guest/fake-services.ts` through every backend package | One 2,050-line file | T0-1 adds `src/guest/fakes/{artifacts,layout,whiteboard,data}.ts`, each exporting `register(fake)`; `fake-services.ts` imports them once. After that a lane edits only its own fakes file |
| C21 | WB W1-G "depends on PB-4a's target grammar"; PB-4a "depends on WP-W1" | Reads as a loop | No loop: the grammar is fixed in PB C.3 (text). W1-G writes "See it" from C.3; PB-4a builds after W1-C. W1-G's guide test names the targets as strings and goes green when PB-4a lands in the same PR |
| C22 | LIB §V.3: WP-C7 link cards "after Whiteboard W3 shapes" | C-7's core is link cards; shapes, tables and pencil on the canvas are "later" in LIB §0 | C-7 ships link cards only, in PR 7. Shapes, tables and pencil on the design canvas are **not in Phase 4**: the owner put them in **Phase 5** (2026-12-20) |
| C23 | DATA D8 and WB W6 add export kinds; LIB A.3 says `exports` is a list per type | `ExportKind` is a closed union at `api.ts:892` and `ExportPlanBody` excludes by name `:923` | W-T0 and T0-D add their kinds (`board-png`, `board-pdf`, `board-svg`, `board-zip`; `data-png`, `data-pdf`, `data-html`, `data-csv`) to `ExportKind` and `ExportJobBody` as stubs refused with "Not built yet." until PR 7; `src/service/export/jobs.ts` dispatch gains them in PR 7 only |
| C24 | LIB A.11 item 4 widens `CheckReport.kind` | `parseCheckReport` and the sentences in `src/shared/checks.ts` and 106 `kind === 'page' \| 'canvas'` branches assume two kinds | T0-1 widens the type and makes `parseCheckReport` accept the new values; every existing branch keeps its meaning because new kinds never reach design code (the registry dispatches first). A test reads a `kind: 'whiteboard'` report without a throw |
| C25 | AGENTS.md "target OpenChamber >= 2.7.0"; BRIEF "SDK 2.7.0, pinned" | `package.json` says `engines.openchamber >= 2.8.0`, SDK 2.8.1 | Code wins. `sessionControl` needs nothing newer than the pinned SDK. BRIEF and AGENTS.md wording is for the main agent to fix on the owner's word (BRIEF changes only on instruction) |
| C26 | BRIEF vs WB Q-W1 wording on read-only media | BRIEF now reads "clone where the disk can, else hard-link with the media file marked read-only, else copy up to 100 MB, else keep by reference" | Already consistent with WB AD-11. LIB A.11's "Not settled" note is closed |
| C27 | WB W-T0 and LIB T0 register stub routes for slices several PRs away | Stubs for unbuilt routes ship to users | Accepted as the specs say (precedent `test/service/p3-stub-routes.test.ts`): every stub passes the bearer check and answers "Not built yet."; no UI reaches one. Each T0 adds its rows to a `test/service/p4-stub-routes.test.ts`, and each later PR removes the rows it builds |

Checked and consistent across specs (no action): the four forbidden top-level names, one slug namespace,
`artifact-state.json`, `HandEdit` kind names, `ChangeEvent` and `ChangeKind` additions, `/board` and `/data` command
names, `GUEST_BLOCKS_MAX` 4 (three blocks today, `DataCard` is the fourth and last), rows and flows of 20, carousels
canvas first, whiteboard release before data, PB-4b on WP-D1g's functions.

## 1.3 Extension points each new piece plugs into

| New piece | Plugs into (exists) |
|---|---|
| `classifyFolder` | `src/service/root.ts` beside `isDesignFolder`; `src/service/store.ts` list walk; `check/target.ts:78`; `src/service/agent-read.ts`; `src/cli/dc.ts` |
| Generic type check | `check/engine.ts` `runCheck`; `check/render.ts` trusted documents and `InspectPage`; `check/output.ts` |
| `dc look`, `design_look` | `check/report-text.ts` `USAGE` and `parseArgs`; `src/cli/dc.ts`; `check/output.ts` (`ensureNormalFolder`, `newRunId`, `cleanupRuns`); `src/plugin/{index,run-cli,check-tool}.ts`; manifest `tools` (a `design_look` row, main agent) |
| Layout ops, hand styling ops | `src/service/edits/pipeline.ts` `DEFAULT_OPS`, `STALE_MESSAGES`, `parseEditRequest`; `routes/edits.ts` |
| Arranged pictures | `check/wall-picture.ts`; `src/service/export/wall-compose.ts` |
| Walls in Present and export | `src/shared/present-sequence.ts`; `src/service/export/plan.ts`; `src/ui/export/export-sheet.ts`; `src/ui/present/present-view.ts` |
| Type views | `src/ui/page/page-app.ts`, `src/ui/rail/rail-app.ts` (item open), `src/ui/app.ts` |
| Disk-staged uploads | `src/service/uploads.ts`, `routes/uploads.ts` |
| Data web sources | `src/service/capture/address-policy.ts` (`judgeConnection`) |
| Data agent sources | `src/service/host-calls.ts`, `src/service/turn-events.ts`, manifest `sessionControl` |
| Embedded data parts | `src/service/bundle.ts`, `render-cache.ts`, `design-index.ts`, `src/guest/bridge/bridge.ts` |
| Skill docs | `src/shared/agent/{skill-doc,guide,instructions,chip,rules-doc,hand-edits}.ts`, `scripts/build-skill.mjs`, `scripts/build-examples.mjs` |

---

# Part 2. Build plan

## 2.0 Rules for every PR

- **Branches.** `feat/p4-1-foundation` is cut from `master` once PR #55 merges. If it has not merged when work starts,
  cut from `feat/phase-3` at `1aeb31a` and rebase onto `master` after the merge (nothing is pushed before the owner
  says so, so no force-push is involved). PRs 2, 3 and 4 branch from PR 1's tip and can be built at the same time;
  they merge in order 2, 3, 4 and each rebases its T0 commit (append-only sections) on the one before. Pushing a branch
  and opening a PR wait for the owner (protocol §6).
- **T0 first.** Each PR starts with one T0 commit by the main agent holding every WP0 edit of that PR
  (`src/shared/{types,api,limits,bridge-protocol,design-json}.ts`, `src/service/{main,http,context}.ts`, plus
  `artifact-types.ts`, `design-files.ts`, `package.json`, `scripts/build.mjs`). After T0, no package edits those files;
  a needed change goes back to the main agent, who edits once and tells every lane.
- **At most 5 builders at once**, grouped in waves. Two agents never hold the same file; the "Shared files" table of
  each PR names the order. Builders run their narrow tests; the main agent runs `npm run check` and
  `npm run guest-check` after each wave.
- **Models** (owner's routing): T0 and integration, Opus high. Backend on a risk surface, Opus high. UI new flows, Opus
  high; scoped UI, Sonnet high. qa-tester Opus medium; **Fable medium** for the packages marked Fable and for any
  third QA round. browser-tester Sonnet high. Copy, docs and first drafts of `rules/**`, Haiku high or an Alibaba model
  the main agent picks with the models tool (use Alibaba for pure, well-specified modules marked "Alibaba ok" to spare
  the Anthropic limit). No max or xhigh effort.
- **Rules author.** `rules/**` is written by a separate rules author (AGENTS.md). For Phase 4 the main agent
  dispatches one `general` agent at a time as rules author with the exact files and the spec text; it never runs
  beside another `rules/**` writer.
- **Gates on every package:** `npm run typecheck` · `npm run build` · `npm test` pass · every UI state handled ·
  sandbox, CSP and path containment untouched or re-tested. Not repeated per package below.
- **`shipped: true` flips, manifest commands and blocks** are the main agent's, in the last commit of the PR that
  ships the type, after QA PASS and Browser PASS.
- **Polish bar (every UI package, checked by browser-tester).** Looks and moves like OpenChamber: host tokens only
  (`--oc-*`, `--oc-sdk-*`, `--dc-s1..6`), SDK kit controls, no raw hex. Motion 120 to 200 ms ease-out on enter, faster
  on exit, none under `prefers-reduced-motion`. Every surface has loading (skeleton or held last state, never a blank
  flash), empty (one sentence and one action), error (plain sentence, a way forward, input kept) and success states.
  Buttons disable while submitting. Undo instead of confirm for anything reversible. Every action reachable by
  keyboard with a visible focus ring (`--oc-focus`); Escape closes the top layer and returns focus. Touch targets
  44 × 44 px on coarse pointers. Checked at rail 320 and 480, page 1400, phone 390, light and dark, and through one
  theme switch while open. No em dash and no AI phrasing in any string.

## 2.1 PR map

| PR | Name | Slices | Route total after | Type switches |
|---|---|---|---|---|
| 1 | Foundation | Phase 4 T0 (P4L) + PB-0; L-1; PB-1, PB-2, PB-3, PB-5; WP-K; S-A, S-D | 125 | none |
| 2 | Free canvas | C-1, C-2; S-B, S-C | 125 | none |
| 3 | Whiteboard | W-T0; W1 (A to E, G), W4; PB-4a | 149 | `whiteboard` shipped, `/board` |
| 4 | Data | T0-D; D1a to D1g; PB-4b | 172 | `data` shipped, `/data` |
| 5 | Canvas depth | C-3 walls, C-4 sizes, C-5a hand styling; S-E, S-F | 172 | `SCREENS_MAX` 120 |
| 6a | Second wave: canvas | C-5b, C-6 | 172 | none |
| 6b | Second wave: whiteboard | W2, W3, W5 | 172 | none |
| ~~6c~~ | ~~Second wave: data~~ | ~~D2, D3, D10~~ | n/a | Moved to Phase 5 by the owner (2026-12-21). Not part of Phase 4 |
| 7 | Ways out | C-7; W6, W7, W9, W8 widgets; D6, D7, D8 | 172 | `DataCard` block |
| ~~8~~ | ~~Live data~~ | ~~D4, D5, D9~~ | n/a | Moved to Phase 5 (owner, 2026-12-21). Not part of Phase 4 |

Phase 4 is **PRs 1 to 5, 6a, 6b and 7**. Live data (D4, D5, D9) and data depth (D2, D3, D10: filters, formulas,
saved rows and XLSX import, PR 6c) are no longer Phase 4: the owner moved live data to Phase 5 on 2026-12-21
("Move the live data to phase 5 please.") and moved 6c to Phase 5 as well.

This is LIB §V.4's order with **two changes**: its release 7 held live data (D4, D5, D9), and the owner has since
moved live data to Phase 5. Reason: D4 and D5 are the only work with outbound network (SSRF surface) and a new host
capability that makes every user approve again, so Phase 4 now ships with no new outbound network beyond page capture
and without the one-time approval dialog. PR 6's data lane (6c: D2, D3, D10) also moved to Phase 5, so Phase 4 keeps
6a (canvas) and 6b (whiteboard).

---

## PR 1. Foundation

**Goal.** Land the artifact type contract, the library that lists items by type, the agent's chooser and reference
docs, and `dc look`, so every later type plugs in without touching shared contracts again.

**User-visible result.** The library has a "Make something new" tile row, a Type filter in place of the kind tabs,
a type mark on every card and row, an Opened sort, "Something else" in the New dialog, and an inert card for items
made by a newer build. Rows and flows hold 20 screens. Design systems gain "New design with this system", Logo or
Reference for brand files, a notice naming skipped themes, and the A7 board fixes. The agent picks a type from the
chooser, reads per-type docs, and can picture one screen, row, element or animation frame with `design_look`.

### Interface files (T0-1, main agent, Opus high, M)

| File | Additive edits |
|---|---|
| `src/shared/limits.ts` | Section "Phase 4: library and canvas" (LIB §G) **except** `SCREENS_MAX` (stays 40, C7) and the system limits (stay, C9). `FLOW_STEPS_MAX` and `ROW_SCREENS_MAX` 12 → 20. Section "Agent look" (PB C.3: `LOOK_TARGETS_MAX` 4, `LOOK_PICTURES_MAX` 12, `LOOK_SIDE_MAX` 1,600, `LOOK_SCALE_MIN` 0.5, `LOOK_TILES_MAX` 6, `LOOK_FRAMES_MAX` 6, `LOOK_SELECTOR_MAX`, `LOOK_RUN_BUDGET_MS` 60,000, `LOOK_RUNS_KEPT` 3). `PANEL_BUNDLE_MAX_BYTES` 2,000,000 (C11) |
| `src/shared/artifact-types.ts` (new) | `ARTIFACT_TYPES` (canvas, page, system shipped; data, whiteboard `shipped: false`), `ArtifactTypeSpec`, `classifyFolder`, `parseArtifactJson`, `parseArtifactState`, `LookPart` |
| `src/shared/api.ts` | 7 `P4L` routes (LIB §E) as stubs; `CreateArtifactBody`, `ArtifactSummary`, `ArtifactDetail`; `DesignListResponse.artifacts`; `DesignDetailResponse.layout`; `ChipBody.kind` optional and widened to `DesignKind \| 'data' \| 'whiteboard'`, `anyType?`; `EditRequest` ops `layout`, `wall`, `size`, `style`, `css`, `element`, `media`, `goto`, `replace-text`; `ChecksRunBody.wall?`; `ExportWhat` `{ scope: 'wall' }`; `OpenRequest.wall?`. Not here: `CreateUploadBody.purpose` (C9) |
| `src/shared/types.ts` | `Viewport.kind/paper/orientation`; `Screen.wall`; `AgentWall`, `AgentNote`; `DesignJson.walls/notes`; nine `HandEdit` kinds (LIB §F); `CheckReport.kind` widened (C24) |
| `src/shared/bridge-protocol.ts` | `inspect`, `inspect-result`, `preview-style`; `edit-probe-result.target` |
| `src/shared/design-json.ts` | parse and preserve `walls`, `notes`, `screens[].wall`, viewport `kind/paper/orientation` with warnings; absent stays absent |
| `src/shared/checks.ts` | `parseCheckReport` accepts the widened `kind` |
| `src/shared/agent/skill-doc.ts` | constants only: `SKILL_REFERENCE_TOTAL_MAX` 90,000, `SKILL_CHOOSER_MAX` 1,750, `SKILL_SELF_BUDGET` 19,000 |
| `src/service/edits/pipeline.ts`, `op-module.ts` | `DEFAULT_OPS` and `STALE_MESSAGES` rows for the nine ops, each a stub module answering `NOT_BUILT_MESSAGE` |
| `src/service/routes/artifacts.ts` (new), `versions.ts`, `systems.ts`, `src/service/compose.ts` | stub handlers through the real router |
| `src/guest/fake-services.ts`, `src/guest/fakes/*.ts` (new) | split per lane (C20) |
| `scripts/build.mjs` | concatenate `src/ui/styles/*.css` (C19) |
| `package.json` | `tools` row for `design_look` (with PB-3's commit) |
| Tests | `test/shared/api.test.ts` 118 → 125 with a `P4L` block; `test/service/p4-stub-routes.test.ts`; `test/package-size.test.ts`; `test/shared/design-json.test.ts` (20-member row and flow; new fields round-trip); `test/shared/artifact-types.test.ts` (`classifyFolder` table) |
| Docs | `documentation/known-issues.md` downgrade lines (LIB A.5, D.3, with "first 40 screens" dropped until PR 5); `row-marks.md`, `flow-rows.md`, `features/screens-and-directions.md` cap of 20 |

**Acceptance.** Gates green; every existing design normalises byte for byte as before; the 7 routes answer "Not built
yet." behind the bearer check; a row of 20 is whole and the 21st screen shows as a normal screen with the warning.

### Work packages

**WP-L1 Type contract service** (High | M) · **Agent:** backend-developer (Opus high) · **Depends on:** T0-1 · **Blocks:** PB-3, every type
**Files:** `src/service/artifacts/{registry,store,create}.ts` (new), `src/service/root.ts`, `store.ts`, `versions.ts` (C2), `design-index.ts`, `thumbnails.ts`, `check/engine.ts` (generic `checks: 'type'` dispatch), `check/target.ts`, `routes/{artifacts,designs,chat,checks}.ts`, `agent-read.ts`, `src/cli/dc.ts` (dispatch only), `src/plugin/read-tools.ts`, `src/guest/fakes/artifacts.ts`
**Description:** LIB §A.4 to A.5: classify first, artifact store with P1/P2 adoption, create (`POST /artifacts`, `POST /chip` widening and `anyType`), rename, trash, versions through `artifactVersionTarget`, unknown-type guard, generic check dispatch with a fake adapter.
**Acceptance:** LIB A.10 tests green with each named mutation red: `test/service/artifacts/{old-build,unknown-type,state}.test.ts`, `test/service/check/type-dispatch.test.ts`; a folder with `artifact.json` under a build from `master` is byte-identical after a list and a reconcile; scaffold paths go through `resolveInside`; a failed scaffold removes the folder it made.
**Docs:** `documentation/features/library-types.md` (new), `local-service.md`.

**WP-L2 Library UI** (High | M) · **Agent:** ui-ux-developer (Opus high for `make-row.ts`, Sonnet high for the rest) · **Depends on:** T0-1 (fakes); real list from WP-L1
**Files:** LIB §B.1: `src/ui/model/{list-model,new-model}.ts`, `src/ui/page/{library-view,page-app}.ts`, `src/ui/page/make-row.ts` (new), `src/ui/rail/{list-view,rail-app}.ts`, `src/ui/components/{new-dialog,design-row,thumb,library-empty,icons}.ts`, `src/ui/components/unknown-card.ts` (new), `src/ui/types/registry.ts` (new), `src/ui/styles/library-types.css` (new), `test/ui/list-model.test.ts` additions, `test/ui/no-html-sinks.test.ts` (new), scenario `test/ui/visual/scenarios/library-types.mjs`
**Description:** Type select with the C5 mapping, tile row, marks, counts line, Opened sort (host storage key `opened`, ≤ 1,000), Something else mode, unknown card, one `openItem` dispatcher through `TypeView`.
**Acceptance:** requirement spec V1 criteria; a remembered type that is not shipped falls back to All types; the sinks test goes red on an `innerHTML =` fixture; tiles are one roving-tabindex group with arrow keys.
**Docs:** `documentation/pages/{library,rail,full-screen-page}.md`.

**WP-K Guidance code text** (Med | S) · **Agent:** backend-developer (Sonnet high) · **Depends on:** T0-1 · **Blocks:** PB-3 (`report-text.ts`)
**Files:** `src/shared/agent/rules-doc.ts` (A2, line 235), `src/shared/agent/hand-edits.ts` (lines for the nine kinds), `src/service/check/report-text.ts` (LIB §K check sentences), `test/agent/{rules-doc,hand-edits}.test.ts`
**Acceptance:** exact sentences from LIB §K; A2 line unchanged when the system has no examples; snapshots updated on purpose.
**Docs:** `documentation/features/agent-instructions.md`.

**PB-1 Playbook content** (High | M) · **Agent:** rules author (Haiku high or Alibaba first draft, Sonnet high edit pass) · **Depends on:** nothing; `see.md` after PB-3
**Files:** `rules/CHOOSER.md`, `rules/reference/{choose,recipes-make,recipes-plan,page,canvas,system,see}.md`, `rules/DESIGN-RULES.md` (§5 de-dup, new §7), `rules/QUESTIONS.md`, `rules/WAYS-OUT.md`
**Acceptance:** PB B.2 outline, B.3 sizes, 30 recipes with all fields, markers on every type-specific line; `canvas.md` holds only what PR 1 ships (C8); no em dash; plain words.
**Docs:** `documentation/features/agent-playbook.md` (new).

**PB-2 Skill build and guidance text** (High | M) · **Agent:** backend-developer (Sonnet high) · **Depends on:** T0-1; content tests green when PB-1 lands
**Files:** `src/shared/agent/skill-doc.ts`, `src/shared/agent/type-filter.ts` (new), `scripts/build-skill.mjs`, `src/shared/agent/{guide,instructions,chip}.ts`, `test/agent/{playbook-docs,type-filter}.test.ts` (new), `test/agent/skill-doc.test.ts`, `test/build-skill.test.ts`
**Acceptance:** PB B.4, B.5, B.8 in full; SKILL.md ≤ 19,000 with all types shipped and with none; an unknown marker fails the build with one sentence.
**Docs:** `documentation/features/{agent-discovery,agent-instructions}.md`.

**PB-3 `dc look`, `design_look`, `--from-screen`** (High | L) · **Agent:** backend-developer (Opus high) · **Depends on:** WP-K, WP-L1 (`dc.ts`, `engine.ts`)
**Files:** `src/service/look/{targets,tile-plan,run}.ts` (new), `check/{report-text,output,render,engine}.ts`, `src/cli/dc.ts`, `src/plugin/look-tool.ts` (new), `src/plugin/index.ts`, `test/service/look/**`, `test/cli/dc-look.test.ts`, `test/plugin/look-tool.test.ts`
**Description:** PB C.3 and C.4 for page, canvas and system targets, `--from-screen` batches. `--wall` and `wall:<id>` wait for PR 5.
**Acceptance:** every cap with its sentence; tile planner pure and tested; the selector reaches the page as a call argument (`'); alert(1); ('` runs nothing); `.chamber/look` refused when a link; a look run raises no change event; exit codes as PB C.3.
**Docs:** `documentation/features/{design-checks,agent-instructions}.md` (C16).

**PB-5 Carousel example** (Low | S) · **Agent:** rules author (Sonnet high), backend for the test entry · **Depends on:** PB-1
**Files:** `rules/examples/canvas-carousel/**`, `test/agent/examples.test.ts` · **Acceptance:** 7 slides at 1080 × 1350 in one flow, ≤ 150 KB, passes `dc check` with no finding · **Docs:** `agent-instructions.md`.

**WP-S-A Quick wins A3, A4, A8** (Med | S) · **Agent:** backend-developer (Sonnet high) and ui-ux-developer (Sonnet high) · **Depends on:** T0-1; `new-dialog.ts` after WP-L2
**Files:** `src/shared/system-json.ts` (`logos[].role`), `src/service/systems/{assets,living-html,extract}.ts`, `src/shared/token-edit.ts`, `src/ui/systems/system-page.ts`, `src/ui/components/new-dialog.ts`, `src/ui/model/new-system-model.ts`
**Acceptance:** LIB §L rows A3, A4, A8 · **Docs:** `documentation/features/{design-systems,design-system-brand-files}.md`.

**WP-S-D A7 board polish** (Med | M) · **Agent:** ui-ux-developer (Sonnet high), backend-developer (Sonnet high) · **Depends on:** T0-1
**Files:** as each fix prompt names in `documentation/known-issues.md` (KI-35, KI-36, KI-42, KI-43), `src/ui/systems/system-row.ts` (row menu)
**Acceptance:** each KI's scenario no longer happens; its entry is deleted · **Docs:** `known-issues.md`, `pages/design-systems.md`.

### Waves and shared files

| Wave | In parallel (≤ 5) |
|---|---|
| 0 | T0-1 (main agent) |
| A | WP-L1 · WP-L2 (on fakes) · WP-K · PB-2 (on fixtures) · PB-1 |
| B | PB-3 · WP-S-A · WP-S-D · PB-1 `see.md` then PB-5 |
| C | qa-tester, then browser-tester |

| Shared file | Order |
|---|---|
| `src/cli/dc.ts`, `check/engine.ts` | WP-L1 → PB-3 |
| `check/report-text.ts` | WP-K → PB-3 |
| `src/ui/components/new-dialog.ts` | WP-L2 → WP-S-A |
| `src/shared/agent/skill-doc.ts` | T0-1 (constants) → PB-2 |
| `src/shared/system-json.ts` | WP-S-A only in this PR |
| `rules/**` | PB-1 → PB-5 (one rules author) |

**Risk surfaces and models.** Filesystem writes under the root and untrusted `artifact.json` (WP-L1: Opus high, QA
**Fable medium**). Offline render with agent-supplied selectors and writes into `.chamber/look/` (PB-3: Opus high, QA
Opus medium, Fable on a second round). Agent text in host chrome (WP-L2 unknown card and titles: `display-text.ts`
cleaning and the sinks test). No sandbox, CSP or bearer change.

**QA focus.** Old-build safety (byte-compare), unknown-type 409 on every mutation route, P1/P2 adoption, the widened
`CheckReport.kind`, look caps and selector injection, SKILL.md budgets with types shipped and not, the 20-row cap in
every message. A fresh agent with only the built skill gets PB's five briefs and must pick the recipe's type.
**Browser focus.** Tile row at 320, 480, 1400 and phone; Type filter with a remembered old tab; unknown card ⋯;
Something else; New design with this system; light and dark.

**Polish checklist.** Tile row edge fade and Hide/Show eased, no layout jump · counts line updates without flicker
when a design arrives · empty library uses the tile row; per-type empty states read naturally · unknown card looks
calm, not like an error · type marks legible at 16 px in both themes, never colour alone · arrow keys, Home and End
across tiles; Type select fully keyboard · tiles 44 px tall on phone.

---

## PR 2. Free canvas

**Goal.** Boards on the wall move freely, the user's positions win, Tidy up brings the agent's layout back; notes,
stickies, sections and arrows; system fit checks and Review updates.

**User-visible result.** Drag boards, multi-select, snap, Alt for distances, align and distribute, group, lock, Tidy
up, Fit, a minimap, a **New** chip on boards the agent added since arranging; notes, stickies, sections and arrows on
the wall; layout kept in versions with Undo; the arranged layout in check pictures, Whole wall export and Present
order; the rail and phone show the arrangement. Checks warn when a design drifts from its system; "Review updates"
updates many designs at once with Undo; a "Code changed" badge on systems.

### Interface files (T0-2, main agent, S)
None expected: PR 1's T0 carries the `layout` op, `LayoutEditRequest`, `DesignDetailResponse.layout`, the review-update
and code-changed routes. T0-2 is the slot for corrections found while building PR 1; `test/service/p4-stub-routes.test.ts`
loses the rows this PR builds.

### Work packages

**WP-C1a Layout core** (High | L) · **Agent:** backend-developer (Opus high) · **Depends on:** PR 1 · **Blocks:** WP-C1b, WP-C2
**Files:** `src/shared/{layout-json,wall-place,walls}.ts` (new; `walls.ts` resolve only), `src/service/edits/ops-layout.ts`, `src/service/store.ts` (detail `layout`), `routes/versions.ts` (version layout), `thumbnails.ts` (thumbnail choice), `check/{engine,wall-picture}.ts` (arranged picture), `src/service/export/wall-compose.ts` (C1), `src/shared/present-sequence.ts` (placed order), `agent-read.ts`, `src/guest/fakes/layout.ts`, tests LIB §Q rows `layout-json`, `wall-place`, `walls`, `ops-layout`, `wall-picture`
**Description:** LIB AD-C1 to AD-C3. Sub-order: the three pure shared modules land first (one commit) so WP-C1b can start.
**Acceptance:** a wall with no layout gives byte-equal boxes to today's `spaceGroupRows`; the new lane never overlaps an arranged box (property test); an unreadable `layout.json` is never written over; inverse-patch undo survives an agent rewrite of `design.json`; one version per minute of arranging.
**Docs:** `documentation/features/free-canvas.md` (new), `rendering-versions-export-thumbnails.md`, `specs/row-marks.md` R19 pointer.

**WP-C1b Arrange UI** (High | L) · **Agent:** ui-ux-developer (Opus high) · **Depends on:** WP-C1a's shared modules
**Files:** `src/ui/wall/board-set.ts` (`rebuild()` at `:1070`), `src/ui/wall/feature-arrange.ts` (new, C18), `arrange-controller.ts`, `arrange-toolbar.ts`, `minimap.ts` (new), `src/ui/model/{arrange-model,snap-model}.ts` (new), `src/ui/model/wall-input.ts`, `src/ui/wall/design-view.ts` (one mount line), `src/ui/styles/free-canvas.css` (new), scenarios `free-canvas-*.mjs`, `free-canvas-perf.mjs`
**Acceptance:** requirement spec C-1 criteria; no drag on the rail, no arranging on the phone; perf scenario p95 frame ≤ 20 ms and no long task over 50 ms with 40 screens × 2 sizes and 500 notes, numbers pasted (C12); keyboard: arrows nudge, Shift for 10 px, Ctrl or Cmd+G, Ctrl or Cmd+Shift+L, no clash with Present's keys.
**Docs:** `documentation/pages/viewer.md`, `features/phone.md`.

**WP-C2 Notes, stickies, sections, arrows** (Med | M) · **Agent:** ui-ux-developer (Sonnet high); backend-developer (Sonnet high, Alibaba ok) for `src/shared/{note-text,markdown-link}.ts` · **Depends on:** WP-C1b
**Files:** `src/shared/note-text.ts` (new), `src/shared/markdown-link.ts` (new, moved out of `src/service/systems/markdown-html.ts`), `src/ui/wall/{feature-notes,notes-layer}.ts` (new), `check/wall-picture.ts` (notes as glyph text, after WP-C1a)
**Acceptance:** C-2 criteria; sticky text contrast ≥ 4.5:1 in both themes (token-derived); agent note text only through `textContent`; a note the user edited ignores the agent's later change with the check sentence.
**Docs:** `features/free-canvas.md`.

**WP-S-B Checks against the system, Code changed** (Med | M) · **Agent:** backend-developer (Sonnet high; Opus high for the A6 project read) and ui-ux-developer (Sonnet high) · **Depends on:** PR 1; `engine.ts` after WP-C1a
**Files:** `src/service/check/system-fit.ts` (new), `check/static.ts`, `src/service/systems/drift.ts`, `routes/systems.ts` (code-changed), `src/ui/systems/{systems-list,system-tile}.ts`
**Acceptance:** LIB §L A1 and A6; overrides never reported; the project read stays inside today's scan bounds and follows no link.
**Docs:** `features/{design-checks,design-systems}.md`.

**WP-S-C Review updates** (High | M) · **Agent:** backend-developer (Opus high) and ui-ux-developer (Sonnet high) · **Depends on:** PR 1
**Files:** `src/service/systems/review-updates.ts` (new), `routes/systems.ts` (3 routes), `src/ui/systems/review-updates-sheet.ts` (new)
**Acceptance:** per design a version first, skipped designs named with the reason, batch Undo guarded per design, a root change ends the batch.
**Docs:** `features/design-systems.md`.

**PB-1b canvas guidance** (Low | S) · **Agent:** rules author · adds the arranging and notes paragraph of LIB §K to `rules/reference/canvas.md` (C8).

### Waves and shared files

| Wave | In parallel |
|---|---|
| A | WP-C1a · WP-S-C backend · WP-S-C sheet UI (fakes) · WP-S-B `system-fit.ts` |
| B | WP-C1b · WP-C1a's pictures and export half · WP-S-B engine hook and badge |
| C | WP-C2 · PB-1b |

| Shared file | Order |
|---|---|
| `check/engine.ts` | WP-C1a → WP-S-B |
| `check/wall-picture.ts` | WP-C1a → WP-C2 |
| `routes/systems.ts` | WP-S-C → WP-S-B |
| `src/ui/wall/board-set.ts`, `design-view.ts` | WP-C1b → WP-C2 |

**Risk surfaces and models.** Filesystem writes (`layout.json`, version first, CAS): Opus high, QA Opus medium, Fable
on round 2. Multi-design writes (Review updates): Opus high. Untrusted `layout.json` and agent notes in host chrome.
No sandbox, CSP, bearer or bridge change (frames already take no pointer events in Edit mode, `docs/SPEC.md:1265`;
WP-C1b confirms a drag across a frame edge in the first hour).

**QA focus.** Byte-equal geometry with no layout; two windows; agent rewrites during a drag; unreadable layout banner
and "Start a new arrangement"; undo guards; Tidy up with locked boards; 3,000-board cap sentence; arranged pictures
equal the wall. **Browser focus.** Drag feel, snapping, minimap, New chip, notes editing, rail and phone display,
Review updates sheet, perf numbers.

**Polish checklist.** Drag follows the pointer with no lag frame; drop settles in 120 ms; snap guides fade in and out ·
Tidy up animates boards home (200 ms, skipped under reduced motion) and offers Undo · selection box and toolbar never
cover the selection · minimap view frame drags smoothly · a failed save snaps the board back with the sentence ·
empty wall and empty note states · Escape clears the selection; Tab order reaches every board · handles 44 px on
coarse pointers · sticky colours and guides correct after a theme switch.

---

## PR 3. Whiteboard (first release)

**Goal.** A new artifact type: an infinite board with stickies, text, shapes, sections, arrows and mind maps, which
the agent reads and edits as `board.json` and the user edits by hand, with merge rules that never lose work.

**User-visible result.** A Whiteboard tile and `/board`. The board opens on the page, the rail and the phone; add and
edit stickies, text, core shapes, sections and connectors; mind maps with keyboard entry and tidy layout; undo and
redo; notices when the agent changed the board, each clash listed with "Use mine"; comments on items; Ask the agent;
versions; a thumbnail. The agent sees every board page through the check and `design_look`.

### Interface files (W-T0, main agent, Opus high, M)

| File | Additive edits |
|---|---|
| `src/shared/api.ts` | 24 `P4W` routes (WB §5) as stubs; board `ExportKind` values (C23); `PromptBody.board` |
| `src/shared/types.ts` | `ChangeEvent.writer`, `ChangeEvent.sha`; `HandEdit` `board`; board `CheckCode`s; `CheckFindingData.board`; `render.board` |
| `src/shared/limits.ts` | section "Phase 4: whiteboard" (WB §7); `PANEL_BUNDLE_MAX_BYTES` raised to the measured size plus 10% at the end of the PR (C11) |
| `src/shared/artifact-types.ts` | whiteboard entry, `shipped: false` until the last commit |
| `src/shared/board/schema.ts` (new) | board types |
| `src/service/routes/{whiteboards,whiteboard-media,board-templates,whiteboard-imports}.ts` (new), `compose.ts` | stubs |
| `scripts/build.mjs`, `scripts/board-fonts.mjs` (new) | fonts copied to `dist/panel/fonts/` with each `OFL.txt` |
| `package.json` | `commands` `board` (last commit) |
| Tests | `test/shared/api.test.ts` 125 → 149 with a `P4W` block; stub-route rows |

### Work packages

**WP-W1-A Board core** (High | L, two builders on disjoint files) · **Depends on:** W-T0
- **A1** backend-developer (Opus high): `src/shared/board/{parse,serialize,ops,rebase,diff,placement,layered,spatial,rich-text,route}.ts`.
- **A2** backend-developer (Opus high): `src/shared/board/fonts/{metrics.generated,layout}.ts`, `scene/{build,shapes,svg-backend}.ts`, the font files, `THIRD-PARTY.md` (new); ui-ux-developer (Sonnet high) for `scene/look.ts`.
**Acceptance:** WB §19.1 rows green; every font is SIL OFL 1.1 with its licence text fetched and recorded, not assumed; the metrics drift test regenerates and compares; unknown keys survive a round trip; a hostile `board.json` (3,001 items, 5 MB + 1 byte, NaN coordinates) is refused with a sentence before allocation.
**Docs:** `THIRD-PARTY.md`.

**WP-W1-B Service** (High | M) · **Agent:** backend-developer (Opus high) · **Depends on:** W1-A1
**Files:** `src/service/whiteboard/{adapter,board-store,ledger,render}.ts`, `routes/whiteboards.ts`, `routes/chat.ts`, `agent-read.ts`, `src/shared/agent/board-prompts.ts`, `compose.ts`, `src/guest/fakes/whiteboard.ts`
**Acceptance:** WB AD-7, AD-9, AD-20, AD-21; patch = version first, CAS through `replaceFileIfHashUnchanged`, own write recorded; every route has the bearer check, `assertKnownType` and a `type === 'whiteboard'` guard.
**Docs:** `features/rendering-versions-export-thumbnails.md`.

**WP-W1-C The agent sees the board** (High | M) · **Agent:** backend-developer (Opus high) · **Depends on:** W1-A2; PR 1 (dispatch, PB-3)
**Files:** `src/shared/board/{picture-plan,check-rules}.ts`, `src/service/whiteboard/check.ts`, `check/report-text.ts` (board text only), `src/cli/dc.ts` (`dc board outline|show`)
**Acceptance:** WB AD-26 and AD-5; pictures render under `TRUSTED_DOCUMENT_CSP` unchanged; `--screen` on a board answers the refusal and exits 2; nothing written outside `<slug>/.chamber/`.
**Docs:** `features/design-checks.md`.

**WP-W1-D Guest sync, undo, clipboard** (High | M) · **Agent:** backend-developer (Opus medium) · **Depends on:** W1-A1, W1-B routes
**Files:** `src/guest/board/{doc,sync,undo,clipboard,writer-id}.ts` · **Acceptance:** WB AD-7 to AD-10; §19.3 sync and undo · **Docs:** none (W1-E documents it).

**WP-W1-E Board editor UI** (High | L, three builders on disjoint files) · **Agent:** ui-ux-developer (Opus high; loads `frontend-design`) · **Depends on:** W1-A, W1-D; registry from PR 1
- **E1** render and input: `src/ui/whiteboard/render/**`, input controller, `src/ui/model/board/**` selection and transform.
- **E2** tools: `src/ui/whiteboard/tools/**` (W1 set), text editor.
- **E3** chrome and notices: toolbar, page strip, notices and clash list, pins, a11y tree, `src/ui/types/registry.ts` entry, `src/ui/components/icons.ts`, `src/ui/styles/whiteboard.css`, scenarios `whiteboard-*.mjs`, `test/ui/board/**` with the hostile fixture.
**Acceptance:** requirement spec W1 criteria; WB AD-13 budgets in the harness at CPU ×4, numbers pasted; AD-15, AD-18 (W1 subset), AD-19; phone mode shows no control that `view` forbids.
**Docs:** `documentation/features/whiteboard.md`, `pages/whiteboard.md` (new), `features/phone.md`, `pages/library.md`.

**WP-W4-A Mind map model** (High | M) · **Agent:** backend-developer (Sonnet high, Alibaba ok: pure with property tests) · **Depends on:** W1-A1 · **Files:** `src/shared/board/mindmap/{tree,layout,outline}.ts`, topic ops in `ops.ts` and `rebase.ts` · **Acceptance:** WB AD-16.
**WP-W4-B Mind map UI** (High | M) · **Agent:** ui-ux-developer (Sonnet high) · **Depends on:** W4-A, W1-E1 · **Files:** `src/ui/whiteboard/tools/mindmap.ts`, `src/ui/model/board/mindmap-keys.ts`, tree part of `a11y-tree.ts` · **Acceptance:** spec W4 criteria; Tab and Enter entry, IME safe.
**WP-W1-G Agent guidance** (High | S) · **Agent:** rules author for `rules/reference/whiteboard.md`, `rules/examples/whiteboard-mindmap/**`; backend-developer (Sonnet high) for the `/board` text in `rules-doc.ts`, `test/agent/whiteboard-guide.test.ts` · **Depends on:** W1-A placement (C21) · **Docs:** `features/{agent-instructions,agent-discovery}.md`.
**PB-4a Whiteboard look** (Med | S) · **Agent:** backend-developer (Sonnet high) · **Depends on:** W1-C · **Files:** adapter `lookParts`, `renderTrusted(part)`, `src/service/look/targets.ts` whiteboard branch, tests · **Acceptance:** PB PB-4a.

### Waves and shared files

| Wave | In parallel |
|---|---|
| 0 | W-T0 |
| A | W1-A1 · W1-A2 · W1-E1 (on the schema and a fake scene) |
| B | W1-B · W1-C · W4-A · W1-E2 · W1-E3 |
| C | W1-D · W4-B · PB-4a · W1-G |

| Shared file | Order |
|---|---|
| `src/shared/board/{ops,rebase}.ts` | W1-A1 → W4-A |
| `src/cli/dc.ts`, `check/report-text.ts` | W1-C only in this PR |
| `routes/chat.ts`, `rules-doc.ts` | W1-B → W1-G |
| `src/shared/board/picture-plan.ts`, the adapter | W1-C → PB-4a |
| `src/ui/whiteboard/a11y-tree.ts` | W1-E3 → W4-B |

**Risk surfaces and models.** Host code drawing agent data (LIB A.7; hostile fixture and sinks test): Opus high.
Writes under Documents with merge (rebase): Opus high, **QA Fable medium** for W1-A1, W1-B, W1-D. Trusted render of
board SVG (fixed attribute list, escaped values, fonts as `data:`). No sandbox, CSP, bearer or bridge change; no embed
frame exists in this PR.

**QA focus.** Every row of the rebase table; nothing dropped without a listed clash; broken and half-written
`board.json`; 3,000 items; old-build invisibility; check pictures equal the editor (side by side). **Browser focus.**
Pan and zoom smoothness at 3,000 items, text editing with IME and the phone keyboard, mind map keys, agent-change
notice and Use mine, rail 320 and 480, phone, dark.

**Polish checklist.** 60 fps pan and pinch at 1,000 items, no text shimmer on zoom · tool switch and selection handles
appear instantly; hover states on every handle · sticky shrink-to-fit is stable while typing · connector ends snap
with a visible target · notices slide in above the board without moving it (the Phase 3 wall-shift rule) · empty board
shows a one-line start hint and templates are not promised yet · loading holds the thumbnail, then swaps · a failed
save keeps the edit and says so · full keyboard: tools by letter, arrows move, Tab walks items, the a11y tree
announces · toolbar buttons 44 px on phone, formatting row above the keyboard · board colours follow a theme switch.

---

## PR 4. Data (first release)

**Goal.** A data page type: the user's files (CSV, TSV, JSON) as headline numbers, charts and tables that trace back
to their rows, with the agent able to see every view.

**User-visible result.** A Data tile and `/data`. Drop a file, see an import preview, get a dashboard on the page,
the rail (one column) and the phone; click any number to see where it came from and the rows behind it; a Sources
panel; a thumbnail; versions. The agent gets `reference/data.md`, a worked example, check pictures at 1,400 and 400,
and `design_look` targets.

### Interface files (T0-D, main agent, Opus high, M)

| File | Additive edits |
|---|---|
| `src/shared/api.ts` | 23 `P4D` routes (DATA §4) as stubs; DATA §5 types; data `ExportKind` values (C23); `CreateUploadBody.purpose?: 'data-file'` |
| `src/shared/types.ts` | `ChangeKind` `data`; `HandEdit` `data-text`, `data-layout`, `saved-rows`; `ArtboardCheck.scheme`; `CheckParams.part` |
| `src/shared/limits.ts` | section "Phase 4: Data" (DATA §6); bundle cap raise (C11) |
| `src/shared/design-files.ts` | class `incoming` |
| `src/shared/bridge-protocol.ts` | `open-part` (frame → page) |
| `src/shared/artifact-types.ts` | data entry, `shipped: false` until the last commit |
| `src/shared/data/types.ts` (new) | domain types; `DATA_SOURCE_KINDS_SHIPPED` (no `web`, no `agent`) |
| `src/service/routes/data.ts` (new), `compose.ts` | stubs |
| `package.json` | `commands` `data` (last commit) |
| Tests | `test/shared/api.test.ts` 149 → 172 with a `P4D` block; `test/shared/bridge-protocol.test.ts`; `test/shared/design-files.test.ts` |

### Work packages

**WP-D1a Formats and readers** (High | L) · **Agent:** backend-developer (Opus high) · **Depends on:** T0-D
**Files:** `src/shared/data/{data-json,rows,columns}.ts`, `src/shared/data/read/**` · **Acceptance:** DATA §17 rows 1 to 5; every cap before allocation; BOMs, mixed delimiters, quoted newlines · **Docs:** none (D1e documents).

**WP-D1b Engine and formulas** (High | L) · **Agent:** backend-developer (Opus high) · **Depends on:** WP-D1a
**Files:** `src/shared/data/formula/**`, `src/shared/data/query/**`, `src/service/data/{engine,store}.ts` · **Acceptance:** no `eval`, no `Function`; node and depth caps; `DATA_COMPUTE_BUDGET_MS` honoured; the engine yields on big files.

**WP-D1c Scene and palette** (High | L) · **Agent:** ui-ux-developer (Opus high; named lane exception for `src/shared/data/scene/**`) · **Depends on:** T0-D
**Files:** `src/shared/data/scene/**` · **Acceptance:** DATA AD-D2, AD-D16; series colours derived from host tokens with contrast checked in both themes.

**WP-D1g Visual check of data views** (High | L) · **Agent:** ui-ux-developer (Opus high) for `src/shared/data/{view-plan,view-html,view-css,chrome-tokens}.ts` and the parity scenario; backend-developer (Opus high) for `src/service/data/check-adapter.ts`, `renderTrusted(part)`, `lookParts`, `check/report-text.ts` (data sentences), `src/shared/view.ts`, `routes/view.ts`, `agent-read.ts` · **Depends on:** WP-D1c, WP-D1d
**Description:** `view-plan.ts` lands first (one commit) so WP-D1e draws from it.
**Acceptance:** DATA AD-D24 end to end with no service and no window; pictures in table order; nothing outside `<slug>/.chamber/`; the plan-equality test and `data-check-parity` scenario show no visible difference at 1,400 and 400, light and dark.
**Docs:** `features/{design-checks,agent-instructions}.md`.

**WP-D1d Data service, adapter, sources, uploads** (High | L) · **Agent:** backend-developer (Opus high) · **Depends on:** WP-D1a, WP-D1b, WP-D1c
**Files:** `src/service/data/{adapter,sources,live,key,part-picture,check}.ts`, `routes/data.ts` (routes 1 to 10, 19), `src/service/uploads.ts` and `routes/uploads.ts` (disk staging under `<root>/.chamber/uploads/*.part`), `agent-read.ts`, `mentions.ts`, `src/guest/fakes/data.ts`
**Acceptance:** every route: bearer, `assertKnownType`, `type === 'data'`, ids by `DATA_ID_PATTERN`, paths by `resolveInside` then `resolvePlainTarget`; staged uploads are content-sniffed, capped at 50 MiB, removed on cancel and on TTL, never followed through a link; the key file is created 0600 in `designChamberDataDir`, never logged.
**Docs:** `features/local-service.md`.

**WP-D1e Data page UI** (High | L, two builders) · **Agent:** ui-ux-developer (Opus high) · **Depends on:** WP-D1c, WP-D1g's `view-plan.ts`; real data from WP-D1d
- **E1** `src/ui/data/{data-view,part-card,part-menu,trace-card,rows-table}.ts`, `render/scene-dom.ts`, `src/ui/model/data-*.ts`.
- **E2** `src/ui/data/{sources-panel,import-preview,data-new}.ts`, registry entry, `src/ui/model/viewer-menu.ts`, `src/ui/styles/data.css`, scenarios, hostile fixture test.
**Acceptance:** requirement spec D1 criteria; header fits at 320, 360 and 480; draws `planDataView`'s plan only.
**Docs:** `documentation/features/data-pages.md`, `pages/data-page.md` (new), library, rail and phone docs.

**WP-D1f Agent guidance** (High | M) · **Agent:** rules author for `rules/reference/data.md` (without the `[data-web]` and `[data-agent]` parts) and `rules/examples/data-kpi/**`; backend-developer (Sonnet high) for `scripts/build-examples.mjs` (`artifact.json` branch), `src/shared/agent/data-chip.ts`, `test/agent/data-guide.test.ts`, `test/build-examples.test.ts` (C15) · **Depends on:** WP-D1d · **Acceptance:** DATA WP-D1f; the example passes `dc check` with no finding.
**PB-4b Data look targets** (Med | S) · **Agent:** backend-developer (Sonnet high) · **Depends on:** WP-D1g · **Files:** `src/service/look/{targets,run}.ts` data branch, `src/plugin/look-tool.ts` id validation · **Acceptance:** PB PB-4b.

### Waves and shared files

| Wave | In parallel |
|---|---|
| 0 | T0-D |
| A | WP-D1a · WP-D1c · WP-D1g `view-plan.ts` |
| B | WP-D1b · WP-D1e-E1 (fakes) · WP-D1e-E2 (fakes) |
| C | WP-D1d · WP-D1g HTML and scenario |
| D | WP-D1g adapter · WP-D1f · PB-4b |

| Shared file | Order |
|---|---|
| `src/shared/data/view-plan.ts` | WP-D1g → WP-D1e → WP-D1g |
| `src/service/agent-read.ts` | WP-D1d → WP-D1g |
| `check/report-text.ts` | WP-D1g only |
| `src/service/look/targets.ts`, `src/plugin/look-tool.ts` | PB-4b only (PR 3's PB-4a already merged) |
| `src/service/uploads.ts` | WP-D1d only in this PR |

**Risk surfaces and models.** Parsing untrusted files (D1a), the evaluator (D1b), uploads to disk and writes under
Documents (D1d), host code drawing agent data and a new trusted document (D1e, D1g): all Opus high. QA Opus medium for
D1a+D1b and D1c; **Fable medium** for D1d (uploads, key file, containment). No network in this PR. No sandbox, CSP or
bearer change; `open-part` is typed only.

**QA focus.** Caps before allocation; hostile CSV and JSON; formula injection impossible; upload staging cleanup and
links; trace numbers equal the rows; check pictures equal the window. **Browser focus.** Import preview, tracing,
Sources panel, the grid at 1400 and one column at 320, 480 and 390, dark, a 50 MB file's progress and cancel.

**Polish checklist.** Parts fade in as results arrive, with skeletons sized to the final layout (no jump) · numbers
count is not animated (it would look like a refresh); chart hover tooltips follow the pointer and flip at edges ·
import preview updates within 150 ms of a delimiter change · empty states: no sources, no rows, no parts, each with
one action · errors per part, never a blank page · upload progress with Cancel; the dialog keeps the file on a failure ·
every number focusable, Enter opens the trace, Escape closes · chips and menu rows 44 px on phone · palette follows a
theme switch.

---

## PR 5. Canvas depth

**Goal.** Walls inside a canvas, real size kinds, and the first half of hand styling; design systems get asset groups,
a cover, a Files view and component groups.

**User-visible result.** A wall strip (page) and Wall select (rail): add, rename, duplicate, reorder, delete walls,
move screens between them; Present, export and check default to the open wall. Size presets, responsive boards with a
drag handle, print sizes with paged PDF, Add size, Save as a size, Set as thumbnail. A Properties panel on a selected
element (type, colour, spacing, border, shadow, opacity, layout) with the system's tokens as pickers, copy and paste
properties, flip and rotate, element move and resize, all with Undo. Systems: asset groups with video and PDF, a cover,
Files with safe removal, component groups, "Ask about this" on any row.

### Interface files (T0-5, main agent, S)

| File | Additive edits |
|---|---|
| `src/shared/limits.ts` | `SCREENS_MAX` 40 → **120** (C7); `SYSTEM_FILES_MAX` 1,000, `SYSTEM_BYTES_MAX` 256 MiB, `SYSTEM_VIDEO_MAX_BYTES` 32 MiB, `SYSTEM_DOCUMENT_MAX_BYTES` 32 MiB (C9) |
| `src/shared/api.ts` | `CreateUploadBody.purpose` gains `'media'` |
| Tests | the full-row tests that fill `SCREENS_MAX - ROW_SCREENS_MAX` (`test/guest/fake-row-ops.test.ts:64`); old-build fixture "first 40 screens shown, the rest kept in place" |
| Docs | `known-issues.md` downgrade line gains "only its first 40 screens" |

### Work packages

**WP-C3 Walls** (Med | M) · **Agent:** backend-developer (Opus high) for `src/service/edits/ops-walls.ts`, `src/shared/walls.ts` (`screensOfWall`), callers in `check/engine.ts`, `src/service/export/plan.ts`, `src/shared/present-sequence.ts`, `check/wall-picture.ts` (`wall-<id>.png`), `src/service/look/targets.ts` and `report-text.ts` (`--wall`, `wall:<id>`); ui-ux-developer (Sonnet high) for `src/ui/wall/{feature-walls,wall-strip}.ts`, `src/ui/export/export-sheet.ts`, `src/ui/present/present-view.ts` · **Depends on:** PR 2
**Acceptance:** LIB AD-C4; duplicate is all or nothing at the cap; groups never split across walls; delete asks trash or move; one version, one Undo, one ledger line; `wall-full` at screen 41 on a wall.
**Docs:** `documentation/features/canvas-walls.md` (new), `present-and-slides.md`, `picture-export.md`, `design-checks.md`.

**WP-C4 Sizes** (Med | M) · **Agent:** backend-developer (Opus high) for `src/service/edits/ops-sizes.ts`, print capture in `src/service/export/{capture,pdf-writer}.ts`, the check half in `check/render.ts`; ui-ux-developer (Sonnet high) for `src/ui/wall/feature-sizes.ts`, `src/ui/model/size-presets.ts` · **Depends on:** PR 2; `check/render.ts` after WP-C3's check edits
**Acceptance:** LIB AD-C7; responsive widths clamp 320 to 1,920 and snap at 12 px; print boards show ≤ 20 pages with "and N more pages"; check pictures the arranged width and one PNG per print page.
**Docs:** `features/free-canvas.md`, `picture-export.md`.

**WP-C5a Style core** (High | L) · **Agent:** backend-developer (Opus high) · **Depends on:** PR 1 T0 (independent of C-3, C-4)
**Files:** `src/shared/{css-safe,element-target,style-edit}.ts` (new), `src/service/edits/{ops-style,ops-element}.ts`, `src/guest/bridge/bridge.ts` and `edit-probe.ts` (`inspect`, `preview-style`, `target`), `src/service/bundle.ts` (`data-dc-src` marks), `routes/edits.ts` validators, tests LIB §Q rows `element-target`, `css-safe`, `style-edit`, `ops-style`, `bridge-inspect`
**Acceptance:** LIB AD-H1 to AD-H3, AD-H5 and §J: the source decides (never the frame's DOM); a value with `}`, `<`, an escape of either, `url(` to a remote address, `expression(` or `@import` is refused (≥ 40 hostile inputs); after a write the file is re-scanned and must equal the plan or the edit rolls back; `system/` files refused; an `inspect-result` over 64 KiB is dropped; no bridge message carries a write.
**Docs:** `documentation/features/hand-styling.md` (new), `edit-on-canvas.md`.

**WP-C5a-UI Properties panel** (High | L) · **Agent:** ui-ux-developer (Opus high) · **Depends on:** WP-C5a (starts on fakes)
**Files:** `src/ui/wall/{feature-properties,properties-panel}.ts` (new), `src/ui/model/properties-model.ts` (new), `src/ui/wall/selection-toolbar.ts`, `src/ui/styles/hand-styling.css` (new), scenario `hand-styling.mjs`
**Acceptance:** requirement spec C-5a criteria; live preview through `preview-style` only; a script-made element shows the AD-H1 sentence with Ask the agent; values kept on a stale refusal.
**Docs:** `pages/viewer.md`.

**WP-S-E Asset groups and cover** (Med | M) · **Agent:** backend-developer (Opus high) for `src/shared/system-json.ts`, `src/service/systems/{asset-groups,assets,board-html,living-html,living-examples}.ts`, `src/service/uploads.ts` (`media` purpose on PR 4's disk staging); ui-ux-developer (Sonnet high) for `src/ui/systems/system-board.ts` and the groups UI · **Depends on:** PR 4 (C9)
**Acceptance:** LIB §L S1, S5; existing logos show as a virtual group with nothing rewritten until a user change; video plays muted on the board, a still on the living page.
**WP-S-F Files, Ask about this, component groups** (Med | M) · **Agent:** backend-developer (Sonnet high) for `src/service/systems/files.ts`, `routes/systems.ts` (files); ui-ux-developer (Sonnet high) for `src/ui/systems/{files-view,section-panel,system-ask}.ts` · **Depends on:** WP-S-E (`system-json.ts`)
**Acceptance:** LIB §L S2, S3, S4; a used file asks first; removal goes to `<root>/.trash` with Undo for 30 minutes.
**Docs (both):** `features/{design-systems,design-system-brand-files}.md`, `pages/design-systems.md`.

**PB-1c canvas guidance** (Low | S) · rules author: walls, sizes, hand styling and `--wall` paragraphs in `rules/reference/canvas.md`, `see.md` wall targets (C8).

### Waves and shared files

| Wave | In parallel |
|---|---|
| 0 | T0-5 |
| A | WP-C3 backend · WP-C5a · WP-S-E backend · WP-C5a-UI (fakes) · WP-C3 UI (fakes) |
| B | WP-C4 backend · WP-C4 UI · WP-S-E UI · WP-S-F · PB-1c |

| Shared file | Order |
|---|---|
| `check/engine.ts`, `check/render.ts` | WP-C3 → WP-C4 |
| `src/shared/system-json.ts`, `routes/systems.ts` | WP-S-E → WP-S-F |
| `src/ui/wall/design-view.ts` | WP-C3 UI → WP-C4 UI → WP-C5a-UI (one mount line each) |
| `src/ui/wall/selection-toolbar.ts` | WP-C5a-UI only |
| `src/guest/bridge/bridge.ts` | WP-C5a only |

**Risk surfaces and models.** **Writes into agent HTML and CSS and new bridge messages (WP-C5a): the highest-risk
hand edit. Opus high to build, Fable medium to QA from round 1.** Multi-file writes (walls duplicate and delete): Opus
high. Upload purpose and larger system limits (S-E): Opus high. Sandbox flags, frame CSP and the srcdoc feed do not
change; the bridge gains three validated messages, none of which writes.

**QA focus.** `css-safe` hostile table; locate by source with script-built DOM; rollback on re-scan mismatch; a forged
`inspect-result`; walls at the caps; an old build on a 120-screen canvas; system limits at 1,000 files. **Browser
focus.** Properties panel feel and Undo, wall strip, responsive handle, print boards, Files view, rail and dark.

**Polish checklist.** Property changes preview as the user types and commit on blur or Enter, with one Undo per
change · number fields scrub with arrow keys (Shift ×10) · token pickers show the system's names and swatches · wall
switch under 300 ms with the camera remembered per wall · the responsive handle shows the live width · panel opens in
the drawer slot without moving the wall · stale and refusal sentences keep the typed values · every panel control
labelled for screen readers · 44 px rows in the rail sheet · swatches and guides correct in dark.

---

## PR 6a and 6b. Second wave (6c data moved to Phase 5)

> **6c data lane moved to Phase 5 by the owner (2026-12-21).** WP-D2, WP-D3 and WP-D10 (filters, formulas, saved rows,
> hand edits, comments on parts and XLSX import) are no longer part of Phase 4. Nothing about the data lane in this
> section is built or scheduled in Phase 4; it stays below as the Phase 5 6c spec. Phase 4 builds 6a (canvas: C-5b,
> C-6) and 6b (whiteboard: W2, W3, W5) only.

**Goal.** Deepen the three shipped types: layers, code and media on the canvas with prototyping and find; pictures,
video, tables, drawing and organising on the whiteboard; filters, formulas, saved rows and XLSX for data.

**User-visible result.** Canvas: Layers and Code panels, element group and lock, Replace and picture slots, video,
crop, layout guides, Destinations with Show links and Play from here, find and replace across a wall or all walls.
Whiteboard: drop or paste pictures and video that play in place, tables from pasted cells, pens and eraser, the full
shape menu, curved connectors, stickers, group, lock, tidy, align, find, item links, nested pages, a minimap, link
cards. Data (6c, Phase 5): filter bar with click-to-filter and Reset, visible formulas, editable saved rows, hand edits,
comments on parts, XLSX import with a sheet picker.

### Interface files (T0-6, main agent, S)
None in WP0 files expected. `src/shared/limits.ts` bundle cap raise (C11). `test/service/p4-stub-routes.test.ts` loses
the whiteboard media rows and the data rows built here.

### Work packages (three lanes, no shared source file between lanes)

**Canvas lane**
- **WP-C5b Layers, code, media** (High | L) · backend-developer (Opus high) for `src/shared/css-edit.ts`, `src/service/edits/{ops-css,ops-media}.ts`; ui-ux-developer (Opus high) for `src/ui/wall/{feature-layers,layers-panel,code-panel}.ts`, drop and crop · **Depends on:** PR 5 (WP-C5a, `media` uploads) · **Acceptance:** LIB AD-H2 (rule edits), AD-H4, AD-H6; media is content-sniffed, never accepted by extension; SVG only as `<img>`; names never replace a file; pixel bound 64 MP · **Docs:** `features/hand-styling.md`.
- **WP-C6 Prototyping and find** (Med | M) · backend-developer (Opus high) for `src/service/edits/{ops-goto,ops-replace}.ts`, `src/shared/find-text.ts`; ui-ux-developer (Sonnet high) for `src/ui/wall/{feature-find,find-bar}.ts`, `src/ui/model/find-model.ts`, connectors, Play from here · **Depends on:** PR 5 (targets, walls) · **Acceptance:** LIB AD-H7; text nodes only, never script, style or attributes; `expectCount` mismatch refuses; Replace all is one version and rolls back whole · **Docs:** `features/{edit-on-canvas,free-canvas}.md`.
- **PB-1d** rules author: picture slots, links and find lines in `canvas.md`.

**Whiteboard lane**
- **WP-W2 Media and tables** (High | L) · backend-developer (Opus high) for `src/service/whiteboard/media/**`, `src/service/versions.ts` (`mediaRule: 'link'`), routes 4 to 14 in `routes/whiteboard-media.ts`, `src/guest/board/media-cache.ts`, `src/shared/board/table/**`; ui-ux-developer (Sonnet high) for `src/ui/whiteboard/{media-layer,tools/table,tools/insert}.ts` · **Acceptance:** WB AD-11, AD-12; `test/service/versions-media.test.ts` (clone, else link and read-only, else copy to 100 MB, else by reference; restore clears read-only); caps 20 MB picture, 100 MB and 10 minutes video, 250 MB per board · **Docs:** `features/{whiteboard,rendering-versions-export-thumbnails}.md`.
- **WP-W3 Draw and full toolbar** (Med | L) · backend-developer (Sonnet high, Alibaba ok) for `src/shared/board/ink/**`, `scene/shapes.ts`, `stickers.ts`; ui-ux-developer (Sonnet high) for `src/ui/whiteboard/tools/{draw,eraser}.ts` and the toolbar · **Acceptance:** spec W3; pen pressure where the device reports it. Owner, 2026-12-21: quick create, shape recognition, the pen width slider and joined strokes are Phase 5; voting dots are removed; the emoji picker and click-only Connect to… are built in PR 6b.
- **WP-W5 Organise** (Med | M) · backend-developer (Sonnet high) for `src/shared/board/find.ts`, links; ui-ux-developer (Sonnet high) for `src/ui/model/board/{align,tidy}.ts`, `src/ui/whiteboard/{minimap,find-bar}.ts` · **Acceptance:** spec W5.

**Data lane (6c, moved to Phase 5 by the owner)**
- **WP-D2 Filters and formulas UI** (Med | M) · ui-ux-developer (Sonnet high) · `src/ui/data/{filters-bar,filters-sheet}.ts`, formula display · **Acceptance:** DATA AD-D12; a filter value outside its rule is refused by the service, not only by the UI.
- **WP-D3 Saved rows, hand edits, comments, versions** (Med | M) · backend-developer (Opus high) for `src/service/data/{saved,edits}.ts`, `routes/data.ts` (20 to 22), `routes/chat.ts` blocks, adapter `parseAnchor`; ui-ux-developer (Sonnet high) for `src/ui/data/{saved-table,pin-layer}.ts` · **Acceptance:** DATA AD-D13, AD-D17; CAS on `baseSha`; Undo 30 s · **Docs:** `documentation/features/saved-rows.md` (new).
- **WP-D10 XLSX** (Med | M) · backend-developer (Opus high) for `src/service/data/xlsx/**` and the preview sheet list; ui-ux-developer (Sonnet high) for the sheet picker · **Acceptance:** DATA AD-D5; zip and XML bomb fixtures refused by entry count, inflated size and ratio caps; fixtures from Excel, LibreOffice and Google Sheets read; values only.

### Waves and shared files

| Wave | In parallel (≤ 5) |
|---|---|
| A | WP-C5b backend · WP-W2 backend · WP-W3 ink · WP-D3 backend (6c, Phase 5) · WP-D2 (6c, Phase 5) |
| B | WP-C5b UI · WP-C6 backend · WP-W2 UI · WP-W3 UI · WP-D10 backend (6c, Phase 5) |
| C | WP-C6 UI · WP-W5 · PB-1d · WP-D3 UI (6c, Phase 5) · WP-D10 picker (6c, Phase 5) |

| Shared file | Order |
|---|---|
| `src/shared/board/{ops,rebase}.ts` | WP-W2 → WP-W5 |
| `src/service/routes/data.ts`, `src/guest/fakes/data.ts` | WP-D3 → WP-D10 (6c, Phase 5) |
| `src/ui/whiteboard/tools/**` toolbar file | WP-W2 UI → WP-W3 UI → WP-W5 |
| `src/service/versions.ts` | WP-W2 only |
| `src/service/routes/chat.ts` | WP-D3 only (6c, Phase 5) |
| `src/ui/wall/design-view.ts`, `selection-toolbar.ts` | WP-C5b UI → WP-C6 UI |

**Risk surfaces and models.** Writes into agent CSS and media uploads (C5b): Opus high, **Fable QA**. Versions sharing
media by hard link and read-only marking (W2): Opus high, **Fable QA**. Untrusted binary (XLSX, 6c, Phase 5): Opus
high, **Fable QA**. Multi-file text replace (C6): Opus high. Sandbox, CSP and bearer unchanged.

**QA focus.** Media sniffing and containment (`..`, NFD names, reserved Windows names); version restore of linked
media on a disk without clone; replace-all rollback; XLSX bombs (6c, Phase 5); filter rules server-side (6c, Phase 5).
**Browser focus.** Drop and paste of pictures and video on the board and the canvas, drawing feel with a pen and a
finger, Layers tree on a large screen, find stepping; filters on the rail sheet (6c, Phase 5).

**Polish checklist.** Upload tiles show progress in place and can be cancelled · video shows its poster, plays on
click, pauses off-screen · ink has no visible lag and smooths on release · Layers rows indent, collapse and highlight
the element on hover · find highlights and steps with Enter and Shift+Enter · all of it at 320, 480, 1400, phone, light
and dark. For 6c (Phase 5): filter chips animate in; Reset is one click · saved-row edits commit on blur with Undo ·
sheet picker lists hidden sheets as such.

---

## PR 7. Ways out

**Goal.** Every type can leave: board exports, templates, import and Present; data story, read aloud, embedding and
exports; link cards on the canvas; illustrations and built-in widgets on the board.

**User-visible result.** Whiteboard: templates, export to PNG, PDF, SVG and Board ZIP, Board ZIP import, Present,
illustrations with layers and a pinned style, built-in widgets (timer, poll, vote count), Mermaid and Markdown outline
import. Data: design system palette in light and dark, Story view, Read aloud, Present on the story, Copy part link,
parts inside designs and whiteboards, a DataCard in chat, PNG, PDF, single-file snapshot, CSV and ZIP. Canvas: link
cards that show another item live on the wall.

### Interface files (T0-7, main agent, S)

| File | Edits |
|---|---|
| `package.json` | `blocks` `DataCard` (the fourth and last block slot); the data snapshot build entry in `scripts/build.mjs` |
| `src/shared/limits.ts` | bundle cap raise (C11) |
| `src/service/export/jobs.ts` (assigned to one backend builder) | dispatch for the `board-*` and `data-*` kinds typed since PR 3 and PR 4 (C23) |

### Work packages

- **WP-C7 Link cards** (Low | M) · ui-ux-developer (Sonnet high) for `src/ui/wall/{feature-link-cards,link-card.ts}`; backend-developer (Sonnet high) reviews target rules · **Depends on:** PR 2 notes layer · **Acceptance:** LIB AD-C8; the target is a slug in this root only (no URL cards); a nested design renders in the existing artboard frame with `sandbox="allow-scripts"` and the frame CSP; a card to a missing item shows the placeholder · **Docs:** `features/free-canvas.md`.
- **WP-W6 Templates, exports, import, Present** (High | L) · backend-developer (Opus high) for `src/service/whiteboard/{export/**,zip-read,templates}.ts`, routes 15 to 21, `src/shared/board/{present,templates/**}.ts`; ui-ux-developer (Sonnet high) for `src/ui/whiteboard/{export-sheet,present,templates-strip}.ts` · **Acceptance:** WB AD-22; the ZIP reader is bounded (entries, inflated bytes, ratio, no path leaves the board folder, no link entry) · **Docs:** `features/{whiteboard,picture-export,present-and-slides}.md`.
- **WP-W7 Illustrations** (Med | M) · backend-developer (Sonnet high) for `src/shared/board/vector.ts`; ui-ux-developer (Sonnet high) for `tools/illustration.ts`; rules author for the guide paragraph · **Acceptance:** agent vectors parsed to primitives by the path grammar with numeric caps, drawn with a fixed attribute list (LIB A.7 rule 4).
- **WP-W9 Imports** (Med | M) · backend-developer (Sonnet high, Alibaba ok) for `src/shared/board/import/**` · **Acceptance:** Mermaid flowchart and mind map, Markdown outline; anything else refused with a sentence.
- **WP-W8 Built-in widgets** (Med | M) · ui-ux-developer (Sonnet high) for `src/ui/whiteboard/widgets/**` · **Acceptance:** host code only. **Agent embeds are not built** (owner decision; routes 22 to 24 stay stubs).
- **WP-D6 Palette, story, present, read aloud** (Med | M) · ui-ux-developer (Sonnet high) for `src/shared/data/scene/palette.ts`, `src/ui/data/{story-view,read-aloud,data-present}.ts` · **Depends on:** 6c filters for story steps, which is Phase 5: decision needed · **Acceptance:** DATA AD-D15, AD-D16; read aloud is feature-detected and hidden with its sentence where speech is missing · **Docs:** `documentation/features/data-story-and-read-aloud.md` (new).
- **WP-D7 Embedding** (Med | M) · backend-developer (Opus high) for `src/service/bundle.ts`, `render-cache.ts`, `design-index.ts`, `src/guest/bridge/bridge.ts` (`open-part`), `routes/data.ts` (picture); ui-ux-developer (Sonnet high) for `src/ui/blocks/data-card.ts` · **Acceptance:** DATA AD-D18; a part reaches a design frame as a picture substituted by the bundler, never as a channel; `open-part` carries ids only and is validated on the page side · **Docs:** `documentation/features/embedded-parts.md` (new), `chat-blocks.md`.
- **WP-D8 Ways out** (Med | M) · backend-developer (Opus high) for the data export job bodies, `src/shared/data/csv-write.ts`, snapshot assembly; ui-ux-developer (Sonnet high) for the export menu · **Depends on:** 6c filters for export filter chips, snapshot filters and CSV after filters, which is Phase 5: decision needed · **Acceptance:** DATA AD-D19; CSV cells starting `=`, `+`, `-`, `@`, tab or CR are guarded; the snapshot is one self-contained file with no script and no remote reference · **Docs:** `features/{data-pages,picture-export}.md`.

### Waves and shared files

| Wave | In parallel |
|---|---|
| 0 | T0-7 |
| A | WP-W6 backend · WP-D7 backend · WP-D8 backend · WP-D6 · WP-W7 |
| B | WP-W6 UI · WP-D7 block · WP-D8 menu · WP-W9 · WP-C7 |
| C | WP-W8 widgets |

| Shared file | Order |
|---|---|
| `src/service/export/jobs.ts` | T0-7 dispatch → WP-W6 → WP-D8 |
| `src/service/routes/data.ts` | WP-D7 → WP-D8 |
| `src/service/bundle.ts`, `render-cache.ts`, `design-index.ts`, `bridge.ts` | WP-D7 only |
| `src/ui/whiteboard` toolbar file | WP-W7 → WP-W8 |

**Risk surfaces and models.** Bundler and bridge (`open-part`, D7): Opus high, **Fable QA**. ZIP reading (W6): Opus
high, Fable QA. Nested untrusted frame (C7): same sandbox, reviewed by qa-tester on Opus. Formula injection in CSV
(D8). Parsing agent vectors (W7).

**QA focus.** Zip-slip and bombs; export files written only to the export folder; embedded part cannot message the
page beyond `open-part`; snapshot has no script; link card loops (A links B links A) stop at one level. **Browser
focus.** Present on a board and on a story, export sheet states, read aloud on desktop and the phone shells, DataCard
in chat, link card play.

**Polish checklist.** Export sheets match Phase 3's sheet exactly (same layout, progress, "Show in folder" toast) ·
Present transitions match the design Present · templates strip scrolls with edge fades · story steps ease between
states; read aloud highlights the part being read · link cards show a calm loading plate, then the live item ·
widgets feel like kit controls · every new sheet has empty, loading and error states · keyboard and 44 px throughout ·
light and dark.

---

## PR 8. Live data (moved to Phase 5)

> **Moved to Phase 5 on 2026-12-21; not part of Phase 4.** Owner: "Move the live data to phase 5 please." Nothing below
> is built or scheduled in Phase 4. It is kept as the starting point for Phase 5, where live data for data pages sits
> beside shapes, tables and pencil on the design canvas. In Phase 4 the PR 4 code treats web and agent source kinds as
> not shipped (`DATA_SOURCE_KINDS_SHIPPED` is `['file','saved','calc']`) and routes 11 to 19 stay stubs.

**Goal.** Data pages refresh from live sources: a public web address, and through the user's agent, each approved
word for word, with Design Chamber never holding a credential.

**User-visible result.** Add a web address or an agent query as a source; an approval sheet shows the exact text with
line numbers and markers for invisible characters; Refresh, Refresh all, cache age, a Stale chip, open-refresh opt-in
for web addresses only; agent refreshes run in a separate "Refresh: <title>" chat with Stop and a waiting line; rows
from a changed query are held back for review; history; "Certified in <project>". **Every user approves the extension
once more** because it gains `sessionControl`.

### Interface files (T0-8, main agent, S; first task of the Phase 5 live data work)

| File | Edits |
|---|---|
| `package.json` | `contributes.sessionControl: {}` (no `content`, no `answers`), in the commit that ships WP-D5 |
| `src/shared/data/types.ts` | `DATA_SOURCE_KINDS_SHIPPED` gains `web` with WP-D4 and `agent` with WP-D5 (un-filters the `[data-web]` and `[data-agent]` lines of `rules/reference/data.md`) |
| `test/manifest.test.ts` | pins `sessionControl` to exactly `{}` |

### Work packages

**WP-D4 Web sources** (High | L) · **Agent:** backend-developer (Opus high) for `src/service/data/{fetch-source,refresh,live}.ts`, `src/shared/data/approval.ts`, `routes/data.ts` (11 to 19); ui-ux-developer (Opus high: the approval sheet is a security surface) for `src/ui/data/{approval-sheet,sources-panel}.ts` · **Depends on:** PR 4
**Acceptance:** DATA AD-D8, AD-D9, AD-D11: `judgeConnection` on every hop including each redirect (≤ 5), connection to the judged address only (no second lookup), public addresses on ports 80 and 443, `localhost` only after the confirm, private, link-local, cloud metadata and the service's own port refused (C3); an address that carries a key-like value is refused (`secret-shapes.ts`); answers CSV, TSV or JSON only, ≤ 20 MiB, timeouts 10 s connect and 20 s total; the approval is a MAC over the canonical text with the key outside the root, and any change asks again; a refresh starts only from the user's click or the per-page open-refresh setting.
**Docs:** `documentation/features/data-sources-and-refresh.md` (new).

**WP-D5 Agent sources** (High | L) · **Agent:** backend-developer (Opus high) for `src/service/data/{agent-refresh,ingest}.ts`, `src/shared/data/ingest-decision.ts`, `src/shared/agent/data-refresh-request.ts`, `src/service/host-calls.ts` (`sessions.start/send/status/stop`), `src/service/turn-events.ts`; ui-ux-developer (Sonnet high) for run states, `src/ui/data/held-review.ts`, Open chat · **Depends on:** WP-D4
**Acceptance:** DATA AD-D10: the request holds no row values and frames names as data; agent queries never run on open; rows whose reported hash differs from the approved one are held; Stop marks the run cancelled itself (a stopped turn emits no `turn-finished`); one prompt for Refresh all, ≤ 60,000 characters; the token never reaches a log; the trace says "the agent reported".
**Docs:** `features/data-sources-and-refresh.md`, `agent-instructions.md`, `local-service.md`.

**WP-D9 Certified** (Low | S) · **Agent:** backend-developer (Sonnet high) · `src/service/data/certified.ts` · **Depends on:** WP-D5 · **Acceptance:** DATA AD-D21 with the folder taken as proposed (`<project>/.design-chamber/certified-queries/*.json`, read only, ≤ 200 files of ≤ 64 KiB, no link followed).

**PB-1e** rules author: the web and through-you bullets, Approval, Refresh and Rows sections of `rules/reference/data.md`.

| Wave | In parallel |
|---|---|
| 0 | T0-8 (kinds only; the manifest key waits for WP-D5's commit) |
| A | WP-D4 backend · WP-D4 approval sheet (fakes) |
| B | WP-D5 backend · WP-D5 UI · PB-1e (web part) |
| C | WP-D9 · PB-1e (agent part) |

| Shared file | Order |
|---|---|
| `src/service/routes/data.ts`, `src/guest/fakes/data.ts`, `src/ui/data/sources-panel.ts` | WP-D4 → WP-D5 |
| `src/service/host-calls.ts`, `turn-events.ts` | WP-D5 only |

**Risk surfaces and models.** **SSRF (D4) and a new host capability with prompt injection and approval spoofing
(D5): build on Opus high, QA on Fable medium from round 1, both packages.** Bearer checks unchanged; the service gains
outbound calls for the first time outside URL capture. No sandbox or CSP change.

**QA focus.** Redirect to a private address, DNS rebinding between lookup and connect, IPv6 and IPv4-mapped forms,
decimal and octal hosts, the service's own port; a `live.json` edited by hand does not approve anything; a column
name that reads like an instruction; a refresh chat deleted mid-run; 60 prompts an hour. **Folder-install check**
(needs the owner's go-ahead, it starts a paid chat turn): `sessions.send` on a deleted and on a busy session, the
approval dialog text, the waiting line. **Browser focus.** Approval sheet at 320 and on the phone, held review diff,
run states, Stale chips, dark.

**Polish checklist.** The approval sheet reads like a native permission sheet: the exact text in mono, calm warnings,
Approve never the default focus · Refresh shows per-source progress and never blocks the page · Stale and failed chips
carry text, not colour alone · held rows explain themselves in one sentence with two clear actions · offline shows
the last rows with their age · every state of the run list (queued, asking, running, waiting, long, done, failed,
cancelled, held) has copy and an action · keyboard through the whole sheet; 44 px actions · light and dark.

---

# Part 3. Top 10 risks and open questions, with the answer taken

| # | Risk or question | Severity | Recommended answer (taken unless the owner says otherwise) |
|---|---|---|---|
| 1 | **Hand styling writes into agent HTML and CSS** (PR 5 C-5a, 6a C-5b). A wrong write corrupts a design or opens injection into a frame | High | Source-decides locator, `css-safe` refusals, re-scan equality, version first, rollback; Opus high to build, Fable medium QA from round 1; C-5a ships before C-5b so the write path is proven on inline styles first |
| 2 | **SSRF and approvals for live data** (Phase 5, moved from PR 8 on 2026-12-21; not a Phase 4 risk). First outbound network from the service beyond capture | High | Reuse `judgeConnection` per hop and connect to the judged address (C3); MAC approvals with the key outside the root; alone in its own PR with Fable QA. Needs the owner for the folder-install check that starts a chat turn |
| 3 | **`sessionControl` re-approval** (Phase 5, moved from PR 8 on 2026-12-21; Phase 4 ships without it). Users may decline the update | Med | Owner already said yes (BRIEF). Ship it last, alone, with a release note saying why. Declare `{}` only: no transcript, no answering permissions |
| 4 | **Whiteboard merge loses work** (PR 3 rebase) | High | Pure `rebase` with a test per table row, version before every patch, every clash listed with Use mine, Fable QA on W1-A1, W1-B, W1-D |
| 5 | **Old builds and new folders.** A build before Phase 4 must never touch an `artifact.json` folder; a new build must never turn `"kind": "whiteboard"` in `design.json` into a canvas | High | LIB A.1 sibling contract; byte-compare fixtures in PR 1 (`old-build.test.ts`); QA on Fable for WP-L1 |
| 6 | **Bundle size.** `dist/panel/main.js` is 1.56 MB today and Phase 4 roughly doubles it; WB's 2 MB cap cannot hold (C11) | Med | A measured, stepped `PANEL_BUNDLE_MAX_BYTES` raised only by the main agent. If load time on the phone suffers, the follow-up is minifying the panel bundle in `scripts/build.mjs` (one line; it is unminified today), measured before and after. **Owner question:** is an unminified bundle a deliberate choice (readable stack traces)? Recommended: minify from PR 3 on, keep a source map out of the package |
| 7 | **Performance at the caps** (40 screens per wall with 500 notes in PR 2; 3,000 board items in PR 3) | Med | Live-frame budget unchanged, culling above 400 boards, harness scenarios with numbers in each PR text (C12). If a gate fails the cap stays and culling is tuned before the PR is offered; the numbers go to the owner either way |
| 8 | **Shared files under five parallel agents** (`styles.css`, `fake-services.ts`, `design-view.ts`, `check/engine.ts`, `routes/chat.ts`) | Med | C18, C19, C20 remove the three biggest; the rest are sequenced in each PR's table; WP0 files only through each PR's T0 |
| 9 | **Guidance drifts from the product** (docs describe walls or live sources before they ship; SKILL.md at 19,563 of 20,000) | Med | Guidance ships with its feature (C8), type and source-kind markers, `SKILL_SELF_BUDGET` 19,000 test, drift tests per type doc. Rules author runs one at a time |
| 10 | **Things only a folder install can prove**: `speechSynthesis` in guest frames (D6), frame clipboard for Copy as PNG (W1), pen pressure (W3), clone and hard-link behaviour per disk (W2), video codecs, a drag across an iframe edge (C-1), DataCard refresh (D7) | Med | Each has a feature-detected fallback already designed. Browser-tester runs a folder-install round on a scratch root at the end of PRs 2, 3, 6a, 6b and 7 (allowed by BRIEF); no Phase 4 check costs a chat turn now that live data is in Phase 5; the live-data check (a chat turn) waits for the owner |

## Open questions for the owner (none blocks PR 1 to PR 4)

| # | Question | Recommended (taken for now) |
|---|---|---|
| Q1 | Playbook Q5: is the voice of the six sample recipes (PB Appendix 2) right for all 30? | Yes. PB-1 writes to it; a change later is a copy pass, not a rebuild |
| Q2 | Playbook Q6: Instagram carousel default | Canvas first, whiteboard offered (already assumed by WB and DATA) |
| Q3 | Playbook Q3: a Motion type | Phase 6 candidate, not Phase 4 |
| Q4 | Whiteboard fonts (bundled, SIL OFL): Inter, Source Serif 4, JetBrains Mono, Shantell Sans, about 1.2 MB | Take these four; licences are fetched and recorded in `THIRD-PARTY.md` in WP-W1-A before any font file is committed |
| Q5 | Shapes, tables and pencil on the **design canvas** (LIB §0 says "later") | Not in Phase 4. The owner put them in Phase 5 (2026-12-20); the whiteboard has them, and a link card puts a board on a wall (C22) |
| Q6 | Certified queries folder and format (DATA A10) | `<project>/.design-chamber/certified-queries/*.json` as proposed; only matters in Phase 5 (live data) |
| Q7 | Minify the panel bundle (risk 6) | Yes, from PR 3 |
| Q8 | PR 6 split: 6a canvas, 6b whiteboard, 6c data | Decided: 6a and 6b are Phase 4; 6c (data depth) moved to Phase 5 (owner, 2026-12-21) |
| Q9 | `docs/BRIEF.md` and `AGENTS.md` still say "OpenChamber >= 2.7.0" while `package.json` says `>= 2.8.0` (C25) | Fix the two lines to 2.8.0 on the owner's word (BRIEF changes only on instruction) |
| Q10 | Go-ahead to push branches and open PRs. The one paid folder-install chat turn the owner approved earlier bundled the Something else chip, Android send and live data; live data is now Phase 5, so where that check runs is **an open question for the owner** | Gated (protocol §6); everything else proceeds without it |

## What changes in the specs after this review (for the main agent to request, not done here)

`docs/SPEC.md` §6, §7, §12 and §14 when T0-1 lands (artifact contract, `layout.json`, routes, the `src/ui/styles/`
and `src/guest/fakes/` folders, `src/ui/wall/feature-*.ts` rule). One-line corrections in LIB (C1, C2, C5, C6, C7, C9,
C10, C22), DATA (C1, C3, C4, C15), WB (C1, C11, C13, C21) and PB (C4, C16, C17), each pointing at this plan's table.
