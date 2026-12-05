/* The only door to data. Screens talk to an ApiClient; mock and HTTP implementations share this contract.
   Identity comes from the token returned by login(), never from arguments, so the HTTP client can drop in. */
import type {
  ActivityEntry, ActivityFilter, ApprovedPart, ApprovedSpec, AuditEvent, BrandSummary, ChangePoint, Chassis, Criteria, CriterionKey, CriticalComponent,
  CustomerRequest, FeaturePrices, FileMeta, LppMap, MdmList, Milestone, Model, NewPart, Person, PicSlot, PriceAdjustment, PartSlot, ReopenReason, SimilarHit,
  Notification, OutboxMail, Priority, QuoteInput, RateMode, RateSnapshot, Request, Scenario, SimPct, Spec, TbdMeta, Version, VersionSource, PriceMode,
} from '../domain/types';

import type { Item, ItemHit } from '../domain/itemMaster';
import type { CpPrice } from '../domain/cpLibrary';
import type { PrLine } from '../domain/pr';
import type { BomColumn, BomEdit, BomRow } from '../domain/bomMaster';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface LoginResult { user: Person; token: string }
/** A file picked in the browser, sent as a data URL (PDF or Excel for spec sheets; PDF, image or mail for customer mails). */
export interface UploadFile { name: string; type: string; dataUrl: string }
/** What the KAM logs: no models. The R&D engineer adds the models after the head allocates the request. */
export interface NewRequestInput { brand: string; summary: string; via?: string; head: string; due: string; priority: Priority; attachment?: UploadFile | null }
/** A model the engineer adds to a request. Criteria are Master data value ids; `ref` is an optional reference model with a BOM. */
export interface NewModelInput { name?: string; code?: string; criteria: Criteria; ref?: string | null }
export interface ReopenInput { reason: ReopenReason; notes: string; /** Costing only: the customer's target cost per set. */ targetCost?: number | null; attachment?: UploadFile | null }
export interface MdmState { lists: MdmList[]; critical: CriticalComponent[]; /** value id → number of models using it */ usage: Record<string, number> }
export interface MdmValueInput { id?: string; label: string; meta?: string; active?: boolean }
export interface CriticalInput { id?: string; label: string; slots: PartSlot[]; pc?: string; active?: boolean }
export type AdjustmentInput = Pick<PriceAdjustment, 'component' | 'pc' | 'dir' | 'unit' | 'amount' | 'from' | 'to' | 'reason'>;
export interface ImpactRow { model: string; code: string; brand: string; base: number; perSet: number; volume: number; total: number }
export interface AdjustmentImpact { id: string; models: number; perSet: number; total: number; rows: ImpactRow[] }
export interface AdjustmentState { list: PriceAdjustment[]; impacts: AdjustmentImpact[] }
export interface CommodityState { mode: RateMode; manual: RateSnapshot; manualFile: string | null; lastSync: string }
/** Spec edits by R&D. Every part is optional; lists replace the request's lists (costs and prices are kept by row id). */
export interface SpecPatch {
  fields?: Record<string, string>;
  changes?: ChangePoint[];
  parts?: NewPart[];
  tbd?: Record<string, TbdMeta | null>;
  /** "Fill spec from this model": these field keys were copied from this reference model. `overwrite` confirms
   *  replacing cells that were already filled (409 without it). */
  prefill?: { from: string; keys: string[]; overwrite?: boolean };
}
export interface CostEntries { cpCost?: Record<string, number | null>; partPrice?: Record<string, number | null> }
export interface SaveVersionInput {
  /** PR quarter the compressor was priced at ('' or absent = latest). The server prices with its own PR lines. */
  prQuarter?: string;
  /** Period priced for ("Q1 2027"); the server applies its own critical-component adjustments for it. */
  period?: string;
  input: QuoteInput;
  snap: RateSnapshot;
  lpp: LppMap;
  features: FeaturePrices;
  priceMode: PriceMode;
  total: number;
  material: number;
  source: VersionSource;
  basis: string;
  note: string;
}
export interface NewScenarioInput { name: string; pct: SimPct; models: string[] }
/** The BOM Master as served: SAP's columns, every row (SAP value + correction per cell) and the edit history. */
export interface BomMasterView { columns: BomColumn[]; rows: BomRow[]; lastFetch: string | null; lastFetchBy: string | null; log: BomEdit[]; /** Running on the made-up sample, not Amber's SAP rows. */ sample: boolean }
export interface BomFetchResult { view: BomMasterView; added: number; changed: number; conflicts: number; gone: number; back: number; caughtUp: number; skippedBlank: number; duplicates: string[] }
export interface BomCellSaved { row: BomRow; /** The history entry written, or null when nothing changed. */ entry: BomEdit | null }
export interface ModelMaster { models: Model[]; timelines: Record<string, Milestone[]> }

export interface ApiClient {
  /** POST /api/auth/login */
  login(userId: string): Promise<LoginResult>;
  /** GET /api/requests — internal rows, change-point costs and part prices only for Costing */
  requests(): Promise<Request[]>;
  /** GET /api/customer-requests — customer requests as logged (models are on the request-models) */
  customerRequests(): Promise<CustomerRequest[]>;
  /** POST /api/requests — logs a customer request with no models (KAM, Costing, heads) */
  createRequest(data: NewRequestInput): Promise<CustomerRequest>;
  /** PATCH /api/customer-requests/:id/allocate — the request's head allocates it to an engineer in the team */
  allocateRequest(groupId: string, assignee: string): Promise<CustomerRequest>;
  /** POST /api/customer-requests/:id/models — the allocated engineer adds models (each gets its own spec, status and costing) */
  addModels(groupId: string, models: NewModelInput[]): Promise<Request[]>;
  /** GET /api/files/:id — an attachment (customer spec sheet or mail); people on the request and Costing */
  file(id: string): Promise<{ meta: FileMeta; dataUrl: string }>;
  /** GET /api/mdm — criteria lists and critical components (Costing, Admin, R&D heads and engineers) */
  mdm(): Promise<MdmState>;
  /** PUT /api/mdm/:key/values — add or edit a value (Costing, Admin); audit-logged */
  saveMdmValue(key: CriterionKey, v: MdmValueInput): Promise<MdmState>;
  /** DELETE /api/mdm/:key/values/:id — only a value no model uses (409 otherwise; deactivate it instead) */
  deleteMdmValue(key: CriterionKey, id: string): Promise<MdmState>;
  /** PUT /api/mdm/critical — add or edit a critical component (Costing, Admin) */
  saveCritical(c: CriticalInput): Promise<MdmState>;
  /** DELETE /api/mdm/critical/:id */
  removeCritical(id: string): Promise<MdmState>;
  /** PUT /api/models/:id/criteria — tag a model with criteria (dropdown values only) */
  saveModelCriteria(modelId: string, criteria: Criteria): Promise<Model>;
  /** POST /api/models/similar — existing models with a BOM scored by matching criteria; last quote for Costing only */
  similarModels(criteria: Criteria, opts?: { exclude?: string; costedOnly?: boolean; limit?: number }): Promise<SimilarHit[]>;
  /** GET /api/models/:id/spec — a reference model's customer spec rows (no internal rows, no prices) */
  referenceSpec(modelId: string): Promise<Spec>;
  /** POST /api/requests/:rmId/change-requests — Costing asks R&D to change a spec cell (a pinned remark) */
  requestSpecChange(id: string, input: { key: string; text: string }): Promise<Request>;
  /** GET /api/activity — revisions, approvals, costing versions, shares, reopens and remarks; no prices for non-Costing */
  activity(filter?: ActivityFilter): Promise<ActivityEntry[]>;
  /** GET /api/costing/adjustments — critical-component price adjustments with their impact (Costing only) */
  adjustments(): Promise<AdjustmentState>;
  /** POST /api/costing/adjustments */
  saveAdjustment(input: AdjustmentInput): Promise<PriceAdjustment>;
  /** POST /api/costing/adjustments/:id/cancel — stays in the history */
  cancelAdjustment(id: string): Promise<PriceAdjustment>;
  /** POST /api/costing/versions/:id/final — "Customer approved (final)"; one per model (409 unless `replace`) */
  markFinal(versionId: string, replace?: boolean): Promise<Version>;
  /** POST /api/requests/:rmId/reopen — R&D (engineer or head) and Costing; sends the model back to R&D */
  reopen(id: string, input: ReopenInput): Promise<Request>;
  /** PATCH /api/requests/:rmId/allocate (the request's R&D head only; engineer must be in the head's team) */
  allocate(id: string, assignee: string): Promise<Request>;
  /** PATCH /api/requests/:rmId/costing-owner — the Costing Manager allocates (or reallocates, or keeps) an approved model
   *  for costing; `coster` is someone in the costing team. A Costing Team member then sees only their own models. */
  allocateCosting(id: string, coster: string): Promise<Request>;
  /** GET /api/bom-master — the BOM Master (Costing, R&D, Admin; not the KAM) */
  bomMaster(): Promise<BomMasterView>;
  /** POST /api/bom-master/sap-sync — fetch the BOM items from SAP again. Corrections are never overwritten (Costing) */
  fetchBomFromSap(): Promise<BomFetchResult>;
  /** PATCH /api/bom-master/:item — correct one cell; SAP's value is kept beside it. Back to SAP's value = revert (Costing) */
  saveBomCell(item: string, col: string, value: string): Promise<BomCellSaved>;
  /** PUT /api/requests/:id/spec (assigned R&D only; writes the spec log) */
  saveSpec(id: string, patch: SpecPatch): Promise<Request>;
  /** PUT /api/requests/:id/spec/internal (Costing only; the internal costing summary rows) */
  saveInternal(id: string, fields: Record<string, string>): Promise<Request>;
  /** PUT /api/costing/:id/entries — Costing's cost for manual change points and price for new parts (null clears) */
  saveCostEntries(id: string, e: CostEntries): Promise<Request>;
  /** PUT /api/requests/:id/pictures/:slot (assigned R&D only; image as a data URL, or null to remove) */
  uploadPicture(id: string, slot: PicSlot, dataUrl: string | null): Promise<Request>;
  /** GET /api/sap/items?q= — SAP item master search by description (no prices) */
  searchItemMaster(description: string): Promise<ItemHit[]>;
  /** GET /api/sap/items/:partCode — one SAP material (no prices); 404 when unknown */
  getItem(partCode: string): Promise<Item>;
  /** POST /api/requests/:rmId/parts/recheck — re-match the New Part List against SAP. Informational: never blocks anything. */
  recheckParts(id: string): Promise<Request>;
  /** POST /api/requests/:id/submit */
  submitSpec(id: string): Promise<Request>;
  /** POST /api/requests/:id/approve | /return (lead only; return needs a note; approve needs a complete spec) */
  decide(id: string, ok: boolean, note: string): Promise<Request>;
  /** POST /api/costing/:id/start (APPROVED → COSTING) */
  startCosting(id: string, source: VersionSource): Promise<Request>;
  /** GET /api/chassis/:code */
  chassis(code: string): Promise<Chassis>;
  /** GET /api/models — model master (Schedule tab) and development timelines */
  models(): Promise<ModelMaster>;
  /** PUT /api/models/:id/timeline (lead, R&D) */
  saveTimeline(modelId: string, ms: Milestone[]): Promise<Milestone[]>;
  /** GET /api/parts — approved-parts master (no prices) */
  parts(): Promise<ApprovedPart[]>;
  /** GET /api/commodities?source=aicm|manual */
  commodities(mode: RateMode): Promise<CommodityState>;
  /** POST /api/integrations/aicm/sync */
  syncAICM(): Promise<{ synced: number; lastSync: string }>;
  /** PUT /api/commodities/manual */
  saveManual(values: Partial<RateSnapshot>): Promise<RateSnapshot>;
  /** POST /api/commodities/manual/upload */
  uploadManual(fileName: string): Promise<RateSnapshot>;
  /** GET /api/costing/feature-prices */
  featurePrices(): Promise<FeaturePrices>;
  /** PUT /api/costing/feature-prices (Costing only) */
  saveFeaturePrices(p: Partial<FeaturePrices>): Promise<FeaturePrices>;
  /** POST /api/costing/:reqId/versions (freezes the spec, change points, parts, rates and prices) */
  saveVersion(reqId: string, payload: SaveVersionInput): Promise<Version>;
  /** GET /api/costing/versions */
  versions(): Promise<Version[]>;
  /** GET /api/sap/bom/:modelCode */
  sapBom(modelCode: string): Promise<Model>;
  /** GET /api/sap/lpp?material=a,b,c — latest purchase prices for part codes (unknown codes are left out) */
  sapLpp(materials: string[]): Promise<LppMap>;
  /** GET /api/simulations */
  scenarios(): Promise<Scenario[]>;
  /** POST /api/simulations */
  saveScenario(sc: NewScenarioInput): Promise<Scenario>;
  /** POST /api/mail/send — To and CC lists (validated); subject and body come from the quotation template; logged to the Outbox */
  /** `omit`: customer-sheet field keys Costing unticked (left out of the attachment); at least one field is sent. */
  sendMail(versionId: string, input: { to: string[]; cc: string[]; omit?: string[] }): Promise<Version>;
  /** POST /api/requests/:rmId/remarks — notifies everyone on the request; Costing's money remarks stay Costing-only */
  addRemark(id: string, input: { text: string; key?: string; priv?: boolean }): Promise<Request>;
  /** GET /api/notifications — the signed-in user's bell */
  notifications(): Promise<Notification[]>;
  /** POST /api/notifications/read */
  markRead(ids: string[] | 'all'): Promise<Notification[]>;
  /** POST /api/requests/:rmId/seen — clears the "Changed" badge for this user */
  markSeen(id: string): Promise<Request>;
  /** GET /api/costing/change-point-prices — the change point price library (Costing only) */
  cpLibrary(): Promise<CpPrice[]>;
  /** GET /api/costing/pr-lines — Purchase Requisition lines (Costing only) */
  prLines(): Promise<PrLine[]>;
  /** POST /api/costing/pr-lines — add a PR line (Costing only; used by "Simulate spike") */
  addPrLine(input: Omit<PrLine, 'id'>): Promise<PrLine>;
  /** DELETE /api/costing/pr-lines?test=1 — remove demo test lines (Costing only); returns how many */
  removeTestPrLines(): Promise<number>;
  /** GET /api/brands — brands with their models and approved-spec counts (KAM, heads, Costing) */
  brands(): Promise<BrandSummary[]>;
  /** GET /api/brands/models/:id/specs — approved specs, newest first; quote totals for Costing only */
  brandSpecs(modelId: string): Promise<ApprovedSpec[]>;
  /** GET /api/outbox — every mock email; quotation bodies only for Costing */
  outbox(): Promise<OutboxMail[]>;
  /** GET /api/audit */
  audit(): Promise<AuditEvent[]>;
  /** POST /api/admin/reset-demo — demo-only: restore the seed data */
  resetDemo(): Promise<void>;
}

export type { Spec };
