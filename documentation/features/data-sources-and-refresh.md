# Live data sources: approving and refreshing

**What it does:** a data page can get rows from a web address, or from a query the user's own agent runs. Neither runs
until the user has read it word for word and approved it. This page describes what is built so far: approvals. Fetching,
the refresh chat and held rows come with their own packages (Phase 5), and until then these sources are not offered.

## Approving a source
- **What is approved.** The exact query and its tool and language, or the exact address, format and JSON path, with every
  parameter, its limits **and its default**. A title, a description, a column, a connector's name or a link is not part
  of it. Different line endings and spaces at the end of a line don't matter. Any other change does.
- **The sheet shows what would run.** Its text is read back out of the text being approved, not out of `data.json`.
- **A decision names what the user read.** If the agent changed the query while the sheet was open, the answer is "The
  query changed while you were reviewing it. Review it again." and nothing in that request is saved.
- **States.** Pending (never decided), approved, declined, changed (decided for another text; it asks again).
- **Repeating is safe.** Approving or declining the same text twice changes nothing and adds no second history line.
- **Remove approval** forgets the decision and keeps the rows already loaded.
- **Refresh now** answers "Not built yet." and saves nothing until refreshing is built.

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

## Limits and edge cases
- `live.json` holds up to 4 MB, because a page's choice lists are part of what is approved. An approval that would not fit
  is refused with a sentence and nothing changes; decisions for sources the page no longer has are dropped first to make
  room. Versions up to 0.10.3 read 1 MB and leave a larger file alone.
- The same page folder name under another designs folder shares its number: any change to approvals, held rows or refresh on
  open in one makes the other ask again.
- A `data.json` or `live.json` from a newer version is never approved or written: "Update Design Chamber to change this data
  page."
- A key or counter file that is a link or a folder is never followed or replaced: the change is refused with the reason.
- The key, the counter and the text of a query never reach a log.

## Where it lives
Routes 11 to 13 in `src/service/routes/data.ts`; `src/service/data/approvals.ts` (the sheet's answer and the decisions),
`live.ts` (`readPageLive` reads with no service running; `updateLive` is the only writer and raises the counter by
itself), `approval-counter.ts`, `key.ts`; the rules in `src/shared/data/approval.ts`. Tests:
`test/service/data/approvals.test.ts`, `key-and-names.test.ts`.
