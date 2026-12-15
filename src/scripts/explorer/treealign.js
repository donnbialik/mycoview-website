// Alignment view for the reviewer tree viewer. Drawing: the Dikarya Alignment Viewer by Alan Rockefeller (MIT), vendored
// in /vendor/dikarya/alignment_viewer.js, fed here from the tree's own alignment file instead of a Dikarya job server.
//
// The alignment is the one the tree was built from (the exporter's <tree id>.alignment.fasta.gz: MAFFT output before
// trimAl, so every base of every sequence is there). It is fetched only when someone opens the view, checked against the
// fingerprint the tree file (or the upload) gives, and kept for the rest of the visit. Sequences people added to the tree
// come with their own row, aligned by the engine onto the same columns (MAFFT --addfragments --keeplength).
import { parseFasta } from '../../../explorer/contract/treeposition.js';

let cache = null;          // { sha, rows: Map(tip -> aligned sequence), columns }

async function sha256Hex(buf) {
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function gunzip(buf) {
  if (typeof DecompressionStream !== 'function') throw new Error('this browser cannot open compressed files; try a current Chrome, Firefox, Safari or Edge');
  const out = new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip')));
  return out.text();
}

// expected: the SHA-256 the tree file declares for its alignment file (null when the tree file predates alignments;
// then the fingerprint recorded at upload is used, and the page says so).
// embedded: the compressed alignment carried inside the tree file (base64), when the exporter put it there; then nothing
// is downloaded.
export async function loadAlignment(treeId, expected, recorded, embedded = null) {
  if (cache && cache.treeId === treeId) return cache;
  let buf, header = null;
  if (embedded) buf = Uint8Array.from(atob(embedded), c => c.charCodeAt(0)).buffer;
  else {
    const r = await fetch(`/api/explorer/trees/${encodeURIComponent(treeId)}/alignment`, { credentials: 'same-origin' });
    if (!r.ok) {
      let msg = `HTTP ${r.status}`; try { msg = (await r.json()).error || msg; } catch {}
      throw new Error(msg);
    }
    buf = await r.arrayBuffer(); header = r.headers.get('x-sha256');
  }
  const sha = await sha256Hex(buf);
  const want = expected || recorded || header;
  if (want && sha !== want) throw new Error('the alignment file did not arrive intact (its fingerprint does not match); reload the page');
  const bytes = new Uint8Array(buf);
  const text = bytes[0] === 0x1f && bytes[1] === 0x8b ? await gunzip(buf) : new TextDecoder().decode(bytes);
  // The engine names the alignment it aligned added sequences to by the SHA-256 of the FASTA text (not of the .gz).
  const rawSha = await sha256Hex(new TextEncoder().encode(text));
  const rows = parseFasta(text);
  const columns = rows.size ? rows.values().next().value.length : 0;
  cache = { treeId, sha, rawSha, rows, columns, checkedAgainst: expected ? 'tree file' : 'upload record' };
  return cache;
}

// Opens Alan's viewer on some tips. tips: ids to show, in tree order. labelOf(id) -> the row's display name.
// extra: Map(id -> { sequence, alignment_sha256 }) for added sequences. preferred: a tip to mark (the one clicked).
export function openAlignment({ treeId, expected, recorded, embedded = null, tips, order, labelOf, extra = new Map(), preferred = null, onError }) {
  if (!window.DikaryaAlignmentViewer) { onError && onError(new Error('the alignment viewer did not load; reload the page')); return; }
  window.DikaryaAlignmentViewer.open({
    jobId: treeId,
    treeOrder: order,
    selectedNames: tips,
    preferredName: preferred,
    loadAlignment: async payload => {
      try {
        const a = await loadAlignment(treeId, expected, recorded, embedded);
        const want = payload.tip_names && payload.tip_names.length ? payload.tip_names : payload.tree_order;
        const warnings = [], sequences = [];
        let missing = 0, otherAln = 0;
        for (const id of want) {
          const x = extra.get(id);
          if (x) {
            if (!x.sequence || x.sequence.length !== a.columns || (x.alignment_sha256 && x.alignment_sha256 !== a.rawSha)) { otherAln++; continue; }
            sequences.push({ name: labelOf(id), original_name: id, sequence: x.sequence });
            continue;
          }
          const s = a.rows.get(id);
          if (s) sequences.push({ name: labelOf(id), original_name: id, sequence: s }); else missing++;
        }
        if (missing) warnings.push(`${missing} of the chosen tips are not in the alignment file.`);
        if (otherAln) warnings.push(`${otherAln} added sequence${otherAln === 1 ? ' was' : 's were'} aligned to a different alignment, so ${otherAln === 1 ? 'it is' : 'they are'} left out.`);
        if (sequences.length < 2) return { status: 'error', error: 'pick at least two tips that have sequences in the alignment' };
        return { status: 'success', sequences, alignment_length: a.columns, total_alignment_count: a.rows.size, warnings };
      } catch (e) { return { status: 'error', error: e.message }; }
    },
  });
}
