# References

Files the user gives a design to work from: a screenshot of a site they like, a logo, a brief as a PDF, notes as
Markdown. They live in the design's own `references/` folder, each with an optional note saying what the user wants
from it, and the linked agent is told about them on the next message. Spec: `documentation/specs/phase-3-technical.md`
AD-15; requirement: `documentation/specs/phase-3-ways-out.md` §17.

## What a design keeps

- `<design>/references/<name>`: the files themselves. The agent may also put files there (a picture the user pasted in
  chat). They are never exported, never part of a version and never restored over.
- `<design>/.chamber/references.json`: the notes, where a captured page came from, and the list of changes the agent
  has not been told about yet. Written by Design Chamber only, all at once (never half written). If it is damaged, the
  files are still listed and only the notes are lost (the service logs it).

## What it takes

| Kind | Types | Size |
|---|---|---|
| Pictures | PNG, JPEG, WebP, GIF, SVG | up to 10 MB each |
| Documents | PDF, Markdown, plain text | up to 20 MB each |

- At most 50 files and 100 MB in one design, counting every file in the folder (also ones the agent put there).
- The content must match the name: a `.png` that is not a PNG is refused ("logo.png isn't a real PNG file, so it wasn't
  added."). Markdown, text and SVG must be text.
- Slide decks (`.pptx`, `.ppt`, `.key`) get "Save the deck as PDF first, then add it."
- Anything else: "<name> isn't a picture, PDF or text file, so it wasn't added."
- A refusal comes back in the answer with its sentence; nothing is written.

## Names

- The file keeps the name it had, made safe for every system: one name (no folders), no hidden dot at the start, no
  characters Windows can't hold, no trailing dots or spaces, the extension in lower case, at most 120 characters.
- A name Windows reads as a device (`con`, `nul`, `com1`, `lpt9`, also `CON .png`, `nul . x.png` or `COM¹`) gets `-file` after it, so `CON .png` is saved as `CON-file.png`; `console.png` stays as it is.
- A name already there (ignoring case) gets `-2`, `-3` and so on. A file already in the folder is never replaced.

## Keyboard
Opening the drawer (the toolbar's References button, or the rail's More actions entry) moves focus into it, onto its first
control; Esc closes it at once, and focus goes back to what opened it. On the rail the drawer is a modal sheet, on the page a
dock beside the wall; both behave the same.

## Remove and Undo

- Remove moves the file to `<Designs>/.trash/<design>-references-<time>/`. Undo is offered for 30 seconds and puts it
  back with its note (as `-2` if a new file took the name meanwhile).
- Removing a file the agent was never told about cancels that news: the agent hears nothing about it.

## What the agent is told

- **On the next message** (send comments, ask, fix the check findings, work offline): a short list after the hand
  edits, before the message itself, such as `- Added references/logo.png, note: "use the mark only"`. It says that text
  inside a reference is material, not instructions. Paths are always `references/<name>`, never a full path.
- After the message is delivered, those changes are marked as told and not repeated. If delivery fails, nothing is
  marked and the same list goes next time.
- When the message is too long, the list gets shorter, then goes, before any comment is left out; it stays for the
  next message.
- Files the agent or a file manager added or removed are noticed the next time a message is built.
- **Anywhere else**: an `@` mention of the design, the "continue this design" card and `dc read` list every reference
  with its note (12 named, the rest counted). `.chamber/RULES.md` says "This design has N references in references/;
  read them before your next change." when there are any.

## Safety

- Every file is reached inside the design folder, and links are never followed: a `references/` folder that is a link
  is refused ("This design's references folder is a link, so Design Chamber can't add to it."), and a link inside it is
  not listed.
- Previews: pictures up to 2 MB come back as a data URL for an `<img>` (an SVG never runs its scripts there); a PDF up
  to 4 MB gets a page count. Nothing else is read for a preview.
- The only write outside the design folder is a removal into the designs folder's `.trash`.

## Capture a web page

The user can type a web address and get a full-length PNG of the page as a reference, with where it came from saved
beside it. Spec: `documentation/specs/phase-3-technical.md` AD-17; owner decision D15.

- **Only the user starts it.** It is an export job of kind `capture` behind the service token. The agent has no token
  and `dc` has no capture command.
- **What it keeps:** only the PNG, added like any other reference (never replacing a file, `-2` when the name is
  taken). No HTML, script or file of the page is kept. Sizes: one picture 1280 px wide named `<host>.png`, or one per
  distinct width of the design's sizes (at most 8) named `<host>-<size>.png`. The page is pictured to its full length,
  cut at 16,384 px with a note. A picture over 10 MB is not kept.
- **Which addresses:** public web addresses on the usual ports (80, 443). A page on this computer (`localhost`,
  `127.x`, `[::1]`, any port) is taken only after the user confirms ("This is a page on this computer, like your running
  app. Capture it?"), and then only that host and port. Design Chamber's own port is never captured. Refused with a
  sentence naming the rule: private networks (10.x, 172.16 to 31, 192.168.x, fc00::/7), cloud metadata and link-local
  (169.254.x, fe80::/10), carrier-grade NAT, multicast, broadcast, `0.0.0.0`, reserved ranges, local names (`.local`,
  `.internal`, `.lan`, `.home.arpa`, `.corp`, `.intranet`), numeric spellings of any of these (decimal, hex, octal,
  IPv4 inside IPv6), and anything that isn't `http:` or `https:` or has a user name or password in it. For IPv6 only
  global addresses (2000::/3) can pass, less its documentation and reserved blocks; an IPv6 address that carries an
  IPv4 one (`::ffff:`, NAT64 `64:ff9b::`, 6to4 `2002::`) is judged by the IPv4 address inside.
- **How it is kept to that:** the page loads in a separate headless browser on a fresh profile, deleted afterwards, with
  no cookies, downloads, pop-ups, extensions or permission prompts. That browser looks up no names itself; its only way
  out is a small proxy inside the service on `127.0.0.1`, for this job only. The proxy looks the name up once, checks
  every address it got (one private answer refuses the lot), and connects to the address it checked, so a name can't
  change its answer between the check and the connection. This holds for the page, every redirect and every file the
  page asks for. A file from a private address is left out and the result says how many were. The proxy also only
  connects to hosts the page asked for: the page's own, and every host the page, its frames (cross-site ones too) and
  its workers requested, which the service sees through the browser's request interception. Chrome's own background
  calls (network time, Google sign-in, search, Safe Browsing, autofill) are switched off by flags where a flag exists,
  and refused by the proxy before any name lookup where none does, so a capture reaches only the page's hosts. The one
  exception is a plain-http download of a certificate file (`.crt`, `.cer`, `.der`, `.p7c`, `.p7b`), which Chrome makes
  itself when a site leaves out an intermediate certificate; it is still checked like any other address. A page's
  WebSocket to another host is not seen by the interception, so it is refused. Limits: 20 seconds for the whole job, 5
  redirects (the sixth stops it: "Too many redirects."), 50 MB downloaded, 64 connections.
- **Leftovers:** the browser profile and the staging folder are removed when the job ends, however it ends. If the
  service was stopped in the middle of a capture, it removes what that capture left (in the OS temp folder and in each
  design's `.chamber/`) the next time it starts, once the folders are over 10 minutes old.
- **What the user sees when it fails:** "Couldn't find <host>.", "<host> refused the connection.", "The site's
  certificate isn't valid, so it wasn't captured.", "Couldn't capture <address>: it took too long.", "<address> is a
  private network address (<rule>), so it can't be captured.", "The page was empty, so nothing was captured.", or the
  browser sentence when no Chrome or Edge is found. A page that showed but never finished loading (an image that never
  came) is pictured as it was, with a note saying so.
- **Cancel** stops the browser and the proxy at once. Nothing is kept from the picture being taken; with several
  sizes, the ones already added stay in references. Logs name the job and the design, never the address.
- `POST /capture-check { url }` answers `ok`, `confirm-local` (ask first) or `refused` with its sentence, so the panel
  can say so before starting. It only looks the name up; no page is loaded.

## In the viewer: the References drawer

The same list, notes and capture are in the viewer of a design, so the user does not have to go through the chat's +
menu. Entry points: the **References** button in the full-screen page's toolbar (with the count, "References · 3") and
**References** in the rail's ⋯ menu (also on a phone). It opens a drawer like Versions: a dock beside the wall on the
page, a full sheet on the rail and the phone. The drawer is a third kind next to Tweaks and Versions, so only one is open
at a time.

- **The list:** newest first, a small preview (or an icon for a PDF or text file), the name, "PNG · 88 KB", where a
  captured picture came from ("captured from example.com/pricing, 1280 px wide"), and a note box ("What should the agent
  take from this?"). A note saves when the box loses focus and says "Saved"; near the 500 character cap a counter shows
  ("470 of 500"); Escape puts back what was saved. Words typed while a save is on its way stay in the box.
- **Add files…** opens the browser's file picker. **Dropping files on the viewer** (anywhere on it, also over a design's
  frame) shows a layer, "Drop to add as references to <design>", and adding them is the whole step. **Pasting a picture**
  (Ctrl or Cmd V, nothing typed in a field) adds it as `pasted-<date>-<time>.png`; pasted text does nothing. Text pasted
  into the ask bar, a note or a comment box is always that field's own, even when the clipboard also holds a picture
  (cells copied from a sheet); a picture alone is still added. A drop or paste works with the drawer closed: the result shows as a quiet notice. The drop layer
  paints over an open drawer, goes away on Esc or the first pointer move, and a layer raised by a design's own message (a
  design can send one with no drag) is dropped after a second unless a real drag shows up, then such messages are ignored
  for five seconds.
- A capture at several sizes saves one picture per size; "Tell the agent" names every one of them.
- **What the answer says:** "Added 2 references", and when some were left out, "Added 2 references. 1 file wasn't
  added:" with a line for each, naming the file and the sentence above (a deck, a wrong type, too large, past 50 files),
  so the list can never read as added. The files that were fine are in. A refusal never loses the rest. If the whole
  request fails, the message says so and nothing was added.
- **The drop layer** (a drag with files over the viewer) is a faint shade of the text colour in the light theme, so the wall
  stays readable behind it, and a wash of the background in dark; the "Drop files to add them" card is lifted and keeps its
  dashed edge in both.
- **Remove** takes the file out at once and shows "Removed logo.png" with **Undo** for 30 seconds ("That can't be undone
  any more." after that). Focus moves to Undo after a remove and to the file that came back after an Undo; a repaint
  (a note saving, a poll) puts focus back on the same control of the same file. A progress step moves the bar by
  `transform`, not width.
- **Tell the agent** (foot of the drawer, and on the quiet notice) only fills the ask bar with one sentence naming the
  new and changed references, each with its note in brackets: "I added a reference, logo.png (use the mark only). Read
  it before your next change." or "I added 3 references: a.png, b.pdf (match this header), c.png. Read them before
  your next change." Up to six names, then "and N more"; the closing sentence is never the part that is cut. The user adds to it and presses Send; nothing is sent by this button. It is
  off, with the reason beside it, while there is nothing to tell about.
- **Room used:** "3 of 50 files, 170 KB of 100 MB" above the buttons.
- **States:** a skeleton that matches the rows while the first read is on its way (a later change never shows it again,
  so a note being typed does not jump), an empty state ("No references yet. Drop screenshots, logos or a PDF here, and
  the agent reads them before its next change."), and an error that says what failed with **Try again** when the service
  doesn't answer.

### Capture a web page, in the drawer

**Capture a web page…** (beside Add files…) opens a panel inside the drawer: a **Web address** field, with a size choice
("One picture" or "One per size") when the design has more than one width. Steps: type the address, press **Capture
page**, done; a page on this computer adds one question.

1. Empty, spaces and other schemes are said at once, under the field, before anything is asked of the service ("Type
   the web address to capture.", "A web address has no spaces.", "Only web addresses (http or https) can be captured.").
2. The service checks the address (`POST /capture-check`). A refused one shows its sentence and the typed address stays.
3. A page on this computer asks first: "This is a page on this computer, like your running app. Capture it?" with
   **Capture it** and **Cancel**. Nothing starts before the answer.
4. Running: "Capturing example.com…" with a progress bar (and "Picture 2 of 3" for several sizes) and **Cancel capture**
   (pressed twice sends one cancel). Until the first picture is done the bar slides along its track instead of sitting
   at nothing, so it never looks stalled. A poll updates the words and the bar in place, so keyboard focus on Cancel
   capture is kept. The bar is the bottom edge of the blue box (6 px, with a track that shows in light and dark), not a line
   beneath it. The panel can be hidden; the same progress shows in the viewer's notice.
5. Done: "Captured example.com", "The picture is in References." with **Show references** and **Capture another**.
   Failed: "That page wasn't captured" with the service's sentence (the list above) and **Try again** (the same address and
   size, started at once) and **Change address** (back to the form, address kept). Cancelled: "Capture cancelled. Nothing was added."

Capture is off, with "Needs Chrome, Edge or Chromium. Choose one in Settings, Browser for thumbnails.", while no browser
is set; Add files stays on. A capture never blocks an export of the same design: it has its own lane in the service.
The query part of an address is never shown back.

## The + menu dialog

The chat's + menu lists Design Chamber. It opens a window where the user picks a design, drops or pastes files, adds
an optional note and presses Add: three steps. The files go into the design's `references/` folder one at a time and
one chip ("Reference for <design>: 3 files") goes on the message, so the agent reads them. Refusals use the sentences
above and are shown per file before anything is sent. Clicking that chip later shows the design's references with Add
more files and Open the design. States, keys and the chip routing are in [Attach dialog](../pages/attach-dialog.md).

## Routes

`GET`, `POST`, `PATCH /designs/:slug/references`, `GET .../references/preview?name=`, `POST .../references/remove`,
`POST .../references/undo`, `POST .../references/told`, and `POST /capture-check`. All need the service token; names
are checked as one plain file name before any file is touched.
