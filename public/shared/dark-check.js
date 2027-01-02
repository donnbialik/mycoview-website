/* The logos are drawn in black. Some extensions darken pages by themselves, which hides them.
   (Safari's Adaptive Dark Mode cannot be seen from here; it recolours the SVG logos itself.)
   This looks at the background actually shown behind the header and marks the page, so the light logo can be used.
   It checks again for a few seconds because extensions act after the page loads. */
(function () {
  var root = document.documentElement;
  function dark() {
    for (var el = document.querySelector('header'); el; el = el.parentElement) {
      var c = getComputedStyle(el).backgroundColor, n = (c.match(/[\d.]+/g) || []).map(Number);
      if (/^rgba?\(/.test(c) && (n.length < 4 || n[3] > 0.5)) return (0.2126 * n[0] + 0.7152 * n[1] + 0.0722 * n[2]) < 90;
      if (/^(color|oklab|oklch|lab|lch)\(/.test(c)) return parseFloat(c.replace(/^color\(\s*[\w-]+/, '').match(/[\d.]+/)) < (/^(lab|lch)/.test(c) ? 40 : 0.4);
    }
    return false;
  }
  function check() { root.classList.toggle('on-dark', dark()); }
  check();
  [100, 400, 1000, 2500, 5000].forEach(function (ms) { setTimeout(check, ms); });
  addEventListener('load', check); addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', check);
  document.addEventListener('click', function () { setTimeout(check, 60); });
  if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () { setTimeout(check, 300); });
})();
