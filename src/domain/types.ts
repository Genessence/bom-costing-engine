/* Domain types for BOM Costing. The spec sheet, chassis master and model master follow Amber's
   "SAC INV Specs" and "Schedule" templates (docs/amber/Sample_spec_sheet.xlsx). */

export type MatCode = 'CU' | 'AL' | 'PL' | 'RF' | 'CP' | 'ST';
export type CommodityCode = MatCode | 'FX';
/** Weight buckets (compressor is priced per unit, so it has no weight). */
export type WeightCode = 'CU' | 'AL' | 'ST' | 'PL' | 'RF';
export type RateMode = 'aicm' | 'manual';
export type PriceMode = 'lpp' | 'avg';
export type RoleId = 'kam' | 'lead' | 'rnd' | 'costmgr' | 'costing' | 'admin';
export type ModuleId =
  | 'home' | 'requests' | 'spec' | 'models' | 'costing' | 'commodities' | 'simulation'
  | 'bom' | 'bomMaster' | 'history' | 'library' | 'admin' | 'brands' | 'outbox' | 'mdm' | 'activity';

export type CommodityStructure = 'lme' | 'fx' | 'domestic' | 'polymer' | 'import' | 'flat';

export interface Commodity {
  code: CommodityCode;
  name: string;
  index: string;
  src: string;
  unit: string;
  cur: number;
  q1: number;
  q2: number;
  q3: number;
  hist: number[];
  structure: CommodityStructure;
  premium?: number;
  conv?: number;
  convLabel?: string;
  spread?: number;
  freight?: number;
  compounding?: number;
  bcd?: number;
  aidc?: number;
  sws?: number;
  clearing?: number;
  igst?: number;
  hsn?: string;
}

/** Commodity index values used for a costing (one number per commodity). */
export type RateSnapshot = Record<CommodityCode, number>;

/** Chassis are not tied to tonnage: an 18K and a 22K model can share i2. `s` scales mouldings, sheet metal and fins. */
export interface IduChassis { code: string; label: string; width: number; widthKnown: boolean; s: number }
export interface OduChassis { code: string; label: string; fan: number; s: number }
export type Chassis = IduChassis | OduChassis;

export type Zone =
  | 'coil' | 'fan' | 'body' | 'louver' | 'plate' | 'pcb' | 'cabinet' | 'base' | 'comp' | 'pipe';

/** Where a material line's weight comes from: the chassis scale, or a coil/pipe calculation from the spec. */
export type WeightSource = 'chassis' | 'evap' | 'cond' | 'pipes' | 'charge';
interface BomLineBase { pc: string; name: string; zone: Zone }
export interface MatLine extends BomLineBase { type: 'mat'; m: WeightCode; kg: number; scrap: number; proc: number; from?: WeightSource }
export interface CompressorLine extends BomLineBase { type: 'cp' }
/** Bought-out line. `slot` links it to a part-code field on the spec; `when` limits it to some specs. */
export interface BoughtOutLine extends BomLineBase {
  type: 'bo'; lpp: number; avg: number; slot?: PartSlot; when?: 'eev' | 'capillary' | 'heatcool';
}
export type BomLine = MatLine | CompressorLine | BoughtOutLine;

export interface Overheads {
  assembly: { IDU: number; ODU: number };
  freightPct: number;
  warrantyPct: number;
  marginPct: number;
  contingency: { label: string; amount: number; lotQty: number; capPct: number };
}

export type UnitType = 'Inverter Cool only' | 'Inverter Heat & Cool';
export type KRating = '9K' | '12K' | '18K' | '22K' | '24K';

/** Change point: something that differs from the base model. Auto rows come from the spec; manual rows are added by R&D. */
export interface ChangePoint { id: string; label: string; from: string; to: string; cost?: number | null }
/** New part that the base model does not have. `price` is set by Costing; otherwise the SAP LPP of `pc` is used. */
export type PartMatch = 'matched' | 'code' | 'unmatched' | 'unknown-code';
export type PartMaterial = 'Copper' | 'Aluminium' | 'Steel' | 'Plastic' | 'Other';
export interface NewPart {
  id: string; pc: string; desc: string; make: string; qty: number; price?: number | null;
  /** R&D's physical description, used to estimate a cost when the part isn't in the SAP item master. */
  size?: string; blank?: string; weight?: number | null; material?: PartMaterial | '';
  /** Who entered the tentative price and when (Costing only, with `price`). */
  priceBy?: string; priceAt?: string;
  /** Result of the last SAP item-master check (set by the server). Never blocks submit, approve or costing. */
  match?: PartMatch; matchName?: string; checkedAt?: string;
}

export interface CoilDefaults {
  evRows: string; evHp: number; evLen: number; evFpi: number; evWall: number;
  cdRows: string; cdHp: number; cdLen: string; cdFpi: number; cdWall: number;
  liqDia: number; gasDia: number; svc: string;
}

export interface Model {
  id: string;
  brand: string;
  series: string;
  name: string;
  code: string;
  /** K-rating naming: 12K = 1.0T, 18K = 1.5T, 22K = 2.0T. Blank on an R&D-added model with no capacity picked. */
  k: KRating | '';
  tr: number;
  star: number;
  iseer: number;
  type: UnitType;
  /** Rated cooling capacity, full load (W). */
  capFL: number;
  idu: string;
  odu: string;
  /** Compressor model code (GMCC KSN…). */
  compressor: string;
  /** Base model id (an Amber CBU model). null for base models and for specs with no base picked. */
  base: string | null;
  /** "With cost impact" features set to Yes. */
  features: FeatureKey[];
  /** Default change points and new parts that a request for this model starts with. */
  changes: ChangePoint[];
  parts: NewPart[];
  /** Coil rows, hairpins, length and wall; the copper weight is calculated from these. */
  coil: CoilDefaults;
  /** Row number in Amber's Schedule tab, for the 6 Amber CBU rows. */
  scheduleRow?: number;
  /** Criteria tags (Master data value ids), used by the similar-model finder. */
  criteria: Criteria;
  /** Added by an R&D engineer on a request (no SAP BOM of its own). Seed models have a BOM. */
  custom?: boolean;
}

/* ----- Master data (criteria lists) ----- */
export type CriterionKey = 'capacity' | 'star' | 'type' | 'tech' | 'iduCh' | 'oduCh' | 'compressor' | 'ifm' | 'ofm';
/** Criterion → Master data value id. Every criterion is optional. */
export type Criteria = Partial<Record<CriterionKey, string>>;
export interface MdmValue { id: string; label: string; /** Shown alongside, e.g. tonnage for a capacity. */ meta?: string; active: boolean }
export interface MdmList { key: CriterionKey; label: string; values: MdmValue[] }
/** A critical component (controller, motors, compressor…): a category of part slots, or one part code. */
export interface CriticalComponent { id: string; label: string; slots: PartSlot[]; pc?: string; active: boolean }

/* ----- price adjustments on critical components (Costing only) ----- */
export interface PriceAdjustment {
  id: string;
  /** Critical component id; `pc` narrows it to one part code. */
  component: string;
  pc?: string;
  dir: 'up' | 'down';
  unit: 'inr' | 'pct';
  /** Positive amount: ₹ per unit or percent. */
  amount: number;
  /** Effective months, YYYY-MM, inclusive. */
  from: string;
  to: string;
  reason: string;
  by: string;
  t: string;
  /** Cancelled adjustments stay in the history. */
  cancelled?: { by: string; t: string };
}
/** An adjustment resolved for one pricing period, as the engine applies it. */
export interface AdjustRule { id: string; label: string; slots: PartSlot[]; pc?: string; unit: 'inr' | 'pct'; /** Signed: ₹ per unit or percent. */ value: number }

/* ----- files (customer spec sheets, customer mails) ----- */
export interface FileMeta { id: string; name: string; type: string; size: number; t: string; by: string }

/** A customer request as the KAM logs it: no models yet. R&D adds the models; each one becomes a request-model. */
export interface CustomerRequest {
  id: string;
  kam: string;
  brand: string;
  summary: string;
  via: string;
  received: string;
  due: string;
  priority: Priority;
  /** The R&D head it is routed to. */
  lead: string;
  /** The engineer the head allocated it to. */
  assignee: string | null;
  /** NEW (head to allocate) → AWAITING (engineer to add models) → ACTIVE (models added; each model has its own status). */
  status: 'NEW' | 'AWAITING' | 'ACTIVE';
  attachment?: FileMeta;
  hist: HistEntry[];
}

export interface Person { id: string; name: string; role: RoleId; title: string; tone: string }
export interface Role { label: string; can: string; modules: ModuleId[] }
/** An R&D team: one head and the engineers the head allocates models to. */
export interface Team { id: string; name: string; head: string; members: string[]; focus: string }

/* ----- spec sheet template ----- */
export type FieldKind = 'text' | 'num' | 'choice' | 'yn' | 'yno' | 'computed' | 'part';
export type PartSlot = 'ctlIdu' | 'ctlOdu' | 'cp' | 'ifm' | 'ofm' | 'eev' | 'rv' | 'svc';
export interface FieldDef {
  k: string;
  label: string;
  kind: FieldKind;
  /** Amber's column-B group label and column-D sub-label, used for import/export. */
  xl: { b?: string; d?: string };
  unit?: string;
  options?: string[];
  required?: boolean;
  slot?: PartSlot;
  /** Description/make/model fields that a part-code pick fills in. */
  fills?: { slot: PartSlot; from: 'desc' | 'make' | 'model' };
  /** Only shown for Heat & Cool models, or only when the expansion device is an EEV. */
  showIf?: 'heatcool' | 'eev';
  /** Placeholder text for the input. */
  hint?: string;
}
export type SectionKind = 'fields' | 'pictures' | 'base';
export interface SpecSectionDef {
  id: string;
  title: string;
  kind: SectionKind;
  rows: FieldDef[];
  /** Internal costing section: Costing only, always stripped from the customer sheet. */
  internal?: boolean;
  /** Stripped from the customer sheet and customer export (base model, change points, new parts). */
  customerHidden?: boolean;
}
export type Spec = Record<string, string>;
export type PicSlot = 'idu' | 'odu' | 'remote';
export interface TbdMeta { owner: string; due: string }

export type FeatureKey = 'PM25' | 'PM03' | 'PM01' | 'CHAR' | 'AVC' | 'BLR' | 'BCE' | 'BCC' | 'WIFI' | 'VOICE' | 'PLASMA';
export type FeaturePrices = Record<FeatureKey, number>;

export interface ApprovedPart {
  pc: string;
  slot: PartSlot;
  make: string;
  model: string;
  desc: string;
  /** Compressor only: cost factor applied to the landed compressor rate (by displacement). */
  cpFactor?: number;
}
export interface LppRecord { lpp: number; avg: number; on: string }
export type LppMap = Record<string, LppRecord>;

export type Status =
  | 'NEW' | 'AWAITING' | 'ALLOCATED' | 'RND' | 'RETURNED' | 'REOPENED' | 'SUBMITTED' | 'APPROVED' | 'COSTING' | 'COSTED' | 'SENT';
export type Priority = 'High' | 'Medium' | 'Low';

export interface HistEntry { t: string; who: string; a: string; n: string }
export interface SpecLogEntry { t: string; who: string; k: string; from: string | number; to: string | number }
/** A submitted spec, frozen. Customer-facing rows plus the base model, change points and new parts; never internal rows or prices. */
export interface Revision { n: number; t: string; by: string; spec: Spec; changes: ChangePoint[]; parts: NewPart[]; note?: string }
/** A remark on a model, optionally pinned to a spec cell. `priv` remarks (Costing only) never reach other roles. */
export interface Remark { id: string; t: string; who: string; text: string; key?: string; priv?: boolean; /** Costing asked R&D to change this cell. */ change?: boolean }
export interface Notification { id: string; to: string; t: string; title: string; body: string; rm: string; key?: string; read: boolean; kind: 'submit' | 'remark' | 'allocate' | 'decide' | 'quote' | 'spike' | 'edit' | 'reopen' | 'change'; /** Fields counted in a coalesced 'edit' notification. */ keys?: string[] }
export interface OutboxMail {
  id: string; t: string; from: string; to: string[]; cc: string[]; subject: string; body: string;
  attachment?: { name: string; rows: number }; rm?: string; kind: 'submit' | 'quote' | 'remark' | 'spec-change';
  /** Quotation emails carry prices: other roles see only that one was sent. */
  costing?: boolean;
}

export interface SeedRequest {
  /** Who logged it (the KAM who gets the submit emails). */
  kam?: string;
  /** Request-model id: `${group}-M${n}`. Each model on a customer request has its own spec, status and costing. */
  id: string;
  /** The customer request this model belongs to (REQ-2611-024). */
  group: string;
  /** 1-based position of the model on the request. */
  n: number;
  model: string;
  received: string;
  due: string;
  status: Status;
  priority: Priority;
  /** The R&D head the KAM routed the request to. Only this head can allocate and approve its models. */
  lead: string | null;
  assignee: string | null;
  /** Who in Costing the Costing Manager allocated this model to (may be the manager). Unset until allocated.
   *  A Costing Team member sees and works only on the models allocated to them. */
  coster?: string | null;
  via: string;
  note: string;
}
export interface Request extends SeedRequest {
  spec: Spec;
  changes: ChangePoint[];
  parts: NewPart[];
  tbd: Record<string, TbdMeta>;
  pics: Partial<Record<PicSlot, string>>;
  /** For roles that can't see the internal rows: only whether the coil walls differ from Costing's summary (no values), so the check still runs. */
  ref?: { evWall?: number | null; cdWall?: number | null; evMismatch?: boolean; cdMismatch?: boolean };
  specLog: SpecLogEntry[];
  hist: HistEntry[];
  versions: string[];
  revisions: Revision[];
  remarks: Remark[];
  /** Per viewer (filled by the API): the latest revision this user has opened. Drives the "Changed" badge. */
  seenRev?: number;
  /** Spec cells copied from a reference model: key → reference model id. Cleared when R&D edits the cell. */
  prefill?: Record<string, string>;
  /** "Reopen for customer changes" events. `targetCost` is Costing only. */
  reopens?: Reopen[];
  /** Filled by the API for every role (no prices): versions of this model emailed to the customer, and the final one. */
  shared?: { v: number; t: string; mailId?: string; to: string }[];
  final?: { v: number; t: string; by: string; req: string };
}
export type ReopenReason = 'cost' | 'spec' | 'other';
export interface Reopen { id: string; t: string; by: string; reason: ReopenReason; notes: string; targetCost?: number; attachment?: FileMeta; fromStatus: Status }

/* ----- development timeline (Schedule tab) ----- */
export interface Milestone { name: string; date: string; done: boolean }

export type VersionSource = 'AICM' | 'Manual';
export interface SeedVersion {
  model: string;
  req: string;
  v: number;
  quarter: string;
  basis: string;
  on: string;
  /** When it was saved (date and time), for ordering in the activity log. */
  t?: string;
  by: string;
  source: VersionSource;
  status: 'SENT' | 'DRAFT';
  note: string;
}
/** Everything the engine needs to reproduce a quote, frozen into a version. */
export interface QuoteInput { spec: Spec; changes: ChangePoint[]; parts: NewPart[] }
export interface Version extends SeedVersion {
  id: string;
  snap: RateSnapshot;
  input: QuoteInput;
  lpp: LppMap;
  features: FeaturePrices;
  priceMode: PriceMode;
  total: number;
  material: number;
  sentTo: string;
  /** Compressor PR rates frozen with the version (absent on versions priced from the landed rate). */
  pr?: Record<string, number>;
  prQuarter?: string;
  /** The period priced for (e.g. "Q1 2027") and the critical-component adjustments applied for it. */
  period?: string;
  adj?: AdjustRule[];
  /** Every time this version was emailed to the customer (Outbox mail id). */
  /** Each time it went to the customer; `omit` = customer-sheet fields Costing chose not to send that time. */
  shares?: { t: string; mailId?: string; to: string; omit?: string[] }[];
  /** Marked "Customer approved (final)" by Costing. One per model. */
  final?: { by: string; t: string };
}

export type SimPct = Record<CommodityCode, number>;
export interface Scenario { id: string; name: string; pct: SimPct; models: string[]; by: string; on: string }

export interface AuditEvent { t: string; who: string; a: string; obj: string; /** Costing-only entry (never sent to other roles). */ costing?: boolean }
export interface MailRecord { t: string; to: string; ver: string }

/* ----- engine outputs ----- */
export interface LandedStep { label: string; value: number; unit: string; excluded?: boolean }
export interface Landed { code: CommodityCode; steps: LandedStep[]; value: number; unit: string }
export type LandedRates = Record<MatCode, number>;

export interface CostLine {
  unit: 'IDU' | 'ODU';
  pc: string;
  name: string;
  type: BomLine['type'];
  m?: WeightCode;
  kg: number;
  cost: number;
  lpp: number;
  avg: number;
  zone: Zone;
  from?: WeightSource;
  /** Bought-out priced from the chassis default because the spec has no part code. */
  estimated?: boolean;
  partCode?: string;
  cpFactor?: number;
  /** Compressor priced from its Purchase Requisition rate. */
  prRate?: boolean;
  /** Critical-component price adjustment applied to this line: `cost = base + delta`. */
  adj?: { base: number; delta: number; label: string; id: string };
}
export type Weights = Record<WeightCode, number>;
export type ByMaterial = Record<WeightCode | 'CP' | 'BO', number>;

export interface CoilCopper { kgPerM: number; kg: number; hp: number; lenMm: number; od: number; wall: number }
export interface CopperBreakdown { evap: CoilCopper; cond: CoilCopper; liquid: CoilCopper; gas: CoilCopper }

export interface ChassisResult {
  lines: CostLine[];
  material: number;
  byMat: ByMaterial;
  weights: Weights;
  copper: CopperBreakdown;
  /** Spec keys the engine had to borrow from the base model because the spec was blank or TBD. */
  borrowed: string[];
  /** Spec keys with no usable value on the spec or the base model: priced as zero, shown as a warning. */
  missing: string[];
}
export interface ChangeRow extends ChangePoint { auto: boolean; effect: number; priced: boolean; k?: string }
/** Price order for a new part: last buying price (LPP) when the code has one, else Costing's tentative price, else a weight estimate. */
export interface PartRow extends NewPart { unitPrice: number; cost: number; source: 'lpp' | 'tentative' | 'estimate' | 'missing'; adj?: { base: number; delta: number; label: string; id: string } }
export interface FeatureRow { k: FeatureKey; label: string; cost: number }

export interface QuoteOptions {
  priceMode?: PriceMode;
  noCont?: boolean;
  /** Costing's cost entries for manual change points (by id) and prices for new parts (by id), for this quote. */
  cpCost?: Record<string, number>;
  partPrice?: Record<string, number>;
}
export interface QuoteCtx {
  snap: RateSnapshot; lpp: LppMap; features: FeaturePrices;
  /** Compressor PR rate per part code for the chosen quarter (Costing only). When set, a compressor with a PR rate
      is priced from it instead of the landed-rate × factor model. */
  pr?: Record<string, number>;
  /** The quarter `pr` comes from, for labels. */
  prQuarter?: string;
  /** Critical-component price adjustments for the period being priced (Costing only). */
  adj?: AdjustRule[];
  period?: string;
}
export interface CostResult {
  base: ChassisResult;
  self: ChassisResult;
  baseModel: string | null;
  lines: CostLine[];
  changeRows: ChangeRow[];
  partRows: PartRow[];
  featureRows: FeatureRow[];
  baseCost: number;
  changeTotal: number;
  partsTotal: number;
  featureTotal: number;
  material: number;
  assembly: number;
  freight: number;
  warranty: number;
  contingency: number;
  contRaw: number;
  contCap: number;
  cost: number;
  margin: number;
  total: number;
  byMat: ByMaterial;
  weights: Weights;
  R: LandedRates;
}

/* ----- Brands tab ----- */
export interface BrandModel { id: string; code: string; name: string; series: string; approved: number; latest: string | null }
export interface BrandSummary { brand: string; models: BrandModel[]; approved: number }
/** An approved spec of a brand model. `quote` is Costing only and never sent to other roles. */
export interface ApprovedSpec { rm: string; group: string; approvedOn: string; approvedBy: string; engineer: string | null; status: Status; request: Request; quote?: { v: number; total: number; quarter: string; sentTo: string } }

/* ----- activity log ----- */
export type ActivityKind = 'request' | 'allocate' | 'models' | 'revision' | 'approval' | 'return' | 'costing' | 'share' | 'final' | 'reopen' | 'remark';
export interface ActivityEntry {
  id: string; t: string; who: string; kind: ActivityKind; brand: string; model: string; modelCode: string;
  group: string; rm?: string; title: string; detail?: string; link: string; mailId?: string;
}
export interface ActivityFilter { brand?: string; model?: string; /** With `model`: also the request-level events (logged, allocated, models added) of this customer request. */ group?: string; from?: string; to?: string; kinds?: ActivityKind[] }

/* ----- similar-model finder ----- */
export interface SimilarHit {
  id: string; code: string; name: string; brand: string;
  ticks: Partial<Record<CriterionKey, boolean>>; score: number; of: number;
  hasBom: boolean; lastCosted: string | null;
  /** Costing only. */
  lastQuote?: { v: number; total: number; on: string };
}
