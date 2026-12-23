# Development

```bash
npm install
npm run build        # dist/: panel and page, background, status, blocks (IIFE), service and CLI (Node ESM), plugin, skills
npm run typecheck    # tsc --noEmit, strict
npm test             # node:test, Node 22.18 or later
npm run check        # typecheck, build and test: all three pass before a change is done
npm run guest-check  # OpenChamber's own package checker on the built extension (build first)
npm run pack         # release zip, design-chamber-<version>.zip (build first)
```

There is no dev server by design: rebuild with `npm run build` and reload the extension.

To look at the built UI, `node test/ui/visual/shoot.mjs <filter> --out <folder>` runs it behind a mock OpenChamber host and an in-memory fake service in headless Chrome, at rail widths and full-screen, in light and dark. Always pass `--out`; the default writes into tracked docs. Most pictures in `docs/img/` come from `test/ui/visual/scenarios/readme-shots.mjs`, which points the same UI at the real built service on a scratch designs folder of fake projects. Two do not: `docs/img/checks-badge.png` was taken from the harness's `checks.mjs` scenario on the in-memory fake service, and `docs/img/system-check-board.png` is the picture `dc check --system` writes. `whiteboard-mindmap.png` comes from the `whiteboard-mindmap` harness scenario. `social-carousel.png` and `data-page.png` are the built UI on the real service, with a made-up five-slide canvas and a copy of `rules/examples/data-kpi`.

Where to read more:

- Product decisions: [`docs/BRIEF.md`](../docs/BRIEF.md). Technical spec and layout: [`docs/SPEC.md`](../docs/SPEC.md) (§12 is the repository layout).
- Plain-English docs for every page and feature: [`documentation/`](README.md).
- Agent-facing design rules and presets: [`rules/`](../rules/README.md).
- Working agreements: [`AGENTS.md`](../AGENTS.md).

### The agent team

This repo is built by a small team of AI agents with one human owner. [`AGENTS.md`](../AGENTS.md) and [`.agents/rules/claude-agent-protocol.md`](../.agents/rules/claude-agent-protocol.md) say how they work. The main session leads, dispatches specialists, and reports with evidence. Pushing, opening or merging PRs and publishing stay with the owner.

[`.agents/team.json`](../.agents/team.json) is the source for the agent files in `.claude/agents/` and `.opencode/agents/`, the protocol and the team block of `AGENTS.md` (the part between its `team:start` and `team:end` markers; the rest of that file is edited by hand). After editing it, re-render with `node .agents/render.js`. That runs the agent-team-generator, then applies the wording fixes listed under `post_render` in `team.json` (template text about databases, roles and payments that does not fit this project), replaces any em dash by context, and finally runs `node .agents/verify-team.cjs`, which should pass. The roster:

| Agent | Role |
|---|---|
| product-specialist | Requirement specs for features and flows. No code. |
| architect | Technical designs and threat models. No production code. |
| backend-developer | The local service, shared types, the guest core, the `dc` command and the OpenCode plugin, and their tests. |
| ui-ux-developer | The panel, page, wall, blocks and design-system screens, plus the visual harness scenarios. |
| qa-tester | Verification after M and L tasks, changes on a risk surface and anything the user will see, plus regression tests and minor issues in `known-issues.md`. Small tasks off a risk surface get the author's own QA pass. Never fixes production code. |
| browser-tester | The second QA step for UI changes. Walks the flow in the visual harness or a folder-installed OpenChamber, always on a scratch designs folder, rail and full-screen, dark and light. Never fixes code. |
| code-reviewer | Independent review of a diff, on request. |

`openchamber-design-canvas` (an earlier project by the same owner) is where some ideas came from: Chrome discovery, pan and zoom math, prompt rules and presets. Design Chamber is a different design: it renders in-app and needs no external window or dev server.

## From source

`npm install && npm run build`, then add the repo folder in **Settings → Extensions**. `dist/` is not committed, so a fresh clone gives the same "not a valid extension manifest" error until you build it. `npm run build && npm run pack` makes `design-chamber-<version>.zip` if you would rather install that. Each GitHub release carries one too.

To stay on one released version, install with `#release-v<version>`, for example `#release-v0.10.3`.
