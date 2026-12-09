// Closest focusing distances for phone cameras, for the "Don't creep closer" lookup on the
// Phone photos guide. Only figures with a public source are listed; numbers are approximate and
// measured in different ways by different testers. Unknown lenses are left out rather than guessed.

/** @type {Record<string, { label: string, url: string }>} */
export const FOCUS_SOURCES = {
  lux14: { label: 'Lux (Halide), iPhone 14 Pro camera review', url: 'https://www.lux.camera/iphone-14-pro-camera-review-a-small-step-a-huge-leap/' },
  slashgear13: { label: 'SlashGear, reporting Lux’s iPhone 13 and 14 figures', url: 'https://www.slashgear.com/1008780/the-iphone-14-pro-takes-a-step-back-in-close-up-focus/' },
  halide15: { label: 'Halide technical readout for iPhone 15 Pro (copy)', url: 'https://gist.github.com/extratone/2c9c6b183f21cdd057b5111c574e255a' },
  lux16: { label: 'Lux (Halide), iPhone 16 Pro camera review', url: 'https://lux.camera/the-iphone-16-pro-camera-review-control' },
  macrumors16: { label: 'MacRumors, macro on iPhone 16 models (2 cm)', url: 'https://macrumors.com/how-to/iphone-16-shoot-macro-photography-video' },
  apple17: { label: 'Apple Support Community, iPhone 17 Pro macro (2 cm limit)', url: 'https://discussions.apple.com/thread/256335091' },
  holm17: { label: 'Tobias Holm, iPhone focus fixes (citing Lux’s iPhone 17 Pro review)', url: 'https://www.tobiasholm.com/tech/iphone-camera-not-focusing' },
  pixel9: { label: 'Google, 9 things to know about Pixel 9 cameras', url: 'https://blog.google/products/pixel/google-pixel-9-ai-camera-features/' },
  pixelMacro: { label: 'Google Store, Pixel Macro Focus', url: 'https://store.google.com/intl/en/ideas/articles/pixel-macro-focus' },
  gsmPixel9: { label: 'GSMArena, Pixel 9 Pro XL review', url: 'https://m.gsmarena.com/google_pixel_9_pro_xl-review-2738p5.php' },
  s25: { label: 'Community measurement of Galaxy S25 Ultra lenses (post on X)', url: 'https://x.com/sondesix/status/1894028255017242734' },
  gsmXiaomi14: { label: 'GSMArena, Xiaomi 14 Ultra review', url: 'https://m.gsmarena.com/xiaomi_14_ultra-review-2683p5.php' },
  nbc2024: { label: 'Notebookcheck, best smartphone cameras of 2024', url: 'https://www.notebookcheck.net/The-best-smartphones-of-2024-Cameras-One-camera-phone-still-has-room-for-improvement.841618.0.html' },
};

// Typical ranges by lens, shown when a phone is not in the list. [lens, range, note]
/** @type {Array<[string, string, string]>} */
export const LENS_RANGES = [
  ['0.5× ultra-wide (macro)', 'about 2–5 cm', 'On phones with a macro mode. Phones without one may need 10 cm or more.'],
  ['1× main', 'about 10–20 cm', 'Recent iPhone Pro models sit near 20 cm.'],
  ['2×–5× telephoto', 'about 20–75 cm', 'Varies most between phones. On iPhones, 2× is a crop of the main camera, so it focuses as close as 1×.'],
];

// [name, patterns (regular expressions, matched against the lower-cased input), lenses: [lens, distance, source key]]
/** @type {Array<[string, string[], Array<[string, string, string]>]>} */
export const PHONES = [
  ['iPhone 13 Pro / 13 Pro Max', ['13 ?pro'], [
    ['0.5× ultra-wide (macro)', 'about 2 cm', 'lux16'],
    ['1× main', '15 cm', 'slashgear13'],
  ]],
  ['iPhone 14 Pro / 14 Pro Max', ['14 ?pro'], [
    ['0.5× ultra-wide (macro)', 'about 2 cm', 'lux16'],
    ['1× main (and 2×)', '20 cm', 'lux14'],
  ]],
  ['iPhone 15 Pro', ['15 ?pro(?! ?max)'], [
    ['0.5× ultra-wide (macro)', '2 cm', 'halide15'],
    ['1× main (and 2×)', '20 cm', 'halide15'],
    ['3× telephoto', '60 cm', 'halide15'],
  ]],
  ['iPhone 16 / 16 Plus / 16 Pro / 16 Pro Max', ['(iphone )?16(?!e)( ?(plus|pro|pro ?max))?\\b'], [
    ['0.5× ultra-wide (macro)', '2 cm', 'macrumors16'],
  ]],
  ['iPhone 17 Pro / 17 Pro Max', ['17 ?pro'], [
    ['0.5× ultra-wide (macro)', '2 cm', 'apple17'],
    ['1× main (and 2×)', 'about 20 cm, no closer than the 14 Pro', 'holm17'],
  ]],
  ['Google Pixel 9 / 9 Pro / 9 Pro XL', ['pixel ?9(?!a)'], [
    ['0.5× ultra-wide (Macro Focus)', '2 cm; Macro Focus switches on at about 3–4 cm', 'pixel9'],
    ['5× telephoto (9 Pro, 9 Pro XL)', 'about 75 cm', 'gsmPixel9'],
  ]],
  ['Samsung Galaxy S25 Ultra', ['s25 ?ultra'], [
    ['0.6× ultra-wide', 'about 3 cm', 's25'],
    ['1× main', 'about 10 cm', 's25'],
    ['3× telephoto', 'about 18 cm', 's25'],
    ['5× telephoto', 'about 24 cm', 's25'],
  ]],
  ['Xiaomi 14 Ultra', ['14 ?ultra'], [
    ['Ultra-wide (macro)', '5 cm', 'nbc2024'],
    ['3.2× telephoto', '10 cm', 'gsmXiaomi14'],
    ['5× telephoto', '30 cm', 'gsmXiaomi14'],
  ]],
  ['Oppo Find X7 Ultra', ['x7 ?ultra'], [
    ['Ultra-wide (macro)', '4 cm', 'nbc2024'],
  ]],
  ['Honor Magic6 Pro', ['magic ?6 ?pro'], [
    ['Ultra-wide (macro)', '2.5 cm', 'nbc2024'],
  ]],
];
