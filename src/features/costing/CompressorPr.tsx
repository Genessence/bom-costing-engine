/* Compressor priced by part code from the quarter-wise Purchase Requisition rates (Costing only). */
import { Spark } from '../../components/charts/Spark';
import { fmt } from '../../domain/format';
import { quarterRates, rateQuarterFor } from '../../domain/pr';
import { useSession } from '../../state/session';

export function PrQuarterPicker({ id = 'prQ' }: { id?: string }) {
  const { prQuarter, prQuarters, setPrQuarter } = useSession();
  if (!prQuarters.length) return null;
  const latest = prQuarters[prQuarters.length - 1];
  return (
    <span className="row-x small" style={{ gap: 4 }}>
      <label htmlFor={id} className="muted">Compressor PR quarter</label>
      <select id={id} className="sel sm" value={prQuarter} onChange={(e) => setPrQuarter(e.target.value === latest ? '' : e.target.value)}>
        {prQuarters.slice().reverse().map((q) => <option key={q} value={q}>{q}{q === latest ? ' (latest)' : ''}</option>)}
      </select>
    </span>
  );
}

export function CompressorPrPanel({ pc }: { pc?: string }) {
  const { data, prQuarter } = useSession();
  const qs = pc ? quarterRates(data.prLines, pc) : [];
  return (
    <div className="panel"><div className="panel-h"><h3>Compressor PR rate</h3><PrQuarterPicker id="prQwb" /></div><div className="panel-b">
      {!pc ? <p className="small muted" style={{ margin: 0 }}>No compressor part code on the spec: priced from the landed compressor rate × size factor.</p>
        : !qs.length ? <p className="small muted" style={{ margin: 0 }}><b>{pc}</b> has no Purchase Requisition lines: priced from the landed compressor rate × size factor.</p> : <>
          {(() => { const used = rateQuarterFor(data.prLines, pc, prQuarter); return used && used !== prQuarter ? <div className="note warn-note small" role="status">No PR for {pc} in {prQuarter}: priced at its {used} rate.</div> : null; })()}
          <div className="row-x"><b>{pc}</b><span className="spacer"></span><Spark vals={qs.map((q) => q.rate)} w={110} h={26} color="#22564A" /></div>
          <table className="tbl" style={{ marginTop: 6 }}><thead><tr><th>Quarter</th><th className="r">PR rate</th><th className="r">Qty</th><th className="r">vs prev.</th></tr></thead><tbody>
            {qs.slice().reverse().map((q, i, arr) => { const prev = arr[i + 1]; const d = prev ? (q.rate - prev.rate) / prev.rate : 0; return (
              <tr key={q.quarter} className={q.quarter === rateQuarterFor(data.prLines, pc, prQuarter) ? 'on-row' : ''}><td className="small">{q.quarter}{q.quarter === rateQuarterFor(data.prLines, pc, prQuarter) ? <b> · used</b> : ''}</td><td className="r num">{fmt.inr(q.rate)}</td><td className="r num small">{fmt.n(q.qty, 0)}</td>
                <td className={'r num small ' + (d > 0 ? 'diff-up' : d < 0 ? 'diff-dn' : '')}>{prev ? (d >= 0 ? '+' : '−') + fmt.n(Math.abs(d) * 100, 1) + '%' : ''}</td></tr>); })}
          </tbody></table>
          <p className="small muted" style={{ margin: '6px 0 0' }}>Qty-weighted average of the quarter's PR lines. A quarter with no PR uses the latest earlier one.</p>
        </>}
    </div></div>
  );
}

/** Every compressor part code with its five-quarter PR trend (Commodities page). */
export function CompressorPrTable() {
  const { data, prQuarter, prQuarters } = useSession();
  const pcs = [...new Set(data.prLines.filter((l) => l.pc.startsWith('CMP-')).map((l) => l.pc))].sort();
  if (!pcs.length) return null;
  return (
    <div className="panel" style={{ marginTop: 16 }}><div className="panel-h"><h3>Compressors: Purchase Requisition rates by quarter</h3><PrQuarterPicker id="prQcom" /></div><div className="panel-b" style={{ overflowX: 'auto' }}>
      <table className="tbl"><thead><tr><th>Part code</th>{prQuarters.map((q) => <th key={q} className={'r ' + (q === prQuarter ? 'on-col' : '')}>{q}</th>)}<th>Trend</th><th className="r">Year on year</th></tr></thead><tbody>
        {pcs.map((pc) => { const qs = quarterRates(data.prLines, pc); const by = new Map(qs.map((q) => [q.quarter, q.rate])); const yoy = qs.length > 1 ? (qs[qs.length - 1].rate - qs[0].rate) / qs[0].rate : 0; return (
          <tr key={pc}><td><b>{pc}</b></td>{prQuarters.map((q) => <td key={q} className={'r num ' + (q === prQuarter ? 'on-col' : '')}>{by.has(q) ? fmt.inr(by.get(q)!) : '—'}</td>)}
            <td><Spark vals={qs.map((q) => q.rate)} w={80} h={22} color="#22564A" /></td><td className={'r num ' + (yoy > 0 ? 'diff-up' : yoy < 0 ? 'diff-dn' : '')}>{(yoy >= 0 ? '+' : '−') + fmt.n(Math.abs(yoy) * 100, 1)}%</td></tr>); })}
      </tbody></table>
      <p className="small muted" style={{ margin: '6px 0 0' }}>Every quote prices its compressor from this table at the selected quarter (latest by default). Compressors without PR lines fall back to the landed duty stack above.</p>
    </div></div>
  );
}
