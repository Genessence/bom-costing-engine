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
/** Same content: one side's words are all in the other (Amber's shorthand often drops words or adds "BLDC"). */
export function sameContent(a: string, b: string): boolean {
  if (isPlaceholder(a) && isPlaceholder(b)) return true;
  const A = tokens(a), B = tokens(b);
  const sub = (x: Set<string>, y: Set<string>) => [...x].every((t) => y.has(t));
  return A.size > 0 && B.size > 0 && (sub(A, B) || sub(B, A));
}
const wallOf = (x: string) => x.match(/([\d.]+)\s*IGT/i)?.[1];

export interface CsRow { k: CsKey; label: string; auto: string; value: string; overridden: boolean; placeholder: boolean; mismatch?: string; source: string[] }

/** Each Costing Specifications row: what is shown (stored override, else the shorthand), and its flags. */
export function costingSpecRows(s: Spec): CsRow[] {
  const auto = autoCostingSpecs(s);
  return CS_KEYS.map((k) => {
    const stored = v(s, k);
    const value = stored || auto[k];
    const overridden = !!stored && !sameContent(stored, auto[k]);
    let mismatch: string | undefined;
    if (k === 'iEva' || k === 'iCond') {
      const specWall = v(s, k === 'iEva' ? 'evWall' : 'cdWall'), w = wallOf(value);
      if (w && specWall && Number(w) !== Number(specWall)) mismatch = `${CS_LABEL[k]} wall ${specWall} in the spec vs ${w} here`;
      else if (w && !specWall) mismatch = `${CS_LABEL[k]} wall is blank in the spec but ${w} here`;
    }
    return { k, label: CS_LABEL[k], auto: auto[k], value, overridden, placeholder: isPlaceholder(value) || /\bTBD\b/.test(value), mismatch, source: CS_SOURCE[k] };
  });
}
