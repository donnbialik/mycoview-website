// Reviewer tree viewer (contract mv-tree-review/1). A data-free page: the tree, its tips and the review notes come only
// from the authenticated API. Drawing: Dikarya tree viewer (window.DikaryaTreeViewer, Alan Rockefeller, MIT).
// Our part: colour the tips by review state, open a panel with the evidence when a tip or clade is clicked, record
// answers, and keep a shareable link (?id=<tree>&tip=<tip>) to the open tip.
import { api, apiText, post, esc, $, whoami, showError } from './common.js';
import { TREE_CHOICES, ASSESSMENTS, needsName } from '../../../explorer/contract/treereview.js';
import * as T from './treetools.js';
import { VERDICTS, parseQueries, parseSources, needsLookup, resolveSources } from '../../../explorer/contract/placement.js';
import { graftPlacements, movedTips } from '../../../explorer/contract/treeposition.js';
import { openAlignment, loadAlignment } from './treealign.js';
import { buildPackage, zip, isFinal, reviewCounts } from './treeexport.js';
import { normaliseState, validateState, versionNewick, MIN_REBUILD_TIPS } from '../../../explorer/contract/treeversion.js';
import { versionBundle, rowsFromGzBase64, versionCounts } from './myversion.js';
import * as OV from './treeoverview.js';
import { openGuide, wireGuide } from './treeguide.js';

const P = new URLSearchParams(location.search);
// The link names a series ("pluteus": always the newest revision) or one revision. Once the tree is open, every call
// uses the revision it opened (treeId), so a revision published meanwhile can't mix with this one.
const linkId = P.get('id');
let treeId = linkId;
const DOCUMENTED = new Set(['type', 'published', 'expert_vouchered', 'expert_unvouchered']);
const PROV_SHORT = { type: 'type', published: 'published', expert_vouchered: 'expert + specimen', expert_unvouchered: 'expert', sequence_derived: 'named from DNA', pipeline_override: 'tool', unknown: 'unknown', added: 'added sequence' };
const COLORS = { dropped: '#c4c4c4', agrees: '#6fa53a', review: '#d62728', use: '#2e7d32', rename: '#e67e22', exclude: '#8c8c8c', unsure: '#9c6ade', documented: '#1f5fa8', added: '#c2185b', moved: '#b8860b' };
const DOCS = 'https://github.com/donnbialik/mycoview-placement/blob/main/docs/reading-a-result.md';
let me, meta, bundle, tips = {}, review = {}, answers = { mine: {}, tips: {} }, viewer, order = [], openTip = null, openClade = null, zones = [];
let canRetract = false, addedJobs = [], drawnNewick = null, addedNote = '';
let moved = new Set();            // tips whose carried answer (given on an earlier revision) now sits among other neighbours
const revDate = id => { const r = ((meta && meta.revisions) || []).find(x => x.id === id); return r ? r.uploaded_at.slice(0, 10) : ''; };
const extraAln = new Map();       // added tip id -> { sequence, alignment_sha256 } for the alignment view

const fmtN = n => Number(n).toLocaleString('en-US');
// Tree distance in plain words (IQ-TREE floors identical sequences at about 0.00001).
const dist = d => Number(d) < 0.00005 ? 'with no difference on the tree (identical or nearly)' : (bundle && Array.isArray(bundle.loci) && bundle.loci.length > 1)
  ? `${Number(d).toFixed(4)} substitutions per site away on the ${bundle.loci.length}-locus tree`
  : `${Number(d).toFixed(4)} substitutions per site away (about ${Math.max(1, Math.round(Number(d) * 600))} differences in a 600-base ITS)`;
// Escape, then turn plain https links (from the exporter's notes) into links.
const linkify = text => esc(text).replace(/https:\/\/[^\s()<>"]+[^\s()<>".,;]/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
const acc = id => (tips[id] && tips[id].source === 'genbank') ? id : id.replace(/^inat_/, 'iNat ');

async function sha256Hex(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// ------------------------------------------------------------------ list of trees
async function showList() {
  $('pick').hidden = false;
  // One row per tree (series), for its newest revision; the link is the permanent one.
  const trees = (await api('trees')).trees.filter(t => t.newest !== false);
  $('treeRows').innerHTML = trees.length ? trees.map(t => `<tr><td><a href="/explorer/tree/?id=${encodeURIComponent(t.series || t.id)}"><strong>${esc(t.title)}</strong></a><div class="small muted">${esc(t.series || t.id)}${t.revisions > 1 ? ` · revision ${t.revisions}` : ''}</div></td>
    <td class="gr-n">${fmtN(t.tips)}</td><td class="gr-n tv-red">${fmtN(t.needs_review)}</td><td class="gr-n">${fmtN(t.series_tips_answered ?? t.tips_answered)}</td><td class="small">${esc(t.uploaded_at.slice(0, 10))}</td></tr>`).join('')
    : '<tr><td colspan="5" class="muted">No tree has been uploaded yet. The owner uploads one on the set-up page.</td></tr>';
}

// ------------------------------------------------------------------ viewer
function label(id) {
  const t = tips[id]; if (!t) return id;
  if (t.provenance === 'added') return `★ ${t.name} · added (job #${t.job})`;
  const prov = $('labelsProv').checked ? ` · ${PROV_SHORT[t.provenance] || t.provenance}` : '';
  const copies = t.copies ? ` (+${t.copies} identical)` : '';
  const vs = ver && ver.state, own = vs && vs.rename[id];
  const mark = !vs ? '' : (vs.drop.includes(id) ? ' · left out of your version' : '') + (vs.outgroup.includes(id) ? ' · your outgroup' : '') + (own ? ` · was ${t.name}` : '');
  return `${own || t.name || '?'} ${acc(id)}${prov}${copies}${mark}`;
}
function stateOf(id) {
  if (tips[id] && tips[id].provenance === 'added') return 'added';
  if (ver && verView === 'marked' && ver.state.drop.includes(id)) return 'dropped';
  const mine = answers.mine[id];
  if (mine) return mine.tree && mine.tree !== treeId && moved.has(id) ? 'moved' : mine.choice;
  if (review[id]) return review[id].tree_agrees ? 'agrees' : 'review';
  if (DOCUMENTED.has(tips[id] && tips[id].provenance) && ['type', 'published'].includes(tips[id].provenance)) return 'documented';
  return null;
}
function paint() {
  const sets = { Default: [] }, colors = { Default: '#1f77b4' };
  const names = { dropped: 'Left out of your version', agrees: 'Tree agrees', review: 'Needs review', use: 'You: use it', rename: 'You: rename', exclude: "You: don't use", unsure: 'You: not sure', documented: 'Type or published', added: 'Added sequence', moved: 'You: answered, tip moved since' };
  for (const k of Object.keys(names)) { sets[names[k]] = []; colors[names[k]] = COLORS[k]; }
  for (const id of Object.keys(tips)) { const s = stateOf(id); if (s) sets[names[s]].push(id); }
  viewer.restoreSelectionSets({ sets, colors, active: 'Default' });
  if (typeof viewer._refreshPersistentColorVisuals === 'function') viewer._refreshPersistentColorVisuals();
  const all = Object.keys(review), done = all.filter(id => answers.mine[id]).length;
  const pale = all.filter(id => review[id].tree_agrees && !answers.mine[id]).length;
  $('bar').style.width = all.length ? `${(100 * done / all.length).toFixed(1)}%` : '0';
  $('progress').innerHTML = `<strong>${fmtN(done)}</strong> of ${fmtN(all.length)} tips to review answered by you` + (done && done === all.length ? ' 🎉' : '')
    + (pale ? ` · <span class="tv-pale">${fmtN(pale)} light green: the tree agrees, quick to confirm (click their clade)</span>` : '');
}
function relabel() { viewer.applyRenames(Object.fromEntries(Object.keys(tips).map(id => [id, label(id)]))); paint(); }

function tipElement(id) {
  return Array.from(document.querySelectorAll('#tree-container svg g.node')).find(el => {
    const d = el.__data__; return d && !(d.children && d.children.length) && (d.data && (d.data.__original_name || d.data.name)) === id;
  });
}
function scrollToTip(id) {
  // Wait for the panel to open and the drawing to settle before measuring.
  // The viewer redraws when the panel narrows the pane, so measure again after
  // any redraw in the next second.
  requestAnimationFrame(() => requestAnimationFrame(() => scrollNow(id)));
  const svg = document.querySelector('#tree-container svg');
  if (svg && 'ResizeObserver' in window) {
    const ro = new ResizeObserver(() => scrollNow(id));
    ro.observe(svg); setTimeout(() => ro.disconnect(), 1000);
  }
}
function scrollNow(id) {
  const el = tipElement(id);
  if (!el) return;
  // Scroll only the tree pane (scrollIntoView would also move the page).
  // Line the label's start up near the left edge so the whole label shows.
  const box = $('tree-container'), lab = el.querySelector('text') || el, r = lab.getBoundingClientRect(), c = box.getBoundingClientRect();
  box.scrollTo({ top: box.scrollTop + r.top - c.top - c.height / 2, left: Math.max(0, box.scrollLeft + r.left - c.left - Math.min(160, c.width / 4)) });
  el.classList.add('tv-flash'); setTimeout(() => el.classList.remove('tv-flash'), 1800);
}
function setUrl() {
  const u = new URL(location.href); u.searchParams.set('id', linkId);
  if (openTip) u.searchParams.set('tip', openTip); else u.searchParams.delete('tip');
  history.replaceState(null, '', u);
}

// ------------------------------------------------------------------ the panel
function chips(docs, name) {
  const e = Object.entries(docs || {});
  return e.length ? `<div class="tv-chips">${e.slice(0, 12).map(([n, c]) => `<span class="tv-chip${n === name ? ' same' : ''}">${esc(n)} × ${c}</span>`).join('')}${e.length > 12 ? `<span class="tv-chip">+${e.length - 12} more</span>` : ''}</div>` : '<p class="muted small">none</p>';
}
function othersHtml(id) {
  const t = answers.tips[id]; if (!t || !t.people) return '';
  if (!t.answers) return `<p class="small muted">${t.people} reviewer${t.people > 1 ? 's have' : ' has'} answered. You see their answers after giving yours.</p>`;
  return `<h3>Answers so far</h3><ul class="small">${t.answers.map(a => `<li><strong>${esc(a.reviewer)}</strong>: ${esc(TREE_CHOICES[a.choice])}${a.detail ? ` <em>${esc(a.detail)}</em>` : ''} <span class="pill ${esc(a.mode)}">${esc(a.mode)}</span>${a.note ? `<div class="muted">${esc(a.note)}</div>` : ''}</li>`).join('')}</ul>`;
}
function answerForm(n, example = '') {
  const many = n > 1;
  return `<h3>${many ? `Answer for all ${n} red tips in this clade` : 'Your answer'}</h3>
    <div class="tv-answers">${Object.entries(TREE_CHOICES).map(([k, v]) => `<button type="button" class="${k}" data-choice="${k}" aria-pressed="false">${esc(v)}</button>`).join('')}</div>
    <div id="nameBox" hidden><input type="text" id="detail" list="names" placeholder="The right name${example ? `, e.g. ${esc(example)}` : ''}" maxlength="200" /></div>
    <textarea id="note" rows="2" maxlength="4000" placeholder="${many ? `Required: why these belong together${example ? ` (e.g. all match the documented ${esc(example)} next to them)` : ''}` : 'Optional note: what you checked, a paper, a specimen…'}"></textarea>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" id="save" disabled>${many ? `Save for ${n} tips` : 'Save'}</button>${many ? '' : '<button type="button" class="secondary" id="saveNext" disabled>Save and go to next</button>'}</div>
    <p class="small muted" id="modeNote">${me.formal_reviews_enabled ? 'Saved as a formal answer.' : 'Saved as a test answer: the owner turns on formal answers for your account once you are set up.'}</p>
    <div id="saveMsg"></div>`;
}
function wireForm(tipList) {
  let choice = null;
  const body = $('panelBody');
  const ready = () => { const ok = choice && (!needsName(choice) || $('detail').value.trim()) && (tipList.length < 2 || $('note').value.trim()); $('save').disabled = !ok; if ($('saveNext')) $('saveNext').disabled = !ok; };
  body.querySelectorAll('[data-choice]').forEach(b => b.addEventListener('click', () => {
    choice = b.dataset.choice; body.querySelectorAll('[data-choice]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    $('nameBox').hidden = !needsName(choice); if (needsName(choice)) $('detail').focus(); ready();
  }));
  $('detail').addEventListener('input', ready); $('note').addEventListener('input', ready);
  const save = async goNext => {
    try {
      $('save').disabled = true;
      await post(`trees/${encodeURIComponent(treeId)}/answers`, { tips: tipList, choice, detail: needsName(choice) ? $('detail').value.trim() : '', note: $('note').value.trim(), mode: me.formal_reviews_enabled ? 'formal' : 'test', tree_sha256: meta.sha256 });
      answers = await api(`trees/${encodeURIComponent(treeId)}/answers`); pubLabel();
      paint();
      $('saveMsg').innerHTML = `<div class="xp-msg ok tv-saved">Saved${tipList.length > 1 ? ` for ${tipList.length} tips` : ''}. Thank you!</div>`;
      if (goNext) setTimeout(next, 350); else if (tipList.length === 1) openTipPanel(tipList[0], false);
    } catch (e) { $('saveMsg').innerHTML = `<div class="xp-msg bad">${esc(e.message)}${Array.isArray(e.detail) ? ': ' + esc(e.detail.join('; ')) : ''}</div>`; ready(); }
  };
  $('save').addEventListener('click', () => save(false));
  if ($('saveNext')) $('saveNext').addEventListener('click', () => save(true));
  return c => { const b = body.querySelector(`[data-choice="${c}"]`); if (b) b.click(); };
}
let pick = null;
// A tip folded inside a same-name triangle is unfolded first, so the tree can show it.
function revealTip(id) {
  const root = T.rootOf(); if (!root) return;
  let leaf = null; const find = n => { if (leaf) return; if (!(n.children && n.children.length)) { if (T.idOf(n) === id) leaf = n; } else n.children.forEach(find); }; find(root);
  const folded = []; for (let n = leaf && leaf.parent; n; n = n.parent) if (n.collapsed) folded.push(n);
  if (folded.length) { viewer._setCladesCollapsed(folded, false, 'show a tip'); T.drawGroupLabels(tips, review); }
}
function openTipPanel(id, scroll = true) {
  if (viewer) revealTip(id);
  if (tips[id] && tips[id].provenance === 'added') return openAddedPanel(id, scroll);
  openTip = id; openClade = null; setUrl(); $('panel').dataset.view = 'tip';
  const t = tips[id] || {}, r = review[id], mine = answers.mine[id];
  const ctx = r && r.context;
  $('panel').hidden = false;
  $('panelBody').innerHTML = `
    <h2><em>${esc(t.name || id)}</em></h2>
    <div class="small">${esc(acc(id))}${t.specimen ? ` · voucher ${esc(t.specimen)}` : ''} · <span class="pill ${r ? 'conflict' : 'agree'}">${esc(PROV_SHORT[t.provenance] || t.provenance)}</span>${t.copies ? ` · ${t.copies} identical sequence${t.copies > 1 ? 's' : ''} share this tip` : ''}${t.country ? ` · collected in ${esc([t.country, t.region].filter(Boolean).join(', '))}${t.year ? ` in ${esc(t.year)}` : ''}` : ''}</div>
    ${specimenRecords(id)}
    ${verTipHtml(id)}
    ${r ? `<div class="tv-assess ${esc(r.assessment)}"><strong>${esc(ASSESSMENTS[r.assessment] || 'Needs review')}.</strong> ${esc(r.concern)}</div>
      ${r.tree_agrees ? `<p class="small tv-pale">Light green: the tree agrees with this name strongly. It still needs a person to say "use it"; it is not counted as support until then.</p>` : ''}
      <h3>Why it needs review</h3><p class="small">${linkify(r.why_flagged)}</p>
      <h3>Suggestion</h3><p class="small">${esc(r.suggestion || '')}</p>
      ${r.tree_agrees && bundle.rule_tree_agrees ? `<p class="small muted">${esc(bundle.rule_tree_agrees)}</p>` : ''}
      ${ctx ? `<h3>What the tree says</h3>
        <p class="small">Documented sequences in its part of the tree (${fmtN(ctx.clade_tips)} tips${ctx.clade_support ? `, support ${esc(ctx.clade_support)}` : ''}):</p>${chips(ctx.documented, t.name)}
        ${ctx.nearest_documented ? `<p class="small">Nearest documented: <a href="#" data-goto="${esc(ctx.nearest_documented.tip)}"><em>${esc(ctx.nearest_documented.name)}</em> ${esc(acc(ctx.nearest_documented.tip))}</a> (${esc(PROV_SHORT[ctx.nearest_documented.provenance] || '')}), ${dist(ctx.nearest_documented.distance)}.</p>` : ''}` : ''}
      ${paperHtml(id)}
      <h3>Check it</h3><div class="tv-links">${(r.links || []).map(([l, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(l)} ↗</a>`).join('')}</div>
      ${r.copies && r.copies.length ? `<h3>Identical sequences on this tip</h3><ul class="small">${r.copies.slice(0, 20).map(c => `<li>${esc(c[1])} ${esc(c[0].split(':')[1] || c[0])} (${esc(PROV_SHORT[c[2]] || c[2])}${c[3] ? `, ${esc(c[3])}` : ''})</li>`).join('')}</ul>` : ''}`
    : `<p class="small">This tip does not need review: ${esc(PROV_SHORT[t.provenance] === 'unknown' ? 'it is not a GenBank record' : 'its name rests on ' + (PROV_SHORT[t.provenance] || t.provenance))}. You can still answer if you see a problem.</p>
      ${paperHtml(id)}
      ${bundle.tip_notes && bundle.tip_notes[id] ? `<p class="small">${linkify(bundle.tip_notes[id])}</p>` : ''}
      ${t.source === 'genbank' ? `<div class="tv-links"><a href="https://www.ncbi.nlm.nih.gov/nuccore/${esc(id)}" target="_blank" rel="noopener noreferrer">GenBank record ↗</a></div>` : ''}`}
    ${mine && mine.tree && mine.tree !== treeId ? `<div class="xp-msg ${moved.has(id) ? 'tv-moved' : 'info'} small">You gave this answer on an earlier revision of the tree (${esc(revDate(mine.tree) || mine.tree)}); it still counts here.${mine.tip_was ? ` You answered it under <strong>${esc(mine.tip_was)}</strong>, another record of this specimen; the tree now names the specimen by ${esc(id)}.` : ''}${moved.has(id) ? ' <strong>Since then this tip sits among different neighbours</strong>: please look again, and answer again or take it back if the new position changes your mind.' : ' The tip has the same neighbours as then.'}</div>` : ''}
    ${mine ? `<div class="xp-msg info small">Your answer: <strong>${esc(TREE_CHOICES[mine.choice])}</strong>${mine.detail ? ` <em>${esc(mine.detail)}</em>` : ''} (${esc(mine.mode)}, ${esc(mine.created_at.slice(0, 10))}). Changed your mind? Give a new answer below and it replaces this one${canRetract && me.role !== 'observer' ? ', or <button type="button" class="secondary tv-inline" id="retract">take it back</button> to leave the tip unanswered' : ''}. Earlier answers are kept in the history.</div>` : ''}
    ${(answers.history || {})[id] ? `<details class="small" id="histBox"><summary>Your answer history on this tip (${answers.history[id]} answer${answers.history[id] > 1 ? 's' : ''})</summary><div id="hist" class="muted">Loading…</div></details>` : ''}
    <p class="small"><button type="button" class="secondary tv-inline" id="alnNear" title="The bases of this sequence next to the tips around it">Show its alignment with its neighbours</button></p>
    ${othersHtml(id)}
    ${me.role === 'observer' ? '<p class="muted small">Observers can read but not answer.</p>' : answerForm(1, ctx && Object.keys(ctx.documented || {})[0] || '')}`;
  if (me.role !== 'observer') pick = wireForm([id]);
  $('panelBody').querySelectorAll('[data-goto]').forEach(a => a.addEventListener('click', ev => { ev.preventDefault(); openTipPanel(a.dataset.goto); }));
  wireHistory(id);
  wireVerTip(id);
  $('alnNear').addEventListener('click', () => showAlignment(neighbourTips(id), id));
  if (scroll) scrollToTip(id);
}
// The tip's own history (answers and take-backs), loaded when opened; and "take it back".
function wireHistory(id) {
  const box = $('histBox');
  if (box) box.addEventListener('toggle', async () => {
    if (!box.open || box.dataset.loaded) return;
    try {
      const h = await api(`trees/${encodeURIComponent(treeId)}/history?tip=${encodeURIComponent(id)}`);
      box.dataset.loaded = '1';
      $('hist').innerHTML = `<ol>${h.events.map(e => e.kind === 'answer'
        ? `<li>${esc(e.at.slice(0, 16).replace('T', ' '))}${me.role === 'owner' ? ` · ${esc(e.reviewer)}` : ''}${e.tree && e.tree !== treeId ? ` <span class="muted">(earlier revision${e.tip_was ? `, as ${esc(e.tip_was)}` : ''})</span>` : ''}: <strong>${esc(TREE_CHOICES[e.choice] || e.choice)}</strong>${e.detail ? ` <em>${esc(e.detail)}</em>` : ''} <span class="pill ${esc(e.mode)}">${esc(e.mode)}</span>${e.batch ? ' (clade answer)' : ''}${e.note ? `<div>${esc(e.note)}</div>` : ''}</li>`
        : `<li>${esc(e.at.slice(0, 16).replace('T', ' '))}${me.role === 'owner' ? ` · ${esc(e.reviewer)}` : ''}: <strong>took the answer back</strong>${e.note ? ` (${esc(e.note)})` : ''}</li>`).join('')}</ol>
        <p>Times are UTC. Only the newest answer counts; nothing is ever deleted.</p>`;
    } catch (e) { $('hist').textContent = e.message; }
  });
  const rb = $('retract');
  if (rb) rb.addEventListener('click', async () => {
    const why = prompt('Take back your answer about this tip? It goes back to unanswered for you; the answer stays in the history.\n\nOptional: why?', '');
    if (why === null) return;
    try {
      await post(`trees/${encodeURIComponent(treeId)}/answers/retract`, { tips: [id], note: why.trim() });
      answers = await api(`trees/${encodeURIComponent(treeId)}/answers`); pubLabel(); paint(); openTipPanel(id, false);
    } catch (e) { showError(e); }
  });
}
let lastCladeArgs = null;
function openCladePanel(leafIds, node) {
  lastCladeArgs = [leafIds, node];
  openTip = null; setUrl();
  const red = leafIds.filter(id => review[id]), open = red.filter(id => !answers.mine[id]);
  const pale = red.filter(id => review[id].tree_agrees).length;
  const docs = {}; for (const id of leafIds) if (DOCUMENTED.has(tips[id] && tips[id].provenance)) docs[tips[id].name] = (docs[tips[id].name] || 0) + 1;
  const names = {}; for (const id of red) names[tips[id].name] = (names[tips[id].name] || 0) + 1;
  openClade = open;
  $('panel').hidden = false; $('panel').dataset.view = 'clade';
  $('panelBody').innerHTML = `<h2>Clade of ${fmtN(leafIds.length)} tips</h2>
    <p class="small"><strong class="tv-red">${fmtN(red.length)}</strong> need review${pale ? ` (${fmtN(pale)} of them light green: the tree agrees)` : ''}, ${fmtN(open.length)} not yet answered by you.</p>
    <p class="small" style="margin:0"><button type="button" class="secondary" id="stretchClade">Stretch this clade across the screen</button>
      <button type="button" class="secondary" id="alnClade">Show the alignment of these ${fmtN(leafIds.length)} tips</button></p>
    ${node && node.collapsed ? '<p class="small"><button type="button" class="secondary" id="unfold">Unfold this triangle</button></p>' : ''}
    ${node && bundle.clock ? T.ageHtml(node, bundle.clock, ingroupNode()) : ''}
    ${verCladeHtml(leafIds)}
    ${zoneControls(leafIds)}
    <h3>Documented sequences in it</h3>${chips(Object.fromEntries(Object.entries(docs).sort((a, b) => b[1] - a[1])))}
    <h3>Names on the red tips</h3>${chips(Object.fromEntries(Object.entries(names).sort((a, b) => b[1] - a[1])))}
    ${open.length && me.role !== 'observer' ? answerForm(open.length, Object.entries(docs).sort((a, b) => b[1] - a[1]).map(x => x[0])[0] || '') : '<p class="small muted">Nothing left to answer here.</p>'}
    <p class="small muted">Tip: click a single tip to see its details. Click the clade again to deselect it.</p>`;
  if (open.length && me.role !== 'observer') pick = wireForm(open);
  $('stretchClade').addEventListener('click', () => { if (node) viewer.stretchCladeToWidth(node); });
  $('alnClade').addEventListener('click', () => showAlignment(leafIds));
  if ($('unfold')) $('unfold').addEventListener('click', () => { viewer._setCladesCollapsed([node], false, 'unfold'); T.drawGroupLabels(tips, review); $('unfold').remove(); });
  wireZoneControls(leafIds);
  wireVerClade(leafIds);
}
function next() {
  // Red tips first; the light green ones (tree agrees) once every red tip is answered.
  let ids = order.filter(id => review[id] && !review[id].tree_agrees && !answers.mine[id]);
  if (!ids.length) ids = order.filter(id => review[id] && !answers.mine[id]);
  if (!ids.length) { $('panel').hidden = false; $('panelBody').innerHTML = '<h2>All done 🎉</h2><p>You have answered every red tip in this tree. Thank you!</p>'; return; }
  const from = openTip ? order.indexOf(openTip) : -1;
  const nxt = ids.find(id => order.indexOf(id) > from) || ids[0];
  openTipPanel(nxt);
}

async function showViewer() {
  $('viewer').hidden = false;
  meta = (await api(`trees/${encodeURIComponent(linkId)}`)).tree;
  treeId = meta.id;
  $('title').textContent = meta.title;
  revisionNote();
  const text = await apiText(`trees/${encodeURIComponent(treeId)}/file`);
  if (await sha256Hex(text) !== meta.sha256) throw new Error('the tree file did not arrive intact (its fingerprint does not match); reload the page');
  bundle = JSON.parse(text);
  const F = bundle.tip_fields;
  for (const row of bundle.tips) { const o = Object.fromEntries(F.map((f, i) => [f, row[i]])); tips[o.id] = o; }
  review = bundle.review || {};
  answers = await api(`trees/${encodeURIComponent(treeId)}/answers`);
  const by = (bundle.counts && bundle.counts.by_assessment) || {};
  $('sub').innerHTML = `${esc(bundle.genus)} · ${fmtN(bundle.tips.length)} tips · <span class="tv-red">${fmtN(Object.keys(review).length)} need review</span> (${Object.entries(by).map(([k, n]) => `${fmtN(n)} ${esc((ASSESSMENTS[k] || k).toLowerCase())}`).join(', ')}) · model ${esc(bundle.model || '')} · built ${esc(String(bundle.built).slice(0, 10))} · <a href="#" id="methodsLink">how this tree was made</a> · <a href="${esc(bundle.source)}" target="_blank" rel="noopener">files</a>${meta.withdrawn ? ` · <strong class="tv-red">withdrawn: ${esc(meta.withdrawn.reason)}</strong>` : ''}`;
  pubLabel();
  $('methodsLink').addEventListener('click', ev => { ev.preventDefault(); openMethodsPanel(); });
  $('names').innerHTML = [...new Set(Object.values(tips).map(t => t.name))].sort().map(n => `<option value="${esc(n)}">`).join('');
  $('tree-container').innerHTML = '';
  // This page never edits the tree: hide the Dikarya menu items that would (prune, rename, reroot, annotate).
  window.VIEW_ONLY = true;
  // Show every support value (the viewer hides those under 70 by default): weak ones are where advice helps most.
  viewer = new window.DikaryaTreeViewer('tree-container', {}, { layout: 'linear', bootstrapThreshold: 0 });
  T.includeFoldedTips(viewer);
  window.dikaryaViewer = viewer;      // the alignment viewer reads clade colours from it
  // The right-click menu's "Copy sequence name": the accession (or iNat number) and name of the tip, or of every selected tip.
  viewer.setCopySequenceNameHandler((node, nodes) => {
    const text = (nodes && nodes.length ? nodes : [node]).map(n => { const id = T.idOf(n); const t = tips[id] || {}; return t.provenance === 'added' ? t.name : `${acc(id)} ${t.name || ''}`.trim(); }).join('\n');
    navigator.clipboard.writeText(text).catch(() => prompt('Copy', text));
  });
  canRetract = !!(await api(`trees/${encodeURIComponent(treeId)}`)).can_retract;
  await loadAdded();
  await loadVersions();
  await viewer.render(drawnTree(), {});
  installMenu();
  // The viewer re-adds its support labels after every layout change: redraw our own marks (weak support, triangle
  // names, ages) at the same moment so they never describe an older layout.
  const addSupport = viewer._addSupportLabels.bind(viewer);
  viewer._addSupportLabels = (...a) => { const r = addSupport(...a); afterLayout(); return r; };
  // The Dikarya viewer handles clicks in the capture phase (selection highlight). This listener, on the same element and
  // registered after it, still runs and opens our panel: a tip opens its details, an inner node its clade.
  let lastClade = null;
  $('tree-container').addEventListener('click', ev => {
    const t = ev.target;
    if (ev.button !== 0 || ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (t.classList.contains('node-support-value')) { const d = t.parentNode && t.parentNode.__data__; if (d) { lastClade = null; openSupportPanel(d); } return; }
    if (t.closest && t.closest('.tv-group, path.clade, .tv-age')) {
      const el = t.closest('.tv-group, path.clade, .tv-age'); const d = el.__data__ || (el.classList.contains('tv-age') ? el.__node : null);
      if (d) { lastClade = d; openCladePanel(viewer.getDescendantLeafIds(d), d); } return;
    }
    if (!(t.classList.contains('phylotree-node-text') || t.tagName === 'circle')) return;
    const d = window.d3v7.select(t).datum(); if (!d) return;
    const leaf = !(d.children && d.children.length);
    if (leaf) {
      const id = (d.data && (d.data.__original_name || d.data.name)) || d.name;
      setTimeout(() => { viewer.deselectCurrentSelection && viewer.deselectCurrentSelection(); }, 0);
      lastClade = null; openTipPanel(id, false);
    } else if (lastClade === d) { lastClade = null; $('panel').hidden = true; openClade = null; setTimeout(() => viewer.deselectCurrentSelection && viewer.deselectCurrentSelection(), 0); }
    else { lastClade = d; openCladePanel(viewer.getDescendantLeafIds(d), d); }
  }, true);
  // phylotree places its right-click menu from the page position without the tree pane's scroll, so once the tree is
  // scrolled the menu opened far above the view. Put it where the click was (after the viewer has opened it).
  $('tree-container').addEventListener('contextmenu', ev => requestAnimationFrame(() => {
    const box = $('tree-container'), m = box.querySelector('.phylotree-context-menu');
    if (!m || m.style.display === 'none') return;
    const c = box.getBoundingClientRect();
    m.style.left = `${Math.min(ev.clientX - c.left, c.width - m.offsetWidth - 8) + box.scrollLeft}px`;
    m.style.top = `${Math.min(ev.clientY - c.top, c.height - m.offsetHeight - 8) + box.scrollTop}px`;
  }));
  order = viewer.getVisibleTipOrder();
  relabel();
  setTypeMarks();
  zones = T.loadZones(meta.series || treeId); if (!zones.length) zones = T.loadZones(treeId); if (zones.length) T.applyZones(viewer, zones);
  if (addedJobs.some(j => !j.result && ['waiting', 'claimed', 'running'].includes(j.status))) pollAdded();
  $('agesBox').hidden = !bundle.clock;
  autoLabel();
  afterLayout();
  document.querySelector('.tv-tools').scrollIntoView({ block: 'start', behavior: 'smooth' });
  const start = P.get('tip');
  if (start && tips[start]) setTimeout(() => openTipPanel(start), 300);
  checkMoved();
  renderVerBar();
  if (ver && (ver.rebuilds || []).some(r => ['waiting', 'claimed', 'running'].includes(r.status))) pollRebuilds();
}

// Which revision this is, and whether a newer one exists (the permanent link always opens the newest).
function revisionNote() {
  const revs = meta.revisions || [], i = revs.findIndex(r => r.id === meta.id);
  const el = $('revision'); if (!el) return;
  if (revs.length < 2 && meta.newest === meta.id) { el.hidden = true; return; }
  el.hidden = false;
  const link = `/explorer/tree/?id=${encodeURIComponent(meta.series)}`;
  el.innerHTML = (meta.newest && meta.newest !== meta.id
    ? `<strong>This is an older revision</strong> (${esc(meta.uploaded_at.slice(0, 10))}). <a href="${link}">Open the newest</a>: your answers come with you. `
    : `Revision ${i + 1} of ${revs.length}, published ${esc(meta.uploaded_at.slice(0, 10))}. `)
    + `<span class="muted">Answers given on earlier revisions count here too; the permanent link is <a href="${link}">${esc(location.origin + link)}</a>.</span>`;
}
// Carried answers: compare each earlier revision's tree with this one, and mark tips whose neighbours changed.
// Runs after the tree is drawn (an earlier Pluteus revision is a 2 MB download).
async function checkMoved() {
  const carried = Object.values(answers.mine || {}).filter(a => a.tree && a.tree !== treeId);
  if (!carried.length) return;
  const byRev = new Map(); for (const a of carried) (byRev.get(a.tree) || byRev.set(a.tree, []).get(a.tree)).push(a);
  const found = new Set(); let unchecked = 0;
  const reEsc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const [rev, as] of byRev) {
    const ids = as.map(a => a.tip);
    try {
      const old = JSON.parse(await apiText(`trees/${encodeURIComponent(rev)}/file`));
      // an answer given under another record of the same specimen: compare under the specimen's label now
      let nw = old.newick;
      for (const a of as) if (a.tip_was) nw = nw.replace(new RegExp(`([(,])${reEsc(a.tip_was)}(?=[:,)])`), `$1${a.tip}`);
      for (const id of movedTips(nw, bundle.newick, ids)) found.add(id);
    } catch { unchecked += as.length; }       // a withdrawn revision can't be read: those answers stay unmarked
  }
  moved = found; paint();
  const n = carried.length;
  $('progress').insertAdjacentHTML('beforeend', `<div class="small">${fmtN(n)} of your answers come from earlier revisions${found.size ? `; <strong style="color:${COLORS.moved}">${fmtN(found.size)} of those tips moved</strong> (gold): worth another look` : ', none of those tips moved'}${unchecked ? ` (${fmtN(unchecked)} could not be checked)` : ''}.</div>`);
  if (openTip && byRev.size) openTipPanel(openTip, false);
}

function afterLayout() {
  if (!viewer) return;
  T.markSupport(viewer);
  T.drawGroupLabels(tips, review);
  T.drawAges($('ages').checked, bundle.clock, ingroupNode());
}
// Paper links for blue tips (type or published): the paper the GenBank record cites, with its DOI when found.
function paperHtml(id) {
  const p = bundle.papers && bundle.papers[id]; if (!p) return '';
  const t = tips[id] || {}, name = encodeURIComponent(t.name || '');
  const cite = p.cite ? esc(p.cite) : 'the paper this record comes from';
  return `<h3>${p.type ? 'Type and description' : 'Published in'}</h3>
    ${p.type ? `<p class="small">GenBank marks this sequence as <strong>${esc(p.type)}</strong>.</p>` : ''}
    <p class="small">${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${cite} ↗</a>` : `${cite}${p.cite ? ' <span class="muted">(no DOI found)</span>' : ''}`}</p>
    ${p.type ? `<div class="tv-links"><a href="https://www.indexfungorum.org/Names/Names.asp?SearchBy=N&amp;SearchTerm=${name}" target="_blank" rel="noopener noreferrer">${esc(t.name)} in Index Fungorum (name, author, where it was described) ↗</a></div>` : ''}`;
}
// A multi-locus tip is a specimen: the record the tree used for each locus, and the rule that joined them.
function specimenRecords(id) {
  const recs = (bundle.tip_records || {})[id];
  if (!Array.isArray(recs) || !recs.length) return '';
  return `<div class="small tv-recs"><strong>This specimen's sequences:</strong> ${recs.map(([l, label, url]) =>
    `${esc(l)} <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`).join(' · ')}
    ${bundle.specimen_rule ? `<details><summary class="muted">How records are paired</summary><p class="muted">${esc(bundle.specimen_rule)}</p></details>` : ''}</div>`;
}
// The download says what it is: a draft until the tree has been rebuilt from the reviewers' answers.
function pubLabel() {
  const b = $('pubBtn'); if (!b) return;
  const c = reviewCounts(bundle, answers.tips || {});
  b.textContent = isFinal(bundle) ? 'Download for publication' : 'Download draft';
  b.title = isFinal(bundle) ? 'A folder for a paper: sequence table, tree (Newick, NEXUS), alignments, methods with citations, figure'
    : `A DRAFT folder (sequence table, trees, alignments, methods, figure). Not for publication yet: ${c.open ? `${c.open} of ${c.flagged} flagged tips still need an answer, and ` : ''}the tree has not been rebuilt with the reviewers' answers.`;
}
// "Download for publication": the zip treeexport.js builds (sequence table, tree files, alignments, methods, figure).
async function downloadPublication() {
  const btn = $('pubBtn'), label = btn.textContent;
  btn.disabled = true; btn.textContent = 'Preparing…';
  try {
    let rows = null;
    const declared = bundle.alignment && bundle.alignment.sha256;
    if (declared || (meta.alignment && meta.alignment.sha256)) {
      try { rows = (await loadAlignment(treeId, declared || null, meta.alignment && meta.alignment.sha256, bundle.alignment && bundle.alignment.data_gz_base64)).rows; }
      catch (e) { console.warn('alignment not included:', e); }
    }
    const pkg = await buildPackage({ bundle, meta, tipOutcomes: answers.tips || {}, alignmentRows: rows, svg: treeSvg(), site: location.origin });
    const url = URL.createObjectURL(new Blob([await zip(pkg.files)], { type: 'application/zip' }));
    const a = document.createElement('a'); a.href = url; a.download = pkg.name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    if (!rows) showError(new Error('The package was saved without the alignment: this tree has none on the site.'));
  } catch (e) { showError(e); }
  finally { btn.disabled = false; btn.textContent = label; }
}
// The tree as drawn, as a standalone SVG: the page's own drawing with the few styles it needs written in.
function treeSvg() {
  const svg = document.querySelector('#tree-container svg'); if (!svg) return null;
  const c = svg.cloneNode(true);
  c.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const keep = ['fill', 'stroke', 'stroke-width', 'font-family', 'font-size', 'font-style', 'font-weight', 'opacity', 'stroke-dasharray', 'fill-opacity'];
  const src = svg.querySelectorAll('*'), dst = c.querySelectorAll('*');
  for (let i = 0; i < src.length; i++) {
    const cs = getComputedStyle(src[i]);
    dst[i].setAttribute('style', keep.map(k => `${k}:${cs.getPropertyValue(k)}`).join(';') + ';' + (src[i].getAttribute('style') || ''));
  }
  c.insertBefore(document.createElementNS('http://www.w3.org/2000/svg', 'title'), c.firstChild).textContent = bundle.title;
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(c);
}
// How this tree was made: the steps the build recorded (exporter 'methods'), each with program, version, settings and
// the paper to cite. Trees exported before 'methods' existed show the programs, model and credits they carry.
function openMethodsPanel() {
  openTip = null; openClade = null; setUrl();
  $('panel').hidden = false;
  const m = bundle.methods, doi = c => `${esc(c.ref)} <a href="https://doi.org/${esc(c.doi)}" target="_blank" rel="noopener noreferrer">doi:${esc(c.doi)}</a>`;
  const progs = Object.entries(bundle.programs || {});
  const steps = m && Array.isArray(m.steps) ? `<ol class="tv-steps">${m.steps.map(s => `<li><strong>${esc(s.title)}</strong>${s.program ? ` <span class="muted">· ${esc(s.program)}${s.version ? ' ' + esc(s.version) : ''}</span>` : ''}
      <div class="small">${esc(s.text)}</div>${(s.cite || []).length ? `<div class="small muted">Cite: ${s.cite.map(doi).join('; ')}</div>` : ''}</li>`).join('')}</ol>`
    : `<p class="small">This copy of the tree was exported before the steps were recorded in the file. Model: ${esc(bundle.model || 'not recorded')}.</p>
       ${progs.length ? `<ul class="small">${progs.map(([k, v]) => `<li>${esc(k)}: ${esc(v)}</li>`).join('')}</ul>` : ''}`;
  const aln = bundle.alignment && bundle.alignment.about ? `<p class="small"><strong>The alignment.</strong> ${esc(bundle.alignment.about)} ${esc(fmtN(bundle.alignment.sequences))} sequences, ${esc(fmtN(bundle.alignment.columns))} columns. Select tips and press "Alignment" to see it.</p>` : '';
  const cmds = m && (m.commands || []).length ? `<details class="small"><summary>The exact commands (${m.commands.length})</summary><pre class="tv-cmds">${m.commands.map(esc).join('\n')}</pre></details>` : '';
  $('panelBody').innerHTML = `<h2>How this tree was made</h2>${steps}${aln}${cmds}
    ${m && m.about ? `<p class="small muted">${esc(m.about)}</p>` : ''}
    <p class="small">${m && m.script ? `<a href="${esc(m.script)}" target="_blank" rel="noopener noreferrer">The build script ↗</a> · ` : ''}<a href="${esc(bundle.source)}" target="_blank" rel="noopener noreferrer">All the tree's files ↗</a></p>
    ${(bundle.credits || []).length ? `<h3>Credits</h3><ul class="small">${bundle.credits.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}`;
  $('panelBody').scrollTop = 0;
}
function openSupportPanel(d) {
  openTip = null; openClade = null; setUrl();
  $('panel').hidden = false;
  $('panelBody').innerHTML = T.supportHtml(viewer, d, { tips, review, bundle, acc })
    + (bundle.clock ? T.ageHtml(d, bundle.clock, ingroupNode()) : '')
    + `<p class="small" style="margin-top:12px"><button type="button" class="secondary" id="toClade">Open this clade's tips</button></p>`;
  $('panelBody').querySelectorAll('[data-goto]').forEach(a => a.addEventListener('click', ev => { ev.preventDefault(); openTipPanel(a.dataset.goto); }));
  $('toClade').addEventListener('click', () => openCladePanel(viewer.getDescendantLeafIds(d), d));
}
// Colour zones: a band behind a clade, kept in this browser only.
function zoneControls(leafIds) {
  const key = [...leafIds].sort().join('|'); const z = zones.find(x => [...x.ids].sort().join('|') === key);
  return `<h3>Colour zone</h3><div class="tv-zone">
    <input type="text" id="zoneLabel" maxlength="60" placeholder="Label, e.g. sect. Celluloderma" value="${z ? esc(z.label) : ''}" />
    <span class="tv-swatches">${T.ZONE_COLORS.map(c => `<button type="button" class="tv-swatch${z && z.color === c ? ' on' : ''}" data-color="${c}" style="background:${c}" aria-label="Colour ${c}"></button>`).join('')}</span>
    ${z ? '<button type="button" class="secondary" id="zoneRemove">Remove colour</button>' : ''}</div>
    <p class="small muted">Pick a colour to shade this clade. Saved in this browser only.</p>`;
}
function wireZoneControls(leafIds) {
  const key = [...leafIds].sort().join('|');
  const save = () => { T.saveZones(meta.series || treeId, zones); T.applyZones(viewer, zones); };
  $('panelBody').querySelectorAll('.tv-swatch').forEach(b => b.addEventListener('click', () => {
    let z = zones.find(x => [...x.ids].sort().join('|') === key);
    if (!z) { z = { id: 'z' + Date.now().toString(36), ids: leafIds.slice() }; zones.push(z); }
    z.color = b.dataset.color; z.label = $('zoneLabel').value.trim();
    $('panelBody').querySelectorAll('.tv-swatch').forEach(x => x.classList.toggle('on', x === b)); save();
  }));
  $('zoneLabel').addEventListener('change', () => { const z = zones.find(x => [...x.ids].sort().join('|') === key); if (z) { z.label = $('zoneLabel').value.trim(); save(); } });
  if ($('zoneRemove')) $('zoneRemove').addEventListener('click', () => { zones = zones.filter(x => [...x.ids].sort().join('|') !== key); save(); $('zoneRemove').remove(); $('panelBody').querySelectorAll('.tv-swatch').forEach(x => x.classList.remove('on')); });
}
// The auto-colour button is a switch: it reads "Remove …" while its zones are drawn.
function autoLabel() {
  const what = (bundle.sections || []).length ? 'sections' : 'main clades';
  const on = zones.some(z => z.auto);
  $('autoZones').textContent = on ? `Remove ${what} colours` : `Colour ${what}`;
  $('autoZones').setAttribute('aria-pressed', on ? 'true' : 'false');
}
function autoColour() {
  if (zones.some(z => z.auto)) {           // second press: take the automatic zones off, keep any drawn by hand
    zones = zones.filter(z => !z.auto);
    T.saveZones(meta.series || treeId, zones); T.applyZones(viewer, zones); autoLabel();
    if (!$('panel').hidden && $('panelBody').querySelector('h2') && $('panelBody').querySelector('h2').textContent === 'Colour zones') $('panel').hidden = true;
    return;
  }
  const { zones: auto, notes } = T.autoZones(viewer, bundle, tips, ingroupNode());
  zones = zones.filter(z => !z.auto).concat(auto);
  T.saveZones(meta.series || treeId, zones); T.applyZones(viewer, zones); autoLabel();
  $('panel').hidden = false; openTip = null; setUrl();
  $('panelBody').innerHTML = `<h2>Colour zones</h2><p class="small">${auto.length} zone${auto.length === 1 ? '' : 's'} drawn.</p><ul class="small">${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>
    ${(bundle.sections || []).length ? `<p class="small"><a href="${esc(bundle.sections[0].url)}" target="_blank" rel="noopener noreferrer">The classification used ↗</a></p>` : ''}
    <p class="small muted">Press the same button again to take these colours off. To colour any other clade, click its branching point and pick a colour. "Clear colours" removes them all.</p>`;
}
function overview() {
  OV.openOverview({
    from: ingroupNode() || T.rootOf(), tips, review, zones, grouped: $('group').checked, colors: COLORS, colorOf: stateOf,
    supportOf: n => T.supportOf(viewer, n), papers: bundle.papers || {}, loci: bundle.loci || [], acc, provShort: PROV_SHORT,
    ageHtml: bundle.clock ? n => (T.nodeDepth(n) < 0.0005 ? '<h3>Approximate age</h3><p class="small muted">Too young to date from ITS: its sequences are identical or nearly so.</p>' : T.ageHtml(n, bundle.clock, ingroupNode())) : null,
    onGoTip: id => { OV.closeOverlays(); openTipPanel(id); },
  });
  $('ovlLegend').innerHTML = `<span><b>Tips:</b></span>${[['review', 'needs review'], ['agrees', 'tree agrees'], ['documented', 'type or published'], ['use', 'you: use it']].map(([k, l]) => `<span><span class="tv-dot" style="background:${COLORS[k]}"></span>${l}</span>`).join('')}
    <span style="margin-left:10px"><b>Collected in:</b></span>${Object.entries(OV.REGIONS).map(([r, v]) => `<span><span class="tv-dot" style="background:${v.color}"></span>${esc(r)}</span>`).join('')}`;
}
// "Show in the tree" from the clade card: close the windows, unfold the clade if it was a triangle, open its review panel.
function showCladeInTree(node) {
  OV.closeOverlays();
  const ids = []; const walk = n => { if (n.children && n.children.length) n.children.forEach(walk); else ids.push(T.idOf(n)); }; walk(node);
  revealTip(ids[0]);
  openCladePanel(ids, node);
  scrollToTip(ids[0]);
}

// The genus as drawn: the smallest clade holding (nearly) every ingroup tip (the outgroup and labelled neighbours fall outside).
function ingroupNode() {
  const any = window.d3v7.select('#tree-container g.node').datum(); if (!any) return null;
  let root = any; while (root.parent) root = root.parent;
  const idOf = d => (d.data && (d.data.__original_name || d.data.name)) || d.name;
  const count = new Map();
  const walk = n => { let c = 0; if (n.children && n.children.length) for (const k of n.children) c += walk(k); else c = (tips[idOf(n)] || {}).role === 'ingroup' ? 1 : 0; count.set(n, c); return c; };
  const total = walk(root); if (total < 3) return null;
  let node = root;
  // Allow a few strays (a misnamed tip from another genus) to sit outside: follow the child holding at least 95%.
  for (;;) { const k = (node.children || []).find(c => count.get(c) >= 0.95 * total); if (!k || !(k.children && k.children.length)) break; node = k; }
  return node === root ? null : node;
}
function spreadIngroup() { const n = ingroupNode(); if (n) viewer.stretchCladeToWidth(n); }

// ------------------------------------------------------------------ added sequences
// Sequences people send from this page go to the analysis computer as an ordinary placement job that names this tree.
// When the result comes back with the spot EPA-ng chose (tree_position), the sequence is drawn there as a new tip.
const tipIdFor = (job, label) => `added_${job}_${String(label).replace(/[^A-Za-z0-9_.-]+/g, '_')}`.slice(0, 80);
async function loadAdded() {
  try { addedJobs = (await api(`trees/${encodeURIComponent(treeId)}/added`)).jobs || []; } catch { addedJobs = []; }
}
// The tree as drawn: the reference tree, plus every placed sequence when "show added sequences" is ticked.
function treeNewick() {
  for (const id of Object.keys(tips)) if (tips[id].provenance === 'added') delete tips[id];
  extraAln.clear();
  const pl = [];
  for (const j of addedJobs) for (const q of (j.result && j.result.queries) || []) {
    if (!q.tree_position) continue;
    const id = tipIdFor(j.id, q.label);
    tips[id] = { id, name: q.label, provenance: 'added', role: 'added', source: 'added', job: j.id, q, result: j.result, jobInfo: j };
    if (q.tree_position.aligned_sequence) extraAln.set(id, { sequence: q.tree_position.aligned_sequence.toLowerCase(), alignment_sha256: q.tree_position.alignment_sha256 });
    pl.push({ id, position: q.tree_position });
  }
  const show = !$('showAdded') || $('showAdded').checked;
  if (!pl.length || !show) { drawnNewick = bundle.newick; addedNote = ''; return bundle.newick; }
  const g = graftPlacements(bundle.newick, pl);
  for (const m of g.missed) { tips[m.id].missed = m.why; }
  for (const id of Object.keys(tips)) if (tips[id].provenance === 'added' && tips[id].missed) delete tips[id];
  addedNote = g.missed.length ? `${g.missed.length} added sequence${g.missed.length > 1 ? 's' : ''} could not be drawn: ${g.missed.map(m => m.why).join('; ')}` : '';
  drawnNewick = g.newick;
  return g.newick;
}
// Redraw only when the set of drawn sequences changed.
async function redrawIfChanged() {
  const before = drawnNewick, next = drawnTree();
  if (next === before) return;
  await viewer.render(next, {});
  installMenu();
  order = viewer.getVisibleTipOrder();
  relabel(); setTypeMarks();
  if ($('group').checked) T.setGrouped(viewer, true, tips, review);
  if (zones.length) T.applyZones(viewer, zones);
  afterLayout();
}
let pollTimer = null;
function pollAdded() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    await loadAdded();
    await redrawIfChanged();
    if ($('panel').dataset.view === 'add') renderAddPanel();
    if (addedJobs.some(j => !j.result && ['waiting', 'claimed', 'running'].includes(j.status))) pollAdded();
  }, 20000);
}
const STATUS_WORDS = { waiting: 'waiting for the analysis computer', claimed: 'collected by the analysis computer', running: 'running', done: 'done', failed: 'failed', cancelled: 'cancelled' };
function renderAddPanel() {
  openTip = null; openClade = null; setUrl();
  $('panel').hidden = false; $('panel').dataset.view = 'add';
  const genus = bundle.genus;
  const list = addedJobs.length ? `<h3>Sequences you have added to this tree</h3><ul class="small tv-added">${addedJobs.map(j => {
    const qs = (j.result && j.result.queries) || [];
    const drawn = qs.filter(q => tips[tipIdFor(j.id, q.label)]);
    return `<li><a href="/explorer/placement/#job-${j.id}">Job #${j.id}</a>${j.title ? ` ${esc(j.title)}` : ''}${j.submitted_by ? ` <span class="muted">(${esc(j.submitted_by)})</span>` : ''}: ${esc(STATUS_WORDS[j.status] || j.status)}
      <div>${j.labels.map(l => { const id = tipIdFor(j.id, l); return tips[id] ? `<a href="#" data-goto="${esc(id)}">★ ${esc(l)}</a>` : esc(l); }).join(', ')}</div>
      ${j.result && drawn.length < qs.length ? `<div class="muted">${qs.length - drawn.length} not drawn: ${qs.some(q => !q.tree_position) ? 'the result has no tree position (an engine before 0.13, or the sequence was not placed on this genus\'s tree)' : 'see the note at the top'}.</div>` : ''}</li>`;
  }).join('')}</ul>` : '';
  $('panelBody').innerHTML = `<h2>Add sequences to this tree</h2>
    <p class="small">Paste one or more ITS sequences (FASTA), iNaturalist observation numbers or links, or GenBank accession numbers. They go to the analysis computer, which places each one on this <em>${esc(genus)}</em> tree with EPA-ng (the same run as the placement page), then they appear here as <strong style="color:${COLORS.added}">★ magenta tips</strong>. It usually takes a few minutes; this page checks every 20 seconds.</p>
    ${me.role === 'observer' ? '<p class="small muted">Observers can look but not add sequences.</p>' : `
    <textarea id="addSeqsText" rows="7" placeholder=">my_collection_1&#10;ACGT…&#10;&#10;or: 401480266, OR238881"></textarea>
    <input type="text" id="addTitle" maxlength="200" placeholder="Optional title, e.g. Oregon collections 2026" />
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button type="button" id="addSubmit">Place on this tree</button></div>
    <p class="small" id="addMsg"></p><div id="addNotes"></div>`}
    ${addedNote ? `<p class="small tv-red">${esc(addedNote)}</p>` : ''}
    ${list}
    <p class="small muted">Only you (and the owner) see the sequences you add. They are drawn on top of the reference tree, which is not changed: the tree file and every reviewer's answers stay as they are. <a href="${DOCS}#placement" target="_blank" rel="noopener">How placement works</a>.</p>`;
  $('panelBody').querySelectorAll('[data-goto]').forEach(a => a.addEventListener('click', ev => { ev.preventDefault(); openTipPanel(a.dataset.goto); }));
  if (me.role === 'observer') return;
  $('addSubmit').addEventListener('click', submitAdded);
}
const getJson = async u => { const r = await fetch(u, { headers: { Accept: 'application/json' } }); if (!r.ok) throw new Error(`${new URL(u).host} answered HTTP ${r.status}`); return r.json(); };
const getText = async u => { const r = await fetch(u); if (!r.ok) throw new Error(`${new URL(u).host} answered HTTP ${r.status}`); return r.text(); };
async function submitAdded() {
  const btn = $('addSubmit'); btn.disabled = true;
  try {
    let text = $('addSeqsText').value;
    if (needsLookup(text)) {
      $('addMsg').textContent = 'Looking up the records on iNaturalist and GenBank…';
      const r = await resolveSources(text, { getJson, getText });
      $('addNotes').innerHTML = (r.notes.length ? `<ul class="small">${r.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '')
        + (r.problems.length ? `<p class="small"><strong>Not found or not usable:</strong></p><ul class="small">${r.problems.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '');
      if (r.fasta) $('addSeqsText').value = text = r.fasta;
      if (r.problems.length) { $('addMsg').textContent = 'Some records could not be used (listed below). Check the sequences above, then press the button again.'; return; }
    }
    const { queries, errors } = parseQueries(text);
    if (errors.length) { $('addMsg').textContent = errors.slice(0, 3).join('; '); return; }
    const r = await post('placement/jobs', { genus: bundle.genus, title: $('addTitle').value.trim() || null, sequences_text: text, review_tree: { id: treeId } });
    $('addMsg').textContent = `Sent as job #${r.id} (${queries.length} sequence${queries.length === 1 ? '' : 's'}). They will appear on the tree when the analysis computer has placed them.`;
    $('addSeqsText').value = '';
    await loadAdded(); renderAddPanel(); pollAdded();
  } catch (e) { $('addMsg').textContent = e.message + (Array.isArray(e.detail) ? ': ' + e.detail.join('; ') : ''); }
  finally { if ($('addSubmit')) $('addSubmit').disabled = false; }
}
const pct = x => `${(100 * x).toFixed(x >= 0.995 || x < 0.01 ? 1 : 0)}%`;
function openAddedPanel(id, scroll = true) {
  openTip = null; openClade = null; setUrl();
  const t = tips[id], q = t.q, p = q.tree_position, r = t.result;
  $('panel').hidden = false; $('panel').dataset.view = 'added';
  const PROV = { type_material: 'type specimen', published: 'published study', expert_vouchered: 'expert, with voucher', expert_unvouchered: 'expert, no voucher', sequence_derived: 'named from the sequence itself', unknown: 'unknown' };
  $('panelBody').innerHTML = `<h2>★ ${esc(q.label)}</h2>
    <div class="small">Added sequence · <a href="/explorer/placement/#job-${t.job}">job #${t.job}</a> · ${esc(t.jobInfo.submitted_at.slice(0, 10))}</div>
    <div class="tv-assess provisional"><strong>${esc(VERDICTS[q.verdict] || q.verdict)}.</strong> ${esc(q.verdict_reason)}</div>
    <h3>Where it sits</h3>
    <p class="small">EPA-ng put it on the branch shown, ${esc(String(p.pendant_length.toFixed(4)))} substitutions per site out from the tree (<a href="${DOCS}#placement" target="_blank" rel="noopener">pendant length</a>), with <strong>${pct(p.lwr)}</strong> of the placement weight on that spot (<a href="${DOCS}#placement" target="_blank" rel="noopener">likelihood weight ratio</a>). ${p.lwr < 0.5 ? 'Under half: other nearby branches fit almost as well, which is normal among nearly identical references.' : ''}</p>
    ${p.tree_sha256 !== bundle.tree_sha256 ? '<p class="small tv-red">The engine placed it on a different build of this genus\'s tree; it is drawn on the matching branch of this one.</p>' : ''}
    <p class="small"><button type="button" class="secondary tv-inline" id="alnNear">Show its alignment with its neighbours</button></p>
    <h3>Evidence</h3>
    <ul class="small">${q.evidence.map(e => `<li><strong>${esc(e.method)}</strong>: ${esc(e.result)}${e.explanation_url ? ` <a href="${esc(e.explanation_url)}" target="_blank" rel="noopener">what this means</a>` : ''}</li>`).join('')}</ul>
    ${q.nearest.length ? `<h3>Nearest reference names</h3><p class="small muted">Only names backed by independent evidence count as support.</p>
      <table class="small"><thead><tr><th>Name</th><th>Record</th><th>Identity</th><th>Name rests on</th><th>Support?</th></tr></thead><tbody>
      ${q.nearest.slice(0, 12).map(n => `<tr><td><em>${esc(n.name)}</em></td><td>${tips[n.accession] ? `<a href="#" data-goto="${esc(n.accession)}">${esc(n.accession)}</a>` : esc(n.accession)}</td>
        <td>${typeof n.identity === 'number' ? (100 * n.identity).toFixed(2) + '%' : ''}</td><td>${esc(PROV[n.provenance] || n.provenance)}</td><td>${n.counts_as_support ? 'yes' : 'no'}</td></tr>`).join('')}</tbody></table>` : ''}
    <p class="small muted">Engine ${esc(r.engine.name)} ${esc(r.engine.version)} · reference set ${esc(r.reference_set.genus)} ${esc(r.reference_set.version)} · result <code>${esc(String(r.sha256 || '').slice(0, 16))}</code>. <a href="/explorer/placement/#job-${t.job}">Full result, methods and credits</a>.</p>`;
  $('panelBody').querySelectorAll('[data-goto]').forEach(a => a.addEventListener('click', ev => { ev.preventDefault(); openTipPanel(a.dataset.goto); }));
  $('alnNear').addEventListener('click', () => showAlignment(neighbourTips(id), id));
  if (scroll) scrollToTip(id);
}

// ------------------------------------------------------------------ alignment view
// A tip's neighbours: the smallest clade around it with at least 6 tips (at most 120, the nearest in tree order).
function neighbourTips(id) {
  const root = T.rootOf(); if (!root) return [id];
  let leaf = null; const find = n => { if (leaf) return; if (!(n.children && n.children.length)) { if (T.idOf(n) === id) leaf = n; } else n.children.forEach(find); }; find(root);
  let node = leaf;
  while (node && node.parent && viewer.getDescendantLeafIds(node).length < 6) node = node.parent;
  let ids = node ? viewer.getDescendantLeafIds(node) : [id];
  if (ids.length > 120) { const o = order.filter(x => ids.includes(x)); const i = Math.max(0, o.indexOf(id)); ids = o.slice(Math.max(0, i - 60), i + 60); }
  return ids;
}
function showAlignment(ids, preferred = null) {
  const declared = bundle.alignment && bundle.alignment.sha256;
  if (!declared && !(meta.alignment && meta.alignment.sha256)) {
    $('panel').hidden = false; $('panel').dataset.view = 'aln';
    $('panelBody').innerHTML = `<h2>No alignment for this tree yet</h2><p class="small">The alignment file has not been uploaded beside this tree. ${me.role === 'owner'
      ? 'Upload it on the <a href="/explorer/admin/">set-up page</a> ("Reviewer trees", <em>add alignment</em>): it is the <code>.alignment.fasta.gz</code> file the exporter writes next to the tree file.'
      : 'The owner adds it on the set-up page.'}</p>`;
    return;
  }
  const tipsWanted = ids.filter(x => tips[x]).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  openAlignment({ treeId, expected: declared || null, recorded: meta.alignment && meta.alignment.sha256, embedded: bundle.alignment && bundle.alignment.data_gz_base64,
    tips: tipsWanted, order, preferred,
    labelOf: id => { const t = tips[id] || {}; return t.provenance === 'added' ? `★ ${t.name} (added, job #${t.job})` : `${acc(id)} ${t.name || ''} · ${PROV_SHORT[t.provenance] || t.provenance || ''}`; },
    extra: extraAln, onError: showError });
}
// Right-click menu: "Show alignment" on every tip and branching point (the selection when there is one).
function installMenu() {
  if (!viewer || !viewer.tree) return;
  const target = node => {
    const sel = typeof viewer.getSelectedTipNames === 'function' ? viewer.getSelectedTipNames() : [];
    if (sel.length >= 2) return { ids: sel, what: 'selected' };
    const leaf = !(node.children && node.children.length);
    if (leaf) { const id = T.idOf(node); return { ids: neighbourTips(id), what: 'around this tip', preferred: id }; }
    return { ids: viewer.getDescendantLeafIds(node), what: 'in this clade' };
  };
  viewer.tree.traverse_and_compute(n => {
    if (n.__mvAln) return; n.__mvAln = true;
    n.menu_items = n.menu_items || [];
    n.menu_items.unshift([node => { const t = target(node); return `Show alignment (${fmtN(t.ids.length)} tips ${t.what})`; },
      node => { const t = target(node); showAlignment(t.ids, t.preferred || null); }, () => true, false, true]);
  });
}
// Type specimens get Alan's type badge in the alignment view.
function setTypeMarks() {
  const records = {};
  for (const [id, t] of Object.entries(tips)) if (t.provenance === 'type') records[id.split('.')[0].toUpperCase()] = { status: (bundle.papers && bundle.papers[id] && bundle.papers[id].type) || 'type' };
  window.TYPE_SPECIMENS = { names: {}, records };
}

// ------------------------------------------------------------------ my version
// A person's own version of this tree (explorer/contract/treeversion.js): tips left out, renamed, their own outgroup.
// Saved on the server for them alone; the master tree, the answers and other people's versions never change. Views:
// 'marked' (the master tree, left-out tips grey), 'pruned' (only the kept tips, master branch lengths and support) and
// 'rebuilt' (the tree the analysis computer inferred again from the kept tips).
let versions = [], ver = null, verView = 'marked', verReady = true, verCanRebuild = false, verMsg = '', verQueue = Promise.resolve();
const rebuiltCache = new Map();      // rebuild id -> full result
let verPoll = null;
const verKey = () => `mv-tree-version:${meta.series || treeId}`;
const masterIds = () => bundle.tips.map(t => t[0]);
const verPath = (rest = '') => `trees/${encodeURIComponent(treeId)}/versions${rest}`;
const fmtWhen = s => s ? new Date(s).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';

async function loadVersions() {
  try {
    const r = await api(verPath());
    versions = r.versions; verCanRebuild = !!r.can_rebuild; verReady = true;
  } catch (e) { versions = []; verReady = false; verMsg = String(e.message || e); }
  const want = Number(localStorage.getItem(verKey()) || 0);
  ver = versions.find(v => v.id === want) || null;
  if (!ver) verView = 'marked';
}
// The newest finished rebuild of the open version, and whether it is from the version's current tips and root.
function verRebuild() {
  if (!ver) return null;
  const done = (ver.rebuilds || []).filter(r => r.status === 'done');
  const r = done.find(x => x.topology_sha256 === ver.topology_sha256) || done[0] || null;
  return r ? { ...r, current: r.topology_sha256 === ver.topology_sha256 } : null;
}
function drawnTree() {
  const base = treeNewick();                 // keeps the added sequences up to date (drawn on the master view only)
  if (!ver || verView === 'marked') return base;
  if (verView === 'rebuilt') {
    const rb = verRebuild(), full = rb && rebuiltCache.get(rb.id);
    if (full) { drawnNewick = full.newick; return full.newick; }
    verView = 'pruned';
  }
  try { drawnNewick = versionNewick(bundle.newick, masterIds(), ver.state).newick; }
  catch (e) { verView = 'marked'; showError(e); return base; }
  return drawnNewick;
}
async function setVerView(view) {
  if (view === 'rebuilt') {
    const rb = verRebuild(); if (!rb) return;
    if (!rebuiltCache.has(rb.id)) rebuiltCache.set(rb.id, (await api(verPath(`/${ver.id}/rebuilds/${rb.id}`))).result);
  }
  verView = view;
  await redrawIfChanged();
  relabel(); renderVerBar();
}
function openVersion(v) {
  ver = v; verView = 'marked';
  if (v) localStorage.setItem(verKey(), String(v.id)); else localStorage.removeItem(verKey());
  redrawIfChanged().then(() => { relabel(); renderVerBar(); });
}

// Every change is saved at once, one after another, from the newest saved state.
function changeVersion(fn, what = 'Saved') {
  if (!ver) return;
  const v = ver;
  const next = normaliseState(fn(structuredClone(v.state)));
  const errors = validateState(next, masterIds());
  if (errors.length) { verMsg = errors.join('; '); renderVerBar(); return; }
  const before = v.state; v.state = next;          // show it at once; put it back if the save fails
  relabel(); if (verView !== 'marked') redrawIfChanged().then(relabel);
  verMsg = 'Saving…'; renderVerBar();
  verQueue = verQueue.then(async () => {
    try {
      const r = await post(verPath(`/${v.id}/save`), { base: v.save_id, state: next });
      if (r.saved) { v.save_id = r.save_id; v.sha256 = r.sha256; v.topology_sha256 = r.topology_sha256; v.saved_at = new Date().toISOString(); v.saves++; }
      verMsg = `${what} ✓`;
    } catch (e) {
      v.state = before; relabel(); if (verView !== 'marked') await redrawIfChanged();
      verMsg = `Not saved: ${e.message || e}`;
    }
    renderVerBar();
    if (openTip && !$('panel').hidden && $('panel').dataset.view === 'tip') openTipPanel(openTip, false);
    else if (lastCladeArgs && !$('panel').hidden && $('panel').dataset.view === 'clade') openCladePanel(...lastCladeArgs);
  });
}
const without = (list, ids) => { const s = new Set(ids); return list.filter(x => !s.has(x)); };
const masterOutgroup = () => (bundle.outgroups || []).map(o => String(o).replace(/^genbank:/, '')).filter(id => tips[id]);

function verTipHtml(id) {
  if (!ver || !tips[id] || tips[id].provenance === 'added') return '';
  const s = ver.state, out = s.drop.includes(id), og = s.outgroup.includes(id);
  return `<div class="tv-ver small"><strong>Your version "${esc(ver.name)}"</strong>${out ? ' · <em>left out</em>' : ''}${og ? ' · <em>your outgroup</em>' : ''}<br>
    <button type="button" class="secondary tv-inline" id="verDrop">${out ? 'Put it back in my version' : 'Leave out of my version'}</button>
    ${out ? '' : `<button type="button" class="secondary tv-inline" id="verOg">${og ? 'Remove from my outgroup' : 'Add to my outgroup'}</button>`}
    <span class="tv-zone" style="margin-top:6px"><input id="verRename" value="${esc(s.rename[id] || '')}" placeholder="Your name for this tip (master: ${esc(tips[id].name || '')})" maxlength="120" aria-label="Your name for this tip" />
    <button type="button" class="secondary tv-inline" id="verRenameBtn">Rename in my version</button></span></div>`;
}
function wireVerTip(id) {
  if (!$('verDrop')) return;
  $('verDrop').addEventListener('click', () => changeVersion(s => { if (s.drop.includes(id)) s.drop = without(s.drop, [id]); else { s.drop.push(id); s.outgroup = without(s.outgroup, [id]); } return s; },
    ver.state.drop.includes(id) ? 'Put back' : 'Left out'));
  if ($('verOg')) $('verOg').addEventListener('click', () => changeVersion(s => { s.outgroup = s.outgroup.includes(id) ? without(s.outgroup, [id]) : [...s.outgroup, id]; return s; }, 'Outgroup saved'));
  const rn = () => changeVersion(s => { const v = $('verRename').value.trim(); if (v && v !== tips[id].name) s.rename[id] = v; else delete s.rename[id]; return s; }, 'Renamed');
  $('verRenameBtn').addEventListener('click', rn);
  $('verRename').addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); rn(); } });
}
function verCladeHtml(leafIds) {
  const ids = leafIds.filter(id => tips[id] && tips[id].provenance !== 'added');
  if (!ver) return `<p class="small muted">Want a tree of just this clade, with your own outgroup and names? <a href="#" id="verStartHere">Start your own version</a> (only you see it; the master tree stays as it is).</p>`;
  const s = ver.state, out = ids.filter(id => s.drop.includes(id)).length;
  const og = s.outgroup.length ? 'your outgroup' : 'the master tree\'s outgroup';
  return `<div class="tv-ver small"><strong>Your version "${esc(ver.name)}"</strong>: ${fmtN(ids.length - out)} of these ${fmtN(ids.length)} tips are in it.<br>
    <button type="button" class="secondary tv-inline" id="verKeep" title="Leave out every tip outside this clade, except ${og}">Keep only this clade (and ${og})</button>
    ${out < ids.length ? '<button type="button" class="secondary tv-inline" id="verDropClade">Leave this clade out</button>' : ''}
    ${out ? '<button type="button" class="secondary tv-inline" id="verBack">Put this clade back</button>' : ''}
    <button type="button" class="secondary tv-inline" id="verOgClade" title="Root your version on this clade">Make this clade my outgroup</button></div>`;
}
function wireVerClade(leafIds) {
  const ids = leafIds.filter(id => tips[id] && tips[id].provenance !== 'added');
  if ($('verStartHere')) $('verStartHere').addEventListener('click', ev => { ev.preventDefault(); renderVersionsPanel(); });
  if (!ver) return;
  const inside = new Set(ids);
  $('verKeep').addEventListener('click', () => changeVersion(s => {
    const og = new Set(s.outgroup.length ? s.outgroup : masterOutgroup());
    if (!s.outgroup.length) s.outgroup = [...og].filter(id => !inside.has(id));
    s.drop = masterIds().filter(id => !inside.has(id) && !og.has(id)); return s;
  }, `Kept this clade (${fmtN(ids.length)} tips)`));
  if ($('verDropClade')) $('verDropClade').addEventListener('click', () => changeVersion(s => { s.drop = [...s.drop, ...ids]; s.outgroup = without(s.outgroup, ids); return s; }, `Left out ${fmtN(ids.length)} tips`));
  if ($('verBack')) $('verBack').addEventListener('click', () => changeVersion(s => { s.drop = without(s.drop, ids); return s; }, 'Put back'));
  $('verOgClade').addEventListener('click', () => changeVersion(s => { s.outgroup = ids.slice(); s.drop = without(s.drop, ids); return s; }, 'Outgroup saved'));
}

// The bar under the tools while a version is open.
function renderVerBar() {
  const bar = $('verBar'); if (!bar) return;
  if (!ver) { bar.hidden = true; return; }
  const c = versionCounts(ver.state), kept = masterIds().length - c.drop, rb = verRebuild();
  const pending = (ver.rebuilds || []).find(r => ['waiting', 'claimed', 'running'].includes(r.status));
  bar.hidden = false;
  bar.innerHTML = `<strong>Your version "${esc(ver.name)}"</strong> · ${fmtN(kept)} of ${fmtN(masterIds().length)} tips kept · ${fmtN(c.rename)} renamed · ${c.outgroup ? `your outgroup: ${fmtN(c.outgroup)} tip${c.outgroup > 1 ? 's' : ''}` : 'master outgroup'}
    <span class="muted">${esc(verMsg)}</span>
    <span class="tv-views" role="group" aria-label="What to draw">
      <label><input type="radio" name="verView" value="marked" ${verView === 'marked' ? 'checked' : ''}/> master tree, yours marked</label>
      <label title="Only your tips. Branch lengths and support are the master tree's"><input type="radio" name="verView" value="pruned" ${verView === 'pruned' ? 'checked' : ''}/> your tips only (pruned)</label>
      ${rb ? `<label title="The tree the analysis computer inferred from your tips"><input type="radio" name="verView" value="rebuilt" ${verView === 'rebuilt' ? 'checked' : ''}/> rebuilt${rb.current ? '' : ' (earlier tips)'}</label>` : ''}
    </span>
    <button type="button" class="secondary tv-inline" id="verDl">Download my version</button>
    <button type="button" class="secondary tv-inline" id="verRb">${pending ? `Rebuild: ${esc(STATUS_WORDS[pending.status] || pending.status)}…` : rb && rb.current ? 'Rebuilt ✓' : 'Rebuild my version'}</button>
    <button type="button" class="secondary tv-inline" id="verAll">My versions</button>
    <button type="button" class="secondary tv-inline" id="verClose" title="Back to the master tree alone; your version stays saved">Close</button>`;
  bar.querySelectorAll('input[name=verView]').forEach(r => r.addEventListener('change', () => setVerView(r.value).catch(showError)));
  $('verDl').addEventListener('click', () => renderDownloadPanel());
  $('verRb').addEventListener('click', () => renderRebuildPanel());
  $('verAll').addEventListener('click', () => renderVersionsPanel());
  $('verClose').addEventListener('click', () => openVersion(null));
}

function renderVersionsPanel(note = '') {
  openTip = null; setUrl();
  $('panel').hidden = false; $('panel').dataset.view = 'versions';
  if (!verReady) { $('panelBody').innerHTML = `<h2>My versions</h2><p class="small">Not available yet: ${esc(verMsg)}</p>`; return; }
  $('panelBody').innerHTML = `<h2>My versions of this tree</h2>
    <p class="small">Your own copy of the tree: leave tips out, rename them, choose your own outgroup. <strong>Only you see it</strong>; the master tree,
      the reviewers' answers and other people's versions stay exactly as they are. Download it as a package for a paper, or have the analysis
      computer rebuild the tree from just your tips.</p>
    ${note ? `<div class="xp-msg info small">${esc(note)}</div>` : ''}
    ${versions.length ? `<ul class="tv-added small">${versions.map(v => { const c = versionCounts(v.state); return `<li>
      <strong>${esc(v.name)}</strong>${ver && ver.id === v.id ? ' <span class="pill agree">open</span>' : ''}<br>
      ${fmtN(masterIds().length - c.drop)} tips kept · ${fmtN(c.rename)} renamed · ${c.outgroup ? `${fmtN(c.outgroup)} outgroup tips` : 'master outgroup'} · saved ${esc(fmtWhen(v.saved_at))}
      ${(v.rebuilds || []).some(r => r.status === 'done') ? ' · rebuilt' : ''}<br>
      <button type="button" class="secondary tv-inline" data-open="${v.id}">${ver && ver.id === v.id ? 'Close' : 'Open'}</button>
      <button type="button" class="secondary tv-inline" data-copy="${v.id}">Copy</button>
      <button type="button" class="secondary tv-inline" data-ren="${v.id}">Rename</button>
      <button type="button" class="secondary tv-inline" data-del="${v.id}">Delete</button></li>`; }).join('')}</ul>` : '<p class="small muted">You have no versions of this tree yet.</p>'}
    <h3>Start a new version</h3>
    <div class="tv-zone"><input id="verNewName" maxlength="80" placeholder="A name, e.g. Section Hispidoderma for my paper" aria-label="Name of the new version" />
      <button type="button" id="verNew">Start</button></div>
    <p class="small muted">It starts as a copy of the whole master tree. Then click a branching point and choose <em>Keep only this clade</em>, or click tips
      to leave them out, rename them or add them to your outgroup. Every change is saved at once.</p>`;
  const body = $('panelBody');
  const create = async (payload, label) => {
    try {
      const r = await post(verPath(), payload);
      versions.push(r.version); openVersion(r.version); renderVersionsPanel(`${label} "${r.version.name}" is open. Click a branching point or a tip to change it.`);
    } catch (e) { renderVersionsPanel(`Not created: ${e.message || e}`); }
  };
  $('verNew').addEventListener('click', () => { const n = $('verNewName').value.trim(); if (n) create({ name: n }, 'Your version'); else $('verNewName').focus(); });
  $('verNewName').addEventListener('keydown', ev => { if (ev.key === 'Enter') $('verNew').click(); });
  body.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => { const v = versions.find(x => x.id === Number(b.dataset.open)); openVersion(ver && ver.id === v.id ? null : v); renderVersionsPanel(); }));
  body.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', () => { const v = versions.find(x => x.id === Number(b.dataset.copy)); create({ name: `${v.name} (copy)`.slice(0, 80), from: v.id }, 'The copy'); }));
  body.querySelectorAll('[data-ren]').forEach(b => b.addEventListener('click', () => {
    const v = versions.find(x => x.id === Number(b.dataset.ren));
    const li = b.closest('li');
    li.insertAdjacentHTML('beforeend', `<div class="tv-zone" style="margin-top:4px"><input maxlength="80" value="${esc(v.name)}" aria-label="New name" /><button type="button" class="secondary tv-inline">Save name</button></div>`);
    b.remove();
    const inp = li.querySelector('input'); inp.focus();
    li.querySelector('.tv-zone button').addEventListener('click', async () => {
      try { await post(verPath(`/${v.id}/save`), { base: v.save_id, name: inp.value }); await loadVersions(); renderVerBar(); renderVersionsPanel('Renamed.'); }
      catch (e) { renderVersionsPanel(`Not renamed: ${e.message || e}`); }
    });
  }));
  body.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => {
    const v = versions.find(x => x.id === Number(b.dataset.del));
    b.outerHTML = `<span class="small">Delete "${esc(v.name)}"? <button type="button" class="secondary tv-inline" data-sure="${v.id}">Yes, delete it</button></span>`;
    body.querySelector(`[data-sure="${v.id}"]`).addEventListener('click', async () => {
      try { await post(verPath(`/${v.id}/delete`), {}); versions = versions.filter(x => x.id !== v.id); if (ver && ver.id === v.id) openVersion(null); renderVersionsPanel(`Deleted "${v.name}".`); }
      catch (e) { renderVersionsPanel(`Not deleted: ${e.message || e}`); }
    });
  }));
}

function renderDownloadPanel() {
  const rb = verRebuild();
  $('panel').hidden = false; $('panel').dataset.view = 'verdl';
  $('panelBody').innerHTML = `<h2>Download your version</h2>
    <p class="small">A folder like <em>Download draft</em>, for your tips only: sequence table (with your names beside the master names), tree (Newick, NEXUS),
      alignment, methods with citations, figure, credits.</p>
    <h3>Pruned, not rebuilt</h3>
    <p class="small">Ready now. Your tips cut out of the master tree: branch lengths and support values are the master tree's, measured with every tip present.
      Good for a look or a draft; the package says so on its first line.</p>
    <p><button type="button" class="secondary" id="dlPruned">Download pruned version</button></p>
    <h3>Rebuilt</h3>
    ${rb ? `<p class="small">Rebuilt ${esc(fmtWhen(rb.result && rb.result.created_at))} by the analysis computer from ${fmtN(rb.result ? rb.result.tips : 0)} tips
      (model ${esc(rb.result ? rb.result.model : '')}).${rb.current ? '' : ' <strong>It is from an earlier set of tips or root</strong>: rebuild again to include your latest changes.'}
      Names you changed since are used as they are now (a rename needs no rebuild).</p>
      <p><button type="button" id="dlRebuilt">Download rebuilt version</button></p>`
    : `<p class="small">Not rebuilt yet. Press <em>Rebuild my version</em> to have the analysis computer infer the tree again from your tips alone; this is the version for a paper.</p>`}`;
  $('dlPruned').addEventListener('click', () => downloadVersion('pruned'));
  if ($('dlRebuilt')) $('dlRebuilt').addEventListener('click', () => downloadVersion('rebuilt'));
}
async function downloadVersion(kind) {
  const btn = $(kind === 'rebuilt' ? 'dlRebuilt' : 'dlPruned'), label = btn.textContent;
  btn.disabled = true; btn.textContent = 'Preparing…';
  try {
    if (verView !== kind) await setVerView(kind);       // the figure is the tree as drawn: draw the version first
    let rows = null, rb = null;
    if (kind === 'rebuilt') {
      const r = verRebuild(); rb = { id: r.id, created_at: r.result.created_at, ...rebuiltCache.get(r.id) };
      if (rb.alignment && rb.alignment.data_gz_base64) rows = await rowsFromGzBase64(rb.alignment.data_gz_base64);
    } else {
      const declared = bundle.alignment && bundle.alignment.sha256;
      if (declared || (meta.alignment && meta.alignment.sha256)) {
        try { rows = (await loadAlignment(treeId, declared || null, meta.alignment && meta.alignment.sha256, bundle.alignment && bundle.alignment.data_gz_base64)).rows; }
        catch (e) { console.warn('alignment not included:', e); }
      }
    }
    const vb = versionBundle(bundle, ver, rb);
    const pkg = await buildPackage({ bundle: vb, meta, tipOutcomes: answers.tips || {}, alignmentRows: rows, svg: treeSvg(), site: location.origin });
    const url = URL.createObjectURL(new Blob([await zip(pkg.files)], { type: 'application/zip' }));
    const a = document.createElement('a'); a.href = url; a.download = pkg.name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) { showError(e); }
  finally { btn.disabled = false; btn.textContent = label; }
}

function renderRebuildPanel(note = '') {
  $('panel').hidden = false; $('panel').dataset.view = 'rebuild';
  const kept = masterIds().length - ver.state.drop.length;
  const rbs = ver.rebuilds || [];
  const unsaved = verMsg === 'Saving…';
  const sameDone = rbs.find(r => r.topology_sha256 === ver.topology_sha256 && r.status === 'done');
  const sameOn = rbs.find(r => r.topology_sha256 === ver.topology_sha256 && ['waiting', 'claimed', 'running'].includes(r.status));
  const multi = Array.isArray(bundle.loci) && bundle.loci.length > 1;
  $('panelBody').innerHTML = `<h2>Rebuild "${esc(ver.name)}"</h2>
    ${note ? `<div class="xp-msg info small">${esc(note)}</div>` : ''}
    <p class="small">The analysis computer infers the tree again from your ${fmtN(kept)} tips alone, so branch lengths and support describe your tree, not the master's:</p>
    <ol class="tv-steps small">
      <li>It takes the alignment this tree was built from (${multi ? 'the trimmed, joined loci' : 'MAFFT, before trimming'}) and keeps the rows of your tips. Your sequences are <strong>not aligned again</strong>; columns that are now empty are removed.</li>
      ${multi ? '<li>Each locus stays its own partition, with its own model.</li>' : '<li>trimAl trims it the way the master tree was trimmed (-gappyout).</li>'}
      <li>IQ-TREE 3 picks the best model (ModelFinder) and builds the tree with 1000 ultrafast bootstraps and 1000 SH-aLRT tests, rooted on ${ver.state.outgroup.length ? 'your outgroup' : "the master tree's outgroup"}.</li>
      <li>The result comes back here with the alignment it used, the commands, and every program to cite.</li></ol>
    <p class="small muted">Your names are applied when you download, so renaming tips later needs no rebuild. Leaving out tips or changing the outgroup does.</p>
    ${!verCanRebuild ? '<p class="small"><strong>This site has no analysis computer set up</strong>, so it cannot rebuild trees.</p>'
      : kept < MIN_REBUILD_TIPS ? `<p class="small">Keep at least ${MIN_REBUILD_TIPS} tips to rebuild.</p>`
      : sameOn ? `<p class="small">A rebuild of exactly these tips and root is ${esc(STATUS_WORDS[sameOn.status] || sameOn.status)}.</p>`
      : sameDone ? '<p class="small">These tips and this root are already rebuilt: choose <em>rebuilt</em> in the bar to see it.</p>'
      : `<p><button type="button" id="rbGo" ${unsaved ? 'disabled' : ''}>Send to the analysis computer</button></p>`}
    ${rbs.length ? `<h3>Rebuilds of this version</h3><ul class="tv-added small">${rbs.map(r => `<li>#${r.id}, asked ${esc(fmtWhen(r.requested_at))}: <strong>${esc(STATUS_WORDS[r.status] || r.status)}</strong>
      ${r.status === 'failed' && r.detail ? `<br><span class="tv-red">${esc(r.detail.reason || '')}</span>` : ''}
      ${r.status === 'running' && r.detail && r.detail.note ? `<br><span class="muted">${esc(r.detail.note)}</span>` : ''}
      ${r.result ? `<br>${fmtN(r.result.tips)} tips · model ${esc(r.result.model)}${r.result.log_likelihood != null ? ` · log-likelihood ${esc(r.result.log_likelihood)}` : ''}${(r.result.warnings || []).length ? `<br><span class="muted">${r.result.warnings.map(esc).join('<br>')}</span>` : ''}` : ''}
      ${r.topology_sha256 !== ver.topology_sha256 ? '<br><span class="muted">from an earlier set of tips or root</span>' : ''}
      ${['waiting', 'claimed', 'running'].includes(r.status) ? `<br><button type="button" class="secondary tv-inline" data-cancel="${r.id}">Cancel</button>` : ''}</li>`).join('')}</ul>` : ''}`;
  if ($('rbGo')) $('rbGo').addEventListener('click', async () => {
    $('rbGo').disabled = true;
    try { await post(verPath(`/${ver.id}/rebuild`), {}); await refreshVersion(); renderRebuildPanel('Sent. The analysis computer collects it within a minute or two; this page checks every 30 seconds.'); pollRebuilds(); }
    catch (e) { renderRebuildPanel(`Not sent: ${e.message || e}`); }
  });
  $('panelBody').querySelectorAll('[data-cancel]').forEach(b => b.addEventListener('click', async () => {
    try { await post(verPath(`/${ver.id}/rebuilds/${b.dataset.cancel}/cancel`), {}); await refreshVersion(); renderRebuildPanel('Cancelled.'); }
    catch (e) { renderRebuildPanel(`Not cancelled: ${e.message || e}`); }
  }));
}
async function refreshVersion() {
  const id = ver && ver.id;
  await loadVersions();
  if (id) ver = versions.find(v => v.id === id) || null;
  renderVerBar();
}
function pollRebuilds() {
  clearInterval(verPoll);
  verPoll = setInterval(async () => {
    if (!ver) return clearInterval(verPoll);
    const was = (ver.rebuilds || []).map(r => r.status).join();
    try { await refreshVersion(); } catch { return; }
    if (!ver) return clearInterval(verPoll);
    if ((ver.rebuilds || []).map(r => r.status).join() !== was && $('panel').dataset.view === 'rebuild' && !$('panel').hidden) renderRebuildPanel();
    if (!(ver.rebuilds || []).some(r => ['waiting', 'claimed', 'running'].includes(r.status))) clearInterval(verPoll);
  }, 30000);
}

// ------------------------------------------------------------------ controls
function wire() {
  $('next').addEventListener('click', next);
  $('fit').addEventListener('click', () => viewer && viewer.fitToView());
  $('group').addEventListener('change', () => { if (!viewer) return; const n = T.setGrouped(viewer, $('group').checked, tips, review); $('groupN').textContent = $('group').checked ? `(${fmtN(n)})` : ''; order = viewer.getVisibleTipOrder(); });
  $('ages').addEventListener('change', () => viewer && T.drawAges($('ages').checked, bundle.clock, ingroupNode()));
  $('autoZones').addEventListener('click', () => viewer && autoColour());
  $('clearZones').addEventListener('click', () => { if (!viewer) return; zones = []; T.saveZones(meta.series || treeId, zones); T.applyZones(viewer, zones); autoLabel(); });
  $('overview').addEventListener('click', () => viewer && overview());
  $('ovlClose').addEventListener('click', () => OV.closeOverlays());
  OV.wireCladeCard({ onGoClade: showCladeInTree });
  wireGuide();
  $('guide').addEventListener('click', openGuide);
  $('ovlGuide').addEventListener('click', openGuide);
  $('ingroup').addEventListener('click', () => viewer && spreadIngroup());
  $('wide').addEventListener('click', () => viewer && viewer.stepHorizontalPercent(1));
  $('narrow').addEventListener('click', () => viewer && viewer.stepHorizontalPercent(-1));
  $('tree-container').addEventListener('dikarya:horizontal-width', ev => { $('widthPct').textContent = Math.round(ev.detail.percent) + '%'; });
  $('close').addEventListener('click', () => { $('panel').hidden = true; openTip = null; setUrl(); });
  $('labelsProv').addEventListener('change', () => viewer && relabel());
  $('addSeqs').addEventListener('click', () => viewer && renderAddPanel());
  $('showAdded').addEventListener('change', () => viewer && redrawIfChanged());
  $('pubBtn').addEventListener('click', () => viewer && downloadPublication());
  $('myVer').addEventListener('click', () => viewer && renderVersionsPanel());
  $('alnBtn').addEventListener('click', () => {
    if (!viewer) return;
    const sel = viewer.getSelectedTipNames();
    if (sel.length >= 2) return showAlignment(sel);
    $('panel').hidden = false; $('panel').dataset.view = 'aln';
    $('panelBody').innerHTML = `<h2>Show an alignment</h2><p class="small">Choose the tips first, then open the alignment:</p><ul class="small">
      <li><strong>Drag a box</strong> around tips on an empty part of the tree to select them (hold Shift to add more), then press <em>Alignment</em> again or <kbd>A</kbd>.</li>
      <li>Or <strong>right-click</strong> a branching point (or a tip) and choose <em>Show alignment</em>: the clade (or the tips around it).</li>
      <li>Or open a clade or a tip and press its <em>Show … alignment</em> button.</li></ul>
      <p class="small muted">The alignment is the one the tree was built from (MAFFT, before trimming). Alignment view: <a href="https://github.com/AlanRockefeller/dikarya-phylogenetic-tree-generator" target="_blank" rel="noopener">Dikarya Alignment Viewer</a> by Alan Rockefeller (MIT).</p>`;
  });
  $('share').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(location.href); $('share').textContent = 'Link copied ✓'; } catch { prompt('Copy this link', location.href); }
    setTimeout(() => { $('share').textContent = 'Copy link'; }, 1800);
  });
  $('find').addEventListener('change', () => {
    const q = $('find').value.trim().toLowerCase(); if (!q) return;
    const hits = Object.values(tips).filter(t => t.id.toLowerCase().startsWith(q) || (t.name || '').toLowerCase() === q || (t.specimen || '').toLowerCase() === q);
    const pickOne = hits.find(t => review[t.id] && !answers.mine[t.id]) || hits[0] || Object.values(tips).find(t => (t.name || '').toLowerCase().includes(q));
    if (pickOne) openTipPanel(pickOne.id); else $('find').setCustomValidity('nothing found');
  });
  document.addEventListener('keydown', ev => {
    if (!viewer || ev.target.closest('input,textarea,select') || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const k = ev.key.toLowerCase();
    if (k === 'n') { ev.preventDefault(); next(); }
    else if (k === 'a') { const m = document.getElementById('modal-alignment-viewer'); if (m && !m.classList.contains('hidden')) return; ev.preventDefault(); $('alnBtn').click(); }
    else if (k === '+' || k === '=') { ev.preventDefault(); viewer.stepHorizontalPercent(1); }
    else if (k === '-' || k === '_') { ev.preventDefault(); viewer.stepHorizontalPercent(-1); }
    else if (k === 'escape') { if (!$('guideWin').hidden) { $('guideWin').hidden = true; return; } if (!$('cladeCard').hidden) { $('cladeClose').click(); return; } if (!$('ovl').hidden) { OV.closeOverlays(); return; } $('panel').hidden = true; openTip = null; setUrl(); }
    else if (k === 'g') { ev.preventDefault(); if ($('guideWin').hidden) openGuide(); else $('guideWin').hidden = true; }
    else if (k === 'o') { ev.preventDefault(); if ($('ovl').hidden) overview(); else OV.closeOverlays(); }
    else if (pick && !$('panel').hidden && ({ u: 'use', r: 'rename', x: 'exclude' })[k]) { ev.preventDefault(); pick(({ u: 'use', r: 'rename', x: 'exclude' })[k]); }
  });
}

(async () => {
  try {
    me = await api('me'); whoami(me);
    const rel = $('xp-release'); if (rel) rel.innerHTML = '<strong>Research tool, not an identification service.</strong> Trees and review notes are computationally generated by the MycoView placement tool; nothing here has been checked by a person until a reviewer answers.';
    if (!treeId) return await showList();
    wire();
    await showViewer();
  } catch (e) { showError(e); }
})();
