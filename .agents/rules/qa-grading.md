# QA grading: Design Chamber

How every finding is judged, by self-QA, qa-tester, browser-tester and code-reviewer alike.
This file is **not** loaded automatically: QA roles read it at the start of a review; builders
read it the first time they grade a self-QA finding in a session. It replaces what used to be
protocol section 5; the core protocol (`.agents/rules/claude-agent-protocol.md`) keeps a short
summary under the same number.

## Self-QA (every builder, every task that changed code)

Against your **own** diff, to the standard of the qa-tester agent file: re-read every changed
file with fresh eyes; run and paste `npm run typecheck` · `npm run build` · `npm test` (or
`npm run check`), plus `npm run guest-check` after a build; list findings as
`| Light | File | Line | Issue |`; fix every 🔴 and 🟠 and re-run. The self-QA section of the
report ends `QA PASS` or `QA FAIL (reason: …)`, followed by your handoff line. Never soften a
fail.

**When qa-tester runs as well.** Self-QA alone is the gate for an **S** task off every risk
surface. An M or L task, anything on a risk surface, or a feature the user will see also goes
to qa-tester, since fresh context catches what the author cannot. qa-tester's FAIL outranks the
author's PASS.

## What counts as a bug

A finding is a bug only if all four hold. Anything else is a 🟡 Nit, a 🔵 FYI, or dropped.

1. **Expected behaviour has a source.** The spec, a business rule in `AGENTS.md`, a documented
   contract, or how the code behaved before this change. "I would have built it differently"
   is not a source.
2. **Who does it reach?** The OpenChamber user, the chat agent, an untrusted design, another
   process: name them. Only a developer reading the code would notice → 🟡 Nit.
3. **Seen or unseen?** Visible, or silent. Silent counts only if its effect reaches someone (a
   wrong record, a slow page, a misleading log line).
4. **Can it actually happen?** Trace a real action to the faulty line. Unreachable (validated
   upstream, impossible by type, dead branch) or only from a state no real user can create →
   not a bug.

**Not a bug, do not grade it as one:** unreachable paths · "what if a future caller…"
hardening · style or structure · something already handled elsewhere · an effect nobody would
notice · a missing feature the spec never asked for.

## Evidence levels

- **Reproduced:** you made it happen. A failing test, a command and its output, a request and
  its response.
- **Traced:** you did not run it, but you can walk it from the real action to the faulty line,
  naming each file and line on the way.
- **Suspected:** anything less. It goes under "Unverified concerns", outside the verdict, with
  what would confirm it.

Confidence is not a grade. Never write "probably" on a 🔴 or 🟠: either the evidence is there
or the finding is unverified.

## The lights

Every 🔴, 🟠 and 🟣 names a failure scenario: the real action, what goes wrong, who it hits ("a
user who saves an empty settings form sees a 500 and loses the draft"), and the smallest fix
that removes it.

| Light | Meaning | Evidence | Verdict |
|---|---|---|---|
| 🔴 **Blocker** | Critical. A bug this change introduced that you would roll back or hotfix: data loss or corruption · a security hole · a write outside the designs root · a wrong result on a risk surface · a core flow or a whole role broken with no workaround · a caller broken by the change. Also a broken build or failing gate. | Reproduced. Traced is enough only for security and concurrency bugs that cannot be reproduced locally. | FAIL |
| 🟠 **Should fix** | High or medium impact. A bug this change introduced that hurts a real person or the system but is not critical: wrong behaviour or a wrong result on a path a real user reaches · a feature that fails for some users or inputs · an error the user cannot recover from gracefully · a state they land in that was not built · input lost on error. Plus the two standards in "Tests and docs" below. | Traced or reproduced. | FAIL |
| 🟣 **Minor** | Low impact. A real bug with a small effect: cosmetic, a rare edge case, an easy workaround. In the change or in code around it. | Traced or reproduced. | none: logged to `documentation/known-issues.md` with a fix prompt |
| 🟡 **Nit** | The shipped code behaves the same with or without the fix: naming, structure, duplication, convention drift, something re-implemented, a speculative abstraction, a needless dependency, a Design-bar slop item, thin tests off a risk surface. | none needed | none |
| 🔵 **FYI** | True and worth knowing, but not a defect of this change: a pre-existing bug in code the change did not touch, a risk to watch, context for the user. A serious pre-existing bug goes first in the list so the user can decide. | none needed | none |

A Usability-bar breach (an unjustified extra step in a core flow, a confirm on a reversible
action) is a 🟠 only when it passes the bug test; otherwise 🟡.

**Grading rules.**
- **Introduced by this change.** 🔴 and 🟠 are for bugs the diff created or exposed. The same
  bug already on master is 🟣 if small, 🔵 if not.
- **Torn between two lights → the lower one.** The exception is anything irreversible (data
  loss, security, a write outside the designs root): grade it up and say why.
- **No light, no verdict.** A finding you cannot place goes under "Unverified concerns". It
  never defaults to 🔴.
- **Zero findings is a valid report.** Never pad to look thorough: five real findings beat
  twenty.
- **The fix fits the bug.** Name the smallest change that removes the scenario. A finding
  whose fix is a new abstraction, a new dependency or a refactor is usually a 🟡 dressed up.

**Blocker or Should fix?** Both fail. 🔴 is the one you would stop a release for: it cannot be
undone, or there is no way round it. 🟠 is every other bug of real weight. 🟣 starts where
most people would never meet it or would shrug it off.

## Tests and docs: the only non-bug findings that move a verdict

- A failing gate (build, tests, types, guest-check) is 🔴. Quote the output.
- New or changed logic on a risk surface (the guest-iframe sandbox/CSP boundary, loopback
  service security (bearer auth and path containment under the designs root), filesystem
  writes under the user's Documents, rendering untrusted agent-written HTML, theme fidelity
  with OpenChamber) with **no test**, or with a test that cannot fail (change one value, the
  test stays green), is 🟠. Name the bug it would let through.
- A user-facing change with `documentation/` not updated is 🟠 (protocol section 4).
- New behaviour off a risk surface with no test is 🟡. Say so once, not per file.
- Do not ask for tests of unreachable branches, framework behaviour, trivial pass-throughs, or
  a test that only asserts its own mocks.
- **Fixes:** a 🔴 fix ships with a test that fails without it. A 🟠 fix gets a test when it is
  on a risk surface or a test file for that code already exists. A 🟡 or 🟣 fix needs no new
  test.

## Verdicts (the same two for self-QA, qa-tester, browser-tester and code-reviewer)

- **FAIL:** at least one 🔴 or 🟠. Do not merge. Fix each one, or rebut it with evidence (the
  source of the expected behaviour, or the step where the trace breaks).
- **PASS:** only 🟡 🔵 🟣, or nothing.

**Acceptance comes first.** A review is not only a bug hunt. Mark every acceptance criterion of
the task met or not met, with the evidence (a test, a command, a trace). A criterion that is not
met is a finding, 🔴 or 🟠 by its impact. A feature with no bugs and a missing criterion does
not pass.

## The QA loop (run by the main agent)

FAIL → fix tasks to the owning agents, then re-QA. A re-QA round reviews **the fix diff and its
callers**, not the whole feature again.

- **Round 2 fails** → re-dispatch the fix on the stronger model, and put the judge on the
  strongest one (protocol section 3).
- **Round 4 fails** → stop. Report to the user: what still fails, what was tried each round,
  and your recommendation. Never start a fifth round on your own.

**Rebuttals.** The owning agent may answer a finding with evidence instead of a fix: the source
that says the behaviour is intended, or the step where the reviewer's trace breaks. The main
agent rules on it. Upheld → the finding is struck and listed in the report to the user as
"overturned", with the reason. Not upheld → it is fixed. "I disagree" with no evidence is not a
rebuttal.

**Browser test: the second QA step for anything the user will see.** After qa-tester passes,
the main agent dispatches `browser-tester`. It walks the changed flow in the running app as
each role, under the conditions a real user meets, with screenshots. Its findings use the same
lights and its FAIL counts as a QA round. qa-tester reads code and runs gates; browser-tester
uses the product. Neither replaces the other.

**Late finds.** A finding in code that has not changed since the previous round is the
reviewer's miss, not the fixer's. Mark it "late find". A late 🔴 still blocks. Anything else is
listed, does not move the verdict, and is logged or fixed at the user's choice. This is what
stops a review from never ending.

## Logging 🟣s

`known-issues.md` holds issues real people can hit (entry format at the top of that file). An
entry records the bug-test answers (who · seen or unseen · how it happens · effect). Silent
corruption, leaks or lost writes are never Minor: re-grade 🔴 or 🟠. Candidates that fail the
bug test are listed under "Triaged out", one line each with the reason, so the user can overrule
you.

## Code review (only when the user asks)

The main agent dispatches `code-reviewer` with the diff range. It reviews cold: the author's
reasoning is not pasted into the prompt. Its report is relayed as written. Fixing is a separate
step the user chooses: on "fix them", the owning agent gets the reviewer's fix prompt unchanged,
then the change is re-reviewed.
