/* One-click role switcher for the demo: pick any persona and the app re-loads as them, staying on the same screen
   when that role can open it. No sign-out round trip. */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { canOpen } from '../domain/permissions';
import { LOGIN_CARDS, PEOPLE, ROLES } from '../domain/seed';
import type { ModuleId } from '../domain/types';
import { useSession, useUser } from '../state/session';
import { useToast } from '../state/toasts';
import { Avatar } from './ui';

const MOD_OF: Record<string, ModuleId> = { customer: 'history', workbench: 'costing' };

export function RoleSwitch() {
  const u = useUser();
  const { login, signOut } = useSession();
  const nav = useNavigate();
  const loc = useLocation();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    setTimeout(() => items.current[Math.max(0, LOGIN_CARDS.indexOf(u.id))]?.focus(), 0);
    return () => document.removeEventListener('mousedown', close);
  }, [open, u.id]);

  const become = async (id: string) => {
    if (id === u.id) { setOpen(false); return; }
    setBusy(id);
    try {
      const p = await login(id);
      const seg = loc.pathname.split('/')[1] ?? '';
      const mod = (MOD_OF[seg] ?? seg) as ModuleId;
      if (!seg || !canOpen(p.role, mod)) nav('/home');
      setOpen(false);
      toast('Now viewing as ' + p.name + ', ' + ROLES[p.role].label);
      document.getElementById('whoBtn')?.focus();
    } catch (e) { toast((e as Error).message, true); }
    setBusy(null);
  };
  const onKey = (e: KeyboardEvent) => {
    const list = items.current.filter(Boolean) as HTMLButtonElement[];
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { setOpen(false); document.getElementById('whoBtn')?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); list[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); list[list.length - 1]?.focus(); }
  };
  return (
    <div className="who-wrap" ref={box}>
      <button id="whoBtn" className="who" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} aria-label={`Viewing as ${u.name}, ${ROLES[u.role].label}. Switch role`}>
        <Avatar id={u.id} size={30} />
        <span><span className="n">{u.name}</span><span className="r">{PEOPLE[u.id]?.title ?? ROLES[u.role].label}</span></span>
        <span style={{ color: '#9DB8AC', paddingRight: 6 }} aria-hidden="true">⇄</span>
      </button>
      {open ? (
        <div className="who-pop" role="menu" aria-label="Switch role" onKeyDown={onKey}>
          <div className="small muted" style={{ padding: '8px 12px 4px' }}>View the demo as</div>
          {LOGIN_CARDS.map((id, i) => { const p = PEOPLE[id]; return (
            <button key={id} ref={(el) => { items.current[i] = el; }} role="menuitemradio" aria-checked={id === u.id} className={'who-it ' + (id === u.id ? 'on' : '')} onClick={() => void become(id)} disabled={!!busy}>
              <Avatar id={id} size={26} />
              <span><b>{p.name}</b><span className="small muted">{p.title ?? ROLES[p.role].label}</span></span>
              {busy === id ? <span className="small muted">Loading…</span> : id === u.id ? <span aria-hidden="true">✓</span> : null}
            </button>); })}
          <button ref={(el) => { items.current[LOGIN_CARDS.length] = el; }} role="menuitem" className="who-it out" onClick={() => { nav('/home'); signOut(); }}>Sign out to the role picker</button>
        </div>
      ) : null}
    </div>
  );
}
