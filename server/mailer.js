// Sends queued notifications through Microsoft Graph. With MAIL_MODE=off, messages wait in the queue and expire after 7 days.
export function startMailer({ store, core }, cfg, f = fetch) {
  const LOGIN = cfg.env?.LOGIN_URL || 'https://login.microsoftonline.com', GRAPH = cfg.env?.GRAPH_URL || 'https://graph.microsoft.com'; let tok, exp = 0, busy = false;
  const token = async () => { if (tok && Date.now() < exp) return tok; const r = await f(`${LOGIN}/${cfg.entra.tenant}/oauth2/v2.0/token`, { method: 'POST', body: new URLSearchParams({ client_id: cfg.entra.id, client_secret: cfg.entra.secret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }), signal: AbortSignal.timeout(15000) }); const j = await r.json(); if (!r.ok) throw new Error('token ' + r.status); exp = Date.now() + (j.expires_in - 120) * 1000; return tok = j.access_token; };
  const run = async () => {
    if (busy) return; busy = true;
    try {
      for (const m of (await store.all('outbox')).sort((a, b) => a.at - b.at)) {
        if (Date.now() - m.at > 7 * 864e5) { await core.locked(() => store.del('outbox', m.id)); continue; } if (m.status !== 'queued' || cfg.mail !== 'graph') continue;
        try { const r = await f(`${GRAPH}/v1.0/users/${encodeURIComponent(cfg.mailFrom)}/sendMail`, { method: 'POST', headers: { Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/json' }, body: JSON.stringify({ message: { subject: m.subject, body: { contentType: 'Text', content: m.body + (cfg.publicUrl ? '\n' + cfg.publicUrl : '') }, toRecipients: [{ emailAddress: { address: m.to } }] }, saveToSentItems: false }), signal: AbortSignal.timeout(15000) }); if (r.status !== 202) throw new Error('graph ' + r.status); m.status = 'sent'; }
        catch (e) { m.tries++; m.error = e.message; if (m.tries >= 5) m.status = 'failed'; console.error('Mail:', e.message); }
        await core.locked(() => store.put('outbox', m)); if (m.status === 'queued') break;
      }
    } catch (e) { console.error('Mail:', e.message); } finally { busy = false; }
  };
  if (cfg.mail === 'graph' && !(cfg.entra && cfg.mailFrom)) throw new Error('MAIL_MODE=graph needs the ENTRA_* values and MAIL_FROM');
  setInterval(run, 30000).unref(); return () => setTimeout(run, 500).unref?.();
}
