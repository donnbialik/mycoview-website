// Recorded-shape upstream responses for the environment lookups, so tests run with no network.
// Shapes follow what the live services return (LANDFIRE ImageServer identify; USDA Soil Data Access
// post.rest with format JSON+COLUMNNAME). Values are illustrative, chosen from real class codes.

export const LANDFIRE_FOREST = { objectId: 0, name: 'Pixel', value: '7313', location: { x: -81.57, y: 41.2, spatialReference: { wkid: 4326 } }, properties: null, catalogItems: null, catalogItemVisibilities: [] };
export const LANDFIRE_NODATA = { objectId: 0, name: 'Pixel', value: 'NoData', location: { x: -81.57, y: 41.2 } };
export const LANDFIRE_UNKNOWN_CODE = { value: '999999' };

const SDA_COLS = ['mukey', 'muname', 'compname', 'comppct_r', 'drainagecl', 'taxsubgrp', 'taxorder', 'ph_surface', 'texture_surface'];
export const SDA_TWO_COMPONENTS = {
  Table: [
    SDA_COLS,
    ['168543', 'Chili loam, 2 to 6 percent slopes', 'Chili', '85', 'Well drained', 'Typic Hapludalfs', 'Alfisols', '5.6', 'Loam'],
    ['168543', 'Chili loam, 2 to 6 percent slopes', 'Ravenna', '5', 'Somewhat poorly drained', 'Aquic Fragiudalfs', 'Alfisols', '', null],
  ],
};
export const SDA_NOTCOM = { Table: [SDA_COLS, ['2479892', 'No Digital Data Available', 'NOTCOM', '100', null, null, null, null, null]] }; // recorded live at 44.0, -71.5 (Dec 2026)
export const SDA_EMPTY = { Table: [SDA_COLS] };

/** A fetch stand-in: routes by host, records every call, and can be told to fail. */
export function fakeFetch({ landfire = LANDFIRE_FOREST, sda = SDA_TWO_COMPONENTS, landfireStatus = 200, sdaStatus = 200, throwOn = null } = {}) {
  const calls = [];
  const fn = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, init });
    const host = new URL(u).host;
    if (throwOn && host.includes(throwOn)) throw new TypeError('network down');
    if (host === 'lfps.usgs.gov') return new Response(JSON.stringify(landfire), { status: landfireStatus });
    if (host === 'sdmdataaccess.sc.egov.usda.gov') return new Response(JSON.stringify(sda), { status: sdaStatus });
    throw new Error('unexpected upstream ' + u);
  };
  fn.calls = calls;
  return fn;
}

/** Run `body` with globalThis.fetch replaced (and no edge cache). */
export async function withFetch(fake, body) {
  const real = globalThis.fetch, realCaches = globalThis.caches;
  globalThis.fetch = fake;
  delete globalThis.caches;
  try { return await body(); } finally { globalThis.fetch = real; if (realCaches) globalThis.caches = realCaches; }
}
