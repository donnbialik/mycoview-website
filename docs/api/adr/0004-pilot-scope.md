# ADR 0004: Pilot scope is site characterization and inventory completeness

- Status: proposed (pilot), 9 Dec 2026
- Context: The brief asks for the smallest scientifically defensible ecology pilot. Candidates were judged on
  whether the method already sits in an engine, whether it adds inference, its validation evidence, upstream
  quotas, licensing and compute.
- Decision: Two capabilities.
  1. *Collection-site environment* (LANDFIRE vegetation, SSURGO soil): already server-side for the website, public-
     domain data, no inference added.
  2. *Inventory completeness* (sample coverage, Chao2, effort to target): a dependency-free engine that reproduces
     iNEXT 3.0.2's published outputs, computed on caller-supplied data (no quota, no licensing issue).
  Not in the pilot: habitat comparison and enrichment (multiple-comparison and background issues unresolved),
  co-occurrence (needs server-side iNaturalist and a null model), phenology (observer effort confounded), the
  returns rating (working scale), molecular tools (Atlas Gate 1 pending).
- Consequences: The pilot exercises both kinds of endpoint the API will have: data lookups with provenance and
  quotas, and pure computation with assumptions and uncertainty.
