# WP-C5b: what the service gives the Layers and Code panels, Replace and Crop

The contract between the WP-C5b service half (built, PR 6a) and its UI half (`src/ui/wall/feature-layers.ts`,
`layers-panel.ts`, `code-panel.ts`, `media-drop.ts`, `crop-tool.ts`; built in PR 6a. Layout guides have no UI). Spec: `phase-4-library-and-canvas-technical.md`
AD-H2 to AD-H6. User-facing rules: `documentation/features/hand-styling.md`. No new route: everything is the existing
`POST /designs/:slug/edits` (new ops `css` and `media`, and op `style` with a rule `where`), `GET /designs/:slug/source`
(new `file` query) and `POST /uploads` with `PUT /uploads/:id/:index`. The fake service answers all of them with the
service's own pure halves, so the harness shows the real sentences.

## Reading

| Need | Call | Answer |
|---|---|---|
| A screen's source (Layers, the Code panel's own style, `base`) | `GET /designs/:slug/source?screen=<id>` (a page: no query) | `{ text, sha256, link }`; `sha256` is every edit's `base` |
| A design stylesheet (Code panel, a rule edit's `where.base`) | `GET /designs/:slug/source?file=css/site.css` | same shape; `sha256` is `where.base`. 400 "That isn't one of this design's own stylesheets." for `system/`, `tokens.css`, `assets/`, a path out, with `screen`; 404 "css/gone.css isn't in this design any more."; 413 over 8 MB |
| The Layers rows | `layersOf(scanHtml(text))` from `src/shared/layers.ts` | `{ rows: LayerRow[], message }`: `message` is the sentence to show instead of rows (over 5,000, or no plain `<body>`) |
| A rule's rules list | `listRules(text, 'css' or 'html')` from `src/shared/css-edit.ts` | the rules in order with `selector` (normalised), `index`, `context` (`@media ...`), `nested`; null when the file can't be read (show read only) |
| Which source rule the frame reported | `ruleIndexFor(text, kind, selectorText, props)` | the `index` for `where`, or null: show that rule read only |
| A rule's declarations as text | `readDeclarations(text.slice(rule.open + 1, rule.close), true)` | `{ prop, value }[]`, or null (read only) |

`LayerRow`: `{ index, depth, tag, id, text, selector, group, slot, media, children }`. `selector` goes in today's
`highlight` message. After a highlight the frame's own selection report (`elementTargetOf`) is the `target` of every
edit: never build a target from the source. Lock state comes from `layout.json` `locks.elements` (anchors, resolved
in the frame like pins); hide is view state only (a `preview-style { display: none }`).

Which file a rule comes from: the frame's `rules[].src` is the `data-dc-src` of its `<style>` (a stylesheet the
bundler inlined from a `<link>`), or the screen. Render now drops a `data-dc-src` the design wrote itself. A rule is
editable when its file is the screen file or passes `isDesignStylesheetRel` (from `css-edit.ts`) and `ruleIndexFor`
finds it; `stylesheetRefusal(file)` gives the sentence to show when it isn't.

## Writing

All answer `EditResponse` (`edit.id` for Undo, `edit.label` for the notice, `edit.files`, `version`, `stamps.file` =
the new hash of the file the page edits: the screen, or the stylesheet for a rule edit). Every refusal is an
`ApiErrorBody` whose `message` is the sentence to show; nothing was written.

**A shared rule (op `style`):** `{ op: 'style', screen, base, target, where: { file, base, selector, index }, set, remove }`.
`file` is the screen file itself (`screens/home.html`, then `where.base` must equal `base`) or a design stylesheet.
Label "Style rule updated in css/site.css" (or the screen's title).

**The Code panel (op `css`):** `{ op: 'css', screen, base, target, where: 'own' | { file, base, selector, index }, text }`.
`text` is the whole list, one declaration a line; it replaces the own style or the rule's declarations.
`text` over 20,000 characters is 413.

**Replace and Crop (op `media`):** upload the file first with `POST /uploads { total: <base64 length>, encoding: 'base64' }`
and `PUT /uploads/:id/:index { data }` chunks (today's chunker), then
`{ op: 'media', screen, base, target, upload: { uploadId, name } | null, crop?: { x, y, aspect } }`.
`x`, `y` are the focus point in percent (0 to 100), `aspect` width over height (0.05 to 20) or null to keep the shape.
An upload, a crop, or both. The element checks run before the upload is taken, so after those refusals the same
`uploadId` can be sent again; after any later refusal upload again. Labels "Picture replaced in Home", "Video replaced
in Home", "Video cover replaced in Home" (a picture on a video), "Picture cropped in Home".

| Refusal | Code | Sentence |
|---|---|---|
| file changed (any op) | 409 `stale` | This file changed while you were editing. Nothing was saved. |
| rule gone | 409 `stale` | This style rule isn't in the file any more, or it changed. Reload and try again. |
| a script-made part | 422 | This part is made or moved by a script, so it can't be edited here. Ask the agent. |
| `system/` file | 422 | Comes from the design system. Change it in Tweaks or the system. |
| `tokens.css` | 422 | Change tokens in Tweaks. |
| other file | 422 | This file can't be changed here. Only the design's own stylesheets can. |
| file can't be read | 422 | This stylesheet can't be read safely, so its rules can't be changed here. Ask the agent. |
| file imports a design file | 422 | This stylesheet brings in another one, so its rules can't be changed here. Ask the agent. |
| nested rule | 422 | This style rule has other rules inside it, so it can only be changed by the agent. |
| rule body unreadable | 422 | This style rule can't be read safely, so it can't be changed here. Ask the agent. |
| typed text (op `css`) | 422 | Line 3: a value can't contain "}". (and the other `parseDeclarations` sentences) |
| a value (op `style`) | 422 | The value for color can't load files from the internet. Nothing was saved. (`valueRefusalMessage`) |
| no change | 422 | That is already the value. Nothing was saved. / The picture is already cropped that way. Nothing was saved. |
| not a picture or video | 422 | Replace works on pictures and video. |
| `<img>` in `<picture>` | 422 | This picture has other versions the agent wrote, so it can't be replaced here. Ask the agent. |
| video into `<img>` | 422 | A video can't take a picture's place. Ask the agent to add a video here. |
| type | 422 | hero.heic isn't a picture Design Chamber can use (png, jpg, webp, gif, svg, mp4, webm). |
| picture bytes / pixels | 422 | hero.png is too large. Pictures can be up to 10 MB. / ... up to 64 megapixels and 16,384 pixels on a side. (A GIF: its largest frame counts, not only its screen.) |
| GIF frames | 422 | loop.gif has too many frames. A moving picture can have up to 2,000. |
| video bytes | 422 | clip.mp4 is too large. Videos can be up to 32 MB. |
| past the version cap (Replace) | 413 | This design would pass 100 MB, which is the most it can keep versions of. Remove a picture you no longer use, or pick a smaller one. (Past 1,000 files: "This design would pass 1,000 files, ... Remove a picture you no longer use, then try again.") |
| past the version cap (any other edit, Crop included) | 413 | This change would take the design past 100 MB, which is the most it can keep versions of. Ask the agent to remove files you no longer use, then try again. |
| design total (only once the agent's own files pass 100 MB; 200 MB again with KI-205) | 413 | This design already holds 200 MB of pictures and video. Remove some before adding more. |
| a name that still can't be saved (not expected) | 400 | That file's name can't be used in this design. Rename the file and try again. |
| 99 names taken | 409 | Too many files in assets share that name. Rename the file and try again. |
| upload gone | 404 | The file didn't finish uploading. Try again. |

## Limits the UI should know

- Uploads today are the in-memory base64 store: 28,000,000 base64 characters, about 21 MB. A video between 21 MB and
  32 MB is refused by `POST /uploads` until PR 4's disk staging (`purpose: 'media'`) is merged; then only the
  upload call changes.
- A design can hold 100 MB in all (the most it can keep versions of, `SNAPSHOT_BYTES_MAX`), not the 200 MB of
  media the spec allows: a Replace past it is refused (413 above) with the upload spent, so the user picks a smaller
  file. 200 MB returns with PR 6b's linked media (KI-205).
- Undo of a Replace puts the tag back and leaves the new file in `assets/`.
- Layer row text is the agent's: `LayerRow.text`, `id` and `slot` can hold bidi controls (U+202E and the like) and
  NUL. Pass each through `stripDisplayControls` from `src/shared/display-text.ts` (it exists; the UI models already
  use it, e.g. `properties-model.ts`) before it is shown or searched, in `src/ui/model/layers-model.ts` (`rowName`,
  the filter and the label), so a row can't show reversed or hidden words.
- The fake keeps a replaced file as a `data:` URL text in its files and drops it on Undo.
