/* The R&D engineer adds the models to an allocated customer request. Each model gets its own request-model
   (spec sheet, revisions, notifications and costing). A reference model is optional. */
import { useEffect, useState } from 'react';
import { api, type NewModelInput } from '../../api';
import { Drawer } from '../../components/Drawer';
import { busyLabel } from '../../components/ui';
import { CriteriaFields } from '../../components/CriteriaFields';
import { SimilarTable } from '../../components/SimilarTable';
import { pickedKeys } from '../../domain/similar';
import { useSession } from '../../state/session';
import { REF_MODELS } from '../../domain/seed';
import type { Criteria, CustomerRequest, Request, SimilarHit } from '../../domain/types';
import { useToast } from '../../state/toasts';

interface Draft extends NewModelInput { key: string }
const uid = () => Math.random().toString(36).slice(2, 8);
const blank = (): Draft => ({ key: uid(), name: '', code: '', criteria: {}, ref: null });
/** Existing models with a BOM: the reference can be any of them. */
const REFS = REF_MODELS; // the same list the server accepts

export function AddModelsDrawer({ g, onClose, onAdded }: { g: CustomerRequest; onClose(): void; onAdded(made: Request[]): void }) {
  const toast = useToast();
  const { data } = useSession();
  const lists = data.mdm?.lists ?? [];
  const [rows, setRows] = useState<Draft[]>([]);
  const [busy, setBusy] = useState(false);
  const set = (key: string, p: Partial<Draft>) => setRows((l) => l.map((r) => (r.key === key ? { ...r, ...p } : r)));
  // Finder: the new spec's criteria → the closest existing models with a BOM.
  const [find, setFind] = useState<Criteria>({});
  const [hits, setHits] = useState<SimilarHit[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [finding, setFinding] = useState(false);
  const keys = pickedKeys(find);
  useEffect(() => {
    if (!keys.length) { setHits([]); return; }
    let live = true;
    setFinding(true);
    api.similarModels(find).then((h) => { if (live) { setHits(h); setPicked((p) => new Set([...p].filter((id) => h.some((x) => x.id === id)))); } }, (e) => toast((e as Error).message, true)).finally(() => { if (live) setFinding(false); });
    return () => { live = false; };
  }, [JSON.stringify(find)]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const addPicked = () => {
    setRows((l) => [...l, ...[...picked].map((id) => ({ ...blank(), criteria: { ...find }, ref: id }))]);
    toast(picked.size + ' model' + (picked.size > 1 ? 's' : '') + ' added below, each with its match as the reference. Name them, then add.');
    setPicked(new Set());
  };
  const addNew = () => setRows((l) => [...l, { ...blank(), criteria: { ...find } }]);

  const close = () => { if (!rows.length || window.confirm('Discard the ' + rows.length + ' model' + (rows.length > 1 ? 's' : '') + ' you have set up?')) onClose(); };
  const save = async () => {
    setBusy(true);
    try {
      const made = await api.addModels(g.id, rows.map(({ key: _k, ...r }) => ({ ...r, ref: r.ref || null }))); // eslint-disable-line @typescript-eslint/no-unused-vars
      toast('Added ' + made.length + ' model' + (made.length > 1 ? 's' : '') + ' to ' + g.id + '. Fill each spec sheet next.');
      onAdded(made);
    } catch (e) { toast((e as Error).message, true); setBusy(false); }
  };

  return (
    <Drawer wide title={'Add models to ' + g.id} onClose={() => { if (!busy) close(); }}
      footer={<div className="row-x"><span className="small muted">{rows.length} model{rows.length > 1 ? 's' : ''} for {g.brand}</span><span className="spacer"></span>
        <button className="btn" onClick={close} disabled={busy}>Cancel</button>
        <button className="btn primary" onClick={() => void save()} disabled={busy || !rows.length}>{busyLabel(busy, 'Add ' + rows.length + ' model' + (rows.length > 1 ? 's' : ''), 'Adding')}</button></div>}>
      <p className="small sub" style={{ marginTop: 0 }}>Add each model the customer asked for. A reference model is optional: with one, change points are worked out against it and its spec can be copied in; without one, costing starts from the chassis BOM.</p>
      <section className="finder" aria-labelledby="finder-h">
        <h4 id="finder-h">Find similar existing model</h4>
        <p className="small sub" style={{ marginTop: 0 }}>Pick the new spec's criteria. All are optional; more criteria give better matches. Every model with a BOM is scored and the top 6 shown.</p>
        <CriteriaFields lists={lists} value={find} onChange={setFind} idPrefix="find" compact />
        <p className="sr-only" aria-live="polite">{keys.length && !finding ? hits.length + ' similar models found' + (hits[0] ? ', best ' + hits[0].score + ' of ' + keys.length : '') : ''}</p>
        <div style={{ marginTop: 10 }}>
          {!keys.length ? <p className="small muted" style={{ margin: 0 }}>Pick at least one criterion to see matches.</p>
            : finding ? <p className="small muted" style={{ margin: 0 }}>Scoring models…</p>
              : hits.length ? <SimilarTable hits={hits} keys={keys} selected={picked} onToggle={toggle} caption="Similar existing models" />
                : <p className="small muted" style={{ margin: 0 }}>No existing model matches any of these criteria. Add it as a new model.</p>}
        </div>
        <div className="row-x" style={{ marginTop: 10, flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn primary sm" disabled={!picked.size} onClick={addPicked}>Add {picked.size || ''} selected as model{picked.size === 1 ? '' : 's'}</button>
          <button type="button" className="btn sm" onClick={addNew}>Add a new model with these criteria (no reference)</button>
        </div>
      </section>
      {!rows.length ? <p className="small muted">No models yet. Select matches above, or add a new model.</p> : null}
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
          <button type="button" className="btn sm ghost" onClick={() => setRows((l) => l.filter((x) => x.key !== r.key))}>Remove model {i + 1}</button>
        </fieldset>
      ))}
      <button type="button" className="btn sm" onClick={() => setRows((l) => [...l, blank()])}>+ Another model (no criteria)</button>
    </Drawer>
  );
}
