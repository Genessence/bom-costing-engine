import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/* Right-hand drawer over a scrim. Esc or a scrim click closes it; focus moves in and comes back. */
export function Drawer({ title, onClose, children, footer, wide }: { title: string; onClose(): void; children: ReactNode; footer?: ReactNode; /** For tables (e.g. similar models): up to 1120 px. */ wide?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onClose = () => close.current();
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key !== 'Tab' || !ref.current) return;
      // Keep focus inside the dialog.
      const f = [...ref.current.querySelectorAll<HTMLElement>('button,input,select,textarea,a[href],[tabindex]:not([tabindex="-1"])')].filter((el) => !el.hasAttribute('disabled'));
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, []);
  return createPortal(
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className={'drawer' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <div className="drawer-h"><h3>{title}</h3><button className="btn sm ghost" onClick={onClose}>Close</button></div>
        <div className="drawer-b">{children}</div>
        {footer ? <div className="drawer-b" style={{ borderTop: '1px solid var(--line)' }}>{footer}</div> : null}
      </aside>
    </div>,
    document.body,
  );
}
