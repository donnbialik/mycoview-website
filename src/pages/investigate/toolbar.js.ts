// Builds /investigate/toolbar.js: the slim MycoView bar at the top of every standalone tool
// (public/investigate/<tool>/index.html). It is generated from src/data/tools.ts, so the
// "Step 3 of 8" position and the previous/next links always match the paths on the Toolbox.
// Without JavaScript the tools keep their own "← MycoView Research Workbench" link.
import type { APIRoute } from 'astro';
import { researchPaths, tools } from '../../data/tools';
import { assetVersion } from '../../lib/asset-version';

export const GET: APIRoute = () => {
  const toolData = tools
    .filter((t) => t.lifecycle !== 'archived')
    .map((t) => ({ id: t.id, name: t.name, href: t.href || '', access: t.access, api: t.api || null }));
  const pathData = researchPaths.map((p) => ({
    id: p.id,
    audience: p.audience,
    steps: p.steps.map((s) => ({ toolId: s.toolId, label: s.label, href: s.href || '' })),
  }));
  const js = `/* MycoView tool bar. Generated from src/data/tools.ts at build time; do not edit by hand. */
(function () {
  'use strict';
  var TOOLS = ${JSON.stringify(toolData)};
  var PATHS = ${JSON.stringify(pathData)};
  // Links to iNaturalist (observations, taxa, people) open in a new tab, so a report's results aren't lost.
  // Delegated, so it also covers links the tools add to the page after it loads.
  if (!window.__mvInatTabs) { window.__mvInatTabs = true;
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null; if (!a || a.target) return;
      if (!/^https?:\\/\\/([a-z0-9-]+\\.)*inaturalist\\.(org|ca|nz|[a-z]{2,3}(\\.[a-z]{2})?)\\//i.test(a.href)) return;
      a.target = '_blank'; a.rel = 'noopener';
    }, true);
  }
  // Copy buttons beside identifiers (observation numbers, names, accessions…) in every tool's results.
  if (!window.__mvCopyIds && !document.querySelector('script[src$="/shared/copy-ids.js"]')) {
    var cp = document.createElement('script'); cp.src = '/investigate/shared/copy-ids.js'; cp.defer = true; document.head.appendChild(cp);
  }
  if (document.querySelector('.mvtb')) return;
  var here = location.pathname.replace(/index\\.html$/, '');
  var tool = TOOLS.filter(function (t) { return t.href && here === t.href; })[0];
  if (!tool) return;
  var byId = {}; TOOLS.forEach(function (t) { byId[t.id] = t; });
  var onPaths = PATHS.filter(function (p) { return p.steps.some(function (s) { return s.toolId === tool.id; }); });
  var saved = null; try { saved = localStorage.getItem('mv.path'); } catch (e) { /* storage unavailable */ }
  var path = onPaths.filter(function (p) { return p.id === saved; })[0] || onPaths[0] || null;

  // Design-system tool bar: neutral ink bar, boxed MYCOVIEW wordmark, Work Sans / Courier Prime. Same in both tiers.
  var css = '.mvtb{background:#1A120A;color:#F3EDE2;font:500 14px/1.3 "Work Sans",system-ui,sans-serif;position:relative;z-index:50}'
    + '.mvtb-in{display:flex;flex-wrap:wrap;align-items:center;gap:6px 18px;padding:8px max(16px,env(safe-area-inset-left)) 8px max(16px,env(safe-area-inset-right))}'
    + '.mvtb a{color:#FFFFFF;text-decoration:none}.mvtb a:hover{text-decoration:underline;text-underline-offset:3px}'
    + '.mvtb a:focus-visible,.mvtb button:focus-visible{outline:3px solid #FFFFFF;outline-offset:3px}'
    + '.mvtb-home{display:flex;align-items:center}.mvtb-mark{border:2px solid currentColor;padding:1px 7px;font:800 15px/1.2 "Archivo","Arial Narrow",sans-serif;font-stretch:70%;letter-spacing:.04em}'
    + '.mvtb-sep{color:#B9AE9C}.mvtb-crumbs{display:flex;align-items:center;gap:10px}'
    + '.mvtb-path{display:flex;flex-wrap:wrap;align-items:center;gap:4px 14px;margin-left:auto}'
    + '.mvtb-step{color:#E6DDCD;font:400 13px/1.3 "Courier Prime",ui-monospace,monospace}'
    + '.mvtb-step a{text-decoration:underline;text-underline-offset:3px}'
    + '.mvtb-step b{color:#FFFFFF;font-weight:700}.mvtb-nav{display:flex;flex-wrap:wrap;gap:14px}.mvtb-planned{color:#B9AE9C}'
    + '.mvtb button{font:inherit;color:#FFFFFF;background:none;border:0;padding:0;cursor:pointer;text-decoration:underline;text-underline-offset:3px}'
    + '.mvtb .mvtb-api{font:700 11px/1 "Courier Prime",ui-monospace,monospace;letter-spacing:.06em;border:1px solid #B9AE9C;border-radius:4px;padding:3px 6px;color:#F3EDE2;white-space:nowrap}'
    + '.mvtb .mvtb-api:hover{border-color:#FFFFFF;color:#FFFFFF;text-decoration:none}.mvtb-api i{font-style:normal;font-weight:400;color:#E6DDCD}'
    + '.has-mvtb .site-home{display:none!important}'
    + '@media(max-width:700px){.mvtb-path{margin-left:0;width:100%}.mvtb-nav{width:100%;justify-content:space-between}}';
  var style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function stepLink(step, dir) {
    var t = byId[step.toolId], href = step.href || (t && t.href) || '';
    if (href && href.charAt(0) === '#') href = '/investigate/' + href;
    var text = (dir < 0 ? 'Back: ' : 'Next: ') + esc(step.label) + (t && t.access === 'invitation' ? ' (restricted preview)' : '');
    return href ? '<a href="' + esc(href) + '">' + text + '</a>' : '<span class="mvtb-planned">' + text + ' (planned)</span>';
  }
  function render() {
    var html = '<div class="mvtb-in"><nav class="mvtb-crumbs" aria-label="MycoView"><a class="mvtb-home" href="/" aria-label="MycoView home"><span class="mvtb-mark">MYCOVIEW</span></a>'
      + '<span class="mvtb-sep" aria-hidden="true">/</span><a href="/investigate/#workbench">Research Workbench</a><span class="mvtb-sep" aria-hidden="true">·</span><a href="/search/">Search</a>'
      + (tool.api ? '<a class="mvtb-api" href="/investigate/api-tester/#' + esc(tool.api.tab) + '" title="' + esc('Public API available: ' + tool.api.summary + '. Try it without code in the API Tester.') + '">API' + (tool.api.status === 'preview' ? ' <i>preview</i>' : '') + '</a>' : '')
      + '</nav>';
    if (path) {
      // A tool can cover several consecutive steps (e.g. Habitat Profiler on the forager path).
      var i = -1; path.steps.some(function (s, k) { if (s.toolId === tool.id) { i = k; return true; } return false; });
      var j = i; while (path.steps[j + 1] && path.steps[j + 1].toolId === tool.id) j++;
      var prev = path.steps[i - 1], next = path.steps[j + 1];
      var labels = path.steps.slice(i, j + 1).map(function (s) { return esc(s.label); }).join(' · ');
      var where = i === j ? 'Step <b>' + (i + 1) + '</b>' : 'Steps <b>' + (i + 1) + '–' + (j + 1) + '</b>';
      var other = onPaths.filter(function (p) { return p.id !== path.id; })[0];
      html += '<div class="mvtb-path"><span class="mvtb-step"><a href="/investigate/#path-' + esc(path.id) + '">' + esc(path.audience) + '</a> · ' + where + ' of ' + path.steps.length + ': ' + labels + '</span>'
        + (other ? '<button type="button" data-mvtb-path="' + esc(other.id) + '">Switch to ' + esc(other.audience.toLowerCase()) + '</button>' : '')
        + '<nav class="mvtb-nav" aria-label="Suggested path">' + (prev ? stepLink(prev, -1) : '') + (next ? stepLink(next, 1) : '') + '</nav></div>';
    }
    bar.innerHTML = html + '</div>';
    var sw = bar.querySelector('[data-mvtb-path]');
    if (sw) sw.addEventListener('click', function () {
      var id = sw.getAttribute('data-mvtb-path'); path = onPaths.filter(function (p) { return p.id === id; })[0];
      try { localStorage.setItem('mv.path', id); } catch (e) { /* storage unavailable */ }
      render(); var b = bar.querySelector('[data-mvtb-path]'); if (b) b.focus();
    });
  }
  var bar = document.createElement('div'); bar.className = 'mvtb';
  render();
  document.body.insertBefore(bar, document.body.firstChild);
  document.documentElement.classList.add('has-mvtb');
  // Signed-in people's own shortcut bar (/shared/hotbar.js) goes just below this one.
  var hb = document.createElement('script'); hb.src = '/shared/hotbar.js?v=${assetVersion('shared/hotbar.js')}'; hb.defer = true; document.head.appendChild(hb);
})();
`;
  return new Response(js, { headers: { 'Content-Type': 'text/javascript; charset=utf-8' } });
};
