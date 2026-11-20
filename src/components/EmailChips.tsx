/* Email address field with chips: type or paste addresses separated by comma, semicolon, space or Enter.
   Invalid addresses stay as red chips with a message so nothing is silently dropped. */
import { useState, type KeyboardEvent } from 'react';

export const EMAIL_RE = /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/;

export function EmailChips({ id, label, value, onChange, error }: { id: string; label: string; value: string[]; onChange(v: string[]): void; error?: string }) {
  const [draft, setDraft] = useState('');
  const [said, setSaid] = useState('');
  const add = (raw: string) => {
    const parts = raw.split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (!parts.length) return;
    onChange([...new Set([...value, ...parts])]);
    setDraft('');
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (['Enter', ',', ';', ' ', 'Tab'].includes(e.key) && draft.trim()) { if (e.key !== 'Tab') e.preventDefault(); add(draft); }
    else if (e.key === 'Backspace' && !draft && value.length) { setSaid('Removed ' + value[value.length - 1]); onChange(value.slice(0, -1)); }
  };
  const bad = value.filter((a) => !EMAIL_RE.test(a));
  const msg = error ?? (bad.length ? bad.join(', ') + (bad.length > 1 ? ' are' : ' is') + ' not a valid address' : undefined);
  return (
    <div className="chips-field">
      <label htmlFor={id}>{label}</label>
      <div className={'chips ' + (msg ? 'bad' : '')} onClick={() => document.getElementById(id)?.focus()}>
        {value.map((a) => (
          <span key={a} className={'chip-mail ' + (EMAIL_RE.test(a) ? '' : 'bad')}>{a}
            <button type="button" aria-label={'Remove ' + a} onClick={() => { setSaid('Removed ' + a); onChange(value.filter((x) => x !== a)); }}>×</button></span>
        ))}
        <input id={id} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} onBlur={() => add(draft)}
          onPaste={(e) => { const t = e.clipboardData.getData('text'); if (/[\s,;]/.test(t)) { e.preventDefault(); add(t); } }}
          placeholder={value.length ? '' : 'name@company.com'} aria-invalid={msg ? true : undefined} aria-describedby={msg ? id + '-err' : undefined} type="email" autoComplete="email" />
      </div>
      {msg ? <span id={id + '-err'} className="small warn-t" role="status">{msg}</span> : null}
      <span className="sr-only" aria-live="polite">{said}</span>
    </div>
  );
}
