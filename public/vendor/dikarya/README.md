# Tree drawing code from the Dikarya Phylogenetic Tree Generator

The reviewer tree viewer (`/explorer/tree/`) draws trees with code copied unchanged from
[Dikarya Phylogenetic Tree Generator](https://github.com/AlanRockefeller/dikarya-phylogenetic-tree-generator)
by Alan Rockefeller (dikarya.us/tree), commit `9c53a7ef3de93ccb8d98de22ae48d9b7a99e8a0e` (2026-12-09).
Thank you, Alan.

| File | What it is | Licence |
| --- | --- | --- |
| `tree_viewer_phylotree_v2.js` | Dikarya tree viewer (drawing, zoom, polytomies, support fading, colour groups) | MIT, © 2026 Alan Rockefeller (`licenses/Dikarya-LICENSE.md`) |
| `alignment_viewer.js`, `alignment_viewer.css` | Dikarya Alignment Viewer (virtualised alignment grid, difference highlighting, variable columns, reference row, FASTA copy/download), from commit `6c997998ff1e58dfc09c00918f78861f6f882682` (2026-12-14). One change, marked `MycoView 12/14/26`: `open()` accepts a `loadAlignment` function, so the rows come from the reviewer tree's alignment file instead of a Dikarya job server. The modal's markup is copied from `app/templates/partials/alignment_viewer_modal.html` into `src/pages/explorer/tree/index.astro` (Tailwind classes replaced by a few local rules) | MIT, © 2026 Alan Rockefeller (`licenses/Dikarya-LICENSE.md`) |
| `phylotree.js`, `phylotree.css` | phylotree.js 2.2.1 with Dikarya changes marked by dated comments. One MycoView change, marked `MycoView 12/15/26`: a folded clade's triangle is redrawn from the current layout every time (upstream kept the shape from its first draw, so after any relayout the triangles sat where the tree used to be) | MIT, © 2016 iGEM/UCSD evolutionary biology and bioinformatics group (`licenses/phylotree-LICENSE.txt`) |
| `d3.v7.min.js` | D3 7.9.0 | ISC, © 2010–2023 Mike Bostock (`licenses/D3-LICENSE.txt`) |
| `lodash-4.min.js` | Lodash 4.18.1 | MIT (`licenses/Lodash-LICENSE.txt`) |
| `underscore-1.13.6-min.js` | Underscore.js 1.13.6 | MIT (`licenses/Underscore-LICENSE.txt`) |

These files hold no data. The trees themselves come only from the authenticated Explorer API.
Our own code (review colours, the answer panel, added sequences, the right-click "Show alignment" item) is in
`src/scripts/explorer/tree.js` and `src/scripts/explorer/treealign.js`.
