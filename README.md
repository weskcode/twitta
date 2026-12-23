# Twitta

A calm, distraction-free writing front end for `x.com/home` packaged as a zero-dependency Manifest V3 browser extension.

![Twitta preview](docs/preview.png)

Zen mode with a writing sprint running:

![Twitta in Zen mode with a sprint timer](docs/zen.jpg)

## Features

- **Distraction-free home composer**: Replaces the algorithmic home feed on `x.com/home` with a centered frosted-glass composer while leaving every other X route untouched.
- **10 built-in themes**: Switch between **Midnight**, **Warm Study**, **Matcha Dusk**, **Twilight**, **Sakura Night**, **Nordic Slate**, **Solarized Ink**, **Obsidian OLED**, **Daylight Paper**, and **Cloud White**.
- **Animated scenes and video/GIF backgrounds**: Includes three painted Studio Ghibli-inspired scenes (**Rainy Midnight**, **Sunlit Study**, **Rainy Veranda**) plus **Minimal Night**, eight simple patterns (**Meadow Gingham**, **Sea Waves**, **Soft Clouds**, **Leaf Sprigs**, **Little Stars**, **Awning Stripes**, **Notebook Grid**, and **Polka Dots**), subtle ambient particle effects (**Rain**, **Dust**, **Fireflies**, **Snow**, **Stars**, or **Off**), gentle camera drift, blur/dim sliders, and local uploads for **PNG, JPG, animated GIF/WebP, or looping MP4/WebM videos** (stored locally in IndexedDB). Automatically pauses when hidden and respects `prefers-reduced-motion`.
- **Ambient soundscapes**: Play **Rain**, **Fireplace**, or **Quiet room** while you write. The browser generates the sound, so there are no audio files. Sound is off by default and pauses when the tab is hidden.
- **Zen mode and writing sprints**: Hide everything except your words and the scene, then run an optional 15 or 25-minute timer. A soft chime plays if you are still on X's Home page when it ends.
- **Scenes that follow the day**: Turn on **Follow time of day** for **Sunlit Study** from 05:00, **Rainy Veranda** from 16:00, and **Rainy Midnight** from 20:00.
- **Quote cards**: Save your draft or one of your posts as a 1200 x 675 PNG over the current scene or pattern (**Minimal Night** gives a plain dark background). Text that does not fit is shortened, and Twitta tells you when that happens.
- **Works with your active X session ($0 API cost)**: Publishes directly through X's own composer with media attachments, inline polls, emoji picker, reply audience controls, and native GIF/schedule/location pickers.
- **Local drafts and My posts**: Autosaves scratch text, stores local drafts in `chrome.storage.local`, and passively captures your own posts when you publish or open **My profile**.
- **One-click mode switcher**: Switch between **Twitta mode** and **Standard X feed** from the **Twitta** dropdown or the toolbar popup.
- **Deep writing customization**: Pick a cute brand icon (**Bird**, **Cat**, **Quill**, **Sprout**, **Sparkle**, **Moon**, or any custom emoji), **Editorial / Book Serif / Sans / Mono** writing fonts, **Compact / Default / Large** text sizes, **Cozy / Standard / Wide** composer width, **Frosted / Deep / Minimal / Solid** glass styles, editable or time-of-day greetings, character count or 280-remaining counter, optional **My posts** sidebar toggle, and floating Grok/Messages toggle.

## Install

Works in any Chromium-based browser (Chrome, Arc, Brave, Edge, Ardia, Vivaldi).

1. Clone this repository or click **Code -> Download ZIP** and unzip it.
2. Open your browser's extensions page (`chrome://extensions`).
3. Turn on **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the downloaded folder.
5. Open `https://x.com/home`.

## Keyboard shortcuts

- `Cmd+Enter` / `Ctrl+Enter`: Publish post (toggleable in **Composer & layout**).
- `Cmd+.` / `Ctrl+.`: Turn Zen mode on or off.
- `Escape`: Close open popovers or modals, then leave Zen mode.
- X's global page hotkeys (`j`, `k`, `l`, `n`, `/`) are isolated while typing inside Twitta.

## Privacy and security

- **Permissions**: Requests only `storage`. No `host_permissions`, no remote scripts, no analytics, no telemetry.
- **100% local**: Drafts, preferences, synced post summaries, and custom wallpapers stay in your browser's local extension storage.
- **No API keys or OAuth**: Never asks for credentials, tokens, or X API keys.
- **Safe defaults**: Never covers the logged-out X login page, fails closed when filtering captured posts by your handle, validates external links to `https://x.com` or `https://twitter.com`, and never clears your draft unless X confirms publishing.

## Development and testing

No build step or package install is required.

```bash
# Syntax check
for f in src/*.js popup/*.js; do node --check "$f"; done

# Unit tests
node tests/test.mjs

# Stress tests (scale, Unicode/XSS, failure paths, animations)
node tests/stress.mjs
```

To preview the UI without logging into X, serve the folder locally (for example, `python3 -m http.server 8000`) and open `http://localhost:8000/preview.html`.

## License

MIT — see [LICENSE](LICENSE).
