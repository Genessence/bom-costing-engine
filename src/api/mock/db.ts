/* In-memory mock database, persisted per browser. */
import { quoteTemplate } from '../../domain/mail';
import { modelInput, quote, specFor, specLabel } from '../../domain/engine';
import {
  COMMODITIES, COSTING_TEAM, FEATURE_PRICES, MODELS, PEOPLE, SAMPLE_22K_TBD, SAP_LPP, SEED_REQUESTS, SEED_VERSIONS, SNAPS, STATUS, featureKey,
} from '../../domain/seed';
import { addDays, planFrom, scheduleTimeline } from '../../domain/timeline';
import type {
  AuditEvent, Criteria, CriticalComponent, CustomerRequest, FeaturePrices, FileMeta, MailRecord, MdmList, Milestone, Model, Notification, OutboxMail,
  PriceAdjustment, QuoteInput, RateSnapshot, Request, Scenario, Version,
} from '../../domain/types';
import { seedMdm } from '../../domain/criteria';
import { snapshot } from '../../domain/revisions';
import { cpKey, quarterOf, type CpPrice } from '../../domain/cpLibrary';
import type { PrLine } from '../../domain/pr';
import { emailOf } from '../../domain/seed';
import { applyBomEdit, emptyBomMaster, mergeSapFetch, type BomMasterState } from '../../domain/bomMaster';
import { sapBomRows } from '../../domain/bomMaster/sapSource';

/** v8: Amber's real users, the Costing Manager role and costing allocation, the BOM Master. */
export const STORE_KEY = 'bom-costing-poc-v8';

export interface DB {
  manual: RateSnapshot;
  manualFile: string | null;
  requests: Request[];
  versions: Version[];
  scenarios: Scenario[];
  audit: AuditEvent[];
  mails: MailRecord[];
  lastSync: string;
  featurePrices: FeaturePrices;
  timelines: Record<string, Milestone[]>;
  notifications: Notification[];
  outbox: OutboxMail[];
  /** userId → rmId → latest revision number the user opened. */
  seen: Record<string, Record<string, number>>;
  /** Change point price library (Costing only). */
  cpLibrary: CpPrice[];
  /** Purchase Requisition lines (Costing only): compressors priced from these, spikes read from these. */
  prLines: PrLine[];
  /** Customer requests as the KAM logged them. Their models are the request-models in `requests` (same `group`). */
  groups: CustomerRequest[];
  /** Uploaded files (customer spec sheets, customer mails) as data URLs. */
  files: Record<string, { meta: FileMeta; dataUrl: string }>;
  /** Models R&D added on requests (no SAP BOM of their own). */
  customModels: Model[];
  /** Criteria tags edited on seeded models (model id → criteria). */
  modelCriteria: Record<string, Criteria>;
  /** Criteria master data. */
  mdm: MdmList[];
  /** Critical components (Master data); price adjustments target these. */
  critical: CriticalComponent[];
  /** Critical-component price adjustments, newest first, cancelled ones kept (Costing only). */
  adjustments: PriceAdjustment[];
  /** BOM Master: the BOM items fetched from SAP, with Costing's corrections. */
  bomMaster: BomMasterState;
}

export function seedCritical(): CriticalComponent[] {
  return [
    { id: 'CC-CTL', label: 'Controller', slots: ['ctlIdu', 'ctlOdu'], active: true },
    { id: 'CC-IFM', label: 'Indoor motor', slots: ['ifm'], active: true },
    { id: 'CC-OFM', label: 'Outdoor motor', slots: ['ofm'], active: true },
    { id: 'CC-CP', label: 'Compressor', slots: ['cp'], active: true },
  ];
}

/** A one-page demo PDF standing in for the customer's spec sheet on the seeded "Awaiting models" request. */
function demoPdf(title: string): string {
  const body = 'BT /F1 16 Tf 72 720 Td (' + title + ') Tj 0 -24 Td /F1 11 Tf (Demo attachment: customer spec sheet) Tj ET';
  const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'
    + '3 0 obj<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n'
    + '4 0 obj<</Length ' + body.length + '>>stream\n' + body + '\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF';
  return 'data:application/pdf;base64,' + btoa(pdf);
}

/** One customer request per seeded group (models already on it), plus one allocated request with no models yet. */
function seedGroups(requests: Request[], files: DB['files']): CustomerRequest[] {
  const by = new Map<string, Request[]>();
  requests.forEach((r) => by.set(r.group, [...(by.get(r.group) ?? []), r]));
  const out: CustomerRequest[] = [...by.entries()].map(([id, ms]) => {
    const r = ms.slice().sort((a, b) => a.n - b.n)[0];
    const m = MODELS.find((x) => x.id === r.model);
    const allNew = ms.every((x) => x.status === 'NEW');
    return {
      id, kam: r.kam ?? 'vivek_kam', brand: m?.brand ?? '', summary: r.note, via: r.via, received: r.received, due: r.due, priority: r.priority,
      lead: r.lead ?? 'navdeep', assignee: allNew ? null : r.assignee, status: allNew ? 'NEW' : 'ACTIVE',
      hist: r.hist.filter((h) => h.a === 'Logged request' || h.a.startsWith('Allocated to')),
    };
  });
  const fid = 'FILE-SEED-1';
  const dataUrl = demoPdf('Daikin 18K 5-star split, 2027 range');
  files[fid] = { meta: { id: fid, name: 'Daikin_2027_18K_5S_spec_request.pdf', type: 'application/pdf', size: Math.round((dataUrl.length - 28) * 0.75), t: '2026-11-10 09:40', by: 'vivek_kam' }, dataUrl };
  out.unshift({
    id: 'REQ-2611-026', kam: 'vivek_kam', brand: 'Daikin', summary: 'New 18K 5-star split for the 2027 range, plus a 22K variant. Customer spec sheet attached; reply with Q1 pricing.',
    via: 'Email from Daikin sourcing', received: '2026-11-10', due: '2026-11-27', priority: 'High', lead: 'navdeep', assignee: 'satbir', status: 'AWAITING', attachment: files[fid].meta,
    hist: [{ t: '2026-11-10 09:42', who: 'vivek_kam', a: 'Logged request', n: 'Email from Daikin sourcing · routed to Navdeep' }, { t: '2026-11-10 14:05', who: 'navdeep', a: 'Allocated to Satbir Singh', n: 'Due 2026-11-27. Add the models from the customer sheet.' }],
  });
  return out;
}

/** Five quarters of PR lines per compressor (ending at today's landed level), and a few for controllers and motors. */
function seedPr(): PrLine[] {
  const out: PrLine[] = [];
  const dates = ['2025-11-12', '2026-02-10', '2026-05-14', '2026-08-11', '2026-10-28'];
  const cp: [string, number][] = [['CMP-GMCC-089A', 0.82], ['CMP-GMCC-089B', 0.85], ['CMP-GMCC-108A', 1], ['CMP-GMCC-108B', 1.04], ['CMP-GMCC-120A', 1.18], ['CMP-GMCC-133A', 1.32]];
  const trend = [0.93, 0.95, 0.97, 0.985, 1];
  cp.forEach(([pc, f], i) => dates.forEach((d, q) => out.push({ id: 'PR-' + (5000 + i * 10 + q), pc, vendor: 'GMCC India', date: d, qty: 1500 + ((i * 7 + q * 3) % 5) * 250, rate: Math.round(8312 * f * trend[q]) })));
  // Other part codes: steady, except one spike (outdoor fan motor +13%) and one drop (12K controller −12%).
  const bo: [string, string, number, number[]][] = [
    ['PCB-MGM-I470', 'Megmeet', 805, [0.97, 0.99, 1, 1.01]],
    ['PCB-MGM-I330', 'Megmeet', 690, [1.01, 1, 1.02, 0.89]],
    ['PCB-MGM-O680', 'Megmeet', 1540, [0.98, 1, 0.99, 1.02]],
    ['IFM-WEL-57CU', 'Welling', 668, [0.99, 1, 1.01, 1.02]],
    ['OFM-WEL-165', 'Welling', 872, [0.99, 1, 1.01, 1.13]],
    ['OFM-WEL-120', 'Welling', 780, [1, 1.01, 0.99, 1.03]],
  ];
  bo.forEach(([pc, vendor, base, f], i) => f.forEach((x, q) => out.push({ id: 'PR-' + (6000 + i * 10 + q), pc, vendor, date: dates[q + 1], qty: 2000 + q * 500, rate: Math.round(base * x) })));
  return out;
}

/** Prices Costing put on change points in past quotes. */
function seedLibrary(): CpPrice[] {
  const rows: [string, string, string, string, string, string, number, string][] = [
    ['Front panel', 'Amber generic panel', 'Voltas design panel (generic panel removed)', 'M-VL18', 'REQ-2509-007-M1', '2025-10-06', -185, 'saurabh'],
    ['Front panel', 'Amber generic panel', 'Voltas design panel (generic panel removed)', 'M-VL18', 'REQ-2603-012-M1', '2026-04-12', -198, 'saurabh'],
    ['Front panel', 'Amber generic panel', 'Voltas design panel (generic panel removed)', 'M-VL18', 'REQ-2611-017-M1', '2026-08-21', -210, 'vivek'],
    ['Front panel', 'Amber generic panel', 'Daikin design panel (generic panel removed)', 'M-DK18', 'REQ-2611-014-M1', '2026-10-14', -210, 'vivek'],
    ['Display', 'Standard LED', 'Hidden LED display', 'M-DK18', 'REQ-2603-004-M1', '2026-04-02', 140, 'vivek'],
    ['Display', 'Standard LED', 'Hidden LED display', 'M-LG24', 'REQ-2512-010-M1', '2026-01-06', 128, 'vivek'],
    ['Wi-Fi module', 'None', 'Built-in Wi-Fi', 'M-PN18', 'REQ-2604-016-M1', '2026-08-04', 305, 'saurabh'],
    ['Remote', 'Standard remote', 'Backlit remote', 'M-HT18', 'REQ-2604-016-M1', '2026-07-18', 42, 'saurabh'],
  ];
  return rows.map(([label, from, to, model, rm, date, price, by], i) => ({ id: 'CPL-' + (100 + i), key: cpKey({ label, from, to }), label, from, to, model, rm, date, quarter: quarterOf(date), price, by, approved: true }));
}

export { addDays };

/** [group, model, received, lead, engineer, revisions] for past, approved and sent specs. */
const HISTORY: [string, string, string, string, string, number][] = [
  ['REQ-2509-007', 'M-VL18', '2025-09-08', 'navdeep', 'satbir', 3],
  ['REQ-2603-012', 'M-VL18', '2026-03-16', 'navdeep', 'satbir', 2],
  ['REQ-2510-003', 'M-VL12', '2025-10-13', 'navdeep', 'satbir', 2],
  ['REQ-2605-009', 'M-VL12', '2026-05-11', 'navdeep', 'satbir', 3],
  ['REQ-2606-014', 'M-VL18-5S', '2026-06-02', 'mahender', 'satbir', 3],
  ['REQ-2511-018', 'M-VL22', '2025-11-17', 'mahender', 'satbir', 2],
  ['REQ-2608-002', 'M-VL22', '2026-08-03', 'mahender', 'satbir', 4],
  ['REQ-2604-011', 'M-VL18-HC', '2026-04-06', 'mahender', 'satbir', 2],
  ['REQ-2603-004', 'M-DK18', '2026-03-02', 'navdeep', 'satbir', 3],
  ['REQ-2512-010', 'M-LG24', '2025-12-08', 'mahender', 'satbir', 2],
  ['REQ-2604-016', 'M-PN18', '2026-04-20', 'mahender', 'satbir', 2],
  ['REQ-2602-008', 'M-GD12', '2026-02-09', 'mahender', 'satbir', 3],
];
/** Earlier values a field had in older revisions (newest revision = the model's spec). */
const OLDER: [string, (v: string) => string][] = [
  ['noise', (v) => String((Number(v) || 40) + 2)],
  ['cdFpi', (v) => String((Number(v) || 18) - 1)],
  ['iseer', (v) => ((Number(v) || 4.5) - 0.15).toFixed(2)],
];
function seedHistory(): Request[] {
  return HISTORY.map(([group, modelId, received, lead, eng, nRev], i) => {
    const m = modelById(modelId);
    // Who costed it: whoever saved its seeded quote, else spread over the costing team.
    const coster = SEED_VERSIONS.find((v) => v.req === group && v.model === modelId)?.by ?? COSTING_TEAM[i % COSTING_TEAM.length];
    const d = requestDefaults(m);
    const t = (days: number, hm: string) => addDays(received, days) + ' ' + hm;
    const r: Request = {
      id: group + '-M1', group, n: 1, model: modelId, status: 'SENT', lead, assignee: eng, coster, kam: 'vivek_kam', received, due: addDays(received, 10),
      priority: 'Medium', via: 'Email from ' + m.brand, note: '', ...d, specLog: [], versions: [], revisions: [], remarks: [],
      hist: [{ t: received + ' 10:12', who: 'vivek_kam', a: 'Logged request', n: 'Email · routed to ' + PEOPLE[lead].name }, { t: received + ' 15:40', who: lead, a: 'Allocated to ' + PEOPLE[eng].name, n: '' }],
    } as Request;
    for (let k = 1; k <= nRev; k++) {
      const spec = { ...d.spec };
      OLDER.slice(0, nRev - k).forEach(([f, older]) => { spec[f] = older(d.spec[f] ?? ''); });
      const at = t(k + 1, k % 2 ? '16:20' : '11:45');
      r.revisions.push(snapshot({ ...r, spec }, k, eng, at, k === 1 ? 'First submission' : 'Resubmitted after review'));
      r.hist.push({ t: at, who: eng, a: 'Submitted spec Rev ' + k, n: '' });
      if (k < nRev) r.hist.push({ t: t(k + 1, '18:00'), who: lead, a: 'Returned spec to R&D', n: 'Recheck ' + specLabel(OLDER[nRev - k - 1][0]) });
    }
    r.hist.push({ t: t(nRev + 2, '11:20'), who: lead, a: 'Approved spec', n: 'Locked for costing' },
      coster === 'vivek' ? { t: t(nRev + 2, '15:00'), who: 'vivek', a: 'Kept for costing', n: '' } : { t: t(nRev + 2, '15:00'), who: 'vivek', a: 'Allocated costing to ' + PEOPLE[coster].name, n: '' },
      { t: t(nRev + 3, '09:30'), who: coster, a: 'Started costing', n: 'Source: AICM' },
      { t: t(nRev + 8, '18:10'), who: coster, a: 'Sent customer sheet', n: 'Quotation emailed to ' + m.brand });
    if (nRev > 2) r.remarks.push({ id: 'RM-H' + group.slice(-3), t: t(2, '12:05'), who: 'vivek_kam', text: m.brand + ' asked to keep the noise at or below ' + d.spec.noise + ' dB(A).', key: 'noise' });
    return r;
  });
}

const modelById = (id: string): Model => {
  const m = MODELS.find((x) => x.id === id);
  if (!m) throw new Error('Unknown model ' + id);
  return m;
};

/** A new request for a model starts from the model's spec, change points and new parts. */
export function requestDefaults(m: Model): Pick<Request, 'spec' | 'changes' | 'parts' | 'tbd' | 'pics'> {
  const inp = modelInput(m);
  return { spec: inp.spec, changes: inp.changes, parts: inp.parts, tbd: m.id === 'M-22K5S' ? { ...SAMPLE_22K_TBD } : {}, pics: {} };
}

/** Older quotes had a smaller scope: Daikin v1/v2 had no PM2.5 filter and no panel credit; Voltas v1 had no credit. */
function seedInput(model: Model, v: number): QuoteInput {
  const inp = modelInput(model);
  if (model.id === 'M-DK18' && v < 3) return { ...inp, spec: { ...inp.spec, [featureKey('PM25')]: 'No' }, changes: [] };
  if (model.id === 'M-VL18' && v === 1) return { ...inp, changes: [] };
  return inp;
}

export function freshDB(): DB {
  const manual = {} as RateSnapshot;
  COMMODITIES.forEach((c) => (manual[c.code] = c.q3));
  const requests: Request[] = SEED_REQUESTS.map((r) => {
    const m = modelById(r.model);
    const hist = [{ t: r.received + ' 10:12', who: 'vivek_kam', a: 'Logged request', n: r.via + (r.lead ? ' · routed to ' + PEOPLE[r.lead].name : '') }];
    const st = STATUS[r.status].step;
    if (r.lead && r.assignee) hist.push({ t: r.received + ' 15:40', who: r.lead, a: 'Allocated to ' + PEOPLE[r.assignee].name, n: 'Due ' + r.due });
    if (st >= 2 && r.assignee) hist.push({ t: addDays(r.received, 4) + ' 17:05', who: r.assignee, a: 'Submitted spec sheet', n: r.model === 'M-22K5S' ? 'Imported from the sample xlsx' : 'Spec v1' });
    if (st >= 3 && r.lead) hist.push({ t: addDays(r.received, 5) + ' 11:20', who: r.lead, a: 'Approved spec', n: 'Locked for costing' });
    if (st >= 3 && r.coster) hist.push({ t: addDays(r.received, 5) + ' 15:00', who: 'vivek', a: r.coster === 'vivek' ? 'Kept for costing' : 'Allocated costing to ' + PEOPLE[r.coster].name, n: '' });
    if (st >= 4) hist.push({ t: addDays(r.received, 6) + ' 09:30', who: r.coster ?? 'vivek', a: 'Started costing', n: 'Source: AICM' });
    if (st >= 6) hist.push({ t: addDays(r.received, 14) + ' 18:10', who: r.coster ?? 'vivek', a: 'Sent customer sheet', n: 'v3 to sourcing@daikin (demo)' });
    const rq: Request = { ...r, kam: r.kam ?? 'vivek_kam', ...requestDefaults(m), specLog: [], hist, versions: [], revisions: [], remarks: [] };
    if (st >= 2 && r.assignee) rq.revisions.push(snapshot(rq, 1, r.assignee, addDays(r.received, 4) + ' 17:05', 'First submission'));
    return rq;
  });
  /* Approved spec history for the Brands tab: past requests, each with 2–4 revisions, approved and sent. */
  requests.push(...seedHistory());
  /* The Voltas 18K 5S was resubmitted after the head's comments: Rev 1 → Rev 2 with real differences, and a pinned remark. */
  const vl = requests.find((r) => r.id === 'REQ-2611-025-M2');
  if (vl && vl.assignee) {
    const t1 = '2026-11-09 16:40', t2 = '2026-11-10 12:15';
    const r1 = snapshot({ ...vl, spec: { ...vl.spec, iseer: '5.1', cdFpi: '18', noise: '42' } }, 1, vl.assignee, t1, 'First submission');
    vl.revisions = [r1];
    // Seeded history is rebuilt to match the revisions: Rev 1 submitted, returned, Rev 2 resubmitted.
    vl.hist = vl.hist.filter((h) => h.a !== 'Submitted spec sheet');
    vl.hist.push({ t: t1, who: vl.assignee, a: 'Submitted spec Rev 1', n: '' },
      { t: '2026-11-10 10:05', who: 'mahender', a: 'Returned spec to R&D', n: 'ISEER below 5.2 for a 5-star; recheck the condenser FPI' },
      { t: t2, who: vl.assignee, a: 'Submitted spec Rev 2', n: 'Resubmitted after review' });
    vl.hist.sort((a, b) => a.t.localeCompare(b.t));
    [['iseer', '5.1', vl.spec.iseer ?? ''], ['cdFpi', '18', vl.spec.cdFpi ?? ''], ['noise', '42', vl.spec.noise ?? '']].forEach(([k, from, to], i) => {
      vl.specLog.push({ t: '2026-11-10 11:' + (40 + i * 5), who: vl.assignee!, k, from, to });
    });
    vl.revisions.push(snapshot(vl, 2, vl.assignee, t2, 'Resubmitted after review'));
    vl.remarks.push({ id: 'RM-1', t: '2026-11-10 12:30', who: 'vivek_kam', text: 'Voltas asked for the noise level to be at or below 40 dB(A). Please confirm.', key: 'noise' });
  }
  const versions: Version[] = SEED_VERSIONS.map((v, i) => {
    const m = modelById(v.model);
    const snap = SNAPS[v.basis];
    const input = seedInput(m, v.v);
    const lpp = { ...SAP_LPP };
    const features = { ...FEATURE_PRICES };
    const r = quote(input, { snap, lpp, features });
    const sentTo = 'sourcing@' + m.brand.toLowerCase() + '.example';
    return { id: 'VER-' + (1000 + i), ...v, snap, input, lpp, features, priceMode: 'lpp', total: r.total, material: r.material, sentTo,
      ...(v.status === 'SENT' ? { shares: [{ t: v.on + ' 17:30', mailId: 'MAIL-V' + (1000 + i), to: sentTo }] } : {}) };
  });
  // The quotation emails behind the seeded "shared with customer" versions, so the Outbox link opens them.
  const quoteMails: OutboxMail[] = versions.filter((v) => v.shares).map((v) => {
    const m = modelById(v.model);
    const t = quoteTemplate(m.brand, m.name, m.code, v.v, v.quarter, v.total, v.basis, PEOPLE[v.by].name);
    const rq = requests.find((r) => r.id === v.req);
    return { id: v.shares![0].mailId!, t: v.shares![0].t, from: 'bom-costing@ambergroupindia.example', to: [v.sentTo!], cc: [], subject: t.subject, body: t.body, kind: 'quote' as const, costing: true, ...(rq ? { rm: rq.id } : {}),
      attachment: { name: 'BOM_Costing_' + m.code.replace(/[^A-Za-z0-9._-]+/g, '_') + '_v' + v.v + '_customer.xlsx', rows: 0 } };
  }).reverse();
  const timelines: Record<string, Milestone[]> = {};
  MODELS.forEach((m) => {
    const fromSheet = scheduleTimeline(m.id);
    if (fromSheet) { timelines[m.id] = fromSheet; return; }
    const req = SEED_REQUESTS.find((r) => r.model === m.id);
    const start = addDays(req ? req.received : '2026-09-15', 10);
    timelines[m.id] = planFrom(start).map((x) => ({ ...x, done: x.date <= '2026-11-01' }));
  });
  const files: DB['files'] = {};
  return {
    manual, manualFile: null, requests, versions, scenarios: [],
    audit: [
      { t: '2026-11-10 18:04', who: 'vivek', a: 'Synced commodity rates from AICM', obj: 'Commodity master' },
      { t: '2026-11-10 16:30', who: 'navdeep', a: 'Approved spec', obj: 'REQ-2610-008-M1' },
      { t: '2026-11-09 11:15', who: 'vivek_kam', a: 'Logged request', obj: 'REQ-2611-023' },
    ],
    mails: [], lastSync: '2026-11-06 01:13', featurePrices: { ...FEATURE_PRICES }, timelines,
    notifications: [
      { id: 'N-1', to: 'mahender', t: '2026-11-10 12:15', title: 'Rev 2 submitted: VL-185V-5S', body: 'Satbir Singh resubmitted the spec. 3 fields changed.', rm: 'REQ-2611-025-M2', read: false, kind: 'submit' },
      { id: 'N-2', to: 'satbir', t: '2026-11-10 12:30', title: 'Remark on VL-185V-5S, noise', body: 'Vivek Sharma: Voltas asked for the noise level to be at or below 40 dB(A). Please confirm.', rm: 'REQ-2611-025-M2', key: 'noise', read: false, kind: 'remark' },
    ],
    outbox: [
      { id: 'MAIL-1', t: '2026-11-10 12:15', from: 'bom-costing@ambergroupindia.example', to: [emailOf('vivek_kam')], cc: [emailOf('mahender')], subject: 'REQ-2611-025 · VL-185V-5S: spec Rev 2 submitted', body: 'Satbir Singh submitted Rev 2 of the VL-185V-5S spec.\n\nChanged since Rev 1:\n• Performance: ISEER: 5.1 → ' + (vl?.spec.iseer ?? '') + '\n• Condenser: FPI: 18 → ' + (vl?.spec.cdFpi ?? '') + '\n• Noise level: 42 → ' + (vl?.spec.noise ?? '') + '\n\nOpen in BOM Costing to review.', rm: 'REQ-2611-025-M2', kind: 'submit' },
      ...quoteMails,
    ],
    // Everyone has already read the historical specs, so they carry no Changed badge.
    seen: Object.fromEntries(Object.keys(PEOPLE).map((pid) => [pid, Object.fromEntries(requests.filter((r) => HISTORY.some((h) => h[0] === r.group)).map((r) => [r.id, r.revisions.length]))])),
    cpLibrary: seedLibrary(),
    prLines: seedPr(),
    groups: seedGroups(requests, files),
    files,
    customModels: [],
    modelCriteria: {},
    mdm: seedMdm(),
    critical: seedCritical(),
    adjustments: [],
    bomMaster: seedBomMaster(),
  };
}

/** The BOM Master after the first fetch from SAP, with one correction already made (SAP's upper-case product name). */
function seedBomMaster(): BomMasterState {
  let st = mergeSapFetch(emptyBomMaster(), sapBomRows(), 'vivek', '2026-11-03 09:10').state;
  const shouty = st.rows.find((r) => r.sap.product && r.sap.product === r.sap.product.toUpperCase() && /[A-Z]{4}/.test(r.sap.product));
  if (shouty) st = applyBomEdit(st, shouty.id, 'product', shouty.sap.product.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()), 'saurabh', '2026-11-04 11:25');
  return st;
}

const storage = (): Storage | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};

export function loadDB(): DB {
  try {
    const s = storage()?.getItem(STORE_KEY);
    if (s) {
      const db = JSON.parse(s) as DB;
      if (db && Array.isArray(db.requests) && db.requests.every((r) => r.group && r.revisions) && db.outbox && db.cpLibrary && db.prLines && db.timelines && db.featurePrices && db.groups && db.mdm && db.critical && db.adjustments && db.bomMaster && Array.isArray(db.bomMaster.rows)) return db;
    }
  } catch { /* corrupt or blocked storage: fall back to seed */ }
  return freshDB();
}
export function saveDB(db: DB): boolean {
  try { storage()?.setItem(STORE_KEY, JSON.stringify(db)); return true; } catch { return false; /* quota or private mode */ }
}
export function resetDB(): DB {
  const db = freshDB();
  saveDB(db);
  return db;
}
export { specFor };
