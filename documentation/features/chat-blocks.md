# Chat blocks (a design card and a direction pick in the agent's reply)

When the agent finishes a design, or wants the user to choose between a few, it can put a small
Design Chamber block straight into its reply. There are four (DesignCard, DirectionPick, SystemAsk and
DataCard; the manifest's limit is four). They are drawn by Design Chamber's own
frame inside the chat, look like the rest of OpenChamber in light and dark, and never load the
design's HTML there: the preview is the same picture the rail shows.

Spec: `documentation/specs/phase-1-5-sdk-2-7.md` §U7, §U8 (also `docs/SPEC.md` §13.4). Code:
`src/ui/blocks/` (frame), `src/ui/model/block-args.ts` and `block-view-model.ts` (rules, tested).

## DesignCard

The agent writes `DesignCard` with one argument, `slug`: the folder name of what it made. That is a canvas or a page,
or any other item: a whiteboard, a data page or a design system (by its id).

| What shows | When |
|---|---|
| Preview, title, Canvas or Page, the screens (`Screens: Home, Pricing, Checkout`, at most six, then `+N more`) or the viewports of a page (`Viewports: Laptop, Phone`), the Checks badge, **Open** and **Comment** | the design is there |
| Preview, name, Whiteboard or Data, what it holds ("2 board pages, 31 items", "3 sources, 8 parts", "Nothing on it yet", or what is wrong with its file), the Checks badge, **Open** and **Present** | a whiteboard or a data page |
| The palette mark, name, "Ready · revision 3 · 12 components" and **Open**, which goes to the system's page | a design system |
| The unknown mark, name and "Made with a newer Design Chamber. Update to open it." (no buttons) | an item this version can't open |
| Grey bars where the words and buttons will be, a small spinner in the preview | while it loads |
| A spinner in the preview, asked again after 2, 5 and 10 seconds, then "Preview not ready yet" | the picture is still being made |
| The kind's icon and "No preview without Chrome" | no Chrome, Edge or Chromium on this computer |
| "This design is no longer in your Designs folder." (no buttons) | the folder is gone, or was renamed |
| "This card doesn't point to a design." | the agent wrote something that is not a design folder name |
| "Design Chamber isn't responding." with **Try again** ("Design Chamber is paused." when the extension is turned off) | the local service did not answer |
| "This card couldn't load.", the service's own sentence, and **Try again** | the service answered with a problem, such as a Designs folder it can't read |

The design route refuses an item that is not a canvas or page (409). The card then reads the item from the library list
(`GET /designs`), so this refusal is never taken for a service that is down.

The Checks badge is the viewer's own: the same words, colour and description ("3 issues",
"No issues", "Checking"), so a design reads the same in the chat, the rail and the viewer. If the
checks cannot be read the badge is left out rather than guessed.

**Open** opens the rail panel on the design. **Comment** does the same with the viewer already in
Edit mode and Comment pressed. **Present** opens it with [Present](present-and-slides.md) running (a page
design presents as one stage). Where the rail cannot open (a chat with no project), a toast says
"Open Design Chamber from the rail to see it." If the design was deleted in the meantime, the card
turns into the "no longer in your Designs folder" sentence.

## DataCard

The agent writes `DataCard` with two arguments, by position: `slug` (the data page's folder name) and `part` (a part
id on that page, the `id` in its `data.json`). It shows one headline number or chart from a data page in the reply,
live: `root = Stack([DataCard("store-performance", "revenue")])`. The block only reads; **Open** is the one thing it
does, and only when pressed.

| What shows | When |
|---|---|
| The part's picture (the service's own drawing of it, the same one embeds in designs use, in light or dark to match the theme), "As of 19 Dec 2026, 09:40" (the data page's own wording) and **Open** | the part is there |
| The same, with "These numbers may be out of date." under it | the part's data is stale |
| The picture, "As of" and the sentence the part carries ("Couldn't load tickets.csv: the file was being written."), with the last picture that had good numbers kept when there is one | the source failed |
| "This part has nothing to show yet.", "There are no rows to show.", "This part is too big to show here. Open the data page to see it." under the picture | the part is empty, has no rows, or holds too much |
| The service's sentence ("A text part has no picture.") and **Open** | a text part, which has no picture |
| "This part isn't there any more." (no buttons) | the part was taken off the page, or never was |
| "This data page isn't here any more." (no buttons) | the folder is gone, renamed or in the trash |
| The service's own sentence (no buttons) | the folder is another type or made by a newer build |
| "Design Chamber isn't responding." with **Try again** (the phone's and the paused wording as for DesignCard) | the local service did not answer |
| "This card doesn't point to a part of a data page." (no buttons, nothing asked of the service) | `slug` or `part` is not a name the data routes accept: a folder name of lower-case letters, digits and hyphens (63 at most), a part id starting with a letter (48 at most) |
| A busy card the shape of the final one | while it loads |

- **The picture** is asked for at the room the card has (240 to 520 px wide in steps of 40, never more than 200 px
  tall, so it never outgrows a phone on its side) and shown as an image, never as markup. Its text alternative is the
  part's title and what the picture says about it (a chart's summary, a number's value), read from the picture itself.
- **Live.** The card follows the change feed like the rest of the extension: when this data page's data, files or
  folder change, it reads again after a short wait (one read for a burst of changes), keeps the old picture until the
  new one is ready, and if the read fails says "Couldn't update just now. This is the last picture." A switch between
  light and dark, or a change of width, draws a new picture the same way. Nothing asks on a timer, and other pages'
  changes ask for nothing.
- **Open** opens the data page in the rail (the same open request as a design, intent `view`). It opens the page, not
  the part (see KI-430). Where the rail cannot open, the same toast as DesignCard says where to go. If the page went
  in the meantime, the card turns into the "data page isn't here" sentence. If only the part went, Open still opens the
  page and the card turns into the "part isn't there" sentence the next time it reads.
- **Reads.** Per read, `GET /data/:slug/parts/:part/picture` and `POST /data/:slug/query` for the one part, side by
  side (the second tells whether the numbers are stale and carries a failure's sentence; see KI-431). When the picture
  says not found, `GET /data/:slug` tells the page from the part. No route was added.

Code: `src/ui/blocks/data-card.ts` (the card), `data-card-data.ts` (the reads), `src/ui/model/block-data-card-model.ts`
(every sentence and rule, tested in `test/ui/data-card-*.test.ts`), the scenario `test/ui/visual/scenarios/data-card.mjs`.

## On a phone

Blocks show in the phone's chat as they do on the desktop, with controls at least 44 px tall.

- **Open** and **Comment** open Design Chamber's tab in the workspace drawer. Where that fails, the toast says
  "Design Chamber can't open here yet. Open it from the More menu in your chats list." (never "the rail").
- If a build of the extension did not open its panel on phones, the card would have no **Comment**, and **Open**
  would say "Open Design Chamber from the More menu in your chats list."
- A card or a SystemAsk that can't reach the service says "Design Chamber isn't responding on your computer. Try
  again in a moment.": the service runs on the computer, not the phone.
- DirectionPick reads the same; a pick answers the chat as usual.

## DirectionPick

The agent writes `DirectionPick` with `question`, `options` and `slugs`. `options` and `slugs` are
lists split by `|`, in the same order: each option is its own design folder (pricing-a, pricing-b).
2 to 4 options; anything else, or lists of different lengths, shows "This question has no options
to pick from." with no buttons. An empty question reads "Which direction?".

The tiles sit side by side, each with its preview, its letter (A to D) and its label. Under 360 px
they wrap to two a row, and four options go two a row under 480 px so the previews stay big enough
to judge.

- **A click is the answer.** It hands the agent `B: Editorial (pricing-b)` and starts its next turn.
  The tile is marked (a check, the selection colour), the others fade, and the caption says
  "You picked B." One answer per block: a second click does nothing.
- **A note answers too.** OpenChamber adds its own note field under the block. A note on its own
  leaves no tile marked and the caption says "You answered with a note."
- **After a reload** the answer comes back from OpenChamber and the same tile is marked. Only the
  `B: ` at the start is compared, so a label that was shortened still marks its tile.
- A tile whose design is gone says "Not found" and can still be picked (the user may still mean it).
- If OpenChamber refuses the answer, a toast says "Couldn't send your choice. Type it in the chat
  instead." and the tiles can be clicked again.
- Keyboard: Tab reaches the group (named by the question), the arrow keys, Home and End move
  between tiles, Enter or Space picks. An answered question stays readable and reachable.

## Rules it enforces

- **The arguments are not trusted.** A model writes them, and a web page the agent read could steer
  that model. Slugs must be design folder names (lowercase letters, digits and dashes, no `..`,
  slashes or drive letters); labels and the question are plain text, clipped (labels 80
  characters, the question 200, titles 80, screen names 40). Nothing is drawn or read before that.
- **Only reads until a click.** On screen a card reads the design, its checks and its picture;
  a pick reads each option's picture. Opening the rail and answering the agent happen only from
  the user's click, and OpenChamber itself refuses an answer that did not come from one.
- **No design HTML in the chat.** Previews are the service's PNGs, accepted only as base64 text
  of a bounded size and shown as an image.
- **As tall as it needs.** The frame tells OpenChamber its height (up to 960 px), so nothing
  scrolls inside a block.

## Data touched

Reads only: `GET /designs/:slug`, `GET /designs/:slug/checks`, `GET /designs/:slug/thumbnail`.
On a click: `POST /open-request` then the rail opens (and `DELETE /open-request` when it cannot);
`answerBlock` for a pick. Nothing is written to the design.

## Checked

`test/ui/block-args.test.ts`, `test/ui/blocks-model.test.ts`, and the visual scenario
`test/ui/visual/scenarios/chat-blocks.mjs` (every state above at 360 and 640 px, light and dark,
plus a theme switch, a 390 px phone, and how often an unanswered SystemAsk asks). The phone has only been seen in
the harness, not on a device. Checked live in OpenChamber 2.7.0 on 2026-11-10: both cards draw from `root = Stack([...])`, Open and
Comment open the rail, a tile pick answers the agent, and a note alone answers and survives a reload.
