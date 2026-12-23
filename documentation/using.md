# Using Design Chamber

The details the [README](../README.md) leaves out. Each feature has its own page in the [index](README.md).

## Quick start

1. **Start a canvas.** In any chat, begin a message with:
   ```text
   /design a landing page and plans screen for a coffee subscription, laptop and phone
   ```
   Your agent reads your project's design rules, may ask a few questions, then writes the files. The design appears in the panel the moment its first file lands.
2. **Or a single page:** `/page a one-page repair-cost estimator`.
3. **Or a design system:** `/design-system`. The agent interviews you, reads your code, and builds the system (see [Design systems](features/design-systems.md)).
4. **Already have HTML in a chat?** On an assistant message with an HTML code block, open the **⋯** menu and pick **Open as page**.
5. **Go full screen.** The rail viewer is compact. For the library and the full wall, use OpenChamber's **sidebar → Extension pages → Design Chamber**. An extension cannot open its own full-screen page from code, so the rail points you there.
6. **Let the agent write to your Designs folder** without asking every time: see [Let your agent write here](#let-your-agent-write-here).

`/design` and `/page` only run when they start the message. Agents that never see them still find your designs folder through [the guide and the skill](#help-your-agent-find-your-designs).

## Let your agent write here

OpenCode asks before an agent writes outside the project folder. To allow your designs folder once, add this to your `opencode.json`. **Settings → Let your agent write here** shows it with your real path and a Copy button. Design Chamber never edits your config.

```json
{
  "permission": {
    "external_directory": {
      "/home/you/Documents/Designs/**": "allow"
    }
  }
}
```

## Help your agent find your designs

Four channels carry the same core rules, so an agent finds Design Chamber without a slash command:

1. A short note in every agent's instructions, while the extension is on.
2. The built-in `design-chamber` skill, with the full design rules and the style presets.
3. `AGENTS.md` in the designs folder, for agents that run outside OpenChamber. Design Chamber keeps it current and never overwrites one you edited.
4. A snippet you can paste into your own `AGENTS.md`.

![The Settings sheet in dark theme: the designs folder field with Apply folder and Use default, the agent guide, the built-in agent skill, a copyable AGENTS.md snippet and the browser used for thumbnails](../docs/img/settings.png)

## Change the designs folder

**Settings → Designs folder → Apply folder.** Existing designs are not moved. Earlier folders are listed with **Switch back**, and **Use default** returns to `~/Documents/Designs`.

## Write a good brief

Say what it is, who it is for, the main task, the tone and the screens you want, plus anything real you have (copy, a logo, photos). One or two sentences is fine, up to 2,000 characters. For anything open-ended the agent sends one message with 3 to 6 questions, each with a recommended default. Reply with changes, or say **go**. Put "go" in your brief to skip the questions.

The agent reads your project first: `DESIGN.md`, token and theme files, and the design sections of `AGENTS.md` or `CLAUDE.md`. Rules apply in this order, highest first:

1. What you say in chat.
2. Your project's design rules.
3. The style preset you picked.
4. This design's own `DESIGN.md` and `tokens.css`, once you confirm them.
5. The built-in rules against a generic look.

When a design is linked to a design system, the order is your words, then the system, then your project's files for whatever the system does not cover, then the built-in rules. The preset picker is hidden while a system is chosen.

Viewports come from your project's breakpoints when it has them, otherwise Laptop 1280×800 and Phone 390×844. Presets: `editorial`, `minimal-saas`, `brutalist`, `warm-craft`, `data-dense-dashboard`, `playful`, `luxury`, `technical-mono`, `poster-print` and `nocturne`.

## Keyboard shortcuts on the wall

| Key | Action |
|---|---|
| Wheel or trackpad over the background | Pan |
| `Space` and drag, middle-drag, `H` | Pan tool (`H` toggles it) |
| Arrow keys | Nudge the view |
| `Ctrl` or `⌘` and wheel, pinch | Zoom around the cursor (5 to 400 %) |
| `+` and `-` | Zoom in and out |
| `Shift+0` | 100 % |
| `Shift+1` | Fit all |
| Double-click an artboard label | Focus that artboard |
| Click an element (Edit) | Open the selection toolbar and comment box |
| `Ctrl` or `⌘` and `Enter`, `Esc` | Add the comment, cancel and close popovers |

## On disk

```text
<designs folder>/                  ~/Documents/Designs by default
├── AGENTS.md                      guide for agents, kept by Design Chamber
├── <slug>/                        one folder per design (lowercase letters, digits, hyphens)
│   ├── design.json                kind ("page" or "canvas"), title, dates, linked chat,
│   │                              viewports, screens, tweaks, comments
│   ├── index.html                 a page's entry file
│   ├── screens/<id>.html          a canvas's screens, one file each
│   ├── assets/                    images, fonts, CSS and scripts, by relative path
│   ├── DESIGN.md, tokens.css      this design's design system, in words and as variables
│   ├── system/                    the design's own copy of its design system
│   ├── .versions/                 snapshots, newest 100 kept
│   └── .chamber/                  Design Chamber's own state: check report and pictures,
│                                  undo records, saved page data, the agent's RULES.md
├── _systems/<id>/                 a design system (never listed as a design)
│   ├── system.json, tokens.css    structured part and token values
│   ├── OVERVIEW.md                what the system is for
│   ├── notes/, patterns/, brand/  markdown, rendered on the board
│   ├── components/<id>.html       one example per component
│   └── assets/, .versions/, .chamber/
├── .chamber/                      folders.json and the check launcher (bin/dc, bin/dc.cmd)
├── .trash/                        deleted designs and systems, never hard-deleted
└── .exports/                      export fallback when there is no Downloads folder
```

A folder counts as a design when it holds `design.json`, `.chamber/state.json`, an `index.html` or a `screens/` folder. Any other folder is yours and is left alone. Loose `.html` files in the root are offered for import as pages. Fonts go in `assets/`: designs cannot load Google Fonts or CDNs. The exact schema is in [`docs/SPEC.md`](../docs/SPEC.md) §6.

## Privacy and security

- The service listens on **127.0.0.1 only** and needs a **bearer token** on every request. Panels and designs never see the token.
- **Agent-written HTML is untrusted.** It renders only in sandboxed iframes with a content security policy, and never with `allow-scripts` and `allow-same-origin` together. A design cannot reach the host, the service or the token.
- **Designs get no network.** Remote scripts, web fonts and remote images are blocked. A banner says what was blocked and offers **Ask the agent to fix it**. Local files and inline scripts work.
- Every path is resolved and checked to stay **inside the designs folder** before it is read or written.
- Nothing leaves your machine except what your chat model sees: your brief, the comments you send, and the files your agent reads. Checks render offline.
- Design Chamber never edits your OpenCode or OpenChamber config. Outside the designs folder it writes its own settings folder, exports to your Downloads folder when you export, and, only when you click **Remove old copy** in Settings, deletes an old `design-chamber` skill copy that an earlier version installed.
- It starts a headless Chrome, Edge or Chromium for thumbnails and checks, and uses your system's file manager for **Show in folder**.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Cards show a live preview instead of a PNG thumbnail | No Chrome, Edge or Chromium was found. **Settings → Browser for thumbnails → Use a different browser**, paste the path, then **Test and save**. |
| The agent asks permission every time it writes a file | Add the `external_directory` snippet from [Let your agent write here](#let-your-agent-write-here) to your `opencode.json`. |
| An artboard says a screen "isn't written yet" | `design.json` lists a screen the agent has not written, or has misnamed. It appears the moment the file lands. If not, ask the agent to finish or fix it. |
| A design looks unstyled, or a banner says it loads files from the internet | The page references a CDN, web font or remote image, which is blocked by design. Ask the agent to inline the CSS and put fonts and images in `assets/` with relative paths. |
| My designs vanished | The designs folder was changed. **Settings → Earlier folders → Switch back.** |
| A folder I made by hand is not listed | It needs `design.json`, an `index.html` or a `screens/` folder, and a name of lowercase letters, digits and hyphens that starts with a letter or digit. Hidden folders are ignored. Loose `.html` files in the root get an import banner instead. |
| The agent says the check could not run | Open the Design Chamber panel once so it can record where OpenChamber's runtime is, then try again. Where `design_check` is not available (a remote OpenCode, a terminal agent), run the `dc` command from `AGENTS.md` in the designs folder. |
| Nothing happens after `/design` | Check that the extension's permissions were approved and that OpenChamber is 2.8.0 or later, in **Settings → Extensions**. `/design` only runs at the very start of a message. |

More known limits are in [`documentation/known-issues.md`](known-issues.md).
