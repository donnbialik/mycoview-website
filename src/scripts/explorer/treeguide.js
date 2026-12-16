// "How to read a tree": a plain-language guide for newcomers, in a floating window of the reviewer tree viewer.
// Static text and small drawings; nothing is sent to the server.
import { floating, front } from './treeoverview.js';

// A small example tree: four tips, with the parts named.
const EXAMPLE = `<svg viewBox="0 0 520 210" class="tv-guide-svg" role="img" aria-label="An example tree with four tips, A to D">
  <g stroke="#444" stroke-width="2" fill="none">
    <path d="M20 105 H70" /><path d="M70 55 V160" />
    <path d="M70 55 H150" /><path d="M150 30 V80" /><path d="M150 30 H330" /><path d="M150 80 H250" />
    <path d="M70 160 H120" /><path d="M120 135 V185" /><path d="M120 135 H200" /><path d="M120 185 H420" />
  </g>
  <rect x="140" y="20" width="250" height="70" fill="#3b6fb6" opacity=".10" />
  <g fill="#222" font-size="14" font-style="italic">
    <text x="336" y="35">A</text><text x="256" y="85">B</text><text x="206" y="140">C</text><text x="426" y="190">D</text>
  </g>
  <g fill="#c46a00" font-size="12">
    <circle cx="150" cy="55" r="5" fill="#ffd54f" stroke="#c46a00" />
    <text x="146" y="48" text-anchor="end">99/100</text>
    <path d="M152 60 L168 104" stroke="#c46a00" stroke-width="1" />
    <text x="172" y="112">branching point: the last common ancestor of A and B</text>
  </g>
  <g fill="#2f6f3a" font-size="12">
    <text x="300" y="200" text-anchor="middle">long branch: many differences</text>
    <text x="396" y="60">clade A+B (shaded)</text>
  </g>
  <g stroke="#666" stroke-width="2"><path d="M20 202 H80" /><path d="M20 197 V207" /><path d="M80 197 V207" /></g>
  <text x="88" y="206" font-size="12" fill="#444">0.01 (scale bar)</text>
</svg>`;
// The same tree turned at a branching point: nothing about the relationships changes.
const ROTATED = `<svg viewBox="0 0 520 120" class="tv-guide-svg" role="img" aria-label="Two drawings of the same tree, with A and B swapped">
  <g stroke="#444" stroke-width="2" fill="none">
    <path d="M20 60 H50" /><path d="M50 25 V95" /><path d="M50 25 H90" /><path d="M90 12 V38" /><path d="M90 12 H170" /><path d="M90 38 H150" /><path d="M50 95 H140" />
    <path d="M300 60 H330" /><path d="M330 25 V95" /><path d="M330 25 H370" /><path d="M370 12 V38" /><path d="M370 12 H430" /><path d="M370 38 H450" /><path d="M330 95 H420" />
  </g>
  <g font-size="13" font-style="italic" fill="#222"><text x="176" y="16">A</text><text x="156" y="42">B</text><text x="146" y="99">C</text>
    <text x="436" y="16">B</text><text x="456" y="42">A</text><text x="426" y="99">C</text></g>
  <text x="235" y="64" font-size="22" fill="#2f6f3a" text-anchor="middle">=</text>
</svg>`;

const HTML = `
<p class="tv-guide-lead">A tree is a picture of how sequences are related. This page explains how to read it. It takes about five minutes.</p>
${EXAMPLE}
<h3>1. Tips are sequences</h3>
<p>Each name at the right end of a line is one DNA sequence, usually from one collected mushroom (a specimen). Here it is mostly the ITS region, the standard DNA barcode for fungi. The name is the one the record carries. The tip's colour tells you what that name rests on: a type specimen, a published study, an expert, or nothing independent ("needs review").</p>
<h3>2. Branching points are common ancestors</h3>
<p>Follow two tips leftwards until their lines meet. That meeting point stands for their most recent common ancestor. The sooner two tips meet, the more closely related they are. In the drawing, A and B meet before either meets C, so A is closer to B than to C.</p>
<p>A <strong>clade</strong> is a branching point and everything to its right: an ancestor and all its descendants. A+B above is a clade. B+C is not, because the point where they meet also holds A. A clade with one species name throughout is what you hope to see for a well-defined species.</p>
<h3>3. Up and down mean nothing</h3>
<p>You can turn any branching point like a mobile without changing the tree:</p>
${ROTATED}
<p>So two tips drawn next to each other are not necessarily close relatives. Always trace back to where they meet. The order of tips from top to bottom is not a ranking, and there is no "more evolved" end.</p>
<h3>4. Horizontal length is amount of change</h3>
<p>Only the left-to-right length of a line counts; the vertical lines are there just to connect. Length is measured in <strong>substitutions per site</strong>, the expected number of DNA changes per letter of the sequence. The scale bar shows a length for reference. For ITS (about 600 letters), 0.01 is about 6 differences, and 0.001 is less than one.</p>
<ul>
  <li>Tips joined by almost no length have identical or nearly identical sequences.</li>
  <li>A long line to a single tip means many differences. It can be a distinct species, but it can also be a poor or contaminated sequence, or one lined up badly. It is worth a closer look.</li>
  <li>The approximate ages in this viewer come from these lengths and a rough ITS rate. Treat them as a guide only; the age panel explains why.</li>
</ul>
<h3>5. The root and the outgroup</h3>
<p>The tree is anchored (rooted) with an <strong>outgroup</strong>: a few sequences from outside the genus that are known to be more distant. The left end, near the root, is the oldest part of the tree. Time runs from left to right along each line, but only roughly: this tree has no clock, so the tips do not line up in time.</p>
<h3>6. Support numbers say how sure</h3>
<p>The numbers by a branching point, such as <strong>98/100</strong>, say how strongly the data support the group to its right. The first is SH-aLRT, the second UFBoot (ultrafast bootstrap), both from IQ-TREE. A group counts as strongly supported when SH-aLRT is at least 80 and UFBoot at least 95; weaker values are shown in orange. Click one in the main tree for advice. Support says how sure the grouping is, not how different the sequences are.</p>
<h3>7. One gene is not the whole story</h3>
<ul>
  <li>Different species can share identical or nearly identical ITS. When they do, this tree cannot separate them, and the tool reports "A or B" rather than guess.</li>
  <li>One species can also show some ITS variation. A small spread inside a clade is normal.</li>
  <li>Trees built from several genes (like the six-locus Panaeolus tree) are usually more reliable for deep relationships.</li>
  <li>A name on a tip is only as good as the record behind it. That is why tips are coloured by evidence and why the red ones need review.</li>
</ul>
<h3>8. In this viewer</h3>
<ul>
  <li>Click a tip for its record and evidence. Click a branching point to select its clade.</li>
  <li>"Group same-name tips into triangles" folds each clade of one name into a triangle; its width shows how varied the sequences inside are.</li>
  <li>"Whole tree window" shows everything at once. Hover a row for details, and click a tip for a card about its clade: names, where and when the specimens were collected, support and how different they are.</li>
  <li>"Colour main clades" shades the big, well-supported groups.</li>
</ul>
<h3>Further reading</h3>
<ul>
  <li>Baum, Smith &amp; Donovan (2005) The tree-thinking challenge. Science 310: 979–980. <a href="https://doi.org/10.1126/science.1117727" target="_blank" rel="noopener noreferrer">doi:10.1126/science.1117727</a></li>
  <li>Understanding Evolution (University of California Museum of Paleontology): <a href="https://evolution.berkeley.edu/phylogenetic-systematics/" target="_blank" rel="noopener noreferrer">Phylogenetic systematics, a primer</a></li>
  <li>IQ-TREE, the program that built these trees: <a href="https://iqtree.github.io/doc/Frequently-Asked-Questions" target="_blank" rel="noopener noreferrer">what the support values mean</a></li>
</ul>`;

export function openGuide() {
  const win = document.getElementById('guideWin');
  if (!win.dataset.filled) { document.getElementById('guideBody').innerHTML = HTML; win.dataset.filled = '1'; }
  win.hidden = false; front(win);
  floating(win, win.querySelector('.tv-ovl-head'), () => ({ x: Math.max(24, window.innerWidth - 720), y: 40, w: Math.min(680, window.innerWidth - 48), h: Math.min(860, window.innerHeight - 80) }));
}
export function wireGuide() {
  document.getElementById('guideClose').addEventListener('click', () => { document.getElementById('guideWin').hidden = true; });
  document.getElementById('guideWin').addEventListener('pointerdown', () => front(document.getElementById('guideWin')));
}
