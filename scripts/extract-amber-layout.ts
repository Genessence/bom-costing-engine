/* Reads Amber's spec sheet straight from the .xlsx (zip + XML) and writes:
     src/domain/amber/layout.json   column widths, row heights, merges, per-cell styles, labels, default values
     public/amber-spec/*.png        the "place in cell" pictures (they show as #VALUE! in SheetJS and exceljs)
   SheetJS community and exceljs drop styles and in-cell pictures, so this parses the parts itself.

   Run:  node --experimental-strip-types scripts/extract-amber-layout.ts [path/to/Sample_spec_sheet.xlsx]
   Both outputs are Amber material and are gitignored (the repo is public). The app falls back to a plain
   layout built from the spec template when they are missing. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = resolve(process.argv[2] ?? resolve(ROOT, 'docs/amber/Sample_spec_sheet.xlsx'));
const OUT_JSON = resolve(ROOT, 'src/domain/amber/layout.json');
const OUT_PICS = resolve(ROOT, 'public/amber-spec');
const SHEET_NAME = 'SAC INV Specs';
/** Amber's sheet uses columns A–E; anything further right is stray (R11 holds a lone "z"). */
const LAST_COL = 5;

/* ---------- a small XML parser (enough for SpreadsheetML) ---------- */
interface XNode { name: string; attrs: Record<string, string>; children: XNode[]; text: string }
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unesc = (s: string) => s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()]);
function parseXml(xml: string): XNode {
  const root: XNode = { name: '#root', attrs: {}, children: [], text: '' };
  const stack: XNode[] = [root];
  const re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[6] !== undefined) { top.text += unesc(m[6]); continue; }
    if (m[5] !== undefined) { top.text += m[5]; continue; }
    if (!m[2]) continue;
    if (m[1]) { stack.pop(); continue; }
    const attrs: Record<string, string> = {};
    (m[3] || '').replace(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g, (_s, k: string, _q, a?: string, b?: string) => { attrs[k] = unesc(a ?? b ?? ''); return ''; });
    const node: XNode = { name: m[2], attrs, children: [], text: '' };
    top.children.push(node);
    if (!m[4]) stack.push(node);
  }
  return root;
}
const local = (n: string) => n.slice(n.indexOf(':') + 1);
const kids = (n: XNode | undefined, name: string) => (n ? n.children.filter((c) => local(c.name) === name) : []);
const kid = (n: XNode | undefined, name: string) => kids(n, name)[0];
function find(n: XNode, name: string): XNode | undefined {
  for (const c of n.children) { if (local(c.name) === name) return c; const f = find(c, name); if (f) return f; }
  return undefined;
}
function findAll(n: XNode, name: string, out: XNode[] = []): XNode[] {
  for (const c of n.children) { if (local(c.name) === name) out.push(c); findAll(c, name, out); }
  return out;
}
const textOf = (n: XNode): string => n.text + n.children.map(textOf).join('');

/* ---------- cell references ---------- */
const colNum = (letters: string) => [...letters].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0);
const colName = (n: number) => { let s = ''; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
const splitRef = (ref: string) => { const m = /^([A-Z]+)(\d+)$/.exec(ref)!; return { c: colNum(m[1]), r: Number(m[2]) }; };

/* ---------- colours (theme + tint, indexed, rgb) ---------- */
const INDEXED = ['000000','FFFFFF','FF0000','00FF00','0000FF','FFFF00','FF00FF','00FFFF','000000','FFFFFF','FF0000','00FF00','0000FF','FFFF00','FF00FF','00FFFF','800000','008000','000080','808000','800080','008080','C0C0C0','808080','9999FF','993366','FFFFCC','CCFFFF','660066','FF8080','0066CC','CCCCFF','000080','FF00FF','FFFF00','00FFFF','800080','800000','008080','0000FF','00CCFF','CCFFFF','CCFFCC','FFFF99','99CCFF','FF99CC','CC99FF','FFCC99','3366FF','33CCCC','99CC00','FFCC00','FF9900','FF6600','666699','969696','003366','339966','003300','333300','993300','993366','333399','333333'];
function tintHex(hex: string, tint: number): string {
  const ch = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const out = ch.map((v) => Math.round(tint < 0 ? v * (1 + tint) : v + (255 - v) * tint));
  return out.map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('').toUpperCase();
}

const files = unzipSync(new Uint8Array(readFileSync(SRC)));
const part = (p: string) => { const f = files[p]; if (!f) throw new Error('Missing part ' + p + ' in ' + SRC); return strFromU8(f); };
const maybe = (p: string) => (files[p] ? strFromU8(files[p]) : null);
const relsOf = (p: string): Record<string, string> => {
  const dir = p.slice(0, p.lastIndexOf('/'));
  const relsPath = dir + '/_rels/' + p.slice(p.lastIndexOf('/') + 1) + '.rels';
  const xml = maybe(relsPath);
  const out: Record<string, string> = {};
  if (!xml) return out;
  findAll(parseXml(xml), 'Relationship').forEach((r) => {
    const t = r.attrs.Target;
    out[r.attrs.Id] = t.startsWith('/') ? t.slice(1) : resolvePath(dir, t);
  });
  return out;
};
function resolvePath(dir: string, rel: string): string {
  const parts = dir.split('/').filter(Boolean);
  rel.split('/').forEach((s) => { if (s === '..') parts.pop(); else if (s !== '.') parts.push(s); });
  return parts.join('/');
}

/* theme colours: index order dk1, lt1, dk2, lt2, accent1..6, hlink, folHlink; Excel swaps 0↔1 and 2↔3 */
const themeXml = maybe('xl/theme/theme1.xml');
const THEME: string[] = [];
if (themeXml) {
  const scheme = find(parseXml(themeXml), 'clrScheme');
  (scheme?.children ?? []).forEach((c) => {
    const v = c.children[0];
    THEME.push((v?.attrs.lastClr || v?.attrs.val || '000000').toUpperCase());
  });
  [THEME[0], THEME[1]] = [THEME[1], THEME[0]];
  [THEME[2], THEME[3]] = [THEME[3], THEME[2]];
}
function color(n: XNode | undefined): string | undefined {
  if (!n) return undefined;
  let hex: string | undefined;
  if (n.attrs.rgb) hex = n.attrs.rgb.slice(-6).toUpperCase();
  else if (n.attrs.theme != null) hex = THEME[Number(n.attrs.theme)];
  else if (n.attrs.indexed != null) { const i = Number(n.attrs.indexed); hex = i === 64 || i === 65 ? undefined : INDEXED[i]; }
  if (!hex) return undefined;
  if (n.attrs.tint) hex = tintHex(hex, Number(n.attrs.tint));
  return '#' + hex;
}

/* ---------- styles.xml ---------- */
const stylesRoot = parseXml(part('xl/styles.xml'));
const fonts = kids(find(stylesRoot, 'fonts'), 'font').map((f) => ({
  name: kid(f, 'name')?.attrs.val, size: kid(f, 'sz') ? Number(kid(f, 'sz')!.attrs.val) : undefined,
  bold: !!kid(f, 'b') && kid(f, 'b')!.attrs.val !== '0', italic: !!kid(f, 'i') && kid(f, 'i')!.attrs.val !== '0',
  underline: !!kid(f, 'u'), color: color(kid(f, 'color')),
}));
const fills = kids(find(stylesRoot, 'fills'), 'fill').map((f) => {
  const p = kid(f, 'patternFill');
  if (!p || !p.attrs.patternType || p.attrs.patternType === 'none') return undefined;
  return color(kid(p, 'fgColor')) ?? color(kid(p, 'bgColor'));
});
type Side = { style: string; color?: string } | undefined;
const borders = kids(find(stylesRoot, 'borders'), 'border').map((b) => {
  const side = (n: string): Side => { const s = kid(b, n); return s?.attrs.style ? { style: s.attrs.style, color: color(kid(s, 'color')) } : undefined; };
  return { l: side('left'), r: side('right'), t: side('top'), b: side('bottom') };
});
const numFmts: Record<string, string> = {};
kids(find(stylesRoot, 'numFmts'), 'numFmt').forEach((n) => (numFmts[n.attrs.numFmtId] = n.attrs.formatCode));
const xfs = kids(find(stylesRoot, 'cellXfs'), 'xf').map((x) => {
  const a = kid(x, 'alignment')?.attrs ?? {};
  return {
    font: fonts[Number(x.attrs.fontId ?? 0)], fill: fills[Number(x.attrs.fillId ?? 0)], border: borders[Number(x.attrs.borderId ?? 0)],
    align: { h: a.horizontal, v: a.vertical, wrap: a.wrapText === '1', rotate: a.textRotation ? Number(a.textRotation) : undefined, indent: a.indent ? Number(a.indent) : undefined },
    numFmt: numFmts[x.attrs.numFmtId ?? ''],
  };
});
const dxfs = kids(find(stylesRoot, 'dxfs'), 'dxf').map((d) => ({
  fill: (() => { const p = kid(kid(d, 'fill'), 'patternFill'); return p ? color(kid(p, 'bgColor')) ?? color(kid(p, 'fgColor')) : undefined; })(),
  fontColor: color(kid(kid(d, 'font'), 'color')), bold: !!kid(kid(d, 'font'), 'b'),
}));

/* ---------- workbook → sheet ---------- */
const wbRoot = parseXml(part('xl/workbook.xml'));
const wbRels = relsOf('xl/workbook.xml');
const sheetNode = findAll(wbRoot, 'sheet').find((s) => s.attrs.name === SHEET_NAME);
if (!sheetNode) throw new Error('No sheet named "' + SHEET_NAME + '"');
const sheetPath = wbRels[sheetNode.attrs['r:id']];
const sheet = parseXml(part(sheetPath));

const shared = (() => {
  const xml = maybe('xl/sharedStrings.xml');
  return xml ? kids(find(parseXml(xml), 'sst'), 'si').map((si) => findAll(si, 't').map((t) => t.text).join('') || textOf(si)) : [];
})();

/* in-cell pictures: vm (1-based) → valueMetadata bk → rc v → futureMetadata bk → rvb i → rich value → rel index → image */
const vmToImage: Record<number, string> = {};
{
  const meta = maybe('xl/metadata.xml');
  const rv = maybe('xl/richData/rdrichvalue.xml');
  const rvRel = maybe('xl/richData/richValueRel.xml');
  if (meta && rv && rvRel) {
    const metaRoot = parseXml(meta);
    const types = kids(find(metaRoot, 'metadataTypes'), 'metadataType').map((t) => t.attrs.name);
    const future = kids(find(metaRoot, 'futureMetadata'), 'bk').map((bk) => Number(find(bk, 'rvb')?.attrs.i));
    const values = kids(find(metaRoot, 'valueMetadata'), 'bk').map((bk) => kid(bk, 'rc')!.attrs);
    const rvs = kids(find(parseXml(rv), 'rvData'), 'rv').map((r) => kids(r, 'v').map((v) => v.text));
    const relIds = kids(find(parseXml(rvRel), 'richValueRels'), 'rel').map((r) => r.attrs['r:id']);
    const relTargets = relsOf('xl/richData/richValueRel.xml');
    values.forEach((rc, i) => {
      if (types[Number(rc.t) - 1] !== 'XLRICHVALUE') return;
      const rvIndex = future[Number(rc.v)];
      const relIndex = Number(rvs[rvIndex]?.[0]);
      const target = relTargets[relIds[relIndex]];
      if (target) vmToImage[i + 1] = target;
    });
  }
}

/* ---------- sheet geometry ---------- */
const fmt = find(sheet, 'sheetFormatPr')?.attrs ?? {};
const defaultColChars = Number(fmt.defaultColWidth ?? 8.43);
const defaultRowPt = Number(fmt.defaultRowHeight ?? 15);
const px = (chars: number) => Math.round(chars * 7 + 5);
const cols: { c: number; col: string; chars: number; px: number }[] = [];
kids(find(sheet, 'cols'), 'col').forEach((c) => {
  const min = Number(c.attrs.min), max = Math.min(Number(c.attrs.max), LAST_COL);
  for (let i = min; i <= max; i++) cols.push({ c: i, col: colName(i), chars: Number(c.attrs.width), px: px(Number(c.attrs.width)) });
});

const rows: { r: number; pt: number; px: number; custom: boolean }[] = [];
const cells: { ref: string; r: number; c: number; s: number; v?: string; f?: string; pic?: string }[] = [];
let maxRow = 0, maxCol = 0;
kids(find(sheet, 'sheetData'), 'row').forEach((row) => {
  const r = Number(row.attrs.r);
  if (row.attrs.ht) rows.push({ r, pt: Number(row.attrs.ht), px: Math.round(Number(row.attrs.ht) * 4 / 3), custom: row.attrs.customHeight === '1' });
  kids(row, 'c').forEach((c) => {
    const { c: ci } = splitRef(c.attrs.r);
    if (ci > LAST_COL) return;
    const t = c.attrs.t, vNode = kid(c, 'v'), fNode = kid(c, 'f');
    let v: string | undefined;
    if (t === 's' && vNode) v = shared[Number(vNode.text)];
    else if (t === 'inlineStr') v = textOf(kid(c, 'is')!);
    else if (t === 'e') v = undefined; // #VALUE! for in-cell pictures
    else if (vNode) v = vNode.text;
    const cell = { ref: c.attrs.r, r, c: ci, s: Number(c.attrs.s ?? 0), v, f: fNode?.text || undefined, pic: undefined as string | undefined };
    if (c.attrs.vm && vmToImage[Number(c.attrs.vm)]) cell.pic = vmToImage[Number(c.attrs.vm)];
    cells.push(cell);
    maxRow = Math.max(maxRow, r);
    if (v || cell.pic) maxCol = Math.max(maxCol, ci);
  });
});
const merges = kids(find(sheet, 'mergeCells'), 'mergeCell').map((m) => m.attrs.ref);
const cond = kids(find(sheet, 'worksheet') ?? sheet, 'conditionalFormatting').flatMap((cf) => kids(cf, 'cfRule')
  .filter((r) => r.attrs.type === 'containsText' && r.attrs.text)
  .map((r) => ({ sqref: cf.attrs.sqref, text: r.attrs.text, style: dxfs[Number(r.attrs.dxfId)] })));

/* ---------- pictures: readable names, written to public/amber-spec ---------- */
const slug = (s: string) => s.toLowerCase().replace(/\([^)]*\)/g, '').replace(/picture/g, '').replace(/\br-?32\b/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const NAME: Record<string, string> = { connecting: 'connecting-pipes' };
const labelAt = (r: number) => {
  // the group label in column B: the merged block that covers this row, else the cell itself
  const m = merges.map((x) => x.split(':')).find(([a, b]) => { const A = splitRef(a), Bc = splitRef(b); return A.c === 2 && r >= A.r && r <= Bc.r; });
  const row = m ? splitRef(m[0]).r : r;
  return cells.find((c) => c.r === row && c.c === 2)?.v ?? 'row-' + r;
};
mkdirSync(OUT_PICS, { recursive: true });
const used = new Set<string>();
const pictures = cells.filter((c) => c.pic).map((c) => {
  let name = slug(labelAt(c.r)) || 'picture';
  name = NAME[name] ?? name;
  if (used.has(name)) name += '-' + c.r;
  used.add(name);
  const ext = c.pic!.slice(c.pic!.lastIndexOf('.'));
  const file = name + ext;
  writeFileSync(resolve(OUT_PICS, file), files[c.pic!]);
  const out = { cell: c.ref, r: c.r, c: c.c, image: c.pic!.slice(c.pic!.lastIndexOf('/') + 1), file, label: labelAt(c.r) };
  c.pic = file;
  return out;
});

/* only the styles actually used, re-indexed */
const usedStyles = [...new Set(cells.map((c) => c.s))].sort((a, b) => a - b);
const styleIndex = new Map(usedStyles.map((s, i) => [s, i]));
const layout = {
  source: SRC.slice(SRC.lastIndexOf('/') + 1), sheet: SHEET_NAME, extractedAt: new Date().toISOString().slice(0, 10),
  defaultColChars, defaultColPx: px(defaultColChars), defaultRowPt, defaultRowPx: Math.round(defaultRowPt * 4 / 3),
  maxRow, maxCol, cols, rows, merges,
  styles: usedStyles.map((s) => xfs[s]),
  cells: cells.map((c) => ({ ...c, s: styleIndex.get(c.s)! })),
  pictures, cond,
};
mkdirSync(dirname(OUT_JSON), { recursive: true });
writeFileSync(OUT_JSON, JSON.stringify(layout, null, 1));
console.log(`layout.json: ${cols.length} cols, ${rows.length} custom rows, ${merges.length} merges, ${layout.styles.length} styles, ${cells.length} cells, ${pictures.length} pictures`);
pictures.forEach((p) => console.log(`  ${p.cell}  ${p.image.padEnd(12)} → public/amber-spec/${p.file}`));
