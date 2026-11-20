/* In-memory mock database, persisted per browser. */
import { modelInput, quote, specFor } from '../../domain/engine';
import {
  COMMODITIES, FEATURE_PRICES, MODELS, PEOPLE, SAMPLE_22K_TBD, SAP_LPP, SEED_REQUESTS, SEED_VERSIONS, SNAPS, STATUS, featureKey,
} from '../../domain/seed';
import { addDays, planFrom, scheduleTimeline } from '../../domain/timeline';
import type {
  AuditEvent, FeaturePrices, MailRecord, Milestone, Model, QuoteInput, RateSnapshot, Request, Scenario, Version,
} from '../../domain/types';

/** v4: requests hold several request-models (REQ-…-M1), routed to an R&D head's team. */
export const STORE_KEY = 'bom-costing-poc-v4';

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
}

export { addDays };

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
    const hist = [{ t: r.received + ' 10:12', who: 'rahul', a: 'Logged request', n: r.via + (r.lead ? ' · routed to ' + PEOPLE[r.lead].name : '') }];
    const st = STATUS[r.status].step;
    if (r.lead && r.assignee) hist.push({ t: r.received + ' 15:40', who: r.lead, a: 'Allocated to ' + PEOPLE[r.assignee].name, n: 'Due ' + r.due });
    if (st >= 2 && r.assignee) hist.push({ t: addDays(r.received, 4) + ' 17:05', who: r.assignee, a: 'Submitted spec sheet', n: r.model === 'M-22K5S' ? 'Imported from the sample xlsx' : 'Spec v1' });
    if (st >= 3 && r.lead) hist.push({ t: addDays(r.received, 5) + ' 11:20', who: r.lead, a: 'Approved spec', n: 'Locked for costing' });
    if (st >= 4) hist.push({ t: addDays(r.received, 6) + ' 09:30', who: 'vivek', a: 'Started costing', n: 'Source: AICM' });
    if (st >= 6) hist.push({ t: addDays(r.received, 14) + ' 18:10', who: 'vivek', a: 'Sent customer sheet', n: 'v3 to sourcing@daikin (demo)' });
    return { ...r, ...requestDefaults(m), specLog: [], hist, versions: [] };
  });
  const versions: Version[] = SEED_VERSIONS.map((v, i) => {
    const m = modelById(v.model);
    const snap = SNAPS[v.basis];
    const input = seedInput(m, v.v);
    const lpp = { ...SAP_LPP };
    const features = { ...FEATURE_PRICES };
    const r = quote(input, { snap, lpp, features });
    return { id: 'VER-' + (1000 + i), ...v, snap, input, lpp, features, priceMode: 'lpp', total: r.total, material: r.material, sentTo: 'sourcing@' + m.brand.toLowerCase() + '.example' };
  });
  const timelines: Record<string, Milestone[]> = {};
  MODELS.forEach((m) => {
    const fromSheet = scheduleTimeline(m.id);
    if (fromSheet) { timelines[m.id] = fromSheet; return; }
    const req = SEED_REQUESTS.find((r) => r.model === m.id);
    const start = addDays(req ? req.received : '2026-09-15', 10);
    timelines[m.id] = planFrom(start).map((x) => ({ ...x, done: x.date <= '2026-11-01' }));
  });
  return {
    manual, manualFile: null, requests, versions, scenarios: [],
    audit: [
      { t: '2026-11-10 18:04', who: 'vivek', a: 'Synced commodity rates from AICM', obj: 'Commodity master' },
      { t: '2026-11-10 16:30', who: 'navdeep', a: 'Approved spec', obj: 'REQ-2610-008-M1' },
      { t: '2026-11-09 11:15', who: 'rahul', a: 'Logged request', obj: 'REQ-2611-023' },
    ],
    mails: [], lastSync: '2026-11-06 01:13', featurePrices: { ...FEATURE_PRICES }, timelines,
  };
}

const storage = (): Storage | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};

export function loadDB(): DB {
  try {
    const s = storage()?.getItem(STORE_KEY);
    if (s) {
      const db = JSON.parse(s) as DB;
      if (db && Array.isArray(db.requests) && db.requests.every((r) => r.group) && db.timelines && db.featurePrices) return db;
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
