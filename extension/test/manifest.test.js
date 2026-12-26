const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sites = require('../src/sites');

const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const messages = JSON.parse(fs.readFileSync(path.join(root, '_locales/en/messages.json'), 'utf8'));

test('content script runs on exactly the supported sites', () => {
  const matches = manifest.content_scripts[0].matches.slice().sort();
  assert.deepEqual(matches, sites.allHosts().map(h => `https://${h}/*`).sort());
});

test('store listing limits', () => {
  assert.ok(messages.extName.message.length <= 75);
  assert.ok(messages.extDescription.message.length <= 132);
  // Safari and the Mac App Store's upload check: 40 and 112 characters.
  const { safariManifest } = require('../tools/build');
  const key = v => v.replace(/^__MSG_(\w+)__$/, '$1');
  assert.ok(messages[key(safariManifest().name)].message.length <= 40);
  assert.ok(messages[key(safariManifest().description)].message.length <= 112);
});

test('asks only for storage, alarms and the eight AI sites', () => {
  assert.deepEqual(manifest.permissions.slice().sort(), ['alarms', 'storage']);
  assert.deepEqual(manifest.host_permissions.slice().sort(), manifest.content_scripts[0].matches.slice().sort());
  assert.ok(!manifest.host_permissions.some(p => p.includes('*://*') || p === '<all_urls>'));
});

test('every referenced file exists', () => {
  const files = [
    manifest.background.service_worker, manifest.action.default_popup, manifest.options_page,
    ...Object.values(manifest.icons), ...manifest.content_scripts[0].js
  ];
  for (const f of files) assert.ok(fs.existsSync(path.join(root, f)), f);
});

test('site lookup', () => {
  assert.equal(sites.siteForHost('chatgpt.com').id, 'chatgpt');
  assert.equal(sites.siteForHost('CLAUDE.AI').id, 'claude');
  assert.equal(sites.siteForHost('example.com'), null);
});

test('Firefox build: event-page scripts, add-on ID and no data collection', () => {
  const { firefoxManifest, chromeManifest, BACKGROUND, FIREFOX_ID } = require('../tools/build');
  const ff = firefoxManifest();
  assert.equal(ff.background.service_worker, undefined);
  assert.deepEqual(ff.background.scripts, BACKGROUND.map(f => 'src/' + f));
  for (const f of ff.background.scripts) assert.ok(fs.existsSync(path.join(root, f)), f);
  assert.equal(ff.browser_specific_settings.gecko.id, FIREFOX_ID);
  assert.deepEqual(ff.browser_specific_settings.gecko.data_collection_permissions, { required: ['none'] });
  // Everything else is the same as Chrome.
  const ch = chromeManifest();
  assert.deepEqual(ff.content_scripts, ch.content_scripts);
  assert.deepEqual(ff.permissions, ch.permissions);
});

test('background.js loads the same helpers as the Firefox manifest lists', () => {
  const { BACKGROUND } = require('../tools/build');
  const src = fs.readFileSync(path.join(root, 'src/background.js'), 'utf8');
  const m = src.match(/importScripts\(([^)]*)\)/);
  const imported = m[1].split(',').map(s => s.trim().replace(/'/g, ''));
  assert.deepEqual(imported, BACKGROUND.slice(0, -1));
});

test('site access patterns cover every supported site', () => {
  assert.deepEqual(sites.origins().sort(), manifest.content_scripts[0].matches.slice().sort());
});

test('Safari build: non-persistent background page, otherwise identical', () => {
  const { safariManifest, chromeManifest, BACKGROUND } = require('../tools/build');
  const sf = safariManifest();
  assert.deepEqual(sf.background, { scripts: BACKGROUND.map(f => 'src/' + f) });
  const ch = chromeManifest();
  assert.deepEqual(sf.content_scripts, ch.content_scripts);
  assert.deepEqual(sf.permissions, ch.permissions);
  assert.equal(sf.browser_specific_settings, undefined);
});

test('model is read from the reply, else from the site model menu', () => {
  const byId = {};
  sites.SITES.forEach(s => { byId[s.id] = s; });
  const doc = text => ({ querySelector: () => ({ textContent: text }) });
  assert.equal(sites.modelFor(byId.claude, null, doc(' Opus 4.5 ')), 'claude-opus-4.5');
  assert.equal(sites.modelFor(byId.claude, null, doc('Sonnet 4.5')), 'claude-sonnet-4.5');
  assert.equal(sites.modelFor(byId.claude, null, doc('Share')), null, 'unrelated text is ignored');
  assert.equal(sites.modelFor(byId.gemini, null, doc('Fast')), 'gemini-flash');
  assert.equal(sites.modelFor(byId.gemini, null, doc('Thinking')), 'gemini-flash-thinking');
  assert.equal(sites.modelFor(byId.gemini, null, doc('2.5 Pro')), 'gemini-2.5-pro');
  assert.equal(sites.modelFor(byId.chatgpt, null, doc('ChatGPT 5.2 Thinking')), 'gpt-5.2-thinking');
  assert.equal(sites.modelFor(byId.chatgpt, null, doc('ChatGPT')), null);
  assert.equal(sites.modelFor(byId.grok, null, doc('Grok 4')), null, 'no menu known for this site');
  assert.equal(sites.modelFor(byId.claude, null, { querySelector: () => null }), null);
  const reply = { closest: () => null, querySelector: () => null, getAttribute: () => 'gpt-5-mini' };
  assert.equal(sites.modelFor(byId.chatgpt, reply, doc('ChatGPT 5 Thinking')), 'gpt-5-mini', 'the reply itself wins');
});

test('only images the AI made are counted, not pictures from the web', () => {
  const byId = {};
  sites.SITES.forEach(s => { byId[s.id] = s; });
  const g = sites.isGeneratedImage;
  assert.equal(g(byId.chatgpt, 'https://files.oaiusercontent.com/file-1.png', null, 'chatgpt.com'), true);
  assert.equal(g(byId.chatgpt, 'https://chatgpt.com/backend-api/estuary/content?id=file_1', null, 'chatgpt.com'), true);
  assert.equal(g(byId.chatgpt, 'blob:https://chatgpt.com/1234', null, 'chatgpt.com'), true);
  assert.equal(g(byId.chatgpt, 'https://images.example.org/thumb.png', null, 'chatgpt.com'), false, 'web image');
  assert.equal(g(byId.chatgpt, 'https://files.oaiusercontent.com/file-1.png', 'example.org', 'chatgpt.com'), false, 'inside a link to another site');
  assert.equal(g(byId.gemini, 'https://lh3.googleusercontent.com/gg/abc', null, 'gemini.google.com'), true);
  assert.equal(g(byId.gemini, 'https://encrypted-tbn0.gstatic.com/images?q=1', null, 'gemini.google.com'), false);
  assert.equal(g(byId.claude, 'blob:https://claude.ai/1', null, 'claude.ai'), false, 'Claude does not generate images');
  assert.equal(g(byId.copilot, 'not a url', null, 'copilot.microsoft.com'), false);
});

test('Mac app: identifiers, version and bundled files match the extension', () => {
  const dir = path.join(root, 'safari');
  const project = fs.readFileSync(path.join(dir, 'AI Footprint.xcodeproj', 'project.xcproj'), 'utf8');
  const ids = [...project.matchAll(/"PRODUCT_BUNDLE_IDENTIFIER": "([^"]+)"/g)].map(m => m[1]).sort();
  // Never change these once the app is on the App Store.
  assert.deepEqual(ids, ['com.rishinkalra.aifootprint', 'com.rishinkalra.aifootprint.Extension']);
  const controller = fs.readFileSync(path.join(dir, 'AI Footprint', 'ViewController.swift'), 'utf8');
  assert.match(controller, /extensionBundleIdentifier = "com\.rishinkalra\.aifootprint\.Extension"/);
  const versions = [...new Set([...project.matchAll(/"MARKETING_VERSION": "([^"]+)"/g)].map(m => m[1]))];
  assert.deepEqual(versions, [manifest.version]);
  // The extension target bundles dist/safari, which tools/build.js writes from these files.
  const bundled = [...project.matchAll(/"path": "\.\.\/\.\.\/dist\/safari\/([^"]+)"/g)].map(m => m[1]).sort();
  assert.deepEqual(bundled, ['PRIVACY.md', '_locales', 'fonts', 'icons', 'manifest.json', 'src']);
  for (const f of bundled) assert.ok(fs.existsSync(path.join(root, f)), f);
  assert.ok(!project.includes('/Users/'), 'project paths must be relative');
});
