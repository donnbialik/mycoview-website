# Atlas of Fungal Barcode Performance: scientific design

Status: **draft, Phase 1** (approved 7 Dec 2026). Owner: Donn. This is the permanent design document for MycoView's
research tools: the ITS Bin Comparator (including its genus portrait), the Barcode Reliability Explorer, the
placement tool and the Research Navigator. It replaces nothing in those tools yet; changes reach them only through
reviewed pull requests and previews.

Source documents: the brief *MycoView — Atlas of Fungal Barcode Performance* v0.1 (6 Dec 2026) and the Phase 0 audit
(MycoView Website project, `claude/atlas-phase0-audit-2026-12-06.md`). Where this document differs from the brief, it
says so and why.

## 1. Purpose

The Atlas investigates when, where and why a molecular marker supports fungal identification, and where it does not.
It is not a database that assumes ITS identifies species. It never names, splits or merges taxa, never publishes a
universal cutoff, and never turns clusters into species counts.

Mission: democratise the production of scientific evidence without oversimplifying its interpretation.

## 2. Principles (from the brief, kept)

1. Marker suitability is lineage-specific (Aime et al. 2021, https://doi.org/10.1186/s43008-021-00063-1).
2. Performance is local: sections, clades, complexes and pairs, not genus averages.
3. A type anchors a name; it does not define a species' variation. Anchoring and representativeness are reported apart.
4. Evidentiary symmetry: identical barcodes do not show conspecificity; different barcodes do not show heterospecificity.
5. Biological hierarchy: reads, consensus sequences, variants, copies, specimens, genets, populations, groups and
   species hypotheses are kept distinct. Several sequences from one specimen are one specimen.
6. Independent validation needs independent labels (section 4).
7. Evidence is weighed by how well it distinguishes competing hypotheses.
8. Uncertainty is shown, never hidden in a composite score. "Unresolved", "insufficient data", "conflicting
   evidence" and "not assessed" are results.
9. The next step recommended is the one most likely to distinguish the hypotheses, not automatically another gene.
10. Every assessment is reproducible and versioned; a new result never silently overwrites an older one.

## 3. Changes to the brief

1. **Independence is graded, not yes/no** (decision 7 Dec 2026). See section 4.
2. **Reference completeness is part of every scope.** A barcode gap depends on which close relatives were sampled.
   Each assessment records described versus sampled species and known close relatives that are missing.
3. **One declared default analysis per scope.** Alternatives (distance model, weighting, treatment) are sensitivity
   analyses, not equal results, so portraits stay comparable.
4. **"Divergence time" is not an Atlas variable** until a scope has its own dated tree.
5. **Acceptance is method parity, not matching numbers.** Threshold optima on collapsed haplotype pairs are often flat;
   they are reported as the whole interval of tied optima, with both error directions and the equality rule.
6. **Composite scores are retired in MycoView's own tools** (decision 7 Dec 2026): the comparator's evidence-support
   level gives way to its eight separate checks.
7. **Automated delimitation is exploratory only** (decision 7 Dec 2026): the placement tool's ASAP and mPTP
   partitions are shown as exploratory, not as verdicts.

## 4. Label provenance and independence grades

Contract `label-provenance/1` (`explorer/contract/provenance.js`). Every label carries:

- **source**: type, expert_vouchered, published, expert_unvouchered, sequence_derived, pipeline, unknown.
- **grade**, its independence from the marker under test:

| Grade | Meaning | Wording allowed for marker–label agreement |
|---|---|---|
| a | Set without the marker (morphology, chemistry, ecology, unlinked loci) | independent validation |
| b | Multilocus evidence that includes the marker or a linked locus | partly independent corroboration |
| c | Some assignments settled by the marker itself | retrospective concordance |
| d | Set from the marker alone | retrospective concordance |
| unknown | Not established | retrospective concordance |

- **marker_contributed**: yes, no or unknown (consistent with the grade).

Rules: loci of the nuclear ribosomal cistron (ITS1, 5.8S, ITS2, LSU, SSU, IGS) are linked, so ITS plus LSU is grade d
for ITS. An assessment's wording follows its weakest label grade. A published identification is not grade a merely
because it is published: what matters is whether the marker contributed.

## 5. The unit of assessment

Contract `atlas-assessment/1` (draft, `explorer/contract/atlas-assessment.js`): **scope × marker/region × frozen
dataset × taxonomic treatment × method × intended use**, with version and date. Required content: how the scope was
defined and its completeness; the dataset's SHA-256; every label with its provenance; distance model, weighting, gap
treatment and software; the outcome; denominators; labels whose variation cannot be estimated; any threshold as an
interval with both error counts; unknowns and limitations. Since 8 Dec 2026 a threshold lists every range of tied optima (`intervals`), because tied optima can be separated by worse thresholds; and an optional `types` block records how a type anchors its name and how common its variant is in the sample, as two findings, never one score. The outcome list includes "out of reference". The validator refuses claims sequence data cannot support
(e.g. "same species", "confirmed species", "100% reliable") and refuses "independent validation" unless every label
is grade a. A scope derived from the marker itself can only describe variation, never test the marker.

## 6. Validation fixtures

In `tests/fixtures/atlas/` (public, so others can reproduce; the engine pins them by hash). Run `npm run test:atlas`.

| Fixture | Role | Status |
|---|---|---|
| `empirical/parmelina` (Del-Prado et al. 2026) | Parity test: reproduces the published threshold analysis | All published numbers reproduced from the authors' GTR+Γ method (7 Dec 2026) |
| `empirical/hebeloma` (Eberhardt et al. 2015) | Grade-b labels, shared barcodes, phased copies, partial types, singleton | 255 records; labels checked against the paper's specimen lists (226 agree, none conflicts, 29 unconfirmable) |
| `synthetic/` (made up, seeded) | Guardrails for cases with no empirical example: uncommon type variant, missing sister, merged consensus, tied optima in separate ranges, label-grade change, reproductive claim, out of reference | 7 cases built 8 Dec 2026; 6 behaviours still pending in the tools, listed as todo tests |

The engine's parity harness (`harness/atlas/parity_parmelina.py` in barcode-reliability-explorer) reads these fixtures by hash; its last run passed all 9 checks and found that the species-level optimum depends on the pair weighting (0.0068 per haplotype pair, 0.0045 per specimen pair, 0.0114 per species pair).

Parmelina is a parity test run beside *Hebeloma*, not the sole first acceptance test (decision 7 Dec 2026): its labels
are partly ITS-derived and no haplotype is shared between species.

## 7. Release gates

- **Gate 1** (end of Phase 1): every fixture passes; the Parmelina discrepancy log is complete; two reviewers have read it.
- **Gate 2**: reading test with 3–5 real NEO Myco members (not simulated readers).
- **Gate 3**: independent review by fungal systematists before any Atlas page is published.

## 8. Decision log

| Date | Decision |
|---|---|
| 7 Dec 2026 | Phase 0 and Phase 1 approved; comparator changes go through a preview before merge |
| 7 Dec 2026 | Placement ASAP/mPTP output relabelled exploratory now |
| 7 Dec 2026 | Comparator evidence-support level retired; eight checks shown separately |
| 7 Dec 2026 | Fixtures in the public website repository |
| 7 Dec 2026 | Independence grades (a)–(d) adopted |
| 7 Dec 2026 | Parmelina runs beside *Hebeloma* |
| 7 Dec 2026 | No data request to the Del-Prado authors needed: their GTR+Γ method reproduces 229 and 173 |
| 8 Dec 2026 | Synthetic fixtures added; assessment format records separate ranges of tied optima, a types block and an out-of-reference outcome |
