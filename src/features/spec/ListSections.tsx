/* Change Point List and New Part List as editable grids. Shown in the base-model block of the spec sheet (Amber rows 123–134). */
import { ListGrid, type ListCol } from '../../components/sheet/ListGrid';
import type { quote } from '../../domain/engine';
import { fmt } from '../../domain/format';
import type { ChangePoint, NewPart, PartMaterial } from '../../domain/types';

const uid = () => Math.random().toString(36).slice(2, 9);
type Q = ReturnType<typeof quote>;
export const MATERIALS: PartMaterial[] = ['Copper', 'Aluminium', 'Steel', 'Plastic', 'Other'];
const MATCH_LABEL = { matched: 'Matched in SAP', code: 'Code found in SAP', unmatched: 'Not in SAP: estimated', 'unknown-code': 'Code not in SAP' } as const;

export function ChangeGrid({ rows, list, editable, costs, onChange }: { rows: Q['changeRows']; list: ChangePoint[]; editable: boolean; costs: boolean; onChange(c: ChangePoint[]): void }) {
  const auto = rows.filter((r) => r.auto);
  const effect = (id: string) => { const r = rows.find((x) => x.id === id); return r?.priced ? (r.effect >= 0 ? '+' : '−') + fmt.inr(Math.abs(r.effect)) : 'Costing to enter'; };
  const cols: ListCol<ChangePoint>[] = [
    { k: 'label', label: 'Field changed', required: true, get: (c) => c.label, set: (c, v) => ({ ...c, label: v }) },
    { k: 'from', label: 'From (base)', get: (c) => c.from, set: (c, v) => ({ ...c, from: v }) },
    { k: 'to', label: 'To', get: (c) => c.to, set: (c, v) => ({ ...c, to: v }) },
    ...(costs ? [{ k: 'cost', label: 'Cost effect', w: 120, num: true, readOnly: true, render: (c: ChangePoint) => <span className="num">{effect(c.id)}</span> }] : []),
  ];
  const n = cols.length + (editable ? 1 : 0);
  const fixed = auto.map((r) => (
    <div role="row" className="lg-row" key={r.id}>
      <div role="gridcell" className="lg-c ro">{r.label} <span className="chip" style={{ marginLeft: 4 }}>From the spec</span></div>
      <div role="gridcell" className="lg-c ro muted">{r.from}</div>
      <div role="gridcell" className="lg-c ro"><b>{r.to}</b></div>
      {costs ? <div role="gridcell" className={'lg-c ro r num ' + (r.effect > 0 ? 'diff-up' : r.effect < 0 ? 'diff-dn' : '')}>{r.effect >= 0 ? '+' : '−'}{fmt.inr(Math.abs(r.effect))}</div> : null}
      {n > cols.length ? <div role="gridcell" className="lg-c ro"></div> : null}
    </div>
  ));
  return (
    <ListGrid id="cpg" label="Change Point List" cols={cols} rows={list} editable={editable} fixed={fixed} minRows={editable ? 0 : 1}
      newRow={() => ({ id: 'CP-' + uid(), label: '', from: '', to: '' })} onChange={(l) => onChange(l)} empty="No change points." />
  );
}

export function PartGrid({ rows, list, editable, costs, onChange, onRecheck, checking }: { rows: Q['partRows']; list: NewPart[]; editable: boolean; costs: boolean; onChange(p: NewPart[]): void; onRecheck?(): void; checking?: boolean }) {
  const numOrNull = (v: string) => { const n = parseFloat(v.replace(/[^\d.]/g, '')); return Number.isFinite(n) && n >= 0 && n < 10000 ? n : null; };
  const cols: ListCol<NewPart>[] = [
    { k: 'desc', label: 'Description', required: true, w: 220, get: (p) => p.desc, set: (p, v) => ({ ...p, desc: v, pc: p.match === 'matched' ? '' : p.pc, match: undefined }) },
    { k: 'pc', label: 'Part code', w: 130, get: (p) => p.pc, set: (p, v) => ({ ...p, pc: v, match: undefined }) },
    { k: 'make', label: 'Make', w: 120, get: (p) => p.make, set: (p, v) => ({ ...p, make: v }) },
    { k: 'qty', label: 'Qty', w: 56, num: true, get: (p) => String(p.qty), set: (p, v) => ({ ...p, qty: Math.min(999, Math.max(1, Number(v.replace(/\D/g, '')) || 1)) }) },
    { k: 'size', label: 'Size', w: 100, get: (p) => p.size ?? '', set: (p, v) => ({ ...p, size: v }) },
    { k: 'blank', label: 'Blank size', w: 100, get: (p) => p.blank ?? '', set: (p, v) => ({ ...p, blank: v }) },
    { k: 'weight', label: 'Weight (kg)', w: 90, num: true, get: (p) => (p.weight == null ? '' : String(p.weight)), set: (p, v) => ({ ...p, weight: numOrNull(v) }) },
    { k: 'material', label: 'Material', w: 100, get: (p) => p.material ?? '', set: (p, v) => { const m = MATERIALS.find((x) => x.toLowerCase().startsWith(v.trim().toLowerCase().slice(0, 2))); return { ...p, material: v.trim() ? m ?? 'Other' : '' }; } },
    { k: 'match', label: 'SAP match', w: 150, readOnly: true, render: (p) => p.match ? <span className={'match ' + p.match} title={p.matchName}>{MATCH_LABEL[p.match]}</span> : <span className="small muted">Not checked</span> },
    ...(costs ? [{ k: 'price', label: 'Cost', w: 110, num: true, readOnly: true, render: (p: NewPart) => { const r = rows.find((x) => x.id === p.id); return r ? <span className="num">{fmt.inr(r.cost)}{r.source === 'estimate' ? <span className="chip warn" style={{ marginLeft: 4 }}>Estimated</span> : r.source === 'missing' ? <span className="small warn-t"> no price</span> : null}</span> : null; } }] : []),
  ];
  const unmatched = list.filter((p) => p.match === 'unmatched' || p.match === 'unknown-code').length;
  return (
    <>
      <div className="row-x small" style={{ margin: '0 0 6px', flexWrap: 'wrap' }}>
        <span className="muted">Description is required. Parts are matched against the SAP item master by description, or looked up by part code. {unmatched ? <b>{unmatched} not in SAP{costs ? ': costed from weight × material rate (Estimated)' : ''}.</b> : null} Matching never blocks saving, submitting, approving or costing.</span>
        <span className="spacer"></span>
        {onRecheck ? <button className="btn sm" onClick={onRecheck} disabled={checking}>{checking ? 'Checking SAP…' : 'Re-check SAP'}</button> : null}
      </div>
      <ListGrid id="npg" label="New Part List" cols={cols} rows={list} editable={editable} minRows={editable ? 0 : 1}
        newRow={() => ({ id: 'NP-' + uid(), pc: '', desc: '', make: '', qty: 1 })} onChange={onChange} empty="No new parts." />
    </>
  );
}
