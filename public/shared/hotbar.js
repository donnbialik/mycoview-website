/* MycoView shortcut bar ("my shortcuts"): a signed-in person's own buttons at the top of every page.
   Loaded by every site page (Base.astro) and by the standalone tools (through /investigate/toolbar.js).
   Visitors who never signed in: nothing is shown and nothing is requested (the mv_si hint cookie is absent).
   Shortcuts live in the person's MycoView profile (/api/profile), so they follow them to any device.
   "Pin" offers this page or, when the page has headed sections, the section you are reading (or last read further down). */
(function () {
  'use strict';
  if (window.__mvHotbar) return; window.__mvHotbar = true;
  var P = location.pathname;
  var hinted = /(?:^|;\s*)mv_si=1/.test(document.cookie);
  if (!hinted && !/^\/(explorer|account)\//.test(P)) return;

  // Deliberately quiet: a thin strip in the page's own colours, not sticky, no label; Pin and Edit are small text links.
  var CSS = '.mvhb{background:rgba(26,18,10,.06);color:#1A120A;font:500 13px/1.2 "Work Sans",system-ui,sans-serif;position:relative;z-index:1100;border-bottom:1px solid rgba(26,18,10,.12)}'
    + '.mvhb{--mv-gutter:max(24px,env(safe-area-inset-left),env(safe-area-inset-right))}@media(max-width:480px){.mvhb{--mv-gutter:max(12px,env(safe-area-inset-left),env(safe-area-inset-right))}}'
    + '.mvhb-in{display:flex;align-items:center;gap:6px;margin-inline:auto;width:min(var(--mv-page-width,1560px),calc(100% - 2 * var(--mv-gutter)));padding:7px 0;min-height:26px}'
    + '.mvhb-s{display:flex;align-items:center;gap:6px;flex:1 1 auto;min-width:0;overflow-x:auto;scrollbar-width:none}.mvhb-s::-webkit-scrollbar{display:none}'
    + '.mvhb a.mvhb-c{display:inline-block;white-space:nowrap;color:#1A120A;background:rgba(255,255,255,.55);border:1px solid rgba(26,18,10,.15);border-radius:999px;padding:2px 9px;text-decoration:none;font-weight:600}'
    + '.mvhb a.mvhb-c:hover,.mvhb a.mvhb-c:focus-visible{background:#fff}'
    + '.mvhb a.mvhb-c[aria-current=page]{background:#fff;border-color:#1A120A}'
    + '.mvhb-e{opacity:.7;white-space:nowrap}'
    + '.mvhb button.mvhb-a,.mvhb a.mvhb-l{font:inherit;white-space:nowrap;color:#1A120A;opacity:.75;background:none;border:0;padding:4px 2px;cursor:pointer;text-decoration:underline;text-underline-offset:3px}'
    + '.mvhb button.mvhb-a:hover,.mvhb a.mvhb-l:hover{opacity:1}'
    + '.mvhb .mvhb-ctl{display:flex;gap:10px;flex:0 0 auto}'
    + '.mvhb-pop{position:absolute;right:max(var(--mv-gutter),calc((100% - var(--mv-page-width,1560px)) / 2));top:100%;margin-top:4px;background:#fff;color:#1A120A;border:1px solid #1A120A;border-radius:10px;padding:12px;box-shadow:0 8px 24px rgba(0,0,0,.25);width:min(340px,calc(100vw - 32px));z-index:60}'
    + '.mvhb-pop label{display:block;font-size:13px;margin:8px 0 2px}.mvhb-pop input[type=text]{width:100%;box-sizing:border-box;padding:6px 8px;border:1px solid #8A6438;border-radius:6px;font:inherit;font-size:16px}'
    + '.mvhb-pop .mvhb-opt{display:flex;gap:6px;align-items:flex-start;margin:4px 0;font-size:14px}'
    + '.mvhb-pop .mvhb-row{display:flex;gap:8px;justify-content:flex-end;margin-top:10px}'
    + '.mvhb-pop button{font:inherit;color:#1A120A;background:#fff;border:1px solid #1A120A;border-radius:999px;padding:4px 12px;cursor:pointer}.mvhb-pop button.mvhb-go{background:#1A120A;color:#fff}'
    + '.mvhb-msg{font-size:13px;margin-top:6px}';

  var profile = null, bar = null, pop = null;
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function here(href) { var a = document.createElement('a'); a.href = href; return a.pathname === P && (a.hash || '') === (location.hash || ''); }
  function pageName() {
    // The page's own short title ("Rain Pockets: rain map…" -> "Rain Pockets"), else its heading.
    var t = (document.title || '').split(' · ')[0].split(':')[0].trim();
    if (!t || /^MycoView$/i.test(t)) t = (document.querySelector('h1') || {}).textContent || 'This page';
    t = t.replace(/\s+/g, ' ').trim();
    return t.slice(0, 40);
  }
  // The headed section nearest above the top of the screen, if it has an id to link to.
  var lastSec = null;
  window.addEventListener('scroll', function () { if (window.scrollY > 200) { var c = currentSection(); if (c) lastSec = c; } }, { passive: true });
  function currentSection() {
    var hs = document.querySelectorAll('main h2[id], main h3[id], main section[id], h2[id], h3[id]'), best = null;
    for (var i = 0; i < hs.length; i++) { var r = hs[i].getBoundingClientRect(); if (r.top <= 140) best = hs[i]; else break; }
    if (!best) return null;
    var h = best.matches('section') ? best.querySelector('h2,h3') : best;
    var label = ((h || best).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    return label ? { id: best.id, label: label } : null;
  }

  function api(method, path, body) {
    return fetch('/api/profile/' + path, { method: method, credentials: 'same-origin',
      headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); });
  }

  function render() {
    var s = profile.shortcuts || [];
    var html = '<div class="mvhb-in"><div class="mvhb-s">';
    html += s.length ? s.map(function (x) { return '<a class="mvhb-c" href="' + esc(x.href) + '"' + (here(x.href) ? ' aria-current="page"' : '') + '>' + esc(x.label) + '</a>'; }).join('')
      : '<span class="mvhb-e">My shortcuts</span>';
    html += '</div><span class="mvhb-ctl">';
    if (s.length < (profile.max_shortcuts || 12)) html += '<button type="button" class="mvhb-a" data-mvhb-pin aria-haspopup="dialog">Pin</button>';
    html += '<a class="mvhb-l" href="/account/">Edit</a></span></div>';
    bar.innerHTML = html;
    var pin = bar.querySelector('[data-mvhb-pin]'); if (pin) pin.addEventListener('click', openPin);
  }

  function closePin() { if (pop) { pop.remove(); pop = null; } }
  function openPin() {
    if (pop) return closePin();
    var sec = currentSection() || lastSec;
    var page = { href: P + location.search, label: pageName() };
    pop = document.createElement('div'); pop.className = 'mvhb-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Pin a shortcut');
    pop.innerHTML = '<strong>Pin a shortcut</strong>'
      + '<label class="mvhb-opt"><input type="radio" name="mvhb-what" value="page" checked> This page</label>'
      + (sec ? '<label class="mvhb-opt"><input type="radio" name="mvhb-what" value="sec"> This section: ' + esc(sec.label) + '</label>' : '')
      + '<label for="mvhb-name">Button name</label><input type="text" id="mvhb-name" maxlength="40" value="' + esc(page.label) + '">'
      + '<div class="mvhb-row"><button type="button" data-x>Cancel</button><button type="button" class="mvhb-go" data-ok>Pin</button></div><div class="mvhb-msg" aria-live="polite"></div>';
    bar.appendChild(pop);
    var name = pop.querySelector('#mvhb-name'); name.focus(); name.select();
    Array.prototype.forEach.call(pop.querySelectorAll('input[name=mvhb-what]'), function (r) {
      r.addEventListener('change', function () { name.value = r.value === 'sec' ? sec.label : page.label; });
    });
    pop.querySelector('[data-x]').addEventListener('click', closePin);
    pop.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePin(); if (e.key === 'Enter') pop.querySelector('[data-ok]').click(); });
    pop.querySelector('[data-ok]').addEventListener('click', function () {
      var useSec = sec && pop.querySelector('input[value=sec]').checked;
      var item = { label: name.value.trim() || page.label, href: useSec ? P + location.search + '#' + sec.id : page.href };
      var items = (profile.shortcuts || []).filter(function (x) { return x.href !== item.href; }).concat([item]);
      api('PUT', 'shortcuts', { items: items }).then(function (j) { profile = j.profile; closePin(); render(); })
        .catch(function (e) { pop.querySelector('.mvhb-msg').textContent = e.message; });
    });
  }

  function mount() {
    var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    bar = document.createElement('div'); bar.className = 'mvhb'; bar.setAttribute('role', 'navigation'); bar.setAttribute('aria-label', 'My shortcuts');
    var after = document.querySelector('.ds-header') || document.querySelector('.mvtb');
    if (after && after.parentNode) after.parentNode.insertBefore(bar, after.nextSibling); else document.body.insertBefore(bar, document.body.firstChild);
    render();
    document.addEventListener('pointerdown', function (e) { if (pop && !bar.contains(e.target)) closePin(); });
  }

  // The header's Sign in / My profile link follows what the server says.
  function headerLink(signed) {
    var t = signed ? 'My profile' : 'Sign in';
    Array.prototype.forEach.call(document.querySelectorAll('[data-mv-signin]'), function (a) {
      a.href = signed ? '/account/' : '/explorer/signin/?next=' + encodeURIComponent(location.pathname + location.search);
      if (a.lastElementChild) a.lastElementChild.textContent = t;
      if (a.classList.contains('ds-signin')) { a.setAttribute('aria-label', t); a.title = t; }
    });
  }
  api('GET', '').then(function (j) {
    headerLink(!!j.signed_in);
    if (!j.signed_in) return;
    profile = j.profile;
    window.mvProfile = profile;   // other scripts (e.g. the account page, tools that could prefill an iNat username) may read it
    document.dispatchEvent(new CustomEvent('mv:profile', { detail: profile }));
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
  }).catch(function () { /* the bar is optional; a failure leaves the page as it was */ });
})();
