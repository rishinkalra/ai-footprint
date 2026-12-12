// Footprint estimation shared by the background worker, popup and tests.
// Energy figures mirror dashboard/defaults.js
// (a test checks they stay in sync). Everything is an estimate; see README.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FootprintCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Wh per 1,000 tokens at the data-centre meter (PUE included).
  var TIERS = {
    small:  { inputWhPer1k: 0.01, outputWhPer1k: 0.10 },
    medium: { inputWhPer1k: 0.05, outputWhPer1k: 0.50 },
    large:  { inputWhPer1k: 0.12, outputWhPer1k: 1.50 },
    xlarge: { inputWhPer1k: 0.25, outputWhPer1k: 3.00 }
  };

  // List prices (USD per million tokens) used for "value at API prices" when
  // the exact model is unknown. Per-model prices live in the dashboard.
  var TIER_PRICES = {
    small:  { input: 0.50, output: 2 },
    medium: { input: 3, output: 15 },
    large:  { input: 5, output: 25 },
    xlarge: { input: 10, output: 50 }
  };

  // Gemini Flash counts as medium: Google measured 0.24 Wh for the median Gemini
  // app prompt when Flash was the app's main model, which is the medium figure.
  var TIER_RULES = [
    { pattern: /fable|mythos|gpt-4\.5|o1-pro|o3-pro|gpt-5[.\d]*-pro|deep-?research/, tier: 'xlarge' },
    { pattern: /opus|ultra|-405b/, tier: 'large' },
    // "mini" as a word of its own: "gemini" is not a mini model.
    { pattern: /haiku|(^|[^a-z])mini([^a-z]|$)|nano|lite|small|-8b|-7b|-3b|gemma/, tier: 'small' }
  ];

  // Reasoning ("thinking") models write hidden tokens the page never shows.
  // We multiply visible output by this factor for them.
  var REASONING_PATTERN = /thinking|reason|extended|(^|[^a-z])o[134]([^a-z]|$)|-r1|deep-?research|\bpro\b/;
  var REASONING_OUTPUT_MULTIPLIER = 4;

  // Generated image: ~2.9 Wh (Luccioni et al. 2023, "Power Hungry Processing").
  var IMAGE_WH = 2.9;

  // Re-reading text the provider already has in its prompt cache skips most of the
  // compute. Providers keep a conversation cached for about 5 minutes of inactivity.
  var CACHE_READ_FACTOR = 0.1;
  var CACHE_TTL_MS = 5 * 60 * 1000;

  var DEFAULTS = {
    // Ember 2025 lifecycle grid intensity of the US, where most chat AI runs.
    // Pages pass the user's chosen basis (see regions.js); this is the fallback.
    carbonKgPerKwh: 0.384,
    // On-site cooling water. 0.35 L/kWh is in line with OpenAI's measured mean
    // (0.97 mL per 2.9 Wh, Dec 2026), Microsoft's fleet (0.27) and the US average.
    waterLitresPerKwh: 0.35,
    uncertainty: { low: 0.4, high: 3.0 },
    charsPerToken: 4,
    maxContextTokens: 128000,
    longThreadTokens: 20000,
    freshChatTokens: 2000
  };

  // Google's data centres use more cooling water: 0.26 mL per 0.24 Wh prompt.
  var WATER_BY_SITE = { gemini: 1.1 };
  function waterFactor(siteId) {
    return WATER_BY_SITE[siteId] != null ? WATER_BY_SITE[siteId] : DEFAULTS.waterLitresPerKwh;
  }

  var EQUIVALENTS = {
    phoneChargeWh: 15,
    ledBulbW: 10,
    googleSearchWh: 0.3,
    carGCo2PerKm: 170,
    glassOfWaterMl: 250
  };

  function tierFor(model) {
    var id = String(model || '').toLowerCase();
    for (var i = 0; i < TIER_RULES.length; i++) {
      if (TIER_RULES[i].pattern.test(id)) return TIER_RULES[i].tier;
    }
    return 'medium';
  }

  function isReasoning(model) {
    return REASONING_PATTERN.test(String(model || '').toLowerCase());
  }

  function tokensFromChars(chars, opts) {
    var o = opts || DEFAULTS;
    return Math.round((chars || 0) / (o.charsPerToken || 4));
  }

  // turn: { model, tier?, inputTokens, cachedTokens?, outputTokens, images }
  //   inputTokens   everything the model read for this reply (prompt + conversation so far)
  //   cachedTokens  the part of inputTokens served from the provider's prompt cache
  //   outputTokens  the visible reply; thinking models add hidden reasoning on top
  //
  // energy (Wh) = (fresh input + cached × 0.1) / 1000 × input Wh per 1k
  //             + output × reasoning multiplier / 1000 × output Wh per 1k
  //             + images × 2.9
  function assessTurn(turn, settings) {
    var s = settings || {};
    var tier = turn.tier || tierFor(turn.model);
    var t = TIERS[tier] || TIERS.medium;
    var reasoning = turn.reasoning != null ? turn.reasoning : isReasoning(turn.model);
    var input = Math.min(turn.inputTokens || 0, DEFAULTS.maxContextTokens);
    var cached = Math.min(input, Math.max(0, turn.cachedTokens || 0));
    var effectiveInput = (input - cached) + cached * CACHE_READ_FACTOR;
    var output = (turn.outputTokens || 0) * (reasoning ? REASONING_OUTPUT_MULTIPLIER : 1);
    var wh = (effectiveInput / 1000) * t.inputWhPer1k + (output / 1000) * t.outputWhPer1k + (turn.images || 0) * IMAGE_WH;
    var price = TIER_PRICES[tier] || TIER_PRICES.medium;
    var kgPerKwh = s.carbonKgPerKwh != null ? s.carbonKgPerKwh : DEFAULTS.carbonKgPerKwh;
    var lPerKwh = s.waterLitresPerKwh != null ? s.waterLitresPerKwh : DEFAULTS.waterLitresPerKwh;
    return {
      tier: tier,
      reasoning: reasoning,
      inputTokens: input,
      cachedTokens: cached,
      outputTokens: output,
      wh: wh,
      co2g: wh * kgPerKwh,                     // kg/kWh == g/Wh
      waterMl: wh * lPerKwh,                   // L/kWh == mL/Wh
      apiValueUsd: ((input - cached) * price.input + cached * price.input * CACHE_READ_FACTOR + output * price.output) / 1e6
    };
  }

  // How much less energy the next reply would use in a fresh chat, compared with
  // this reply as it actually ran (cached or not).
  function freshChatSaving(turn) {
    var now = assessTurn(turn).wh;
    var fresh = assessTurn({
      model: turn.model, tier: turn.tier, reasoning: turn.reasoning,
      inputTokens: DEFAULTS.freshChatTokens, cachedTokens: 0, outputTokens: turn.outputTokens, images: 0
    }).wh;
    return { nowWh: now, freshWh: fresh, factor: fresh > 0 ? now / fresh : 1 };
  }

  // In-page nudge for a single reply, or null: { id, key, params }. Pages turn
  // key + params into text in the user's language (src/locales).
  function tipForTurn(turn, context) {
    var c = context || {};
    if (turn.inputTokens >= DEFAULTS.longThreadTokens && !c.longThreadTipShown) {
      var s = freshChatSaving(turn);
      if (s.factor >= 1.5) {
        return { id: 'long-thread', key: 'tip_long', params: { k: Math.round(turn.inputTokens / 1000), x: Math.round(s.factor) } };
      }
    }
    if (isReasoning(turn.model) && (turn.promptTokens || 0) < 60 && !c.reasoningTipShown) {
      return { id: 'reasoning-short', key: 'tip_reasoning', params: {} };
    }
    if ((turn.images || 0) > 0 && !c.imageTipShown) {
      return { id: 'image', key: 'tip_image', params: { n: Math.round(IMAGE_WH / 0.3) } };
    }
    return null;
  }

  function emptyTotals() {
    return { turns: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, images: 0, wh: 0, co2g: 0, waterMl: 0, apiValueUsd: 0, longThreadWh: 0, reasoningWh: 0 };
  }

  function addTotals(a, b) {
    var out = emptyTotals();
    for (var k in out) out[k] = (a[k] || 0) + (b[k] || 0);
    return out;
  }

  function band(value) {
    return { low: value * DEFAULTS.uncertainty.low, mid: value, high: value * DEFAULTS.uncertainty.high };
  }

  // Habit-level suggestions from a period's totals: [{ id, key, share, params }].
  // params.pct is a whole percentage; pages format it for the user's language.
  function insights(totals) {
    var out = [];
    if (!totals || totals.wh <= 0) return out;
    var longShare = totals.longThreadWh / totals.wh;
    var reasonShare = totals.reasoningWh / totals.wh;
    var imageShare = (totals.images * IMAGE_WH) / totals.wh;
    if (longShare >= 0.3) out.push({ id: 'long-threads', key: 'insight_long', share: longShare, params: { pct: Math.round(longShare * 100) } });
    if (reasonShare >= 0.3) out.push({ id: 'reasoning', key: 'insight_reasoning', share: reasonShare, params: { pct: Math.round(reasonShare * 100) } });
    if (totals.images > 0 && imageShare >= 0.05) {
      out.push({ id: 'images', key: 'insight_images', share: imageShare, params: { count: totals.images, n: totals.images, pct: Math.round(imageShare * 100) } });
    }
    return out;
  }

  // carGPerKm: the local typical car (see regions.js); defaults to 170 g/km.
  function equivalents(totals, carGPerKm) {
    return {
      phoneCharges: totals.wh / EQUIVALENTS.phoneChargeWh,
      ledBulbHours: totals.wh / EQUIVALENTS.ledBulbW,
      googleSearches: totals.wh / EQUIVALENTS.googleSearchWh,
      carKm: totals.co2g / (carGPerKm || EQUIVALENTS.carGCo2PerKm),
      glassesOfWater: totals.waterMl / EQUIVALENTS.glassOfWaterMl
    };
  }

  function localDate(ms) {
    var d = new Date(ms == null ? Date.now() : ms);
    var m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }

  function addDays(date, n) {
    var p = date.split('-');
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]) + n);
    return localDate(d.getTime());
  }

  return {
    TIERS: TIERS, TIER_PRICES: TIER_PRICES, DEFAULTS: DEFAULTS, EQUIVALENTS: EQUIVALENTS,
    WATER_BY_SITE: WATER_BY_SITE, waterFactor: waterFactor,
    CACHE_READ_FACTOR: CACHE_READ_FACTOR, CACHE_TTL_MS: CACHE_TTL_MS,
    IMAGE_WH: IMAGE_WH, REASONING_OUTPUT_MULTIPLIER: REASONING_OUTPUT_MULTIPLIER,
    tierFor: tierFor, isReasoning: isReasoning, tokensFromChars: tokensFromChars,
    assessTurn: assessTurn, freshChatSaving: freshChatSaving, tipForTurn: tipForTurn,
    emptyTotals: emptyTotals, addTotals: addTotals, band: band, insights: insights,
    equivalents: equivalents, localDate: localDate, addDays: addDays
  };
});
