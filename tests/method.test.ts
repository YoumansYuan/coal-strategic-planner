import { describe, expect, it } from 'vitest';
import { renderDoc, searchDoc, splitRow, type SearchItem } from '../src/ui/methodDoc';

import src from '../docs/methodology.md?raw';

describe('methodology page', () => {
  const doc = renderDoc(src);
  it('renders without errors (KaTeX, references, cross-references)', () => {
    expect(doc.errors).toEqual([]);
    expect(doc.html).not.toMatch(/@@P\d+@@|@@KW|\{\{|\[@/);
  });
  it('numbers equations and references', () => {
    expect(doc.equations).toBeGreaterThan(40);
    expect(doc.refs.map((r) => r.n)).toEqual(doc.refs.map((_, k) => k + 1));
    expect(doc.toc.filter((t) => t.part).length).toBeGreaterThan(5);
  });
  it('splits table rows outside maths only', () => {
    expect(splitRow('| $|D|$ | a | m |')).toEqual(['$|D|$', 'a', 'm']);
  });
  it('search finds formulas, synonyms and typos', () => {
    const items: SearchItem[] = [
      { kind: 'formula', title: 'Footwall angle', text: 'dip bedding', target: 'a', sec: 's1' },
      { kind: 'section', title: 'Revenue factors', text: 'RF shells', target: 'b', sec: 's2' },
      { kind: 'text', title: 'x', text: 'nothing here', target: 'c', sec: 's3' },
    ];
    expect(searchDoc(items, 'fw')[0].item.target).toBe('a');
    expect(searchDoc(items, 'revenu factor')[0].item.target).toBe('b');
    expect(searchDoc(items, 'footwal')[0].item.target).toBe('a');
    expect(searchDoc(items, 'zzz')).toEqual([]);
  });
});
