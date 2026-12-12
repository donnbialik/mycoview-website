// Site search: which section a page belongs to. Shown on each search result and used as its filter.
// Standalone tools (public/investigate/<tool>/) are labelled "Tools" by scripts/build-search.mjs.
const sections: [RegExp, string][] = [
  [/^\/investigate\/field\//, 'Field guides'],
  [/^\/investigate\/provisional-taxonomist\//, 'Provisional taxonomy'],
  [/^\/(investigate|atlas)\//, 'Investigate'],
  [/^\/(learn|one-place)\//, 'Learn'],
  [/^\/discover\//, 'Discover'],
  [/^\/cultivate\//, 'Cultivate'],
  [/^\/neo-myco\//, 'NEO Myco'],
  [/^\/connect\//, 'Connect'],
];
export function searchSectionFor(pathname: string): string {
  for (const [re, label] of sections) if (re.test(pathname)) return label;
  return 'About MycoView';
}
