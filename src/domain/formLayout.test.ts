import { describe, expect, it } from 'vitest';
import { formBlocks } from './amber/formLayout';
import { fallbackLayout, getLayout, hasAmberLayout, type Layout } from './amber/layout';
import { ALL_ROWS } from './engine';

const layouts: [string, Layout][] = [['template', fallbackLayout()], ...(hasAmberLayout() ? [['Amber workbook', getLayout()] as [string, Layout]] : [])];

describe.each(layouts)('form blocks (%s layout)', (_n, L) => {
  const bs = formBlocks(L);
  const by = (t: string) => bs.find((b) => b.title === t)!;
  it('follows the sheet: Model, Pictures, then the categories in Amber\'s order', () => {
    const t = bs.map((b) => b.title);
    expect(t.slice(0, 3)).toEqual(['Model', 'Pictures', 'Performance']);
    ['Electrical Data', 'Controller', 'Compressor', 'Indoor Fan Motor', 'Evaporator', 'Outdoor Fan Motor', 'Condenser'].forEach((x) => expect(t).toContain(x));
    expect(t.indexOf('Compressor')).toBeLessThan(t.indexOf('Evaporator'));
    expect(t.indexOf('Evaporator')).toBeLessThan(t.indexOf('Condenser'));
    expect(bs[bs.length - 1].kind).toBe('base');
    expect(bs.find((b) => b.kind === 'internal')?.title).toBe('Costing Specifications');
  });
  it('uses the sheet sub-labels for a category\'s fields', () => {
    expect(by('Compressor').fields.map((f) => f.label)).toEqual(['Make', 'Type', 'Part Code', 'Model']);
    expect(by('Performance').fields.map((f) => f.k)).toContain('iseer');
    expect(by('Evaporator').fields.map((f) => f.k)).toEqual(expect.arrayContaining(['evRows', 'evOd', 'evWall', 'evLen']));
    expect(by('Model').fields.map((f) => f.k)).toEqual(expect.arrayContaining(['year', 'model', 'ton', 'star', 'iduCh', 'oduCh', 'type']));
  });
  it('groups the Additional Feature rows under their heading', () => {
    const f = bs.filter((b) => b.title === 'Additional Features');
    expect(f.map((b) => b.sub)).toEqual(['With No Cost Impact', 'With Cost Impact']);
    expect(f[1].fields.map((x) => x.k)).toContain('fcWIFI');
  });
  it('shows every template field exactly once', () => {
    const ks = bs.flatMap((b) => b.fields.map((f) => f.k));
    expect(new Set(ks).size).toBe(ks.length);
    ALL_ROWS.filter((d) => d.sec.kind === 'fields').forEach((d) => expect(ks).toContain(d.k));
    expect(bs.find((b) => b.kind === 'internal')!.fields.every((f) => f.k.startsWith('i'))).toBe(true);
  });
});

it.runIf(hasAmberLayout())('puts each category\'s picture beside it (Amber workbook)', () => {
  const bs = formBlocks(getLayout());
  const pic = (t: string) => bs.find((b) => b.title === t)?.picture?.file;
  expect(pic('Performance')).toBe('performance.png');
  expect(pic('Compressor')).toBe('compressor.png');
  expect(pic('Evaporator')).toBe('evaporator.png');
  expect(pic('Condenser')).toBe('condenser.png');
  expect(pic('Model')).toBeUndefined();
});
