# Phase 5: live data and data depth, the build plan

Written 2026-12-22 against `dev` at `1aba6611` (v0.10.3). Size L, split into 21 tasks of size M or S.

**What gets built.** Live sources: a public web address (D4), a query run by the user's agent (D5), certified queries
(D9). Data depth: filters and visible formulas (D2), saved rows, hand edits and comments (D3), XLSX import (D10).

**What this file is.** The specs still hold the design: `phase-4-data.md` (what and why) and
`phase-4-data-technical.md` (how, cited here as AD-D1 to AD-D24). This plan says what in them is out of date, what is
already built, who builds what in which order, and what changes in the threat model. **Where this plan and the specs
disagree, this plan wins.** Out of scope: linking a data page to a design system (KI-423).

---

## 1. What is already built

### On `dev`

- All 23 data routes are typed in `src/shared/api.ts`. Eleven work. Twelve answer "Not built yet.": 11 to 18
  (approvals, held rows, refresh) and 20 to 23 (hand edits, saved rows, their undo, duplicate).
- The live state file with its signature (`src/service/data/live.ts`, `key.ts`), settings route 19, the rows envelope
  parser (`src/shared/data/rows.ts`, `parseRowsEnvelope`), and every `DATA_*` limit the live work needs.
- The `data-web` and `data-agent` line filter for the agent guide (`src/shared/agent/type-filter.ts`), and the guide's
  text for both. Adding a kind to `DATA_SOURCE_KINDS_SHIPPED` (`src/shared/data/types.ts:74`) turns its lines on.
- Page capture's address policy (`src/service/capture/address-policy.ts`), which the web source reuses.

### On `feat/p4-6c-data-depth` (never merged)

Much of the data depth work is done there: 12 commits, `e7ecce16^..93d116b8`, 51 files, about 6,000 added lines.

| Piece | State on the branch |
|---|---|
| D2 filter bar, phone sheet, click to filter, Reset, formula card | Built with tests and a harness scenario |
| D3 service: routes 20 to 22, `saved-ops.ts`, `edit-ops.ts`, `anchor.ts`, Send comments, the edit ledger | Built with tests, fakes and `features/saved-rows.md` |
| D3 screens: saved table, part editing, comment pins | Not built |
| D3 route 23, duplicate | Not built |
| D10 XLSX | Only the zip layer, `src/service/data/xlsx/zip-read.ts`, marked untested |

**Never merge that branch.** It forks from old history (818 commits behind `dev`). Cherry-pick the commits. A trial on
`1aba6611` applied 9 of 12 cleanly. The other three:

| Commit | Conflicts |
|---|---|
| `d2a87c17` routes 20 to 22 | `src/service/routes/data.ts`: 1, a header comment |
| `3d705bbc` docs | `documentation/README.md`: 1, `documentation/features/data-pages.md`: 3 |
| `36f4df11` filters | `src/ui/data/data-view.ts`: 9, `src/ui/model/data-view-model.ts`: 2, `test/ui/visual/fake-data.ts`: 4, `documentation/pages/data-page.md`: 1 |

No gates were run on the trial result.

---

## 2. What is stale or wrong in the specs

| # | The spec says | Today | Do this |
|---|---|---|---|
| S1 | AD-D9: the capture work exports `resolveChecked` | It doesn't exist. The function is `judgeConnection` | Look up, judge with `judgeConnection`, then connect to the judged address |
| S2 | AD-D9: put the check inside the request's `lookup` | **Node never calls `lookup` when the host is an IP address** (run on Node 26: zero calls). `http://169.254.169.254/` would go straight through | Judge before every connection, never only inside `lookup` (§5.1) |
| S3 | AD-D8: the approved text holds a parameter's name, type and limits | `Param` also has a `default`, left out of the approved text. The agent could change what runs after approval without asking again | The default joins the approved text and is shown on the sheet (§5.2) |
| S4 | AD-D8: the signature makes an approval unforgeable by a file write | An older, correctly signed `live.json` put back brings a removed approval to life | Add the approval counter (§5.2) |
| S5 | `live.ts` carries approvals, rows, held rows and the chat | They are cast without checking | T7 writes a parser for each before anything reads them |
| S6 | AD-D10: refresh turns reach us through `turn-events.ts` | It stops at chats no design is linked to, and refresh chats are linked to none | T16 adds a hook before the `index.bySession` check |
| S7 | AD-D10 step 1: the watcher reports `incoming/` | It arrives inside the ordinary `files` event, and a machine without a live watcher sees nested files only about every 30 seconds | T17 takes `incoming/` out of `files`, and polls the expected files while a run is open |
| S8 | Mocks: the user adds a web address by hand | Route 7 needs an `uploadId`, so there is no way in | T1 widens routes 6 and 7 (§4.1) |
| S9 | Refusal sentences come from the capture policy | They say "can't be captured" | The web source maps the policy's `rule` to its own words |
| S10 | Build plan: "routes 11 to 19 stay stubs" | Route 19 works | Nothing |
| S11 | Route totals of 125, 148 and 172 | 172 on `dev`, 175 once `feat/canvas-tools` lands | This plan adds no route. Never change the count |
| S12 | `fake-services.ts` holds the data fakes | They are in `src/guest/fakes/data.ts` | Live fakes go in a new `src/guest/fakes/data-live.ts` |
| S13 | Styles go in `styles.css` | Each area has its own file | New: `data-live.css`, `data-saved.css`, `data-pins.css` in `src/ui/styles/` |
| S14 | SDK 2.7 wording | 2.8.1 is pinned, `engines` is `>=2.8.0`, and that already has `sessionControl` | No version change |
| S15 | AD-D9: network errors mean "You're offline" | Correct, but a proxy-only network also fails here | Say "Couldn't reach <host>." unless the window reports offline |

### Branches about to land

`feat/rail-full`, `feat/canvas-tools` and `feat/whiteboard-extras` barely touch data. In the data UI they change only
`src/ui/data/data-present.ts` (a laser pointer). They also change `api.ts`, `limits.ts`, `types.ts` and
`test/service/p4-stub-routes.test.ts`, and `feat/canvas-tools` changes `compose.ts` and `test/shared/api.test.ts`.

- **Land them on `dev` before T1 if they are ready.** If not, start anyway: T1's edits stay inside the Data sections.
- Only T14 may edit `data-present.ts`, and only after `feat/rail-full` has landed.
- The "watch the agent build" work will also want `watch.ts` and `data-view.ts`. The lead keeps it apart from T17, T6,
  T13 and T18.
- Known issue numbers reach KI-584 on `feat/rail-full`. Take the next free number at merge time.

---

## 3. Order and ownership

At most 5 agents run at once. Every task ends with its own narrow tests; the lead runs all four gates after each wave.

| Wave | Tasks that run together | Starts when |
|---|---|---|
| 1 | **T1, T2, T3, T4, T5** | Now |
| 2 | T6, T7, T8, T9, T10 | T1, T2, T3 (T8 also T5) |
| 3 | T11, T12, T14, T15 | T6, T7, T10 (T12 also T4) |
| 4 | T13, T16, T17, T19 | T11, T12 |
| 5 | T18, then T20 | T13, T15, T16, T17 |
| 6 | T21 | Everything |

**Three pull requests into `dev`**, each usable on its own:

1. **Depth**: T2, T5, T6, T8, T9, T11, T13, T14. No new permission, no network.
2. **Web addresses**: T1, T3, T4, T7, T10, T12, T15, the web half of T20, and duplicate from T19.
3. **Through the agent**: T16, T17, T18, the rest of T19 and T20. This is the one that asks users to approve again.

T1 lands first, in whichever pull request opens first.

### Files more than one task touches, in order

| File | Order |
|---|---|
| `src/shared/api.ts`, `limits.ts`, `types.ts`, `data/types.ts`, `src/service/context.ts` | T2 (its two limits), then T1 only |
| `src/service/routes/data.ts` | T2, T7, T8, T12, T17, T19 |
| `src/service/data/page.ts` | T7, T12, T17, T19 |
| `src/service/data/sources.ts` | T2, T8, T12 |
| `src/service/data/live.ts` | T7 only |
| `src/service/compose.ts` | T12, T16, T17 |
| `src/service/watch.ts` | T17 only |
| `src/guest/fakes/data.ts` | T2, T8. Live routes go in `data-live.ts` |
| `src/guest/fakes/data-live.ts` | T1 creates it, then T12, T16, T17 |
| `src/ui/data/data-view.ts` | T6, T11, T13, T15, T18. T15 starts on the panel in wave 3 and adds its few lines here after T13 |
| `src/ui/data/sources-panel.ts` | T10 (one button), T15, T18 |
| `src/ui/data/import-preview.ts` | T9 only. T10 uses it as it is |
| `test/service/p4-stub-routes.test.ts`, `called-routes-built.test.ts` | Each task that builds a route takes it off the lists |

To keep `routes/data.ts` short, T7, T12 and T17 put handlers in their own service files and add only the registration
lines there. T7 and T8 overlap in wave 2: T7 commits its lines first.

---

## 4. Shared shapes (T1 fixes these, so everyone can start)

### 4.1 Adding a web address by hand

The user types an address, sees exactly what will be fetched, approves, checks the preview, then adds it.

- `DataPreviewBody` gains `web?: { url, format, jsonPath?, hash, allowLoopback? }`, never together with `uploadId` or
  `dataset`. `hash` is the approved text's hash, so what the user saw is what is fetched.
- `DataPreviewResponse` gains `uploadId?: string`: the answer is staged like an uploaded file (`staged-uploads.ts`),
  with the hash it was fetched for. Cancelling leaves nothing in the page.
- `AddDataSourceBody` gains `web?: { url, format, jsonPath?, hash, allowLoopback? }`. The staged file must carry the
  same hash, else 409. The service writes the source into `data.json`, records the approval, and accepts the staged rows
  as the first load.

Agent queries are not typed by hand (Choice 1).

### 4.2 Live state

`DataLive` gains `seq: number` (absent reads as 0). `approvals[id]` and `held[id]` keep their shape; their `canonical`
text now includes parameter defaults. `DATA_LIVE_SCHEMA` stays `@1`: v0.10.3 carries unknown keys through a write.

### 4.3 Pure functions

```
approval.ts
  canonicalSource(source: web | agent) -> { text, hash }
  visibleQueryText(text) -> lines of { text | marker }
  looksLikeWrite(source) -> boolean
  addressCarriesKey(url) -> boolean
  fillAddress(url, params, values) -> url | refusal
ingest-decision.ts
  decideIngest(envelope, dataset, live, openRuns, tombstones) -> accept | hold | reject | discard, with a reason
data-refresh-request.ts
  buildDataRefreshRequest({ runId, title, folder, approved[], values }) -> batches of text
```

### 4.4 Service modules

```
fetch-source.ts
  fetchSource({ url, format, loopback, signal }, { lookup, connect, ownPorts, now })
    -> { ok, bytes, finalHost } | { ok: false, code, message }
accept-rows.ts
  acceptRows(slug, dataset, rows, { by, hash, run, startedBy }) -> recorded | refused
refresh.ts
  start(slug, body) / list(slug) / stop(slug, runId) / wait(slug, runId)
HostCalls gains startSession, sendToSession, sessionStatus, stopSession
  each answers a result code, never throws, never logs the text or the token
ingest.ts
  ingestNow(slug) -> settled       T16 calls it when a turn ends; T17 builds it
TurnEvents gains onSession(listener), called for every top-level chat before the linked-design check
```

---

## 5. Threat model, checked again

Unchanged and still right: the bearer check before every route, no route or token for a design frame, no credential
field anywhere, no row value in a request to the agent, rows files checked by hash, no timer that starts a run. No
sandbox or CSP changes in this plan. All new screens are our own code drawing text with `textContent`.

### 5.1 Outbound requests (T4)

This is the second place the service reaches the internet, after page capture. Rules for **every hop, the first one and
each redirect**:

1. Parse with `checkCaptureUrl`. No user name or password in the address.
2. The host is an IP: use it as the only answer. Otherwise look it up once and take **all** answers.
3. `judgeConnection` on those answers. One private answer refuses the lot.
4. Connect only to the judged addresses, by passing them back through a pinned `lookup`. Node 20 and later asks
   `lookup` for **all** addresses (`all: true`), so the pinned function must answer a list. TLS still checks the
   certificate against the host name.
5. After connecting, compare `socket.remoteAddress` with the judged list. Anything else closes the socket.
6. Redirects are followed by hand, at most 5, never from https to http.

| Attack | Answer |
|---|---|
| A private or metadata address, in any spelling | Step 3, with page capture's own test list |
| DNS rebinding | One lookup per hop, connect to what was judged, step 5 as the backstop |
| Redirect inward | Steps 1 to 5 again on each hop |
| Localhost used to reach another local program | Only the exact host and port the user confirmed. Always refused: our own port and the port in `OPENCHAMBER_HOST_CALLBACK_URL`. A redirect from a public address to localhost is refused even when that localhost address is approved elsewhere |
| Data smuggled out in the address | Values go only into query values, through `encodeURIComponent`. On open, only the approved defaults are sent, never a filter value from `data.json` |
| A key in the address | `addressCarriesKey` refuses it before the sheet. It does **not** run on redirects, because signed download links are normal there; a redirect's address is never stored, logged or shown, only its host |
| Huge or endless answers | 20 MiB raw and 20 MiB unpacked, counted while streaming; 10 s to connect, 20 s in total |

The request sends `User-Agent: DesignChamber`, `Accept`, `Accept-Encoding` and `Host`. No cookie, sign-in or referrer.

### 5.2 Approvals an agent can't forge (T3, T7)

| Attempt | Answer |
|---|---|
| Write an approval into `live.json` | The signature fails, so it reads as none |
| Copy the folder to another name or computer | The signature fails |
| Change the query, address, parameter **or default** | The hash differs: "Query changed: approve to refresh" |
| Change it while the sheet is open | Approve carries the hash the user saw: 409 |
| **Put back an older signed `live.json`** | The approval counter |
| Hide text in the query | Invisible characters are drawn as markers, lines wrap and are numbered |
| Say "approved" in chat, or add a certified file | Neither is an approval. Only routes 12 and 14, and adding by hand (§4.1), record one |

**The approval counter.** `<settings folder>/data-approvals.json`, beside `data-key` and mode 0600, holds one number per
page folder name. Declining, removing an approval, discarding held rows, or turning off refresh on open raises the
number there first, then writes `live.json` with the same `seq`. When `live.json` has a lower `seq`, its approvals,
held rows and refresh-on-open setting are ignored; its rows and history still count. A crash between the two writes
therefore asks again and never approves. A missing or damaged counter file reads as "ask again" for every page that has
approvals. A page's entry is written by its first approval, so a missing entry also means "ask again".

**The honest limit stays, and the docs must say it.** The agent runs as the user, so one that sets out to can read the
key and counter files. This stops a careless or misled agent, not a hostile program.

### 5.3 The `sessionControl` permission (T16)

`contributes.sessionControl` is exactly `{}`: no reading of answers, no answering of permissions.

**What the user sees.** OpenChamber's approval dialog gains the line "Start sessions and send messages" with "Its
service can start a session, send a message, retry a failed turn, or stop a running one on its own, with no window
open." The button reads "Allow and enable".

**After the update, all of Design Chamber is off until they press it.** OpenChamber runs an extension's service only when
every permission it asks for is granted (`isGuestApproved`). There is no partial approval, so declining means staying
on the old version. The release note must open with this. It also applies to anyone running `dev`.

**What the permission allows and we don't do.** It covers every chat. Our code sends only:

- to the chat recorded in the signed `live.json` for that page, or a new one it starts;
- text from `buildDataRefreshRequest` and nothing else;
- after a click that reached route 12 or 15;
- when that chat is idle. Sending to a waiting chat closes the question the agent asked, so `waiting` is refused.

`HostCalls` is the only file that may call `sessions.*`, checked by a source scan test.

### 5.4 Agent rows (T17)

`incoming/` is untrusted. Links, folders and oversized files are refused; the file name must be a dataset id in the
page. Design Chamber can check that rows name the approved query, never that the agent ran it. The screen says "The
agent reported running the approved query".

### 5.5 XLSX (T5)

A workbook is untrusted. Entries open only by exact name, nothing from it is written to disk, every inflated byte is
counted against the caps, `<!DOCTYPE` and `<!ENTITY` are refused, and formulas, macros and outside links are never read.

---

## 6. Tasks

Models follow protocol §3. "Red test" is the change that must make a named test fail before the task is done.

### T1 Contracts (M · High)
**Agent:** main agent · **Depends on:** nothing · **Blocks:** T7, T10, T12, T14, T15, T16
**Files:** `src/shared/api.ts` (§4.1, and optional `filters` on the `data-html` export for T14), `src/shared/data/types.ts` (`seq`), `src/shared/limits.ts` (the counter file's
size cap), `src/service/context.ts` (`HostCalls`), `src/service/host-calls.ts` (new calls answer `unavailable` for now),
`src/guest/fakes/data-live.ts` (new: every dataset status, run state and approval state in §4), `docs/SPEC.md`
**Acceptance:**
- [ ] The route count does not change.
- [ ] The fakes can show every `DatasetStatus` and `RefreshRunState`, so T10, T15 and T18 need no service.
- [ ] `docs/SPEC.md` names the second outbound path, the counter file and the coming permission.
**Docs:** none (nothing the user sees yet).

### T2 Land the finished data depth service work (M · High)
**Agent:** backend-developer, Opus high (writes under Documents) · **Depends on:** nothing · **Blocks:** T6, T7, T8, T11
**Files:** cherry-pick in order: `e7ecce16 1975bec3 17e82561 d2a87c17 3b47aff4 0afd7fa4 5d2c00fc 7cdad260 3d705bbc
fa475d24`. Leave `36f4df11` for T6 and `93d116b8` for T5.
**Acceptance:**
- [ ] Routes 20 to 22 answer for real, and the stub lists drop by three.
- [ ] The full diff is reviewed as new code: that branch never had a final QA round on this base.
- [ ] Two writers at once, the user and the agent, end in a 409 with nothing lost.
- [ ] Writes refuse links, newer files and a `saved/` folder that is a link.
**Tests:** the branch's own, plus all four gates. Red test: write saved rows without comparing the hash.
**Docs:** `features/saved-rows.md`, `features/data-pages.md`, `documentation/README.md`.

### T3 Approval rules (M · High)
**Agent:** backend-developer, Opus high · **Depends on:** nothing · **Blocks:** T7, T10, T17
**Files (all new):** `src/shared/data/approval.ts`, `src/shared/data/ingest-decision.ts`,
`src/shared/agent/data-refresh-request.ts`, their tests
**Description:** the pure functions in §4.3, per AD-D8 and AD-D10 with S3's fix.
**Acceptance:**
- [ ] Changing a parameter's default changes the hash. Changing a title, description, column or link does not.
- [ ] Line ending and trailing space changes keep the hash; one changed character does not.
- [ ] Rows that carry parameters but match no open run are accepted only when every value equals the approved default;
      otherwise they are held.
- [ ] The request is built from approvals, never `data.json`, holds no row value and stays within 60,000 characters a
      batch. A query containing `~~~` cannot close its own block: the fence grows past the longest run in the text.
- [ ] A column named like an instruction travels only inside the JSON list.
**Tests:** `approval.test.ts`, `ingest-decision.test.ts`, `data-refresh-request.test.ts`. Red tests: leave out the
default; accept on a hash mismatch.
**Docs:** none.

### T4 Safe web fetch (M · High)
**Agent:** backend-developer, Opus high; QA on Fable medium from round 1 · **Depends on:** nothing · **Blocks:** T12
**Files (new):** `src/service/data/fetch-source.ts`, `test/service/data/fetch-source.test.ts`. Reads
`address-policy.ts` and does not change it.
**Acceptance:** §5.1, every step and every row of its table, and:
- [ ] An IP address in the URL is judged: `http://169.254.169.254/`, `http://[::1]/`, `http://2130706433/`,
      `http://0x7f.1/`, `http://[::ffff:10.0.0.1]/`.
- [ ] A web page, a sign-in page, a non-2xx status and an empty body each get their own plain sentence.
- [ ] No sentence says "captured". No address or query value reaches a log.
- [ ] Works with `all: true` lookups, and tries the next judged address when the first refuses.
- [ ] `NODE_USE_ENV_PROXY` does not route the request around the check.
**Tests:** a local server that records headers, a fake lookup that changes its answer, a redirect chain, a gzip bomb.
Red tests: judge only inside `lookup`; look up twice; let Node follow redirects.
**Docs:** none.

### T5 XLSX reader (M · Med)
**Agent:** backend-developer, Opus high; QA on Fable medium · **Depends on:** nothing · **Blocks:** T8
**Files:** cherry-pick `93d116b8`, then `src/service/data/xlsx/{xml,workbook,sheet,styles}.ts` (new),
`test/service/data/xlsx.test.ts` (new) with small fixtures made by Excel, LibreOffice and Google Sheets
**Description:** AD-D5. The existing zip layer has no tests, so test it first and change it where they fail.
**Acceptance:**
- [ ] Values from shared strings, inline strings, numbers, both date systems and yes/no cells. A formula gives its saved
      value; an error cell is blank and counted.
- [ ] Refused with a plain sentence: a password, macros, zip64, a doctype, a wrong declared size, too many entries.
- [ ] Every cap in `DATA_XLSX_*` has a test one past the limit.
- [ ] A 50 MB workbook does not block other requests: the reader yields.
- [ ] The rows end in the same table builder the CSV reader uses.
**Red tests:** trust the declared size; expand an entity.
**Docs:** none.

### T6 Filters and formulas on the page (M · Med)
**Agent:** ui-ux-developer, Opus high (16 conflict spots in changed code) · **Depends on:** T2 · **Blocks:** T11, T14
**Files:** cherry-pick `36f4df11`: `src/ui/data/{filters-bar,filters-sheet,formula-card,data-view,part-card,trace-card}.ts`,
`src/ui/model/data-filters-model.ts`, `data-view-model.ts`, `src/ui/styles/data-filters.css`, the harness scenario
**Description:** take `dev`'s `data-view.ts` as the base and add the filter work to it, not the other way round.
**Acceptance:**
- [ ] Matches the mocks `data-filter`, `data-formula` and `phone-filter`: chips, click to filter, click again to undo,
      Reset, "Filters (2)" on the phone.
- [ ] Story, Present, exports, read aloud and Continue in chat still work as on `dev` today.
- [ ] Every number follows the filters, and one that can't be worked out says "n/a" and why.
- [ ] Filters come back when the page is opened again. They are kept for this user, never in the page's files.
**Tests:** the model tests, `data-filters.mjs` and the existing data scenarios at 320, 480 and 1400, dark and light.
**Docs:** `pages/data-page.md`, `features/data-pages.md`.

### T7 Approvals service (M · High)
**Agent:** backend-developer, Opus high; QA on Fable medium · **Depends on:** T1, T2, T3 · **Blocks:** T12, T17, T19
**Files:** `src/service/data/live.ts`, `src/service/data/approvals.ts` (new), `src/service/data/approval-counter.ts`
(new), `src/service/data/page.ts`, `src/service/routes/data.ts` (routes 11 to 13)
**Acceptance:**
- [ ] Approvals, rows, held rows and the refresh chat each have a parser. A malformed entry is dropped alone.
- [ ] §5.2, every row, including the replay: approve, copy `live.json`, remove the approval, put the copy back: not
      approved.
- [ ] Approve and Decline are safe to repeat. A hash that no longer matches is a 409 and changes nothing.
- [ ] `refreshNow` answers "Not built yet." until T12.
- [ ] The counter file is written whole then renamed, never followed when it is a link, and `DC_SETTINGS_PATH` moves it.
- [ ] `dc check` reads it, and works with no service running.
- [ ] The key, the counter and query text never reach a log.
**Red tests:** skip the signature; skip the counter; raise the counter after `live.json` instead of before.
**Docs:** `features/data-sources-and-refresh.md` (new), `features/local-service.md`.

### T8 XLSX import, service side (M · Med)
**Agent:** backend-developer, Sonnet high · **Depends on:** T2, T5 · **Blocks:** nothing
**Files:** `src/service/data/sources.ts`, `src/shared/data/sniff.ts`, `src/shared/data/source-names.ts`,
`src/service/routes/data.ts` (routes 6 to 8), `src/guest/fakes/data.ts`
**Acceptance:**
- [ ] Preview lists sheets with visible ones first, and reads the chosen one. Hidden sheets are marked.
- [ ] The sheet's name is stored in `source.sheet`. Replacing the file with one that lacks that sheet asks again.
- [ ] `.xls`, `.xlsm` and `.xlsb` keep "Save it as CSV first, then add it."
- [ ] A zip that is not a workbook is refused by content, whatever its name.
- [ ] A page with an XLSX source opens in v0.10.3 with that source shown as unreadable, not a broken page.
**Docs:** `features/data-pages.md`.

### T9 Sheet picker (S · Med)
**Agent:** ui-ux-developer, Sonnet high · **Depends on:** nothing, it waits only for a free slot · **Blocks:** nothing
**Files:** `src/ui/data/import-preview.ts`, `data-new.ts`, `data-upload.ts`, its model, `test/ui/visual/fake-data.ts`
**Acceptance:**
- [ ] Matches the mock `data-xlsx`: "Which sheet?", rows and columns for each, the picked one marked, the same preview.
- [ ] One sheet: no question. Changing sheets keeps the file and resets the column types.
- [ ] Works by keyboard, at 320, and on the phone.
**Docs:** `pages/data-page.md`.

### T10 Approval sheet and Add a web address (M · High)
**Agent:** ui-ux-developer, Opus high (what the user reads here is the safety check) · **Depends on:** T1, T3
**Blocks:** T15
**Files:** `src/ui/data/approval-sheet.ts`, `src/ui/data/add-source.ts` (new), `src/ui/model/data-approval-model.ts` (new),
`src/ui/styles/data-live.css` (new), one button in `sources-panel.ts`
**Acceptance:**
- [ ] Matches `data-add`, `data-approve` and `phone-approve`. The whole text shows, wrapped and numbered, with markers for
      invisible characters. On the phone the sheet fills the screen.
- [ ] Each parameter shows its limits **and its default**.
- [ ] A query that looks like a write shows the warning, and Decline is the default button. A tool call or script says
      Design Chamber can't read what it does.
- [ ] Approve all is available only after every query has been opened once.
- [ ] A changed query during review keeps the sheet open, shows the new text and says so.
- [ ] "Through your agent" opens the chat with a starting message. Until T16 lands it is hidden.
- [ ] Colours come from `--oc-*` and `--oc-sdk-*` tokens: warning for the write hint, and no new colour.
**Tests:** model tests, a hostile fixture (bidi, zero width, 20,000 characters), scenario `data-approval.mjs`.
**Docs:** `features/data-sources-and-refresh.md`, `pages/data-page.md`.

### T11 Saved rows table (M · Med)
**Agent:** ui-ux-developer, Sonnet high · **Depends on:** T2, T6 · **Blocks:** T13
**Files:** `src/ui/data/saved-table.ts` (new), its model (new), `src/ui/styles/data-saved.css` (new), `data-view.ts` (mount)
**Acceptance:**
- [ ] Matches `data-rows`: Add row, click a cell and type, a control per column type, delete with Undo for 30 seconds.
- [ ] A 409 keeps what the user typed and shows the agent's version beside it.
- [ ] With the service down the typed value stays in the cell and is sent when it returns.
- [ ] Charts and formulas that use the rows follow at once. At 5,000 rows, Add row says why it is off.
- [ ] Full keyboard use: arrows, Enter, Escape. The phone edits a row in a sheet.
**Docs:** `features/saved-rows.md`.

### T12 Web refresh service (M · High)
**Agent:** backend-developer, Opus high; QA on Fable medium · **Depends on:** T4, T7 · **Blocks:** T16
**Files:** `src/service/data/refresh.ts`, `accept-rows.ts` (new), `store.ts`, `engine.ts`, `page.ts`, `export-zip.ts`,
`sources.ts`, `src/service/routes/data.ts` (6, 7, 12, 15 to 18), `src/service/compose.ts`, `src/guest/fakes/data-live.ts`
**Description:** AD-D9 and AD-D11, adding an address by hand (§4.1), and live rows as a source the engine, check and
exports can read.
**Acceptance:**
- [ ] Only route 6 with `web`, route 12 with `refreshNow`, and route 15 can cause a fetch. An hour on a fake clock with
      no route call makes no request.
- [ ] `reason: 'open'` fetches only approved, stale web sources with the setting on, and sends approved defaults only.
- [ ] A second click joins the running refresh. No repeat within 5 seconds. At most 4 fetches at once.
- [ ] A failed refresh keeps the old rows and their age.
- [ ] Rows are written first, then `live.json`. A rows file changed by hand shows "This data changed outside Design
      Chamber." and is never drawn, in the window or by `dc check`.
- [ ] Stop drops the connection. A changed designs folder stops every run.
- [ ] The ZIP and CSV exports hold the live rows. A version shows today's live rows and says so.
- [ ] Rows arriving are not agent writing: no version, no "Agent is working", no unread mark.
- [ ] `web` joins `DATA_SOURCE_KINDS_SHIPPED` in T20's commit, not here.
**Red tests:** start a run from a timer; read `refreshOnOpen` from `data.json`.
**Docs:** `features/data-sources-and-refresh.md`, `local-service.md`.

### T13 Edit parts and comment by hand (M · Med)
**Agent:** ui-ux-developer, Sonnet high · **Depends on:** T11 · **Blocks:** T18
**Files:** `src/ui/data/pin-layer.ts` (new), `part-menu.ts`, `part-card.ts`, `data-view.ts`, `src/ui/styles/data-pins.css` (new)
**Acceptance:**
- [ ] Matches `data-edit`: double-click a title or caption; the menu has Show as, Hide part, Move up, Move down, Comment,
      Download data (CSV) and Ask the agent. Double-click has a menu twin, Rename, for keyboard and touch.
- [ ] Show as offers only kinds that fit the data. A hidden part can be brought back from the page's menu.
- [ ] A pin stays on "March, EU" when a bar chart becomes a line. When that point is gone it sits on the part and says
      "moved".
- [ ] A comment typed when the agent rewrites the page is kept.
- [ ] Send comments lists each comment with its part, point and current value.
**Docs:** `features/saved-rows.md`, `pages/data-page.md`.

### T14 Filters in story, Present and exports (M · Low)
**Agent:** ui-ux-developer, Sonnet high (named lane exception for `src/service/data/export-view.ts`) · **Depends on:** T6 and
`feat/rail-full` on `dev`
**Files:** `story-view.ts`, `data-present.ts`, `src/ui/model/data-story-model.ts`, `data-export-model.ts`,
`src/service/data/export-view.ts`. The `data-html` export's `filters` come from T1.
**Acceptance:**
- [ ] A step's own filters apply on that step and show as chips.
- [ ] Export offers "With the filters I see" and "The whole page". PNG, PDF, the snapshot and a part's CSV print the
      filters used. The snapshot stays a picture (KI-420 stays open).
- [ ] A dataset's CSV is always the whole table.
**Docs:** `features/data-story-and-read-aloud.md`, `features/data-pages.md`.

### T15 Live sources panel (M · High)
**Agent:** ui-ux-developer, Opus high · **Depends on:** T1, T10 (its `data-view.ts` lines: T13) · **Blocks:** T18
**Files:** `src/ui/data/sources-panel.ts`, `data-view.ts` (Stale and as-of chips), `src/ui/model/data-sources-model.ts`,
`data-live.css`
**Acceptance:**
- [ ] Matches `data-refresh`: each source says its kind, age and state in words, with one action. Refresh all skips what
      can't run and says why.
- [ ] Every `DatasetStatus` has its sentence and its way forward. None is shown by colour alone.
- [ ] Old numbers stay visible while refreshing or after a failure, with their age.
- [ ] Refresh on open is off by default and named for web addresses only. Cache age per page and per source.
- [ ] The one-time line about rows being saved in the page's folder shows on the first live source.
- [ ] No refresh call on mount, scroll, filter or theme change, except the open rule. A spy test proves it.
- [ ] Offline says "You're offline. Showing data from 09:14."
**Tests:** model tests, scenario `data-sources.mjs` for every state at 320, 480, 1400 and 390, dark and light.
**Docs:** `pages/data-page.md`, `features/phone.md`.

### T16 The refresh chat (M · High)
**Agent:** backend-developer, Opus high; QA on Fable medium · **Depends on:** T3, T12 · **Blocks:** T18
**Files:** `src/service/data/agent-refresh.ts` (new), `host-calls.ts`, `turn-events.ts`, `compose.ts`,
`src/guest/fakes/data-live.ts`; `package.json` and `test/manifest.test.ts` by the main agent, in the same commit
**Acceptance:** §5.3 and AD-D10 steps 1 to 9, and:
- [ ] The first refresh starts "Refresh: <title>"; the next one reuses it. A new chat starts **only** when OpenChamber says
      the old one is gone, never on a timeout or another error.
- [ ] A start that times out is not sent again: "Couldn't tell if the refresh started. Check the chat." Rows that
      arrive for it still count.
- [ ] A busy or waiting chat is refused with Open chat.
- [ ] Stop marks the run stopped itself, because a stopped turn sends no `turn-finished`.
- [ ] A finished turn without rows fails that source and says so. The end-of-turn check runs one last pass over
      `incoming/` first, so a slow watcher does not cause a false failure.
- [ ] The host's limit of 60 messages an hour gives a plain sentence.
- [ ] Agent queries never run on open. The manifest holds `sessionControl` as exactly `{}`.
**Red tests:** start a new chat every time; send while waiting; add `content: true`.
**Docs:** `features/data-sources-and-refresh.md`, `local-service.md`.

### T17 The rows drop box and held rows (M · High)
**Agent:** backend-developer, Opus high; QA on Fable medium · **Depends on:** T3, T7, T12 (`accept-rows.ts`) · **Blocks:** T18
**Files:** `src/service/data/ingest.ts` (new), `src/service/watch.ts` (`incoming/` leaves `files`), `page.ts`,
`routes/data.ts` (route 14), `compose.ts`, `src/guest/fakes/data-live.ts`
**Acceptance:** AD-D10 "Ingest", and:
- [ ] A half-written file waits. The same file twice gives one result. Files left while the service was off are read at
      the next start.
- [ ] While a run is open, its expected files are looked at every 3 seconds, so a poll-only machine is not left waiting.
- [ ] `incoming/` never makes a version, an "Agent is working" line or an unread mark.
- [ ] Rows from a changed or declined query are held, one set per source, and the old rows stay.
- [ ] Rows for a never-approved source show as "Not approved for refresh" (owner decision).
- [ ] Rows for a web source are refused.
- [ ] Approving held rows checks the hash the user saw and also approves that query only if the page now uses it.
- [ ] Links, `CON.json`, `../` and wrong-case duplicates are refused.
**Red tests:** remove the file without checking it is unchanged; accept a link.
**Docs:** `features/data-sources-and-refresh.md`.

### T18 Run states, held rows and Apply and refresh (M · High)
**Agent:** ui-ux-developer, Opus high · **Depends on:** T6, T13, T15, T16, T17
**Files:** `src/ui/data/held-review.ts` (new), `sources-panel.ts`, `filters-bar.ts`, `filters-sheet.ts`, `data-view.ts`,
`data-live.css`
**Acceptance:**
- [ ] Each run state shows in words, with Stop, Keep waiting or Open chat where it helps. Waiting for permission says "The
      agent is waiting for your OK in chat."
- [ ] Before the first agent refresh, one line says it uses a model turn.
- [ ] Held rows show both queries, the differences marked by more than colour, with Use these rows and Discard.
- [ ] A filter that asks the source changes nothing until Apply and refresh, and says so.
- [ ] A service restart during a run says "Design Chamber restarted while refreshing. Refresh again."
**Docs:** `pages/data-page.md`, `features/data-sources-and-refresh.md`.

### T19 Duplicate, and certified queries (M · Low)
**Agent:** backend-developer, Sonnet high; the menu item goes to T18's builder · **Depends on:** T7
**Files:** `src/service/data/duplicate.ts`, `certified.ts` (new), `routes/data.ts` (route 23), `page.ts`
**Acceptance:**
- [ ] Duplicate builds the copy in a staging folder and publishes it with `moveNoReplace`. It leaves out `incoming/`,
      versions, comments and the refresh chat.
- [ ] Approvals are dropped unless Keep approvals is ticked; kept ones are signed for the new name.
- [ ] A matching query shows "Certified in <project>" **and still needs approving**. The service never treats certified as
      approved.
- [ ] The certified folder is read only, at most 200 files of 64 KiB, with no link followed. Missing folder: no badge
      and no message.
**Red test:** let a certified query refresh without an approval.
**Docs:** `features/data-sources-and-refresh.md`.

### T20 Switch on, and the agent's guide (S, twice · High)
**Agent:** main agent for `DATA_SOURCE_KINDS_SHIPPED`; the rules author for `rules/reference/data.md`; backend-developer
(Sonnet) for `data-chip.ts` wording and `dc check` findings · **Depends on:** T12 and T15 for `web`; T16 to T18 for `agent`
**Acceptance:**
- [ ] The kind, its guide lines and its tests change in one commit. The guide stays within 10,000 characters.
- [ ] The guide says a parameter's default is part of what the user approves, and that a certified query still needs
      approval.
- [ ] A page with a live source opens in v0.10.3 with "comes in a later version" on that source and nothing lost.
- [ ] `dc check` reports stale, unapproved and changed-outside sources.
**Docs:** `agent-instructions.md`, `design-checks.md`.

### T21 The whole feature, tested and polished (M · High)
**Agent:** main agent runs it · **Depends on:** all
**Steps:** qa-tester across the three pull requests together; browser-tester on a scratch designs root at 320, 480, 1400
and phone 390, dark and light, against the mocks; one polish pass; code-reviewer on Fable medium for T4, T7, T16 and T17;
`docs/SPEC.md`, `documentation/README.md` and `features/data-pages.md` lose their "Phase 5" notes.
**Acceptance:**
- [ ] One page with a file, a web address, an agent query and saved rows goes through add, approve, refresh, filter,
      edit, comment, story, export, duplicate and restore.
- [ ] The Windows CI job passes for paths, file locks and reserved names.
- [ ] With the owner's go-ahead (Choice 4), a folder install confirms: the approval dialog's words, a deleted chat's
      error code, a busy chat, and Stop.

---

## 7. Edge cases that cross tasks

| Case | What happens |
|---|---|
| The agent rewrites `data.json` during a refresh | The run finishes against what was approved. If the source changed, the rows are held |
| Two windows refresh at once | One run, both windows show it |
| The user approves on the phone while the desktop sheet is open | The desktop sheet updates and says it was already approved |
| The page is renamed in Design Chamber | Only its title changes, so approvals stay |
| The folder is renamed or moved on disk | A new name fails the signature and asks again. The same name under another designs folder keeps its approvals |
| The page is deleted and brought back | Approvals survive if none was removed since |
| The settings folder is wiped | Every live source asks again. Rows already loaded read as unverified until refreshed |
| `live.json` from a newer build | Read for nothing, never written: "Update Design Chamber to change this data page." |
| Disk full while writing rows | The old rows and record stay, the run fails with the reason |

## 8. Not building

- Typing an agent query by hand, conditional requests, proxies, XLSX from a web address, automatic refresh.
- Reading the refresh chat or answering its permissions.
- A Light, Dark or Follow control for a data page (KI-411), a snapshot you can filter (KI-420), a design system link
  (KI-423).
- Checking whether a certified file is committed to git. It would need a new program permission.

## 9. Risks

| Risk | Severity | Answer |
|---|---|---|
| An address check that misses one path (S2) | High | Judge before every connection, check the socket after, Fable QA |
| Every user's Design Chamber stops after the update until they allow it | High | Its own pull request, first line of the release note, seen on a folder install before release |
| An old approval brought back (S4) | High | The counter, with the replay test |
| `data-view.ts` is 1,390 lines and five tasks edit it | Med | Strict order in §3; new work lives in its own files |
| The rescued branch hides old bugs | Med | T2 and T6 are reviewed as new code |
| Real workbooks the reader can't read | Med | Fixtures from three programs, and the CSV sentence |

---

## 10. Choices

Already decided by the owner and used here as is: two live kinds, no credentials, nothing runs without a click (web on
open if turned on), one "Refresh:" chat per page, word-for-word approval, held rows, XLSX values only with a sheet picker,
`sessionControl` yes, build-time rows shown as "Not approved for refresh".

Still open. Building can start without them; each says when the answer is needed.

1. **Can people type an agent query themselves?** Recommended: no. They add web addresses by hand, and "Through your
   agent" opens the chat, because the agent knows its own tools. Needed before T10.
2. **Release in one go or two?** Recommended: two. Filters, saved rows, Excel and web addresses first with no new
   permission; agent queries second, with the approval that switches the extension off until allowed. Needed before the
   first release.
3. **What does Certified mean?** Recommended: a label only, from `<project>/.design-chamber/certified-queries/*.json`.
   The agent can write to that folder, so a certified query still needs the user's approval. Needed before T19.
4. **May we run one paid chat turn on a folder install?** Recommended: yes, once, before pull request 3 merges. It is
   the only way to see the real dialog and how deleted and busy chats behave. Needed at T21.

Architecture Complete → main agent (task breakdown)
