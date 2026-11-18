import { Drawer } from '../../components/Drawer';
import { specLabel } from '../../domain/engine';
import type { ChangePoint, NewPart, Spec } from '../../domain/types';

export interface ImportPreview {
  file: string; sheet: string;
  diff: { k: string; from: string; to: string }[];
  incoming: Spec; changes: ChangePoint[]; parts: NewPart[];
  unmapped: string[]; internalSkipped: number;
  replacing: { changes: number; parts: number };
}

/** Shows what an imported Amber sheet would change before anything is put in the draft. Nothing is saved here. */
export function ImportDrawer({ p, onClose, onApply }: { p: ImportPreview; onClose(): void; onApply(p: ImportPreview): void }) {
  const nothing = !p.diff.length && !p.changes.length && !p.parts.length;
  return (
    <Drawer title={'Import preview: ' + p.file} onClose={onClose} footer={
      <div className="row-x"><span className="small sub">Loads into the draft only. You still review and save.</span><span className="spacer"></span>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={() => onApply(p)} disabled={nothing}>Load {[
          p.diff.length ? p.diff.length + ' field' + (p.diff.length === 1 ? '' : 's') : '',
          p.changes.length ? p.changes.length + ' change point' + (p.changes.length === 1 ? '' : 's') : '',
          p.parts.length ? p.parts.length + ' new part' + (p.parts.length === 1 ? '' : 's') : '',
        ].filter(Boolean).join(', ') || 'nothing'}</button></div>
    }>
      <p className="small sub" style={{ margin: 0 }}>Read from sheet "{p.sheet}". {p.internalSkipped ? p.internalSkipped + ' internal costing rows were skipped: only Costing edits that section.' : ''}</p>
      {nothing ? <div className="note">The file matches the spec as it stands. Nothing to change.</div> : null}
      {p.diff.length ? (
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl"><caption className="sr-only">Fields that change</caption><thead><tr><th>Field</th><th>Now</th><th>From the file</th></tr></thead><tbody>
            {p.diff.map((d) => <tr key={d.k}><td>{specLabel(d.k)}</td><td className="muted">{d.from || '(blank)'}</td><td><b>{d.to || '(blank)'}</b></td></tr>)}
          </tbody></table>
        </div>
      ) : null}
      {p.changes.length ? <div className="note">{p.changes.length} change point row{p.changes.length > 1 ? 's' : ''} will replace the current {p.replacing.changes}. Rows with the same field, from and to keep Costing's cost; the others go back to "Costing to enter".</div> : null}
      {p.parts.length ? <div className="note">{p.parts.length} new part row{p.parts.length > 1 ? 's' : ''} will replace the current {p.replacing.parts}. Rows with the same part code keep their price.</div> : null}
      <p className="small sub" style={{ margin: 0 }}>Blank cells in the file never clear a field you have already filled.</p>
      {p.unmapped.length ? (
        <div className="note warn-note"><b>{p.unmapped.length} filled cell{p.unmapped.length > 1 ? 's' : ''} could not be mapped and will be ignored:</b>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{p.unmapped.map((u) => <li key={u}>{u}</li>)}</ul></div>
      ) : <p className="small sub" style={{ margin: 0 }}>Every filled cell in the file maps to a field.</p>}
    </Drawer>
  );
}
