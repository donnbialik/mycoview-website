# Hebeloma subsect. Denudata ITS fixture

Empirical fixture for the Atlas validation suite (docs/atlas/DESIGN.md, section 6). Role, decided 7 Dec 2026: run
beside the Parmelina parity test, because it has what Parmelina lacks: multilocus labels (grade b), different
accepted species with identical ITS, and phased ITS copies from single specimens.

## Source

Eberhardt U, Beker HJ, Vesterholt J (2015). Decrypting the *Hebeloma crustuliniforme* complex: European species of
*Hebeloma* section *Denudata* subsection *Denudata* (Agaricales). Persoonia 35: 101–147.
https://doi.org/10.3767/003158515X687704 (open access, PMC4713102). Loci: ITS, RPB2, MCM7, mtSSU, with morphology.

Sequences are public GenBank records, retrieved 7 Dec 2026 with `scripts/atlas/build_hebeloma_fixture.py`
(ITS records KM390000–KM391000 filed under a species the paper treats in the subsection, plus the outgroup
*H. mediorufum*). *H. pusillum*, treated in the paper with an epitype, was added on 7 Dec 2026 after the first build left it out.

| File | Content | SHA-256 |
|---|---|---|
| `sequences.fasta` | 255 ITS sequences as deposited (no trimming or reorientation) | `20f918c922142db07274e4c6ee1f23c2029e2fb9c4973597a6768adb32f55151` |
| `records.csv` | accession, name as filed, accepted label, label grade, label change, voucher, HJB number, type material, ITS genotype, length, paper check | `0d015bc0bc3c1a9bf07a51fc9081dced056f66940d9bfbb693a7b109d952da30` |

## Labels

- Every label is grade **b**: the paper's species rest on four loci including ITS, plus morphology.
- Changes from the GenBank name: *H. perpallidum*, *H. ochroalbidum* and *H. albocolossum* records are mapped to
  *H. eburneum* (synonyms in the paper); KM390757, filed as *H. crustuliniforme*, is the lectotype of var. *tiliae*,
  placed under *H. eburneum*.
- **Checked against the paper (7 Dec 2026).** Each record's HJB number was looked up in the paper's lists of
  examined collections (column `paper_check`, method in the builder's docstring). 226 records agree with their label;
  4 agree and are also mentioned in another species' discussion; 9 are not in the lists (the 4 outgroup records,
  4 others and one *H. pusillum*); 16 have no HJB number in GenBank. **No record is listed under a different species.**
  The check is a text match, not a reading of each entry; the 29 records it cannot confirm (13 found ambiguously or not at all, 16 with no HJB number) are marked in `records.csv`.

## What the fixture tests

- **Shared barcode between accepted species** (brief fixture 1): KM390773 (*H. eburneum*, HJB12327) is identical,
  over its whole gap-free overlap of 620–684 bases, to six *H. alpinum* records. It must be reported as a shared
  barcode, with no merge wording. Every one of these six pairs involves the same *H. eburneum* record, so a record
  problem is a competing explanation that the output should leave open.
- **Variants within one specimen** (brief fixture 9): records with ITS genotype a and b from one collection (same HJB
  number), e.g. the *H. pallidolabiatum* holotype KM390702/KM390703. They are one specimen, never two collections.
- **Partial type reads** (brief fixture 7): the *H. alpinum* lectotype KM390768 and the *H. lutense* isotype
  KM390578 are short reads (324 and 366 bases as deposited) that the 4 Dec evaluation found to cover one spacer each.
- **Singleton** (brief fixture 8): *H. perexiguum* has one record, its holotype.

Expected values: `expected.json`. The 4 Dec evaluation also found identical pairs once homopolymer indels and
ambiguity codes are allowed (e.g. *H. aanenii* KM390742 = *H. eburneum* KM390773); those depend on comparison
settings and are not asserted here.
