# Design Chamber

Ask your chat agent for a design and see it inside [OpenChamber](https://github.com/openchamber/openchamber). Design Chamber is an extension that shows what the agent writes, live. You can comment on it, edit it, go back to an older version and export it.

![A canvas in Design Chamber: three screens of a made-up coffee shop app at laptop and phone size, with numbered comments on them](docs/img/hero-wall-pins.png)

## Why

Coding agents can write good HTML, but a file path in a chat is a poor way to look at it. Design Chamber gives that work a place. Your agent writes plain files to a folder on your computer (`~/Documents/Designs` unless you change it). The extension draws them in a side panel or full screen, with no dev server and no browser window to manage.

Design Chamber has no AI of its own. It uses the agent and model you already chat with.

## Install

You need OpenChamber 2.8.0 or later, on Linux, Windows or macOS. In OpenChamber, open **Settings → Extensions**, add an extension from Git and paste:

```text
https://github.com/Speak-Technologies/design-chamber#release
```

Keep the `#release` on the end. The plain repo URL has no built files and will not install.

<!-- preview: delete from here at release time -->
**Preview build.** Some of what is described here is not released yet: whiteboards, data pages, drawing on and arranging a canvas, hand styling and watching the agent build. To try them, use `#dev-install` in place of `#release`. It is a test build. To go back, remove it and install `#release` again. Your designs stay where they are. More in [dev builds](documentation/features/dev-builds.md).
<!-- preview: delete to here -->

OpenChamber asks you to approve permissions when you install. They cover sending prompts to your chats, reading your sessions and running a small local service. The service also starts your browser (to draw thumbnails and check designs) and your file manager. Chrome, Edge or Chromium is optional, but checks and picture exports need one.

Then, in any chat:

```text
/design a landing page and pricing screen for a coffee subscription, laptop and phone
```

## What you get

- **Canvases.** Every screen side by side, at every device size. Click through them as a prototype.
- **Pages.** One HTML page shown full screen.
- **Design systems.** Colours, type and components, made from your code, brand files or a description, and reused in new designs.
- **Whiteboards.** Mind maps, flows and notes that you and the agent both edit.
- **Data pages.** Numbers, charts and tables, where you can ask where each number came from.
- **Comments.** Pin a note to any element and send them all to the chat.
- **Watching the agent build.** On a canvas, whiteboard or data page, what the agent saves appears step by step.
- **Edits by hand.** Change text in place or tune colours and spacing with sliders.
- **Versions.** Compare an earlier version of a design with the current one and restore it.
- **Checks.** Before it says it is done, the agent can check for broken layouts, low contrast and missing files.
- **Ways out.** Export HTML, ZIP, PNG, PDF or PowerPoint, present full screen, or hand a design to a coding chat.

It follows your OpenChamber theme and also works in the OpenChamber phone app.

## Use cases

**Design a website or app.** Start with `/design` or `/page`. The agent reads your project's design rules first. Pin comments on what you want changed, then hand the result to a coding chat.

**Make social posts.** Ask for an Instagram carousel, a story or an ad at its real size. Export each slide as a picture.

![Five slides of a made-up Instagram carousel about keeping coffee fresh, in a row on the canvas](docs/img/social-carousel.png)

**Look at data.** Start with `/data`, or add a CSV, TSV, JSON or XLSX file. The agent lays out a dashboard you can filter, present or export.

![A data page with made-up sales figures: a total, three headline numbers and a bar chart by week and region](docs/img/data-page.png)

**Connect live sources.** A data page can fetch from a web address, or ask your agent to run a query with the tools it already has, such as a database or an MCP server. Nothing runs until you have read the address or query and approved it.

**Think something through.** Use `/board` for a mind map, a retro or a user flow.

![A whiteboard mind map for a launch plan, with branches for pricing, marketing, engineering and support](docs/img/whiteboard-mindmap.png)

**Write down your design system.** `/design-system` asks you a few questions, reads your code and builds a page of tokens and components.

![A design system page showing buttons, badges and a plan card, with a list of sections beside them](docs/img/system-page.png)

## Compared with Claude's artifacts

Claude makes [artifacts](https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them) in its desktop app too, and they are very good. Choose them if you want to share by link, work on something with other people, or make documents, spreadsheets and videos. Choose Design Chamber if you work in OpenChamber, want to pick the model, and want the files on your own machine.

| | Design Chamber | Claude artifacts |
|---|---|---|
| Where | Inside OpenChamber | Claude on the web, desktop and phone |
| Who writes it | Your agent, with the model you chose | Claude |
| Where it lives | Plain files on your computer | Your Claude library |
| What you can make | Canvases, pages, design systems, whiteboards, data pages | More: also documents, spreadsheets, video, 3D (some depend on plan) |
| Comments and direct editing | Yes | Yes |
| Design systems | Yes | Yes |
| Sharing | Export a file and send it | Better: links, invites, working together |
| Version history | Compare and restore | Yes for dashboards. [Not yet for designs and mockups](https://support.claude.com/en/articles/14604416) |
| Live data | Web addresses and queries through your agent | [Data warehouses and connected apps](https://support.claude.com/en/articles/17454700), paid plans |
| Export | HTML, ZIP, PNG, PDF, PowerPoint | Those and more, plus sending to tools such as Canva |
| Cost | Free and open source. You pay for your model | Included in Claude plans, with a free tier |

Checked against Anthropic's own pages in December 2026. These things change quickly, so [tell us](https://github.com/Speak-Technologies/design-chamber/issues) if a row is out of date.

## Your files and safety

Designs are ordinary folders, so you can open them in an editor or commit them to git. HTML written by the agent runs in a sandbox with no network access. The local service listens on your own computer only. Your chat model still sees what you send it.

## More

- [Using Design Chamber](documentation/using.md): first steps, keyboard shortcuts, folder layout, privacy and troubleshooting
- [All features](documentation/README.md)
- [Known issues](documentation/known-issues.md)
- [Development](documentation/development.md)

## Contributing

Bug reports, ideas and feature requests are welcome in [Issues](https://github.com/Speak-Technologies/design-chamber/issues). Pull requests are too. Please open them against the `dev` branch.

## Licence

MIT. See [`LICENSE`](LICENSE).
