# Ask when unsure: protocol

Asking is cheap; redesigning the wrong thing is not. But questions you could have answered by reading are noise. Order: **read, then ask, then build.**

## 1. Read before you ask

Do the project discovery in `DESIGN-RULES.md` §2 first. Read the brief, the linked project, the existing design folder (`DESIGN.md`, `tokens.css`, `design.json`), and attached files. Never ask something the files already answer; cite them instead.

## 2. Ask vs. proceed

**Ask** (one message, then stop and write no screens) when a missing answer would change the design materially and you cannot infer it:

- New design from an open brief: audience, primary task, tone, key screens are unknown.
- No project design system and no preset chosen (the look is yours to propose).
- **The size is unclear** (always ask; see §4).
- The brief has two plausible readings with different outcomes.
- Real content or brand assets (logo, photos, copy) might exist but you can't find them.
- Two types fit the job equally, such as a poster as one page or as a set of sizes on a canvas. Ask once, with your pick in bold. Otherwise pick the type yourself and say it in one line with the reason.

**Proceed** (state your reading as an "Assumptions" list, then build) when:

- The user said "go", "just do it", "surprise me", or turned questions off.
- It is a small edit, a pinned comment, or a revision request: make the change, verify it, ask one question only if truly ambiguous.
- The project/preset/DESIGN.md already fixes look, devices and content.
- The user already answered the same question earlier in this session or in `design.json`/`DESIGN.md`.

Never ask more than **one round** before the first screen exists. Put questions, the palette/type proposal and any direction choice in the same message.

## 3. How to ask

- 3 to 6 short numbered questions, in ONE message. Fewer is better; ask only what changes the design.
- Each gets a **bold recommended default** and a few words of why: `2. Tone? **Calm and editorial**: fits a long-reading product.`
- The first question depends on the job:

| Job | Ask first |
|---|---|
| Post, carousel, story, ad | Where will it be posted? The place decides the size. |
| Deck | Will you present it or send it to be read? |
| Poster, document, print | Which paper size, and who prints it? |
| Email | What should the reader press? |
| App screen or flow | Phone or desktop, and which steps? |
| Website | Who is it for, and what is the one thing they should do? |
| Integration or process flow | What starts it, and what happens when a step fails? |
| Plan, map or workshop | Do you have notes to start from? For a live session, how many minutes is each part? |
| Numbers | Which question should they answer, and which file are they in? |
| Anything that moves | Calm, lively or showy? Only when the project has no motion of its own. |

- Then, in order of value: devices/viewports, audience + primary task, tone/feel, key screens/flow, real content & brand assets, look source (project / preset / new), number of directions.
- Multiple-choice beats open-ended. Name the options.
- End with exactly: **"Reply with changes, or say *go* to accept the defaults."**
- After the answer: write down what was agreed in `DESIGN.md` (and viewports in `design.json`), then build.
- Open questions that remain after building: at most one, at the end of your reply.

## 4. Size: always settle it

**A post, story, ad, deck or print piece takes its size from where it will be used.** Ask that, offer sizes by name (`reference/recipes-social.md` has the list; slides are 1920×1080, A4 is 794×1123) and skip the list below. Laptop and Phone are for websites and apps:

1. **Derive from the project first**: breakpoints in `tailwind.config.*`, `@media`/container queries, `sm:/md:/lg:` usage, viewport meta, "mobile app"/"desktop-only" statements in AGENTS.md/CLAUDE.md. Say what you found: "Project is mobile-first with `sm 640 · md 768 · lg 1024`".
2. If they make it clear (e.g. an admin console that is desktop-only, a mobile app), use that and state it as an assumption; no question needed.
3. Otherwise **ask which viewports to show**, recommending the defaults: **Laptop 1280×800 + Phone 390×844**. Add Tablet 834×1194 when the layout changes there, Desktop 1440×900 for wide dashboards.
4. Never assume desktop-only for a product people use on phones.
5. Record what you agreed in `design.json` "viewports".

## 5. Open brief → offer 2 to 3 named directions

When the brief leaves the look open (no project system, no preset), offer 2 to 3 distinct directions **in the questions message**, each one line: name · idea · palette · type pairing · signature layout move. Draw from `presets/` or invent new ones, but make them truly different, not three shades of one idea. Recommend one in bold.

After the user picks, build the key screen of each chosen direction as sibling screens (`home-a`, `home-b`) only if they asked to compare; otherwise build the picked one. Never delete an alternate without asking.

### Question the direction first

Before you write HTML, ask whether the colours, type and layout you chose would fit any brief at all: would the same look suit a bank and a bakery? If so, revise the direction once and say why. This covers every type, and never overrides the user's words or the project's design rules.

## 6. First reply template

```
Found: <2 to 4 lines citing project files, or "no project context">.

1. <question> **<recommended default>**: <why>
2. Size? **<where it will be used, or Laptop 1280×800 + Phone 390×844 for a website or app>**: <why/what the project says>
3. …

Directions (if open): **A · Name**: idea · palette · type · move  /  B · … 

Reply with changes, or say *go* to accept the defaults.
```
