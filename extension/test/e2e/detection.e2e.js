// Detection tests in real Chromium. Each scenario serves a page on a real AI-site
// URL that behaves the way those sites do in practice (slow history, pauses while
// thinking, replies redrawn when they finish, web images, chat switching) and
// checks exactly what the extension recorded.
//
//   node test/e2e/detection.e2e.js            all scenarios
//   node test/e2e/detection.e2e.js paused     only scenarios whose name contains "paused"
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const tokens = require('../../src/tokens');

const EXT = path.join(__dirname, '..', '..');
const words = n => Array.from({ length: n }, (_, i) => 'word' + i);
const tok = n => tokens.estimate(words(n).join(' '));
// A reply counted in two parts is estimated in two parts, so allow for rounding.
const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 3, (msg || 'tokens') + ': ' + a + ' vs ' + b);

// A chat page. `flavour` picks the markup of the site being imitated; `load` runs
// when the page opens and `send` when the person presses Enter or clicks Send.
function page({ flavour, model, picker, load, send, other }) {
  return `<!DOCTYPE html><html><head><title>chat</title></head><body style="background:#fff">
  <nav><a id="other" href="/c/other">Another chat</a><input id="search" type="text" /></nav>
  ${picker || ''}
  <main id="chat"></main>
  <form onsubmit="return false"><textarea id="prompt"></textarea>
  <button id="send" type="button" aria-label="Send prompt">Send</button>
  <button id="copy" type="button" aria-label="Copy">Copy</button></form>
  <script>
  const FLAVOUR = ${JSON.stringify(flavour || 'chatgpt')};
  const MODEL = ${JSON.stringify(model || '')};
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const chat = document.getElementById('chat');
  const W = n => Array.from({ length: n }, (_, i) => 'word' + i);
  function add(role, text) {
    let el = document.createElement('div'), body = el;
    if (FLAVOUR === 'chatgpt') {
      el.setAttribute('data-message-author-role', role);
      if (role === 'assistant' && MODEL) el.setAttribute('data-message-model-slug', MODEL);
    } else if (FLAVOUR === 'claude') {
      if (role === 'user') el.setAttribute('data-testid', 'user-message');
      else { el.setAttribute('data-is-streaming', 'false'); body = document.createElement('div'); body.className = 'font-claude-response'; el.appendChild(body); }
    } else if (FLAVOUR === 'gemini') {
      el = document.createElement(role === 'user' ? 'user-query' : 'model-response'); body = el;
    } else if (FLAVOUR === 'deepseek') {
      el.className = role === 'user' ? 'ds-message--user' : 'ds-markdown';
    }
    body.textContent = text || '';
    chat.appendChild(el);
    el.body = body;
    return el;
  }
  async function stream(el, n, ms, from) {
    const w = W((from || 0) + n).slice(from || 0);
    for (const x of w) { el.body.textContent += (el.body.textContent ? ' ' : '') + x; await sleep(ms || 40); }
  }
  function oldChat(pairs) { for (let i = 0; i < pairs; i++) { add('user', 'q'.repeat(400)); add('assistant', 'a'.repeat(1200)); } }
  async function onLoad() { ${load || ''} }
  async function onSend() { setTimeout(() => { document.getElementById('prompt').value = ''; }, 50); ${send || ''} }
  async function onOther() { ${other || ''} }
  document.getElementById('prompt').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSend(); } });
  document.getElementById('send').addEventListener('click', onSend);
  document.getElementById('copy').addEventListener('click', () => { if (window.onCopy) window.onCopy(); });
  document.getElementById('search').addEventListener('keydown', e => { if (e.key === 'Enter') { window.history.pushState({}, '', '/c/found'); onOther(); } });
  document.getElementById('other').addEventListener('click', e => { e.preventDefault(); window.history.pushState({}, '', '/c/other'); onOther(); });
  onLoad();
  </script></body></html>`;
}

const pressEnter = async pg => { await pg.click('#prompt'); await pg.keyboard.type('hello there'); await pg.keyboard.press('Enter'); };

// Each scenario: a page, what the person does, how long to wait, and what must be recorded.
// rec = the totals stored for this scenario's model (undefined when nothing was recorded).
const SCENARIOS = [
  {
    name: 'old chat that loads slowly is not counted',
    url: 'https://chatgpt.com/c/slow-history', model: 'scn-slow-history',
    load: 'await sleep(4500); oldChat(3);',
    wait: 9000,
    check: rec => assert.equal(rec, undefined, 'nothing recorded')
  },
  {
    name: 'old chat with a single reply that loads slowly is not counted',
    url: 'https://chatgpt.com/c/slow-single', model: 'scn-slow-single',
    load: 'await sleep(4500); oldChat(1);',
    wait: 9000,
    check: rec => assert.equal(rec, undefined, 'nothing recorded')
  },
  {
    name: 'old chat drawn in two steps is not counted',
    url: 'https://chatgpt.com/c/progressive', model: 'scn-progressive',
    load: `await sleep(3500); const els = []; for (let i = 0; i < 3; i++) { add('user', 'q'.repeat(300)); els.push(add('assistant', '')); }
           await sleep(700); els.forEach(e => { e.textContent = 'a'.repeat(900); }); await sleep(500); els.forEach(e => { e.textContent += 'b'.repeat(600); });`,
    wait: 9500,
    check: rec => assert.equal(rec, undefined, 'nothing recorded')
  },
  {
    name: 'streamed reply after pressing Enter is counted once',
    url: 'https://chatgpt.com/c/plain', model: 'scn-plain',
    load: 'oldChat(2);',
    send: "add('user', 'hello there'); const el = add('assistant', ''); await stream(el, 60);",
    act: pressEnter, wait: 8000,
    check: rec => {
      assert.equal(rec.turns, 1);
      assert.equal(rec.outputTokens, tok(60));
      assert.ok(rec.inputTokens >= 800 && rec.inputTokens < 900, 'history plus prompt read once: ' + rec.inputTokens);
    }
  },
  {
    name: 'streamed reply after clicking Send is counted once',
    url: 'https://chatgpt.com/c/click', model: 'scn-click',
    send: "add('user', 'hello there'); const el = add('assistant', ''); await stream(el, 60);",
    act: async pg => { await pg.click('#send'); }, wait: 8000,
    check: rec => { assert.equal(rec.turns, 1); assert.equal(rec.outputTokens, tok(60)); }
  },
  {
    name: 'reply that appears all at once after typing and clicking Send is counted',
    url: 'https://chat.deepseek.com/a/chat/s/click-whole', flavour: 'deepseek', model: 'deepseek-chat', site: 'deepseek', thread: 'click-whole',
    send: "add('user', 'hello there'); await sleep(3000); add('assistant', W(45).join(' '));",
    act: async pg => { await pg.click('#prompt'); await pg.keyboard.type('hello there'); await pg.click('#send'); }, wait: 9000,
    check: (rec, day, st) => { assert.ok(st.threads['deepseek:/a/chat/s/click-whole'], 'this chat was recorded'); }
  },
  {
    name: 'reply that pauses to think is one reply, context read once',
    url: 'https://chatgpt.com/c/paused', model: 'scn-paused',
    load: 'oldChat(2);',
    send: "add('user', 'hello there'); const el = add('assistant', ''); await stream(el, 30); await sleep(4500); await stream(el, 30, 40, 30);",
    act: pressEnter, wait: 12500,
    check: rec => {
      assert.equal(rec.turns, 1, 'one reply, not two');
      near(rec.outputTokens, tok(60), 'all of the text, once');
      assert.ok(rec.inputTokens < 900, 'conversation charged once: ' + rec.inputTokens);
    }
  },
  {
    name: 'reply redrawn in a new element when it finishes is counted once',
    url: 'https://chatgpt.com/c/remount', model: 'scn-remount',
    send: `add('user', 'hello there'); const el = add('assistant', ''); await stream(el, 60);
           const text = el.textContent; el.remove(); await sleep(50); add('assistant', text);`,
    act: pressEnter, wait: 8500,
    check: rec => { assert.equal(rec.turns, 1); assert.equal(rec.outputTokens, tok(60)); }
  },
  {
    name: 'reply redrawn after it was already counted is not counted again',
    url: 'https://chatgpt.com/c/remount-late', model: 'scn-remount-late',
    send: `add('user', 'hello there'); const el = add('assistant', ''); await stream(el, 60);
           await sleep(4000); const text = el.textContent; el.remove(); await sleep(50); add('assistant', text);`,
    act: pressEnter, wait: 12500,
    check: rec => { assert.equal(rec.turns, 1); assert.equal(rec.outputTokens, tok(60)); }
  },
  {
    name: 'reply that appears all at once after sending is counted',
    url: 'https://chat.deepseek.com/a/chat/s/whole', flavour: 'deepseek', model: 'deepseek-chat', site: 'deepseek',
    send: "add('user', 'hello there'); await sleep(3000); add('assistant', W(60).join(' '));",
    act: pressEnter, wait: 9000,
    // Shares its model with the next DeepSeek scenario, so check this chat's own record.
    check: (rec, day, st) => { assert.ok(st.threads['deepseek:/a/chat/s/whole'], 'this chat was recorded'); assert.equal(rec.turns, 2, 'one reply in each DeepSeek chat'); assert.equal(rec.outputTokens, tok(60) + tok(45)); }
  },
  {
    name: 'new chat whose address changes right after sending is counted',
    url: 'https://chatgpt.com/', model: 'scn-newchat',
    send: "add('user', 'hello there'); await sleep(300); window.history.pushState({}, '', '/c/brand-new'); await sleep(1500); const el = add('assistant', ''); await stream(el, 60);",
    act: pressEnter, wait: 9500,
    check: rec => { assert.equal(rec.turns, 1); assert.equal(rec.outputTokens, tok(60)); }
  },
  {
    name: 'switching to another chat after a reply adds nothing',
    url: 'https://chatgpt.com/c/switch', model: 'scn-switch',
    send: "add('user', 'hello there'); const el = add('assistant', ''); await stream(el, 40);",
    other: "chat.textContent = ''; await sleep(3500); oldChat(3);",
    act: async pg => { await pressEnter(pg); await pg.waitForTimeout(6500); await pg.click('#other'); },
    wait: 8500,
    check: rec => { assert.equal(rec.turns, 1, 'only the live reply'); assert.equal(rec.outputTokens, tok(40)); }
  },
  {
    name: 'two replies in a row are two replies',
    url: 'https://chatgpt.com/c/two', model: 'scn-two',
    send: "add('user', 'hello there'); const el = add('assistant', ''); await stream(el, 40);",
    act: async pg => { await pressEnter(pg); await pg.waitForTimeout(6000); await pressEnter(pg); },
    wait: 7500,
    check: rec => { assert.equal(rec.turns, 2); assert.equal(rec.outputTokens, tok(40) * 2); }
  },
  {
    name: 'regenerating in place counts the new reply',
    url: 'https://chatgpt.com/c/regen', model: 'scn-regen',
    send: `let el = chat.querySelector('[data-message-author-role=assistant]');
           if (!el) { add('user', 'hello there'); el = add('assistant', ''); } else { el.textContent = ''; }
           await stream(el, 40);`,
    act: async pg => { await pressEnter(pg); await pg.waitForTimeout(6000); await pg.click('#send'); },
    wait: 7500,
    check: rec => { assert.equal(rec.turns, 2); assert.equal(rec.outputTokens, tok(40) * 2); }
  },
  {
    name: 'web thumbnails are not counted as generated images',
    url: 'https://chatgpt.com/c/images', model: 'scn-images',
    send: `add('user', 'hello there'); const el = add('assistant', ''); await stream(el, 30);
           for (let i = 0; i < 3; i++) { const a = document.createElement('a'); a.href = 'https://example.org/page' + i;
             const im = document.createElement('img'); im.width = 400; im.height = 300; im.src = 'https://images.example.org/thumb' + i + '.png'; a.appendChild(im); el.appendChild(a); }
           const gen = document.createElement('img'); gen.width = 512; gen.height = 512; gen.alt = 'Generated image'; gen.src = 'https://chatgpt.com/backend-api/estuary/content?id=file_1'; el.appendChild(gen);`,
    act: pressEnter, wait: 8000,
    check: rec => { assert.equal(rec.turns, 1); assert.equal(rec.images, 1, 'one generated image, three thumbnails ignored'); }
  },
  {
    name: 'a copy button changing its label inside a counted reply adds nothing',
    url: 'https://chatgpt.com/c/copy-label', model: 'scn-copy-label',
    send: `add('user', 'hello there'); const el = add('assistant', ''); await stream(el, 60);
           const b = document.createElement('span'); b.textContent = 'Copy code'; el.appendChild(b);
           window.onCopy = async () => { b.textContent = 'Copied to clipboard!'; await sleep(4000); b.textContent = 'Copy code'; };`,
    act: async pg => { await pressEnter(pg); await pg.waitForTimeout(7000); await pg.click('#copy'); },
    wait: 9000,
    check: rec => { assert.equal(rec.turns, 1); near(rec.outputTokens, tok(60) + 2); assert.ok(rec.inputTokens < 20, 'context read once: ' + rec.inputTokens); }
  },
  {
    name: 'folding a counted reply away and opening it again adds nothing',
    url: 'https://chatgpt.com/c/fold', model: 'scn-fold',
    send: `add('user', 'hello there'); const el = add('assistant', ''); await stream(el, 80);
           window.onCopy = async () => { const full = el.textContent; el.textContent = full.slice(0, 60); await sleep(4000); el.textContent = full; };`,
    act: async pg => { await pressEnter(pg); await pg.waitForTimeout(8000); await pg.click('#copy'); },
    wait: 9500,
    check: rec => { assert.equal(rec.turns, 1); assert.equal(rec.outputTokens, tok(80)); }
  },
  {
    name: 'a picture that arrives after the text is one reply with one image',
    url: 'https://chatgpt.com/c/late-image', model: 'scn-late-image',
    send: `add('user', 'hello there'); const el = add('assistant', ''); await stream(el, 12); await sleep(5000);
           const gen = document.createElement('img'); gen.width = 1024; gen.height = 1024; gen.src = 'https://files.oaiusercontent.com/file-abc.png'; el.appendChild(gen);`,
    act: pressEnter, wait: 12000,
    check: rec => { assert.equal(rec.turns, 1); assert.equal(rec.images, 1); assert.equal(rec.outputTokens, tok(12)); }
  },
  {
    name: 'a very short reply is counted',
    url: 'https://chatgpt.com/c/short', model: 'scn-short',
    send: "add('user', 'hello there'); await sleep(800); const el = add('assistant', ''); await sleep(600); el.textContent = 'Yes.';",
    act: pressEnter, wait: 7000,
    check: rec => { assert.ok(rec, 'recorded'); assert.equal(rec.turns, 1); assert.equal(rec.outputTokens, 1); }
  },
  {
    name: 'older messages loaded by scrolling up add nothing',
    url: 'https://chatgpt.com/c/scroll-up', model: 'scn-scroll-up',
    load: 'oldChat(1);',
    send: `add('user', 'hello there'); const el = add('assistant', ''); await stream(el, 40); await sleep(4000);
           for (let i = 0; i < 2; i++) { const u = document.createElement('div'); u.setAttribute('data-message-author-role', 'user'); u.textContent = 'q'.repeat(300);
             const a = document.createElement('div'); a.setAttribute('data-message-author-role', 'assistant'); a.setAttribute('data-message-model-slug', MODEL); a.textContent = 'older' + i + 'x'.repeat(900);
             chat.prepend(a); chat.prepend(u); await sleep(600); }`,
    act: pressEnter, wait: 12500,
    check: rec => { assert.equal(rec.turns, 1); assert.equal(rec.outputTokens, tok(40)); }
  },
  {
    name: 'the whole chat redrawn while a reply is being written counts it once',
    url: 'https://chatgpt.com/c/redraw', model: 'scn-redraw',
    load: 'oldChat(2);',
    send: `add('user', 'hello there'); let el = add('assistant', ''); await stream(el, 30);
           const copy = Array.from(chat.children).map(c => [c.getAttribute('data-message-author-role'), c.textContent]);
           chat.textContent = ''; copy.forEach(c => { el = add(c[0], c[1]); });
           await stream(el, 30, 40, 30);`,
    act: pressEnter, wait: 9500,
    check: rec => { assert.equal(rec.turns, 1, 'history not counted'); near(rec.outputTokens, tok(60)); assert.ok(rec.inputTokens < 900, 'context once: ' + rec.inputTokens); }
  },
  {
    name: 'Enter in the sidebar search, then an old chat opening, adds nothing',
    url: 'https://chatgpt.com/c/search', model: 'scn-search',
    other: "chat.textContent = ''; await sleep(1200); oldChat(1);",
    act: async pg => { await pg.click('#search'); await pg.keyboard.type('old chat'); await pg.keyboard.press('Enter'); },
    wait: 7000,
    check: rec => assert.equal(rec, undefined, 'nothing recorded')
  },
  {
    name: 'clicking Copy, then opening an old chat with one reply, adds nothing',
    url: 'https://chatgpt.com/c/copy-then-switch', model: 'scn-copy-switch',
    load: 'oldChat(1);',
    other: "chat.textContent = ''; await sleep(2500); add('user', 'another question'); add('assistant', 'b'.repeat(1500));",
    act: async pg => { await pg.click('#copy'); await pg.waitForTimeout(500); await pg.click('#other'); },
    wait: 8000,
    check: rec => assert.equal(rec, undefined, 'nothing recorded')
  },
  {
    name: 'Claude: model read from the model picker',
    url: 'https://claude.ai/chat/picker', flavour: 'claude', site: 'claude', model: 'claude-opus-4.5',
    picker: '<button data-testid="model-selector-dropdown"><div>Opus 4.5</div></button>',
    send: "add('user', 'hello there'); const el = add('assistant', ''); el.setAttribute('data-is-streaming', 'true'); await stream(el, 60); el.setAttribute('data-is-streaming', 'false');",
    act: pressEnter, wait: 8000,
    check: rec => { assert.ok(rec, 'recorded under the Opus model'); assert.equal(rec.turns, 1); assert.equal(rec.outputTokens, tok(60)); }
  },
  {
    name: 'Claude: a long silent pause while still streaming is one reply',
    url: 'https://claude.ai/chat/busy', flavour: 'claude', site: 'claude', model: 'claude-sonnet',
    send: `add('user', 'hello there'); const el = add('assistant', ''); el.setAttribute('data-is-streaming', 'true');
           await stream(el, 30); await sleep(6000); await stream(el, 30, 40, 30); el.setAttribute('data-is-streaming', 'false');`,
    act: pressEnter, wait: 14000,
    check: rec => { assert.equal(rec.turns, 1); assert.equal(rec.outputTokens, tok(60)); }
  },
  {
    name: 'Gemini: thinking mode read from the mode picker',
    url: 'https://gemini.google.com/app/abc', flavour: 'gemini', site: 'gemini', model: 'gemini-flash-thinking',
    picker: '<bard-mode-switcher><button data-test-id="bard-mode-menu-button"><span>Thinking</span></button></bard-mode-switcher>',
    send: "add('user', 'hello there'); const el = add('assistant', ''); await stream(el, 50);",
    act: pressEnter, wait: 8000,
    check: rec => { assert.ok(rec, 'recorded as a thinking model'); assert.equal(rec.turns, 1); }
  }
];

(async () => {
  const only = process.argv[2];
  const list = SCENARIOS.filter(s => !only || s.name.toLowerCase().includes(only.toLowerCase()));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-detect-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`]
  });
  const failures = [];
  try {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent('serviceworker');
    const routes = {};
    list.forEach(s => { routes[s.url] = page(s); });
    await context.route(/^https:\/\//, route => {
      const u = new URL(route.request().url());
      const body = routes[u.origin + u.pathname] || (route.request().resourceType() === 'document' ? routes[Object.keys(routes).find(k => new URL(k).origin === u.origin)] : null);
      if (route.request().resourceType() === 'image') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"/>' });
      return body ? route.fulfill({ contentType: 'text/html', body }) : route.fulfill({ status: 404, body: '' });
    });
    const state = () => worker.evaluate(() => chrome.storage.local.get('state').then(d => d.state));

    // The badge is there as soon as a supported site opens, before any reply.
    if (!only) {
      const pg = await context.newPage();
      await pg.goto(list[0].url);
      try {
        await pg.waitForSelector('ai-footprint-badge', { timeout: 4000 });
        console.log('ok   badge shows as soon as the site opens');
      } catch (e) { failures.push('badge shows as soon as the site opens'); console.log('FAIL badge shows as soon as the site opens'); }
      await pg.close();
    }

    // Scenarios are independent (each has its own model name), so run them side by side.
    await Promise.all(list.map(async (s, i) => {
      await new Promise(r => setTimeout(r, i * 150));
      const pg = await context.newPage();
      await pg.goto(s.url);
      await pg.waitForTimeout(3000);       // let the page settle like a person would
      if (s.act) await s.act(pg);
      await pg.waitForTimeout(s.wait);
      const st = await state();
      const day = st && st.days && Object.values(st.days)[0];
      const rec = day && day[s.site || 'chatgpt'] && day[s.site || 'chatgpt'][s.model];
      try { s.check(rec, day, st); console.log('ok   ' + s.name); }
      catch (e) { failures.push(s.name); console.log('FAIL ' + s.name + '\n       ' + String(e.message).split('\n')[0] + '\n       recorded: ' + JSON.stringify(rec && { turns: rec.turns, in: rec.inputTokens, out: rec.outputTokens, images: rec.images }) + (rec ? '' : ' site: ' + JSON.stringify(day && day[s.site || 'chatgpt'] && Object.keys(day[s.site || 'chatgpt'])))); }
      await pg.close();
    }));
  } finally {
    await context.close();
  }
  if (failures.length) { console.error('\n' + failures.length + ' of ' + (list.length + (only ? 0 : 1)) + ' failed'); process.exit(1); }
  console.log('\ndetection e2e ok (' + list.length + ' scenarios)');
})().catch(err => { console.error(err); process.exit(1); });
