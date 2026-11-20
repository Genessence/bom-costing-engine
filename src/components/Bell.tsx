/* Notification bell: unread count, a short list, and one click opens the exact model and cell. Polls quietly. */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { canOpen } from '../domain/permissions';
import { useSession, useUser } from '../state/session';

export function Bell() {
  const u = useUser();
  const { data, patch } = useSession();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const unread = data.notifs.filter((n) => !n.read).length;

  useEffect(() => {
    const t = setInterval(() => { api.notifications().then((notifs) => patch({ notifs }), () => undefined); }, 8000);
    return () => clearInterval(t);
  }, [patch, u.id]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); document.getElementById('bellBtn')?.focus(); } };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    setTimeout(() => (box.current?.querySelector('.bell-pop button') as HTMLElement | null)?.focus(), 0);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  const go = async (id: string, rm: string, key?: string) => {
    setOpen(false);
    api.markRead([id]).then((notifs) => patch({ notifs }), () => undefined);
    if (canOpen(u.role, 'spec')) nav('/spec/' + rm + (key ? '?cell=' + encodeURIComponent(key) : ''));
    else nav('/requests/' + rm);
  };
  return (
    <div className="bell-wrap" ref={box}>
      <button id="bellBtn" className="bell" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        aria-label={unread ? unread + ' unread notification' + (unread > 1 ? 's' : '') : 'Notifications'}>
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22a2.5 2.5 0 0 0 2.5-2.5h-5A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5-6.7V3.5a2 2 0 1 0-4 0v.8A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2Z" fill="currentColor" /></svg>
        {unread ? <span className="bell-n">{unread > 9 ? '9+' : unread}</span> : null}
      </button>
      {open ? (
        <div className="bell-pop" role="dialog" aria-label="Notifications" onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node)) setOpen(false); }}>
          <div className="bell-h"><b>Notifications</b><span className="spacer"></span>
            {unread ? <button className="linkish small" onClick={() => api.markRead('all').then((notifs) => { patch({ notifs }); setMsg('All notifications marked read'); })}>Mark all read</button> : null}</div>
          <ul className="bell-list">
            {data.notifs.length ? data.notifs.slice(0, 20).map((n) => (
              <li key={n.id}><button className={'bell-it ' + (n.read ? '' : 'unread')} onClick={() => void go(n.id, n.rm, n.key)}>
                <span className="bell-dot" aria-hidden="true"></span>{n.read ? null : <span className="sr-only">Unread: </span>}
                <span><b>{n.title}</b><span className="small sub bell-body">{n.body}</span><span className="small muted">{n.t} · {n.rm}{n.key ? ' · opens the cell' : ''}</span></span>
              </button></li>
            )) : <li className="empty small">No notifications yet.</li>}
          </ul>
        </div>
      ) : null}
      <span className="sr-only" aria-live="polite">{msg || (unread ? unread + ' unread' : '')}</span>
    </div>
  );
}
