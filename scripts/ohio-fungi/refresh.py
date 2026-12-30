"""Refresh the barcode data behind /neo-myco/ohio-fungi/.

Reads public/neo-myco/ohio-fungi/species.json, keeps its thesis rows (listed and excluded), pulls today's Ohio ITS
records from iNaturalist and GenBank, and writes the file again. Run monthly by .github/workflows/ohio-fungi.yml.
Standard library only. Takes about 10 minutes, because iNaturalist asks for no more than one request a second.

It stops without writing anything if a source fails or returns far fewer records than last time, so a bad day
at iNaturalist or GenBank leaves the published list as it was.

gbif-names.json holds GBIF's name for each thesis species where it differs. It is only used to spot barcoded names
that may be a listed species under another name.
"""
import collections, datetime, json, pathlib, re, sys, time, urllib.error, urllib.parse, urllib.request
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / 'public/neo-myco/ohio-fungi/species.json'
GBIF_NAMES = pathlib.Path(__file__).with_name('gbif-names.json')
INAT = 'https://api.inaturalist.org/v1/'
NCBI = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/'
OHIO, FUNGI = 31, 47170  # iNaturalist ids
GENBANK_QUERY = ('Fungi[Organism] AND ("internal transcribed spacer"[Title] OR ITS1[Title] OR ITS2[Title]) '
                 'AND "USA: Ohio"')
RANKS = ['phylum', 'class', 'order', 'family', 'genus']
SPECIES_RANKS = {'species', 'variety', 'form', 'subspecies', 'hybrid'}
SHORT = {'variety': 'var.', 'form': 'f.', 'subspecies': 'subsp.'}
# Columns of a row in species.json (the page script uses the same order).
NAME, THESIS, AUTHOR, GROUP, RANK0, N_INAT, N_GB, FLAGS, TAXON, EX_INAT, EX_GB, NOTE = 0, 1, 2, 3, 4, 9, 10, 11, 12, 13, 14, 15
LISTED_BARCODED, LISTED, NOT_LISTED, POSSIBLE, EXCLUDED = range(5)
# Matches found by hand that no database links.
BY_HAND = {'Chromosera lilacifolia': 'Probably listed Mycena lilacifolia (same epithet, transferred genus)',
           'Leucopholiota lignicola': 'May be listed Pholiota lignicola (same epithet)'}
MIN_SHARE = 0.9  # stop if a source returns less than this share of last time's records

last_inat = 0.0


def fetch(url, data=None):
    for attempt in range(6):
        try:
            req = urllib.request.Request(url, data=data, headers={'User-Agent': 'ohio-fungi-refresh/1.0'})
            with urllib.request.urlopen(req, timeout=90) as res:
                return res.read()
        except (urllib.error.URLError, TimeoutError, ConnectionError) as err:
            if isinstance(err, urllib.error.HTTPError) and err.code in (400, 404, 422):
                raise
            print(f'retry {attempt + 1}: {err}', flush=True)
            time.sleep(5 * (attempt + 1))
    sys.exit(f'Gave up on {url[:120]}')


def inat(path, **params):
    global last_inat
    time.sleep(max(0, last_inat + 1.2 - time.time()))
    last_inat = time.time()
    return json.loads(fetch(INAT + path + '?' + urllib.parse.urlencode(params)))


def plain(name):
    """A name without rank words, brackets or the diaeresis, as iNaturalist writes it."""
    return re.sub(r' (var|f|subsp)\.(?= )', '', re.sub(r'[\[\]]', '', name)).replace('ë', 'e')


def styled(taxon):
    words = taxon['name'].split()
    if taxon['rank'] in SHORT and len(words) == 3:
        words.insert(2, SHORT[taxon['rank']])
    return ' '.join(words)


def stem(epithet):
    return re.sub(r'(us|a|um|is|e|er|ra|rum|ii|i|ae|os|on)$', '', epithet)


def pull_inat():
    """Every Ohio fungal observation that has the "DNA Barcode ITS" field."""
    seen, above = [], 0
    while True:
        page = inat('observations', place_id=OHIO, taxon_id=FUNGI, per_page=200, order_by='id', order='asc',
                    id_above=above, **{'field:DNA Barcode ITS': ''})
        if above == 0:
            expected = page['total_results']
        if not page['results']:
            break
        seen += [(o['id'], o['taxon']) for o in page['results'] if o.get('taxon')]
        above = page['results'][-1]['id']
    if len(seen) < expected * 0.99:
        sys.exit(f'iNaturalist said {expected} records but sent {len(seen)}')
    return seen


def pull_genbank():
    """Accession and organism of every ITS sequence collected in Ohio."""
    form = lambda **kw: urllib.parse.urlencode({'db': 'nuccore', **kw}).encode()
    ids = json.loads(fetch(NCBI + 'esearch.fcgi', form(term=GENBANK_QUERY, retmode='json', retmax=100000)))['esearchresult']['idlist']
    found = []
    for i in range(0, len(ids), 200):
        tree = ET.fromstring(fetch(NCBI + 'efetch.fcgi', form(id=','.join(ids[i:i + 200]), rettype='gb', retmode='xml')))
        for seq in tree.iter('GBSeq'):
            place = next((q.findtext('GBQualifier_value') or '' for q in seq.iter('GBQualifier')
                          if q.findtext('GBQualifier_name') in ('geo_loc_name', 'country')), '')
            if 'Ohio' in place:
                found.append((seq.findtext('GBSeq_accession-version'), seq.findtext('GBSeq_organism')))
        time.sleep(0.4)
    return sorted(found)


def taxa(ids):
    """iNaturalist's current record for each taxon id."""
    ids, out = sorted(set(ids)), {}
    for i in range(0, len(ids), 30):
        for t in inat('taxa/' + ','.join(map(str, ids[i:i + 30])), per_page=30)['results']:
            out[t['id']] = t
    return out


def look_up(name):
    """The active iNaturalist taxon a name belongs to, or None when there is none or more than one."""
    hits = inat('taxa', q=name, taxon_id=FUNGI, is_active='any', per_page=10)['results']
    good = [t for t in hits if t['rank'] in SPECIES_RANKS]
    same = {t['id'] for t in good if t['is_active'] and t['name'] == name}
    if not same:
        same = {t['id'] for t in good if t['is_active'] and plain(t.get('matched_term') or '') == name}
    if not same:
        same = {i for t in good if not t['is_active'] and t['name'] == name for i in t.get('current_synonymous_taxon_ids') or []}
    return same.pop() if len(same) == 1 else None


def gbif(name):
    return json.loads(fetch('https://api.gbif.org/v1/species/match?' + urllib.parse.urlencode({'kingdom': 'Fungi', 'name': name})))


def ranks_of(taxon):
    above = {a['rank']: a['name'] for a in taxon.get('ancestors', [])}
    return [above.get(r, '') for r in RANKS]


def main():
    old = json.loads(OUT.read_text('utf8'))
    names = lambda r: [old['ranks'][k][r[RANK0 + i]] if r[RANK0 + i] >= 0 else '' for i, k in enumerate(RANKS)]
    thesis = [dict(name=r[NAME], thesis=r[THESIS] or r[NAME], author=r[AUTHOR], excluded=r[GROUP] == EXCLUDED, ranks=names(r),
                   flags=r[FLAGS], taxon=r[TAXON]) for r in old['rows'] if r[GROUP] in (LISTED_BARCODED, LISTED, EXCLUDED)]
    listed = [t for t in thesis if not t['excluded']]
    n_listed, n_excluded = len(listed), len(thesis) - len(listed)

    observations = pull_inat()
    sequences = pull_genbank()
    was = old.get('totals', {})
    for source, now in (('inat', len(observations)), ('genbank', len(sequences))):
        print(f'{source}: {now} records (last time {was.get(source, "not recorded")})', flush=True)
        if now < was.get(source, 1) * MIN_SHARE:
            sys.exit(f'{source} returned far fewer records than last time; keeping the published list')

    # Follow name and family changes iNaturalist has made to the thesis species.
    current = taxa(t['taxon'] for t in thesis if t['taxon'])
    swaps = {i: t['current_synonymous_taxon_ids'][0] for i, t in current.items()
             if not t['is_active'] and len(t.get('current_synonymous_taxon_ids') or []) == 1}
    current.update(taxa(swaps.values()))
    for t in thesis:
        now = current.get(swaps.get(t['taxon'], t['taxon']))
        if not now or not now['is_active'] or now['rank'] not in SPECIES_RANKS:
            continue
        if styled(now) != t['name']:
            print(f'renamed: {t["name"]} -> {styled(now)}')
        t['taxon'], t['name'] = now['id'], styled(now)
        t['ranks'] = [new or before for new, before in zip(ranks_of(now), t['ranks'])]

    # Count records per iNaturalist taxon. Codes such as Mycena sp. 'IN10' are set aside.
    records = collections.defaultdict(lambda: dict(inat=[], gb=[], name='', line=set()))
    codes, by_name = set(), {}
    for oid, taxon in observations:
        if taxon['rank'] not in SPECIES_RANKS:
            continue
        if re.search(r"\bsp\.|'", taxon['name']):
            codes.add(taxon['name'])
            continue
        rec = records[taxon['id']]
        rec['inat'].append(oid)
        rec['name'] = taxon['name']
        rec['line'] = set(taxon['ancestor_ids'])
        by_name[taxon['name']] = taxon['id']
    for t in thesis:
        if t['taxon']:
            by_name.setdefault(plain(t['name']), t['taxon'])
            by_name.setdefault(plain(t['thesis']), t['taxon'])
    only_genbank = collections.defaultdict(list)
    for acc, organism in sequences:
        name = plain(organism)
        if "'" in name:
            codes.add(organism)
        if not re.fullmatch(r'[A-Z][a-z-]+ [a-z-]+( [a-z-]+)?', name) or name.split()[1] in ('fungus', 'fungal'):
            continue
        if name not in by_name:
            by_name[name] = look_up(name)
        if by_name[name]:
            rec = records[by_name[name]]
            rec['gb'].append(acc)
            rec['name'] = rec['name'] or name
        else:
            only_genbank[name].append(acc)

    listed_taxa = {t['taxon'] for t in listed if t['taxon']}
    details = taxa(i for i in records if i not in listed_taxa)
    for i, rec in records.items():
        if i in details:
            rec['line'] |= set(details[i]['ancestor_ids'])
            rec['name'] = details[i]['name']
        rec['line'].add(i)

    by_taxon, by_printed = collections.defaultdict(list), collections.defaultdict(list)
    for t in listed:
        t.update(inat=[], gb=[])
        by_printed[plain(t['thesis'])].append(t)
        if t['taxon']:
            by_taxon[t['taxon']].append(t)
    others = []  # barcoded names that are not a listed species
    for i, rec in records.items():
        homes = [t for a in rec['line'] for t in by_taxon.get(a, [])] or by_printed.get(rec['name'], [])
        for t in homes:
            t['inat'] += rec['inat']
            t['gb'] += rec['gb']
        if not homes:
            others.append(dict(rec, ranks=ranks_of(details[i]) if i in details else [''] * 5, taxon=i))
    for name, accs in only_genbank.items():
        for t in by_printed.get(name, []):
            t['gb'] += accs
        if name not in by_printed:
            others.append(dict(name=name, inat=[], gb=accs, line=set(), ranks=[''] * 5, taxon=0))

    # Look for listed species hiding under another name.
    gbif_name = json.loads(GBIF_NAMES.read_text('utf8'))
    by_gbif, by_stem = collections.defaultdict(list), collections.defaultdict(list)
    for t in listed:
        by_gbif[' '.join(gbif_name.get(t['thesis'], t['thesis']).split()[:2])].append(t['thesis'])
        by_stem[stem(t['name'].split()[1])].append(t)
    excluded = [t for t in thesis if t['excluded']]
    rows = []
    for o in others:
        g = gbif(o['name'])
        if g.get('kingdom') != 'Fungi':  # a plant or animal genus with the same name
            g = {}
        o['ranks'] = [r or g.get(k, '') for r, k in zip(o['ranks'], RANKS)]
        genus, epithet = o['name'].split()[:2]
        out = [t['thesis'] for t in excluded if t['taxon'] in o['line'] or plain(t['thesis']) == o['name']]
        hand = next((note for n, note in BY_HAND.items() if o['name'].startswith(n)), '')
        same = by_gbif.get(g.get('species', ''), []) if g.get('matchType') == 'EXACT' else []
        moved = [t['thesis'] for t in by_stem[stem(epithet)] if o['ranks'][3] and t['ranks'][3] == o['ranks'][3] and t['name'].split()[0] != genus]
        typed = [t['thesis'] for t in listed if t['thesis'].split()[:2] == [genus, epithet]]
        note = ('The thesis excluded this name: ' + '; '.join(out) if out else hand if hand else
                'GBIF treats it as the same as listed ' + '/'.join(same) if same else
                'Same epithet and family as listed ' + '/'.join(moved) if moved else
                'Species level match to listed ' + '/'.join(typed) if typed else '')
        rows.append([o['name'], '', '', POSSIBLE if note else NOT_LISTED, o['ranks'], o, 0, 0, note])
    for t in thesis:
        note = ''
        if t['excluded']:
            group = EXCLUDED
            t.update(inat=[], gb=[])
        elif t['inat'] or t['gb']:
            group = LISTED_BARCODED
        else:
            group = LISTED
            genera = {t['name'].split()[0], t['thesis'].split()[0]}
            epithets = {t['name'].split()[1], t['thesis'].split()[1]}
            near = sorted(c for c in codes if c.split()[0] in genera and epithets & set(re.findall(r'[a-z]{4,}', c.split("'", 1)[-1])))
            note = 'Barcoded under a temporary name: ' + '; '.join(near) if near else ''
        rows.append([t['name'], t['thesis'] if plain(t['name']) != plain(t['thesis']) else '', t['author'], group, t['ranks'], t, t['flags'], t['taxon'], note])

    rows.sort(key=lambda r: (r[0], r[1], r[3]))
    index = {k: {} for k in RANKS}
    table = []
    for name, printed, author, group, ranks, rec, flags, taxon, note in rows:
        ranks = ranks[:4] + [name.split()[0]]
        codes_ = [index[k].setdefault(v, len(index[k])) if v else -1 for k, v in zip(RANKS, ranks)]
        table.append([name, printed, author, group, *codes_, len(rec['inat']), len(rec['gb']), flags, taxon,
                      sorted(rec['inat'])[:3], sorted(rec['gb'])[:3], note])

    count = collections.Counter(r[GROUP] for r in table)
    before = collections.Counter(r[GROUP] for r in old['rows'])
    print('groups:', dict(sorted(count.items())), 'before:', dict(sorted(before.items())))
    if count[LISTED] + count[LISTED_BARCODED] != n_listed or count[EXCLUDED] != n_excluded:
        sys.exit('Thesis rows were lost; keeping the published list')
    if any(count[g] < before[g] * MIN_SHARE for g in (LISTED_BARCODED, NOT_LISTED)):
        sys.exit('Far fewer barcoded species than last time; keeping the published list')
    new = {'retrieved': datetime.date.today().isoformat(), 'totals': {'inat': len(observations), 'genbank': len(sequences)},
           'ranks': {k: list(index[k]) for k in RANKS}, 'rows': table}
    OUT.write_text(json.dumps(new, ensure_ascii=False, separators=(',', ':')), 'utf8')


if __name__ == '__main__':
    main()
