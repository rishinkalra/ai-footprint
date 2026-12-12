// Runs on supported AI chat sites. Watches replies being written, measures their
// length (never their content), and asks the background worker to record them.
//
// Only replies we see *being generated* count: chat history that loads already
// complete never grows, so opening old chats adds nothing.

(function () {
  'use strict';
  if (window.__aiFootprintLoaded) return;
  window.__aiFootprintLoaded = true;

  var site = self.FootprintSites && self.FootprintSites.siteForHost(location.hostname);
  if (!site) return;

  var IDLE_MS = 2500;            // a reply is done when it stops changing for this long
  var BUSY_MAX_MS = 3 * 60000;   // ...or, while the site says it is still writing, for this long
  var SEND_NAV_MS = 10000;       // an address change this soon after sending is a new chat getting its address
  var STREAM_STEPS = 6;          // growth seen this many times in a row is a reply being written
  var MIN_GROWTH = 20;           // characters; smaller changes are labels and buttons, not a reply
  var MIN_IMAGE_PX = 256;

  var settings = { showBadge: true, badgeMin: false, sites: {}, models: {} };
  var tracked = new WeakMap();   // reply element -> its record
  var lastRec = null;            // the reply being written or most recently counted
  var seen = {};                 // fingerprints of replies already on the page (memory only)
  var armed = false;             // the person did something in this chat that can start a reply
  var pendingSend = false;       // ...and it was sending a prompt, not yet answered
  var sentAt = 0;
  var clickedAt = 0;
  var lastUrl = location.pathname + location.search;
  var scanQueued = false;

  // ---- DOM helpers --------------------------------------------------------
  function queryFirst(selectors) {
    for (var i = 0; i < selectors.length; i++) {
      var list;
      try { list = document.querySelectorAll(selectors[i]); } catch (e) { continue; }
      if (list.length) return Array.prototype.slice.call(list);
    }
    return [];
  }

  // Drop elements nested inside another match so nothing is measured twice.
  function outermost(list) {
    return list.filter(function (el) {
      return !list.some(function (other) { return other !== el && other.contains(el); });
    });
  }

  function textOf(el) {
    return (el.textContent || '').replace(/\s+/g, ' ').trim();
  }
  // Script-aware token estimate (Hindi, Arabic or Chinese use more tokens per
  // character than English). The text itself is never stored or sent.
  function tokensIn(text) {
    return self.FootprintTokens ? self.FootprintTokens.estimate(text) : Math.round(text.length / 4);
  }

  function hash(text) {
    var h = 5381;
    for (var i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
    return h;
  }
  function print(text) { return text.length + ':' + hash(text); }
  // The opening of a reply, to recognise it when the site redraws it in a new element.
  function headOf(text) { var n = Math.min(48, text.length); return { n: n, h: hash(text.slice(0, n)) }; }
  function sameStart(text, head) {
    return !!head && head.n >= 8 && text.length >= head.n && hash(text.slice(0, head.n)) === head.h;
  }

  // Images the AI made, not pictures it found on the web: those sit inside links to
  // other sites or come from other hosts.
  function generatedImages(el) {
    var out = [];
    if (site.images === false) return out;
    var imgs = el.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      var w = img.naturalWidth || Number(img.getAttribute('width')) || 0;
      if (w < MIN_IMAGE_PX || !img.src) continue;
      if (self.FootprintSites.isGeneratedImage(site, img.src, linkHost(img), location.hostname, img.getAttribute('alt'))) out.push(img.src);
    }
    return out;
  }
  function linkHost(node) {
    var a = node.closest && node.closest('a[href]');
    if (!a) return null;
    try { return new URL(a.href, location.href).hostname; } catch (e) { return null; }
  }

  function precedes(a, b) {
    return !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  }

  // Everything the model read before writing this reply: earlier messages and the prompt.
  function contextFor(el) {
    var users = outermost(queryFirst(site.user));
    var assistants = outermost(queryFirst(site.assistant));
    var contextTokens = 0;
    var promptTokens = 0;
    users.concat(assistants).forEach(function (m) {
      if (m !== el && precedes(m, el)) contextTokens += tokensIn(textOf(m));
    });
    users.forEach(function (u) { if (precedes(u, el)) promptTokens = tokensIn(textOf(u)); });
    return { contextTokens: contextTokens, promptTokens: promptTokens };
  }

  function threadKey() {
    return site.id + ':' + location.pathname;
  }

  // The model that wrote a reply: from the reply itself, else the site's model
  // picker, else the person's usual model (settings), else the site's default.
  function modelFor(el) {
    var m = null;
    try { m = self.FootprintSites.modelFor(site, el, document); } catch (e) { m = null; }
    return m || settings.models[site.id] || site.defaultModel;
  }

  // Is the site still writing this reply (a pause to think, search or run a tool)?
  function busy(el) {
    var b = site.busy;
    if (!b) return false;
    try {
      if (b.reply && (el.matches(b.reply) || el.closest(b.reply) || el.querySelector(b.reply))) return true;
      if (b.page && document.querySelector(b.page)) return true;
    } catch (e) { /* a selector the browser doesn't know */ }
    return false;
  }

  // ---- what the person did ---------------------------------------------------
  // A reply only counts after the person did something that can start one. Pages
  // that load old chats slowly, redraw them, or fill them in bit by bit look just
  // like a reply being written, so text changing is not enough on its own.
  var NAV_AREA = 'nav, aside, [role="navigation"], [role="search"]';
  function target(e) {
    var n = e.composedPath ? e.composedPath()[0] : e.target;
    if (n && n.nodeType !== 1) n = n.parentElement;
    return n && n.closest ? n : null;
  }
  var BOX = 'textarea, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]';
  // The prompt boxes next to a button (sites keep a hidden spare one), if any.
  function boxesNear(btn) {
    var form = btn.closest('form');
    var found = form ? form.querySelectorAll(BOX) : [];
    for (var n = btn.parentElement, i = 0; !found.length && n && i < 5; n = n.parentElement, i++) found = n.querySelectorAll(BOX);
    return Array.prototype.slice.call(found);
  }
  function typed(boxes) {
    var n = 0;
    boxes.forEach(function (b) { if (b.isConnected) n += String(b.value != null ? b.value : b.textContent || '').trim().length; });
    return n;
  }
  // sent: a prompt went off (the answer may arrive whole). Otherwise the person only
  // did something that can start a reply, such as Retry, and it must be seen growing.
  function acted(sent, at) {
    armed = true;
    if (sent) { pendingSend = true; sentAt = at || Date.now(); }
  }
  function disarm() {
    armed = false;
    pendingSend = false;
    seen = {};
    if (!(lastRec && lastRec.live)) lastRec = null;
  }
  window.addEventListener('keydown', function (e) {
    if (!e.isTrusted || e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    var n = target(e);
    if (!n || !(n.tagName === 'TEXTAREA' || n.isContentEditable) || n.closest(NAV_AREA)) return;
    acted(typed([n.closest('[contenteditable]') || n]) > 0);
  }, true);
  window.addEventListener('click', function (e) {
    if (!e.isTrusted) return;
    var n = target(e);
    var b = n && n.closest('button, [role="button"], [role="menuitem"], [role="option"], input[type="submit"]');
    if (!b || b.closest(NAV_AREA + ', a[href]')) return;
    acted(false);
    // A Send button empties the prompt box; the other buttons around it don't.
    var boxes = boxesNear(b);
    var before = typed(boxes);
    if (!before) return;
    var at = clickedAt = Date.now();
    setTimeout(function () { if (typed(boxes) < before / 2) acted(true, at); }, 600);
  }, true);

  // Opening another chat: what loads next is history, however slowly it arrives.
  // A new chat getting its address just after a prompt was sent is not that.
  function navigated() {
    var now = Date.now();
    if (now - sentAt <= SEND_NAV_MS) return;
    if (now - clickedAt <= 1000) {   // a click we can't judge yet: decide once we can
      setTimeout(function () { if (Date.now() - sentAt > SEND_NAV_MS + 1000) disarm(); }, 1000);
      return;
    }
    disarm();
  }

  // ---- tracking -------------------------------------------------------------
  function goLive(t) {
    t.live = true;
    t.eligible = t.eligible || armed;
    t.changedAt = Date.now();
    clearTimeout(t.timer);
    t.timer = setTimeout(function () { finalize(t); }, IDLE_MS);
    lastRec = t;
  }

  function scan() {
    scanQueued = false;
    if (settings.sites[site.id] === false) return;
    var url = location.pathname + location.search;
    if (url !== lastUrl) { lastUrl = url; navigated(); }

    var replies = outermost(queryFirst(site.assistant));
    var last = replies[replies.length - 1];
    // A reply the site redrew in a new element carries on where the old one stopped.
    if (last && !tracked.has(last) && lastRec && !lastRec.el.isConnected && sameStart(textOf(last), lastRec.head)) {
      lastRec.el = last;
      tracked.set(last, lastRec);
    }
    var fresh = replies.filter(function (el) { return !tracked.has(el); }).length;

    replies.forEach(function (el) {
      var text = textOf(el);
      var len = text.length;
      var imgs = generatedImages(el);
      var t = tracked.get(el);
      if (!t) {
        t = { el: el, last: len, base: len, counted: len, steps: 0, imgs: imgs.length, seenImgs: imgs,
          head: headOf(text), eligible: false, isNew: false, needGrowth: false, live: false, reported: false, regen: false, timer: null, changedAt: 0 };
        tracked.set(el, t);
        // One new reply at the end of the chat, after the person acted, is an answer.
        // Several at once, or one we have seen before, is history being (re)drawn.
        if (armed && fresh === 1 && el === last && !(len && seen[print(text)])) {
          t.base = 0;
          t.counted = 0;
          t.seenImgs = [];
          t.isNew = true;
          // After a prompt was sent the answer may arrive whole. After anything
          // else (retry, a suggestion) it has to be seen growing.
          t.needGrowth = !pendingSend;
          goLive(t);
        } else {
          // Nobody acted, but a single new reply at the end may still turn out to
          // be written live (see STREAM_STEPS); then all of it counts.
          t.candidate = fresh === 1 && el === last && !(len && seen[print(text)]);
          if (len) seen[print(text)] = true;
        }
        return;
      }
      if (len === t.last && imgs.length === t.imgs) return;
      if (len < t.last * 0.5) {
        // Cleared, and perhaps being written again (regenerated in place). Whether it
        // really was rewritten, or only folded away, shows in what follows.
        t.regen = true; t.steps = 0; t.eligible = armed; t.head = headOf(text);
      } else if (len > t.last) {
        t.steps++;
      }
      if (t.head.n < 48 && len > t.head.n) t.head = headOf(text);
      t.last = len;
      t.imgs = imgs.length;
      goLive(t);
    });
  }

  function finalize(t) {
    var el = t.el;
    t.timer = null;
    // Redrawn elsewhere: the record waits for the new element to pick it up.
    if (!el.isConnected) return;
    if (busy(el) && Date.now() - t.changedAt < BUSY_MAX_MS) {
      t.timer = setTimeout(function () { finalize(t); }, IDLE_MS);
      return;
    }
    var text = textOf(el);
    var len = text.length;
    var imgs = generatedImages(el);
    var newImgs = imgs.filter(function (src) { return t.seenImgs.indexOf(src) === -1; });
    var grown = len - t.counted;
    var steps = t.steps;
    var id = print(text);
    var regen = t.regen && steps > 0;            // cleared and written again
    // An older reply showing text we have already seen (folded away, then opened again).
    var known = !!seen[id] && !newImgs.length && !t.isNew && !regen;
    t.last = len;
    t.live = false;
    t.steps = 0;
    seen[id] = true;

    function absorb() { t.counted = len; t.base = len; t.seenImgs = imgs; t.regen = false; t.needGrowth = false; t.candidate = false; }

    // Counts only if the person started it, or it was plainly written live.
    var started = (t.eligible || steps >= STREAM_STEPS) && !(t.needGrowth && steps === 0);
    if (!started || known || (t.regen && !regen)) { absorb(); return; }
    var wholeNew = regen || (t.candidate && !t.eligible && !t.reported);
    if (wholeNew) { t.base = 0; t.counted = 0; grown = len; }

    var generation = !t.reported || regen;   // a whole new reply, not more of the same one
    var wrote = (t.isNew || wholeNew) ? len > 0 : len - t.base >= Math.max(MIN_GROWTH, len * 0.5);
    var continues = false;
    if (generation && !wrote) {
      // No new text to speak of. A picture added to an earlier reply still counts.
      if (!(t.reported && newImgs.length)) { absorb(); return; }
      continues = true;
      grown = 0;
    } else if (!generation) {
      // More of a reply already counted (it paused to think or to use a tool).
      if (grown < MIN_GROWTH && !newImgs.length) { absorb(); return; }
      continues = true;
    }
    if (grown <= 0 && !newImgs.length) { absorb(); return; }

    var newText = grown > 0 ? text.slice(Math.min(t.counted, len)) : '';
    var ctx = continues ? { contextTokens: 0, promptTokens: 0 } : contextFor(el);
    t.counted = len;
    t.seenImgs = imgs;
    t.reported = true;
    t.regen = false;
    t.isNew = false;
    t.needGrowth = false;
    t.candidate = false;
    if (!continues) pendingSend = false;
    send({
      type: 'turn',
      site: site.id,
      model: modelFor(el),
      promptTokens: ctx.promptTokens,
      contextTokens: ctx.contextTokens,   // includes the prompt
      outputTokens: tokensIn(newText),
      images: newImgs.length,
      continues: continues,               // more of the previous reply: no new context, not a new reply
      threadKey: threadKey()
    });
  }

  function send(msg) {
    try {
      chrome.runtime.sendMessage(msg, function (res) {
        if (chrome.runtime.lastError || !res) return;
        if (settings.showBadge !== false) badge.update(res);
      });
    } catch (e) {
      // Extension was reloaded or removed: stop quietly.
      observer.disconnect();
    }
  }

  function queueScan() {
    if (scanQueued) return;
    scanQueued = true;
    setTimeout(scan, 400);
  }

  var observer = new MutationObserver(queueScan);

  // ---- in-page badge (closed shadow DOM so the site's CSS can't touch it) ------
  // Matches the host page: light on light sites, dark on dark ones.
  var badge = (function () {
    var host, root, wrap, pill, mainBtn, dot, tipBox, detail, lastRes = null;
    function mark(size) { return MARK.replace(/\{s\}/g, size); }
    var MARK = '<svg aria-hidden="true" viewBox="0 0 64 64" width="{s}" height="{s}"><path d="M54 8C54 38 40 56 14 56c-3 0-6-3-6-6C8 24 26 8 54 8Z" fill="currentColor"/><path d="M37 17 22 38h10l-4 13 16-22H33l6-12Z" fill="var(--bg)"/></svg>';
    var ICON = {
      'long-thread': '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M8 11h8M8 14h5"/>',
      'reasoning-short': '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/>',
      image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
      goal: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>'
    };

    function icon(body, size) {
      return '<svg aria-hidden="true" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + body + '</svg>';
    }
    function fmt(n) {
      if (!isFinite(n) || n === 0) return '0';
      return new Intl.NumberFormat(undefined, Math.abs(n) >= 100 ? { maximumFractionDigits: 0 } : { maximumSignificantDigits: 2 }).format(n);
    }
    function wh(v) { return v >= 1000 ? fmt(v / 1000) + ' kWh' : fmt(v) + ' Wh'; }
    function esc(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }

    // Is the page behind the badge dark? Walk up for the first opaque background.
    function pageIsDark() {
      var el = document.elementFromPoint(Math.max(0, innerWidth - 60), Math.max(0, innerHeight - 140));
      if (el && host && host.contains(el)) el = null;
      for (var node = el || document.body; node && node.nodeType === 1; node = node.parentElement) {
        var c = getComputedStyle(node).backgroundColor;
        var m = c && c.match(/rgba?\(([^)]+)\)/);
        if (!m) continue;
        var p = m[1].split(',').map(function (x) { return parseFloat(x); });
        if (p.length === 4 && p[3] < 0.5) continue;
        var lum = (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255;
        return lum < 0.5;
      }
      return matchMedia('(prefers-color-scheme: dark)').matches;
    }

    var CSS =
      ':host{all:initial}' +
      '.wrap{--bg:#ffffff;--ink:#14211a;--ink2:#3c4a42;--muted:#5d6b63;--line:#dde3da;--moss:#2d7a4f;--mossSoft:#e3eee5;--track:#e7ece5;--sun:#9a5a00;--sunSoft:#fbefd6;--onMoss:#fff;' +
        '--shadow:0 1px 2px rgba(20,33,26,.08),0 10px 28px rgba(20,33,26,.14);' +
        'font:500 13px/1.4 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans",sans-serif;color:var(--ink);' +
        'display:flex;flex-direction:column;align-items:flex-end;gap:8px;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}' +
      '.wrap[data-theme=dark]{--bg:#141c17;--ink:#e8efe9;--ink2:#c0cbc3;--muted:#93a198;--line:#2b3a31;--moss:#6cc996;--mossSoft:#1b2d22;--track:#24312a;--sun:#f0b54a;--sunSoft:#33270f;--onMoss:#0d1310;' +
        '--shadow:0 1px 2px rgba(0,0,0,.4),0 12px 30px rgba(0,0,0,.4)}' +
      'button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer}' +
      'button:focus-visible{outline:2px solid var(--moss);outline-offset:2px;border-radius:999px}' +
      '[hidden]{display:none!important}' +
      '.pill{display:flex;align-items:center;background:var(--bg);border:1px solid var(--line);border-radius:999px;box-shadow:var(--shadow);overflow:hidden}' +
      '.main{display:flex;align-items:center;gap:8px;padding:7px 6px 7px 11px;white-space:nowrap}' +
      '.mark{color:var(--moss);display:inline-flex}' +
      '.reply b{font-weight:650;color:var(--ink)}.reply span{color:var(--muted);font-size:12px}' +
      '.sep{width:1px;height:16px;background:var(--line)}' +
      '.meter{width:38px;height:6px;border-radius:999px;background:var(--track);overflow:hidden;display:inline-block}' +
      '.meter i{display:block;height:100%;background:var(--moss);border-radius:999px}' +
      '.over .meter i{background:var(--sun)}' +
      '.today{color:var(--muted)}.over .today{color:var(--sun);font-weight:600}' +
      '.min{width:28px;height:28px;margin-right:3px;border-radius:999px;display:grid;place-items:center;color:var(--muted)}' +
      '.min:hover{background:var(--track);color:var(--ink)}' +
      '.dot{width:34px;height:34px;border-radius:999px;display:grid;place-items:center;background:var(--bg);border:1px solid var(--line);box-shadow:var(--shadow);color:var(--moss)}' +
      '.card{width:300px;background:var(--bg);border:1px solid var(--line);border-radius:16px;box-shadow:var(--shadow);padding:14px;animation:rise .18s ease-out}' +
      '.tip-head{display:flex;align-items:center;gap:10px;margin-bottom:6px}' +
      '.tip-ic{width:28px;height:28px;border-radius:9px;display:grid;place-items:center;background:var(--sunSoft);color:var(--sun);flex:none}' +
      '.tip-title{font-weight:700;font-size:14px;flex:1}' +
      '.x{width:26px;height:26px;border-radius:999px;display:grid;place-items:center;color:var(--muted)}.x:hover{background:var(--track)}' +
      '.tip-text{margin:0 0 12px;color:var(--ink2);font-weight:450;line-height:1.45}' +
      '.tip-actions{display:flex;justify-content:flex-end;gap:6px}' +
      '.tip-actions button{padding:7px 12px;border-radius:999px;font-weight:600;font-size:12.5px}' +
      '.ghost{color:var(--muted)}.ghost:hover{background:var(--track);color:var(--ink)}' +
      '.primary{background:var(--moss);color:var(--onMoss)}' +
      '.detail{width:236px;padding:12px 14px}' +
      '.detail h3{margin:0 0 8px;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--muted)}' +
      '.row{display:flex;justify-content:space-between;gap:10px;padding:3px 0}.row span{color:var(--muted)}.row b{font-weight:650}' +
      '.foot{margin-top:8px;padding-top:8px;border-top:1px solid var(--line);color:var(--muted);font-size:12px}' +
      '@keyframes rise{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}' +
      '@media (prefers-reduced-motion:reduce){.card{animation:none}}';

    function ensure() {
      if (host && host.isConnected) return;
      host = document.createElement('ai-footprint-badge');
      host.style.cssText = 'position:fixed;right:16px;bottom:96px;z-index:2147483646;';
      root = host.attachShadow({ mode: 'closed' });
      // Some sites forbid inline <style>; a constructed sheet is not affected by that.
      try {
        var sheet = new CSSStyleSheet();
        sheet.replaceSync(CSS);
        root.adoptedStyleSheets = [sheet];
      } catch (e) { /* older browsers: the <style> below does the job */ }
      FootprintDOM.set(root, '<style>' + CSS + '</style>' +
        '<div class="wrap">' +
          '<div class="card tip" role="status" aria-live="polite" hidden>' +
            '<div class="tip-head"><span class="tip-ic"></span><span class="tip-title"></span><button class="x" data-act="close" aria-label="Dismiss tip">' + icon('<path d="M6 6l12 12M18 6 6 18"/>', 15) + '</button></div>' +
            '<p class="tip-text"></p>' +
            '<div class="tip-actions"><button class="ghost" data-act="hide-site">Hide on this site</button><button class="primary" data-act="close">Got it</button></div>' +
          '</div>' +
          '<div class="card detail" hidden></div>' +
          '<div class="pill">' +
            '<button class="main" data-act="open" aria-label="AI footprint details"></button>' +
            '<button class="min" data-act="min" aria-label="Minimise">' + icon('<path d="M6 12h12"/>', 15) + '</button>' +
          '</div>' +
          '<button class="dot" data-act="expand" aria-label="Show AI footprint" hidden>' + mark(18) + '</button>' +
        '</div>');
      wrap = root.querySelector('.wrap');
      pill = root.querySelector('.pill');
      mainBtn = root.querySelector('.main');
      dot = root.querySelector('.dot');
      tipBox = root.querySelector('.tip');
      detail = root.querySelector('.detail');

      root.addEventListener('click', function (e) {
        var b = e.target.closest && e.target.closest('[data-act]');
        if (!b) return;
        var act = b.getAttribute('data-act');
        if (act === 'close') tipBox.hidden = true;
        if (act === 'open') { try { chrome.runtime.sendMessage({ type: 'open-popup' }); } catch (err) { /* ignore */ } }
        if (act === 'min') setMinimised(true);
        if (act === 'expand') setMinimised(false);
        if (act === 'hide-site') {
          settings.showBadge = false;
          host.remove();
          try { chrome.runtime.sendMessage({ type: 'hide-badge-site', site: site.id }); } catch (err) { /* ignore */ }
        }
      });
      // The breakdown temporarily replaces an open tip so the stack never gets tall.
      var tipWasOpen = false;
      var showDetail = function () {
        if (!lastRes) return;
        tipWasOpen = !tipBox.hidden;
        tipBox.hidden = true;
        detail.hidden = false;
      };
      var hideDetail = function () {
        detail.hidden = true;
        if (tipWasOpen) tipBox.hidden = false;
        tipWasOpen = false;
      };
      mainBtn.addEventListener('mouseenter', showDetail);
      mainBtn.addEventListener('focus', showDetail);
      mainBtn.addEventListener('mouseleave', hideDetail);
      mainBtn.addEventListener('blur', hideDetail);
      document.documentElement.appendChild(host);
    }

    function setMinimised(min) {
      settings.badgeMin = min;
      pill.hidden = min;
      dot.hidden = !min;
      detail.hidden = true;
      if (min) tipBox.hidden = true;
      try { chrome.runtime.sendMessage({ type: 'badge-min', site: site.id, value: min }); } catch (err) { /* ignore */ }
    }

    return {
      update: function (res) {
        ensure();
        lastRes = res;
        var ui = res.ui || {};
        wrap.setAttribute('data-theme', pageIsDark() ? 'dark' : 'light');
        if (ui.lang) wrap.setAttribute('lang', ui.lang);
        var goal = ui.goalShare != null;
        pill.classList.toggle('over', goal && res.todayWh > res.goalWh);
        // Lead with the everyday comparison; the number is secondary. Before the
        // first reply on a page (res.idle) the badge shows today's total only.
        FootprintDOM.set(mainBtn, '<span class="mark">' + mark(16) + '</span>' +
          (res.idle ? '' : '<span class="reply"><b>' + esc(ui.headline || wh(res.replyWh)) + '</b> <span>' + esc(ui.replyWh || '') + '</span></span>' +
          '<span class="sep" aria-hidden="true"></span>') +
          (goal ? '<span class="meter" aria-hidden="true"><i style="width:' + (ui.goalShare * 100) + '%"></i></span>' : '') +
          '<span class="today">' + esc(ui.goalText || '') + '</span>');
        mainBtn.setAttribute('aria-label', ui.aria || '');
        root.querySelector('.min').setAttribute('aria-label', ui.minimise || 'Minimise');
        dot.setAttribute('aria-label', ui.expand || 'Show AI Footprint');
        root.querySelector('.x').setAttribute('aria-label', ui.dismiss || 'Dismiss');
        root.querySelector('[data-act="hide-site"]').textContent = ui.hideSite || 'Hide on this site';
        root.querySelector('.tip-actions .primary').textContent = ui.ok || 'OK';
        FootprintDOM.set(detail, '<h3>' + esc(ui.detailTitle || '') + '</h3>' +
          (ui.detailRows || []).map(function (r) { return '<div class="row"><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div>'; }).join('') +
          '<div class="foot">' + esc(ui.detailFoot || '') + '</div>');
        pill.hidden = !!settings.badgeMin;
        dot.hidden = !settings.badgeMin;
        if (ui.tip && !settings.badgeMin) {
          FootprintDOM.set(root.querySelector('.tip-ic'), icon(ICON[ui.tip.id] || ICON.goal, 16));
          root.querySelector('.tip-title').textContent = ui.tip.title;
          root.querySelector('.tip-text').textContent = ui.tip.text;
          tipBox.hidden = false;
        }
      }
    };
  })();

  // ---- start ------------------------------------------------------------------
  chrome.storage.local.get('settings', function (data) {
    var s = (data && data.settings) || {};
    settings.showBadge = s.showBadge !== false && !(s.badgeHidden && s.badgeHidden[site.id]);
    settings.sites = s.sites || {};
    settings.models = s.models || {};
    settings.badgeMin = !!(s.badgeMin && s.badgeMin[site.id]);
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    scan();
    // Show the badge straight away, so it is clear the site is being measured.
    if (settings.showBadge !== false && settings.sites[site.id] !== false) send({ type: 'status', site: site.id });
  });
  chrome.storage.onChanged.addListener(function (changes) {
    if (!changes.settings) return;
    var s = changes.settings.newValue || {};
    settings.showBadge = s.showBadge !== false && !(s.badgeHidden && s.badgeHidden[site.id]);
    settings.sites = s.sites || {};
    settings.models = s.models || {};
    settings.badgeMin = !!(s.badgeMin && s.badgeMin[site.id]);
  });
})();
