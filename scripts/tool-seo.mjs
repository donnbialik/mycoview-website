// Search and sharing tags for the standalone tools in public/investigate/<tool>/index.html.
// The Astro pages get these from Base.astro; the tools are plain HTML, so this script writes them
// between <!-- seo:start --> and <!-- seo:end --> right after <title>. It also sets the <title>.
// Run after adding or renaming a tool:  node scripts/tool-seo.mjs   (check only: --check)
import { readFileSync, writeFileSync } from 'node:fs';

const SITE = 'https://mycoview.com';
const IMAGE = `${SITE}/images/share/mycoview-share.jpg`;

// title: shown in search results and tabs (" · MycoView" is added). Keep title + suffix <= 60 characters.
// description: the search snippet. Keep it <= 160 characters.
const tools = {
  'spot-finder': ['Spot Finder: undersampled places for fungi', 'Find parks with forest like proven fungal sequencing spots but few iNaturalist records. Places you have already observed in are left out automatically.'],
  'coverage-check': ['Coverage Check: are your fungus spots paying off?', 'For parks you choose: what recent visits found that is new to the area (species, provisional names, first sequences), compared with fresh places nearby.'],
  'rain-pockets': ['Rain Pockets: rain map for mushroom hunters', 'Where did the rain actually fall? A 1 km radar rain map for any period since 2018, the wettest pockets ranked, and your saved spots with soil temperature.'],
  'seasonality-explorer': ['iNat Seasonality Explorer: when fungi fruit', 'When is a mushroom actually found where you hunt? Seasonality graphs from iNaturalist, narrowed by place, observer, years and DNA-barcoded records.'],
  'plan-a-visit': ['Plan a Visit: what fungi fruit here and when', 'Pick a spot and a date: see which fungi were recorded there around that date each year, how regularly, and whether recent and forecast rain is normal.'],
  'foray-report': ['Foray Report: iNaturalist forays vs rainfall', 'Group iNaturalist records into forays for a season or year, rank them by species, provisional names and new finds, and compare them with the rain before.'],
  'survey-report': ['Survey Report: fungal diversity from iNaturalist', 'A park fungal diversity survey from an iNaturalist project: annotated checklist, inventory completeness (Chao2), fruiting times, map and Darwin Core files.'],
  'provisional-finder': ['Provisional Finder: iNaturalist provisional fungi', 'Find iNaturalist provisional fungal names worth researching: ITS-backed provisionals ranked by rarity, with collectors, vouchers, season and warning flags.'],
  'its-bin-comparator': ['ITS Bin Comparator: compare fungal ITS sequences', 'Compare two groups of fungal ITS sequences and see within- and between-group differences. Paste FASTA or load sequences from iNaturalist or GenBank.'],
  'ecology-profile': ['Ecology Profile: habitat of a fungal provisional', 'What kind of site does a provisional grow in? Vegetation, soils, elevation, nearby trees and weather before each collection, from its iNaturalist records.'],
  'habitat-profiler': ['Habitat Profiler: where a fungus grows', 'Find what sets a fungal species’ sites apart from the land around them (vegetation, terrain, soils, trees) and score an area you can search by how well it fits.'],
  'plate-tagger': ['Sequencing Plate Tagger for iNaturalist', 'Track where each sequenced fungal specimen is stored: load 96-well plate CSVs, find any observation’s plate and well, and write the plate into iNaturalist.'],
  'collection-planner': ['Collection Planner', 'Work out how many fungal collections a day you can finish: evening and morning time, minutes per collection, and dehydrator space.'],
  'collection-check': ['Collection Check', 'Review public iNaturalist fungi records for missing or conflicting voucher, sequencing, and GenBank fields.'],
  'api-tester': ['API Tester: try MycoView’s research API', 'Try MycoView’s free research API without code: mapped vegetation and soil at a collection site, and how complete a survey’s species list is.'],
  'observation-footprint': ['Observation Footprint', 'Where did your iNaturalist observations go? Records shared with GBIF, DNA sequences and GenBank accessions, provisionals now named, and IDs you added.'],
};

const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const check = process.argv.includes('--check');
let problems = 0;

for (const [slug, [title, description]] of Object.entries(tools)) {
  const file = `public/investigate/${slug}/index.html`;
  const pageTitle = `${title} · MycoView`;
  if (pageTitle.length > 60) { console.error(`${slug}: title is ${pageTitle.length} characters`); problems++; }
  if (description.length > 160) { console.error(`${slug}: description is ${description.length} characters`); problems++; }
  const url = `${SITE}/investigate/${slug}/`;
  const ld = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebApplication', name: title.split(':')[0], description, url, applicationCategory: 'ScienceApplication', operatingSystem: 'Any (web browser)', isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, author: { '@type': 'Person', '@id': `${SITE}/about/#mycogeeky`, name: 'MycoGeeky' }, publisher: { '@type': 'Organization', '@id': `${SITE}/#organization`, name: 'MycoView' } },
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'MycoView', item: `${SITE}/` },
        { '@type': 'ListItem', position: 2, name: 'Investigate', item: `${SITE}/investigate/` },
        { '@type': 'ListItem', position: 3, name: title.split(':')[0], item: url },
      ] },
    ],
  }).replace(/</g, '\\u003c');
  const block = [
    '<!-- seo:start (written by scripts/tool-seo.mjs; edit there) -->',
    `<meta name="description" content="${esc(description)}">`,
    `<link rel="canonical" href="${url}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="MycoView">',
    `<meta property="og:title" content="${esc(pageTitle)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:image" content="${IMAGE}">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    '<meta name="twitter:card" content="summary_large_image">',
    `<script type="application/ld+json">${ld}</script>`,
    '<!-- seo:end -->',
  ].join('\n');

  const html = readFileSync(file, 'utf8');
  // The page's own <title> is the first one in <head> (later <title>s are inside SVG templates).
  const head = html.slice(0, html.indexOf('</head>'));
  let out = head
    .replace(/<!-- seo:start[\s\S]*?<!-- seo:end -->\n?/, '')
    .replace(/<meta name="description"[^>]*>\n?/, '')
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(pageTitle)}</title>\n${block}`) + html.slice(html.indexOf('</head>'));
  if (out !== html) {
    if (check) { console.error(`${slug}: tags are out of date (run node scripts/tool-seo.mjs)`); problems++; }
    else { writeFileSync(file, out); console.log(`updated ${file}`); }
  }
}
if (problems) process.exit(1);
