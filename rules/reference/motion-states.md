# Motion: things that change

Code for reference/motion.md section 5.

## 1. Open and close: accordion, show more, a group

A `0fr` grid row eases to `1fr`, so the height moves without you knowing it. The child that is clipped has no padding or border of its own; put those one level in. `visibility` keeps closed links out of the Tab order.

```html
<button class="head" aria-expanded="false" aria-controls="delivery">Delivery</button>
<div class="fold" id="delivery"><div><p>Sent within two days. <a href="#returns">Returns</a></p></div></div>
```
```css
.fold { display: grid; grid-template-rows: 0fr; visibility: hidden;
  transition: grid-template-rows 160ms cubic-bezier(.4,0,1,1), visibility 0s 160ms; }
.fold > div { min-height: 0; overflow: hidden; }
[aria-expanded="true"] + .fold { grid-template-rows: 1fr; visibility: visible;
  transition: grid-template-rows 240ms cubic-bezier(.2,0,0,1), visibility 0s; }
@media (prefers-reduced-motion: reduce) { .fold, [aria-expanded="true"] + .fold { transition: none; } }
```
```js
for (const head of document.querySelectorAll('.head')) head.onclick = () => head.setAttribute('aria-expanded', head.getAttribute('aria-expanded') !== 'true');
```

Show more is the same: the first lines stay outside the fold and the button's words change.

## 2. Collapsing sidebar

```html
<div class="shell"><nav><button data-narrow aria-expanded="true" aria-label="Menu">&#9776;</button><a href="#in"><i>&#9679;</i> <span>Inbox</span></a></nav><main>Today</main></div>
```
```css
.shell { display: grid; grid-template-columns: 240px minmax(0, 1fr); transition: grid-template-columns 240ms cubic-bezier(.4,0,.2,1); }
.shell.narrow { grid-template-columns: 56px minmax(0, 1fr); }
.shell nav { overflow: hidden; white-space: nowrap; padding: 8px; }
.shell nav button { width: 40px; padding-inline: 0; }
.shell nav a { display: block; padding: 8px 14px; }
.shell nav span { transition: opacity 120ms; }
.shell.narrow nav span { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .shell, .shell nav span { transition: none; } }
```
```js
document.querySelector('[data-narrow]').onclick = (e) => { const narrow = document.querySelector('.shell').classList.toggle('narrow'); e.currentTarget.setAttribute('aria-expanded', !narrow); };
```

The labels fade but stay in the page, so the links keep their names.

## 3. Loading

The spinner waits 300 ms, so a quick save shows no flash. The label and the spinner share one cell, so the button keeps its width.

```html
<button class="save" type="button"><span class="label">Save changes</span><span class="spin" aria-hidden="true"></span></button>
<figure class="media"><img src="assets/studio.jpg" width="800" height="600" alt="The studio"></figure>
<p class="skel"></p>
```
```css
.save { display: inline-grid; place-items: center; }
.save > * { grid-area: 1 / 1; }
.spin { width: 1em; height: 1em; border: 2px solid; border-right-color: transparent; border-radius: 50%; visibility: hidden; }
.save[aria-busy="true"] .label { animation: out 0s 300ms forwards; }
.save[aria-busy="true"] .spin { visibility: visible; animation: late 0s 300ms backwards, turn .8s linear infinite; }
@keyframes turn { to { rotate: 1turn; } }
@keyframes late { from { visibility: hidden; } }
@keyframes out { to { opacity: 0; } }
.media { aspect-ratio: 4 / 3; margin: 0; background: rgb(128 128 128 / .15); }
.media img { width: 100%; height: 100%; object-fit: cover; }
.skel { height: 1lh; border-radius: 4px; background: rgb(128 128 128 / .2); animation: pulse .8s ease-in-out infinite alternate; }
@keyframes pulse { to { opacity: .5; } }
@media (prefers-reduced-motion: reduce) {
  .save[aria-busy="true"] .spin { animation-duration: 0s, 2.4s; }
  .skel { animation: none; } }
```
```js
const save = document.querySelector('.save');
save.onclick = async () => {
  if (save.getAttribute('aria-busy') === 'true') return; // no second send
  save.setAttribute('aria-busy', 'true');
  await new Promise((done) => setTimeout(done, 1500)); // the real request
  save.removeAttribute('aria-busy');
};
```

A skeleton has the rows and heights of what replaces it.

## 4. Lists and new content

A view transition takes the page before and after a change: what moved slides, what is new fades in, what went fades out. Each item needs its own `view-transition-name`; two alike and nothing animates. Without support the change is instant.

```html
<button data-sort>Reverse</button>
<ul class="list">
  <li style="view-transition-name: item-1">Oat flour <button data-remove>Remove</button></li>
  <li style="view-transition-name: item-2">Sea salt <button data-remove>Remove</button></li>
  <li style="view-transition-name: item-3">Honey <button data-remove>Remove</button></li>
</ul>
```
```css
:root { view-transition-name: none; } /* only named things move; the rest stays pressable */
::view-transition { pointer-events: none; }
::view-transition-group(*) { animation-duration: 240ms; animation-timing-function: cubic-bezier(.2,0,0,1); }
@media (prefers-reduced-motion: reduce) {
  ::view-transition-group(*) { animation: none; }
  ::view-transition-old(*), ::view-transition-new(*) { animation-duration: 120ms; } }
```
```js
const change = (update) => document.startViewTransition ? document.startViewTransition(update) : update();
const list = document.querySelector('.list');
list.onclick = (e) => { const gone = e.target.closest('[data-remove]')?.closest('li'); if (gone) change(() => gone.remove()); };
document.querySelector('[data-sort]').onclick = () => change(() => list.append(...[...list.children].reverse()));
```

For tabs and filters, name the box whose content swaps and call `change`. Data still on its way: keep the old on screen until the new is ready, then call it once.

## 5. Nothing shifts

- Give every state the same border width (`transparent` at rest) and font weight.
- Keep a line free for an error message (`min-height: 1lh`), and lay toasts over the page, not in it.
- `scrollbar-gutter: stable` on a box that may start to scroll.
