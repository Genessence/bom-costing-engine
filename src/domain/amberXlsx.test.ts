import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { diffSpecs, exportAmberSheet, parseAmberSheet, type Rows } from './amberXlsx';
import { MODELS, SAMPLE_22K_SPEC } from './seed';
import { ALL_ROWS, specFor } from './engine';
import { sheetRows } from '../lib/xlsxRows';

// Amber's sample sheet is customer material and is not in git (see .gitignore). Put it at this path to run the import tests.
const file = resolve(__dirname, '../../docs/amber/Sample_spec_sheet.xlsx');
const hasSample = existsSync(file);
const rowsOf = (wb: XLSX.WorkBook, name: string): Rows => sheetRows(XLSX, wb.Sheets[name]);

describe.skipIf(!hasSample)("Amber 'SAC INV Specs' import (needs docs/amber/Sample_spec_sheet.xlsx)", () => {
  const wb = hasSample ? XLSX.read(readFileSync(file), { cellDates: true }) : XLSX.utils.book_new();
  const parsed = hasSample ? parseAmberSheet(rowsOf(wb, 'SAC INV Specs')) : parseAmberSheet([]);

  it('reads the sample sheet into exactly the seeded 22K 5S INV spec', () => {
    const differs = Object.keys(SAMPLE_22K_SPEC).filter((k) => (parsed.spec[k] ?? '') !== SAMPLE_22K_SPEC[k]);
    expect(differs).toEqual([]);
  });
  it('maps every filled cell (nothing left unmapped)', () => {
    expect(parsed.unmapped).toEqual([]);
    expect(parsed.mapped).toBeGreaterThan(90);
  });
  it('splits "7mm+0.21" into OD and wall, and normalises chassis cells', () => {
    expect(parsed.spec.evOd).toBe('7');
    expect(parsed.spec.evWall).toBe('0.21');
    expect(parsed.spec.cdWall).toBe('');
    expect(parsed.spec.iduCh).toBe('i4');
    expect(parsed.spec.oduCh).toBe('A28');
  });
});

describe('export', () => {
  it('round-trips: export then import gives the same spec', () => {
    const changes = [{ id: 'a', label: 'Evaporator hairpins', from: '16', to: '18', cost: 120 }];
    const parts = [{ id: 'p', pc: 'DK-FAS', desc: 'Front fascia', make: 'Amber moulding', qty: 1, price: 240 }];
    const spec = { ...SAMPLE_22K_SPEC, baseModel: 'M-CBU22K3S' };
    const back = parseAmberSheet(exportAmberSheet(spec, changes, parts, { customer: false }));
    expect(diffSpecs(spec, back.spec)).toEqual([]);
    expect(back.changes[0]).toMatchObject({ label: 'Evaporator hairpins', from: '16', to: '18', cost: 120 });
    expect(back.parts[0]).toMatchObject({ pc: 'DK-FAS', qty: 1, price: 240 });
  });
  it('writes values in Amber notation', () => {
    const rows = exportAmberSheet(SAMPLE_22K_SPEC, [], [], { customer: false });
    const cell = (b: string, d = '') => {
      let g = '';
      for (const r of rows) { if (r[1]) g = String(r[1]); if (g === b && String(r[3] ?? '') === d) return r[4]; }
      return undefined;
    };
    expect(cell('Evaporator', 'Copper')).toBe('7mm+0.21');
    expect(cell('Evaporator', 'Hair Pins')).toBe('18HP');
    expect(cell('CHASSIS IDU')).toBe('IDU - i4');
  });
  it('the customer export drops the internal section and the base model / change point / new part sections', () => {
    const rows = exportAmberSheet(SAMPLE_22K_SPEC, [{ id: 'a', label: 'x', from: '1', to: '2' }], [], { customer: true });
    const text = rows.map((r) => r.join('|')).join('\n');
    expect(text).not.toMatch(/Costing Specifications/);
    expect(text).not.toMatch(/0\.24IGT/);
    expect(text).not.toMatch(/Base Model|Change Point List|New Part List/);
    expect(text).toMatch(/KSN133D63UFZ3/);
  });
});

describe('round trip for every model', () => {
  const keys = ALL_ROWS.filter((r) => r.sec.kind !== 'pictures' && r.k !== 'capHL').map((r) => r.k);
  it.each(MODELS.map((m) => [m.id, m] as const))('%s: every field comes back exactly', (_id, m) => {
    const spec: Record<string, string> = { ...specFor(m), ctlIduPc: '000123456', power: 'TBD' };
    const back = parseAmberSheet(exportAmberSheet(spec, [], [], { customer: false })).spec;
    const lost = keys.filter((k) => (spec[k] ?? '') !== (back[k] ?? ''));
    expect(lost).toEqual([]);
  });
});
