# NewS — Global AI Edition

A warm editorial, floating-island news web app featuring live top-bar navigation, a breaking headline scroller, and **7 stacked section islands** in order:

1. **World News** — Global dispatches across Europe, Asia-Pacific, Middle East, Americas & Africa
2. **Politics** — Diplomacy, bilateral relations, national governance & key dates watch
3. **Games & Sports** — Cricket scores, sports updates & PC/console/mobile gaming headlines
4. **India Today** — National affairs, digital infrastructure, defense & city wires
5. **Sensex & Trends** — Market indices with inline sparklines, sector heat bars, FII/DII flows & macro news
6. **Gold, Silver & Currency** — India 24K/22K/18K gold & 999 silver rates, global spot, interactive bullion calculator & live currency converter (USD, EUR, GBP, JPY, AED, SGD ↔ INR)
7. **Movies & Entertainment** — Box office milestones across Hollywood, Bollywood, South cinema & OTT releases

## Features

- **Floating Section Islands** on warm newsprint linen with optional Dark Mode
- **Horizontal Section Scroller** with active scroll-spy tracking
- **Breaking Headlines Marquee Scroller** (pauses on hover, clickable to open full reader)
- **One-Click Live Refresh** — pulls fresh headlines from public RSS feeds (Google News & BBC) plus live currency rates from `open.er-api.com`
- **AI Briefings** — per-island 3-bullet synthesized takeaways powered by optional Google Gemini API (`GEMINI_API_KEY` on server or entered directly in the UI's AI Settings panel), with clean extractive fallback when no key is set
- **Instant Search, Bookmarks & Reader Drawer** with copy-link support

## Android APK (v2.0.0)

Download the signed, installable APK directly from this repository (or the **Releases** tab):

- **`android/releases/NewS-Global-AI-v2.0.apk`** (`com.news.globalai` `v2.0.0`, `versionCode 3`, Android 7.0+ / API 24+)

Key v2.0.0 highlights:
- **Proper Android 15 safe-area insets** (`WindowInsets` for status bar, camera punch-hole & bottom gesture bar)
- **Complete in-app article reader** — taps load full multi-paragraph stories directly inside the app with `A-`/`A+` font size, bookmarking, and `Next Story →` (no external browser redirects)
- **392+ direct publisher stories** (BBC, Al Jazeera, The Hindu, Livemint, Economic Times, IGN, GameSpot) with non-repeating **Fresh Batch** rotation on every Refresh
- **Smooth mobile navigation** — fixed horizontal nav-pill scroll sync so vertical scrolling never stalls

To rebuild the APK from source (requires Android SDK Build-Tools 35, Platform 35, and JDK 11+):

```bash
./android/build-apk.sh
```

## Run Web App Locally

Requires **Node.js 20+** (zero external npm dependencies needed).

```bash
npm start
```

### Optional: Enable Live Gemini AI Briefings

Copy `.env.example` to `.env` (or pass the variable directly):

```bash
GEMINI_API_KEY=your_key_here npm start
```

You can also click **AI** in the top navigation bar to supply a key strictly in your browser's local storage.
