"""Build the Hebeloma subsect. Denudata ITS fixture from GenBank.

Source study: Eberhardt U, Beker HJ, Vesterholt J (2015) Decrypting the Hebeloma crustuliniforme complex:
European species of Hebeloma section Denudata subsection Denudata (Agaricales). Persoonia 35: 101-147.
https://doi.org/10.3767/003158515X687704. Loci: ITS, RPB2, MCM7, mtSSU, with morphology.

Usage (repository root; needs network access to NCBI E-utilities, or a saved GenBank file):
  python3 -I scripts/atlas/build_hebeloma_fixture.py tests/fixtures/atlas/empirical/hebeloma [saved.gb [paper.xml]]

Selects ITS records with accessions KM390000-KM391000 whose GenBank organism is one of the species the paper
treats in subsect. Denudata (plus H. mediorufum, the outgroup), and writes:
  sequences.fasta   the sequences as deposited (no trimming, no reorientation)
  records.csv       accession, organism as filed, accepted label, label grade, why the label differs (if it does),
                    voucher, HJB number, type material, ITS genotype note, length
Label corrections are only those stated in the paper and listed in CORRECTIONS below.

Paper check (column paper_check): each record's HJB number is looked up in the paper's lists of examined
collections (PMC full text, read from NCBI E-utilities). "agrees": the HJB number is listed only under the record's
label; "also cited under X": listed under the label and mentioned in another species' treatment; "listed under X":
a conflict; "not in the lists": not found (e.g. the outgroup, or a type whose database number is not printed);
"no HJB number": GenBank gives none.
"""
import csv, re, sys, time, urllib.request
from pathlib import Path

DENUDATA = ['aanenii', 'alpinum', 'aurantioumbrinum', 'eburneum', 'perpallidum', 'ochroalbidum', 'albocolossum',
            'geminatum', 'helodes', 'louiseae', 'luteicystidiatum', 'lutense', 'minus', 'pallidolabiatum',
            'perexiguum', 'pusillum', 'salicicola', 'crustuliniforme', 'mediorufum']
# Names the paper treats as synonyms of an accepted species.
SYNONYMS = {'perpallidum': 'eburneum', 'ochroalbidum': 'eburneum', 'albocolossum': 'eburneum'}
# Single records whose GenBank name disagrees with the paper.
CORRECTIONS = {'KM390757': ('Hebeloma eburneum', 'filed as H. crustuliniforme; the paper lists it as the lectotype of var. tiliae, placed under H. eburneum')}
EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/'


def fetch_gb():
    term = 'Hebeloma[Organism] AND KM390000:KM391000[accn]'
    u = EUTILS + 'esearch.fcgi?db=nuccore&retmax=2000&term=' + urllib.parse.quote(term)
    ids = re.findall(r'<Id>(\d+)</Id>', urllib.request.urlopen(u, timeout=60).read().decode())
    gb = ''
    for i in range(0, len(ids), 100):
        u = EUTILS + 'efetch.fcgi?db=nuccore&rettype=gb&retmode=text&id=' + ','.join(ids[i:i + 100])
        gb += urllib.request.urlopen(u, timeout=120).read().decode()
        time.sleep(0.5)
    return gb


def qual(block, name):
    m = re.search(r'/' + name + r'="([^"]*)"', block, re.S)
    return re.sub(r'\s+', ' ', m.group(1)).strip() if m else ''


def parse(gb):
    for rec in gb.split('\n//'):
        m = re.search(r'^VERSION\s+(\S+)', rec, re.M)
        if not m:
            continue
        acc = m.group(1)
        definition = re.sub(r'\s+', ' ', re.search(r'^DEFINITION\s+(.*?)\n(?=ACCESSION)', rec, re.S | re.M).group(1))
        src = re.search(r'^\s{5}source\s.*?(?=^\s{5}\S|^ORIGIN)', rec, re.S | re.M)
        src = src.group(0) if src else ''
        seq = re.sub(r'[^a-zA-Z]', '', rec.split('ORIGIN', 1)[1]).upper() if 'ORIGIN' in rec else ''
        yield {'acc': acc, 'definition': definition, 'organism': qual(src, 'organism'), 'voucher': qual(src, 'specimen_voucher'),
               'type_material': qual(src, 'type_material'), 'note': qual(src, 'note'), 'seq': seq}


# Where each species' type statement starts in the paper's text (order of the treatments), found by the type's
# herbarium number; used to split the "Additional specimens examined" lists by species.
TYPE_KEYS = {'aanenii': '173987-66', 'alpinum': 'GK13674', 'aurantioumbrinum': '173985-64', 'eburneum': 'GM1122',
             'geminatum': 'JV96-341', 'helodes': '00053920', 'louiseae': '173982-61', 'luteicystidiatum': '166233-72',
             'lutense': '59.232', 'minus': 'BR69-15', 'pallidolabiatum': '174908-17', 'perexiguum': '173979-58',
             'pusillum': 'JV91-685', 'salicicola': '173977-56'}


def paper_lists(xml):
    """HJB number -> set of species whose treatment lists it (type statement or additional specimens)."""
    import html
    t = re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', xml)))
    body = t[:t.find('Fig. 5 Photo of')] if 'Fig. 5 Photo of' in t else t
    key_start = body.find('Key to Hebeloma section Denudata')
    pos = {}
    for sp, k in TYPE_KEYS.items():
        i = body.find(k, key_start)
        pos[sp] = i if i >= 0 else key_start
    order = sorted(pos.items(), key=lambda kv: kv[1])
    nxt = {order[i][0]: (order[i + 1][1] if i + 1 < len(order) else len(body)) for i in range(len(order))}
    spans = {sp: [(p - 400, p + 700)] for sp, p in order}
    for m in re.finditer(r'Additional specimens examined', body):
        sp = [s for s, p in order if p < m.start()][-1]
        spans[sp].append((m.start(), nxt[sp]))
    out = {}
    for sp, L in spans.items():
        for a, b in L:
            for h in re.findall(r'HJB\s?(\d+)', body[max(0, a):b]):
                out.setdefault('HJB' + h, set()).add(sp)
    return out


def check(label, hjb, lists):
    if not hjb:
        return 'no HJB number'
    if hjb not in lists:
        return 'not in the lists'
    ep, where = label.split()[1], lists[hjb]
    if where == {ep}:
        return 'agrees'
    if ep in where:
        return 'also cited under ' + ', '.join(sorted(where - {ep}))
    return 'listed under ' + ', '.join(sorted(where))


def main(out_dir, saved=None, paper=None):
    gb = Path(saved).read_text() if saved else fetch_gb()
    xml = Path(paper).read_text() if paper else urllib.request.urlopen(EUTILS + 'efetch.fcgi?db=pmc&id=4713102&rettype=xml', timeout=120).read().decode()
    lists = paper_lists(xml)
    rows = []
    for r in parse(gb):
        if 'internal transcribed spacer' not in r['definition'].lower():
            continue
        parts = r['organism'].split()
        if len(parts) < 2 or parts[0] != 'Hebeloma' or parts[1] not in DENUDATA:
            continue
        base = r['acc'].split('.')[0]
        label, why = f"Hebeloma {SYNONYMS.get(parts[1], parts[1])}", ''
        if parts[1] in SYNONYMS:
            why = f'synonym of H. {SYNONYMS[parts[1]]} in the paper'
        if base in CORRECTIONS:
            label, why = CORRECTIONS[base]
        hjb = re.search(r'HJB\s?(\d+)', r['voucher'] + ' ' + r['note'])
        geno = re.search(r'its-genotype ([ab])', r['note'])
        rows.append({'accession': r['acc'], 'organism_as_filed': r['organism'], 'label': label, 'label_grade': 'b',
                     'label_change': why, 'voucher': r['voucher'], 'hjb': f'HJB{hjb.group(1)}' if hjb else '',
                     'type_material': r['type_material'], 'its_genotype': geno.group(1) if geno else '',
                     'length': len(r['seq']), 'seq': r['seq']})
        rows[-1]['paper_check'] = check(label, rows[-1]['hjb'], lists)
    rows.sort(key=lambda x: x['accession'])
    out = Path(out_dir); out.mkdir(parents=True, exist_ok=True)
    with open(out / 'sequences.fasta', 'w') as f:
        for x in rows:
            f.write(f">{x['accession']}\n")
            for i in range(0, len(x['seq']), 80):
                f.write(x['seq'][i:i + 80] + '\n')
    cols = ['accession', 'organism_as_filed', 'label', 'label_grade', 'label_change', 'voucher', 'hjb', 'type_material', 'its_genotype', 'length', 'paper_check']
    with open(out / 'records.csv', 'w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction='ignore')
        w.writeheader(); w.writerows(rows)
    print(len(rows), 'records')


if __name__ == '__main__':
    import urllib.parse
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None, sys.argv[3] if len(sys.argv) > 3 else None)
