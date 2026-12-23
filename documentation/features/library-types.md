# Item types (the service side)

Phase 4 lets the designs folder hold more than pages and canvases. Each kind of thing is an *item type*: canvas,
page and design system as before, and Data and Whiteboard to come. This page is what the local service does with
items of the new types. The library screens that show them (the Type filter, Make something new, type marks, Sort
Opened and the card for an item this build can't open) are described in
[Library: types and making something new](../pages/library.md#types-and-making-something-new).

In this build both new types ship: Whiteboard (Phase 4 PR 3) and Data (PR 4). A build from before a type's release
lists it in the type registry but turned off, so the service recognises its folders, shows them as cards and keeps
them safe, but neither makes nor opens them.

## How the service tells a folder's type
The service classifies every folder before it reads anything else in it, in this order:

1. A folder with a page or canvas marker (`design.json`, `index.html`, `screens/` or `.chamber/state.json`), no
   usable `.chamber/state.json`, and a `design.json` whose `kind` is some other word (such as `"whiteboard"`): the
   unknown card. Without this an older build would rewrite such a file as a canvas.
2. Any other folder with a page or canvas marker: a page or canvas, read exactly as before. An `artifact.json`
   beside it is ignored and the design shows the warning "This folder has design.json, so artifact.json is ignored."
3. A folder with neither `design.json` nor `artifact.json`: not an item. It is left alone, as before.
4. An `artifact.json` that is too large, not a JSON object, or has no usable `type`: the unknown card (unreadable).
5. An `artifact.json` whose type this build ships: that type. Any other well-formed type id: the unknown card
   ("made with a newer Design Chamber").

Older builds never look at `artifact.json`, so they skip these folders and never write into them.

## The unknown card
An item this build can't open is shown, never changed. Every route that would change it answers 409 with one of:
- "This item was made with a newer Design Chamber. Update to open it."
- "Design Chamber can't read this item's artifact.json, so it won't change anything in it. Ask the agent to fix the file."
- "This folder's design.json says it is not a canvas or a page, so Design Chamber leaves it alone. Ask the agent to fix the "kind"."

That covers rename, trash, comments, versions, checks, thumbnails, edits, the page state, the system link and
references. The folder stays byte for byte as it was, also when the watcher sees it change. "Show in folder"
still works, so the user can look at the files.

## What a known item keeps
- **Updated** on an item is the later of `updated` in `artifact.json` and the time its content file (`board.json`,
  `data.json`) last changed, so an edit by the agent shows even when it leaves `artifact.json` alone.
- `artifact.json` is the agent's file: `schema`, `type`, `title`, and optionally `updated`, `systemChoice` and
  `folderRequest`. Keys the service doesn't know are kept, in their order, on every write.
- `.chamber/artifact-state.json` is the service's own record: the type, when it was made, the brief, the linked
  chat, the project folder and the comments. It is never part of a version.
- An item the agent made on its own is picked up with a provisional record and its `artifact.json` untouched.
- While an item has no content yet and nobody has commented, the agent may still change its type in
  `artifact.json`, and the service follows. After that the type is fixed: a different type in `artifact.json` is
  ignored, the item shows "artifact.json says "data", but this item is a Whiteboard and stays one. Ask the agent to
  put "type": "whiteboard" back.", and nothing is written.

## Routes
- `GET /designs` lists the items under `artifacts`, newest first, beside `designs`. A `kind` filter lists only
  designs.
- `POST /artifacts` makes a new item: `type`, `title`, `brief`, `projectDirectory` and optionally `sessionId`, and
  no other field. A type this build doesn't ship answers 409 ("Data pages aren't available in this version of
  Design Chamber yet."); anything that is not a new type answers 400. The folder name comes from the title, in the
  same namespace as pages and canvases. The record is written first, then `artifact.json`, then the type's starting
  files, each one inside the new folder; if any step fails, the folder is removed again.
- `DELETE /designs/:slug` moves a known item to `.trash/` like a design.
- Versions (`/designs/:slug/versions`, restore, diff) work for a known item: a version holds the item's files,
  never `.chamber/`. A chat's turn snapshots its pages, canvases and items together.
- Checks (`/designs/:slug/checks`, `/checks/run`) run the type's own check: its file checks without a browser, then
  each part it names drawn as Design Chamber's own markup under the trusted-document policy (no script, pictures and
  fonts only as `data:`), and `check.json` with `kind` set to the type. Everything it writes is inside the item's
  `.chamber/` folder. A type without checks answers 409 "This whiteboard has no checks yet.".
- `GET /designs/:slug` and `PATCH /designs/:slug` answer 409 for a known item until the route's answer is widened
  for new types. The New dialog's chip for a named new type answers "Not built yet." until the first type ships.
- Something else (`POST /chip` with `anyType: true` and a brief, no kind) makes no folder. It answers a chip
  (`any:<random>`, empty slug, the link `https://design-chamber.invalid/any/<random>` with no mark; no session event
  links an `any:` chip) whose text
  lists the shipped types one line each, names the designs folder and its `AGENTS.md`, and asks the agent to pick a
  type, say which in one line, and write `design.json` first. Sent to the current chat, the text gives that chat's
  id as `"sessionId"`, so the adopted design is linked to it. Sent to a new chat, no id exists yet when the chip is
  made: the text tells the agent to leave `"sessionId"` out and tell the user the folder's name, and the design
  arrives unlinked. An empty brief answers 400 "Say what you want made, so the agent can pick the type."; sending a
  kind as well answers 400.
- Every chip of ours (design, system, build, Something else, hand off, references, `@` mention) carries an
  `https://design-chamber.invalid/…` link, never an empty or `file:` one: OpenChamber 2.10 and newer refuse both
  (issue #54). `.invalid` is a reserved name, so the link opens nothing; the chip's text tells the agent the folder.
- Thumbnails: an item never gets a page thumbnail. Its card shows the type's plate.

## The agent's commands
- `dc check <item>` runs the type's check. A type without checks prints "This whiteboard has no checks yet." and
  exits 0. A type this build doesn't know prints "This Design Chamber doesn't know the type "mindmap". Use canvas or
  page." and exits 2.
- `dc read <item>` (and the `design_read` tool) answers the item's type, and for a known type its counts and
  warnings, instead of "not a design".

## Where it lives
`src/shared/artifact-types.ts` (the registry and the folder rules), `src/service/artifacts/` (`registry.ts`
adapters and sentences, `store.ts` list, record and rename, `create.ts`, `checks.ts`), `src/service/root.ts`
(classify and bounded reads), and the routes in `src/service/routes/`. Tests: `test/service/artifacts/`,
`test/service/check/type-dispatch.test.ts`, `test/cli/dc-items.test.ts`.
