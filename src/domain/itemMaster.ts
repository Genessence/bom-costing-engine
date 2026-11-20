/* Mock SAP item master (MM material master, plant 1100) and the description matcher used for the New Part List.
   R&D types what the part is; we look for it in SAP. Matching only informs: it never blocks saving, submitting,
   approving or costing. Item prices live in SAP_LPP and only Costing receives them. */
import type { PartMaterial } from './types';

export interface Item { pc: string; desc: string; make: string; uom: string; material: PartMaterial; group: string }

// [part code, description, make, material, group, LPP ₹]
const RAW: [string, string, string, PartMaterial, string, number][] = [
  ['ITM-200101', 'Bracket ODU motor mounting GI 1.2mm', 'Amber Sheet Metal', 'Steel', 'Sheet metal', 38],
  ['ITM-200102', 'Bracket compressor base plate GI 2.0mm', 'Amber Sheet Metal', 'Steel', 'Sheet metal', 92],
  ['ITM-200103', 'Side panel ODU right hand pre-coated', 'Amber Sheet Metal', 'Steel', 'Sheet metal', 214],
  ['ITM-200104', 'Top cover ODU pre-coated steel', 'Amber Sheet Metal', 'Steel', 'Sheet metal', 186],
  ['ITM-200105', 'Base pan ODU GI 1.6mm', 'Amber Sheet Metal', 'Steel', 'Sheet metal', 248],
  ['ITM-200106', 'Partition plate ODU fan and compressor', 'Amber Sheet Metal', 'Steel', 'Sheet metal', 74],
  ['ITM-200107', 'Mounting plate IDU wall bracket', 'Amber Sheet Metal', 'Steel', 'Sheet metal', 66],
  ['ITM-200108', 'Valve mounting bracket service valve', 'Amber Sheet Metal', 'Steel', 'Sheet metal', 21],
  ['ITM-200109', 'Electrical box cover ODU', 'Amber Sheet Metal', 'Steel', 'Sheet metal', 34],
  ['ITM-200110', 'Fan guard ODU front grille', 'Amber Plastics', 'Plastic', 'Moulded', 58],
  ['ITM-300201', 'Copper tube capillary 1.6mm OD', 'Mueller', 'Copper', 'Copper', 18],
  ['ITM-300202', 'Copper discharge pipe assembly 9.52mm', 'Amber Tubing', 'Copper', 'Copper', 142],
  ['ITM-300203', 'Copper suction pipe assembly 12.7mm', 'Amber Tubing', 'Copper', 'Copper', 168],
  ['ITM-300204', 'Copper bracket ODU earthing strip', 'Amber Tubing', 'Copper', 'Copper', 26],
  ['ITM-300205', 'Distributor copper 3 way', 'Amber Tubing', 'Copper', 'Copper', 64],
  ['ITM-300206', 'Header pipe condenser copper', 'Amber Tubing', 'Copper', 'Copper', 118],
  ['ITM-300207', 'Return bend U copper 7mm', 'Amber Tubing', 'Copper', 'Copper', 3],
  ['ITM-300208', 'Strainer copper 9.52mm mesh', 'Sanhua', 'Copper', 'Copper', 22],
  ['ITM-300209', 'Muffler copper discharge line', 'Amber Tubing', 'Copper', 'Copper', 46],
  ['ITM-300210', 'Flare nut brass 1/4 inch', 'Sanhua', 'Copper', 'Fittings', 9],
  ['ITM-300211', 'Flare nut brass 1/2 inch', 'Sanhua', 'Copper', 'Fittings', 14],
  ['ITM-400301', 'Aluminium fin stock hydrophilic blue 0.095mm', 'Hindalco', 'Aluminium', 'Aluminium', 410],
  ['ITM-400302', 'Aluminium foil tape condenser', 'Hindalco', 'Aluminium', 'Aluminium', 12],
  ['ITM-400303', 'Aluminium end plate evaporator', 'Amber Sheet Metal', 'Aluminium', 'Aluminium', 28],
  ['ITM-400304', 'Heat sink aluminium PCB drive', 'Megmeet', 'Aluminium', 'Electronics', 95],
  ['ITM-500401', 'Front panel IDU ABS white', 'Amber Plastics', 'Plastic', 'Moulded', 236],
  ['ITM-500402', 'Front grille IDU louvre', 'Amber Plastics', 'Plastic', 'Moulded', 128],
  ['ITM-500403', 'Horizontal louvre swing blade', 'Amber Plastics', 'Plastic', 'Moulded', 34],
  ['ITM-500404', 'Vertical vane set IDU', 'Amber Plastics', 'Plastic', 'Moulded', 41],
  ['ITM-500405', 'Drain pan IDU polystyrene', 'Amber Plastics', 'Plastic', 'Moulded', 88],
  ['ITM-500406', 'Cross flow fan IDU 610mm', 'Amber Plastics', 'Plastic', 'Moulded', 172],
  ['ITM-500407', 'Axial fan ODU 4 blade 420mm', 'Amber Plastics', 'Plastic', 'Moulded', 196],
  ['ITM-500408', 'Axial fan ODU 3 blade 460mm', 'Amber Plastics', 'Plastic', 'Moulded', 204],
  ['ITM-500409', 'Display window lens IDU', 'Amber Plastics', 'Plastic', 'Moulded', 16],
  ['ITM-500410', 'Air filter mesh IDU', 'Amber Plastics', 'Plastic', 'Moulded', 22],
  ['ITM-500411', 'PM2.5 filter cartridge', 'Brand nominated', 'Plastic', 'Filters', 145],
  ['ITM-500412', 'Drain hose 1m with insulation', 'Supreme', 'Plastic', 'Moulded', 31],
  ['ITM-500413', 'Bearing holder fan rubber', 'Amber Plastics', 'Plastic', 'Moulded', 11],
  ['ITM-600501', 'Wi-Fi module smart control', 'Espressif', 'Other', 'Electronics', 310],
  ['ITM-600502', 'Display PCB IDU LED', 'Megmeet', 'Other', 'Electronics', 165],
  ['ITM-600503', 'Temperature sensor thermistor 10K', 'Sensata', 'Other', 'Electronics', 18],
  ['ITM-600504', 'Pipe sensor thermistor coil', 'Sensata', 'Other', 'Electronics', 19],
  ['ITM-600505', 'Reactor inductor ODU drive', 'Megmeet', 'Copper', 'Electronics', 260],
  ['ITM-600506', 'Terminal block 5 pole', 'Connectwell', 'Other', 'Electrical', 24],
  ['ITM-600507', 'Power cord 3 core 1.5 sq mm', 'Finolex', 'Copper', 'Electrical', 120],
  ['ITM-600508', 'Interconnecting cable 4 core', 'Finolex', 'Copper', 'Electrical', 96],
  ['ITM-600509', 'Capacitor run 35 MFD', 'Epcos', 'Other', 'Electrical', 68],
  ['ITM-600510', 'Remote control infrared', 'Brand nominated', 'Plastic', 'Electronics', 140],
  ['ITM-700601', 'Insulation tube nitrile 9mm', 'Armacell', 'Other', 'Insulation', 14],
  ['ITM-700602', 'Insulation tube nitrile 12mm', 'Armacell', 'Other', 'Insulation', 17],
  ['ITM-700603', 'Compressor sound jacket felt', 'Amber Insulation', 'Other', 'Insulation', 52],
  ['ITM-700604', 'Anti vibration rubber grommet', 'Amber Insulation', 'Other', 'Insulation', 4],
  ['ITM-700605', 'Foam seal IDU back panel', 'Amber Insulation', 'Other', 'Insulation', 9],
  ['ITM-800701', 'Screw self tapping M4 x 10', 'Unbrako', 'Steel', 'Fasteners', 0.6],
  ['ITM-800702', 'Bolt hex M8 x 25 compressor', 'Unbrako', 'Steel', 'Fasteners', 3],
  ['ITM-800703', 'Nut nylock M8', 'Unbrako', 'Steel', 'Fasteners', 1.2],
  ['ITM-800704', 'Washer spring M6', 'Unbrako', 'Steel', 'Fasteners', 0.3],
  ['ITM-900801', 'Carton IDU printed 5 ply', 'Packaging vendor', 'Other', 'Packaging', 168],
  ['ITM-900802', 'Carton ODU printed 5 ply', 'Packaging vendor', 'Other', 'Packaging', 182],
  ['ITM-900803', 'Thermocol packing set IDU', 'Packaging vendor', 'Plastic', 'Packaging', 74],
  ['ITM-900804', 'Nameplate rating label', 'Label vendor', 'Other', 'Labels', 6],
  ['ITM-900805', 'Energy label BEE star', 'Label vendor', 'Other', 'Labels', 4],
];

export const ITEM_MASTER: Item[] = RAW.map(([pc, desc, make, material, group]) => ({ pc, desc, make, uom: 'EA', material, group }));
export const ITEM_LPP: Record<string, number> = Object.fromEntries(RAW.map((r) => [r[0], r[5]]));

/* ----- matching ----- */
const SYN: Record<string, string> = {
  brkt: 'bracket', bkt: 'bracket', assy: 'assembly', asm: 'assembly', cu: 'copper', al: 'aluminium', aluminum: 'aluminium', alu: 'aluminium',
  ss: 'steel', gi: 'steel', ms: 'steel', pcb: 'pcb', idu: 'idu', odu: 'odu', mtg: 'mounting', mount: 'mounting', cvr: 'cover', pnl: 'panel',
  thermister: 'thermistor', snsr: 'sensor', ctn: 'carton', wifi: 'wi-fi', module: 'module', blades: 'blade', fans: 'fan', pipes: 'pipe', tubes: 'tube',
  outdoor: 'odu', indoor: 'idu',
};
const STOP = new Set(['for', 'with', 'and', 'the', 'of', 'a', 'an', 'to', 'in', 'on', 'mm', 'x']);
export function tokens(s: string): string[] {
  return s.toLowerCase().replace(/wi-?fi/g, 'wifi').replace(/[^a-z0-9.]+/g, ' ').split(' ')
    .map((t) => t.replace(/\.+$/, '')).filter((t) => t && !STOP.has(t) && !/^\d+(\.\d+)?$/.test(t)).map((t) => SYN[t] ?? t);
}
const bigrams = (s: string) => { const out = new Set<string>(); const c = s.replace(/\s+/g, ' '); for (let i = 0; i < c.length - 1; i++) out.add(c.slice(i, i + 2)); return out; };
const dice = (a: Set<string>, b: Set<string>) => { if (!a.size || !b.size) return 0; let n = 0; a.forEach((x) => { if (b.has(x)) n++; }); return (2 * n) / (a.size + b.size); };

/** 0–1 similarity: share of the query's words found in the item (with near-miss spelling), blended with character overlap. */
export function similarity(query: string, item: string): number {
  const q = tokens(query), it = tokens(item);
  if (!q.length || !it.length) return 0;
  const hit = q.filter((w) => it.some((v) => v === w || (w.length > 3 && v.length > 3 && (v.startsWith(w) || w.startsWith(v) || dice(bigrams(v), bigrams(w)) > 0.75)))).length;
  const cover = hit / q.length;
  const chars = dice(bigrams(q.join(' ')), bigrams(it.join(' ')));
  return 0.7 * cover + 0.3 * chars;
}

export const MATCH_AT = 0.6;
export interface ItemHit { item: Item; score: number }
export function searchItems(desc: string, limit = 5): ItemHit[] {
  return ITEM_MASTER.map((item) => ({ item, score: similarity(desc, item.desc) }))
    .filter((h) => h.score > 0.25).sort((a, b) => b.score - a.score).slice(0, limit);
}
export const getItem = (pc: string): Item | undefined => ITEM_MASTER.find((i) => i.pc.toLowerCase() === pc.trim().toLowerCase());

/** The match a new part gets: a typed part code is looked up; otherwise the description is matched. */
export function matchPart(p: { pc: string; desc: string }, known?: (pc: string) => boolean): { match: 'code' | 'unknown-code' | 'matched' | 'unmatched'; pc: string; matchName?: string } {
  if (p.pc.trim()) {
    const it = getItem(p.pc);
    if (it) return { match: 'code', pc: it.pc, matchName: it.desc };
    // Brand parts (VL-FAS…) are SAP materials too, just not in this item-master extract.
    return known?.(p.pc.trim()) ? { match: 'code', pc: p.pc.trim(), matchName: 'SAP material ' + p.pc.trim() } : { match: 'unknown-code', pc: p.pc.trim() };
  }
  const best = searchItems(p.desc, 1)[0];
  return best && best.score >= MATCH_AT ? { match: 'matched', pc: best.item.pc, matchName: best.item.desc } : { match: 'unmatched', pc: '' };
}
