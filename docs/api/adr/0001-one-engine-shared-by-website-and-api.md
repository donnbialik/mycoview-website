# ADR 0001: One engine per method, shared by the website and the API

- Status: proposed (pilot), 9 Dec 2026
- Context: The brief requires that the website and outside users get the same scientific calculations, and forbids
  separate implementations. The audit found that most analysis lives inside page scripts, and that one method
  (Chao2) already exists twice with small differences.
- Decision: The API never computes a scientific quantity itself. It imports the same engine file the website runs
  (`env/server/env-api.js`; `tools/shared-engine/src/coverage.js`). Where a method lives inside a page, it is
  extracted into an engine file *before* it can be exposed, with baseline tests written first.
- Consequences: Parity is structural, and tests check it. Exposing a new tool costs an extraction first. The browser-
  script engines (attached to a global `FHX`) are imported for their side effect; this works in Workers and Node
  and needs no change to them. A cleaner module format can come later without changing behaviour.
- Alternatives rejected: rewriting methods in a server framework (two implementations); running pages headless on a
  server (heavy, fragile).
