// SRV+ core: every business rule and permission check lives here, independent of the web server and the database.
// ctx = { key, store, log, blob, inflateRaw, pw:{hash,verify}, now(), mail(), demo, ssoOnly }
import { random, sha, hmac, b64u, same, code, totp, totpSecret } from './crypto.js';
import { readXlsx, writeXlsx } from './xlsx.js';

export const PERMS = ['offers.manage', 'news.manage', 'benefits.manage', 'partners.manage', 'tickets.manage', 'budget.manage', 'points.manage', 'users.manage', 'insights.view', 'audit.view', 'settings.manage', 'roles.manage'];
export const STATUSES = ['submitted', 'review', 'approved', 'rejected', 'closed'];
const OPEN = ['submitted', 'review'], TYPES = ['flexi', 'points', 'interest', 'suggestion', 'question'];
const MIN = 6e4, DAY = 864e5, LOCK_MIN = 15;
class Err extends Error { constructor(status, c, extra) { super(c); this.status = status; this.extra = extra; } }
const bad = (c, extra) => { throw new Err(400, c, extra); };
const DF = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }), hours = new Map();
const cairo = t => { const k = Math.floor(t / 36e5); let d = hours.get(k); if (!d) { if (hours.size > 20000) hours.clear(); hours.set(k, d = DF.format(k * 36e5)); } return d; }; // Cairo is a whole number of hours from UTC
const dayStart = d => { const t = Date.parse(d) - 3 * 36e5; return cairo(t) === d ? t : t + 36e5; }, nextDay = d => new Date(Date.parse(d) + DAY).toISOString().slice(0, 10);
const r2 = n => Math.round(n * 100) / 100, stale = (have, sent) => { if (sent !== undefined && Number(sent) !== Number(have || 0)) throw new Err(409, 'stale'); };
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const num = (v, max = 1e7) => { const n = Number(v || 0); if (!isFinite(n) || n < 0 || n > max) bad('number'); return Math.round(n * 100) / 100; };
const date = v => { v = str(v, 10); if (v && (!/^\d{4}-\d\d-\d\d$/.test(v) || isNaN(Date.parse(v)))) bad('date'); return v; };
const oneOf = (v, list) => list.includes(v) ? v : bad('value');
const VISA = /^[A-Z0-9_]{3,20}$/;

export const defaultSettings = () => ({
  id: 'main', currency: 'EGP', defaultBudget: 20000, year: new Date().getFullYear(),
  baskets: [{ id: 'b1', en: 'Health & wellness', ar: 'الصحة والعافية' }, { id: 'b2', en: 'Learning & development', ar: 'التعليم والتطوير' }, { id: 'b3', en: 'Family & lifestyle', ar: 'الأسرة ونمط الحياة' }],
  policyEn: '1. Every eligible employee has a fixed flexi budget for the benefit year.\n2. The budget can be spent only in the three baskets shown in the wallet.\n3. Requests are sent through SRV+ with the amount, the date needed and the reason.\n4. HR records the decision on every request here.\n\nPlaceholder text. Replace it with the approved HR policy.',
  policyAr: '1. لكل موظف مستحق ميزانية فليكسي ثابتة لسنة المزايا.\n2. تُصرف الميزانية في الباقات الثلاث الموضحة في المحفظة فقط.\n3. تُرسل الطلبات من خلال ‎SRV+‎ مع المبلغ والتاريخ المطلوب والسبب.\n4. تسجل الموارد البشرية قرارها على كل طلب هنا.\n\nنص مؤقت يُستبدل بسياسة الموارد البشرية المعتمدة.',
  values: [{ en: 'Care', ar: 'الاهتمام' }, { en: 'Dare to innovate', ar: 'الجرأة على الابتكار' }, { en: 'Grow by sharing', ar: 'النمو بالمشاركة' }, { en: 'Commit to succeed', ar: 'الالتزام بالنجاح' }],
  sections: { points: true, news: true, offers: true, benefits: true, wallet: true, card: true, requests: true, suggest: true, likes: true },
  cardMode: 'live', sessionMin: 30, mfaAdmins: false, maxTries: 3, replyDays: 0, codeDays: 30, initialMode: 'code', initialPassword: '',
  notify: { flexi: true, points: true, interest: true, suggestion: true, question: true, access: true, wish: false, redeem: false, decision: true }
});
export const defaultRoles = () => [
  { id: 'admin', en: 'Administrator', ar: 'مدير النظام', perms: PERMS, system: true },
  { id: 'employee', en: 'Employee', ar: 'موظف', perms: [], system: true },
  { id: 'editor', en: 'Content editor', ar: 'محرر المحتوى', perms: ['offers.manage', 'news.manage', 'benefits.manage', 'partners.manage'] },
  { id: 'desk', en: 'HR request desk', ar: 'مسؤول الطلبات', perms: ['tickets.manage'] }];

const audience = a => { const mode = oneOf(a?.mode || 'all', ['all', 'depts', 'users']); const list = mode === 'all' ? [] : [...new Set((Array.isArray(a.list) ? a.list : []).map(x => mode === 'users' ? str(x, 20).toUpperCase() : str(x, 80)).filter(Boolean))].slice(0, 1000); if (mode !== 'all' && !list.length) bad('audience'); return { mode, list }; };
const common = b => ({ status: oneOf(b.status || 'live', ['live', 'draft', 'hidden']), from: date(b.from), to: date(b.to), pinned: !!b.pinned, audience: audience(b.audience), fileId: str(b.fileId, 40) });
const bi = (b, k, max) => ({ [k + 'En']: str(b[k + 'En'], max), [k + 'Ar']: str(b[k + 'Ar'], max) });
const title = x => { if (!x.titleEn && !x.titleAr) bad('title'); return x; };
const SHAPE = { // field whitelist per content type
  offers: (b, s) => title({ ...common(b), ...bi(b, 'title', 160), ...bi(b, 'discount', 80), ...bi(b, 'desc', 3000), ...bi(b, 'how', 600), type: oneOf(b.type || 'corporate', ['corporate', 'local']), category: str(b.category, 40) || 'General', provider: str(b.provider, 120), providerAr: str(b.providerAr, 120), basket: b.basket ? oneOf(b.basket, s.baskets.map(x => x.id)) : '', price: num(b.price), points: Math.floor(num(b.points, 1e6)), partnerId: str(b.partnerId, 40), maxUses: Math.floor(num(b.maxUses, 1000)) }),
  news: b => title({ ...common(b), ...bi(b, 'title', 160), ...bi(b, 'body', 5000), kind: oneOf(b.kind || 'announcement', ['announcement', 'update', 'price', 'event']), offerId: str(b.offerId, 40) }),
  benefits: b => title({ ...common(b), ...bi(b, 'title', 120), ...bi(b, 'value', 120), ...bi(b, 'desc', 1500), order: Math.floor(num(b.order, 999)) }),
  partners: b => ({ name: str(b.name, 120) || bad('title'), contact: str(b.contact, 200), active: b.active !== false })
};

export function createCore(ctx) {
  const { store: db, log } = ctx, routes = [], fails = new Map();
  const R = (spec, perm, fn, opt = {}) => { const [method, path] = spec.split(' '); routes.push({ spec, method, parts: path.split('/').slice(1), perm, fn, ...opt }); };
  const settings = async () => { const D = defaultSettings(), s = { ...D, ...await db.get('settings', 'main') }; s.sections = { ...D.sections, ...s.sections }; s.notify = { ...D.notify, ...s.notify }; return s; };
  // Employees stay locked until an administrator opens the account. Administrators open again after 15 minutes, so nobody can lock all of them out.
  const isLocked = (u, dev) => !!u.lock && (u.role !== 'admin' || (u.lockUntil || 0) > ctx.now()) && (!dev || u.lock === 'own');
  const unlock = u => { u.lock = ''; u.lockUntil = 0; u.fails = 0; u.devFails = 0; };
  const pub = u => ({ id: u.id, name: u.name, email: u.email, dept: u.dept, title: u.title, role: u.role, budget: u.budget, active: u.active, lang: u.lang, lastLogin: u.lastLogin, started: !!u.hash, rev: u.rev || 0, locked: isLocked(u), mfa: !!u.totp, codeUntil: u.temp ? u.tempExp : 0, cardOff: !!u.cardOff });
  const audit = (q, action, target = '', detail = '', userId) => log.append({ at: ctx.now(), userId: userId ?? q.user?.id ?? '', action, target: String(target), detail: String(detail).slice(0, 500), ip: q.ip || '', ua: str(q.ua, 160) });
  const limited = (k, max, win) => { const t = ctx.now(), a = (fails.get(k) || []).filter(x => t - x < win); fails.set(k, a); if (fails.size > 5000) fails.clear(); return a.length >= max; };
  const strike = k => fails.set(k, [...fails.get(k) || [], ctx.now()]);
  const visible = (i, u) => { const d = cairo(ctx.now()); return i.status === 'live' && (!i.from || i.from <= d) && (!i.to || i.to >= d) && (i.audience.mode === 'all' || i.audience.list.includes(i.audience.mode === 'depts' ? u.dept : u.id)); };
  const roleOf = async u => await db.get('roles', u.role) || { perms: [] };
  const permsOf = async u => u.role === 'admin' ? PERMS : (await roleOf(u)).perms;
  const wallet = async (u, s) => {
    const spent = Object.fromEntries(s.baskets.map(b => [b.id, 0])); for (const l of await db.all('ledger')) if (l.userId === u.id && l.year === s.year) spent[l.basket] = r2((spent[l.basket] || 0) + l.amount);
    const used = r2(Object.values(spent).reduce((a, b) => a + b, 0)), pending = r2((await db.all('tickets')).filter(t => t.userId === u.id && t.type === 'flexi' && t.year === s.year && OPEN.includes(t.status)).reduce((a, t) => a + t.amount, 0));
    return { year: s.year, budget: u.budget, spent, used, pending, left: r2(u.budget - used), free: r2(u.budget - used - pending) };
  };
  const points = async u => { const h = (await db.all('ptx')).filter(x => x.userId === u.id).sort((a, b) => b.at - a.at), balance = h.reduce((a, x) => a + x.points, 0), pending = (await db.all('tickets')).filter(t => t.userId === u.id && t.type === 'points' && OPEN.includes(t.status)).reduce((a, t) => a + t.points, 0); return { balance, pending, free: balance - pending, history: h.slice(0, 50).map(({ userId, by, ...x }) => x) }; };
  const personKey = async id => b64u(await hmac(ctx.key, 'person|' + id)).slice(0, 16); // lets colleagues pick each other without showing VISA numbers
  const notify = async (userId, kind, p) => { const n = await db.get('notifs', userId) || { id: userId, list: [] }; n.list = [{ id: random(9), at: ctx.now(), kind, ...p, read: false }, ...n.list].slice(0, 50); await db.put('notifs', n); };
  const email = async (to, subject, body, bcc) => { await db.put('outbox', { id: random(9), at: ctx.now(), to, bcc, subject, body, status: 'queued', tries: 0 }); ctx.mail?.(); };
  const holders = async perm => { const out = []; for (const u of await db.all('users')) if (u.active && (await permsOf(u)).includes(perm)) out.push(u); return out; };
  const tellAdmins = async (s, ev, kind, p, line) => {
    const list = await holders('tickets.manage');
    for (const a of list) if (a.id !== p.by) await notify(a.id, kind, p);
    if (s.notify[ev]) for (const a of list) if (a.id !== p.by) await email(a.email, `SRV+ | ${line}`, `${line}\n\nOpen SRV+ to review it.\nافتح ‎SRV+‎ لمراجعته.`);
  };
  const adminOnly = q => { if (q.user.role !== 'admin') throw new Err(403, 'adminOnly'); };
  const names = async () => Object.fromEntries([...await db.all('leavers'), ...await db.all('users')].map(u => [u.id, u])); // people who left keep their name in past records
  // Tells everyone who can see a published item: always in the bell, by email if the administrator asked for it.
  const announce = async (q, item, wantMail) => {
    if (!q.s.sections.news) { if (wantMail) bad('sectionOff'); return false; } if (!visible({ ...item, audience: { mode: 'all' } }, { id: '' })) return false; // a future item is announced on its start date
    const list = []; for (const u of await db.all('users')) if (u.active && u.id !== q.user.id && visible(item, u)) list.push(u); for (const u of list) await notify(u.id, 'news', { ref: item.titleEn || item.titleAr, refAr: item.titleAr });
    if (!wantMail) return true; const en = item.titleEn || item.titleAr, ar = item.titleAr || item.titleEn, to = list.map(u => u.email).filter(Boolean);
    for (let i = 0; i < to.length; i += 100) await email('', `SRV+ | ${en}`, `${en}\n\nThere is something new in your benefits. Open SRV+ to see it.\n\n${ar}\nيوجد جديد في مزاياك. افتح \u200eSRV+\u200e لمشاهدته.`, to.slice(i, i + 100)); await audit(q, 'email.news', item.id || '', `${en}: ${to.length} people`); return true;
  };
  const askAccess = async (q, u, s, kind) => {
    if ((await db.all('access')).some(x => x.userId === u.id && x.status === 'open')) return; const c = await db.get('counters', 'access') || { id: 'access', n: 0 }; c.n++; await db.put('counters', c);
    const id = 'ACC-' + String(c.n).padStart(4, '0'); await db.put('access', { id, userId: u.id, name: u.name, kind, at: ctx.now(), ip: q.ip || '', status: 'open' }); await audit(q, 'access.request', id, kind, u.id);
    for (const a of await holders('users.manage')) if (a.id !== u.id && (u.role !== 'admin' || a.role === 'admin')) { await notify(a.id, 'access', { ref: id, name: u.name, type: kind }); if (s.notify.access) await email(a.email, `SRV+ | ${id}: ${kind === 'locked' ? 'account locked' : 'sign-in help'}`, `${u.name} ${kind === 'locked' ? 'is locked out after too many wrong passwords.' : 'asked for help to sign in.'}\nOpen SRV+ > Admin > People to help.\n\n${u.name}: ${kind === 'locked' ? 'الحساب مغلق بعد محاولات خاطئة.' : 'طلب مساعدة في الدخول.'}\nافتح \u200eSRV+\u200e > الإدارة > الموظفون.`); }
  };
  const closeAccess = async (q, uid, how) => { for (const x of await db.all('access')) if (x.userId === uid && x.status === 'open') await db.put('access', { ...x, status: 'done', how, by: q.user?.name || '', doneAt: ctx.now() }); };
  const newCode = async (u, s, personal) => { const c = !personal && s.initialMode === 'shared' && !(await permsOf(u)).length ? s.initialPassword : code(4) + '-' + code(4); u.temp = b64u(await hmac(ctx.key, `temp|${u.id}|${c.toUpperCase().replace(/[^A-Z0-9]/g, '')}`)); u.tempExp = ctx.now() + s.codeDays * DAY; u.hash = ''; unlock(u); return c; };
  const endSessions = async (uid, keep) => { for (const x of await db.all('sessions')) if (x.userId === uid && x.id !== keep) await db.del('sessions', x.id); };
  const mustDo = async (u, s, how) => how !== 'sso' && !u.hash ? 'password' : !u.noticeAt ? 'notice' : how !== 'sso' && s.mfaAdmins && u.role === 'admin' && !u.totp ? 'mfa' : '';
  const openSession = async (q, u, how) => {
    const token = random(32), t = ctx.now(); for (const x of await db.all('sessions')) if (x.exp < t) await db.del('sessions', x.id);
    await db.put('sessions', { id: await sha(token), how: how === 'Microsoft account' ? 'sso' : 'local', userId: u.id, at: t, seen: t, exp: t + 12 * 60 * MIN }); u.lastLogin = t; unlock(u); await db.put('users', u); await closeAccess(q, u.id, 'signed in');
    await audit(q, 'login', '', how, u.id); return token;
  };
  const xlsx = (name, sheets) => ({ file: { name, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: writeXlsx(sheets) } });
  const iso = t => t ? new Date(t).toLocaleString('sv-SE', { timeZone: 'Africa/Cairo' }) : '';
  // You can only change an account whose permissions you hold yourself. Otherwise a reset code would let you take them over.
  const mayEdit = async (q, u) => !q.user || (u.role !== 'admin' || q.user.role === 'admin') && (await permsOf(u)).every(p => q.perms.includes(p));
  const checkUserEdit = async (q, u) => { if (!await mayEdit(q, u)) throw new Err(403, 'forbidden'); };
  const deviceSig = async (uid, n) => b64u(await hmac(ctx.key, `device|${uid}|${n}`)).slice(0, 27);
  const knownDevice = async (uid, d) => { const [u, n, sig] = str(d, 120).split('.'); return u === uid && n && same(sig || '', await deviceSig(uid, n)) ? n : ''; };
  const once = async (q, k, ...a) => { if (!limited('log|' + k, 1, 15 * MIN)) { strike('log|' + k); await audit(q, ...a); } };
  const keepAdmin = async (u) => { if (!(await db.all('users')).some(x => x.id !== u.id && x.role === 'admin' && x.active)) bad('lastAdmin'); };

  // ---------- sign in ----------
  R('POST /login', null, async q => {
    if (ctx.ssoOnly) throw new Err(403, 'ssoOnly');
    const id = str(q.body.visa, 20).toUpperCase(), pass = String(q.body.password ?? '').slice(0, 200), ipKey = 'ip|' + q.ip;
    const u = VISA.test(id) ? await db.get('users', id) : null, t = ctx.now(), dev = u ? await knownDevice(id, q.device) : ''; // a browser this person used before is not affected by other people's wrong tries
    if (!dev && limited(ipKey, 300, 15 * MIN)) { await once(q, q.ip, 'login.blocked', u ? id : 'unknown', 'too many failures from this address'); return { status: 429, body: { error: 'tooMany' } }; }
    if (u && isLocked(u, dev)) { await once(q, 'lk|' + id, 'login.blocked', id, 'account locked', id); return { status: 423, body: { error: u.role === 'admin' ? 'lockedShort' : 'locked' } }; }
    let ok = false;
    if (u?.temp && u.tempExp > t) ok = same(u.temp, b64u(await hmac(ctx.key, `temp|${id}|${pass.toUpperCase().replace(/[^A-Z0-9]/g, '')}`)));
    else ok = await ctx.pw.verify(pass, u?.hash || ''); // runs the slow hash even for unknown users
    if (ok && u.active && u.totp) {
      const c = str(q.body.code, 6); if (!c) return { status: 200, body: { mfa: true } };
      const step = Math.floor(t / 30000); ok = false; for (const x of [step, step - 1, step + 1]) if (x > (u.totpStep || 0) && same(c, await totp(u.totp, x))) { ok = true; u.totpStep = x; break; }
    }
    if (!ok || !u.active) {
      if (!dev) strike(ipKey); let left; const s = await settings(); if (u && u.active) { const k = dev ? 'devFails' : 'fails'; u[k] = (u[k] || 0) + 1; left = s.maxTries - u[k]; if (left <= 0) { u.lock = dev ? 'own' : 'other'; u.lockUntil = t + LOCK_MIN * MIN; u[k] = 0; } await db.put('users', u); if (left <= 0) await askAccess(q, u, s, 'locked'); }
      await audit(q, 'login.failed', u ? id : 'unknown', u && !u.active ? 'disabled account' : left <= 0 ? 'account locked now' : '', u?.id || ''); return left <= 0 ? { status: 423, body: { error: u.role === 'admin' ? 'lockedShort' : 'locked' } } : { status: 401, body: { error: 'login', tries: left } };
    }
    const n = dev || random(12); return { session: await openSession(q, u, u.hash ? 'password' : 'first sign-in code'), device: `${id}.${n}.${await deviceSig(id, n)}`, body: { ok: true } };
  });
  // Same answer for every VISA number, so it does not show who has an account.
  R('POST /public/help', null, async q => { const k = 'hp|' + q.ip; if (limited(k, 20, 15 * MIN)) return { status: 429, body: { error: 'tooMany' } }; strike(k); const id = str(q.body.visa, 20).toUpperCase(), u = VISA.test(id) ? await db.get('users', id) : null; if (u?.active) await askAccess(q, u, await settings(), isLocked(u) ? 'locked' : 'help'); return { ok: true }; });
  R('GET /public/config', null, async () => ({ sso: !!ctx.sso, ssoOnly: !!ctx.ssoOnly }));
  R('POST /logout', 'self', async q => { await db.del('sessions', q.session.id); await audit(q, 'logout'); return { session: '' }; }, { early: true });
  R('GET /me', 'self', async q => { const s = q.s; return { user: pub(q.user), perms: q.perms, must: q.must, demo: !!ctx.demo, sso: q.session.how === 'sso', settings: { currency: s.currency, year: s.year, baskets: s.baskets, policyEn: s.policyEn, policyAr: s.policyAr, values: s.values, replyDays: s.replyDays, sections: s.sections, cardMode: s.cardMode, sessionMin: s.sessionMin } }; }, { early: true });
  R('POST /me/password', 'self', async q => {
    const u = q.user, n = String(q.body.next ?? '');
    if (u.hash && !await ctx.pw.verify(String(q.body.old ?? ''), u.hash)) { const k = 'pw|' + u.id; if (limited(k, 5, 15 * MIN)) return { status: 429, body: { error: 'tooMany' } }; strike(k); await audit(q, 'password.failed'); return { status: 400, body: { error: 'oldPassword' } }; }
    if (n.length < 10 || n.length > 200 || !/\p{L}/u.test(n) || !/\d/.test(n)) bad('weak');
    const low = n.toLowerCase(); if ([u.id.toLowerCase(), u.id.split('_')[0].toLowerCase(), 'servier', 'password', '12345', 'qwerty', ...u.name.toLowerCase().split(/\s+/).filter(x => x.length > 3)].some(x => low.includes(x))) bad('guessable');
    u.hash = await ctx.pw.hash(n); u.temp = ''; await db.put('users', u); await endSessions(u.id, q.session.id); await audit(q, 'password.changed');
  }, { early: true });
  R('POST /me/notice', 'self', async q => { q.user.noticeAt = ctx.now(); await db.put('users', q.user); await audit(q, 'notice.accepted'); }, { early: true });
  R('POST /me/lang', 'self', async q => { q.user.lang = oneOf(q.body.lang, ['en', 'ar']); await db.put('users', q.user); await audit(q, 'language', q.user.lang); }, { early: true });
  R('POST /me/mfa/start', 'self', async q => { if (q.user.totp) bad('mfaOn'); q.user.totpNew = totpSecret(); await db.put('users', q.user); await audit(q, 'mfa.start'); return { secret: q.user.totpNew, uri: `otpauth://totp/SRV%2B:${q.user.id}?secret=${q.user.totpNew}&issuer=SRV%2B` }; }, { early: true });
  R('POST /me/mfa/confirm', 'self', async q => { const u = q.user, st = Math.floor(ctx.now() / 30000); let ok; if (u.totpNew) for (const x of [st, st - 1, st + 1]) if (same(str(q.body.code, 6), await totp(u.totpNew, x))) { ok = true; u.totpStep = x; } if (!ok) bad('mfaCode'); u.totp = u.totpNew; delete u.totpNew; await db.put('users', u); await endSessions(u.id, q.session.id); await audit(q, 'mfa.enabled'); }, { early: true });

  // ---------- employee ----------
  R('GET /data', 'self', async q => {
    const { user: u, s } = q, sec = s.sections, [offers, news, benefits, likes, wish, tickets, red] = await Promise.all(['offers', 'news', 'benefits', 'likes', 'wish', 'tickets', 'redemptions'].map(c => db.all(c)));
    const show = (on, a) => on ? a.filter(i => visible(i, u)).map(({ audience, createdBy, updatedBy, announced, mail, ...x }) => x) : [];
    return {
      wallet: sec.wallet ? await wallet(u, s) : null, points: sec.points ? await points(u) : null, wall: sec.points ? (await db.all('recog')).filter(r => !r.hidden).sort((a, b) => b.at - a.at).slice(0, 40).map(({ from, to, points: n, ...x }) => ({ ...x, mine: to === u.id, points: to === u.id || q.perms.includes('points.manage') ? n : 0 })) : [], benefits: show(sec.benefits, benefits).sort((a, b) => a.order - b.order),
      news: show(sec.news, news).sort((a, b) => b.pinned - a.pinned || b.created - a.created),
      offers: show(sec.offers, offers).map(o => ({ ...o, likes: likes.filter(l => l.offerId === o.id).length, liked: likes.some(l => l.offerId === o.id && l.userId === u.id), wished: wish.some(l => l.offerId === o.id && l.userId === u.id), used: red.filter(r => r.offerId === o.id && r.userId === u.id).length })).sort((a, b) => b.pinned - a.pinned || b.created - a.created),
      tickets: tickets.filter(t => t.userId === u.id).map(({ decidedBy, ...t }) => ({ ...t, comments: t.comments.filter(c => !c.internal).map(({ by, internal, ...c }) => ({ ...c, mine: by === u.id })) })).sort((a, b) => b.created - a.created),
      redemptions: red.filter(r => r.userId === u.id).sort((a, b) => b.at - a.at), notifs: (await db.get('notifs', u.id))?.list || []
    };
  });
  R('POST /notifs/read', 'self', async q => { const n = await db.get('notifs', q.user.id); if (n) { n.list.forEach(x => x.read = true); await db.put('notifs', n); } });
  const seeOffer = async (q, id) => { const o = await db.get('offers', id); if (!o || !q.s.sections.offers || !visible(o, q.user)) throw new Err(404, 'notFound'); return o; };
  for (const [path, coll, on] of [['like', 'likes', 'offer.like'], ['wish', 'wish', 'offer.wish']]) R(`POST /offers/:id/${path}`, 'self', async q => {
    if (coll === 'likes' && !q.s.sections.likes) throw new Err(403, 'forbidden'); const o = await seeOffer(q, q.id), id = `${q.user.id}:${o.id}`, has = await db.get(coll, id);
    if (has) await db.del(coll, id); else { await db.put(coll, { id, userId: q.user.id, offerId: o.id, at: ctx.now() }); if (coll === 'wish' && q.s.notify.wish) await tellAdmins(q.s, 'wish', 'wish', { by: q.user.id, name: q.user.name, ref: o.titleEn || o.titleAr, refAr: o.titleAr }, `Wishlist: ${o.titleEn || o.titleAr}`); }
    await audit(q, on + (has ? '.remove' : ''), o.id, o.titleEn || o.titleAr); return { on: !has };
  });
  R('POST /track', 'self', async q => {
    const ev = Array.isArray(q.body.events) ? q.body.events.slice(0, 40) : []; const k = 'trk|' + q.user.id; if (limited(k, 60, 5 * MIN)) return; strike(k);
    for (const e of ev) { const a = oneOf(e?.k, ['tab', 'click', 'offer', 'news', 'dwell']), t = str(e.t, 60); if (!/^[\w.:/+-]*$/.test(t)) continue; if (['offer', 'dwell'].includes(a) && !await db.get('offers', t)) continue; await audit(q, 'view.' + a, t, a === 'dwell' ? Math.min(600, Math.max(0, Math.round(Number(e.s) || 0))) : ''); }
  });
  R('POST /tickets', 'self', async q => {
    const b = q.body, { user: u, s } = q, type = oneOf(b.type, TYPES), reason = str(b.reason, 2000); if (!reason) bad('reason');
    if (!(type === 'suggestion' ? s.sections.suggest : s.sections.requests) || (type === 'flexi' && !s.sections.wallet) || (type === 'points' && !s.sections.points)) throw new Err(403, 'forbidden');
    const o = b.offerId ? await seeOffer(q, str(b.offerId, 40)) : null, t = { type, userId: u.id, offerId: o?.id || '', offer: o ? o.titleEn || o.titleAr : '', offerAr: o ? o.titleAr || o.titleEn : '', basket: '', amount: 0, points: 0, neededBy: date(b.neededBy), fileId: '', reason, status: 'submitted', approved: 0, comments: [], created: ctx.now(), updated: ctx.now(), closedAt: 0, year: s.year };
    if (t.neededBy && t.neededBy < cairo(ctx.now())) bad('pastDate'); if (b.fileId) { const f = await db.get('files', str(b.fileId, 40)); if (!f || f.by !== u.id || !f.own) bad('notFound'); t.fileId = f.id; t.fileName = f.name; }
    if (type === 'flexi') { t.basket = oneOf(b.basket, s.baskets.map(x => x.id)); t.amount = num(b.amount); if (!t.amount) bad('amount'); const w = await wallet(u, s); if (t.amount > w.free) bad('balance', { left: w.free }); }
    if (type === 'points') { if (!o?.points) bad('value'); t.points = o.points; const p = await points(u); if (t.points > p.free) bad('points', { left: p.free }); }
    if ((await db.all('tickets')).filter(x => x.userId === u.id && x.created > ctx.now() - DAY).length >= 20) bad('tooManyTickets');
    const c = await db.get('counters', 'ticket') || { id: 'ticket', n: 0 }; c.n++; await db.put('counters', c); t.id = 'SRV-' + String(c.n).padStart(4, '0');
    await db.put('tickets', t); await audit(q, 'ticket.create', t.id, `${type}${t.amount ? ' ' + t.amount : ''} ${t.offer}`.trim());
    await tellAdmins(s, type, 'ticket.new', { by: u.id, name: u.name, ref: t.id, type }, `${t.id}: new ${type} request from ${u.name}`); return { id: t.id };
  });
  R('POST /tickets/:id/comment', 'self', async q => {
    const t = await db.get('tickets', q.id), staff = q.perms.includes('tickets.manage'); if (!t || (t.userId !== q.user.id && !staff)) throw new Err(404, 'notFound');
    const text = str(q.body.text, 2000); if (!text) bad('reason'); if (t.comments.length > 200) bad('tooManyTickets'); const own = t.userId === q.user.id, internal = !own && !!q.body.internal;
    t.comments.push({ by: q.user.id, name: q.user.name, at: ctx.now(), text, internal }); t.updated = ctx.now(); await db.put('tickets', t); await audit(q, internal ? 'ticket.note' : 'ticket.comment', t.id);
    if (own) for (const a of await holders('tickets.manage')) { if (a.id !== q.user.id) await notify(a.id, 'ticket.reply', { ref: t.id, name: q.user.name }); } else if (!internal) await notify(t.userId, 'ticket.reply', { ref: t.id, name: 'HR' });
  });
  R('POST /tickets/:id/cancel', 'self', async q => { const t = await db.get('tickets', q.id); if (!t || t.userId !== q.user.id) throw new Err(404, 'notFound'); if (!OPEN.includes(t.status)) bad('closed'); Object.assign(t, { cancelled: true, status: 'closed', updated: ctx.now(), closedAt: ctx.now() }); await db.put('tickets', t); await audit(q, 'ticket.cancel', t.id); });
  R('GET /files/:id', 'self', async q => {
    const f = await db.get('files', q.id); if (!f) throw new Err(404, 'notFound');
    if (f.own) { if (f.by !== q.user.id && !q.perms.includes('tickets.manage')) throw new Err(404, 'notFound'); } else if (!q.perms.some(p => ['offers.manage', 'news.manage', 'benefits.manage'].includes(p))) { let ok = false; for (const c of ['offers', 'news', 'benefits']) ok ||= q.s.sections[c] && (await db.all(c)).some(i => i.fileId === f.id && visible(i, q.user)); if (!ok) throw new Err(404, 'notFound'); }
    return { file: { name: f.name, mime: f.mime, bytes: await ctx.blob.get(f.id), inline: true } };
  });

  // ---------- recognition ----------
  R('GET /people', 'self', async q => { const f = str(q.query.q, 60).toLowerCase(); if (!q.s.sections.points || f.length < 2) return { people: [] }; const out = []; for (const u of await db.all('users')) if (u.active && u.id !== q.user.id && u.name.toLowerCase().includes(f) && out.length < 8) out.push({ key: await personKey(u.id), name: u.name, dept: [u.title, u.dept].filter(Boolean).join(' · ') }); return { people: out }; });
  const recognise = async (q, u, n) => { const b = q.body, text = str(b.text, 500), v = Math.floor(num(b.value, 20)); if (!text) bad('reason'); if (!q.s.values[v]) bad('value'); const r = { id: random(9), from: q.user.id, fromName: q.user.name, to: u.id, toName: u.name, value: q.s.values[v], text, points: n, at: ctx.now() }; await db.put('recog', r); if (n) await db.put('ptx', { id: random(9), userId: u.id, points: n, kind: 'earned', ref: text.slice(0, 80), by: q.user.id, at: ctx.now() }); await audit(q, n ? 'points.award' : 'points.thanks', u.id, `${n ? n + ' points. ' : ''}${text}`); await notify(u.id, 'recognised', { name: q.user.name, points: n, ref: text.slice(0, 80) }); };
  R('POST /recognition', 'self', async q => { if (!q.s.sections.points) throw new Err(403, 'forbidden'); if ((await db.all('recog')).filter(r => r.from === q.user.id && !r.points && r.at > ctx.now() - DAY).length >= 5) bad('thanksLimit'); let to; for (const u of await db.all('users')) if (u.active && await personKey(u.id) === q.body.to) to = u; if (!to) bad('person'); if (to.id === q.user.id) bad('self'); await recognise(q, to, 0); });
  R('POST /admin/points', 'points.manage', async q => { if (!q.s.sections.points) bad('sectionOff'); const n = Math.floor(num(q.body.points, 10000)); if (!n) bad('number'); const ids = [...new Set((Array.isArray(q.body.users) ? q.body.users : []).map(x => str(x, 20).toUpperCase()).filter(Boolean))].slice(0, 500); if (!ids.length) bad('person'); if (ids.includes(q.user.id)) throw new Err(403, 'ownPoints'); for (const id of ids) { const u = await db.get('users', id); if (!u || !u.active) bad('person', { who: id }); await recognise(q, u, n); } return { count: ids.length }; });
  R('DELETE /admin/points/:id', 'points.manage', async q => { const r = await db.get('recog', q.id); if (!r) throw new Err(404, 'notFound'); await db.put('recog', { ...r, hidden: true }); await audit(q, 'points.hide', r.to, r.text); });
  R('POST /admin/points/:id/undo', 'points.manage', async q => { const r = await db.get('recog', q.id), u = r && await db.get('users', r.to); if (!r?.points || !u) throw new Err(404, 'notFound'); if (u.id === q.user.id) throw new Err(403, 'ownPoints'); const p = await points(u); if (p.free < r.points) bad('points', { left: p.free }); await db.put('ptx', { id: random(9), userId: r.to, points: -r.points, kind: 'corrected', ref: r.text.slice(0, 80), by: q.user.id, at: ctx.now() }); await db.put('recog', { ...r, points: 0, hidden: true }); await audit(q, 'points.undo', r.to, `${r.points} points. ${r.text}`); });

  // ---------- access card ----------
  const SLOT = 60000, sign = async (u, slot) => b64u(await hmac(ctx.key, `card|${u.cardId}|${u.cardRev || 0}|${slot}`)).slice(0, 22);
  R('GET /card', 'self', async q => { if (!q.s.sections.card) throw new Err(403, 'forbidden'); const u = q.user; if (u.cardOff) bad('cardOff'); const live = q.s.cardMode === 'live', slot = live ? Math.floor(ctx.now() / SLOT) : 0; return { token: `${u.cardId}.${slot}.${await sign(u, slot)}`, live, secs: live ? Math.ceil(((slot + 1) * SLOT - ctx.now()) / 1000) : 0, no: u.cardId.slice(0, 4) + ' ' + u.cardId.slice(4, 8) }; });
  const readCard = async token => {
    const [cid, slot, sig] = str(token, 80).split('.'), s = await settings(), u = cid && (await db.all('users')).find(x => x.cardId === cid); if (!u || !u.active || u.cardOff || !s.sections.card || !/^\d+$/.test(slot || '')) return null;
    const cur = Math.floor(ctx.now() / SLOT); if (s.cardMode === 'live' ? ![cur, cur - 1].includes(+slot) : slot !== '0') return null; return same(sig || '', await sign(u, +slot)) ? { u, s } : null;
  };
  const partnerBy = async (q, c) => { const k = 'pc|' + q.ip; if (limited(k, 15, 15 * MIN)) throw new Err(429, 'tooMany'); const h = b64u(await hmac(ctx.key, 'partner|' + str(c, 20).toUpperCase().replace(/[^A-Z0-9]/g, ''))); const p = (await db.all('partners')).find(x => x.active && x.code && same(x.code, h)); if (!p) strike(k); return p; };
  R('POST /public/verify', null, async q => {
    const k = 'vf|' + q.ip; if (limited(k, 30, 5 * MIN)) throw new Err(429, 'tooMany'); const c = await readCard(q.body.token); if (!c) { strike(k); await audit(q, 'card.invalid'); return { valid: false }; }
    const parts = c.u.name.split(/\s+/), r = { valid: true, name: parts[0] + (parts[1] ? ' ' + parts.at(-1)[0] + '.' : ''), at: ctx.now() };
    if (!q.body.code) { await audit(q, 'card.verify', '', '', c.u.id); return r; }
    const p = await partnerBy(q, q.body.code); if (!p) return { ...r, error: 'partnerCode' };
    const red = await db.all('redemptions'); r.partner = p.name; r.offers = (await db.all('offers')).filter(o => o.partnerId === p.id && visible(o, c.u)).map(o => ({ id: o.id, titleEn: o.titleEn, titleAr: o.titleAr, discountEn: o.discountEn, discountAr: o.discountAr, left: o.maxUses ? Math.max(0, o.maxUses - red.filter(x => x.offerId === o.id && x.userId === c.u.id).length) : null })); return r;
  });
  R('POST /public/redeem', null, async q => {
    const vk = 'vf|' + q.ip; if (limited(vk, 30, 5 * MIN)) return { status: 429, body: { error: 'tooMany' } }; const c = await readCard(q.body.token); if (!c) { strike(vk); return { status: 400, body: { error: 'cardInvalid' } }; } const p = await partnerBy(q, q.body.code); if (!p) bad('partnerCode');
    const o = await db.get('offers', str(q.body.offerId, 40)); if (!o || o.partnerId !== p.id || !visible(o, c.u)) bad('notFound');
    const mine = (await db.all('redemptions')).filter(x => x.offerId === o.id && x.userId === c.u.id); if (o.maxUses && mine.length >= o.maxUses) bad('maxUses'); if (mine.some(x => ctx.now() - x.at < 2 * MIN)) bad('justUsed');
    const r = { id: 'R-' + code(8), userId: c.u.id, offerId: o.id, offer: o.titleEn || o.titleAr, offerAr: o.titleAr || o.titleEn, partnerId: p.id, partner: p.name, at: ctx.now() }; await db.put('redemptions', r); await audit(q, 'card.redeem', o.id, `${r.id} at ${p.name}`, c.u.id);
    await notify(c.u.id, 'redeemed', { ref: r.offer, refAr: r.offerAr, name: p.name }); if (c.s.notify.redeem) await tellAdmins(c.s, 'redeem', 'redeem.new', { by: c.u.id, name: c.u.name, ref: r.offer, refAr: r.offerAr }, `Offer used: ${r.offer}`); return { id: r.id };
  });

  // ---------- content ----------
  const CONTENT = 'offers.manage|news.manage|benefits.manage|partners.manage';
  R('GET /admin/content', CONTENT, async q => { const out = { depts: [...new Set((await db.all('users')).map(u => u.dept).filter(Boolean))].sort() }; for (const c of ['offers', 'news', 'benefits', 'partners']) if (q.perms.includes(c + '.manage') || (c === 'partners' && q.perms.includes('offers.manage')) || (c === 'offers' && q.perms.includes('news.manage'))) out[c] = (await db.all(c)).map(({ code, ...x }) => ({ ...x, hasCode: !!code })).sort((a, b) => b.created - a.created); return out; });
  for (const c of ['offers', 'news', 'benefits', 'partners']) {
    R(`POST /admin/${c}`, c + '.manage', async q => {
      const b = q.body, old = b.id ? await db.get(c, str(b.id, 40)) : null; if (b.id && !old) throw new Err(404, 'notFound'); if (old) stale(old.updated, b.rev);
      const x = { ...SHAPE[c](b, q.s), id: old?.id || random(9), created: old?.created || ctx.now(), updated: ctx.now(), createdBy: old?.createdBy || q.user.id, updatedBy: q.user.id }; if (old?.code) x.code = old.code;
      const fl = x.fileId ? await db.get('files', x.fileId) : null; if (c !== 'partners') { x.fileId = fl?.id || ''; x.img = !!fl?.mime.startsWith('image/'); } let plain; if (c === 'partners' && (!old || b.newCode)) { plain = code(8); x.code = b64u(await hmac(ctx.key, 'partner|' + plain)); }
      if (c === 'news') { x.announced = old?.announced && !b.email; x.mail = !!b.email || (!x.announced && !!old?.mail); if (x.status === 'live' && !x.announced) x.announced = await announce(q, x, x.mail); if (x.announced) x.mail = false; }
      await db.put(c, x); const diff = old ? Object.keys(x).filter(k => !['updated', 'updatedBy', 'code'].includes(k) && JSON.stringify(old[k]) !== JSON.stringify(x[k])) : [];
      await audit(q, `${c}.${old ? 'update' : 'create'}`, x.id, `${x.titleEn || x.titleAr || x.name}${diff.length ? ' | ' + diff.map(k => `${k}: ${JSON.stringify(old[k] ?? '').slice(0, 60)} > ${JSON.stringify(x[k]).slice(0, 60)}`).join('; ') : ''}`);
      if (plain) await audit(q, 'partners.code', x.id, `${x.name}: new code`);
      if (b.announce && ['offers', 'benefits'].includes(c) && q.perms.includes('news.manage')) {
        const nid = random(9); await audit(q, 'news.create', nid, x.titleEn || x.titleAr); const told = x.status === 'live' && await announce(q, { ...x, id: nid }, !!b.email); await db.put('news', { announced: told, mail: !told && !!b.email, ...common({ ...b, pinned: false, fileId: '' }), titleEn: x.titleEn, titleAr: x.titleAr, bodyEn: [x.discountEn || x.valueEn, x.descEn].filter(Boolean).join('\n'), bodyAr: [x.discountAr || x.valueAr, x.descAr].filter(Boolean).join('\n'), kind: 'update', offerId: c === 'offers' ? x.id : '', id: nid, created: ctx.now(), updated: ctx.now(), createdBy: q.user.id, updatedBy: q.user.id });
      }
      return { id: x.id, code: plain };
    });
    R(`DELETE /admin/${c}/:id`, c + '.manage', async q => { const x = await db.get(c, q.id); if (!x) throw new Err(404, 'notFound'); await db.del(c, x.id); await audit(q, c + '.delete', x.id, x.titleEn || x.titleAr || x.name); });
  }
  const upload = own => async q => {
    if (own && (await db.all('files')).filter(f => f.own && f.by === q.user.id && f.at > ctx.now() - DAY).length >= 10) bad('tooManyTickets'); let bytes; try { bytes = Uint8Array.from(atob(String(q.body.data || '')), c => c.charCodeAt(0)); } catch { bad('fileType'); } if (bytes.length > 5e6) bad('fileSize');
    const h = String.fromCharCode(...bytes.slice(0, 12)), [mime, ext] = h.startsWith('%PDF-') ? ['application/pdf', 'pdf'] : h.startsWith('\x89PNG') ? ['image/png', 'png'] : h.startsWith('\xff\xd8\xff') ? ['image/jpeg', 'jpg'] : h.startsWith('RIFF') && h.endsWith('WEBP') ? ['image/webp', 'webp'] : bad('fileType');
    const f = { id: random(12), name: (str(q.body.name, 80).replace(/\.\w+$/, '').replace(/[^\p{L}\p{N} _-]/gu, '') || 'file') + '.' + ext, mime, size: bytes.length, by: q.user.id, own, at: ctx.now() }; await ctx.blob.put(f.id, bytes); await db.put('files', f); await audit(q, 'file.upload', f.id, f.name); return { id: f.id, name: f.name, mime };
  };
  R('POST /admin/files', 'offers.manage|news.manage|benefits.manage', upload(false), { big: true }); R('POST /files', 'self', upload(true), { big: true });

  // ---------- requests desk ----------
  R('GET /admin/tickets', 'tickets.manage', async q => { const users = await names(), out = []; for (const t of (await db.all('tickets')).sort((a, b) => b.created - a.created)) out.push({ ...t, comments: t.userId === q.user.id ? t.comments.filter(c => !c.internal) : t.comments, name: users[t.userId]?.name || t.userId, dept: users[t.userId]?.dept || '', left: OPEN.includes(t.status) && t.type === 'flexi' && users[t.userId]?.budget !== undefined ? (await wallet(users[t.userId], { ...q.s, year: t.year })).left : null }); return { tickets: out }; });
  R('POST /admin/tickets/:id', 'tickets.manage', async q => {
    const t = await db.get('tickets', q.id); if (!t) throw new Err(404, 'notFound'); const st = oneOf(q.body.status, STATUSES), old = t.status, u = await db.get('users', t.userId), note = str(q.body.note, 2000); if (!u) bad('left'); if (t.cancelled) bad('cancelled'); if (t.type === 'flexi' && st === 'approved' && num(q.body.amount ?? t.amount) > t.amount) bad('aboveRequest', { left: t.amount });
    stale(t.updated, q.body.rev); let money = ''; if (t.userId === q.user.id) throw new Err(403, 'ownTicket'); // nobody decides on their own request
    const L = async (amount, kind) => db.put('ledger', { id: random(9), userId: t.userId, year: t.year, basket: t.basket, amount, ticketId: t.id, kind, by: q.user.id, at: ctx.now() });
    if (t.type === 'flexi') {
      if (t.approved && st !== 'closed') { await L(-t.approved, 'reversal'); money = ` returned ${t.approved}`; t.approved = 0; } // closing keeps the approved money spent
      if (st === 'approved') { const a = num(q.body.amount ?? t.amount); if (!a) bad('amount'); const w = await wallet(u, { ...q.s, year: t.year }); if (a > w.left) bad('balance', { left: w.left }); await L(a, 'approval'); t.approved = a; t.boughtAt = ctx.now(); money += ` approved ${a}`; }
    }
    if (t.type === 'points') {
      const P = async (n, kind) => db.put('ptx', { id: random(9), userId: t.userId, points: n, kind, ref: t.offer, refAr: t.offerAr, by: q.user.id, at: ctx.now() });
      if (t.approved && st !== 'closed') { await P(t.approved, 'returned'); money = ` returned ${t.approved} points`; t.approved = 0; }
      if (st === 'approved') { const b = (await points(u)).balance; if (t.points > b) bad('points', { left: b }); await P(-t.points, 'redeemed'); t.approved = t.points; t.boughtAt = ctx.now(); money += ` ${t.points} points`; }
    }
    t.status = st; t.updated = ctx.now(); t.closedAt = OPEN.includes(st) ? 0 : ctx.now(); t.decidedBy = q.user.id; if (note) t.comments.push({ by: q.user.id, name: q.user.name, at: ctx.now(), text: note, internal: false });
    await db.put('tickets', t); await audit(q, 'ticket.' + st, t.id, `${old} > ${st}${money}`); await notify(t.userId, 'ticket.status', { ref: t.id, status: st });
    if (q.s.notify.decision && u) await email(u.email, `SRV+ | ${t.id}: ${st}`, `Your request ${t.id} is now: ${st}.\n\nOpen SRV+ for the details.\nتم تحديث طلبك ${t.id}. افتح ‎SRV+‎ لمعرفة التفاصيل.`);
  });
  R('GET /admin/tickets.xlsx', 'tickets.manage', async q => { await audit(q, 'export', 'tickets'); return xlsx('SRV_Plus_Requests.xlsx', [await sheetTickets()]); });

  // ---------- people, budgets, roles ----------
  R('GET /admin/users', 'users.manage|budget.manage|roles.manage', async q => { const led = (await db.all('ledger')).filter(l => l.year === q.s.year); const acc = q.perms.includes('users.manage') ? (await db.all('access')).sort((a, b) => b.at - a.at) : []; return { access: [...acc.filter(x => x.status === 'open'), ...acc.filter(x => x.status !== 'open').slice(0, 10)], roles: await db.all('roles'), users: (await db.all('users')).map(u => ({ ...pub(u), used: r2(led.filter(l => l.userId === u.id).reduce((a, l) => a + l.amount, 0)) })).sort((a, b) => a.name.localeCompare(b.name)) }; });
  const makeUser = (b, s) => ({ id: b.id, name: b.name, email: b.email, dept: b.dept || '', title: b.title || '', role: 'employee', budget: b.budget ?? s.defaultBudget, active: true, hash: '', temp: '', lang: '', cardId: code(10), cardRev: 0, created: ctx.now() });
  R('POST /admin/users', 'users.manage|budget.manage|roles.manage', async q => {
    const b = q.body, id = str(b.id, 20).toUpperCase(), can = p => q.perms.includes(p); if (!VISA.test(id)) bad('visa'); let u = await db.get('users', id), c; const isNew = !u; if (isNew) adminOnly(q); if (isNew && !b.create) throw new Err(404, 'notFound'); if (!isNew && b.create) bad('exists');
    if (!isNew) { await checkUserEdit(q, u); stale(u.rev, b.rev); } const old = isNew ? {} : pub(u);
    if (isNew) { u = makeUser({ id }, q.s); }
    if (can('users.manage')) { const em = str(b.email, 120).toLowerCase(); if (!str(b.name)) bad('title'); if (!/^[^@\s]+@[^@\s]+\.[a-z]+$/.test(em)) bad('email'); if ((await db.all('users')).some(x => x.id !== id && x.email === em)) bad('exists'); const active = b.active !== false; if (!active && u.role === 'admin' && u.active) await keepAdmin(u); if (!active && id === q.user.id) bad('self'); Object.assign(u, { name: str(b.name, 120), email: em, dept: str(b.dept, 80), title: str(b.title, 120), active, cardOff: !!b.cardOff }); }
    if (can('budget.manage') && b.budget != null && b.budget !== '') { const nb = num(b.budget); if (id === q.user.id && nb !== u.budget) throw new Err(403, 'ownBudget'); u.budget = nb; }
    if (b.role && b.role !== u.role) { if (!can('roles.manage')) throw new Err(403, 'forbidden'); const r = await db.get('roles', str(b.role, 40)); if (!r) bad('value'); if ((r.id === 'admin' || u.role === 'admin') && q.user.role !== 'admin') throw new Err(403, 'forbidden'); if (id === q.user.id) bad('self'); if (r.perms.some(p => !can(p))) throw new Err(403, 'forbidden'); if (u.role === 'admin') await keepAdmin(u); u.role = r.id; if (!isNew && !u.hash && r.perms.length) c = await newCode(u, q.s); // a shared first password is never left on an account with extra access
      await endSessions(id); }
    if (isNew) { c = await newCode(u, q.s); await db.del('leavers', id); } u.rev = (u.rev || 0) + 1; await db.put('users', u); if (!u.active) await endSessions(id);
    const now = pub(u); await audit(q, isNew ? 'user.create' : 'user.update', id, ['role', 'budget', 'active', 'cardOff', 'email', 'name', 'dept', 'title'].filter(k => old[k] !== now[k]).map(k => `${k}: ${str(old[k], 45)} > ${str(now[k], 45)}`).join('; ')); return { code: c };
  });
  R('DELETE /admin/users/:id', 'users.manage', async q => {
    const u = await db.get('users', q.id); if (!u) throw new Err(404, 'notFound'); if (u.id === q.user.id) bad('self'); if (u.role === 'admin') await keepAdmin(u);
    for (const t of await db.all('tickets')) if (t.userId === u.id && OPEN.includes(t.status)) { await db.put('tickets', { ...t, status: 'closed', updated: ctx.now(), closedAt: ctx.now() }); await audit(q, 'ticket.closed', t.id, 'employee left'); }
    for (const c of ['likes', 'wish']) for (const x of await db.all(c)) if (x.userId === u.id) await db.del(c, x.id); await db.del('notifs', u.id); await endSessions(u.id); await closeAccess(q, u.id, 'removed');
    await db.put('leavers', { id: u.id, name: u.name, dept: u.dept, at: ctx.now(), by: q.user.id }); await db.del('users', u.id); await audit(q, 'user.remove', u.id, u.name);
  }, { adminOnly: true });
  R('POST /admin/users/:id/:op', 'users.manage', async q => {
    const u = await db.get('users', q.id); if (!u) throw new Err(404, 'notFound'); await checkUserEdit(q, u); const op = oneOf(q.op, ['code', 'unlock', 'signout', 'card', 'mfa']); let c;
    if (op === 'code') { if (u.id === q.user.id) bad('self'); c = await newCode(u, q.s, true); await endSessions(u.id); await closeAccess(q, u.id, 'new code'); await email(u.email, 'SRV+ | Your new sign-in code', `An administrator opened your account.\nOne-time code: ${c}\nSign in with your VISA number and this code, then choose a new password. Do not share it.\n\nفتح مدير النظام حسابك.\nكود الدخول لمرة واحدة: ${c}\nادخل برقم الفيزا وهذا الكود ثم اختر كلمة مرور جديدة. لا تشاركه مع أحد.`); }
    if (op === 'unlock') { unlock(u); await closeAccess(q, u.id, 'unlocked'); await email(u.email, 'SRV+ | Your account is open again', 'An administrator unlocked your account. Sign in with your current password.\nIf you did not try to sign in, tell HR.\n\nفتح مدير النظام حسابك. ادخل بكلمة المرور الحالية.\nإذا لم تكن أنت من حاول الدخول فأبلغ الموارد البشرية.'); } if (op === 'signout') await endSessions(u.id, q.session.id); if (op === 'card') u.cardRev = (u.cardRev || 0) + 1; if (op === 'mfa') { if (u.id === q.user.id) bad('self'); u.totp = ''; await endSessions(u.id); }
    await db.put('users', u); await audit(q, 'user.' + op, u.id); return { code: c };
  });
  const codesFile = rows => xlsx('SRV_Plus_First_Sign_In_Codes_CONFIDENTIAL.xlsx', [{ name: 'Codes', rows: [['Name', 'VISA (username)', 'Email', 'One-time code'], ...rows] }]);
  R('POST /admin/codes', 'users.manage', async q => { const out = []; for (const u of await db.all('users')) if (u.active && !u.hash && u.role === 'employee') { out.push([u.name, u.id, u.email, await newCode(u, q.s)]); await db.put('users', u); await audit(q, 'user.code', u.id); } if (!out.length) bad('noneLeft'); await audit(q, 'user.codes', '', `${out.length} codes issued`); return codesFile(out); });
  const importUsers = async (q, bytes) => {
    let rows; try { rows = await readXlsx(bytes, ctx.inflateRaw); } catch { bad('fileType'); }
    const AL = { id: ['visa', 'visa number', 'visa id'], name: ['employee name', 'name', 'full name'], email: ['email address', 'email', 'e-mail'], dept: ['department', 'dept'], title: ['title', 'job title', 'position'], budget: ['flexi budget', 'budget'] };
    const hi = rows.findIndex(r => r.some(c => AL.id.includes(c.toLowerCase()))); if (hi < 0) bad('noVisa'); const col = {}; for (const k in AL) col[k] = rows[hi].findIndex(c => AL[k].includes(c.toLowerCase())); if (col.name < 0 || col.email < 0) bad('noVisa');
    const res = { added: 0, updated: 0, same: 0, skipped: [], codes: [] }, inSheet = new Set(rows.slice(hi + 1).map(r => str(r[col.id], 20).toUpperCase())), emails = new Map((await db.all('users')).filter(u => !inSheet.has(u.id)).map(u => [u.email, u.id])), can = p => q.perms.includes(p);
    for (let i = hi + 1; i < rows.length; i++) {
      const g = k => col[k] < 0 ? undefined : str(rows[i][col[k]], 120), id = (g('id') || '').toUpperCase(), em = (g('email') || '').toLowerCase(); if (!rows[i].some(Boolean)) continue;
      const why = !VISA.test(id) ? 'VISA' : !g('name') ? 'name' : !/^[^@\s]+@[^@\s]+\.[a-z]+$/.test(em) ? 'email' : emails.has(em) && emails.get(em) !== id ? 'duplicate email' : ''; if (why) { res.skipped.push(`${i + 1}: ${why}`); continue; }
      emails.set(em, id); let u = await db.get('users', id); const isNew = !u; if (isNew) u = makeUser({ id }, q.s); else if (!await mayEdit(q, u)) { emails.set(u.email, id); res.skipped.push(`${i + 1}: no permission for this person`); continue; } const before = JSON.stringify(u), was = { ...u };
      Object.assign(u, { name: g('name'), email: em }); for (const k of ['dept', 'title']) if (g(k)) u[k] = g(k); if (g('budget') && can('budget.manage') && id !== q.user?.id) { const n = Number(g('budget')); if (isFinite(n) && n >= 0 && n < 1e7) u.budget = n; else res.skipped.push(`${i + 1}: budget`); }
      if (isNew) { res.added++; res.codes.push([u.name, id, em, await newCode(u, q.s)]); } else if (before === JSON.stringify(u)) { res.same++; continue; } else res.updated++; u.rev = (u.rev || 0) + 1; await db.put('users', u); await audit(q, isNew ? 'user.create' : 'user.update', id, 'import. ' + ['budget', 'email', 'name', 'dept', 'title'].filter(k => isNew ? u[k] : u[k] !== was[k]).map(k => `${k}: ${isNew ? '' : str(was[k], 45)} > ${str(u[k], 45)}`).join('; '));
    }
    await audit(q, 'user.import', '', `${res.added} added, ${res.updated} updated, ${res.skipped.length} skipped`); return res;
  };
  R('POST /admin/users.import', 'users.manage', async q => { let b; try { b = Uint8Array.from(atob(String(q.body.data || '')), c => c.charCodeAt(0)); } catch { bad('fileType'); } const { codes, ...r } = await importUsers(q, b); return { ...r, file: codes.length ? undefined : undefined, codes: codes.length ? btoa(Array.from(codesFile(codes).file.bytes, x => String.fromCharCode(x)).join('')) : '' }; }, { big: true, adminOnly: true });
  R('POST /admin/budget', 'budget.manage', async q => { const n = num(q.body.amount), dept = str(q.body.dept, 80); let c = 0; for (const u of await db.all('users')) if (u.id !== q.user.id && (!dept || u.dept === dept) && u.budget !== n && await mayEdit(q, u)) { await audit(q, 'budget.change', u.id, `${u.budget} > ${n}`); u.budget = n; u.rev = (u.rev || 0) + 1; await db.put('users', u); c++; } await audit(q, 'budget.bulk', dept || 'all', `${n} for ${c} employees`); return { count: c }; });
  R('POST /admin/roles', 'roles.manage', async q => { const b = q.body, old = b.id ? await db.get('roles', str(b.id, 40)) : null; if (old?.system) bad('systemRole'); if (b.id && !old) throw new Err(404, 'notFound'); if (q.user.role === old?.id) bad('self'); if (old) stale(old.rev, b.rev); const perms = PERMS.filter(p => Array.isArray(b.perms) && b.perms.includes(p)); if ([...perms, ...old?.perms || []].some(p => !q.perms.includes(p))) throw new Err(403, 'forbidden'); const r = { id: old?.id || random(6), en: str(b.en, 60), ar: str(b.ar, 60) || str(b.en, 60), perms, rev: (old?.rev || 0) + 1 }; if (!r.en) bad('title'); await db.put('roles', r); const codes = [];
    // People in this role who have not chosen a password yet never keep a shared one once the role gives extra access.
    if (perms.some(p => !old?.perms.includes(p))) for (const u of await db.all('users')) if (u.role === r.id && !u.hash) { codes.push([u.name, u.id, await newCode(u, q.s)]); await db.put('users', u); await endSessions(u.id); await audit(q, 'user.code', u.id, 'role gained access'); } await audit(q, 'role.' + (old ? 'update' : 'create'), r.id, `${r.en}: ${(old?.perms || []).join(',')} > ${perms.join(',')}`); return { codes }; });
  R('DELETE /admin/roles/:id', 'roles.manage', async q => { const r = await db.get('roles', q.id); if (!r || r.system) bad('systemRole'); if ((await db.all('users')).some(u => u.role === r.id)) bad('roleUsed'); await db.del('roles', r.id); await audit(q, 'role.delete', r.id, r.en); });

  // Tries every protected action against every role through the same gate that real requests pass, without running the action.
  R('GET /admin/access/test', 'roles.manage', async q => {
    const list = routes.filter(r => r.perm && r.perm !== 'self'), out = []; let bad_ = 0;
    for (const role of await db.all('roles')) { const perms = role.id === 'admin' ? PERMS : role.perms; let open = 0, closed = 0; const wrong = []; for (const r of list) { const x = await run({ method: r.method, path: r.spec.split(' ')[1].replace(/:\w+/g, 'x'), probe: perms, probeRole: role.id }), should = r.perm.split('|').some(p => perms.includes(p)) && (!r.also || perms.includes(r.also)) && (!r.adminOnly || role.id === 'admin'), is = x.status === 200; if (is) open++; else closed++; if (is !== should) wrong.push(r.spec); } bad_ += wrong.length; out.push({ id: role.id, en: role.en, ar: role.ar, open, closed, wrong }); }
    let anon = 0; for (const r of list) { const x = await run({ method: r.method, path: r.spec.split(' ')[1].replace(/:\w+/g, 'x') }); if (x.status !== 401) bad_++; else anon++; }
    await locked(() => audit(q, 'access.test', '', bad_ ? `${bad_} problems` : `ok, ${list.length} actions, ${out.length} roles`)); return { ok: !bad_, actions: list.length, visitor: anon, roles: out };
  }, { read: true });

  // ---------- settings ----------
  R('GET /admin/settings', 'settings.manage', async q => { const o = await db.all('outbox'); return { settings: { ...q.s, initialPassword: q.perms.includes('users.manage') ? q.s.initialPassword : '' }, mail: { recent: o.sort((a, b) => b.at - a.at).slice(0, 15).map(m => ({ at: m.at, to: m.bcc ? m.bcc.length : m.to, subject: m.subject, status: m.status, error: m.error })), mode: ctx.mailMode || 'off', queued: o.filter(x => x.status === 'queued').length, sent: o.filter(x => x.status === 'sent').length, failed: o.filter(x => x.status === 'failed').length } }; });
  R('POST /admin/settings', 'settings.manage', async q => {
    const s = q.s, b = { ...s, ...q.body }, flags = (o, d, was) => Object.fromEntries(Object.keys(d).map(k => [k, !!((o || {})[k] ?? was[k])])); stale(s.rev, b.rev); const D = defaultSettings();
    const n = { id: 'main', rev: (s.rev || 0) + 1, currency: str(b.currency, 5) || 'EGP', defaultBudget: num(b.defaultBudget), year: Math.floor(num(b.year, 2100)), baskets: s.baskets.map((x, i) => ({ id: x.id, en: str(b.baskets?.[i]?.en, 60) || x.en, ar: str(b.baskets?.[i]?.ar, 60) || x.ar })), policyEn: str(b.policyEn, 10000), policyAr: str(b.policyAr, 10000), sections: flags(b.sections, D.sections, s.sections), notify: flags(b.notify, D.notify, s.notify), cardMode: oneOf(b.cardMode, ['live', 'static']), sessionMin: Math.min(240, Math.max(5, Math.floor(num(b.sessionMin)))), initialMode: oneOf(b.initialMode ?? s.initialMode, ['code', 'shared']), initialPassword: str(b.initialPassword, 40) || s.initialPassword, values: s.values.map((x, i) => ({ en: str(b.values?.[i]?.en, 60) || x.en, ar: str(b.values?.[i]?.ar, 60) || x.ar })), maxTries: Math.min(10, Math.max(3, Math.floor(num(b.maxTries)))), replyDays: Math.min(60, Math.floor(num(b.replyDays))), codeDays: Math.min(90, Math.max(1, Math.floor(num(b.codeDays)))), mfaAdmins: !!b.mfaAdmins };
    if (n.year < 2020) bad('number'); if (n.initialMode === 'shared' && n.initialPassword.replace(/[^A-Za-z0-9]/g, '').length < 4) bad('initial'); await db.put('settings', n); await audit(q, 'settings.update', '', Object.keys(n).filter(k => k !== 'rev' && JSON.stringify(n[k]) !== JSON.stringify(s[k])).map(k => k === 'initialPassword' ? 'first password changed' : `${k}: ${JSON.stringify(s[k]).slice(0, 80)} > ${JSON.stringify(n[k]).slice(0, 80)}`).join('; '));
  });

  R('POST /admin/mailretry', 'settings.manage', async q => { let n = 0; for (const m of await db.all('outbox')) if (m.status === 'failed') { await db.put('outbox', { ...m, status: 'queued', tries: 0, next: 0, at: ctx.now() }); n++; } await audit(q, 'email.retry', '', `${n} emails`); ctx.mail?.(); return { count: n }; });
  R('POST /admin/mailtest', 'settings.manage', async q => { await email(q.user.email, 'SRV+ | Test', 'SRV+ email works.\nبريد \u200eSRV+\u200e يعمل.'); await audit(q, 'email.test', q.user.id); });

  // ---------- insights ----------
  const range = (q, n = 30) => { const to = date(q.query.to) || cairo(ctx.now()), from = date(q.query.from) || new Date(Date.parse(to) - (n - 1) * DAY).toISOString().slice(0, 10); if (Date.parse(to) - Date.parse(from) > 800 * DAY) bad('date'); return { from, to, a: dayStart(from), b: dayStart(nextDay(to)), has: t => { const d = cairo(t); return d >= from && d <= to; } }; };
  // One small summary per finished day is kept, so reports do not read the whole log again.
  const daySum = async d => {
    const old = await db.get('daily', d); if (old) return old; const x = { id: d, n: 0, users: {}, tabs: {} };
    for (const e of await log.range(dayStart(d), dayStart(nextDay(d)))) { if (!e.userId) continue; x.n++; const u = x.users[e.userId] ||= { n: 0, l: 0, t: 0, o: {} }; u.n++; u.t = e.at; if (e.action === 'login') u.l++; if (e.action === 'view.offer') (u.o[e.target] ||= [0, 0])[0]++; if (e.action === 'view.dwell') (u.o[e.target] ||= [0, 0])[1] += +e.detail || 0; if (e.action === 'view.tab') x.tabs[e.target] = (x.tabs[e.target] || 0) + 1; }
    if (d < cairo(ctx.now())) await locked(() => db.put('daily', x)); return x;
  };
  const insights = async (r, s) => {
    const [users, offers, likes, wish, tickets, red, ledger] = await Promise.all(['users', 'offers', 'likes', 'wish', 'tickets', 'redemptions', 'ledger'].map(c => db.all(c)));
    const O = Object.fromEntries(offers.map(o => [o.id, { id: o.id, en: o.titleEn || o.titleAr, ar: o.titleAr || o.titleEn, category: o.category, type: o.type, views: 0, people: new Set(), secs: 0, likes: 0, wish: 0, requests: 0, used: 0 }])), U = Object.fromEntries(users.map(u => [u.id, { id: u.id, name: u.name, dept: u.dept, actions: 0, logins: 0, last: 0, per: {} }])), D = {}, tabs = {};
    const touch = (uid, oid, k, n = 1) => { if (O[oid]) O[oid][k] += n; if (U[uid] && O[oid]) (U[uid].per[oid] ||= { views: 0, secs: 0, likes: 0, wish: 0, requests: 0, used: 0 })[k] += n; };
    for (let d = r.from; d <= r.to && d <= cairo(ctx.now()); d = nextDay(d)) { const x = await daySum(d); D[d] = { actions: x.n, people: { size: Object.keys(x.users).length } }; for (const [id, v] of Object.entries(x.users)) { const u = U[id]; if (u) { u.actions += v.n; u.logins += v.l; u.last = Math.max(u.last, v.t); } for (const [o, [n, sec]] of Object.entries(v.o)) { touch(id, o, 'views', n); touch(id, o, 'secs', sec); if (n) O[o]?.people.add(id); } } for (const [k, n] of Object.entries(x.tabs)) tabs[k] = (tabs[k] || 0) + n; }
    for (const [a, k] of [[likes, 'likes'], [wish, 'wish'], [red, 'used']]) for (const x of a) if (r.has(x.at)) touch(x.userId, x.offerId, k); const tk = tickets.filter(t => r.has(t.created)); for (const t of tk) touch(t.userId, t.offerId, 'requests');
    const score = x => x.views + x.likes * 2 + x.wish * 3 + x.requests * 5 + x.used * 5, days = []; for (let t = Date.parse(r.from); t <= Date.parse(r.to) && days.length < 800; t += DAY) { const d = new Date(t).toISOString().slice(0, 10); days.push({ d, actions: D[d]?.actions || 0, people: D[d]?.people.size || 0 }); }
    const rec = (await db.all('recog')).filter(x => r.has(x.at)); const cnt = (a, f) => a.reduce((o, x) => (o[f(x)] = (o[f(x)] || 0) + 1, o), {}), done = tk.filter(t => t.closedAt), act = users.filter(u => u.active), led = ledger.filter(l => l.year === s.year), cat = {}; const list = Object.values(O).map(o => ({ ...o, people: o.people.size, score: score(o) })).sort((a, b) => b.score - a.score); for (const o of list) cat[o.category] = (cat[o.category] || 0) + o.score;
    return {
      from: r.from, to: r.to, offers: list, days, tabs, categories: cat, byStatus: cnt(tk, t => t.status), byType: cnt(tk, t => t.type), baskets: s.baskets.map(b => ({ ...b, spent: led.filter(l => l.basket === b.id).reduce((a, l) => a + l.amount, 0), asked: tickets.filter(t => t.type === 'flexi' && t.basket === b.id && OPEN.includes(t.status)).reduce((a, t) => a + t.amount, 0) })),
      kpi: { points: rec.reduce((a, x) => a + x.points, 0), thanks: rec.filter(x => !x.points).length, active: Object.values(U).filter(u => u.actions).length, total: act.length, started: act.filter(u => u.hash).length, views: list.reduce((a, o) => a + o.views, 0), likes: list.reduce((a, o) => a + o.likes, 0), wish: list.reduce((a, o) => a + o.wish, 0), used: list.reduce((a, o) => a + o.used, 0), open: tickets.filter(t => OPEN.includes(t.status)).length, closed: done.length, hours: done.length ? Math.round(done.reduce((a, t) => a + t.closedAt - t.created, 0) / done.length / 36e4) / 10 : null, budget: act.reduce((a, u) => a + u.budget, 0), spent: led.reduce((a, l) => a + l.amount, 0) },
      users: Object.values(U).map(({ per, ...u }) => { const top = Object.entries(per).sort((a, b) => score(b[1]) - score(a[1]) || b[1].secs - a[1].secs)[0], sum = k => Object.values(per).reduce((a, x) => a + x[k], 0); return { ...u, top: top ? O[top[0]].en : '', topAr: top ? O[top[0]].ar : '', secs: sum('secs'), likes: sum('likes'), wish: sum('wish'), used: sum('used'), tickets: tk.filter(t => t.userId === u.id).length }; }).sort((a, b) => b.actions - a.actions), U, O
    };
  };
  R('GET /admin/insights', 'insights.view', async q => { const { U, O, ...x } = await insights(range(q), q.s); return x; }, { read: true });
  R('GET /admin/purchases', 'insights.view', async q => {
    const r = range(q), N = await names(), O = Object.fromEntries((await db.all('offers')).map(o => [o.id, o])), s = q.s, rows = [], who = id => ({ uid: id, name: N[id]?.name || id, dept: N[id]?.dept || '' });
    const item = (id, x) => { const o = O[id]; return { offerId: id, en: o?.titleEn || x.offer || o?.titleAr || '', ar: o?.titleAr || x.offerAr || x.offer || o?.titleEn || '', category: o?.category || 'General' }; };
    for (const t of await db.all('tickets')) { const at = t.boughtAt || t.closedAt; if (!t.approved || !r.has(at)) continue; const b = s.baskets.find(b => b.id === t.basket); rows.push({ at, ref: t.id, ...who(t.userId), ...item(t.offerId, t.offer ? t : { offer: b?.en, offerAr: b?.ar }), basket: t.basket, kind: t.type, amount: t.type === 'flexi' ? t.approved : 0, points: t.type === 'points' ? t.approved : 0 }); }
    for (const x of await db.all('redemptions')) if (r.has(x.at)) rows.push({ at: x.at, ref: x.id, ...who(x.userId), ...item(x.offerId, x), basket: '', kind: 'card', amount: 0, points: 0 });
    return { from: r.from, to: r.to, rows: rows.sort((a, b) => b.at - a.at), people: (await db.all('users')).filter(u => u.active).map(u => ({ id: u.id, name: u.name, dept: u.dept, budget: u.budget })), offers: Object.values(O).filter(o => o.status === 'live').map(o => ({ id: o.id, en: o.titleEn || o.titleAr, ar: o.titleAr || o.titleEn, category: o.category })) };
  }, { read: true });
  R('POST /admin/insights/export', 'insights.view', async q => { await audit(q, 'export', 'analysis ' + oneOf(q.body.format, ['pptx', 'pdf', 'xlsx']), str(q.body.about, 200)); });
  R('GET /admin/insights/user/:id', 'insights.view', async q => { const r = range(q), x = await insights(r, q.s), u = x.U[q.id]; if (!u) throw new Err(404, 'notFound'); await locked(() => audit(q, 'insights.user', q.id)); const events = []; for (let d = r.to < cairo(ctx.now()) ? r.to : cairo(ctx.now()); d >= r.from && events.length < 100; d = new Date(Date.parse(d) - DAY).toISOString().slice(0, 10)) if ((await daySum(d)).users[u.id]) events.push(...(await log.range(dayStart(d), dayStart(nextDay(d)))).filter(e => e.userId === u.id).reverse()); return { id: u.id, name: u.name, dept: u.dept, offers: Object.entries(u.per).map(([id, v]) => ({ en: x.O[id].en, ar: x.O[id].ar, ...v })).sort((a, b) => b.views + b.secs / 30 - a.views - a.secs / 30), tickets: (await db.all('tickets')).filter(t => t.userId === u.id && r.has(t.created)).map(t => ({ id: t.id, type: t.type, status: t.status, offer: t.offer, created: t.created })), events: events.slice(0, 100).map(e => ({ at: e.at, action: e.action, target: x.O[e.target]?.en || e.target, detail: e.detail })) }; }, { read: true });
  const sheetTickets = async () => { const U = await names(), s = await settings(); return { name: 'Requests', rows: [['ID', 'Employee', 'VISA', 'Department', 'Type', 'Offer', 'Basket', 'Requested', 'Approved', 'Points', 'Needed by', 'Status', 'Reason', 'Created', 'Closed'], ...(await db.all('tickets')).map(t => [t.id, U[t.userId]?.name, t.userId, U[t.userId]?.dept, t.type, t.offer, s.baskets.find(b => b.id === t.basket)?.en, t.amount, t.type === 'points' ? 0 : t.approved, t.points || 0, t.neededBy, t.status, t.reason, iso(t.created), iso(t.closedAt)])] }; };
  const report = async (r, s) => { const x = await insights(r, s), k = x.kpi; return [{ name: 'Summary', rows: [['Measure', 'Value'], ['Period', `${x.from} to ${x.to}`], ['Active people', k.active], ['Accounts', k.total], ['Accounts started', k.started], ['Offer views', k.views], ['Likes', k.likes], ['Wishlist', k.wish], ['Offers used', k.used], ['Open requests', k.open], ['Closed requests', k.closed], ['Recognition points given', k.points], ['Thank-you messages', k.thanks], ['Average hours to close', k.hours ?? ''], [`Flexi budget ${s.year}`, k.budget], [`Flexi spent ${s.year}`, k.spent], ...x.baskets.map(b => ['Spent: ' + b.en, b.spent])] }, { name: 'Offers', rows: [['Offer', 'Type', 'Category', 'Views', 'People', 'Seconds viewed', 'Likes', 'Wishlist', 'Requests', 'Used', 'Interest score'], ...x.offers.map(o => [o.en, o.type, o.category, o.views, o.people, o.secs, o.likes, o.wish, o.requests, o.used, o.score])] }, { name: 'People', rows: [['Employee', 'VISA', 'Department', 'Actions', 'Sign-ins', 'Last seen', 'Top offer', 'Seconds viewed', 'Likes', 'Wishlist', 'Requests', 'Used'], ...x.users.map(u => [u.name, u.id, u.dept, u.actions, u.logins, iso(u.last), u.top, u.secs, u.likes, u.wish, u.tickets, u.used])] }, { name: 'Daily', rows: [['Date', 'Actions', 'People'], ...x.days.map(d => [d.d, d.actions, d.people])] }, await sheetTickets()]; };
  R('GET /admin/insights.xlsx', 'insights.view', async q => { await locked(() => audit(q, 'export', 'insights')); return xlsx('SRV_Plus_Insights.xlsx', await report(range(q), q.s)); }, { read: true, also: 'tickets.manage' });

  // ---------- audit ----------
  const findAudit = async q => { const r = range(q, 7), U = Object.fromEntries(Object.entries(await names()).map(([k, u]) => [k, u.name])), f = str(q.query.q, 80).toLowerCase(), who = str(q.query.user, 20).toUpperCase(), g = str(q.query.group, 20); return (await log.range(r.a, r.b)).filter(e => (!who || e.userId === who) && (!g || e.action.startsWith(g))).map(e => ({ ...e, name: U[e.userId] || '' })).filter(e => !f || `${e.name} ${e.userId} ${e.action} ${e.target} ${e.detail} ${e.ip}`.toLowerCase().includes(f)).reverse(); };
  R('GET /admin/audit', 'audit.view', async q => { const a = await findAudit(q), p = Math.max(0, Math.floor(Number(q.query.page) || 0)); const { from, to } = range(q, 7); return { from, to, total: a.length, rows: a.slice(p * 100, p * 100 + 100).map(({ prev, hash, ...e }) => e) }; }, { read: true });
  R('GET /admin/audit/verify', 'audit.view', async q => { const r = await log.verify(); await locked(() => audit(q, 'audit.verify', '', r.ok ? `ok, ${r.count} entries` : `broken at ${r.seq}`)); return r; }, { read: true });
  R('GET /admin/audit.xlsx', 'audit.view', async q => { await locked(() => audit(q, 'export', 'audit')); return xlsx('SRV_Plus_Audit_Trail.xlsx', [{ name: 'Audit trail', rows: [['No.', 'Date and time (Cairo)', 'Name', 'VISA', 'Action', 'Target', 'Detail', 'Address', 'Device', 'Chain hash'], ...(await findAudit(q)).slice(0, 50000).map(e => [e.seq, iso(e.at), e.name, e.userId, e.action, e.target, e.detail, e.ip, e.ua, e.hash])] }]); }, { read: true });

  // ---------- dispatcher ----------
  let chain = Promise.resolve(); const queue = fn => { const p = chain.then(fn); chain = p.catch(() => { }); return p; }; // one change at a time keeps balances correct
  function locked(fn) { return queue(() => db.tx(fn)); }
  const run = async q => {
    const path = q.path.split('/').slice(1).map(x => { try { return decodeURIComponent(x); } catch { return ''; } }), r = routes.find(r => r.method === q.method && r.parts.length === path.length && r.parts.every((p, i) => p[0] === ':' || p === path[i])); if (!r) return { status: 404, body: { error: 'notFound' } };
    r.parts.forEach((p, i) => { if (p[0] === ':') q[p.slice(1)] = path[i]; }); q.body = q.body && typeof q.body === 'object' ? q.body : {}; q.query ||= {};
    const gate = (perms, role) => { if (r.perm !== 'self' && !r.perm.split('|').some(p => perms.includes(p)) || (r.also && !perms.includes(r.also))) throw new Err(403, 'forbidden'); if (r.adminOnly && role !== 'admin') throw new Err(403, 'adminOnly'); };
    if (q.probe) try { gate(q.probe, q.probeRole); return { status: 200, body: {} }; } catch { return { status: 403, body: {} }; }
    try {
      const done = out => out.status || out.file || out.session !== undefined || out.body ? { status: 200, body: {}, ...out } : { status: 200, body: out };
      const first = await locked(async () => {
        if (r.perm) {
          const x = q.token && await db.get('sessions', await sha(q.token)), t = ctx.now(); q.s = await settings();
          const u = x && x.exp > t && x.seen > t - q.s.sessionMin * MIN && await db.get('users', x.userId); if (!u || !u.active) return { status: 401, body: { error: 'session' }, session: q.token ? '' : undefined };
          q.user = u; q.session = x; q.perms = await permsOf(u); q.must = await mustDo(u, q.s, x.how); if (t - x.seen > MIN && r.spec !== 'POST /track') { x.seen = t; await db.put('sessions', x); }
          if (q.must && !r.early) throw new Err(403, 'must'); gate(q.perms, u.role);
          if (r.method === 'GET' && r.parts[0] === 'admin' && !/xlsx|test|verify|:id/.test(r.spec)) { const k = `rd|${u.id}|${r.spec}`; if (!limited(k, 1, 5 * MIN)) { strike(k); await audit(q, 'read', r.parts.slice(1).join('.')); } }
        }
        return r.read ? null : done(await r.fn(q) || {});
      });
      return first || done(await r.fn(q) || {}); // reports only read, so they do not hold up other people
    } catch (e) {
      if (!(e instanceof Err)) { console.error(e); return { status: 500, body: { error: 'server' } }; }
      if (e.message !== 'must' && (e.status === 403 || (q.user && r.method !== 'GET'))) await locked(() => audit(q, e.status === 403 ? 'denied' : 'refused', r.spec, e.message)); return { status: e.status, body: { error: e.message, ...e.extra } };
    }
  };
  return {
    routes, settings, importUsers, codesFile, insights, newCode,
    handle: run, locked,
    ssoLogin: (q, mail) => locked(async () => { const u = (await db.all('users')).find(x => x.email === String(mail).toLowerCase()); if (!u || !u.active) { await audit(q, 'login.failed', '', 'Microsoft account not in SRV+'); return null; } return openSession(q, u, 'Microsoft account'); }),
    report: async () => writeXlsx(await report(range({ query: {} }, 90), await settings())),
    // Hourly: announces items whose start date has arrived.
    tick: () => locked(async () => { const q = { s: await settings(), user: { id: '' }, ip: 'system', ua: '' }; for (const n of await db.all('news')) if (n.status === 'live' && n.announced === false && await announce(q, n, !!n.mail)) await db.put('news', { ...n, announced: true, mail: false }); }),
    async init() { if (!await db.get('settings', 'main')) await db.put('settings', defaultSettings()); for (const r of defaultRoles()) if (r.system || !await db.get('settings', 'main') || !(await db.get('counters', 'init'))) await db.put('roles', r); await db.put('counters', { id: 'init', n: 1 }); }
  };
}
