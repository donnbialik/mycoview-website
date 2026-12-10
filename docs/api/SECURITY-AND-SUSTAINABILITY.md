# API security and sustainability assessment

Date: 9 Dec 2026. Applies to the `/api/v1/` pilot. Figures about Cloudflare are from Cloudflare's published
documentation on that date and should be rechecked before deployment.

## 1. Hosting and computational cost

| Item | Fact | Consequence for MycoView |
|---|---|---|
| Platform | Cloudflare Pages Functions (already used by the site) | No new service |
| Free allowance | 100,000 Functions/Workers requests a day per account, reset at midnight UTC; static files are free and unlimited | The API, `/api/env/`, `/api/types`, the Explorer and the homepage's feature swap all share it |
| CPU per request (free) | 10 ms | Sets the pilot's compute limits (effort search ≤ 300 taxa; no bootstrap) |
| Subrequests per request (free) | 50 | Sets the batch limit of 8 points (up to 6 subrequests each, counting cache reads and writes conservatively) |
| Paid plan | $5/month, 10 million requests included, then $0.30 per million; CPU limit up to 5 minutes | Only needed if traffic passes ~100k/day or heavier computation (bootstrap, larger batches) is wanted |
| Upstream services | LANDFIRE, Soil Data Access: free public services | Cached for 30 days per point at the edge |

**Estimated operating cost now: $0.** At pilot-scale use (hundreds to low thousands of API calls a day) the free
allowance is ample. The realistic trigger for the $5 plan is not cost but CPU: offering bootstrap intervals or
larger effort searches. That is a decision for the owner (see "Decisions" in the pilot report).

**Risk: quota starvation.** If the daily allowance is used up, *every* Function on the account stops (or, in
"fail open" mode, Functions are skipped and static pages still load). The website's own Ecology Profile and Habitat
Profiler relay calls would fail with it. Mitigations, in order: (1) one Cloudflare rate-limiting rule on
`/api/v1/*` (the free plan includes one rule); (2) edge caching of site lookups (in place); (3) moving to the paid
plan if real demand appears. Setting "fail open" in the Pages project keeps the site readable whatever happens.

## 2. External quotas and etiquette

- **LANDFIRE ImageServer, USDA Soil Data Access:** no published per-client quota found; both are heavily used public
  services. The API sends at most two requests at a time per caller request, identifies itself with a User-Agent
  naming MycoView, and caches answers for 30 days.
- **iNaturalist** (not used by the pilot server): iNaturalist throttles at 100 requests a minute, asks for 60 or
  fewer and under 10,000 a day, and says its API is for application development, not data scraping. A server-side
  MycoView proxy would pool every caller under one allowance; this is why iNaturalist-backed tools are not exposed
  (audit, class 4). Any future server-side use needs a per-day budget and caching, and should be discussed with
  iNaturalist first.

## 3. Data licensing and redistribution

| Source | License | Redistribution in API responses |
|---|---|---|
| LANDFIRE EVT | U.S. Government work, public domain | Allowed; LANDFIRE asks that modified products be labelled so they are not confused with the original. The API returns the class code and name unmodified and names the version. |
| SSURGO via Soil Data Access | U.S. Government work, public domain | Allowed. The API names the source and retrieval date. |
| Caller-submitted incidence data | Caller's own | Processed in memory and returned; never stored. |
| iNaturalist observations (future) | Per observation: CC0, CC BY, CC BY-NC or all rights reserved; photos licensed separately | **Not automatically redistributable.** A future endpoint returning observation content must carry each record's license, or return only derived, non-expressive values (counts, dates) with attribution. |
| GBIF, NCBI, UNITE, BOLD (molecular tools, future) | Varies: GBIF records carry CC0/CC BY/CC BY-NC; NCBI has no use restrictions but submitters may hold rights; UNITE and BOLD have their own terms | Check per source before any molecular endpoint. |

## 4. Protection of obscured and sensitive coordinates

- The pilot never *outputs* a coordinate it did not receive. It does not read iNaturalist, so it cannot reveal
  true locations of obscured observations.
- **GET puts coordinates in the URL**, where Cloudflare's request logs and analytics can record them. The
  documentation tells callers to use `POST /ecology/sites` for unpublished or sensitive localities; POST bodies are
  not logged by MycoView's code.
- The edge cache key contains the rounded coordinate. The cache is not readable from outside, but anyone who can
  guess a coordinate can learn whether it is cached only through timing; this reveals nothing beyond the public map
  values. Accepted.
- Callers are warned (`coordinate-uncertainty-high`) when a coordinate's stated uncertainty makes the result
  meaningless, which is the common case for obscured iNaturalist coordinates (a ~0.2° cell).
- Future endpoints that accept observation identifiers must use only public coordinates, and must never return
  `private_location` even if a caller supplies a token. Tokens should not be accepted at all.

## 5. Privacy of user-submitted research data

- `/ecology/completeness` processes the submitted list in memory and returns. Nothing is written to KV, cache or
  logs; responses are `Cache-Control: no-store`.
- The only log line the API writes is the first line of an internal error's stack trace (no request data).
- No cookies, no accounts, no tracking. CORS allows any origin but never credentials.

## 6. Input validation, abuse prevention, limits

| Control | Value |
|---|---|
| Content type | JSON only for POST (blocks cross-site form posts) |
| Body size | 16 KB (sites), 1 MB (completeness); declared and actual size both checked |
| Batch size | 8 points; 10 datasets |
| Dataset size | ≤ 10,000 sampling units, ≤ 5,000 taxa, ≤ 200,000 entries, keys ≤ 200 characters |
| Coordinates | Finite numbers in range; missing or empty refused; rounded to 5 decimals |
| Options | Every option range-checked; unknown layers refused |
| Upstream queries | Fixed templates; only validated numbers are inserted (no SQL or URL from the caller) |
| Errors | RFC 9457; internal errors return no detail |
| Rate limiting | Not in code (no state store); recommended: one Cloudflare rate-limiting rule, e.g. 60 requests per 10 s per IP on `/api/v1/*` |
| Batch atomicity | Any invalid item refuses the whole batch before any upstream call |

## 7. Anonymous versus authenticated access

Anonymous for now ([ADR 0005](adr/0005-anonymous-access-with-limits.md)). Keys would add a store, a sign-up flow and
a barrier to the casual researcher, for a pilot whose costs are near zero. Revisit if: a heavier endpoint needs
per-user quotas, abuse appears that a rate-limit rule cannot handle, or a partner needs higher limits. Even then,
keys would be free and issued on request; no paid access without the owner's explicit approval.

## 8. Credentials and internal services

- The API reads no secrets and binds no KV namespace. It cannot reach the Explorer's data or the admin endpoints.
- The restricted Explorer (`/api/explorer/`) and admin functions keep their Cloudflare Access checks; nothing in
  `/api/v1/` imports from `explorer/server/` or `functions/api/admin/`.
- `CF_PAGES_COMMIT_SHA` (a public build fact) is the only environment value read, for reproducibility.
