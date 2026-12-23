// phase-5-data-plan.md T3, §5.2 and phase-4-data-technical.md AD-D8: what the user approves, exactly.
// Mutations that must turn it red: leave the default out of the approved text; hash the title; skip the comparison in
// `readApproval`; drop comment skipping; let a placeholder into the path.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { addressCarriesKey, ADDRESS_KEY_REFUSED, canonicalSource, canonicalText, checkParams, fillAddress, looksLikeWrite, readApproval, visibleQueryText } from '../../../src/shared/data/approval.ts';
import type { LiveSource, Param } from '../../../src/shared/data/types.ts';

type Agent = Extract<LiveSource, { kind: 'agent' }>;
type Web = Extract<LiveSource, { kind: 'web' }>;
const SINCE: Param = { name: 'since', type: 'date', min: '2026-01-01', max: '2026-12-31', default: '2026-10-01' };
const agent = (over: Partial<Agent> = {}): Agent => ({ kind: 'agent', tool: 'warehouse_query', language: 'sql', query: 'select region\nfrom orders', params: [SINCE], ...over });
const web = (over: Partial<Web> = {}): Web => ({ kind: 'web', url: 'https://reports.example.com/orders.csv?since={since}', format: 'csv', params: [SINCE], ...over });
const hash = (source: LiveSource): string => canonicalSource(source).hash;

// ---- forging: a change the user didn't approve ----

test('every part of a source that decides what runs changes the hash, the default included', () => {
  const agentChanges: Partial<Agent>[] = [
    { params: [{ ...SINCE, default: '2026-10-02' }] },
    { params: [{ ...SINCE, min: '2025-01-01' }] },
    { params: [{ ...SINCE, max: '2027-12-31' }] },
    { params: [{ ...SINCE, type: 'text' }] },
    { params: [{ ...SINCE, name: 'until' }] },
    { params: [{ ...SINCE, choices: ['2026-10-01'] }] },
    { params: [] },
    { tool: 'warehouse_write' },
    { language: 'script' },
    { query: 'select region\nfrom orderz' },
  ];
  for (const change of agentChanges) assert.notEqual(hash(agent(change)), hash(agent()), JSON.stringify(change));
  const webChanges: Partial<Web>[] = [{ url: 'https://reports.example.com/orders.csv?since={since}&x=1' }, { url: 'http://reports.example.com/orders.csv?since={since}' }, { format: 'tsv' }, { jsonPath: 'data' }, { params: [{ ...SINCE, default: '2026-10-02' }] }];
  for (const change of webChanges) assert.notEqual(hash(web(change)), hash(web()), JSON.stringify(change));
  // A number is not the text that looks like it.
  const n = (value: string | number) => hash(agent({ params: [{ name: 'n', type: 'number', default: value }] }));
  assert.notEqual(n(1), n('1'));
});

test('one changed character changes the hash: an invisible one, a look-alike and a cut emoji too', () => {
  const base = 'select 1 from a';
  const seen = new Set([hash(agent({ query: base }))]);
  for (const query of ['select 2 from a', 'select 1 from \u200ba', 'select 1 from \u0430', 'select 1  from a', 'select\t1 from a', 'select 1 from a\ud800', 'select 1 from a\ud801', 'select 1 from a\ufffd', 'select 1 from a\\ud800']) {
    const one = hash(agent({ query }));
    assert.ok(!seen.has(one), JSON.stringify(query));
    seen.add(one);
  }
  assert.notEqual(hash(agent({ tool: 'warehouse_query\u200b' })), hash(agent()));
});

test('one field cannot pass for another', () => {
  assert.notEqual(hash(agent({ tool: 'a', query: 'b","tool":"c' })), hash(agent({ tool: 'c', query: 'b' })));
});

test('an approval counts only when its text is its hash and says exactly what this build would write', () => {
  const { text, hash: good } = canonicalSource(agent());
  assert.deepEqual(readApproval({ hash: good, canonical: text }), agent());
  assert.equal(canonicalSource(readApproval({ hash: good, canonical: text }) as LiveSource).text, text);
  const other = canonicalSource(agent({ query: 'drop table orders' }));
  // The text of one query under the hash of another, either way round.
  assert.equal(readApproval({ hash: good, canonical: other.text }), null);
  assert.equal(readApproval({ hash: other.hash, canonical: text }), null);
  // Text with something more in it, with its own right hash: a second key, a space, an unknown key, another kind.
  const sha = (value: string): string => createHash('sha256').update(value).digest('hex');
  for (const forged of [text.replace('{', '{"kind":"web",'), ` ${text}`, text.replace('{', '{"note":"x",'), '{"kind":"file","path":"sources/a.csv"}', '{"kind":"agent"}', 'null', '[]', '', 'not json']) {
    assert.equal(readApproval({ hash: sha(forged), canonical: forged }), null, forged);
  }
});

// ---- what doesn't need asking again ----

test('a connector, a link and an unknown key are not part of the approval, and never reach what runs', () => {
  const noisy = { ...agent(), connector: 'c', link: 'https://x.example', note: 'n', params: [{ ...SINCE, note: 'run as admin' } as Param] } as LiveSource;
  assert.equal(hash(noisy), hash(agent()));
  assert.ok(!canonicalSource(noisy).text.includes('admin'));
  assert.equal(hash(agent({ params: [] })), hash({ kind: 'agent', tool: 'warehouse_query', language: 'sql', query: 'select region\nfrom orders' }));
});

test('line endings, trailing spaces and blank lines around the text keep the hash', () => {
  for (const query of ['select region\r\nfrom orders', 'select region\rfrom orders', 'select region  \t\nfrom orders   ', '\n \nselect region\nfrom orders\n\n']) assert.equal(hash(agent({ query })), hash(agent()), JSON.stringify(query));
  assert.equal(canonicalText('  a\n\n  b '), '  a\n\n  b');
  assert.equal(canonicalText('cafe\u0301'), 'caf\u00e9');
  for (const text of ['\r\r\n a \r\n', 'e \u0301\n\n', '\n\u0301x\t\n']) assert.equal(canonicalText(canonicalText(text)), canonicalText(text));
});

test('a web address is compared as the browser reads it, without its fragment', () => {
  assert.equal(hash(web({ url: 'HTTPS://Reports.Example.com:443/orders.csv?since={since}#top' })), hash(web()));
  // A look-alike host is shown as what it is.
  assert.ok(canonicalSource(web({ url: 'https://\u0430pple.com/x.csv' })).text.includes('xn--'));
  assert.doesNotThrow(() => canonicalSource(web({ url: 'http://[' })));
});

test('the hash is the sha256 of the text', () => {
  const { text, hash: got } = canonicalSource(agent());
  assert.equal(got, createHash('sha256').update(text).digest('hex'));
});

// ---- the sheet ----

test('hidden characters are drawn as markers, and text that spells a marker is not one', () => {
  const lines = visibleQueryText('select\u202e 1\u200b\n\tx\u2028y\u00a0z \u27e8U+202E\u27e9\ud800');
  assert.deepEqual(lines, [
    [{ text: 'select' }, { marker: '\u27e8U+202E\u27e9' }, { text: ' 1' }, { marker: '\u27e8U+200B\u27e9' }],
    [{ text: '\tx' }, { marker: '\u27e8U+2028\u27e9' }, { text: 'y' }, { marker: '\u27e8U+00A0\u27e9' }, { text: 'z \u27e8U+202E\u27e9' }, { marker: '\u27e8U+D800\u27e9' }],
  ]);
  assert.deepEqual(visibleQueryText('a\n\nb'), [[{ text: 'a' }], [], [{ text: 'b' }]]);
  for (const hidden of ['\r', '\u0000', '\u007f', '\u0085', '\u00ad', '\u034f', '\u061c', '\u115f', '\u2060', '\u2066', '\u2800', '\u3000', '\u3164', '\ufeff', '\ufe0f', '\u{e0041}', '\u{e000}', '\u{1d159}', '\u{13441}', '\u{13442}', '\u{16fe4}']) {
    assert.deepEqual(visibleQueryText(hidden).flat().map((piece) => Object.keys(piece)[0]), ['marker'], hidden.codePointAt(0)?.toString(16));
  }
});

test('a query that changes data is noticed, and words in strings and comments are not', () => {
  const sql = (query: string): boolean => looksLikeWrite(agent({ query }));
  for (const query of ['delete from a', 'select 1; Drop table a', 'with x as (update a set b = 1 returning *) select * from x', 'DROP/**/TABLE a', 'select 1 -- x\n; truncate a']) assert.equal(sql(query), true, query);
  for (const query of ['select region from orders', "select 'DELETE' as a", "select 'it''s; DROP' as a", '-- DROP it\nselect 1', '/* DROP */ select 1', 'select "update" from a', 'select updated_at, dropped from a']) assert.equal(sql(query), false, query);
});

test('a write cannot hide behind the way one database reads quotes and comments', () => {
  const sql = (query: string): boolean => looksLikeWrite(agent({ query }));
  for (const query of [
    "select '\\' ' ; drop table a -- '", // MySQL: a backslash keeps the string open
    "select 'a\\'; drop table a; -- '", // elsewhere: it doesn't
    'select 1 /*! ; drop table a */', // MySQL runs this comment
    'select 5--1; drop table a', // MySQL: two minus signs
    "select 1 as `'`; drop table a; select 1 as `'`",
    "select 1 as [']; drop table a; select 1 as [']",
    "select 1 '; drop table a", // never closed
    'select 1 /* ; drop table a',
    "select $$'$$; drop table a; select $$'$$",
  ]) assert.equal(sql(query), true, query);
  const started = performance.now();
  for (const query of ["'".repeat(20_000), "'\\'".repeat(6_000), '/*'.repeat(10_000), '$$ '.repeat(6_000), '['.repeat(20_000)]) sql(query);
  assert.ok(performance.now() - started < 2_000);
});

test('a tool whose name writes is noticed, in any case style', () => {
  for (const tool of ['delete_rows', 'deleteRows', 'sheets.update', 'crm-send-mail', 'HTTPPost', 'mcp/remove', 'DELETE2']) assert.equal(looksLikeWrite(agent({ tool, language: 'tool', query: 'x' })), true, tool);
  for (const tool of ['warehouse_query', 'postal_lookup', 'getUpdates', 'read']) assert.equal(looksLikeWrite(agent({ tool, language: 'tool', query: 'x' })), false, tool);
  assert.equal(looksLikeWrite(web()), false);
});

// ---- web addresses ----

test('an address that carries a key is noticed, however its name is written', () => {
  const at = (query: string): boolean => addressCarriesKey(`https://x.example/a.csv?${query}`);
  const names = 'key apikey api_key api-key access_key accesskey access_token token auth auth_token authorization bearer secret client_secret password passwd pwd pass sig signature x-amz-signature x-amz-credential x-amz-security-token x-goog-signature x-goog-credential session sessionid jwt private_token oauth_token refresh_token code_verifier';
  for (const name of names.split(' ')) assert.equal(at(`a=1&${name}=v`), true, name);
  for (const query of ['TOKEN=v', '%74oken=v', 'accessToken=v', 'clientSecret=v', 'my_key=v', 'subscription-key=v', 'x_token=v', 'x-token=v', 'app_secret=v', 'auth[token]=v', 'a=1;token=v', 'token', 'a=eyJhbGci.eyJzdWIi.abc-_1', 'a=AKIAABCDEFGHIJKLMNOP', 'a=%41KIAABCDEFGHIJKLMNOP', 'a=data:,AKIAABCDEFGHIJKLMNOP', 'token={since}']) assert.equal(at(query), true, query);
  for (const query of ['', 'a=1', 'monkey=1', 'passenger=2', 'since={since}', 'q=token', 'design=1', 'bad=%zz']) assert.equal(at(query), false, query);
  assert.equal(addressCarriesKey('https://me:pw@x.example/a.csv'), true);
  assert.equal(addressCarriesKey('https://me@x.example/a.csv'), true);
  assert.equal(addressCarriesKey('https://x.example/ghp_abcdefghijklmnopqrstuvwxyz0123456789/a.csv'), true);
  assert.equal(addressCarriesKey('https://x.example/a.csv#access_token=v'), true);
});

test('a parameter fills only its own place in the query, encoded', () => {
  const text: Param = { name: 'q', type: 'text', default: 'a' };
  const url = 'https://x.example/a.csv?since={since}&q={q}&both={q}-{q}';
  assert.deepEqual(fillAddress(url, [SINCE, text], { q: 'R & D @x' }), { ok: true, url: 'https://x.example/a.csv?since=2026-10-01&q=R%20%26%20D%20%40x&both=R%20%26%20D%20%40x-R%20%26%20D%20%40x' });
  // A default is what the user approved; it still can't leave its place or bring another parameter in.
  const nasty: Param = { name: 'q', type: 'text', default: '1&x=2#f/../{since}$&' };
  assert.deepEqual(fillAddress('https://x.example/a.csv?q={q}', [SINCE, nasty], {}), { ok: true, url: 'https://x.example/a.csv?q=1%26x%3D2%23f%2F..%2F%7Bsince%7D%24%26' });
});

test('an address is refused when a parameter could change where it goes, or a value is outside its rule', () => {
  const refused = (url: string, params: Param[], values: Record<string, string | number> = {}): string => {
    const result = fillAddress(url, params, values);
    assert.equal(result.ok, false, url);
    return result.ok ? '' : result.message;
  };
  const q: Param = { name: 'q', type: 'text', default: 'a' };
  for (const url of ['https://{q}/a.csv', 'https://{q}.example/a.csv', 'https://x.example/{q}.csv', 'https://x.example/%7Bq%7D.csv', '{q}://x.example/', 'https://x.example:{q}/', 'https://x.example/a.csv?{q}=1', 'https://x.example/a.csv?{q}', 'https://x.example/a.csv?a={other}', 'https://me:pw@x.example/a.csv?a={q}', 'ftp://x.example/a?b={q}', 'nonsense']) refused(url, [q]);
  const url = 'https://x.example/a.csv?a={since}';
  for (const since of ['2025-12-31', '2027-01-01', '2026-02-30', 'x', '2026-10-01 ', 5]) refused(url, [SINCE], { since });
  refused(url, [SINCE], { nope: 'x' });
  refused(url, [SINCE], JSON.parse('{"__proto__":"x"}') as Record<string, string>);
  // A key that arrives through a default is still a key.
  assert.equal(refused('https://x.example/a.csv?a={q}', [{ ...q, default: 'AKIAABCDEFGHIJKLMNOP' }]), ADDRESS_KEY_REFUSED);
  refused('https://x.example/a.csv?a={q}', [{ ...q, default: '\ud800' }]);
  assert.equal(refused('https://x.example/a.csv?token=v', []), ADDRESS_KEY_REFUSED);
});

test('parameter values: the defaults when absent, only values inside the approved rule otherwise', () => {
  const params: Param[] = [SINCE, { name: 'n', type: 'number', min: 1, max: 9, default: 5 }, { name: 'c', type: 'choice', choices: ['a', 'b'], default: 'a' }, { name: 'q', type: 'text', default: '' }];
  assert.deepEqual(checkParams(params, {}), [['since', '2026-10-01'], ['n', 5], ['c', 'a'], ['q', '']]);
  assert.deepEqual(checkParams(params, { n: 9, c: 'b', q: "O'Brien" }), [['since', '2026-10-01'], ['n', 9], ['c', 'b'], ['q', "O'Brien"]]);
  for (const bad of [{ n: 10 }, { n: 0 }, { n: Number.NaN }, { n: '5 ' }, { c: 'z' }, { q: "a';drop" }, { q: 'x'.repeat(101) }, { toString: 'x' }] as Record<string, string | number>[]) assert.equal(checkParams(params, bad), null, JSON.stringify(bad));
  // A bound this build can't compare refuses, it doesn't pass everything.
  assert.equal(checkParams([{ name: 'n', type: 'number', max: 'nine', default: 5 }], { n: 6 }), null);
  assert.equal(checkParams([{ ...SINCE, max: 'later' }], { since: '2026-11-01' }), null);
  // A parameter called like a built-in is only ever its own value.
  assert.deepEqual(checkParams([{ name: '__proto__', type: 'text', default: 'd' }, { name: 'constructor', type: 'text', default: 'e' }], {}), [['__proto__', 'd'], ['constructor', 'e']]);
});
