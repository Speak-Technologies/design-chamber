<!-- design-chamber:guide v1 sha256:3176f62999a0a1d7b6073ca39ffc36db0eed2ca7cc576fb7100a14ab9f1c7db9 -->
# Designs folder (Design Chamber)

This folder, `C:\Users\you\Documents\Designs`, is the user's designs folder for Design Chamber, the design viewer inside OpenChamber. The user sets it in Design Chamber settings (the default is `~/Documents/Designs`). Designs saved anywhere else do not show up.

## One folder per design

- Every design is its own folder: `C:\Users\you\Documents\Designs\<slug>\`. Never save a design as a loose file in this folder.
- The slug uses lower-case letters, digits and hyphens, starts with a letter or digit, and is at most 63 characters (for example `pricing-page`).
- Pick a new slug for a new design. Never reuse or edit another design's folder unless the user asks you to.

## Page or canvas

- A **page** is one `index.html`, shown full screen like a browser tab.
- A **canvas** is a wall of screens, each one shown at several device sizes side by side, like Claude Design. Each screen is `screens/<id>.html`.
- Make a canvas when the user says canvas, or when the work has several screens or steps.

## Types

Before you write a file, pick what to make, and say it in one line with the reason:

- Page: one HTML page shown full screen. A landing page, one email, a poster, a one-page report.
- Canvas: screens side by side, each at one or more sizes. App flows, a site with several pages, carousels, ad sets, decks, storyboards, options to compare.
- Design system: the look a team reuses: tokens, type, components, brand. Use /design-system or the design-system-builder skill.
- Whiteboard: a free board of stickies, shapes, arrows, mind maps, pictures and sections that the user moves by hand. Mind maps, brainstorms, retros, journeys, architecture, roadmaps.
- Data page: the user's real numbers from their files, as headline numbers, charts and tables that trace back to their rows.
- PDF, pictures, slides, Present, Hand off and references are ways out of a type, not types.

The design-chamber skill's reference/choose.md has worked examples.

## Write order

1. Create the design folder.
2. Write `design.json` first.
3. Then the HTML: `index.html` for a page, one `screens/<id>.html` per screen for a canvas.
4. Then `tokens.css`, `DESIGN.md` and anything in `assets/`.

design.json for a page:

```json
{
  "version": 1,
  "kind": "page",
  "title": "Pricing",
  "updated": "2026-11-01T10:00:00Z",
  "viewports": [{ "id": "laptop", "label": "Laptop", "width": 1280, "height": 800 }]
}
```

design.json for a canvas:

```json
{
  "version": 1,
  "kind": "canvas",
  "title": "Signup flow",
  "updated": "2026-11-01T10:00:00Z",
  "viewports": [
    { "id": "laptop", "label": "Laptop", "width": 1280, "height": 800 },
    { "id": "phone", "label": "Phone", "width": 390, "height": 844 }
  ],
  "screens": [
    { "id": "welcome", "title": "Welcome", "file": "screens/welcome.html" },
    { "id": "details", "title": "Your details", "file": "screens/details.html" }
  ]
}
```

Set `updated` to the current time whenever you change the design. When design.json already exists, change only `title`, `updated`, `viewports`, `screens`, `designSystem`, `tweaks` and `folderRequest`, and keep every other key as it is.

## Works offline

- No CDNs, no Google Fonts or other web fonts, no remote images or scripts. The viewer blocks anything from the internet.
- Put fonts in `assets/fonts/` and load them with `@font-face`. End every font stack with a generic family such as `sans-serif`.

## Relative paths only

- From `index.html`: `assets/photo.png`, `tokens.css`.
- From `screens/`: `../assets/photo.png`, `../tokens.css`.
- No absolute paths, no `file://`, no drive letters.

## Check your work

Before you say a design is done, check it with the `design_check` tool and fix every error it lists.
If you don't have that tool, read your HTML once more for overflow, contrast, alt text and labels.
Check any type in the turn you make it: the check links it to this chat, so the user's comments come back to you.

## Leave these alone

Never touch `.versions/`, `.chamber/`, `.thumb.png` or `.trash/`. Design Chamber keeps versions, comments and thumbnails there.
Leave `_systems/` alone too, unless you were asked to work on a system.

## Design systems

- A new design for a project follows the project: its own design system if Design Chamber has one, else its design files, components and screens. Read them before you draw.
- Design systems live in `_systems/<id>/` in the designs folder. Write there only when the user or Design Chamber asks you to make or change a system; never set its status.
- When the user points at a design system a project already has (a page, docs, components), read those first and build from what is there. Design Chamber reads the CSS and token files it can parse; you write the overview, notes and components.
- A design's copy of its system is its `system/` folder: read it, never change it.
- To build a design system with the user, use /design-system or the design-system-builder skill.
- A design task never writes a project's repo; a system's repo changes only from its own chat, after the user approves a diff.

## Folders

- The user groups designs into folders in the library. Folders are tags: a design can sit in several, and grouping never moves a design's folder on disk.
- Projects group designs by the project they were made for. Filing a design under another project only groups it; its design rules still come from its own project.
- When the user asks you to put a design in a folder, add it to an existing folder by name: in its design.json set `"folderRequest": { "add": ["Q4 launch"], "at": "<the current time>" }`, or use `"remove"` to take it out.
- The folder names are in `C:\Users\you\Documents\Designs\.chamber\folders.json`. Read it, never write it. If the folder doesn't exist, say so and name the closest ones; never invent a folder.
- Never create, rename or delete folders, and never move files to organise them. The user does that in the library.

## The library

The user browses everything here in the library. Point the user there when they ask where a design is.

To see the library, the user's pins and what they have open, use the `design_list` and `design_read` tools. To see one part of a design up close, use `design_look`.
If you don't have them, read the comments in a design's design.json and its `.chamber/check.json` yourself; never change either.

## Design rules

When the user's message starts with `/design` or `/page`, follow the instructions attached to it and the design's `.chamber/RULES.md`. Without them, follow this file and these short rules:

- The user's words come first, then the project's own design rules (DESIGN.md, tokens, theme files), then these.
- No default purple-to-blue gradients, no stock centred hero with three equal cards, no box around every section.
- Pick a typeface on purpose, at most two families. Not Inter, Roboto or Arial by default.
- One spacing scale, one radius scale and one type scale, kept in `tokens.css`. No one-off values.
- Real copy from the brief: no lorem ipsum, no made-up stats, logos or testimonials.
- No emoji as icons. Use inline SVG.
- Contrast at least WCAG AA, a visible focus ring, a label on every input.
- One responsive file per screen, never a copy per device.
- Show loading, empty and error states wherever data appears.
- Before you say you are done, run the check below and fix every error.

When the user wants the full rules for a fresh design, suggest starting with `/design <brief>` for a canvas or `/page <brief>` for a page.

## About this file

Design Chamber wrote this file and keeps it up to date. If you edit it, Design Chamber stops updating it.
