// The interface's motion (src/ui/components/motion.ts): what opening, closing, reopening half way through a close and
// reduced motion leave in the page. The DOM here is a small stand-in; how it looks is the `motion` harness scenario.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { enterMotion, leaveMotion, settleMotion, swipeToClose } from '../../src/ui/components/motion.ts';
import { originAt, swipeCloses } from '../../src/ui/model/motion-model.ts';

type Box = { left: number; top: number; width: number; height: number };
type Running = { finished: Promise<void>; finish: () => void };

class FakeStyle {
  [name: string]: unknown;
  transform = '';
  transformOrigin = '';
  readonly vars = new Map<string, string>();
  setProperty(name: string, value: string): void {
    this.vars.set(name, value);
  }
}

type World = { reduced: boolean; styled: boolean; computed: { opacity: string; transform: string } };

class FakeEl {
  readonly attrs = new Map<string, string>();
  readonly children: FakeEl[] = [];
  parent: FakeEl | null = null;
  readonly style = new FakeStyle();
  readonly tagName: string;
  readonly world: World;
  box: Box = { left: 0, top: 0, width: 200, height: 100 };
  value = '';
  checked = false;
  type = '';
  scrollTop = 0;
  scrollLeft = 0;
  animations: Running[] = [];
  private readonly listeners = new Map<string, (event: unknown) => void>();

  constructor(world: World, tagName = 'DIV', attrs: Record<string, string> = {}) {
    this.world = world;
    this.tagName = tagName;
    for (const [name, value] of Object.entries(attrs)) this.attrs.set(name, value);
  }
  get isConnected(): boolean {
    return this.parent === null ? this.tagName === 'BODY' : this.parent.isConnected;
  }
  get ownerDocument(): unknown {
    const world = this.world;
    return { defaultView: { matchMedia: () => ({ matches: world.reduced }), getComputedStyle: () => world.computed }, createElement: () => new FakeEl(world) };
  }
  append(node: FakeEl): void {
    node.remove();
    node.parent = this;
    this.children.push(node);
  }
  before(node: FakeEl): void {
    const siblings = this.parent?.children;
    assert.ok(siblings, 'before() needs a parent');
    node.parent = this.parent;
    siblings.splice(siblings.indexOf(this), 0, node);
  }
  remove(): void {
    const siblings = this.parent?.children;
    if (siblings) siblings.splice(siblings.indexOf(this), 1);
    this.parent = null;
  }
  closest(): null {
    return null;
  }
  querySelectorAll(): FakeEl[] {
    return this.children.flatMap((child) => [child, ...child.querySelectorAll()]);
  }
  cloneNode(): FakeEl {
    const copy = new FakeEl(this.world, this.tagName, Object.fromEntries(this.attrs));
    copy.box = this.box;
    Object.assign(copy.style, { transform: this.style.transform, transformOrigin: this.style.transformOrigin });
    for (const child of this.children) copy.append(child.cloneNode());
    return copy;
  }
  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }
  getBoundingClientRect(): Box {
    return this.box;
  }
  /** A stylesheet gives an entering or leaving element one animation; without it (`styled: false`) there is none. */
  getAnimations(): Running[] {
    const moving = this.attrs.has('data-dc-motion') || this.attrs.has('data-dc-ghost') || this.attrs.has('data-dc-settling');
    if (!this.world.styled || !moving) return [];
    if (this.animations.length === 0) {
      let finish = (): void => undefined;
      const finished = new Promise<void>((resolve) => (finish = resolve));
      this.animations.push({ finished, finish });
    }
    return this.animations;
  }
  addEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.set(type, listener);
  }
  fire(type: string, event: Record<string, unknown>): void {
    this.listeners.get(type)?.(event);
  }
}

const world = (over: Partial<World> = {}): World => ({ reduced: false, styled: true, computed: { opacity: '1', transform: 'none' }, ...over });
/** The fake stands in for the DOM element the module expects. */
const as = (el: FakeEl): HTMLElement => el as unknown as HTMLElement;
const finish = async (el: FakeEl): Promise<void> => {
  for (const animation of el.animations) animation.finish();
  await new Promise((resolve) => setImmediate(resolve));
};

const page = (w: World): { body: FakeEl; menu: FakeEl; row: FakeEl } => {
  const body = new FakeEl(w, 'BODY');
  const menu = new FakeEl(w, 'DIV', { class: 'dc-popup', role: 'menu', id: 'm1' });
  const row = new FakeEl(w, 'BUTTON', { role: 'menuitem', id: 'm1-a', 'aria-describedby': 'x' });
  body.append(menu);
  menu.append(row);
  menu.box = { left: 100, top: 40, width: 200, height: 120 };
  return { body, menu, row };
};
const trigger: Box = { left: 260, top: 8, width: 28, height: 28 };

test('it grows from the trigger, whether the box hangs under it, sits over it or was pushed sideways', () => {
  assert.equal(originAt({ left: 100, top: 40, width: 200, height: 120 }, trigger), '174px -18px');
  assert.equal(originAt({ left: 100, top: -124, width: 200, height: 128 }, trigger), '174px 146px');
  assert.equal(originAt({ left: 40, top: 40, width: 200, height: 120 }, trigger), '234px -18px');
  assert.equal(originAt({ left: 0, top: 0, width: 10, height: 10 }, null), '50% 50%');
});

test('opening aims the origin at the trigger and takes its own mark off once it has landed', async () => {
  const { menu } = page(world());
  enterMotion(as(menu), 'menu', trigger);
  assert.equal(menu.attrs.get('data-dc-motion'), 'menu');
  assert.equal(menu.style.transformOrigin, '174px -18px');
  await finish(menu);
  assert.equal(menu.attrs.has('data-dc-motion'), false);
});

test('closing takes the element away at once and leaves an unfindable copy that goes when it has shrunk', async () => {
  const { body, menu } = page(world());
  leaveMotion(as(menu), 'menu', { trigger });
  assert.equal(menu.isConnected, false, 'the menu itself is gone before the call returns');
  assert.equal(body.children.length, 1);
  const ghost = body.children[0] as FakeEl;
  assert.notEqual(ghost, menu);
  assert.deepEqual([ghost.attrs.has('data-dc-ghost'), ghost.attrs.has('inert'), ghost.attrs.get('aria-hidden')], [true, true, 'true']);
  for (const node of [ghost, ...ghost.querySelectorAll()]) assert.deepEqual(['id', 'role', 'aria-describedby'].filter((name) => node.attrs.has(name)), []);
  assert.equal(ghost.style.transformOrigin, '174px -18px');
  await finish(ghost);
  assert.equal(body.children.length, 0);
  settleMotion('menu');
});

test('reopening half way through a close drops the old copy at once, and its late end does no harm', async () => {
  const w = world();
  const { body, menu } = page(w);
  leaveMotion(as(menu), 'menu');
  const ghost = body.children[0] as FakeEl;
  const next = new FakeEl(w, 'DIV', { class: 'dc-popup', role: 'menu' });
  body.append(next);
  enterMotion(as(next), 'menu', trigger);
  assert.deepEqual(body.children, [next]);
  await finish(ghost);
  assert.deepEqual(body.children, [next]);
  assert.equal(next.attrs.get('data-dc-motion'), 'menu');
  await finish(next);
});

test('a thing closed while still opening shrinks from where it had got to', () => {
  const { body, menu } = page(world({ computed: { opacity: '0.4', transform: 'matrix(0.8, 0, 0, 0.8, 0, 0)' } }));
  enterMotion(as(menu), 'menu', trigger);
  leaveMotion(as(menu), 'menu');
  const ghost = body.children[0] as FakeEl;
  assert.equal(ghost.attrs.has('data-dc-motion'), false);
  assert.equal(ghost.style.vars.get('--dc-from-opacity'), '0.4');
  assert.equal(ghost.style.vars.get('--dc-from-transform'), 'matrix(0.8, 0, 0, 0.8, 0, 0)');
  settleMotion('menu');
  assert.equal(body.children.length, 0);
});

test('reduced motion: nothing moves and no copy is left', () => {
  const { body, menu } = page(world({ reduced: true }));
  enterMotion(as(menu), 'menu', trigger);
  assert.equal(menu.attrs.has('data-dc-motion'), false);
  assert.equal(menu.style.transformOrigin, '');
  leaveMotion(as(menu), 'menu');
  assert.equal(body.children.length, 0);
});

test('a page without the stylesheet, and a thing too big to copy, close with no copy left behind', () => {
  const plain = page(world({ styled: false }));
  leaveMotion(as(plain.menu), 'menu');
  assert.equal(plain.body.children.length, 0);
  const big = page(world());
  for (let at = 0; at < 1600; at += 1) big.menu.append(new FakeEl(world()));
  leaveMotion(as(big.menu), 'menu');
  assert.equal(big.body.children.length, 0);
});

test('the copy keeps what was typed and ticked, and how far a list was scrolled', () => {
  const w = world();
  const { body, menu, row } = page(w);
  const area = new FakeEl(w, 'TEXTAREA');
  area.value = 'half a sentence';
  menu.append(area);
  row.scrollTop = 40;
  leaveMotion(as(menu), 'pop');
  const [ghostRow, ghostArea] = (body.children[0] as FakeEl).children as [FakeEl, FakeEl];
  assert.equal(ghostArea.value, 'half a sentence');
  assert.equal(ghostRow.scrollTop, 40);
  settleMotion('pop');
});

test('a sheet swiped down closes past the threshold or on a flick, and springs back otherwise', async () => {
  assert.deepEqual([swipeCloses(90, 900), swipeCloses(30, 40), swipeCloses(30, 400), swipeCloses(10, 5)], [true, true, false, false]);
  // The handler asks whether the press was on a button; nothing here is an Element.
  (globalThis as { Element?: unknown }).Element ??= class {};
  const w = world();
  const handle = new FakeEl(w);
  const panel = new FakeEl(w);
  let closes = 0;
  let enabled = true;
  swipeToClose(as(handle), as(panel), { enabled: () => enabled, close: () => (closes += 1) });
  const press = (type: string, y: number, at: number, pointerType = 'touch'): void => handle.fire(type, { pointerId: 1, isPrimary: true, pointerType, clientY: y, timeStamp: at, target: null });

  press('pointerdown', 100, 0);
  press('pointermove', 130, 300);
  assert.equal(panel.style.transform, 'translateY(30px)');
  press('pointerup', 130, 600);
  assert.equal(closes, 0);
  assert.equal(panel.style.transform, '');
  await finish(panel);
  assert.equal(panel.attrs.has('data-dc-settling'), false);

  press('pointerdown', 100, 0, 'mouse');
  press('pointermove', 300, 100, 'mouse');
  press('pointerup', 300, 200, 'mouse');
  enabled = false;
  press('pointerdown', 100, 0);
  press('pointerup', 300, 200);
  assert.equal(closes, 0);

  enabled = true;
  press('pointerdown', 100, 0);
  press('pointermove', 220, 500);
  press('pointerup', 220, 700);
  assert.equal(closes, 1);
});
