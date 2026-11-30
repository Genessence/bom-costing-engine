/* Criteria as dropdowns only, filled from the active Master data values. No free text: a missing value has to be
   added in Master data by Costing or Admin. A value already on the record stays listed (marked inactive). */
import { CRITERIA, optionsFor, valueText } from '../domain/criteria';
import type { Criteria, CriterionKey, MdmList } from '../domain/types';

export const NOT_IN_LIST = 'Not in the list? Ask Costing/Admin to add it in Master data';

export function CriteriaFields({ lists, value, onChange, idPrefix, keys, disabled, compact }: {
  lists: MdmList[]; value: Criteria; onChange(c: Criteria): void; idPrefix: string; keys?: CriterionKey[]; disabled?: boolean; compact?: boolean;
}) {
  const shown = CRITERIA.filter((c) => !keys || keys.includes(c.key));
  return (
    <div className={'crit-grid' + (compact ? ' compact' : '')}>
      {shown.map((c) => {
        const id = idPrefix + '-' + c.key;
        const cur = value[c.key];
        const opts = optionsFor(lists, c.key, cur);
        return (
          <div key={c.key} className="field">
            <label htmlFor={id}>{c.label}</label>
            <select id={id} className={'sel' + (cur ? ' on' : '')} value={cur ?? ''} disabled={disabled}
              onChange={(e) => { const n = { ...value }; if (e.target.value) n[c.key] = e.target.value; else delete n[c.key]; onChange(n); }}>
              <option value="">Any</option>
              {opts.map((o) => <option key={o.id} value={o.id}>{valueText(o)}{o.active ? '' : ' (inactive)'}</option>)}
              <option value="" disabled>{NOT_IN_LIST}</option>
            </select>
          </div>
        );
      })}
      {disabled ? null : <p className="small muted crit-hint">{NOT_IN_LIST}.</p>}
    </div>
  );
}
