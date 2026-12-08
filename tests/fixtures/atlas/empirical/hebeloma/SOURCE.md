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
*H. mediorufum*).

| File | Content | SHA-256 |
|---|---|---|
| `sequences.fasta` | 242 ITS sequences as deposited (no trimming or reorientation) | `c4ef8f645887678999356dcce3ff4fca2d5e3be69547f7f82b8cb88f85b75a45` |
| `records.csv` | accession, name as filed, accepted label, label grade, label change, voucher, HJB number, type material, ITS genotype, length | `4738c27c2b216deff0e61be282f30e5b74a75ea2cba14893ed3b0dae76bd5635` |

## Labels

- Every label is grade **b**: the paper's species rest on four loci including ITS, plus morphology.
- Changes from the GenBank name: *H. perpallidum*, *H. ochroalbidum* and *H. albocolossum* records are mapped to
  *H. eburneum* (synonyms in the paper); KM390757, filed as *H. crustuliniforme*, is the lectotype of var. *tiliae*,
  placed under *H. eburneum*.
- **Open before Gate 1:** the other labels are the GenBank names; they have not yet been re-checked here against the
  paper's specimen table. The 4 Dec 2026 evaluation matched 210 of 241 records by HJB number and found only KM390757 in conflict.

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
