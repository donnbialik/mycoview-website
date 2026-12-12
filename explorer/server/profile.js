// Profiles and personal shortcut bars: /api/profile (Cloudflare Pages Function, functions/api/profile/[[path]].js).
//
//   GET    /api/profile            -> { signed_in: false } or { signed_in: true, profile }
//   PUT    /api/profile            {display_name, inat_login}
//   PUT    /api/profile/shortcuts  {items: [{label, href}]}
//   DELETE /api/profile            deletes the profile and its shortcuts
//
// Who may have a profile: anyone signed in who may use a restricted tool (owner, active reviewers and observers,
// active members; members.js accessFor). Everyone else gets { signed_in: false } with no detail.
// The profile is found through profile_identities (provider + subject), never by e-mail directly, so a later
// sign-in method only adds identity rows. Writes must be same-origin JSON. Shortcuts may only point inside this site.
//
// The response also sets a tiny cookie, mv_si=1, while someone is signed in (cleared otherwise). It holds nothing
// about the person; public pages use it only to decide whether to ask /api/profile at all, so visitors who never
// sign in cost no server requests.
import { signedIn, accessFor, hasTable } from './members.js';

export const MAX_SHORTCUTS = 12, MAX_LABEL = 40, MAX_HREF = 300;
const now = () => new Date().toISOString();
const BASE_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff' };
const HINT_ON = 'mv_si=1; Path=/; Max-Age=2592000; Secure; SameSite=Lax';
const HINT_OFF = 'mv_si=; Path=/; Max-Age=0; Secure; SameSite=Lax';
function json(obj, status = 200, hint) {
  const h = new Headers(BASE_HEADERS); if (hint) h.append('set-cookie', hint);
  return new Response(JSON.stringify(obj), { status, headers: h });
}
const err = (status, message) => json({ error: message }, status);

// A shortcut must be a path on this site: starts with one '/', no scheme, no control characters, sensible length.
export function cleanShortcuts(items) {
  if (!Array.isArray(items)) return { error: 'items must be a list' };
  if (items.length > MAX_SHORTCUTS) return { error: `at most ${MAX_SHORTCUTS} shortcuts` };
  const out = [];
  for (const it of items) {
    const label = String(it?.label ?? '').replace(/\s+/g, ' ').trim();
    const href = String(it?.href ?? '').trim();
    if (!label || label.length > MAX_LABEL) return { error: `each shortcut needs a name of 1–${MAX_LABEL} characters` };
    if (!/^\/(?!\/)/.test(href) || href.length > MAX_HREF || /[\u0000-\u001f\u007f\\]/.test(href) || /^\/api\//.test(href))
      return { error: `"${label}" must link to a page on this site` };
    out.push({ label, href });
  }
  return { items: out };
}
const cleanInat = v => { const x = String(v ?? '').trim().replace(/^@/, ''); return x === '' ? '' : /^[A-Za-z0-9_-]{1,40}$/.test(x) ? x : null; };

async function defaultName(env, email) {
  for (const t of ['reviewers', 'members']) {
    if (!await hasTable(env, t)) continue;
    const r = await env.DB.prepare(`SELECT display_name FROM ${t} WHERE email = ?`).bind(email).first();
    if (r && r.display_name && r.display_name !== 'Owner') return r.display_name;
  }
  return email.split('@')[0];
}
async function findOrCreate(env, who) {
  const link = await env.DB.prepare('SELECT profile_id FROM profile_identities WHERE provider = ? AND subject = ?').bind(who.provider, who.subject).first();
  if (link) return env.DB.prepare('SELECT * FROM profiles WHERE id = ?').bind(link.profile_id).first();
  const t = now();
  const p = await env.DB.prepare('INSERT INTO profiles (display_name, created_at, updated_at) VALUES (?,?,?) RETURNING *')
    .bind(await defaultName(env, who.subject), t, t).first();
  await env.DB.prepare('INSERT INTO profile_identities (provider, subject, profile_id, created_at) VALUES (?,?,?,?)').bind(who.provider, who.subject, p.id, t).run();
  return p;
}
const view = (p, who) => ({ display_name: p.display_name, inat_login: p.inat_login || '', shortcuts: JSON.parse(p.shortcuts_json || '[]'),
  signed_in_as: who.subject, sign_in: who.provider, created_at: p.created_at, updated_at: p.updated_at, max_shortcuts: MAX_SHORTCUTS });

export async function onRequest({ request, env }) {
  const url = new URL(request.url), M = request.method;
  const parts = url.pathname.replace(/^\/api\/profile\/?/, '').replace(/\/$/, '').split('/').filter(Boolean);
  if (!env.DB) return err(503, 'profiles are not available on this deployment');
  if (M !== 'GET') {
    const origin = request.headers.get('Origin');
    if (!origin || origin !== url.origin) return err(403, 'cross-origin requests are refused');
    if (M !== 'DELETE' && !(request.headers.get('content-type') || '').startsWith('application/json')) return err(415, 'requests must be JSON');
  }
  let who = null;
  try { who = await signedIn(request, env); } catch { who = null; }
  const allowed = who && (await accessFor(env, who.subject)).ok && await hasTable(env, 'profiles');
  // Signed in but not invited: say so (their own address only), so the profile page can explain instead of looping.
  if (!allowed) return M === 'GET' && !parts.length ? json(who ? { signed_in: false, not_invited: who.subject } : { signed_in: false }, 200, HINT_OFF) : err(401, 'sign-in required');
  try {
    if (M === 'GET' && !parts.length) return json({ signed_in: true, profile: view(await findOrCreate(env, who), who) }, 200, HINT_ON);
    if (M === 'PUT' && !parts.length) {
      const b = await request.json(); const p = await findOrCreate(env, who);
      const name = String(b.display_name ?? p.display_name).replace(/\s+/g, ' ').trim(), inat = cleanInat(b.inat_login ?? p.inat_login);
      if (!name || name.length > 60) return err(400, 'your name must be 1–60 characters');
      if (inat === null) return err(400, 'that is not an iNaturalist username (letters, numbers, - and _)');
      const q = await env.DB.prepare('UPDATE profiles SET display_name = ?, inat_login = ?, updated_at = ? WHERE id = ? RETURNING *').bind(name, inat || null, now(), p.id).first();
      return json({ signed_in: true, profile: view(q, who) });
    }
    if (M === 'PUT' && parts[0] === 'shortcuts' && parts.length === 1) {
      const c = cleanShortcuts((await request.json()).items);
      if (c.error) return err(400, c.error);
      const p = await findOrCreate(env, who);
      const q = await env.DB.prepare('UPDATE profiles SET shortcuts_json = ?, updated_at = ? WHERE id = ? RETURNING *').bind(JSON.stringify(c.items), now(), p.id).first();
      return json({ signed_in: true, profile: view(q, who) });
    }
    if (M === 'DELETE' && !parts.length) {
      const link = await env.DB.prepare('SELECT profile_id FROM profile_identities WHERE provider = ? AND subject = ?').bind(who.provider, who.subject).first();
      if (link) await env.DB.batch([
        env.DB.prepare('DELETE FROM profile_identities WHERE profile_id = ?').bind(link.profile_id),
        env.DB.prepare('DELETE FROM profiles WHERE id = ?').bind(link.profile_id)]);
      return json({ deleted: true });
    }
    return err(404, 'no such endpoint');
  } catch (e) {
    return err(500, 'the server could not complete this request');
  }
}
