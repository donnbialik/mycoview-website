# ADR 0002: Cloudflare Pages Functions, no new infrastructure

- Status: proposed (pilot), 9 Dec 2026
- Context: MycoView is an independent, resource-conscious initiative. The site already serves Functions from
  Cloudflare Pages (`/api/env/`, `/api/types`, the Explorer). The brief forbids new microservices, databases, paid
  infrastructure or complex authentication without a demonstrated need.
- Decision: `/api/v1/` is one more Pages Function (`functions/api/v1/[[path]].js` → `api/server/router.js`),
  stateless, with no bindings. Upstream answers are cached with the Workers Cache API.
- Consequences: $0 at pilot scale. Free-plan limits (10 ms CPU, 50 subrequests, 100k requests a day shared by the
  whole account) shape the pilot's limits: no bootstrap, effort search only for ≤ 300 taxa, 8 points per batch.
  API traffic shares a quota with the website (mitigation in SECURITY-AND-SUSTAINABILITY.md).
- Alternatives rejected: a separate Worker or project (same account quota, more to run); a Python service for
  statistics (new hosting, second implementation).
