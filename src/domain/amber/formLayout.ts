/* The spec form laid out like Amber's sheet: one block per category (column B: Performance, Compressor,
   Evaporator…), the category's picture (column C) beside it, then its fields with the sheet's own sub-labels
   (column D). Built from the layout, so it follows Amber's row order with or without layout.json. Fields of the
   template that the sheet has no row for go into the block holding most of their section. */
import { ALL_ROWS, rowDef } from '../engine';
import { parseMerge, rowMap, type Layout } from './layout';

export type FormBlockKind = 'fields' | 'pictures' | 'internal' | 'base';
export interface FormField { k: string; label: string }
export interface FormBlock { id: string; title: string; sub?: string; kind: FormBlockKind; picture?: { file: string; label: string }; fields: FormField[] }

const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const HEADER = /^(additional feature|costing specifications|base model|change point list|new part list)/i;
const firstWord = (s: string) => s.toLowerCase().split(/[\s/]+/)[0];

const cache = new WeakMap<Layout, FormBlock[]>();
export function formBlocks(L: Layout): FormBlock[] {
  const hit = cache.get(L);
  if (hit) return hit;
  const text: Record<number, Record<number, string>> = {};
  L.cells.forEach((c) => { (text[c.r] ??= {})[c.c] = clean(c.v); });
  const keysAt = new Map(rowMap(L).map((ri) => [ri.r, ri.keys]));
  const merges = L.merges.map(parseMerge);
  const acrossD = (r: number) => merges.some((m) => m.r1 === r && m.c1 === 2 && m.c2 >= 4 && m.r2 === r);

  const blocks: FormBlock[] = [];
  const seen = new Set<string>();
  let cur: FormBlock | null = null;
  let group: 'top' | 'header' | null = 'top';
  const open = (b: Omit<FormBlock, 'fields'>) => { cur = { ...b, fields: [] }; blocks.push(cur); return cur; };
  const add = (b: FormBlock, keys: string[], label: string) => keys.forEach((k) => {
    if (seen.has(k)) return;
    seen.add(k);
    b.fields.push({ k, label: keys.length > 1 ? rowDef(k)?.label ?? k : label || rowDef(k)?.label || k });
  });

  for (let r = 2; r <= L.maxRow; r++) {
    const B = text[r]?.[2] ?? '', D = text[r]?.[4] ?? '';
    const keys = keysAt.get(r) ?? [];
    if (HEADER.test(B)) {
      if (/^(change point|new part)/i.test(B)) continue; // inside the base block
      const [title, sub] = B.split(/\s*~\s*/);
      if (/^base model/i.test(B)) { open({ id: 'base', title: 'Base model, change points and new parts', kind: 'base' }); group = 'header'; continue; }
      const internal = /^costing/i.test(B);
      const b = open({ id: internal ? 'internal' : 'r' + r, title: internal ? 'Costing Specifications' : title.replace(/feature$/i, 'Features'), sub: internal ? 'Only for internal working' : sub, kind: internal ? 'internal' : 'fields' });
      group = 'header';
      add(b, keys, B);
      continue;
    }
    if (/picture$/i.test(B)) {
      if (!blocks.some((b) => b.kind === 'pictures')) open({ id: 'pictures', title: 'Pictures', kind: 'pictures' });
      group = null;
      continue;
    }
    if (!B && !D && !keys.length) continue;
    if (B && acrossD(r)) {
      // A single-row field: part of the Model / Additional Features / Costing group, or a small category of its own.
      if (group === 'top' && !cur) open({ id: 'model', title: 'Model', kind: 'fields' });
      const c = cur as FormBlock | null;
      if (group || (c && c.kind === 'fields' && firstWord(c.title) === firstWord(B))) { add(c!, keys, B); continue; }
      add(open({ id: 'r' + r, title: B, kind: 'fields' }), keys, B);
      continue;
    }
    if (B) { group = null; open({ id: 'r' + r, title: B, kind: 'fields' }); }
    if (cur) add(cur, keys, D || B);
  }

  // Pictures sit in column C on the category's first row.
  blocks.forEach((b, i) => {
    if (b.kind !== 'fields') return;
    const start = Number(b.id.slice(1)) || 0, end = blocks[i + 1] && Number(blocks[i + 1].id.slice(1)) ? Number(blocks[i + 1].id.slice(1)) - 1 : start;
    const pic = L.pictures.find((p) => p.c === 3 && p.r >= start && p.r <= Math.max(start, end));
    if (pic && start) b.picture = { file: pic.file, label: clean(pic.label) };
  });

  // Template fields the sheet has no row for: into the block holding most of their section, else a block named after
  // their section, placed after the last category (before Additional Features).
  ALL_ROWS.filter((d) => d.sec.kind === 'fields' && !seen.has(d.k)).forEach((d) => {
    let best: FormBlock | undefined, n = 0;
    blocks.forEach((b) => { const c = b.fields.filter((f) => rowDef(f.k)?.sec.id === d.sec.id).length; if (c > n) { n = c; best = b; } });
    if (!best) {
      const id = 'sec-' + d.sec.id;
      best = blocks.find((b) => b.id === id) ?? (() => {
        const m: FormBlock = { id, title: d.sec.title, kind: d.sec.internal ? 'internal' : 'fields', fields: [] };
        const at = blocks.findIndex((b) => b.kind === 'internal' || b.kind === 'base' || /^additional/i.test(b.title));
        blocks.splice(at < 0 ? blocks.length : at, 0, m);
        return m;
      })();
    }
    seen.add(d.k);
    best.fields.push({ k: d.k, label: d.label });
  });

  cache.set(L, blocks);
  return blocks;
}
