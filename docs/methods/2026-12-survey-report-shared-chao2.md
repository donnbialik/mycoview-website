# Methods note: Survey Report switches to the shared Chao2 and coverage engine

- Tool: Survey Report (`/investigate/survey-report/`)
- Method version: `survey-chao2/1` → `survey-chao2/2`
- Date: 10 Dec 2026. Approved by the owner on 10 Dec 2026 (decision 5 of the API pilot report).
- Background: the API readiness audit (`docs/api/TOOL-READINESS-AUDIT.md`) found that Survey Report computed
  Chao2 and sample coverage with its own formulas, separate from the shared engine
  (`tools/shared-engine/src/coverage.js`) used by Coverage Check and the public API.

## What changes

Survey Report now calls the shared engine (`FHX.coverage.stats`, `.chao2`, `.coverageAt`), served to the page as
`/investigate/shared/coverage.js`, a byte-identical copy of the engine file (a test enforces this). Nothing else
changes: the sampling unit is still a date with records, the bias correction (m−1)/m and the 95% log-normal
interval are unchanged in form, and pages still show no estimate with fewer than two dates.

## Why

1. One implementation per method (`docs/api/adr/0001`). Two implementations of the same estimator had already
   drifted apart.
2. The shared engine reproduces the published outputs of iNEXT 3.0.2, the reference implementation (Hsieh, Ma &
   Chao 2016), in its test suite. The old page formulas were not tested against a reference.

## Effect on results

The Chao2 point estimate is identical in every case tested. Differences, old → new:

| Case | Chao2 | 95% interval, old | 95% interval, new | Coverage, old | Coverage, new |
|---|---|---|---|---|---|
| Singletons and doubletons both present | 13.667 | 10.507–36.539 | 10.507–36.538 | 0.885 | 0.885 |
| Park-sized (60 dates, 140 taxa) | 144.015 | 140.791–160.375 | 140.791–160.374 | 0.996 | 0.996 |
| No doubletons | 13.400 | 8.858–41.995 | 8.858–41.994 | **0.818** | **0.831** |
| Nothing undetected (no singletons) | 4.000 | **4.000–4.000** | **4.000–5.389** | 1.000 | 1.000 |
| One singleton, no doubletons | 4.000 | **4.000–4.000** | **4.000–5.742** | **0.909** | **1.000** |
| One date only | none | none | none | none | none |

- Intervals move in the third decimal place because the old code used z = 1.96 and the engine uses the exact
  normal quantile (1.95996…). Negligible.
- **No doubletons:** the old coverage formula, `1 − (Q1/U)·((m−1)Q1 / ((m−1)Q1 + 2Q2))`, reduces to `1 − Q1/U`
  when Q2 = 0. iNEXT (Chat.Sam; Chao et al. 2014, Appendix C, eq. C.7) uses `(m−1)(Q1−1) / ((m−1)(Q1−1) + 2)` in
  that case. The new value is iNEXT's.
- **Nothing estimated as undetected (f0 = 0):** the old code collapsed the interval to [Sobs, Sobs], implying
  certainty. iNEXT keeps a non-zero upper bound, which better reflects that a small survey cannot rule out more
  species. This is the change with the most interpretive weight, and it moves toward caution.

Surveys with many dates and both singletons and doubletons, which covers almost every real park survey, see no
visible change.

## Validation

- `tests/chao2-consistency.test.mjs`: the page's `chao2()` now equals the engine exactly in all six cases above, and
  the served copy is byte-identical to the engine file.
- The engine's agreement with iNEXT 3.0.2: `tools/shared-engine/test/unit.cjs`.

## References

- Chao A. (1987). Biometrics 43: 783–791. doi:10.2307/2531532
- Chao A., Gotelli N.J., Hsieh T.C., et al. (2014). Ecological Monographs 84: 45–67. doi:10.1890/13-0133.1
- Hsieh T.C., Ma K.H., Chao A. (2016). Methods in Ecology and Evolution 7: 1451–1456. doi:10.1111/2041-210X.12613
