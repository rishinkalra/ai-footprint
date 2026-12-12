// How to find prompts and replies on each AI chat site. Selectors are
// best-effort: sites change their markup, so each adapter lists several
// candidates and the content script falls back gracefully.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FootprintSites = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Each site:
  //   assistant / user   selectors for replies and prompts, most specific first
  //   modelOf(el)        the model named on the reply itself
  //   picker / fromPicker the model shown in the site's model menu, when replies don't say
  //   busy               how the site shows it is still writing (a pause is not the end)
  //   images             false when the site can't generate images; imageHosts are
  //                      where its generated images are served from
  var SITES = [
    {
      id: 'chatgpt', name: 'ChatGPT', provider: 'openai',
      hosts: ['chatgpt.com', 'chat.openai.com'],
      assistant: ['[data-message-author-role="assistant"]'],
      user: ['[data-message-author-role="user"]'],
      // ChatGPT tags each reply with the model that wrote it.
      modelOf: function (el) {
        var tagged = el.closest('[data-message-model-slug]') || el.querySelector('[data-message-model-slug]');
        return (tagged || el).getAttribute('data-message-model-slug');
      },
      picker: ['[data-testid="model-switcher-dropdown-button"]'],
      fromPicker: function (text) {
        var m = /chatgpt\s+(.+)/i.exec(text);
        return m ? 'gpt-' + slug(m[1]) : null;
      },
      busy: { page: '[data-testid="stop-button"]' },
      imageHosts: [/(^|\.)oaiusercontent\.com$/],
      defaultModel: 'gpt-5'
    },
    {
      id: 'claude', name: 'Claude', provider: 'anthropic',
      hosts: ['claude.ai'],
      assistant: ['[data-is-streaming]', '.font-claude-response', '.font-claude-message'],
      user: ['[data-testid="user-message"]'],
      picker: ['[data-testid="model-selector-dropdown"]'],
      fromPicker: function (text) {
        return /opus|sonnet|haiku|fable|mythos/i.test(text) ? 'claude-' + slug(text) : null;
      },
      busy: { reply: '[data-is-streaming="true"]' },
      images: false,
      defaultModel: 'claude-sonnet'
    },
    {
      id: 'gemini', name: 'Gemini', provider: 'google',
      hosts: ['gemini.google.com'],
      assistant: ['model-response', '.model-response-text'],
      user: ['user-query', '.query-text'],
      picker: ['[data-test-id="bard-mode-menu-button"]', 'bard-mode-switcher button'],
      // Gemini's menu says "Fast", "Thinking" or "Pro" (earlier: "2.5 Flash", "2.5 Pro").
      fromPicker: function (text) {
        var t = slug(text);
        if (/deep-?research/.test(t)) return 'gemini-deep-research';
        if (/thinking/.test(t)) return 'gemini-flash-thinking';
        if (/fast|flash/.test(t)) return 'gemini-' + t.replace('fast', 'flash');
        if (/pro|ultra/.test(t)) return 'gemini-' + t;
        return null;
      },
      imageHosts: [/(^|\.)googleusercontent\.com$/],
      defaultModel: 'gemini-flash'
    },
    {
      id: 'perplexity', name: 'Perplexity', provider: 'perplexity',
      hosts: ['www.perplexity.ai', 'perplexity.ai'],
      assistant: ['[id^="markdown-content"]', '.prose'],
      user: ['[class*="group/query"]', 'h1.group\\/query'],
      imageHosts: [/user-gen-media-assets/],
      defaultModel: 'sonar'
    },
    {
      id: 'copilot', name: 'Microsoft Copilot', provider: 'microsoft',
      hosts: ['copilot.microsoft.com'],
      assistant: ['[data-content="ai-message"]', '[class*="ai-message"]'],
      user: ['[data-content="user-message"]', '[class*="user-message"]'],
      defaultModel: 'gpt-4o'
    },
    {
      id: 'deepseek', name: 'DeepSeek', provider: 'deepseek',
      hosts: ['chat.deepseek.com'],
      assistant: ['.ds-markdown'],
      user: ['.ds-message--user'],
      images: false,
      defaultModel: 'deepseek-chat'
    },
    {
      id: 'mistral', name: 'Le Chat', provider: 'mistral',
      hosts: ['chat.mistral.ai'],
      assistant: ['[data-message-author-role="assistant"]', '[class*="assistant"]'],
      user: ['[data-message-author-role="user"]'],
      defaultModel: 'mistral-medium'
    },
    {
      id: 'grok', name: 'Grok', provider: 'xai',
      hosts: ['grok.com'],
      assistant: ['[class*="message-bubble"]:not([class*="user"])'],
      user: ['[class*="message-bubble"][class*="user"]'],
      imageHosts: [/(^|\.)grok\.com$/, /(^|\.)x\.ai$/],
      defaultModel: 'grok'
    }
  ];

  // "Opus 4.5" -> "opus-4.5"
  function slug(text) {
    return String(text || '').toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  }

  // The model for a reply: named on the reply, else read from the site's model
  // menu. null when the page doesn't say (the caller falls back to settings).
  function modelFor(site, el, doc) {
    var m = site.modelOf && el ? site.modelOf(el) : null;
    if (m) return m;
    if (!site.picker || !site.fromPicker || !doc) return null;
    for (var i = 0; i < site.picker.length; i++) {
      var node = null;
      try { node = doc.querySelector(site.picker[i]); } catch (e) { node = null; }
      var text = node && String(node.textContent || '').replace(/\s+/g, ' ').trim();
      if (text && text.length <= 40) {
        var id = site.fromPicker(text);
        if (id) return id;
      }
    }
    return null;
  }

  // Did the AI make this image? Pictures it found on the web sit inside links to
  // other sites or are served from other hosts, and are not counted.
  //   src       the image address
  //   linkHost  host of the link around the image, or null
  //   pageHost  the chat site's host
  function isGeneratedImage(site, src, linkHost, pageHost, alt) {
    if (site.images === false) return false;
    if (linkHost && linkHost !== pageHost) return false;
    if (/^(blob|data):/i.test(src)) return true;
    var host;
    try { host = new URL(src).hostname.toLowerCase(); } catch (e) { return false; }
    if (host === pageHost) return true;
    if ((site.imageHosts || []).some(function (re) { return re.test(host) || re.test(src); })) return true;
    return /generated/i.test(String(alt || ''));
  }

  function siteForHost(host) {
    var h = String(host || '').toLowerCase();
    for (var i = 0; i < SITES.length; i++) {
      if (SITES[i].hosts.indexOf(h) !== -1) return SITES[i];
    }
    return null;
  }

  function allHosts() {
    var out = [];
    SITES.forEach(function (s) { s.hosts.forEach(function (h) { out.push(h); }); });
    return out;
  }

  // Match patterns for site access. Chrome grants these at install; Firefox may
  // ask the user to allow them separately.
  function origins() {
    return allHosts().map(function (h) { return 'https://' + h + '/*'; });
  }

  return { SITES: SITES, siteForHost: siteForHost, allHosts: allHosts, origins: origins, modelFor: modelFor, isGeneratedImage: isGeneratedImage, slug: slug };
});
