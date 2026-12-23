// The XML a workbook holds, read as a stream (documentation/specs/phase-4-data-technical.md AD-D5). Untrusted text, so
// this is a small tokenizer of its own, not a DOM: it keeps one unfinished tag at most, never looks at a character more
// than a few times, and expands nothing. `<!DOCTYPE`, `<!ENTITY` and every other `<!` declaration are refused, only the
// five predefined entities and numeric references are decoded, and depth, attributes and tag length are capped.

import { XLSX_DAMAGED, XLSX_UNSAFE, XlsxRefused } from './zip-read.ts';

export const XML_ATTRS_MAX = 64;
/** One tag from `<` to `>`. A workbook's longest real tags are a few hundred characters. */
export const XML_TAG_CHARS_MAX = 64 * 1024;
/** `&#x10FFFF;` is the longest reference decoded; a little room for leading zeros. */
const REFERENCE_CHARS_MAX = 12;

export type XmlHandler = {
  /** `name` without its namespace prefix. A self-closing element gets `open` then `close`. */
  open(name: string, attrs: ReadonlyMap<string, string>): void;
  close(name: string): void;
  /** Character data, decoded, in pieces of any size. */
  text(piece: string): void;
};

export const localName = (name: string): string => name.slice(name.indexOf(':') + 1);

const damaged = (): XlsxRefused => new XlsxRefused(XLSX_DAMAGED);

const NAMED: Readonly<Record<string, string>> = Object.freeze({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" });

const reference = (body: string): string => {
  if (Object.hasOwn(NAMED, body)) return NAMED[body] ?? '';
  const hex = /^#x([0-9A-Fa-f]{1,8})$/.exec(body);
  const decimal = hex === null ? /^#([0-9]{1,8})$/.exec(body) : null;
  const code = hex !== null ? Number.parseInt(hex[1] ?? '', 16) : decimal !== null ? Number(decimal[1]) : NaN;
  if (!(code >= 0 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) throw damaged();
  return String.fromCodePoint(code);
};

export const decodeReferences = (raw: string): string => {
  let amp = raw.indexOf('&');
  if (amp < 0) return raw;
  const parts: string[] = [];
  let at = 0;
  while (amp >= 0) {
    let end = amp + 1;
    while (end < raw.length && end - amp < REFERENCE_CHARS_MAX && raw.charCodeAt(end) !== 0x3b) end += 1;
    if (raw.charCodeAt(end) !== 0x3b) throw damaged();
    parts.push(raw.slice(at, amp), reference(raw.slice(amp + 1, end)));
    at = end + 1;
    amp = raw.indexOf('&', at);
  }
  parts.push(raw.slice(at));
  return parts.join('');
};

const isSpace = (code: number): boolean => code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;

type Skip = { until: string; text: boolean };

export class XmlReader {
  private readonly handler: XmlHandler;
  private readonly depthMax: number;
  private buffer = '';
  private readonly stack: string[] = [];
  /** Inside a comment, a processing instruction or CDATA: what ends it. */
  private skip: Skip | null = null;
  /** How far into an unfinished tag (at the start of `buffer`) the search for its `>` got, and the open quote there. */
  private scanned = 0;
  private quote = 0;
  private roots = 0;
  /** Set by the handler's owner to stop early (the head of a sheet). */
  stopped = false;

  constructor(handler: XmlHandler, depthMax: number) {
    this.handler = handler;
    this.depthMax = depthMax;
  }

  push(chunk: string): void {
    const buffer = this.buffer + chunk;
    let at = 0;
    while (at < buffer.length && !this.stopped) {
      if (this.skip !== null) {
        const end = buffer.indexOf(this.skip.until, at);
        if (end < 0) {
          const keep = Math.max(at, buffer.length - (this.skip.until.length - 1));
          if (this.skip.text && keep > at) this.handler.text(buffer.slice(at, keep));
          at = keep;
          break;
        }
        if (this.skip.text && end > at) this.handler.text(buffer.slice(at, end));
        at = end + this.skip.until.length;
        this.skip = null;
        continue;
      }
      if (buffer.charCodeAt(at) !== 0x3c) {
        let end = buffer.indexOf('<', at);
        if (end < 0) {
          end = buffer.length;
          // A reference cut by the chunk's end waits for the rest.
          const tail = Math.max(at, end - REFERENCE_CHARS_MAX);
          const amp = buffer.slice(tail).lastIndexOf('&');
          if (amp >= 0 && buffer.indexOf(';', tail + amp) < 0) end = tail + amp;
          if (end === at) break;
        }
        const raw = buffer.slice(at, end);
        if (this.stack.length > 0) this.handler.text(decodeReferences(raw));
        else if (raw.trim() !== '') throw damaged();
        at = end;
        continue;
      }
      // Markup. `<![CDATA[` is nine characters: wait until the kind can be told.
      const left = buffer.length - at;
      const next = buffer.charCodeAt(at + 1);
      if (left < 2) break;
      if (next === 0x21) {
        if (buffer.startsWith('<!--', at)) {
          this.skip = { until: '-->', text: false };
          at += 4;
        } else if (buffer.startsWith('<![CDATA[', at) && this.stack.length > 0) {
          this.skip = { until: ']]>', text: true };
          at += 9;
        } else if (left < 9 && ('<![CDATA['.startsWith(buffer.slice(at)) || '<!--'.startsWith(buffer.slice(at)))) break;
        else throw new XlsxRefused(XLSX_UNSAFE);
        continue;
      }
      if (next === 0x3f) {
        this.skip = { until: '?>', text: false };
        at += 2;
        continue;
      }
      const end = this.tagEnd(buffer, at);
      if (end < 0) break;
      this.tag(buffer.slice(at + 1, end));
      at = end + 1;
    }
    this.buffer = buffer.slice(at);
  }

  /** The end of the input: anything unfinished is damage. */
  end(): void {
    if (this.stopped) return;
    if (this.skip !== null || this.buffer.trim() !== '' || this.stack.length > 0 || this.roots === 0) throw damaged();
  }

  /** The index of the tag's `>`, or -1 when more input is needed. Resumes where it stopped. */
  private tagEnd(buffer: string, at: number): number {
    for (let n = at + Math.max(1, this.scanned); n < buffer.length; n += 1) {
      if (n - at > XML_TAG_CHARS_MAX) throw new XlsxRefused(XLSX_UNSAFE);
      const code = buffer.charCodeAt(n);
      if (this.quote !== 0) {
        if (code === this.quote) this.quote = 0;
      } else if (code === 0x22 || code === 0x27) this.quote = code;
      else if (code === 0x3e) {
        this.scanned = 0;
        return n;
      } else if (code === 0x3c) throw damaged();
    }
    this.scanned = buffer.length - at;
    return -1;
  }

  private tag(body: string): void {
    if (body.charCodeAt(0) === 0x2f) {
      const name = body.slice(1).trimEnd();
      if (this.stack.pop() !== name) throw damaged();
      this.handler.close(localName(name));
      return;
    }
    const selfClosing = body.endsWith('/');
    const inner = selfClosing ? body.slice(0, -1) : body;
    let n = 0;
    while (n < inner.length && !isSpace(inner.charCodeAt(n))) n += 1;
    const name = inner.slice(0, n);
    if (name === '') throw damaged();
    const attrs = new Map<string, string>();
    let count = 0;
    for (;;) {
      while (n < inner.length && isSpace(inner.charCodeAt(n))) n += 1;
      if (n >= inner.length) break;
      const equals = inner.indexOf('=', n);
      if (equals < 0) throw damaged();
      const key = inner.slice(n, equals).trimEnd();
      let open = equals + 1;
      while (open < inner.length && isSpace(inner.charCodeAt(open))) open += 1;
      const quote = inner.charAt(open);
      if (key === '' || (quote !== '"' && quote !== "'")) throw damaged();
      const close = inner.indexOf(quote, open + 1);
      if (close < 0) throw damaged();
      count += 1;
      if (count > XML_ATTRS_MAX) throw new XlsxRefused(XLSX_UNSAFE);
      attrs.set(key, decodeReferences(inner.slice(open + 1, close)));
      n = close + 1;
    }
    if (this.stack.length === 0) {
      this.roots += 1;
      if (this.roots > 1) throw damaged();
    }
    if (this.stack.length + 1 > this.depthMax) throw new XlsxRefused(XLSX_UNSAFE);
    const local = localName(name);
    this.handler.open(local, attrs);
    if (selfClosing) this.handler.close(local);
    else this.stack.push(name);
  }
}
