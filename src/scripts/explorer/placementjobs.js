// Client code of the placement page (a data-free shell; jobs and results come only from the authenticated API).
import { api, post, esc, $, whoami, showError } from './common.js';
import { sortableTables } from './tablesort.js';
import { VERDICTS, parseQueries, parseSources, needsLookup, resolveSources, inatComment } from '../../../explorer/contract/placement.js';

const STATUS = { waiting: ['', 'Waiting for the analysis computer'], claimed: ['test', 'Collected by the analysis computer'], running: ['test', 'Running'],
  done: ['agree', 'Done'], failed: ['conflict', 'Failed'], cancelled: ['na', 'Cancelled'] };
const pillFor = s => `<span class="pill ${STATUS[s]?.[0] ?? ''}" title="${esc(STATUS[s]?.[1] ?? s)}">${esc(s)}</span>`;
const PROV = { type_material: 'type specimen', published: 'published study', expert_vouchered: 'expert, with voucher', expert_unvouchered: 'expert, no voucher',
  sequence_derived: 'name came from the sequence itself', unknown: 'unknown' };
const when = t => new Date(t).toLocaleString();
let me = null, timer = null, detailTimer = null, editing = false;
const INAT_OBS = 'https://www.inaturalist.org/observations/';
const obsLinks = ids => (ids || []).map(n => `<a href="${INAT_OBS}${encodeURIComponent(n)}" rel="noopener">iNat ${esc(n)}</a>`).join(', ');
// iNaturalist observation numbers in a job's sequence labels (iNat_401480266_Hydropus_praedecurrens), to suggest them
const inatInLabels = job => [...new Set((job.queries || []).map(q => (/^iNat_(\d+)/i.exec(q.label) || [])[1]).filter(Boolean))];

async function loadJobs() {
  const all = $('all').checked;
  const { jobs } = await api('placement/jobs' + (all ? '?all=1' : ''));
  $('jobs').innerHTML = jobs.map(j => `<tr><td data-v="${j.id}"><a href="#job-${j.id}">#${j.id}</a> ${esc(j.title || '')}
    ${j.observations?.length ? `<div class="small">${obsLinks(j.observations)}</div>` : ''}
    <div class="small"><a href="#job-${j.id}" data-edit="${j.id}">${j.title || j.observations?.length ? 'Edit title or observation' : 'Add a title or observation'}</a></div>
    ${all ? `<div class="muted small">${esc(j.submitted_by)}</div>` : ''}</td>
    <td>${j.genus === 'Auto' ? 'Automatic' : `<em>${esc(j.genus)}</em>`}</td><td>${j.queries}</td><td data-v="${esc(j.submitted_at)}">${esc(when(j.submitted_at))}</td><td>${pillFor(j.status)}</td></tr>`).join('')
    || '<tr><td colspan="5" class="muted">No jobs yet.</td></tr>';
  // keep the list fresh while anything is still waiting or running
  clearTimeout(timer);
  if (jobs.some(j => ['waiting', 'claimed', 'running'].includes(j.status))) timer = setTimeout(() => loadJobs().catch(showError), 30000);
}

function resultHtml(r) {
  const credits = r.methods.map(m => `<li>${esc(m.name)} ${esc(m.version)}: ${esc(m.citation)}</li>`).join('');
  const q = r.queries.map((x, i) => `<div class="xp-card" id="res-q-${i}">
      <h3>${esc(x.label)}: ${esc(VERDICTS[x.verdict] || x.verdict)}</h3>
      ${'tree' in x ? `<p class="small muted">${x.tree ? `Placed on the <em>${esc(x.tree)}</em> tree` : 'No curated tree used'}${x.wanted_genus ? ` · <em>${esc(x.wanted_genus)}</em> has no tree yet` : ''}</p>` : ''}
      <p>${esc(x.verdict_reason)}</p>
      ${x.tree_excerpt?.text ? `<p class="small"><strong>Where it sits on the tree</strong></p>
      <pre class="small" style="overflow-x:auto;line-height:1.2">${esc(x.tree_excerpt.text)}</pre>
      <p class="small muted">${esc(x.tree_excerpt.caption)}</p>` : ''}
      <p><button type="button" class="xp-copy-inat" data-q="${r.queries.indexOf(x)}">Copy for iNaturalist</button> <span class="small muted" data-copied></span></p>
      <p class="small"><strong>Evidence</strong></p>
      <ul class="small">${x.evidence.map(e => `<li><strong>${esc(e.method)}</strong>: ${esc(e.result)}${e.explanation_url ? ` <a href="${esc(e.explanation_url)}">what this means</a>` : ''}</li>`).join('')}</ul>
      ${x.nearest.length ? `<p class="small"><strong>Nearest reference names</strong> (only names backed by independent evidence count as support)</p>
      <table class="small"><thead><tr><th>Name</th><th>Record</th><th>Identity</th><th>Where the name comes from</th><th>Counts as support</th></tr></thead><tbody>
      ${x.nearest.map(n => `<tr><td><em>${esc(n.name)}</em>${n.role && n.role !== 'ingroup' ? ` <span class="muted">(${esc(n.role.replace(/_/g, ' '))})</span>` : ''}</td>
        <td>${n.source_url && /^https:\/\//.test(n.source_url) ? `<a href="${esc(n.source_url)}">${esc(n.accession)}</a>` : esc(n.accession)}</td>
        <td>${typeof n.identity === 'number' ? (100 * n.identity).toFixed(2) + '%' : ''}</td>
        <td>${esc(PROV[n.provenance] || n.provenance)}</td><td>${n.counts_as_support ? 'yes' : 'no'}</td></tr>`).join('')}</tbody></table>` : ''}
      ${Array.isArray(x.walkthrough) && x.walkthrough.length ? `<details class="small"><summary><strong>Walk through it step by step</strong></summary><ol>
        ${x.walkthrough.map(w => `<li><details><summary>${esc(w.question)}</summary><p>${esc(w.answer)}</p></details></li>`).join('')}</ol></details>` : ''}
    </div>`).join('');
  const notes = Array.isArray(r.notes) && r.notes.length ? `<p class="small"><strong>Notes:</strong></p><ul class="small">${r.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
  const papers = Array.isArray(r.paper_files) && r.paper_files.length ? `<p class="small"><strong>Paper files:</strong> ${r.paper_files.map(f => `${esc(f.filename)} (${esc(f.note || '')})`).join('; ')}</p>` : '';
  // Several sequences: a sortable overview in a scroll box, then the full cards in their own scroll box.
  const many = r.queries.length > 1;
  const top = x => (x.nearest || []).filter(n => typeof n.identity === 'number').sort((m, n) => n.identity - m.identity)[0];
  const overview = many ? `<p class="small"><strong>${r.queries.length} sequences</strong> · click a heading to sort, a sequence to jump to its full result</p>
    <div class="xp-box short"><table data-sort="placement-result" data-sort-default="0:asc" data-filter="Filter by sequence, verdict, tree or name"><thead><tr><th>Sequence</th><th>Verdict</th><th>Tree</th><th>Closest reference name</th><th data-first-dir="desc">Identity</th></tr></thead><tbody>
    ${r.queries.map((x, i) => { const n = top(x); return `<tr><td data-v="${esc(x.label)}"><a href="#" data-goto="res-q-${i}">${esc(x.label)}</a></td><td>${esc(VERDICTS[x.verdict] || x.verdict)}</td>
      <td>${x.tree ? `<em>${esc(x.tree)}</em>` : ''}</td><td>${n ? `<em>${esc(n.name)}</em>` : ''}</td><td data-v="${n ? (100 * n.identity).toFixed(2) : ''}">${n ? (100 * n.identity).toFixed(2) + '%' : ''}</td></tr>`; }).join('')}</tbody></table></div>
    <p class="small"><strong>Full results</strong></p>` : '';
  return `<p class="small">Engine ${esc(r.engine.name)} ${esc(r.engine.version)} · reference set ${esc(r.reference_set.genus)} ${esc(r.reference_set.version)} · result fingerprint <code>${esc(r.sha256.slice(0, 16))}</code></p>
    ${notes}${overview}${many ? `<div class="xp-box tall"><div class="xp-box-pad">${q}</div></div>` : q}${papers}<details class="small"><summary><strong>Methods and programs used</strong></summary><ul>${credits}</ul></details>`;
}

async function showJob(id) {
  const box = $('detail');
  if (!id) { box.hidden = true; return; }
  const j = await api('placement/jobs/' + id);
  const canCancel = ['waiting', 'claimed', 'running'].includes(j.status);
  const history = (j.label_history || []).filter(l => l.at !== j.submitted_at);
  box.innerHTML = `<h2>Job #${j.id} ${esc(j.title || '')} ${pillFor(j.status)}</h2>
    <p class="small">${j.observations?.length ? `iNaturalist: ${obsLinks(j.observations)} · ` : ''}<button type="button" class="secondary" id="edit-label">${j.title || j.observations?.length ? 'Edit title or observation' : 'Add a title or observation'}</button></p>
    <div id="label-form" class="xp-card" hidden>
      ${j.labels_ready ? '' : '<p class="xp-msg bad small">Saving needs the job-titles database update: the owner applies it on the set-up page.</p>'}
      <p><label for="label-title">Title</label><input style="width:100%" id="label-title" maxlength="200" /></p>
      <p><label for="label-obs">iNaturalist observations (numbers or links, separated by commas)</label><input style="width:100%" id="label-obs" autocomplete="off" /></p>
      <p class="small muted">This changes only the name and the observations shown with the job. The job and its result stay exactly as they were run${j.job.title && j.job.title !== j.title ? ` (it was submitted as “${esc(j.job.title)}”)` : ''}.</p>
      <p><button type="button" id="label-save">Save</button> <button type="button" class="secondary" id="label-cancel">Cancel</button> <span id="label-msg" class="small" aria-live="polite"></span></p>
    </div>
    ${history.length ? `<details class="small"><summary>Title changes (${history.length})</summary><ul>${history.map(l => `<li>${esc(when(l.at))}, by ${esc(l.by)}: ${l.title ? `“${esc(l.title)}”` : 'no title'}${l.observations.length ? `; iNat ${l.observations.map(esc).join(', ')}` : ''}</li>`).join('')}</ul></details>` : ''}
    <p class="small">${j.job.genus === 'Auto' ? 'Automatic (the tool chooses the tree for each sequence)' : `<em>${esc(j.job.genus)}</em>`} · ${j.job.queries.length} sequence${j.job.queries.length === 1 ? '' : 's'} (${j.job.queries.slice(0, 5).map(q => esc(q.label)).join(', ')}${j.job.queries.length > 5 ? `, and ${j.job.queries.length - 5} more` : ''}) · submitted ${esc(when(j.submitted_at))}
    · options: repeat substitutions ${j.job.options.count_boundary_substitutions ? 'counted' : 'forgiven (MycoBLAST default)'}${j.job.options.learn_mode ? ', learn mode' : ''}</p>
    <ul class="small">${j.events.map(e => `<li>${esc(when(e.at))}: ${esc(e.status)}${e.detail?.reason ? ` (${esc(e.detail.reason)})` : ''}${e.detail?.note ? ` (${esc(e.detail.note)})` : ''}</li>`).join('') || '<li>Waiting for the analysis computer to collect it.</li>'}</ul>
    ${canCancel ? '<p><button type="button" class="secondary" id="cancel">Cancel this job</button></p>' : ''}
    ${me?.role !== 'observer' && !canCancel ? `<p><button type="button" class="secondary" id="run-again">Run this again</button>
      <span class="small muted">Puts these sequences, genus and options back in the form above, to submit as a new job on the current version of the tool. This job and its result stay as they are, so the two can be compared.</span></p>` : ''}
    ${j.result ? resultHtml(j.result) : ''}`;
  box.hidden = false;
  sortableTables(box);
  box.querySelectorAll('[data-goto]').forEach(g => g.addEventListener('click', ev => {
    ev.preventDefault(); const c = document.getElementById(g.dataset.goto); if (!c) return;
    c.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); c.classList.add('cited'); setTimeout(() => c.classList.remove('cited'), 1600);
  }));
  const form = $('label-form');
  const openEditor = () => {
    $('label-title').value = j.title || '';
    $('label-obs').value = (j.observations?.length ? j.observations : inatInLabels(j.job)).join(', ');
    form.hidden = false; editing = true; $('label-title').focus();
  };
  $('edit-label').addEventListener('click', openEditor);
  $('label-cancel').addEventListener('click', () => { form.hidden = true; editing = false; });
  $('label-save').addEventListener('click', async () => {
    $('label-save').disabled = true; $('label-msg').textContent = 'Saving…';
    try {
      await post(`placement/jobs/${j.id}/label`, { title: $('label-title').value, observations: $('label-obs').value });
      editing = false; await Promise.all([showJob(j.id), loadJobs()]);
    } catch (e) { $('label-msg').textContent = e.message + (Array.isArray(e.detail) ? ': ' + e.detail.join('; ') : ''); }
    finally { $('label-save').disabled = false; }
  });
  if (openEditorNext === j.id) { openEditorNext = null; openEditor(); }
  box.querySelectorAll('.xp-copy-inat').forEach(b => b.addEventListener('click', async () => {
    const text = inatComment(j.result.queries[+b.dataset.q], j.result, location.origin + '/investigate/placement-check/');
    const say = b.nextElementSibling;
    try { await navigator.clipboard.writeText(text); say.textContent = 'Copied. Paste it as a comment on the observation: the ** and [ ](link) marks turn into bold and blue links once it is posted (or in the comment box\'s Preview tab).'; }
    catch { say.textContent = 'Your browser blocked copying; select the text below instead.'; b.insertAdjacentHTML('afterend', `<textarea rows="12" style="width:100%">${esc(text)}</textarea>`); }
  }));
  clearTimeout(detailTimer);
  // refresh while it runs, but never under an open title editor
  if (canCancel) detailTimer = setTimeout(function again() { if (editing) { detailTimer = setTimeout(again, 15000); return; } showJob(id).catch(showError); }, 15000);
  if ($('run-again')) $('run-again').addEventListener('click', () => {
    const o = j.job.options || {};
    $('genus').value = j.job.genus === 'Auto' ? '' : j.job.genus;
    $('title').value = `${j.title || `Job #${j.id}`} (run again)`.slice(0, 200);
    $('obs').value = (j.observations || []).join(', ');
    $('seqs').value = j.job.queries.map(q => `>${q.label}\n${q.sequence}`).join('\n');
    $('opt-boundary').checked = !!o.count_boundary_substitutions; $('opt-learn').checked = !!o.learn_mode;
    $('lookup-notes').innerHTML = '';
    $('smsg').textContent = `Loaded from job #${j.id} (${j.job.queries.length} sequence${j.job.queries.length === 1 ? '' : 's'}). Change anything you like, then press Submit the job.`;
    $('new-job').scrollIntoView({ behavior: 'smooth' }); $('seqs').focus({ preventScroll: true });
  });
  if (canCancel) $('cancel').addEventListener('click', async () => {
    try { await post(`placement/jobs/${j.id}/cancel`, {}); await Promise.all([showJob(j.id), loadJobs()]); } catch (e) { showError(e); }
  });
}
let openEditorNext = null;
$('jobs').addEventListener('click', ev => {
  const a = ev.target.closest('[data-edit]'); if (!a) return;
  ev.preventDefault(); openEditorNext = +a.dataset.edit; editing = false;
  if (location.hash === '#job-' + a.dataset.edit) route(); else location.hash = 'job-' + a.dataset.edit;
  $('detail').scrollIntoView({ behavior: 'smooth' });
});
const route = () => { editing = false; return showJob((location.hash.match(/^#job-(\d+)$/) || [])[1]).catch(showError); };

$('seqs').addEventListener('input', () => {
  const t = $('seqs').value.trim(); if (!t) { $('smsg').textContent = ''; $('lookup-notes').innerHTML = ''; return; }
  if (needsLookup(t)) {
    const { items, errors } = parseSources(t);
    const n = items.filter(i => i.kind !== 'fasta').length;
    $('smsg').textContent = errors.length ? errors.slice(0, 3).join('; ')
      : `${n} iNaturalist or GenBank record${n === 1 ? '' : 's'} to look up: press Look up to see the sequences, or Submit to look up and send`;
    return;
  }
  const { queries, errors } = parseQueries(t);
  $('smsg').textContent = errors.length ? errors.slice(0, 3).join('; ') : `${queries.length} sequence${queries.length === 1 ? '' : 's'} ready`;
});

// iNaturalist observation numbers and GenBank accessions are looked up here, in the browser, and replaced by their
// sequences, so the person sees exactly what is submitted (and the job holds plain FASTA, as before).
const getJson = async u => { const r = await fetch(u, { headers: { Accept: 'application/json' } }); if (!r.ok) throw new Error(`${new URL(u).host} answered HTTP ${r.status}`); return r.json(); };
const getText = async u => { const r = await fetch(u); if (!r.ok) throw new Error(`${new URL(u).host} answered HTTP ${r.status}`); return r.text(); };
async function lookUp() {
  const t = $('seqs').value;
  if (!needsLookup(t)) return true;
  $('smsg').textContent = 'Looking up the records on iNaturalist and GenBank…';
  const r = await resolveSources(t, { getJson, getText });
  $('lookup-notes').innerHTML = (r.notes.length ? `<p class="small"><strong>Found:</strong></p><ul class="small">${r.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '')
    + (r.problems.length ? `<p class="small"><strong>Not found or not usable:</strong></p><ul class="small">${r.problems.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '');
  if (r.fasta) $('seqs').value = r.fasta;
  if (!$('title').value.trim() && r.looked_up) {
    const ids = parseSources(t).items.filter(i => i.kind !== 'fasta').map(i => i.kind === 'inat' ? `iNat ${i.id}` : i.acc);
    $('title').value = (ids.slice(0, 4).join(', ') + (ids.length > 4 ? ` and ${ids.length - 4} more` : '')).slice(0, 200);
  }
  if (!$('obs').value.trim()) $('obs').value = parseSources(t).items.filter(i => i.kind === 'inat').map(i => i.id).join(', ');
  if (r.problems.length) { $('smsg').textContent = `${r.notes.length} found; ${r.problems.length} could not be used (listed below). Check, then submit.`; return false; }
  $('smsg').textContent = `${r.notes.length} sequence${r.notes.length === 1 ? '' : 's'} looked up and shown above; check them, then submit`;
  return true;
}
$('lookup').addEventListener('click', async () => {
  $('lookup').disabled = true;
  try { await lookUp(); } catch (e) { $('smsg').textContent = `The look-up failed: ${e.message}. Try again, or paste the sequences.`; }
  finally { $('lookup').disabled = false; }
});
$('submit').addEventListener('click', async () => {
  $('submit').disabled = true;
  try {
    if (needsLookup($('seqs').value) && !(await lookUp())) return;   // stop so the person can see what could not be used
    const r = await post('placement/jobs', { genus: $('genus').value.trim(), title: $('title').value.trim() || null, sequences_text: $('seqs').value,
      ...($('obs').value.trim() ? { observations: $('obs').value } : {}),
      options: { count_boundary_substitutions: $('opt-boundary').checked, learn_mode: $('opt-learn').checked } });
    $('smsg').textContent = `Submitted as job #${r.id}.`; $('seqs').value = ''; $('obs').value = ''; $('lookup-notes').innerHTML = '';
    await loadJobs(); location.hash = 'job-' + r.id;
  } catch (e) { $('smsg').textContent = e.message + (Array.isArray(e.detail) ? ': ' + e.detail.join('; ') : ''); }
  finally { $('submit').disabled = false; }
});
$('all').addEventListener('change', () => loadJobs().catch(showError));
window.addEventListener('hashchange', route);

sortableTables();
try {
  me = await api('me'); whoami(me);
  if (me.role === 'owner') $('all-wrap').hidden = false;
  if (me.role === 'observer') $('new-job').hidden = true;
  api('working-sets').then(l => { $('genera').innerHTML = (l.working_sets || []).map(w => `<option value="${esc(w.genus)}">`).join(''); }).catch(() => {});
  $('xp-release').innerHTML = '<strong>Research tool, not an identification service.</strong> A verdict is an exploratory reading with its evidence, not a species delimitation: the grouping methods (ASAP and mPTP) can split populations as readily as species. It is not reviewed by a person and does not rename, merge or describe anything.';
  await loadJobs(); await route();
} catch (e) { showError(e); }
