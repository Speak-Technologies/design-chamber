# Dev builds

A dev build is a test copy of Design Chamber made from branches that are not merged yet. It lets the owner install the whole stack of open pull requests into their own OpenChamber and try everything before anything merges. It is for testing only. It is not a release, it never gets a tag, and it is never published anywhere but the `dev-install` branch.

## How to install one

Click or paste this link (the desktop app asks before it fetches anything):

`openchamber://extensions/install?url=https%3A%2F%2Fgithub.com%2FSpeak-Technologies%2Fdesign-chamber%23dev-install`

Or in OpenChamber: Settings, Extensions, Add from Git, then paste:

`https://github.com/Speak-Technologies/design-chamber#dev-install`

OpenChamber loads committed files and never builds anything, so the `dev-install` branch holds the finished install tree (`package.json`, `dist`, `rules`, `LICENSE`, `THIRD-PARTY.md`, `README.md`) plus a `DEV-BUILD.md` that says what the build is made of.

If Design Chamber is already installed (for example the release build), OpenChamber will not add a second copy: remove the old one first, or pick the replace choice if it offers one. An installed extension follows the branch it was installed from: a release install follows `release` and never offers a dev build, and a dev install follows `dev-install` and offers each newer dev build through Settings, Extensions, Update.

## What the version looks like

A dev build's version is the next minor of master's version plus `-dev.<N>`: with master at `0.10.1`, the builds are `0.11.0-dev.1`, `0.11.0-dev.2` and so on. N counts the builds on the branch, so each one is higher than the last. OpenChamber accepts a version with a prerelease part. A prerelease sorts below its own release, so `0.10.1-dev.N` would sort below the installed `0.10.1` and the app would never offer it; the next minor sorts above `0.10.1` and below the final `0.11.0`.

Open `DEV-BUILD.md` in the installed folder to see the source branch and commit, any branches merged on top, the state of CI when it was built, when it was built and the last 30 commits.

## Going back to the release

A dev build has a higher version than the release, so going back is a fresh install, not an Update: remove Design Chamber in Settings, Extensions, then Add from Git with:

`https://github.com/Speak-Technologies/design-chamber#release`

Your designs are not touched by either install: they live in the Designs folder, not in the extension.

## Making one (for whoever builds it)

```
node scripts/dev-install.mjs --source <git ref> [--merge <ref>]... [--no-push] [--note <text>] [--branch dev-<name>] [--label <text>] [--headline <text>]
```

- `--source`: the branch or commit to build, usually the top of the stack of pull requests (for example `origin/feat/p4-4-data`).
- `--merge`: an extra branch to merge on top, for example a fix branch. A conflict stops the run with a plain message naming the files, and nothing is built or published.
- `--no-push`: build and commit but do not push. The script prints the path of the worktree that holds the commit; remove the kept worktree and branch with `git worktree remove --force <path>` and `git branch -D dev-install-build-<N>` (use the `--branch` name when it differs).
- `--branch`: publish to another branch whose name starts with `dev-` (a probe such as `dev-probe-a`), not `dev-install`. Master, release and every other name are refused. The branch is created on the first build.
- `--label`: the word in the version, `dev` by default (`0.11.0-dev.3`); `--label probe.a` gives `0.11.0-probe.a.1`.
- `--headline`: one line put at the very top of `DEV-BUILD.md`, for a probe to say what it holds and what to look for.
- `--note`: a line for `DEV-BUILD.md`, such as what state CI was in.

What it does: fetches origin; builds in a clean temporary worktree, never in a working tree anyone is using, after a fresh `npm ci` there (so no bundle comment carries the home folder of the checkout the script runs from); assembles the install tree from the same list the release uses (`scripts/install-tree.mjs`); sets the version in the tree only, never in a source branch; counts the commands, blocks and actions in the manifest against the host's limits (8, 4 and 8) and refuses a tree over one; refuses a tree that contains this machine's home folder and refuses to publish when the SDK's package checker fails; adds one new commit on top of `origin/dev-install` and pushes it; clones the branch fresh and checks it again; removes the temporary worktrees it made. It ends by printing the install link above.

The `dev-install` branch has a GitHub rule that blocks force pushes and deleting it, so the script only ever adds commits and never forces anything. If GitHub refuses the push, the script says so and stops. The first build creates the branch with no history, the same way the first release did.
