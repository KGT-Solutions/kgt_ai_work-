/**
 * Orb demo website — a permanent sample page that runs ANY tenant's bot.
 *
 *   {API}/demo/#tenant=<slug>&key=<tk_…>&bot=sales|support[&site=<https://…>]
 *
 * The bot is named in the URL's #fragment (never sent to a server, so the key
 * stays out of access logs and Referer headers). With no bot in the link the
 * page shows a setup form; bots opened before are remembered in this browser
 * (localStorage) for one-click switching.
 *
 * It loads the SAME /widgets/tenant-chat-widget.js a customer embeds, with the
 * same data-* attributes, pointed at this API — so the bot behaves here exactly
 * as it does on a real website (theme, forms, leads/tickets, voice, guardrails).
 */
(function () {
  'use strict';

  var BOTS = ['sales', 'support'];
  var STORE = 'kgtOrbDemoBots';
  var MAX_SAVED = 12;

  function $(id) { return document.getElementById(id); }

  function readParams() {
    var p = new URLSearchParams(location.hash.replace(/^#/, ''));
    var bot = (p.get('bot') || 'sales').toLowerCase();
    return {
      tenant: (p.get('tenant') || '').trim(),
      key: (p.get('key') || '').trim(),
      bot: BOTS.indexOf(bot) === -1 ? 'sales' : bot,
      site: safeUrl(p.get('site'))
    };
  }

  function safeUrl(u) {
    if (!u) return '';
    try {
      var url = new URL(u.indexOf('://') === -1 ? 'https://' + u : u);
      return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
    } catch (e) { return ''; }
  }

  function hashFor(cfg) {
    var p = new URLSearchParams();
    p.set('tenant', cfg.tenant);
    p.set('key', cfg.key);
    p.set('bot', cfg.bot);
    if (cfg.site) p.set('site', cfg.site);
    return '#' + p.toString();
  }

  // Any change of bot reloads the page: the widget mounts once per page.
  function go(cfg) {
    var next = cfg ? hashFor(cfg) : '#';
    if (location.hash === next) location.reload();
    else location.hash = next;
  }
  window.addEventListener('hashchange', function () { location.reload(); });

  // ── Remembered bots (this browser only)
  function loadSaved() {
    try { var v = JSON.parse(localStorage.getItem(STORE) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  }
  function writeSaved(list) {
    try { localStorage.setItem(STORE, JSON.stringify(list.slice(0, MAX_SAVED))); } catch (e) { /* storage off */ }
  }
  function remember(cfg, name) {
    var list = loadSaved().filter(function (s) { return !(s.tenant === cfg.tenant && s.bot === cfg.bot); });
    list.unshift({ tenant: cfg.tenant, key: cfg.key, bot: cfg.bot, site: cfg.site || '', name: name || cfg.tenant });
    writeSaved(list);
  }
  function forget(item) {
    writeSaved(loadSaved().filter(function (s) { return !(s.tenant === item.tenant && s.bot === item.bot); }));
  }

  function notice(text, isError) {
    var n = $('notice');
    n.textContent = text;
    n.className = 'notice' + (isError ? ' error' : '');
    n.hidden = false;
  }

  // ── Setup form
  function showSetup(prefill) {
    $('setup').hidden = false;
    var form = $('setup-form');
    if (prefill) {
      form.tenant.value = prefill.tenant || '';
      form.key.value = prefill.key || '';
      form.bot.value = prefill.bot || 'sales';
      form.site.value = prefill.site || '';
    }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      go({ tenant: form.tenant.value.trim(), key: form.key.value.trim(), bot: form.bot.value, site: safeUrl(form.site.value.trim()) });
    });

    var saved = loadSaved();
    if (!saved.length) return;
    $('saved-wrap').hidden = false;
    var ul = $('saved');
    saved.forEach(function (s) {
      var li = document.createElement('li');
      var a = document.createElement('a');
      a.href = hashFor(s);
      var strong = document.createElement('strong');
      strong.textContent = s.name || s.tenant;
      var small = document.createElement('small');
      small.textContent = ' · ' + (s.bot === 'support' ? 'Support bot' : 'Sales bot') + ' · ' + s.tenant;
      a.appendChild(strong);
      a.appendChild(small);
      var del = document.createElement('button');
      del.type = 'button';
      del.title = 'Forget this bot';
      del.setAttribute('aria-label', 'Forget ' + (s.name || s.tenant));
      del.textContent = '×';
      del.addEventListener('click', function () { forget(s); li.remove(); });
      li.appendChild(a);
      li.appendChild(del);
      ul.appendChild(li);
    });
  }

  // ── Sample site + widget
  function fillCompany(name, logoUrl) {
    document.title = name + ' · Orb demo website';
    var els = document.querySelectorAll('.company');
    for (var i = 0; i < els.length; i++) els[i].textContent = name;
    $('site-name').textContent = name;
    $('bar-company').textContent = name;
    if (logoUrl) {
      var img = $('site-logo');
      img.src = logoUrl;
      img.hidden = false;
      img.addEventListener('error', function () { img.hidden = true; });
    }
  }

  function showSite(cfg) {
    $('demobar').hidden = false;
    $('site').hidden = false;
    $('year').textContent = String(new Date().getFullYear());
    $('bar-slug').textContent = cfg.tenant;
    fillCompany(cfg.tenant);

    if (cfg.site) {
      var a = $('site-link-a');
      a.href = cfg.site;
      a.textContent = cfg.site.replace(/^https?:\/\//, '').replace(/\/$/, '');
      $('site-link').hidden = false;
    }

    BOTS.forEach(function (b) {
      var btn = $('bar-' + b);
      btn.setAttribute('aria-pressed', String(b === cfg.bot));
      btn.addEventListener('click', function () { if (b !== cfg.bot) go({ tenant: cfg.tenant, key: cfg.key, bot: b, site: cfg.site }); });
    });
    $('bar-switch').addEventListener('click', function () { go(null); });
    $('bar-copy').addEventListener('click', function () {
      var btn = this;
      var done = function () { btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = 'Copy link'; }, 1500); };
      if (navigator.clipboard) navigator.clipboard.writeText(location.href).then(done, function () { prompt('Copy this link', location.href); });
      else prompt('Copy this link', location.href);
    });

    // Check the bot first, so a wrong key or slug says so on the page rather
    // than leaving a widget that silently fails.
    fetch(location.origin + '/api/v1/tenant-chat/' + encodeURIComponent(cfg.tenant) + '/theme', {
      headers: { 'x-tenant-api-key': cfg.key }
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) { return { status: res.status, data: data }; });
    }).then(function (r) {
      if (r.status === 200) {
        fillCompany(r.data.companyName || cfg.tenant, r.data.logoUrl);
        remember(cfg, r.data.companyName);
        loadWidget(cfg);
      } else if (r.status === 401) {
        notice('This tenant ID and API key don\'t match a live bot. Check both on the dashboard\'s API keys page (a revoked key stops working).', true);
      } else if (r.status === 403 && r.data && r.data.blocked === 'country') {
        notice('This bot\'s guardrails block visitors from your country, so the chat stays hidden here, just as on a real site.', true);
      } else if (r.status === 403) {
        notice('This API key only works on its allowed websites. Add ' + location.origin + ' to the key\'s websites on the API keys page, or use a key with no restriction.', true);
      } else {
        notice('Could not reach the bot (HTTP ' + r.status + '). Is the API running?', true);
      }
    }).catch(function () {
      notice('Could not reach the API at ' + location.origin + '.', true);
    });
  }

  function loadWidget(cfg) {
    var s = document.createElement('script');
    s.src = location.origin + '/widgets/tenant-chat-widget.js';
    s.setAttribute('data-tenant-id', cfg.tenant);
    s.setAttribute('data-api-key', cfg.key);
    s.setAttribute('data-bot', cfg.bot);
    s.setAttribute('data-api-base', location.origin);
    s.defer = true;
    document.body.appendChild(s);
  }

  var cfg = readParams();
  if (cfg.tenant && cfg.key) showSite(cfg);
  else showSetup(cfg.tenant ? cfg : null);
})();
