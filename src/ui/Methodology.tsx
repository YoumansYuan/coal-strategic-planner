import { useMemo } from 'react';
import katex from 'katex';
import { marked } from 'marked';
import md from '../../docs/methodology.md?raw';

function render(src: string): { html: string; toc: { id: string; text: string }[] } {
  const store: string[] = [];
  const keep = (tex: string, display: boolean) => {
    store.push(katex.renderToString(tex, { displayMode: display, throwOnError: false }));
    return `@@M${store.length - 1}@@`;
  };
  // protect code blocks
  const code: string[] = [];
  let s = src.replace(/```[\s\S]*?```/g, (m) => {
    code.push(m);
    return `@@C${code.length - 1}@@`;
  });
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => keep(t, true));
  s = s.replace(/\$(?![\s/])([^$\n]+?)(?<![\s\\])\$/g, (_, t) => keep(t, false));
  s = s.replace(/@@C(\d+)@@/g, (_, i) => code[Number(i)]);
  const toc: { id: string; text: string }[] = [];
  const renderer = new marked.Renderer();
  renderer.heading = ({ tokens, depth }) => {
    const text = tokens.map((t) => ('text' in t ? t.text : '')).join('');
    const id = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (depth === 2) toc.push({ id, text: text.replace(/@@M\d+@@/g, '') });
    return `<h${depth} id="${id}">${marked.parseInline(text)}</h${depth}>`;
  };
  let html = marked.parse(s, { renderer, async: false }) as string;
  html = html.replace(/@@M(\d+)@@/g, (_, i) => store[Number(i)]);
  return { html, toc };
}

export function Methodology() {
  const { html, toc } = useMemo(() => render(md), []);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '220px 1fr', gap: 24 }}>
      <aside className="toc card">
        <h2>Contents</h2>
        {toc.map((t) => (
          <a key={t.id} href={`#${t.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(t.id)?.scrollIntoView({ behavior: 'smooth' }); }}>
            {t.text}
          </a>
        ))}
      </aside>
      <article className="method card" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
