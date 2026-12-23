# How to look at your work

Two tools show you a design: the check, which draws everything and lists what to fix, and look, which draws one thing at a size you can read.

## The check

`design_check` (or `dc check <slug>`) draws every screen at every viewport, up to four screens tall, and saves PNGs in the design's `.chamber/check/` folder with the findings. A canvas also gets `wall.png`, the whole wall as the user sees it. It is small, so it shows layout, not readable text, and a link card is only a box with the folder's name. A canvas with several walls pictures the first wall, and the output names the others. `dc check <slug> --wall <id>` checks one wall's screens and saves `wall-<id>.png`; the `design_check` tool has no wall option yet. `--wall` does not work with `--static`.

A run draws 24 artboards at most. For more, the output names the next command: `dc check <slug> --from-screen <screen id>` draws the next 24 (it keeps `--wall` when you used it).

## Look

Use look when a check picture is too small to read, or to see further down, at another width, in dark colours, a control up close, or an animation. It never writes check.json or changes the Checks badge. It saves PNGs in `.chamber/look/<run>/`, prints one line per picture with its path, and lists up to five things it saw while drawing, such as script errors.

```
dc look <slug> [<target>]... [--size <viewport id>] [--width <px>] [--from <px>]
        [--element "<css selector>"] [--frames <ms,ms,...>] [--scheme light|dark] [--json]
dc look --system <id> [<area>[/<entry id>] | screen:<id>]... [--width wide|narrow] [--scheme light|dark] [--json]
```

`design_look` takes the same: `{ design or system, what: [targets], size, width, from, element, frames, scheme }`. With `--json` (or from the tool) the answer is JSON: `pictures` (each with its path and what it `shows`), `notes`, `seen` (what it saw while drawing) and `next` (targets to look at next).

## Targets

| Design | Target | You get |
|---|---|---|
| page | `page` (the default) | the full page at each viewport, in tiles |
| canvas | `<screen id>` | that screen at each of its viewports, full length |
| canvas | `row:<name>`, `flow:<name>` | the row as on the wall, split into several pictures when it is wide |
| canvas | `wall` (the default) | an overview of the first wall, and the list of rows and flows to look at next |
| canvas | `wall:<id>` | the same for one wall, by its id. An unknown id is refused with the wall ids. The other walls are listed to look at next |
| any | `open` | what the user has open now |
| system | `<area>`, `<area>/<entry id>`, `screen:<id>` | the area (foundations, components, patterns, brand), one entry or a system screen, at full size |
[whiteboard] | whiteboard | `page:<id>`, `section:<id>`, `item:<id>`, `items:<id>,<id>,...` (up to 50), `region:<page id>:<x>,<y>,<w>,<h>` | at scale 0.5 or more, in tiles |
[data] | data page | `dashboard`, `story`, `step:<n>`, `part:<id>` | at `--width` 1400 (the default), 400 or 390 |

## Options

- `--size <viewport id>`: one viewport only. `--width <px>`: 320 to 1,920, replaces the width and keeps the height.
- `--from <px>`: start the tiles at this height, to see further down. Reveals on scroll are only done in the first window height of a picture; lower down they still look hidden or cut. Look again with `--from` there.
- `--element "<selector>"`: crop to the first match, with a margin.
- `--frames 0,500,1000`: pause every CSS animation at each time (up to 6, each 0 to 10,000 ms), one picture per time. Script-driven motion can't be seeked, and look says so.
- `--scheme dark`: draw in dark colours.
- `--size`, `--width`, `--from`, `--element` and `--frames` work on a page or a screen. A row, a flow and a wall are drawn as the wall shows them. A system takes only `--width wide|narrow` and `--scheme`.

## Limits

Four targets and 12 pictures a call, each at most 1,600 px on a side (a model shrinks anything bigger), at most 6 tiles a target, never below half size. Past a limit look names the next `--from`. It stops after about 60 seconds. With no browser nothing can be pictured: it exits 2 and says so, with the command to run, such as `dc check shop --static` for the file checks.

## Look again

The check finds what is broken, not whether the design is good. Once it passes, open the pictures and judge them against the brief: one focal point should serve the brief, and anything not earning its place should go. Remove one thing, revise, look again at the same size, and say in one line what changed. This sits on top of the technical check, never instead of it.

## Examples

- `dc look shop checkout --size phone`: the checkout screen at phone size.
- `dc look shop home --element ".pay-btn"`: one control, up close.
- `dc look shop shot-3 --frames 0,500,1000`: an animation at three moments.
- `dc look --system acme components/button`: one component.

Open the PNGs, say what you see, and fix what you find before you say you are done.
