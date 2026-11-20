/* The only door to data. Screens talk to an ApiClient; mock and HTTP implementations share this contract.
   Identity comes from the token returned by login(), never from arguments, so the HTTP client can drop in. */
import type {
  ApprovedPart, ApprovedSpec, AuditEvent, BrandSummary, ChangePoint, Chassis, FeaturePrices, LppMap, Milestone, Model, NewPart, Person, PicSlot,
  Notification, OutboxMail, Priority, QuoteInput, RateMode, RateSnapshot, Request, Scenario, SimPct, Spec, TbdMeta, Version, VersionSource, PriceMode,
} from '../domain/types';

import type { Item, ItemHit } from '../domain/itemMaster';
import type { CpPrice } from '../domain/cpLibrary';
import type { PrLine } from '../domain/pr';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface LoginResult { user: Person; token: string }
/** One customer request can carry several models; each becomes a request-model with its own spec and status. */
export interface NewRequestInput { models: string[]; head: string; via: string; due: string; priority: Priority; note: string }
export interface CommodityState { mode: RateMode; manual: RateSnapshot; manualFile: string | null; lastSync: string }
/** Spec edits by R&D. Every part is optional; lists replace the request's lists (costs and prices are kept by row id). */
export interface SpecPatch {
  fields?: Record<string, string>;
  changes?: ChangePoint[];
  parts?: NewPart[];
  tbd?: Record<string, TbdMeta | null>;
}
export interface CostEntries { cpCost?: Record<string, number | null>; partPrice?: Record<string, number | null> }
export interface SaveVersionInput {
  /** PR quarter the compressor was priced at ('' or absent = latest). The server prices with its own PR lines. */
  prQuarter?: string;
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
export interface ModelMaster { models: Model[]; timelines: Record<string, Milestone[]> }

export interface ApiClient {
  /** POST /api/auth/login */
  login(userId: string): Promise<LoginResult>;
  /** GET /api/requests — internal rows, change-point costs and part prices only for Costing */
  requests(): Promise<Request[]>;
  /** POST /api/requests — returns the new request-models (one per model, ids REQ-…-M1, -M2…) */
  createRequest(data: NewRequestInput): Promise<Request[]>;
  /** PATCH /api/requests/:rmId/allocate (the request's R&D head only; engineer must be in the head's team) */
  allocate(id: string, assignee: string): Promise<Request>;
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
  sendMail(versionId: string, input: { to: string[]; cc: string[] }): Promise<Version>;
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
