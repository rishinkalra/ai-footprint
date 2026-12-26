<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../brand/logo-dark.png" />
  <img src="../brand/logo-light.png" alt="AI Footprint" width="240" />
</picture>

# Browser extension

An AI energy and water usage tracker for your browser. See the estimated **energy, carbon, water and cost** behind every reply on ChatGPT, Claude, Gemini and more, and pick up lighter habits along the way.

It is built for anyone, anywhere. It is private by design: no account, no server, and nothing leaves the browser unless you turn on sync.

| | |
|---|---|
| Works on | ChatGPT, Claude, Gemini, Perplexity, Microsoft Copilot, DeepSeek, Le Chat, Grok |
| Browsers | Chrome, Edge, Brave, Arc, Opera, Vivaldi (Manifest V3), and Firefox 140+ on desktop and Firefox 142+ on Android, from the same code |
| Shows | A small badge on the page (this reply · today · goal), a popup with totals by app, and settings |
| Nudges | Long-chat tip with the real saving, thinking-model tip for quick questions, image tip, daily energy goal |
| Money | Your plans (any currency) pro-rated per day, plus what the tokens would cost at API prices |
| Sync (opt-in) | Daily totals to your own or your team's [dashboard](../dashboard/) |

## How it measures

1. The content script watches replies **while they are being written**. History that loads already complete is never counted, so re-opening old chats adds nothing.
2. When a reply stops changing, it estimates tokens for the reply, the prompt and the conversation before it, which chat apps re-read on every turn. The estimate depends on the writing system, because Hindi, Arabic or Chinese use more tokens per character than English. Only counts are kept, never text.
3. A follow-up within 5 minutes reads the earlier conversation from the provider's prompt cache, at a tenth of the compute.
4. The background worker turns tokens into energy by model size. These are the same figures the dashboard uses, and a test keeps them in sync. Thinking models count their output 4× for hidden reasoning, and each generated image adds 2.9 Wh. Carbon follows the grid you choose (default: the US grid, where most AI runs), and water is calculated from energy.
5. Results are put in local perspective: a share of the electricity one person in your country uses, plus miles or kilometres and your locale's number format.

The full method and its sources are on the settings page and in [METHODOLOGY.md](../METHODOLOGY.md). A typical reply is about 0.3 Wh, in line with the median figures Google (0.24 Wh) and OpenAI (0.33 Wh) have published. The likely range is 0.4× to 3×, because no provider publishes figures per model.

## Making people more responsible, without nagging

- **Feedback right where you use AI:** the badge shows this reply and today's total next to the chat.
- **Tips at the moment they help, once each per chat:**
  - Long chat: *"each reply re-reads about 40k tokens; a new chat with a summary would use about 7× less energy per reply"* (the saving is calculated, not a stock phrase).
  - Short question on a thinking model.
  - Generated images.
- **A daily goal**, with one gentle reminder when you pass it.
- **Personal insights** in the popup, e.g. *"62% of your AI energy went on replies in very long chats."*
- **Everyday comparisons:** phone charges, web searches, metres driven, glasses of water.

## Develop

```bash
cd extension
npm test              # unit tests (core, storage, manifest); run `npm install` in ../dashboard first
npm install && npx playwright install chromium
npm run test:e2e      # real Chromium: loads the extension, streams fake ChatGPT/Claude replies
npm run build         # dist/ai-footprint-extension-<version>.zip for the stores
npm run render        # store/screens and store/listing: every screen with demo data
node store/render.js popup --locale=en-IN   # one screen as a browser in another country
```

**Chrome, Edge, Brave, Arc, Opera:** open `chrome://extensions` (Edge: `edge://extensions`), turn on Developer mode, click **Load unpacked**, and pick this folder.

**Firefox:** run `npm run build`, or download the `ai-footprint-firefox` zip from the latest CI run and unzip it. Then open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…**, and pick `manifest.json` inside `dist/firefox` (or the unzipped folder). Firefox removes temporary add-ons when it restarts. For a lasting install before the public listing, sign it as an unlisted add-on on addons.mozilla.org, which is free. If Firefox shows "Allow on AI sites" in the welcome page or popup, click it; Firefox can ask for site access separately.

**Safari (Mac):** you need macOS 13 or later with Safari 17+, Xcode (free from the Mac App Store; open it once) and Node.js 20+. Run `bash tools/install-safari.sh` from this folder. It builds the Safari version, wraps it in the small Mac app in `safari/` (an Xcode project), installs it to `~/Applications` and opens it. Then, in Safari Settings:
1. **Advanced:** tick "Show features for web developers".
2. **Developer:** tick "Allow unsigned extensions". Safari turns this off again each time it quits.
3. **Extensions:** tick "AI Footprint".

No Apple developer account is needed for your own Mac. The Mac App Store version is built from the same project with `bash tools/safari-app.sh upload` (it needs the AI Footprint team's App Store Connect key); `tools/safari-app.sh` also has `dev` and `archive` modes. Its bundle ID is `com.rishinkalra.aifootprint`, and its version always follows `manifest.json`. `node tools/safari-icons.js` redraws the app icon from the brand mark.

`npm run build` writes `dist/chrome/`, `dist/firefox/` and `dist/safari/`, plus a zip for each. The Firefox version uses the same files with a different manifest: an event page instead of a service worker, an add-on ID, and a "collects no data" declaration (`tools/build.js`). `npm run lint:firefox` runs Mozilla's add-on validator.

Site markup changes over time. Each site's selectors live in `src/sites.js` with fallbacks, and the e2e test runs against fake pages that use the same markup.

## Publishing for global users

1. **Chrome Web Store** (also covers Edge, Brave and Opera): $5 developer account. Upload `dist/ai-footprint-chrome-<version>.zip` with `PRIVACY.md` as the privacy policy. The single purpose is "show the estimated environmental footprint of AI chat replies". Permissions: `storage` and `alarms`, plus the AI sites as content-script matches.
2. **Microsoft Edge Add-ons:** free, same zip.
3. **Firefox Add-ons** (desktop and Android): free. Upload `dist/ai-footprint-firefox-<version>.zip`. It passes Mozilla's linter with no errors or warnings. Because the extension uses no build step, reviewers can read the source as is.
4. **Translations:** store text lives in `_locales/`; numbers and currencies already follow the user's locale. Next: move UI strings into `_locales` and add hi, es, pt, fr, de, ja, zh, ar.

## Roadmap: the rest of "wherever and however"

| Where people use AI | Plan |
|---|---|
| Browser chat apps | ✅ this extension |
| Coding agents (Claude Code, Codex, OpenClaw) and API keys | ✅ the [dashboard](../dashboard/) reads their logs and the provider usage reports. Next: publish it to npm so `npx ai-footprint` works anywhere. |
| Teams and companies | ✅ extension sync → dashboard. Next: per-person views and team goals. |
| Phone apps (ChatGPT, Gemini, Claude) | Phone apps can't be observed from outside, so: import the data exports (already in the dashboard), and a small mobile companion for logging. |
| Apps built on AI APIs | An SDK wrapper / OpenTelemetry exporter that reports each call's tokens. |
| Better estimates | Per-provider grid and water figures, measured energy as providers publish it, and the AI Energy Score data for open models. |
