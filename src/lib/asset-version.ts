// Short content hash for a file in public/, added to its URL (?v=…) so browsers fetch the new copy as soon as it
// changes. Cloudflare tells browsers to keep scripts for 4 hours; pages themselves are always rechecked.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function assetVersion(publicPath: string): string {
  try { return createHash('sha256').update(readFileSync(join(process.cwd(), 'public', publicPath))).digest('hex').slice(0, 10); }
  catch { return 'dev'; }
}
