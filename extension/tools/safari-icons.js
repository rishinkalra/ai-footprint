#!/usr/bin/env node
// Renders the Mac app's icons from the brand mark (brand/icon.svg).
//   node tools/safari-icons.js
// Writes the AppIcon set (Mac icon grid: an 824 px tile on a 1024 px canvas, with a soft shadow)
// and Resources/Icon.png, the tile shown in the welcome window.
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'safari', 'AI Footprint');
const SET = path.join(APP, 'Assets.xcassets', 'AppIcon.appiconset');

const leaf = 'M53 10C53 38 39 54 14 54c-2.5 0-4.5-2-4.5-4.5C9.5 26 27 10 53 10Z';
const bolt = 'M37.5 16.5 21 38.5h10.5L27.5 51 45 28.5H34.5l6-12Z';
const tile = size => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#358a5a"/><stop offset="1" stop-color="#276c45"/></linearGradient></defs>
  <rect width="64" height="64" rx="14.4" fill="url(#g)"/>
  <path d="${leaf}" fill="#f3f5f0"/><path d="${bolt}" fill="#2d7a4f"/></svg>`;

const macIcon = `<html><body style="margin:0;width:1024px;height:1024px;background:transparent">
  <div style="position:absolute;left:100px;top:92px;width:824px;height:824px;border-radius:185px;
              filter:drop-shadow(0 10px 14px rgba(0,0,0,.28))">${tile(824)}</div></body></html>`;
const welcomeIcon = `<html><body style="margin:0;width:176px;height:176px;background:transparent">${tile(176)}</body></html>`;

async function shot(page, html, size, file) {
  const f = path.join(os.tmpdir(), 'ai-footprint-icon.html');
  fs.writeFileSync(f, html);
  await page.setViewportSize({ width: size, height: size });
  await page.goto('file://' + f);
  await page.screenshot({ path: file, omitBackground: true });
}

(async () => {
  // Prefer Playwright's own Chromium; fall back to the installed Google Chrome.
  const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
  const page = await browser.newPage();
  const master = path.join(SET, 'mac-icon-512@2x.png');
  await shot(page, macIcon, 1024, master);
  await shot(page, welcomeIcon, 176, path.join(APP, 'Resources', 'Icon.png'));
  await browser.close();
  for (const s of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const px = s * scale;
      const out = path.join(SET, `mac-icon-${s}@${scale}x.png`);
      if (out !== master) execFileSync('sips', ['-z', String(px), String(px), master, '--out', out], { stdio: 'ignore' });
    }
  }
  console.log('Icons written to ' + path.relative(ROOT, SET));
})();
