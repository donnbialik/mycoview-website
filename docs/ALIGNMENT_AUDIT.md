# MycoView ecosystem alignment audit
December 12, 2026 · Proposed changes, not deployed

Basis: public text retrieved from the pages linked below; not a visual, authenticated, source-code or mobile audit. The YouTube About page was inaccessible, so channel copy is proposed, not a verified redline. The Connect and fungal research guide observations use indexed excerpts. This audit does not establish the latest GitHub main or preview state. No repository or channel settings were changed.

## Recommendation

Keep the field-station visual identity, existing navigation, Curiosity Generator, personal voice, provisional taxonomist section, Adopt-a-Code and Know Your Woods. Align the mission, correct overstatements and give visitors direct pathways to genuine research. Do not add a redundant flagship program or comprehensive new database in this pass.

## Priority 0 — scientific accuracy

| Location | Finding | Proposed adjustment |
|---|---|---|
| [Homepage](https://mycoview.com/) | The featured Gliophorus provisional label is framed as an organism awaiting formal description. | Use “PROVISIONAL CODE · taxonomic identity unresolved.” Explain that the code groups collections while researchers investigate whether an existing name applies or further evidence is needed. |
| [Homepage](https://mycoview.com/), [Investigate](https://mycoview.com/investigate/), [Discover](https://mycoview.com/discover/) | Repeated iNaturalist framing implies every tool/story begins there and foregrounds new names as an outcome. | Describe iNaturalist as an important field-data foundation alongside literature, specimens and sequence repositories; include reconciliation with existing names and unresolved results. |
| [NEO Myco](https://mycoview.com/neo-myco/) | Heading for Adopt-a-Code implies naming is the expected outcome. | “Help resolve their identities.” Preserve the possibility of an existing name, unresolved status or a distinct lineage. |
| [NEO Myco](https://mycoview.com/neo-myco/) | Sequencing virtually every find is presented as a mission; later text promises support for select collections. | Clarify the planned broad sequencing approach, with research-driven prioritization, permissions, capacity and oversampling exceptions. Do not invent a funded guarantee. |
| [Provisional Taxonomist](https://mycoview.com/investigate/provisional-taxonomist/) | Existing code-vs-formal-name distinction is useful. Some labels still imply “unnamed” necessarily means distinct species; the priority lesson is simplified. | Keep the existing distinction; frame codes as working groups and teach priority subject to applicability and nomenclatural rules. |

## Priority 1 — shared mission and participation

| Location | Retain | Change |
|---|---|---|
| Homepage | “See fungi differently” and field specimen card; curiosity and personal warmth | Make the founding belief visible early, introduce the three shared outcomes, and foreground an existing real-project entry alongside the Workbench. |
| [About](https://mycoview.com/about/) | Founder story, relationships, genuine research examples, acknowledgement of other clubs | Add shared purpose and explicitly connect the website, channel and regional community. Retain permission to participate at any level. |
| NEO Myco | 2027 planning status, Inocybe communis story, collecting rules, Know Your Woods, Adopt-a-Code | Lead with member-supported research and learning through participation, rather than sequencing as the primary differentiator. Describe planned shared resources and opportunities without setting unapproved fees. |
| [Learn](https://mycoview.com/learn/) | Curiosity Generator, documentation habits, playful low-pressure entry | Add “Put this into practice” connections to existing survey, code and curation tasks. No mandatory submission for playful activities. |
| Investigate | Research Navigator, Workbench, case studies and survey | Present tools as serving questions and outputs as reusable evidence; strengthen routes to existing cases and reference curation. Keep tool maturity and validation labels. |
| Provisional Taxonomist | Beginner guide, difficulty rubric, case pages, stop/watch/continue, external tools | Make this the first taxonomic pilot under the shared vision. Add reusable reference/provenance outputs and roles as capacity permits. |
| [Connect](https://mycoview.com/connect/) | Existing roles, surveys, community and research contact (indexed excerpt) | Surface concrete research tasks and feedback on contributions; distinguish public opportunities from NEO Myco membership. |
| Discover | Stories, field lessons, legacy podcast and video links | Describe The MycoView as public storytelling around real scientific questions. Link relevant stories to existing investigations and methods. |
| [Fungal research guide](https://mycoview.com/investigate/learn/) | Research disciplines and entry-level guidance | Verify stale “website coming soon” wording in the indexed excerpt; link the current NEO Myco page if still present. |
| [The MycoView](https://www.youtube.com/@TheMycoView/about) | Existing channel identity and useful legacy content | Inspect actual description, trailer and playlists before changing; use proposed copy below as a starting point. |

## Candidate public copy

### MycoView homepage

**See fungi differently.**

You don't have to become a mycologist before you can contribute to mycology. Contributing to mycology is one of the ways you become a mycologist.

MycoView is an independent mycology field station where curiosity becomes contribution. Explore real scientific questions, learn the methods, investigate evidence and help build knowledge that others can use.

Suggested actions: “Find a way to contribute” (existing Connect route) and “Open the Research Workbench” (existing tools route). Keep the featured observation as the concrete illustration; verify link destinations against the latest source before implementation.

### NEO Myco landing page

**Come curious. Contribute from day one.**

NEO Myco is a community taking shape in Northeast Ohio for people who want to do more than learn about fungi. Together, we'll investigate the fungi around us, build useful biodiversity records and help resolve real scientific questions. No prior research experience is required.

Our approach is simple: learn mycology by doing mycology. Whether you enjoy photographing mushrooms, preserving specimens, reading old papers or working with DNA, there is a way to contribute.

**A club built around real research.**

We plan to pool members' resources to support collaborative research, including field documentation, specimen preservation, microscopy and DNA sequencing. We'll learn the techniques by putting them to use on real collections and questions. Membership details and research capacity will be announced as plans are confirmed.

Retain the existing founder's Inocybe example, program sections, 2027 status, permitted-collecting language and launch-updates call to action.

### YouTube channel description — proposed, not a rewrite of verified current copy

You don't have to become a mycologist before you can contribute to mycology. Contributing to mycology is one of the ways you become a mycologist.

The MycoView explores the questions we still have about fungi and the people working to answer them. Join me for field investigations, conversations with researchers, practical methods and real taxonomic detective work, from beginner-friendly explanations to deeper scientific discussions.

At mycoview.com, you'll find research tools, guided investigations and ways to contribute. Through NEO Myco, we're bringing this philosophy into practice in Northeast Ohio.

Stay Curious. Stay Cultivating.

### Shared one-line purpose for suitable About/partner contexts

Advance our understanding of fungi by expanding who can participate in mycological research.

## Priority 2 — operating proof

Use the existing Adopt-a-Code / Provisional Taxonomist program as the first taxonomic demonstration, with NC01 as a candidate case (not yet a finalized identification). Preserve the supplied raw data, independently check reference provenance and alignment, include additional bin representatives and relevant taxa, and record competing interpretations. The earlier exploratory neighbor-joining result is not a definitive ML phylogeny or a bin-wide determination.

Create one reusable case template: question; current status; linked evidence; source-attributed names and accession corrections; method and quality checks; competing explanations; bounded tasks; contribution credit; outputs and next steps. Use the existing case architecture where feasible. Discuss interoperability and curation with Stephen Russell before committing to data infrastructure. Parallel field surveys continue under Know Your Woods and other approved projects.

## Implementation sequence

1. Adopt and version the founding vision in the repository (suggested `docs/FOUNDING_VISION.md`; verify repo conventions first).
2. Check latest main, review current page source and any recent changes; confirm channel About text directly. Create a fresh feature branch, not a redesign.
3. Fix accuracy issues first; then align homepage, About, NEO Myco and key cross-links. Preserve routes, navigation, visuals and established image pipeline. Verify existing permissions and any external links. Keep YouTube link placement consistent with current owner-approved conventions; resolve discrepancies separately rather than silently changing them.
4. Review a protected preview, including mobile presentation, accessibility, links, status claims and existing functionality. Obtain founder approval before merge; remove branch after merge per existing workflow.
5. Align channel description and future video formats after reviewing them. Do not delete legacy material.
6. Implement a pilot case and contribution feedback loop; develop partner/grant materials based on documented capacity and actual outcomes.

## Editorial guardrails

Do not disparage existing clubs, introductory workshops or academia. Avoid framing provisional codes as undescribed species, promising publication, or implying every contribution is equally evidentially useful. Do not invent partnerships, membership costs, events or launch dates. Distinguish planned from active programs. Keep language welcoming, specific, human and oriented toward curiosity rather than obligation. The shared mission is not a demand that everyone become a researcher or every walk become a formal survey.
