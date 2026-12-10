# ADR 0005: Anonymous access, limited by size, caching and one rate-limit rule

- Status: proposed (pilot), 9 Dec 2026
- Context: The brief asks for no unnecessary barriers and no complex authentication without need; also for abuse
  prevention and operational sustainability.
- Decision: No keys or accounts. Limits on body size, batch size and dataset size in code; 30-day edge caching for
  map lookups; one Cloudflare rate-limiting rule on `/api/v1/*` (free plan includes one), to be set by the owner.
- Consequences: Zero friction for researchers. No per-user quotas; a burst from one address is handled by the rule.
  Revisit (free keys) if a partner needs higher limits or abuse appears that the rule cannot handle.
