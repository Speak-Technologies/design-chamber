// Random turns on repeated cards and rules that follow each one by a key of its own (QA of C5): a value of the user's is
// never put into another card or rule, one that was set back is always listed, and nothing the agent wrote is written over.
// A rule is its selector and a part with a class of its own is that class: gone and written again, it is the same one, as long
// as no copy has two. `pool`: both sides also write from the same few words. More seeds: `DC_GUARD_SEEDS=40000`.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cssAdapter, htmlAdapter, textEditOf, type TextEdit } from '../../../src/service/guard/text-adapter.ts';
import { randomOf } from './history-rig.ts';
type M = { key: string; v: Record<string, string> };
const F = ['color', 'title', 'body', 'href'];
const html = (ms: M[], pad: string) => `<!doctype html>\n<html>\n<body>\n${ms.map((m) => `${pad}<section class="card" style="color: ${m.v.color}; margin: 0">\n${pad}  <h2>${m.v.title}</h2>\n${pad}  <p>${m.v.body}</p>\n${pad}  <a href="${m.v.href}">More</a>\n${pad}</section>\n`).join('')}</body>\n</html>\n`;
const HRE = /style="color: ([^;"]*); margin: 0">\s*<h2>([^<]*)<\/h2>\s*<p>([^<]*)<\/p>\s*<a href="([^"]*)"/gd;
// Parts with a class of their own (three in ten share one), and two paragraphs that are told apart by nothing but their place.
const N = ['title', 'body', 'note', 'href'];
const parts = (ms: M[], pad: string) => `<!doctype html>\n<html>\n<body>\n${ms.map((m) => `${pad}<section class="${m.v.sel}">\n${pad}  <h2>${m.v.title}</h2>\n${pad}  <p>${m.v.body}</p>\n${pad}  <p>${m.v.note}</p>\n${pad}  <a href="${m.v.href}">More</a>\n${pad}</section>\n`).join('')}</body>\n</html>\n`;
const NRE = /<h2>([^<]*)<\/h2>\s*<p>([^<]*)<\/p>\s*<p>([^<]*)<\/p>\s*<a href="([^"]*)"/gd;
const C = ['a', 'b', 'c'];
const css = (ms: M[], pad: string) => ms.map((m) => `.${m.v.sel} {\n${pad}color: ${m.v.a};\n${pad}background: ${m.v.b};\n${pad}padding: ${m.v.c};\n}\n`).join('');
const CRE = /\{\s*color: ([^;]*);\s*background: ([^;]*);\s*padding: ([^;]*);/gd;
const cells = (text: string, re: RegExp) => [...text.matchAll(re)].map((m) => (m.indices ?? []).slice(1).map(([s, e]) => ({ s, e, value: text.slice(s, e) })));
const POOL = ['pricing.html', 'var(--brand)', 'Free shipping', 'red', '#', 'Same words here.'];
type Kind = 'cards' | 'lists' | 'parts' | 'rules';
const play = (seed: number, kind: Kind, usePool: boolean) => {
  const r = randomOf(seed); const below = (n: number) => Math.floor(r() * n); let n = 0;
  const ad = kind === 'rules' ? cssAdapter : htmlAdapter; const [fields, re, draw] = { cards: [F, HRE, html] as const, lists: [F, HRE, html] as const, parts: [N, NRE, parts] as const, rules: [C, CRE, css] as const }[kind];
  const word = (w: string) => (usePool && r() < 0.4 ? POOL[below(POOL.length)]! : `${w}${(n += 1)} text`);
  let keyN = 0; const mk = (): M => ({ key: `k${(keyN += 1)}`, v: kind === 'rules' ? { sel: r() < 0.3 ? 'card' : `c${keyN}`, a: 'red', b: '#fff', c: '0' } : kind === 'parts' ? { sel: r() < 0.3 ? 'card' : `c${keyN}`, title: `Plan ${keyN}`, body: `About ${keyN}.`, note: r() < 0.5 ? 'Same words here.' : `Note ${keyN}.`, href: '#' } : { color: 'red', title: `Plan ${keyN}`, body: 'Same words here.', href: '#' } });
  let ms = Array.from({ length: kind === 'lists' ? 20 : 4 }, mk); let pad = '  '; let text = draw(ms, pad); let held: TextEdit[] = [];
  const copies: { ms: M[]; pad: string }[] = [{ ms: structuredClone(ms), pad }];
  const wants = new Map<string, { mine: string; past: Set<string>; at: number; file?: string }>(); /** What the user typed in the very element, whatever took its name since. */
  const typed = new Map<string, { mine: string; past: Set<string> }>();
  const looks = new Map<string, { sel: string; seen: Set<string> }>();
  const look = (): void => ms.forEach((m) => { const own = looks.get(m.key) ?? { sel: m.v.sel ?? '', seen: new Set<string>() }; own.seen.add(JSON.stringify(m.v)); looks.set(m.key, own); });
  /** Names two had in one copy since the user's first edit: they name nothing. */
  const twice = new Set<string>();
  /** One with the only name is the one that had it: what the user wanted there is wanted here. */
  const adopt = (list: readonly M[]): void => list.forEach((m) => {
    if (held.length > 0 && m.v.sel !== undefined && list.filter((one) => one.v.sel === m.v.sel).length > 1) twice.add(m.v.sel);
    if (held.length === 0 || m.v.sel === undefined || twice.has(m.v.sel)) return;
    for (const [key, own] of looks) for (const field of fields) {
      const was = wants.get(`${key}.${field}`); const id = `${m.key}.${field}`; const now = wants.get(id);
      if (key === m.key || own.sel !== m.v.sel || was === undefined) continue;
      wants.delete(`${key}.${field}`);
      const [last, first] = now !== undefined && now.at > was.at ? [now, was] : [was, now];
      const past = new Set([...last.past, ...(first?.past ?? []), ...(first === undefined ? [] : [first.mine])]); past.delete(last.mine);
      wants.set(id, { ...last, past });
    }
  }); const story: string[] = [];
  const out = { silent: 0, wrong: 0, agentLost: 0, put: 0, lost: 0, eg: '' };
  const note = (k: 'silent' | 'wrong' | 'agentLost', what: string) => { out[k] += 1; if (out.eg === '') out.eg = `${k} ${what} seed ${seed}\n${story.join('\n')}`; };
  for (let step = 0; step < 14; step += 1) {
    look();
    adopt(ms);
    if (r() < 0.5 && ms.length) {
      const i = below(ms.length), f = below(fields.length); const cell = cells(text, re)[i]![f]!; const field = fields[f]!; const now = word('U'); if (now === cell.value) continue;
      const after = text.slice(0, cell.s) + now + text.slice(cell.e);
      const made = textEditOf(`e_${String(seed * 100 + step).padStart(12, '0')}`, step, [{ after, runs: [{ start: cell.s, end: cell.s + now.length, was: cell.value }] }], 'x'); if (made === null) continue; held = ad.fold(held, made);
      const id = `${ms[i]!.key}.${field}`; const w = wants.get(id) ?? { mine: '', past: new Set<string>(), at: 0 }; w.at = step; w.file = after; if (w.mine && w.mine === cell.value) w.past.add(w.mine); w.past.add(cell.value); w.past.delete(now); w.mine = now; wants.set(id, w); typed.set(id, { mine: now, past: new Set([...(typed.get(id)?.past ?? []), ...w.past]) });
      adopt(ms); ms = structuredClone(ms); ms[i]!.v[field] = now; text = after; story.push(`user ${id} ${cell.value} -> ${now}`);
      if (r() < 0.5) copies.push({ ms: structuredClone(ms), pad });
    } else {
      const from = structuredClone(r() < 0.4 ? { ms, pad } : copies[below(copies.length)]!); const a = from.ms; let p = from.pad;
      for (let k = below(kind === 'lists' ? 2 : 4); k >= 0; k -= 1) {
        // In a long list: another row where one stood, which is gone or at the end now.
        if (kind === 'lists' && a.length > 0 && r() < 0.3) { const m = mk(); if (r() < 0.7) m.v[fields[below(fields.length)]!] = word('A'); const [gone] = a.splice(below(a.length), 1, m); if (gone !== undefined && r() < 0.5) a.push(gone); continue; }
        const roll = below(7), at = below(a.length || 1);
        if (roll < 2 || !a.length) { const m = mk(); m.v[fields[below(fields.length)]!] = word('A'); a.splice(below(a.length + 1), 0, m); }
        else if (roll === 2) a.splice(at, 1); else if (roll === 3) a.push(...a.splice(at, 1)); else if (roll === 4) p = p === '  ' ? '\t' : '  ';
        else a[at]!.v[fields[below(fields.length)]!] = word('A');
      }
      const theirs = draw(a, p); const res = ad.apply(theirs, held); held = res.held as TextEdit[];
      const result = res.text ?? theirs; const rc = cells(result, re); const lost = res.lost.map((d) => d.what.words); out.put += res.kept.length; out.lost += lost.length;
      story.push(`agent ${a.map((m) => `${m.key}:${fields.map((f) => m.v[f]).join('|')}`).join('  ')} => lost ${lost}`);
      const before = a.map((m) => JSON.stringify(m.v)); adopt(a);
      a.forEach((m, i) => fields.forEach((field, f) => {
        const was = m.v[field]!, is = rc[i]![f]!.value; const w = wants.get(`${m.key}.${field}`);
        // The user's own is gone and this one took its place looking the same in every byte: nothing in the file tells them apart.
        const same = [...looks].some(([key, own]) => { const other = wants.get(`${key}.${field}`); return !a.some((one) => one.key === key) && own.seen.has(before[i] ?? '') && other?.mine === is && other.past.has(was); });
        const its = typed.get(`${m.key}.${field}`);
        // `w.file`: a copy that is byte for byte the file as the user left it has their edit in it.
        if (is !== was && (same || (its?.mine === is && its.past.has(was)))) { /* the same rule */ }
        else if (is !== was) { if (!w || is !== w.mine) note('wrong', `${m.key}.${field} ${was} -> ${is}`); else if (!w.past.has(was)) note('agentLost', `${m.key}.${field} ${was} -> ${is}`); }
        else if (w && was !== w.mine && w.past.has(was) && !lost.includes(w.mine) && w.file !== theirs) note('silent', `${m.key}.${field} wanted ${w.mine} has ${was}`);
        m.v[field] = is;
      }));
      ms = a; pad = p; text = result; if (r() < 0.5) copies.push({ ms: structuredClone(ms), pad });
    }
  }
  return out;
};
const SEEDS = Number(process.env.DC_GUARD_SEEDS ?? 1500);
const FROM = Number(process.env.DC_GUARD_FROM ?? 1);
const NAMES = { cards: 'cards', lists: 'twenty cards', parts: 'parts with a class of their own', rules: 'rules' } as const;
for (const kind of ['cards', 'lists', 'parts', 'rules'] as const)
  for (const pool of [false, true])
    test(`${NAMES[kind]}${pool ? ', the same few words on both sides' : ''}: never the wrong one, never unsaid`, { timeout: 900_000 }, () => {
      const sum = { silent: 0, wrong: 0, agentLost: 0, put: 0, lost: 0 };
      const faults: string[] = [];
      for (let seed = FROM; seed <= SEEDS; seed += 1) {
        const one = play(seed, kind, pool);
        for (const key of Object.keys(sum) as (keyof typeof sum)[]) sum[key] += one[key];
        if (one.eg !== '') faults.push(one.eg);
      }
      faults.sort((a, b) => a.length - b.length);
      assert.equal(faults.length, 0, `${JSON.stringify(sum)}\n${faults[0]}`);
      // Cards told apart by one word only are the least sure: 0.44 a history. Parts and rules: 3.5.
      assert.ok(sum.put > ((SEEDS - FROM) * (kind === 'cards' || kind === 'lists' ? 1 : 8)) / 4, `it still puts values back: ${JSON.stringify(sum)}`);
      if (process.env.DC_GUARD_SEEDS !== undefined) console.error(JSON.stringify(sum));
    });
