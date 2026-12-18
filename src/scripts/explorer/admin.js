// Client code of the Explorer admin page (a data-free shell; evidence comes only from the authenticated API).
import { api, apiText, post, esc, $, whoami, releaseStrip, showError } from './common.js';
import { validateManifest, validateEvidence, sha256 } from '../../../explorer/contract/release.js';
import { validateSupplement } from '../../../explorer/contract/supplement.js';
import { validateQuestionSet } from '../../../explorer/contract/questions.js';
import { validateWorkingSet } from '../../../explorer/contract/workingset.js';
import { validateTreeBundle } from '../../../explorer/contract/treereview.js';
import { parseFasta } from '../../../explorer/contract/treeposition.js';
import { sortableTables } from './tablesort.js';
sortableTables();
const say = (id, cls, html) => { $(id).className = 'xp-msg ' + cls; $(id).innerHTML = html; };
const list = xs => '<ul>' + xs.map(x => `<li>${esc(x)}</li>`).join('') + '</ul>';
let files = null;

// ---- Cloudflare Access sign-in list (explorer/server/accesssync.js)
const names = xs => xs.map(esc).join(', ');
function accessNote(a, email) {
  if (!a) return '';
  if (!a.configured) return `<br><strong>Cloudflare Access was NOT updated</strong>: automatic sync is not switched on. Until it is, add ${email ? esc(email) : 'their e-mail'} to the Explorer's Access policy by hand, or they will get no sign-in code.`;
  if (!a.ok) return `<br><strong>Cloudflare Access may not let them in:</strong> ${esc(a.error || 'the sync did not finish')}`;
  const bits = [];
  if (a.added.length) bits.push(`${names(a.added)} can now get a sign-in code`);
  if (a.removed.length) bits.push(`${names(a.removed)} can no longer get a sign-in code`);
  return `<br>Cloudflare Access updated${bits.length ? ': ' + bits.join('; ') : ' (no change was needed)'}.`;
}
const accessCls = a => (!a || a.ok) ? 'ok' : 'bad';
async function accessStatus() {
  try {
    const a = await api('access-sync');
    let h;
    if (!a.configured) h = `<p class="xp-msg bad"><strong>Automatic sync is off.</strong> New people are NOT added to Cloudflare Access; add their e-mail to the Explorer's Access policy by hand until it is switched on.</p>`;
    else {
      const diff = (a.added.length ? `<p>Missing from Cloudflare Access: <strong>${names(a.added)}</strong></p>` : '') + (a.removed.length ? `<p>In Cloudflare Access but no longer active here: <strong>${names(a.removed)}</strong></p>` : '');
      const pol = !a.group_id ? '' : !Array.isArray(a.policies) ? '<p class="muted">Could not check which Access policy uses the group (the token may not read policies).</p>'
        : a.policies.length ? `<p class="muted">Used by Access polic${a.policies.length === 1 ? 'y' : 'ies'}: ${names(a.policies)}.</p>` : '';
      h = `<p class="xp-msg ${a.ok ? 'ok' : 'bad'}">${a.ok ? `<strong>In step.</strong> ${a.emails.length} e-mail${a.emails.length === 1 ? '' : 's'} can get a sign-in code.` : `<strong>Not in step.</strong> ${a.error ? esc(a.error) : 'Press Sync now.'}`}</p>${diff}${pol}`;
    }
    $('accessStatus').innerHTML = h;
  } catch (e) { $('accessStatus').innerHTML = `<p class="xp-msg bad">${esc(e.message)}</p>`; }
}
$('accessCheck').addEventListener('click', accessStatus);
$('accessSync').addEventListener('click', async () => {
  try { $('accessSync').disabled = true; const a = await post('access-sync', {}); say('amsg', accessCls(a), (a.ok ? 'Done.' : 'Not done.') + accessNote(a)); await accessStatus(); await loadAll(); }
  catch (e) { say('amsg', 'bad', esc(e.message)); }
  finally { $('accessSync').disabled = false; }
});
async function status() {
  const s = await api('admin/status');
  // problems first in the status text so they are easy to spot when sorted by status
  $('mig').innerHTML = s.migrations.map(m => { const st = m.applied ? (m.changed_since_applied ? 'CHANGED AFTER BEING APPLIED' : 'applied') : 'not applied';
    return `<tr><td>${esc(m.id)}</td><td data-v="${m.applied && !m.changed_since_applied ? '1' : '0'} ${st}">${m.applied && !m.changed_since_applied ? st : `<strong>${st}</strong>`}</td></tr>`; }).join('')
    || '<tr><td colspan="2" class="muted">No database updates listed.</td></tr>';
  $('rels').textContent = `Releases: ${s.releases.length ? s.releases.map(r => r.id).join(', ') : 'none yet'}`;
  $('migrate').hidden = s.migrations.every(m => m.applied);
  return s;
}
async function loadAll() {
  const s = await status();
  if (!s.migrations.every(m => m.applied)) { $('xp-release').innerHTML = s.releases.length ? '<strong>Database update needed.</strong> Apply the database schema (section 1) to finish setting up the new features.' : '<strong>Set-up needed.</strong> Apply the database schema, then import a release.'; return; }
  const me = await api('me'); whoami(me);
  const { releases } = await api('releases'); if (releases.length) releaseStrip(releases[releases.length - 1]);
  else $('xp-release').innerHTML = '<strong>No release imported yet.</strong> Import the evidence release below.';
  const { reviewers } = await api('reviewers');
  $('revs').innerHTML = reviewers.map(r => `<tr><td>${esc(r.display_name)}<div class="muted small">${esc(r.email)}</div></td><td>${esc(r.role)}</td>
    <td><input type="checkbox" data-id="${r.id}" data-k="formal" ${r.formal_reviews_enabled ? 'checked' : ''} aria-label="Formal reviews for ${esc(r.display_name)}" /></td>
    <td>${r.role === 'owner' ? 'yes' : `<input type="checkbox" data-id="${r.id}" data-k="active" ${r.active ? 'checked' : ''} aria-label="Account active for ${esc(r.display_name)}" />`}</td>
    <td>${r.role === 'owner' ? 'all' : `<input type="text" data-genera="${r.id}" value="${esc((r.genera || []).join(', '))}" placeholder="all genera" aria-label="Genera ${esc(r.display_name)} may answer for" />`}</td></tr>`).join('');
  await loadMembers();
  await accessStatus();
  const { sets } = await api('question-sets?withdrawn=1');
  const sbtn = (k, id, label) => `<button class="secondary" type="button" data-${k}="${esc(id)}" style="margin:0 4px 4px 0;padding:3px 8px">${label}</button>`;
  $('ledgers').innerHTML = sets.length ? sets.map(x => `<tr><td><em>${esc(x.genus)}</em></td><td class="small">${esc(x.id)}</td>
    <td class="small" data-v="${x.withdrawn ? 'z withdrawn' : 'a ' + Object.entries(x.status_counts).map(([k, n]) => `${n} ${k}`).join(', ')}">${x.withdrawn ? `<strong>withdrawn</strong>${x.withdrawn.replaced_by ? ' (replaced by ' + esc(x.withdrawn.replaced_by) + ')' : ''}` : Object.entries(x.status_counts).map(([k, n]) => `${n} ${esc(k)}`).join(', ')}</td>
    <td>${sbtn('ledger', x.id, 'Download the ledger')}${x.withdrawn ? '' : sbtn('withdraw', x.id, 'Withdraw')}</td></tr>`).join('') : '<tr><td colspan="4" class="muted">No question sets yet.</td></tr>';
  const { events } = await api('audit');
  $('audit').innerHTML = events.map(e => `<tr><td class="small">${esc(e.at)}</td><td class="small">${esc(e.actor)}</td><td style="white-space:nowrap">${esc(e.action)}</td><td class="small">${esc(e.object)}</td></tr>`).join('');
}
$('migrate').addEventListener('click', async () => {
  try { const r = await post('admin/migrate', {}); say('migmsg', 'ok', `Applied: ${esc(r.applied.join(', ') || 'nothing new')}`); await loadAll(); }
  catch (e) { say('migmsg', 'bad', esc(e.message)); }
});
$('check').addEventListener('click', async () => {
  $('import').disabled = true; files = null;
  try {
    const read = id => { const f = $(id).files[0]; if (!f) throw new Error('choose all three files'); return f.text(); };
    const [manifest_text, records_text, cases_text] = await Promise.all([read('f-manifest'), read('f-records'), read('f-cases')]);
    const m = JSON.parse(manifest_text); const errs = validateManifest(m);
    if (!errs.length) {
      for (const [n, t] of [['records.json', records_text], ['cases.json', cases_text]]) { const h = await sha256(t); if (h !== m.files_sha256[n]) errs.push(`${n}: SHA-256 ${h.slice(0, 12)}… does not match the manifest`); }
      errs.push(...validateEvidence(m, JSON.parse(records_text), JSON.parse(cases_text)));
    }
    if (errs.length) return say('impmsg', 'bad', '<strong>These files cannot be imported.</strong>' + list(errs));
    files = { manifest_text, records_text, cases_text };
    say('impmsg', 'ok', `<strong>${esc(m.release)}</strong>: ${m.records} records, ${m.cases} cases; contract, counts and SHA-256 hashes check out. Human review status: ${esc(m.human_review.label)}.`);
    $('import').disabled = false;
  } catch (e) { say('impmsg', 'bad', esc(e.message)); }
});
$('import').addEventListener('click', async () => {
  try { $('import').disabled = true; const r = await post('admin/releases', files); say('impmsg', 'ok', `Imported <strong>${esc(r.release)}</strong> (${r.cases} review cases).`); await loadAll(); }
  catch (e) { say('impmsg', 'bad', `<strong>${esc(e.message)}</strong>` + (Array.isArray(e.detail) ? list(e.detail) : '')); }
});
let supp = null;
$('scheck').addEventListener('click', async () => {
  $('simport').disabled = true; supp = null;
  try {
    const f = $('f-supp').files[0]; if (!f) throw new Error('choose the supplement file');
    const text = await f.text(); const s = JSON.parse(text);
    const { releases } = await api('releases'); const rel = releases.find(r => r.id === s.release);
    const errs = rel ? validateSupplement(s, rel.manifest) : [`release "${s.release}" has not been imported yet`];
    if (errs.length) return say('smsg', 'bad', '<strong>This supplement cannot be imported.</strong>' + list(errs));
    supp = text; const n = Object.keys(s.cases).length; const m = s.method || {};
    say('smsg', 'ok', `<strong>${esc(s.supplement)}</strong> for ${esc(s.release)}: ${n} cases; ${m.inat_observations_with_its} iNaturalist observations searched; SHA-256 ${(await sha256(text)).slice(0, 12)}…; matches the release's pinned hashes; no location fields.`);
    $('simport').disabled = false;
  } catch (e) { say('smsg', 'bad', esc(e.message)); }
});
$('simport').addEventListener('click', async () => {
  try { $('simport').disabled = true; const r = await post('admin/supplements', { supplement_text: supp }); say('smsg', 'ok', `Imported <strong>${esc(r.supplement)}</strong> (${r.cases} cases, SHA-256 ${esc(r.sha256.slice(0, 12))}…).`); await loadAll(); }
  catch (e) { say('smsg', 'bad', `<strong>${esc(e.message)}</strong>` + (Array.isArray(e.detail) ? list(e.detail) : '')); }
});
$('r-add').addEventListener('click', async () => {
  try { const email = $('r-email').value.trim(), name = $('r-name').value.trim(), role = $('r-role').value;
    const r = await post('reviewers', { email, display_name: name, role }); say('rmsg', accessCls(r.access), 'Added.' + accessNote(r.access, email)); await loadAll();
    $('inviteText').value = `Hello ${name},\n\nI have added you as a ${role} on the Barcode Reliability Explorer, where genus review reports raise questions about GenBank ITS records: which sequence fixes what a name means, which names ITS cannot tell apart, and which names are misapplied.\n\nOpen ${location.origin}/explorer/decisions/ and sign in with this e-mail address (${email}); you will receive a one-time code. Your answers are saved as test answers until I enable formal answers for you, and you see other reviewers' answers only after giving your own.\n\nA short guide to reviewing (about 10 minutes): ${location.origin}/investigate/explorer/reviewing/\n\nThank you!`;
    $('invite').hidden = false; }
  catch (e) { say('rmsg', 'bad', esc(e.message)); }
});
$('inviteCopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('inviteText').value); say('rmsg', 'ok', 'Invitation copied.'); } catch { $('inviteText').select(); } });
$('revs').addEventListener('change', async ev => {
  const t = ev.target;
  if (t.dataset.genera) {
    const genera = t.value.split(',').map(x => x.trim()).filter(Boolean);
    try { await post(`reviewers/${t.dataset.genera}/genera`, { genera }); say('rmsg', 'ok', genera.length ? `May answer for ${esc(genera.join(', '))}.` : 'May answer for every genus.'); await loadAll(); }
    catch (e) { say('rmsg', 'bad', esc(e.message)); }
    return;
  }
  if (!t.dataset.id) return;
  try { const r = await post(`reviewers/${t.dataset.id}/${t.dataset.k}`, { enabled: t.checked }); if (r.access) say('rmsg', accessCls(r.access), (t.checked ? 'Account active.' : 'Account deactivated.') + accessNote(r.access)); await loadAll(); } catch (e) { say('rmsg', 'bad', esc(e.message)); t.checked = !t.checked; }
});
let qtext = null;
$('qcheck').addEventListener('click', async () => {
  $('qimport').disabled = true; qtext = null;
  try {
    const f = $('f-qs').files[0]; if (!f) throw new Error('choose the questions.json file');
    const text = await f.text(); const s = JSON.parse(text); const errs = validateQuestionSet(s);
    if (errs.length) return say('qmsg', 'bad', '<strong>This question set cannot be imported.</strong>' + list(errs.slice(0, 30)));
    qtext = text; const by = {}; for (const q of s.questions) by[q.type] = (by[q.type] || 0) + 1;
    say('qmsg', 'ok', `<strong>${esc(s.set)}</strong>: ${esc(s.genus)}, GenBank snapshot ${esc(s.snapshot)}, ${s.questions.length} questions (${Object.entries(by).map(([k, n]) => `${n} ${esc(k)}`).join(', ')}); SHA-256 ${(await sha256(text)).slice(0, 12)}…`);
    $('qimport').disabled = false;
  } catch (e) { say('qmsg', 'bad', esc(e.message)); }
});
$('qimport').addEventListener('click', async () => {
  try { $('qimport').disabled = true; const r = await post('admin/question-sets', { questions_text: qtext });
    say('qmsg', 'ok', `Imported <strong>${esc(r.set)}</strong> (${r.questions} questions).${r.replaced.length ? ` It replaces ${esc(r.replaced.join(', '))}, which nobody had answered; that set is withdrawn.` : ''}${r.kept_as_older_versions.length ? ` ${esc(r.kept_as_older_versions.join(', '))} already had answers and stays as an older version.` : ''} <a href="/explorer/decisions/?set=${encodeURIComponent(r.set)}">Open it</a>.`); await loadAll(); }
  catch (e) { say('qmsg', 'bad', `<strong>${esc(e.message)}</strong>` + (Array.isArray(e.detail) ? list(e.detail) : '')); }
});
$('ledgers').addEventListener('click', async ev => {
  const w = ev.target.dataset && ev.target.dataset.withdraw;
  if (w) { try { await post(`admin/question-sets/${encodeURIComponent(w)}/withdraw`, { reason: 'withdrawn by the owner from the set-up page' }); say('qmsg', 'ok', `${esc(w)} is withdrawn: reviewers no longer see it.`); await loadAll(); }
    catch (e) { say('qmsg', 'bad', esc(e.message)); } return; }
  const id = ev.target.dataset && ev.target.dataset.ledger; if (!id) return;
  try { const l = await api(`question-sets/${encodeURIComponent(id)}/ledger`);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(l, null, 1)], { type: 'application/json' })); a.download = `${id}-ledger.json`; a.click(); URL.revokeObjectURL(a.href); }
  catch (e) { say('qmsg', 'bad', esc(e.message)); }
});
// ---- reviewer trees (mv-tree-review/1): checked here, then uploaded as raw bytes (the server never parses them).
let tbytes = null, tmeta = null;
async function loadTrees() {
  try { const { trees } = await api('trees?withdrawn=1');
    // Newest revision of each series first, with its permanent link; older revisions under it.
    const btn = (k, id, label) => `<button type="button" class="secondary" data-${k}="${esc(id)}" style="margin:0;padding:3px 8px">${label}</button>`;
    const row = t => `<a href="/explorer/tree/?id=${encodeURIComponent(t.id)}">${esc(t.id)}</a> · ${esc(t.uploaded_at.slice(0, 10))}${t.header && t.header.uploaded_via === 'publisher' ? ' · published by GitHub' : ''} · ${t.needs_review} need review · ${t.tips_answered} answered on it${t.withdrawn ? ` · <strong>withdrawn</strong> (${esc(t.withdrawn.reason)})` : ` · ${btn('tledger', t.id, 'answers (JSON)')}${t.header && t.header.alignment && t.header.alignment.embedded ? ' · alignment inside' : ' ' + btn('taln', t.id, 'add alignment')} ${btn('twithdraw', t.id, 'withdraw')}`}`;
    // One row per tree (its newest revision); every revision, with its buttons, under "revisions" in the first cell.
    const series = [...new Set(trees.map(t => t.series))];
    $('treeList').innerHTML = trees.length ? series.map(sn => {
      const revs = trees.filter(t => t.series === sn).sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at));
      const top = revs.find(t => t.newest) || revs[0];
      return `<tr><td data-v="${esc(top.title)}" style="white-space:normal;min-width:260px"><a href="/explorer/tree/?id=${encodeURIComponent(sn)}"><strong>${esc(top.title)}</strong></a>${top.withdrawn ? ' · <strong>withdrawn</strong>' : ''}
        <div class="muted">link <code>/explorer/tree/?id=${esc(sn)}</code></div>
        <details><summary>${revs.length} revision${revs.length > 1 ? 's' : ''} and buttons</summary><ul>${revs.map(t => `<li>${t.newest ? '<strong>newest</strong> · ' : ''}${row(t)}</li>`).join('')}</ul></details></td>
        <td>${revs.length}</td><td data-v="${esc(revs[0].uploaded_at)}">${esc(revs[0].uploaded_at.slice(0, 10))}</td><td>${top.needs_review}</td><td>${revs[0].series_tips_answered}</td></tr>`;
    }).join('') : '<tr><td colspan="5" class="muted">No reviewer trees yet.</td></tr>';
  } catch (e) { $('treeList').innerHTML = `<tr><td colspan="5" class="muted">${esc(e.status === 503 ? 'Apply the database schema to use reviewer trees.' : e.message)}</td></tr>`; }
}
$('tcheck').addEventListener('click', async () => {
  $('tupload').disabled = true; tbytes = null;
  try {
    const f = $('f-tree').files[0]; if (!f) throw new Error('choose the tree file');
    const text = await f.text(); const b = JSON.parse(text); const errs = validateTreeBundle(b);
    if (errs.length) return say('tmsg', 'bad', '<strong>This tree file cannot be uploaded.</strong>' + list(errs.slice(0, 30)));
    tbytes = new TextEncoder().encode(text);
    tmeta = { contract: b.contract, id: b.id, genus: b.genus, title: b.title, sha256: await sha256(text), tree_sha256: b.tree_sha256, tips: b.tips.length,
      needs_review: Object.keys(b.review).length, built: b.built, exporter: b.exporter, source: b.source, counts: b.counts,
      series: b.series || undefined, content_sha256: b.content_sha256 || undefined, tip_records: b.tip_records ? true : undefined,
      alignment: b.alignment && b.alignment.data_gz_base64 ? { embedded: true, sha256: b.alignment.sha256, sequences: b.alignment.sequences, columns: b.alignment.columns } : undefined };
    say('tmsg', 'ok', `<strong>${esc(b.id)}</strong>: ${esc(b.title)}; ${b.tips.length} tips, ${tmeta.needs_review} need review; ${(tbytes.byteLength / 1048576).toFixed(1)} MB; SHA-256 ${tmeta.sha256.slice(0, 12)}…`);
    $('tupload').disabled = false;
  } catch (e) { say('tmsg', 'bad', esc(e.message)); }
});
$('tupload').addEventListener('click', async () => {
  try {
    $('tupload').disabled = true;
    const r = await fetch('/api/explorer/trees', { method: 'PUT', credentials: 'same-origin', body: tbytes,
      headers: { 'content-type': 'application/octet-stream', 'X-Tree-Meta': btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(tmeta)))) } });
    const b = await r.json(); if (!r.ok) throw Object.assign(new Error(b.error), { detail: b.detail });
    const sl = b.series || b.id;
    say('tmsg', 'ok', `Uploaded <strong>${esc(b.id)}</strong>. Send reviewers this link (it always opens the newest revision): <code>${esc(location.origin)}/explorer/tree/?id=${encodeURIComponent(sl)}</code> <a href="/explorer/tree/?id=${encodeURIComponent(sl)}">Open it</a>.`);
    await loadTrees();
  } catch (e) { say('tmsg', 'bad', `<strong>${esc(e.message)}</strong>` + (Array.isArray(e.detail) ? list(e.detail) : '')); }
});
$('treeList').addEventListener('click', async ev => {
  const w = ev.target.dataset && ev.target.dataset.twithdraw, l = ev.target.dataset && ev.target.dataset.tledger, al = ev.target.dataset && ev.target.dataset.taln;
  try {
    if (al) { alnFor = al; $('f-aln').value = ''; $('f-aln').click(); return; }
    if (w) { const reason = prompt(`Why withdraw ${w}? Reviewers will no longer see it.`); if (!reason) return; await post(`trees/${encodeURIComponent(w)}/withdraw`, { reason }); await loadTrees(); }
    if (l) { const j = await api(`trees/${encodeURIComponent(l)}/ledger`);
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(j, null, 1)], { type: 'application/json' })); a.download = `${l}-answers.json`; a.click(); URL.revokeObjectURL(a.href); }
  } catch (e) { say('tmsg', 'bad', esc(e.message)); }
});
// A tree's alignment file: checked against the tree (the fingerprint the tree file declares, or, for a tree file made
// before alignments travelled with it, that every tip has an aligned sequence), then uploaded once.
let alnFor = null;
const hex = async buf => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map(b => b.toString(16).padStart(2, '0')).join('');
$('f-aln').addEventListener('change', async () => {
  const f = $('f-aln').files[0]; if (!f || !alnFor) return;
  try {
    say('tmsg', 'info', `Checking ${esc(f.name)} against ${esc(alnFor)}…`);
    const buf = await f.arrayBuffer(), bytes = new Uint8Array(buf), digest = await hex(buf);
    const b = JSON.parse(await apiText(`trees/${encodeURIComponent(alnFor)}/file`));
    if (b.alignment && b.alignment.sha256 && b.alignment.sha256 !== digest)
      throw new Error(`this is not the alignment made with this tree: the tree file names ${b.alignment.file} (SHA-256 ${b.alignment.sha256.slice(0, 12)}…), this file is ${digest.slice(0, 12)}…`);
    const text = bytes[0] === 0x1f && bytes[1] === 0x8b
      ? await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text() : new TextDecoder().decode(bytes);
    const rows = parseFasta(text), lens = new Set([...rows.values()].map(x => x.length));
    if (lens.size !== 1) throw new Error('the sequences have different lengths, so this is not an alignment');
    const missing = b.tips.map(t => t[0]).filter(id => !rows.has(id));
    if (missing.length) throw new Error(`${missing.length} tips of the tree have no sequence in this file, e.g. ${missing.slice(0, 3).join(', ')}`);
    const meta = { sha256: digest, sequences: rows.size, columns: [...lens][0], filename: f.name };
    const r = await fetch(`/api/explorer/trees/${encodeURIComponent(alnFor)}/alignment`, { method: 'PUT', credentials: 'same-origin', body: bytes,
      headers: { 'content-type': 'application/octet-stream', 'X-Alignment-Meta': btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(meta)))) } });
    const j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error), { detail: j.detail });
    say('tmsg', 'ok', `Added the alignment to <strong>${esc(alnFor)}</strong>: ${rows.size} sequences, ${meta.columns} columns${b.alignment ? ', the file the tree names' : ' (this tree file predates alignments, so it was checked tip by tip)'}.`);
  } catch (e) { say('tmsg', 'bad', `<strong>${esc(e.message)}</strong>` + (Array.isArray(e.detail) ? list(e.detail) : '')); }
});
loadTrees();

$('selftest').addEventListener('click', async () => {
  const out = []; const ok = (name, pass, note = '') => out.push(`<li>${pass ? '✓' : '✗'} ${esc(name)}${note ? ` <span class="muted small">${esc(note)}</span>` : ''}</li>`);
  try {
    const anon = await fetch('/api/explorer/releases', { credentials: 'omit', redirect: 'manual' });
    ok('An unauthenticated request to the API is refused by Cloudflare Access or the API', anon.status !== 200, `status ${anon.status || anon.type}`);
    const anonPage = await fetch('/explorer/', { credentials: 'omit', redirect: 'manual' });
    ok('An unauthenticated request to an Explorer page is refused by Cloudflare Access', anonPage.status !== 200, `status ${anonPage.status || anonPage.type}`);
    const forged = await fetch('/api/explorer/me', { credentials: 'omit', headers: { 'Cf-Access-Jwt-Assertion': 'eyJhbGciOiJSUzI1NiJ9.e30.x' }, redirect: 'manual' });
    ok('A forged identity header is refused', forged.status !== 200, `status ${forged.status || forged.type}`);
    const me = await api('me'); ok('Your sign-in is verified server-side and you are the owner', me.role === 'owner');
    const s = await api('admin/status'); ok('All database migrations applied and unchanged', s.migrations.every(m => m.applied && !m.changed_since_applied));
    const { releases } = await api('releases'); ok('At least one evidence release is imported', releases.length > 0);
    for (const r of releases) for (const n of ['records.json', 'cases.json']) {
      const t = await apiText(`releases/${encodeURIComponent(r.id)}/${n}`); const h = await sha256(t);
      ok(`${r.id}/${n} matches its pinned SHA-256`, h === r.manifest.files_sha256[n], h.slice(0, 12) + '…');
    }
    for (const r of releases) ok(`${r.id} declares no human validation`, r.manifest.human_review.status === 'none' || r.manifest.human_review.status === 'partial', r.manifest.human_review.label);
    const xo = await fetch('/api/explorer/reviews', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' });
    ok('A non-JSON (cross-site style) write is refused', xo.status === 415 || xo.status === 403, `status ${xo.status}`);
    const st = await fetch('/data/laetiporus-v1/records.json', { credentials: 'omit', redirect: 'manual' });
    ok('Evidence is not published as a static file', st.type === 'opaqueredirect' || st.status === 404 || !(st.headers.get('content-type') || '').includes('json'), `status ${st.status || st.type}`);
    say('stmsg', out.some(x => x.includes('✗')) ? 'bad' : 'ok', '<ul>' + out.join('') + '</ul>');
  } catch (e) { say('stmsg', 'bad', '<ul>' + out.join('') + `</ul>Stopped: ${esc(e.message)}`); }
});
loadAll().catch(showError);

let wsText = null;
$('wcheck').addEventListener('click', async () => {
  $('wimport').disabled = true; wsText = null;
  try {
    const f = $('f-ws').files[0]; if (!f) throw new Error('choose the workingset.json file');
    const t = await f.text(); const w = JSON.parse(t); const errs = validateWorkingSet(w);
    if (errs.length) return say('wmsg', 'bad', '<strong>This file cannot be imported.</strong>' + list(errs));
    const roles = {}; for (const r of w.records) roles[r.role] = (roles[r.role] || 0) + 1;
    wsText = t;
    say('wmsg', 'ok', `<strong>${esc(w.genus)} · ${esc(w.snapshot)}</strong>: ${w.records.length} records (${Object.entries(roles).map(([k, n]) => `${n} ${esc(k.replace('_', ' '))}`).join(', ')}). The file checks out.`);
    $('wimport').disabled = false;
  } catch (e) { say('wmsg', 'bad', esc(e.message)); }
});
$('wimport').addEventListener('click', async () => {
  try {
    $('wimport').disabled = true; const r = await post('admin/working-sets', { workingset_text: wsText });
    const d = r.decisions_applied;
    say('wmsg', 'ok', `Imported <strong>${esc(r.genus)} · ${esc(r.snapshot)}</strong> (${r.records} records).` + (d ? ` Decided questions applied: ${d.made} change${d.made === 1 ? '' : 's'} made.` : '') +
      ` <a href="/explorer/working-set/?genus=${encodeURIComponent(r.genus)}">Open the working set</a>`);
    await loadAll();
  } catch (e) { say('wmsg', 'bad', `<strong>${esc(e.message)}</strong>` + (Array.isArray(e.detail) ? list(e.detail) : '')); }
});

// ---- comparator members (members.js): tool access only, never Explorer evidence.
async function loadMembers() {
  try {
    const { members } = await api('members');
    $('mems').innerHTML = members.length ? members.map(m => `<tr><td>${esc(m.display_name)}<div class="muted small">${esc(m.email)}</div></td><td>${esc(m.kind)}</td>
      <td><input type="checkbox" data-mid="${m.id}" ${m.active ? 'checked' : ''} aria-label="Comparator access for ${esc(m.display_name)}" /></td></tr>`).join('')
      : '<tr><td colspan="3" class="muted">No members yet.</td></tr>';
  } catch (e) { $('mems').innerHTML = `<tr><td colspan="3" class="muted">${esc(e.message)}</td></tr>`; }
}
$('m-add').addEventListener('click', async () => {
  try { const email = $('m-email').value.trim(), name = $('m-name').value.trim(), kind = $('m-kind').value;
    const r = await post('members', { email, display_name: name, kind }); say('mmsg', accessCls(r.access), 'Added.' + accessNote(r.access, email)); await loadMembers(); await accessStatus();
    $('minviteText').value = `Hello ${name},\n\nI have given you access to the ITS Bin Comparator on MycoView. It compares groups of fungal ITS sequences and shows their within- and between-group differences.\n\nOpen ${location.origin}/explorer/comparator/ and sign in with this e-mail address (${email}); you will receive a one-time code, so there is no password.\n\nHow it works: ${location.origin}/investigate/its-bin-comparator/methods/\n\nThank you!`;
    $('minvite').hidden = false; }
  catch (e) { say('mmsg', 'bad', esc(e.message)); }
});
$('minviteCopy').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('minviteText').value); say('mmsg', 'ok', 'Invitation copied.'); } catch { $('minviteText').select(); } });
$('mems').addEventListener('change', async ev => {
  const t = ev.target; if (!t.dataset.mid) return;
  try { const r = await post(`members/${t.dataset.mid}/active`, { enabled: t.checked }); say('mmsg', accessCls(r.access), (t.checked ? 'Access restored.' : 'Access removed.') + accessNote(r.access)); await loadMembers(); await accessStatus(); }
  catch (e) { say('mmsg', 'bad', esc(e.message)); t.checked = !t.checked; }
});
