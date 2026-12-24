// Small .xlsx reader/writer with no dependencies. The caller supplies inflateRaw(bytes) -> bytes.
const te = new TextEncoder(), td = new TextDecoder();
const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = b => { let c = ~0; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
export const xml = s => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const unxml = s => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const colName = i => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
const colNum = s => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

export function zip(files) {
  const parts = [], cen = []; let off = 0;
  for (const [name, text] of files) {
    const n = te.encode(name), d = typeof text === 'string' ? te.encode(text) : text, h = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46)), k = crc(d);
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(12, 33, true); h.setUint32(14, k, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, n.length, true);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(14, 33, true); c.setUint32(16, k, true); c.setUint32(20, d.length, true); c.setUint32(24, d.length, true); c.setUint16(28, n.length, true); c.setUint32(42, off, true);
    parts.push(new Uint8Array(h.buffer), n, d); cen.push(new Uint8Array(c.buffer), n); off += 30 + n.length + d.length;
  }
  const size = cen.reduce((a, b) => a + b.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
  const all = [...parts, ...cen, new Uint8Array(e.buffer)], out = new Uint8Array(all.reduce((a, b) => a + b.length, 0)); let p = 0; for (const a of all) { out.set(a, p); p += a.length; } return out;
}
// sheets: [{name, rows:[[...]]}] - first row is the header. Text is stored as inline strings, so it can never run as a formula.
export function writeXlsx(sheets) {
  const H = 'http://schemas.openxmlformats.org/', X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const f = [
    ['[Content_Types].xml', `${X}<Types xmlns="${H}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${X}<Relationships xmlns="${H}package/2006/relationships"><Relationship Id="r1" Type="${H}officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${X}<workbook xmlns="${H}spreadsheetml/2006/main" xmlns:r="${H}officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="r${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${X}<Relationships xmlns="${H}package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="r${i + 1}" Type="${H}officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rs" Type="${H}officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${X}<styleSheet xmlns="${H}spreadsheetml/2006/main"><fonts count="2"><font><sz val="10"/><color rgb="FF1C1B3D"/><name val="Century Gothic"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Century Gothic"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF242269"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF1F8"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf applyFont="1"/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf fillId="3" applyFont="1" applyFill="1"/></cellXfs></styleSheet>`]];
  sheets.forEach((s, i) => {
    const w = (s.rows[0] || []).map((_, c) => Math.min(60, Math.max(10, ...s.rows.slice(0, 200).map(r => String(r[c] ?? '').length + 3))));
    f.push([`xl/worksheets/sheet${i + 1}.xml`, `${X}<worksheet xmlns="${H}spreadsheetml/2006/main"><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${w.length ? `<cols>${w.map((x, c) => `<col min="${c + 1}" max="${c + 1}" width="${x}" customWidth="1"/>`).join('')}</cols>` : ''}<sheetData>${s.rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => { const a = `r="${colName(x)}${y + 1}" s="${y ? (y % 2 ? 0 : 2) : 1}"`; return typeof v === 'number' && isFinite(v) ? `<c ${a}><v>${v}</v></c>` : `<c ${a} t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`; }).join('')}</row>`).join('')}</sheetData>${s.rows.length > 1 ? `<autoFilter ref="A1:${colName(w.length - 1)}${s.rows.length}"/>` : ''}</worksheet>`]);
  });
  return zip(f);
}
// Reads the first sheet as rows of strings.
export async function readXlsx(bytes, inflateRaw) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let e = bytes.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not xlsx');
  const files = {}; let p = dv.getUint32(e + 16, true), total = 0;
  for (let i = dv.getUint16(e + 10, true); i > 0; i--) {
    const n = dv.getUint16(p + 28, true); files[td.decode(bytes.subarray(p + 46, p + 46 + n))] = { m: dv.getUint16(p + 10, true), c: dv.getUint32(p + 20, true), u: dv.getUint32(p + 24, true), o: dv.getUint32(p + 42, true) };
    p += 46 + n + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  const get = async name => { const f = files[name]; if (!f) return ''; total += f.u; if (total > 3e7) throw new Error('too large'); const s = f.o + 30 + dv.getUint16(f.o + 26, true) + dv.getUint16(f.o + 28, true), d = bytes.subarray(s, s + f.c); return td.decode(f.m ? await inflateRaw(d) : d); };
  const wb = await get('xl/workbook.xml'), rels = await get('xl/_rels/workbook.xml.rels');
  const rid = (wb.match(/<(?:\w+:)?sheet [^>]*r:id="([^"]+)"/) || [])[1], rel = (rels.match(/<Relationship [^>]*>/g) || []).find(r => r.includes(`Id="${rid}"`)) || '';
  const target = ((rel.match(/Target="([^"]+)"/) || [])[1] || 'worksheets/sheet1.xml').replace(/^\/?(xl\/)?/, 'xl/');
  // Plain splitting instead of searching patterns: the time stays proportional to the file size, even for a damaged file.
  const cut = (x, a, b) => { const i = x.indexOf(a); if (i < 0) return; const j = x.indexOf(b, i + a.length); return j < 0 ? undefined : x.slice(i + a.length, j); };
  const texts = x => x.split(/<t(?=[ >])/).slice(1).map(p => unxml(cut(p, '>', '</t>') || '')).join('');
  const ss = (await get('xl/sharedStrings.xml')).split('<si>').slice(1).map(texts);
  const rows = [];
  for (const r of (await get(target)).split(/<row(?=[ >])/, 20002).slice(1)) {
    const row = []; for (const p of r.split(/<c(?=[ >])/, 200).slice(1)) { const g = p.indexOf('>'), c = [0, p.slice(0, g), p.slice(g + 1)], ref = (c[1].match(/r="([A-Z]+)/) || [])[1], t = (c[1].match(/t="(\w+)"/) || [])[1], v = cut(c[2], '<v>', '</v>'); const n = ref ? colNum(ref) : row.length; if (n < 100) row[n] = t === 's' ? ss[+v] ?? '' : t === 'inlineStr' ? texts(c[2] || '') : unxml(v ?? ''); }
    rows.push(Array.from(row, x => String(x ?? '').trim()));
  }
  return rows;
}
