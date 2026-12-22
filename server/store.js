// Encrypted SQLite storage. Every record, audit entry and file is AES-256-GCM encrypted with the master key.
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function openStore(dir, masterKey) {
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true, mode: 0o700 });
  const key = Buffer.from(crypto.hkdfSync('sha256', masterKey, 'srvplus', 'storage', 32));
  const enc = (buf, aad) => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(aad)); const d = Buffer.concat([c.update(buf), c.final()]); return Buffer.concat([iv, c.getAuthTag(), d]); };
  const dec = (buf, aad) => { buf = Buffer.from(buf); const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12)); d.setAAD(Buffer.from(aad)); d.setAuthTag(buf.subarray(12, 28)); return Buffer.concat([d.update(buf.subarray(28)), d.final()]); };
  const sql = new DatabaseSync(path.join(dir, 'srvplus.db'));
  sql.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS docs(c TEXT, id TEXT, v BLOB, PRIMARY KEY(c,id)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS log(seq INTEGER PRIMARY KEY, at INTEGER, hash TEXT, v BLOB); CREATE INDEX IF NOT EXISTS log_at ON log(at);
    CREATE TRIGGER IF NOT EXISTS log_no_update BEFORE UPDATE ON log BEGIN SELECT RAISE(ABORT,'audit trail is append-only'); END;
    CREATE TRIGGER IF NOT EXISTS log_no_delete BEFORE DELETE ON log BEGIN SELECT RAISE(ABORT,'audit trail is append-only'); END;`);
  try { fs.chmodSync(path.join(dir, 'srvplus.db'), 0o600); } catch { }
  let cache;
  const load = () => { cache = new Map(); for (const r of sql.prepare('SELECT * FROM docs').all()) { if (!cache.has(r.c)) cache.set(r.c, new Map()); cache.get(r.c).set(r.id, dec(r.v, r.c + '/' + r.id).toString()); } };
  load(); // also proves the key is right
  const put = sql.prepare('INSERT INTO docs VALUES(?,?,?) ON CONFLICT(c,id) DO UPDATE SET v=excluded.v'), del = sql.prepare('DELETE FROM docs WHERE c=? AND id=?');
  const add = sql.prepare('INSERT INTO log VALUES(?,?,?,?)'), last = sql.prepare('SELECT seq,hash FROM log ORDER BY seq DESC LIMIT 1');
  const lk = Buffer.from(crypto.hkdfSync('sha256', masterKey, 'srvplus', 'auditchain', 32));
  const mac = (seq, prev, body) => crypto.createHmac('sha256', lk).update(`${seq}|${prev}|${body}`).digest('base64url');
  const open = r => ({ seq: r.seq, ...JSON.parse(dec(r.v, 'log/' + r.seq)), hash: r.hash });
  let undo = null; const keep = (c, id) => undo?.push([c, id, cache.get(c)?.get(id)]), pause = () => new Promise(r => setImmediate(r));
  const span = sql.prepare('SELECT min(seq) a, max(seq) b FROM log WHERE at>=? AND at<?'), part = sql.prepare('SELECT * FROM log WHERE seq BETWEEN ? AND ? AND at>=? AND at<? ORDER BY seq');
  const store = {
    async get(c, id) { const v = cache.get(c)?.get(id); return v ? JSON.parse(v) : null; },
    async all(c) { return [...cache.get(c)?.values() || []].map(v => JSON.parse(v)); },
    async put(c, d) { const v = JSON.stringify(d); keep(c, d.id); put.run(c, d.id, enc(Buffer.from(v), c + '/' + d.id)); if (!cache.has(c)) cache.set(c, new Map()); cache.get(c).set(d.id, v); },
    async del(c, id) { keep(c, id); del.run(c, id); cache.get(c)?.delete(id); },
    // Never nested: the core runs one change at a time.
    async tx(fn) { if (undo) throw new Error('nested change'); undo = []; try { sql.exec('BEGIN IMMEDIATE'); const r = await fn(); sql.exec('COMMIT'); return r; } catch (e) { try { sql.exec('ROLLBACK'); } catch { } for (const [c, id, v] of undo.reverse()) if (v === undefined) cache.get(c)?.delete(id); else cache.get(c).set(id, v); throw e; } finally { undo = null; } }
  };
  const log = {
    async append(e) { const p = last.get() || { seq: 0, hash: '' }, seq = p.seq + 1, body = JSON.stringify(e); add.run(seq, e.at, mac(seq, p.hash, body), enc(Buffer.from(body), 'log/' + seq)); },
    async range(a, b) { const s = span.get(a, b), out = []; if (s.a) for (let i = s.a; i <= s.b; i += 2000) { for (const r of part.all(i, Math.min(s.b, i + 1999), a, b)) out.push(open(r)); await pause(); } return out; },
    async verify() { let prev = '', n = 0; const end = last.get()?.seq || 0; for (let i = 1; i <= end; i += 2000) { await pause(); for (const r of part.all(i, Math.min(end, i + 1999), -9e15, 9e15)) { n++; let body; try { body = dec(r.v, 'log/' + r.seq).toString(); } catch { return { ok: false, seq: r.seq }; } if (r.seq !== n || r.hash !== mac(r.seq, prev, body) || JSON.parse(body).at !== r.at) return { ok: false, seq: r.seq }; prev = r.hash; } } if (n !== end) return { ok: false, seq: n + 1 }; return { ok: true, count: n }; }
  };
  const file = id => { if (!/^[\w-]+$/.test(id)) throw new Error('bad id'); return path.join(dir, 'files', id); };
  const blob = { async put(id, b) { fs.writeFileSync(file(id), enc(b, 'file/' + id), { mode: 0o600 }); }, async get(id) { return dec(fs.readFileSync(file(id)), 'file/' + id); } };
  const backup = keep => { const d = path.join(dir, 'backups'); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); const f = path.join(d, `srvplus-${new Date().toISOString().slice(0, 10)}.db`); if (!fs.existsSync(f)) sql.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`); for (const x of fs.readdirSync(d).filter(x => x.endsWith('.db')).sort().slice(0, -keep)) fs.unlinkSync(path.join(d, x)); };
  return { store, log, blob, backup, close: () => sql.close() };
}
