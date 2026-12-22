// Microsoft Entra ID sign-in: authorization code flow with PKCE, state and nonce. The ID token signature is checked against Microsoft's keys.
import crypto from 'node:crypto';
export function oidc(cfg, { core }, f = fetch) {
  const base = `${cfg.env?.LOGIN_URL || 'https://login.microsoftonline.com'}/${cfg.entra.tenant}`, back = cfg.publicUrl + '/auth/callback', rnd = () => crypto.randomBytes(24).toString('base64url'); let jwks, jat = 0;
  const attr = `Path=/auth; HttpOnly; SameSite=Lax${cfg.secure ? '; Secure' : ''}`;
  const keys = async kid => { if (!jwks?.some(k => k.kid === kid) && Date.now() - jat > 60000) { jat = Date.now(); jwks = (await (await f(`${base}/discovery/v2.0/keys`)).json()).keys; } return jwks?.find(k => k.kid === kid); };
  return async (url, ck, q) => {
    if (url.pathname === '/auth/login') { const s = rnd(), n = rnd(), v = rnd() + rnd(); return { to: `${base}/oauth2/v2.0/authorize?` + new URLSearchParams({ client_id: cfg.entra.id, response_type: 'code', redirect_uri: back, scope: 'openid profile email', state: s, nonce: n, code_challenge: crypto.createHash('sha256').update(v).digest('base64url'), code_challenge_method: 'S256' }), cookies: [`srv_oidc=${s}.${n}.${v}; ${attr}; Max-Age=600`] }; }
    const clear = `srv_oidc=; ${attr}; Max-Age=0`, no = { to: '/#sso-failed', cookies: [clear] };
    try {
      const [s, n, v] = (ck.srv_oidc || '').split('.'); if (url.pathname !== '/auth/callback' || !s || s !== url.searchParams.get('state')) return no;
      const r = await f(`${base}/oauth2/v2.0/token`, { method: 'POST', body: new URLSearchParams({ client_id: cfg.entra.id, client_secret: cfg.entra.secret, grant_type: 'authorization_code', code: url.searchParams.get('code') || '', redirect_uri: back, code_verifier: v }), signal: AbortSignal.timeout(15000) }), t = (await r.json()).id_token; if (!r.ok || !t) return no;
      const [h, p, g] = t.split('.'), H = JSON.parse(Buffer.from(h, 'base64url')), C = JSON.parse(Buffer.from(p, 'base64url')), k = await keys(H.kid), now = Date.now() / 1000;
      if (H.alg !== 'RS256' || !k || !crypto.verify('RSA-SHA256', Buffer.from(h + '.' + p), crypto.createPublicKey({ key: k, format: 'jwk' }), Buffer.from(g, 'base64url'))) return no;
      if (C.aud !== cfg.entra.id || C.tid !== cfg.entra.tenant || C.iss !== `${base}/v2.0` || C.nonce !== n || C.exp < now - 60 || (C.nbf || 0) > now + 60) return no;
      const session = await core.ssoLogin(q, C.preferred_username || C.email || ''); return session ? { to: '/', session, cookies: [clear] } : no;
    } catch (e) { console.error('Sign-in:', e.message); return no; }
  };
}
