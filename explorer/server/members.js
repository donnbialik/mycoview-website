// Restricted tools outside the Explorer proper (today: the ITS Bin Comparator at /explorer/comparator/).
//
// WHO MAY USE THE COMPARATOR
//  * the owner (OWNER_EMAIL);
//  * any ACTIVE Explorer reviewer or observer;
//  * any ACTIVE member (table `members`, migration 0009): people the owner adds for tool access only. A member is
//    NOT a reviewer: every /api/explorer/ evidence or review endpoint still refuses them.
// Identity comes only from a verified Cloudflare Access token, exactly as in api.js. Everything fails closed: no
// database, no Access configuration, no token or an unknown e-mail means no page.
//
// Owner endpoints (routed from api.js, owner only): GET /api/explorer/members, POST /api/explorer/members,
// POST /api/explorer/members/<id>/active {enabled}. Each change then updates the Cloudflare Access group
// (accesssync.js), and the answer's `access` says whether that worked.
import { verifyAccessJwt } from './api.js';

const lower = s => String(s || '').trim().toLowerCase();
const now = () => new Date().toISOString();
export const MEMBER_KINDS = ['collaborator', 'neo-myco'];

export async function hasTable(env, name) {
  try { return !!(await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").bind(name).first()); }
  catch { return false; }
}

// Who is signed in. Today the only sign-in is Cloudflare Access: inside the Access application its token arrives as
// the Cf-Access-Jwt-Assertion header; on public pages (outside the application) the browser still sends Access's
// CF_Authorization cookie, which is issued for the whole host, and it is verified the same way. A future sign-in
// method (for NEO Myco) is added HERE and returns the same shape, so profiles, members and dashboards do not change.
// Returns { provider: 'email', subject: <lower-case e-mail> }, null when nobody is signed in; throws on a bad token.
export async function signedIn(request, env) {
  let t = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!t) { const m = /(?:^|;\s*)CF_Authorization=([^;]+)/.exec(request.headers.get('Cookie') || ''); if (m) t = m[1]; }
  if (!t) return null;
  return { provider: 'email', subject: await verifyAccessJwt(t, env) };
}

// What a signed-in e-mail may use: { ok, via } (owner, an active reviewer or observer, or an active member).
export async function accessFor(env, email) {
  if (env.OWNER_EMAIL && email === lower(env.OWNER_EMAIL)) return { ok: true, via: 'owner' };
  if (await hasTable(env, 'reviewers')) {
    const r = await env.DB.prepare('SELECT role, active FROM reviewers WHERE email = ?').bind(email).first();
    if (r && r.active && r.role !== 'owner') return { ok: true, via: r.role };
  }
  if (await hasTable(env, 'members')) {
    const m = await env.DB.prepare('SELECT kind, active FROM members WHERE email = ?').bind(email).first();
    if (m && m.active) return { ok: true, via: `member (${m.kind})` };
  }
  return { ok: false };
}

// Returns { ok: true, email, via } or { ok: false, status, reason, email? }.
export async function comparatorAccess(request, env) {
  if (!env.DB) return { ok: false, status: 503, reason: 'not-configured' };
  if (!request.headers.get('Cf-Access-Jwt-Assertion')) return { ok: false, status: 401, reason: 'no-sign-in' };
  let who;
  try { who = await signedIn(request, env); } catch { return { ok: false, status: 401, reason: 'bad-sign-in' }; }
  const a = await accessFor(env, who.subject);
  return a.ok ? { ok: true, email: who.subject, via: a.via } : { ok: false, status: 403, reason: 'not-allowed', email: who.subject };
}

// Owner-only member management. `me` is the owner's reviewer row; H carries json/err/audit helpers from api.js.
export async function ownerRequest(request, env, me, parts, H) {
  const M = request.method;
  if (!await hasTable(env, 'members')) return H.err(503, 'apply the database schema (migration 0009_tool_members) to manage members');
  if (M === 'GET' && parts.length === 1)
    return H.json({ members: (await env.DB.prepare('SELECT id, email, display_name, kind, active, created_at FROM members ORDER BY id').all()).results });
  if (M === 'POST' && parts.length === 1) {
    const b = await request.json();
    const email = lower(b.email), name = String(b.display_name || '').trim(), kind = b.kind || 'collaborator';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !name || !MEMBER_KINDS.includes(kind))
      return H.err(400, `give an e-mail, a display name and a kind (${MEMBER_KINDS.join(' or ')})`);
    if (await env.DB.prepare('SELECT id FROM members WHERE email = ?').bind(email).first()) return H.err(409, 'that person is already a member; reactivate them instead');
    await env.DB.prepare('INSERT INTO members (email, display_name, kind, created_at) VALUES (?,?,?,?)').bind(email, name, kind, now()).run();
    await H.audit(env, me.email, 'add member', email, { kind });
    return H.json({ added: true, access: H.afterChange ? await H.afterChange() : undefined }, 201);
  }
  if (M === 'POST' && parts.length === 3 && parts[2] === 'active') {
    const b = await request.json(); const id = Number(parts[1]);
    const m = await env.DB.prepare('SELECT * FROM members WHERE id = ?').bind(id).first();
    if (!m) return H.err(404, 'no such member');
    await env.DB.prepare('UPDATE members SET active = ? WHERE id = ?').bind(b.enabled ? 1 : 0, id).run();
    await H.audit(env, me.email, `${b.enabled ? 'enable' : 'disable'} member`, m.email, { enabled: !!b.enabled });
    return H.json({ updated: true, access: H.afterChange ? await H.afterChange() : undefined });
  }
  return H.err(404, 'no such endpoint');
}

// The page shown instead of the comparator when someone may not use it. Plain HTML, no data.
export function deniedPage(a) {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const body = {
    'not-allowed': `<p>You are signed in as <strong>${esc(a.email)}</strong>, but this address is not on the list of people who can use the ITS Bin Comparator yet.</p>
      <p>If you were invited with a different address, sign out and sign in with that one. Otherwise, ask MycoGeeky for access through the <a href="/connect/">contact page</a>.</p>
      <p><a href="/cdn-cgi/access/logout">Sign out</a></p>`,
    'no-sign-in': '<p>Sign-in is needed to use the ITS Bin Comparator. <a href="/explorer/comparator/">Try again</a>.</p>',
    'bad-sign-in': '<p>Your sign-in could not be verified. It may have expired: <a href="/cdn-cgi/access/logout">sign out</a>, then open the comparator again.</p>',
    'not-configured': '<p>The comparator is not available on this deployment yet.</p>',
  }[a.reason] || '<p>The comparator is not available.</p>';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>ITS Bin Comparator · access · MycoView</title>
<style>body{font:16px/1.6 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1.25rem;color:#2b2520}a{color:#7a3e1d}h1{font-size:1.5rem}</style></head>
<body><h1>ITS Bin Comparator</h1>${body}<p><a href="/investigate/its-bin-comparator/">About the comparator</a> · <a href="/">MycoView home</a></p></body></html>`;
}
