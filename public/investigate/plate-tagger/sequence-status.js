/* Sequence status for the Sequencing Plate Tagger: what iNaturalist and MycoMap say about one observation.
   No network and no page here, so tests can load it. Tests: tests/plate-sequences.test.mjs */
(function (root) {
  'use strict';
  /* Order = order of the summary and of the default sort: what still needs something comes first. */
  const STATES = {
    none:      { label: 'No sequence found', tone: 'p-bad', needs: true, help: 'Not on iNaturalist, and MycoMap has no record for this observation number. It may still be in the queue, have failed, or be filed under a different number.' },
    rejected:  { label: 'Rejected on MycoMap', tone: 'p-bad', needs: true, help: 'MycoMap has a sequence, but every copy was rejected or moved to its trash. The specimen may need sequencing again.' },
    unknown:   { label: 'Not on iNat; MycoMap not checked', tone: 'p-warn', needs: true, help: 'There is no ITS sequence on iNaturalist, and MycoMap could not be asked. Run the check again.' },
    waiting:   { label: 'On MycoMap, awaiting validation', tone: 'p-warn', needs: true, help: 'MycoMap has a sequence that nobody has validated yet, so it is not on iNaturalist.' },
    validated: { label: 'Validated on MycoMap, not on iNat', tone: 'p-warn', needs: true, help: 'MycoMap shows the record as validated, but the DNA Barcode ITS field on iNaturalist is still empty.' },
    missing:   { label: 'Observation not found', tone: 'p-bad', needs: true, help: 'iNaturalist did not return this observation. Check the number in the plate file; it may be mistyped or deleted.' },
    inat:      { label: 'ITS on iNat', tone: 'p-ok', needs: false, help: 'The observation has an ITS sequence in its DNA Barcode ITS field.' },
  };
  const ITS_FIELD = /dna barcode its|\bits\b.*(sequence|barcode)|^its$/i;   // same rule as the Collection Check
  const OTHER_FIELD = /^dna barcode (?!its\b)(.+)$/i;
  /* A real sequence: a run of at least 40 bases (IUPAC codes allowed), ignoring FASTA headers, spaces and gaps. */
  const isSequence = v => /[ACGTURYSWKMBDHVN]{40,}/i.test(String(v ?? '').replace(/^>.*$/gm, '').replace(/[\s\-.]+/g, ''))
    && !/https?:/i.test(String(v ?? ''));

  function readInat(o) {
    if (!o) return { found: false, its: false, other: [], taxon: '' };
    const other = []; let its = false, unreadable = false, seq = '', links = '';
    for (const f of o.ofvs || []) {
      const name = String(f.name || f.observation_field?.name || '').trim(), m = name.match(OTHER_FIELD);
      if (ITS_FIELD.test(name)) { if (isSequence(f.value)) { its = true; seq = String(f.value); } else if (String(f.value ?? '').trim()) unreadable = true; }
      else if (/^(mycomap blast results|trace files)/i.test(name)) links += ' ' + f.value;
      else if (m && isSequence(f.value)) other.push(m[1]);
    }
    const own = (o.identifications || []).filter(i => i.user?.login && i.user.login === o.user?.login), first = own.sort((a, b) => new Date(a.created_at) - new Date(b.created_at))[0];
    return { found: true, its, other, unreadable: unreadable && !its, taxon: o.taxon?.name || '', owner: o.user?.login || '', seq, links, first: first?.taxon?.name || '' };
  }
  /* mm: array of records from MycoMap, or null when it was not (successfully) asked. */
  function classify(inat, mm) {
    if (inat.its) return 'inat';
    const usable = (mm || []).filter(r => !r.trashed && r.standing !== 'rejected');
    if (usable.some(r => r.standing === 'validated')) return 'validated';
    if (usable.length) return 'waiting';
    if (mm && mm.length) return 'rejected';
    if (!inat.found) return 'missing';
    return mm ? 'none' : 'unknown';
  }
  /* The record worth showing: validated, then not assessed, then rejected, then trashed. */
  function best(mm) {
    const rank = r => r.trashed ? 3 : r.standing === 'validated' ? 0 : r.standing === 'rejected' ? 2 : 1;
    return [...(mm || [])].sort((a, b) => rank(a) - rank(b))[0] || null;
  }
  root.MVPlateSeq = { STATES, isSequence, readInat, classify, best };
})(typeof window !== 'undefined' ? window : globalThis);
