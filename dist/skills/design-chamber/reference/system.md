# Design system

A design system is the look a team reuses: colours, type, spacing, components and brand files, kept as its own item in the Designs folder. The user reviews it, marks it Ready, and designs then start from it.

## When to use it

- "Our brand guidelines", "a design system for the app", "make it all look the same".
- The user has several designs, or will, that must share one look.
- A project already has a design system in code, and the user wants it brought in.

Not for: a one-off design (a page or a canvas with its own tokens.css). Not a thing to write by hand inside a design folder.

## Files

```
_systems/<id>/        the system, in the Designs folder
<design>/system/      a design's own copy of it
```

Design Chamber makes `<design>/system/` when a design links a system (`"systemChoice": "<id>"` in design.json). Read it, link its `system/system.css` before tokens.css, and put the design's own changes in tokens.css as overrides. Never edit `system/`. Never write `.chamber/` or a system's status.

## Write order

1. A new system: use `/design-system` or the design-system-builder skill. It interviews the user, builds the system and checks it.
2. A design that should use one: record the user's answer in design.json as `systemChoice`, then wait until `system/COPY.json` exists.
3. Build the design as usual, from the system's tokens and components.

## Layout

A system's pages (colours, type, spacing, components, brand) are the builder skill's job, with its own reference docs. A design that links a system follows its tokens, type scale and component names. A value the system covers is never retyped as a hex or a pixel size.

## What the user owns

The user reviews the system, edits values and notes by hand, and decides when it is Ready. A system made from a repo changes only from its own chat, after they approve a diff. A design task never writes a project's repo.

## Worked example

"Make a landing page with our brand." The project has a Ready system. Link it, say so in one line, read `system/`, and build the page from its tokens. Nothing in `system/` changes.

## Common mistakes

- Wrong: a made-up palette when a system exists. Do: use the system's tokens.
- Wrong: editing `system/` to fix one design. Do: override it in that design's tokens.css.
- Wrong: building a system by hand inside a design folder. Do: `/design-system`.
- Wrong: setting a system's status. Do: leave it to the user.
- Wrong: writing to the project's repo. Do: propose in the system's chat.
- Wrong: typing a brand colour as a hex in a screen. Do: use the token that holds it.
- Wrong: starting a design before the copy is in `system/`. Do: wait for `system/COPY.json`.

## See it

`dc look --system <id> foundations` shows an area at full size (foundations, components, patterns or brand). `dc look --system <id> components/<entry id>` shows one entry. `screen:<id>` shows a system screen. Add `--scheme dark` for dark colours. `reference/see.md` has the rest.

## Before you say done

- [ ] The right route: `/design-system` for a new system.
- [ ] `systemChoice` recorded and `system/` read, not changed.
- [ ] Only the system's tokens in the design.
- [ ] Overrides, if any, are in the design's own tokens.css.
- [ ] Nothing written to a project's repo.
- [ ] You looked at the pictures, and your reply says in one line what you made and how it is laid out.
