// Structured data (JSON-LD) for MycoView pages: tells search engines who is behind the site,
// what kind of page each one is, and where it sits (breadcrumbs). Used by Base and NeoMyco layouts.
import pageDates from '../data/pageDates.json';
import { inaturalistProfile, mycogeekyYouTube, mycoviewYouTube, podcastUrl, shopUrl } from '../data/site';

export type PageKind = 'home' | 'about' | 'article' | 'page';

const SITE = 'https://mycoview.com';
const ORG_ID = `${SITE}/#organization`;
const PERSON_ID = `${SITE}/about/#mycogeeky`;

// Readable names for path segments, used in breadcrumbs. Anything not listed falls back to Title Case.
const SEGMENT_NAMES: Record<string, string> = {
  investigate: 'Investigate', field: 'Field Research Toolkit', 'provisional-taxonomist': 'Provisional taxonomist',
  cases: 'Cases', 'case-studies': 'Case studies', disciplines: 'Disciplines', explorer: 'Barcode Reliability Explorer',
  learn: 'Learn', 'neo-myco': 'NEO Myco', connect: 'Connect', discover: 'Discover', cultivate: 'Cultivate',
  'one-place': 'One Place', about: 'About', privacy: 'Privacy', 'research-navigator': 'Research Navigator',
};

const sameAs = [mycoviewYouTube, mycogeekyYouTube, podcastUrl, inaturalistProfile, shopUrl].filter(Boolean);

const organization = {
  '@type': 'Organization', '@id': ORG_ID, name: 'MycoView', url: `${SITE}/`,
  logo: `${SITE}/favicon.svg`, founder: { '@id': PERSON_ID }, sameAs,
};

const person = {
  '@type': 'Person', '@id': PERSON_ID, name: 'MycoGeeky', url: `${SITE}/about/`,
  description: 'Mycology researcher, educator and community builder in Northeast Ohio.',
  knowsAbout: ['Mycology', 'Fungal taxonomy', 'DNA barcoding', 'iNaturalist', 'Mushroom cultivation'],
  sameAs: [inaturalistProfile, mycogeekyYouTube, podcastUrl].filter(Boolean),
};

function titleCase(seg: string) {
  return seg.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function breadcrumbs(path: string, title: string) {
  const segs = path.split('/').filter(Boolean);
  if (!segs.length) return null;
  const items = [{ name: 'MycoView', url: `${SITE}/` }];
  segs.forEach((seg, i) => {
    const url = `${SITE}/${segs.slice(0, i + 1).join('/')}/`;
    items.push({ name: i === segs.length - 1 ? title : SEGMENT_NAMES[seg] ?? titleCase(seg), url });
  });
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: it.url })),
  };
}

/** The JSON-LD graph for one page, as a string ready for <script type="application/ld+json">. */
/** First-published and last-changed dates for a page (YYYY-MM-DD), from git history via scripts/page-dates.mjs. */
export function pageDatesFor(path: string): { published?: string; modified?: string } {
  return (pageDates as Record<string, { published: string; modified: string }>)[path] ?? {};
}

export function pageJsonLd(opts: { path: string; title: string; description: string; kind?: PageKind; image?: string }) {
  const { path, title, description, kind = 'page', image } = opts;
  const { published, modified } = pageDatesFor(path);
  const dates = { ...(published ? { datePublished: published } : {}), ...(modified ? { dateModified: modified } : {}) };
  const url = `${SITE}${path}`;
  const graph: object[] = [];
  if (kind === 'home') {
    graph.push({ '@type': 'WebSite', '@id': `${SITE}/#website`, name: 'MycoView', url: `${SITE}/`, description, publisher: { '@id': ORG_ID }, inLanguage: 'en' });
    graph.push(organization, person);
  } else if (kind === 'about') {
    graph.push({ '@type': 'ProfilePage', name: title, url, description, mainEntity: { '@id': PERSON_ID }, ...dates }, person);
  } else if (kind === 'article') {
    graph.push({
      '@type': 'Article', headline: title, description, url, mainEntityOfPage: url, inLanguage: 'en', ...dates,
      ...(image ? { image } : {}),
      author: { '@type': 'Person', '@id': PERSON_ID, name: 'MycoGeeky', url: `${SITE}/about/` },
      publisher: { '@type': 'Organization', '@id': ORG_ID, name: 'MycoView', url: `${SITE}/` },
    });
  } else {
    graph.push({ '@type': 'WebPage', name: title, url, description, isPartOf: { '@id': `${SITE}/#website` }, inLanguage: 'en', ...dates });
  }
  const crumbs = breadcrumbs(path, title);
  if (crumbs) graph.push(crumbs);
  // Escape "<" so no text can close the script tag.
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
}
