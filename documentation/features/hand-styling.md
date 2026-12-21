# Hand styling: changing an element's look and place by hand

**What it does:** Lets the user change how one element looks (colour, size, spacing and the rest) and move, group, ungroup or delete elements on a page or a canvas screen without asking the agent. It is a hand edit like editing text, so every rule in [Edit on the canvas](edit-on-canvas.md) holds: a version first, refused when the file changed, Undo, one line in the hand-edit record.

Status: the service side is built (Phase 4 WP-C5a): the `style` and `element` edits, the value checks, the frame's report on the selected element and its live preview. The Properties panel that uses them (WP-C5a-UI) is not built yet, so these edits are reachable only through the service route for now. Changing a shared style rule in a stylesheet comes later (WP-C5b); until then the service refuses it with "A shared style rule can't be changed here yet. Change this element only, or ask the agent."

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

## Not yet
- 🔵 The frame names a rule's file from the `data-dc-src` attribute on its `<style>`. A design can write that attribute on its own `<style>` too (for example `data-dc-src="system/x.css"`), and the panel would then show that file as the rule's source. It is display only today: no write uses it. When shared rules become editable (WP-C5b), render mode must remove any `data-dc-src` the design wrote before adding its own, and the service must resolve the named file with `resolveInside`.

## Where it lives
- `src/shared/css-safe.ts`: the value and property checks, the declarations reader.
- `src/shared/element-target.ts`: finding the element in the file, what may be edited.
- `src/shared/style-edit.ts`: the own-style plan and its re-check, the sentences, the preview and report helpers.
- `src/service/edits/ops-style.ts`, `ops-element.ts`: the two edits.
- `src/guest/bridge/inspect.ts`, `edit-probe.ts` (`elementTargetOf`): the frame's report and preview.
- `src/service/bundle.ts`: `data-dc-src` on rendered stylesheets.
- `src/guest/fakes/style.ts`: the fake `style` edit for the visual harness.
- Spec: `documentation/specs/phase-4-library-and-canvas-technical.md` AD-H1 to AD-H5, §J.
