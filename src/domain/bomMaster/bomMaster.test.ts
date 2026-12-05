import { describe, expect, it } from 'vitest';
import { applyBomEdit, BOM_COLUMNS, bomStats, cellState, cellValue, colLetter, distinctValues, emptyBomMaster, mergeSapFetch, queryBom, type BomMasterState } from './index';
import { SAMPLE_SAP_BOM, sapBomRows } from './sapSource';
import { createMockClient } from '../../api/mock/mockClient';
import { freshDB } from '../../api/mock/db';

const SAP = [
  { item: 'FG-1', product: 'Split Air Conditioner', spec: '1.0T 3S INV' },
  { item: 'FG-1-I', product: 'INDOOR UNIT', spec: '1.0T 3S INV' },
  { item: 'FG-1-O', product: 'Outdoor Unit', spec: '' },
];
const fetch1 = () => mergeSapFetch(emptyBomMaster(), SAP, 'vivek', '2026-12-01 09:00').state;

describe('BOM Master domain', () => {
  it('keeps SAP\'s columns in SAP\'s order, the item number as the key', () => {
    expect(BOM_COLUMNS.map((c) => c.label)).toEqual(['Item number', 'Product name', 'Specification']);
    expect(BOM_COLUMNS.filter((c) => c.id).map((c) => c.key)).toEqual(['item']);
    expect([0, 1, 2, 25, 26, 27, 51, 52, 701, 702].map(colLetter)).toEqual(['A', 'B', 'C', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
  });

  it('a first fetch takes SAP as it is; blanks are flagged, nothing is corrected', () => {
    const st = fetch1();
    expect(st.rows.map((r) => r.id)).toEqual(['FG-1', 'FG-1-I', 'FG-1-O']);
    expect(cellState(st.rows[2], 'spec')).toBe('blank');
    expect(bomStats(st.rows)).toMatchObject({ rows: 3, fixedCells: 0, blankCells: 1, conflicts: 0, gone: 0 });
    expect(st.lastFetchBy).toBe('vivek');
  });

  it('a correction keeps SAP\'s value beside it, with who and when; back to SAP\'s value reverts it', () => {
    let st = applyBomEdit(fetch1(), 'FG-1-I', 'product', '  Indoor   Unit ', 'saurabh', '2026-12-02 10:00');
    const r = st.rows[1];
    expect(cellValue(r, 'product')).toBe('Indoor Unit'); // trimmed, spaces collapsed
    expect(r.sap.product).toBe('INDOOR UNIT');
    expect(r.fix.product).toMatchObject({ by: 'saurabh', t: '2026-12-02 10:00', sapAtFix: 'INDOOR UNIT' });
    expect(cellState(r, 'product')).toBe('fixed');
    expect(st.log[0]).toMatchObject({ id: 'FG-1-I', col: 'product', from: 'INDOOR UNIT', to: 'Indoor Unit', kind: 'fix' });
    const same = applyBomEdit(st, 'FG-1-I', 'product', 'Indoor Unit', 'harpreet', 'x');
    expect(same).toBe(st); // no-op: nothing logged
    st = applyBomEdit(st, 'FG-1-I', 'product', 'INDOOR UNIT', 'harpreet', '2026-12-03 10:00');
    expect(st.rows[1].fix.product).toBeUndefined();
    expect(st.log[0].kind).toBe('revert');
    // filling a blank is a correction too
    st = applyBomEdit(st, 'FG-1-O', 'spec', '1.0T 3S INV', 'saurabh', 't');
    expect(cellState(st.rows[2], 'spec')).toBe('fixed');
  });

  it('refuses the key column, unknown columns, non-text and unknown items', () => {
    const st = fetch1();
    expect(() => applyBomEdit(st, 'FG-1', 'item', 'X', 'u', 't')).toThrow(/key/);
    expect(() => applyBomEdit(st, 'FG-1', 'price', 'X', 'u', 't')).toThrow(/Unknown column/);
    expect(() => applyBomEdit(st, 'FG-1', 'spec', 5 as unknown as string, 'u', 't')).toThrow(/text/);
    expect(() => applyBomEdit(st, 'NOPE', 'spec', 'X', 'u', 't')).toThrow(/No item/);
    expect(() => applyBomEdit(st, 'FG-1', 'spec', 'x'.repeat(201), 'u', 't')).toThrow(/200 characters/);
    expect(cellValue(applyBomEdit(st, 'FG-1', 'spec', 'x'.repeat(200), 'u', 't').rows[0], 'spec')).toHaveLength(200);
    expect(cellValue(applyBomEdit(st, 'FG-1', 'spec', 'a\u0000b\nc', 'u', 't').rows[0], 'spec')).toBe('a b c');
  });

  it('a new fetch never overwrites a correction; a changed SAP value under a correction is a conflict; missing items stay, flagged', () => {
    let st: BomMasterState = applyBomEdit(fetch1(), 'FG-1-I', 'product', 'Indoor Unit', 'saurabh', 't1');
    st = applyBomEdit(st, 'FG-1', 'spec', '1.0T 3S INV Demo Breeze', 'saurabh', 't2');
    const next = [
      { item: 'FG-2', product: 'Split Air Conditioner', spec: 'new' },
      { item: 'FG-1', product: 'Split Air Conditioner', spec: '1.0 T 3S INV' }, // SAP changed under a correction
      { item: 'FG-1-I', product: 'INDOOR UNIT', spec: '1.0T 3S INV' },
      { item: '', product: 'no key', spec: '' },
      { item: 'FG-2', product: 'duplicate', spec: '' },
    ];
    const res = mergeSapFetch(st, next, 'harpreet', '2026-12-05 08:00');
    expect(res).toMatchObject({ added: 1, changed: 1, conflicts: 1, gone: 1, back: 0, caughtUp: 0, skippedBlank: 1, duplicates: ['FG-2'] });
    const by = Object.fromEntries(res.state.rows.map((r) => [r.id, r]));
    expect(res.state.rows.map((r) => r.id)).toEqual(['FG-2', 'FG-1', 'FG-1-I', 'FG-1-O']); // SAP's order, missing last
    expect(cellValue(by['FG-1-I'], 'product')).toBe('Indoor Unit'); // kept
    expect(cellValue(by['FG-1'], 'spec')).toBe('1.0T 3S INV Demo Breeze'); // kept
    expect(cellState(by['FG-1'], 'spec')).toBe('conflict');
    expect(by['FG-1'].sap.spec).toBe('1.0 T 3S INV');
    expect(by['FG-1-O'].inSap).toBe(false);
    expect(by['FG-2'].sap.product).toBe('Split Air Conditioner'); // the first of the duplicates
    expect(bomStats(res.state.rows)).toMatchObject({ conflicts: 1, gone: 1, fixedCells: 2 });
    // Costing confirms the correction against SAP's new value: no longer a conflict
    const kept = applyBomEdit(res.state, 'FG-1', 'spec', '1.0T 3S INV Demo Breeze', 'vivek', 't3');
    const k1 = kept.rows.find((r) => r.id === 'FG-1')!;
    expect(cellState(k1, 'spec')).toBe('fixed');
    expect(k1.fix.spec.sapAtFix).toBe('1.0 T 3S INV');
    expect(kept.log[0]).toMatchObject({ kind: 'keep', who: 'vivek' });
    // "Use SAP's new value" on a conflict reverts it
    const took = applyBomEdit(res.state, 'FG-1', 'spec', '1.0 T 3S INV', 'vivek', 't4');
    expect(took.rows.find((r) => r.id === 'FG-1')!.fix.spec).toBeUndefined();
    expect(took.log[0].kind).toBe('revert');
    // it comes back in a later fetch
    const again = mergeSapFetch(res.state, SAP, 'vivek', 't');
    expect(again.back).toBe(1);
    expect(again.state.rows.find((r) => r.id === 'FG-1-O')!.inSap).toBe(true);
  });

  it('SAP catching up with a correction removes it (logged); an empty SAP answer is refused', () => {
    const st = applyBomEdit(fetch1(), 'FG-1-I', 'product', 'Indoor Unit', 'saurabh', 't1');
    const res = mergeSapFetch(st, SAP.map((r) => (r.item === 'FG-1-I' ? { ...r, product: 'Indoor Unit' } : r)), 'vivek', 't2');
    expect(res.caughtUp).toBe(1);
    expect(res.state.rows[1].fix.product).toBeUndefined();
    expect(cellState(res.state.rows[1], 'product')).toBe('sap');
    expect(res.state.log[0]).toMatchObject({ kind: 'sap', id: 'FG-1-I', col: 'product' });
    expect(() => mergeSapFetch(st, [], 'vivek', 't')).toThrow(/no BOM rows/);
    expect(() => mergeSapFetch(st, [{ item: '', product: 'x', spec: '' }], 'vivek', 't')).toThrow(/no BOM rows/);
  });

  it('search covers every column and SAP\'s original value; Excel-style column filters, quick filters and sort', () => {
    let st = applyBomEdit(fetch1(), 'FG-1-I', 'product', 'Indoor Unit', 'saurabh', 't');
    st = mergeSapFetch(st, [...SAP, { item: 'AB-9', product: 'Outdoor Unit', spec: 'x' }], 'vivek', 't').state;
    const ids = (q: Parameters<typeof queryBom>[1]) => queryBom(st.rows, q).map((r) => r.id);
    expect(ids({ q: 'indoor' })).toEqual(['FG-1-I']);
    expect(ids({ q: 'INDOOR UNIT' })).toEqual(['FG-1-I']); // SAP's own value still finds it
    expect(ids({ filters: { product: ['Outdoor Unit'] } })).toEqual(['FG-1-O', 'AB-9']);
    expect(ids({ filters: { spec: [''] } })).toEqual(['FG-1-O']); // (Blanks)
    expect(ids({ filters: { product: [] } })).toEqual([]); // nothing ticked
    expect(ids({ filters: { product: null } })).toHaveLength(4);
    expect(ids({ only: 'fixed' })).toEqual(['FG-1-I']);
    expect(ids({ only: 'blank' })).toEqual(['FG-1-O']);
    expect(ids({ sort: { col: 'item', dir: 'asc' } })).toEqual(['AB-9', 'FG-1', 'FG-1-I', 'FG-1-O']);
    expect(ids({ sort: { col: 'item', dir: 'desc' } })[0]).toBe('FG-1-O');
    expect(distinctValues(st.rows, 'spec')).toEqual(['1.0T 3S INV', 'x', '']);
  });

  it('the made-up sample has SAP\'s columns and unique item numbers', () => {
    const keys = BOM_COLUMNS.map((c) => c.key).sort();
    expect(SAMPLE_SAP_BOM.every((r) => JSON.stringify(Object.keys(r).sort()) === JSON.stringify(keys))).toBe(true);
    expect(new Set(SAMPLE_SAP_BOM.map((r) => r.item)).size).toBe(SAMPLE_SAP_BOM.length);
    expect(sapBomRows().length).toBeGreaterThan(0);
  });
});

describe('BOM Master API', () => {
  const mk = () => createMockClient({ db: freshDB(), persist: false, latency: () => 0 });
  it('Costing (team and manager) edits and fetches; R&D and Admin read; the KAM cannot open it', async () => {
    const api = mk();
    await api.login('vivek_kam');
    await expect(api.bomMaster()).rejects.toMatchObject({ status: 403 });
    for (const who of ['navdeep', 'satbir', 'admin']) {
      await api.login(who);
      const v = await api.bomMaster();
      expect(v.rows.length).toBeGreaterThan(0);
      await expect(api.saveBomCell(v.rows[0].id, 'spec', 'x')).rejects.toMatchObject({ status: 403 });
      await expect(api.fetchBomFromSap()).rejects.toMatchObject({ status: 403 });
    }
    await api.login('harpreet');
    const v = await api.bomMaster();
    expect(v.columns.map((c) => c.key)).toEqual(['item', 'product', 'spec']);
    expect(v.rows.some((r) => Object.keys(r.fix).length)).toBe(true); // the seeded correction
    const id = v.rows[1].id;
    const { row: r, entry } = await api.saveBomCell(id, 'spec', 'Corrected spec');
    expect(r.fix.spec).toMatchObject({ value: 'Corrected spec', by: 'harpreet' });
    expect(entry).toMatchObject({ kind: 'fix', who: 'harpreet', to: 'Corrected spec' });
    expect((await api.saveBomCell(id, 'spec', 'Corrected spec')).entry).toBeNull();
    await expect(api.saveBomCell({} as unknown as string, 'spec', 'x')).rejects.toMatchObject({ status: 400 });
    await expect(api.saveBomCell(id, 'item', 'X')).rejects.toMatchObject({ status: 400 });
    await expect(api.saveBomCell('NOPE', 'spec', 'X')).rejects.toMatchObject({ status: 404 });
    await api.login('vivek');
    const res = await api.fetchBomFromSap();
    expect(res).toMatchObject({ added: 0, gone: 0 });
    expect(res.view.rows.find((x) => x.id === id)!.fix.spec.value).toBe('Corrected spec'); // survives the fetch
    expect(res.view.lastFetchBy).toBe('vivek');
    expect((await api.audit()).slice(0, 2).map((a) => a.a)).toEqual(['Fetched the BOM Master from SAP', 'Corrected BOM Master: Specification']);
  });
});
