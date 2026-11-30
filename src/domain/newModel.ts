/* A model the R&D engineer adds to a request: its starting spec comes from the picked criteria (dropdown values
   from Master data) and, optionally, a reference model. Pure functions. */
import { CRITERIA, findValue } from './criteria';
import { internalSummary, partFill } from './engine';
import { APPROVED_PARTS, K_TONS, SPEC_TEMPLATE } from './seed';
import type { ApprovedPart, Criteria, KRating, MdmList, Model, Spec } from './types';

const lbl = (lists: MdmList[], c: Criteria, k: keyof Criteria) => findValue(lists, k, c[k])?.label ?? '';
const partFor = (slot: ApprovedPart['slot'], text: string) => {
  const t = text.trim().toLowerCase();
  return t ? APPROVED_PARTS.find((p) => p.slot === slot && (p.model.toLowerCase() === t || (p.make + ' ' + p.model).toLowerCase() === t)) : undefined;
};
const TON_OPTIONS = SPEC_TEMPLATE.find((s) => s.id === 'header')!.rows.find((r) => r.k === 'ton')!.options ?? [];

/** Spec rows the criteria fill: capacity → tonnage, star, type → category, chassis, compressor and motors (with their part codes). */
export function criteriaSpec(lists: MdmList[], c: Criteria): Spec {
  const out: Spec = {};
  const cap = findValue(lists, 'capacity', c.capacity);
  if (cap) {
    const t = (cap.meta ?? '').match(/([\d.]+)/)?.[1];
    const ton = t ? (t === '0.75' ? '0.75' : Number(t).toFixed(1)) + 'T' : '';
    if (TON_OPTIONS.includes(ton)) out.ton = ton;
  }
  const star = lbl(lists, c, 'star');
  if (/^[345]$/.test(star)) { out.star = star + 'S'; out.pStar = star; }
  const type = lbl(lists, c, 'type');
  if (type) out.cat = /window/i.test(type) ? 'WAC' : 'SAC';
  const idu = lbl(lists, c, 'iduCh'), odu = lbl(lists, c, 'oduCh');
  if (idu) out.iduCh = idu;
  if (odu) out.oduCh = odu;
  const cp = lbl(lists, c, 'compressor');
  if (cp) { out.cpModel = cp; const p = partFor('cp', cp); if (p) Object.assign(out, { cpPc: p.pc, ...partFill('cp', p.pc) }); }
  const ifm = lbl(lists, c, 'ifm');
  if (ifm) { const p = partFor('ifm', ifm); if (p) Object.assign(out, { ifmPc: p.pc, ...partFill('ifm', p.pc) }); else out.ifmModel = ifm; }
  const ofm = lbl(lists, c, 'ofm');
  if (ofm) { const p = partFor('ofm', ofm); if (p) Object.assign(out, { ofmPc: p.pc, ...partFill('ofm', p.pc) }); else out.ofmModel = ofm; }
  return out;
}

/** The spec a newly added model starts with. Everything else is blank for R&D to fill (or prefill from the reference). */
export function newModelSpec(lists: MdmList[], c: Criteria, code: string, ref: string | null): Spec {
  const spec: Spec = { year: '2026-27', cat: 'SAC', model: code, ...criteriaSpec(lists, c), baseModel: ref ?? '' };
  return { ...spec, ...internalSummary(spec) };
}

/** A default code when the engineer leaves it blank: brand prefix + capacity + star, e.g. "DK-NEW-18K-5S". */
export function defaultCode(brand: string, lists: MdmList[], c: Criteria): string {
  const pre = brand.replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase() || 'NM';
  const parts = [lbl(lists, c, 'capacity'), lbl(lists, c, 'star') ? lbl(lists, c, 'star') + 'S' : ''].filter(Boolean);
  return [pre, 'NEW', ...parts].join('-');
}
export function defaultName(brand: string, lists: MdmList[], c: Criteria): string {
  const cap = lbl(lists, c, 'capacity'), star = lbl(lists, c, 'star'), type = lbl(lists, c, 'type'), tech = lbl(lists, c, 'tech');
  return [brand, cap, star ? star + '-star' : '', tech ? tech.toLowerCase() : '', type ? type.toLowerCase() : 'model'].filter(Boolean).join(' ');
}

/** The model record for an R&D-added model. Chassis and ratings come from the criteria; nothing is borrowed silently. */
export function customModel(p: { id: string; brand: string; name: string; code: string; criteria: Criteria; ref: Model | null; lists: MdmList[] }): Model {
  const k = lbl(p.lists, p.criteria, 'capacity');
  const kr = (Object.keys(K_TONS) as KRating[]).includes(k as KRating) ? (k as KRating) : '';
  const star = Number(lbl(p.lists, p.criteria, 'star')) || 0;
  return {
    id: p.id, brand: p.brand, series: 'Added by R&D', name: p.name, code: p.code, k: kr, tr: kr ? K_TONS[kr] : 0, star, iseer: 0,
    type: 'Inverter Cool only', capFL: 0, idu: lbl(p.lists, p.criteria, 'iduCh'), odu: lbl(p.lists, p.criteria, 'oduCh'),
    compressor: lbl(p.lists, p.criteria, 'compressor'), base: p.ref?.id ?? null, features: [], changes: [], parts: [],
    // Coil defaults are only used to build a seeded model's spec; an added model's spec lives on its request.
    coil: p.ref ? { ...p.ref.coil } : { evRows: '', evHp: 0, evLen: 0, evFpi: 0, evWall: 0, cdRows: '', cdHp: 0, cdLen: '', cdFpi: 0, cdWall: 0, liqDia: 0, gasDia: 0, svc: '' },
    criteria: { ...p.criteria }, custom: true,
  };
}
export { CRITERIA };
