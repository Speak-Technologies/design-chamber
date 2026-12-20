# Design Chamber: Review Standard

One standard for everyone who grades work: qa-tester, browser-tester, code-reviewer, the
security review, and the main agent when it rules on a rebuttal. The job is to find what
would hurt a real person, not to find as much as possible.

## What counts as a bug

A finding is a bug only if all four hold. Anything else is a 🟡 Nit, a 🔵 FYI, or dropped.

1. **Expected behaviour has a source.** The spec, a business rule in `AGENTS.md`, a
   documented contract, or how the code behaved before this change. "I would have built it
   differently" is not a source.
2. **Who does it reach?** The OpenChamber user, the chat agent, an untrusted design, another process: name them. Only
   a developer reading the code would notice → 🟡 Nit.
3. **Seen or unseen?** Visible, or silent. Silent counts only if its effect reaches someone (a
   wrong record, a slow page, a misleading log line).
4. **Can it actually happen?** Trace a real action to the faulty line. Unreachable (validated
   upstream, impossible by type, dead branch) or only from a state no real user can create →
   not a bug.

**Not a bug:** unreachable paths · "what if a future caller…" hardening · style or structure
· something already handled elsewhere · an effect nobody would notice · a missing feature
the spec never asked for.

## Evidence

Say which level each finding reached:

- **Reproduced:** you made it happen. A failing test, a command and its output, a request and
  its response, steps in the browser with a screenshot.
- **Traced:** you did not run it, but you can walk it from the real action to the faulty line,
  naming each file and line on the way.
- **Suspected:** anything less. It goes under "Unverified concerns", outside the verdict, with
  what would confirm it.

Confidence is not a grade. Never write "probably" on a 🔴 or 🟠.

## The lights

Every 🔴, 🟠 and 🟣 names a failure scenario: the real action, what goes wrong, who it hits
("a user who saves an empty settings form sees a 500 and loses the draft"), and the smallest fix
that removes it.

| Light | Meaning | Evidence | Verdict |
|---|---|---|---|
| 🔴 **Blocker** | Critical. A bug this change introduced that you would roll back or hotfix: data loss or corruption · a security hole · a write outside the designs root · a wrong result on a risk surface · a core flow or a whole role broken with no workaround · a caller broken by the change. Also a broken build or failing gate. | Reproduced. Traced is enough only for security and concurrency bugs that cannot be reproduced locally. | FAIL |
| 🟠 **Should fix** | High or medium impact. A bug this change introduced that hurts a real person or the system but is not critical: a wrong result on a path a real user reaches · a feature that fails for some users or inputs · an error the user cannot recover from · a state they land in that was not built · input lost on error. Plus the standards under "Tests and docs" and a visible break from the design system (see "Polish"). | Traced or reproduced. | FAIL |
| 🟣 **Minor** | Low impact. A real bug with a small effect: cosmetic, a rare edge case, an easy workaround. In the change or in code around it. | Traced or reproduced. | none. Logged to `documentation/known-issues.md` with a fix prompt |
| 🟡 **Nit** | The shipped code behaves the same with or without the fix: naming, structure, duplication, convention drift, something re-implemented, a speculative abstraction, a needless dependency, thin tests off a risk surface. | none needed | none |
| 🔵 **FYI** | True and worth knowing, but not a defect of this change: a pre-existing bug in code the change did not touch, a risk to watch. A serious pre-existing bug goes first in the list so the user can decide. | none needed | none |

**FAIL:** at least one 🔴 or 🟠. **PASS:** only 🟡 🔵 🟣, or nothing.

## Grading rules

- **Acceptance comes first.** Every acceptance criterion of the task is marked met or not
  met, with evidence. A criterion that is not met is a finding, 🔴 or 🟠 by its impact.
- **Introduced by this change.** 🔴 and 🟠 are for bugs the diff created or exposed. The same
  bug already on master is 🟣 if small, 🔵 if not.
- **Torn between two lights → the lower one.** The exception is anything irreversible (data
  loss, security, a write outside the designs root): grade it up and say why.
- **No light, no verdict.** A finding you cannot place goes under "Unverified concerns". It
  never defaults to 🔴.
- **Zero findings is a valid report.** Never pad to look thorough.
- **The fix fits the bug.** Name the smallest change that removes the scenario. A finding
  whose fix is a new abstraction, a new dependency or a refactor is usually a 🟡 dressed up.
- **Blocker or Should fix?** Both fail. 🔴 is the one you would stop a release for: it cannot
  be undone, or there is no way round it. 🟣 starts where most people would never meet it or
  would shrug it off.
- **A usability breach** (an unjustified extra step in a core flow, a confirm on a reversible
  action) is 🟠 only when it passes the bug test; otherwise 🟡.

## Tests and docs: the only non-bug findings that move a verdict

- A failing gate (build, tests, types, guest-check) is 🔴. Quote the output.
- New or changed logic on a risk surface (the guest-iframe sandbox/CSP boundary, loopback service security (bearer auth and path containment under the designs root), filesystem writes under the user's Documents, rendering untrusted agent-written HTML, theme fidelity with OpenChamber) with **no test**, or with a test
  that cannot fail (change one value, the test stays green), is 🟠. Name the bug it would let
  through.
- A user-facing change with `documentation/` not updated is 🟠.
- New behaviour off a risk surface with no test is 🟡. Say so once, not per file.
- Do not ask for tests of unreachable branches, framework behaviour, trivial pass-throughs, or
  a test that only asserts its own mocks.
- **Fixes:** a 🔴 fix ships with a test that fails without it. A 🟠 fix gets a test when it is
  on a risk surface or a test file for that code already exists. A 🟡 or 🟣 fix needs no new
  test.

## Polish (UI changes)

Looked at on the running screens, next to the design system (the OpenChamber host's own look, as we have none of our own: its theme tokens (`ready.theme.tokens` as `--oc-*`), the `@openchamber/sdk/ui` kit (`--oc-sdk-*`, `.oc-sdk-*`), our spacing scale `--dc-s1` to `--dc-s6` in `src/ui/styles.css` and the shared pieces in `src/ui/components/`) and the visual harness scenarios `library-views` (the designs list on the page and in the rail), `rail-filters` (the rail at 320 and 480 px) and `screens` (the canvas wall and its viewer chrome).

- **A visible break from the design system is 🟠:** a raw value where a token exists, a
  hand-built control where the system already has that component, a state the system defines
  left out, a layout that ignores its spacing scale or grid.
- **A new element or component is not a break** when it is built from the system's tokens
  and matches its existing components in shape, states and motion. It then joins the system
  in the same piece of work (wherever the system lives), and the report says so. A fitting
  new component that was not added to the system is a Polish item.
- **Everything else goes on the Polish list, with no light:** uneven spacing or alignment, a
  screen that does not feel like the screens around it, motion that stutters, shifts the
  layout or has no job, copy that reads generic. Each item names the screen, what is off and
  what it should match, with a screenshot.
- The Polish list never moves the verdict. It gets one fix pass (protocol §5).

## Late finds

A finding in code that has not changed since the previous round is the reviewer's miss, not
the fixer's. Mark it "late find". A late 🔴 still blocks. Anything else is listed, does not
move the verdict, and is logged or fixed at the user's choice. This is what stops a review
from never ending.

## Rebuttals

The owning agent may answer a finding with evidence instead of a fix: the source that says
the behaviour is intended, or the step where the reviewer's trace breaks. The main agent
rules on it. Upheld → the finding is struck and listed in the report to the user as
"overturned", with the reason. "I disagree" with no evidence is not a rebuttal.

## Logging 🟣s

`documentation/known-issues.md` holds issues real people can hit. An entry records the bug-test answers
(who · seen or unseen · how it happens · effect). Silent corruption, leaks or lost writes
are never Minor: re-grade 🔴 or 🟠. Candidates that fail the bug test are listed under
"Triaged out", one line each with the reason, so the user can overrule you.
