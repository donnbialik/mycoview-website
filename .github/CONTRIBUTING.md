# Contributing to MycoView

MycoView is shared research infrastructure for mycology. Its principles: cooperation over competition,
contribution over recognition, scientific rigour without needless barriers, shared infrastructure instead of
duplicated work, and transparency, reproducibility and intellectual humility.

**You do not need to write code to shape MycoView.** Most of the valuable contributions are scientific: a research
question, a method, a reference, a known-answer dataset, a doubt about a result.

## Ways to contribute

| You want to… | Use |
|---|---|
| Ask for a capability in a tool or the API | Issue: *Feature request* |
| Propose a new analysis or a change to a calculation | Issue: *Scientific methodology proposal* |
| Say a result or label claims more than the evidence supports | Issue: *Scientific validity concern* |
| Question an estimator, test, interval or threshold | Issue: *Statistical concern* |
| Report something broken | Issue: *Bug report* |
| Flag wrong, stale or missing source data | Issue: *Data quality issue* |
| Use MycoView from your platform, or need more from the API | Issue: *External integration request* |
| Suggest a dataset | Issue: *Request an additional data source* |
| Fix unclear documentation | Issue: *Documentation improvement* |
| Float an early idea or ask a question | Discussions |

Start at <https://github.com/donnbialik/mycoview-website/issues/new/choose>.

## How scientific changes are handled

A change to how something is calculated is reviewed on its own, separately from software changes, and gets a new
method version (docs/api/RESPONSE-STANDARD.md, "Method changes"). Expect questions about literature, assumptions,
validation and what results should *not* be taken to mean. Concerns about validity are treated as contributions,
not complaints.

## Code

Branch from `main`, keep pull requests small, and run `npm run test:api` (and the tool's own tests) before opening
one. Scientific calculations live in engine files shared by the website and the API; do not add a second
implementation (docs/api/ARCHITECTURE.md). Never commit tokens, private specimen coordinates or credentials.

## Acknowledgment

Meaningful scientific and technical contributions are acknowledged by name (or handle, if you prefer) in the
changelog entry and the documentation of the method or feature they shaped, and in the response metadata of an
endpoint where a contributor's method or dataset is used. Tell us in your issue how you would like to be credited,
or if you prefer not to be. Contributions to data and methods should also be cited in any publication that relies
on them, through the references MycoView lists.
