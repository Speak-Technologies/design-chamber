// Random turns on repeated cards and rules that follow each one by a key of its own (QA of C5): a value of the user's is
// never put into another card or rule, one that was set back is always listed, and nothing the agent wrote is written over.
// `pool`: both sides also write from the same few words. More seeds: `DC_GUARD_SEEDS=40000`.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cssAdapter, htmlAdapter, textEditOf, type TextEdit } from '../../../src/service/guard/text-adapter.ts';
import { randomOf } from './history-rig.ts';
type M = { key: string; v: Record<string, string> };
const F = ['color', 'title', 'body', 'href'];
const html = (ms: M[], pad: string) => `<!doctype html>\n<html>\n<body>\n${ms.map((m) => `${pad}<section class="card" style="color: ${m.v.color}; margin: 0">\n${pad}  <h2>${m.v.title}</h2>\n${pad}  <p>${m.v.body}</p>\n${pad}  <a href="${m.v.href}">More</a>\n${pad}</section>\n`).join('')}</body>\n</html>\n`;
const HRE = /style="color: ([^;"]*); margin: 0">\s*<h2>([^<]*)<\/h2>\s*<p>([^<]*)<\/p>\s*<a href="([^"]*)"/gd;
const C = ['a', 'b', 'c'];
const css = (ms: M[], pad: string) => ms.map((m) => `.${m.v.sel} {\n${pad}color: ${m.v.a};\n${pad}background: ${m.v.b};\n${pad}padding: ${m.v.c};\n}\n`).join('');
const CRE = /\{\s*color: ([^;]*);\s*background: ([^;]*);\s*padding: ([^;]*);/gd;
const cells = (text: string, re: RegExp) => [...text.matchAll(re)].map((m) => (m.indices ?? []).slice(1).map(([s, e]) => ({ s, e, value: text.slice(s, e) })));
const POOL = ['pricing.html', 'var(--brand)', 'Free shipping', 'red', '#', 'Same words here.'];
const play = (seed: number, isCss: boolean, usePool: boolean) => {
  const r = randomOf(seed); const below = (n: number) => Math.floor(r() * n); let n = 0;
  const ad = isCss ? cssAdapter : htmlAdapter; const fields = isCss ? C : F; const re = isCss ? CRE : HRE; const draw = isCss ? css : html;
  const word = (w: string) => (usePool && r() < 0.4 ? POOL[below(POOL.length)]! : `${w}${(n += 1)} text`);
  let keyN = 0; const mk = (): M => ({ key: `k${(keyN += 1)}`, v: isCss ? { sel: r() < 0.3 ? 'card' : `c${keyN}`, a: 'red', b: '#fff', c: '0' } : { color: 'red', title: `Plan ${keyN}`, body: 'Same words here.', href: '#' } });
  let ms = [mk(), mk(), mk(), mk()]; let pad = '  '; let text = draw(ms, pad); let held: TextEdit[] = [];
  const copies: { ms: M[]; pad: string }[] = [{ ms: structuredClone(ms), pad }];
  const wants = new Map<string, { mine: string; past: Set<string> }>(); const looks = new Map<string, { sel: string; seen: Set<string> }>();
  const look = (): void => ms.forEach((m) => { const own = looks.get(m.key) ?? { sel: m.v.sel ?? '', seen: new Set<string>() }; own.seen.add(JSON.stringify(m.v)); looks.set(m.key, own); }); const story: string[] = [];
  const out = { silent: 0, wrong: 0, agentLost: 0, put: 0, lost: 0, eg: '' };
  const note = (k: 'silent' | 'wrong' | 'agentLost', what: string) => { out[k] += 1; if (out.eg === '') out.eg = `${k} ${what} seed ${seed}\n${story.join('\n')}`; };
  for (let step = 0; step < 14; step += 1) {
    look();
    if (r() < 0.5 && ms.length) {
      const i = below(ms.length), f = below(fields.length); const cell = cells(text, re)[i]![f]!; const field = fields[f]!; const now = word('U'); if (now === cell.value) continue;
      const after = text.slice(0, cell.s) + now + text.slice(cell.e);
      const made = textEditOf(`e_${String(seed * 100 + step).padStart(12, '0')}`, step, [{ after, runs: [{ start: cell.s, end: cell.s + now.length, was: cell.value }] }], 'x'); if (made === null) continue; held = ad.fold(held, made);
      const id = `${ms[i]!.key}.${field}`; const w = wants.get(id) ?? { mine: '', past: new Set<string>() }; if (w.mine && w.mine === cell.value) w.past.add(w.mine); w.past.add(cell.value); w.past.delete(now); w.mine = now; wants.set(id, w);
      ms = structuredClone(ms); ms[i]!.v[field] = now; text = after; story.push(`user ${id} ${cell.value} -> ${now}`);
      if (r() < 0.5) copies.push({ ms: structuredClone(ms), pad });
    } else {
      const from = structuredClone(r() < 0.4 ? { ms, pad } : copies[below(copies.length)]!); const a = from.ms; let p = from.pad;
      for (let k = below(4); k >= 0; k -= 1) {
        const roll = below(7), at = below(a.length || 1);
        if (roll < 2 || !a.length) { const m = mk(); m.v[fields[below(fields.length)]!] = word('A'); a.splice(below(a.length + 1), 0, m); }
        else if (roll === 2) a.splice(at, 1); else if (roll === 3) a.push(...a.splice(at, 1)); else if (roll === 4) p = p === '  ' ? '\t' : '  ';
        else a[at]!.v[fields[below(fields.length)]!] = word('A');
      }
      const theirs = draw(a, p); const res = ad.apply(theirs, held); held = res.held as TextEdit[];
      const result = res.text ?? theirs; const rc = cells(result, re); const lost = res.lost.map((d) => d.what.words); out.put += res.kept.length; out.lost += lost.length;
      story.push(`agent ${a.map((m) => `${m.key}:${fields.map((f) => m.v[f]).join('|')}`).join('  ')} => lost ${lost}`);
      const before = a.map((m) => JSON.stringify(m.v));
      a.forEach((m, i) => fields.forEach((field, f) => {
        const was = m.v[field]!, is = rc[i]![f]!.value; const w = wants.get(`${m.key}.${field}`);
        // The user's own is gone and this one took its place looking the same in every byte: nothing in the file tells them apart. A rule is its selector.
        const same = [...looks].some(([key, own]) => {
          const other = wants.get(`${key}.${field}`);
          return !a.some((one) => one.key === key) && (isCss ? own.sel === m.v.sel && a.filter((one) => one.v.sel === m.v.sel).length === 1 : own.seen.has(before[i] ?? '')) && other?.mine === is && other.past.has(was);
        });
        if (is !== was && same) { /* the same rule */ }
        else if (is !== was) { if (!w || is !== w.mine) note('wrong', `${m.key}.${field} ${was} -> ${is}`); else if (!w.past.has(was)) note('agentLost', `${m.key}.${field} ${was} -> ${is}`); }
        else if (w && was !== w.mine && w.past.has(was) && !lost.includes(w.mine)) note('silent', `${m.key}.${field} wanted ${w.mine} has ${was}`);
        m.v[field] = is;
      }));
      ms = a; pad = p; text = result; if (r() < 0.5) copies.push({ ms: structuredClone(ms), pad });
    }
  }
  return out;
};
const SEEDS = Number(process.env.DC_GUARD_SEEDS ?? 1500);
const FROM = Number(process.env.DC_GUARD_FROM ?? 1);
for (const isCss of [false, true])
  for (const pool of [false, true])
    test(`${isCss ? 'rules' : 'cards'}${pool ? ', the same few words on both sides' : ''}: never the wrong one, never unsaid`, { timeout: 900_000 }, () => {
      const sum = { silent: 0, wrong: 0, agentLost: 0, put: 0, lost: 0 };
      const faults: string[] = [];
      for (let seed = FROM; seed <= SEEDS; seed += 1) {
        const one = play(seed, isCss, pool);
        for (const key of Object.keys(sum) as (keyof typeof sum)[]) sum[key] += one[key];
        if (one.eg !== '') faults.push(one.eg);
      }
      faults.sort((a, b) => a.length - b.length);
      assert.equal(faults.length, 0, `${JSON.stringify(sum)}\n${faults[0]}`);
      assert.ok(sum.put > (SEEDS - FROM) / 2, `it still puts values back: ${JSON.stringify(sum)}`);
      if (process.env.DC_GUARD_SEEDS !== undefined) console.error(JSON.stringify(sum));
    });
