/* Writes a spec back out in Amber's own layout as a real .xlsx: the same column widths, row heights, merges,
   fonts, fills, borders, alignment and conditional format, with the pictures placed in column C.
   SheetJS's community build can't write styles, so this builds the Open XML parts directly and zips them.

   Differences from Amber's file (reported in HANDOFF): pictures are written as drawing anchors over the cells
   rather than Excel 365's "picture in cell" rich values (older Excel and LibreOffice can't read those); theme
   fonts are written as their resolved names; the Change Point and New Part lists write one entry per row in
   column E (Amber's sheet has no columns there) and grow past six rows when needed. */
import { zipSync, strToU8 } from 'fflate';
import { toSheet as cellText } from '../domain/amberXlsx';
import { listBlocks, parseMerge, ref, rowMap, type Layout, type Merge, type XlStyle } from '../domain/amber/layout';
import { refModelById } from '../domain/seed';
import type { ChangePoint, NewPart, PicSlot, Spec } from '../domain/types';

export interface StyledExportInput {
  layout: Layout;
  spec: Spec;
  changes: ChangePoint[];
  parts: NewPart[];
  customer: boolean;
  /** Customer export only: field keys Costing chose not to send; a row is left out when all its fields are. */
  omit?: string[];
  /** Picture bytes by layout file name (idu.png …); per-model IDU/ODU/Remote pictures go in `own`. */
  pictures: Record<string, Uint8Array>;
  own?: Partial<Record<PicSlot, { bytes: Uint8Array; ext: 'png' | 'jpeg' }>>;
}

const x = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  // Strip characters XML 1.0 can't carry.
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''); // eslint-disable-line no-control-regex
const argb = (hex?: string) => (hex ? 'FF' + hex.replace('#', '').toUpperCase().padStart(6, '0').slice(-6) : undefined);
const SLOT_OF: Record<string, PicSlot> = { 'idu.png': 'idu', 'odu.png': 'odu', 'remote.png': 'remote' };

function stylesXml(styles: XlStyle[], dxfFill?: string, dxfFont?: string): string {
  const numFmts: string[] = [];
  const fmtId = (f?: string) => {
    if (!f || f === 'General') return 0;
    let i = numFmts.indexOf(f);
    if (i < 0) { numFmts.push(f); i = numFmts.length - 1; }
    return 164 + i;
  };
  const fonts = styles.map((s) => `<font>${s.font.bold ? '<b/>' : ''}${s.font.italic ? '<i/>' : ''}${s.font.underline ? '<u/>' : ''}<sz val="${s.font.size}"/>${s.font.color ? `<color rgb="${argb(s.font.color)}"/>` : ''}<name val="${x(s.font.name)}"/></font>`);
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>',
    ...styles.map((s) => (s.fill ? `<fill><patternFill patternType="solid"><fgColor rgb="${argb(s.fill)}"/><bgColor indexed="64"/></patternFill></fill>` : '<fill><patternFill patternType="none"/></fill>'))];
  const side = (tag: string, b?: { style: string; color?: string }) => (b ? `<${tag} style="${b.style}"><color rgb="${argb(b.color ?? '#000000')}"/></${tag}>` : `<${tag}/>`);
  const borders = styles.map((s) => `<border>${side('left', s.border.l)}${side('right', s.border.r)}${side('top', s.border.t)}${side('bottom', s.border.b)}<diagonal/></border>`);
  const xfs = styles.map((s, i) => {
    const a = s.align;
    const al = [a.h ? `horizontal="${a.h}"` : '', a.v ? `vertical="${a.v}"` : '', a.wrap ? 'wrapText="1"' : '', a.rotate ? `textRotation="${a.rotate}"` : '', a.indent ? `indent="${a.indent}"` : ''].filter(Boolean).join(' ');
    const nf = fmtId(s.numFmt);
    return `<xf numFmtId="${nf}" fontId="${i}" fillId="${i + 2}" borderId="${i}" xfId="0" applyFont="1" applyFill="1" applyBorder="1"${nf ? ' applyNumberFormat="1"' : ''}${al ? ` applyAlignment="1"><alignment ${al}/></xf>` : '/>'}`;
  });
  const nfXml = numFmts.length ? `<numFmts count="${numFmts.length}">${numFmts.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${x(f)}"/>`).join('')}</numFmts>` : '';
  const dxf = dxfFill ? `<dxfs count="1"><dxf><font><color rgb="${argb(dxfFont ?? '#000000')}"/></font><fill><patternFill><bgColor rgb="${argb(dxfFill)}"/></patternFill></fill></dxf></dxfs>` : '<dxfs count="0"/>';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${nfXml}<fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills><borders count="${borders.length}">${borders.join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>${dxf}</styleSheet>`;
}

interface OutCell { c: number; s: number; v: string | number; f?: string }

/** Builds the workbook. Pure: give it the picture bytes, get the .xlsx bytes. */
export function buildStyledXlsx(inp: StyledExportInput): Uint8Array {
  const L = inp.layout;
  const rm = new Map(rowMap(L).map((r) => [r.r, r]));
  const blocks = listBlocks(L);
  const cellAt = new Map(L.cells.map((c) => [c.r + ':' + c.c, c]));
  const merges = L.merges.map(parseMerge);
  const heights = new Map(L.rows.map((r) => [r.r, r]));

  // Rows the customer never sees: the Costing Specifications section, the base model and both lists.
  const drop = new Set<number>();
  if (inp.customer) {
    const head = L.cells.find((c) => c.c === 2 && /^costing specifications/i.test(String(c.v ?? '')));
    const internal = [...rm.values()].filter((r) => r.mode === 'internal').map((r) => r.r);
    if (head && internal.length) for (let r = head.r; r <= Math.max(...internal); r++) drop.add(r);
    [...rm.values()].filter((r) => r.mode === 'base').forEach((r) => drop.add(r.r));
    [blocks.changes, blocks.parts].forEach((b) => { if (b) for (let r = b.r1; r <= b.r2; r++) drop.add(r); });
    const out = new Set(inp.omit ?? []);
    if (out.size) [...rm.values()].filter((r) => r.keys.every((k) => out.has(k))).forEach((r) => drop.add(r.r));
  }

  // Source row → output rows (a list block grows past its six rows when it has more entries).
  const out: { src: number; outR: number; extra?: number }[] = [];
  const firstOut = new Map<number, number>();
  let o = 0;
  const blockLen = (b: Merge, n: number) => Math.max(b.r2 - b.r1 + 1, n);
  for (let r = 1; r <= L.maxRow; r++) {
    if (drop.has(r)) continue;
    const b = blocks.changes && r === blocks.changes.r1 ? blocks.changes : blocks.parts && r === blocks.parts.r1 ? blocks.parts : null;
    if (b) {
      const n = blockLen(b, b === blocks.changes ? inp.changes.length : inp.parts.length);
      for (let i = 0; i < n; i++) { o++; out.push({ src: Math.min(r + i, b.r2), outR: o, extra: i }); if (!i) firstOut.set(r, o); }
      r = b.r2;
      continue;
    }
    o++;
    out.push({ src: r, outR: o });
    firstOut.set(r, o);
  }

  const rows = new Map<number, OutCell[]>();
  const put = (outR: number, c: OutCell) => { const l = rows.get(outR) ?? []; l.push(c); rows.set(outR, l); };
  const listText = (b: 'changes' | 'parts', i: number): { e: string; f?: number | string } => {
    if (b === 'changes') { const c = inp.changes[i]; return c ? { e: c.label + ': ' + (c.from || '—') + ' → ' + (c.to || '—'), f: inp.customer ? undefined : c.cost ?? '' } : { e: '' }; }
    const p = inp.parts[i];
    if (!p) return { e: '' };
    const bits = [p.pc, p.make, 'qty ' + p.qty, p.size, p.blank ? 'blank ' + p.blank : '', p.weight != null ? p.weight + ' kg' : '', p.material].filter(Boolean);
    return { e: p.desc + (bits.length ? ' (' + bits.join(', ') + ')' : ''), f: inp.customer ? undefined : p.price ?? '' };
  };

  out.forEach(({ src, outR, extra }) => {
    const blk = blocks.changes && src >= blocks.changes.r1 && src <= blocks.changes.r2 ? 'changes' : blocks.parts && src >= blocks.parts.r1 && src <= blocks.parts.r2 ? 'parts' : null;
    for (let c = 1; c <= L.maxCol; c++) {
      const cell = cellAt.get(src + ':' + c);
      if (blk && extra != null) {
        if (c === 5) { const t = listText(blk, extra); put(outR, { c, s: cell?.s ?? 0, v: t.e }); if (t.f != null && t.f !== '') put(outR, { c: 6, s: cell?.s ?? 0, v: t.f }); continue; }
        if (extra > 0 && c !== 1) { put(outR, { c, s: cell?.s ?? 0, v: '' }); continue; }
      }
      if (!cell) continue;
      const info = c === 5 ? rm.get(src) : undefined;
      let v: string | number = cell.v ?? '';
      if (info) {
        if (info.mode === 'base') v = refModelById(inp.spec.baseModel)?.code ?? '';
        else { const k = info.keys.find((q) => q !== 'evWall' && q !== 'cdWall') ?? info.keys[0]; const t = cellText(k, inp.spec); v = t == null ? '' : typeof t === 'number' ? t : String(t); }
      }
      // Keep a formula only while it and every row it points at stay where they were.
      const refsOk = (f: string) => [...f.matchAll(/[A-Z]+(\d+)/g)].every((mm) => firstOut.get(Number(mm[1])) === Number(mm[1]));
      const f = cell.f && outR === src && refsOk(cell.f) ? cell.f : undefined;
      put(outR, { c, s: cell.s, v, f });
    }
  });

  // Merges: kept when all their rows are kept; a list block's label merge stretches with the block.
  const mergeOut: string[] = [];
  merges.forEach((m) => {
    if (inp.customer && [...Array(m.r2 - m.r1 + 1)].some((_, i) => drop.has(m.r1 + i))) return;
    const r1 = firstOut.get(m.r1);
    if (r1 == null) return;
    const isBlock = (blocks.changes && m.r1 === blocks.changes.r1 && m.c1 === 2) || (blocks.parts && m.r1 === blocks.parts.r1 && m.c1 === 2);
    const r2 = isBlock ? r1 + blockLen(m, m.r1 === blocks.changes?.r1 ? inp.changes.length : inp.parts.length) - 1 : (firstOut.get(m.r2) ?? r1 + (m.r2 - m.r1));
    mergeOut.push(ref(r1, m.c1) + ':' + ref(r2, m.c2));
  });

  // Pictures over column C, spanning the group the picture belongs to.
  const media: { name: string; bytes: Uint8Array; ext: string }[] = [];
  const anchors: string[] = [];
  L.pictures.forEach((pic) => {
    const r1 = firstOut.get(pic.r);
    if (r1 == null) return;
    const slot = SLOT_OF[pic.file];
    const own = slot ? inp.own?.[slot] : undefined;
    const bytes = own?.bytes ?? inp.pictures[pic.file];
    if (!bytes) return;
    const m = merges.find((q) => q.r1 === pic.r && (q.c1 === 2 || q.c1 === 3));
    const r2 = (m ? firstOut.get(m.r2) : r1) ?? r1;
    const ext = own?.ext ?? 'png';
    const n = media.length + 1;
    media.push({ name: 'image' + n + '.' + ext, bytes, ext });
    anchors.push(`<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>2</xdr:col><xdr:colOff>38100</xdr:colOff><xdr:row>${r1 - 1}</xdr:row><xdr:rowOff>38100</xdr:rowOff></xdr:from><xdr:to><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${r2}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${n + 1}" name="${x(pic.label)}" descr="${x(pic.label)}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId${n}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:twoCellAnchor>`);
  });

  const colsXml = L.cols.length ? `<cols>${L.cols.map((c) => `<col min="${c.c}" max="${c.c}" width="${c.chars.toFixed(4)}" customWidth="1"/>`).join('')}${inp.customer ? '' : '<col min="6" max="6" width="16" customWidth="1"/>'}</cols>` : '';
  const sheetData = [...rows.keys()].sort((a, b) => a - b).map((r) => {
    const src = out.find((q) => q.outR === r)!.src;
    const h = heights.get(src);
    const cells = rows.get(r)!.sort((a, b) => a.c - b.c).map((c) => {
      const at = ref(r, c.c);
      if (c.f) return `<c r="${at}" s="${c.s}"><f>${x(c.f)}</f><v>${typeof c.v === 'number' ? c.v : x(String(c.v))}</v></c>`;
      if (typeof c.v === 'number') return `<c r="${at}" s="${c.s}"><v>${c.v}</v></c>`;
      if (c.v === '') return `<c r="${at}" s="${c.s}"/>`;
      return `<c r="${at}" s="${c.s}" t="inlineStr"><is><t xml:space="preserve">${x(String(c.v))}</t></is></c>`;
    }).join('');
    return `<row r="${r}"${h ? ` ht="${h.pt}" customHeight="1"` : ''}>${cells}</row>`;
  }).join('');
  const cf = L.cond.map((c) => {
    const rr = parseMerge(c.sqref.includes(':') ? c.sqref : c.sqref + ':' + c.sqref);
    const a = firstOut.get(rr.r1), b = firstOut.get(rr.r2);
    if (a == null || b == null) return '';
    const sq = ref(a, rr.c1) + ':' + ref(b, rr.c2);
    return `<conditionalFormatting sqref="${sq}"><cfRule type="containsText" dxfId="0" priority="1" operator="containsText" text="${x(c.text)}"><formula>NOT(ISERROR(SEARCH("${x(c.text)}",${ref(a, rr.c1)})))</formula></cfRule></conditionalFormatting>`;
  }).join('');
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews><sheetFormatPr defaultRowHeight="${L.defaultRowPt}"/>${colsXml}<sheetData>${sheetData}</sheetData>${mergeOut.length ? `<mergeCells count="${mergeOut.length}">${mergeOut.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}${cf}<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>${media.length ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${media.length ? '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' : ''}<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`),
    'docProps/app.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>BOM Costing</Application></Properties>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${x(L.sheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8(stylesXml(L.styles, L.cond[0]?.style.fill, L.cond[0]?.style.fontColor)),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
  };
  if (media.length) {
    files['xl/worksheets/_rels/sheet1.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>`);
    files['xl/drawings/drawing1.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${anchors.join('')}</xdr:wsDr>`);
    files['xl/drawings/_rels/drawing1.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${media.map((m, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${m.name}"/>`).join('')}</Relationships>`);
    media.forEach((m) => { files['xl/media/' + m.name] = m.bytes; });
  }
  return zipSync(files, { level: 6 });
}

/* ----- browser side: fetch the pictures, then download ----- */
function dataUrlBytes(u: string): { bytes: Uint8Array; ext: 'png' | 'jpeg' } | undefined {
  const m = u.match(/^data:image\/(png|jpeg);base64,(.+)$/);
  if (!m) return undefined;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, ext: m[1] as 'png' | 'jpeg' };
}

export async function downloadStyledXlsx(args: Omit<StyledExportInput, 'pictures' | 'own'> & { pics: Partial<Record<PicSlot, string>>; fileBase: string }) {
  const pictures: Record<string, Uint8Array> = {};
  await Promise.all(args.layout.pictures.map(async (p) => {
    try { const r = await fetch('/amber-spec/' + p.file); if (r.ok) pictures[p.file] = new Uint8Array(await r.arrayBuffer()); } catch { /* missing picture: left out */ }
  }));
  const own: StyledExportInput['own'] = {};
  (Object.keys(args.pics) as PicSlot[]).forEach((s) => { const b = args.pics[s] && dataUrlBytes(args.pics[s]!); if (b) own[s] = b; });
  const bytes = buildStyledXlsx({ ...args, pictures, own });
  const safe = args.fileBase.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60) || 'spec';
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `BOM_Costing_${safe}${args.customer ? '_customer' : '_internal'}.xlsx`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return bytes;
}
