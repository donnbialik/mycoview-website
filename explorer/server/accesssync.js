// Keeps the Cloudflare Access sign-in list in step with the Explorer's own list of people.
//
// WHY THIS EXISTS
//  Cloudflare Access sits in front of /explorer and only sends a one-time code to e-mails that its policy admits.
//  The Explorer's own list (reviewers and members in D1) is a second, separate list. Before this module, adding
//  someone on the set-up page did not touch Access, so the person got no code until the owner also typed their
//  e-mail into the Access policy by hand (December 2026: a reviewer was added and could not sign in).
//
// HOW
//  The site owns ONE Access group, named GROUP_NAME (or the group whose id is ACCESS_GROUP_ID). After every change
//  to reviewers or members, and on "Sync now", it rewrites that group's e-mail rules to exactly:
//    the owner (OWNER_EMAIL) + every active reviewer or observer + every active member.
//  The owner adds this group ONCE to the Explorer's Access policy (Include > Access groups). The site never edits
//  any policy or application, so the Mac worker's Service Auth policy and the owner's own entry are never touched.
//  Rules in the group that are not single e-mails (for example an e-mail domain) are kept as they are.
//
// Configuration (Pages > Settings > Variables and Secrets, never in this public repository):
//  CF_API_TOKEN   secret: an API token with  Account > Access: Groups > Edit  (and, optionally,
//                 Account > Access: Apps and Policies > Read, so the page can confirm the policy uses the group).
//  CF_ACCOUNT_ID  the Cloudflare account id.
//  ACCESS_GROUP_ID optional: use this group instead of finding (or creating) the group by name.
// Without CF_API_TOKEN and CF_ACCOUNT_ID nothing is called and every result says "not configured".

export const GROUP_NAME = 'MycoView Explorer people';
const API = 'https://api.cloudflare.com/client/v4';
const lower = s => String(s || '').trim().toLowerCase();

export const configured = env => !!(env.CF_API_TOKEN && env.CF_ACCOUNT_ID);

async function hasTable(env, name) {
  try { return !!(await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").bind(name).first()); }
  catch { return false; }
}

// Every e-mail that should be able to sign in, sorted, without duplicates.
export async function desiredEmails(env) {
  const set = new Set();
  if (env.OWNER_EMAIL) set.add(lower(env.OWNER_EMAIL));
  if (await hasTable(env, 'reviewers'))
    for (const r of (await env.DB.prepare('SELECT email FROM reviewers WHERE active = 1').all()).results) set.add(lower(r.email));
  if (await hasTable(env, 'members'))
    for (const m of (await env.DB.prepare('SELECT email FROM members WHERE active = 1').all()).results) set.add(lower(m.email));
  set.delete('');
  return [...set].sort();
}

const isEmailRule = r => r && r.email && typeof r.email.email === 'string' && Object.keys(r).length === 1;

async function cf(env, f, method, path, body) {
  const r = await f(`${API}/accounts/${encodeURIComponent(env.CF_ACCOUNT_ID)}${path}`, {
    method, headers: { authorization: `Bearer ${env.CF_API_TOKEN}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  let j = null; try { j = await r.json(); } catch {}
  if (!r.ok || !j || j.success === false) {
    const msg = (j && Array.isArray(j.errors) && j.errors.map(e => e.message).filter(Boolean).join('; ')) || `HTTP ${r.status}`;
    const e = new Error(msg); e.status = r.status; throw e;
  }
  return j.result;
}

function explain(e, step) {
  if (e.status === 401 || e.status === 403)
    return `Cloudflare refused the API token while ${step} (${e.message}). Check that CF_API_TOKEN has Account > Access: Groups > Edit for this account.`;
  return `Cloudflare could not complete ${step}: ${e.message}`;
}

async function findGroup(env, f) {
  if (env.ACCESS_GROUP_ID) return cf(env, f, 'GET', `/access/groups/${encodeURIComponent(env.ACCESS_GROUP_ID)}`);
  const found = await cf(env, f, 'GET', `/access/groups?name=${encodeURIComponent(GROUP_NAME)}&per_page=50`);
  return (found || []).find(g => g.name === GROUP_NAME) || null;
}

// Which reusable Access policies include the group. null when we cannot tell.
// A token without policy-read permission is not always refused: Cloudflare can answer 200 with an EMPTY list
// (seen on mycoview.com, 14 Dec 2026). The Explorer's own policy always exists, so an empty list means "can't
// see the policies", never "no policy uses the group".
async function policiesUsing(env, f, groupId) {
  try {
    const out = []; let seen = 0;
    for (let page = 1; page <= 10; page++) {
      const ps = await cf(env, f, 'GET', `/access/policies?per_page=50&page=${page}`);
      seen += (ps || []).length;
      for (const p of ps || []) if ((p.include || []).some(r => r && r.group && r.group.id === groupId)) out.push(p.name || p.id);
      if (!ps || ps.length < 50) break;
    }
    return seen ? out : null;
  } catch { return null; }
}

// Compares (write = false) or brings the group in step (write = true). Never throws: the outcome is in the result.
// { configured, ok, group_id, group_name, created, emails, added, removed, policies, error }
export async function syncAccess(env, { write = true, fetchImpl } = {}) {
  const f = fetchImpl || ((...a) => fetch(...a));
  if (!configured(env)) return { configured: false, ok: false,
    error: 'Automatic sign-in sync is not switched on (CF_API_TOKEN and CF_ACCOUNT_ID are not set), so Cloudflare Access was NOT updated.' };
  const emails = await desiredEmails(env);
  const res = { configured: true, ok: false, group_id: null, group_name: env.ACCESS_GROUP_ID ? null : GROUP_NAME, created: false, emails, added: [], removed: [], policies: null };
  let group;
  try { group = await findGroup(env, f); }
  catch (e) { return { ...res, error: explain(e, 'reading the Access group') }; }
  const want = emails.map(email => ({ email: { email } }));
  if (!group) {
    if (!write) return { ...res, ok: false, added: emails, error: `The Access group "${GROUP_NAME}" does not exist yet; Sync now creates it.` };
    try { group = await cf(env, f, 'POST', '/access/groups', { name: GROUP_NAME, include: want }); }
    catch (e) { return { ...res, error: explain(e, 'creating the Access group') }; }
    res.created = true; res.added = emails;
  } else {
    const have = (group.include || []).filter(isEmailRule).map(r => lower(r.email.email));
    res.added = emails.filter(x => !have.includes(x));
    res.removed = have.filter(x => !emails.includes(x));
    if (write && (res.added.length || res.removed.length)) {
      const body = { name: group.name, include: [...(group.include || []).filter(r => !isEmailRule(r)), ...want] };
      if (group.exclude && group.exclude.length) body.exclude = group.exclude;
      if (group.require && group.require.length) body.require = group.require;
      try { group = await cf(env, f, 'PUT', `/access/groups/${encodeURIComponent(group.id)}`, body); }
      catch (e) { return { ...res, group_id: group.id, error: explain(e, 'updating the Access group') }; }
    }
  }
  res.group_id = group.id; res.group_name = group.name || res.group_name;
  res.policies = await policiesUsing(env, f, group.id);
  res.in_sync = write || (!res.added.length && !res.removed.length);
  res.ok = res.in_sync;
  if (res.policies && !res.policies.length) {
    res.ok = false;
    res.error = `The group "${res.group_name}" is up to date, but no reusable Access policy includes it yet, so the people in it may still be unable to sign in. Add it once: Zero Trust > Access controls > Policies > the Explorer's policy > Include > Access groups > "${res.group_name}".`;
  }
  return res;
}
