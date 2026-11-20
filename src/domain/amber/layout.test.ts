import { describe, expect, it } from 'vitest';
import { fallbackLayout, getLayout, hasAmberLayout, keyRows, listBlocks, parseMerge, rowMap } from './layout';
import { fromCell } from '../amberXlsx';

describe('Amber layout', () => {
  it.skipIf(!hasAmberLayout())('has Amber\'s merges, widths and row heights', () => {
    const L = getLayout();
    expect(L.merges).toHaveLength(82);
    expect(L.merges).toEqual(expect.arrayContaining(['B123:D128', 'B129:D134', 'B16:B20', 'B37:B43', 'C65:C70']));
    expect(L.cols.find((c) => c.col === 'E')!.px).toBe(Math.round(L.cols.find((c) => c.col === 'E')!.chars * 7 + 5));
    expect(L.rows.find((r) => r.r === 14)!.pt).toBe(86.5);
    expect(parseMerge('B16:B20')).toEqual({ r1: 16, c1: 2, r2: 20, c2: 2 });
  });
  it.skipIf(!hasAmberLayout())('maps the 16 in-cell pictures to column C with readable names', () => {
    const L = getLayout();
    expect(L.pictures).toHaveLength(16);
    expect(L.pictures.every((p) => p.c === 3)).toBe(true);
    const by = Object.fromEntries(L.pictures.map((p) => [p.cell, p.file]));
    expect(by).toMatchObject({ C13: 'idu.png', C14: 'odu.png', C15: 'remote.png', C29: 'compressor.png', C37: 'evaporator.png', C55: 'condenser.png', C65: 'connecting-pipes.png' });
  });
  it.skipIf(!hasAmberLayout())('ties value cells to spec fields', () => {
    const k = keyRows(getLayout());
    expect(k.get('model')).toBe(4);
    expect(k.get('capFL')).toBe(7);
    expect(k.get('pFL')).toBe(16);
    expect(k.get('evWall')).toBe(38);
    expect(k.get('iEva')).toBe(110);
    expect(k.get('iFan')).toBe(119);
    expect(k.get('baseModel')).toBe(122);
    expect(listBlocks(getLayout())).toEqual({ changes: { r1: 123, c1: 2, r2: 128, c2: 4 }, parts: { r1: 129, c1: 2, r2: 134, c2: 4 } });
    expect(rowMap(getLayout()).find((r) => r.r === 110)!.mode).toBe('internal');
  });
  it('builds a usable fallback layout when Amber\'s file is absent', () => {
    const L = fallbackLayout();
    const k = keyRows(L);
    expect(k.get('model')).toBeGreaterThan(1);
    expect(k.get('iEva')).toBeGreaterThan(k.get('model')!);
    expect(L.pictures).toHaveLength(0);
  });
  it('reads typed cell text back into fields', () => {
    expect(fromCell(['evOd', 'evWall'], '7mm+0.21')).toEqual({ evOd: '7', evWall: '0.21' });
    expect(fromCell(['cdLen'], '950 MM')).toEqual({ cdLen: '950' });
  });
});
