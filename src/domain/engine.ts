/* Costing engine: pure functions, no I/O, no globals.
   Quote = base model (chassis engine on the base model's spec)
         + change points (geometry deltas worked out by the engine, plus Costing's entries for manual rows)
         + new parts + "With cost impact" feature adders, then overheads, contingency and margin. */
import { adjDelta, ruleFor } from './adjust';
import { autoCostingSpecs } from './costingSpecs';
import {
  APPROVED_PARTS, COMMODITIES, FEATURES, IDU_CHASSIS, IDU_LINES, MODELS, NO_COST_FEATURES, ODU_CHASSIS,
  ODU_LINES, OVERHEADS, SAMPLE_22K_SPEC, SPEC_TEMPLATE, featureKey, tonLabel,
} from './seed';
import type { AdjustRule,
  ApprovedPart, BomLine, ByMaterial, ChangeRow, ChassisResult, CoilCopper, CommodityCode, CostLine, CostResult, FeatureRow,
  FieldDef, Landed, LandedRates, LppMap, MatCode, Model, PartRow, PartSlot, PriceMode, QuoteCtx, QuoteInput, QuoteOptions,
  RateMode, RateSnapshot, Spec, SpecSectionDef, TbdMeta, Weights,
} from './types';

const commodity = (code: CommodityCode) => {
  const c = COMMODITIES.find((x) => x.code === code);
  if (!c) throw new Error('Unknown commodity ' + code);
  return c;
};

/** AICM mode quotes next quarter off last quarter's average (q3); manual mode uses the costing team's rates. */
export function snapshotFrom(mode: RateMode, manual: RateSnapshot): RateSnapshot {
  const snap = {} as RateSnapshot;
  COMMODITIES.forEach((c) => {
    snap[c.code] = mode === 'manual' ? manual[c.code] : c.q3;
  });
  return snap;
}

export function landed(code: CommodityCode, snap: RateSnapshot): Landed {
  const c = commodity(code);
  const fx = snap.FX;
  const v = snap[code];
  const out: Landed = { code, steps: [], value: 0, unit: '₹/kg' };
  const step = (label: string, value: number, unit: string, excluded?: boolean) => ({ label, value, unit, excluded });
  if (c.structure === 'lme') {
    const premium = c.premium ?? 0;
    const conv = c.conv ?? 0;
    const base = (v * fx) / 1000;
    const prem = base * premium;
    out.steps = [
      step('Index ' + c.index, v, c.unit),
      step('× FX ÷ 1000 → base metal', base, '₹/kg'),
      step('+ supplier premium ' + (premium * 100).toFixed(1) + '%', prem, '₹/kg'),
      step('+ ' + c.convLabel, conv, '₹/kg'),
    ];
    out.value = base + prem + conv;
  } else if (c.structure === 'domestic') {
    const spread = c.spread ?? 0;
    const freight = c.freight ?? 0;
    const base = (v + spread) / 1000;
    out.steps = [
      step('HRC index', v, 'INR/MT'),
      step('+ CRC/GI spread', spread, 'INR/MT'),
      step('÷ 1000 → base', base, '₹/kg'),
      step('+ inbound freight', freight, '₹/kg'),
    ];
    out.value = base + freight;
  } else if (c.structure === 'polymer') {
    const compounding = c.compounding ?? 0;
    const base = (v * fx) / 1000;
    out.steps = [
      step('Styrene monomer index', v, c.unit),
      step('× FX ÷ 1000', base, '₹/kg'),
      step('+ compounding & masterbatch', compounding, '₹/kg'),
    ];
    out.value = base + compounding;
  } else if (c.structure === 'import') {
    const cif = v * fx;
    const bcd = cif * (c.bcd ?? 0);
    const aidc = cif * (c.aidc ?? 0);
    const sws = (bcd + aidc) * (c.sws ?? 0);
    const clr = cif * (c.clearing ?? 0);
    const igst = (cif + bcd + aidc + sws) * (c.igst ?? 0);
    out.unit = '₹/unit';
    out.steps = [
      step('CIF USD × FX', cif, '₹'),
      step('+ Basic customs duty 15%', bcd, '₹'),
      step('+ AIDC 2.25%', aidc, '₹'),
      step('+ Social welfare surcharge 10% on duty', sws, '₹'),
      step('+ Clearing & port 1.5%', clr, '₹'),
      step('IGST 18% (input credit, not costed)', igst, '₹', true),
    ];
    out.value = cif + bcd + aidc + sws + clr; // IGST is input credit: shown, never costed
  } else if (c.structure === 'flat') {
    out.steps = [step('Supplier rate', v, '₹/kg')];
    out.value = v;
  } else {
    out.value = v;
    out.unit = c.unit;
  }
  return out;
}

const MAT_KEYS: MatCode[] = ['CU', 'AL', 'ST', 'PL', 'CP', 'RF'];
export function rates(snap: RateSnapshot): LandedRates {
  const r = {} as LandedRates;
  MAT_KEYS.forEach((k) => (r[k] = landed(k, snap).value));
  return r;
}

/* ----- spec value helpers ----- */
export const isBlank = (v: unknown) => v == null || String(v).trim() === '';
export const isTbd = (v: unknown) => /\bTBD\b/i.test(String(v ?? ''));
export const isTbc = (v: unknown) => /\bTBC\b/i.test(String(v ?? ''));
/** First number in a value ("12.7 MM" → 12.7, "18HP" → 18). NaN for blank, TBD, TBC or text. */
export function num(v: unknown): number {
  if (isTbd(v) || isTbc(v)) return NaN;
  // Commas only as thousands separators ("5,900" → 5900); "0,21" is not read as 21.
  const t = String(v ?? '').replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
  if (/\d,\d/.test(t)) return NaN;
  const m = t.match(/-?\d*\.?\d+/);
  return m ? parseFloat(m[0]) : NaN;
}
/** R32 charge in grams ("R32 - 950 gm" → 950). The refrigerant name is not a number. */
export const chargeGrams = (v: unknown) => num(String(v ?? '').replace(/R-?\s?32/gi, ''));
/** Mean of a per-row length list ("950/950/950" → 950). */
export function meanLength(v: unknown): number {
  const xs = (String(v ?? '').match(/\d*\.?\d+/g) || []).map(Number).filter((x) => x > 0);
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}
const sameVal = (a: unknown, b: unknown) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/* ----- copper weight from the coil and pipe spec ----- */
export const COPPER_DENSITY = 8.96; // g/cm³
/** kg of copper per metre of tube: π × (OD − wall) × wall × 8.96 / 1000 (OD and wall in mm). */
export function copperKgPerM(od: number, wall: number): number {
  return (Math.PI * (od - wall) * wall * COPPER_DENSITY) / 1000;
}
/** Coil copper: hairpins × 2 legs × length (m) × kg/m. Simplified: excludes return bends and headers. */
export function coilCopperKg(hairpins: number, lengthMm: number, od: number, wall: number): number {
  return hairpins * 2 * (lengthMm / 1000) * copperKgPerM(od, wall);
}
/** Connecting pipe copper: π × (dia − thk) × thk × 8.96 / 1000 × length (m). */
export function pipeCopperKg(dia: number, thk: number, lengthM: number): number {
  return copperKgPerM(dia, thk) * lengthM;
}
export const COIL_NOTE = 'Simplified: hairpins × 2 × length × kg/m. Return bends and headers are not counted.';

/* ----- spec template helpers ----- */
export interface SpecRowDef extends FieldDef { sec: SpecSectionDef }
export const ALL_ROWS: SpecRowDef[] = SPEC_TEMPLATE.flatMap((sec) => sec.rows.map((r) => ({ ...r, sec })));
const ROW_BY_KEY = new Map(ALL_ROWS.map((r) => [r.k, r]));
export const rowDef = (k: string) => ROW_BY_KEY.get(k);
const LIST_LABELS: Record<string, string> = { changes: 'Change Point List', parts: 'New Part List' };
export function specLabel(k: string): string {
  const r = ROW_BY_KEY.get(k);
  if (!r) return LIST_LABELS[k] ?? k;
  return (r.sec.id === 'header' || r.sec.title === r.label || r.sec.kind !== 'fields' ? '' : r.sec.title + ': ') + r.label;
}
export const isHeatCool = (spec: Spec) => /heat/i.test(spec.type || '');
export function rowVisible(r: FieldDef, spec: Spec): boolean {
  if (r.showIf === 'heatcool') return isHeatCool(spec);
  if (r.showIf === 'eev') return (spec.eev || '').toUpperCase() === 'EEV';
  return true;
}
/** Keys of the internal costing section: Costing only. */
/** New-part material → commodity used for the weight-based estimate. */
export const MATERIAL_CODE: Record<string, MatCode | undefined> = { Copper: 'CU', Aluminium: 'AL', Steel: 'ST', Plastic: 'PL' };
export const INTERNAL_KEYS = ALL_ROWS.filter((r) => r.sec.internal).map((r) => r.k);
/** Rows on the customer sheet: no internal section, no base/change-point section, only rows that apply to the model. */
export function customerRows(spec: Spec): SpecRowDef[] {
  return ALL_ROWS.filter((r) => !r.sec.internal && !r.sec.customerHidden && r.sec.kind === 'fields' && rowVisible(r, spec));
}
/** The customer rows Costing chose to send: every customer row except the ones left out (unknown keys are ignored). */
export function sentRows(spec: Spec, omit: readonly string[] = []): SpecRowDef[] {
  const out = new Set(omit);
  return customerRows(spec).filter((r) => !out.has(r.k));
}
/** Check a "leave these fields out" list against the customer rows of a spec: known keys only, at least one row sent. */
export function cleanOmit(spec: Spec, omit: unknown): string[] | string {
  if (omit == null) return [];
  if (!Array.isArray(omit) || omit.length > 400 || omit.some((k) => typeof k !== 'string')) return 'Send the fields to leave out as a list of field keys';
  const keys = new Set(customerRows(spec).map((r) => r.k));
  const bad = omit.find((k) => !keys.has(k));
  if (bad) return String(bad).slice(0, 40) + ' is not a field of the customer sheet';
  const uniq = [...new Set(omit as string[])];
  if (uniq.length >= keys.size) return 'Tick at least one field to send to the customer';
  return uniq;
}
/** Every row of the internal view (customer rows + internal section + base model). */
export function internalRows(spec: Spec): SpecRowDef[] {
  return ALL_ROWS.filter((r) => rowVisible(r, spec));
}
/** Half load is derived: full load ÷ 2. */
export function computedValue(k: string, spec: Spec): string {
  if (k === 'capHL') { const fl = num(spec.capFL); return isNaN(fl) ? '' : String(Math.round(fl / 2)); }
  return spec[k] ?? '';
}

/* ----- parts ----- */
export const SLOT_KEY: Record<PartSlot, string> = { ctlIdu: 'ctlIduPc', ctlOdu: 'ctlOduPc', cp: 'cpPc', ifm: 'ifmPc', ofm: 'ofmPc', eev: 'eevPc', rv: 'rvPc', svc: 'svcPc' };
export const partByCode = (pc: string): ApprovedPart | undefined => APPROVED_PARTS.find((p) => p.pc === pc);
export const partsFor = (slot: PartSlot) => APPROVED_PARTS.filter((p) => p.slot === slot);
/** Fields a part-code pick fills in (description, make, model). */
export function partFill(slot: PartSlot, pc: string): Record<string, string> {
  const p = partByCode(pc);
  const out: Record<string, string> = {};
  if (!p) return out;
  ALL_ROWS.forEach((r) => { if (r.fills?.slot === slot) out[r.k] = p[r.fills.from]; });
  return out;
}
/** Compressor cost factor: from the compressor model on the spec, else from its part code. */
function cpFactorFor(spec: Spec): number | undefined {
  const byModel = APPROVED_PARTS.find((p) => p.slot === 'cp' && sameVal(p.model, spec.cpModel));
  if (byModel?.cpFactor) return byModel.cpFactor;
  const byPc = spec.cpPc ? partByCode(spec.cpPc) : undefined;
  return byPc?.cpFactor;
}
/** Compressor part code on the spec (from its model, else the part code field). */
export function cpCodeFor(spec: Spec): string | undefined {
  // An explicit part code wins over the model name (the part code is what PR lines are raised against).
  if (spec.cpPc && partByCode(spec.cpPc)?.slot === 'cp') return spec.cpPc;
  return APPROVED_PARTS.find((p) => p.slot === 'cp' && sameVal(p.model, spec.cpModel))?.pc;
}

/* ----- chassis engine (one spec) ----- */
const boScale = (x: number) => (x < 1 ? 0.86 : x > 1 ? 1.2 : 1);
const procScale = (x: number) => (x > 1 ? 1.15 : x < 1 ? 0.9 : 1);
/** Spec keys the chassis engine reads. Change points on these keys are costed automatically. */
export const GEOMETRY_KEYS = [
  'iduCh', 'oduCh', 'type', 'cpPc', 'cpModel',
  'evOd', 'evWall', 'evHp', 'evLen', 'cdOd', 'cdWall', 'cdHp', 'cdLen',
  'liqDia', 'liqThk', 'liqLen', 'gasDia', 'gasThk', 'gasLen', 'rfCharge',
  'eev', 'ctlIduPc', 'ctlOduPc', 'ifmPc', 'ofmPc', 'eevPc', 'rvPc', 'svcPc',
] as const;

/**
 * Prices one spec on its chassis. Blank or TBD numbers are borrowed from `fallback` (the base model's spec)
 * and listed in `borrowed`, so a half-filled spec still gives an estimate.
 */
export function chassisCost(spec: Spec, fallback: Spec, R: LandedRates, lpp: LppMap, priceMode: PriceMode = 'lpp', pr?: Record<string, number>, adj?: AdjustRule[]): ChassisResult {
  const borrowed: string[] = [];
  const missing: string[] = [];
  const n = (k: string, len = false): number => {
    const f = len ? meanLength : num;
    let v = f(spec[k]);
    if (!(v > 0)) { v = f(fallback[k]); if (v > 0) borrowed.push(k); else missing.push(k); }
    return v > 0 ? v : 0;
  };
  const unknown = (v: unknown) => isBlank(v) || isTbd(v) || isTbc(v);
  const pick = (k: string) => (unknown(spec[k]) ? fallback[k] : spec[k]) ?? '';
  const iduCode = IDU_CHASSIS[spec.iduCh] ? spec.iduCh : fallback.iduCh;
  const oduCode = ODU_CHASSIS[spec.oduCh] ? spec.oduCh : fallback.oduCh;
  if (iduCode !== spec.iduCh) borrowed.push('iduCh');
  if (oduCode !== spec.oduCh) borrowed.push('oduCh');
  const s = IDU_CHASSIS[iduCode]?.s ?? 1;
  const o = ODU_CHASSIS[oduCode]?.s ?? 1;

  // A wall at or above half the OD is impossible; price it as zero and flag it rather than going negative.
  const kgm = (od: number, wall: number, k: string) => {
    if (od > 0 && wall > 0 && wall >= od / 2) { missing.push(k); return 0; }
    const x = copperKgPerM(od, wall);
    return x > 0 ? x : 0;
  };
  const coil = (hp: number, len: number, od: number, wall: number, k = ''): CoilCopper => {
    const kgPerM = kgm(od, wall, k);
    return { kgPerM, kg: hp * 2 * (len / 1000) * kgPerM, hp, lenMm: len, od, wall };
  };
  const pipe = (dia: number, thk: number, lenMm: number, k = ''): CoilCopper => {
    const kgPerM = kgm(dia, thk, k);
    return { kgPerM, kg: kgPerM * (lenMm / 1000), hp: 0, lenMm, od: dia, wall: thk };
  };
  const copper = {
    evap: coil(n('evHp'), n('evLen'), n('evOd'), n('evWall'), 'evWall'),
    cond: coil(n('cdHp'), n('cdLen', true), n('cdOd'), n('cdWall'), 'cdWall'),
    liquid: pipe(n('liqDia'), n('liqThk'), n('liqLen'), 'liqThk'),
    gas: pipe(n('gasDia'), n('gasThk'), n('gasLen'), 'gasThk'),
  };
  const eev = String(pick('eev')).toUpperCase() === 'EEV';
  const heatCool = /heat/i.test(String(pick('type')));
  let cpFactor = cpFactorFor(spec);
  if (cpFactor == null) { cpFactor = cpFactorFor(fallback) ?? 1; borrowed.push('cpModel'); }
  const chargeG = chargeGrams(spec.rfCharge);
  const cpPc = cpCodeFor(spec) ?? cpCodeFor(fallback);
  const cpPr = pr && cpPc ? pr[cpPc] : undefined;

  const lines: CostLine[] = [];
  const byMat: ByMaterial = { CU: 0, AL: 0, ST: 0, PL: 0, RF: 0, CP: 0, BO: 0 };
  const weights: Weights = { CU: 0, AL: 0, ST: 0, PL: 0, RF: 0 };
  function add(unit: 'IDU' | 'ODU', l: BomLine, sc: number) {
    let cost = 0, kg = 0, price = 0, avg = 0, estimated = false, partCode: string | undefined, prRate = false;
    let adjOn: CostLine['adj'];
    if (l.type === 'mat') {
      if (l.from === 'evap') kg = copper.evap.kg;
      else if (l.from === 'cond') kg = copper.cond.kg;
      else if (l.from === 'pipes') kg = copper.liquid.kg + copper.gas.kg;
      else if (l.from === 'charge') {
        if (chargeG > 0) kg = chargeG / 1000;
        else { const fb = chargeGrams(fallback.rfCharge); kg = fb > 0 ? fb / 1000 : l.kg * sc; borrowed.push('rfCharge'); }
      } else kg = l.kg * sc;
      cost = kg * (1 + l.scrap) * R[l.m] + l.proc * (l.from === 'pipes' || l.from === 'charge' ? 1 : procScale(sc));
      byMat[l.m] += cost;
      weights[l.m] += kg;
    } else if (l.type === 'cp') {
      if (cpPr != null) { cost = cpPr; prRate = true; } else cost = R.CP * cpFactor!;
      partCode = cpPc;
      const r = ruleFor(adj, 'cp', partCode);
      if (r) { const d = adjDelta(cost, r); adjOn = { base: cost, delta: d, label: r.label, id: r.id }; cost += d; }
      price = avg = cost;
      byMat.CP += cost;
    } else {
      if (l.when === 'eev' && !eev) return;
      if (l.when === 'capillary' && eev) return;
      if (l.when === 'heatcool' && !heatCool) return;
      const pc = l.slot ? spec[SLOT_KEY[l.slot]] : '';
      const rec = pc ? lpp[pc] : undefined;
      if (l.slot) partCode = pc || undefined;
      if (rec) { price = rec.lpp; avg = rec.avg; }
      else { price = l.lpp * boScale(sc); avg = l.avg * boScale(sc); estimated = !!l.slot; }
      cost = priceMode === 'avg' ? avg : price;
      const r = ruleFor(adj, l.slot, partCode);
      if (r) { const d = adjDelta(cost, r); adjOn = { base: cost, delta: d, label: r.label, id: r.id }; cost += d; }
      byMat.BO += cost;
    }
    lines.push({
      unit, pc: l.pc + '-' + (unit === 'IDU' ? iduCode : oduCode), name: l.name, type: l.type,
      m: l.type === 'mat' ? l.m : undefined, kg, cost, lpp: price, avg, zone: l.zone, from: l.type === 'mat' ? l.from : undefined,
      estimated, partCode, cpFactor: l.type === 'cp' ? cpFactor : undefined, prRate: prRate || undefined, ...(adjOn ? { adj: adjOn } : {}),
    });
  }
  IDU_LINES.forEach((l) => add('IDU', l, s));
  ODU_LINES.forEach((l) => add('ODU', l, o));
  return { lines, material: lines.reduce((a, b) => a + b.cost, 0), byMat, weights, copper, borrowed: [...new Set(borrowed)], missing: [...new Set(missing)] };
}

/* ----- spec for a model (brand and base models) ----- */
const SVC_PC: Record<string, string> = { '15.88': 'SVV-58-14', '12.7': 'SVV-12-14', '9.52': 'SVV-38-14' };
/** Costing Specifications shorthand (rows 106–119), generated from the spec rows. See costingSpecs.ts. */
export function internalSummary(spec: Spec): Spec {
  return { ...autoCostingSpecs(spec) };
}
export const modelOf = (id: string): Model | undefined => MODELS.find((m) => m.id === id);

export function specFor(model: Model): Spec {
  if (model.id === 'M-22K5S') return { ...SAMPLE_22K_SPEC };
  const c = model.coil, o = ODU_CHASSIS[model.odu], idu = IDU_CHASSIS[model.idu];
  const twelve = model.k === '12K', big = model.k === '22K';
  const heat = model.type === 'Inverter Heat & Cool';
  const eev = model.star >= 4 ? 'EEV' : 'Capillary';
  const cp = APPROVED_PARTS.find((p) => p.slot === 'cp' && p.model === model.compressor);
  const pcs: Record<PartSlot, string> = {
    ctlIdu: twelve ? 'PCB-MGM-I330' : 'PCB-MGM-I470', ctlOdu: big ? 'PCB-MGM-O680' : 'PCB-MGM-O470', cp: cp?.pc ?? '',
    ifm: twelve ? 'IFM-WEL-40' : 'IFM-WEL-57CU', ofm: big ? 'OFM-WEL-165' : 'OFM-WEL-120',
    eev: eev === 'EEV' ? 'EEV-SAN-15' : '', rv: heat ? 'RV-SAN-4W' : '', svc: SVC_PC[String(c.gasDia)] ?? '',
  };
  const fill = (Object.keys(pcs) as PartSlot[]).reduce<Spec>((a, sl) => ({ ...a, ...partFill(sl, pcs[sl]) }), {});
  const has = (k: Model['features'][number]) => model.features.includes(k);
  const spec: Spec = {
    year: '2026-27', cat: 'SAC', model: model.code, ton: model.k ? tonLabel(model.k) : '', star: model.star + 'S', type: model.type,
    capFL: String(model.capFL), capHL: String(Math.round(model.capFL / 2)), capMax: String(Math.round(model.capFL * 1.15)), capMin: String(Math.round(model.capFL * 0.3)),
    iduCh: model.idu, oduCh: model.odu,
    pFL: String(model.capFL), pHL: String(Math.round(model.capFL / 2)), iseer: String(model.iseer), power: String(Math.round(model.capFL / (model.iseer * 0.86))), pStar: String(model.star),
    volt: '230V', vrange: '145V-285V',
    ctlIduPc: pcs.ctlIdu, ctlOduPc: pcs.ctlOdu, cpMake: 'GMCC', cpType: 'Rotary', cpPc: pcs.cp, cpModel: model.compressor,
    ifmPc: pcs.ifm, ifmRpm: twelve ? '1150/1050/950/850' : '1250/1150/1050/950',
    evRows: c.evRows, evOd: '7', evWall: String(c.evWall), evHp: String(c.evHp), evLen: String(c.evLen), evPitch: '21', evFpi: String(c.evFpi), evFin: has('BCE') ? 'Hydrophilic, blue coat' : 'Hydrophilic',
    air: String(Math.round(idu.width * (twelve ? 0.95 : 1.2))), noise: String(big ? 42 : twelve ? 36 : 39),
    iduNet: `${idu.width}x${twelve ? 285 : 310}x${twelve ? 210 : 235} (${model.idu})`, iduPack: `${idu.width + 98}x${twelve ? 360 : 390}x${twelve ? 290 : 315}`,
    eev, eevPc: pcs.eev,
    ofmW: big ? '165 W' : '120 W', ofmPc: pcs.ofm, ofmCap: 'NA', ofmRpm: big ? '950RPM' : '850RPM',
    cdRows: c.cdRows, cdOd: '7', cdWall: String(c.cdWall), cdHp: String(c.cdHp), cdLen: c.cdLen, cdPitch: '21', cdFpi: String(c.cdFpi), cdFin: has('BCC') ? 'Blue fin' : 'Hydrophilic',
    oduNet: `${Math.round(700 + o.fan * 7)}x${Math.round(480 + o.fan * 9)}x${o.fan >= 24 ? 330 : 280} (${model.odu})`, oduPack: `${Math.round(830 + o.fan * 7)}x${Math.round(540 + o.fan * 9)}x${o.fan >= 24 ? 448 : 390}`,
    rfCharge: String(Math.round(950 * o.s)),
    liqDia: String(c.liqDia), liqThk: '0.6', liqLen: '3000', gasDia: String(c.gasDia), gasThk: '0.6', gasLen: '3000', subcool: 'NA',
    rv: heat ? '4-way reversing valve' : 'NA', rvPc: pcs.rv, svc: c.svc, svcPc: pcs.svc,
    ...Object.fromEntries(NO_COST_FEATURES.map((f) => [f.k, f.k === 'fnConv' ? 'Optional' : 'Yes'])),
    ...Object.fromEntries(FEATURES.map((f) => [featureKey(f.k), has(f.k) ? 'Yes' : 'No'])),
    baseModel: model.base ?? '',
    ...fill,
  };
  return { ...spec, ...internalSummary(spec) };
}
/** Reference model spec for a spec, or the spec itself when none is picked (costing then starts from the chassis BOM). */
export function baseSpecOf(spec: Spec): { id: string | null; spec: Spec } {
  const m = spec.baseModel ? MODELS.find((x) => x.id === spec.baseModel) : undefined;
  return m ? { id: m.id, spec: specFor(m) } : { id: null, spec };
}

/* ----- the quote ----- */
export function quote(input: QuoteInput, ctx: QuoteCtx, opts: QuoteOptions = {}): CostResult {
  const R = rates(ctx.snap);
  const priceMode = opts.priceMode || 'lpp';
  const { id: baseModel, spec: baseSpec } = baseSpecOf(input.spec);
  const spec = input.spec;
  const base = chassisCost(baseSpec, baseSpec, R, ctx.lpp, priceMode, ctx.pr, ctx.adj);
  const self = chassisCost(spec, baseSpec, R, ctx.lpp, priceMode, ctx.pr, ctx.adj);

  // Geometry change points: apply each differing engine key to the base spec in turn; the step is its cost effect.
  const changeRows: ChangeRow[] = [];
  if (baseModel) {
    let cur: Spec = { ...baseSpec };
    let prev = base.material;
    GEOMETRY_KEYS.forEach((k) => {
      if (sameVal(spec[k], baseSpec[k])) return;
      // Every differing key is applied, so after the last step `cur` prices exactly like the spec and the rows sum
      // to self − base. A blank/TBD value (borrowed from the base) or "7" vs "7.0" usually moves nothing; such a
      // step is only listed if it does move the cost. A blank part code is listed: it falls back to an estimate.
      cur = { ...cur, [k]: spec[k] ?? '' };
      const now = chassisCost(cur, baseSpec, R, ctx.lpp, priceMode, ctx.pr, ctx.adj).material;
      const effect = now - prev;
      prev = now;
      const unknown = isBlank(spec[k]) || isTbd(spec[k]) || isTbc(spec[k]);
      const sameNumber = Number.isFinite(num(spec[k])) && num(spec[k]) === num(baseSpec[k]) && !k.endsWith('Pc');
      if ((unknown && !k.endsWith('Pc')) || sameNumber) { if (Math.abs(effect) < 0.005) return; }
      changeRows.push({ id: 'auto:' + k, k, label: specLabel(k), from: baseSpec[k] || '—', to: spec[k] || '—', auto: true, effect, priced: true });
    });
  }
  input.changes.forEach((c) => {
    const v = opts.cpCost?.[c.id] ?? c.cost;
    const priced = v != null && Number.isFinite(v);
    changeRows.push({ ...c, auto: false, effect: priced ? (v as number) : 0, priced });
  });
  const manualTotal = changeRows.filter((r) => !r.auto).reduce((a, b) => a + b.effect, 0);

  const partRows: PartRow[] = input.parts.map((p) => {
    // New-part price order: the last buying price (LBP) when the part code is in purchase history; else Costing's
    // tentative/reference price; else an estimate from R&D's weight × the material's landed rate; else missing.
    // A tentative price is replaced automatically as soon as an LBP exists for the code.
    const rec = p.pc ? ctx.lpp[p.pc] : undefined;
    const set = opts.partPrice?.[p.id] ?? p.price;
    const hasSet = set != null && Number.isFinite(set);
    const mat = p.material ? MATERIAL_CODE[p.material] : undefined;
    const est = !rec && !hasSet && mat && p.weight != null && p.weight > 0 ? p.weight * R[mat] : null;
    let unitPrice = rec ? (priceMode === 'avg' ? rec.avg : rec.lpp) : hasSet ? set! : est ?? 0;
    const source: PartRow['source'] = rec ? 'lpp' : hasSet ? 'tentative' : est != null ? 'estimate' : 'missing';
    const qty = Number.isFinite(p.qty) && p.qty > 0 ? p.qty : 1;
    const r = ruleFor(ctx.adj, undefined, p.pc || undefined);
    let adj: PartRow['adj'];
    if (r && unitPrice > 0) { const d = adjDelta(unitPrice, r); adj = { base: unitPrice, delta: d, label: r.label, id: r.id }; unitPrice += d; }
    return { ...p, qty, unitPrice, cost: unitPrice * qty, source, ...(adj ? { adj } : {}) };
  });
  const partsTotal = partRows.reduce((a, b) => a + b.cost, 0);

  const featureRows: FeatureRow[] = FEATURES.filter((f) => /^yes/i.test((spec[featureKey(f.k)] || '').trim()))
    .map((f) => ({ k: f.k, label: f.label, cost: ctx.features[f.k] ?? 0 }));
  const featureTotal = featureRows.reduce((a, b) => a + b.cost, 0);

  const byMat: ByMaterial = { ...self.byMat };
  byMat.BO += manualTotal + partsTotal + featureTotal;
  const material = self.material + manualTotal + partsTotal + featureTotal;
  const assembly = OVERHEADS.assembly.IDU + OVERHEADS.assembly.ODU;
  const freight = material * OVERHEADS.freightPct;
  const warranty = material * OVERHEADS.warrantyPct;
  const ct = OVERHEADS.contingency;
  const contRaw = ct.amount / ct.lotQty;
  const contCap = material * ct.capPct;
  const contingency = opts.noCont ? 0 : Math.min(contRaw, contCap);
  const cost = material + assembly + freight + warranty + contingency;
  const margin = cost * OVERHEADS.marginPct;
  return {
    base, self, baseModel, lines: self.lines, changeRows, partRows, featureRows,
    baseCost: base.material, changeTotal: self.material - base.material + manualTotal, partsTotal, featureTotal,
    material, assembly, freight, warranty, contingency, contRaw, contCap, cost, margin, total: cost + margin,
    byMat, weights: self.weights, R,
  };
}
/** Default quote input for a model (what a new request for it starts with). */
export function modelInput(m: Model): QuoteInput {
  return { spec: specFor(m), changes: m.changes.map((c) => ({ ...c })), parts: m.parts.map((p) => ({ ...p })) };
}
export const quoteModel = (m: Model, ctx: QuoteCtx, opts: QuoteOptions = {}) => quote(modelInput(m), ctx, opts);

/** Rate effect vs scope effect between two versions: price a's scope at b's rates; the rest is scope. */
export function splitChange(
  a: { input: QuoteInput; snap: RateSnapshot; lpp: LppMap; features: QuoteCtx['features']; priceMode: PriceMode; total: number; pr?: Record<string, number>; adj?: AdjustRule[] },
  b: { snap: RateSnapshot; total: number; pr?: Record<string, number>; adj?: AdjustRule[] },
) {
  // a's scope at b's rates: b's compressor PR rates and b's price adjustments count as rate, not scope.
  const mid = quote(a.input, { snap: b.snap, lpp: a.lpp, features: a.features, pr: b.pr, adj: b.adj }, { priceMode: a.priceMode }).total;
  return { rate: mid - a.total, scope: b.total - mid };
}

/* ----- validation and completeness ----- */
export interface SpecWarning { k: string; msg: string }
/** Costing's view: the wall values in the internal summary. Other roles get only mismatch flags, never the values. */
export interface InternalRef { evWall?: number | null; cdWall?: number | null; evMismatch?: boolean; cdMismatch?: boolean }
/** What the API sends non-Costing roles: whether the coil wall differs from Costing's summary, no numbers. */
export function internalFlagsOf(spec: Spec): InternalRef {
  const r = internalRefOf(spec), w = (k: string) => num(spec[k]);
  const off = (sum: number | null | undefined, v: number) => sum != null && v > 0 && Math.abs(v - sum) > 0.0005;
  return { evMismatch: off(r.evWall, w('evWall')), cdMismatch: off(r.cdWall, w('cdWall')) };
}
export interface Completeness {
  counts: { filled: number; tbd: number; tbc: number; blank: number; total: number };
  requiredBlank: string[];
  tbdNoOwner: string[];
  invalid: string[];
  missingPartCodes: string[];
  warnings: SpecWarning[];
  canApprove: boolean;
  blockers: string[];
}
const VALVE_MM: Record<string, number> = { '1/4': 6.35, '3/8': 9.52, '1/2': 12.7, '5/8': 15.88, '3/4': 19.05, '7/8': 22.22 };
export function valveSizes(v: string): { inch: string; mm: number }[] {
  return (String(v || '').match(/\d+\/\d+|\d+(?=\s*")/g) || []).map((x) => ({ inch: x + '"', mm: VALVE_MM[x] ?? num(x) * 25.4 }));
}
/** Wall thickness written in an internal summary such as "2R , 7mm, 18HP, 19FPI, 0.24IGT, 902mm". */
export function wallFromSummary(v: string | undefined): number | null {
  const m = String(v || '').match(/(\d*\.\d+)\s*IGT/i);
  return m ? parseFloat(m[1]) : null;
}
export function internalRefOf(spec: Spec): InternalRef {
  return { evWall: wallFromSummary(spec.iEva), cdWall: wallFromSummary(spec.iCond) };
}
const COUNTED = ALL_ROWS.filter((r) => !r.sec.internal && r.kind !== 'computed');

export function validateSpec(spec: Spec, tbd: Record<string, TbdMeta> = {}, ref?: InternalRef): Completeness {
  const counts = { filled: 0, tbd: 0, tbc: 0, blank: 0, total: 0 };
  const requiredBlank: string[] = [], tbdNoOwner: string[] = [], missingPartCodes: string[] = [];
  COUNTED.forEach((r) => {
    if (!rowVisible(r, spec)) return;
    const v = spec[r.k];
    counts.total++;
    if (isBlank(v)) {
      counts.blank++;
      if (r.required) requiredBlank.push(r.k);
      if (r.kind === 'part') missingPartCodes.push(r.k);
    } else if (isTbd(v)) {
      counts.tbd++;
      const t = tbd[r.k];
      if (!t || !t.owner || !t.due) tbdNoOwner.push(r.k);
    } else if (isTbc(v)) counts.tbc++;
    else counts.filled++;
  });

  // Values the engine can't price: text in a number field, an impossible wall thickness.
  const invalid: string[] = [];
  ALL_ROWS.forEach((r) => {
    if (r.sec.internal || r.kind !== 'num' || !rowVisible(r, spec)) return;
    const v = spec[r.k];
    if (!isBlank(v) && !isTbd(v) && !isTbc(v) && !(num(v) >= 0)) invalid.push(r.k);
  });
  ([['evOd', 'evWall'], ['cdOd', 'cdWall'], ['liqDia', 'liqThk'], ['gasDia', 'gasThk']] as const).forEach(([od, w]) => {
    const a = num(spec[od]), b = num(spec[w]);
    if (a > 0 && b > 0 && b >= a / 2 && !invalid.includes(w)) invalid.push(w);
  });

  const warnings: SpecWarning[] = [];
  const R = ref ?? internalRefOf(spec);
  if (ref && (ref.evMismatch !== undefined || ref.cdMismatch !== undefined)) {
    ([['evWall', 'Evaporator', ref.evMismatch], ['cdWall', 'Condenser', ref.cdMismatch]] as const).forEach(([k, name, off]) => {
      if (off) warnings.push({ k, msg: `${name} wall thickness differs from Costing's internal summary. Confirm the right value with Costing.` });
    });
  } else ([['evWall', 'Evaporator', R.evWall], ['cdWall', 'Condenser', R.cdWall]] as const).forEach(([k, name, sum]) => {
    const w = num(spec[k]);
    if (sum != null && w > 0 && Math.abs(w - sum) > 0.0005) warnings.push({ k, msg: ref
      ? `${name} wall thickness ${w} mm differs from Costing's internal summary (${sum} mm). Confirm the right value with Costing.`
      : `${name} wall thickness is ${w} mm in the coil rows but ${sum} mm in the internal costing summary.` });
  });
  const liq = num(spec.liqDia), gas = num(spec.gasDia);
  if (liq > 0 && gas > 0 && liq >= gas) warnings.push({ k: 'liqDia', msg: `Liquid line (${liq} mm) is not smaller than the gas line (${gas} mm). The liquid line is normally the smaller pipe; the two may be swapped.` });
  const valves = valveSizes(spec.svc);
  if (valves.length && (liq > 0 || gas > 0)) {
    const pipes = [liq, gas].filter((x) => x > 0);
    const off = pipes.filter((p) => !valves.some((v) => Math.abs(v.mm - p) < 0.2));
    if (off.length) warnings.push({ k: 'svc', msg: `Pipe dia ${off.join(' and ')} mm does not match the service valves ${valves.map((v) => `${v.inch} (${v.mm} mm)`).join(', ')}.` });
  }
  const fl = num(spec.capFL), hl = num(spec.pHL);
  if (fl > 0 && hl > 0 && Math.abs(hl - fl / 2) > 1) warnings.push({ k: 'pHL', msg: `Half load capacity is ${hl} W; full load ${fl} W ÷ 2 is ${Math.round(fl / 2)} W.` });
  const rvFilled = (v: string | undefined) => !isBlank(v) && !/^(na|n\/a|-|none|no)$/i.test(String(v).trim());
  if (!isHeatCool(spec) && (rvFilled(spec.rv) || rvFilled(spec.rvPc))) warnings.push({ k: 'rv', msg: 'A reverse valve is filled in on a Cool-only model. Remove it, or change the type to Heat & Cool.' });
  if ((spec.eev || '').toUpperCase() === 'EEV' && isBlank(spec.eevPc)) warnings.push({ k: 'eevPc', msg: 'EEV is selected but the EEV part code is blank.' });

  const blockers: string[] = [];
  if (requiredBlank.length) blockers.push(requiredBlank.length + ' required field' + (requiredBlank.length > 1 ? 's are' : ' is') + ' blank: ' + requiredBlank.map(specLabel).join(', '));
  if (tbdNoOwner.length) blockers.push(tbdNoOwner.length + ' TBD field' + (tbdNoOwner.length > 1 ? 's have' : ' has') + ' no owner or due date: ' + tbdNoOwner.map(specLabel).join(', '));
  if (invalid.length) blockers.push(invalid.length + ' value' + (invalid.length > 1 ? 's' : '') + ' can\'t be priced (not a number, or a wall thicker than half the tube): ' + invalid.map(specLabel).join(', '));
  return { counts, requiredBlank, tbdNoOwner, invalid, missingPartCodes, warnings, canApprove: !blockers.length, blockers };
}
