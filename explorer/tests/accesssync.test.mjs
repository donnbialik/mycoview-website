// Cloudflare Access group sync (explorer/server/accesssync.js) against a fake Cloudflare API. Run: npm run explorer:test
import test from 'node:test';
import assert from 'node:assert/strict';
import { D1 } from './d1shim.mjs';
import { syncAccess, desiredEmails, GROUP_NAME } from '../server/accesssync.js';

const OWNER = 'owner@example.org';
async function makeDb() {
  const db = new D1();
  db.db.exec(`CREATE TABLE reviewers (id INTEGER PRIMARY KEY, email TEXT UNIQUE, role TEXT, active INTEGER DEFAULT 1);
    CREATE TABLE members (id INTEGER PRIMARY KEY, email TEXT UNIQUE, active INTEGER DEFAULT 1);
    INSERT INTO reviewers (email, role, active) VALUES ('owner@example.org','owner',1), ('scott@example.org','reviewer',1), ('old@example.org','reviewer',0), ('obs@example.org','observer',1);
    INSERT INTO members (email, active) VALUES ('mem@example.org',1), ('gone@example.org',0), ('SCOTT@example.org',1);`);
  return db;
}

// A fake of the four Cloudflare endpoints the module uses. `groups` and `policies` are its state.
function fakeCloudflare({ groups = [], policies = [], deny = {} } = {}) {
  const calls = [];
  let nextId = 1;
  const ok = result => new Response(JSON.stringify({ success: true, errors: [], result }), { status: 200 });
  const no = (status, message) => new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message }], result: null }), { status });
  const f = async (url, init = {}) => {
    const u = new URL(url); const method = init.method || 'GET'; const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: u.pathname, search: u.search, body, auth: init.headers.authorization });
    const p = u.pathname.replace('/client/v4/accounts/acct123', '');
    if (deny[method + ' ' + p.split('/').slice(0, 3).join('/')]) return no(403, 'Authentication error');
    if (method === 'GET' && p === '/access/groups') return ok(groups.filter(g => g.name === u.searchParams.get('name')));
    if (method === 'POST' && p === '/access/groups') { const g = { id: `g${nextId++}`, ...body }; groups.push(g); return ok(g); }
    const m = /^\/access\/groups\/([^/]+)$/.exec(p);
    if (m && method === 'GET') { const g = groups.find(x => x.id === m[1]); return g ? ok(g) : no(404, 'group not found'); }
    if (m && method === 'PUT') { const i = groups.findIndex(x => x.id === m[1]); groups[i] = { id: m[1], ...body }; return ok(groups[i]); }
    if (method === 'GET' && p === '/access/policies') return ok(policies);
    return no(404, 'no route');
  };
  return { f, calls, groups };
}
const env = db => ({ DB: db, OWNER_EMAIL: OWNER, CF_API_TOKEN: 'tok', CF_ACCOUNT_ID: 'acct123' });
const emailsOf = g => g.include.filter(r => r.email).map(r => r.email.email).sort();

test('the wanted list is the owner + active reviewers/observers + active members, lower-case, no repeats', async () => {
  assert.deepEqual(await desiredEmails(env(await makeDb())), ['mem@example.org', 'obs@example.org', 'owner@example.org', 'scott@example.org']);
});

test('not configured: no call is made and the answer says Access was not updated', async () => {
  const cf = fakeCloudflare();
  const r = await syncAccess({ DB: await makeDb(), OWNER_EMAIL: OWNER }, { fetchImpl: cf.f });
  assert.equal(r.configured, false); assert.equal(r.ok, false); assert.match(r.error, /NOT updated/);
  assert.equal(cf.calls.length, 0);
});

test('first sync creates the group; an empty policy list is treated as unknown', async () => {
  const cf = fakeCloudflare();
  const r = await syncAccess(env(await makeDb()), { fetchImpl: cf.f });
  assert.equal(r.created, true);
  assert.equal(cf.groups[0].name, GROUP_NAME);
  assert.deepEqual(emailsOf(cf.groups[0]), ['mem@example.org', 'obs@example.org', 'owner@example.org', 'scott@example.org']);
  assert.equal(cf.calls[0].auth, 'Bearer tok');
  assert.equal(r.policies, null, 'an empty policy list means the token cannot see policies, not that none uses the group');
  assert.equal(r.ok, true);
});

test('an existing group is rewritten to the wanted e-mails; other rule kinds and exclude rules are kept', async () => {
  const groups = [{ id: 'gA', name: GROUP_NAME, include: [{ email: { email: 'old@example.org' } }, { email: { email: 'owner@example.org' } }, { email_domain: { domain: 'lab.example' } }],
    exclude: [{ email: { email: 'banned@example.org' } }] }];
  const policies = [{ id: 'p1', name: 'Explorer owner only', include: [{ email: { email: OWNER } }, { group: { id: 'gA' } }] }];
  const cf = fakeCloudflare({ groups, policies });
  const r = await syncAccess(env(await makeDb()), { fetchImpl: cf.f });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.added, ['mem@example.org', 'obs@example.org', 'scott@example.org']);
  assert.deepEqual(r.removed, ['old@example.org']);
  assert.deepEqual(r.policies, ['Explorer owner only']);
  const put = cf.calls.find(c => c.method === 'PUT');
  assert.equal(put.path, '/client/v4/accounts/acct123/access/groups/gA');
  assert.deepEqual(put.body.include[0], { email_domain: { domain: 'lab.example' } });
  assert.deepEqual(put.body.exclude, [{ email: { email: 'banned@example.org' } }]);
  assert.deepEqual(emailsOf(cf.groups[0]), ['mem@example.org', 'obs@example.org', 'owner@example.org', 'scott@example.org']);
  // A second sync finds nothing to change and writes nothing.
  const before = cf.calls.length;
  const r2 = await syncAccess(env(await makeDb()), { fetchImpl: cf.f });
  assert.equal(r2.ok, true); assert.deepEqual([r2.added, r2.removed], [[], []]);
  assert.equal(cf.calls.slice(before).filter(c => c.method !== 'GET').length, 0);
});

test('check-only mode reports differences without writing', async () => {
  const cf = fakeCloudflare({ groups: [{ id: 'gA', name: GROUP_NAME, include: [{ email: { email: OWNER } }] }], policies: [{ name: 'P', include: [{ group: { id: 'gA' } }] }] });
  const r = await syncAccess(env(await makeDb()), { write: false, fetchImpl: cf.f });
  assert.equal(r.ok, false); assert.equal(r.in_sync, false);
  assert.deepEqual(r.added, ['mem@example.org', 'obs@example.org', 'scott@example.org']);
  assert.equal(cf.calls.filter(c => c.method !== 'GET').length, 0);
});

test('a refused token is explained, and a policy-read refusal only skips the policy check', async () => {
  const cf = fakeCloudflare({ deny: { 'GET /access/groups': true } });
  const r = await syncAccess(env(await makeDb()), { fetchImpl: cf.f });
  assert.equal(r.ok, false); assert.match(r.error, /refused the API token.*Access: Groups > Edit/);
  const cf2 = fakeCloudflare({ groups: [{ id: 'gA', name: GROUP_NAME, include: [] }], deny: { 'GET /access/policies': true } });
  const r2 = await syncAccess(env(await makeDb()), { fetchImpl: cf2.f });
  assert.equal(r2.ok, true); assert.equal(r2.policies, null);
});

test('ACCESS_GROUP_ID picks the group by id instead of by name', async () => {
  const cf = fakeCloudflare({ groups: [{ id: 'gZ', name: 'Some other name', include: [] }], policies: [{ name: 'P', include: [{ group: { id: 'gZ' } }] }] });
  const r = await syncAccess({ ...env(await makeDb()), ACCESS_GROUP_ID: 'gZ' }, { fetchImpl: cf.f });
  assert.equal(r.ok, true); assert.equal(r.group_name, 'Some other name');
  assert.deepEqual(emailsOf(cf.groups[0]).length, 4);
});

test('check-only before the group exists: says so, with the same fields as every other answer', async () => {
  const cf = fakeCloudflare();
  const r = await syncAccess(env(await makeDb()), { write: false, fetchImpl: cf.f });
  assert.equal(r.ok, false); assert.match(r.error, /does not exist yet; Sync now creates it/);
  assert.equal(r.group_id, null); assert.equal(r.policies, null, 'policies is always present (null = unknown)');
  assert.deepEqual(r.removed, []); assert.equal(r.added.length, 4);
});

test('policies are visible but none includes the group: a real warning', async () => {
  const cf = fakeCloudflare({ groups: [{ id: 'gA', name: GROUP_NAME, include: [] }], policies: [{ name: 'Explorer owner only', include: [{ email: { email: OWNER } }] }] });
  const r = await syncAccess(env(await makeDb()), { fetchImpl: cf.f });
  assert.deepEqual(r.policies, []); assert.equal(r.ok, false); assert.match(r.error, /no reusable Access policy includes it/);
});
