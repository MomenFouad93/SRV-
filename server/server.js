// SRV+ web server. Node built-ins only: no third-party packages.
import http from 'node:http'; import https from 'node:https'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { boot, cfg } from './context.js'; import { startMailer } from './mailer.js'; import { oidc } from './oidc.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const HEAD = { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; manifest-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'camera=(), microphone=(self), geolocation=()', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin' };

export function createServer(app, conf = cfg) {
  const name = conf.secure ? '__Host-srv' : 'srv', H = { ...HEAD, ...(conf.secure ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}) };
  const cookie = (v, age) => `${name}=${v}; Path=/; HttpOnly; SameSite=Strict${conf.secure ? '; Secure' : ''}; Max-Age=${age}`;
  const sso = conf.entra ? oidc(conf, app) : null, stat = new Map(), pub = path.join(conf.root, 'public');
  for (const f of fs.readdirSync(pub)) if (TYPES[path.extname(f)] && f !== 'demo.js') stat.set('/' + f, path.join(pub, f)); stat.set('/', path.join(pub, 'index.html')); const page = f => { const b = fs.readFileSync(f); return f.endsWith('app.js') ? Buffer.from(b.toString().replace('__VER__', version())) : b; };
  const version = () => { const h = crypto.createHash('sha1'); for (const f of new Set(stat.values())) h.update(fs.readFileSync(f)); return h.digest('hex').slice(0, 12); }; for (const f of ['qr', 'xlsx', 'pptx']) stat.set(`/${f}.js`, path.join(conf.root, 'core', f + '.js'));
  const fn = async (req, res) => {
    const send = (s, body, h = {}) => { res.writeHead(s, { ...H, ...h }); res.end(body); }, json = (s, o, h = {}) => send(s, JSON.stringify(o), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...h });
    try {
      let url; try { url = new URL('http://x' + (req.url.startsWith('/') ? req.url : '/')); } catch { return json(404, { error: 'notFound' }); } const ck = Object.fromEntries((req.headers.cookie || '').split(/; */).map(c => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
      const ip = (conf.trustProxy && (req.headers['x-forwarded-for'] || '').split(',').pop().trim().replace(/^\[(.*)\](:\d+)?$/, '$1').replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, '$1')) || req.socket.remoteAddress || '', ua = req.headers['user-agent'] || '';
      if (url.pathname === '/healthz') return json(200, { ok: true });
      if (sso && url.pathname.startsWith('/auth/')) { const r = await sso(url, ck, { ip, ua }); return send(302, '', { Location: r.to, 'Cache-Control': 'no-store', 'Set-Cookie': [...r.cookies || [], ...(r.session ? [cookie(r.session, 43200)] : [])] }); }
      if (url.pathname === '/version.json') return json(200, { v: version(), files: [...stat.keys()].map(f => f.slice(1) || './') });
      if (!url.pathname.startsWith('/api/')) {
        if (!['GET', 'HEAD'].includes(req.method)) return json(405, { error: 'method' }); const f = stat.get(url.pathname); if (!f) return json(404, { error: 'notFound' });
        const b = page(f), tag = `"${crypto.createHash('sha1').update(b).digest('base64url')}"`; if (req.headers['if-none-match'] === tag) return send(304, '', { ETag: tag });
        return send(200, req.method === 'HEAD' ? '' : b, { 'Content-Type': TYPES[path.extname(f)], 'Cache-Control': 'no-cache', ETag: tag });
      }
      let body = {};
      if (req.method !== 'GET') {
        // CSRF: same-site cookie + custom header + same-origin check
        const o = req.headers.origin, oh = o && URL.canParse(o) ? new URL(o).host : ''; if (req.headers['x-srv'] !== '1' || (o && oh !== req.headers.host && o !== conf.publicUrl)) return json(403, { error: 'origin' });
        const max = ck[name] && ['/api/files', '/api/admin/files', '/api/admin/users.import'].includes(url.pathname) ? 7.5e6 : 65536; let n = 0; const parts = [];
        for await (const c of req) { n += c.length; if (n > max) return json(413, { error: 'fileSize' }, { Connection: 'close' }); parts.push(c); } if (n) try { body = JSON.parse(Buffer.concat(parts)); } catch { return json(400, { error: 'value' }); }
      }
      const r = await app.core.handle({ method: req.method, path: url.pathname.slice(4), query: Object.fromEntries(url.searchParams), body, token: ck[name], device: ck[name + 'd'], ip, ua });
      const sc = []; if (r.session !== undefined) sc.push(cookie(r.session, r.session ? 43200 : 0)); if (r.device) sc.push(cookie(r.device, 180 * 86400).replace(name + '=', name + 'd=')); const h = sc.length ? { 'Set-Cookie': sc } : {};
      if (r.file) return send(200, Buffer.from(r.file.bytes), { ...h, 'Content-Type': r.file.mime, 'Cache-Control': 'private, no-store', 'Content-Disposition': `${r.file.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(r.file.name)}`, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
      json(r.status, r.body, h);
    } catch (e) { console.error(e); if (!res.headersSent) json(500, { error: 'server' }); else res.end(); }
  };
  const s = conf.tls ? https.createServer(conf.tls, fn) : http.createServer(fn); s.requestTimeout = 30000; s.headersTimeout = 15000; s.maxHeadersCount = 60; return s;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  if (cfg.sso && !cfg.entra) throw new Error('SSO=1 needs ENTRA_TENANT_ID, ENTRA_CLIENT_ID and ENTRA_CLIENT_SECRET');
  const app = await boot(); app.ctx.mail = startMailer(app, cfg);
  if (app.ctx.demo && !(await app.store.all('users')).length) { const { seed } = await import('../core/seed.js'); await app.store.tx(() => seed(app)); }
  if (!(await app.store.all('users')).length) { console.error('No employees yet. Run: npm run setup'); process.exit(1); }
  const daily = async () => { try { await app.core.tick(); app.backup(14); if (cfg.reportDir) { const f = path.join(cfg.reportDir, 'SRV_Plus_Report.xlsx'); fs.writeFileSync(f + '.tmp', await app.core.report()); fs.renameSync(f + '.tmp', f); } } catch (e) { console.error('Backup/report failed:', e.message); } };
  createServer(app).listen(cfg.port, cfg.host, () => { console.log(`SRV+ is running at ${cfg.publicUrl || `http${cfg.tls ? 's' : ''}://localhost:${cfg.port}`}`); if (!cfg.secure && !['127.0.0.1', 'localhost'].includes(cfg.host) && !app.ctx.demo) console.warn('WARNING: open to the network without HTTPS. Passwords can be read on the network. Set TLS_CERT/TLS_KEY or use an HTTPS proxy before real use.'); });
  daily(); setInterval(daily, 36e5).unref();
}
