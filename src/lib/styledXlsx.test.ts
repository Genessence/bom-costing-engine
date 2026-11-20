import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import * as X from 'xlsx';
import { buildStyledXlsx } from './styledXlsx';
import { getLayout, hasAmberLayout, fallbackLayout, type Layout } from '../domain/amber/layout';
import { parseAmberSheet } from '../domain/amberXlsx';
import { sheetRows } from './xlsxRows';
import { modelInput } from '../domain/engine';
import { MODELS, SAMPLE_22K_SPEC } from '../domain/seed';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const spec: Record<string, string> = { ...modelInput(MODELS.find((m) => m.id === 'M-22K5S')!).spec, ...SAMPLE_22K_SPEC, baseModel: 'M-CBU22K3S' };
const changes = [{ id: 'c1', label: 'Front panel', from: 'Generic', to: 'Brand', cost: -210 }];
const parts = Array.from({ length: 8 }, (_, i) => ({ id: 'p' + i, pc: i % 2 ? 'VL-FAS' : '', desc: 'Bracket ' + i, make: 'Amber', qty: 1, weight: 0.4, material: 'Steel' as const }));

function roundTrip(L: Layout, customer: boolean) {
  const pictures = Object.fromEntries(L.pictures.map((p) => [p.file, PNG]));
  const bytes = buildStyledXlsx({ layout: L, spec, changes, parts, customer, pictures });
  const zip = unzipSync(bytes);
  const wb = X.read(bytes, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return { zip, ws, rows: sheetRows(X, ws), sheet: strFromU8(zip['xl/worksheets/sheet1.xml']) };
}

describe.each([['fallback', fallbackLayout()], ...(hasAmberLayout() ? [['Amber', getLayout()] as const] : [])] as [string, Layout][])('styled export (%s layout)', (_n, L) => {
  it('round-trips the spec values through the importer', () => {
    const { rows } = roundTrip(L, false);
    const back = parseAmberSheet(rows).spec;
    for (const k of ['model', 'capFL', 'iseer', 'cpModel', 'evOd', 'evWall', 'cdLen', 'liqDia', 'iEva', 'baseModel']) expect(back[k] ?? '', k).toBe(String(spec[k] ?? ''));
  });
  it('writes every merge and grows the New Part List past six rows', () => {
    const { ws } = roundTrip(L, false);
    const merges = (ws['!merges'] ?? []).map((m) => X.utils.encode_range(m));
    expect(merges.length).toBe(L.merges.length);
    if (L.fallback) return;
    expect(merges).toContain('B16:B20');
    expect(merges).toContain('B129:D136'); // 8 parts > 6 rows
  });
  it('customer export drops the internal section, base model and both lists', () => {
    const { rows } = roundTrip(L, true);
    const text = rows.flat().map((c) => String(c ?? '')).join('|');
    expect(text).not.toMatch(/Costing Specifications|Change Point List|New Part List|Base Model/);
    expect(text).not.toContain(spec.iEva);
    expect(text).toContain(String(spec.model));
  });
});

describe.skipIf(!hasAmberLayout())('styled export pictures and styles (Amber layout)', () => {
  it('places all 16 pictures in column C and keeps fills, widths and heights', () => {
    const { zip, sheet } = roundTrip(getLayout(), false);
    expect(Object.keys(zip).filter((k) => k.startsWith('xl/media/'))).toHaveLength(16);
    const drawing = strFromU8(zip['xl/drawings/drawing1.xml']);
    expect(drawing.match(/<xdr:twoCellAnchor/g)).toHaveLength(16);
    expect([...drawing.matchAll(/<xdr:from><xdr:col>(\d+)<\/xdr:col>/g)].every((m) => m[1] === '2')).toBe(true);
    expect(sheet).toContain('<row r="14" ht="86.5" customHeight="1">');
    expect(sheet).toMatch(/<col min="5" max="5" width="35\.\d+" customWidth="1"\/>/);
    expect(strFromU8(zip['xl/styles.xml'])).toContain('FFE7E9EC');
  });
  it('customer export keeps the 16 pictures (all above the internal rows)', () => {
    expect(Object.keys(roundTrip(getLayout(), true).zip).filter((k) => k.startsWith('xl/media/'))).toHaveLength(16);
  });
});
