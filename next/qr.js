// Minimal QR encoder: byte mode, error level M, versions 1-10 (up to 213 bytes). Returns a matrix of 0/1.
const V = [0, [10, 1, 16], [16, 1, 28], [26, 1, 44], [18, 2, 32], [24, 2, 43], [16, 4, 27], [18, 4, 31], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44]];
const AL = [0, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const EXP = [], LOG = []; for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x > 255) x ^= 285; }
const mul = (a, b) => a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0;
function ecc(data, n) {
  let g = [1]; for (let i = 0; i < n; i++) { const r = Array(g.length + 1).fill(0); g.forEach((c, j) => { r[j] ^= c; r[j + 1] ^= mul(c, EXP[i]); }); g = r; }
  const r = [...data, ...Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = r[i]; if (f) g.forEach((c, j) => r[i + j] ^= mul(c, f)); }
  return r.slice(data.length);
}
const bch = (v, p, n) => { let d = v << n; const top = Math.floor(Math.log2(p)); while (d && Math.floor(Math.log2(d)) >= top) d ^= p << (Math.floor(Math.log2(d)) - top); return (v << n) | d; };
const MASK = [(r, c) => (r + c) % 2 == 0, r => r % 2 == 0, (r, c) => c % 3 == 0, (r, c) => (r + c) % 3 == 0, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 == 0, (r, c) => (r * c) % 2 + (r * c) % 3 == 0, (r, c) => ((r * c) % 2 + (r * c) % 3) % 2 == 0, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2 == 0];
export function qr(text) {
  const bytes = [...new TextEncoder().encode(text)];
  let v = 1, blocks, total;
  for (; v <= 10; v++) { const [, a, b, c = 0, d = 0] = V[v]; total = a * b + c * d; blocks = [...Array(a).fill(b), ...Array(c).fill(d)]; if (bytes.length <= total - (v > 9 ? 3 : 2)) break; }
  if (v > 10) throw new Error('QR text too long');
  let bits = '0100' + bytes.length.toString(2).padStart(v > 9 ? 16 : 8, '0') + bytes.map(b => b.toString(2).padStart(8, '0')).join('');
  bits += '0000'.slice(0, Math.min(4, total * 8 - bits.length)); while (bits.length % 8) bits += '0';
  const cw = bits.match(/.{8}/g).map(x => parseInt(x, 2)); for (let p = 236; cw.length < total; p ^= 236 ^ 17) cw.push(p);
  let o = 0; const D = blocks.map(n => cw.slice(o, o += n)), E = D.map(d => ecc(d, V[v][0])), out = [];
  for (let i = 0; i < Math.max(...blocks); i++) D.forEach(d => i < d.length && out.push(d[i]));
  for (let i = 0; i < V[v][0]; i++) E.forEach(e => out.push(e[i]));
  const N = 17 + 4 * v, m = Array.from({ length: N }, () => Array(N).fill(null)), fn = Array.from({ length: N }, () => Array(N).fill(false));
  const set = (r, c, x) => { if (r >= 0 && c >= 0 && r < N && c < N) { m[r][c] = x ? 1 : 0; fn[r][c] = true; } };
  for (const [R, C] of [[0, 0], [0, N - 7], [N - 7, 0]]) for (let r = -1; r < 8; r++) for (let c = -1; c < 8; c++) { const q = Math.max(Math.abs(r - 3), Math.abs(c - 3)); set(R + r, C + c, q <= 3 && q != 2); }
  for (const r of AL[v]) for (const c of AL[v]) if (!fn[r][c]) for (let i = -2; i < 3; i++) for (let j = -2; j < 3; j++) set(r + i, c + j, Math.max(Math.abs(i), Math.abs(j)) != 1);
  for (let i = 8; i < N - 8; i++) { if (!fn[6][i]) set(6, i, i % 2 == 0); if (!fn[i][6]) set(i, 6, i % 2 == 0); }
  const info = k => { const f = bch(k, 0x537, 10) ^ 0x5412; for (let i = 0; i < 15; i++) { const b = f >> i & 1; if (i < 6) set(i, 8, b); else if (i < 8) set(i + 1, 8, b); else set(N - 15 + i, 8, b); if (i < 8) set(8, N - 1 - i, b); else if (i < 9) set(8, 7, b); else set(8, 14 - i, b); } set(N - 8, 8, 1); };
  info(0);
  if (v > 6) { const f = bch(v, 0x1f25, 12); for (let i = 0; i < 18; i++) { const b = f >> i & 1, a = Math.floor(i / 3), c = i % 3 + N - 11; set(a, c, b); set(c, a, b); } }
  const s = out.map(b => b.toString(2).padStart(8, '0')).join(''); let k = 0;
  for (let c = N - 1, up = true; c > 0; c -= 2, up = !up) { if (c == 6) c--; for (let i = 0; i < N; i++) for (const cc of [c, c - 1]) { const r = up ? N - 1 - i : i; if (!fn[r][cc]) m[r][cc] = +(s[k++] || 0); } }
  const pen = x => { let p = 0, dark = 0; for (let r = 0; r < N; r++) for (const at of [i => x[r][i], i => x[i][r]]) { let run = 1; for (let i = 1; i <= N; i++) { if (i < N && at(i) == at(i - 1)) run++; else { if (run > 4) p += run - 2; run = 1; } } } for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) { dark += x[r][c]; if (r && c && x[r][c] == x[r - 1][c] && x[r][c] == x[r][c - 1] && x[r][c] == x[r - 1][c - 1]) p += 3; } return p + Math.floor(Math.abs(dark / N / N * 20 - 10)) * 10; };
  let best, bp = Infinity;
  for (let k = 0; k < 8; k++) { info(k); const x = m.map((row, r) => row.map((b, c) => fn[r][c] ? b : b ^ MASK[k](r, c))); const p = pen(x); if (p < bp) { bp = p; best = x; } }
  return best;
}
