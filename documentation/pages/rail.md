# Rail: projects and folders

**Route:** the Design Chamber icon in OpenChamber's rail (`panel` surface), the designs list · **Access:** every OpenChamber user
**Purpose:** The same two groupings as the [library](library.md) (projects from the project folder each design was made for, and your own folders), in one select, because the rail has no room for a sidebar. The rest of the rail is in the [rail panel](rail-panel.md). Nothing here moves a design on disk.

Screenshots: `documentation/pages/img/folders-rail-<width>-<theme>-*.png` and `folder-picker-rail-*.png`, from `test/ui/visual/scenarios/projects-folders.mjs` and `folder-picker.mjs`.

## Show

[320 dark, open](img/folders-rail-320-dark-2-show-open.png) · [480 light](img/folders-rail-480-light-3-project.png)

- The **Show** select is the first control in [Filters](#filters). Its entries: **All designs**, each project (name, count), **No project** (only when there are some), then each folder as "Folder · Launch" (count), and last **New folder…**, which is an action, not a place: it opens the New folder dialog and the select stays on the scope you had (cancelling or creating changes nothing about what is shown). A project counts the designs made for it and the ones you filed under it by hand; a project that only has hand-filed designs is still listed, and a filed design leaves No project. Its accessible name reads "Show: shop".
- The main screen keeps only the search and the Filters button, so the list gets the room. **Show**, **Type**, **System**, **Sort** and the view live in the **Filters** area (next section). When Show is narrowed to a project, a folder or No project, a chip under the search says so ("Folder · Launch ×"); its × goes back to All designs. System is the same filter as the page's (All systems, each system with Draft or its count, No system).
- The Type and its counts, the search and the empty states work inside the choice. Each row shows its project under the kind line, except inside that project; a design filed under a project by hand and made for none shows that project with the tooltip "Filed here by you" (and "and 2 more" when there are several). The folder actions menu (⋯ beside the select, inside a folder) is **New folder…**, **Rename folder** and **Delete folder**. Making a folder from the rail is four steps: Filters, Show, New folder…, Create folder.
- The choice is remembered on this surface (`list-scope:panel` in `host.storage`); an unknown value, or a project or folder that is gone, reads as All designs.

## Filters

[320 dark, open](img/rail-filters-320-dark-2-open.png) · [480 light, open](img/rail-filters-480-light-2-open.png) · [320 light, filtered and closed](img/rail-filters-320-light-3-filtered-closed.png) · [320 dark, Titles](img/rail-filters-320-dark-4-titles.png) · [480 light, Titles](img/rail-filters-480-light-4-titles.png) · [320 light, nothing matches](img/rail-filters-320-light-5-no-match.png)

- **A Filters button** (sliders icon) sits on the search's line, to its right. It is a disclosure: its name is "Filters", `aria-expanded` says whether the area is open and it controls that area. The area opens **below** the search and is **closed by default** on every load, so the list keeps the space; it is not remembered open.
- **The area** holds, in this order, **Show** (with the folder's ⋯ beside it inside a folder), **Type** (All types, Canvases and Pages with their counts, then Other while the folder holds an item this build can't open), **System** (the page's filter), **Sort** (Updated, Created, Title, Opened) and the **Titles / List** toggle. At 480 px they sit two to a row, at 320 px one to a row. **Reset filters** appears under them only while something differs from the defaults (All designs, All types, All systems, Updated, List); it puts them all back, and focus moves to the Show select so a keyboard user is not dropped to the top of the page when the button hides itself.
- **The dot and the chips.** While the Show scope, a type or a system filter narrows the list, a small dot sits on the Filters button, open or closed, and the button's name and tooltip say what is filtered ("Filters, on. Showing designs that use Tidepool", "… in the Launch folder"). While the area is **closed**, removable chips under the search name it: one for the scope ("shop ×", "No project ×", "Folder · Launch ×") and one for the type and system ("Pages ×", "Tidepool ×", "Canvases · Tidepool ×", "No system ×", or "One system ×" when the systems haven't loaded or couldn't be read, so it never claims a name it doesn't know). Each × clears what its chip names, forgets the remembered value and puts focus back on Filters. The chips hide while the area is open, because the selects show the same thing. So a short list is never explained only by a colour: the chip and the button's name say it in words. Sort and the view change the order and the look, not what is listed, so they never switch the dot or a chip on.
- **Design systems in the Show select.** Under the projects and folders, the Show select lists one entry per system, A to Z, as "System · Tidepool" with its used-by count (or Draft) at the right ([480 light](img/rail-filters-480-light-0-show-systems.png)), the rail's version of the full-screen sidebar's Design systems group. Picking one sets the System filter in one step and leaves the scope alone, as the page does: the select goes back to reading the scope ("Show: All designs"), the chip appears under the search once Filters is closed ([320 dark](img/rail-filters-320-dark-0b-show-picked-chip.png)) and the System select in Filters reads the same system. With no systems, or while they load or fail, the group is simply left out. Steps: library to one system's designs, 3 (Filters, Show, the system).
- **List** is the row the rail always had: thumbnail, the type's mark and the title, "Canvas · 3 screens · Updated 4 min. ago" (or "Opened …" under Sort Opened), project, marks and the system chip. An item this build can't open shows its mark and the sentence that says what to do, and opens nothing (see [Library: types](library.md#types-and-making-something-new)). **Titles** is one line per design, the mark and the title, with the ⋯ menu on hover or focus. The kind, system, comments and "waiting for the agent" are not drawn there but are in each row's accessible name and tooltip, and a design waiting on the agent shows its title muted as in List. Titles mounts no thumbnails, so a long list costs no screenshots.
- **A system that can't be read.** If the systems list fails and a system filter was remembered, the System select reads "System: One system" (not "All systems"), the chip says "One system" and the list stays narrowed, so every part agrees ([320 dark](img/rail-filters-320-dark-systems-failed-1-open.png)). Reset filters clears it.
- **Remembered** in `host.storage`, per rail: the view in `rail-view:panel` (`titles` or `list`, anything else reads List), the sort in `list-sort:panel` (as before) and the system filter in `list-system:panel` (the select's id: `all`, `none` or `system:<id>`). The type is remembered too (`list-type:panel`: All types, Canvases, Pages or Other; anything else, Design systems included, reads All types), as it is on the page. The first time it reads the old kind tab (`list-tab:panel`) and never writes that key again. Only the search text starts empty. A remembered system that no longer exists reads as All systems once the systems have loaded (and shows no dot); until they load, the remembered choice is kept rather than dropped.
- **Nothing matches:** the empty state names the scope, search, type and system ("No designs match “zzzz” with the Harbor system.") with a chip row and **Clear filters** (search, type and system; the scope stays). Each chip has its own ×.
- **Folders that can't be read** show their sentence and **Try again** under the search whether Filters is open or not.
- **Steps:** filter by type or by system from the library is 3 (Filters, the select, the value) and drops to 1 when you arrive by a used-by link or a chip; switching to Titles is 2 (Filters, Titles).

Screenshots: `rail-filters-<width>-<theme>-*.png`, from `test/ui/visual/scenarios/rail-filters.mjs`. The model is `railFilterState`, `railViewFromStored` and the `rail-*` storage keys in `src/ui/model/list-model.ts`, tested in `test/ui/rail-filters-model.test.ts`.

## Design systems entry and the system chip

[320 dark, the entry under the list](img/systems-library-rail-320-dark-1-all.png) · [480 light, the entry](img/systems-library-rail-480-light-1-all.png) · [320 light, the systems list](img/systems-library-rail-320-light-2-systems-list.png) · [320 dark, filtered to one system](img/systems-library-rail-320-dark-3-filtered.png)

- **The rail lists designs only.** Its Type offers All types, Canvases and Pages, with counts of designs. Systems are not a type here and never sit among the design rows: the All types count is the designs alone (24).
- **A pinned entry under the list** reaches the systems: a **Design systems** row with the palette icon, the number of systems and a chevron, 44 px tall, fixed under the scrolling list. Its accessible name is "Design systems, 4. Show them". It opens the Design systems list, as the palette icon beside the gear does; Back returns with focus on whichever of the two you used. While the systems are loading, or if they couldn't be read, the entry shows no number ("Design systems. Show them") and still opens the list, which says which. With none it reads 0 and the list offers the ways to start one. Steps: library to the systems, 1.
- **The page is deliberately different.** The full-screen page keeps the Design systems type, mixes system tiles into All types by the sort and counts them (28 with 24 designs and 4 systems); a narrow rail has no room for that, so it keeps the designs list clean and puts the systems one press away. This asymmetry is the owner's decision of 2026-11-22, drawn in the approved canvas (`Designs/phase-2-6-library-ui`, rail-library and rail-systems). See [the page](library.md).
- **The System filter** (in [Filters](#filters)) works on the rail: it narrows the designs to the ones that use that system (no system row leads the list). The used-by link in the systems list lands there: scope All designs, type All types, no search, filter set. A folder holds designs, not systems, so the entry and the filter ignore the scope; the systems list is the whole set.
- **A system row** lives in the Design systems list, not in the library: a plate of the system's own colours (the system glyph when it has none), the name, **Ready** or **Draft**, where it lives ("Repo · tidepool-web" or "In Design Chamber"), the flags that matter (Being built, Changes to review, Default, Pinned for a project), and a **Used by 4 designs** link. A system nobody uses says "Not used yet". Pressing the row opens the system's compact view in the rail.
- **The chip on every design.** A design row shows its system as a small pill under the kind line (a dot in the system's first colour, then the name), beside the row's main button and never inside it. Pressing it opens that system and Back returns to the list with the chip focused. A **Draft** system's chip says Draft. A deleted system reads "<name> (deleted)" with a dashed outline, and pressing it says "This system was deleted. The design keeps its own copy." and opens nothing. A design with no system has no chip.
- **States:** with no systems the entry reads 0 ([320 dark](img/systems-library-rail-320-states-dark-1-no-systems.png)) and opens the list with the New design system, Build with the agent… and From an existing system… ways in ([480 dark, empty](img/systems-library-rail-480-states-dark-2-empty-actions.png)); if the systems can't be read the designs still list and the entry loses its number ([320 dark](img/systems-library-rail-320-states-dark-1b-systems-failed.png)). The empty state on a design type never mentions systems: with nothing at all it says **Nothing here yet**.

Screenshots: `systems-library-rail-*` and `syschip-rail-*`, from `test/ui/visual/scenarios/systems-library.mjs` and `design-system-chip.mjs`.

## Folders in the rail

- A row's ⋯ menu gains **Add to folder…** ([empty start](img/folders-rail-320-dark-4-add-first-folder.png) · [after creating](img/folders-rail-320-dark-5-added.png) · [with folders and projects](img/folder-picker-rail-320-dark-1-add-dialog.png)): the same picker as the library, projects first (the design's own project ticked and locked, manual ones "Added by you"), then folders, ticking adds or removes at once, search past eight targets, and a name field with **Create and add** (also the only field when there are no folders yet). Inside a folder the menu also offers **Move to folder…** (one pick, then a notice with **Undo**) and **Remove from <folder>**; the same Move and Remove appear for a design filed under a project by hand.
- In a folder view a **Folder actions** button appears next to the select ([folder view](img/folders-rail-320-dark-6-folder.png)): **Rename folder** (a small dialog, the text kept on an error) and **Delete folder**, which asks first: the confirm names the designs that stay and promises "Deleting a folder never deletes designs.", then a notice with **Undo** for 10 seconds ([notice](img/folders-rail-480-light-7-deleted-undo.png)). There is nothing to drag onto in the rail, so an empty folder says "Use Add to folder in a design’s menu."
- Name rules and sentences are the library's: 1 to 40 characters, no line breaks or tabs, unique ignoring case, at most 50 folders. Filing a new design from the rail's New dialog uses the same **Folder or project** field as the library ([480 light](img/folder-picker-rail-480-light-2-new-field.png)); a filing refusal never blocks the design and offers **Try again**.

## States

- **Loading:** skeleton rows as before; a remembered folder view shows them until the folders arrive.
- **Error:** "Folders couldn’t load. Try again." with **Try again** under the select ([320 light](img/folders-rail-320-light-fail-1-note.png)); projects and designs still work.

# Rail: a design system

**Route:** the rail's **Design systems** button, then a system's row (`panel` surface) · **Access:** every OpenChamber user
**Purpose:** Read a system, review its sections, mark it ready and talk to the agent about it without leaving the rail. Editing values is not here: the rail is too narrow for it, so it says where to go. The full page is in [design systems](design-systems.md); the list is in the same page.

Screenshots: `documentation/pages/img/rail-system-<width>-<theme>-*.png`, from `test/ui/visual/scenarios/design-system-rail.mjs`.

## What the rail shows

[320 light, a section](img/rail-system-320-light-section.png) · [480 dark, a draft](img/rail-system-480-dark-draft.png)

- **Header:** back to the list, the name, a **Draft** or **Ready** badge and a ⋯ menu (Rename, Continue in chat, **Export tokens…**, Versions). Export is the same sheet and **Export saved** notice as the full page ([export tokens](design-systems.md#export-tokens)); a phone's menu has no Export. Under the name a home line says where the system lives ("In Design Chamber · From brand files · Used by 2 designs") and a repo-backed system reads "Repo · shop · Used by 4 designs".
- **Board:** the system drawn read only at a rail height, with the **ask bar** under it once you press **Ask** ([the ask box](../features/ask-box.md)). Choosing a section scrolls the board to it.
- **Comments:** the board has the same **Comment** button and numbered pins as the page, and the list of comments sits right under the board, above the sections, with **Send comments (N)**. A comment's card opens at the top of that list rather than on the short board, and a marker stays on the entry. **Comment on…** in the list's head row opens a chooser that picks any entry of the chosen section from the keyboard; it starts folded so the rows and **Send comments** keep their room. Pins can be added, opened, resolved, deleted and sent here ([comments on the board](design-systems.md#comments-on-the-board)).
- **Screens:** a system with screens gets a **Board / Screens** switch over the board. Screens is a list (name, kind and sizes, or why a screen can't be shown); a row shows that one screen at its sizes, with **All screens** to go back. The rail shows one screen at a time because an extension can't open its own full-screen page from the rail; the page shows them all on a wall ([design systems](design-systems.md)).
- **Sections:** the same four areas as the page (Foundations, Components, Patterns & voice, Brand & marketing) with counts and review marks (Motion counts its durations and easings, Assets its icons and files), in an accordion. There is no value editor, no unsaved bar and no inline editing in the rail.
- **Foot, under the section list:** **Looks good** and **Needs work** for the chosen section (Needs work opens a note and sends it to the agent), then **Mark ready** (or **Back to draft**) and **Continue in chat**, then one line: "To edit values, open Design Chamber full screen: sidebar, Extension pages, Design Chamber." (on a phone: "To edit values, open Design Chamber on your computer.") A section the system doesn’t cover says "Not covered" and has no review buttons; the two buttons and the line stay.

## A system read from a repo

[320 dark](img/rail-system-320-dark-repo.png)

- The home line names the repo and its tooltip is the folder. The header carries one small **living page** pill: "Living page up to date", "Living page out of date", "Living page not in shop yet", "Living page changed in shop", "Living page reformatted", "Living page can’t be checked as safe" or "Living page can’t be read". The pill is only a label here; re-syncing and the living page actions are on the full-screen page.
- The line under the buttons changes to "Tidepool lives in tidepool-web. Change the values there, or ask the agent here."
- An internal system, or one the service hasn’t judged yet, shows no pill.

## States

- **Loading:** "Loading the board…" on the board and "Loading the design system…" in the sections. Never a blank frame.
- **Error:** "The design system didn’t load" with the reason and **Try again** ([320 dark](img/rail-system-320-dark-error.png)).
- **Gone:** "<name> is gone. Its folder was moved or deleted. Check the trash in the Designs folder." with **Back to design systems** ([320 dark](img/rail-system-320-dark-gone.png)). Unsaved values from the full page are not kept in the rail because it has none.
- **Narrow rail:** nothing scrolls sideways at 320 px; buttons wrap, and the badge and pill fold under the name.

## Code

`src/ui/systems/system-page.ts` (the page and the rail share it; `compact` is the `panel` surface), `src/ui/model/system-page-model.ts` (`homeLine`, `homeTitle`, `livingPagePill`, `railHint`, `readyControl`), tests in `test/ui/system-page-model.test.ts`.

# Rail: the build chip

**Route:** a **New design system** chip in the chat (made by **Build with the agent…** or `/design-system`), opened from the chat (`panel` surface; the page shows the same in its own layout) · **Access:** every OpenChamber user
**Purpose:** Show how a design system build is going, without the user having to hunt for the chat. The rail asks the service about the chip's ticket every 3 seconds while the window is visible (it stops when the window is hidden, and starts again with an immediate check when it is shown) and stops once there is an answer it can keep.

Screenshots: `documentation/pages/img/build-chip-<surface>-<width>-<theme>-*.png`, from `test/ui/visual/scenarios/design-system-build.mjs`.

## The build chip

- **Checking:** "Checking the build…" with a spinner and nothing to press. [320 dark](img/build-chip-rail-320-dark-1-checking.png)
- **Waiting:** "The agent is interviewing you in chat. The design system shows here once it’s started." with **Continue in chat**, and a muted "Project: shop" when the build has a project. [320 dark](img/build-chip-rail-320-dark-2-waiting.png)
- **Made:** the system itself, as in [a design system](#rail-a-design-system), with its name and **Continue in chat** in the foot. The polling stops. [320 dark](img/build-chip-rail-320-dark-3-made.png) If the system can't be looked at, a card with **Open system** and **Continue in chat** stands in.
- **Made, then stopped:** "This build was stopped. Its draft is in the Designs folder’s trash." with **Continue in chat**. [480 light](img/build-chip-rail-480-light-4-stopped.png)
- **Expired:** "This build was started more than a week ago. Run /design-system again." No actions. [320 dark](img/build-chip-rail-320-dark-5-expired.png)
- **Design Chamber isn’t running:** the error banner with **Try again**. [Page light](img/build-chip-page-1400-light-6-down.png)
- **Couldn’t check the build:** after three failed checks in a row, the banner with the service's reason and **Try again**. One good answer in between starts the count over. [320 light](img/build-chip-rail-320-light-7-failed.png)

**Continue in chat** goes back to the chat the chip was opened from (the service doesn't record which chat a build was asked in). Nothing scrolls sideways at 320 px.

## Code

`src/ui/systems/build-chip-view.ts` (the view and its polling), `src/ui/model/system-build-model.ts` (states, sentences, failure counting, the popover's setup), `src/ui/systems/build-with-agent.ts` (the popover), `src/guest/flows.ts` (`handleItem` returns `{ kind: 'open-build', ticket }`), tests in `test/ui/system-build-model.test.ts`.
