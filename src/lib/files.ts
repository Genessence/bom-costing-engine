/* Browser-side file helpers for attachments (customer spec sheets and mails). The API checks type and size again. */
import type { UploadFile } from '../api/client';
import { api } from '../api';

export const MAX_ATTACHMENT = 1_500_000;
export const SPEC_ACCEPT = '.pdf,.xlsx,.xls,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel';
export const MAIL_ACCEPT = SPEC_ACCEPT + ',.png,.jpg,.jpeg,.eml,.msg,.txt,image/png,image/jpeg,message/rfc822,text/plain';

export function readUpload(f: File, accept: string): Promise<UploadFile> {
  const ext = '.' + (f.name.split('.').pop() ?? '').toLowerCase();
  if (!accept.split(',').includes(ext)) return Promise.reject(new Error('That file type is not accepted here'));
  if (f.size > MAX_ATTACHMENT) return Promise.reject(new Error('That file is over 1.5 MB. Attach a smaller one.'));
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res({ name: f.name, type: f.type, dataUrl: String(r.result) });
    r.onerror = () => rej(new Error('The file could not be read'));
    r.readAsDataURL(f);
  });
}

export const sizeText = (n: number) => (n >= 1_000_000 ? (n / 1_000_000).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1000)) + ' KB');

/** Fetches an attachment through the API and hands it to the browser as a download. */
export async function downloadAttachment(id: string): Promise<void> {
  const f = await api.file(id);
  const a = document.createElement('a');
  a.href = f.dataUrl;
  a.download = f.meta.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
