# Design Chamber: agent guide

## Product context
- an OpenChamber desktop-app extension that renders Claude-Design-style design canvases, full-screen HTML pages and design systems inside OpenChamber, from plain files the user's own chat agent writes to `~/Documents/Designs`. It is growing into an artifact manager: designs first, then other item types (`docs/BRIEF.md`, North star)
- Personas: **The OpenChamber user** (designer-developer who chats with an agent to produce designs and wants to see, comment on, version and export them without leaving OpenChamber) · **The chat agent** (the user's own agent in OpenChamber, the author of every design file)
- **Where we are:** v0.10.0 (Phase 3: export, Present, handoff, references, capture) is on `master`. Phase 4 (more item types, the free canvas, the agent's playbook) is specified in `documentation/specs/phase-4-*.md` and built in 7 PRs by `documentation/specs/phase-4-build-plan.md` (read its Part 2 for the PR map and rules); PR 1 "Foundation" is on `feat/p4-1-foundation`. Phase 5 (shapes, tables and pencil on the design canvas, and live data for data pages, moved out of Phase 4 on 2026-12-21) and Phase 5.5 (sharing, research only) are not started. Current state of each feature: `documentation/README.md`.

<!-- team:start: rewritten by render-team.cjs on every run; edit .agents/team.json instead -->
## How we work
**Already loaded in every session:** this file and the process, `.agents/rules/claude-agent-protocol.md` (through `CLAUDE.md` in Claude Code, `opencode.json` in OpenCode), plus a subagent's own agent file; do not re-read them. **Read on demand:** `.agents/rules/review-standard.md` (the grading rubric: QA, review and browser-test roles; builders when they grade a self-QA finding) and the `docs/SPEC.md` sections a task names. The short version:

- **The main agent leads.** No project-manager agent: the session talking to the user plans,
  dispatches the specialists below, tracks their evidence and reports back. It dispatches
  every task, small ones included, and does one itself only when the user says so.
- **Size first.** Every task is S, M or L, and the size sets the steps (protocol §1): S is
  build and self-QA; M adds a short spec, qa-tester and browser-tester; L adds
  requirements, a full spec and a code review. A risk surface moves a task up a size.
- **Open permissions, user-gated actions.** Agents edit any file, run any command the task
  needs, and commit freely. They `git push`, open or merge PRs, deploy
  (publishing or releasing the extension (`npm publish`, tags, GitHub releases), `gh repo create`, `gh pr create` / `gh pr merge`, uninstalling or deleting any OpenChamber extension the agent did not install itself, deleting anything under `~/Documents/Designs` the agent did not create, `rm -rf` outside this repo, any edit to the OpenChamber source (`~/Documents/GitHub/openchamber`) or `~/Documents/GitHub/openchamber-design-canvas` (both read-only references)) or delete anything **only when the
  user has said so in this conversation**, and then without asking again. Not asked yet →
  finish, commit, offer the exact command. `.env` (if one is ever created; none is expected) may be read and updated;
  its values never reach a commit, a log or a report.
- **Stay in your lane.** Each agent focuses on what it owns (table below). A small adjacent
  edit the task needs is fine and is named in the report; anything larger goes to its owner.
- **Senior ladder, the floor, evidence and the report shape** are protocol §2 and §7.

## Agent team
Standard: requirements, spec, build, QA and review each have their own agent.

| Agent | Focus (owns) | Hands off to |
|---|---|---|
| **Main agent** (the session itself: no file) | Sizes, plans and dispatches every task, S included, and builds one itself only when the user says so; tracks evidence; owns `AGENTS.md`, agent files, roadmaps and the **shared root files** (`.agents/**` (incl. `team.json`; re-render after editing it), root `package.json` (with the extension manifest under `openchamber`), lockfile, `tsconfig.json`, `.gitignore`, the esbuild config (`scripts/build.mjs`), `scripts/pack.mjs`, `scripts/guest-check.mjs`, `.github/workflows/**`, `opencode.json`, `.claude/settings.json`), edited itself or assigned to one builder at a time | all agents |
| product-specialist | Requirements for L tasks and any flow the main agent cannot spec alone (returned as a report; persisted to `documentation/specs/<feature>.md` on request); no code, no technical decisions | architect |
| architect | Technical specs (a short one for M, a full one split into M tasks for L) and threat models; `documentation/specs/**`; keeps `docs/SPEC.md` current on the main agent's request; no production code | backend-developer, ui-ux-developer |
| backend-developer | All non-presentation code: `src/shared/**`, `src/service/**`, `src/guest/**` (incl. `bridge/**` and `fakes/*.ts`), `src/cli/**`, `src/plugin/**`, `test/**` except `test/ui/**`; layout per `docs/SPEC.md` §12; the WP0 interface files only through the main agent | main agent (then qa-tester) |
| ui-ux-developer | Presentation: `src/ui/**` (the rail, page, wall and other frames, `components/`, `model/`, `styles/<lane>.css`; `src/ui/styles.css` itself is the main agent's) and `test/ui/**` (view-model tests and the visual harness scenarios); layout per `docs/SPEC.md` §12; carries the Design and Usability bars | main agent (then qa-tester) |
| qa-tester | Verification of every M and L task (a risk surface makes an S an M); regression tests (`test/**`); 🟣 entries in `documentation/known-issues.md`; never fixes production code | main agent |
| browser-tester | Second QA step for changes the user sees: walks the changed flow in the visual harness or a folder-installed OpenChamber, always on a scratch designs root, rail 320 and 480 px and the full-screen page, dark and light, with screenshots; checks the screens against the host look and the reference screens | main agent |
| code-reviewer | Independent review of a diff, once at the end of an L task and whenever the user asks; logs minor issues to `documentation/known-issues.md` | main agent |

Claude Code: agents live in `.claude/agents/*.md`, permissions in `.claude/settings.json`.
OpenCode: the same team in `.opencode/agents/*.md`, permissions in `opencode.json`; the main
agent is OpenCode's default `build` agent. When a convention changes, update both sets
together: same roster, same rules.
<!-- team:end -->

## Dev commands
- `npm run build`: `scripts/build.mjs` (esbuild) writes `dist/panel/` (panel + page guest, IIFE; `styles.css` is `src/ui/styles.css` plus every `src/ui/styles/*.css` in name order), `dist/background/` (slash-command guest), `dist/status/`, `dist/blocks/` and `dist/attach/` (small frames), `dist/service/main.js` (Node ESM), `dist/cli/dc.mjs` (the agent's `dc` command), `dist/plugin/` and `dist/skills/` (bundled skills, built from `rules/` and `src/shared/agent/`). `dist/` is gitignored, so build before a folder install.
- `npm run typecheck`: `tsc --noEmit`, strict.
- `npm test`: `node --test --test-concurrency=1 "test/**/*.test.ts"` (Node ≥ 22.18 strips the types). One file: `node --test test/shared/design-json.test.ts`.
- `npm run check`: typecheck + build + test.
- `npm run guest-check`: the SDK's own package checker on the built manifest, HTML entries and service (run `npm run build` first). Not part of `npm run check`; CI and the release workflow run it right after.
- `npm run pack`: release zip `design-chamber-<version>.zip` (run `npm run build` first; publishing it is user-gated).
- `node test/ui/visual/shoot.mjs <filter> --out <scratch folder>`: the visual harness (run `npm run build` first). The built UI behind a mock host and the in-memory fake service, in headless Chrome, rail at 320 and 480 px and the page at 1400 px, dark and light; every `test/ui/visual/scenarios/*.mjs` runs, `<filter>` is a regex on the name. Not part of `npm test`. **Always pass `--out`**: the default writes into the tracked `documentation/pages/img/`. Chrome not at the usual path → set `DC_TEST_CHROME`.
- `node .agents/render.js`: re-render the agent team (agent-team-generator 2.0) from `.agents/team.json` and `.agents/roles/*.md`: the skill's renderer, then the wording fixes in `team.json` `post_render` and the em-dash pass, then `node .agents/verify-team.cjs`. It rewrites the agent files, the protocol and `.agents/rules/review-standard.md`, and only the `team:start` to `team:end` block of this file; edit the rest of this file by hand, and never the rendered copies.
- **Quality gates: `npm run typecheck` · `npm run build` · `npm test` · `npm run guest-check`: all four pass before any task is done (`npm run check` runs the first three). No dev or watch command: there is no dev server by design (`docs/SPEC.md` §1); rebuild with `npm run build`.**

## Critical gotchas
- **Sources of truth:** `docs/BRIEF.md` (owner decisions; anything not listed there is open, so ask, don't guess; edit it only on the user's instruction) and `docs/SPEC.md` (the technical spec, the authority for architecture and lanes; changes go through the architect). Per-feature specs are in `documentation/specs/`; the Phase 4 build plan is `documentation/specs/phase-4-build-plan.md`.
- **OpenChamber SDK `apiVersion: 1`; `package.json` `openchamber.engines` says OpenChamber >= 2.8.0, SDK 2.8.1 pinned.** Raise `engines` only when a newer manifest key ships. Reference docs: `node_modules/@openchamber/sdk/` (`API.md`, `GUEST_SERVICES.md`), or `~/Documents/GitHub/openchamber/packages/sdk/` when that checkout exists, read-only; verify an API there before using it.
- **Never declare `provides: ["browser"]`.** It would fight Design Canvas.
- **`openchamber-design-canvas` (v0.3.0, MIT, same owner) is a parts bin, not a base.** Reuse Chrome discovery, wall pan/zoom math, design-system precedence, prompt rules, presets and gates; do not inherit its external-Chrome-window + Vite-dev-server architecture. Read-only.
- **Agent-written HTML is untrusted.** It renders only in a sandboxed srcdoc/blob iframe with a CSP; never combine `allow-scripts` with `allow-same-origin`; `postMessage` source and origin are checked both ways; guests never see the bearer token or host bridge; agent HTML never goes into the host DOM.
- **The local service** binds to 127.0.0.1 and checks the bearer token on every route (`src/service/http.ts`); the host passes port and token in `OPENCHAMBER_SERVICE_PORT` / `OPENCHAMBER_SERVICE_TOKEN`. Every path is resolved inside the designs root with `resolveInside` (`src/service/paths.ts`) before any read or write. Mutations are service routes called by the panel and page; guest iframes never get the token or a route. Routes are `docs/SPEC.md` §7, typed in `src/shared/api.ts` (`ROUTE_OWNERS`; a new route changes the count asserted in `test/shared/api.test.ts`).
- **The designs root is user data.** Default `~/Documents/Designs`, changeable (persisted setting); existing designs are never silently moved. Tests and browser checks always run on a scratch root (`test/helpers/tmp-root.ts`; `DC_SETTINGS_PATH` points the service at another settings file, see `test/helpers/service-process.ts`; or a scratch folder applied in Settings and switched back afterwards), never on the real one.
- **Older builds must stay safe.** A folder made by a newer build (an item type this build does not ship, an `artifact.json`) is classified with `classifyFolder` (`src/shared/artifact-types.ts`) before anything reads it, shown as an inert "unknown" card and never changed (every mutating route answers 409). Builds from before Phase 4 skip `artifact.json` folders entirely. Never write a new type's data through the design path, and never widen `design.json` `kind` past `page | canvas` (`documentation/features/library-types.md`).
- **Outbound web is capture only.** Capture a web page (`src/service/capture/`: `address-policy.ts` judges every address, `egress-proxy.ts` makes the connection) is the one place the service fetches from the internet. Any new outbound request goes through the architect first (Phase 5 live data for data pages, `documentation/specs/phase-4-data.md`, is the planned exception and carries its own approval design; Phase 4 adds no outbound network).
- **Windows host.** Backslashes, drive letters and a case-insensitive filesystem make naive `startsWith` containment checks unsafe; use the one tested containment function (`resolveInside` in `src/service/paths.ts`, comparisons in `src/shared/path-compare.ts`).
- **Guests are IIFE bundles** (esbuild): no runtime ESM imports, no dev server.
- **OpenChamber serves only .html .js .css .svg .json and .png from an extension package** (anything else is a 404), and the phone loads each frame in relay mode, which refuses the whole frame when one file it names 404s: never name a font, jpg, webp, mp4 or wasm by URL in anything the host serves (the build inlines the board fonts as data: URLs and fails on any other file: `scripts/host-files.mjs`). The phone also blocks blob: and data: sandboxed frames; only srcdoc frames start there (issue #54).
- **No dev server, so a UI change is seen in the visual harness or a folder install.** The harness (Dev commands) runs the built UI on a fake service; folder-installing this extension into the user's running OpenChamber for smoke tests is allowed (`docs/BRIEF.md`; steps in `documentation/smoke/REPORT.md` and the browser-tester file).
- **`rules/**` (design-rules content: bundled presets, agent instructions, the system and per-type reference docs) is written by a separate rules author**, not by this roster: read it, don't edit it unless the task is about it. One rules writer at a time.
- **The WP0 interface files change only through the main agent**, who notifies every lane (`docs/SPEC.md` §14): `src/shared/{types,api,limits,bridge-protocol,design-json,artifact-types}.ts` and `src/service/{main,http,context}.ts`. Files two builders both touch (the panel/page entry `src/ui/main.ts`, shared types the UI imports) are sequenced by the main agent. Lane work uses its own files: a new stylesheet goes in `src/ui/styles/<lane>.css` (`src/ui/styles.css` itself is the main agent's), a lane's fake service goes in `src/guest/fakes/<lane>.ts`, a wall feature in `src/ui/wall/feature-<name>.ts`. The layout is `docs/SPEC.md` §12; if it and this file disagree, the spec wins.
- **Process:** GitHub repo `design-chamber` (public, MIT), default branch `master`, protected: no direct pushes. Work on a branch (Phase 4 PRs use `feat/p4-<N>-<name>`), open a PR (template in `.github/`); CI (Ubuntu, Windows, macOS, Fedora: `npm run check`, then `npm run guest-check`) must pass and 1 approval is required; only the owner merges. What CI can't see on macOS (privacy prompts, Finder, the app itself) is a hand test (`docs/testing/MACOS.md`). Pushing a branch and opening a PR are user-gated (protocol section 6).
- **Releases:** pushing a tag `v<version>` (it must equal `package.json` `version`) runs `.github/workflows/release.yml`, which commits the install tree (`package.json`, `dist`, `rules`, `LICENSE`, `README.md`) to the `release` branch and makes the GitHub Release. People install from `<repo URL>#release` because OpenChamber never builds; `master` never holds `dist/`. Tagging is user-gated.
- **`.env` is not expected.** If one is ever created it may be read and updated; its values never reach a commit, a log or a report.

## Where things live
One line per area; read the doc named when a task touches it. Full map: `docs/SPEC.md` §12.
- **Shape:** the rail `panel` (navigator) and the full-screen `page` (viewer, canvas wall) are sandboxed-iframe guests of the OpenChamber host, fed by the extension's local Node `service`; `attach`, `status` and the chat `blocks` are further small frames. The chat agent writes the files; the service watches the folder and the UI refreshes live.
- **Code:** `src/shared/` (types, contracts, pure logic shared by service, guest and UI) · `src/service/` (`routes/*.ts` plus lane folders: `artifacts/`, `check/`, `edits/`, `export/`, `handoff/`, `look/`, `references/`, `capture/`, `systems/`) · `src/guest/` (service client, store, camera, frame doc, `bridge/`, `fakes/*.ts` for the harness) · `src/ui/` (presentation) · `src/cli/dc.ts` and `src/plugin/` (the agent's `dc` command and OpenCode tools) · `rules/` · `scripts/` · `test/`.
- **Storage:** `Designs/<slug>/` with `design.json` (`kind: "page" | "canvas"`; old `"artifact"` reads as a page), `index.html` (page) or `screens/*.html` (canvas), `assets/`, `references/`, `DESIGN.md` + `tokens.css`, `.versions/`. `docs/SPEC.md` §6.
- **Item types:** registry and `classifyFolder` in `src/shared/artifact-types.ts`; service side `src/service/artifacts/` and `src/service/root.ts`. `documentation/features/library-types.md`.
- **Design systems:** `Designs/_systems/<id>/` or repo-backed; each design keeps a copy in `<design>/system/`. The service never writes a project repo. `docs/SPEC.md` §6.7 to §6.9.
- **Agent discovery** (`/design`, `/page`, the bundled skill and plugin, `<root>/AGENTS.md`): `documentation/features/agent-discovery.md`.
- **Checks and looking** (`dc check`, `dc look`, the `design_*` OpenCode tools, the Checks badge): `documentation/features/design-checks.md`, `docs/SPEC.md` §9.9.
- **Ways out** (export, Present, hand off, references, capture): `documentation/features/`.
- **Review loop and hand edits** (build strip, ask bar, pins, versions with Undo): `docs/SPEC.md` §13.3, `documentation/features/edit-on-canvas.md`.
- **Current state of every feature:** `documentation/README.md`.

## Business rules
Product decisions are in `docs/BRIEF.md`; anything not listed there is open: ask, never guess. The ones agents trip on most:
- **Design-rules precedence** (highest first): the user's words in chat · the active project's design rules (its Ready design system, else its design files) · the chosen style preset · the design's own `DESIGN.md` + `tokens.css` · the built-in anti-slop rules.
- **Default viewports:** Laptop 1280×800, Phone 390×844; derive from the project first; ask when unsure.
- **Linked chat:** each design remembers its `sessionId`; "Continue in chat" reopens it; a new chat if none or gone.

## UI
- **Direction: native fidelity.** The extension looks like part of OpenChamber in the rail (320 to 480 px) and the full-screen page, with no palette or typeface of its own; colours follow the theme live. Verify at 320 and 480 px and the full-screen page, light and dark.
- **Design system:** none of our own. Follow the host: its theme tokens (`ready.theme.tokens` as `--oc-*`), the `@openchamber/sdk/ui` kit (`--oc-sdk-*`, `.oc-sdk-*`), our spacing `--dc-s1` to `--dc-s6` in `src/ui/styles.css` and the shared pieces in `src/ui/components/`. Never a raw hex or a one-off size. A new shared piece built from those tokens, to match the kit, goes in `src/ui/components/` in the same piece of work.
- **The feel of the app:** new screens are compared with the visual harness scenarios `library-views` (the designs list on the page and in the rail), `rail-filters` (the rail at 320 and 480 px) and `screens` (the canvas wall and its viewer chrome).
- **Core flows** (each has a step budget): browse the designs list → open a page and export ZIP/HTML · open a design canvas wall → pan/zoom · add a comment pin → send it to chat · restore a version · change the designs folder · present a canvas · hand a design off to a coding chat.
- **Glossary** (one term per concept): **design** = a page or canvas folder; **item** = any folder in the library (a design, a design system or another type); **type** = what kind of item it is; **page** = a single HTML page design shown full screen (formerly "artifact"); **canvas** = a multi-screen design wall; **screen** = one page of a canvas; **viewport** = a device size; **artboard** = a screen at a viewport; **pin** = an element-anchored comment; **version** = a snapshot; **flow** = numbered steps of one journey in a line; **row** = screens the agent set side by side at one size.
- **Copy:** plain words, no em dash in any text a user or an agent reads (`test/copy-no-em-dash.test.ts` scans every string under `src/`).
- The Design bar and Usability bar in the ui-ux-developer agent file apply to every screen, whoever builds it. Motion is welcome where it helps the user and must be smooth.

## Documentation
Plain-English living docs in `documentation/` (protocol section 4): `README.md` index, `pages/`, `features/`, `specs/`, `known-issues.md`. Updated by whoever makes the change, confirmed by the main agent before a feature is Done, verified by qa-tester.
