// Methodology page: turns docs/methodology.md (markdown + a few block commands) into the
// "Method & sources" page: parts, numbered sections, numbered equation cards with "where"
// tables, numbered citations, glossary, step cards, callouts and a references list.
// The page search (searchDoc) is also here so it can be tested in Node.
//
// Block commands in the markdown (one per line):
//   # Part title            part heading; a following line ":: text" is its intro
//   ## Title {#id}          numbered section (numbers run through the whole page)
//   ##- Title {#id}         section without a number
//   ### Title               sub-heading inside a section
//   kw: words               search keywords of the current section (not shown)
//   Code: text              muted "code" line
//   :::eq Title [@ref, loc]   equation card; ":::eq!" = key equation (accent border)
//     $$ ... $$             one or more display formulas (one equation number per card)
//     | $sym$ | meaning | unit | from |   "where" rows (a header row starting "| Symbol" and
//                                         the |---| row are skipped)
//     any other line        note under the card (markdown)
//   :::                     end of a block
//   :::steps                lines "Title :: text"
//   :::terms                lines "Term :: definition"
//   :::note / :::warn       callout (markdown inside)
//   :::refs                 lines "key: reference text" (the list is printed where cited ones end up numbered)
// Inline: [@key] or [@key, loc] citation, {{eq:Title}} equation number link, {{sec:id}} "section N" link,
// $...$ inline maths, $$...$$ display maths.
import katex from 'katex';
import { marked } from 'marked';

export interface TocItem { id: string; text: string; part: boolean }
export interface Ref { key: string; n: number; text: string }
export interface DocOut {
  html: string;
  toc: TocItem[];
  refs: Ref[];
  errors: string[];
  equations: number;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const slug = (s: string) => s.toLowerCase().replace(/\$[^$]*\$/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function headId(raw: string): { title: string; id: string } {
  const m = raw.match(/^(.*?)\s*\{#([\w-]+)\}\s*$/);
  return m ? { title: m[1], id: m[2] } : { title: raw.trim(), id: slug(raw) };
}

// split a table row on | that are not inside $...$
export function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  const out: string[] = [];
  let cur = '';
  let math = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
    if (ch === '$') math = !math;
    if (ch === '|' && !math) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

export function renderDoc(src: string): DocOut {
  const errors: string[] = [];
  const lines = src.replace(/\r/g, '').split('\n');

  // ---- pre-scan: section numbers, equation numbers, reference list, citation order
  const secNo = new Map<string, number>();
  const eqNo = new Map<string, number>();
  const refText = new Map<string, string>();
  {
    let sn = 0;
    let en = 0;
    let inRefs = false;
    for (const l of lines) {
      if (/^##-?\s/.test(l) && !l.startsWith('###')) {
        const { id } = headId(l.replace(/^##-?\s+/, ''));
        if (!l.startsWith('##-')) secNo.set(id, ++sn);
      }
      const eq = l.match(/^:::eq!?\s+(.*)$/);
      if (eq) eqNo.set(eq[1].replace(/\[@[^\]]*\]/g, '').trim(), ++en);
      if (/^:::refs\s*$/.test(l)) { inRefs = true; continue; }
      if (inRefs) {
        if (/^:::\s*$/.test(l)) { inRefs = false; continue; }
        const m = l.match(/^([\w-]+):\s+(.*)$/);
        if (m) refText.set(m[1], m[2]);
      }
    }
  }
  const refOrder: string[] = [];
  for (const m of src.matchAll(/\[@([\w-]+)/g)) if (!refOrder.includes(m[1])) refOrder.push(m[1]);
  for (const k of refOrder) if (!refText.has(k)) errors.push(`unknown reference ${k}`);

  // ---- inline: maths, citations, cross-references -> placeholders, then marked
  const store: string[] = [];
  const keep = (html: string) => `@@P${store.push(html) - 1}@@`;
  const tex = (t: string, display: boolean) => {
    try {
      return katex.renderToString(t, { displayMode: display, throwOnError: true });
    } catch (e) {
      errors.push(`KaTeX: ${(e as Error).message.slice(0, 120)}`);
      return katex.renderToString(t, { displayMode: display, throwOnError: false });
    }
  };
  const cite = (key: string, loc: string) => {
    const n = refOrder.indexOf(key) + 1;
    const l = loc.trim();
    return `<a class="cite" href="#ref-${key}" data-ref="${key}"${l ? ` data-loc="${esc(l)}"` : ''}>[${n}${l ? `, ${esc(l)}` : ''}]</a>`;
  };
  const protect = (s: string) =>
    s
      .replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => keep(tex(t, true)))
      .replace(/\$(?![\s/])([^$\n]+?)(?<![\s\\])\$/g, (_, t) => keep(tex(t, false)))
      .replace(/\[@([\w-]+)(?:,\s*([^\]]+))?\]/g, (_, k, loc) => keep(cite(k, loc ?? '')))
      .replace(/\{\{eq:([^}]+)\}\}/g, (_, t) => {
        const n = eqNo.get(t.trim());
        if (!n) errors.push(`unknown equation "${t}"`);
        return keep(`<a class="xref" href="#eq-${n}">(${n ?? '?'})</a>`);
      })
      .replace(/\{\{sec:([\w-]+)\}\}/g, (_, id) => {
        const n = secNo.get(id);
        if (!n) errors.push(`unknown section "${id}"`);
        return keep(`<a class="xref" href="#${id}">section ${n ?? '?'}</a>`);
      });
  const restore = (html: string) => {
    let h = html;
    for (let i = 0; i < 3 && h.includes('@@P'); i++) h = h.replace(/@@P(\d+)@@/g, (_, i2) => store[Number(i2)]);
    return h;
  };
  const renderer = new marked.Renderer();
  renderer.table = function (tok) {
    const head = tok.header.map((c) => `<th>${this.parser.parseInline(c.tokens)}</th>`).join('');
    const rows = tok.rows.map((r) => `<tr>${r.map((c) => `<td>${this.parser.parseInline(c.tokens)}</td>`).join('')}</tr>`).join('');
    return `<div class="m-tbl-wrap"><table class="m-tbl"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
  };
  renderer.paragraph = function (tok) {
    const inner = this.parser.parseInline(tok.tokens);
    if (/^Code:/.test(tok.text)) return `<p class="m-src">${inner}</p>`;
    return `<p>${inner}</p>`;
  };
  const md = (s: string) => restore(marked.parse(protect(s), { renderer, async: false }) as string);
  const mdInline = (s: string) => restore(marked.parseInline(protect(s), { renderer, async: false }) as string);

  // ---- blocks
  const out: string[] = [];
  const toc: TocItem[] = [];
  let buf: string[] = [];
  let sectionOpen = false;
  let curSec = '';
  let kw = '';
  let eqCount = 0;
  const flush = () => {
    const t = buf.join('\n').trim();
    buf = [];
    if (t) out.push(md(t));
  };
  const closeSec = () => {
    flush();
    if (sectionOpen) {
      out.push('</section>');
      // keywords are written as an attribute of the section once it is closed
      const i = out.lastIndexOf(`@@KW${curSec}@@`);
      out[i] = esc(kw);
    }
    sectionOpen = false;
    kw = '';
  };

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^#\s/.test(l)) {
      closeSec();
      const { title, id } = headId(l.slice(2));
      const pid = `p-${id}`;
      toc.push({ id: pid, text: title, part: true });
      let intro = '';
      if (lines[i + 1]?.startsWith(':: ')) intro = lines[++i].slice(3);
      out.push(`<h2 class="m-part" id="${pid}" data-kind="part">${mdInline(title)}</h2>${intro ? `<p class="m-part-intro">${mdInline(intro)}</p>` : ''}`);
      continue;
    }
    if (/^##-?\s/.test(l)) {
      closeSec();
      const numbered = !l.startsWith('##-');
      const { title, id } = headId(l.replace(/^##-?\s+/, ''));
      const n = numbered ? secNo.get(id) : undefined;
      const label = n ? `${n}. ${title}` : title;
      toc.push({ id, text: label.replace(/\$[^$]*\$/g, ''), part: false });
      curSec = id;
      out.push(`<section class="m-sec" id="${id}" data-title="${esc(label)}" data-kw="`, `@@KW${id}@@`, `"><h3>${mdInline(label)}</h3>`);
      sectionOpen = true;
      continue;
    }
    if (/^###\s/.test(l)) {
      flush();
      out.push(`<h4>${mdInline(l.slice(4))}</h4>`);
      continue;
    }
    if (/^kw:\s/.test(l)) {
      kw += ` ${l.slice(4)}`;
      continue;
    }
    const blk = l.match(/^:::(eq!?|steps|terms|note|warn|refs)\s*(.*)$/);
    if (blk) {
      flush();
      const body: string[] = [];
      let j = i + 1;
      while (j < lines.length && !/^:::\s*$/.test(lines[j])) body.push(lines[j++]);
      if (j >= lines.length) errors.push(`unclosed :::${blk[1]} at line ${i + 1}`);
      i = j;
      const kind = blk[1];
      if (kind.startsWith('eq')) {
        eqCount++;
        out.push(eqCard(eqCount, kind === 'eq!', blk[2], body));
      } else if (kind === 'steps') {
        out.push(`<ol class="m-steps">${body.filter((x) => x.includes('::')).map((x) => {
          const [a, b] = x.split('::');
          return `<li><b>${mdInline(a.trim())}</b><span>${mdInline(b.trim())}</span></li>`;
        }).join('')}</ol>`);
      } else if (kind === 'terms') {
        out.push(`<dl class="m-terms">${body.filter((x) => x.includes('::')).map((x) => {
          const k = x.indexOf('::');
          const t = x.slice(0, k).trim();
          return `<dt id="t-${slug(t)}">${mdInline(t)}</dt><dd>${mdInline(x.slice(k + 2).trim())}</dd>`;
        }).join('')}</dl>`);
      } else if (kind === 'note' || kind === 'warn') {
        out.push(`<div class="m-callout${kind === 'warn' ? ' m-co-warn' : ''}">${md(body.join('\n'))}</div>`);
      } else if (kind === 'refs') {
        const items = refOrder.filter((k) => refText.has(k)).map((k, n) => `<li id="ref-${k}" value="${n + 1}" data-key="${k}">${mdInline(refText.get(k)!)}</li>`);
        const unused = [...refText.keys()].filter((k) => !refOrder.includes(k));
        for (const k of unused) errors.push(`reference ${k} is never cited`);
        out.push(`<ol class="m-refs">${items.join('')}</ol>`);
      }
      continue;
    }
    buf.push(l);
  }
  closeSec();

  function eqCard(n: number, key: boolean, head: string, body: string[]): string {
    const title = head.replace(/\[@[^\]]*\]/g, '').trim();
    const cites = [...head.matchAll(/\[@[^\]]*\]/g)].map((m) => m[0]).join('');
    const maths: string[] = [];
    const where: string[][] = [];
    const notes: string[] = [];
    for (let k = 0; k < body.length; k++) {
      const l = body[k].trim();
      if (!l) continue;
      if (l.startsWith('$$')) {
        let t = l;
        while (!/\$\$[\s\S]*\$\$/.test(t) && k + 1 < body.length) t += `\n${body[++k]}`;
        maths.push(t.replace(/^\$\$|\$\$$/g, '').trim());
      } else if (l.startsWith('|')) {
        if (/^\|\s*:?-{3}/.test(l) || /^\|\s*Symbol\s*\|/i.test(l)) continue;
        where.push(splitRow(l));
      } else notes.push(l);
    }
    if (!maths.length) errors.push(`equation "${title}" has no formula`);
    const plain = (s: string) => s.replace(/\[@[^\]]*\]|\{\{[^}]*\}\}/g, '').replace(/\$([^$]*)\$/g, '$1').replace(/\\[a-zA-Z]+/g, ' ').replace(/[{}_^*]/g, ' ').replace(/\s+/g, ' ').trim();
    const desc = where.map((w) => `${plain(w[1] ?? '')}${w[2] && w[2] !== '–' ? ` (${w[2]})` : ''}`).join('; ');
    const whereHtml = where.length
      ? `<table class="m-where"><tbody>${where.map((w) => `<tr><td class="m-sym">${mdInline(w[0])}</td><td>${mdInline(w[1] ?? '')}${w[3] ? `<span class="m-from">${mdInline(w[3])}</span>` : ''}</td><td class="m-unit">${w[2] && w[2] !== '–' ? mdInline(w[2]) : ''}</td></tr>`).join('')}</tbody></table>`
      : '';
    const math = maths.map((t) => tex(t, true)).join('');
    return `<figure class="m-eq${key ? ' key' : ''}" id="eq-${n}" data-kind="formula" data-title="${esc(title)}" data-text="${esc(`${title} ${maths.map(plain).join(' ')} ${desc} ${notes.map(plain).join(' ')}`)}">`
      + `<figcaption>${mdInline(title)}${cites ? ` ${mdInline(cites)}` : ''}</figcaption>`
      + `<div class="m-eq-row"><div class="m-eq-math">${math}</div><span class="m-eq-no">(${n})</span></div>`
      + whereHtml
      + (notes.length ? `<div class="m-eq-note">${md(notes.join('\n'))}</div>` : '')
      + '</figure>';
  }

  const refs = refOrder.filter((k) => refText.has(k)).map((k, n) => ({ key: k, n: n + 1, text: refText.get(k)! }));
  return { html: out.join(''), toc, refs, errors, equations: eqCount };
}

// ------------------------------------------------------------------ search
export type HitKind = 'section' | 'formula' | 'term' | 'table' | 'reference' | 'text';
export interface SearchItem { kind: HitKind; title: string; text: string; target: string; sec: string }
export interface Hit { item: SearchItem; score: number; terms: string[] }

const WEIGHT: Record<HitKind, number> = { section: 1.25, formula: 1.15, term: 1.2, table: 0.9, reference: 0.7, text: 1 };
export const SYNONYMS: Record<string, string[]> = {
  rf: ['revenue', 'factor'],
  sr: ['strip', 'ratio'],
  npv: ['net', 'present', 'value', 'discounted'],
  efh: ['equivalent', 'flat', 'haul'],
  fw: ['footwall'],
  hw: ['hanging', 'highwall'],
  lg: ['lerchs', 'grossmann'],
  be: ['break', 'even'],
  'break-even': ['break', 'even'],
  breakeven: ['break', 'even'],
  rom: ['run', 'mine'],
  ira: ['inter', 'ramp', 'angle'],
  dxf: ['dxf'],
  min: ['minimum'],
  max: ['maximum'],
};
export const SEARCH_SUGGEST = ['Revenue factor', 'Break-even', 'EFH', 'Footwall', 'Strip ratio', 'Min cut', 'Nested-shell order', 'Local dip', 'Boundary', 'Coal volume'];

const words = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];
function ed1(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
}
function matchWord(q: string, toks: string[]): [number, string] {
  let best: [number, string] = [0, ''];
  for (const t of toks) {
    let s = 0;
    if (t === q) s = 1;
    else if (t.startsWith(q) && q.length >= 2) s = 0.8;
    else if (q.length >= 4 && ed1(q, t)) s = 0.6;
    if (s > best[0]) best = [s, t];
    if (s === 1) break;
  }
  return best;
}

export function searchDoc(items: SearchItem[], query: string, max = 9, perSec = 3): Hit[] {
  const qs = words(query);
  if (!qs.length) return [];
  const hits: Hit[] = [];
  for (const it of items) {
    const tt = words(it.title);
    const xt = words(it.text);
    let score = 0;
    const terms: string[] = [];
    let ok = true;
    for (const q of qs) {
      const alts = [q, ...(SYNONYMS[q] ?? [])];
      let best = 0;
      for (const a of alts) {
        const w = a === q ? 1 : 0.85;
        const [st, wt] = matchWord(a, tt);
        const [sx, wx] = matchWord(a, xt);
        const s = Math.max(st * 2, sx) * w;
        if (s > best) best = s;
        if (wt) terms.push(wt);
        if (wx) terms.push(wx);
      }
      if (!best) { ok = false; break; }
      score += best;
    }
    if (!ok) continue;
    hits.push({ item: it, score: score * WEIGHT[it.kind], terms: [...new Set(terms)] });
  }
  hits.sort((a, b) => b.score - a.score);
  const per = new Map<string, number>();
  const out: Hit[] = [];
  for (const h of hits) {
    const c = per.get(h.item.sec) ?? 0;
    if (c >= perSec) continue;
    per.set(h.item.sec, c + 1);
    out.push(h);
    if (out.length >= max) break;
  }
  return out;
}

// a short piece of text around the first matched word, with the matches marked
export function snippet(text: string, terms: string[], len = 150): string {
  const lower = text.toLowerCase();
  let at = -1;
  for (const t of terms) {
    const k = lower.search(new RegExp(`\\b${t.replace(/[^a-z0-9]/g, '')}`));
    if (k >= 0 && (at < 0 || k < at)) at = k;
  }
  let s = 0;
  if (at > 50) s = text.lastIndexOf(' ', at - 40) + 1;
  let piece = text.slice(s, s + len);
  if (s + len < text.length) piece = `${piece.slice(0, piece.lastIndexOf(' '))} …`;
  if (s > 0) piece = `… ${piece}`;
  return mark(piece, terms);
}
export function mark(s: string, terms: string[]): string {
  let h = esc(s);
  const ts = terms.filter((t) => t.length >= 2).sort((a, b) => b.length - a.length);
  if (ts.length) h = h.replace(new RegExp(`\\b(${ts.map((t) => t.replace(/[^a-z0-9]/g, '')).join('|')})`, 'gi'), '<mark>$1</mark>');
  return h;
}
