# Parmelina ITS benchmark fixture

Empirical fixture for the Atlas validation suite (docs/atlas/DESIGN.md, section 6). Role, decided 7 Dec 2026:
a **parity test run beside the *Hebeloma* benchmark**, not the sole first acceptance test, because its labels are
partly ITS-derived (grade c) and no haplotype is shared between species.

## Source and licence

Del-Prado R, Pizarro D, Alors D, Amo de Paz G, Rebollo Z, Sánchez M, Lumbsch HT, Divakar PK (2026). Divergence time
determines the performance of the fungal internal transcribed spacer (ITS) DNA barcode in the lichen-forming
ascomycete genus *Parmelina*. Journal of Fungi 12(10): 720. https://doi.org/10.3390/jof12100720

Data: Zenodo 20664736 (v1, alignments and trees, 12 Jun 2026) and Zenodo 22933871 (v2, scripts and derived tables,
24 Sep 2026). Both CC BY 4.0. Files below are copied unchanged unless marked *derived here*.

| File | Origin | SHA-256 |
|---|---|---|
| `ParmelinaDataMatrixHaplotype2025BP.fas` | Zenodo v1, unchanged: 96 aligned haplotypes (94 ingroup + 2 outgroup), 454 positions | `53101a68f5be15148d4545afc187062ad4a3fc2d9682294ae12ea54e0828730c` |
| `haplotype_assignment.csv` | Zenodo v2 `outputs/`, unchanged: haplotype → subclade → species | `2dc431b77219422f7b5190d2d5ea7965c31e32fe8bc03e8f75bf02192204d1be` |
| `specimen_assignment.csv` | Zenodo v2 `outputs/`, unchanged: 749 sequences → haplotype → subclade → species | `0b32080b2e80522bdd573a144e670a0761d0f17e40ff53e69b367229d11b913b` |
| `pairwise_tn93_deposited.csv` | Zenodo v2 `outputs/pairwise_distances_long.csv`, renamed only: 4,371 haplotype pairs, TN93+Γ (α 0.455), pairwise deletion | `70c7b5053e3bb0c325ab8b4b6cfddbf66d2624e3588ceee674c7a4c3fa81a167` |
| `gtrG6_params.json` | *derived here*: GTR+Γ(6) fitted with the authors' phangorn code (their `05b_mldist.R`, phangorn 2.12.1, R 4.3) | `d667910b757f6ad4186a768eaa6b2f940775b79fb8fb11d40787dd026f0ddfe8` |
| `pairwise_gtrG6_recomputed.csv` | *derived here*: GTR+Γ(6) pairwise ML distances, pairwise deletion, by `scripts/atlas/parmelina_gtrG6.py` (a Python port of the authors' `05b_mldist.R`); the deposited TN93 value beside each pair | `4113aff7bf79a49f9f9afaa9359bf965882c2090a87403d991f359663d721447` (re-running the script elsewhere may differ in the 8th decimal; tests compare within 1e-6) |

## What the labels rest on

- Species concepts follow published multilocus and RAD-seq studies cited by the authors.
- Specimens were identified by morphology and chemistry; **morphologically ambiguous specimens were assigned by ITS
  phylogeny** (paper, Methods 2.1). The deposited `03_assign.R` gives every haplotype a species by its ITS subclade.
  Of 385 sequences whose names begin `Pti`, 138 are labelled *P. clandestina*, 97 *P. mediterranea* and 150
  *P. tiliacea*.
- Label grades used in `assessment.json`: grade **c** for the four *P. tiliacea* aggregate species, grade **b** for the rest.

## Expected results

`expected.json`. All published threshold numbers reproduce from the GTR+Γ distances; the deposited TN93 table
gives different error counts at the optimum. Recomputed 7 Dec 2026.
