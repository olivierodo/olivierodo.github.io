/*
 * Site analytics for olivierodo.me
 *
 * - Google Analytics 4, loaded only when <html data-ga="G-..."> holds a real ID.
 * - Consent Mode v2: ads storage is always denied. Analytics storage is granted by
 *   default, except for visitors whose time zone is in Europe, who see a small
 *   accept/decline bar first (GDPR).
 * - Share links: olivierodo.me/?ref=acme records a `share_link_open` event and keeps
 *   `share_ref` on every later event in that visit. The ?ref= is then removed from
 *   the address bar so it isn't copied along.
 * - Custom events: case_study_view, contact_email, resume_download, social_click,
 *   project_click, contact_section_view. See ANALYTICS.md for the full list.
 */
(function () {
  var ID = document.documentElement.getAttribute('data-ga') || '';
  var enabled = /^G-[A-Z0-9]{6,}$/.test(ID) && ID.indexOf('XXXX') === -1;

  function safe(fn, fallback) { try { return fn(); } catch (e) { return fallback; } }

  // ---- Share-link reference -------------------------------------------------
  var params = new URLSearchParams(location.search);
  var fresh = params.get('ref');
  var ref = null;
  if (fresh) {
    ref = fresh.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40) || null;
    safe(function () { sessionStorage.setItem('share_ref', ref); });
    params.delete('ref');
    var qs = params.toString();
    safe(function () { history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash); });
  } else {
    ref = safe(function () { return sessionStorage.getItem('share_ref'); }, null);
  }

  // ---- Public API (no-op until GA is configured) ----------------------------
  var queue = [];
  window.track = function (name, data) {
    var payload = Object.assign({}, data || {});
    if (ref) payload.share_ref = ref;
    if (window.gtag) window.gtag('event', name, payload); else queue.push([name, payload]);
  };
  if (!enabled) { window.track = function () {}; wire(); return; }

  // ---- GA4 + consent --------------------------------------------------------
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }

  var tz = safe(function () { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; }, '');
  var needsConsent = /^Europe\//.test(tz) || /^Atlantic\/(Reykjavik|Canary|Madeira|Azores|Faroe)$/.test(tz);
  var stored = safe(function () { return localStorage.getItem('analytics_consent'); }, null);
  var granted = stored ? stored === 'granted' : !needsConsent;

  gtag('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: granted ? 'granted' : 'denied'
  });
  gtag('js', new Date());
  if (ref) gtag('set', 'user_properties', { share_ref: ref });
  gtag('config', ID);
  window.gtag = gtag;

  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(ID);
  document.head.appendChild(s);

  queue.forEach(function (q) { gtag('event', q[0], q[1]); });
  queue = [];
  if (fresh && ref) window.track('share_link_open');

  if (needsConsent && !stored) showConsentBar();
  wire();

  function showConsentBar() {
    var bar = document.createElement('div');
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Analytics consent');
    bar.style.cssText = 'position:fixed;left:16px;bottom:16px;right:16px;max-width:420px;z-index:50;' +
      'background:var(--bg,#fff);color:var(--fg,#111);border:1px solid var(--line,#e5e5e5);border-radius:12px;' +
      'padding:14px 16px;font:400 13.5px/1.5 Geist,Arial,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.08)';
    bar.innerHTML = 'I use Google Analytics to see which work gets read. No ads, no tracking across sites.' +
      '<div style="display:flex;gap:10px;margin-top:10px">' +
      '<button type="button" data-c="granted" style="all:unset;cursor:pointer;padding:6px 12px;border-radius:8px;background:var(--fg,#111);color:var(--bg,#fff)">Accept</button>' +
      '<button type="button" data-c="denied" style="all:unset;cursor:pointer;padding:6px 12px;border-radius:8px;border:1px solid var(--line,#e5e5e5)">Decline</button></div>';
    bar.addEventListener('click', function (e) {
      var c = e.target && e.target.getAttribute && e.target.getAttribute('data-c');
      if (!c) return;
      safe(function () { localStorage.setItem('analytics_consent', c); });
      gtag('consent', 'update', { analytics_storage: c });
      bar.remove();
    });
    document.body.appendChild(bar);
  }

  // ---- Event wiring ---------------------------------------------------------
  function wire() {
    function ready(fn) { if (document.readyState !== 'loading') fn(); else document.addEventListener('DOMContentLoaded', fn); }
    ready(function () {
      // Clicks on links
      document.addEventListener('click', function (e) {
        var a = e.target.closest && e.target.closest('a[href]');
        if (!a) return;
        var href = a.getAttribute('href') || '';
        var label = (a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        if (/olivier-rodomond\.pdf/.test(href)) window.track('resume_download', { location: section(a) });
        else if (/^mailto:/.test(href)) window.track('contact_email', { method: 'mailto' });
        else if (/linkedin\.com/.test(href)) window.track('social_click', { network: 'linkedin', location: section(a) });
        else if (/^https?:\/\/(www\.)?github\.com\/olivierodo\/?$/.test(href)) window.track('social_click', { network: 'github', location: section(a) });
        else if (/^https?:/.test(href)) window.track('project_click', { project: label, url: href.slice(0, 100) });
      }, true);

      // Email copy button
      var copy = document.getElementById('copy');
      if (copy) copy.addEventListener('click', function () { window.track('contact_email', { method: 'copy' }); });

      if (!('IntersectionObserver' in window)) return;

      // Case studies: counted once each, after 1.5s with at least half in view
      var timers = new WeakMap();
      var seen = {};
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          var el = en.target, name = el.getAttribute('data-case');
          if (seen[name]) return;
          if (en.isIntersecting) {
            timers.set(el, setTimeout(function () {
              seen[name] = true;
              window.track('case_study_view', { case: name, position: el.getAttribute('data-pos') });
              io.unobserve(el);
            }, 1500));
          } else if (timers.has(el)) { clearTimeout(timers.get(el)); timers.delete(el); }
        });
      }, { threshold: 0.5 });
      document.querySelectorAll('[data-case]').forEach(function (el) { io.observe(el); });

      // Reached the contact section
      var contact = document.querySelector('[data-section="contact"]');
      if (contact) {
        var cio = new IntersectionObserver(function (es) {
          if (es[0].isIntersecting) { window.track('contact_section_view'); cio.disconnect(); }
        }, { threshold: 0.6 });
        cio.observe(contact);
      }
    });
  }

  function section(el) {
    var host = el.closest('[data-case]');
    if (host) return 'case:' + host.getAttribute('data-case');
    if (el.closest('[data-section="contact"]')) return 'contact';
    return 'page';
  }
})();
