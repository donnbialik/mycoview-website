// The ITS Bin Comparator is restricted: Cloudflare Access signs people in at the edge (the Explorer's Access
// application covers /explorer), and this middleware decides who may load the page and its files (owner, active
// reviewers and observers, active members). See explorer/server/members.js.
import { comparatorAccess, deniedPage } from '../../../explorer/server/members.js';

export async function onRequest(context) {
  let a;
  try { a = await comparatorAccess(context.request, context.env); }
  catch { a = { ok: false, status: 503, reason: 'not-configured' }; }
  if (!a.ok) {
    return new Response(deniedPage(a), { status: a.status, headers: {
      'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow',
      'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' } });
  }
  const res = await context.next();
  const out = new Response(res.body, res);
  out.headers.set('cache-control', 'private, no-store');
  out.headers.set('x-robots-tag', 'noindex, nofollow');
  return out;
}
