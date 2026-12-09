import { PHOTO_PAGES, photoPageName, uploadBytes } from '../../src/lib/field-guide-photos.js';

export async function onRequestGet({ request, env }) {
  const params = new URL(request.url).searchParams;
  const step = params.get('step');
  const page = PHOTO_PAGES[photoPageName(params.get('page'))];
  if (!env.SITE || !page.slots.some(([key]) => key === step)) return new Response(null, { status: 404 });
  const entry = (await env.SITE.get(page.key, 'json'))?.[step];
  const bytes = entry?.kind === 'upload' && uploadBytes(entry.data);
  if (!bytes) return new Response(null, { status: 404 });
  return new Response(bytes, { headers: {
    'content-type': 'image/webp',
    'x-content-type-options': 'nosniff',
    'cache-control': 'public, max-age=60',
  } });
}
