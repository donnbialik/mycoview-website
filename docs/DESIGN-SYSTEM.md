# MycoView design system

A guide to what's in the code. The values themselves live in `src/styles/tokens.css`; if this page disagrees with that file, the file is right.

## Voice

Curious, scientifically rigorous and warm; irreverent without becoming frivolous. Explain uncertainty rather than overselling results. Invite people to contribute without implying that expertise is irrelevant. Explain jargon with a pop-up definition, and put anything crucial in the page itself.

## Two tiers

Every MycoView page belongs to a tier, set with `tier` on `Base.astro` (or `data-tier` on a standalone tool's `<html>`).

| | Field | Lab |
|---|---|---|
| **For** | Collecting guides and general pages | Research pages and most tools |
| **Ground** | Kraft brown `#C49A63` | White by day, navy `#141A3A` by night |
| **Text** | `#1A120A` | `#111418` by day, `#EDEFF6` by night |
| **Accent** | Dark ink | Dark ink by day, amber `#E0A32E` by night |
| **Night mode** | No | Yes: a switch, remembered in the browser |
| **Page styles** | `src/styles/field.css` | `src/styles/lab.css` |
| **Tool styles** | `shared/field-tool.css` | `shared/lab-tool.css`, `shared/lab-theme.js` |

Shared tool files are in `public/investigate/shared/`. The homepage has its own specimen sheet styles in `src/styles/sheet.css`; the header and footer are in `src/styles/shell.css`.

## Color

- Use the `--ds-` tokens. Don't write new colors into pages or tools.
- `src/styles/site.css` still holds older names (`--mv-`, `--paper`, `--forest`) from the previous green design. Don't use them in new work.
- Status colors (`--ds-good`, `--ds-warn`, `--ds-bad`) always come with a word, never color alone.
- Paper objects, such as the specimen sheet and labels, keep the same colors in every theme.
- Site colors don't change to match a featured mushroom.

## Type

| Use | Font | Token |
|---|---|---|
| Headings | Archivo, condensed | `--ds-font-display` |
| Text and controls | Work Sans | `--ds-font-body` |
| Record data: numbers, codes, sequences | Courier Prime | `--ds-font-mono` |

Fonts are served from `public/fonts/` (`mycoview.css`). Don't load Google Fonts. Species names are italic; provisional codes are not.

## NEO Myco

NEO Myco keeps its own look: a palette from its black-and-white logo with a burnt-orange accent, set in Source Serif 4, IBM Plex Sans and IBM Plex Mono. Its styles are in `src/styles/neomyco.css` and `public/fonts/neomyco.css`. Don't mix it with the field or lab look.

## Avoid

- Small label lines above headings. A label that carries information (a step, date or audience) can use `.ds-label`.
- An arrow on every link, or symbol characters used as icons.
- Four-colour chromatogram art: most barcodes here come from Nanopore sequencing, which doesn't produce one.
- Letterboxed photos. Crop photos to fill their frames.

## Tools

- State the purpose, inputs, outputs, limitations, data sources, status and version.
- Let people reach any tool directly. No forced order.
- Links to iNaturalist observations open in a new tab.
- Result tables have sortable, resizable columns (`shared/data-grid.js`).
- Identifiers have copy buttons (`shared/copy-ids.js`).
- Pop-up definitions use `shared/help.js`.

## Accessibility

Meet WCAG AA contrast in every theme. Everything works by keyboard with a visible focus outline, on a phone-width screen, and with reduced motion turned on.
