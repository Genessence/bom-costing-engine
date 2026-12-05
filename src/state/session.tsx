/* Session (user, rate-source mode) + a client-side cache of what the API returned.
   All data enters through `api`; screens never touch the mock DB. */
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, type AdjustmentState, type CommodityState, type MdmState } from '../api';
import { nextQuarter, pricePeriods, rulesFor } from '../domain/adjust';
import { can, isCosting } from '../domain/permissions';
import { snapshotFrom } from '../domain/engine';
import type { CpPrice } from '../domain/cpLibrary';
import { quartersOf, ratesFor, type PrLine } from '../domain/pr';
import { useUiState } from './uiMemory';
import { COMMODITIES, FEATURE_PRICES, MODELS, QUARTER_BASIS, TODAY } from '../domain/seed';
import type {
  ApprovedPart, AuditEvent, CustomerRequest, FeaturePrices, LppMap, Model, Notification, Person, QuoteCtx, RateMode, RateSnapshot, Request, Scenario, Version,
} from '../domain/types';
import { registerModels } from '../domain/modelRegistry';

export interface Data {
  requests: Request[];
  versions: Version[];
  scenarios: Scenario[];
  audit: AuditEvent[];
  com: CommodityState | null;
  /** Approved-parts master (no prices). */
  parts: ApprovedPart[];
  /** SAP LPP for every part code in use. Costing only. */
  lpp: LppMap;
  /** Feature adder prices. Costing only. */
  features: FeaturePrices | null;
  /** The signed-in user's bell. */
  notifs: Notification[];
  /** Change point price library. Costing only. */
  cpLib: CpPrice[];
  /** Purchase Requisition lines. Costing only. */
  prLines: PrLine[];
  /** Customer requests as logged (a request with no models yet only exists here). */
  groups: CustomerRequest[];
  /** Model master: seeded models and the ones R&D added (registered for lookups by id). */
  catalog: Model[];
  /** Criteria master data and critical components (Costing, Admin, R&D). */
  mdm: MdmState | null;
  /** Critical-component price adjustments and their impact (Costing only). */
  adj: AdjustmentState | null;
}
const EMPTY: Data = { requests: [], versions: [], scenarios: [], audit: [], com: null, parts: [], lpp: {}, features: null, notifs: [], cpLib: [], prLines: [], groups: [], catalog: [], mdm: null, adj: null };
export const SEED_MANUAL = Object.fromEntries(COMMODITIES.map((c) => [c.code, c.q3])) as RateSnapshot;

interface Session {
  user: Person | null;
  mode: RateMode;
  data: Data;
  /** Rates snapshot in force right now (AICM q3 or manual). */
  snap: RateSnapshot;
  manual: RateSnapshot;
  basisLabel: string;
  /** What the engine needs to price anything right now. */
  ctx: QuoteCtx;
  setMode(m: RateMode): void;
  /** PR quarter compressors are priced at ('' = latest). */
  prQuarter: string;
  prQuarters: string[];
  setPrQuarter(q: string): void;
  /** "Price for" period (default: next quarter). Critical-component adjustments covering it apply. */
  pricePeriod: string;
  pricePeriods: string[];
  setPricePeriod(p: string): void;
  login(uid: string): Promise<Person>;
  signOut(): void;
  refresh(...keys: (keyof Data)[]): Promise<void>;
  patch(p: Partial<Data>): void;
}
const Ctx = createContext<Session | null>(null);

/** Every part code the costing screens may price: approved parts, model new parts and request new parts. */
function codesInUse(parts: ApprovedPart[], requests: Request[]): string[] {
  const s = new Set<string>(parts.map((p) => p.pc));
  MODELS.forEach((m) => m.parts.forEach((p) => p.pc && s.add(p.pc)));
  requests.forEach((r) => r.parts.forEach((p) => p.pc && s.add(p.pc)));
  return [...s].slice(0, 200);
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Person | null>(null);
  const [mode, setMode] = useState<RateMode>('aicm');
  const [data, setData] = useState<Data>(EMPTY);
  const [prQ, setPrQuarter] = useUiState<string>('prQuarter', () => '');
  const [period, setPricePeriod] = useUiState<string>('pricePeriod', () => nextQuarter(TODAY));
  const dataRef = useRef(data);
  dataRef.current = data;

  const patch = useCallback((p: Partial<Data>) => setData((d) => ({ ...d, ...p })), []);

  const fetchKey = useCallback(async (k: keyof Data, m: RateMode, cur: Data): Promise<Partial<Data>> => {
    switch (k) {
      case 'requests': return { requests: await api.requests() };
      case 'versions': return { versions: await api.versions() };
      case 'scenarios': return { scenarios: await api.scenarios() };
      case 'audit': return { audit: await api.audit() };
      case 'com': return { com: await api.commodities(m) };
      case 'parts': return { parts: await api.parts() };
      case 'features': return { features: await api.featurePrices() };
      case 'lpp': return { lpp: await api.sapLpp(codesInUse(cur.parts, cur.requests)) };
      case 'notifs': return { notifs: await api.notifications() };
      case 'cpLib': return { cpLib: await api.cpLibrary() };
      case 'prLines': return { prLines: await api.prLines() };
      case 'groups': return { groups: await api.customerRequests() };
      case 'mdm': return { mdm: await api.mdm() };
      case 'adj': return { adj: await api.adjustments() };
      case 'catalog': { const { models } = await api.models(); registerModels(models); return { catalog: models }; }
    }
  }, []);

  const refresh = useCallback(async (...keys: (keyof Data)[]) => {
    const parts = await Promise.all(keys.map((k) => fetchKey(k, mode, dataRef.current)));
    setData((d) => Object.assign({ ...d }, ...parts));
  }, [mode, fetchKey]);

  const login = useCallback(async (uid: string) => {
    const r = await api.login(uid);
    const costing = isCosting(r.user.role);
    const first: (keyof Data)[] = ['requests', 'groups', 'catalog', 'audit', 'parts', 'notifs'];
    if (costing) first.push('versions', 'com', 'scenarios', 'features', 'cpLib', 'prLines', 'adj');
    if (can(r.user.role, 'mdm:read')) first.push('mdm');
    const loaded = Object.assign({ ...EMPTY }, ...(await Promise.all(first.map((k) => fetchKey(k, 'aicm', EMPTY))))) as Data;
    if (costing) Object.assign(loaded, await fetchKey('lpp', 'aicm', loaded));
    setData(loaded);
    setUser(r.user);
    return r.user;
  }, [fetchKey]);

  // UI memory (workbench draft, sliders…) survives a user switch.
  const signOut = useCallback(() => { setUser(null); }, []);

  const value = useMemo<Session>(() => {
    const manual = data.com?.manual ?? SEED_MANUAL;
    const basisLabel = mode === 'aicm'
      ? 'AICM, ' + QUARTER_BASIS.label
      : 'Manual rates' + (data.com?.manualFile ? ' from ' + data.com.manualFile : '');
    const snap = snapshotFrom(mode, manual);
    const cpLines = data.prLines.filter((l) => l.pc.startsWith('CMP-'));
    const prQuarters = quartersOf(cpLines);
    const prQuarter = prQ && prQuarters.includes(prQ) ? prQ : prQuarters[prQuarters.length - 1] ?? '';
    const pr = cpLines.length ? ratesFor(cpLines, prQuarter) : undefined;
    const periods = pricePeriods(TODAY);
    const pricePeriod = periods.includes(period) ? period : nextQuarter(TODAY);
    const adj = data.adj ? rulesFor(data.adj.list, data.mdm?.critical ?? [], pricePeriod) : undefined;
    const ctx: QuoteCtx = { snap, lpp: data.lpp, features: data.features ?? FEATURE_PRICES, pr, prQuarter: pr ? prQuarter : undefined, ...(adj?.length ? { adj } : {}), period: pricePeriod };
    return { user, mode, data, manual, snap, basisLabel, ctx, setMode, prQuarter, prQuarters, setPrQuarter, pricePeriod, pricePeriods: periods, setPricePeriod, login, signOut, refresh, patch };
  }, [user, mode, data, prQ, setPrQuarter, period, setPricePeriod, login, signOut, refresh, patch]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession outside SessionProvider');
  return s;
}
/** For screens behind the login gate. */
export function useUser(): Person {
  const { user } = useSession();
  if (!user) throw new Error('No signed-in user');
  return user;
}
