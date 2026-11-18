/* Browser-side picture shrinking before upload: the mock keeps pictures in localStorage, so each one is
   redrawn to at most 800 px on the long side as a JPEG (typically 40–120 KB). */
const ACCEPT = ['image/png', 'image/jpeg', 'image/webp'];
export const PICTURE_ACCEPT = ACCEPT.join(',');
export const MAX_SOURCE_BYTES = 15 * 1024 * 1024;

export async function shrinkImage(file: File, maxSide = 800, quality = 0.82): Promise<string> {
  if (!ACCEPT.includes(file.type)) throw new Error('Pick a PNG, JPEG or WebP image');
  if (file.size > MAX_SOURCE_BYTES) throw new Error('That image is over 15 MB. Pick a smaller one.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('That file could not be read as an image'));
      i.src = url;
    });
    const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext('2d');
    if (!g) throw new Error('This browser cannot resize images');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}
