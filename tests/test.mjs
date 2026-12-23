import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');

function runScriptInSandbox(relPath, sandbox) {
  const code = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  vm.runInNewContext(code, sandbox, { filename: relPath });
}

// 1. Validate manifest.json, MV3 constraints, and referenced files
{
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.minimum_chrome_version, '111');
  assert.ok(manifest.permissions.includes('storage'));
  assert.equal(manifest.host_permissions, undefined, 'host_permissions should not be declared');

  const requiredFiles = [
    manifest.action.default_popup,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    ...manifest.content_scripts.flatMap((cs) => [...(cs.js || []), ...(cs.css || [])])
  ];

  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing file referenced in manifest: ${rel}`);
  }

  for (const wp of ['rainy-midnight.jpg', 'sunlit-study.jpg', 'rainy-veranda.jpg']) {
    const stat = fs.statSync(path.join(ROOT, 'assets/wallpapers', wp));
    assert.ok(stat.size > 50_000, `Wallpaper too small: ${wp}`);
  }
}

// 2. Test storage.js: fail-closed handle filter, longer-text preservation, URL sanitization, and custom wallpaper key
{
  const store = new Map();
  const windowObj = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v))
    },
    addEventListener: () => {},
    removeEventListener: () => {}
  };

  runScriptInSandbox('src/storage.js', { window: windowObj, URL, console });
  const storage = windowObj.XWriterStorage;
  assert.ok(storage);

  // Fail closed when ownHandle is missing
  const rejectedWithoutHandle = storage.mergePosts(
    [],
    [{ id: '101', text: 'stranger tweet', createdAt: '2026-12-20T12:00:00Z', screenName: 'other' }],
    null
  );
  assert.equal(rejectedWithoutHandle.length, 0, 'Must not capture tweets when ownHandle is unknown');

  // Filter out other users and preserve longer NoteTweet text over truncated DOM text
  const merged = storage.mergePosts(
    [
      {
        id: '100',
        text: 'This is the full long-form note tweet text that must not be truncated',
        createdAt: '2026-12-10T10:00:00Z',
        screenName: 'alex'
      }
    ],
    [
      { id: '102', text: 'newest post', createdAt: '2026-12-20T12:00:00Z', screenName: 'alex' },
      { id: '101', text: 'someone else', createdAt: '2026-12-21T12:00:00Z', screenName: 'other' },
      { id: '100', text: 'Truncated...', createdAt: '2026-12-10T10:00:00Z', screenName: 'alex' }
    ],
    'alex'
  );

  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, '102');
  assert.equal(
    merged[1].text,
    'This is the full long-form note tweet text that must not be truncated',
    'Longer existing text must not be overwritten by truncated scrape'
  );

  // URL sanitization rejects non-X domains
  assert.equal(storage.sanitizeXPostUrl('https://evil.example/phish', null, null), null);
  assert.equal(
    storage.sanitizeXPostUrl('https://evil.example/phish', 'alex', '12345'),
    'https://x.com/alex/status/12345'
  );

  // Custom wallpaper stored in separate key and validated
  await assert.rejects(() => storage.saveCustomWallpaper('javascript:alert(1)'));
  await storage.saveCustomWallpaper('data:image/jpeg;base64,/9j/4AAQ');
  assert.equal(await storage.loadCustomWallpaper(), 'data:image/jpeg;base64,/9j/4AAQ');

  // updateState atomic patch
  await storage.saveState({ ...storage.DEFAULT_STATE, drafts: [{ id: 'd1', text: 'keep me' }] });
  const updated = await storage.updateState((prev) => ({ ...prev, mode: 'standard' }));
  assert.equal(updated.mode, 'standard');
  assert.equal(updated.drafts.length, 1);
}

// 3. Test page-bridge.js: CreateTweet success + GraphQL error + CreateScheduledTweet + UserTweets vs UserTweetsAndReplies
{
  const dispatched = [];
  class FakeCustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  }
  function FakeXHR() {}
  FakeXHR.prototype.open = function () {};
  FakeXHR.prototype.send = function () {};

  const payloads = {
    createOk: {
      status: 200,
      body: JSON.stringify({
        data: {
          create_tweet: {
            tweet_results: {
              result: {
                rest_id: '2001',
                core: { user_results: { result: { legacy: { screen_name: 'alex' } } } },
                legacy: { full_text: 'Hello from Writer', created_at: '2026-12-21T01:00:00Z' }
              }
            }
          }
        }
      })
    },
    createErr: {
      status: 200,
      body: JSON.stringify({
        errors: [{ message: 'Status is a duplicate.' }]
      })
    },
    createScheduled: {
      status: 200,
      body: JSON.stringify({
        data: { tweet: { rest_id: '9999' } }
      })
    },
    createNoteTweet: {
      status: 200,
      body: JSON.stringify({
        data: {
          notetweet_create: {
            tweet_results: {
              result: {
                rest_id: '2004',
                core: { user_results: { result: { legacy: { screen_name: 'alex' } } } },
                note_tweet: { note_tweet_results: { result: { text: 'Long form Premium post' } } },
                legacy: { full_text: 'Long form...', created_at: '2026-12-21T02:00:00Z' }
              }
            }
          }
        }
      })
    },
    userTweets: {
      status: 200,
      body: JSON.stringify({
        data: {
          user: {
            result: {
              timeline_v2: {
                timeline: {
                  instructions: [
                    {
                      entries: [
                        {
                          content: {
                            itemContent: {
                              tweet_results: {
                                result: {
                                  rest_id: '2002',
                                  core: { user_results: { result: { legacy: { screen_name: 'alex' } } } },
                                  note_tweet: { note_tweet_results: { result: { text: 'Full long-form note tweet text' } } },
                                  legacy: { full_text: 'Truncated...', created_at: '2026-12-20T01:00:00Z' }
                                }
                              }
                            }
                          }
                        },
                        {
                          content: {
                            itemContent: {
                              tweet_results: {
                                result: {
                                  rest_id: '2003',
                                  core: { user_results: { result: { legacy: { screen_name: 'alex' } } } },
                                  legacy: {
                                    full_text: 'RT @someone: ignore me',
                                    retweeted_status_result: { result: {} }
                                  }
                                }
                              }
                            }
                          }
                        }
                      ]
                    }
                  ]
                }
              }
            }
          }
        }
      })
    }
  };

  let createCall = 0;
  const windowObj = {
    fetch: async (url) => {
      let chosen = { status: 200, body: '{}' };
      if (url.includes('/CreateScheduledTweet')) chosen = payloads.createScheduled;
      else if (url.includes('/CreateNoteTweet')) chosen = payloads.createNoteTweet;
      else if (url.includes('/CreateTweet')) chosen = createCall++ === 0 ? payloads.createOk : payloads.createErr;
      else if (url.includes('/UserTweets')) chosen = payloads.userTweets;

      return {
        ok: chosen.status >= 200 && chosen.status < 300,
        status: chosen.status,
        clone() {
          return { async text() { return chosen.body; } };
        }
      };
    },
    dispatchEvent: (ev) => dispatched.push(ev)
  };

  runScriptInSandbox('src/page-bridge.js', {
    window: windowObj,
    CustomEvent: FakeCustomEvent,
    XMLHttpRequest: FakeXHR,
    console
  });

  await windowObj.fetch('https://x.com/i/api/graphql/abc/CreateTweet');
  await windowObj.fetch('https://x.com/i/api/graphql/abc/CreateTweet');
  await windowObj.fetch('https://x.com/i/api/graphql/abc/CreateNoteTweet');
  await windowObj.fetch('https://x.com/i/api/graphql/abc/CreateScheduledTweet');
  await windowObj.fetch('https://x.com/i/api/graphql/abc/UserTweetsAndReplies?variables={}');
  await windowObj.fetch('https://x.com/i/api/graphql/abc/UserTweets?variables={}');
  await new Promise((r) => setTimeout(r, 30));

  const createdEvents = dispatched.filter((e) => e.type === 'x-writer:tweet-created');
  const errorEvents = dispatched.filter((e) => e.type === 'x-writer:tweet-error');
  const postsEvents = dispatched.filter((e) => e.type === 'x-writer:posts-captured');

  assert.equal(createdEvents.length, 3, 'Should capture CreateTweet, CreateNoteTweet, and CreateScheduledTweet');
  assert.equal(createdEvents[0].detail.id, '2001');
  assert.equal(createdEvents[1].detail.id, '2004');
  assert.equal(createdEvents[1].detail.text, 'Long form Premium post');
  assert.equal(createdEvents[2].detail.scheduled, true);

  assert.equal(errorEvents.length, 1, 'Should dispatch error on GraphQL errors array');
  assert.equal(errorEvents[0].detail.message, 'Status is a duplicate.');

  assert.equal(postsEvents.length, 1, 'Should ignore UserTweetsAndReplies and capture UserTweets');
  assert.equal(postsEvents[0].detail.tweets.length, 1);
  assert.equal(postsEvents[0].detail.tweets[0].text, 'Full long-form note tweet text');
}

// 4. Test x-bridge.js: route helpers, logged-out `/` detection, Draft.js newline normalization
{
  let hasHomeLink = false;
  const windowObj = {
    location: { hostname: 'x.com', pathname: '/' },
    addEventListener: () => {},
    removeEventListener: () => {}
  };
  runScriptInSandbox('src/x-bridge.js', {
    window: windowObj,
    document: {
      querySelector: (sel) => (hasHomeLink && sel.includes('AppTabBar_Home_Link') ? {} : null),
      querySelectorAll: () => [],
      documentElement: { classList: { add: () => {}, remove: () => {} } }
    },
    console
  });
  const bridge = windowObj.XWriterBridge;

  assert.equal(bridge.isOnXHost(), true);
  assert.equal(bridge.isHomePath('/home'), true);
  assert.equal(bridge.isLoggedInOnX(), false, 'Logged-out / must not be treated as logged in');

  hasHomeLink = true;
  assert.equal(bridge.isLoggedInOnX(), true, 'Logged-in / with AppTabBar_Home_Link is logged in');

  // Newline normalization prevents false mismatches with Draft.js doubled newlines
  assert.equal(
    bridge.normalizeComposerText('Line one\n\nLine two\r\n\r\nLine three'),
    bridge.normalizeComposerText('Line one\nLine two\nLine three')
  );
}

// 5. Syntax-check every JS file
for (const rel of ['src/page-bridge.js', 'src/storage.js', 'src/media-store.js', 'src/x-bridge.js', 'src/icons.js', 'src/ambient.js', 'src/sound.js', 'src/quote-card.js', 'src/ui.js', 'src/content.js', 'popup/popup.js']) {
  const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  new vm.Script(code, { filename: rel });
}

// 6. Time-of-day scenes, and older saved data without the new fields
{
  const store = new Map([['xWriterStateV1', JSON.stringify({ wallpaperId: 'rainy-veranda', drafts: [{ id: 'd1', text: 'old' }] })]]);
  const windowObj = {
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    addEventListener: () => {},
    removeEventListener: () => {}
  };
  runScriptInSandbox('src/storage.js', { window: windowObj, URL, console });
  const storage = windowObj.XWriterStorage;

  for (let hour = 0; hour < 24; hour += 1) {
    const expected =
      hour >= 5 && hour < 16 ? 'sunlit-study' : hour >= 16 && hour < 20 ? 'rainy-veranda' : 'rainy-midnight';
    assert.equal(storage.resolveAutoScene(hour), expected, `Wrong scene at ${hour}:00`);
  }

  const loaded = await storage.loadState();
  assert.equal(loaded.wallpaperId, 'rainy-veranda');
  assert.equal(loaded.drafts[0].text, 'old');
  assert.equal(loaded.autoScene, false);
  assert.equal(loaded.zenMode, false);
  assert.equal(loaded.soundMode, 'off');
  assert.equal(loaded.sprintMinutes, 15);
}

// 7. Pattern backgrounds: self-contained tiles, and shade dark enough for white Zen text at the lowest dim
{
  const windowObj = { localStorage: { getItem: () => null, setItem: () => {} }, addEventListener: () => {} };
  runScriptInSandbox('src/storage.js', { window: windowObj, URL, console });
  const patterns = windowObj.XWriterStorage.DEFAULT_WALLPAPERS.filter((wp) => wp.type === 'pattern');
  assert.equal(patterns.length, 8);
  assert.equal(new Set(windowObj.XWriterStorage.DEFAULT_WALLPAPERS.map((wp) => wp.id)).size, 12);

  const zenShade = Number(
    fs
      .readFileSync(path.join(ROOT, 'src/writer.css'), 'utf8')
      .match(/is-zen \.stage\.is-pattern \.wallpaper-scrim \{\s*background: rgba\(var\(--shade\), calc\(var\(--dim, 0\.28\) \* 0\.4 \+ ([\d.]+)\)\)/)[1]
  );
  const luminance = (rgb) =>
    rgb
      .map((c) => c / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);

  for (const wp of patterns) {
    assert.ok(wp.id.startsWith('pattern-'));
    const svg = decodeURIComponent(wp.tileUrl.replace('data:image/svg+xml,', ''));
    assert.ok(svg.startsWith('<svg ') && svg.endsWith('</svg>'));
    assert.doesNotMatch(svg.replace('http://www.w3.org/2000/svg', ''), /https?:|<script|undefined|NaN/);

    const base = wp.base.match(/[0-9a-f]{2}/g).map((hex) => parseInt(hex, 16));
    const shade = wp.shade.split(',').map(Number);
    const behindText = base.map((c, i) => c * (1 - zenShade) + shade[i] * zenShade);
    assert.ok(1.05 / (luminance(behindText) + 0.05) >= 4.5, `White Zen text is too faint on ${wp.name}`);
  }
}

// 8. Quote card text fitting (fake canvas: every character is half the font size wide)
{
  const windowObj = {};
  runScriptInSandbox('src/quote-card.js', { window: windowObj, Intl, console });
  const card = windowObj.XWriterQuoteCard;
  const ctx = {
    font: '500 24px serif',
    measureText(text) {
      return { width: Array.from(text).length * (Number(/(\d+)px/.exec(this.font)[1]) / 2) };
    }
  };

  assert.deepEqual([...card.wrapLines(ctx, 'one two\n\nthree', 100)], ['one two', '', 'three']);

  const long = 'x'.repeat(95);
  const pieces = card.wrapLines(ctx, long, 120);
  assert.equal(pieces.join(''), long, 'Splitting a long word must not lose characters');
  assert.ok(pieces.every((line) => line.length <= 10));

  const family = '👨‍👩‍👧‍👦';
  assert.ok(
    card.wrapLines(ctx, family.repeat(6), 120).every((line) => line.replaceAll(family, '') === ''),
    'Joined emoji must stay whole'
  );

  const short = card.fitText(ctx, 'Short line', 748, 418, 'serif');
  assert.equal(short.fontSize, 38);
  assert.equal(short.truncated, false);

  const huge = card.fitText(ctx, 'many words here '.repeat(400), 748, 418, 'serif');
  assert.equal(huge.truncated, true);
  assert.ok(huge.lines.length * huge.lineHeight <= 418, 'Shortened text must fit the card');
  assert.ok(huge.lines.at(-1).endsWith('…'));

  await assert.rejects(() => card.renderQuoteCard({ text: '   ' }), /Write something first/);

  const fills = [];
  const gradient = { addColorStop() {} };
  const canvasCtx = new Proxy(
    {
      measureText: ctx.measureText,
      createLinearGradient: () => gradient,
      createRadialGradient: () => gradient,
      createPattern: (tile, repeat) => ({ tile: tile.src, repeat }),
      fillRect() {
        fills.push(this.fillStyle);
      }
    },
    { get: (target, key) => (key in target ? target[key] : () => {}) }
  );
  const patternWindow = {};
  runScriptInSandbox('src/quote-card.js', {
    window: patternWindow, Intl, console,
    document: { createElement: () => ({ getContext: () => canvasCtx, toBlob: (done) => done({}) }) },
    Image: class { async decode() {} },
    createImageBitmap: async () => assert.fail('createImageBitmap rejects SVG tiles')
  });
  const tiled = await patternWindow.XWriterQuoteCard.renderQuoteCard({ text: 'Hi', wallpaperUrl: 'data:tile', isPattern: true });
  assert.equal(tiled.backgroundMissing, false);
  assert.ok(fills.some((fill) => fill.tile === 'data:tile' && fill.repeat === 'repeat'), 'A pattern must tile across the card');
}

// 9. Sound controller: silent until needed, waits for a gesture, releases the context
{
  const contexts = [];
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime(v) { this.value = v; },
    exponentialRampToValueAtTime() {},
    cancelScheduledValues() {}
  });
  const node = () => ({ gain: param(), frequency: param(), Q: param(), connect() {}, disconnect() {}, start() {}, stop() {} });
  class FakeAudioContext {
    constructor() {
      this.state = 'suspended';
      this.sampleRate = 800;
      this.currentTime = 0;
      this.destination = {};
      contexts.push(this);
    }
    createGain() { return node(); }
    createBiquadFilter() { return node(); }
    createBufferSource() { return node(); }
    createOscillator() { return node(); }
    createBuffer(channels, length) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { getChannelData: (ch) => data[ch] };
    }
    async resume() { this.state = 'running'; }
    async suspend() { this.state = 'suspended'; }
    async close() { this.state = 'closed'; }
  }
  const windowObj = { AudioContext: FakeAudioContext };
  const documentObj = { hidden: false, addEventListener() {}, removeEventListener() {} };
  runScriptInSandbox('src/sound.js', {
    window: windowObj, document: documentObj, console, setTimeout, clearTimeout, setInterval, clearInterval
  });
  const sound = windowObj.XWriterSound.createSoundController();

  sound.setConfig({ soundMode: 'off' });
  sound.resume();
  assert.equal(contexts.length, 0, 'No audio context may exist while sound is off');

  sound.setConfig({ soundMode: 'not-a-mode' });
  assert.equal(sound.getMode(), 'off');

  sound.setConfig({ soundMode: 'rain' });
  assert.equal(contexts.length, 1);
  assert.equal(contexts[0].state, 'running');

  sound.setConfig({ soundMode: 'rain', soundMuted: true });
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(contexts[0].state, 'suspended', 'Mute must stop audio work');
  sound.resume();
  assert.equal(contexts[0].state, 'suspended', 'A click must not undo mute');

  sound.destroy();
  assert.equal(contexts[0].state, 'closed');
  sound.playChime();
  assert.equal(contexts.length, 1, 'A destroyed controller must stay silent');
}

// 10. Zen, Escape, mute, and sprint in the real ui.js, with two tabs on one store and a stub DOM
{
  const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
  const db = {};
  const storageListeners = new Set();
  let failingReads = 0;
  let heldReads = null;
  let heldKey = 'xWriterStateV1';
  let writeFromOtherTab = null;

  function openTab() {
    const rootClasses = new Set();
    const makeElement = () => {
      const handlers = {};
      const children = {};
      const classes = new Set();
      const el = {
        handlers,
        innerHTML: '',
        value: '',
        style: { setProperty() {} },
        dataset: {},
        classList: {
          add() {}, remove() {}, replace() {},
          toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
          contains: (name) => classes.has(name)
        },
        addEventListener: (type, fn) => (handlers[type] ??= []).push(fn),
        removeEventListener: (type, fn) => {
          handlers[type] = (handlers[type] || []).filter((f) => f !== fn);
        },
        querySelector: (sel) => (/composer-input|sprint-label|wallpaper-bg|role="stage"|^button$|^span$/.test(sel) ? (children[sel] ??= makeElement()) : null),
        querySelectorAll: () => [],
        attachShadow: () => (el.shadowRoot = makeElement()),
        setAttribute() {}, removeAttribute() {}, appendChild() {}, remove() {}, insertAdjacentElement() {},
        focus() {}, setSelectionRange() {}, pause() {}, load() {}, play: async () => {}
      };
      return el;
    };
    const elements = [];
    const windowObj = makeElement();
    windowObj.innerHeight = 800;
    const documentObj = {
      ...makeElement(),
      hidden: false,
      createElement: () => {
        const el = makeElement();
        elements.push(el);
        return el;
      },
      readyState: 'complete',
      contains: () => true,
      getElementById: () => null,
      body: makeElement(),
      documentElement: {
        classList: {
          contains: (name) => rootClasses.has(name),
          add: (name) => rootClasses.add(name),
          remove: (name) => rootClasses.delete(name)
        }
      }
    };
    const chromeObj = {
      runtime: { getURL: (rel) => rel },
      storage: {
        local: {
          get: (keys, cb) => {
            if (failingReads > 0 && keys.includes('xWriterStateV1')) {
              failingReads -= 1;
              chromeObj.runtime.lastError = { message: 'Storage is busy' };
              cb();
              delete chromeObj.runtime.lastError;
              return;
            }
            const snapshot = structuredClone(Object.fromEntries(keys.map((k) => [k, db[k]])));
            if (heldReads && keys.includes(heldKey)) heldReads.push(() => cb(snapshot));
            else cb(snapshot);
          },
          set: (writeFromOtherTab = (obj, cb) => {
            Object.assign(db, structuredClone(obj));
            cb();
            const changes = Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, { newValue: structuredClone(v) }]));
            for (const fn of [...storageListeners]) fn(changes, 'local');
          })
        },
        onChanged: { addListener: (fn) => storageListeners.add(fn), removeListener: (fn) => storageListeners.delete(fn) }
      }
    };
    const sandbox = {
      window: windowObj, document: documentObj, chrome: chromeObj, navigator: { platform: 'MacIntel' },
      URL, console, clearTimeout, clearInterval,
      setTimeout: (fn, ms) => setTimeout(fn, ms).unref(),
      setInterval: (fn, ms) => setInterval(fn, ms).unref(),
      fetch: async () => ({ ok: true, text: async () => '' })
    };
    for (const rel of ['src/storage.js', 'src/icons.js', 'src/x-bridge.js', 'src/ui.js']) runScriptInSandbox(rel, sandbox);
    const storage = windowObj.XWriterStorage;
    const bridge = windowObj.XWriterBridge;

    const tab = { rootClasses, bridge };
    let shadow = null;
    tab.mount = async () => {
      const host = makeElement();
      const app = windowObj.XWriterUI.createWriterApp({
        mountNode: host,
        cssText: '',
        initialState: await storage.loadState(),
        onStateChange: (next) => storage.saveState(next),
        bridge
      });
      shadow = host.shadowRoot;
      const unsubscribe = storage.subscribeState((next) => app.updateState(next));
      tab.unmount = () => {
        unsubscribe();
        app.destroy();
      };
    };
    tab.boot = (handle = null) => {
      windowObj.location = { pathname: '/home' };
      windowObj.XWriterBridge = {
        ...bridge,
        isOnXHost: () => true,
        isHomePath: () => true,
        isLoggedInOnX: () => true,
        cleanupNativeLayer() {},
        detectLoggedInHandle: () => handle,
        scrapeOwnPostsFromDOM: () => []
      };
      const { createWriterApp } = windowObj.XWriterUI;
      windowObj.XWriterUI.createWriterApp = (options) => {
        const app = createWriterApp(options);
        shadow = options.mountNode.shadowRoot;
        return app;
      };
      runScriptInSandbox('src/content.js', sandbox);
    };
    tab.pageEvent = (type, detail) => Promise.all(windowObj.handlers[type].map((fn) => fn({ detail })));
    tab.isWriterOpen = () => shadow !== null;
    tab.returnPill = () => elements.find((el) => el.id === 'x-writer-return-host')?.shadowRoot;
    tab.find = (sel) => shadow.querySelector(sel);
    tab.innerKey = (key) => {
      for (const fn of shadow.handlers.keydown) {
        fn({ key, target: {}, preventDefault() {}, stopPropagation() {} });
      }
    };
    tab.markup = () => elements.filter((el) => el.innerHTML.includes('data-role="stage"')).at(-1).innerHTML;
    tab.type = (value) => {
      const target = { value, style: {}, scrollHeight: 60, dataset: { role: 'composer-input' } };
      for (const fn of shadow.handlers.input) fn({ target });
    };
    tab.attach = (...files) => {
      const target = { files, value: '', dataset: { role: 'media-file' } };
      for (const fn of shadow.handlers.change) fn({ target });
    };
    tab.click = (action, dataset = {}) => {
      const button = { dataset: { action, ...dataset } };
      const target = { closest: (sel) => (sel === '[data-action]' ? button : null) };
      for (const fn of shadow.handlers.click) fn({ target });
    };
    tab.pageKey = (key, extra = {}) => {
      const event = { key, isTrusted: true, defaultPrevented: false, preventDefault() {}, ...extra };
      for (const fn of windowObj.handlers.keydown) fn(event);
    };
    return tab;
  }

  const saved = () => db.xWriterStateV1;
  const idle = openTab();
  const writing = openTab();
  await idle.mount();
  await writing.mount();

  writing.pageKey('.', { metaKey: true });
  await tick();
  assert.equal(saved().zenMode, true);
  writing.type('long draft from the other tab');
  await tick(450);
  assert.equal(saved().composerScratch, 'long draft from the other tab');

  idle.pageKey('Escape', { isTrusted: false });
  idle.pageKey('Escape', { defaultPrevented: true });
  idle.rootClasses.add('x-writer-native-layer-open');
  idle.pageKey('Escape');
  idle.innerKey('Escape');
  await tick();
  assert.equal(saved().zenMode, true, "Escape meant for X must not leave Zen");

  idle.rootClasses.clear();
  idle.pageKey('Escape');
  await tick();
  assert.equal(saved().zenMode, false);
  assert.equal(
    saved().composerScratch,
    'long draft from the other tab',
    'Leaving Zen in an idle tab must keep text saved by another tab'
  );

  idle.click('select-sound', { sound: 'rain' });
  await tick();
  idle.click('toggle-mute');
  idle.click('start-sprint');
  idle.unmount();
  await idle.mount();
  assert.ok(idle.markup().includes('Unmute soundscape'), 'Mute must survive a trip away from Home');
  assert.ok(idle.markup().includes('data-role="sprint-label"'), 'A sprint must survive a trip away from Home');
  await tick(650);
  assert.match(idle.find('[data-role="sprint-label"]').textContent || '', /^1[45]:\d\d$/, 'The countdown must keep running');

  const uploading = openTab();
  await uploading.mount();
  uploading.click('new-post');
  await tick();
  uploading.type('post with a video https://github.com/weskcode/twitta');
  uploading.attach(new File(['v'], 'promo.mp4', { type: 'video/mp4' }), new File(['p'], 'photo.png', { type: 'image/png' }));
  await tick(450);
  assert.match(uploading.markup(), /<video src="blob:[^>]*aria-label="Attached video"/, 'A video must not render as a broken picture');
  assert.match(uploading.markup(), /<img src="blob:[^>]*alt="Attached media"/);

  let finishPost;
  const sentFiles = [];
  uploading.bridge.publishPost = ({ files }) => {
    sentFiles.push(files);
    return new Promise((resolve) => { finishPost = resolve; });
  };
  uploading.click('publish');
  uploading.click('new-post');
  uploading.click('remove-media', { id: uploading.markup().match(/data-action="remove-media" data-id="([^"]+)"/)[1] });
  await tick();
  assert.match(saved().composerScratch, /^post with a video/, 'New post must not clear the text during an upload');
  finishPost({ ok: false, error: 'X did not finish' });
  await tick();
  assert.match(saved().composerScratch, /^post with a video/, 'A failed upload must keep the text');
  uploading.click('publish');
  assert.equal(sentFiles[1].length, 2, 'Media must not be removable during an upload');
  assert.ok(sentFiles[1].every((file, i) => file === sentFiles[0][i]), 'A retry must send the same files, so the bridge can reuse the upload');
  finishPost({ ok: true, post: null });
  await tick();
  assert.equal(saved().composerScratch, '');
  uploading.unmount();

  const stage = () => idle.find('[data-role="stage"]').classList.contains('is-pattern');
  const background = () => idle.find('[data-role="wallpaper-bg"]').style.backgroundImage;
  idle.click('select-wallpaper', { wallpaper: 'pattern-dots' });
  await tick();
  assert.equal(saved().wallpaperId, 'pattern-dots');
  assert.ok(stage() && background().startsWith('url("data:image/svg+xml,'));
  idle.click('select-wallpaper', { wallpaper: 'sunlit-study' });
  await tick();
  assert.equal(stage(), false, 'A painted scene must not keep the tiled layout');
  assert.match(background(), /sunlit-study\.jpg/);

  idle.unmount();
  writing.unmount();

  // 11. A failed read at startup must never replace saved drafts with an empty state
  const until = async (check) => {
    for (let i = 0; i < 400 && !check(); i += 1) await tick(10);
    return Boolean(check());
  };
  const drafts = [{ id: 'draft-1', text: 'three weeks of notes', updatedAt: '2026-12-01T10:00:00Z' }];
  const seed = () => {
    db.xWriterStateV1 = { ...saved(), mode: 'writer', drafts: structuredClone(drafts), composerScratch: 'half a thought' };
  };

  seed();
  failingReads = 1;
  const recovering = openTab();
  recovering.boot();
  assert.ok(await until(recovering.isWriterOpen), 'One failed read must not keep Twitta closed');
  recovering.type('new words');
  await tick(450);
  assert.deepEqual(saved().drafts, drafts, 'Typing after a failed first read must keep saved drafts');
  assert.equal(saved().composerScratch, 'new words');

  seed();
  const before = structuredClone(saved());
  failingReads = Infinity;
  const blocked = openTab();
  blocked.boot();
  assert.ok(await until(blocked.returnPill), 'When drafts cannot load, X stays usable with the Twitta button');
  const press = () => Promise.all(blocked.returnPill().querySelector('button').handlers.click.map((fn) => fn()));
  await press();
  assert.equal(blocked.isWriterOpen(), false, 'Twitta must not open on an empty state');
  assert.match(blocked.returnPill().querySelector('span').textContent, /try again/i);
  assert.deepEqual(saved(), before, 'Nothing may be saved before the saved state loads');

  failingReads = 0;
  await press();
  assert.ok(await until(blocked.isWriterOpen), 'The Twitta button must retry the load');
  blocked.type('safe again');
  await tick(450);
  assert.deepEqual(saved().drafts, drafts);
  assert.equal(saved().composerScratch, 'safe again');

  const saveFromOtherTab = async (id) => {
    const next = { ...structuredClone(saved()), drafts: [{ ...drafts[0], id, text: `saved in another tab: ${id}` }] };
    await new Promise((resolve) => writeFromOtherTab({ xWriterStateV1: next }, resolve));
  };

  seed();
  heldReads = [];
  const slow = openTab();
  slow.boot();
  assert.ok(await until(() => heldReads.length > 0));
  await saveFromOtherTab('during-read');
  const lateReads = heldReads;
  heldReads = null;
  for (const deliver of lateReads) deliver();
  assert.ok(await until(slow.isWriterOpen));
  await tick(50);
  slow.type('typed after a slow read');
  await tick(450);
  assert.equal(saved().drafts[0].id, 'during-read', 'A slow first read must not undo a save from another tab');

  seed();
  heldReads = [];
  heldKey = 'xWriterCustomWallpaperV1';
  const slowWallpaper = openTab();
  slowWallpaper.boot('demo');
  assert.ok(await until(() => heldReads.length > 0));
  await slowWallpaper.pageEvent('x-writer:tweet-created', {
    id: '99', text: 'posted while the wallpaper loads', screenName: 'demo', createdAt: '2026-12-02T10:00:00Z'
  });
  assert.ok(saved().posts.some((post) => post.id === '99'));
  const lateWallpapers = heldReads;
  heldReads = null;
  for (const deliver of lateWallpapers) deliver();
  assert.ok(await until(slowWallpaper.isWriterOpen));
  slowWallpaper.type('typed after a slow wallpaper');
  await tick(450);
  assert.ok(saved().posts.some((post) => post.id === '99'), 'A slow wallpaper read must not undo a post this tab saved');
  assert.deepEqual(saved().drafts, drafts);

  seed();
  failingReads = Infinity;
  const waiting = openTab();
  waiting.boot();
  assert.ok(await until(waiting.returnPill));
  await saveFromOtherTab('while-blocked');
  assert.ok(await until(waiting.isWriterOpen), 'A save from another tab carries the full state, so Twitta can open');
  failingReads = 0;
  waiting.type('typed after the other tab saved');
  await tick(450);
  assert.equal(saved().drafts[0].id, 'while-blocked');
}

console.log('ALL TESTS PASSED (11 suites)');
