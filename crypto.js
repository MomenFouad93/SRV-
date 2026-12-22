// Shared crypto helpers. Uses only the platform's WebCrypto (same in Node 22+ and browsers).
const te = new TextEncoder();
const S = globalThis.crypto.subtle;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
export const random = (n = 24) => b64u(globalThis.crypto.getRandomValues(new Uint8Array(n)));
export const sha = async s => b64u(await S.digest('SHA-256', te.encode(s)));
export async function hmac(key, msg, hash = 'SHA-256') {
  const k = await S.importKey('raw', typeof key === 'string' ? te.encode(key) : key, { name: 'HMAC', hash }, false, ['sign']);
  return new Uint8Array(await S.sign('HMAC', k, typeof msg === 'string' ? te.encode(msg) : msg));
}
export function same(a, b) { // constant-time string compare
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
// Unbiased pick from an alphabet without look-alike characters
export function code(n, abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789') {
  let out = ''; const lim = 256 - (256 % abc.length);
  while (out.length < n) for (const b of globalThis.crypto.getRandomValues(new Uint8Array(n * 2))) if (b < lim && out.length < n) out += abc[b % abc.length];
  return out;
}
export const totpSecret = () => code(32, B32);
export async function totp(secret, step) {
  let bits = ''; for (const c of secret) bits += B32.indexOf(c).toString(2).padStart(5, '0');
  const key = new Uint8Array(bits.match(/.{8}/g).map(x => parseInt(x, 2)));
  const m = new Uint8Array(8); new DataView(m.buffer).setUint32(4, step);
  const h = await hmac(key, m, 'SHA-1'), o = h[19] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0');
}
