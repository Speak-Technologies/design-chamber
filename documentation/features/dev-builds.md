# Dev builds

A dev build is a test copy of Design Chamber made from branches that are not merged yet. It lets the owner install the whole stack of open pull requests into their own OpenChamber and try everything before anything merges. It is for testing only. It is not a release, it never gets a tag, and it is never published anywhere but the `dev-install` branch.

## How to install one

In OpenChamber: Settings, Extensions, Add from Git, then paste:

`https://github.com/Speak-Technologies/design-chamber#dev-install`

OpenChamber loads committed files and never builds anything, so the `dev-install` branch holds the finished install tree (`package.json`, `dist`, `rules`, `LICENSE`, `README.md`) plus a `DEV-BUILD.md` that says what the build is made of.

If Design Chamber is already installed (for example the release build), OpenChamber will not add a second copy: remove the old one first, or pick the replace choice if it offers one. The Update button does not switch between branches, because an installed extension only follows the branch it was installed from. A release install follows `release`, so it will never offer a dev build, and a dev install follows `dev-install`.

## What the version looks like

The version in a dev build is the source branch's version plus `-dev.<N>`, for example `0.10.0-dev.3`. N counts the builds on the branch, so each one is higher than the last and a dev install's Update button offers the next dev build. OpenChamber accepts this form (a semver with a prerelease part). It sorts below the release it is based on, so `0.10.0-dev.3` reads as older than a `0.10.1` release. That only matters for the Update button, never for installing by hand.

Open `DEV-BUILD.md` in the installed folder to see the source branch and commit, any branches merged on top, when it was built and the last 30 commits.

## Going back to the release

Remove Design Chamber in Settings, Extensions, then Add from Git with:

`https://github.com/Speak-Technologies/design-chamber#release`

Your designs are not touched by either install: they live in the Designs folder, not in the extension.

## Making one (for whoever builds it)

```
node scripts/dev-install.mjs --source <git ref> [--merge <ref>]... [--no-push] [--ci] [--note <text>]
```

- `--source`: the branch or commit to build, usually the top of the stack of pull requests (for example `origin/feat/p4-4-data`).
- `--merge`: an extra branch to merge on top, for example a fix branch. A conflict stops the run with a plain message naming the files, and nothing is built or published.
- `--no-push`: build and commit but do not push. The script prints the path of the worktree that holds the commit.
- `--ci`: run `npm ci` for the build instead of linking this checkout's `node_modules` (the default, which the script says it did).
- `--note`: a line for `DEV-BUILD.md`, such as what state CI was in.

What it does: fetches origin; builds in a clean temporary worktree, never in a working tree anyone is using; assembles the install tree from the same list the release uses (`scripts/install-tree.mjs`); sets the version in the tree only, never in a source branch; runs the SDK's package checker and refuses to publish if it fails; adds one new commit on top of `origin/dev-install` and pushes it; clones the branch fresh and checks it again; removes the temporary worktrees it made.

The `dev-install` branch has a GitHub rule that blocks force pushes and deleting it, so the script only ever adds commits and never forces anything. If GitHub refuses the push, the script says so and stops. The first build creates the branch with no history, the same way the first release did.
