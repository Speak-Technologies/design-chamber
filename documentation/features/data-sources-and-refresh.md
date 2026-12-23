# Live data sources: approving and refreshing

**What it does:** a data page can get rows from a web address, or from a query the user's own agent runs. Neither runs
until the user has read it word for word and approved it. This page describes what is built so far: approvals,
refreshing web addresses, asking the agent through the refresh chat, reading the rows it writes, and held rows. Web addresses and queries through the agent are both switched on (`DATA_SOURCE_KINDS_SHIPPED`).

## Approving a source
- **What is approved.** The exact query and its tool and language, or the exact address, format and JSON path, with every
  parameter, its limits **and its default**. A title, a description, a column, a connector's name or a link is not part
  of it. Different line endings and spaces at the end of a line don't matter. Any other change does.
- **A query is approved for one project.** The refresh chat runs in the page's project, so the sheet names that folder and
  the approval is signed with it. If the page's project is another one later, however that came about, nothing is started
  or sent, and the source says "This page's project changed since you approved this query. Approve it again to refresh."
  The one exception: a query approved while the page had no project runs in the project the user then picks with **Link to a
  project…**. A project that only appears in the page's files doesn't count. Queries approved in an earlier version name no
  project, so they ask once more. Web addresses don't run in a project.
- **The sheet shows what would run.** Its text is read back out of the text being approved, not out of `data.json`.
- **A decision names what the user read.** If the agent changed the query while the sheet was open, the answer is "The
  query changed while you were reviewing it. Review it again." and nothing in that request is saved. The same goes for the project.
- **States.** Pending (never decided), approved, declined, changed (decided for another text; it asks again).
- **Repeating is safe.** Approving or declining the same text twice changes nothing and adds no second history line.
- **Remove approval** forgets the decision and keeps the rows already loaded.
- **Refresh now** saves the decision, then loads the web addresses approved in it and asks the agent to run the queries.

## Addresses that can't be approved
One that carries a key or a sign-in, a private network address, a public address on an unusual port, and Design Chamber's
own port. An address on this computer needs an extra confirm, which covers that one host and port. Nothing is looked up at
this point: a name that turns out to lead somewhere private is refused when it is fetched. Declining is always possible.

## Why an agent can't approve for you
Decisions are kept in the page's `.chamber/data/live.json`, which any program can write. Two files in Design Chamber's
settings folder make a written or copied decision worthless:

| Attempt | What happens |
|---|---|
| Write an approval into `live.json` | The signature (made with `data-key`) fails, so nothing in the file counts |
| Copy the page to another name or computer | The signature fails |
| Change the query, address, a parameter or its default | The text no longer matches the approval |
| Change the page's project in `artifact-state.json` | The project no longer matches the approval, so no chat is started there and none is messaged |
| Put an older, correctly signed `live.json` back | Its number is lower than the page's in `data-approvals.json`, so its approvals, held rows and "refresh on open" don't count. Its rows, history and cache ages do |

**The counter.** `data-approvals.json` holds one number per page folder name. Every change to the page's approvals, its held
rows or refresh on open raises it **before** `live.json` is written, so no two sets of approvals share a number. The file
on disk is never taken as proof that there was nothing to take back: if it is missing, damaged or not the latest one when
you click, the number is raised and a new file written even when the click itself changes nothing. Putting the hidden file
back then restores nothing; approvals that were only in it ask again. If another window or service raised the number at the
same moment, the click is refused with "try again". If Design Chamber stops between the two writes, the page's sources ask
again. A missing or damaged counter also asks again, for every page. The next number then starts from the clock, above any
used before.

**The honest limit.** The agent runs as you, so one that sets out to can read and write both files in the settings folder.
This stops a careless or misled agent. It is not a wall against a hostile program.

## Refreshing a web address
- **What can start a fetch.** Previewing an address you typed and approved, Approve with Refresh now, and Refresh. Nothing
  else, and there is no timer. Refresh when the page opens counts only when you turned it on: `data.json` has no say, only
  approved addresses past their age, or whose rows are not from the approved text, are loaded, and only with the approved
  values.
- **What is fetched** is read out of the approved text. The approval is checked at the click, again just before the fetch and
  once more before the rows are kept. Take it back or change the address meanwhile, and the rows are not used.
- **Pace.** A second click joins the refresh that is running. The same address is not asked again within 5 seconds. At most 4
  addresses are asked at once, previews included.
- **Where rows go.** `.chamber/data/rows/<source>.json` first, then their check value in the signed `live.json`. If the
  second write fails, the old rows go back. No other place in the page or outside it is written.
- **A failed refresh** keeps the old rows and their age, and the source says why. The history keeps only a short code, never
  an address.
- **An error that answers as if all were well** (status 200) counts as a failed refresh too. JSON is refused where CSV or TSV
  was approved, in the preview as well ("That address answered JSON instead of CSV or TSV. It may be an error message."), and
  so is an answer without a column `data.json` lists for the source ("The rows have no "region" column."). CSV and TSV stand in
  for each other; extra columns, another letter case and a header with no rows are fine. An address read without a header row
  has no names to check, so an answer that leaves every number and date blank is refused instead ("That address answered no
  numbers or dates where this source has them. It may be an error message.").
- **Changed outside.** A rows file that isn't the one Design Chamber signed for is never drawn, checked as good or exported:
  "This data changed outside Design Chamber. Refresh to load it again."
- **Stop** drops the connection. Once the rows are being saved, they finish saving. Changing the designs folder stops every
  refresh, and a restart forgets them.
- **While it loads.** A card whose source has no rows yet says "Loading <source>…" with Stop (Stop all when the run
  covers more sources), the same Stop as in Sources. It offers no "Ask the agent", so a second turn isn't started by
  mistake. This holds for a refresh through the agent too.
- **Age.** The source's own setting, then the page's, then `cacheAge` in `data.json`, then one hour.
- **Not agent writing.** Rows arriving make no version, no "Agent is working" line and no unread mark. Restoring a version
  keeps today's rows. The ZIP holds them as `rows/<source>.json`, and CSV has them too.

## Refreshing through the agent: the refresh chat
- **What can start it.** Refresh, Refresh all, and Approve with Refresh now. Never opening the page, whatever its settings
  say, and there is no schedule: each one is a turn of the user's own agent.
- **One chat per page.** The first refresh starts a chat called "Refresh: <title>" in the page's project, and later ones use
  it again. Its id is kept in the signed `live.json`. A new data page belongs to the project open in
  OpenChamber when it is made. A page with no project (made in a chat without one, say) fails its first refresh with that
  reason and **Link to a project…** on the source's card: it lists the user's OpenChamber projects, and the pick is kept
  on the page. Only the user can link one, never the agent or a file in the folder, and only to a folder that exists.
  When the page's project changes, its refresh chat is forgotten: the next refresh starts one in the new project.
- **Within a project, a new chat only when the old one is gone,** meaning OpenChamber says there is no such chat. A timeout, a refusal or an
  error never starts another.
- **What is sent.** The approved text, read out of the approvals right before it is sent, with the chosen values beside it
  and where to write the rows. Never a row. An approval taken back or a query changed after the click is not run.
- **A busy chat is left alone.** If the agent is working there or waiting for an answer: "The refresh chat is busy. Try again
  when it finishes." Sending would close the question it asked.
- **No answer from OpenChamber** after the message went out: "Couldn't tell if the refresh started. Check the chat." It is not
  sent again, and rows that come within the hour still count.
- **More than one message holds** (60,000 characters): the next goes when the turn has ended and the chat is idle.
- **When it ends.** The page's drop box is looked at once more, then each source without rows fails: "The agent finished
  without writing rows for <source>. Open the chat to see why." The end comes from OpenChamber's turn event. Because events
  can be lost, the chat is also looked at every 3 seconds while a refresh is open.
- **Waiting.** "The agent is waiting for you in chat." when it asked something there. Design Chamber never answers for the
  user. After 5 minutes: "The agent hasn't finished.", with Keep waiting (5 more) and Stop.
- **Stop** ends the refresh at once and stops the turn. Rows that still come within the hour are thrown away.
- **The limit.** OpenChamber takes 60 messages an hour from an extension: "Too many refreshes this hour. Try again later."
- **A restart** forgets running refreshes. The chat is kept.

**The permission.** Starting and using a chat needs OpenChamber's session control permission, and it covers every chat, not
only this one. Design Chamber asks for the smallest form: it can't read what the agent answers and can't answer a permission
or a form. The rule that it only writes to the page's own refresh chat is ours, kept in one file and tested.

## The rows drop box
The agent writes its rows to `incoming/<source>.json` in the page's folder, with a CSV or TSV beside it when there are many.
- **When a file is read.** When it changes, when the service starts, when a refresh turn ends, and every 3 seconds while a
  refresh waits for it. It has to stay the same for a moment first. A file that stops half way is waited for (10 seconds, or
  until the turn ends).
- **What is opened.** Only a plain file named exactly after a source of the page. A link, a folder, another letter case,
  a second file of the same name, a Windows device name, over 20 MB, or a folder of more than 2,000 files is refused.
- **Kept, held or refused** is decided while nothing else can change the page, from the approvals at that moment:

| The rows | What happens |
|---|---|
| Name the approved query, which the page still uses, with the values that were asked for | They replace the old rows |
| Come from a source you never decided about | Shown, marked "Not approved for refresh." Nothing is approved, and approving the source later doesn't vouch for them (below) |
| Name another query, no query, a declined one, or other values | Held for you. The old rows stay |
| Are for a web address or an unknown source, lack a column, or can't be read | Refused. The source says why |
| Answer a refresh you stopped in the last hour | Thrown away |

- **Approving a source doesn't vouch for the rows it already has.** Rows of any other text than the approved one, or that name no
  query, read as out of date: "These rows did not come from the approved text. Refresh to load them again." The same goes for
  held rows you used from another query, and for a web address you changed and approved without loading it.
- **A refused file doesn't end a refresh** while the agent is still at work: it may write the CSV or a better file next, and that
  is judged by the values you asked for. When the turn ends, the source says why its last file was refused.
- **Afterwards.** A file that was kept, held or thrown away is removed, unless newer rows were written meanwhile: those are
  read next. A CSV goes too when it is named after its source. A refused file stays, and is read again when it, its CSV or
  `data.json` changes.
- **Not agent writing.** The drop box makes no version, no "Agent is working" line and no unread mark. A canvas may have a
  folder called `incoming` of its own; there it is an ordinary folder.
- **The honest limit.** Rows only say which query they came from. Design Chamber can't see whether the agent really ran it.

## Held rows
One set per source, in `.chamber/data/held/`; newer ones replace it. The signed `live.json` keeps the query they name.
- **In the window** a source with held rows has **Review rows…**: a drawer with both queries, the differing lines marked
  with a sign and a tone.
- **Use these rows** goes by what you read. The press names the rows, the page's query and whether the review said that using
  them approves that query. If newer rows arrived, the page's query changed, or the approval changed (declined in another
  window), nothing is used and it says "Review them again." The query is approved with them only when it is the one the page
  has now and the review said so.
- **Discard** removes the rows you read, never newer ones. Nothing else changes.
- **Changed outside.** A held file that isn't the one Design Chamber wrote for this very hold can only be discarded.
- **Room.** The held queries of one page may take 512 KB together, so they can't crowd out the approvals. Rows past that are
  refused.

## Rows loaded with other values
A filter that asks the source loads rows for the value you picked, and they stay on the page for every window. The signed
`live.json` keeps every value they were loaded with, so each source's view carries `loadedWith`: name, value, and whether it
differs from the page's usual value. It is empty for a source with no values, and unknown (null) when nothing is loaded, when
used held rows never said, or when an older build loaded them.
- **Exports** say it: a note such as "Orders was loaded with Region: US, not with its usual values.", and in a picture, a PDF
  or a snapshot the filter chip shows the loaded value instead of the default. A CSV has only the note; in the ZIP each
  `rows/<source>.json` lists its values under `params`.
- **A duplicated page** keeps the record with the rows.

## Adding an address by hand
The address is fetched once for the preview, and its answer waits in the designs folder's upload area. Other read options
read that answer again without a new fetch. Add writes the source, your approval and the first rows together: if the rows
can't be saved, the source isn't added. An answer is only ever added as the address it came from ("That address changed
since its preview. Preview it again."). How you had it read (decimal comma, header row) is kept in the signed `live.json`
and used by every later refresh of that address, also when the rows file is lost or changed outside. A changed address is
read afresh.

## Certified queries
A project can keep queries it has checked in `.design-chamber/certified-queries/*.json`, each
`{ "schema": "design-chamber/certified-query@1", "title", "tool", "language", "query", "params" }`. A source through the
agent that matches one exactly (tool, language, query, parameters and their defaults) says "Certified in <project folder>".

It is only a label. The agent can write to that folder, so a certified query still needs your approval. The folder is
only read: at most 200 files of 64 KiB, no links, never inside the Designs folder or on a network share. If it isn't
there, nothing is said.

## Duplicate
Copies the page's files, saved rows, loaded rows, cache ages and history under a new name. It leaves behind `incoming/`,
versions, comments, both chats, held rows, links and files whose names start with a dot. The copy has no approvals unless
"Keep approvals" is ticked. Kept ones are signed again for the new name, and only ones that counted on the original are
kept. It is **Duplicate…** in the page's ⋯ menu.

## Limits and edge cases
- **A version on show** is read from what the version holds: its layout, source files and saved rows. Rows of live sources
  are not kept in versions, so it shows today's, and its answer carries "Shows today's live data". Looking at one never
  fetches, changes or refreshes anything. A stored file that is damaged reads as "can't be read". The service answers this
  (`version` on routes 1 to 4); no window asks for it yet.
- Removing a web source leaves its loaded rows in `.chamber`, so Undo brings them back.
- `live.json` holds up to 4 MB, because a page's choice lists are part of what is approved. An approval that would not fit
  is refused with a sentence and nothing changes; decisions for sources the page no longer has are dropped first to make
  room. Versions up to 0.10.3 read 1 MB and leave a larger file alone.
- The same page folder name under another designs folder shares its number: any change to approvals, held rows or refresh on
  open in one makes the other ask again.
- A `data.json` or `live.json` from a newer version is never approved or written: "Update Design Chamber to change this data
  page."
- A key or counter file that is a link or a folder is never followed or replaced: the change is refused with the reason.
- The key, the counter and the text of a query never reach a log.

## The approval sheet
A dialog on the full-screen page. On the rail and the phone it fills the screen and slides up from the bottom. **Review…** on
a source's card in the [Sources panel](../pages/data-page.md) opens it.

- **What it shows, in order:** the source's name; the tool and the project it runs in, or the address's host with its format and where the rows are
  in the JSON; the columns it returns; warnings; the whole text with numbered lines; each value it can use with its
  limits and default; what Design Chamber can't check. Limits show for dates and numbers only, because a text value is
  never checked against any. Each choice has its own box, so one called "EU, UK" can't pass for two.
- **Nothing in the text can hide.** Characters that can't be seen or that turn the reading direction show as markers like
  ⟨U+202E⟩, and a line says how many there are. That includes the few letters and marks that draw as a blank. Letters stay in the order they were written, right-to-left ones too. Lines
  wrap and nothing is cut. More than 3 blank lines in a row, or more than 40 spaces, fold into a marker that counts them.
- **Approve waits until the end was on screen.** Until then the sheet says so and offers **Go to the end**.
- **One press answers one source.** For 0.6 seconds after a new text appears neither Approve nor Decline takes a press, and
  a key held down counts once. A double click or a held Enter never answers the next source.
- **It looks like it changes data:** a warning says so, and Decline is the filled button with the keyboard on it.
- **An address on this computer** needs its box ticked first.
- **Approve all** shows for two or more. It is on only when each one was read, and never while one of them looks like it
  changes data, is refused or needs a box ticked. The sheet says which one.
- **It changed meanwhile:** the sheet stays open, shows the new text and says so. The new text has to be read again. An
  answer given in another window shows too.
- **Refresh now** is ticked to start with. It loads the web addresses just approved.

## Adding a web address by hand
In the Sources panel, **Add source…** asks which kind: a file, a public web address, or **Through your agent**.

1. Type the address. The format is taken from it and can be changed; JSON also asks where the rows are.
2. The sheet shows exactly what will be fetched. That text is what is hashed and sent. A name in another alphabet reads as
   its real `xn--` name. A key or a sign-in in the address is refused as it is typed.
   **Approve and preview** follows the sheet's rule: it stays off until the end of that text, with where the rows are, was
   on screen, and for 0.6 seconds after the text changes. Enter in the address goes to **Go to the end** when the end is
   out of view, else to the button, and approving takes a new press. Two quick Enters or a held one fetch nothing.
3. **Approve and preview** fetches it once. The first rows show, with the name, header, decimal mark, dates and column
   types to check. Reading it another way fetches nothing again.
4. **Add** puts it on the page. It takes no press for its first 0.6 seconds, because it comes up where Approve and preview
   was. Back or closing throws the answer away and adds nothing.

A failed fetch says why and keeps what was typed.

## Where it lives
Routes 11 to 13 in `src/service/routes/data.ts`; `src/service/data/approvals.ts` (the sheet's answer and the decisions),
`live.ts` (`readPageLive` reads with no service running; `updateLive` is the only writer and raises the counter by
itself), `approval-counter.ts`, `key.ts`; routes 6, 7 and 15 to 18 with `refresh.ts` (the only caller of `fetch-source.ts`),
`ingest.ts` (the drop box, and route 14 for held rows), `agent-refresh.ts` (the refresh chat, the only caller of the session calls in `src/service/host-calls.ts`; the message is
`src/shared/agent/data-refresh-request.ts`), `certified.ts` (the label), `duplicate.ts` (route 23), `accept-rows.ts` (rows and their check value), `version-files.ts` (a version on show) and `sources.ts` (adding by hand); the rules in `src/shared/data/approval.ts`. Tests:
`test/service/data/approvals.test.ts`, `key-and-names.test.ts`, `refresh.test.ts`, `agent-refresh.test.ts`, `ingest.test.ts`, `certified-duplicate.test.ts`.

The sheet: `src/ui/data/approval-sheet.ts`; adding an address: `src/ui/data/add-source.ts`; their rules and words:
`src/ui/model/data-approval-model.ts`; styles: `src/ui/styles/data-live.css`. Checked by
`test/ui/data/data-approval-model.test.ts` and the visual scenario `test/ui/visual/scenarios/data-approval.mjs`.
