/* Costing Specifications (rows 106–119 of Amber's sheet, Costing only): the internal shorthand generated from
   the spec rows, the rows Costing has overridden, and the flags (wall thickness mismatch, TBD placeholders). */
import type { Spec } from './types';

export type CsKey = 'iModel' | 'iIdu' | 'iOdu' | 'iEva' | 'iCond' | 'iComp' | 'iIfm' | 'iOfm' | 'iEev' | 'iCtl' | 'iSvc' | 'iRf' | 'iFan';
export const CS_KEYS: CsKey[] = ['iModel', 'iIdu', 'iOdu', 'iEva', 'iCond', 'iComp', 'iIfm', 'iOfm', 'iEev', 'iCtl', 'iSvc', 'iRf', 'iFan'];
export const CS_LABEL: Record<CsKey, string> = {
  iModel: 'Model', iIdu: 'Chassis IDU', iOdu: 'Chassis ODU', iEva: 'Evaporator', iCond: 'Condenser', iComp: 'Compressor',
  iIfm: 'IDU Motor', iOfm: 'ODU Motor', iEev: 'Capillary / EEV', iCtl: 'Controller', iSvc: 'Service Valve', iRf: 'Refrigerant', iFan: 'Fan',
};
/** The spec rows each shorthand is built from (first one is where "jump to source" lands). */
export const CS_SOURCE: Record<CsKey, string[]> = {
  iModel: ['model'], iIdu: ['iduCh'], iOdu: ['oduCh'],
  iEva: ['evRows', 'evOd', 'evHp', 'evFpi', 'evWall', 'evLen'], iCond: ['cdRows', 'cdOd', 'cdHp', 'cdFpi', 'cdWall', 'cdLen'],
  iComp: ['cpModel'], iIfm: ['ifmMake', 'ifmModel'], iOfm: ['ofmMake', 'ofmModel'], iEev: ['eev'],
  iCtl: ['ctlOduMake', 'ctlOduDesc', 'ctlIduMake', 'ctlIduDesc'], iSvc: ['svc', 'gasDia', 'liqDia'], iRf: ['rfCharge'], iFan: ['ofmPc'],
};

const v = (s: Spec, k: string) => String(s[k] ?? '').trim();
const or = (x: string) => x || 'TBD';
const PLACEHOLDER = /\bTBD\b|\bTBC\b|^details\s*\(/i;
export const isPlaceholder = (x: string) => !x.trim() || PLACEHOLDER.test(x);
const rows = (x: string) => { const n = x.replace(/\s*R$/i, '').trim(); return n ? n + 'R' : 'TBD'; };
const INCH: Record<string, string> = { '15.88': '5/8"', '12.7': '1/2"', '9.52': '3/8"', '6.35': '1/4"' };
const inch = (mm: string) => INCH[String(Number(mm))] ?? INCH[mm] ?? '';

function coil(s: Spec, p: 'ev' | 'cd'): string {
  const len = v(s, p + 'Len').split('/')[0].trim();
  const wall = v(s, p + 'Wall');
  return `${rows(v(s, p + 'Rows'))}, ${or(v(s, p + 'Od'))}mm, ${or(v(s, p + 'Hp'))}HP, ${or(v(s, p + 'Fpi'))}FPI, ${wall ? wall + 'IGT' : 'TBD IGT'}, ${or(len)}mm`;
}

/** The shorthand Amber writes in rows 106–119, generated from the spec rows. */
export function autoCostingSpecs(s: Spec): Record<CsKey, string> {
  const sizes = v(s, 'svc').match(/\d+\/\d+"?/g);
  const gas = sizes?.[0] ?? inch(v(s, 'gasDia')), liq = sizes?.[1] ?? inch(v(s, 'liqDia'));
  const charge = v(s, 'rfCharge').replace(/^R-?32\s*[-–]?\s*/i, '').trim();
  const ctl = [v(s, 'ctlOduMake'), v(s, 'ctlOduDesc')].filter(Boolean).join(' ') || [v(s, 'ctlIduMake'), v(s, 'ctlIduDesc')].filter(Boolean).join(' ');
  const blades = v(s, 'fanBlades');
  return {
    iModel: v(s, 'model') ? v(s, 'model').replace(/(\d)S\b/, '$1-STAR').replace(/INV$/i, 'SAC INV') : 'TBD',
    iIdu: or(v(s, 'iduCh')), iOdu: or(v(s, 'oduCh')),
    iEva: coil(s, 'ev'), iCond: coil(s, 'cd'),
    iComp: or(v(s, 'cpModel')), // =E32 in Amber's sheet
    iIfm: or([v(s, 'ifmMake'), v(s, 'ifmModel')].filter(Boolean).join(' ')),
    iOfm: or([v(s, 'ofmMake'), v(s, 'ofmModel')].filter(Boolean).join(' ')),
    iEev: or(v(s, 'eev')), iCtl: or(ctl),
    iSvc: gas || liq ? `${or(gas)}, ${or(liq)}` : 'TBD',
    iRf: 'R32 – ' + or(charge),
    iFan: `${blades ? blades + ' blades' : 'TBD blades'}, ${or(v(s, 'ofmPc'))}`,
  };
}

const tokens = (x: string) => new Set(x.toLowerCase().replace(/["”]/g, ' in ').split(/[^a-z0-9./]+/).filter((t) => t && t !== 'bldc' && t !== 'in'));
const sub = (x: Set<string>, y: Set<string>) => [...x].every((t) => y.has(t));
const looseSame = (a: string, b: string) => { const A = tokens(a), B = tokens(b); return A.size > 0 && B.size > 0 && (sub(A, B) || sub(B, A)); };
/** Pure placeholder: blank, "TBD", "TBC" or Amber's "Details (…)" hint. */
const purePlaceholder = (x: string) => /^\s*$|^\s*(TBD|TBC)\s*$|^\s*details\s*\(/i.test(x);
const fields = (k: string | undefined, x: string) => (k === 'iRf' ? [x.replace(/^\s*R-?32\s*[-–]?\s*/i, '')] : x.split(','));
const allTbd = (k: string | undefined, x: string) => fields(k, x).every((f) => !f.trim() || /\b(TBD|TBC)\b/i.test(f));
/** Rows written as comma fields, compared position by position. Free-text rows (motors, controller…) compare by words. */
const STRUCTURED = new Set(['iEva', 'iCond', 'iSvc', 'iRf', 'iFan']);
/**
 * Same content as the generated shorthand. Structured rows must have the same number of fields and each field the
 * same words (order of fields matters, so swapped valve sizes or a dropped field differ). Free-text rows tolerate
 * Amber's habit of dropping words or adding "BLDC". Two placeholders (or all-TBD rows) count as the same.
 */
export function sameContent(a: string, b: string, k?: string): boolean {
  const ph = (x: string) => purePlaceholder(x) || (k ? STRUCTURED.has(k) && allTbd(k, x) : false);
  if (ph(a) && ph(b)) return true;
  if (k && STRUCTURED.has(k)) {
    const A = fields(k, a), B = fields(k, b);
    return A.length === B.length && A.every((f, i) => { const x = tokens(f), y = tokens(B[i]); return x.size === y.size ? sub(x, y) : (x.size > 0 && y.size > 0 && (sub(x, y) || sub(y, x)) && k === 'iRf'); });
  }
  return looseSame(a, b);
}
const wallOf = (x: string) => x.match(/([\d.]+)\s*IGT/i)?.[1];

export interface CsRow {
  k: CsKey;
  /** Unique per shown row: the key, or iCtlIdu / iCtlOdu for the two halves of the controller row. */
  id: string;
  label: string; auto: string; value: string; overridden: boolean; placeholder: boolean; mismatch?: string; source: string[];
}

/** Each Costing Specifications row: what is shown (stored override, else the shorthand), and its flags. */
export function costingSpecRows(s: Spec): CsRow[] {
  const auto = autoCostingSpecs(s);
  return CS_KEYS.map((k) => {
    const stored = v(s, k);
    const value = stored || auto[k];
    const overridden = !!stored && !sameContent(stored, auto[k], k);
    let mismatch: string | undefined;
    if (k === 'iEva' || k === 'iCond') {
      const specWall = v(s, k === 'iEva' ? 'evWall' : 'cdWall'), w = wallOf(value);
      if (w && specWall && Number(w) !== Number(specWall)) mismatch = `${CS_LABEL[k]} wall ${specWall} in the spec vs ${w} here`;
      else if (w && !specWall) mismatch = `${CS_LABEL[k]} wall is blank in the spec but ${w} here`;
    }
    return { k, id: k, label: CS_LABEL[k], auto: auto[k], value, overridden, placeholder: isPlaceholder(value) || /\bTBD\b/.test(value), mismatch, source: CS_SOURCE[k] };
  });
}

/* ----- IDU | ODU split (5 Dec change point): the model on top, every indoor part on one side, every outdoor part on the
   other. Amber's sheet keeps one Controller row (rows 106–119 are unchanged for import/export); here it is shown as an
   IDU controller (from the IDU controller fields) and an ODU controller (Amber's row, which is the ODU board first). */
export const CS_IDU_ORDER: CsKey[] = ['iIdu', 'iEva', 'iIfm'];
export const CS_ODU_ORDER: CsKey[] = ['iOdu', 'iCond', 'iComp', 'iOfm', 'iFan'];
const CS_ODU_TAIL: CsKey[] = ['iEev', 'iSvc', 'iRf'];
export interface CsSides { model: CsRow; idu: CsRow[]; odu: CsRow[] }

export function costingSpecSides(s: Spec): CsSides {
  const rows = costingSpecRows(s);
  const by = Object.fromEntries(rows.map((r) => [r.k, r])) as Record<CsKey, CsRow>;
  const iduText = [v(s, 'ctlIduMake'), v(s, 'ctlIduDesc')].filter(Boolean).join(' ');
  const oduText = [v(s, 'ctlOduMake'), v(s, 'ctlOduDesc')].filter(Boolean).join(' ');
  const ctl = by.iCtl;
  const iduCtl: CsRow = {
    k: 'iCtl', id: 'iCtlIdu', label: 'IDU Controller', auto: or(iduText), value: or(iduText), overridden: false,
    placeholder: isPlaceholder(iduText) || /\bTBD\b/.test(iduText), source: ['ctlIduDesc', 'ctlIduMake', 'ctlIduPc'],
  };
  // Amber's Controller row: a stored (overridden) text wins; else the ODU board only. The sheet's "else the IDU board"
  // rule is for its single export row; under an ODU label it would hide a missing ODU controller.
  const oduVal = ctl.overridden ? ctl.value : or(oduText);
  const oduCtl: CsRow = {
    ...ctl, id: 'iCtlOdu', label: 'ODU Controller', value: oduVal, auto: or(oduText),
    placeholder: isPlaceholder(oduVal) || /\bTBD\b/.test(oduVal), source: ['ctlOduDesc', 'ctlOduMake', 'ctlOduPc'],
  };
  return {
    model: by.iModel,
    idu: [...CS_IDU_ORDER.map((k) => by[k]), iduCtl],
    odu: [...CS_ODU_ORDER.map((k) => by[k]), oduCtl, ...CS_ODU_TAIL.map((k) => by[k])],
  };
}
