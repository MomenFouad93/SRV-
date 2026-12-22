// Configuration, master key and password hashing. Shared by the web server and the setup command.
import crypto from 'node:crypto'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import zlib from 'node:zlib'; import { promisify } from 'node:util';
import { openStore } from './store.js'; import { createCore } from '../core/core.js';
const scrypt = promisify(crypto.scrypt), P = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const root = path.resolve(import.meta.dirname, '..');
try { process.loadEnvFile(path.join(root, '.env')); } catch { }
const env = process.env;
export const cfg = {
  root, env, dataDir: path.resolve(root, env.SRV_DATA_DIR || 'data'), port: +(env.PORT || 3000), host: env.HOST || '127.0.0.1', publicUrl: (env.PUBLIC_URL || '').replace(/\/$/, ''), trustProxy: env.TRUST_PROXY === '1',
  tls: env.TLS_CERT && env.TLS_KEY ? { cert: fs.readFileSync(env.TLS_CERT), key: fs.readFileSync(env.TLS_KEY) } : null,
  entra: env.ENTRA_TENANT_ID && env.ENTRA_CLIENT_ID && env.ENTRA_CLIENT_SECRET ? { tenant: env.ENTRA_TENANT_ID, id: env.ENTRA_CLIENT_ID, secret: env.ENTRA_CLIENT_SECRET } : null,
  sso: env.SSO === '1', mail: env.MAIL_MODE || 'off', mailFrom: env.MAIL_FROM || '', reportDir: env.REPORT_DIR || '', privateDir: path.resolve(root, env.SRV_PRIVATE_DIR || 'private')
};
cfg.secure = !!cfg.tls || cfg.publicUrl.startsWith('https://');
function masterKey() {
  if (env.SRV_MASTER_KEY) { const k = Buffer.from(env.SRV_MASTER_KEY, 'base64'); if (k.length !== 32) throw new Error('SRV_MASTER_KEY must be 32 bytes in base64'); return k; }
  const f = env.SRV_KEY_FILE || path.join(os.homedir(), '.srvplus', 'master.key');
  if (!fs.existsSync(f)) { if (fs.existsSync(path.join(cfg.dataDir, 'srvplus.db'))) throw new Error(`Master key not found at ${f}. Restore it from your backup; the data cannot be read without it.`); fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); fs.writeFileSync(f, crypto.randomBytes(32).toString('base64'), { mode: 0o600 }); console.log(`New master key created: ${f}\nKeep a copy in a safe place. Without it the data cannot be opened.`); }
  return Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'base64');
}
const dummy = 's1$' + crypto.randomBytes(16).toString('base64url') + '$' + crypto.randomBytes(32).toString('base64url');
const pw = {
  async hash(p) { const s = crypto.randomBytes(16); return `s1$${s.toString('base64url')}$${(await scrypt(p.normalize('NFKC'), s, 32, P)).toString('base64url')}`; },
  async verify(p, h) { const [, s, d] = (h || dummy).split('$'), k = await scrypt(p.normalize('NFKC'), Buffer.from(s, 'base64url'), 32, P); return crypto.timingSafeEqual(k, Buffer.from(d, 'base64url')) && !!h; }
};
export async function boot(over = {}) {
  const mk = over.masterKey || masterKey(), st = openStore(over.dataDir || cfg.dataDir, mk);
  const ctx = { key: Buffer.from(crypto.hkdfSync('sha256', mk, 'srvplus', 'tokens', 32)), store: st.store, log: st.log, blob: st.blob, pw, now: () => Date.now(), inflateRaw: b => zlib.inflateRawSync(b, { maxOutputLength: 3e7 }), sso: !!cfg.entra, ssoOnly: cfg.sso, mailMode: cfg.mail, demo: env.SRV_DEMO === '1', ...over.ctx };
  const core = createCore(ctx); await st.store.tx(() => core.init()); return { core, ctx, ...st };
}
