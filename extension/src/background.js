/* global importScripts, browser, FootprintCore, FootprintStore, FootprintSites, FootprintRegions, FootprintI18n, FootprintFormat, FootprintCompare */
// Background: records turns, keeps totals in chrome.storage.local, and (only if
// the user turns it on) syncs daily totals to their own dashboard.
// Chrome runs this as a service worker and loads the helpers here; Firefox runs it
// as an event page whose manifest loads them first (see tools/build.js).
if (typeof importScripts === 'function' && typeof FootprintStore === 'undefined') {
  importScripts('core.js', 'sites.js', 'regions-data.js', 'regions.js', 'store.js', 'format.js', 'i18n.js',
    'locales/en.js', 'locales/hi.js', 'locales/es.js', 'compare.js');
}

// Promise-returning API: `browser` in Firefox and Safari, `chrome` in Chrome (MV3).
var ext = (typeof browser !== 'undefined' && browser.storage) ? browser : chrome;

var SYNC_ALARM = 'ai-footprint-sync';
var queue = Promise.resolve();

// Serialise storage updates so concurrent replies can't overwrite each other.
function withState(fn) {
  queue = queue.then(function () {
    return ext.storage.local.get(['state', 'settings']).then(function (data) {
      var state = data.state || FootprintStore.newState(crypto.randomUUID());
      var settings = FootprintStore.mergeSettings(data.settings);
      var result = fn(state, settings);
      return ext.storage.local.set({ state: state }).then(function () { return result; });
    });
  });
  return queue;
}

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || typeof msg !== 'object') return false;

  // The badge asks for today's total when a site opens, so it is there before the first reply.
  if (msg.type === 'status') {
    if (!siteOf(msg, sender)) { sendResponse(null); return false; }
    ext.storage.local.get(['state', 'settings']).then(function (data) {
      var settings = FootprintStore.mergeSettings(data.settings);
      var region = settings.region || FootprintRegions.detect(navigator.languages, Intl.DateTimeFormat().resolvedOptions().timeZone);
      var sum = FootprintStore.summary(data.state || FootprintStore.newState(''), settings, 'today', Date.now(), { region: region });
      return { idle: true, todayWh: sum.today.wh, goalWh: settings.dailyGoalWh, ui: idleText(sum.today, settings, region) };
    }).then(sendResponse, function () { sendResponse(null); });
    return true;
  }

  if (msg.type === 'turn') {
    var site = siteOf(msg, sender);
    if (!site) { sendResponse(null); return false; }
    withState(function (state, settings) {
      var env = { region: FootprintRegions.detect(navigator.languages, Intl.DateTimeFormat().resolvedOptions().timeZone) };
      var res = FootprintStore.recordTurn(state, msg, settings, Date.now(), env);
      res.ui = badgeText(res, settings, settings.region || env.region);
      if (settings.sync && settings.sync.enabled && settings.sync.url) {
        chrome.alarms.create(SYNC_ALARM, { delayInMinutes: 1 });
      }
      return res;
    }).then(sendResponse, function () { sendResponse(null); });
    return true; // async response
  }

  if (msg.type === 'hide-badge-site') {
    ext.storage.local.get('settings').then(function (data) {
      var s = data.settings || {};
      s.badgeHidden = s.badgeHidden || {};
      s.badgeHidden[msg.site] = true;
      return ext.storage.local.set({ settings: s });
    });
    return false;
  }

  if (msg.type === 'badge-min') {
    ext.storage.local.get('settings').then(function (data) {
      var s = data.settings || {};
      s.badgeMin = s.badgeMin || {};
      s.badgeMin[msg.site] = !!msg.value;
      return ext.storage.local.set({ settings: s });
    });
    return false;
  }

  if (msg.type === 'open-popup') {
    var open = ext.action && ext.action.openPopup ? ext.action.openPopup() : Promise.reject();
    Promise.resolve(open).catch(function () {
      chrome.tabs.create({ url: chrome.runtime.getURL('src/popup.html?tab=1') });
    });
    return false;
  }

  if (msg.type === 'sync-now') {
    syncNow().then(sendResponse, function (e) { sendResponse({ ok: false, error: e.message }); });
    return true;
  }
  return false;
});

// The supported site a message came from, or null. Checked against the sender's
// address; a browser that doesn't give one can only be running our own content
// script, which runs on supported sites only.
function siteOf(msg, sender) {
  var from = sender && (sender.url || (sender.tab && sender.tab.url));
  if (from) {
    var site = null;
    try { site = FootprintSites.siteForHost(new URL(from).hostname); } catch (e) { site = null; }
    return site && site.id === msg.site ? site : null;
  }
  if (sender && sender.id && sender.id !== chrome.runtime.id) return null;
  return FootprintSites.SITES.filter(function (s) { return s.id === msg.site; })[0] || null;
}

// Everything the in-page badge shows, in the user's language and with local comparisons.
var TIP_TITLE = { 'long-thread': 'tip_title_long', 'reasoning-short': 'tip_title_reasoning', image: 'tip_title_image', goal: 'tip_title_goal' };
function badgeText(res, settings, region) {
  var I = FootprintI18n, F = FootprintFormat, C = FootprintCompare;
  I.setLocale(settings.language, navigator.languages);
  var loc = I.locale();
  var t = I.t;
  var wh = function (v) { return F.join(F.energy(v, loc)); };
  var headline = C.energy(res.replyWh, region).text;
  var goal = res.goalWh > 0;
  var tip = null;
  if (res.tip) {
    var params = Object.assign({}, res.tip.params);
    if (res.tip.id === 'goal') params.wh = wh(res.tip.params.goalWh);
    tip = { id: res.tip.id, title: t(TIP_TITLE[res.tip.id] || 'tip_title_goal'), text: t(res.tip.key, params) };
  }
  return {
    lang: loc,
    headline: headline,
    replyWh: wh(res.replyWh),
    goalShare: goal ? Math.min(1, res.todayWh / res.goalWh) : null,
    goalText: goal ? t('badge_goal', { pct: F.percent(res.todayWh / res.goalWh, loc) }) : t('badge_today', { wh: wh(res.todayWh) }),
    aria: t('badge_aria', { cmp: headline, wh: wh(res.replyWh) }),
    minimise: t('badge_minimise'),
    expand: t('badge_expand'),
    dismiss: t('badge_dismiss'),
    hideSite: t('tip_hide_site'),
    ok: t('tip_ok'),
    detailTitle: t('detail_title'),
    detailRows: [
      [t('detail_energy'), wh(res.replyWh)],
      [t('detail_carbon'), F.join(F.carbon(res.replyCo2g, loc))],
      [t('detail_water'), C.water(res.replyWaterMl)]
    ],
    detailFoot: t('size_' + (res.tier || 'medium')) + (res.reasoning ? ', ' + t('detail_thinking') : '') + '. ' + t('detail_note'),
    tip: tip
  };
}

// The badge before any reply on this page: today's total so far.
function idleText(today, settings, region) {
  var I = FootprintI18n, F = FootprintFormat, C = FootprintCompare;
  I.setLocale(settings.language, navigator.languages);
  var loc = I.locale();
  var t = I.t;
  var wh = function (v) { return F.join(F.energy(v, loc)); };
  var goal = settings.dailyGoalWh > 0;
  var todayText = goal ? t('badge_goal', { pct: F.percent(today.wh / settings.dailyGoalWh, loc) }) : t('badge_today', { wh: wh(today.wh) });
  return {
    lang: loc,
    goalShare: goal ? Math.min(1, today.wh / settings.dailyGoalWh) : null,
    goalText: todayText,
    aria: t('badge_aria_idle', { today: todayText }),
    minimise: t('badge_minimise'),
    expand: t('badge_expand'),
    dismiss: t('badge_dismiss'),
    hideSite: t('tip_hide_site'),
    ok: t('tip_ok'),
    detailTitle: t('range_today'),
    detailRows: [
      [t('detail_energy'), wh(today.wh)],
      [t('detail_carbon'), F.join(F.carbon(today.co2g, loc))],
      [t('detail_water'), C.water(today.waterMl)]
    ],
    detailFoot: t('detail_idle'),
    tip: null
  };
}

chrome.alarms.onAlarm.addListener(function (alarm) {
  if (alarm.name === SYNC_ALARM) syncNow().catch(function () { /* retried on next reply */ });
});

function syncNow() {
  return ext.storage.local.get(['state', 'settings']).then(function (data) {
    var settings = FootprintStore.mergeSettings(data.settings);
    var state = data.state;
    if (!state || !settings.sync.enabled || !settings.sync.url) return { ok: false, error: 'Sync is off' };
    var sites = {};
    FootprintSites.SITES.forEach(function (s) { sites[s.id] = s; });
    var events = FootprintStore.syncEvents(state, sites);
    if (!events.length) return { ok: true, sent: 0 };
    var url = settings.sync.url.replace(/\/+$/, '') + '/ai-footprint/api/events';
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-footprint-key': settings.sync.key || '' },
      body: JSON.stringify({ events: events })
    }).then(function (res) {
      if (!res.ok) throw new Error('Dashboard answered HTTP ' + res.status);
      var synced = Object.keys(state.dirty);
      return withState(function (s) {
        synced.forEach(function (d) { if (d !== FootprintCore.localDate()) delete s.dirty[d]; });
        s.lastSync = Date.now();
        return { ok: true, sent: events.length };
      });
    });
  });
}

chrome.runtime.onInstalled.addListener(function (details) {
  if (details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('src/welcome.html') });
});
