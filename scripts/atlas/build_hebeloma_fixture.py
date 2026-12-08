"""Build the Hebeloma subsect. Denudata ITS fixture from GenBank.

Source study: Eberhardt U, Beker HJ, Vesterholt J (2015) Decrypting the Hebeloma crustuliniforme complex:
European species of Hebeloma section Denudata subsection Denudata (Agaricales). Persoonia 35: 101-147.
https://doi.org/10.3767/003158515X687704. Loci: ITS, RPB2, MCM7, mtSSU, with morphology.

Usage (repository root; needs network access to NCBI E-utilities, or a saved GenBank file):
  python3 -I scripts/atlas/build_hebeloma_fixture.py tests/fixtures/atlas/empirical/hebeloma [saved.gb]

Selects ITS records with accessions KM390000-KM391000 whose GenBank organism is one of the species the paper
treats in subsect. Denudata (plus H. mediorufum, the outgroup), and writes:
  sequences.fasta   the sequences as deposited (no trimming, no reorientation)
  records.csv       accession, organism as filed, accepted label, label grade, why the label differs (if it does),
                    voucher, HJB number, type material, ITS genotype note, length
Label corrections are only those stated in the paper and listed in CORRECTIONS below.
"""
import csv, re, sys, time, urllib.request
from pathlib import Path

DENUDATA = ['aanenii', 'alpinum', 'aurantioumbrinum', 'eburneum', 'perpallidum', 'ochroalbidum', 'albocolossum',
            'geminatum', 'helodes', 'louiseae', 'luteicystidiatum', 'lutense', 'minus', 'pallidolabiatum',
            'perexiguum', 'salicicola', 'crustuliniforme', 'mediorufum']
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


def main(out_dir, saved=None):
    gb = Path(saved).read_text() if saved else fetch_gb()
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
    rows.sort(key=lambda x: x['accession'])
    out = Path(out_dir); out.mkdir(parents=True, exist_ok=True)
    with open(out / 'sequences.fasta', 'w') as f:
        for x in rows:
            f.write(f">{x['accession']}\n")
            for i in range(0, len(x['seq']), 80):
                f.write(x['seq'][i:i + 80] + '\n')
    cols = ['accession', 'organism_as_filed', 'label', 'label_grade', 'label_change', 'voucher', 'hjb', 'type_material', 'its_genotype', 'length']
    with open(out / 'records.csv', 'w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction='ignore')
        w.writeheader(); w.writerows(rows)
    print(len(rows), 'records')


if __name__ == '__main__':
    import urllib.parse
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
