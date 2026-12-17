import { useEffect, useMemo, useRef, useState } from 'react';
import md from '../../docs/methodology.md?raw';
import gscCover from '../assets/gsc88-21-cover.jpg';
import { renderDoc, searchDoc, snippet, mark, SEARCH_SUGGEST, type Hit, type HitKind, type SearchItem } from './methodDoc';

const KIND_LABEL: Record<HitKind, string> = { section: 'Section', formula: 'Formula', term: 'Term', table: 'Table', reference: 'Reference', text: 'Text' };

// search index from the rendered page
function buildIndex(root: HTMLElement): SearchItem[] {
  const items: SearchItem[] = [];
  const txt = (e: Element) => {
    const c = e.cloneNode(true) as Element;
    c.querySelectorAll('.katex-mathml').forEach((m) => m.remove());
    return (c.textContent ?? '').replace(/\s+/g, ' ').trim();
  };
  root.querySelectorAll<HTMLElement>('section.m-sec').forEach((sec) => {
    const st = sec.dataset.title ?? '';
    items.push({ kind: 'section', title: st, text: `${sec.dataset.kw ?? ''} ${txt(sec.querySelector('p') ?? sec)}`.trim(), target: sec.id, sec: sec.id });
    sec.querySelectorAll<HTMLElement>('figure.m-eq').forEach((f) => {
      items.push({ kind: 'formula', title: f.dataset.title ?? '', text: f.dataset.text ?? '', target: f.id, sec: sec.id });
    });
    sec.querySelectorAll<HTMLElement>('dl.m-terms dt').forEach((dt) => {
      items.push({ kind: 'term', title: txt(dt), text: txt(dt.nextElementSibling ?? dt), target: dt.id, sec: sec.id });
    });
    sec.querySelectorAll<HTMLElement>('.m-tbl-wrap').forEach((t, k) => {
      if (!t.id) t.id = `${sec.id}-tbl${k}`;
      const head = txt(t.querySelector('thead') ?? t);
      items.push({ kind: 'table', title: `Table: ${head}`.slice(0, 80), text: txt(t), target: t.id, sec: sec.id });
    });
    sec.querySelectorAll<HTMLElement>(':scope > p, :scope > ul > li, :scope > ol > li, .m-callout p, .m-steps li').forEach((p, k) => {
      if (!p.id) p.id = `${sec.id}-p${k}`;
      items.push({ kind: 'text', title: st, text: txt(p), target: p.id, sec: sec.id });
    });
    sec.querySelectorAll<HTMLElement>('.m-refs li').forEach((li) => {
      items.push({ kind: 'reference', title: `[${li.getAttribute('value')}]`, text: txt(li), target: li.id, sec: sec.id });
    });
  });
  return items;
}

function jump(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  el.classList.remove('m-flash');
  void el.offsetWidth;
  el.classList.add('m-flash');
}

export function Methodology() {
  const doc = useMemo(() => { const d = renderDoc(md); return { ...d, html: d.html.replace(/src="gsc88-21-cover\.jpg"/g, `src="${gscCover}" class="m-cover"`) }; }, []);
  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [index, setIndex] = useState<SearchItem[]>([]);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState(0);
  const [active, setActive] = useState('');
  const [tip, setTip] = useState<{ x: number; y: number; text: string; loc: string } | null>(null);

  useEffect(() => {
    if (doc.errors.length) console.warn('Methodology:', doc.errors);
    const root = bodyRef.current;
    if (!root) return;
    setIndex(buildIndex(root));
    // scroll-spy
    const heads = [...root.querySelectorAll<HTMLElement>('section.m-sec, h2.m-part')];
    const io = new IntersectionObserver((es) => {
      for (const e of es) if (e.isIntersecting) setActive((e.target as HTMLElement).id);
    }, { rootMargin: '-30% 0px -60% 0px' });
    heads.forEach((h) => io.observe(h));
    return () => io.disconnect();
  }, [doc]);

  // "/" focuses the search
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(t.tagName)) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const hits: Hit[] = useMemo(() => searchDoc(index, q), [index, q]);
  const go = (h: Hit) => {
    setOpen(false);
    jump(h.item.target);
  };

  const refText = useMemo(() => new Map(doc.refs.map((r) => [r.key, r.text.replace(/\*\*?|`/g, '')])), [doc]);
  const onOver = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('a.cite');
    if (!a) return;
    const r = a.getBoundingClientRect();
    setTip({ x: Math.min(r.left, window.innerWidth - 440), y: r.bottom + 6, text: refText.get(a.dataset.ref ?? '') ?? '', loc: a.dataset.loc ?? '' });
  };
  const onOut = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('a.cite')) setTip(null);
  };
  const onClick = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a.cite, a.xref');
    if (!a) return;
    e.preventDefault();
    setTip(null);
    jump(a.getAttribute('href')!.slice(1));
  };

  const activeToc = active;
  return (
    <div className="m-layout">
      <nav className="m-toc">
        <b>Contents</b>
        {doc.toc.map((t) => (
          <a key={t.id} href={`#${t.id}`} className={`${t.part ? 'toc-part' : ''} ${activeToc === t.id ? 'on' : ''}`}
            onClick={(e) => { e.preventDefault(); jump(t.id); }}>
            {t.text.includes('★') ? <>{t.text.replace(' ★', '')} <span className="toc-star" title="Uses GSC Paper 88-21 most">★</span></> : t.text}
          </a>
        ))}
      </nav>
      <div className="m-body">
        <div className="m-head">
          <h2>Method &amp; sources</h2>
          <p className="m-lede">
            Every formula the app uses today, in the order the calculation runs, with what each symbol means, its unit and where its
            number comes from. Nothing that is not built yet is described here. The example numbers on this page are made up, not site values.
          </p>
        </div>
        <div className="m-search" role="search">
          <div className="m-search-box">
            <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="M13 13l4.5 4.5" /></svg>
            <input ref={inputRef} type="search" placeholder="Search the method: revenue factor, footwall, EFH, min cut…" autoComplete="off" spellCheck={false}
              value={q}
              onChange={(e) => { setQ(e.target.value); setOpen(true); setCur(0); }}
              onFocus={() => setOpen(true)}
              onBlur={() => setTimeout(() => setOpen(false), 150)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setCur((c) => Math.min(c + 1, hits.length - 1)); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setCur((c) => Math.max(c - 1, 0)); }
                else if (e.key === 'Enter' && hits[cur]) { e.preventDefault(); go(hits[cur]); }
                else if (e.key === 'Escape') { setOpen(false); (e.target as HTMLInputElement).blur(); }
              }} />
            <kbd title="Press / to search">/</kbd>
          </div>
          {open && q.trim() && (
            <div className="m-sugg">
              {hits.length === 0 && <div className="m-sugg-none">No match for “{q}”.</div>}
              {hits.map((h, k) => {
                const secTitle = doc.toc.find((t) => t.id === h.item.sec)?.text ?? '';
                return (
                  <div key={`${h.item.target}-${k}`} className={`m-hit ${k === cur ? 'on' : ''}`} onMouseDown={(e) => { e.preventDefault(); go(h); }} onMouseEnter={() => setCur(k)}>
                    <div className="m-hit-top">
                      <span className={`m-kind k-${h.item.kind}`}>{KIND_LABEL[h.item.kind]}</span>
                      <b dangerouslySetInnerHTML={{ __html: mark(h.item.title, h.terms) }} />
                      {h.item.kind !== 'section' && <span className="m-hit-sec">{secTitle}</span>}
                    </div>
                    {h.item.text && <div className="m-hit-snip" dangerouslySetInnerHTML={{ __html: snippet(h.item.text, h.terms) }} />}
                  </div>
                );
              })}
              {hits.length > 0 && <div className="m-sugg-foot">↑ ↓ to move · Enter to open · Esc to close</div>}
            </div>
          )}
        </div>
        <div className="m-chips">
          <span>Popular:</span>
          {SEARCH_SUGGEST.map((s) => (
            <button key={s} type="button" className="m-chip" onClick={() => { setQ(s); setOpen(true); setCur(0); inputRef.current?.focus(); }}>{s}</button>
          ))}
        </div>
        <div ref={bodyRef} className="m-content" onMouseOver={onOver} onMouseOut={onOut} onClick={onClick}
          dangerouslySetInnerHTML={{ __html: doc.html }} />
      </div>
      {tip && (
        <div className="cite-tip" style={{ left: tip.x, top: tip.y, maxWidth: 420 }}>
          {tip.text}
          {tip.loc && <span className="cite-loc">{tip.loc}</span>}
          <span className="cite-hint">Click to open the reference list</span>
        </div>
      )}
    </div>
  );
}
