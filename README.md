# MycoView

The code behind [mycoview.com](https://mycoview.com): field guides, research tools and stories about fungi, plus the NEO Myco club pages. The site is live. Merging to `main` publishes it.

mycogeeky.com is a separate site and isn't built from this repository, although some names here (the package and the hosting project) still say "mycogeeky".

## Run it locally

Needs Node.js 22, npm and Git.

```bash
npm install
npm run dev        # http://localhost:4321
```

`npm run dev` doesn't run the server code in `functions/`. To include it:

```bash
npm run build
npx wrangler pages dev dist
```

Some functions also need storage or secrets that are set in Cloudflare, not in this repository.

## Check before you push

```bash
npm run build                        # type check, build, search index
node scripts/tool-seo.mjs --check    # titles and descriptions of the tools
npm run test:api
npm run explorer:test
```

GitHub runs these and more on every push and pull request (`.github/workflows/check.yml`).

## Where things are

| Path | What it holds |
|---|---|
| `src/pages/` | Astro pages. The folder path is the web address. |
| `src/layouts/` | `Base.astro` (most pages), `NeoMyco.astro`, `ExplorerLayout.astro` |
| `src/components/` | Shared page parts |
| `src/data/` | Content and lists, including the tool registry, `tools.ts` |
| `src/styles/` | Styles. `tokens.css` holds the colors, fonts and spacing. |
| `public/investigate/<tool>/` | Standalone tools in plain HTML and JavaScript |
| `public/learn/words/` | The Gilled mushroom words trainer. Built files: don't edit them here. The source is in the Fungal Descriptor Trainer project. |
| `public/investigate/shared/` | Scripts and styles the tools share |
| `functions/` | Server code (Cloudflare Pages Functions) |
| `api/`, `env/` | The public research API and the environmental data lookups |
| `explorer/` | The Barcode Reliability Explorer (restricted) |
| `scripts/`, `tests/` | Build and data scripts; tests |
| `docs/` | Documentation |

## Main sections

- `/` Home
- `/discover/` Stories, photography, podcast
- `/learn/` Learning
- `/investigate/` Research, with the Toolbox at `/investigate/#workbench`
- `/investigate/field/` Field Research Toolkit
- `/connect/` and `/about/`
- `/neo-myco/` NEO Myco

Old addresses redirect through `public/_redirects`.

## Adding a page

Wrap it in `Base.astro` with a title, a description and a `tier` (`field` or `lab`). The build fails if the title is over 60 characters, including " · MycoView", or the description is over 160.

## Adding a tool

1. Create `public/investigate/<tool>/index.html`, starting from a similar tool.
2. Add it to `src/data/tools.ts`, with its limitations. That puts it in the Toolbox and the site search. Don't add an `href` until the tool works. Status labels are not scientific certification.
3. Add its title and description to `scripts/tool-seo.mjs`, then run `node scripts/tool-seo.mjs`.
4. Add it to the tool list in `astro.config.mjs` (sitemap) and give it a block in `public/_headers`.
5. If it contacts an outside service, add that to the privacy page and update the date there.
6. Put calculations in a separate file, with tests that GitHub runs.

## Public research API

`/api/v1/` offers selected calculations, using the same code as the website, with scientific metadata on every answer. It's a pilot. See `docs/api/README.md`.

## Deployment

Cloudflare Pages builds every branch with `npm run build` and serves `dist`. Branches get a preview, which needs a sign-in. `main` is the live site.

## Security

This repository is public. Never commit tokens, API keys, credentials, private specimen coordinates or unpublished data. `PUBLIC_` environment variables are visible to browsers. Respect other services' rate limits and terms.

## Working together

Use a new branch from the latest `main` and open a pull request. Don't push to `main`. The site owner decides when to merge.

- `docs/FOUNDING_VISION.md`: what the site is for
- `docs/DESIGN-SYSTEM.md`: how it should look and read
- `docs/ARCHITECTURE.md`: the original product principles and tool status labels
