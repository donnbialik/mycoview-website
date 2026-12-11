# Tree drawing code from the Dikarya Phylogenetic Tree Generator

The reviewer tree viewer (`/explorer/tree/`) draws trees with code copied unchanged from
[Dikarya Phylogenetic Tree Generator](https://github.com/AlanRockefeller/dikarya-phylogenetic-tree-generator)
by Alan Rockefeller (dikarya.us/tree), commit `9c53a7ef3de93ccb8d98de22ae48d9b7a99e8a0e` (2026-12-09).
Thank you, Alan.

| File | What it is | Licence |
| --- | --- | --- |
| `tree_viewer_phylotree_v2.js` | Dikarya tree viewer (drawing, zoom, polytomies, support fading, colour groups) | MIT, © 2026 Alan Rockefeller (`licenses/Dikarya-LICENSE.md`) |
| `phylotree.js`, `phylotree.css` | phylotree.js 2.2.1 with Dikarya changes marked by dated comments | MIT, © 2016 iGEM/UCSD evolutionary biology and bioinformatics group (`licenses/phylotree-LICENSE.txt`) |
| `d3.v7.min.js` | D3 7.9.0 | ISC, © 2010–2023 Mike Bostock (`licenses/D3-LICENSE.txt`) |
| `lodash-4.min.js` | Lodash 4.18.1 | MIT (`licenses/Lodash-LICENSE.txt`) |
| `underscore-1.13.6-min.js` | Underscore.js 1.13.6 | MIT (`licenses/Underscore-LICENSE.txt`) |

These files hold no data. The trees themselves come only from the authenticated Explorer API.
Our own code (review colours, the answer panel) is in `src/scripts/explorer/tree.js`.
