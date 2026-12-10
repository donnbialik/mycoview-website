# ADR 0003: Every answer is a `mycoview-response/1` envelope with evidence kinds

- Status: proposed (pilot), 9 Dec 2026
- Context: An API detaches numbers from the page that explained them. The brief lists the metadata every analytical
  response needs and asks that observations, measurements, associations, estimates, heuristics, hypotheses and
  validated conclusions be kept distinct.
- Decision: One envelope for all endpoints (sections always present), and a fixed vocabulary of seven evidence
  kinds that every result field is labelled with. `validated_conclusion` is reserved; tests fail if a pilot
  endpoint uses it. Interpretation is given as two lists, `means` and `does_not_mean`.
- Consequences: Responses are larger (a few KB of metadata). Consumers can rely on one shape. Writing the
  `does_not_mean` list becomes part of designing an endpoint.
- Alternatives rejected: metadata only in documentation (lost when results are copied); a single confidence score
  (hides the kind of uncertainty; the Atlas design already rejects composite scores).
