/* Similar-model results: a tick or cross per picked criterion, the match score, "BOM exists" and when it was last
   costed. The last quote only arrives for Costing (the API leaves it out for everyone else). */
import { Link } from 'react-router-dom';
import { CRITERIA } from '../domain/criteria';
import { fmt } from '../domain/format';
import type { CriterionKey, SimilarHit } from '../domain/types';
import { BrandDot } from './ui';

export function SimilarTable({ hits, keys, selected, onToggle, caption, linkTo }: {
  hits: SimilarHit[]; keys: CriterionKey[]; selected?: Set<string>; onToggle?(id: string): void; caption: string; linkTo?(h: SimilarHit): string;
}) {
  const cols = CRITERIA.filter((c) => keys.includes(c.key));
  const quotes = hits.some((h) => h.lastQuote);
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="tbl sim-tbl"><caption className="sr-only">{caption}</caption><thead><tr>
        {onToggle ? <th><span className="sr-only">Select</span></th> : null}
        <th>Model</th>{cols.map((c) => <th key={c.key} className="c" title={c.label}><span aria-hidden="true">{c.short}</span><span className="sr-only">{c.label}</span></th>)}<th className="r">Match</th><th>BOM</th><th>Last costed</th>{quotes ? <th className="r">Last quote</th> : null}
      </tr></thead><tbody>
        {hits.map((h) => { const on = selected?.has(h.id) ?? false; return (
          <tr key={h.id} className={on ? 'sel-row' : ''}>
            {onToggle ? <td><input type="checkbox" id={'sim-' + h.id} checked={on} onChange={() => onToggle(h.id)} aria-label={'Select ' + h.code} /></td> : null}
            <td>{linkTo ? <Link to={linkTo(h)}><b>{h.code}</b></Link> : <label htmlFor={onToggle ? 'sim-' + h.id : undefined}><b>{h.code}</b></label>}<div className="small"><BrandDot b={h.brand} /> <span className="muted">{h.name}</span></div></td>
            {cols.map((c) => <td key={c.key} className="c">{h.ticks[c.key] ? <><span className="tick" aria-hidden="true">✓</span><span className="sr-only">matches</span></> : <><span className="cross" aria-hidden="true">✕</span><span className="sr-only">differs</span></>}</td>)}
            <td className="r"><b className="num">{h.score}/{h.of}</b></td>
            <td>{h.hasBom ? <span className="chip mint">BOM exists</span> : <span className="chip">No BOM</span>}</td>
            <td className="small">{h.lastCosted ?? <span className="muted">Never</span>}</td>
            {quotes ? <td className="r num small">{h.lastQuote ? 'v' + h.lastQuote.v + ' ' + fmt.inr(h.lastQuote.total) : '—'}</td> : null}
          </tr>); })}
      </tbody></table>
    </div>
  );
}
