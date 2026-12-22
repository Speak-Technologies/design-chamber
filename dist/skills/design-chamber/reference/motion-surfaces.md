# Motion: things that open

Code for reference/motion.md section 4. Use the project's own times and curves; these are the calm ones: in 320 ms with `cubic-bezier(.2,0,0,1)`, out 200 ms with `cubic-bezier(.4,0,1,1)`. The times on the closed state are the way out, those on the open state the way in.

## 1. Grow from the spot: menu, popover, dialog, card

```html
<button class="opener" aria-expanded="false">Order 1042</button>
<div class="panel" role="dialog" aria-label="Order 1042"><p>Two mugs, sent on Tuesday.</p><button data-close>Close</button></div>
```
```css
.panel { position: fixed; inset: 0; margin: auto; width: min(320px, 90vw); height: max-content;
  opacity: 0; visibility: hidden; transform: scale(.3);
  transition: transform 200ms cubic-bezier(.4,0,1,1), opacity 200ms, visibility 0s 200ms; }
.panel.open { opacity: 1; visibility: visible; transform: none;
  transition: transform 320ms cubic-bezier(.2,0,0,1), opacity 120ms, visibility 0s; }
@media (prefers-reduced-motion: reduce) {
  .panel { transform: none; transition: opacity 120ms, visibility 0s 120ms; }
  .panel.open { transition: opacity 120ms, visibility 0s; } }
```
```js
const panel = document.querySelector('.panel');
let opener;
const from = (el) => { const r = el.getBoundingClientRect();
  panel.style.transformOrigin = `${r.left + r.width / 2 - panel.offsetLeft}px ${r.top + r.height / 2 - panel.offsetTop}px`; };
const open = (el) => { opener = el; from(el); panel.classList.add('open'); el.setAttribute('aria-expanded', 'true'); panel.querySelector('button').focus(); };
const close = () => { if (!panel.classList.contains('open')) return; from(opener); panel.classList.remove('open'); opener.setAttribute('aria-expanded', 'false'); opener.focus(); };
document.querySelector('.opener').onclick = (e) => open(e.currentTarget);
panel.querySelector('[data-close]').onclick = close;
addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
```

A menu under its button starts at `scale(.9)`. A dialog also makes the page behind it `inert`. Closing halfway through opening turns round smoothly.

## 2. Bottom sheet: rises, follows the finger, goes back down

A `<dialog>` keeps focus inside and closes on Escape. `@starting-style` gives the way in, and `allow-discrete` keeps it drawn for the way out (a browser without them shows and hides it at once). Never set `display` on a dialog that is not `[open]`.

```html
<button data-open>Add to basket</button>
<dialog class="sheet" aria-label="Choose a size">
  <div class="grip" aria-hidden="true"></div>
  <div class="body"><h2>Choose a size</h2><button data-close>Done</button></div>
</dialog>
```
```css
.sheet { margin: auto auto 0; width: min(100%, 640px); max-width: 100%; max-height: 85dvh; padding: 0; border: 0;
  border-radius: 16px 16px 0 0; translate: 0 100%;
  transition: translate 200ms cubic-bezier(.4,0,1,1), overlay 200ms allow-discrete, display 200ms allow-discrete; }
.sheet[open] { translate: 0 0; transition-duration: 320ms; transition-timing-function: cubic-bezier(.2,0,0,1); }
.sheet::backdrop { background: rgb(0 0 0 / 0); transition: background-color 200ms, overlay 200ms allow-discrete, display 200ms allow-discrete; }
.sheet[open]::backdrop { background: rgb(0 0 0 / .4); }
@starting-style { .sheet[open] { translate: 0 100%; } .sheet[open]::backdrop { background: rgb(0 0 0 / 0); } }
.sheet.drag { transition: none; }
.grip { height: 44px; touch-action: none; cursor: grab; }
.grip::after { content: ""; display: block; width: 36px; height: 4px; margin: 10px auto; border-radius: 2px; background: currentColor; opacity: .3; }
.body { padding: 0 24px 32px; }
@media (prefers-reduced-motion: reduce) {
  .sheet { translate: 0 0; opacity: 0; transition: opacity 120ms, overlay 120ms allow-discrete, display 120ms allow-discrete; }
  .sheet[open] { opacity: 1; transition-duration: 120ms; }
  @starting-style { .sheet[open] { translate: 0 0; opacity: 0; } } }
```
```js
const sheet = document.querySelector('.sheet'), grip = sheet.querySelector('.grip');
document.querySelector('[data-open]').onclick = () => sheet.showModal();
sheet.onclick = (e) => { if (e.target === sheet || e.target.closest('[data-close]')) sheet.close(); }; // the backdrop or Done
let y0 = null, dy = 0;
grip.onpointerdown = (e) => { y0 = e.clientY; dy = 0; grip.setPointerCapture(e.pointerId); sheet.classList.add('drag'); };
grip.onpointermove = (e) => { if (y0 === null) return; dy = Math.max(0, e.clientY - y0); sheet.style.translate = `0 ${dy}px`; };
grip.onpointerup = grip.onpointercancel = (e) => { if (y0 === null) return; y0 = null;
  sheet.classList.remove('drag'); sheet.style.translate = ''; // eases on from where the finger left it
  if (e.type === 'pointerup' && dy > sheet.offsetHeight / 3) sheet.close(); };
```

## 3. Side panel: in from the right, out to the right

```html
<button data-side aria-expanded="false" aria-controls="filters">Filters</button>
<aside class="side" id="filters" aria-label="Filters"><h2>Filters</h2><button data-close>Close</button></aside>
```
```css
.side { position: fixed; inset: 0 0 0 auto; box-sizing: border-box; width: min(360px, 88vw); overflow-y: auto; padding: 24px;
  background: Canvas; border-left: 1px solid; translate: 100% 0; visibility: hidden;
  transition: translate 200ms cubic-bezier(.4,0,1,1), visibility 0s 200ms; }
.side.open { translate: 0 0; visibility: visible; transition: translate 320ms cubic-bezier(.2,0,0,1), visibility 0s; }
@media (prefers-reduced-motion: reduce) {
  .side { translate: 0 0; opacity: 0; transition: opacity 120ms, visibility 0s 120ms; }
  .side.open { opacity: 1; transition: opacity 120ms, visibility 0s; } }
```
```js
const side = document.querySelector('.side'), trigger = document.querySelector('[data-side]');
const show = (on) => { side.classList.toggle('open', on); trigger.setAttribute('aria-expanded', on); (on ? side.querySelector('[data-close]') : trigger).focus(); };
trigger.onclick = () => show(!side.classList.contains('open'));
side.querySelector('[data-close]').onclick = () => show(false);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && side.classList.contains('open')) show(false); });
```

Other edges change two lines. Left drawer: `inset: 0 auto 0 0` and `-100% 0`. Top banner: `inset: 0 0 auto` and `0 -100%`. A toast comes from the edge it sits on. A side panel that blocks the page is a `<dialog>` built like the sheet, moving on x.

## 4. Swipes

- A row to swipe is a scroller, not a script: `overflow-x: auto; scroll-snap-type: x mandatory` on the row, `scroll-snap-align: start; flex: 0 0 280px` on each card. Let the next card show at the edge, so people see there is more.
- A card or sheet you drag follows the finger with no easing. Past a third of the way it finishes, else it springs back in 200 ms.
- For a stack of cards the script sets a transform while the finger is down; the times stay in the CSS.
- Every swipe has a button that does the same: `row.scrollBy({ left: 292, behavior: 'smooth' })`, or `swipe(-1)` and `swipe(1)` for the stack below. Say what is there when the last card has gone.

```css
.stack { display: grid; }
.card { grid-area: 1 / 1; touch-action: pan-y; user-select: none; transition: transform 200ms, visibility 0s 200ms; }
.card.drag { transition: none; }
.card.gone { visibility: hidden; }
@media (prefers-reduced-motion: reduce) { .card { transition: none; } }
```
```js
const stack = document.querySelector('.stack');
const front = () => [...stack.querySelectorAll('.card:not(.gone)')].at(-1); // the last card in the HTML lies on top
let card = null, startX = 0, dx = 0, moved = false;
const swipe = (way) => { const one = front(); if (!one) return; // -1 left, 1 right: the buttons call this too
  one.classList.add('gone'); one.style.transform = `translateX(${way * 120}vw) rotate(${way * 12}deg)`; };
stack.onpointerdown = (e) => { moved = false; const one = front();
  if (e.isPrimary && one?.contains(e.target)) { card = one; startX = e.clientX; dx = 0; } };
stack.onpointermove = (e) => { if (!card) return; dx = e.clientX - startX;
  if (!moved && Math.abs(dx) < 8) return; // still a tap
  if (!moved) { moved = true; card.setPointerCapture(e.pointerId); card.classList.add('drag'); }
  card.style.transform = `translateX(${dx}px) rotate(${dx / 20}deg)`; };
const drop = (e) => { if (!card) return; const one = card; card = null; one.classList.remove('drag');
  if (e.type === 'pointerup' && Math.abs(dx) > one.offsetWidth / 3) swipe(Math.sign(dx)); else one.style.transform = ''; };
stack.onpointerup = stack.onpointercancel = drop;
stack.onclick = (e) => { if (!moved && front()?.contains(e.target)) open(front()); }; // a drag also ends in a click
```

`open` is the card from section 1.
