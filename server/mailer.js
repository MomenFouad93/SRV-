// Sends queued notifications through Microsoft Graph. With MAIL_MODE=off, messages wait in the queue and expire after 7 days.
import { spawn } from 'node:child_process';
// Classic Outlook on the same Windows computer: sends from the signed-in person's own mailbox. The message goes in as data, never as a command.
const PS = "$ErrorActionPreference='Stop';[Console]::InputEncoding=[Text.Encoding]::UTF8;$m=[Console]::In.ReadToEnd()|ConvertFrom-Json;$o=New-Object -ComObject Outlook.Application;$i=$o.CreateItem(0);if($m.to){$i.To=$m.to};if($m.bcc){$i.BCC=($m.bcc -join ';')};$i.Subject=$m.subject;$i.Body=$m.body;$i.Send()";
const outlook = (m, run = spawn) => new Promise((ok, no) => { const p = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PS], { timeout: 60000, windowsHide: true }); let e = ''; p.stderr?.on('data', d => e += d); p.on('error', no); p.on('close', (c, sig) => c === 0 ? ok() : sig ? no(new Error('timeout')) : no(new Error('outlook: ' + e.trim().slice(0, 200)))); p.stdin.on('error', () => { }); p.stdin.end(JSON.stringify(m)); });
export function startMailer({ store, core }, cfg, f = fetch, sp = spawn) {
  const LOGIN = cfg.env?.LOGIN_URL || 'https://login.microsoftonline.com', GRAPH = cfg.env?.GRAPH_URL || 'https://graph.microsoft.com'; let tok, exp = 0, hold = 0, busy = false;
  const token = async () => { if (tok && Date.now() < exp) return tok; const r = await f(`${LOGIN}/${cfg.entra.tenant}/oauth2/v2.0/token`, { method: 'POST', body: new URLSearchParams({ client_id: cfg.entra.id, client_secret: cfg.entra.secret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }), signal: AbortSignal.timeout(15000) }); const j = await r.json(); if (!r.ok) throw new Error('token ' + r.status); exp = Date.now() + (j.expires_in - 120) * 1000; return tok = j.access_token; };
  const run = async () => {
    if (busy || Date.now() < hold) return; busy = true;
    try {
      for (const m of (await store.all('outbox')).sort((a, b) => a.at - b.at)) {
        if (Date.now() - m.at > 7 * 864e5) { await core.locked(() => store.del('outbox', m.id)); continue; } if (m.status !== 'queued' || !['graph', 'outlook'].includes(cfg.mail) || (m.next || 0) > Date.now()) continue;
        const text = m.body + (cfg.publicUrl ? '\n\n' + cfg.publicUrl : ''), rcp = a => a.map(address => ({ emailAddress: { address } }));
        try { if (cfg.mail === 'outlook') await outlook({ to: m.to, bcc: m.bcc, subject: m.subject, body: text }, sp); else { const r = await f(`${GRAPH}/v1.0/users/${encodeURIComponent(cfg.mailFrom)}/sendMail`, { method: 'POST', headers: { Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/json' }, body: JSON.stringify({ message: { subject: m.subject, body: { contentType: 'Text', content: text }, toRecipients: m.to ? rcp([m.to]) : [], bccRecipients: rcp(m.bcc || []) }, saveToSentItems: false }), signal: AbortSignal.timeout(15000) }); if (r.status === 429 || r.status === 503) { hold = Date.now() + Math.min(+r.headers.get('retry-after') || 60, 3600) * 1000; return; } if (r.status === 401) { tok = ''; exp = 0; } if (r.status !== 202) throw new Error('graph ' + r.status); } m.status = 'sent'; m.body = ''; delete m.error; }
        catch (e) { m.tries++; m.error = e.message; m.next = Date.now() + 6e4 * 4 ** (m.tries - 1); const unsure = e.name === 'TimeoutError' || /timeout/i.test(e.message); if (unsure) m.error = 'no answer: it may have been sent. Check before sending again'; if (unsure || m.tries >= 5) m.status = 'failed'; console.error('Mail:', e.message); }
        await core.locked(() => store.put('outbox', m));
      }
    } catch (e) { console.error('Mail:', e.message); } finally { busy = false; }
  };
  if (cfg.mail === 'graph' && !(cfg.entra && cfg.mailFrom)) throw new Error('MAIL_MODE=graph needs the ENTRA_* values and MAIL_FROM');
  setInterval(run, 30000).unref(); return () => setTimeout(run, 500).unref?.();
}
