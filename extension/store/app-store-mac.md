# Mac App Store listing

The Mac app in `extension/safari/` carries the Safari extension. This file holds everything App Store Connect asks for, so it can be filled in, or checked, from one place. `asc_mac.py` enters it through the App Store Connect API.

## The app

| Field | Value |
|---|---|
| App Store Connect app | 6852296011, created 26 Dec 2026 (macOS; iPhone and iPad can be added to the same record later) |
| Bundle ID | `com.rishinkalra.aifootprint` (extension: `com.rishinkalra.aifootprint.Extension`). Confirmed by Rishin on 26 Dec 2026; never change it after the first upload |
| Team | GAQ4N46VPX |
| SKU | `ai-footprint-mac` |
| Version | Follows `manifest.json` (0.3.0 now). Build number: `CURRENT_PROJECT_VERSION` in the Xcode project |
| Minimum macOS | 13.0 (Safari 17 or later) |
| Price | Free, all territories |
| Primary category | Productivity |
| Secondary category | Utilities |
| Age rating | 4+ (no objectionable content; the app has no web browser of its own) |
| Copyright | 2026 Rishin Kalra |
| Encryption | None (`ITSAppUsesNonExemptEncryption` = NO) |

## Text

**Name** (30 max, 28 used): `AI Footprint: Energy & Water`. Plain "AI Footprint" was already taken on the App Store.

**Subtitle** (30 max, 27 used): `Carbon tracker for AI chats`

**Promotional text** (170 max, 124 used):

> Every AI reply uses a little energy and water. AI Footprint shows how much, right under the reply, in terms you can picture.

**Keywords** (100 max, 99 used; no words from the name or subtitle, and no other companies' names, per guideline 2.3.7):

```
co2,climate,electricity,sustainability,emissions,eco,green,chatbot,llm,power,environment,watt,usage
```

**Description:**

> You ask an AI to tidy up an email. Somewhere, a server warms up and a little water cools it. None of that shows on your screen.
>
> AI Footprint adds a small badge under each AI reply in Safari. It shows the energy, carbon and water behind that reply in everyday terms, like "an LED bulb on for two minutes", not just watt-hours.
>
> WHAT YOU SEE
> • A badge under each reply, with its energy and your progress toward a daily goal
> • Totals for today, the week or the month, with carbon worked out for where you live
> • One friendly tip when a long chat, a thinking model or an image uses much more than usual
>
> WORKS WITH
> ChatGPT, Claude, Gemini, Perplexity, Copilot, DeepSeek, Le Chat and Grok, in Safari on your Mac.
>
> HONEST NUMBERS
> A typical reply uses about 0.3 Wh, close to what OpenAI and Google have published for their own services. No company publishes figures for each model, so every estimate shows a likely range, and the method and sources are public for anyone to check.
>
> PRIVATE BY DESIGN
> AI Footprint counts how long messages are, never what they say. Your totals stay on this Mac. No account, no ads, no analytics.
>
> Open source, made by Rishin Kalra to see the cost of everyday AI use and to use it more consciously.

**What's New** (not shown for a first version): none.

## Links

| Field | URL |
|---|---|
| Support URL | https://github.com/rishinkalra/ai-footprint/issues |
| Marketing URL | https://ai-footprint.rishinkalra.com/ |
| Privacy policy URL | https://github.com/rishinkalra/ai-footprint/blob/main/extension/PRIVACY.md |

## App Privacy

**Data Not Collected.** The extension stores its counts in Safari's local extension storage on the Mac. The developer receives nothing: there is no server, account, analytics or advertising. The one optional network feature, "Sync to a dashboard", sends daily totals only to a dashboard address the user types in themselves (normally their own computer), so it is not collection by the developer.

## Screenshots

Mac App Store screenshots must be 16:10. These five are 1280×800, an accepted size, and show no browser window, so they suit Safari as well as Chrome:

1. `listing/screenshot-1-badge.png`: the badge under a reply
2. `listing/screenshot-2-popup.png`: totals in plain language
3. `listing/screenshot-3-tips.png`: tips at the moment they help
4. `listing/screenshot-4-private.png`: private by design
5. `listing/screenshot-5-share.png`: the share card

`npm run render` redraws them.

## App Review notes

> AI Footprint is a Safari Web Extension. The app's only window explains what it does and opens Safari Settings so it can be turned on.
>
> To try it:
> 1. Open the app and click "Quit and Open Safari Settings".
> 2. In Safari Settings › Extensions, tick AI Footprint.
> 3. Open https://chatgpt.com in Safari (no sign-in is needed for a short chat), click the AI Footprint icon in the toolbar and allow it on the site.
> 4. Send any message. When the reply finishes, a small badge appears under it with an estimate of its energy, carbon and water. Click the toolbar icon to see totals.
>
> The extension only runs on these AI chat sites: chatgpt.com, chat.openai.com, claude.ai, gemini.google.com, perplexity.ai, copilot.microsoft.com, chat.deepseek.com, chat.mistral.ai and grok.com. It measures the length of messages, never their text, and keeps everything on the Mac. It asks for access to other websites only if the user turns on the optional "Sync to a dashboard" setting and types in the address of their own dashboard.
>
> No account, sign-in or purchase is needed. The source code is public: https://github.com/rishinkalra/ai-footprint

## Steps (each needs Rishin's go-ahead)

1. ~~Create the app record~~ (done 26 Dec 2026).
2. `bash tools/safari-app.sh upload` from `extension/`, then wait for processing.
3. `python3.14 store/asc_mac.py --build N` enters the text, categories, age rating, price, review notes and screenshots, and attaches the build. App Privacy ("Data Not Collected") is set on the web.
4. Submit for review.
