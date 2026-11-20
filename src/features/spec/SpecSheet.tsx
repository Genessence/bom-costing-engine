import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { busyLabel, Loaded, person, StatusPill } from '../../components/ui';
import { diffSpecs, fromCell } from '../../domain/amberXlsx';
import { getLayout } from '../../domain/amber/layout';
import { ExcelGrid, type ExcelGridHandle } from '../../components/sheet/ExcelGrid';
import { useUiState } from '../../state/uiMemory';
import { ChangeGrid, PartGrid } from './ListSections';
import { RemarksPanel, RevisionsPanel, WhatChangedPanel } from './SpecSide';
import { costingSpecRows } from '../../domain/costingSpecs';
import { isChanged, liveChanges } from '../../domain/revisions';
import type { CellMark } from '../../components/sheet/ExcelGrid';
import {
  ALL_ROWS, computedValue, INTERNAL_KEYS, internalSummary, isTbd, partFill, quote, rowDef, rowVisible, specLabel, validateSpec, type SpecRowDef,
} from '../../domain/engine';
import { fmt } from '../../domain/format';
import { canEditSpec, canRecheck, canRemark, seesCosts } from '../../domain/permissions';
import { BASE_MODELS, ENGINEERS, MODELS, PART_SLOT_NAME, PEOPLE, ROLES, SPEC_TEMPLATE } from '../../domain/seed';
import type { ApprovedPart, ChangePoint, NewPart, Request, Spec, SpecSectionDef, TbdMeta } from '../../domain/types';
import { readAmberFile } from '../../lib/xlsxIo';
import { downloadStyledXlsx } from '../../lib/styledXlsx';
import { useSession, useUser } from '../../state/session';
import { useToast } from '../../state/toasts';
import { useLoad } from '../../state/useLoad';
import { ImportDrawer, type ImportPreview } from './ImportDrawer';
import { Pictures } from './Pictures';

const model = (id: string) => MODELS.find((m) => m.id === id)!;
const OWNERS = [...ENGINEERS, 'navdeep', 'mahendra'];
const uid = () => Math.random().toString(36).slice(2, 9);
const INTERNAL_KEY = /^i[A-Z]/;

export function SpecSheet() {
  const { id = '' } = useParams();
  const { data, refresh } = useSession();
  const state = useLoad(() => refresh('requests'), [id]);
  return (
    <Loaded state={state} text="Loading spec sheet">{() => {
      const x = data.requests.find((r) => r.id === id);
      if (!x) return <div className="empty">Request not found.</div>;
      return <Sheet key={x.id} x={x} />;
    }}</Loaded>
  );
}

/** Scrolls to a field and focuses it (warning "jump to field" links). */
function jumpTo(k: string, id = 'spec-' + k): boolean {
  const el = document.getElementById(id);
  if (!el) return false;
  el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  el.focus({ preventScroll: true });
  return true;
}

function Sheet({ x }: { x: Request }) {
  const u = useUser();
  const { data, ctx, refresh, patch } = useSession();
  const dataRef = useRef(data.requests);
  dataRef.current = data.requests;
  const toast = useToast();
  const nav = useNavigate();
  const m = model(x.model), role = u.role;
  const editable = canEditSpec(u, x);
  const costs = seesCosts(role);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [changes, setChanges] = useState<ChangePoint[] | null>(null);
  const [parts, setParts] = useState<NewPart[] | null>(null);
  const [tbd, setTbd] = useState<Record<string, TbdMeta | null>>({});
  const [internal, setInternal] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'save' | 'submit' | 'import' | 'export' | 'internal' | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<ExcelGridHandle>(null);
  const [view, setView] = useUiState<'excel' | 'form'>('specView', () => 'excel');
  const [qs] = useSearchParams();
  const fromBrand = qs.get('from') === 'brands';
  useEffect(() => { const v = qs.get('view'); if (v === 'excel' || v === 'form') setView(v); }, [qs.get('view')]); // eslint-disable-line react-hooks/exhaustive-deps
  const layout = getLayout();
  const [checking, setChecking] = useState(false);
  const recheck = async (quiet = false) => {
    setChecking(true);
    try {
      const r = await api.recheckParts(x.id);
      patch({ requests: data.requests.map((q) => (q.id === r.id ? r : q)) });
      if (!quiet) { const n = r.parts.filter((p) => p.match === 'matched' || p.match === 'code').length; toast(n + ' of ' + r.parts.length + ' new parts found in SAP'); }
    } catch (e) { if (!quiet) toast((e as Error).message, true); }
    setChecking(false);
  };
  const [sp] = useSearchParams();
  const [selKey, setSelKey] = useState<string | null>(null);
  const changedBadge = isChanged(x);
  // Opening the spec clears this user's "Changed" badge; a bell link (?cell=) lands on the exact cell.
  useEffect(() => {
    api.markSeen(x.id).then((r) => patch({ requests: dataRef.current.map((q) => (q.id === r.id ? { ...q, seenRev: r.seenRev } : q)) }), () => undefined);
    const cell = sp.get('cell');
    if (cell) setTimeout(() => { jump(cell); setSelKey(cell); }, 120);
  }, [x.id, sp.get('cell')]); // eslint-disable-line react-hooks/exhaustive-deps
  // Watchers (KAM, head, Costing) see the engineer's saved edits arrive without reloading.
  useEffect(() => {
    if (editable) return;
    const t = setInterval(() => { void refresh('requests'); }, 6000);
    return () => clearInterval(t);
  }, [editable, refresh]);
  const marks = useMemo(() => {
    const out: Record<string, CellMark> = {};
    if (!editable) Object.entries(liveChanges(x)).forEach(([k, m]) => { out[k] = { from: m.from, to: m.to, who: person(m.who).name, t: m.t }; });
    x.remarks.forEach((m) => { if (m.key) out[m.key] = { ...out[m.key], remarks: (out[m.key]?.remarks ?? 0) + 1 }; });
    return out;
  }, [x, editable]);
  const nLive = editable ? 0 : Object.keys(liveChanges(x)).length;
  // Re-check the saved New Part List against SAP whenever the spec opens (the item master may have new codes).
  useEffect(() => { if (x.parts.length && canRecheck(u, x)) void recheck(true); }, [x.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const spec: Spec = useMemo(() => {
    const s = { ...x.spec, ...draft, ...internal };
    s.capHL = computedValue('capHL', s);
    return s;
  }, [x.spec, draft, internal]);
  const curChanges = changes ?? x.changes, curParts = parts ?? x.parts;
  const tbdNow = useMemo(() => {
    const t: Record<string, TbdMeta> = { ...x.tbd };
    Object.entries(tbd).forEach(([k, v]) => { if (v) t[k] = v; else delete t[k]; });
    return t;
  }, [x.tbd, tbd]);
  const check = validateSpec(spec, tbdNow, costs ? undefined : x.ref);
  const live = quote({ spec, changes: curChanges, parts: curParts }, ctx);
  const n = Object.keys(draft).length + (changes ? 1 : 0) + (parts ? 1 : 0) + Object.keys(tbd).length;
  const nInternal = Object.keys(internal).length;
  const dirty = n + nInternal > 0;
  // Unsaved edits: warn before the tab closes or reloads (pictures save on upload, so they don't count).
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);
  const leave = (to: string) => { if (!dirty || window.confirm('You have ' + (n + nInternal) + ' unsaved change' + (n + nInternal > 1 ? 's' : '') + ' on this spec. Leave without saving?')) nav(to); };
  const jump = (k: string, target?: string) => {
    // TBD owner / due date controls live in the Form view; everything else jumps to its cell in the Excel view.
    if (view === 'excel' && !target && gridRef.current?.focusKey(k)) return;
    if (view === 'excel') { setView('form'); requestAnimationFrame(() => { if (!jumpTo(k, target)) toast(specLabel(k) + ' is hidden for this model type.', true); }); return; }
    if (jumpTo(k, target)) return;
    toast(specLabel(k) + ' is hidden for this model type. Change the Type, or clear it in the hidden rows.', true);
  };

  const edit = (k: string, v: string) => setDraft((d) => {
    const next = { ...d };
    if (v !== (x.spec[k] ?? '')) next[k] = v; else delete next[k];
    return next;
  });
  const editMany = (vals: Record<string, string>) => Object.entries(vals).forEach(([k, v]) => edit(k, v));
  const setInternalKey = (k: string, v: string) => setInternal((d) => { const nx = { ...d }; if (v !== (x.spec[k] ?? '')) nx[k] = v; else delete nx[k]; return nx; });
  /** A cell typed in the Excel view: converts Amber's notation ("7mm+0.21", "950 MM") back into the fields. */
  const onCellEdit = (keys: string[], text: string) => {
    const k = keys[0];
    if ((INTERNAL_KEYS as string[]).includes(k)) { setInternalKey(k, text); return; }
    if (k === 'baseModel') { edit('baseModel', text); return; }
    const d = rowDef(k);
    if (d?.kind === 'part' && d.slot) { editMany({ [k]: text, ...partFill(d.slot, text) }); return; }
    if (d && (d.kind === 'choice' || d.kind === 'yn' || d.kind === 'yno' || d.kind === 'text')) { edit(k, text); return; }
    editMany(fromCell(keys, text));
  };
  const setTbdMeta = (k: string, meta: TbdMeta | null) => setTbd((t) => ({ ...t, [k]: meta }));

  const patchOut = () => ({
    fields: Object.keys(draft).length ? draft : undefined,
    changes: changes ?? undefined, parts: parts ?? undefined,
    tbd: Object.keys(tbd).length ? tbd : undefined,
  });
  const resetDrafts = () => { setDraft({}); setChanges(null); setParts(null); setTbd({}); };
  const save = async () => {
    setBusy('save');
    try {
      await api.saveSpec(x.id, patchOut());
      await refresh('requests', 'audit');
      toast(n + ' change' + (n > 1 ? 's' : '') + ' saved and logged');
      resetDrafts();
    } catch (e) { toast((e as Error).message, true); }
    setBusy(null);
  };
  const submit = async (force = false) => {
    if (!check.canApprove && !force) { setConfirmSubmit(true); return; }
    setConfirmSubmit(false);
    setBusy('submit');
    try {
      if (n) await api.saveSpec(x.id, patchOut());
      await api.submitSpec(x.id);
      await refresh('requests', 'audit');
      toast(check.canApprove ? 'Submitted. The R&D head has been notified.' : 'Submitted. The R&D head can\'t approve until the blank and TBD fields are resolved.');
      nav('/requests/' + x.id);
    } catch (e) { toast((e as Error).message, true); setBusy(null); }
  };
  const saveInternal = async () => {
    setBusy('internal');
    try {
      await api.saveInternal(x.id, internal);
      await refresh('requests', 'audit');
      toast('Internal costing summary saved');
      setInternal({});
    } catch (e) { toast((e as Error).message, true); }
    setBusy(null);
  };
  const regenerate = () => {
    const gen = internalSummary(spec);
    const next: Record<string, string> = {};
    Object.entries(gen).forEach(([k, v]) => { if (k !== 'iFan' && v !== (x.spec[k] ?? '')) next[k] = v; });
    setInternal(next);
    toast(Object.keys(next).length ? Object.keys(next).length + ' summary rows regenerated from the spec rows. Save to keep them.' : 'The summary already matches the spec rows');
  };

  const pickFile = async (f: File | undefined) => {
    if (!f) return;
    setBusy('import');
    try {
      const p = await readAmberFile(f);
      const incoming: Spec = {};
      // A blank cell in the file never wipes a value that is already filled in.
      Object.entries(p.spec).forEach(([k, v]) => { if (!INTERNAL_KEY.test(k) && !(v.trim() === '' && (spec[k] ?? '').trim() !== '')) incoming[k] = v; });
      delete incoming.capHL;
      setPreview({
        file: f.name, sheet: p.sheet, diff: diffSpecs(spec, incoming), incoming, changes: p.changes, parts: p.parts,
        replacing: { changes: curChanges.length, parts: curParts.length },
        unmapped: p.unmapped, internalSkipped: Object.keys(p.spec).filter((k) => INTERNAL_KEY.test(k)).length,
      });
    } catch (e) { toast((e as Error).message, true); }
    if (fileRef.current) fileRef.current.value = '';
    setBusy(null);
  };
  const applyImport = (pv: ImportPreview) => {
    editMany(pv.incoming);
    // Rows that match an existing one (same field, from and to / same part code) keep their id, so Costing's entry stays.
    const key = (a: string, b = '', c = '') => [a, b, c].map((t) => t.trim().toLowerCase()).join('|');
    if (pv.changes.length) setChanges(pv.changes.map((c) => {
      const old = curChanges.find((o) => key(o.label, o.from, o.to) === key(c.label, c.from, c.to));
      return { id: old?.id ?? 'CP-' + uid(), label: c.label, from: c.from, to: c.to };
    }));
    if (pv.parts.length) setParts(pv.parts.map((p) => {
      const old = curParts.find((o) => (o.pc && o.pc === p.pc) || (!o.pc && key(o.desc) === key(p.desc)));
      return { id: old?.id ?? 'NP-' + uid(), pc: p.pc, desc: p.desc, make: p.make, qty: Math.max(1, p.qty) };
    }));
    setPreview(null);
    toast(pv.diff.length + ' field' + (pv.diff.length === 1 ? '' : 's') + ' loaded from ' + pv.file + '. Review, then save.');
  };
  const exportFile = async (customer: boolean) => {
    setBusy('export');
    try { await downloadStyledXlsx({ layout, spec, changes: curChanges, parts: curParts, customer, pics: x.pics, fileBase: m.code + '_' + x.id }); toast((customer ? 'Customer' : 'Internal') + ' spec sheet downloaded in Amber\'s layout'); }
    catch (e) { toast((e as Error).message, true); }
    setBusy(null);
  };
  const onPicture = (r: Request) => patch({ requests: data.requests.map((q) => (q.id === r.id ? r : q)) });

  let no = 0;
  const sections = SPEC_TEMPLATE.filter((s) => !s.internal || costs);
  return (
    <>
      <div className="page-head">
        <div className="t"><div className="crumbs">{fromBrand ? <><Link to="/brands">Brands</Link> / <Link to={'/brands/' + encodeURIComponent(m.brand) + '/' + m.id}>{m.brand} {m.code}</Link> / {x.id} (approved, read-only)</> : <><Link to="/requests" onClick={(e) => { if (dirty) { e.preventDefault(); leave('/requests'); } }}>Requests</Link> / <Link to={'/requests/' + x.id} onClick={(e) => { if (dirty) { e.preventDefault(); leave('/requests/' + x.id); } }}>{x.id}</Link> / Spec sheet</>}</div><h1>Spec sheet: {spec.model || m.code} {changedBadge ? <span className="chip up" style={{ verticalAlign: 'middle' }}>Changed in Rev {x.revisions[x.revisions.length - 1].n}</span> : null}</h1>
          <p>{m.name}. Amber's SAC INV layout. The internal costing section, base model and change points never go to the customer.</p></div>
        <div className="row-x"><StatusPill s={x.status} />
          {editable ? <>
            <input ref={fileRef} type="file" accept=".xlsx" className="sr-only" id="specImport" tabIndex={-1} aria-hidden="true" onChange={(e) => void pickFile(e.target.files?.[0])} />
            <button className="btn" onClick={() => fileRef.current?.click()} disabled={!!busy}>{busyLabel(busy === 'import', 'Import Amber spec (.xlsx)', 'Reading file')}</button>
          </> : null}
          <button className="btn" onClick={() => void exportFile(true)} disabled={!!busy}>Export customer .xlsx</button>
          {costs ? <button className="btn" onClick={() => void exportFile(false)} disabled={!!busy}>Export internal .xlsx</button> : null}
          {editable ? <>
            <button className="btn" id="specSave" onClick={save} disabled={!n || !!busy}>{busyLabel(busy === 'save', n ? 'Save ' + n + ' change' + (n > 1 ? 's' : '') : 'Save changes', 'Saving')}</button>
            <button className="btn primary" onClick={() => void submit()} disabled={!!busy}>{busyLabel(busy === 'submit', 'Submit for approval', 'Submitting')}</button>
          </> : null}
          {role === 'lead' && x.status === 'SUBMITTED' ? <button className="btn primary" onClick={() => leave('/requests/' + x.id)}>Approve or return</button> : null}
          {costs && ['APPROVED', 'COSTING', 'COSTED', 'SENT'].includes(x.status) ? <button className="btn primary" onClick={() => leave('/costing/' + x.id)}>Open costing</button> : null}
        </div>
      </div>
      {!editable
        ? <div className="note" style={{ marginBottom: 12 }}>{role === 'rnd' ? 'This spec is read-only: it is not assigned to you, or it has already been submitted.' : 'Read-only for ' + ROLES[role].label + '. Only the assigned R&D engineer can edit specifications.'}{costs ? ' You can edit the internal costing summary at the bottom.' : ''}</div>
        : <div className="note" style={{ marginBottom: 12 }}>Edit any field. Changed fields turn copper; saving writes each change to the audit log. Type TBD or TBC where a value isn't known yet; a TBD needs an owner and a due date before the lead can approve.</div>}

      {confirmSubmit ? (
        <div className="note warn-note" role="alert" style={{ marginBottom: 12 }}>
          <b>The lead won't be able to approve this yet.</b> {check.blockers.join('. ')}.
          <div className="row-x" style={{ marginTop: 8 }}>
            <button className="btn sm primary" onClick={() => { setConfirmSubmit(false); const k = check.requiredBlank[0] ?? check.tbdNoOwner[0] ?? check.invalid[0]; if (k) jump(k); }}>Fix now</button>
            <button className="btn sm" onClick={() => void submit(true)}>Submit anyway</button>
          </div>
        </div>
      ) : null}
      {dirty ? <div className="unsaved-bar" role="status"><span><b>{n + nInternal}</b> unsaved change{n + nInternal > 1 ? 's' : ''}</span>
        {n ? <button className="btn sm primary" onClick={save} disabled={!!busy}>Save</button> : null}
        {nInternal ? <button className="btn sm primary" onClick={saveInternal} disabled={!!busy}>Save summary</button> : null}
        <button className="btn sm ghost" onClick={() => { resetDrafts(); setInternal({}); }}>Discard</button></div> : null}
      <div className={'grid g-main spec-layout ' + (view === 'excel' ? 'xlview' : '')}
        onFocusCapture={(e) => { if (view !== 'form') return; const m = (e.target as HTMLElement).id?.match(/^spec-(.+)$/); if (m && rowDef(m[1])) setSelKey(m[1]); }}>
        <div className="panel"><div className="panel-b">
          <div className="view-tabs row-x" role="tablist" aria-label="Spec view">
            <div className="seg">
              <button role="tab" aria-selected={view === 'excel'} className={view === 'excel' ? 'on' : ''} onClick={() => setView('excel')}>Excel view</button>
              <button role="tab" aria-selected={view === 'form'} className={view === 'form' ? 'on' : ''} onClick={() => setView('form')}>Form view</button>
            </div>
            <span className="spacer"></span>
            {view === 'excel' ? <span className="small muted">{layout.fallback ? 'Template layout (Amber\'s workbook layout is not on this machine).' : 'Amber\'s SAC INV Specs layout.'} {editable ? 'Click a cell and type; Enter, Tab and arrows move; paste a column to fill down.' : ''}</span> : null}
          </div>
          {view === 'excel' ? (<>
            {editable ? <details className="pic-details"><summary className="small">Model pictures: replace the IDU, ODU or Remote picture for this model (the other pictures are Amber's defaults)</summary>
              <Pictures x={x} editable={editable} onChange={onPicture} /></details> : null}
            <ExcelGrid ref={gridRef} layout={layout} spec={spec} pics={x.pics} editable={editable} showInternal={costs} internalEditable={costs} parts={data.parts}
              label={'Spec sheet ' + (spec.model || m.code)}
              changed={new Set([...Object.keys(draft), ...Object.keys(internal), ...(draft.evOd != null ? ['evWall'] : []), ...(draft.cdOd != null ? ['cdWall'] : [])])}
              warn={Object.fromEntries(check.warnings.map((w) => [w.k, w.msg]))}
              onEdit={onCellEdit} marks={marks} onSelect={(ks) => setSelKey(ks.find((k) => k !== 'evWall' && k !== 'cdWall') ?? null)}
              changes={<ChangeGrid rows={live.changeRows} list={curChanges} editable={editable} costs={costs} onChange={setChanges} />}
              newParts={<PartGrid rows={live.partRows} list={curParts} editable={editable} costs={costs} onChange={setParts} onRecheck={parts || !canRecheck(u, x) ? undefined : () => void recheck()} checking={checking} />} />
          </>) : sections.map((sec) => {
            if (sec.kind === 'pictures') return <Pictures key={sec.id} x={x} editable={editable} onChange={onPicture} />;
            if (sec.kind === 'base') {
              return <BaseSection key={sec.id} sec={sec} spec={spec} editable={editable} costs={costs} draft={draft} edit={edit}
                rows={live.changeRows} partRows={live.partRows} changes={curChanges} parts={curParts} setChanges={setChanges} setParts={setParts} onRecheck={parts || !canRecheck(u, x) ? undefined : () => void recheck()} checking={checking} />;
            }
            const rs = sec.rows.filter((r) => rowVisible(r, spec) || !!(spec[r.k] ?? '').trim());
            if (!rs.length) return null;
            const isInternal = !!sec.internal;
            return (
              <div className="spec-sec" key={sec.id}>
                <h4>{sec.title} {isInternal ? <span className="chip warn">Costing only</span> : null}
                  {isInternal ? <span className="spacer"></span> : null}
                  {isInternal ? <><button className="btn sm" onClick={regenerate}>Regenerate from rows</button>
                    <button className="btn sm primary" onClick={saveInternal} disabled={!nInternal || !!busy}>{busyLabel(busy === 'internal', nInternal ? 'Save ' + nInternal + ' row' + (nInternal > 1 ? 's' : '') : 'Save summary', 'Saving')}</button></> : null}
                </h4>
                {rs.map((rw) => {
                  no++;
                  const def = ALL_ROWS.find((a) => a.k === rw.k)!;
                  const ro = isInternal ? !costs : !editable || rw.kind === 'computed';
                  const val = rw.kind === 'computed' ? computedValue(rw.k, spec) : spec[rw.k] ?? '';
                  const changed = isInternal ? rw.k in internal : rw.k in draft;
                  const hidden = !rowVisible(rw, spec);
                  return (
                    <FieldRow key={rw.k} no={no} def={def} value={val} readOnly={ro || hidden} changed={changed} hidden={hidden} onClear={editable && hidden ? () => edit(rw.k, '') : undefined}
                      warn={check.warnings.find((w) => w.k === rw.k)?.msg} missingPart={rw.kind === 'part' && !val}
                      tbd={tbdNow[rw.k]} parts={data.parts} editable={editable}
                      onChange={(v) => {
                        if (isInternal) { setInternalKey(rw.k, v); return; }
                        if (rw.kind === 'part' && rw.slot) { editMany({ [rw.k]: v, ...partFill(rw.slot, v) }); return; }
                        edit(rw.k, v);
                      }}
                      onTbd={(meta) => setTbdMeta(rw.k, meta)} />
                  );
                })}
              </div>
            );
          })}
        </div></div>

        <aside className="grid spec-aside" style={{ alignContent: 'start' }} aria-label="Completeness and checks">
          <div className="panel"><div className="panel-h"><h3>Completeness</h3><span className={'chip ' + (check.canApprove ? 'mint' : 'warn')}>{check.canApprove ? 'Ready to approve' : 'Not ready'}</span></div><div className="panel-b">
            <div className="comp-bar" role="img" aria-label={`${check.counts.filled} filled, ${check.counts.tbd} TBD, ${check.counts.tbc} TBC, ${check.counts.blank} blank of ${check.counts.total}`}>
              {(['filled', 'tbd', 'tbc', 'blank'] as const).map((k) => <i key={k} className={'cb-' + k} style={{ width: (check.counts[k] / Math.max(1, check.counts.total)) * 100 + '%' }}></i>)}
            </div>
            <div className="comp-legend">
              <span><i className="cb-filled"></i><b className="num">{check.counts.filled}</b> filled</span>
              <span><i className="cb-tbd"></i><b className="num">{check.counts.tbd}</b> TBD</span>
              <span><i className="cb-tbc"></i><b className="num">{check.counts.tbc}</b> TBC</span>
              <span><i className="cb-blank"></i><b className="num">{check.counts.blank}</b> blank</span>
            </div>
            {check.missingPartCodes.length ? <p className="small sub" style={{ marginBottom: 0 }}>{check.missingPartCodes.length} part code{check.missingPartCodes.length > 1 ? 's' : ''} missing: those parts are costed from an estimate.</p> : null}
            {check.blockers.length ? (
              <div className="checks"><b className="small">The lead can't approve yet</b>
                {check.requiredBlank.map((k) => <CheckItem key={k} k={k} sev="block" msg={specLabel(k) + ' is required.'} onJump={jump} />)}
                {check.tbdNoOwner.map((k) => { const t = tbdNow[k]; const needs = !t?.owner ? 'an owner' : 'a due date'; return <CheckItem key={'t' + k} k={k} sev="block" msg={specLabel(k) + ' is TBD and needs ' + needs + (!t?.owner && !t?.due ? ' and a due date' : '') + '.'} onJump={() => jump(k, (!t?.owner ? 'tbdo-' : 'tbdd-') + k)} />; })}
                {check.invalid.map((k) => <CheckItem key={'i' + k} k={k} sev="block" msg={specLabel(k) + ' can\'t be priced: enter a number (wall thinner than half the tube).'} onJump={jump} />)}
              </div>
            ) : null}
            {check.warnings.length ? (
              <div className="checks"><b className="small">{check.warnings.length} check{check.warnings.length > 1 ? 's' : ''} to review</b>
                {check.warnings.map((w) => <CheckItem key={w.k + w.msg} k={w.k} sev="warn" msg={w.msg} onJump={jump} />)}
              </div>
            ) : <p className="small sub">No rule warnings.</p>}
            {costs ? (() => { const fl = costingSpecRows(spec).filter((r) => r.mismatch || r.placeholder); return fl.length ? (
              <div className="checks"><b className="small">Costing Specifications: {fl.length} to check <span className="chip warn">Costing only</span></b>
                {fl.map((r) => <CheckItem key={'cs' + r.k} k={r.mismatch ? r.source[r.k === 'iEva' || r.k === 'iCond' ? 4 : 0] : r.k} sev="warn" msg={r.mismatch ?? r.label + ' has a TBD placeholder: ' + r.value} onJump={jump} />)}
              </div>) : null; })() : null}
          </div></div>
          {nLive ? <div className="note" role="status"><b>{nLive} field{nLive > 1 ? 's' : ''} changed since {x.revisions.length ? 'Rev ' + x.revisions[x.revisions.length - 1].n : 'the request was logged'}.</b> Highlighted in yellow; hover a cell for from → to, who and when. Updates live.</div> : null}
          <RemarksPanel x={x} selKey={selKey} canPost={canRemark(u, x)} costing={costs} onJump={(k) => jump(k)}
            onPosted={(r) => patch({ requests: data.requests.map((q) => (q.id === r.id ? r : q)) })} />
          <RevisionsPanel x={x} />
          <WhatChangedPanel x={x} onJump={(k) => jump(k)} />
          {costs ? (
            <div className="panel"><div className="panel-h"><h3>Quote at current rates</h3><Link className="small" to={'/costing/' + x.id}>Workbench</Link></div><div className="panel-b">
              <div className="kpi" style={{ padding: 0 }}><div className="v num">{fmt.inr(live.total)}</div><div className="f">per set · base {fmt.inr(live.baseCost)} · changes {fmt.inr(live.changeTotal)} · parts {fmt.inr(live.partsTotal)} · features {fmt.inr(live.featureTotal)}</div></div>
              {live.self.borrowed.length ? <p className="small sub" style={{ marginBottom: 0 }}>Estimated from the base model: {live.self.borrowed.map(specLabel).join(', ')}.</p> : null}
            </div></div>
          ) : null}
        </aside>
      </div>
      {preview ? <ImportDrawer p={preview} onClose={() => setPreview(null)} onApply={applyImport} /> : null}
    </>
  );
}

function CheckItem({ k, msg, sev, onJump }: { k: string; msg: string; sev: 'warn' | 'block'; onJump(k: string): void }) {
  return (
    <div className={'check ' + sev}><span aria-hidden="true">{sev === 'block' ? '■' : '▲'}</span><span>{msg}</span>
      <button className="linkish" onClick={() => onJump(k)}>Jump to field<span className="sr-only">: {specLabel(k)}</span></button></div>
  );
}

function FieldRow(p: {
  no: number; def: SpecRowDef; value: string; readOnly: boolean; changed: boolean; warn?: string; missingPart: boolean; hidden?: boolean; onClear?(): void;
  tbd?: TbdMeta; parts: ApprovedPart[]; editable: boolean;
  onChange(v: string): void; onTbd(m: TbdMeta | null): void;
}) {
  const { def, value } = p;
  const id = 'spec-' + def.k;
  const cls = [p.changed ? 'changed' : '', p.warn ? 'warned' : ''].join(' ').trim();
  const opts = def.options ?? [];
  const desc = [p.warn ? id + '-w' : '', p.missingPart ? id + '-m' : '', p.hidden ? id + '-h' : ''].filter(Boolean).join(' ') || undefined;
  const req = def.required || undefined;
  let input: JSX.Element;
  if (def.kind === 'part') {
    const list = p.parts.filter((q) => q.slot === def.slot);
    input = p.readOnly
      ? <input id={id} value={value} readOnly className={cls} placeholder="Part code missing" aria-describedby={desc} aria-required={req} />
      : <select id={id} className={'sel ' + cls} value={value} aria-describedby={desc} aria-required={req} onChange={(e) => p.onChange(e.target.value)}>
          <option value="">Part code missing</option>
          {list.map((q) => <option key={q.pc} value={q.pc}>{q.pc} · {q.make} {q.model}</option>)}
          {value && !list.some((q) => q.pc === value) ? <option value={value}>{value} (not in approved parts)</option> : null}
        </select>;
  } else if ((def.kind === 'choice' || def.kind === 'yn' || def.kind === 'yno') && !p.readOnly) {
    input = <select id={id} className={'sel ' + cls} value={value} aria-describedby={desc} aria-required={req} onChange={(e) => p.onChange(e.target.value)}>
      <option value="">—</option>
      {opts.map((o) => <option key={o} value={o}>{o}</option>)}
      {value && !opts.includes(value) ? <option value={value}>{value}</option> : null}
    </select>;
  } else {
    input = <input id={id} value={value} readOnly={p.readOnly} className={cls || undefined} inputMode={def.kind === 'num' ? 'decimal' : undefined}
      placeholder={p.readOnly ? '' : def.hint ?? (def.kind === 'num' ? 'Number, TBD or TBC' : '')} aria-describedby={desc} aria-required={req}
      onChange={p.readOnly ? undefined : (e) => p.onChange(e.target.value)} />;
  }
  const showTbd = isTbd(value) && !def.sec.internal;
  return (
    <div className={'spec-row ' + (def.sec.internal ? 'internal ' : '') + (p.hidden ? 'hidden-row' : '')}>
      <span className="no num">{p.no}</span>
      <label htmlFor={id}>{def.label}{def.unit ? <span className="muted"> ({def.unit})</span> : null}{def.required ? <><span className="req" aria-hidden="true"> *</span><span className="sr-only"> (required)</span></> : null}</label>
      <div className="cell-stack">
        {input}
        {p.warn ? <span className="small warn-t" id={id + '-w'}>{p.warn}</span> : null}
        {p.missingPart ? <span className="small warn-t" id={id + '-m'}>Cost estimated, part code missing</span> : null}
        {p.hidden ? <span className="small warn-t" id={id + '-h'}>Doesn't apply to this model type {p.onClear ? <button className="linkish" onClick={p.onClear}>Clear<span className="sr-only"> {def.label}</span></button> : null}</span> : null}
        {showTbd ? <TbdControls k={def.k} meta={p.tbd} editable={p.editable} onTbd={p.onTbd} /> : null}
      </div>
      <span className={'x small ' + (def.sec.internal ? '' : 'muted')}>{def.sec.internal ? 'Internal only' : def.kind === 'computed' ? 'Calculated' : 'Customer sheet'}</span>
    </div>
  );
}

function TbdControls({ k, meta, editable, onTbd }: { k: string; meta?: TbdMeta; editable: boolean; onTbd(m: TbdMeta | null): void }) {
  if (!editable) return <span className={'small ' + (meta ? 'sub' : 'warn-t')}>{meta ? `TBD: ${person(meta.owner).name}, due ${meta.due}` : 'TBD with no owner or due date'}</span>;
  const cur = meta ?? { owner: '', due: '' };
  const set = (q: Partial<TbdMeta>) => { const nx = { ...cur, ...q }; onTbd(nx.owner || nx.due ? nx : null); };
  return (
    <span className="tbd-meta">
      <label className="sr-only" htmlFor={'tbdo-' + k}>Owner for {specLabel(k)}</label>
      <select id={'tbdo-' + k} className="sel sm" value={cur.owner} onChange={(e) => set({ owner: e.target.value })}>
        <option value="">TBD owner…</option>
        {OWNERS.map((o) => <option key={o} value={o}>{PEOPLE[o].name}</option>)}
      </select>
      <label className="sr-only" htmlFor={'tbdd-' + k}>Due date for {specLabel(k)}</label>
      <input id={'tbdd-' + k} type="date" className="inp sm" value={cur.due} onChange={(e) => set({ due: e.target.value })} />
    </span>
  );
}

function BaseSection(p: {
  sec: SpecSectionDef; spec: Spec; editable: boolean; costs: boolean; draft: Record<string, string>; edit(k: string, v: string): void;
  rows: ReturnType<typeof quote>['changeRows']; partRows: ReturnType<typeof quote>['partRows'];
  changes: ChangePoint[]; parts: NewPart[]; setChanges(c: ChangePoint[]): void; setParts(p: NewPart[]): void; onRecheck?(): void; checking?: boolean;
}) {
  const { spec, editable, costs } = p;
  const base = BASE_MODELS.find((b) => b.id === spec.baseModel);
  return (
    <div className="spec-sec">
      <h4>{p.sec.title} <span className="chip">Not on the customer sheet</span></h4>
      <div className="spec-row">
        <span className="no num">·</span>
        <label htmlFor="spec-baseModel">Base Model (for reference)<span className="req" aria-hidden="true"> *</span><span className="sr-only"> (required)</span></label>
        <div className="cell-stack">
          {editable
            ? <select id="spec-baseModel" className={'sel ' + ('baseModel' in p.draft ? 'changed' : '')} value={spec.baseModel ?? ''} onChange={(e) => p.edit('baseModel', e.target.value)}>
                <option value="">Pick an Amber CBU base model</option>
                {BASE_MODELS.map((b) => <option key={b.id} value={b.id}>{b.code}: {b.k} {b.star}S, {b.idu} + {b.odu}</option>)}
              </select>
            : <input id="spec-baseModel" readOnly value={base ? base.code + ' (' + base.idu + ' + ' + base.odu + ')' : ''} placeholder="Not picked" />}
          {!base ? <span className="small warn-t">No base model: costing can't split the price into base + change points.</span> : null}
        </div>
        <span className="x small muted">Internal</span>
      </div>

      <div className="sub-h">Change Point List</div>
      <ChangeGrid rows={p.rows} list={p.changes} editable={editable} costs={costs} onChange={p.setChanges} />
      <p className="small muted" style={{ margin: '4px 10px 0' }}>Rows marked "From the spec" are found by comparing the coil, pipe, chassis and part-code rows with the base model; the engine prices them. Other rows are priced by Costing. Paste rows copied from Excel (Field, From, To).</p>

      <div className="sub-h">New Part List</div>
      <PartGrid rows={p.partRows} list={p.parts} editable={editable} costs={costs} onChange={p.setParts} onRecheck={p.onRecheck} checking={p.checking} />
      <p className="small muted" style={{ margin: '4px 10px 0' }}>Bought-out slots priced from the approved-parts master: {Object.values(PART_SLOT_NAME).join(', ')}.</p>
    </div>
  );
}
