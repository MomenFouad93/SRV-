// First-time setup: npm run setup -- "private/employees.xlsx" --admins VISA1,VISA2
// Creates accounts from the Excel sheet and writes the one-time sign-in codes to private/.
import fs from 'node:fs'; import path from 'node:path'; import readline from 'node:readline/promises';
import { boot, cfg } from './context.js'; import { PERMS } from '../core/core.js'; import { loadStarter } from '../core/starter.js';
const args = process.argv.slice(2), ai = args.indexOf('--admins'), dir = cfg.privateDir; fs.mkdirSync(dir, { recursive: true });
let admins = ai >= 0 ? args.splice(ai, 2)[1] : ''; const found = fs.readdirSync(dir).filter(f => /\.xlsx$/i.test(f) && !f.startsWith('SRV_Plus_') && !f.startsWith('~$')), file = args.find(a => !a.startsWith('--')) || (found.length === 1 ? path.join(dir, found[0]) : '');
if (!file) { console.error(`Put the employee Excel file in ${dir} (one file only), then run setup again.`); process.exit(1); }
const app = await boot(); if ((await app.store.all('users')).length) { console.error('Setup was already done. Use Admin > People > Import Excel for updates.'); process.exit(1); }
if (!admins) { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); admins = await rl.question('VISA numbers of the administrators, separated by commas: '); rl.close(); }
let initial = (args.find(a => a.startsWith('--first=')) || '').slice(8); if (ai < 0 && !initial) { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); initial = (await rl.question('First password for all employees, e.g. 1234 (press Enter for a different code per person, which is safer): ')).trim(); rl.close(); }
const list = admins.toUpperCase().split(/[\s,]+/).filter(Boolean);
try {
  await app.store.tx(async () => {
    if (initial) { if (initial.replace(/[^A-Za-z0-9]/g, '').length < 4) throw new Error('The first password needs at least 4 letters or numbers'); await app.store.put('settings', { ...await app.core.settings(), initialMode: 'shared', initialPassword: initial }); }
    const r = await app.core.importUsers({ perms: PERMS, s: await app.core.settings(), ip: 'setup', ua: 'setup' }, new Uint8Array(fs.readFileSync(file)));
    for (const id of list) { const u = await app.store.get('users', id); if (!u) throw new Error(`Administrator ${id} is not in the sheet`); u.role = 'admin'; r.codes.find(c => c[1] === id)[3] = await app.core.newCode(u, await app.core.settings()); await app.store.put('users', u); await app.log.append({ at: Date.now(), userId: '', action: 'user.update', target: id, detail: 'role: employee > admin (setup)', ip: 'setup', ua: 'setup' }); }
    if (!list.length) throw new Error('At least one administrator is needed');
    await loadStarter(app, 'draft');
    const out = path.join(dir, 'SRV_Plus_First_Sign_In_Codes_CONFIDENTIAL.xlsx'); fs.writeFileSync(out, app.core.codesFile(r.codes).file.bytes, { mode: 0o600 });
    console.log(`${r.added} accounts created, ${list.length} administrators, ${r.skipped.length} rows skipped${r.skipped.length ? ': ' + r.skipped.join('; ') : ''}\nStarter offers, benefits and announcements are loaded as drafts. Publish them from Admin > Content.\nFirst sign-in codes: ${out}\nGive each person only their own code, then delete the file.`);
  });
} catch (e) { console.error('Setup stopped:', e.message); process.exitCode = 1; }
app.close(); if (!process.exitCode) fs.writeFileSync(path.join(cfg.dataDir, 'ready.txt'), 'Setup finished. start.bat checks for this file.\n');
