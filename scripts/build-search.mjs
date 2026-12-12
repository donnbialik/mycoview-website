// Builds the site search index (Pagefind) from the finished site in dist/. Run after `astro build`.
//
// What gets indexed:
// - Astro pages: only the <main data-pagefind-body> of public pages. Base.astro leaves that attribute off
//   private pages (admin, Explorer, 404, noindex), so they never appear in results.
// - Standalone tools (public/investigate/<tool>/index.html): plain HTML that Astro doesn't render, so this
//   script indexes each one by its name, description, requirements and limitations from src/data/tools.ts
//   (via dist/search-tools.json), labelled "Tools", so a tool is found by what it does.
import { readdir, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import * as pagefind from 'pagefind';

const dist = 'dist';
const toolsFile = join(dist, 'search-tools.json');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const { index, errors: createErrors } = await pagefind.createIndex({});
if (!index) throw new Error(`Pagefind could not start: ${createErrors.join('; ')}`);

const site = await index.addDirectory({ path: dist });
if (site.errors.length) throw new Error(`Pagefind: ${site.errors.join('; ')}`);

const tools = JSON.parse(await readFile(toolsFile, 'utf8'));
let toolPages = 0;
for (const tool of tools) {
  const file = join(dist, tool.href, 'index.html');
  if (!existsSync(file)) continue;
  let html = await readFile(file, 'utf8');
  if (html.includes('data-pagefind-body')) continue; // an Astro page: already indexed above
  if (!/<main\b/i.test(html)) { console.warn(`search: ${tool.href} has no <main>; not indexed`); continue; }
  const head = `<meta data-pagefind-meta="title[content]" content="${esc(tool.name)}"><meta data-pagefind-filter="section[content]" data-pagefind-meta="section[content]" content="Tools">`;
  // Index the tool's own summary, not its interface: buttons, labels and empty result tables make unreadable excerpts.
  const list = (items) => items.length ? `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  const summary = `<div data-pagefind-body hidden><h1>${esc(tool.name)}</h1><p data-pagefind-weight="4">${esc(tool.description)}</p>`
    + `${list(tool.requirements)}<p>Limitations.</p>${list(tool.limitations)}</div>`;
  html = html.replace(/<\/head>/i, `${head}</head>`).replace(/<main\b([^>]*)>/i, `<main$1>${summary}`);
  const added = await index.addHTMLFile({ url: tool.href, content: html });
  if (added.errors.length) throw new Error(`Pagefind (${tool.href}): ${added.errors.join('; ')}`);
  toolPages++;
}

// Other plain-HTML pages under public/investigate/ (e.g. a tool's methods page): index them too, titled from
// their <title>, unless they ask search engines to stay away.
const listed = new Set(tools.map((t) => t.href));
let extraPages = 0;
for (const rel of await readdir(join(dist, 'investigate'), { recursive: true })) {
  if (!rel.endsWith('index.html')) continue;
  const url = `/investigate/${rel.replace(/index\.html$/, '')}`;
  if (listed.has(url)) continue;
  let html = await readFile(join(dist, 'investigate', rel), 'utf8');
  if (html.includes('data-pagefind-body') || !/<main\b/i.test(html) || /<meta[^>]+name=["']robots["'][^>]+noindex/i.test(html)) continue;
  const title = (html.match(/<title>([^<]*)<\/title>/i)?.[1] || url).replace(/\s*·\s*MycoView\s*$/, '');
  html = html.replace(/<\/head>/i, `<meta data-pagefind-meta="title[content]" content="${esc(title)}"><meta data-pagefind-filter="section[content]" data-pagefind-meta="section[content]" content="Tools"></head>`)
    .replace(/<main\b([^>]*)>/i, '<main$1 data-pagefind-body>');
  const added = await index.addHTMLFile({ url, content: html });
  if (added.errors.length) throw new Error(`Pagefind (${url}): ${added.errors.join('; ')}`);
  extraPages++;
}

const written = await index.writeFiles({ outputPath: join(dist, 'pagefind') });
if (written.errors.length) throw new Error(`Pagefind: ${written.errors.join('; ')}`);
await pagefind.close();
await rm(toolsFile);

// addDirectory counts every HTML file it read, including the private ones it skipped, so count what was indexed.
const indexed = JSON.parse(await readFile(join(dist, 'pagefind', 'pagefind-entry.json'), 'utf8'));
const total = Object.values(indexed.languages).reduce((n, l) => n + l.page_count, 0);
console.log(`search: indexed ${total} pages (${toolPages} tools, ${extraPages} other tool pages) into ${dist}/pagefind/`);
// A sudden drop usually means data-pagefind-body went missing from a layout.
if (total < 40) throw new Error(`search: only ${total} pages indexed; expected 40 or more`);
