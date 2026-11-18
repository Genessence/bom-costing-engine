import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api';
import type { PicSlot, Request } from '../../domain/types';
import { PICTURE_ACCEPT, shrinkImage } from '../../lib/image';
import { useToast } from '../../state/toasts';

const SLOTS: [PicSlot, string][] = [['idu', 'IDU Picture'], ['odu', 'ODU Picture'], ['remote', 'Remote Picture']];

/** Amber's three picture cells. Pictures are resized in the browser and saved straight away (not part of the draft). */
export function Pictures({ x, editable, onChange }: { x: Request; editable: boolean; onChange(r: Request): void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<PicSlot | null>(null);
  const [open, setOpen] = useState<PicSlot | null>(null);
  const inputs = useRef<Partial<Record<PicSlot, HTMLInputElement | null>>>({});

  const upload = async (slot: PicSlot, f: File | undefined) => {
    if (!f) return;
    setBusy(slot);
    try {
      const url = await shrinkImage(f);
      onChange(await api.uploadPicture(x.id, slot, url));
      toast(SLOTS.find((s) => s[0] === slot)![1] + ' saved');
    } catch (e) { toast((e as Error).message, true); }
    const el = inputs.current[slot];
    if (el) el.value = '';
    setBusy(null);
  };
  const remove = async (slot: PicSlot) => {
    setBusy(slot);
    try { onChange(await api.uploadPicture(x.id, slot, null)); toast('Picture removed'); setTimeout(() => inputs.current[slot] && document.getElementById('picbtn-' + slot)?.focus(), 0); }
    catch (e) { toast((e as Error).message, true); }
    setBusy(null);
  };

  return (
    <div className="spec-sec">
      <h4>Pictures <span className="chip">Saved on upload</span></h4>
      <div className="pics">
        {SLOTS.map(([slot, label]) => {
          const src = x.pics[slot];
          return (
            <figure key={slot} className="pic">
              {src
                ? <button className="pic-thumb" onClick={() => setOpen(slot)} aria-label={'Enlarge ' + label}><img src={src} alt={label} /></button>
                : <div className="pic-thumb empty">No {label.replace(' Picture', '')} picture yet</div>}
              <figcaption>
                <b className="small">{label}</b>
                {editable ? <span className="row-x">
                  <input ref={(el) => { inputs.current[slot] = el; }} type="file" accept={PICTURE_ACCEPT} className="sr-only" id={'pic-' + slot} tabIndex={-1} aria-hidden="true" onChange={(e) => void upload(slot, e.target.files?.[0])} />
                  <button className="btn sm" id={'picbtn-' + slot} disabled={!!busy} onClick={() => inputs.current[slot]?.click()}>{busy === slot ? 'Saving…' : src ? 'Replace' : 'Upload'}<span className="sr-only"> {label}</span></button>
                  {src ? <button className="btn sm ghost" disabled={!!busy} onClick={() => void remove(slot)}>Remove<span className="sr-only"> {label}</span></button> : null}
                </span> : null}
              </figcaption>
            </figure>
          );
        })}
      </div>
      {open && x.pics[open] ? <Lightbox src={x.pics[open]!} label={SLOTS.find((s) => s[0] === open)![1]} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function Lightbox({ src, label, onClose }: { src: string; label: string; onClose(): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); if (e.key === 'Tab') { e.preventDefault(); ref.current?.focus(); } };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, []);
  return createPortal(
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={label} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <figure><img src={src} alt={label} /><figcaption>{label}</figcaption></figure>
      <button ref={ref} className="btn sm lightbox-x" onClick={onClose}>Close</button>
    </div>,
    document.body,
  );
}
