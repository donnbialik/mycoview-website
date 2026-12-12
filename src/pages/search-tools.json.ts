// Build-time list of the standalone tools (public/investigate/<tool>/) for the site search.
// scripts/build-search.mjs reads it from dist/, adds each tool page to the search index, then deletes the file.
import type { APIRoute } from 'astro';
import { tools } from '../data/tools';

export const GET: APIRoute = () => new Response(JSON.stringify(
  tools
    .filter((t) => t.lifecycle !== 'archived' && t.href && t.href.startsWith('/investigate/'))
    .map((t) => ({ name: t.name, href: t.href, description: t.description, requirements: t.requirements ?? [], limitations: t.limitations })),
), { headers: { 'Content-Type': 'application/json' } });
