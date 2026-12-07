// Client code of the paper-files library (a data-free shell; the list comes only from the authenticated API).
import { api, post, esc, $, whoami, showError } from './common.js';
import { SOURCE_KINDS, MAX_SOURCE_BYTES } from '../../../explorer/contract/placement.js';

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const size = n => n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} kB`;
const b64utf8 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
let me = null;

function inside(s) {
  const bits = [];
  if (s.format) bits.push(s.format.toUpperCase());
  if (s.tips != null) bits.push(`${s.tips} tips` + (s.has_branch_lengths ? ', branch lengths' : ''));
  if (s.sequences != null) bits.push(`${s.sequences} sequences` + (s.length ? `, ${s.length} columns` : '') + (s.aligned ? ', aligned' : ''));
  if (s.rows != null) bits.push(`${s.rows} rows`);
  bits.push(size(s.bytes));
  return esc(bits.join(' · ')) + (s.warnings?.length ? `<div class="small" style="color:#8a3b12">Check: ${esc(s.warnings.join('; '))}</div>` : '');
}

async function load() {
  const r = await api('sources');
  $('storage').textContent = r.storage_ready ? '' : 'File storage is not switched on yet, so files cannot be added or downloaded. The set-up steps are in explorer/PLACEMENT.md.';
  $('files').innerHTML = r.files.map(f => `<tr${f.withdrawn_at ? ' class="muted"' : ''}>
    <td>${esc(f.filename)}<div class="muted small"><code title="SHA-256 fingerprint">${esc(f.sha256.slice(0, 12))}</code> · added ${esc(new Date(f.uploaded_at).toLocaleDateString())}</div>
      ${f.withdrawn_at ? `<div class="small"><strong>Withdrawn</strong>: ${esc(f.withdrawn_reason)}</div>` : ''}</td>
    <td><em>${esc(f.genus)}</em></td><td>${esc((r.kinds[f.kind] || f.kind).split(' (')[0])}</td><td>${inside(f.summary)}</td>
    <td class="small">${esc(f.citation)}${f.doi ? ` <a href="https://doi.org/${esc(f.doi)}" rel="noopener">doi</a>` : ''}${f.source_url ? ` · <a href="${esc(f.source_url)}" rel="noopener">source</a>` : ''}${f.notes ? `<div class="muted">${esc(f.notes)}</div>` : ''}</td>
    <td class="small">${r.storage_ready ? `<a href="/api/explorer/sources/${encodeURIComponent(f.id)}/file">Download</a>` : ''}
      ${me.role === 'owner' && !f.withdrawn_at ? `<br /><button type="button" class="xp-linkbtn" data-withdraw="${esc(f.id)}">Withdraw</button>` : ''}</td></tr>`).join('')
    || '<tr><td colspan="6" class="muted">No files yet.</td></tr>';
}

$('kind').innerHTML = Object.entries(SOURCE_KINDS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
$('add').addEventListener('click', async () => {
  const file = $('file').files[0];
  if (!file) { $('amsg').textContent = 'Choose a file first.'; return; }
  if (file.size > MAX_SOURCE_BYTES) { $('amsg').textContent = 'That file is over 50 MB.'; return; }
  $('add').disabled = true; $('amsg').textContent = 'Fingerprinting and sending…';
  try {
    const bytes = await file.arrayBuffer();
    const meta = { kind: $('kind').value, genus: $('genus').value.trim(), filename: file.name, citation: $('citation').value.trim(),
      doi: $('doi').value.trim(), source_url: $('url').value.trim(), notes: $('notes').value.trim(), sha256: hex(await crypto.subtle.digest('SHA-256', bytes)) };
    const r = await fetch('/api/explorer/sources', { method: 'PUT', credentials: 'same-origin', body: bytes,
      headers: { 'content-type': 'application/octet-stream', 'X-Source-Meta': b64utf8(JSON.stringify(meta)) } });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(b.error || `failed (${r.status})`), { detail: b.detail });
    $('amsg').textContent = 'Added.' + (b.warnings?.length ? ' Check: ' + b.warnings.join('; ') : '');
    $('file').value = ''; $('notes').value = '';
    await load();
  } catch (e) { $('amsg').textContent = e.message + (Array.isArray(e.detail) ? ': ' + e.detail.join('; ') : ''); }
  finally { $('add').disabled = false; }
});
$('files').addEventListener('click', async ev => {
  const id = ev.target.dataset?.withdraw; if (!id) return;
  const box = ev.target.parentElement;
  box.innerHTML = `<input type="text" placeholder="why?" style="width:9em" /> <button type="button" class="xp-linkbtn">Confirm</button>`;
  box.querySelector('button').addEventListener('click', async () => {
    try { await post(`sources/${encodeURIComponent(id)}/withdraw`, { reason: box.querySelector('input').value }); await load(); } catch (e) { showError(e); }
  });
});

try {
  me = await api('me'); whoami(me);
  if (me.role === 'owner') $('upload').hidden = false;
  $('xp-release').innerHTML = '<strong>Files from published studies.</strong> Each keeps its citation; only names backed by independent evidence count as support in a verdict.';
  await load();
} catch (e) { showError(e); }
