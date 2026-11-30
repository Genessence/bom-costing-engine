import { useState, type KeyboardEvent as RKE } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { BrandDot, busyLabel, Loaded } from '../../components/ui';
import { CriteriaFields } from '../../components/CriteriaFields';
import { CRITERIA } from '../../domain/criteria';
import { fmt } from '../../domain/format';
import { can } from '../../domain/permissions';
import { FEATURES, IDU_CHASSIS, modelById, ODU_CHASSIS, TODAY } from '../../domain/seed';
import { addDays, daysBetween, isIsoDate, isLate, moveMilestone } from '../../domain/timeline';
import type { Criteria, Milestone, Model } from '../../domain/types';
import type { ModelMaster as MM } from '../../api/client';
import { useSession, useUser } from '../../state/session';
import { useToast } from '../../state/toasts';
import { useUiState } from '../../state/uiMemory';
import { useLoad } from '../../state/useLoad';

/** Model master (Amber's Schedule tab) and, per model, an overview and the development timeline. */
export function ModelMaster() {
  const { id } = useParams();
  const [mm, setMM] = useState<MM | null>(null);
  const state = useLoad(async () => { setMM(await api.models()); }, []);
  return (
    <Loaded state={state} text="Loading model master">{() => {
      if (!mm) return null;
      if (!id) return <MasterList mm={mm} />;
      const m = mm.models.find((x) => x.id === id);
      if (!m) return <div className="empty">Model not found. <Link to="/models">Back to the model master</Link></div>;
      return <ModelPage m={m} ms={mm.timelines[m.id] ?? []} onSaved={(ms) => setMM({ ...mm, timelines: { ...mm.timelines, [m.id]: ms } })}
        onModel={(nm) => setMM({ ...mm, models: mm.models.map((x) => (x.id === nm.id ? { ...x, criteria: nm.criteria } : x)) })} />;
    }}</Loaded>
  );
}

function nextStep(ms: Milestone[]): Milestone | undefined { return ms.find((x) => !x.done); }

function MasterList({ mm }: { mm: MM }) {
  const nav = useNavigate();
  const [q, setQ] = useUiState<string>('modelsQ', () => '');
  const rows = mm.models.filter((m) => !q || (m.brand + ' ' + m.name + ' ' + m.code + ' ' + m.k).toLowerCase().includes(q.toLowerCase()));
  const lateCount = mm.models.filter((m) => (mm.timelines[m.id] ?? []).some((x) => isLate(x))).length;
  return (
    <>
      <div className="page-head">
        <div className="t"><h1>Model master</h1><p>Amber's Schedule tab: every model with its rating, chassis and base model, and where it is in development. Today is {TODAY}.</p></div>
        <div className="row-x"><label className="sr-only" htmlFor="mmQ">Search models</label>
          <input id="mmQ" className="inp" style={{ width: 240 }} placeholder="Search brand, model or K rating" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      <div className="grid g3" style={{ marginBottom: 12 }}>
        <div className="panel kpi"><div className="l">Models</div><div className="v num">{mm.models.length}</div><div className="f">{mm.models.filter((m) => m.scheduleRow).length} Amber CBU base rows from the Schedule</div></div>
        <div className="panel kpi"><div className="l">Behind plan</div><div className={'v num ' + (lateCount ? 'diff-up' : '')}>{lateCount}</div><div className="f">A milestone date has passed without being closed</div></div>
        <div className="panel kpi"><div className="l">Milestones</div><div className="v num">8</div><div className="f">Proto Assy to MP; moving one moves the rest</div></div>
      </div>
      <div className="panel"><div className="panel-b" style={{ overflowX: 'auto' }}>
        <table className="tbl"><caption className="sr-only">Model master</caption><thead><tr>
          <th>Model</th><th>Rating</th><th>Type</th><th className="r">Capacity</th><th>IDU / ODU</th><th>Compressor</th><th>Base model</th><th>Next milestone</th></tr></thead><tbody>
          {rows.map((m) => {
            const ms = mm.timelines[m.id] ?? [], nx = nextStep(ms), late = ms.filter((x) => isLate(x)).length;
            return (
              <tr key={m.id} className="clickable" onClick={() => nav('/models/' + m.id)}>
                <td><BrandDot b={m.brand} /> <Link to={'/models/' + m.id} onClick={(e) => e.stopPropagation()}><b>{m.code}</b></Link><div className="small muted">{m.series}</div></td>
                <td>{m.k} · {m.star}★<div className="small muted">ISEER {m.iseer}</div></td>
                <td className="small">{m.type}</td>
                <td className="r num">{fmt.n(m.capFL)} W</td>
                <td className="small">{m.idu} / {m.odu}</td>
                <td className="small">{m.compressor}</td>
                <td className="small">{m.base ? modelById(m.base)?.code : <span className="chip">Base</span>}</td>
                <td className="small">{nx ? <>{nx.name}<div className={late ? 'diff-up' : 'muted'}>{nx.date}{late ? ' · late' : ''}</div></> : <span className="chip mint">In MP</span>}</td>
              </tr>
            );
          })}
          {!rows.length ? <tr><td colSpan={8} className="empty">No model matches "{q}".</td></tr> : null}
        </tbody></table>
      </div></div>
    </>
  );
}

function ModelPage({ m, ms, onSaved, onModel }: { m: Model; ms: Milestone[]; onSaved(ms: Milestone[]): void; onModel(m: Model): void }) {
  const [tab, setTab] = useUiState<'overview' | 'timeline'>('modelTab:' + m.id, () => 'overview');
  const tabKey = (e: RKE) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      const next = e.key === 'Home' ? 'overview' : e.key === 'End' ? 'timeline' : tab === 'overview' ? 'timeline' : 'overview';
      setTab(next);
      document.getElementById(next === 'overview' ? 'tab-ov' : 'tab-tl')?.focus();
    }
  };
  return (
    <>
      <div className="page-head">
        <div className="t"><div className="crumbs"><Link to="/models">Model master</Link> / {m.code}</div><h1>{m.name}</h1>
          <p>{m.custom ? 'Added by R&D on a request.' : `${m.k} ${m.star}-star ${m.type}, ${m.idu} + ${m.odu}.`}</p></div>
        <div className="seg" role="tablist" aria-label="Model sections">
          <button role="tab" id="tab-ov" aria-controls="pane" tabIndex={tab === 'overview' ? 0 : -1} onKeyDown={tabKey} aria-selected={tab === 'overview'} className={tab === 'overview' ? 'on' : ''} onClick={() => setTab('overview')}>Overview</button>
          <button role="tab" id="tab-tl" aria-controls="pane" tabIndex={tab === 'timeline' ? 0 : -1} onKeyDown={tabKey} aria-selected={tab === 'timeline'} className={tab === 'timeline' ? 'on' : ''} onClick={() => setTab('timeline')}>Development timeline</button>
        </div>
      </div>
      <div id="pane" role="tabpanel" aria-labelledby={tab === 'overview' ? 'tab-ov' : 'tab-tl'}>
        {tab === 'overview' ? <Overview m={m} onModel={onModel} /> : <Timeline m={m} ms={ms} onSaved={onSaved} />}
      </div>
    </>
  );
}

/** Criteria tags for the similar-model finder: dropdowns from Master data only. */
function CriteriaPanel({ m, onModel }: { m: Model; onModel(m: Model): void }) {
  const u = useUser();
  const { data, refresh } = useSession();
  const toast = useToast();
  const [c, setC] = useState<Criteria>(m.criteria ?? {});
  const [busy, setBusy] = useState(false);
  const lists = data.mdm?.lists ?? [];
  const edit = can(u.role, 'model:criteria') && lists.length > 0;
  const dirty = JSON.stringify(c) !== JSON.stringify(m.criteria ?? {});
  const save = async () => {
    setBusy(true);
    try { onModel(await api.saveModelCriteria(m.id, c)); void refresh('catalog', 'mdm', 'audit'); toast('Criteria saved for ' + m.code); }
    catch (e) { toast((e as Error).message, true); }
    setBusy(false);
  };
  return (
    <div className="panel" style={{ marginTop: 16 }}><div className="panel-h"><h3>Criteria</h3><span className="small muted">Used to find similar models</span></div><div className="panel-b">
      {lists.length ? <CriteriaFields lists={lists} value={c} onChange={setC} idPrefix={'mc-' + m.id} disabled={!edit} />
        : <dl className="crit-grid">{CRITERIA.map((k) => <div key={k.key}><dt className="small muted">{k.label}</dt><dd style={{ margin: 0 }}>{(m.criteria?.[k.key] ?? '').split(':').slice(1).join(':') || '—'}</dd></div>)}</dl>}
      {edit ? <div className="row-x" style={{ marginTop: 10 }}><span className="spacer"></span>
        <button className="btn" disabled={!dirty || busy} onClick={() => setC(m.criteria ?? {})}>Reset</button>
        <button className="btn primary" disabled={!dirty || busy} onClick={() => void save()}>{busyLabel(busy, 'Save criteria', 'Saving')}</button></div> : null}
    </div></div>
  );
}

function Overview({ m, onModel }: { m: Model; onModel(m: Model): void }) {
  return <><OverviewTable m={m} /><CriteriaPanel key={m.id + JSON.stringify(m.criteria)} m={m} onModel={onModel} /></>;
}

function OverviewTable({ m }: { m: Model }) {
  const base = m.base ? modelById(m.base) : undefined;
  const rows: [string, string][] = [
    ['Brand / series', m.brand + ' · ' + m.series], ['Model code', m.code], ['Rating', m.custom ? [m.k, m.star ? m.star + '-star' : ''].filter(Boolean).join(', ') || 'From the spec sheet' : `${m.k} (${m.tr.toFixed(1)} TR), ${m.star}-star, ISEER ${m.iseer}`],
    ['Type', m.custom ? 'Added by R&D on a request; the spec lives on the request' : m.type], ['Capacity at full load', m.capFL ? fmt.n(m.capFL) + ' W' : '—'],
    ['Indoor chassis', IDU_CHASSIS[m.idu]?.label ?? m.idu], ['Outdoor chassis', ODU_CHASSIS[m.odu]?.label ?? m.odu], ['Compressor', m.compressor],
    ['Reference model', base ? base.code + ' · ' + base.name : m.custom ? 'None (costed from the chassis BOM)' : 'This is a base model'],
    ['Cost-impact features', m.features.length ? m.features.map((k) => FEATURES.find((f) => f.k === k)?.label).join(', ') : 'None'],
    ['Change points', m.changes.length ? m.changes.map((c) => c.label).join(', ') : 'None'],
    ['New parts', m.parts.length ? m.parts.map((p) => p.desc).join(', ') : 'None'],
  ];
  return (
    <div className="panel"><div className="panel-b" style={{ overflowX: 'auto' }}>
      <table className="tbl"><tbody>{rows.map(([k, v]) => <tr key={k}><td className="muted" style={{ width: 220 }}>{k}</td><td>{v}</td></tr>)}</tbody></table>
      {m.scheduleRow ? <p className="small sub" style={{ marginBottom: 0 }}>From row {m.scheduleRow} of Amber's Schedule tab.</p> : null}
    </div></div>
  );
}

function Timeline({ m, ms, onSaved }: { m: Model; ms: Milestone[]; onSaved(ms: Milestone[]): void }) {
  const u = useUser();
  const toast = useToast();
  const editable = can(u.role, 'timeline:edit');
  const [busy, setBusy] = useState(false);
  if (!ms.length) return <div className="empty">No timeline for this model yet.</div>;

  const save = async (next: Milestone[], msg: string) => {
    setBusy(true);
    try { onSaved(await api.saveTimeline(m.id, next)); toast(msg); }
    catch (e) { toast((e as Error).message, true); }
    setBusy(false);
  };
  const move = (i: number, date: string): boolean => {
    if (date === ms[i].date) return true;
    if (!isIsoDate(date) || date < DATE_MIN || date > DATE_MAX) { toast('Enter a date between ' + DATE_MIN + ' and ' + DATE_MAX, true); return false; }
    if (i > 0 && date < ms[i - 1].date) { toast(ms[i].name + ' can\'t be before ' + ms[i - 1].name + ' (' + ms[i - 1].date + ')', true); return false; }
    const shift = daysBetween(ms[i].date, date);
    void save(moveMilestone(ms, i, date), ms[i].name + ' moved ' + (shift > 0 ? '+' : '') + shift + ' days' + (i < ms.length - 1 ? '; ' + (ms.length - 1 - i) + ' later milestones moved with it' : ''));
    return true;
  };
  const toggleDone = (i: number, done: boolean) => void save(ms.map((x, j) => (j === i ? { ...x, done } : x)), ms[i].name + (done ? ' closed' : ' reopened'));

  const late = ms.filter((x) => isLate(x));
  return (
    <div className="grid" style={{ gap: 12 }}>
      {late.length ? <div className="note warn-note" role="status"><b>{late.length} milestone{late.length > 1 ? 's' : ''} late:</b> {late.map((x) => x.name + ' (due ' + x.date + ')').join(', ')}.</div> : null}
      <div className="panel"><div className="panel-h"><h3>Gantt</h3><span className="small muted">Today {TODAY}</span></div>
        <div className="panel-b" style={{ overflowX: 'auto' }}><Gantt ms={ms} /></div></div>
      <div className="panel"><div className="panel-h"><h3>Milestones</h3>{editable ? <span className="small muted">Change a date and every later milestone moves by the same days</span> : <span className="small muted">Read-only: R&D heads and R&amp;D edit dates</span>}</div>
        <div className="panel-b" style={{ overflowX: 'auto' }}>
          <table className="tbl"><thead><tr><th>Milestone</th><th>Planned date</th><th className="r">Gap</th><th>Status</th></tr></thead><tbody>
            {ms.map((x, i) => {
              const gap = i ? daysBetween(ms[i - 1].date, x.date) : 0, lt = isLate(x);
              return (
                <tr key={x.name}>
                  <td><b>{x.name}</b></td>
                  <td>{editable
                    ? <><label className="sr-only" htmlFor={'ms-' + i}>Date for {x.name}</label>
                      <DateCell key={x.date} id={'ms-' + i} value={x.date} late={lt} min={i ? ms[i - 1].date : DATE_MIN} busy={busy} onCommit={(d) => move(i, d)} /></>
                    : <span className={lt ? 'diff-up' : ''}>{x.date}</span>}</td>
                  <td className="r num small">{i ? '+' + gap + ' d' : 'Start'}</td>
                  <td>{editable
                    ? <span className="row-x"><label className="switch"><input type="checkbox" role="switch" checked={x.done} aria-busy={busy} onChange={(e) => { if (!busy) toggleDone(i, e.target.checked); }} /><span>Done</span><span className="sr-only">: {x.name}</span></label>
                      {!x.done ? <span className={'chip ' + (lt ? 'up' : '')}>{lt ? 'Late' : 'Open'}</span> : null}</span>
                    : <span className={'chip ' + (x.done ? 'mint' : lt ? 'up' : '')}>{x.done ? 'Done' : lt ? 'Late' : 'Open'}</span>}</td>
                </tr>
              );
            })}
          </tbody></table>
        </div></div>
    </div>
  );
}

const DATE_MIN = '2020-01-01', DATE_MAX = '2035-12-31';
/** Date input that saves on blur or Enter only, so typing a year doesn't save in-between values. */
function DateCell({ id, value, late, min, busy, onCommit }: { id: string; value: string; late: boolean; min: string; busy: boolean; onCommit(d: string): boolean }) {
  const [v, setV] = useState(value);
  const commit = () => { if (v !== value && !onCommit(v)) setV(value); };
  return (
    <input id={id} type="date" className={'inp sm ' + (late ? 'late' : '')} style={{ width: 160 }} value={v} min={min} max={DATE_MAX} readOnly={busy} aria-busy={busy}
      onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setV(value); }} />
  );
}

function Gantt({ ms }: { ms: Milestone[] }) {
  const start = addDays(ms[0].date, -7);
  const endDate = [ms[ms.length - 1].date, TODAY].sort().slice(-1)[0];
  const span = Math.max(30, daysBetween(start, addDays(endDate, 14)));
  const L = 230, W = 900, rowH = 30, top = 34, H = top + ms.length * rowH + 10;
  const x = (d: string) => L + ((W - L - 10) * daysBetween(start, d)) / span;
  const months: string[] = [];
  for (let d = start.slice(0, 8) + '01'; d <= addDays(endDate, 14); d = addDays(d.slice(0, 8) + '28', 7).slice(0, 8) + '01') months.push(d);
  const label = ms.map((q) => `${q.name} ${q.date}${q.done ? ' done' : isLate(q) ? ' late' : ''}`).join('; ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ minWidth: 640, width: '100%' }} role="img" aria-label={'Development timeline: ' + label}>
      {months.filter((d) => d >= start).map((d, i, all) => {
        const every = Math.ceil(all.length / 9); // keep month labels from colliding on long timelines
        return (
          <g key={d}><line x1={x(d)} x2={x(d)} y1={top - 6} y2={H} stroke="var(--line-2)" />
            {i % every === 0 ? <text x={x(d) + 4} y={14} fontSize="11" fill="var(--ink-3)">{new Date(d + 'T00:00').toLocaleDateString('en-GB', { month: 'short', year: '2-digit' })}</text> : null}</g>
        );
      })}
      {ms.map((q, i) => {
        const y = top + i * rowH, from = i ? ms[i - 1].date : addDays(q.date, -3), lt = isLate(q);
        const col = q.done ? 'var(--mint)' : lt ? 'var(--up)' : 'var(--cu)';
        return (
          <g key={q.name}>
            <text x={8} y={y + 19} fontSize="12" fill="var(--ink-2)">{q.name.length > 32 ? q.name.slice(0, 31) + '…' : q.name}</text>
            <rect x={x(from)} y={y + 7} width={Math.max(4, x(q.date) - x(from))} height={rowH - 14} rx="4" fill={col} opacity={q.done ? 0.85 : 0.75} />
            <path d={`M${x(q.date)} ${y + 5} l6 10 l-6 10 l-6 -10 z`} fill={col} stroke="#fff" strokeWidth="1" />
            {lt ? <text x={x(q.date) + 10} y={y + 19} fontSize="11" fill="var(--up)" fontWeight="600">Late</text> : null}
          </g>
        );
      })}
      <line x1={x(TODAY)} x2={x(TODAY)} y1={top - 8} y2={H} stroke="var(--pine)" strokeWidth="2" strokeDasharray="4 3" />
      <text x={x(TODAY) > W - 60 ? x(TODAY) - 4 : x(TODAY) + 4} textAnchor={x(TODAY) > W - 60 ? 'end' : 'start'} y={top - 10} fontSize="11" fill="var(--pine)" fontWeight="600">Today</text>
    </svg>
  );
}
