# Hand styling: changing an element's look and place by hand

**What it does:** Lets the user change how one element looks (colour, size, spacing and the rest) and move, group, ungroup or delete elements on a page or a canvas screen without asking the agent. It is a hand edit like editing text, so every rule in [Edit on the canvas](edit-on-canvas.md) holds: a version first, refused when the file changed, Undo, one line in the hand-edit record.

Status: built (Phase 4 WP-C5a and WP-C5a-UI): the `style` and `element` edits, the value checks, the frame's report on the selected element and its live preview, and the Properties panel that uses them on the full-screen page and the rail. A phone views only (no Properties there). Changing a shared style rule in a stylesheet comes later (WP-C5b); until then the service refuses it with "A shared style rule can't be changed here yet. Change this element only, or ask the agent."

## How the element is found (the source decides)
The design frame names the selected element the way the file can be searched: the path of tags from `<body>` (each the nth child of its tag), and at each step how many children of that tag and how many children in all the parent has; then the element's id, its class attribute, and the first 80 characters of its text, read the way the browser reads them (a script's or style's text as written, a text box's text with any tags in it read as words, line breaks in a class or id as plain line feeds). The service reads the file and looks for that element. Every count on the path must match the file's, and every element on the path must have its own closing tag (a picture, a line break or another element that never has one may end the path). Rows written straight in a table count as one `<tbody>`, because the browser adds one around them.

If the file does not hold exactly that element, nothing is written and the user reads "This part is made or moved by a script, so it can't be edited here. Ask the agent." The service never guesses a nearby element. That covers a script that added, moved or changed the element or one before it, and markup the browser rebuilds differently from how it is written: a block inside a `<p>`, a link inside a link, a `<div>` written inside a table, `</br>`, `<!-->`, page content written in `<head>`. Without the counts, those could land the edit on an identical element elsewhere on the page.

One side effect: an element a script adds to any parent on the path (a toast or a dialog added to `<body>`, an icon a library swaps in) changes that parent's count, so the parts under it are refused too until the agent changes them. Refusing is the safe side.

Never edited: `html`, `head`, `body`, scripts, styles, templates, `noscript`, anything in the head, and anything inside an SVG or a MathML block (the `svg` element itself may be styled). These say "This part can't be styled here. Ask the agent."

## Changing an element's own style
Only the element's `style` attribute changes. Declarations already there stay as they were written, a property the user sets replaces every copy of it and goes last, and removing the last declaration removes the attribute. Quotes, `&`, `<` and `>` in a value are written as entities. After the change the service reads the file again and checks the element has exactly the new style and nothing else moved; if not, nothing is written: "Design Chamber couldn't write this style exactly. Nothing was saved."

An existing style the service can't read with certainty (a comment, a backslash escape, an unknown entity, two `style` attributes) is left alone: "This element's own style can't be read safely, so it can't be changed here. Ask the agent." A value the element already has: "That is already the value. Nothing was saved." A style longer than 20,000 characters after the change: "This element's style is too long to change here. Ask the agent."

The notice reads "Style updated in <screen or page title>". The hand-edit record notes the element, the properties, and their values before and after (a property that had no value reads "not set").

## What a value may hold
A value is checked before anything is read, and refused with "The value for <property> <problem>. Nothing was saved." The check allows what people write and refuses anything that could end the declaration, the rule, the `<style>` element or the attribute, load something from the internet, or run script:

- No `{`, `}`, `<`, `>`, backslash, `@`, `!`, `` ` ``, `$`, `^`, `|`, `~`, `&` or `?`; no `;` or `=` outside a quoted string. A backslash is refused outright, so no escape can spell a refused character.
- Quotes and brackets must close; no comments; no line breaks, control or invisible characters; nothing at either end but the value; 2,000 characters at most; functions nested 8 deep at most.
- Only known functions: colours, maths, `var()`, gradients, transforms, filters, easing, grid and shapes. `attr()`, `image-set()`, `element()`, `env()`, `expression()` and the rest are refused, as are the words `expression`, `javascript`, `vbscript`, `livescript`, `behavior` and `-moz-binding` anywhere.
- `url()` may hold a png, jpeg, webp or gif written inline (base64), or a plain relative path that stays inside the design, read from the file it goes into (`screens/` for a canvas screen). No web address, no `file:`, `blob:` or other scheme, no absolute path, no `%` escapes, no query or fragment.
- Property names are lower case (custom properties `--name` keep theirs); `behavior` and the binding properties are refused.

## Moving, grouping, ungrouping and deleting
- **Move** puts an element just before or after a sibling in the same parent, taking its line's indentation with it. Different parents: "These parts aren't side by side in the same place, so they can't be changed together."
- **Group** wraps side-by-side siblings in `<div data-dc-group="">`. Not inside a list, a table, a paragraph or other places a `div` would break the page: "These parts can't be grouped here. Ask the agent."
- **Ungroup** removes only a group Design Chamber made (a `div` whose only attribute is `data-dc-group`): "Only a group made in Design Chamber can be ungrouped here."
- **Delete** removes the element and its line's indentation. A picture's file in `assets/` stays.

Each is one or two small changes to the same file, checked by reading the file again; one version, one Undo and one hand-edit line. If a second change fails, the first is put back.

## What is never written
Only the page's `index.html` or the screen's own `screens/<id>.html`. Never a file under `system/` (the design system copy; it says "Comes from the design system. Change it in Tweaks or the system."), never `assets/`, never another stylesheet.

## The frame's report and the live preview
The Properties panel asks the frame about the selected element. The frame answers with the element's path, its computed values for the properties the panel shows, the style rules that apply (with the stylesheet each came from, from `data-dc-src` on the `<style>` Design Chamber made from a `<link>`; exports never carry it), its own style, its parent's layout and, for a picture or video, its size. A report over 64 KiB is dropped by the page; the frame drops its last rules first so an honest one fits. The report only fills the panel: nothing in it is ever written, and the service finds the element in the file itself.

While the user tries values, the frame shows them on the element's inline style only. A new selection or Esc puts back the element's whole `style` attribute exactly as it was (or removes it if there was none), so a shorthand like `margin` previewed over the design's own `margin-top` never loses it. The page checks each value before it sends it and the frame checks again, so a preview never loads from the internet. A preview never writes a file.

## The Properties panel
Click a part of a design, then **Properties** in the selection toolbar (after **Edit text**). Ctrl/⌘+\\ opens the panel for the last part clicked, or closes it. On the full-screen page it is the side dock, where Comments and Versions open; on the rail it is a sheet (a bottom sheet with the wall live above it when the rail is tall enough). A phone has no Properties.

**What it shows.** The part's name ("p \"We roast on Mondays\"") and where it is ("On Home"), then the values in groups: **Text**, **Fill and border**, **Spacing**, **Layout**, **Size and position**, **Effects** (opacity, rotation, scale with **Flip horizontally** and **Flip vertically**, shadow, filter) and **Picture** (fit and focus point, for a picture or video only). Direction and wrap show only on a flex container, columns only on a grid, the offsets only when the part is positioned. A field shows the part's own style as written in the file when it sets that property (a small dot beside the label says "Set on this part"), else the value the browser computed. **Arrange** moves the part up or down among its siblings, groups it, ungroups a group Design Chamber made, or deletes it (Delete sits apart, at the end). **Styles that apply** lists the rules from the frame's report as text, with the file each came from; it is read only, and says so when a rule is shared or comes from the design system.

**Trying values.** Typing shows the value on the part straight away (a preview, never a file). A value the service would refuse says why under its field ("This value can't load files from the internet.") and is never previewed; the others still are. So does a value the browser itself would drop for that property ("This value doesn't work for size." for `banana`). Up and Down step a number with its unit kept (Shift steps 10, Alt steps 0.1; em, rem and plain numbers step by tenths; a bare 0 becomes px, a rotation's becomes deg, a line height's stays a plain number). Invisible characters in a value the file holds show as ⬚ with "This value has invisible characters, shown as ⬚. Delete them to change it."; a value with a ⬚ left in it is never written. The selection ring hides while a preview may have changed the part's size, and comes back when the preview goes.

**Colours.** The swatch beside a colour field is drawn from the value: a checkerboard shows through a clear or see-through colour, and a value the panel can't draw (a `var()`) shows a line through and turns the picker off. Names and `hsl()` work with the picker too (converted only to show the swatch; the field keeps what you typed until you pick). Picking keeps a see-through colour's transparency and says "Transparency is kept when you pick a colour."; picking on a fully clear fill gives the colour picked. Emptying a field the part sets itself removes that property when you apply. Changing a value back to what it was drops the change.

**Applying.** Nothing is written until **Apply**, Enter in a field, focus leaving the panel, or a click on another part (the values that pass the checks are written for the first part, once, and then the panel shows the new one; values a check refuses are put back). Then every change goes in one `style` edit on the part's own style: one version, one Undo on the "Style updated in Home" notice (it stays 30 seconds) or Ctrl/⌘+Z, and the keyboard goes back to the wall. Esc (or **Put back**) puts every value back and keeps the panel open; Esc with nothing typed closes it. Apply is off until a value changes, and says what is missing ("Change a value to apply it.", "Fix the value marked above first."). Enter on a refused value keeps the keyboard on that field and writes nothing.

**Refusals.** The panel reads the file itself and looks for the part the same way the service does, so a part a script made says "This part is made or moved by a script, so it can't be edited here. Ask the agent." before anything is typed. Its fields go off and **Ask the agent** puts a request in the ask bar with the part attached, naming it in words and listing any values typed (never markup). The same goes for a part that can't be styled, an own style that can't be read safely, and a file that is a link or too large. A file that changed meanwhile keeps the typed values and offers **Reload and try again**, which reads the file again and applies the values once more. A service failure says "Your values are still here."; no answer at all says "Couldn't save your change. Check that Design Chamber is running and try again. Your values are still here." If the part's frame loads again while a write is on its way, the panel reads the part again once the write settles, so later previews still land on it. An old version on show turns everything off with "You're viewing an old version." While the agent is working on the design the foot says it may write over the change.

**Contrast.** Under the text colour, the contrast with the part's own fill in words: "Good contrast (7.2 to 1)" or "Poor contrast (2.1 to 1). Aim for 4.5 or more." (3 or more for large text: 24 px, or 19 px and bold). The ratio is rounded down, so 4.49 never reads as 4.5. When the part has no opaque fill of its own the panel says "Contrast can't be measured here: the fill behind this text comes from another part."; over a background image, "Contrast can't be measured over a background image." It uses the shared WCAG helpers in `src/shared/color.ts`.

**Tokens.** When the design is linked to a design system, the colour, type (font, size, weight, line height, letter spacing), spacing (padding, margin, gap), corner radius and shadow fields get a token button beside them. It opens the system's tokens of that kind, by name, with a swatch for colours (the design's own overrides of the system win). Choosing one writes `var(--name)`, never the raw value. A raw value the part sets itself (or you typed) that equals a token's value says "Same as --brand. Use the token?" with **Use the token**. A token whose value is a formula is not listed.

**Copy and paste the look.** **Copy look** (Ctrl+Alt+C, ⌘+Option+C on a Mac) keeps the part's visual properties: colour, fill, background image, border, corner radius, shadow, opacity, filter and the font (family, size, weight, style, line height, letter spacing, case, line). Never text, layout, place, size or links. It is kept while the page is open, not on the system clipboard. **Paste look** (Ctrl+Alt+V) on another part types what differs and applies it as one style edit with Undo. Nothing copied yet, or nothing different, says so in the foot; a part that can't be styled says why.

**Keys on a selected part** (Edit mode, never while typing in a field; the panel opens on the part if it is closed):
- **Shift+H**, **Shift+V**: flip horizontally or vertically, one edit. They win over H for the pan tool while a part is selected. The flip writes `scale`, so a `transform` or rotation the part has is kept.
- **Alt+arrows**: inside a flex or grid container the part swaps places with its neighbour (one `element` edit, as Move up and Move down). A part placed absolutely (or fixed) moves 1 px a press by its own `left` and `top`, previewed live; the presses are written as one edit when Alt is let go or after a 0.4 second pause, and Esc puts it back first. A part in the normal flow says "This part sits in the normal flow, so it moves with the parts around it. Use Move up or Move down to change its place."
- **Alt+Shift+arrows**: resize 1 px a press (right and down grow), written the same way.

**Resize handles.** While the panel shows a part it can style, handles sit on the part (host DOM, over the frame): all eight on a part placed absolutely, the right, bottom and corner ones on a part in the flow. Dragging previews the size and writes `width` and `height` in px (and `left` or `top` when dragged from the left or top) as one edit on release; Shift keeps the ratio; sizes stay within 1 to 10,000 px; Esc during a drag puts it back. A finger gets a 44 px target. A part that flows with its text says "This part flows with its text, so it can't be resized. Set Display to inline-block first."; a part a script made says so, as everywhere. After a write that is not a move or resize (a font, a paste, a flip) the part's box may have changed, so the handles wait until the part is clicked again.

Flow: change a colour (3 steps: click the part, Properties, type the value and Enter). Use a token (4: click the part, Properties, the token button, the token). Copy a look to another part (4: click the first, Ctrl+Alt+C, click the second, Ctrl+Alt+V). Undo it (1: Undo on the notice or Ctrl/⌘+Z).

## Not yet
- Contrast against a fill behind the part (a parent's background): the frame's report gives only the part's own fill. Needs a `backdrop` list in the inspect report (backend).
- The design's own `tokens.css` variables when no system is linked: no route lists them yet (backend). Today only a linked system's tokens are offered.
- Handles that follow a part whose box changed after a style write: the inspect report has no box, so the handles wait for a click. Needs a `rect` in the inspect report (backend).
- Moves by 10 px from the keyboard: Shift with Alt+arrows resizes, so keyboard moves are 1 px a press.
- After an Alt+arrow swap the panel waits for the next click on the part (its place in the file changed).
- Drag on the page with a drop line to reorder (Alt+arrows and Move up or Move down do it today).
- 🔵 The frame names a rule's file from the `data-dc-src` attribute on its `<style>`. A design can write that attribute on its own `<style>` too (for example `data-dc-src="system/x.css"`), and the panel would then show that file as the rule's source. It is display only today: no write uses it. When shared rules become editable (WP-C5b), render mode must remove any `data-dc-src` the design wrote before adding its own, and the service must resolve the named file with `resolveInside`.

## Where it lives
- `src/shared/css-safe.ts`: the value and property checks, the declarations reader.
- `src/shared/element-target.ts`: finding the element in the file, what may be edited.
- `src/shared/style-edit.ts`: the own-style plan and its re-check, the sentences, the preview and report helpers.
- `src/service/edits/ops-style.ts`, `ops-element.ts`: the two edits.
- `src/guest/bridge/inspect.ts`, `edit-probe.ts` (`elementTargetOf`): the frame's report and preview.
- `src/service/bundle.ts`: `data-dc-src` on rendered stylesheets.
- `src/ui/model/properties-model.ts`: the panel's rules (fields, checks before a preview, the request, steps, sentences), tested in `test/ui/properties-model.test.ts`.
- `src/ui/model/properties-look-model.ts`: contrast in words, tokens, copy and paste the look, the part keys, moves and resizes, tested in `test/ui/properties-look-model.test.ts`.
- `src/ui/wall/feature-properties.ts`, `properties-panel.ts`, `inspect-layer.ts`, `resize-handles.ts`: the panel, its wiring, the frame's report and preview on the wall, and the resize handles. Styles in `src/ui/styles/hand-styling.css`.
- `src/guest/fakes/style.ts`: the fake `style` edit for the visual harness. Screens: `test/ui/visual/scenarios/hand-styling.mjs`.
- Spec: `documentation/specs/phase-4-library-and-canvas-technical.md` AD-H1 to AD-H5, §J.
