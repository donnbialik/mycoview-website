// Cloudflare Pages Function: every request under /api/v1/ is handled by the public research API.
// The implementation lives in api/server/ (design: docs/api/ARCHITECTURE.md).
export { onRequest } from '../../../api/server/router.js';
