import { describe, expect, it } from 'vitest';
import {
  coilCopperKg, copperKgPerM, customerRows, internalRows, landed, modelInput, pipeCopperKg, quote, quoteModel, rates, snapshotFrom,
  num, specFor, splitChange, validateSpec,
} from './engine';
import { COMMODITIES, FEATURE_PRICES, MODELS, SAMPLE_22K_SPEC, SAMPLE_22K_TBD, SAP_LPP, SNAPS, featureKey } from './seed';
import { freshDB } from '../api/mock/db';
import type { QuoteCtx, RateSnapshot } from './types';

const model = (id: string) => MODELS.find((m) => m.id === id)!;
const manualSeed = () => Object.fromEntries(COMMODITIES.map((c) => [c.code, c.q3])) as RateSnapshot;
const aicm = snapshotFrom('aicm', manualSeed());
const ctx: QuoteCtx = { snap: aicm, lpp: SAP_LPP, features: FEATURE_PRICES };

describe('rates snapshot', () => {
  it('AICM mode uses each commodity q3 average', () => {
    COMMODITIES.forEach((c) => expect(aicm[c.code]).toBe(c.q3));
  });
  it('manual mode uses the manual rates', () => {
    expect(snapshotFrom('manual', { ...manualSeed(), CU: 15000 }).CU).toBe(15000);
  });
});

describe('landed cost', () => {
  it('copper landed is ₹1,490.52/kg', () => {
    expect(landed('CU', aicm).value).toBeCloseTo(1490.52, 2);
  });
  it('LME, domestic, polymer and import formulas', () => {
    expect(landed('AL', aicm).value).toBeCloseTo((3241 * 95.82) / 1000 * 1.04 + 68, 6);
    expect(landed('ST', aicm).value).toBeCloseTo((46380 + 10200) / 1000 + 1.8, 6);
    expect(landed('PL', aicm).value).toBeCloseTo((1514 * 95.82) / 1000 + 10, 6);
    const cif = 72 * 95.82, bcd = cif * 0.15, aidc = cif * 0.0225, sws = (bcd + aidc) * 0.1, clr = cif * 0.015;
    const L = landed('CP', aicm);
    expect(L.value).toBeCloseTo(cif + bcd + aidc + sws + clr, 6);
    expect(L.steps[L.steps.length - 1]?.excluded).toBe(true);
    expect(rates(aicm).RF).toBe(525);
  });
});

describe('copper weight from the coil spec', () => {
  it('kg per metre = π × (OD − wall) × wall × 8.96 / 1000', () => {
    expect(copperKgPerM(7, 0.24)).toBeCloseTo((Math.PI * 6.76 * 0.24 * 8.96) / 1000, 10);
  });
  it('evaporator 18 HP × 902 mm × 7 mm: 1.30 kg at 0.21 wall, 1.48 kg at 0.24 wall', () => {
    expect(coilCopperKg(18, 902, 7, 0.21)).toBeCloseTo(1.30, 2);
    expect(coilCopperKg(18, 902, 7, 0.24)).toBeCloseTo(1.48, 2);
  });
  it('condenser 51 HP × 950 mm × 7 mm at 0.24 wall = 4.43 kg', () => {
    expect(Math.abs(coilCopperKg(51, 950, 7, 0.24) - 4.43)).toBeLessThanOrEqual(0.01);
  });
  it('pipe copper per line: π × (dia − thk) × thk × 8.96 / 1000 × length', () => {
    expect(pipeCopperKg(12.7, 0.6, 3)).toBeCloseTo((Math.PI * 12.1 * 0.6 * 8.96) / 1000 * 3, 10);
  });
  it('the engine feeds coil and pipe copper into the copper lines and the weights', () => {
    const c = quoteModel(model('M-22K5S'), ctx);
    const evap = c.lines.find((l) => l.pc.startsWith('EVC-CU'))!;
    const pipes = c.lines.find((l) => l.pc.startsWith('ICT-CU'))!;
    expect(evap.kg).toBeCloseTo(coilCopperKg(18, 902, 7, 0.21), 6);
    expect(pipes.kg).toBeCloseTo(pipeCopperKg(12.7, 0.6, 3) + pipeCopperKg(7, 0.6, 3), 6);
    const cu = c.lines.filter((l) => l.m === 'CU').reduce((a, b) => a + b.kg, 0);
    expect(c.weights.CU).toBeCloseTo(cu, 6);
  });
  it('a blank condenser wall is borrowed from the base model (0.24 mm → 4.43 kg on the 22K 5S coil)', () => {
    const c = quote({ ...modelInput(model('M-22K5S')), spec: { ...SAMPLE_22K_SPEC, baseModel: 'M-CBU22K3S' } }, ctx);
    expect(c.self.borrowed).toContain('cdWall');
    expect(Math.abs(c.self.copper.cond.kg - 4.43)).toBeLessThanOrEqual(0.01);
  });
});

describe('quote = base model + change points + new parts + features + overheads', () => {
  it('re-baselined check values (AICM, Q3 snapshot)', () => {
    expect(Math.round(quoteModel(model('M-VL18'), ctx).total)).toBe(28613);
    expect(Math.round(quoteModel(model('M-DK18'), ctx).total)).toBe(31949);
    expect(Math.round(quoteModel(model('M-CBU22K3S'), ctx).total)).toBe(32441);
  });
  it('the waterfall adds up to the material cost', () => {
    const c = quoteModel(model('M-DK18'), ctx);
    expect(c.baseCost + c.changeTotal + c.partsTotal + c.featureTotal).toBeCloseTo(c.material, 6);
    expect(c.assembly).toBe(1030);
    expect(c.contingency).toBeCloseTo(Math.min(100000 / 2500, 0.006 * c.material), 6);
    expect(c.total).toBeCloseTo((c.material * 1.032 + 1030 + c.contingency) * 1.08, 6);
  });
  it('geometry change points are costed by the engine and sum to self − base', () => {
    const c = quoteModel(model('M-HT18'), ctx); // base CBU 18K 3S on A20-A, Hitachi on A24
    const auto = c.changeRows.filter((r) => r.auto);
    expect(auto.map((r) => r.k)).toContain('oduCh');
    expect(auto.reduce((a, b) => a + b.effect, 0)).toBeCloseTo(c.self.material - c.base.material, 6);
  });
  it('on a half-filled spec the change points still add up (22K 5S INV against CBU 22K 3S)', () => {
    const c = quote({ ...modelInput(model('M-22K5S')), spec: { ...SAMPLE_22K_SPEC, baseModel: 'M-CBU22K3S' } }, ctx);
    const auto = c.changeRows.filter((r) => r.auto);
    expect(auto.reduce((a, b) => a + b.effect, 0)).toBeCloseTo(c.self.material - c.base.material, 6);
    expect(auto.map((r) => r.k)).not.toContain('rfCharge'); // TBD is borrowed, not a change
    expect(auto.map((r) => r.k)).toContain('ctlIduPc'); // a blank part code falls back to an estimate
  });
  it('manual change points use the cost entered by Costing; the panel credit is −₹210', () => {
    const c = quoteModel(model('M-DK18'), ctx);
    expect(c.changeRows.find((r) => r.id === 'CP-PANEL')?.effect).toBe(-210);
    const edited = quoteModel(model('M-DK18'), ctx, { cpCost: { 'CP-PANEL': -300 } });
    expect(edited.material - c.material).toBeCloseTo(-90, 6);
  });
  it('new parts take the last buying price (LBP) first; a price from Costing never replaces it', () => {
    const c = quoteModel(model('M-DK18'), ctx);
    const fas = c.partRows.find((p) => p.pc === 'DK-FAS')!;
    expect(fas.source).toBe('lpp');
    expect(fas.cost).toBe(240);
    const edited = quoteModel(model('M-DK18'), ctx, { partPrice: { 'DK-FAS': 300 } });
    expect(edited.partsTotal).toBeCloseTo(c.partsTotal, 6);
  });
  it('toggling a cost-impact feature on the spec adds its adder', () => {
    const inp = modelInput(model('M-VL18'));
    const off = quote(inp, ctx), on = quote({ ...inp, spec: { ...inp.spec, [featureKey('WIFI')]: 'Yes' } }, ctx);
    expect(on.featureTotal - off.featureTotal).toBe(365);
    expect(on.material - off.material).toBeCloseTo(365, 6);
  });
  it('a picked part code pulls its LPP; a blank one is estimated and flagged', () => {
    const inp = modelInput(model('M-VL18'));
    const picked = quote(inp, ctx).lines.find((l) => l.pc.startsWith('PCB-IDU'))!;
    expect(picked.estimated).toBe(false);
    expect(picked.cost).toBe(SAP_LPP['PCB-MGM-I470'].lpp);
    const blank = quote({ ...inp, spec: { ...inp.spec, ctlIduPc: '' } }, ctx).lines.find((l) => l.pc.startsWith('PCB-IDU'))!;
    expect(blank.estimated).toBe(true);
  });
  it('SAP moving-average toggle re-prices', () => {
    const m = model('M-DK18');
    expect(quoteModel(m, ctx, { priceMode: 'avg' }).total).not.toBeCloseTo(quoteModel(m, ctx).total, 0);
  });
});

describe('history split (Daikin v1 → v3)', () => {
  it('splits into rate effect and scope effect that add up', () => {
    const db = freshDB();
    const dk = db.versions.filter((v) => v.model === 'M-DK18').sort((a, b) => a.v - b.v);
    const v1 = dk[0], v3 = dk[2];
    expect(v1.snap).toEqual(SNAPS['Q1-2026']);
    const { rate, scope } = splitChange(v1, v3);
    expect(Math.round(rate)).toBe(2168);
    expect(Math.round(scope)).toBe(-128);
    expect(rate + scope).toBeCloseTo(v3.total - v1.total, 6);
  });
});

describe('spec sheet (Amber template)', () => {
  it('specFor fills every field of the template for brand models', () => {
    const spec = specFor(model('M-LG24'));
    internalRows(spec).forEach((r) => { if (r.kind !== 'computed') expect(spec).toHaveProperty(r.k); });
    expect(spec.fcWIFI).toBe('Yes');
    expect(spec.iduCh).toBe('i4');
  });
  it('the customer sheet drops the internal section and the base model rows', () => {
    const rows = customerRows(SAMPLE_22K_SPEC).map((r) => r.k);
    expect(rows).not.toContain('iEva');
    expect(rows).not.toContain('baseModel');
    expect(rows).toContain('evHp');
  });
  it('the reverse valve rows only apply to Heat & Cool models', () => {
    expect(customerRows(SAMPLE_22K_SPEC).map((r) => r.k)).not.toContain('rv');
    expect(customerRows({ ...SAMPLE_22K_SPEC, type: 'Inverter Heat & Cool' }).map((r) => r.k)).toContain('rv');
  });
});

describe('validation and completeness', () => {
  const v = validateSpec(SAMPLE_22K_SPEC, SAMPLE_22K_TBD);
  const keys = v.warnings.map((w) => w.k);
  it('the seeded 22K 5S INV triggers the wall-thickness and pipe-size warnings', () => {
    expect(keys).toContain('evWall');
    expect(keys).toContain('liqDia');
    expect(keys).toContain('svc');
    expect(keys).toContain('eevPc');
  });
  it('counts TBD, TBC and blanks; blank part codes count as missing', () => {
    expect(v.counts.tbd).toBe(2); // Power, R32 charge
    expect(v.counts.tbc).toBe(1); // Indoor noise
    expect(v.missingPartCodes).toEqual(expect.arrayContaining(['ctlIduPc', 'ctlOduPc', 'cpPc', 'ifmPc', 'ofmPc', 'eevPc', 'svcPc']));
    expect(v.counts.filled + v.counts.tbd + v.counts.tbc + v.counts.blank).toBe(v.counts.total);
  });
  it('blocks approval while required fields are blank or a TBD has no owner', () => {
    expect(v.canApprove).toBe(false);
    expect(v.requiredBlank).toEqual(['cdWall']); // the reference model is optional since the 27 Nov review
    expect(v.tbdNoOwner).toEqual(['rfCharge']);
  });
  it('half load and reverse valve rules', () => {
    const w = validateSpec({ ...SAMPLE_22K_SPEC, pHL: '3100', rv: '4-way valve' }).warnings.map((x) => x.k);
    expect(w).toContain('pHL');
    expect(w).toContain('rv');
  });
  it('a complete brand spec can be approved', () => {
    expect(validateSpec(specFor(model('M-LG24'))).canApprove).toBe(true);
  });
});

describe('change points always reconcile (property)', () => {
  const base = { ...SAMPLE_22K_SPEC, baseModel: 'M-CBU22K3S' };
  const odd = ['', 'TBD', 'TBC', 'junk', '7.0', '0', 'CMP-GMCC-133A', 'i2', 'A24', 'Inverter Heat & Cool', 'EEV'];
  const keys = ['iduCh', 'oduCh', 'type', 'cpPc', 'cpModel', 'evOd', 'evWall', 'evHp', 'cdWall', 'liqDia', 'gasThk', 'rfCharge', 'eev', 'ctlIduPc', 'rvPc'];
  it('the auto rows sum to self − base for blank, TBD, junk and valid values on every key', () => {
    keys.forEach((k) => odd.forEach((v) => {
      const c = quote({ spec: { ...base, [k]: v }, changes: [], parts: [] }, ctx);
      const sum = c.changeRows.filter((r) => r.auto).reduce((a, b) => a + b.effect, 0);
      expect(Math.abs(sum - (c.self.material - c.base.material)), k + '=' + v).toBeLessThan(1e-6);
    }));
  });
  it('a compressor part code with the model left TBD still reconciles', () => {
    const c = quote({ spec: { ...base, cpPc: 'CMP-GMCC-133A', cpModel: 'TBD' }, changes: [], parts: [] }, ctx);
    expect(c.changeRows.filter((r) => r.auto).reduce((a, b) => a + b.effect, 0)).toBeCloseTo(c.changeTotal, 6);
  });
});

describe('number parsing edge cases', () => {
  it('reads thousands separators but not comma decimals', () => {
    expect(num('5,900')).toBe(5900);
    expect(Number.isNaN(num('0,21'))).toBe(true);
    expect(Number.isNaN(num('TBD'))).toBe(true);
  });
  it('a wall thicker than half the tube is a blocker and is not priced negative', () => {
    const spec = { ...SAMPLE_22K_SPEC, cdWall: '4', baseModel: 'M-CBU22K3S' };
    expect(validateSpec(spec, SAMPLE_22K_TBD).invalid).toContain('cdWall');
    const c = quote({ spec, changes: [], parts: [] }, ctx);
    expect(c.self.copper.cond.kg).toBe(0);
    expect(c.self.missing).toContain('cdWall');
  });
});
