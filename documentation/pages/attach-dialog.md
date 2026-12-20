# Attach dialog (the + menu)

The window OpenChamber opens when the user chooses **Design Chamber** from the + menu next to the chat box. It puts
files in a design's `references/` folder and puts one chip on the message, so the agent reads them. Feature rules
(types, sizes, notes, what the agent is told) are in [References](../features/references.md). Spec:
`documentation/specs/phase-3-technical.md` AD-16.

The window is our own frame (`src/ui/attach/`), with the same sandbox as the panel and no token. It is a dialog about
560 px wide on a computer and the whole screen on a phone.

## The add flow (three steps)

1. **+ menu, Design Chamber.** The design is already chosen when there is an obvious one: the design linked to this
   chat, else the one open in the rail. It says "This chat" next to it. Otherwise a search and a list (newest first)
   is shown. Arrow keys move in the list; picking a row folds it away and puts focus on Choose files.
2. **Drop, paste or choose files.** Each file is checked on the spot with the service's own sentences: a deck says
   "Save the deck as PDF first, then add it.", a big picture says "Pictures can be up to 10 MB.", another type says
   what is taken. Refused files stay in the list with their reason, written under the file's name without repeating it ("Not a picture, PDF or text file, so it wasn’t added."), and an icon (never colour alone), and can be
   removed. Files past the room left in the design (50 files, 100 MB) say so and are not sent. A pasted picture gets a
   dated name. An optional note (up to 500 characters) is added to every file.
3. **Add.** The button counts the files that can go ("Add 3 files"), and says what is missing when it is off ("Choose or drop a file to add.", "Choose a design first."). Files go one at a time; the button shows "Adding 2 of 3" and
   Cancel becomes "Stop adding". When all of them are in, one chip is put on the message, a toast says
   "Added 3 files to <design>.", and the window closes.

Flow steps: + menu, Design reference, drop, Add = **3 steps** (this was not possible before, so no step was added to
an older flow).

## The chip

One chip per Add, titled "Reference for <design>: 3 files". Its text gives the agent the design's folder and each
file's path with its note, and says to read them before the next change. Putting it on the message is the only thing
the host lets a window do, so it is the last step; if the host refuses it, the files are kept and the result says "The
files are in, but the chip isn't on your message" with **Put the chip on my message** to try again.

Clicking a chip on the message opens this window again, and it decides what to show:

| Chip | What happens |
|---|---|
| A references chip | The design's references as they are now ("From this chip" first, then "Also in this design"), with Add more files and **Open the design**. If the folder can't be read it falls back to the names on the chip and says so. |
| Any other Design Chamber chip (a design, a system) | Handed to the rail and the window closes, so a click lands where it always did. |
| A chip when this window has no rail (or a build chip) | "Open the Designs panel to see this design." and Close. |
| A design that no longer exists | Says so; Add more and Open are off. |

## States

| State | What the user sees |
|---|---|
| Loading | A skeleton list named "Reading your designs". |
| No designs yet | "No designs to add to yet", and to ask the agent for one with /design or /page. Only Close. |
| Designs can't be read | A banner saying what happened with **Try again**. |
| The design's folder can't be read | Add stays off and says "Waiting for the design's folder.". |
| The design is full | Add stays off: "This design already has 50 references. Remove one in its References drawer to add more." |
| Some files refused or failed | The window stays open on a result: Added, Not added (each with its reason), then Add more files or Done. Files that failed because the service stopped answering come back with "Add tries it again." |
| Service stops half way | The files not tried say so; Add tries them again, nothing already added is added twice. |
| Design deleted while open | The picker comes back with "That design is no longer in your Designs folder. Pick another one." |

Keys: Tab stays inside the window; Esc closes it (in the design list Esc first folds the list back). On a phone every
control is at least 44 px high and the buttons sit at the bottom, in thumb reach.

## Known oddities

- Every click on one of our chips opens this window first, so a design chip shows a brief window before the rail
  takes over (decision Q-N3).
- OpenChamber's New Worktree window also lists this dialog. It works the same, and Add puts the chip on whichever
  message the host has open.

## Data

Reads `GET /designs` (the list) and `GET /designs/:slug/references` (room left, and the references view). Writes with
the binary upload door (`POST /uploads`, `PUT /uploads/:id/:index`) and `POST /designs/:slug/references`.
