/* The R&D engineer adds the models to an allocated customer request. Each model gets its own request-model
   (spec sheet, revisions, notifications and costing). A reference model is optional. */
import { useState } from 'react';
import { api, type NewModelInput } from '../../api';
import { Drawer } from '../../components/Drawer';
import { busyLabel } from '../../components/ui';
import { CriteriaFields } from '../../components/CriteriaFields';
import { useSession } from '../../state/session';
import { MODELS } from '../../domain/seed';
import type { CustomerRequest, Request } from '../../domain/types';
import { useToast } from '../../state/toasts';

interface Draft extends NewModelInput { key: string }
const uid = () => Math.random().toString(36).slice(2, 8);
const blank = (): Draft => ({ key: uid(), name: '', code: '', criteria: {}, ref: null });
/** Existing models with a BOM: the reference can be any of them. */
const REFS = MODELS.filter((m) => m.id !== 'M-22K5S');

export function AddModelsDrawer({ g, onClose, onAdded }: { g: CustomerRequest; onClose(): void; onAdded(made: Request[]): void }) {
  const toast = useToast();
  const { data } = useSession();
  const lists = data.mdm?.lists ?? [];
  const [rows, setRows] = useState<Draft[]>([blank()]);
  const [busy, setBusy] = useState(false);
  const set = (key: string, p: Partial<Draft>) => setRows((l) => l.map((r) => (r.key === key ? { ...r, ...p } : r)));

  const save = async () => {
    setBusy(true);
    try {
      const made = await api.addModels(g.id, rows.map(({ key: _k, ...r }) => ({ ...r, ref: r.ref || null }))); // eslint-disable-line @typescript-eslint/no-unused-vars
      toast('Added ' + made.length + ' model' + (made.length > 1 ? 's' : '') + ' to ' + g.id + '. Fill each spec sheet next.');
      onAdded(made);
    } catch (e) { toast((e as Error).message, true); setBusy(false); }
  };

  return (
    <Drawer title={'Add models to ' + g.id} onClose={() => { if (!busy) onClose(); }}
      footer={<div className="row-x"><span className="small muted">{rows.length} model{rows.length > 1 ? 's' : ''} for {g.brand}</span><span className="spacer"></span>
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={() => void save()} disabled={busy || !rows.length}>{busyLabel(busy, 'Add ' + rows.length + ' model' + (rows.length > 1 ? 's' : ''), 'Adding')}</button></div>}>
      <p className="small sub" style={{ marginTop: 0 }}>Add each model the customer asked for. A reference model is optional: with one, change points are worked out against it; without one, costing starts from the chassis BOM.</p>
      {rows.map((r, i) => (
        <fieldset key={r.key} className="am-row">
          <legend>Model {i + 1}{r.ref ? '' : ' · no reference'}</legend>
          <div className="grid g2">
            <div className="field"><label htmlFor={'am-name-' + r.key}>Name <span className="muted small">(optional)</span></label>
              <input className="inp" id={'am-name-' + r.key} value={r.name} maxLength={80} placeholder={g.brand + ' 18K 5-star split'} onChange={(e) => set(r.key, { name: e.target.value })} /></div>
            <div className="field"><label htmlFor={'am-code-' + r.key}>Model code <span className="muted small">(optional)</span></label>
              <input className="inp" id={'am-code-' + r.key} value={r.code} maxLength={40} placeholder="Generated if blank" onChange={(e) => set(r.key, { code: e.target.value })} /></div>
          </div>
          <div className="field"><span className="lbl">Criteria <span className="muted small">(dropdowns from Master data; all optional)</span></span>
            <CriteriaFields lists={lists} value={r.criteria} onChange={(c) => set(r.key, { criteria: c })} idPrefix={'am-' + r.key} compact /></div>
          <div className="field"><label htmlFor={'am-ref-' + r.key}>Reference model <span className="muted small">(optional)</span></label>
            <select className="sel" id={'am-ref-' + r.key} value={r.ref ?? ''} onChange={(e) => set(r.key, { ref: e.target.value || null })}>
              <option value="">No reference (new model)</option>
              {REFS.map((m) => <option key={m.id} value={m.id}>{m.code}: {m.brand}, {m.k} {m.star}★, {m.idu} + {m.odu}</option>)}
            </select></div>
          {rows.length > 1 ? <button type="button" className="btn sm ghost" onClick={() => setRows((l) => l.filter((x) => x.key !== r.key))}>Remove model {i + 1}</button> : null}
        </fieldset>
      ))}
      <button type="button" className="btn sm" onClick={() => setRows((l) => [...l, blank()])}>+ Another model</button>
    </Drawer>
  );
}
