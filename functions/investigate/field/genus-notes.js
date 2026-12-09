import { PHOTO_PAGES, renderStepPhoto } from '../../../src/lib/field-guide-photos.js';

const PAGE = 'genus-notes';

export async function onRequestGet({ env, next }) {
  const response = await next();
  if (!env.SITE || !response.ok || !response.headers.get('content-type')?.includes('text/html')) return response;
  const { key, slots } = PHOTO_PAGES[PAGE];
  let photos;
  try { photos = await env.SITE.get(key, 'json'); } catch { return response; }
  if (!photos) return response;
  const rewriter = new HTMLRewriter();
  for (const [step] of slots) {
    if (!photos[step]) continue;
    rewriter.on(`[data-step-photo="${step}"]`, {
      element(el) { el.setInnerContent(renderStepPhoto(step, photos[step], PAGE), { html: true }); },
    });
  }
  return rewriter.transform(response);
}
