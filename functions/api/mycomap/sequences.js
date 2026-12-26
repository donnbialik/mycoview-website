// Cloudflare Pages Function: GET /api/mycomap/sequences?inat=1,2,3 (used by the Sequencing Plate Tagger).
// Implementation and safety notes: src/lib/mycomap-relay.js
import { handle } from '../../../src/lib/mycomap-relay.js';
export const onRequest = (context) => handle({ request: context.request, waitUntil: (p) => context.waitUntil(p) });
