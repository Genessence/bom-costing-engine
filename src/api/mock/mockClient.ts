/* Mock backend: in-memory DB persisted to localStorage, 180–600 ms latency, 403 for forbidden roles,
   every call logged to the inspector. Returns deep copies so callers can't mutate the "server" state.
   Like a real server it never trusts the client: role, status and input are checked on every call, and
   internal costing rows, change-point costs and part prices are only sent to Costing. */
import { PREFILL_KEYS } from '../../domain/prefill';
import { INTERNAL_KEYS, ALL_ROWS, computedValue, specFor, modelInput, internalFlagsOf, isTbc, isTbd, num, quote, rowDef, specLabel, validateSpec, cleanOmit, sentRows } from '../../domain/engine';
import { applyBomEdit, BOM_COLUMNS, BomEditError, BomFetchError, mergeSapFetch, type FetchResult } from '../../domain/bomMaster';
import { requestOfVersion } from '../../domain/requests';
import { SAP_BOM_IS_SAMPLE, sapBomRows } from '../../domain/bomMaster/sapSource';
import { can, canCost, canEditSpec, canRecheck, canRemark, COSTABLE_STATUSES, isCosting, isHeadOf, seesCosts, seesRequest, type Action } from '../../domain/permissions';
import { APPROVED_PARTS, refModelById, COMMODITIES, FEATURES, IDU_CHASSIS, COSTING_MANAGERS, COSTING_TEAM, emailOf, MILESTONES, MODELS, ODU_CHASSIS, PEOPLE, rmId, SAP_LPP, TEAMS, TODAY, UPLOAD_SHEET, volumeOf } from '../../domain/seed';
import { CRITERION_KEYS, criterionLabel, findValue, usage, valueId } from '../../domain/criteria';
import { customModel, defaultCode, defaultName, newModelSpec } from '../../domain/newModel';
import { scoreModels } from '../../domain/similar';
import { activeAdjustments, adjText, coversAnyQuarter, isMonth, nextQuarter, pricePeriods, rulesFor } from '../../domain/adjust';
import { ACTIVITY_KINDS, buildActivity, filterActivity } from '../../domain/activity';
import { isIsoDate } from '../../domain/timeline';
import type { ApprovedSpec, BrandSummary, ChangePoint, Criteria, PartSlot, CustomerRequest, FeatureKey, FileMeta, LppMap, Milestone, Model, NewPart, Notification, OutboxMail, Person, PicSlot, Priority, AdjustRule, PriceAdjustment, RateSnapshot, Remark, Reopen, Request, Scenario, SimilarHit, Spec, Version } from '../../domain/types';
import { ApiError, type AdjustmentImpact, type ApiClient, type ImpactRow, type SpecPatch, type UploadFile } from '../client';
import { tracked } from '../inspector';
import { getItem, matchPart, searchItems } from '../../domain/itemMaster';
import { diffRevisions, snapshot } from '../../domain/revisions';
import { quoteTemplate } from '../../domain/mail';
import { quartersOf, ratesFor } from '../../domain/pr';
import { autoCostingSpecs, CS_LABEL, sameContent, type CsKey } from '../../domain/costingSpecs';
import { cpKey, quarterOf } from '../../domain/cpLibrary';
import { freshDB, loadDB, resetDB, saveDB, type DB } from './db';

export interface MockOptions {
  /** Override latency (tests pass 0). Default: 180–600 ms random, or a fixed per-call value. */
  latency?: (fixedMs?: number) => number;
  db?: DB;
  persist?: boolean;
}

const clone = <T,>(v: T): T => structuredClone(v);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function nowStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return '2026-11-11 ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

const MAX_TEXT = 200, MAX_ROWS = 60, MAX_PIC = 700_000;
const EDITABLE_KEYS = new Set(ALL_ROWS.filter((r) => !r.sec.internal && r.kind !== 'computed').map((r) => r.k));
const INTERNAL = new Set(INTERNAL_KEYS);
const PIC_SLOTS: PicSlot[] = ['idu', 'odu', 'remote'];
/** Quotes are priced for the next quarter unless Costing picks another. */
const DEFAULT_PERIOD = nextQuarter(TODAY);
const PART_SLOTS: PartSlot[] = ['ctlIdu', 'ctlOdu', 'cp', 'ifm', 'ofm', 'eev', 'rv', 'svc'];
const isText = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_TEXT;
const own = <T extends object>(o: T, k: unknown): k is keyof T => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
const MONEY_NOTE = /₹|@|\b(rs\.?|inr)\s?\d|\d\s*(per set|\/set)\b|\btarget\b[^.;\n]*\d/i;
/** Money in free text (₹ / Rs / INR amounts, "per set" amounts, "target … 21.5k"), masked for non-Costing roles. */
const MONEY_TEXT = /(₹|\brs\.?|\binr)\s?[\d,.]+\s*(k|lakh|lac|l|cr)?(\s?(per set|\/set))?|(?<![\d,.])\d[\d,.]*\s*(k|lakh|lac|cr)?\s*(per set|\/set|per unit|\/unit|a unit|each)\b|\b(target|price|cost)\b[^.;\n\d]{0,30}\d[\d,.]*\s*(k|lakh|lac|l|cr)?/gi;
const MASK = '[price visible to Costing]';
/** The one redaction path for free text going to the KAM and R&D (best effort: regex-based, defense in depth). */
const redactText = (t: string) => t.replace(MONEY_TEXT, MASK);
/** Timeline notes: anything that looks like money hides the whole note; otherwise amounts are masked. */
const redactNote = (n: string) => (MONEY_NOTE.test(n) ? 'Details visible to the costing team' : redactText(n));
/** Amounts written as Indian/Western thousands ("21,500", "1,20,000") or "… per unit": refused in text sent to R&D. */
const LOOKS_LIKE_AMOUNT = /\b\d{1,3}(,\d{2,3})+\b|\d\s*(per|a|\/)\s*(unit|set|pc|piece)\b/i;
const MATERIALS = ['Copper', 'Aluminium', 'Steel', 'Plastic', 'Other'];

/** A new value must fit its row: a listed option, a number (or TBD/TBC), an approved part code, an Amber CBU base model. Blank is always allowed. */
function valueError(k: string, v: string): string | null {
  const d = rowDef(k);
  if (!d || v.trim() === '') return null;
  if (k === 'baseModel') return refModelById(v) ? null : 'The reference model must be an existing model with a BOM';
  if ((d.kind === 'choice' || d.kind === 'yn' || d.kind === 'yno') && d.options && !d.options.includes(v)) return d.label + ' must be one of: ' + d.options.join(', ');
  if (d.kind === 'num' && !isTbd(v) && !isTbc(v) && !Number.isFinite(num(v))) return d.label + ' must be a number, TBD or TBC';
  if (d.kind === 'part' && !APPROVED_PARTS.some((p) => p.pc === v && p.slot === d.slot)) return d.label + ': ' + v + ' is not an approved part code for this slot';
  return null;
}

/** What a role may see of a request. */
function viewFor(r: Request, u: Person, seen?: number): Request {
  if (seesCosts(u.role)) return { ...r, seenRev: seen };
  const spec = { ...r.spec };
  INTERNAL_KEYS.forEach((k) => delete spec[k]);
  return {
    ...r, spec, ref: internalFlagsOf(r.spec), seenRev: seen,
    // A customer target price in the request note is still a price: only Costing receives it.
    note: redactText(r.note), via: redactText(r.via),
    remarks: r.remarks.filter((m) => !m.priv),
    // The customer's target cost is Costing only; so is a customer mail attached alongside it.
    ...(r.reopens ? { reopens: r.reopens.map(({ targetCost: _t, ...o }) => ({ ...o, notes: redactText(o.notes), ...(reopenMailCostingOnly({ ...o, targetCost: _t }) ? { attachment: undefined } : {}) })) } : {}),
    // Internal rows never leave through the change log, and quoted prices / customer emails stay with Costing.
    specLog: r.specLog.filter((l) => !INTERNAL.has(l.k)),
    hist: r.hist.map((h) => (h.n ? { ...h, n: redactNote(h.n) } : h)),
    changes: r.changes.map(({ cost: _c, ...c }) => c), // eslint-disable-line @typescript-eslint/no-unused-vars
    parts: r.parts.map(({ price: _p, priceBy: _b, priceAt: _a, ...p }) => p), // eslint-disable-line @typescript-eslint/no-unused-vars
  };
}

/** What a role may see of a customer request: a target price in the summary is Costing only. */
function viewGroup(g: CustomerRequest, u: Person): CustomerRequest {
  if (seesCosts(u.role)) return g;
  return { ...g, summary: redactText(g.summary), via: redactText(g.via), hist: g.hist.map((h) => (h.n ? { ...h, n: redactNote(h.n) } : h)) };
}

/** A customer mail on a reopen is Costing only when it came with a target cost or Costing attached it (it may state prices). */
function reopenMailCostingOnly(o: Pick<Reopen, 'targetCost' | 'by'>): boolean {
  return o.targetCost != null || (!!PEOPLE[o.by] && isCosting(PEOPLE[o.by].role));
}

/* Attachments: customer spec sheets (PDF / Excel) and customer mails (PDF, image, .eml/.msg). Checked by magic bytes. */
const MAX_FILE = 1_500_000; // bytes; the mock keeps files in localStorage
const SPEC_TYPES: Record<string, string> = { pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel' };
export const MAIL_TYPES: Record<string, string> = { ...SPEC_TYPES, png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', eml: 'message/rfc822', msg: 'application/vnd.ms-outlook', txt: 'text/plain' };
function decodeHead(b64: string, n: number): number[] {
  // Base64 decodes in whole 4-character groups: a slice on a group boundary of valid base64 is valid.
  try { const bin = atob(b64.slice(0, (Math.ceil(n / 3) + 1) * 4)); return [...bin.slice(0, n)].map((c) => c.charCodeAt(0)); } catch { return []; }
}
const MAGIC: Record<string, (h: number[]) => boolean> = {
  pdf: (h) => String.fromCharCode(...h.slice(0, 5)) === '%PDF-',
  xlsx: (h) => h[0] === 0x50 && h[1] === 0x4b && h[2] === 0x03 && h[3] === 0x04,
  xls: (h) => [0xd0, 0xcf, 0x11, 0xe0].every((b, i) => h[i] === b),
  png: (h) => [0x89, 0x50, 0x4e, 0x47].every((b, i) => h[i] === b),
  jpg: (h) => h[0] === 0xff && h[1] === 0xd8, jpeg: (h) => h[0] === 0xff && h[1] === 0xd8,
  msg: (h) => [0xd0, 0xcf, 0x11, 0xe0].every((b, i) => h[i] === b),
  eml: (h) => h.length > 0 && h.every((b) => b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127)),
  txt: (h) => h.length > 0 && h.every((b) => b === 9 || b === 10 || b === 13 || b >= 32),
};
export function checkUpload(f: unknown, allowed: Record<string, string>, what: string): { name: string; type: string; dataUrl: string; size: number } {
  const x = f as Partial<UploadFile> | null;
  if (!x || typeof x.name !== 'string' || typeof x.dataUrl !== 'string') throw new ApiError(400, 'Attach the ' + what + ' as a file');
  const name = x.name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(0, 120);
  const ext = (name.split('.').pop() ?? '').toLowerCase();
  if (!name || !allowed[ext]) throw new ApiError(400, 'The ' + what + ' must be ' + Object.keys(allowed).map((e) => '.' + e).join(', '));
  const m = x.dataUrl.match(/^data:[\w.+/-]*(;[\w=.-]+)*;base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new ApiError(400, 'Could not read the ' + what);
  const size = Math.floor((m[2].length * 3) / 4) - (m[2].endsWith('==') ? 2 : m[2].endsWith('=') ? 1 : 0);
  if (size > MAX_FILE) throw new ApiError(413, 'The ' + what + ' is too large. Attach one under 1.5 MB.');
  if (!MAGIC[ext]?.(decodeHead(m[2], 8))) throw new ApiError(400, name + ' is not a real .' + ext + ' file');
  return { name, type: allowed[ext], size, dataUrl: 'data:' + allowed[ext] + ';base64,' + m[2] };
}

const APPROVED_ST = new Set(['APPROVED', 'COSTING', 'COSTED', 'SENT']);
/** On the Brands page: approved now, or approved before and back in revision (reopened, being revised or re-reviewed). */
const onBrands = (r: Request) => APPROVED_ST.has(r.status) || (['REOPENED', 'RND', 'SUBMITTED', 'RETURNED'].includes(r.status) && r.hist.some((h) => h.a === 'Approved spec'));
const approvedOn = (r: Request) => r.hist.filter((h) => h.a === 'Approved spec').pop()?.t ?? r.received;

export function createMockClient(opts: MockOptions = {}): ApiClient & { _db(): DB } {
  let DB: DB = opts.db ?? loadDB();
  const persist = opts.persist ?? true;
  const latency = opts.latency ?? ((fixed?: number) => fixed ?? 180 + Math.round(Math.random() * 420));
  let session: Person | null = null;

  const audit = (who: string, a: string, obj: string, costing?: boolean) => DB.audit.unshift({ t: nowStamp(), who, a, obj, ...(costing ? { costing: true } : {}) });

  function call<T>(method: string, path: string, fn: () => T, fixedMs?: number): Promise<T> {
    return tracked(method, path, async () => {
      await sleep(latency(fixedMs));
      const out = fn();
      if (persist) saveDB(DB);
      return clone(out);
    });
  }

  const me = (): Person => {
    if (!session) throw new ApiError(401, 'Sign in first');
    return session;
  };
  const allow = (action: Action, msg: string): Person => {
    const u = me();
    if (!can(u.role, action)) throw new ApiError(403, msg);
    return u;
  };
  /** A request by id. A Costing Team member gets 404 for a model not allocated to them, as if it did not exist:
   *  every per-request endpoint goes through here, so the rule holds for reads and writes alike. */
  const req = (id: string): Request => {
    const r = DB.requests.find((x) => x.id === id);
    if (!r || (session && !seesRequest(session, r))) throw new ApiError(404, 'Request ' + String(id).slice(0, 40) + ' not found');
    return r;
  };
  /** Costing work on a model: only the person it is allocated to. The Costing Manager takes one by allocating it to
   *  himself; one allocated to someone else he watches read-only and can reallocate. */
  const costWork = (u: Person, r: Request) => {
    if (!isCosting(u.role) || canCost(u, r)) return;
    if (!r.coster) throw new ApiError(403, u.role === 'costmgr' ? 'Allocate this model first (or keep it yourself) before costing it' : 'This model is not allocated to you');
    throw new ApiError(403, 'This model is allocated to ' + (own(PEOPLE, r.coster) ? PEOPLE[r.coster].name : 'another costing engineer') + '. Only they can work on it' + (u.role === 'costmgr' ? '; reallocate it to take it over.' : '.'));
  };
  /** Requests (and customer requests) a Costing Team member may not see. Empty for every other role. */
  const hiddenIds = (u: Person): Set<string> => {
    if (u.role !== 'costing') return new Set();
    const hide = new Set(DB.requests.filter((r) => !seesRequest(u, r)).map((r) => r.id));
    const visibleGroups = new Set(DB.requests.filter((r) => seesRequest(u, r)).map((r) => r.group));
    DB.groups.forEach((g) => { if (g.kam === u.id) visibleGroups.add(g.id); }); // a request they logged themselves
    DB.groups.forEach((g) => { if (!visibleGroups.has(g.id)) hide.add(g.id); });
    DB.requests.forEach((r) => { if (!visibleGroups.has(r.group)) hide.add(r.group); });
    return hide;
  };
  /** A Costing Team member sees a version only if its request is allocated to them (no request: not visible). */
  const versionVisible = (u: Person, v: Version) => {
    if (u.role !== 'costing') return true;
    const r = requestOfVersion(DB.requests, v);
    return !!r && seesRequest(u, r);
  };
  /** The request a version belongs to, for costing writes on it: fail closed. */
  const versionRequest = (v: Version): Request => {
    const r = requestOfVersion(DB.requests, v);
    if (!r) throw new ApiError(409, 'v' + v.v + ' is an archived quote with no request in the system; save a new version from a request instead');
    return r;
  };
  const bomView = () => ({ columns: BOM_COLUMNS, rows: DB.bomMaster.rows, lastFetch: DB.bomMaster.lastFetch, lastFetchBy: DB.bomMaster.lastFetchBy, log: DB.bomMaster.log.slice(0, 300), sample: SAP_BOM_IS_SAMPLE });
  /** Costing people to tell about a model: whoever it is allocated to, and the Costing Manager(s). */
  const costingFor = (r: Request): string[] => [...new Set([...(r.coster ? [r.coster] : []), ...COSTING_MANAGERS])];
  const needStatus = (r: Request, ok: readonly string[], what: string) => {
    if (!ok.includes(r.status)) throw new ApiError(409, 'Cannot ' + what + ' while the request is ' + r.status);
  };
  const out = (r: Request) => { const u = me(); return viewFor(withShares(r, u), u, DB.seen[u.id]?.[r.id]); };
  /** Every role sees that a version of this model went to the customer, and which is the customer-approved final (no prices).
   *  A Costing Team member sees only versions of models allocated to them. */
  const withShares = (r: Request, u: Person): Request => {
    const costs = seesCosts(u.role);
    const vs = DB.versions.filter((v) => v.model === r.model && versionVisible(u, v));
    const shared = vs.flatMap((v) => (v.shares ?? []).map((s) => ({ v: v.v, t: s.t, mailId: s.mailId, to: costs ? s.to : 'Customer' }))).sort((a, b) => a.t.localeCompare(b.t));
    const fv = vs.find((v) => v.final);
    const nr: Request = { ...r };
    if (shared.length) nr.shared = shared; else delete nr.shared;
    if (fv) nr.final = { v: fv.v, t: fv.final!.t, by: fv.final!.by, req: fv.req }; else delete nr.final;
    return nr;
  };
  /** Seeded models (with a BOM) and the ones R&D added, with any criteria edits applied. */
  const allModels = (): Model[] => [...MODELS.map((m) => (DB.modelCriteria[m.id] ? { ...m, criteria: DB.modelCriteria[m.id] } : m)), ...DB.customModels];
  const modelFind = (id: string): Model | undefined => allModels().find((m) => m.id === id);
  /** Models a user may list: a model R&D added on a request is hidden from a Costing Team member not on that request. */
  const listedModels = (u: Person): Model[] => allModels().filter((m) => !m.custom || u.role !== 'costing' || DB.requests.some((r) => r.model === m.id && seesRequest(u, r)));
  const modelCode = (r: Request) => modelFind(r.model)?.code ?? r.model;
  const group = (id: string): CustomerRequest => {
    const g = DB.groups.find((x) => x.id === id);
    if (!g) throw new ApiError(404, 'Request ' + id + ' not found');
    return g;
  };
  const gOut = (g: CustomerRequest) => viewGroup(g, me());
  /** A model as a role may see it: change-point costs and part prices are Costing only. */
  const redactModel = (m: Model, u: Person): Model => (seesCosts(u.role) ? m : {
    ...m,
    changes: m.changes.map(({ cost: _c, ...c }) => c), // eslint-disable-line @typescript-eslint/no-unused-vars
    parts: m.parts.map(({ price: _p, priceBy: _b, priceAt: _a, ...p }) => p), // eslint-disable-line @typescript-eslint/no-unused-vars
  });
  /** Impact of one adjustment over the brand models: per-set change and the total at forecast volume. */
  const impactOf = (a: PriceAdjustment): AdjustmentImpact => {
    const c = DB.critical.find((x) => x.id === a.component);
    const rule: AdjustRule[] = c ? [{ id: a.id, label: c.label, slots: a.pc ? [] : c.slots, ...(a.pc ? { pc: a.pc } : c.pc ? { pc: c.pc } : {}), unit: a.unit, value: (a.dir === 'up' ? 1 : -1) * a.amount }] : [];
    const snap = Object.fromEntries(COMMODITIES.map((x) => [x.code, x.q3])) as RateSnapshot;
    const cpLines = DB.prLines.filter((l) => l.pc.startsWith('CMP-'));
    const ctx = { snap, lpp: SAP_LPP, features: DB.featurePrices, pr: cpLines.length ? ratesFor(cpLines) : undefined };
    const rows: ImpactRow[] = [];
    if (rule.length) MODELS.filter((m) => m.brand !== 'Amber CBU').forEach((m) => {
      const inp = modelInput(m);
      const with_ = quote(inp, { ...ctx, adj: rule });
      const lines = [...with_.lines.filter((l) => l.adj), ...with_.partRows.filter((p) => p.adj)];
      if (!lines.length) return;
      const base = lines.reduce((s2, l) => s2 + (l.adj!.base * ('qty' in l ? (l as { qty: number }).qty : 1)), 0);
      const perSet = with_.material - quote(inp, ctx).material;
      const volume = volumeOf(m.id);
      rows.push({ model: m.id, code: m.code, brand: m.brand, base, perSet, volume, total: perSet * volume });
    });
    rows.sort((x, y) => Math.abs(y.total) - Math.abs(x.total));
    return { id: a.id, models: rows.length, perSet: rows.length ? rows.reduce((s2, r) => s2 + r.perSet, 0) / rows.length : 0, total: rows.reduce((s2, r) => s2 + r.total, 0), rows };
  };
  const mdmState = () => {
    const use = usage(allModels());
    return { lists: DB.mdm, critical: DB.critical, usage: Object.fromEntries([...use.entries()].map(([k, v]) => [k, v.length])) };
  };
  const storeFile = (f: ReturnType<typeof checkUpload>, by: string): FileMeta => {
    const meta: FileMeta = { id: 'FILE-' + ++seq, name: f.name, type: f.type, size: f.size, t: nowStamp(), by };
    DB.files[meta.id] = { meta, dataUrl: f.dataUrl };
    return meta;
  };
  /** Criteria from the client: known keys, and each value an active Master data value (dropdowns only, no free text). */
  const cleanCriteria = (c: unknown, allowInactive: Criteria = {}): Criteria => {
    if (c == null || typeof c !== 'object' || Array.isArray(c)) throw new ApiError(400, 'Criteria must be picked from the Master data lists');
    const out: Criteria = {};
    Object.entries(c as Record<string, unknown>).forEach(([k, v]) => {
      if (v == null || v === '') return;
      if (!(CRITERION_KEYS as string[]).includes(k)) throw new ApiError(400, 'Unknown criterion ' + String(k).slice(0, 30));
      const key = k as keyof Criteria;
      const val = typeof v === 'string' ? findValue(DB.mdm, key, v) : undefined;
      if (!val) throw new ApiError(400, criterionLabel(key) + ': pick a value from the list. Not in the list? Ask Costing or Admin to add it in Master data.');
      if (!val.active && allowInactive[key] !== val.id) throw new ApiError(400, criterionLabel(key) + ': ' + val.label + ' is no longer active in Master data');
      out[key] = val.id;
    });
    return out;
  };
  let seq = Date.now(); // monotonic across reloads, so ids never sort before older ones
  const notify = (to: string[], n: Omit<Notification, 'id' | 'to' | 't' | 'read'>) => {
    [...new Set(to)].filter((p) => own(PEOPLE, p)).forEach((p) => DB.notifications.unshift({ ...n, id: 'N-' + ++seq, to: p, t: nowStamp(), read: false }));
  };
  const mail = (m: Omit<OutboxMail, 'id' | 't' | 'from'>) => { const x: OutboxMail = { ...m, id: 'MAIL-' + ++seq, t: nowStamp(), from: 'bom-costing@ambergroupindia.example' }; DB.outbox.unshift(x); return x; };
  /** Everyone on a request-model: KAM, head, engineer, and Costing once the spec is approved. */
  const people = (r: Request) => [r.kam ?? 'vivek_kam', r.lead, r.assignee, ...((COSTABLE_STATUSES as readonly string[]).includes(r.status) ? costingFor(r) : [])].filter((p): p is string => !!p);

  const noDupes = <T extends { id: string }>(list: T[], what: string): T[] => {
    if (new Set(list.map((x) => x.id)).size !== list.length) throw new ApiError(400, what + ' has duplicate row ids');
    return list;
  };
  function cleanChanges(list: unknown, prev: ChangePoint[]): ChangePoint[] {
    if (!Array.isArray(list) || list.length > MAX_ROWS) throw new ApiError(400, 'Change point list must be a list of up to ' + MAX_ROWS + ' rows');
    return list.map((c, i) => {
      const x = c as Partial<ChangePoint>;
      if (!isText(x.label) || !isText(x.from) || !isText(x.to)) throw new ApiError(400, 'Change point ' + (i + 1) + ': field, from and to must be text up to ' + MAX_TEXT + ' characters');
      if (!x.label.trim()) throw new ApiError(400, 'Change point ' + (i + 1) + ': name the field that changed');
      const id = isText(x.id) && x.id ? x.id : 'CP-' + Date.now().toString(36) + i;
      const old = prev.find((p) => p.id === id);
      const label = x.label.trim(), from = x.from.trim(), to = x.to.trim();
      // Costing's price stays only while the row is the same change; an edited row goes back to "Costing to enter".
      const same = old && old.label === label && old.from === from && old.to === to;
      return { id, label, from, to, cost: same ? old.cost ?? null : null };
    });
  }
  function cleanParts(list: unknown, prev: NewPart[]): NewPart[] {
    if (!Array.isArray(list) || list.length > MAX_ROWS) throw new ApiError(400, 'New part list must be a list of up to ' + MAX_ROWS + ' rows');
    return list.map((p, i) => {
      const x = p as Partial<NewPart>;
      if (!isText(x.pc) || !isText(x.desc) || !isText(x.make)) throw new ApiError(400, 'New part ' + (i + 1) + ': part code, description and make must be text');
      if (!x.desc.trim()) throw new ApiError(400, 'New part ' + (i + 1) + ': a description is required');
      if ((x.size != null && !isText(x.size)) || (x.blank != null && !isText(x.blank))) throw new ApiError(400, 'New part ' + (i + 1) + ': size and blank size must be text');
      if (x.weight != null && (typeof x.weight !== 'number' || !Number.isFinite(x.weight) || x.weight < 0 || x.weight > 1000)) throw new ApiError(400, 'New part ' + (i + 1) + ': weight must be a number of kg');
      if (x.material && !MATERIALS.includes(x.material)) throw new ApiError(400, 'New part ' + (i + 1) + ': unknown material');
      const qty = Number(x.qty);
      if (!Number.isFinite(qty) || qty <= 0 || qty > 999) throw new ApiError(400, 'New part ' + (i + 1) + ': quantity must be between 1 and 999');
      const id = isText(x.id) && x.id ? x.id : 'NP-' + Date.now().toString(36) + i;
      const old = prev.find((q) => q.id === id);
      const m = matchPart({ pc: x.pc.trim(), desc: x.desc.trim() }, (code) => own(SAP_LPP, code));
      const pc = m.pc;
      return {
        id, pc, match: m.match, matchName: m.matchName, checkedAt: nowStamp(), desc: x.desc.trim(), make: x.make.trim(), qty, price: old && old.pc === pc ? old.price ?? null : null, ...(old && old.pc === pc && old.price != null && old.priceBy ? { priceBy: old.priceBy, priceAt: old.priceAt } : {}),
        size: (x.size ?? '').trim(), blank: (x.blank ?? '').trim(), weight: x.weight ?? null, material: x.material ?? '',
      };
    });
  }

  return {
    _db: () => DB,

    login: (uid) =>
      call('POST', '/api/auth/login', () => {
        const user = own(PEOPLE, uid) ? PEOPLE[uid] : undefined;
        if (!user) throw new ApiError(401, 'Unknown user');
        session = user;
        return { user, token: 'demo.' + uid };
      }),

    requests: () => call('GET', '/api/requests', () => { const u = me(); return DB.requests.filter((r) => seesRequest(u, r)).map(out); }),

    customerRequests: () => call('GET', '/api/customer-requests', () => { const u = me(); const hide = hiddenIds(u); return DB.groups.filter((g) => !hide.has(g.id)).map(gOut); }, 160),

    createRequest: (data) =>
      call('POST', '/api/requests', () => {
        const u = allow('request:create', 'Your role cannot log customer requests');
        if (!data || typeof data !== 'object') throw new ApiError(400, 'Send the request details');
        const brand = typeof data?.brand === 'string' ? data.brand.replace(/\s+/g, ' ').trim() : '';
        if (brand.length < 2 || brand.length > 40) throw new ApiError(400, 'Enter the customer or brand');
        const summary = typeof data.summary === 'string' ? data.summary.trim() : '';
        if (!summary || summary.length > 1000) throw new ApiError(400, 'Summarise what the customer asked for (up to 1000 characters)');
        const team = TEAMS.find((t) => t.head === data.head);
        if (!team) throw new ApiError(400, 'Pick the R&D head to route this request to');
        if (!data.due || !isIsoDate(data.due)) throw new ApiError(400, 'Reply-by date is required');
        if (data.due < TODAY) throw new ApiError(400, 'The reply-by date cannot be in the past');
        if (!(['High', 'Medium', 'Low'] as Priority[]).includes(data.priority)) throw new ApiError(400, 'Pick a priority');
        const file = data.attachment ? checkUpload(data.attachment, SPEC_TYPES, 'customer spec sheet') : null;
        const nums = [...DB.groups.map((g) => g.id), ...DB.requests.map((r) => r.group)].filter((x) => x.startsWith('REQ-2611-')).map((x) => Number(x.slice(9)) || 0);
        const id = 'REQ-2611-' + String(Math.max(0, ...nums) + 1).padStart(3, '0');
        const via = String(data.via ?? 'Email from ' + brand).replace(/\s+/g, ' ').trim().slice(0, 60);
        if (MONEY_NOTE.test(via) || new RegExp(MONEY_TEXT.source, 'i').test(via)) throw new ApiError(400, 'Keep prices out of the channel; put the request details in the summary');
        const g: CustomerRequest = {
          id, kam: u.id, brand, summary, via, received: TODAY, due: data.due, priority: data.priority, lead: team.head, assignee: null, status: 'NEW',
          attachment: file ? storeFile(file, u.id) : undefined,
          hist: [{ t: nowStamp(), who: u.id, a: 'Logged request', n: via + ' · routed to ' + PEOPLE[team.head].name + (file ? ' · ' + file.name + ' attached' : '') }],
        };
        DB.groups.unshift(g);
        notify([team.head], { kind: 'allocate', title: 'New request ' + id + ' for your team', body: brand + ': ' + redactText(summary).slice(0, 160) + ' Allocate it to an engineer.', rm: id });
        audit(u.id, 'Logged request for ' + PEOPLE[team.head].name, id);
        return gOut(g);
      }),

    allocateRequest: (gid, assignee) =>
      call('PATCH', '/api/customer-requests/' + gid + '/allocate', () => {
        const u = allow('request:allocate', 'Only R&D heads can allocate');
        const g = group(gid);
        if (g.lead !== u.id) throw new ApiError(403, 'This request is routed to ' + PEOPLE[g.lead].name + '\'s team');
        if (g.status !== 'NEW') throw new ApiError(409, 'This request is already allocated');
        const eng = own(PEOPLE, assignee) ? PEOPLE[assignee] : undefined;
        const team = TEAMS.find((t) => t.head === u.id);
        if (!eng || eng.role !== 'rnd' || !team?.members.includes(assignee)) throw new ApiError(400, 'Pick an engineer from your team');
        const models = DB.requests.filter((r) => r.group === g.id);
        g.assignee = assignee;
        g.status = models.length ? 'ACTIVE' : 'AWAITING';
        g.hist.push({ t: nowStamp(), who: u.id, a: 'Allocated to ' + eng.name, n: 'Due ' + g.due + (models.length ? '' : '. Add the models from the customer request.') });
        // A request logged before models moved to R&D still carries its models: they go straight to the engineer.
        models.filter((r) => r.status === 'NEW').forEach((r) => {
          r.assignee = assignee; r.status = 'RND';
          r.hist.push({ t: nowStamp(), who: u.id, a: 'Allocated to ' + eng.name, n: 'Due ' + r.due });
        });
        notify([assignee], { kind: 'allocate', title: models.length ? 'Specs to fill: ' + g.id : 'Add models: ' + g.id, body: u.name + ' allocated ' + g.id + ' (' + g.brand + ') to you. ' + (models.length ? 'Fill the spec sheets.' : 'Add the models the customer asked for.') + ' Due ' + g.due + '.', rm: g.id });
        audit(u.id, 'Allocated to ' + eng.name, g.id);
        return gOut(g);
      }),

    addModels: (gid, items) =>
      call('POST', '/api/customer-requests/' + gid + '/models', () => {
        const u = allow('request:addModels', 'Only the R&D engineer can add models to a request');
        const g = group(gid);
        if (g.assignee !== u.id) throw new ApiError(403, 'This request is allocated to ' + (g.assignee ? PEOPLE[g.assignee].name : 'another engineer'));
        if (!Array.isArray(items) || items.some((it) => !it || typeof it !== 'object')) throw new ApiError(400, 'Send a list of models');
        if (g.status === 'NEW') throw new ApiError(409, 'The R&D head has not allocated this request yet');
        if (!Array.isArray(items) || !items.length || items.length > 12) throw new ApiError(400, 'Add between 1 and 12 models');
        const existing = DB.requests.filter((r) => r.group === g.id);
        if (existing.length + items.length > 20) throw new ApiError(400, 'A request holds up to 20 models');
        const taken = new Set(allModels().map((m) => m.code.toLowerCase()));
        // All-or-nothing: validate and build every model first, then write.
        const newModels: Model[] = [];
        const made: Request[] = items.map((it, i) => {
          const criteria = cleanCriteria(it?.criteria ?? {});
          const refId = it?.ref ?? null;
          const ref = refId == null || refId === '' ? null : MODELS.find((m) => m.id === refId) ?? null;
          if (refId && !ref) throw new ApiError(400, 'A reference model must be an existing model with a BOM');
          const name = (typeof it.name === 'string' ? it.name.trim() : '') || defaultName(g.brand, DB.mdm, criteria);
          let code = (typeof it.code === 'string' ? it.code.trim() : '') || defaultCode(g.brand, DB.mdm, criteria);
          if (name.length > 80 || code.length > 40 || !/^[\w .+/-]+$/.test(code)) throw new ApiError(400, 'Model ' + (i + 1) + ': a name up to 80 characters and a code of letters, digits, - . / + up to 40');
          if (!it.code) { let k = 2; const base = code; while (taken.has(code.toLowerCase())) code = base + '-' + k++; }
          else if (taken.has(code.toLowerCase())) throw new ApiError(409, 'Model code ' + code + ' already exists');
          taken.add(code.toLowerCase());
          const m = customModel({ id: 'M-R' + (seq + i + 1), brand: g.brand, name, code, criteria, ref, lists: DB.mdm });
          newModels.push(m);
          const n = existing.length + i + 1;
          const r: Request = {
            id: rmId(g.id, n), group: g.id, n, model: m.id, received: g.received, due: g.due, status: 'RND', priority: g.priority, lead: g.lead, assignee: u.id,
            via: g.via, note: g.summary, kam: g.kam, spec: newModelSpec(DB.mdm, criteria, code, ref?.id ?? null), changes: [], parts: [], tbd: {}, pics: {},
            specLog: [], versions: [], revisions: [], remarks: [],
            hist: [{ t: nowStamp(), who: u.id, a: 'Added model ' + code, n: ref ? 'Reference: ' + ref.code : 'New model, no reference' }],
          };
          return r;
        });
        seq += newModels.length;
        DB.customModels.push(...newModels);
        DB.requests.push(...made);
        g.status = 'ACTIVE';
        g.hist.push({ t: nowStamp(), who: u.id, a: 'Added ' + made.length + ' model' + (made.length > 1 ? 's' : ''), n: made.map(modelCode).join(', ') });
        notify([g.lead, g.kam], { kind: 'allocate', title: 'Models added: ' + g.id, body: u.name + ' added ' + made.map(modelCode).join(', ') + ' to the ' + g.brand + ' request.', rm: made[0].id });
        audit(u.id, 'Added ' + made.length + ' model(s): ' + made.map(modelCode).join(', '), g.id);
        return made.map(out);
      }),

    file: (fid) =>
      call('GET', '/api/files/' + encodeURIComponent(String(fid).slice(0, 40)), () => {
        const u = me();
        const f = typeof fid === 'string' && own(DB.files, fid) ? DB.files[fid] : undefined;
        if (!f) throw new ApiError(404, 'No such file');
        const g = DB.groups.find((x) => x.attachment?.id === fid);
        const r = DB.requests.find((x) => x.reopens?.some((o) => o.attachment?.id === fid));
        // A customer mail attached to a reopen that carries a target cost may state that cost: Costing only.
        const priced = !!r?.reopens?.some((o) => o.attachment?.id === fid && reopenMailCostingOnly(o));
        const onIt = (kam?: string, lead?: string | null, eng?: string | null) => u.id === kam || u.id === lead || u.id === eng;
        const hide = hiddenIds(u);
        const ok = (isCosting(u.role) && !(g && hide.has(g.id)) && !(r && hide.has(r.id))) || (g && (onIt(g.kam, g.lead, g.assignee) || TEAMS.find((t) => t.head === g.lead)?.members.includes(u.id))) || (r && !priced && onIt(r.kam, r.lead, r.assignee));
        if (!ok) throw new ApiError(403, 'Only people on the request can open its attachments');
        return f;
      }, 200),

    allocate: (id, assignee) =>
      call('PATCH', '/api/requests/' + id + '/allocate', () => {
        const u = allow('request:allocate', 'Only R&D heads can allocate');
        const r = req(id);
        if (!isHeadOf(u, r)) throw new ApiError(403, 'This request is routed to ' + (r.lead ? PEOPLE[r.lead].name : 'another head') + '\'s team');
        needStatus(r, ['NEW'], 'allocate');
        const eng = PEOPLE[assignee];
        const team = TEAMS.find((t) => t.head === u.id);
        if (!eng || eng.role !== 'rnd' || !team?.members.includes(assignee)) throw new ApiError(400, 'Pick an engineer from your team');
        r.assignee = assignee; r.status = 'RND';
        r.hist.push({ t: nowStamp(), who: u.id, a: 'Allocated to ' + eng.name, n: 'Due ' + r.due });
        notify([assignee], { kind: 'allocate', title: 'Spec to fill: ' + modelCode(r), body: u.name + ' allocated ' + r.id + ' to you. Due ' + r.due + '.', rm: r.id });
        audit(u.id, 'Allocated to ' + eng.name, id);
        return out(r);
      }),

    allocateCosting: (id, coster) =>
      call('PATCH', '/api/requests/' + id + '/costing-owner', () => {
        const u = allow('costing:allocate', 'Only the Costing Manager allocates models to the costing team');
        const r = req(id);
        needStatus(r, ['APPROVED', 'COSTING', 'COSTED'], 'allocate costing');
        const who = typeof coster === 'string' && own(PEOPLE, coster) && COSTING_TEAM.includes(coster) ? PEOPLE[coster] : undefined;
        if (!who) throw new ApiError(400, 'Pick someone from the costing team');
        if (r.coster === who.id) return out(r);
        const prev = r.coster;
        r.coster = who.id;
        const self = who.id === u.id;
        r.hist.push({ t: nowStamp(), who: u.id, a: self ? 'Kept for costing' : (prev ? 'Reallocated costing to ' : 'Allocated costing to ') + who.name, n: prev && own(PEOPLE, prev) ? 'Was with ' + PEOPLE[prev].name : '' });
        if (!self) notify([who.id], { kind: 'allocate', title: 'To cost: ' + modelCode(r), body: u.name + ' allocated ' + r.id + ' (' + modelCode(r) + ') to you for costing. Reply due ' + r.due + '.', rm: r.id });
        if (prev && prev !== who.id && prev !== u.id) notify([prev], { kind: 'allocate', title: 'Reallocated: ' + modelCode(r), body: u.name + ' moved the costing of ' + r.id + ' to ' + who.name + '.', rm: r.id });
        audit(u.id, (self ? 'Kept for costing' : (prev ? 'Reallocated costing to ' : 'Allocated costing to ') + who.name), r.id);
        return out(r);
      }),

    saveSpec: (id, patch: SpecPatch) =>
      call('PUT', '/api/requests/' + id + '/spec', () => {
        const u = allow('spec:edit', 'Only R&D can edit specifications');
        if (!patch || typeof patch !== 'object') throw new ApiError(400, 'Send the spec changes');
        const r = req(id);
        if (!canEditSpec(u, r)) throw new ApiError(403, 'This spec is not open for you to edit');
        const fields = patch.fields ?? {};
        Object.entries(fields).forEach(([k, v]) => {
          if (!EDITABLE_KEYS.has(k)) throw new ApiError(400, 'Unknown or read-only spec field ' + k);
          if (!isText(v)) throw new ApiError(400, 'Spec values must be text up to ' + MAX_TEXT + ' characters');
          const err = (r.spec[k] ?? '') === v ? null : valueError(k, v);
          if (err) throw new ApiError(400, err);
        });
        const changes = patch.changes ? noDupes(cleanChanges(patch.changes, r.changes), 'Change point list') : null;
        const parts = patch.parts ? noDupes(cleanParts(patch.parts, r.parts), 'New part list') : null;
        if (patch.tbd) Object.entries(patch.tbd).forEach(([k, t]) => {
          if (!EDITABLE_KEYS.has(k)) throw new ApiError(400, 'Unknown spec field ' + k);
          if (t && (!own(PEOPLE, t.owner) || !isIsoDate(t.due))) throw new ApiError(400, 'A TBD needs an owner and a due date');
        });
        // Prefill from a reference: the values must be the reference's own, and filled cells need confirmation.
        const pf = patch.prefill;
        const pfKeys = new Set<string>();
        if (pf) {
          const ref = refModelById(pf.from);
          if (!ref || !Array.isArray(pf.keys)) throw new ApiError(400, 'Pick an existing model with a BOM to fill from');
          const rs = specFor(ref);
          pf.keys.forEach((k) => {
            if (typeof k !== 'string' || !(PREFILL_KEYS as string[]).includes(k) || fields[k] !== rs[k]) throw new ApiError(400, 'Prefilled values must come from ' + ref.code);
            pfKeys.add(k);
          });
          const over = [...pfKeys].filter((k) => (r.spec[k] ?? '').trim() !== '' && r.spec[k] !== rs[k]);
          if (over.length && !pf.overwrite) throw new ApiError(409, over.length + ' field' + (over.length > 1 ? 's are' : ' is') + ' already filled. Confirm to overwrite: ' + over.slice(0, 6).map(specLabel).join(', '));
        }
        r.prefill = r.prefill ?? {};
        let n = 0;
        const keys: string[] = [];
        Object.entries(fields).forEach(([k, v]) => {
          // The "From reference" mark stays only while the cell holds the copied value.
          if (pfKeys.has(k)) r.prefill![k] = pf!.from; else if ((r.spec[k] ?? '') !== v) delete r.prefill![k];
          if ((r.spec[k] ?? '') === v) return;
          keys.push(k);
          r.specLog.push({ t: nowStamp(), who: u.id, k, from: r.spec[k] ?? '', to: v });
          r.spec[k] = v;
          n++;
        });
        if (fields.capFL != null) r.spec.capHL = computedValue('capHL', r.spec);
        // The Costing Specifications rows are generated from the spec only (nobody overrides them).
        if (n) Object.assign(r.spec, autoCostingSpecs(r.spec));
        if (changes) { r.specLog.push({ t: nowStamp(), who: u.id, k: 'changes', from: r.changes.length + ' rows', to: changes.length + ' rows' }); r.changes = changes; n++; }
        if (parts) { r.specLog.push({ t: nowStamp(), who: u.id, k: 'parts', from: r.parts.length + ' rows', to: parts.length + ' rows' }); r.parts = parts; n++; }
        if (patch.tbd) Object.entries(patch.tbd).forEach(([k, t]) => { if (t) r.tbd[k] = { owner: t.owner, due: t.due }; else delete r.tbd[k]; });
        if (!Object.keys(r.prefill).length) delete r.prefill;
        audit(u.id, pf ? 'Filled ' + pfKeys.size + ' spec field(s) from ' + refModelById(pf.from)!.code : 'Edited ' + n + ' spec item(s)', id);
        // The KAM and the R&D head hear about saved edits as they happen. One unread notification per request and
        // person, updated on each save, so a busy editing session doesn't flood the bell. Spec values only: never prices.
        if (n) [r.kam ?? 'vivek_kam', r.lead ?? ''].filter((p) => p && p !== u.id && own(PEOPLE, p)).forEach((p) => {
          const open = DB.notifications.find((x) => x.to === p && x.rm === r.id && x.kind === 'edit' && !x.read);
          const all = [...new Set([...(open?.keys ?? []), ...keys])];
          const lists = [changes ? 'change points' : '', parts ? 'new parts' : ''].filter(Boolean).join(' and ');
          const body = u.name + ' changed ' + (all.length ? all.slice(0, 6).map(specLabel).join(', ') + (all.length > 6 ? ' and ' + (all.length - 6) + ' more' : '') : '') + (all.length && lists ? ', and the ' : lists ? 'the ' : '') + lists + '. Open to see the highlighted fields.';
          const title = 'Spec updated: ' + modelCode(r);
          if (open) { Object.assign(open, { body, keys: all, key: all[all.length - 1] ?? open.key, t: nowStamp() }); DB.notifications.splice(DB.notifications.indexOf(open), 1); DB.notifications.unshift(open); }
          else DB.notifications.unshift({ id: 'N-' + ++seq, to: p, t: nowStamp(), read: false, kind: 'edit', title, body, rm: r.id, key: keys[keys.length - 1], keys });
        });
        return out(r);
      }),

    saveCostEntries: (id, e) =>
      call('PUT', '/api/costing/' + id + '/entries', () => {
        const u = allow('costing:write', 'Only the costing team can price change points and new parts');
        const r = req(id);
        needStatus(r, COSTABLE_STATUSES, 'price this request');
        costWork(u, r);
        const ok = (v: unknown, neg: boolean) => v === null || (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1_000_000 && (neg || v >= 0));
        // All-or-nothing: check every entry before writing any.
        Object.entries(e?.cpCost ?? {}).forEach(([cid, v]) => {
          if (!r.changes.some((x) => x.id === cid)) throw new ApiError(404, 'No change point ' + String(cid).slice(0, 40));
          if (!ok(v, true)) throw new ApiError(400, 'A change point cost is a number of rupees (negative for a saving)');
        });
        Object.entries(e?.partPrice ?? {}).forEach(([pid, v]) => {
          const p = r.parts.find((x) => x.id === pid);
          if (!p) throw new ApiError(404, 'No new part ' + String(pid).slice(0, 40));
          if (!ok(v, false)) throw new ApiError(400, 'A part price is zero or more');
          if (v !== null && p.pc && own(SAP_LPP, p.pc)) throw new ApiError(409, p.pc + ' has a last buying price in purchase history, which is used automatically. A tentative price is only for parts without one.');
        });
        Object.entries(e?.cpCost ?? {}).forEach(([cid, v]) => {
          const c = r.changes.find((x) => x.id === cid)!;
          c.cost = v;
          // The library keeps one working price per change per request; it is approved when the quote is sent.
          const key = cpKey(c);
          DB.cpLibrary = DB.cpLibrary.filter((x) => !(x.rm === r.id && x.key === key && !x.approved));
          if (v !== null) DB.cpLibrary.push({ id: 'CPL-' + ++seq, key, label: c.label, from: c.from, to: c.to, model: r.model, rm: r.id, date: nowStamp().slice(0, 10), quarter: quarterOf(nowStamp().slice(0, 10)), price: v, by: u.id, approved: false });
        });
        Object.entries(e?.partPrice ?? {}).forEach(([pid, v]) => {
          const p = r.parts.find((x) => x.id === pid)!;
          p.price = v;
          if (v === null) { delete p.priceBy; delete p.priceAt; } else { p.priceBy = u.id; p.priceAt = nowStamp(); }
        });
        audit(u.id, 'Priced change points / new parts', id);
        return out(r);
      }),

    saveInternal: (id, fields) =>
      call('PUT', '/api/requests/' + id + '/spec/internal', () => {
        const u = allow('spec:internal', 'Specs are written by R&D only. The Costing Specifications are generated from the spec; use "Request change from R&D".');
        const r = req(id);
        if (r.status === 'SENT') throw new ApiError(409, 'The quote has been sent; the internal summary is locked so it can be reproduced');
        Object.entries(fields).forEach(([k, v]) => {
          if (!INTERNAL.has(k)) throw new ApiError(400, k + ' is not an internal costing row');
          if (!isText(v)) throw new ApiError(400, 'Values must be text up to ' + MAX_TEXT + ' characters');
        });
        const auto = autoCostingSpecs(r.spec);
        Object.entries(fields).forEach(([k, v]) => {
          if ((r.spec[k] ?? '') === v) return;
          const from = r.spec[k] ?? '';
          r.specLog.push({ t: nowStamp(), who: u.id, k, from, to: v });
          r.spec[k] = v;
          // Every override of the generated shorthand is audit-logged, visible to the costing team only.
          const label = CS_LABEL[k as CsKey] ?? k;
          if (!v.trim()) audit(u.id, 'Costing Specification reset to shorthand: ' + label, id + ' · ' + (from || '(blank)') + ' → ' + (auto[k as CsKey] ?? ''), true);
          else if (!sameContent(v, auto[k as CsKey] ?? '', k)) audit(u.id, 'Costing Specification overridden: ' + label, id + ' · ' + (auto[k as CsKey] ?? '') + ' → ' + v, true);
        });
        audit(u.id, 'Updated internal costing summary', id);
        return out(r);
      }),

    uploadPicture: (id, slot, dataUrl) =>
      call('PUT', '/api/requests/' + id + '/pictures/' + slot, () => {
        const u = allow('spec:edit', 'Only R&D can add pictures');
        const r = req(id);
        if (!canEditSpec(u, r)) throw new ApiError(403, 'This spec is not open for you to edit');
        if (!PIC_SLOTS.includes(slot)) throw new ApiError(400, 'Unknown picture slot ' + slot);
        if (dataUrl !== null) {
          if (typeof dataUrl === 'string' && dataUrl.length > MAX_PIC) throw new ApiError(413, 'The picture is too large. Use one under 500 KB.');
          if (typeof dataUrl !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) throw new ApiError(400, 'Upload a PNG, JPEG or WebP image');
          if (dataUrl.length > MAX_PIC) throw new ApiError(413, 'The picture is too large. Use one under 500 KB.');
        }
        const prev = r.pics[slot];
        if (dataUrl) r.pics[slot] = dataUrl; else delete r.pics[slot];
        if (persist && !saveDB(DB)) {
          if (prev) r.pics[slot] = prev; else delete r.pics[slot];
          throw new ApiError(507, 'This browser has no room left for more pictures. Remove one and try again.');
        }
        audit(u.id, (dataUrl ? 'Added ' : 'Removed ') + slot.toUpperCase() + ' picture', id);
        return out(r);
      }, 300),

    searchItemMaster: (q) =>
      call('GET', '/api/sap/items?q=' + encodeURIComponent(String(q).slice(0, 80)), () => {
        me();
        if (typeof q !== 'string' || q.length > 200) throw new ApiError(400, 'Search with a description up to 200 characters');
        return searchItems(q, 8);
      }, 250),

    getItem: (pc) =>
      call('GET', '/api/sap/items/' + encodeURIComponent(String(pc).slice(0, 40)), () => {
        me();
        const it = typeof pc === 'string' ? getItem(pc) : undefined;
        if (!it) throw new ApiError(404, 'No SAP material ' + pc);
        return it;
      }, 200),

    recheckParts: (id) =>
      call('POST', '/api/requests/' + id + '/parts/recheck', () => {
        const u = me();
        const r = req(id);
        if (!canRecheck(u, r)) throw new ApiError(403, 'Only the engineer editing this spec, or Costing before the quote is sent, can re-check SAP');
        // Only the match columns change; descriptions and quantities stay. A changed code clears Costing's price.
        let moved = 0;
        r.parts.forEach((p) => {
          const m = matchPart({ pc: p.match === 'matched' ? '' : p.pc, desc: p.desc }, (code) => own(SAP_LPP, code));
          if (m.pc !== p.pc) { p.price = null; moved++; }
          p.pc = m.pc; p.match = m.match; p.matchName = m.matchName; p.checkedAt = nowStamp();
        });
        if (moved) audit(u.id, 'Re-checked new parts against SAP (' + moved + ' code' + (moved > 1 ? 's' : '') + ' changed)', id);
        return out(r);
      }, 350),

    submitSpec: (id) =>
      call('POST', '/api/requests/' + id + '/submit', () => {
        const u = allow('spec:submit', 'Only R&D can submit specifications');
        const r = req(id);
        if (!canEditSpec(u, r)) throw new ApiError(403, 'This spec is not open for you to submit');
        r.status = 'SUBMITTED';
        // Every submit freezes a revision. The email and notifications list only what changed: field changes,
        // change points and new parts. Never costs or prices, and never the Costing Specifications rows.
        const prev = r.revisions[r.revisions.length - 1];
        const rev = snapshot(r, (prev?.n ?? 0) + 1, u.id, nowStamp());
        r.revisions.push(rev);
        const lines: string[] = [];
        if (prev) {
          const d = diffRevisions(prev, rev);
          d.fields.forEach((f) => lines.push('• ' + f.label + ': ' + (f.from || '(blank)') + ' → ' + (f.to || '(blank)')));
          d.changes.added.forEach((c) => lines.push('• Change point added: ' + c.label + ' (' + (c.from || '—') + ' → ' + (c.to || '—') + ')'));
          d.changes.removed.forEach((c) => lines.push('• Change point removed: ' + c.label));
          d.parts.added.forEach((p) => lines.push('• New part added: ' + p.desc + (p.pc ? ' (' + p.pc + ')' : '')));
          d.parts.removed.forEach((p) => lines.push('• New part removed: ' + p.desc));
          d.parts.changed.forEach((p) => lines.push('• New part changed: ' + p.to.desc));
        } else {
          rev.changes.forEach((c) => lines.push('• ' + c.label + ': ' + (c.from || '—') + ' → ' + (c.to || '—')));
          rev.parts.forEach((p) => lines.push('• New part: ' + p.desc + (p.pc ? ' (' + p.pc + ')' : '')));
        }
        const head = prev ? 'Changed since Rev ' + prev.n + ':' : 'Change points and new parts:';
        const body = lines.length ? head + '\n' + lines.slice(0, 40).join('\n') : prev ? 'No changes since Rev ' + prev.n + '.' : 'No change points or new parts.';
        r.hist.push({ t: nowStamp(), who: u.id, a: 'Submitted spec sheet (Rev ' + rev.n + ')', n: 'Sent to ' + (r.lead ? PEOPLE[r.lead].name : 'the R&D head') });
        const kam = r.kam ?? 'vivek_kam';
        mail({ kind: 'submit', rm: r.id, to: [emailOf(kam)], cc: r.lead ? [emailOf(r.lead)] : [], subject: r.group + ' · ' + modelCode(r) + ': spec Rev ' + rev.n + ' submitted',
          body: u.name + ' submitted Rev ' + rev.n + ' of the ' + modelCode(r) + ' spec.\n\n' + body + '\n\nOpen in BOM Costing to review.' });
        // Costing gets its own email on every submit (also after a reopen): the changed fields, from → to, for this model and revision.
        const fieldLines = prev ? diffRevisions(prev, rev).fields.map((f) => '• ' + f.label + ': ' + (f.from || '(blank)') + ' → ' + (f.to || '(blank)')) : [];
        const reopened = r.reopens?.length ? r.reopens[r.reopens.length - 1] : undefined;
        const after = reopened && reopened.t > (prev?.t ?? '') ? ' (after the reopen on ' + reopened.t.slice(0, 10) + ')' : '';
        const csBody = 'Model: ' + modelCode(r) + ' (' + (modelFind(r.model)?.name ?? r.model) + ')\nRequest: ' + r.id + '\nRevision: Rev ' + rev.n + after + ', submitted by ' + u.name + '\n\n'
          + (prev ? (fieldLines.length ? 'Changed fields since Rev ' + prev.n + ' (from → to):\n' + fieldLines.slice(0, 60).join('\n') + (fieldLines.length > 60 ? '\n… and ' + (fieldLines.length - 60) + ' more' : '') : 'No field changes since Rev ' + prev.n + '.')
            + (lines.length > fieldLines.length ? '\n\nChange points and new parts:\n' + lines.filter((l) => !fieldLines.includes(l)).slice(0, 20).join('\n') : '')
            : 'First submission of this spec. ' + body)
          + '\n\nThe spec goes to ' + (r.lead ? PEOPLE[r.lead].name : 'the R&D head') + ' for approval before it can be costed.';
        mail({ kind: 'spec-change', rm: r.id, to: [...new Set(costingFor(r).map(emailOf))], cc: [], subject: r.group + ' · ' + modelCode(r) + ': spec Rev ' + rev.n + (prev ? ' changed, ' + fieldLines.length + ' field' + (fieldLines.length === 1 ? '' : 's') : ' submitted') + ' (for Costing)', body: csBody });
        notify([r.lead ?? '', r.kam ?? 'vivek_kam', ...costingFor(r)], { kind: 'submit', title: 'Rev ' + rev.n + ' submitted: ' + modelCode(r), body, rm: r.id });
        audit(u.id, 'Submitted spec Rev ' + rev.n, id);
        return out(r);
      }),

    decide: (id, ok, note) =>
      call('POST', '/api/requests/' + id + (ok ? '/approve' : '/return'), () => {
        const u = allow('spec:decide', 'Only R&D heads can approve');
        const r = req(id);
        if (!isHeadOf(u, r)) throw new ApiError(403, 'Only ' + (r.lead ? PEOPLE[r.lead].name : 'the request\'s head') + ' can approve or return this spec');
        needStatus(r, ['SUBMITTED'], ok ? 'approve' : 'return');
        if (!ok && !String(note ?? '').trim()) throw new ApiError(400, 'Add a note so R&D knows what to change');
        if (ok) {
          const v = validateSpec(r.spec, r.tbd);
          if (!v.canApprove) throw new ApiError(400, 'The spec is not complete. ' + v.blockers.join('. ') + '.');
        }
        r.status = ok ? 'APPROVED' : 'RETURNED';
        r.hist.push({ t: nowStamp(), who: u.id, a: ok ? 'Approved spec' : 'Returned spec to R&D', n: note || (ok ? 'Locked for costing' : '') });
        notify([r.assignee ?? '', r.kam ?? '', ...(ok ? costingFor(r) : [])], { kind: 'decide', title: (ok ? 'Spec approved: ' : 'Spec returned: ') + modelCode(r), body: u.name + (ok ? ' approved the spec. It is locked for costing' + (r.coster ? '.' : '; the Costing Manager allocates it.') : ' returned it: ' + String(note).slice(0, 300)), rm: r.id });
        audit(u.id, ok ? 'Approved spec' : 'Returned spec', id);
        return out(r);
      }),

    startCosting: (id, source) =>
      call('POST', '/api/costing/' + id + '/start', () => {
        const u = allow('costing:write', 'Only the costing team can open the workbench');
        const r = req(id);
        costWork(u, r);
        if (r.status === 'APPROVED') {
          r.status = 'COSTING';
          r.hist.push({ t: nowStamp(), who: u.id, a: 'Started costing', n: 'Source: ' + (source === 'Manual' ? 'Manual' : 'AICM') });
          audit(u.id, 'Started costing', id);
        }
        return out(r);
      }, 220),

    chassis: (code) =>
      call('GET', '/api/chassis/' + code, () => {
        allow('costing:read', 'Chassis costs are visible to the costing team only');
        const c = IDU_CHASSIS[code] ?? ODU_CHASSIS[code];
        if (!c) throw new ApiError(404, 'No chassis ' + code);
        return c;
      }, 260),

    models: () => call('GET', '/api/models', () => {
      const u = me();
      const list = listedModels(u);
      const models = list.map((m) => redactModel(m, u));
      return { models, timelines: DB.timelines };
    }, 220),

    saveTimeline: (modelId, ms) =>
      call('PUT', '/api/models/' + modelId + '/timeline', () => {
        const u = allow('timeline:edit', 'Only R&D heads and R&D can edit development timelines');
        if (!MODELS.find((m) => m.id === modelId)) throw new ApiError(404, 'No model ' + modelId);
        if (!Array.isArray(ms) || ms.length !== MILESTONES.length) throw new ApiError(400, 'A timeline has ' + MILESTONES.length + ' milestones');
        const clean: Milestone[] = ms.map((m, i) => {
          if (!m || m.name !== MILESTONES[i] || !isIsoDate(m.date) || typeof m.done !== 'boolean') throw new ApiError(400, 'Milestone ' + (i + 1) + ' needs a valid date');
          if (i && m.date < ms[i - 1].date) throw new ApiError(400, m.name + ' cannot be before ' + ms[i - 1].name);
          return { name: m.name, date: m.date, done: m.done };
        });
        DB.timelines[modelId] = clean;
        audit(u.id, 'Updated development timeline', modelId);
        return clean;
      }),

    parts: () => call('GET', '/api/parts', () => {
      const u = me();
      // The compressor cost factor is costing data.
      return seesCosts(u.role) ? APPROVED_PARTS : APPROVED_PARTS.map(({ cpFactor: _f, ...p }) => p); // eslint-disable-line @typescript-eslint/no-unused-vars
    }, 180),

    commodities: (mode) =>
      call('GET', '/api/commodities?source=' + mode, () => {
        allow('costing:read', 'Commodity rates are visible to the costing team only');
        return { mode, manual: DB.manual, manualFile: DB.manualFile, lastSync: DB.lastSync };
      }),

    syncAICM: () =>
      call('POST', '/api/integrations/aicm/sync', () => {
        const u = allow('commodities:write', 'Only the costing team can sync rates');
        DB.lastSync = nowStamp();
        audit(u.id, 'Synced commodity rates from AICM', 'Commodity master');
        return { synced: COMMODITIES.length, lastSync: DB.lastSync };
      }, 1400),

    saveManual: (vals) =>
      call('PUT', '/api/commodities/manual', () => {
        const u = allow('commodities:write', 'Only the costing team can edit rates');
        Object.entries(vals).forEach(([k, v]) => {
          if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw new ApiError(400, 'Every rate needs a number above zero');
          if (!own(DB.manual, k)) throw new ApiError(400, 'Unknown commodity ' + k);
        });
        Object.assign(DB.manual, vals);
        audit(u.id, 'Updated manual commodity rates', 'Commodity master');
        return DB.manual;
      }),

    uploadManual: (file) =>
      call('POST', '/api/commodities/manual/upload', () => {
        const u = allow('commodities:write', 'Only the costing team can upload rates');
        Object.assign(DB.manual, UPLOAD_SHEET);
        DB.manualFile = String(file).slice(0, 120);
        audit(u.id, 'Uploaded rates sheet ' + DB.manualFile, 'Commodity master');
        return { ...UPLOAD_SHEET };
      }, 1100),

    featurePrices: () =>
      call('GET', '/api/costing/feature-prices', () => { allow('costing:read', 'Feature prices are visible to the costing team only'); return DB.featurePrices; }, 160),

    saveFeaturePrices: (p) =>
      call('PUT', '/api/costing/feature-prices', () => {
        const u = allow('features:write', 'Only the costing team can edit feature prices');
        Object.entries(p).forEach(([k, v]) => {
          if (!FEATURES.some((f) => f.k === k)) throw new ApiError(400, 'Unknown feature ' + k);
          if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100000) throw new ApiError(400, 'Feature prices must be a number from 0 to 1,00,000');
        });
        Object.assign(DB.featurePrices, p as Partial<Record<FeatureKey, number>>);
        audit(u.id, 'Updated feature adder prices', 'Feature catalogue');
        return DB.featurePrices;
      }),

    saveVersion: (reqId, payload) =>
      call('POST', '/api/costing/' + reqId + '/versions', () => {
        const u = allow('costing:write', 'Only the costing team can save versions');
        const r = req(reqId);
        needStatus(r, COSTABLE_STATUSES, 'save a costing');
        costWork(u, r);
        if (!payload || !payload.input?.spec || !Number.isFinite(payload.total) || payload.total <= 0) throw new ApiError(400, 'A version needs the quote inputs and a total above zero');
        const snap = payload.snap;
        if (!snap || !COMMODITIES.every((c) => own(snap, c.code) && Number.isFinite(snap[c.code]) && snap[c.code] > 0)) throw new ApiError(400, 'The rate snapshot needs every commodity as a positive number');
        const priceMode = payload.priceMode === 'avg' ? 'avg' : 'lpp';
        // Never trust the client's figures: rebuild the input from the stored request exactly as R&D wrote it (Costing
        // can't change the spec, feature Yes/No included), price it with the server's LPP and feature prices, and check the total.
        const spec = { ...r.spec };
        const input = { spec, changes: r.changes.map((c) => ({ ...c })), parts: r.parts.map((p) => ({ ...p })) };
        const lpp = { ...SAP_LPP }, features = { ...DB.featurePrices };
        const cpLines = DB.prLines.filter((l) => l.pc.startsWith('CMP-'));
        const qs = quartersOf(cpLines);
        if (payload.prQuarter && !qs.includes(payload.prQuarter)) throw new ApiError(400, 'Unknown PR quarter ' + String(payload.prQuarter).slice(0, 20));
        const prQuarter = payload.prQuarter || qs[qs.length - 1];
        const pr = cpLines.length ? ratesFor(cpLines, prQuarter) : undefined;
        // "Price for" period: the server applies its own active critical-component adjustments and freezes them.
        const period = payload.period == null || payload.period === '' ? DEFAULT_PERIOD : String(payload.period);
        if (!pricePeriods(TODAY).includes(period)) throw new ApiError(400, 'Unknown price-for period ' + period.slice(0, 20));
        const adj = rulesFor(DB.adjustments, DB.critical, period);
        const q = quote(input, { snap, lpp, features, pr, adj }, { priceMode });
        if (Math.abs(q.total - payload.total) > 1) throw new ApiError(409, 'The quote changed while you were working (server total ₹' + Math.round(q.total).toLocaleString('en-IN') + '). Reload the workbench and save again.');
        const prev = DB.versions.filter((v) => v.model === r.model);
        const m = modelFind(r.model)!;
        const v: Version = {
          id: 'VER-' + (1100 + DB.versions.length), model: r.model, req: reqId, v: prev.length + 1, quarter: 'Q4 2026', basis: payload.basis,
          on: '2026-11-11', t: nowStamp(), by: u.id, source: payload.source === 'Manual' ? 'Manual' : 'AICM', status: 'DRAFT', note: String(payload.note || '').slice(0, 1000), snap: { ...snap },
          input, lpp, features, priceMode, ...(pr ? { pr, prQuarter } : {}), period, adj,
          total: q.total, material: q.material, sentTo: 'sourcing@' + m.brand.toLowerCase().replace(/\s+/g, '') + '.example',
        };
        DB.versions.push(v);
        r.status = 'COSTED';
        r.hist.push({ t: nowStamp(), who: u.id, a: 'Saved costing v' + v.v, n: '₹' + Math.round(v.total).toLocaleString('en-IN') + ' per set, ' + payload.source });
        audit(u.id, 'Saved costing v' + v.v, reqId);
        return v;
      }),

    versions: () => call('GET', '/api/costing/versions', () => { const u = allow('costing:read', 'Quotes are visible to the costing team only'); return DB.versions.filter((v) => versionVisible(u, v)); }, 200),

    sapBom: (code) =>
      call('GET', '/api/sap/bom/' + code + '?plant=1100&usage=1', () => {
        allow('sap:read', 'SAP BOMs are visible to the costing team only');
        const m = MODELS.find((x) => x.code === code);
        if (!m) throw new ApiError(404, 'No BOM for ' + code + ' in SAP');
        return m;
      }, 500),

    sapLpp: (materials) =>
      call('GET', '/api/sap/lpp?material=' + (Array.isArray(materials) ? materials.slice(0, 200).map(String).join(',') : ''), () => {
        allow('sap:read', 'LPP is visible to the costing team only');
        if (!Array.isArray(materials) || materials.length > 200 || !materials.every((pc) => typeof pc === 'string' && pc.length <= 40)) throw new ApiError(400, 'Ask for up to 200 part codes at a time');
        const outMap: LppMap = {};
        materials.forEach((pc) => { if (own(SAP_LPP, pc)) outMap[pc] = SAP_LPP[pc]; });
        return outMap;
      }, 400),

    scenarios: () =>
      call('GET', '/api/simulations', () => { allow('costing:read', 'Simulations are visible to the costing team only'); return DB.scenarios; }, 200),

    saveScenario: (input) =>
      call('POST', '/api/simulations', () => {
        const u = allow('simulation:write', 'Only the costing team can save scenarios');
        const name = typeof input?.name === 'string' ? input.name.trim().slice(0, 80) : '';
        if (!name) throw new ApiError(400, 'Name the scenario');
        const pct = {} as Scenario['pct'];
        for (const c of COMMODITIES) { const v = input.pct?.[c.code]; if (!Number.isFinite(v) || v < -50 || v > 50) throw new ApiError(400, 'Each rate change is a percentage between −50 and 50'); pct[c.code] = v; }
        const models = Array.isArray(input.models) ? [...new Set(input.models)].filter((m) => MODELS.some((x) => x.id === m)) : [];
        if (!models.length) throw new ApiError(400, 'Pick at least one model');
        const sc: Scenario = { name, pct, models, id: 'SIM-' + (200 + DB.scenarios.length), by: u.id, on: nowStamp() };
        DB.scenarios.unshift(sc);
        audit(u.id, 'Saved simulation ' + sc.name, sc.id, true); // names often carry prices: Costing-only entry
        return sc;
      }),

    sendMail: (verId, input) =>
      call('POST', '/api/mail/send', () => {
        const u = allow('mail:send', 'Only the costing team can send quotations');
        const EMAIL = /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/;
        const clean = (l: unknown) => (Array.isArray(l) ? [...new Set(l.map((x) => String(x).trim().toLowerCase()))].filter(Boolean) : []);
        const to = clean(input?.to), cc = clean(input?.cc);
        if (!to.length) throw new ApiError(400, 'Add at least one customer email address in To');
        if (to.length + cc.length > 20) throw new ApiError(400, 'Up to 20 recipients');
        const bad = [...to, ...cc].find((a) => !EMAIL.test(a) || a.length > 120);
        if (bad) throw new ApiError(400, bad + ' is not a valid email address');
        const v = DB.versions.find((x) => x.id === verId);
        if (!v || !versionVisible(u, v)) throw new ApiError(404, 'Version ' + String(verId).slice(0, 40) + ' not found');
        const rq = versionRequest(v);
        costWork(u, rq);
        if (!(COSTABLE_STATUSES as readonly string[]).includes(rq.status)) throw new ApiError(409, 'This model is ' + rq.status.toLowerCase() + '; send a quote once it is costed again');
        const latest = DB.versions.filter((x) => x.model === v.model).sort((a, b) => b.v - a.v)[0];
        if (latest && latest.id !== v.id) throw new ApiError(409, 'v' + v.v + ' is not the latest version (v' + latest.v + '); send the latest');
        const omit = cleanOmit(v.input.spec, input?.omit);
        if (typeof omit === 'string') throw new ApiError(400, omit);
        const m = modelFind(v.model)!;
        const t = quoteTemplate(m.brand, m.name, m.code, v.v, v.quarter, v.total, v.basis, u.name);
        v.status = 'SENT'; v.sentTo = to.join(', ');
        const sentMail = { id: '' };
        const r = rq;
        { r.status = 'SENT'; r.hist.push({ t: nowStamp(), who: u.id, a: 'Sent customer sheet', n: 'v' + v.v + ' to ' + v.sentTo + (cc.length ? ' (cc ' + cc.join(', ') + ')' : '') }); }
        DB.mails.unshift({ t: nowStamp(), to: v.sentTo, ver: verId });
        DB.cpLibrary.forEach((x) => { if (x.rm === v.req) x.approved = true; });
        sentMail.id = mail({ kind: 'quote', costing: true, rm: v.req, to, cc, subject: t.subject, body: t.body, attachment: { name: 'BOM_Costing_' + m.code.replace(/[^A-Za-z0-9._-]+/g, '_') + '_v' + v.v + '_customer.xlsx', rows: sentRows(v.input.spec, omit).length } }).id;
        v.shares = [...(v.shares ?? []), { t: nowStamp(), mailId: sentMail.id, to: v.sentTo, ...(omit.length ? { omit } : {}) }];
        notify([r.kam ?? ''], { kind: 'quote', title: 'Quote sent: ' + m.code, body: u.name + ' sent the quotation to ' + to.length + ' customer contact' + (to.length > 1 ? 's' : '') + '.', rm: r.id });
        audit(u.id, 'Emailed customer sheet v' + v.v + ' to ' + v.sentTo + (omit.length ? ' (' + omit.length + ' field' + (omit.length > 1 ? 's' : '') + ' left out)' : ''), v.req);
        return v;
      }, 900),

    requestSpecChange: (id, input) =>
      call('POST', '/api/requests/' + id + '/change-requests', () => {
        const u = allow('spec:requestChange', 'Only Costing requests spec changes from R&D');
        const r = req(id);
        // A change request is a message to R&D, not costing work: the Costing Manager may ask before allocating.
        if (!(u.role === 'costmgr' && !r.coster)) costWork(u, r);
        if (['NEW', 'AWAITING', 'ALLOCATED'].includes(r.status)) throw new ApiError(409, 'There is no spec to change yet');
        const key = typeof input?.key === 'string' ? input.key : '';
        if (!(EDITABLE_KEYS.has(key) || key === 'baseModel')) throw new ApiError(400, 'Pick the spec cell R&D should change');
        const text = typeof input.text === 'string' ? input.text.trim() : '';
        if (!text || text.length > 1000) throw new ApiError(400, 'Say what should change (1 to 1000 characters)');
        // It goes to R&D, so it must not carry prices.
        if (MONEY_NOTE.test(text) || new RegExp(MONEY_TEXT.source, 'i').test(text) || LOOKS_LIKE_AMOUNT.test(text) || /\b(rs\.?|inr|price|cost|margin)\b/i.test(text)) throw new ApiError(400, 'A change request goes to R&D: leave prices and costs out of it');
        const m: Remark = { id: 'RM-' + ++seq, t: nowStamp(), who: u.id, text, key, change: true };
        r.remarks.push(m);
        const label = key === 'baseModel' ? 'Reference model' : specLabel(key);
        notify([r.assignee ?? '', r.lead ?? ''].filter((p) => p && own(PEOPLE, p)), { kind: 'change', title: 'Change requested: ' + modelCode(r) + ', ' + label, body: u.name + ' asks: ' + text.slice(0, 240), rm: r.id, key });
        audit(u.id, 'Requested a spec change from R&D: ' + label, id);
        return out(r);
      }, 250),

    addRemark: (id, input) =>
      call('POST', '/api/requests/' + id + '/remarks', () => {
        const u = me();
        if (u.role === 'admin') throw new ApiError(403, 'Admins cannot post remarks');
        const r = req(id);
        if (!canRemark(u, r)) throw new ApiError(403, 'Only people on this request can post remarks');
        const text = typeof input?.text === 'string' ? input.text.trim() : '';
        if (!text || text.length > 1000) throw new ApiError(400, 'A remark is 1 to 1000 characters');
        if (input.key != null && (typeof input.key !== 'string' || !(rowDef(input.key) || input.key === 'baseModel'))) throw new ApiError(400, 'Unknown spec cell');
        if (input.key && INTERNAL.has(input.key) && !seesCosts(u.role)) throw new ApiError(403, 'That cell is Costing only');
        // Costing's remarks that mention money, or that it marks private, stay with Costing.
        const priv = seesCosts(u.role) && (!!input.priv || MONEY_NOTE.test(text) || /\b(rs\.?|inr|price|cost|margin)\b/i.test(text) || (!!input.key && INTERNAL.has(input.key)));
        const m = { id: 'RM-' + ++seq, t: nowStamp(), who: u.id, text, key: input.key || undefined, priv: priv || undefined };
        r.remarks.push(m);
        const to = (priv ? costingFor(r) : people(r)).filter((p) => p !== u.id);
        const where = m.key ? ', ' + (rowDef(m.key)?.label ?? 'Base model') : '';
        notify(to, { kind: 'remark', title: 'Remark on ' + modelCode(r) + where, body: u.name + ': ' + text.slice(0, 240), rm: r.id, key: m.key });
        audit(u.id, 'Posted a remark' + (priv ? ' (Costing only)' : ''), id);
        return out(r);
      }, 250),

    // After a reallocation the previous coster keeps only the allocation notices ("moved to …"), not what was said about the model.
    notifications: () => call('GET', '/api/notifications', () => { const u = me(); const hide = hiddenIds(u); return DB.notifications.filter((n) => n.to === u.id && (!hide.has(n.rm) || n.kind === 'allocate')).slice(0, 60); }, 150),

    markRead: (ids) =>
      call('POST', '/api/notifications/read', () => {
        const u = me();
        DB.notifications.forEach((n) => { if (n.to === u.id && (ids === 'all' || (Array.isArray(ids) && ids.includes(n.id)))) n.read = true; });
        const hide = hiddenIds(u);
        return DB.notifications.filter((n) => n.to === u.id && (!hide.has(n.rm) || n.kind === 'allocate')).slice(0, 60);
      }, 120),

    markSeen: (id) =>
      call('POST', '/api/requests/' + id + '/seen', () => {
        const u = me();
        const r = req(id);
        (DB.seen[u.id] ??= {})[r.id] = r.revisions[r.revisions.length - 1]?.n ?? 0;
        return out(r);
      }, 80),

    cpLibrary: () => call('GET', '/api/costing/change-point-prices', () => { allow('costing:read', 'Change point prices are visible to the costing team only'); return DB.cpLibrary; }, 180),

    prLines: () => call('GET', '/api/costing/pr-lines', () => { allow('costing:read', 'Purchase Requisition rates are visible to the costing team only'); return DB.prLines; }, 200),

    addPrLine: (input) => call('POST', '/api/costing/pr-lines', () => {
      const u = allow('costing:write', 'Only the costing team can add Purchase Requisition lines');
      const pc = String(input.pc ?? '').trim().toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9-]{2,40}$/.test(pc)) throw new ApiError(400, 'Enter a valid part code');
      const vendor = String(input.vendor ?? '').trim().slice(0, 80);
      if (!vendor) throw new ApiError(400, 'Enter the vendor');
      const dt = String(input.date);
      const parsed = new Date(dt + 'T00:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dt) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dt) throw new ApiError(400, 'Enter a real PR date as YYYY-MM-DD');
      if (dt > nowStamp().slice(0, 10)) throw new ApiError(400, 'A PR date cannot be in the future');
      if (!Number.isInteger(input.qty) || input.qty < 1 || input.qty > 1e7) throw new ApiError(400, 'Quantity is a whole number of units');
      if (!Number.isFinite(input.rate) || input.rate <= 0 || input.rate > 1e7) throw new ApiError(400, 'Rate is a positive number of rupees');
      const line = { id: 'PR-' + ++seq, pc, vendor, date: input.date, qty: input.qty, rate: Math.round(input.rate * 100) / 100, note: input.note ? String(input.note).slice(0, 200) : undefined, ...(input.test ? { test: true } : {}) };
      DB.prLines.push(line);
      audit(u.id, 'Added Purchase Requisition line', pc); // no rate: the audit log is visible to every role
      return line;
    }, 220),

    brands: () => call('GET', '/api/brands', () => {
      const u = allow('brands:read', 'Your role cannot open the brand catalogue');
      const by = new Map<string, BrandSummary>();
      listedModels(u).filter((m) => m.brand !== 'Amber CBU').forEach((m) => {
        const ap = DB.requests.filter((r) => r.model === m.id && onBrands(r) && seesRequest(u, r));
        const b = by.get(m.brand) ?? { brand: m.brand, models: [], approved: 0 };
        b.models.push({ id: m.id, code: m.code, name: m.name, series: m.series, approved: ap.length, latest: ap.map(approvedOn).sort().pop() ?? null });
        b.approved += ap.length;
        by.set(m.brand, b);
      });
      return [...by.values()].sort((a, b) => b.approved - a.approved || a.brand.localeCompare(b.brand));
    }),

    brandSpecs: (modelId) => call('GET', '/api/brands/models/' + encodeURIComponent(modelId) + '/specs', () => {
      const u = allow('brands:read', 'Your role cannot open the brand catalogue');
      if (!modelFind(modelId)) throw new ApiError(404, 'No such model');
      return DB.requests.filter((r) => r.model === modelId && onBrands(r) && seesRequest(u, r)).map((r): ApprovedSpec => {
        const ok = r.hist.filter((h) => h.a === 'Approved spec').pop();
        const spec: ApprovedSpec = { rm: r.id, group: r.group, approvedOn: approvedOn(r), approvedBy: ok?.who ?? r.lead ?? '', engineer: r.assignee, status: r.status, request: out(r) };
        if (seesCosts(u.role)) {
          const v = DB.versions.filter((x) => (x.req === r.id || x.req === r.group) && versionVisible(u, x)).sort((a, b) => b.v - a.v)[0];
          if (v) spec.quote = { v: v.v, total: v.total, quarter: v.quarter, sentTo: v.sentTo };
        }
        return spec;
      }).sort((a, b) => b.approvedOn.localeCompare(a.approvedOn));
    }),

    removeTestPrLines: () => call('DELETE', '/api/costing/pr-lines?test=1', () => {
      const u = allow('costing:write', 'Only the costing team can remove Purchase Requisition lines');
      const n = DB.prLines.filter((l) => l.test).length;
      DB.prLines = DB.prLines.filter((l) => !l.test);
      if (n) audit(u.id, 'Removed ' + n + ' test PR line(s)', 'PR lines');
      return n;
    }, 200),

    outbox: () =>
      call('GET', '/api/outbox', () => {
        const u = me();
        if (seesCosts(u.role)) { const hide = hiddenIds(u); return DB.outbox.filter((m) => !m.rm || !hide.has(m.rm)); }
        // Quotation emails carry prices: other roles see that one went out, not what it said.
        return DB.outbox.map((m) => (m.costing ? { ...m, to: ['Customer (Costing only)'], cc: m.cc.length ? ['CC (Costing only)'] : [], body: 'Quotation details are visible to the costing team only.', attachment: m.attachment ? { name: 'Quotation attachment (Costing only)', rows: 0 } : undefined } : m));
      }, 200),

    audit: () => call('GET', '/api/audit?limit=50', () => {
      const u = me();
      const hide = hiddenIds(u);
      const hidden = (obj: string) => hide.size > 0 && [...obj.matchAll(/REQ-\d{4}-\d{3}(?:-M\d+)?/g)].some((x) => hide.has(x[0]));
      return (seesCosts(u.role) ? DB.audit : DB.audit.filter((a) => !a.costing)).filter((a) => !hidden(a.obj));
    }, 200),

    /* ----- endpoints filled in by later sections ----- */
    mdm: () => call('GET', '/api/mdm', () => { allow('mdm:read', 'Your role cannot open master data'); return mdmState(); }, 160),

    saveMdmValue: (key, v) =>
      call('PUT', '/api/mdm/' + key + '/values', () => {
        const u = allow('mdm:write', 'Only Costing and Admin can edit master data');
        const list = DB.mdm.find((l) => l.key === key);
        if (!list) throw new ApiError(404, 'No master data list ' + String(key).slice(0, 30));
        const label = typeof v?.label === 'string' ? v.label.replace(/\s+/g, ' ').trim() : '';
        const meta = typeof v.meta === 'string' ? v.meta.trim() : '';
        if (!label || label.length > 60 || meta.length > 30) throw new ApiError(400, 'A value is 1 to 60 characters (note up to 30)');
        const clash = list.values.find((x) => x.label.toLowerCase() === label.toLowerCase() && x.id !== v.id);
        if (clash) throw new ApiError(409, list.label + ' already has ' + clash.label);
        const where = 'Master data · ' + list.label;
        if (v.id) {
          const cur = list.values.find((x) => x.id === v.id);
          if (!cur) throw new ApiError(404, 'No such value');
          if (cur.label !== label) audit(u.id, 'Renamed ' + cur.label + ' → ' + label, where);
          if ((cur.meta ?? '') !== meta) audit(u.id, 'Changed the note on ' + label + ': ' + (cur.meta || '(none)') + ' → ' + (meta || '(none)'), where);
          if (typeof v.active === 'boolean' && v.active !== cur.active) audit(u.id, (v.active ? 'Reactivated ' : 'Deactivated ') + label, where);
          cur.label = label;
          if (meta) cur.meta = meta; else delete cur.meta;
          if (typeof v.active === 'boolean') cur.active = v.active;
        } else {
          const id = valueId(key, label);
          if (list.values.some((x) => x.id === id)) throw new ApiError(409, 'That value existed before; reactivate it instead');
          list.values.push({ id, label, ...(meta ? { meta } : {}), active: true });
          audit(u.id, 'Added ' + label + (meta ? ' (' + meta + ')' : ''), where);
        }
        return mdmState();
      }, 200),

    deleteMdmValue: (key, vid) =>
      call('DELETE', '/api/mdm/' + key + '/values/' + encodeURIComponent(String(vid).slice(0, 80)), () => {
        const u = allow('mdm:write', 'Only Costing and Admin can edit master data');
        const list = DB.mdm.find((l) => l.key === key);
        const cur = list?.values.find((x) => x.id === vid);
        if (!list || !cur) throw new ApiError(404, 'No such value');
        const n = usage(allModels()).get(cur.id)?.length ?? 0;
        if (n) throw new ApiError(409, cur.label + ' is used by ' + n + ' model' + (n > 1 ? 's' : '') + '. Deactivate it instead, so old records keep it.');
        list.values = list.values.filter((x) => x.id !== vid);
        audit(u.id, 'Deleted unused value ' + cur.label, 'Master data · ' + list.label);
        return mdmState();
      }, 200),

    saveCritical: (c) =>
      call('PUT', '/api/mdm/critical', () => {
        // Critical components steer price adjustments, so only Costing edits them.
        const u = allow('adjust:write', 'Only Costing edits the critical components');
        const label = typeof c?.label === 'string' ? c.label.replace(/\s+/g, ' ').trim() : '';
        if (!label || label.length > 60) throw new ApiError(400, 'Name the critical component (up to 60 characters)');
        const slots = Array.isArray(c.slots) ? [...new Set(c.slots)] : [];
        if (slots.some((x) => !(PART_SLOTS as string[]).includes(x))) throw new ApiError(400, 'Unknown part category');
        const pc = typeof c.pc === 'string' ? c.pc.trim().toUpperCase() : '';
        if (pc && !(APPROVED_PARTS.some((p) => p.pc === pc) || own(SAP_LPP, pc))) throw new ApiError(400, pc + ' is not a known part code');
        if (!slots.length && !pc) throw new ApiError(400, 'Pick a part category or enter a part code');
        if (DB.critical.some((x) => x.id !== c.id && x.label.toLowerCase() === label.toLowerCase())) throw new ApiError(409, label + ' is already on the list');
        if (c.id) {
          const cur = DB.critical.find((x) => x.id === c.id);
          if (!cur) throw new ApiError(404, 'No such critical component');
          const live = DB.adjustments.some((a) => a.component === cur.id && !a.cancelled);
          if (live && (JSON.stringify([...cur.slots].sort()) !== JSON.stringify([...slots].sort()) || (cur.pc ?? '') !== pc || c.active === false)) throw new ApiError(409, cur.label + ' has price adjustments. Cancel them before changing what it covers.');
          Object.assign(cur, { label, slots, pc: pc || undefined, active: typeof c.active === 'boolean' ? c.active : cur.active });
          audit(u.id, 'Edited critical component ' + label, 'Master data · Critical components');
        } else {
          DB.critical.push({ id: 'CC-' + ++seq, label, slots, ...(pc ? { pc } : {}), active: true });
          audit(u.id, 'Added critical component ' + label, 'Master data · Critical components');
        }
        return mdmState();
      }, 200),

    removeCritical: (cid) =>
      call('DELETE', '/api/mdm/critical/' + encodeURIComponent(String(cid).slice(0, 40)), () => {
        const u = allow('adjust:write', 'Only Costing edits the critical components');
        const cur = DB.critical.find((x) => x.id === cid);
        if (!cur) throw new ApiError(404, 'No such critical component');
        if (DB.adjustments.some((a) => a.component === cid && !a.cancelled)) throw new ApiError(409, cur.label + ' has price adjustments. Cancel them first.');
        DB.critical = DB.critical.filter((x) => x.id !== cid);
        audit(u.id, 'Removed critical component ' + cur.label, 'Master data · Critical components');
        return mdmState();
      }, 200),

    saveModelCriteria: (modelId, criteria) =>
      call('PUT', '/api/models/' + encodeURIComponent(String(modelId).slice(0, 40)) + '/criteria', () => {
        const u = allow('model:criteria', 'Your role cannot tag models');
        const m = modelFind(modelId);
        if (!m) throw new ApiError(404, 'No model ' + modelId);
        // Seeded models are tagged by Costing and Admin; R&D tags the models added on requests it works on.
        if (u.role === 'rnd' || u.role === 'lead') {
          const mine = m.custom && DB.requests.some((r) => r.model === m.id && (u.role === 'rnd' ? r.assignee === u.id : isHeadOf(u, r)));
          if (!mine) throw new ApiError(403, 'Only Costing or Admin can retag this model; R&D tags the models on its own requests');
        }
        const clean = cleanCriteria(criteria, m.criteria);
        const custom = DB.customModels.find((x) => x.id === m.id);
        if (custom) custom.criteria = clean; else DB.modelCriteria[m.id] = clean;
        audit(u.id, 'Updated the criteria of ' + m.code, 'Model master');
        return redactModel(modelFind(modelId)!, u);
      }, 200),

    similarModels: (criteria, o) =>
      call('POST', '/api/models/similar', () => {
        const u = me();
        if (u.role === 'admin') throw new ApiError(403, 'Admins do not search models');
        // Search accepts any value in the lists (also inactive ones, which older models may carry).
        const c = cleanCriteria(criteria, Object.fromEntries(Object.entries(criteria ?? {}).filter(([, v]) => typeof v === 'string')) as Criteria);
        const limit = Math.min(12, Math.max(1, Number(o?.limit) || 6));
        const last = (id: string) => DB.versions.filter((v) => v.model === id && versionVisible(u, v)).sort((a, b) => a.on.localeCompare(b.on) || a.v - b.v).pop();
        const pool = allModels().filter((m) => m.id !== o?.exclude && (o?.costedOnly ? !!last(m.id) : !m.custom))
          .map((m) => ({ ...m, lastCosted: last(m.id)?.on ?? null }));
        return scoreModels(c, pool, limit).map(({ m, ticks, score, of }): SimilarHit => {
          const v = last(m.id);
          return {
            id: m.id, code: m.code, name: m.name, brand: m.brand, ticks, score, of, hasBom: !m.custom, lastCosted: m.lastCosted,
            ...(seesCosts(u.role) && v ? { lastQuote: { v: v.v, total: v.total, on: v.on } } : {}),
          };
        });
      }, 220),

    referenceSpec: (modelId) =>
      call('GET', '/api/models/' + encodeURIComponent(String(modelId).slice(0, 40)) + '/spec', () => {
        const u = me();
        if (u.role === 'admin') throw new ApiError(403, 'Admins do not work on specs');
        const m = refModelById(modelId);
        if (!m) throw new ApiError(404, 'No reference model ' + String(modelId).slice(0, 40));
        // Customer rows only: the internal costing summary never leaves for R&D or the KAM.
        return Object.fromEntries(Object.entries(specFor(m)).filter(([k]) => !INTERNAL.has(k))) as Spec;
      }, 160),
    activity: (f) =>
      call('GET', '/api/activity', () => {
        const u = allow('activity:read', 'Your role cannot see the activity log');
        const costs = seesCosts(u.role);
        const kinds = Array.isArray(f?.kinds) ? f!.kinds.filter((k) => ACTIVITY_KINDS.some((x) => x.k === k)) : undefined;
        const date = (d: unknown) => (typeof d === 'string' && isIsoDate(d) ? d : undefined);
        const hide = hiddenIds(u);
        const list = buildActivity({ requests: DB.requests.filter((r) => !hide.has(r.id)).map(out), groups: DB.groups.filter((g) => !hide.has(g.id)).map(gOut), versions: costs ? DB.versions.filter((v) => versionVisible(u, v)) : [], model: (id) => modelFind(id), costs });
        return filterActivity(list, { brand: typeof f?.brand === 'string' ? f.brand : undefined, model: typeof f?.model === 'string' ? f.model : undefined, group: typeof f?.group === 'string' ? f.group : undefined, from: date(f?.from), to: date(f?.to), kinds }).slice(0, 500);
      }, 220),
    adjustments: () =>
      call('GET', '/api/costing/adjustments', () => {
        allow('adjust:write', 'Price adjustments are Costing only');
        // Impact only for adjustments that apply to a quarter Costing can price for (not replaced, not expired).
        const inForce = new Set(pricePeriods(TODAY).flatMap((p) => activeAdjustments(DB.adjustments, p).map((a) => a.id)));
        return { list: DB.adjustments.slice().sort((a, b) => b.t.localeCompare(a.t)), impacts: DB.adjustments.filter((a) => inForce.has(a.id)).map(impactOf) };
      }, 220),

    saveAdjustment: (input) =>
      call('POST', '/api/costing/adjustments', () => {
        const u = allow('adjust:write', 'Only Costing enters price adjustments');
        const c = DB.critical.find((x) => x.id === input?.component && x.active);
        if (!c) throw new ApiError(400, 'Pick a component from the Critical components list');
        const pc = typeof input.pc === 'string' && input.pc.trim() ? input.pc.trim().toUpperCase() : undefined;
        if (pc && !(own(SAP_LPP, pc) || APPROVED_PARTS.some((p) => p.pc === pc))) throw new ApiError(400, pc + ' is not a known part code');
        if (pc && c.slots.length && !c.slots.includes(APPROVED_PARTS.find((p) => p.pc === pc)?.slot as PartSlot) && c.pc !== pc) throw new ApiError(400, pc + ' is not a ' + c.label + ' part');
        if (input.dir !== 'up' && input.dir !== 'down') throw new ApiError(400, 'Choose increase or decrease');
        if (input.unit !== 'inr' && input.unit !== 'pct') throw new ApiError(400, 'Choose ₹ per unit or %');
        const amount = Number(input.amount);
        if (!Number.isFinite(amount) || amount <= 0 || (input.unit === 'pct' ? amount > 100 : amount > 1_000_000)) throw new ApiError(400, input.unit === 'pct' ? 'A percentage is above 0 and up to 100' : 'An amount is above ₹0 and up to ₹10,00,000');
        if (!isMonth(input.from) || !isMonth(input.to) || input.from > input.to) throw new ApiError(400, 'Effective from and to are months (YYYY-MM), from on or before to');
        if (!coversAnyQuarter(input.from, input.to)) throw new ApiError(400, 'Quotes are priced by quarter: the window must cover at least one whole quarter (e.g. Jan–Mar)');
        const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
        if (reason.length < 3 || reason.length > 300) throw new ApiError(400, 'Give a reason (3 to 300 characters)');
        const a: PriceAdjustment = { id: 'ADJ-' + ++seq, component: c.id, ...(pc ? { pc } : {}), dir: input.dir, unit: input.unit, amount: Math.round(amount * 100) / 100, from: input.from, to: input.to, reason, by: u.id, t: nowStamp() };
        DB.adjustments.push(a);
        audit(u.id, 'Price adjustment ' + c.label + (pc ? ' (' + pc + ')' : '') + ' ' + adjText(a), 'Critical components · ' + reason.slice(0, 80), true);
        return a;
      }, 220),

    cancelAdjustment: (aid) =>
      call('POST', '/api/costing/adjustments/' + encodeURIComponent(String(aid).slice(0, 40)) + '/cancel', () => {
        const u = allow('adjust:write', 'Only Costing cancels price adjustments');
        const a = DB.adjustments.find((x) => x.id === aid);
        if (!a) throw new ApiError(404, 'No such adjustment');
        if (a.cancelled) throw new ApiError(409, 'Already cancelled');
        a.cancelled = { by: u.id, t: nowStamp() };
        audit(u.id, 'Cancelled price adjustment ' + (DB.critical.find((c) => c.id === a.component)?.label ?? a.component) + ' ' + adjText(a), 'Critical components', true);
        return a;
      }, 200),

    markFinal: (verId, replace) =>
      call('POST', '/api/costing/versions/' + encodeURIComponent(String(verId).slice(0, 40)) + '/final', () => {
        const u = allow('version:final', 'Only Costing marks the customer-approved version');
        const v = DB.versions.find((x) => x.id === verId);
        if (!v || !versionVisible(u, v)) throw new ApiError(404, 'Version ' + String(verId).slice(0, 40) + ' not found');
        const owner = versionRequest(v);
        costWork(u, owner);
        if (!v.shares?.length) throw new ApiError(409, 'Share v' + v.v + ' with the customer before marking it customer approved');
        if (v.final) return v;
        const cur = DB.versions.find((x) => x.model === v.model && x.final);
        // Replacing a final that belongs to someone else's model is theirs to decide (and not ours to reveal).
        if (cur && cur.id !== v.id) { const co = requestOfVersion(DB.requests, cur); if (!co || !canCost(u, co)) throw new ApiError(403, 'Another costing engineer holds the customer-approved version of this model; ask the Costing Manager'); }
        if (cur && !replace) throw new ApiError(409, 'v' + cur.v + ' is already the customer-approved version of ' + (modelFind(v.model)?.code ?? v.model) + '. Replace it with v' + v.v + '?');
        if (cur) { delete cur.final; audit(u.id, 'Replaced customer-approved v' + cur.v + ' with v' + v.v, v.req); }
        v.final = { by: u.id, t: nowStamp() };
        const r = owner;
        {
          r.hist.push({ t: nowStamp(), who: u.id, a: 'Customer approved v' + v.v + ' (final)', n: cur ? 'Replaces v' + cur.v : '' });
          notify([r.kam ?? '', r.lead ?? '', r.assignee ?? ''].filter((p) => p && own(PEOPLE, p)), { kind: 'quote', title: 'Customer approved: ' + modelCode(r) + ' v' + v.v, body: u.name + ' marked v' + v.v + ' as the customer-approved (final) version.', rm: r.id });
        }
        audit(u.id, 'Marked v' + v.v + ' customer approved (final)', v.req);
        return v;
      }, 220),

    reopen: (id, input) =>
      call('POST', '/api/requests/' + id + '/reopen', () => {
        const u = allow('request:reopen', 'Only R&D (the engineer or the head) and Costing can reopen a model');
        if (!input || typeof input !== 'object') throw new ApiError(400, 'Send the reopen details');
        const r = req(id);
        if (u.role === 'rnd' && r.assignee !== u.id) throw new ApiError(403, 'Only the engineer on this model can reopen it');
        if (u.role === 'lead' && !isHeadOf(u, r)) throw new ApiError(403, 'Only this request\'s R&D head can reopen it');
        needStatus(r, COSTABLE_STATUSES, 'reopen');
        costWork(u, r);
        if (!DB.versions.some((v) => v.model === r.model && v.shares?.length)) throw new ApiError(409, 'Only a model whose version was shared with the customer can be reopened');
        const reason = input?.reason;
        if (reason !== 'cost' && reason !== 'spec' && reason !== 'other') throw new ApiError(400, 'Pick a reason: cost improvement, spec change or other');
        const notes = typeof input.notes === 'string' ? input.notes.trim() : '';
        if (notes.length > 1000) throw new ApiError(400, 'Notes are up to 1000 characters');
        if (reason === 'other' && !notes) throw new ApiError(400, 'Say what the customer asked for');
        let targetCost: number | undefined;
        if (input.targetCost != null) {
          if (!seesCosts(u.role)) throw new ApiError(403, 'Only Costing enters the customer\'s target cost');
          const t = Number(input.targetCost);
          if (!Number.isFinite(t) || t <= 0 || t > 10_000_000) throw new ApiError(400, 'The target cost is a positive amount per set');
          targetCost = Math.round(t * 100) / 100;
        }
        const attachment = input.attachment ? storeFile(checkUpload(input.attachment, MAIL_TYPES, 'customer\'s mail'), u.id) : undefined;
        const o: Reopen = { id: 'RO-' + ++seq, t: nowStamp(), by: u.id, reason, notes, ...(targetCost != null ? { targetCost } : {}), ...(attachment ? { attachment } : {}), fromStatus: r.status };
        r.reopens = [...(r.reopens ?? []), o];
        r.status = 'REOPENED';
        const why = { cost: 'cost improvement', spec: 'spec change', other: 'other' }[reason];
        // The timeline is seen by every role: no target cost there (and notes are masked for non-Costing on the way out).
        // Costing's notes stay in the reopen record (masked for others); the shared timeline only gets the reason.
        r.hist.push({ t: o.t, who: u.id, a: 'Reopened for customer changes', n: why + (notes && !seesCosts(u.role) ? ': ' + notes.slice(0, 200) : '') });
        const to = [r.kam ?? '', r.lead ?? '', r.assignee ?? '', ...costingFor(r)].filter((p) => p && p !== u.id && own(PEOPLE, p));
        notify(to, { kind: 'reopen', title: 'Reopened: ' + modelCode(r), body: u.name + ' reopened it for customer changes (' + why + '). ' + (r.assignee ? PEOPLE[r.assignee].name : 'R&D') + ' revises the spec; previous versions stay frozen.', rm: r.id });
        audit(u.id, 'Reopened for customer changes (' + why + ')', id);
        if (targetCost != null) audit(u.id, 'Customer target cost recorded for ' + modelCode(r), id + ' · ₹' + targetCost.toLocaleString('en-IN') + ' per set', true);
        return out(r);
      }, 300),

    bomMaster: () =>
      call('GET', '/api/bom-master', () => { allow('bomMaster:read', 'Your role cannot open the BOM Master'); return bomView(); }, 220),

    fetchBomFromSap: () =>
      call('POST', '/api/bom-master/sap-sync', () => {
        const u = allow('bomMaster:write', 'Only the costing team fetches the BOM Master from SAP');
        let res: FetchResult;
        try { res = mergeSapFetch(DB.bomMaster, sapBomRows(), u.id, nowStamp()); }
        catch (e) { if (e instanceof BomFetchError) throw new ApiError(409, e.message); throw e; }
        DB.bomMaster = res.state;
        audit(u.id, 'Fetched the BOM Master from SAP', res.added + ' new, ' + res.changed + ' changed in SAP, ' + res.conflicts + ' corrections to recheck, ' + res.gone + ' no longer in SAP' + (res.skippedBlank + res.duplicates.length ? ', ' + (res.skippedBlank + res.duplicates.length) + ' SAP rows skipped' : ''));
        const { state: _s, ...counts } = res; // eslint-disable-line @typescript-eslint/no-unused-vars
        return { view: bomView(), ...counts };
      }, 900),

    saveBomCell: (item, col, value) =>
      call('PATCH', '/api/bom-master/' + encodeURIComponent(typeof item === 'string' ? item.slice(0, 60) : ''), () => {
        const u = allow('bomMaster:write', 'Only the costing team corrects the BOM Master');
        if (typeof item !== 'string' || typeof col !== 'string') throw new ApiError(400, 'Send the item number and the column');
        const before = DB.bomMaster;
        try { DB.bomMaster = applyBomEdit(DB.bomMaster, item, col, value, u.id, nowStamp()); }
        catch (e) { if (e instanceof BomEditError) throw new ApiError(e.status, e.message); throw e; }
        const row = DB.bomMaster.rows.find((r) => r.id === item)!;
        const last = DB.bomMaster.log[0];
        const changed = DB.bomMaster !== before;
        if (changed) audit(u.id, (last.kind === 'revert' ? 'Reverted to SAP: ' : last.kind === 'keep' ? 'Kept BOM Master correction after a SAP change: ' : 'Corrected BOM Master: ') + (BOM_COLUMNS.find((c) => c.key === col)?.label ?? col), item);
        return { row, entry: changed ? last : null };
      }, 160),

    resetDemo: () =>
      call('POST', '/api/admin/reset-demo', () => {
        // Demo convenience (palette and Admin): any signed-in user. A real API must restrict this to admins or drop it.
        me();
        DB = persist ? resetDB() : freshDB();
      }, 200),
  };
}
