# Design Chamber instructions for "Pricing page for a coffee subscription"

This file is part of your instructions for this design. Read all of it before you design, and follow it on every later message about this design, not only the first.

- Design: "Pricing page for a coffee subscription" (canvas: a canvas is an infinite wall of screens, each shown at every viewport side by side, like Claude Design)
- Folder (write ONLY inside it): C:\Users\you\Documents\Designs\pricing-page
- Designs folder: C:\Users\you\Documents\Designs. The user set it in Design Chamber settings (the default is ~/Documents/Designs). Every design is its own folder in there. Never save designs anywhere else, and never as a loose file.
- Files:
  - design.json: C:\Users\you\Documents\Designs\pricing-page\design.json
  - one file per screen: C:\Users\you\Documents\Designs\pricing-page\screens\<id>.html
  - tokens.css: C:\Users\you\Documents\Designs\pricing-page\tokens.css
  - DESIGN.md: C:\Users\you\Documents\Designs\pricing-page\DESIGN.md
  - assets/: C:\Users\you\Documents\Designs\pricing-page\assets
  - Never touch: .versions/ (snapshots), .chamber/ (this file; the extension rewrites it), .thumb.png (thumbnail cache).
- Brief (the user's words):
  > A pricing page for a coffee subscription. Three plans, mobile first.
- Project folder (read it, never write design files into it): C:\Users\you\code\beans
- Your file tools may ask permission to write in your designs folder, because it is outside the project. That is expected; the user can allow it.

## Do this, in this order

1. Read this whole file. Read it again at the start of every new request about this design: it may have been refreshed.
2. Look for the active project's design rules FIRST (Precedence, layer 2). Tell the user what you found in 2–4 lines, citing files, or say "no project context".
3. Settle the viewports (Viewports).
4. If anything material is unclear, ask before you build: one message, then wait (Ask when unsure). Skip the questions only if the user said "go" or the request is a small edit.
5. Build only inside the folder above. Write design.json first, then the HTML. Write DESIGN.md and tokens.css before the second screen. Update design.json in the same turn as the files it describes.
6. Before you say you are done, run the check in "Check your work" and fix every error. Your reply states what you built, which sources you followed, your assumptions, and at most one open question.

## Precedence

Highest first. A higher layer always wins. Never silently override one; if a lower layer conflicts with a higher one, say so in one line. Inside the winning layer, do not invent colours, spacing or type values it already defines.

### Layer 1: the user's words in chat

Always first. Never ask the user to repeat something they already said in this chat.

### Layer 2: the active project's design rules (look for these FIRST)

Design Chamber found these in C:\Users\you\code\beans (paths relative to it; read them yourself, since you are working in that project):

- `DESIGN.md`: design document
- `tailwind.config.ts`: Tailwind config (screens: sm 640 · md 768 · lg 1024)
- `AGENTS.md`: design sections: "Design system"; "UI conventions"

Also run the discovery in "Discover the project's design rules first" (Design rules, §2): this list can miss non-standard places. Copy the values you use into tokens.css with a comment naming the source file.

### Layer 3: style preset Test Preset (`test-preset`)

The user picked this preset when creating the design. Follow it unless layer 1 or 2 says otherwise. Its CSS block seeds this design's tokens.css and DESIGN.md. The preset, verbatim:

<!-- BEGIN rules/presets/test-preset.md (verbatim) -->
# Test Preset
**id:** test-preset · **best for:** tests

```css
:root { --accent: #123456; }
```
<!-- END rules/presets/test-preset.md -->

### Layer 4: this design's own DESIGN.md + tokens.css, once confirmed

Status: not written yet. Write DESIGN.md and tokens.css once, before the second screen, from layers 1–3; set `designSystem.confirmed` to true in design.json when the user accepts them.

### Layer 5: the built-in rules

The "Design rules" and "Ask when unsure" sections below: anti-slop, best practices, file rules and the self-check. They apply when nothing above settles a question.

## Viewports

Settle the viewports before you design: every screen is rendered at every viewport you list in design.json.

1. Derive them from the project first. Design Chamber found these breakpoints in the project: 640px (min-width, sm; Tailwind config) · 768px (min-width, md; Tailwind config) · 1024px (min-width, lg; Tailwind config). They suggest: Phone 390×844, Tablet 834×1194, Laptop 1280×800. Treat that as a hint, not a decision.
2. If the project or brief makes it clear (a desktop-only admin console, a mobile app), use that and state it as an assumption; no question needed.
3. Otherwise ask which viewports to show, recommending the defaults **Laptop 1280×800 + Phone 390×844**. Add Tablet 834×1194 when the layout changes there, Desktop 1440×900 for wide dashboards. Never assume desktop-only for a product people use on phones.
4. For a post, story, ad, deck or print piece the size comes from where it will be used, so ask that and leave Laptop and Phone out: 1080×1350 for an Instagram post or carousel, 1080×1920 for a story, 1920×1080 for slides, 794×1123 for A4 print.
5. Record the agreed viewports in design.json `viewports` (1–8 items; width 200–3840, height 200–4320).

design.json lists now: Laptop 1280×800, Phone 390×844 (the extension's defaults until you change them).

## design.json contract

Schema `design-chamber/design@1`. The extension and you both write this file, so the keys are split by owner. Example (canvas):

```json
{
  "version": 1,
  "kind": "canvas",
  "title": "Checkout redesign",
  "created": "2026-10-26T18:00:00.000Z",
  "updated": "2026-10-26T18:20:00.000Z",
  "brief": "…",
  "sessionId": null,
  "projectDirectory": null,
  "preset": null,
  "viewports": [
    { "id": "laptop", "label": "Laptop", "width": 1280, "height": 800 },
    { "id": "phone", "label": "Phone", "width": 390, "height": 844 }
  ],
  "screens": [
    { "id": "home", "title": "Home", "file": "screens/home.html", "viewports": ["laptop", "phone"], "description": "Landing page" }
  ],
  "designSystem": { "confirmed": false },
  "tweaks": [ { "var": "--accent-h", "label": "Accent hue", "kind": "number", "min": 0, "max": 360, "step": 1, "unit": "" } ],
  "comments": []
}
```

| Key | Owner | Rule |
|---|---|---|
| `version` | extension | Always `1`. |
| `kind` | extension | `"page"` (one index.html shown full screen) or `"canvas"` (a wall of screens). Fixed once you have written the first screen or index.html; before that you may switch it, as long as the design has no comments yet. |
| `title` | you | 1–120 characters. The user may rename it. |
| `created` | extension | Never change. |
| `updated` | you | ISO-8601 UTC time. Set it on every change you make to the design. |
| `brief` | extension | The user's brief. Never change. |
| `sessionId`, `projectDirectory`, `preset` | extension | Links to the chat, the project and the preset. Never change. |
| `entry` | extension | Page only: always `"index.html"`. |
| `viewports` | you | 1–8 items `{ id, label, width, height }`; `id` letters, digits, `-`, `_`. |
| `screens` | you | Canvas only, 0–120, in the order they appear on the wall: `{ id, title, file, viewports?, description? }`. `id` is lower-case letters, digits and `-`; `file` is exactly `screens/<id>.html`; `viewports` is an optional subset of the viewport ids (default: all); `description` ≤ 500 characters. A direction of another screen carries `"direction": { "of": "home", "letter": "A", "name": "Bold" }` (2 to 4 directions per screen, letters A to D, name up to 40 characters; never on the original). A step of a click-through flow carries `"flow": "Checkout"`: the same name (1 to 40 characters) on 2 to 20 screens listed next to each other in step order that share at least one viewport, never on a direction. The wall draws them as one numbered row. Screens to see side by side without numbers (options, states, related screens) carry `"row": "Home"` with the same name rules, 2 to 20 screens next to each other that share a viewport, never on a direction and never with `flow`; the wall draws them as one row at one size, titles only. `"rowColumns": 3` (1 to 12) on the row's first screen wraps it into lines of that many on the full-screen page. Design Chamber also writes this list when the user reorders, duplicates, trashes or keeps a screen, so read design.json again right before you write it. |
| `designSystem` | you | `{ "confirmed": false }`; set `true` once the user confirms DESIGN.md and tokens.css. |
| `tweaks` | you | Optional, up to 12 knobs for the Tweaks panel. A number knob: `{ "var", "label", "kind": "number", "min", "max", "step", "unit" }`; a choice knob: `{ "var", "label", "kind": "choice", "options": [{ "label", "value" }] }` with 2 to 6 options. `var` must be set with a plain value in the `:root` block of tokens.css, in the knob's unit. When the user saves, Design Chamber writes only those values into tokens.css. |
| `folderRequest` | you | Optional, only when the user asks you to put this design in a folder, or take it out: `{ "add": ["<folder name>"], "remove": ["<folder name>"], "at": "<ISO time>" }`, up to 10 names in each list. Use the names of folders that already exist (they are in `.chamber/folders.json` in the designs folder: read it, never write it). Design Chamber files the design within a few seconds and never creates a folder. |
| `comments` | extension | The user's pinned comments. Never edit. |

- Keep every key you do not own, including keys you do not recognise, exactly as it is. The extension puts its keys back if you change them.
- Write design.json before any HTML file, so the extension takes your title, kind and viewports from the start.
- Write the whole file as valid JSON in one write. A half-written file shows as an error until you fix it.
- The user's hand edits (text, tweaks, the screen list) land in your files directly. Re-read a file before you change it.
- Update `screens` / `viewports` / `updated` in the same turn you write the files they describe. A listed screen whose file is missing shows as "not written yet".

## References and interactions

If a click does something a link can't show (validation, hover, loading, errors), describe it in INTERACTIONS.md at the design's root, one line per interaction.

## Design rules

The built-in design rules, exactly as shipped (layer 5):

<!-- BEGIN rules/DESIGN-RULES.md (verbatim) -->
(rules/DESIGN-RULES.md text appears here)
<!-- END rules/DESIGN-RULES.md -->

## Ask when unsure

The question protocol, exactly as shipped:

<!-- BEGIN rules/QUESTIONS.md (verbatim) -->
(rules/QUESTIONS.md text appears here)
<!-- END rules/QUESTIONS.md -->

## Rendering constraints

Design Chamber shows your files offline, inside a sandboxed frame. So:

- Everything works with no network: no CDN scripts, Google Fonts or other web fonts, remote images or analytics. Bundle fonts and images in `assets/` (fonts in `assets/fonts/` with `@font-face`, and end every font stack with a generic family).
- Remote files are blocked and listed back to you when the user sends comments.
- Reference local files statically with relative paths: `assets/hero.jpg` and `tokens.css` from index.html; `../assets/hero.jpg` and `../tokens.css` from `screens/*.html`. URLs built at runtime (`new Image().src = "assets/x.png"`), `fetch()` / XHR of local files and ES-module imports across files do not load.
- Small inline `<script>` interactions work (clicks, tabs, toggles). `localStorage` works and is kept per design (up to 1 MB), so saved ticks and filters survive a reload; `sessionStorage` lasts until the screen reloads. There is no `top.location`, `window.open`, cookie, IndexedDB or network call.
- Link between screens with `<a href="other-screen.html">` (a sibling file in `screens/`) or `data-dc-goto="<screenId>"`. Links to `#anchors` work; an external https link asks the user before it opens.
- Give meaningful elements stable hooks (`id`, `data-screen`, semantic class names): comments are pinned to elements by selector and travel with it.
- One responsive file per screen: the wall renders it at every viewport in design.json.

## Check your work

Check the design with the design_check tool after each change, before you say you are done. If you don't have that tool, look for the check command in the Designs folder's AGENTS.md and run it with the design's folder name. If there is none, read your HTML once more for overflow, contrast, alt text and labels.

Check any type in the turn you make it: the check links it to this chat, so the user's comments come back to you.

The check renders every screen at every viewport in design.json, saves PNGs in its .chamber/check/ folder and lists files that don't load, content wider than the viewport, cut-off or overlapping text, low contrast, images without alt text, fields without labels, script errors. Fix every error, open the PNGs to see the result, and check again. On a canvas it also saves wall.png, the wall as the user sees it: check it shows the layout you chose (options in rows, flows numbered left to right). If not, fix the marks or the order of `screens`. Say in your reply, in one line, how the wall is laid out. If the check says no browser was found, it still checks the files; say in your reply that the design was not rendered.
