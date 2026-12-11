// Reviewer tree viewer (contract mv-tree-review/1). A data-free page: the tree, its tips and the review notes come only
// from the authenticated API. Drawing: Dikarya tree viewer (window.DikaryaTreeViewer, Alan Rockefeller, MIT).
// Our part: colour the tips by review state, open a panel with the evidence when a tip or clade is clicked, record
// answers, and keep a shareable link (?id=<tree>&tip=<tip>) to the open tip.
import { api, apiText, post, esc, $, whoami, showError } from './common.js';
import { TREE_CHOICES, ASSESSMENTS, needsName } from '../../../explorer/contract/treereview.js';

const P = new URLSearchParams(location.search);
const treeId = P.get('id');
const DOCUMENTED = new Set(['type', 'published', 'expert_vouchered', 'expert_unvouchered']);
const PROV_SHORT = { type: 'type', published: 'published', expert_vouchered: 'expert + specimen', expert_unvouchered: 'expert', sequence_derived: 'named from DNA', pipeline_override: 'tool', unknown: 'unknown' };
const COLORS = { agrees: '#6fa53a', review: '#d62728', use: '#2e7d32', rename: '#e67e22', exclude: '#8c8c8c', unsure: '#9c6ade', documented: '#1f5fa8' };
let me, meta, bundle, tips = {}, review = {}, answers = { mine: {}, tips: {} }, viewer, order = [], openTip = null, openClade = null;

const fmtN = n => Number(n).toLocaleString('en-US');
// Tree distance in plain words (IQ-TREE floors identical sequences at about 0.00001).
const dist = d => Number(d) < 0.00005 ? 'with no difference on the tree (identical or nearly)' : `${Number(d).toFixed(4)} substitutions per site away (about ${Math.max(1, Math.round(Number(d) * 600))} differences in a 600-base ITS)`;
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
  const { trees } = await api('trees');
  $('treeRows').innerHTML = trees.length ? trees.map(t => `<tr><td><a href="/explorer/tree/?id=${encodeURIComponent(t.id)}"><strong>${esc(t.title)}</strong></a><div class="small muted">${esc(t.id)}</div></td>
    <td class="gr-n">${fmtN(t.tips)}</td><td class="gr-n tv-red">${fmtN(t.needs_review)}</td><td class="gr-n">${fmtN(t.tips_answered)}</td><td class="small">${esc(t.uploaded_at.slice(0, 10))}</td></tr>`).join('')
    : '<tr><td colspan="5" class="muted">No tree has been uploaded yet. The owner uploads one on the set-up page.</td></tr>';
}

// ------------------------------------------------------------------ viewer
function label(id) {
  const t = tips[id]; if (!t) return id;
  const prov = $('labelsProv').checked ? ` · ${PROV_SHORT[t.provenance] || t.provenance}` : '';
  const copies = t.copies ? ` (+${t.copies} identical)` : '';
  return `${t.name || '?'} ${acc(id)}${prov}${copies}`;
}
function stateOf(id) {
  const mine = answers.mine[id];
  if (mine) return mine.choice;
  if (review[id]) return review[id].tree_agrees ? 'agrees' : 'review';
  if (DOCUMENTED.has(tips[id] && tips[id].provenance) && ['type', 'published'].includes(tips[id].provenance)) return 'documented';
  return null;
}
function paint() {
  const sets = { Default: [] }, colors = { Default: '#1f77b4' };
  const names = { agrees: 'Tree agrees', review: 'Needs review', use: 'You: use it', rename: 'You: rename', exclude: "You: don't use", unsure: 'You: not sure', documented: 'Type or published' };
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
  const u = new URL(location.href); u.searchParams.set('id', treeId);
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
      answers = await api(`trees/${encodeURIComponent(treeId)}/answers`);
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
function openTipPanel(id, scroll = true) {
  openTip = id; openClade = null; setUrl();
  const t = tips[id] || {}, r = review[id], mine = answers.mine[id];
  const ctx = r && r.context;
  $('panel').hidden = false;
  $('panelBody').innerHTML = `
    <h2><em>${esc(t.name || id)}</em></h2>
    <div class="small">${esc(acc(id))}${t.specimen ? ` · voucher ${esc(t.specimen)}` : ''} · <span class="pill ${r ? 'conflict' : 'agree'}">${esc(PROV_SHORT[t.provenance] || t.provenance)}</span>${t.copies ? ` · ${t.copies} identical sequence${t.copies > 1 ? 's' : ''} share this tip` : ''}</div>
    ${r ? `<div class="tv-assess ${esc(r.assessment)}"><strong>${esc(ASSESSMENTS[r.assessment] || 'Needs review')}.</strong> ${esc(r.concern)}</div>
      ${r.tree_agrees ? `<p class="small tv-pale">Light green: the tree agrees with this name strongly. It still needs a person to say "use it"; it is not counted as support until then.</p>` : ''}
      <h3>Why it needs review</h3><p class="small">${linkify(r.why_flagged)}</p>
      <h3>Suggestion</h3><p class="small">${esc(r.suggestion || '')}</p>
      ${r.tree_agrees && bundle.rule_tree_agrees ? `<p class="small muted">${esc(bundle.rule_tree_agrees)}</p>` : ''}
      ${ctx ? `<h3>What the tree says</h3>
        <p class="small">Documented sequences in its part of the tree (${fmtN(ctx.clade_tips)} tips${ctx.clade_support ? `, support ${esc(ctx.clade_support)}` : ''}):</p>${chips(ctx.documented, t.name)}
        ${ctx.nearest_documented ? `<p class="small">Nearest documented: <a href="#" data-goto="${esc(ctx.nearest_documented.tip)}"><em>${esc(ctx.nearest_documented.name)}</em> ${esc(acc(ctx.nearest_documented.tip))}</a> (${esc(PROV_SHORT[ctx.nearest_documented.provenance] || '')}), ${dist(ctx.nearest_documented.distance)}.</p>` : ''}` : ''}
      <h3>Check it</h3><div class="tv-links">${(r.links || []).map(([l, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(l)} ↗</a>`).join('')}</div>
      ${r.copies && r.copies.length ? `<h3>Identical sequences on this tip</h3><ul class="small">${r.copies.slice(0, 20).map(c => `<li>${esc(c[1])} ${esc(c[0].split(':')[1] || c[0])} (${esc(PROV_SHORT[c[2]] || c[2])})</li>`).join('')}</ul>` : ''}`
    : `<p class="small">This tip does not need review: ${esc(PROV_SHORT[t.provenance] === 'unknown' ? 'it is not a GenBank record' : 'its name rests on ' + (PROV_SHORT[t.provenance] || t.provenance))}. You can still answer if you see a problem.</p>
      ${bundle.tip_notes && bundle.tip_notes[id] ? `<p class="small">${linkify(bundle.tip_notes[id])}</p>` : ''}
      ${t.source === 'genbank' ? `<div class="tv-links"><a href="https://www.ncbi.nlm.nih.gov/nuccore/${esc(id)}" target="_blank" rel="noopener noreferrer">GenBank record ↗</a></div>` : ''}`}
    ${mine ? `<div class="xp-msg info small">Your answer: <strong>${esc(TREE_CHOICES[mine.choice])}</strong>${mine.detail ? ` <em>${esc(mine.detail)}</em>` : ''} (${esc(mine.mode)}, ${esc(mine.created_at.slice(0, 10))}). A new answer replaces it.</div>` : ''}
    ${othersHtml(id)}
    ${me.role === 'observer' ? '<p class="muted small">Observers can read but not answer.</p>' : answerForm(1, ctx && Object.keys(ctx.documented || {})[0] || '')}`;
  if (me.role !== 'observer') pick = wireForm([id]);
  $('panelBody').querySelectorAll('[data-goto]').forEach(a => a.addEventListener('click', ev => { ev.preventDefault(); openTipPanel(a.dataset.goto); }));
  if (scroll) scrollToTip(id);
}
function openCladePanel(leafIds, node) {
  openTip = null; setUrl();
  const red = leafIds.filter(id => review[id]), open = red.filter(id => !answers.mine[id]);
  const pale = red.filter(id => review[id].tree_agrees).length;
  const docs = {}; for (const id of leafIds) if (DOCUMENTED.has(tips[id] && tips[id].provenance)) docs[tips[id].name] = (docs[tips[id].name] || 0) + 1;
  const names = {}; for (const id of red) names[tips[id].name] = (names[tips[id].name] || 0) + 1;
  openClade = open;
  $('panel').hidden = false;
  $('panelBody').innerHTML = `<h2>Clade of ${fmtN(leafIds.length)} tips</h2>
    <p class="small"><strong class="tv-red">${fmtN(red.length)}</strong> need review${pale ? ` (${fmtN(pale)} of them light green: the tree agrees)` : ''}, ${fmtN(open.length)} not yet answered by you.</p>
    <p class="small" style="margin:0"><button type="button" class="secondary" id="stretchClade">Stretch this clade across the screen</button></p>
    <h3>Documented sequences in it</h3>${chips(Object.fromEntries(Object.entries(docs).sort((a, b) => b[1] - a[1])))}
    <h3>Names on the red tips</h3>${chips(Object.fromEntries(Object.entries(names).sort((a, b) => b[1] - a[1])))}
    ${open.length && me.role !== 'observer' ? answerForm(open.length, Object.entries(docs).sort((a, b) => b[1] - a[1]).map(x => x[0])[0] || '') : '<p class="small muted">Nothing left to answer here.</p>'}
    <p class="small muted">Tip: click a single tip to see its details. Click the clade again to deselect it.</p>`;
  if (open.length && me.role !== 'observer') pick = wireForm(open);
  $('stretchClade').addEventListener('click', () => { if (node) viewer.stretchCladeToWidth(node); });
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
  meta = (await api(`trees/${encodeURIComponent(treeId)}`)).tree;
  $('title').textContent = meta.title;
  const text = await apiText(`trees/${encodeURIComponent(treeId)}/file`);
  if (await sha256Hex(text) !== meta.sha256) throw new Error('the tree file did not arrive intact (its fingerprint does not match); reload the page');
  bundle = JSON.parse(text);
  const F = bundle.tip_fields;
  for (const row of bundle.tips) { const o = Object.fromEntries(F.map((f, i) => [f, row[i]])); tips[o.id] = o; }
  review = bundle.review || {};
  answers = await api(`trees/${encodeURIComponent(treeId)}/answers`);
  const by = (bundle.counts && bundle.counts.by_assessment) || {};
  $('sub').innerHTML = `${esc(bundle.genus)} · ${fmtN(bundle.tips.length)} tips · <span class="tv-red">${fmtN(Object.keys(review).length)} need review</span> (${Object.entries(by).map(([k, n]) => `${fmtN(n)} ${esc((ASSESSMENTS[k] || k).toLowerCase())}`).join(', ')}) · model ${esc(bundle.model || '')} · built ${esc(String(bundle.built).slice(0, 10))} · <a href="${esc(bundle.source)}" target="_blank" rel="noopener">files</a>${meta.withdrawn ? ` · <strong class="tv-red">withdrawn: ${esc(meta.withdrawn.reason)}</strong>` : ''}`;
  $('names').innerHTML = [...new Set(Object.values(tips).map(t => t.name))].sort().map(n => `<option value="${esc(n)}">`).join('');
  $('tree-container').innerHTML = '';
  viewer = new window.DikaryaTreeViewer('tree-container', {}, { layout: 'linear' });
  await viewer.render(bundle.newick, {});
  // The Dikarya viewer handles clicks in the capture phase (selection highlight). This listener, on the same element and
  // registered after it, still runs and opens our panel: a tip opens its details, an inner node its clade.
  let lastClade = null;
  $('tree-container').addEventListener('click', ev => {
    const t = ev.target;
    if (ev.button !== 0 || ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey) return;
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
  order = viewer.getVisibleTipOrder();
  relabel();
  document.querySelector('.tv-tools').scrollIntoView({ block: 'start', behavior: 'smooth' });
  const start = P.get('tip');
  if (start && tips[start]) setTimeout(() => openTipPanel(start), 300);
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

// ------------------------------------------------------------------ controls
function wire() {
  $('next').addEventListener('click', next);
  $('fit').addEventListener('click', () => viewer && viewer.fitToView());
  $('ingroup').addEventListener('click', () => viewer && spreadIngroup());
  $('wide').addEventListener('click', () => viewer && viewer.stepHorizontalPercent(1));
  $('narrow').addEventListener('click', () => viewer && viewer.stepHorizontalPercent(-1));
  $('tree-container').addEventListener('dikarya:horizontal-width', ev => { $('widthPct').textContent = Math.round(ev.detail.percent) + '%'; });
  $('close').addEventListener('click', () => { $('panel').hidden = true; openTip = null; setUrl(); });
  $('labelsProv').addEventListener('change', () => viewer && relabel());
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
    else if (k === '+' || k === '=') { ev.preventDefault(); viewer.stepHorizontalPercent(1); }
    else if (k === '-' || k === '_') { ev.preventDefault(); viewer.stepHorizontalPercent(-1); }
    else if (k === 'escape') { $('panel').hidden = true; openTip = null; setUrl(); }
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
