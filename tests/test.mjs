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

// 7. Quote card text fitting (fake canvas: every character is half the font size wide)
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
}

// 8. Sound controller: silent until needed, waits for a gesture, releases the context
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

// 9. Zen, Escape, mute, and sprint in the real ui.js, with two tabs on one store and a stub DOM
{
  const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
  const db = {};
  const storageListeners = new Set();

  function openTab() {
    const rootClasses = new Set();
    const makeElement = () => {
      const handlers = {};
      const children = {};
      const el = {
        handlers,
        innerHTML: '',
        value: '',
        style: { setProperty() {} },
        dataset: {},
        classList: { add() {}, remove() {}, toggle() {}, replace() {} },
        addEventListener: (type, fn) => (handlers[type] ??= []).push(fn),
        removeEventListener: (type, fn) => {
          handlers[type] = (handlers[type] || []).filter((f) => f !== fn);
        },
        querySelector: (sel) => (/composer-input|sprint-label/.test(sel) ? (children[sel] ??= makeElement()) : null),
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
      documentElement: { classList: { contains: (name) => rootClasses.has(name) } }
    };
    const chromeObj = {
      runtime: { getURL: (rel) => rel },
      storage: {
        local: {
          get: (keys, cb) => cb(structuredClone(Object.fromEntries(keys.map((k) => [k, db[k]])))),
          set: (obj, cb) => {
            Object.assign(db, structuredClone(obj));
            cb();
            const changes = Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, { newValue: structuredClone(v) }]));
            for (const fn of [...storageListeners]) fn(changes, 'local');
          }
        },
        onChanged: { addListener: (fn) => storageListeners.add(fn), removeListener: (fn) => storageListeners.delete(fn) }
      }
    };
    const sandbox = {
      window: windowObj, document: documentObj, chrome: chromeObj, navigator: { platform: 'MacIntel' },
      URL, console, setTimeout, clearTimeout, setInterval, clearInterval
    };
    for (const rel of ['src/storage.js', 'src/icons.js', 'src/ui.js']) runScriptInSandbox(rel, sandbox);
    const storage = windowObj.XWriterStorage;

    const tab = { rootClasses };
    let shadow = null;
    tab.mount = async () => {
      const host = makeElement();
      const app = windowObj.XWriterUI.createWriterApp({
        mountNode: host,
        cssText: '',
        initialState: await storage.loadState(),
        onStateChange: (next) => storage.saveState(next),
        bridge: {}
      });
      shadow = host.shadowRoot;
      const unsubscribe = storage.subscribeState((next) => app.updateState(next));
      tab.unmount = () => {
        unsubscribe();
        app.destroy();
      };
    };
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

  idle.unmount();
  writing.unmount();
}

console.log('ALL TESTS PASSED (9 suites)');
