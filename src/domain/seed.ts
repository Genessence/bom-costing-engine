/* Seed data. Commodity values from AICM (06 Nov 2026) + public data.
   Spec template, chassis codes and the Amber CBU model rows follow docs/amber/Sample_spec_sheet.xlsx
   ("SAC INV Specs" and "Schedule" tabs). Chassis cost factors, BOM lines, part prices and feature
   adders are labelled demo data. */
import type {
  ApprovedPart, BomLine, CoilDefaults, Commodity, CommodityCode, FeatureKey, FeaturePrices, IduChassis,
  KRating, LppMap, MatCode, Model, ModuleId, NewPart, OduChassis, Overheads, Person, RateSnapshot, Role,
  RoleId, SeedRequest, SeedVersion, Spec, SpecSectionDef, Status, TbdMeta, Team, UnitType,
} from './types';
import { ITEM_LPP } from './itemMaster';
import { criteriaOfModel } from './criteria';

export const COLORS: Record<MatCode, string> = {CU:'#B5622D', AL:'#2F7FC1', PL:'#C79A1E', RF:'#1E9C94', CP:'#8A57A8', ST:'#6E8A2A'};
export const MAT_NAME: Record<MatCode, string> = {CU:'Copper', AL:'Aluminium', PL:'Plastic', RF:'Refrigerant', CP:'Compressor', ST:'Steel'};

export const COMMODITIES: Commodity[] = [
  {code:'CU', name:'Copper (IGT tube)', index:'LME Copper', src:'Metals-API, London (LME)', unit:'USD/MT', cur:14110, q1:12840.25, q2:13331.63, q3:14101.73, hist:[10649,11420,12380,12840,13010,13331,13890,14101,14461,14110], structure:'lme', premium:0.035, conv:92, convLabel:'Tube drawing & IGT conversion'},
  {code:'AL', name:'Aluminium fin stock', index:'LME Aluminium', src:'Metals-API, London (LME)', unit:'USD/MT', cur:3160, q1:3080, q2:3412, q3:3241, hist:[2980,3020,3080,3150,3390,3412,3260,3241,3196,3160], structure:'lme', premium:0.04, conv:68, convLabel:'Fin stock rolling & coating'},
  {code:'FX', name:'INR per USD', index:'INR per USD', src:'Metals-API, FX (global)', unit:'INR/USD', cur:94.44, q1:91.2, q2:94.1, q3:95.82, hist:[88.6,89.4,90.6,91.2,93.1,94.1,96.2,95.82,96.4,94.44], structure:'fx'},
  {code:'ST', name:'Steel CRC / GI sheet', index:'Hot Rolled Coil', src:'Metals-API, India', unit:'INR/MT', cur:45083.97, q1:47200, q2:48150, q3:46380, hist:[49800,48900,47600,47200,48400,48150,47100,46380,45900,45084], structure:'domestic', spread:10200, freight:1.8},
  {code:'PL', name:'ABS / PP resin', index:'Styrene Monomer', src:'Polymerupdate, India', unit:'USD/MT', cur:1590, q1:1480, q2:1525, q3:1514, hist:[1420,1450,1470,1480,1510,1525,1500,1514,1540,1590], structure:'polymer', compounding:10},
  {code:'CP', name:'Rotary inverter compressor (1.5 TR)', index:'Vendor CIF quote (LPP)', src:'SAP LPP + customs duty stack', unit:'USD/unit', cur:72, q1:70, q2:71, q3:72, hist:[69,69,70,70,71,71,72,72,72,72], structure:'import', bcd:0.15, aidc:0.0225, sws:0.10, clearing:0.015, igst:0.18, hsn:'8414 30 00'},
  {code:'RF', name:'Refrigerant R32', index:'Domestic supplier quote', src:'SAP LPP', unit:'INR/kg', cur:520, q1:540, q2:510, q3:525, hist:[560,550,545,540,520,510,515,525,522,520], structure:'flat'}
];

export const QUARTER_BASIS = {label:'Q3 FY26-27 average (Jul–Sep 2026)', short:'Q3 avg', quoteFor:'Q4 (Oct–Dec 2026)'};
/** Demo "today" used for timelines and stamps. */
export const TODAY = '2026-11-11';

/* Chassis master, Amber codes from the Schedule tab. Chassis are not tied to tonnage (18K and 22K both use i2).
   Only the i4 width (1100 mm) is known from the sheet; other widths and every scale factor are demo assumptions. */
export const IDU_CHASSIS: Record<string, IduChassis> = {
  i3:{code:'i3', label:'i3 indoor chassis', width:860, widthKnown:false, s:0.8},
  i2:{code:'i2', label:'i2 indoor chassis', width:970, widthKnown:false, s:1},
  i4:{code:'i4', label:'i4 indoor chassis (1100 mm)', width:1100, widthKnown:true, s:1.25}
};
export const ODU_CHASSIS: Record<string, OduChassis> = {
  'A20':{code:'A20', label:'A20 outdoor chassis', fan:20, s:0.8},
  'A20-A':{code:'A20-A', label:'A20-A outdoor chassis', fan:20, s:0.95},
  'A22+Ext':{code:'A22+Ext', label:'A22+Ext outdoor chassis', fan:22, s:1.15},
  'A24':{code:'A24', label:'A24 outdoor chassis', fan:24, s:1.2},
  'A28':{code:'A28', label:'A28 outdoor chassis', fan:28, s:1.4}
};
export const IDU_CODES = Object.keys(IDU_CHASSIS);
export const ODU_CODES = Object.keys(ODU_CHASSIS);
/** Accepts the sheet's spellings: "IDU - i4 (1100 MM)", "ODU - A28", "A20_A". */
export function normChassis(raw: string, unit: 'IDU' | 'ODU'): string {
  const s = raw.replace(/\s+/g, ' ').trim().replace(/^(IDU|ODU)\s*-\s*/i, '').replace(/\s*\(.*$/, '').replace('_', '-').trim();
  const codes = unit === 'IDU' ? IDU_CODES : ODU_CODES;
  return codes.find((c) => c.toLowerCase() === s.toLowerCase()) ?? s;
}

/* Chassis BOM lines (common parts). Copper weights for the coils and pipes are calculated from the spec;
   the refrigerant weight comes from the spec's R32 charge when it is a number. */
export const IDU_LINES: BomLine[] = [
  {pc:'EVC-CU', name:'Evaporator coil, copper tube', type:'mat', m:'CU', kg:0, scrap:.06, proc:85, zone:'coil', from:'evap'},
  {pc:'EVC-AL', name:'Evaporator fins, hydrophilic Al', type:'mat', m:'AL', kg:0.95, scrap:.08, proc:20, zone:'coil'},
  {pc:'IDB-ABS', name:'Chassis base moulding', type:'mat', m:'PL', kg:1.60, scrap:.03, proc:38, zone:'body'},
  {pc:'CFB-ABS', name:'Cross-flow blower wheel', type:'mat', m:'PL', kg:0.42, scrap:.03, proc:22, zone:'fan'},
  {pc:'DRP-PP', name:'Drain pan', type:'mat', m:'PL', kg:0.45, scrap:.03, proc:14, zone:'body'},
  {pc:'LVR-ABS', name:'Louver & vane set', type:'mat', m:'PL', kg:0.25, scrap:.03, proc:12, zone:'louver'},
  {pc:'MTP-CRC', name:'Wall mounting plate', type:'mat', m:'ST', kg:0.65, scrap:.08, proc:10, zone:'plate'},
  {pc:'STB-CU', name:'Indoor connecting stubs', type:'mat', m:'CU', kg:0.18, scrap:.04, proc:12, zone:'coil'},
  {pc:'BLDC-IM', name:'Indoor fan motor', type:'bo', lpp:640, avg:612, zone:'fan', slot:'ifm'},
  {pc:'PCB-IDU', name:'Controller, IDU', type:'bo', lpp:780, avg:802, zone:'pcb', slot:'ctlIdu'},
  {pc:'SWM-2', name:'Swing motors (2 nos)', type:'bo', lpp:92, avg:88, zone:'louver'},
  {pc:'HRN-IDU', name:'Thermistors & wiring harness', type:'bo', lpp:118, avg:110, zone:'pcb'},
  {pc:'FST-IDU', name:'Fasteners & clips kit', type:'bo', lpp:28, avg:27, zone:'body'}
];
export const ODU_LINES: BomLine[] = [
  {pc:'CDC-CU', name:'Condenser coil, copper tube', type:'mat', m:'CU', kg:0, scrap:.06, proc:140, zone:'coil', from:'cond'},
  {pc:'CDC-AL', name:'Condenser fins, Al', type:'mat', m:'AL', kg:1.70, scrap:.08, proc:30, zone:'coil'},
  {pc:'CAB-GI', name:'Cabinet panels, GI sheet', type:'mat', m:'ST', kg:6.80, scrap:.10, proc:120, zone:'cabinet'},
  {pc:'BSP-GI', name:'Base pan, GI sheet', type:'mat', m:'ST', kg:2.40, scrap:.10, proc:45, zone:'base'},
  {pc:'AXF-PP', name:'Axial fan blade', type:'mat', m:'PL', kg:0.55, scrap:.03, proc:18, zone:'fan'},
  {pc:'ICT-CU', name:'Connecting pipes, liquid + gas', type:'mat', m:'CU', kg:0, scrap:.05, proc:55, zone:'pipe', from:'pipes'},
  {pc:'R32-CHG', name:'Refrigerant charge R32', type:'mat', m:'RF', kg:0.95, scrap:.02, proc:0, zone:'pipe', from:'charge'},
  {pc:'CMP-RI', name:'Rotary inverter compressor', type:'cp', zone:'comp'},
  {pc:'BLDC-OM', name:'Outdoor fan motor', type:'bo', lpp:820, avg:790, zone:'fan', slot:'ofm'},
  {pc:'PCB-ODU', name:'Controller, ODU (inverter drive)', type:'bo', lpp:1450, avg:1390, zone:'pcb', slot:'ctlOdu'},
  {pc:'EEV-EL', name:'Electronic expansion valve', type:'bo', lpp:300, avg:310, zone:'pipe', slot:'eev', when:'eev'},
  {pc:'CAP-TB', name:'Capillary assembly', type:'bo', lpp:45, avg:44, zone:'pipe', when:'capillary'},
  {pc:'RV-4W', name:'Reverse valve (4-way)', type:'bo', lpp:410, avg:398, zone:'pipe', slot:'rv', when:'heatcool'},
  {pc:'SVV-BR', name:'Service valves, brass', type:'bo', lpp:210, avg:198, zone:'pipe', slot:'svc'},
  {pc:'EBX-HRN', name:'Electrical box & harness', type:'bo', lpp:260, avg:248, zone:'pcb'},
  {pc:'AVM-FST', name:'Anti-vibration mounts & fasteners', type:'bo', lpp:85, avg:80, zone:'base'}
];

/* Approved-parts master. Makes from the sheet: Megmeet, GMCC, Welling. EEV, reverse-valve and service-valve
   makes are not in the sheet, so those rows are marked demo. */
export const APPROVED_PARTS: ApprovedPart[] = [
  {pc:'PCB-MGM-I470', slot:'ctlIdu', make:'Megmeet', model:'MGM-IDU-470', desc:'470 MFD Dual Drive'},
  {pc:'PCB-MGM-I330', slot:'ctlIdu', make:'Megmeet', model:'MGM-IDU-330', desc:'330 MFD Single Drive'},
  {pc:'PCB-MGM-O680', slot:'ctlOdu', make:'Megmeet', model:'MGM-ODU-680', desc:'ON Board reactor 680mfd'},
  {pc:'PCB-MGM-O470', slot:'ctlOdu', make:'Megmeet', model:'MGM-ODU-470', desc:'470mfd drive, external reactor'},
  {pc:'CMP-GMCC-089A', slot:'cp', make:'GMCC', model:'KSN89D21UEZ31', desc:'Rotary inverter compressor, 8.9 cc', cpFactor:0.82},
  {pc:'CMP-GMCC-089B', slot:'cp', make:'GMCC', model:'KSN89D49UFZ31', desc:'Rotary inverter compressor, 8.9 cc', cpFactor:0.85},
  {pc:'CMP-GMCC-108A', slot:'cp', make:'GMCC', model:'KSN108D31UFZ31', desc:'Rotary inverter compressor, 10.8 cc', cpFactor:1},
  {pc:'CMP-GMCC-108B', slot:'cp', make:'GMCC', model:'KSN108D49UFZ31', desc:'Rotary inverter compressor, 10.8 cc', cpFactor:1.04},
  {pc:'CMP-GMCC-120A', slot:'cp', make:'GMCC', model:'KSN120D43UFZ31', desc:'Rotary inverter compressor, 12.0 cc', cpFactor:1.18},
  {pc:'CMP-GMCC-133A', slot:'cp', make:'GMCC', model:'KSN133D63UFZ3', desc:'Rotary inverter compressor, 13.3 cc', cpFactor:1.32},
  {pc:'IFM-WEL-57CU', slot:'ifm', make:'WELLING CU', model:'ZKFP-57-8-6 Copper', desc:'BLDC indoor fan motor, copper winding'},
  {pc:'IFM-WEL-40', slot:'ifm', make:'WELLING', model:'ZKFP-40-8-6', desc:'BLDC indoor fan motor'},
  {pc:'OFM-WEL-165', slot:'ofm', make:'WELLING', model:'ZKSP-165-8-1', desc:'BLDC outdoor fan motor, 165 W'},
  {pc:'OFM-WEL-120', slot:'ofm', make:'WELLING', model:'ZKSP-120-8-1', desc:'BLDC outdoor fan motor, 120 W'},
  {pc:'EEV-SAN-15', slot:'eev', make:'Sanhua (demo)', model:'DPF 1.5C', desc:'Electronic expansion valve with coil'},
  {pc:'RV-SAN-4W', slot:'rv', make:'Sanhua (demo)', model:'SHF-4H-34U', desc:'4-way reversing valve'},
  {pc:'SVV-58-14', slot:'svc', make:'Brass valve vendor (demo)', model:'SV 5/8 + 1/4', desc:'Service valves 5/8" + 1/4"'},
  {pc:'SVV-12-14', slot:'svc', make:'Brass valve vendor (demo)', model:'SV 1/2 + 1/4', desc:'Service valves 1/2" + 1/4"'},
  {pc:'SVV-38-14', slot:'svc', make:'Brass valve vendor (demo)', model:'SV 3/8 + 1/4', desc:'Service valves 3/8" + 1/4"'}
];
export const PART_SLOT_NAME: Record<ApprovedPart['slot'], string> = {
  ctlIdu:'IDU controller', ctlOdu:'ODU controller', cp:'Compressor', ifm:'Indoor fan motor', ofm:'Outdoor fan motor', eev:'EEV', rv:'Reverse valve', svc:'Service valves',
};

/* Mock SAP latest purchase prices (₹, demo). Compressors are priced from the commodity stack instead. */
export const SAP_LPP: LppMap = {
  'PCB-MGM-I470':{lpp:805, avg:780, on:'2026-10-14'}, 'PCB-MGM-I330':{lpp:690, avg:671, on:'2026-10-09'},
  'PCB-MGM-O680':{lpp:1540, avg:1488, on:'2026-10-21'}, 'PCB-MGM-O470':{lpp:1395, avg:1360, on:'2026-10-02'},
  'IFM-WEL-57CU':{lpp:668, avg:640, on:'2026-10-18'}, 'IFM-WEL-40':{lpp:590, avg:572, on:'2026-09-30'},
  'OFM-WEL-165':{lpp:872, avg:840, on:'2026-10-22'}, 'OFM-WEL-120':{lpp:780, avg:762, on:'2026-10-11'},
  'EEV-SAN-15':{lpp:318, avg:305, on:'2026-10-07'}, 'RV-SAN-4W':{lpp:425, avg:410, on:'2026-10-03'},
  'SVV-58-14':{lpp:248, avg:236, on:'2026-10-16'}, 'SVV-12-14':{lpp:214, avg:203, on:'2026-10-16'}, 'SVV-38-14':{lpp:186, avg:178, on:'2026-10-16'},
};

/* Feature adders for "With cost impact" features: illustrative demo prices, editable by Costing. */
export const FEATURES: { k: FeatureKey; label: string; xl: string }[] = [
  {k:'PM25', label:'PM 2.5 Filter', xl:'PM 2.5 Filter'},
  {k:'PM03', label:'PM 0.3 Filter', xl:'PM 0.3 Filter'},
  {k:'PM01', label:'PM 0.1 Filter', xl:'PM 0.1 Filter'},
  {k:'CHAR', label:'Active Charcoal Filter', xl:'Active charcoal Filter'},
  {k:'AVC', label:'Antiviral Coating', xl:'Antiviral coating'},
  {k:'BLR', label:'Remote with Backlit', xl:'Remote with backlit'},
  {k:'BCE', label:'Blue Paint Coating, Hairpin Side Eva', xl:'Blue Paint Coating on Hair pin Side Eva'},
  {k:'BCC', label:'Blue Paint Coating, Hairpin Side Cond', xl:'Blue Paint Coating on Hair pin Side Cond'},
  {k:'WIFI', label:'Wi-Fi', xl:'Wi-Fi'},
  {k:'VOICE', label:'Voice Control', xl:'Voice Control'},
  {k:'PLASMA', label:'Plasma', xl:'Plasma'}
];
export const FEATURE_PRICES: FeaturePrices = {PM25:95, PM03:140, PM01:190, CHAR:60, AVC:85, BLR:45, BCE:70, BCC:110, WIFI:365, VOICE:420, PLASMA:260};
export const featureKey = (k: FeatureKey) => 'fc' + k;
export const NO_COST_FEATURES: { k: string; label: string; xl: string }[] = [
  {k:'fnEnergy', label:'Energy Saving Logic', xl:'Energy Saving Logic'},
  {k:'fnWideV', label:'Wide Voltage Range', xl:'Wide Voltage Range'},
  {k:'fnAuto', label:'Auto Mode', xl:'Auto Mode'},
  {k:'fnSleep', label:'Sleep Logic', xl:'Sleep Logic'},
  {k:'fnParam', label:'Parameter Enquiry', xl:'Parameter Enquiry'},
  {k:'fnErr', label:'Error Codes', xl:'Error Codes'},
  {k:'fnClean', label:'Auto Clean Mode', xl:'Auto Clean Mode'},
  {k:'fnTurbo', label:'Turbo', xl:'Turbo Feature'},
  {k:'fnConv', label:'Convertible', xl:'Convertible Feature'}
];

export const OVERHEADS: Overheads = {assembly:{IDU:420, ODU:610}, freightPct:0.012, warrantyPct:0.02, marginPct:0.08,
  contingency:{label:'Container held at port', amount:100000, lotQty:2500, capPct:0.006}};

export const BRANDS: string[] = ['Amber CBU','Daikin','Voltas','LG','Hitachi','Panasonic','Whirlpool','Godrej'];
export const BRAND_TONE: Record<string, string> = {'Amber CBU':'#22564A', Daikin:'#2F7FC1', Voltas:'#4F5FB0', LG:'#8A57A8', Hitachi:'#465650', Panasonic:'#1E9C94', Whirlpool:'#C79A1E', Godrej:'#6E8A2A'};

export const K_TONS: Record<KRating, number> = {'9K':0.75, '12K':1, '18K':1.5, '22K':2, '24K':2};
export const tonLabel = (k: KRating) => (k === '9K' ? '0.75' : K_TONS[k].toFixed(1)) + 'T';
/** Ratings the seeded models (and their coil defaults) use. */
export type SeedK = '12K' | '18K' | '22K';

/* Default coil and pipe geometry by rating and chassis (demo). The 22K 5S INV sample overrides these with its sheet values. */
const EV_LEN: Record<string, number> = {i3:700, i2:780, i4:902};
const CD_LEN: Record<string, string> = {'A20':'760', 'A20-A':'800/800', 'A22+Ext':'860/860', 'A24':'880/880', 'A28':'950/950/950'};
const CD_ROWS: Record<string, string> = {'A20':'1.5R', 'A20-A':'2.0R', 'A22+Ext':'2.0R', 'A24':'2.0R', 'A28':'3.0R'};
export function coilFor(k: SeedK, star: number, idu: string, odu: string, over: Partial<CoilDefaults> = {}): CoilDefaults {
  const five = star >= 5;
  const evHp = ({'12K':14, '18K':16, '22K':18} as const)[k] + (five && k !== '22K' ? 2 : 0);
  const cdHp = ({'12K':30, '18K':40, '22K':46} as const)[k] + (five ? 4 : 0);
  return {
    evRows:'2R', evHp, evLen:EV_LEN[idu], evFpi:five ? 19 : 18, evWall:0.24,
    cdRows:CD_ROWS[odu], cdHp, cdLen:CD_LEN[odu], cdFpi:19, cdWall:0.24,
    liqDia:6.35, gasDia:({'12K':9.52, '18K':12.7, '22K':15.88} as const)[k],
    svc:({'12K':'3/8", 1/4"', '18K':'1/2", 1/4"', '22K':'5/8", 1/4"'} as const)[k],
    ...over,
  };
}

interface ModelSeed extends Omit<Model, 'tr' | 'coil' | 'features' | 'changes' | 'parts' | 'criteria' | 'k'> {
  k: SeedK;
  features?: FeatureKey[]; changes?: Model['changes']; parts?: NewPart[]; coil?: Partial<CoilDefaults>;
}
function mk(s: ModelSeed): Model {
  return { ...s, tr: K_TONS[s.k], criteria: criteriaOfModel(s), features: s.features ?? [], changes: s.changes ?? [], parts: s.parts ?? [], coil: coilFor(s.k, s.star, s.idu, s.odu, s.coil) };
}
/** Brand-specific new parts (the old exclusive-parts catalogue), priced from SAP LPP. */
function brandParts(code: string, items: ('FAS' | 'DSP' | 'RMT' | 'CTN' | 'NMP')[]): NewPart[] {
  const D = {FAS:['Front fascia & panel, brand design','Amber moulding'], DSP:['Display PCB with brand logo window','Megmeet'], RMT:['Remote control, brand moulded','Brand nominated'], CTN:['Printed cartons, IDU + ODU','Packaging vendor'], NMP:['Brand nameplate & badges','Label vendor']} as const;
  return items.map((k) => ({ id: code + '-' + k, pc: code + '-' + k, desc: D[k][0], make: D[k][1], qty: 1 }));
}
const NEW_PART_LPP: Record<string, number> = {FAS:240, DSP:185, RMT:140, CTN:310, NMP:22};
const panelCredit = (brand: string): Model['changes'] => [{ id:'CP-PANEL', label:'Front panel', from:'Amber generic panel', to:brand + ' design panel (generic panel removed)', cost:-210 }];

const S = (n: number): UnitType => (n ? 'Inverter Heat & Cool' : 'Inverter Cool only');
export const MODELS: Model[] = [
  /* Amber CBU rows 1–6 of the Schedule tab (base models). */
  mk({id:'M-CBU12K3S-A', brand:'Amber CBU', series:'SAC inverter', name:'Amber CBU 12K 3S inverter (A)', code:'CBU-12K-3S-A', k:'12K', star:3, iseer:4.0, type:S(0), capFL:3400, idu:'i3', odu:'A20', compressor:'KSN89D21UEZ31', base:null, scheduleRow:1}),
  mk({id:'M-CBU12K3S-B', brand:'Amber CBU', series:'SAC inverter', name:'Amber CBU 12K 3S inverter (B)', code:'CBU-12K-3S-B', k:'12K', star:3, iseer:4.05, type:S(0), capFL:3400, idu:'i3', odu:'A20', compressor:'KSN89D49UFZ31', base:null, scheduleRow:2}),
  mk({id:'M-CBU18K3S', brand:'Amber CBU', series:'SAC inverter', name:'Amber CBU 18K 3S inverter', code:'CBU-18K-3S', k:'18K', star:3, iseer:4.1, type:S(0), capFL:3400, idu:'i2', odu:'A20-A', compressor:'KSN108D31UFZ31', base:null, scheduleRow:3}),
  mk({id:'M-CBU18K5S-HC', brand:'Amber CBU', series:'SAC inverter', name:'Amber CBU 18K 5S inverter, heat & cool', code:'CBU-18K-5S-HC', k:'18K', star:5, iseer:5.2, type:S(1), capFL:5000, idu:'i4', odu:'A20-A', compressor:'KSN108D49UFZ31', base:null, scheduleRow:4}),
  mk({id:'M-CBU18K5S', brand:'Amber CBU', series:'SAC inverter', name:'Amber CBU 18K 5S inverter', code:'CBU-18K-5S', k:'18K', star:5, iseer:5.2, type:S(0), capFL:5100, idu:'i2', odu:'A24', compressor:'KSN108D49UFZ31', base:null, scheduleRow:5}),
  mk({id:'M-CBU22K3S', brand:'Amber CBU', series:'SAC inverter', name:'Amber CBU 22K 3S inverter', code:'CBU-22K-3S', k:'22K', star:3, iseer:4.0, type:S(0), capFL:6100, idu:'i2', odu:'A22+Ext', compressor:'KSN120D43UFZ31', base:null, scheduleRow:6}),
  /* The sample spec sheet itself ("SAC INV Specs" tab). Its base model is blank in the sheet. */
  mk({id:'M-22K5S', brand:'Amber CBU', series:'New tool sample', name:'Amber 22K 5S INV (sample sheet)', code:'22K 5S INV', k:'22K', star:5, iseer:5.95, type:S(0), capFL:5900, idu:'i4', odu:'A28', compressor:'KSN133D63UFZ3', base:null, features:['BLR','BCE','BCC'],
    coil:{evRows:'2R', evHp:18, evLen:902, evFpi:19, evWall:0.21, cdRows:'3.0R', cdHp:51, cdLen:'950/950/950', cdFpi:19, liqDia:12.7, gasDia:7.0, svc:'5/8" , 1/4"'}}),
  /* Customer brand models, re-mapped onto real chassis codes. */
  mk({id:'M-DK18', brand:'Daikin', series:'Inverter split', name:'Daikin 18K 5-star inverter split', code:'DK-FTKM18-5S', k:'18K', star:5, iseer:5.2, type:S(0), capFL:5100, idu:'i2', odu:'A24', compressor:'KSN108D49UFZ31', base:'M-CBU18K5S', features:['PM25'], changes:panelCredit('Daikin'), parts:brandParts('DK', ['FAS','DSP','RMT','CTN','NMP']), coil:{evHp:20}}),
  mk({id:'M-VL18', brand:'Voltas', series:'Inverter split', name:'Voltas 18K 3-star inverter split', code:'VL-183V-3S', k:'18K', star:3, iseer:4.1, type:S(0), capFL:5000, idu:'i2', odu:'A20-A', compressor:'KSN108D31UFZ31', base:'M-CBU18K3S', changes:panelCredit('Voltas'), parts:brandParts('VL', ['FAS','RMT','CTN','NMP'])}),
  mk({id:'M-VL12', brand:'Voltas', series:'Inverter split', name:'Voltas 12K 3-star inverter split', code:'VL-123V-3S', k:'12K', star:3, iseer:4.0, type:S(0), capFL:3500, idu:'i3', odu:'A20', compressor:'KSN89D21UEZ31', base:'M-CBU12K3S-A', changes:panelCredit('Voltas'), parts:brandParts('VL', ['FAS','RMT','CTN','NMP'])}),
  mk({id:'M-VL18-5S', brand:'Voltas', series:'Inverter split', name:'Voltas 18K 5-star inverter split', code:'VL-185V-5S', k:'18K', star:5, iseer:5.2, type:S(0), capFL:5100, idu:'i2', odu:'A24', compressor:'KSN108D49UFZ31', base:'M-CBU18K5S', features:['PM25'], changes:panelCredit('Voltas'), parts:brandParts('VL', ['FAS','DSP','RMT','CTN','NMP'])}),
  mk({id:'M-VL22', brand:'Voltas', series:'High-capacity', name:'Voltas 22K 3-star inverter split', code:'VL-223V-3S', k:'22K', star:3, iseer:4.0, type:S(0), capFL:6100, idu:'i2', odu:'A22+Ext', compressor:'KSN120D43UFZ31', base:'M-CBU22K3S', changes:panelCredit('Voltas'), parts:brandParts('VL', ['FAS','RMT','CTN','NMP'])}),
  mk({id:'M-VL18-HC', brand:'Voltas', series:'Heat & cool', name:'Voltas 18K 5-star heat & cool split', code:'VL-185H-5S', k:'18K', star:5, iseer:5.2, type:S(1), capFL:5000, idu:'i4', odu:'A20-A', compressor:'KSN108D49UFZ31', base:'M-CBU18K5S-HC', features:['WIFI'], changes:panelCredit('Voltas'), parts:brandParts('VL', ['FAS','DSP','RMT','CTN','NMP'])}),
  mk({id:'M-LG24', brand:'LG', series:'AI dual inverter', name:'LG 22K 5-star dual inverter split', code:'LG-24K-5S', k:'22K', star:5, iseer:5.0, type:S(0), capFL:6600, idu:'i4', odu:'A28', compressor:'KSN133D63UFZ3', base:'M-CBU22K3S', features:['WIFI','BCC'], changes:panelCredit('LG'), parts:brandParts('LG', ['FAS','DSP','RMT','CTN','NMP'])}),
  mk({id:'M-GD12', brand:'Godrej', series:'Inverter split', name:'Godrej 12K 3-star inverter split', code:'GD-12N-3S', k:'12K', star:3, iseer:4.0, type:S(0), capFL:3500, idu:'i3', odu:'A20', compressor:'KSN89D21UEZ31', base:'M-CBU12K3S-A', parts:brandParts('GD', ['FAS','RMT','CTN','NMP'])}),
  mk({id:'M-HT18', brand:'Hitachi', series:'Inverter split', name:'Hitachi 18K 4-star inverter split', code:'HT-18Z-4S', k:'18K', star:4, iseer:4.6, type:S(0), capFL:5100, idu:'i2', odu:'A24', compressor:'KSN108D49UFZ31', base:'M-CBU18K3S', features:['BCC'], changes:panelCredit('Hitachi'), parts:brandParts('HT', ['FAS','DSP','RMT','CTN','NMP'])}),
  mk({id:'M-PN18', brand:'Panasonic', series:'Smart inverter', name:'Panasonic 18K 3-star Wi-Fi inverter split', code:'PN-18W-3S', k:'18K', star:3, iseer:4.2, type:S(0), capFL:5000, idu:'i2', odu:'A20-A', compressor:'KSN108D31UFZ31', base:'M-CBU18K3S', features:['WIFI'], changes:panelCredit('Panasonic'), parts:brandParts('PN', ['FAS','DSP','RMT','CTN','NMP'])}),
  mk({id:'M-WP12', brand:'Whirlpool', series:'Inverter split', name:'Whirlpool 12K 5-star inverter split', code:'WP-12M-5S', k:'12K', star:5, iseer:5.1, type:S(0), capFL:3500, idu:'i3', odu:'A20', compressor:'KSN89D49UFZ31', base:'M-CBU12K3S-B', parts:brandParts('WP', ['FAS','RMT','CTN','NMP'])})
];
MODELS.forEach((m) => m.parts.forEach((p) => { const k = p.pc.split('-')[1]; SAP_LPP[p.pc] = { lpp: NEW_PART_LPP[k], avg: Math.round(NEW_PART_LPP[k] * 0.96), on: '2026-10-12' }; }));
Object.entries(ITEM_LPP).forEach(([pc, lpp]) => { SAP_LPP[pc] = { lpp, avg: Math.round(lpp * 0.97 * 100) / 100, on: '2026-10-20' }; });
export const BASE_MODELS = MODELS.filter((m) => m.brand === 'Amber CBU' && m.scheduleRow);
export const modelById = (id: string): Model | undefined => MODELS.find((m) => m.id === id);

/* The demo users are Amber's real role holders. Vivek Sharma holds two roles (Key Account Manager and Costing
   Manager): each is its own login so the permissions stay separate. */
export const PEOPLE: Record<string, Person> = {
  vivek_kam:{id:'vivek_kam', name:'Vivek Sharma', role:'kam', title:'Key Account Manager', tone:'#2F7FC1'},
  navdeep:{id:'navdeep', name:'Navdeep Kumar', role:'lead', title:'R&D Head', tone:'#8A57A8'},
  mahender:{id:'mahender', name:'Mahender Kumar', role:'lead', title:'R&D Head', tone:'#6E8A2A'},
  satbir:{id:'satbir', name:'Satbir Singh', role:'rnd', title:'R&D Engineer', tone:'#1E9C94'},
  vivek:{id:'vivek', name:'Vivek Sharma', role:'costmgr', title:'Costing Manager', tone:'#B5622D'},
  saurabh:{id:'saurabh', name:'Saurabh Gupta', role:'costing', title:'Costing Team', tone:'#22564A'},
  harpreet:{id:'harpreet', name:'Harpreet Singh', role:'costing', title:'Costing Team', tone:'#7A5C3E'},
  admin:{id:'admin', name:'IT Admin', role:'admin', title:'System administrator', tone:'#465650'}
};
const COSTING_MODULES: ModuleId[] = ['home','requests','spec','models','costing','commodities','simulation','bom','bomMaster','history','brands','library','activity','mdm','outbox'];
export const ROLES: Record<RoleId, Role> = {
  kam:{label:'Key Account Manager', can:'Logs customer requests, watches specs live, sees customer-facing sheets only', modules:['home','requests','spec','models','brands','library','activity','outbox']},
  lead:{label:'R&D Head', can:'Allocates each request to an engineer in the team, approves or returns specs', modules:['home','requests','spec','models','bomMaster','brands','library','activity','mdm','outbox']},
  rnd:{label:'R&D Engineer', can:'Adds the models to a request and fills their spec sheets; no access to costing', modules:['home','requests','spec','models','bomMaster','library','activity','mdm','outbox']},
  costmgr:{label:'Costing Manager', can:'Allocates approved specs to the costing team, sees every request, and costs the ones he keeps', modules:COSTING_MODULES},
  costing:{label:'Costing Team', can:'Costs the requests the Costing Manager allocates to them: commodities, simulation, quotes and sending', modules:COSTING_MODULES},
  admin:{label:'Admin', can:'Users, roles, permissions, master data and audit trail', modules:['home','requests','models','bomMaster','library','activity','mdm','outbox','admin']}
};
export const LOGIN_CARDS: string[] = ['vivek_kam','navdeep','mahender','satbir','vivek','saurabh','harpreet','admin'];
/** Two R&D teams. The KAM routes a request to a head; the head allocates each model to an engineer in the team.
 *  Satbir Singh is the engineer in both teams. */
export const TEAMS: Team[] = [
  {id:'T-SPLIT', name:'Split inverter', head:'navdeep', members:['satbir'], focus:'12K–18K split inverter, brand refreshes, export'},
  {id:'T-HICAP', name:'High-capacity', head:'mahender', members:['satbir'], focus:'22K and above, 5-star, coastal variants'},
];
export const teamOf = (personId: string | null | undefined): Team | undefined => TEAMS.find((t) => t.head === personId || t.members.includes(personId ?? ''));
export const HEADS = TEAMS.map((t) => t.head);
/** One mailbox per person: Vivek Sharma's two logins share his address. */
const MAILBOX: Record<string, string> = { vivek_kam: 'vivek.sharma', vivek: 'vivek.sharma' };
export const emailOf = (id: string) => (MAILBOX[id] ?? id) + '@ambergroupindia.example';
/** The Costing Manager(s): allocate approved specs to the costing team and see every request. */
export const COSTING_MANAGERS = ['vivek'];
/** Everyone in costing who can be allocated a request (the manager can keep one for himself). */
export const COSTING_TEAM = ['vivek', 'saurabh', 'harpreet'];

/* ----- Spec template: Amber's "SAC INV Specs" layout, in sheet order ----- */
const yn = ['Yes','No'], yno = ['Yes','No','Optional'];
export const SPEC_TEMPLATE: SpecSectionDef[] = [
  {id:'header', title:'Model', kind:'fields', rows:[
    {k:'year', label:'Model Year', kind:'text', xl:{b:'Model Year'}, hint:'2026-27'},
    {k:'cat', label:'Model Category', kind:'choice', options:['SAC','WAC'], xl:{b:'Model Category'}},
    {k:'model', label:'Model', kind:'text', required:true, xl:{b:'MODEL'}, hint:'22K 5S INV'},
    {k:'ton', label:'Tonnage', kind:'choice', options:['0.75T','1.0T','1.5T','2.0T'], required:true, xl:{b:'MODEL Tonnage'}},
    {k:'star', label:'Star Rating', kind:'choice', options:['3S','4S','5S'], required:true, xl:{b:'Star Rating'}},
    {k:'type', label:'Type', kind:'choice', options:['Inverter Cool only','Inverter Heat & Cool'], required:true, xl:{}},
    {k:'capFL', label:'Cooling Capacity Full Load', unit:'W', kind:'num', required:true, xl:{b:'Cooling Capacity Full load (W)'}},
    {k:'capHL', label:'Cooling Capacity Half Load', unit:'W', kind:'computed', xl:{b:'Cooling Capacity Half load(W)'}},
    {k:'capMax', label:'Max Capacity', unit:'W', kind:'num', xl:{b:'Max Capacity (W)'}},
    {k:'capMin', label:'Min Capacity', unit:'W', kind:'num', xl:{b:'Min Capacity (W)'}},
    {k:'iduCh', label:'Chassis IDU', kind:'choice', options:IDU_CODES, required:true, xl:{b:'CHASSIS IDU'}},
    {k:'oduCh', label:'Chassis ODU', kind:'choice', options:ODU_CODES, required:true, xl:{b:'CHASSIS ODU'}}]},
  {id:'pictures', title:'Pictures', kind:'pictures', rows:[]},
  {id:'perf', title:'Performance', kind:'fields', rows:[
    {k:'pFL', label:'Cooling Capacity FL', unit:'W', kind:'num', xl:{b:'Performance', d:'Cooling Capacity FL (W)'}},
    {k:'pHL', label:'Cooling Capacity HL', unit:'W', kind:'num', xl:{b:'Performance', d:'Cooling Capacity HL (W)'}},
    {k:'iseer', label:'ISEER', kind:'num', required:true, xl:{b:'Performance', d:'ISEER'}},
    {k:'power', label:'Power', unit:'W', kind:'text', xl:{b:'Performance', d:'Power'}},
    {k:'pStar', label:'Star', kind:'num', xl:{b:'Performance', d:'Star'}}]},
  {id:'elec', title:'Electrical Data', kind:'fields', rows:[
    {k:'volt', label:'Voltage', unit:'V', kind:'text', xl:{b:'Electrical Data', d:'Voltage (V)'}},
    {k:'vrange', label:'Input Range', kind:'text', xl:{b:'Electrical Data', d:'Input Range'}}]},
  {id:'ctl', title:'Controller', kind:'fields', rows:[
    {k:'ctlIduPc', label:'IDU Part Code', kind:'part', slot:'ctlIdu', xl:{b:'Controller', d:'IDU - Part Code'}},
    {k:'ctlIduDesc', label:'IDU Part Description', kind:'text', fills:{slot:'ctlIdu', from:'desc'}, xl:{b:'Controller', d:'IDU - Part Description'}},
    {k:'ctlIduMake', label:'IDU Make', kind:'text', fills:{slot:'ctlIdu', from:'make'}, xl:{b:'Controller', d:'IDU - Make'}},
    {k:'ctlOduPc', label:'ODU Part Code', kind:'part', slot:'ctlOdu', xl:{b:'Controller', d:'ODU - Part Code'}},
    {k:'ctlOduDesc', label:'ODU Part Description', kind:'text', fills:{slot:'ctlOdu', from:'desc'}, xl:{b:'Controller', d:'ODU - Part Description'}},
    {k:'ctlOduMake', label:'ODU Make', kind:'text', fills:{slot:'ctlOdu', from:'make'}, xl:{b:'Controller', d:'ODU - Make'}}]},
  {id:'cp', title:'Compressor', kind:'fields', rows:[
    {k:'cpMake', label:'Make', kind:'text', required:true, fills:{slot:'cp', from:'make'}, xl:{b:'Compressor', d:'Make'}},
    {k:'cpType', label:'Type', kind:'choice', options:['Rotary','Twin rotary','Scroll'], xl:{b:'Compressor', d:'Type'}},
    {k:'cpPc', label:'Part Code', kind:'part', slot:'cp', xl:{b:'Compressor', d:'Part Code'}},
    {k:'cpModel', label:'Model', kind:'text', required:true, fills:{slot:'cp', from:'model'}, xl:{b:'Compressor', d:'Model'}}]},
  {id:'ifm', title:'Indoor Fan Motor', kind:'fields', rows:[
    {k:'ifmMake', label:'Make', kind:'text', fills:{slot:'ifm', from:'make'}, xl:{b:'Indoor Fan Motor', d:'Make'}},
    {k:'ifmModel', label:'Model', kind:'text', fills:{slot:'ifm', from:'model'}, xl:{b:'Indoor Fan Motor', d:'Model'}},
    {k:'ifmPc', label:'Part Code', kind:'part', slot:'ifm', xl:{b:'Indoor Fan Motor', d:'Part Code'}},
    {k:'ifmRpm', label:'Speed', unit:'RPM', kind:'text', xl:{b:'Indoor Fan Motor', d:'Speed (RPM)'}}]},
  {id:'evap', title:'Evaporator', kind:'fields', rows:[
    {k:'evRows', label:'Rows', kind:'text', required:true, xl:{b:'Evaporator', d:'Row'}, hint:'2R'},
    {k:'evOd', label:'Copper tube OD', unit:'mm', kind:'num', required:true, xl:{b:'Evaporator', d:'Copper'}},
    {k:'evWall', label:'Wall thickness', unit:'mm', kind:'num', required:true, xl:{b:'Evaporator', d:'Copper'}},
    {k:'evHp', label:'Hairpins', unit:'HP', kind:'num', required:true, xl:{b:'Evaporator', d:'Hair Pins'}},
    {k:'evLen', label:'Length', unit:'mm', kind:'num', required:true, xl:{b:'Evaporator', d:'Length'}},
    {k:'evPitch', label:'Pitch', kind:'num', xl:{b:'Evaporator', d:'Pitch'}},
    {k:'evFpi', label:'FPI', kind:'num', required:true, xl:{b:'Evaporator', d:'FPI'}},
    {k:'evFin', label:'Aluminium fin specs', kind:'text', xl:{b:'Evaporator', d:'Aluminium fin specs'}}]},
  {id:'air', title:'Indoor Air Flow & Noise', kind:'fields', rows:[
    {k:'air', label:'Indoor Air Flow, Turbo', unit:'CMH', kind:'num', xl:{b:'Indoor Air Flow', d:'Turbo (CMH)'}},
    {k:'noise', label:'Indoor Noise', unit:'dBA', kind:'text', xl:{b:'Indoor Noise', d:'dBA'}}]},
  {id:'iduDim', title:'IDU Dimension', kind:'fields', rows:[
    {k:'iduNet', label:'Net Dim (W × H × D)', unit:'mm', kind:'text', xl:{b:'IDU Dimension', d:'Net Dim(W * H * D)'}},
    {k:'iduPack', label:'Packing Dim (W × H × D)', unit:'mm', kind:'text', xl:{b:'IDU Dimension', d:'Packing Dim(W * H * D)'}}]},
  {id:'eev', title:'EEV / Capillary', kind:'fields', rows:[
    {k:'eev', label:'Capillary / EEV', kind:'choice', options:['EEV','Capillary'], required:true, xl:{b:'EEV/Capillary', d:'Capillary/EEV'}},
    {k:'eevPc', label:'EEV Part Code', kind:'part', slot:'eev', showIf:'eev', xl:{}}]},
  {id:'ofm', title:'Outdoor Fan Motor', kind:'fields', rows:[
    {k:'ofmMake', label:'Make', kind:'text', fills:{slot:'ofm', from:'make'}, xl:{b:'Outdoor Fan Motor', d:'Make'}},
    {k:'ofmW', label:'Wattage', unit:'W', kind:'text', xl:{b:'Outdoor Fan Motor', d:'Wattage'}},
    {k:'ofmModel', label:'Model Code', kind:'text', fills:{slot:'ofm', from:'model'}, xl:{b:'Outdoor Fan Motor', d:'Model Code'}},
    {k:'ofmPc', label:'Part Code', kind:'part', slot:'ofm', xl:{b:'Outdoor Fan Motor', d:'Part Code'}},
    {k:'ofmCap', label:'Capacitor', unit:'mfd', kind:'text', xl:{b:'Outdoor Fan Motor', d:'Capacitor (mfd)'}},
    {k:'ofmRpm', label:'Speed', unit:'RPM', kind:'text', xl:{b:'Outdoor Fan Motor', d:'Speed (RPM)'}}]},
  {id:'cond', title:'Condenser', kind:'fields', rows:[
    {k:'cdRows', label:'Rows', kind:'text', required:true, xl:{b:'Condenser', d:'Row'}, hint:'3.0R'},
    {k:'cdOd', label:'Copper tube OD', unit:'mm', kind:'num', required:true, xl:{b:'Condenser', d:'Copper'}},
    {k:'cdWall', label:'Wall thickness', unit:'mm', kind:'num', required:true, xl:{b:'Condenser', d:'Copper'}},
    {k:'cdHp', label:'Hairpins', unit:'HP', kind:'num', required:true, xl:{b:'Condenser', d:'Hair Pins'}},
    {k:'cdLen', label:'Length per row', unit:'mm', kind:'text', required:true, xl:{b:'Condenser', d:'Length'}, hint:'950/950/950'},
    {k:'cdPitch', label:'Pitch', kind:'num', xl:{b:'Condenser', d:'Pitch'}},
    {k:'cdFpi', label:'FPI', kind:'num', required:true, xl:{b:'Condenser', d:'FPI'}},
    {k:'cdFin', label:'Aluminium fin specs', kind:'text', xl:{b:'Condenser', d:'Aluminium fin specs'}}]},
  {id:'oduDim', title:'ODU Dimension', kind:'fields', rows:[
    {k:'oduNet', label:'Net Dim (W × H × D)', unit:'mm', kind:'text', xl:{b:'ODU Dimension', d:'Net Dim(W * H * D)'}},
    {k:'oduPack', label:'Packing Dim (W × H × D)', unit:'mm', kind:'text', xl:{b:'ODU Dimension', d:'Packing Dim(W * H * D)'}}]},
  {id:'ref', title:'Refrigerant', kind:'fields', rows:[
    {k:'rfCharge', label:'Refrigerant R32 charge', unit:'g', kind:'text', required:true, xl:{b:'Refrigerant R32 (Gms)', d:'REFRIGERANT (R-32)'}}]},
  {id:'pipes', title:'Connecting Pipes', kind:'fields', rows:[
    {k:'liqDia', label:'Liquid line, Dia', unit:'mm', kind:'num', required:true, xl:{b:'Connecting (Liquid line Pipe)', d:'Dia'}},
    {k:'liqThk', label:'Liquid line, Thickness', unit:'mm', kind:'num', required:true, xl:{b:'Connecting (Liquid line Pipe)', d:'Thickness'}},
    {k:'liqLen', label:'Liquid line, Length', unit:'mm', kind:'num', required:true, xl:{b:'Connecting (Liquid line Pipe)', d:'Length'}},
    {k:'gasDia', label:'Gas line, Dia', unit:'mm', kind:'num', required:true, xl:{b:'Connecting (Gas line Pipe)', d:'Dia'}},
    {k:'gasThk', label:'Gas line, Thickness', unit:'mm', kind:'num', required:true, xl:{b:'Connecting (Gas line Pipe)', d:'Thickness'}},
    {k:'gasLen', label:'Gas line, Length', unit:'mm', kind:'num', required:true, xl:{b:'Connecting (Gas line Pipe)', d:'Length'}},
    {k:'subcool', label:'Subcool', kind:'text', xl:{b:'Subcool'}}]},
  {id:'rv', title:'Reverse Valve', kind:'fields', rows:[
    {k:'rv', label:'Reverse Valve', kind:'text', showIf:'heatcool', xl:{b:'Reverse Valve'}},
    {k:'rvPc', label:'Reverse Valve Part Code', kind:'part', slot:'rv', showIf:'heatcool', xl:{b:'Reverse Valve', d:'Part Code'}}]},
  {id:'svc', title:'Service Valve', kind:'fields', rows:[
    {k:'svc', label:'Service Valve sizes', kind:'text', xl:{}, hint:'5/8", 1/4"'},
    {k:'svcPc', label:'Service Valve Part Code', kind:'part', slot:'svc', xl:{}}]},
  {id:'fNo', title:'Additional Feature ~ With No Cost Impact', kind:'fields', rows:
    NO_COST_FEATURES.map((f) => ({k:f.k, label:f.label, kind:'yno' as const, options:yno, xl:{b:f.xl}}))},
  {id:'fCost', title:'Additional Feature ~ With Cost Impact', kind:'fields', rows:
    FEATURES.map((f) => ({k:featureKey(f.k), label:f.label, kind:'yn' as const, options:yn, xl:{b:f.xl}}))},
  {id:'internal', title:'Costing Specifications ~ Only for Internal Working', kind:'fields', internal:true, rows:[
    {k:'iModel', label:'Model', kind:'text', xl:{b:'Model'}},
    {k:'iIdu', label:'Chassis IDU', kind:'text', xl:{b:'Chassis IDU'}},
    {k:'iOdu', label:'Chassis ODU', kind:'text', xl:{b:'Chassis ODU'}},
    {k:'iEva', label:'Evaporator', kind:'text', xl:{b:'Evaporator'}},
    {k:'iCond', label:'Condenser', kind:'text', xl:{b:'Condenser'}},
    {k:'iComp', label:'Compressor', kind:'text', xl:{b:'Compressor'}},
    {k:'iIfm', label:'IDU Motor', kind:'text', xl:{b:'IDU Motor'}},
    {k:'iOfm', label:'ODU Motor', kind:'text', xl:{b:'ODU Motor'}},
    {k:'iEev', label:'Capillary / EEV', kind:'text', xl:{b:'Capillary/ EEV'}},
    {k:'iCtl', label:'Controller', kind:'text', xl:{b:'Controller'}},
    {k:'iSvc', label:'Service Valve', kind:'text', xl:{b:'Service Valve'}},
    {k:'iRf', label:'Refrigerant', kind:'text', xl:{b:'Refrigerant'}},
    {k:'iFan', label:'Fan', kind:'text', xl:{b:'Fan'}, hint:'Details (No of Blades, Part Code)'}]},
  {id:'base', title:'Base Model, Change Points & New Parts', kind:'base', customerHidden:true, rows:[
    {k:'baseModel', label:'Reference model (optional)', kind:'choice', options:[], xl:{b:'Base Model (For Reference)'}}]}
];
/** Models a new spec can reference: every seeded model with a BOM (any brand). Optional since the 27 Nov review. */
export const REF_MODELS = MODELS;
export const refModelById = (id: string | null | undefined) => (id ? REF_MODELS.find((m) => m.id === id) : undefined);
SPEC_TEMPLATE.find((s) => s.id === 'base')!.rows[0].options = REF_MODELS.map((m) => m.id);

/** The sample sheet's 22K 5S INV, value for value. Blank part codes, TBD and TBC kept as they are. */
export const SAMPLE_22K_SPEC: Spec = {
  year:'2026-27', cat:'SAC', model:'22K 5S INV', ton:'2.0T', star:'5S', type:'Inverter Cool only', capFL:'5900', capHL:'2950', capMax:'', capMin:'', iduCh:'i4', oduCh:'A28',
  pFL:'5900', pHL:'2950', iseer:'5.95', power:'TBD', pStar:'5', volt:'230V', vrange:'145V-285V',
  ctlIduPc:'', ctlIduDesc:'470 MFD Dual Drive', ctlIduMake:'Megmeet', ctlOduPc:'', ctlOduDesc:'', ctlOduMake:'Megmeet ON Board reactor 680mfd',
  cpMake:'GMCC', cpType:'Rotary', cpPc:'', cpModel:'KSN133D63UFZ3',
  ifmMake:'WELLING CU', ifmModel:'ZKFP-57-8-6 Copper', ifmPc:'', ifmRpm:'1250/1150/1050/950',
  evRows:'2R', evOd:'7', evWall:'0.21', evHp:'18', evLen:'902', evPitch:'21', evFpi:'19', evFin:'',
  air:'1350', noise:'TBC', iduNet:'1100x330x250 (i4)', iduPack:'1198x408x330', eev:'EEV', eevPc:'',
  ofmMake:'WELLING', ofmW:'165 W', ofmModel:'ZKSP-165-8-1', ofmPc:'', ofmCap:'NA', ofmRpm:'950RPM',
  cdRows:'3.0R', cdOd:'7', cdWall:'', cdHp:'51', cdLen:'950/950/950', cdPitch:'21', cdFpi:'19', cdFin:'',
  oduNet:'910x752x330 (A28)', oduPack:'1073x805x448', rfCharge:'R32 - TBD gm',
  liqDia:'12.7', liqThk:'0.6', liqLen:'3000', gasDia:'7.0', gasThk:'0.6', gasLen:'3000', subcool:'NA', rv:'NA', rvPc:'', svc:'5/8" , 1/4"', svcPc:'',
  fnEnergy:'Yes', fnWideV:'Yes', fnAuto:'Yes', fnSleep:'Yes', fnParam:'Yes', fnErr:'Yes', fnClean:'Yes', fnTurbo:'Yes', fnConv:'Optional',
  fcPM25:'No', fcPM03:'No', fcPM01:'No', fcCHAR:'No', fcAVC:'No', fcBLR:'Yes', fcBCE:'Yes', fcBCC:'Yes', fcWIFI:'No', fcVOICE:'No', fcPLASMA:'No',
  iModel:'22K 5-STAR SAC INV', iIdu:'i4', iOdu:'A28', iEva:'2R , 7mm, 18HP, 19FPI, 0.24IGT, 902mm', iCond:'3.0R ,7mm, 51HP, 19FPI, 0.24IGT, 950mm',
  iComp:'KSN133D63UFZ3', iIfm:'WELLING CU', iOfm:'Welling-  BLDC ZKSP-165-8-1', iEev:'EEV', iCtl:'Megmeet ON Board reactor 680mfd', iSvc:'5/8" , 1/4"', iRf:'R32- TBD', iFan:'Details (No of Blades, Part Code)',
  baseModel:'',
};
export const SAMPLE_22K_TBD: Record<string, TbdMeta> = { power: { owner: 'satbir', due: '2026-11-20' } };

type SeedRow = Omit<SeedRequest, 'id' | 'group' | 'n'> & { id: string };
/** One row per model on a request; rows sharing an id are models of the same customer request. */
const SEED_ROWS: SeedRow[] = [
  {id:'REQ-2611-014', model:'M-DK18', received:'2026-10-02', due:'2026-10-20', status:'SENT', priority:'High', lead:'navdeep', assignee:'satbir', coster:'vivek', via:'Email from Daikin sourcing', note:'Annual refresh, 5-star variant with PM2.5 filter.'},
  {id:'REQ-2611-017', model:'M-VL18', received:'2026-10-21', due:'2026-11-14', status:'COSTING', priority:'High', lead:'mahender', assignee:'satbir', coster:'vivek', via:'Email from Voltas sourcing', note:'Customer target ₹21,500 per set. Wants Q4 pricing.'},
  {id:'REQ-2611-019', model:'M-GD12', received:'2026-10-28', due:'2026-11-18', status:'RND', priority:'Medium', lead:'navdeep', assignee:'satbir', via:'Call from Godrej category team', note:'12K entry model, cost-down vs last year.'},
  {id:'REQ-2611-021', model:'M-LG24', received:'2026-10-30', due:'2026-11-20', status:'SUBMITTED', priority:'High', lead:'mahender', assignee:'satbir', via:'Email from LG procurement', note:'Wi-Fi + blue fin. Coastal market variant.'},
  {id:'REQ-2611-022', model:'M-HT18', received:'2026-11-06', due:'2026-11-27', status:'NEW', priority:'Medium', lead:'navdeep', assignee:null, via:'Email from Hitachi sourcing', note:'4-star with blue fin for South markets.'},
  {id:'REQ-2611-023', model:'M-PN18', received:'2026-11-09', due:'2026-11-30', status:'NEW', priority:'Low', lead:'mahender', assignee:null, via:'Email from Panasonic', note:'Smart variant, Wi-Fi module from customer-nominated vendor.'},
  {id:'REQ-2611-024', model:'M-22K5S', received:'2026-11-04', due:'2026-11-25', status:'SUBMITTED', priority:'High', lead:'navdeep', assignee:'satbir', via:'Amber sample spec sheet (xlsx)', note:'New 22K 5-star SAC on i4 + A28, from the new-tool sample sheet.'},
  {id:'REQ-2610-008', model:'M-WP12', received:'2026-10-08', due:'2026-11-12', status:'APPROVED', priority:'Medium', lead:'navdeep', assignee:'satbir', via:'Email from Whirlpool', note:'12K 5-star, spec approved, ready for costing.'},
  /* A three-model Voltas request: each model moves on its own. */
  {id:'REQ-2611-025', model:'M-VL12', received:'2026-11-07', due:'2026-11-28', status:'APPROVED', priority:'High', lead:'mahender', assignee:'satbir', coster:'saurabh', via:'Email from Voltas sourcing', note:'Q4 range refresh: 12K 3S, 18K 5S and 22K 3S on one enquiry.'},
  {id:'REQ-2611-025', model:'M-VL18-5S', received:'2026-11-07', due:'2026-11-28', status:'SUBMITTED', priority:'High', lead:'mahender', assignee:'satbir', via:'Email from Voltas sourcing', note:'Q4 range refresh: 12K 3S, 18K 5S and 22K 3S on one enquiry.'},
  {id:'REQ-2611-025', model:'M-VL22', received:'2026-11-07', due:'2026-11-28', status:'RND', priority:'High', lead:'mahender', assignee:'satbir', via:'Email from Voltas sourcing', note:'Q4 range refresh: 12K 3S, 18K 5S and 22K 3S on one enquiry.'},
];
export const rmId = (group: string, n: number) => group + '-M' + n;
export const SEED_REQUESTS: SeedRequest[] = SEED_ROWS.map((r, i) => {
  const n = SEED_ROWS.slice(0, i + 1).filter((q) => q.id === r.id).length;
  return { ...r, id: rmId(r.id, n), group: r.id, n };
});
export const STATUS: Record<Status, { label: string; step: number }> = {
  NEW:{label:'New, unallocated', step:0}, AWAITING:{label:'Awaiting models', step:1}, ALLOCATED:{label:'Allocated to R&D', step:1}, RND:{label:'R&D filling spec', step:1}, RETURNED:{label:'Returned to R&D', step:1}, REOPENED:{label:'Reopened for customer changes', step:1},
  SUBMITTED:{label:'Awaiting head approval', step:2}, APPROVED:{label:'Spec approved', step:3}, COSTING:{label:'Costing in progress', step:4}, COSTED:{label:'Costed, ready to send', step:5}, SENT:{label:'Sent to customer', step:6}
};
export const FLOW = ['Request logged','Allocated to R&D','Spec submitted','Spec approved','Costing','Costed','Sent to customer'];

/* historical commodity snapshots for versions (2025 from AICM YoY average 9,941) */
export const SNAPS: Record<string, RateSnapshot> = {
  'Q1-2025':{CU:9350,AL:2620,FX:86.9,ST:52400,PL:1210,CP:68,RF:575},
  'Q2-2025':{CU:9620,AL:2480,FX:85.6,ST:51200,PL:1180,CP:68,RF:570},
  'Q3-2025':{CU:9880,AL:2590,FX:87.4,ST:50300,PL:1240,CP:69,RF:565},
  'Q4-2025':{CU:10900,AL:2790,FX:88.9,ST:49600,PL:1300,CP:69,RF:560},
  'Q1-2026':{CU:12840.25,AL:3080,FX:91.2,ST:47200,PL:1480,CP:70,RF:540},
  'Q2-2026':{CU:13331.63,AL:3412,FX:94.1,ST:48150,PL:1525,CP:71,RF:510},
  'Q3-2026':{CU:14101.73,AL:3241,FX:95.82,ST:46380,PL:1514,CP:72,RF:525}
};
export const SEED_VERSIONS: SeedVersion[] = [
  {model:'M-DK18', req:'REQ-2603-004', v:1, quarter:'Q2 2026', basis:'Q1-2026', on:'2026-04-06', by:'vivek', source:'Manual', status:'SENT', note:'First quote for 5-star refresh.'},
  {model:'M-DK18', req:'REQ-2606-011', v:2, quarter:'Q3 2026', basis:'Q2-2026', on:'2026-07-04', by:'saurabh', source:'AICM', status:'SENT', note:'Re-priced for copper move.'},
  {model:'M-DK18', req:'REQ-2611-014-M1', v:3, quarter:'Q4 2026', basis:'Q3-2026', on:'2026-10-16', by:'vivek', source:'AICM', status:'SENT', note:'PM2.5 filter added, panel credit applied.'},
  {model:'M-VL18', req:'REQ-2502-019', v:1, quarter:'Q2 2025', basis:'Q1-2025', on:'2025-04-11', by:'vivek', source:'Manual', status:'SENT', note:'Excel era quote, migrated.'},
  {model:'M-VL18', req:'REQ-2509-007', v:2, quarter:'Q4 2025', basis:'Q3-2025', on:'2025-10-09', by:'saurabh', source:'Manual', status:'SENT', note:''},
  {model:'M-VL18', req:'REQ-2603-012', v:3, quarter:'Q2 2026', basis:'Q1-2026', on:'2026-04-14', by:'harpreet', source:'AICM', status:'SENT', note:''},
  {model:'M-LG24', req:'REQ-2506-003', v:1, quarter:'Q3 2025', basis:'Q2-2025', on:'2025-07-02', by:'vivek', source:'Manual', status:'SENT', note:''},
  {model:'M-LG24', req:'REQ-2512-010', v:2, quarter:'Q1 2026', basis:'Q4-2025', on:'2026-01-08', by:'harpreet', source:'Manual', status:'SENT', note:''},
  {model:'M-GD12', req:'REQ-2509-022', v:1, quarter:'Q4 2025', basis:'Q3-2025', on:'2025-10-18', by:'saurabh', source:'Manual', status:'SENT', note:''},
  {model:'M-WP12', req:'REQ-2601-005', v:1, quarter:'Q1 2026', basis:'Q4-2025', on:'2026-01-12', by:'saurabh', source:'Manual', status:'SENT', note:''},
  {model:'M-HT18', req:'REQ-2604-016', v:1, quarter:'Q2 2026', basis:'Q1-2026', on:'2026-04-20', by:'vivek', source:'AICM', status:'SENT', note:''}
];

/* ----- Development timeline (Schedule tab, columns L–S) ----- */
export const MILESTONES = ['Proto Assy', 'Proto Closing', 'DV Assy', 'Software Validation (electronics & DQA)', 'DV Event Closure', 'Sample Submission', 'PP (5 samples)', 'MP'];
/** Days after the previous milestone. The first four gaps (+10, +7, +20, +10) come from the sheet; the last three are assumptions. */
export const MILESTONE_GAPS = [0, 10, 7, 20, 10, 7, 15, 30];
/** Dates from the Schedule tab (blank cells left out). */
export const SCHEDULE_DATES: Record<string, string[]> = {
  'M-CBU12K3S-A':['2025-06-20','2025-06-30','2025-07-07','2025-07-27','2025-08-06','2025-08-18'],
  'M-CBU12K3S-B':['2025-06-30','2025-07-10','2025-07-17','2025-08-06','2025-08-16'],
  'M-CBU18K3S':['2025-07-10','2025-07-20','2025-07-27','2025-08-16','2025-08-21','2025-08-25'],
  'M-CBU18K5S-HC':['2025-05-20','2025-06-09','2025-06-19','2025-07-04','2025-09-07','2025-09-10'],
  'M-CBU18K5S':['2025-04-25','2025-06-19','2025-06-29','2025-07-14','2025-09-27','2025-10-05'],
  'M-CBU22K3S':['2025-07-15','2025-07-25','2025-08-04','2025-08-24','2025-10-01','2025-10-05']
};

/* ----- UI catalogue constants ----- */
export const MODULES: { id: ModuleId; label: string }[] = [
  { id: 'home', label: 'Command centre' }, { id: 'requests', label: 'Requests' }, { id: 'spec', label: 'Spec sheets' }, { id: 'models', label: 'Model master' },
  { id: 'costing', label: 'Costing' }, { id: 'commodities', label: 'Commodities' }, { id: 'simulation', label: 'Simulation' }, { id: 'bom', label: 'SAP BOM' }, { id: 'bomMaster', label: 'BOM Master' },
  { id: 'history', label: 'Quote history' }, { id: 'brands', label: 'Brands' }, { id: 'library', label: 'Library' }, { id: 'activity', label: 'Activity' }, { id: 'mdm', label: 'Master data' }, { id: 'outbox', label: 'Outbox' }, { id: 'admin', label: 'Admin' },
];
export const ZONE_NAME: Record<string, string> = { coil: 'Heat exchanger coil', fan: 'Fan & motor', body: 'Body mouldings', louver: 'Louvers & swing', plate: 'Mounting plate', pcb: 'Electronics', cabinet: 'Cabinet', base: 'Base & mounts', comp: 'Compressor', pipe: 'Piping & refrigerant' };
export const SIM_KEYS: [CommodityCode, string][] = [['CU', 'Copper'], ['AL', 'Aluminium'], ['FX', 'INR per USD'], ['ST', 'Steel'], ['PL', 'Resin'], ['CP', 'Compressor (PR rate)'], ['RF', 'Refrigerant']];
export const ENGINEERS = ['satbir'];
/** Rates the demo "Rates_Q4_FY27.xlsx" sheet contains. */
export const UPLOAD_SHEET: RateSnapshot = { CU: 15000, AL: 3300, FX: 95.5, ST: 47500, PL: 1560, CP: 73, RF: 530 };
export const UPLOAD_FILE = 'Rates_Q4_FY27.xlsx';
export const matColor = (m: string): string => (COLORS as Record<string, string>)[m] || '#9AA8A1';

/* Annual forecast volume (sets) per brand model, for the PR spike where-used totals. Demo numbers. */
export const FORECAST_VOLUME: Record<string, number> = {
  'M-DK18': 42000, 'M-VL18': 60000, 'M-VL12': 38000, 'M-VL18-5S': 24000, 'M-VL22': 18000, 'M-VL18-HC': 9000,
  'M-LG24': 21000, 'M-GD12': 30000, 'M-HT18': 16000, 'M-PN18': 14000, 'M-WP12': 26000,
};
export const volumeOf = (modelId: string) => FORECAST_VOLUME[modelId] ?? 10000;
