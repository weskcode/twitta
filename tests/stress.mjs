import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');

function runScript(relPath, sandbox) {
  const code = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  vm.runInNewContext(code, sandbox, { filename: relPath });
}

// 1. Scale & Unicode stress on storage.js (500 drafts, 500 tweets, 10k-char NoteTweet, 35 overlapping writes)
{
  const store = new Map();
  let storageChangeListener = null;
  let quotaFail = false;

  const chromeMock = {
    runtime: { lastError: null },
    storage: {
      local: {
        get(keys, cb) {
          const out = {};
          for (const k of keys) out[k] = store.get(k);
          cb(out);
        },
        set(obj, cb) {
          if (quotaFail) {
            chromeMock.runtime.lastError = { message: 'QUOTA_BYTES quota exceeded' };
            cb();
            chromeMock.runtime.lastError = null;
            return;
          }
          for (const [k, v] of Object.entries(obj)) {
            const oldValue = store.get(k);
            store.set(k, v);
            if (storageChangeListener) {
              storageChangeListener({ [k]: { oldValue, newValue: v } }, 'local');
            }
          }
          cb();
        }
      },
      onChanged: {
        addListener(fn) {
          storageChangeListener = fn;
        },
        removeListener() {
          storageChangeListener = null;
        }
      }
    }
  };

  const windowObj = { addEventListener: () => {}, removeEventListener: () => {} };
  runScript('src/storage.js', { window: windowObj, chrome: chromeMock, URL, console });
  const storage = windowObj.XWriterStorage;

  let echoedCount = 0;
  storage.subscribeState(() => {
    echoedCount += 1;
  });

  // 35 rapid overlapping writes should suppress all own-write echoes
  const drafts = [];
  for (let i = 0; i < 500; i += 1) {
    drafts.push({
      id: `draft-${i}`,
      text: i % 3 === 0
        ? `RTL مرحبا שלום 👨‍👩‍👧‍👦 <script>alert(${i})</script> "><img src=x onerror=1>`
        : `Draft item #${i} — 日本語テスト line1\n\nline2`,
      updatedAt: new Date(1700000000000 + i * 1000).toISOString()
    });
  }

  for (let i = 0; i < 35; i += 1) {
    await storage.saveState({ ...storage.DEFAULT_STATE, wallpaperDim: (i % 7) * 0.1, drafts });
  }
  assert.equal(echoedCount, 0, 'Own writes must never echo back into subscribeState');

  // External tab write (unknown nonce) MUST trigger subscribeState
  storageChangeListener(
    {
      [storage.STORAGE_KEY]: {
        newValue: { ...storage.DEFAULT_STATE, mode: 'standard', __writeNonce: 'external-tab-nonce' }
      }
    },
    'local'
  );
  assert.equal(echoedCount, 1, 'External tab updates must still notify subscribers');

  // Verify all 500 drafts persisted intact
  const loaded = await storage.loadState();
  assert.equal(loaded.drafts.length, 500);
  assert.ok(loaded.drafts[0].text.includes('👨‍👩‍👧‍👦'));

  // 500 incoming tweets + 10k-char NoteTweet deduped & capped cleanly to 50
  const longNote = 'A'.repeat(10_000);
  const incoming = [];
  for (let i = 0; i < 500; i += 1) {
    incoming.push({
      id: String(3000000 + i),
      text: i === 499 ? longNote : `Post number ${i}`,
      createdAt: new Date(1700000000000 + i * 60_000).toISOString(),
      screenName: i % 4 === 0 ? 'otheruser' : 'alex',
      url: `https://evil.example/status/${i}`
    });
  }
  const merged = storage.mergePosts([], incoming, 'alex');
  assert.equal(merged.length, 50, 'Posts should cap cleanly at 50');
  assert.equal(merged[0].id, '3000499');
  assert.equal(merged[0].text.length, 10_000);
  assert.equal(merged[0].url, 'https://x.com/alex/status/3000499', 'Malicious URLs must be rewritten to x.com');

  // Quota failure must reject cleanly
  quotaFail = true;
  await assert.rejects(() => storage.saveState(loaded), /QUOTA_BYTES/);
  await assert.rejects(() => storage.saveCustomWallpaper('data:image/jpeg;base64,AAAA'), /QUOTA_BYTES/);
  quotaFail = false;

  // Oversized & malicious custom wallpaper payloads must reject
  await assert.rejects(() => storage.saveCustomWallpaper('data:text/html,<script>alert(1)</script>'));
  await assert.rejects(() => storage.saveCustomWallpaper('data:image/jpeg;base64,' + 'A'.repeat(4_100_000)));
}

// 2. Adversarial URL sanitization stress
{
  const windowObj = { addEventListener: () => {}, removeEventListener: () => {} };
  runScript('src/storage.js', { window: windowObj, URL, console });
  const { sanitizeXPostUrl } = windowObj.XWriterStorage;

  const badUrls = [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'http://x.com/alex/status/1',
    'https://x.com.evil.test/alex/status/1',
    'https://notx.com/status/1',
    'ftp://x.com/1'
  ];
  for (const bad of badUrls) {
    assert.equal(sanitizeXPostUrl(bad, null, null), null, `Must reject bad URL: ${bad}`);
  }
  assert.equal(sanitizeXPostUrl('https://x.com/alex/status/42', null, null), 'https://x.com/alex/status/42');
  assert.equal(sanitizeXPostUrl('https://twitter.com/alex/status/42', null, null), 'https://twitter.com/alex/status/42');
}

// 3. Failure-path stress on page-bridge.js (HTTP 500, 429, malformed JSON, network error)
{
  const events = [];
  class FakeCustomEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  }
  function FakeXHR() {}
  FakeXHR.prototype.open = function () {};
  FakeXHR.prototype.send = function () {};

  const scenarios = [
    { status: 500, body: 'Internal Server Error' },
    { status: 429, body: JSON.stringify({ errors: [{ message: 'Rate limit exceeded' }] }) },
    { status: 200, body: 'not valid json {' },
    { throwNetwork: true }
  ];
  let idx = 0;

  const windowObj = {
    fetch: async () => {
      const sc = scenarios[idx++];
      if (sc.throwNetwork) throw new Error('Failed to fetch');
      return {
        ok: sc.status >= 200 && sc.status < 300,
        status: sc.status,
        clone() {
          return { async text() { return sc.body; } };
        }
      };
    },
    dispatchEvent: (ev) => events.push(ev)
  };

  runScript('src/page-bridge.js', {
    window: windowObj,
    CustomEvent: FakeCustomEvent,
    XMLHttpRequest: FakeXHR,
    console
  });

  for (let i = 0; i < scenarios.length; i += 1) {
    try {
      await windowObj.fetch('https://x.com/i/api/graphql/xyz/CreateTweet');
    } catch {
      // Expected for network throw
    }
  }
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(events.filter((e) => e.type === 'x-writer:tweet-created').length, 0, 'Failures must never emit tweet-created');
  assert.equal(events.filter((e) => e.type === 'x-writer:tweet-error').length, 4, 'All 4 failure scenarios must emit tweet-error');
}

// 4. Draft.js mismatch abort & GraphQL error stress on x-bridge.js
{
  const listeners = new Map();
  let postButtonClicked = false;

  const fakeTextarea = {
    innerText: 'STALE OLD TEXT',
    focus() {},
    dispatchEvent() {}
  };
  const fakePostBtn = {
    disabled: false,
    getAttribute: () => null,
    click() {
      postButtonClicked = true;
    }
  };

  class FakeDataTransfer {
    constructor() { this.map = new Map(); }
    setData(k, v) { this.map.set(k, v); }
  }
  class FakeClipboardEvent {
    constructor(type, init) { this.type = type; this.clipboardData = init?.clipboardData; }
  }

  const windowObj = {
    location: { hostname: 'x.com', pathname: '/home' },
    getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); }
  };
  const documentObj = {
    createRange: () => ({ selectNodeContents() {} }),
    execCommand: () => false,
    querySelector: (sel) => {
      if (sel.includes('tweetTextarea_0')) return fakeTextarea;
      if (sel.includes('tweetButtonInline')) return fakePostBtn;
      return null;
    },
    querySelectorAll: () => [],
    documentElement: { classList: { add() {}, remove() {} } }
  };

  runScript('src/x-bridge.js', {
    window: windowObj,
    document: documentObj,
    DataTransfer: FakeDataTransfer,
    ClipboardEvent: FakeClipboardEvent,
    setTimeout,
    clearTimeout,
    Date,
    console
  });

  // If Draft.js keeps stale text, publishPost MUST abort without clicking Post
  const mismatchRes = await windowObj.XWriterBridge.publishPost({ text: 'Brand new post' });
  assert.equal(mismatchRes.ok, false);
  assert.equal(postButtonClicked, false, 'Post button must NOT be clicked if Draft.js text failed to sync');

  // If text syncs and X returns tweet-error, publishPost MUST return ok: false with error message
  fakeTextarea.dispatchEvent = () => {
    fakeTextarea.innerText = 'Synced text';
  };
  fakePostBtn.click = () => {
    postButtonClicked = true;
    const errListener = listeners.get('x-writer:tweet-error');
    if (errListener) errListener({ detail: { message: 'Duplicate tweet rejected' } });
  };
  const errRes = await windowObj.XWriterBridge.publishPost({ text: 'Synced text' });
  assert.equal(postButtonClicked, true);
  assert.equal(errRes.ok, false);
  assert.equal(errRes.error, 'Duplicate tweet rejected');
}

// 4b. Media uploads, over-limit text, and retries against a fake X composer on a virtual clock
{
  function openFakeX({ tooLong = false, uploadMs = 0, attachmentsAppear = true, rejectAfterMs = 0, redrawAfterMs = 0, removable = true, confirmMs = 200 } = {}) {
    const x = { now: 0, text: '', media: [], attachCalls: 0, posts: [], options: { tooLong, uploadMs, attachmentsAppear, removable, confirmMs } };
    const timers = [];
    const listeners = new Map();
    let readyAt = 0;
    const attachmentsNode = {};
    const removeButtons = new Map();
    const removeButtonFor = (file) => {
      if (!removeButtons.has(file)) {
        removeButtons.set(file, {
          click() { if (x.options.removable) x.media = x.media.filter((item) => item !== file); }
        });
      }
      return removeButtons.get(file);
    };
    const later = (fn, ms = 0) => {
      const timer = { at: x.now + ms, fn };
      timers.push(timer);
      return timer;
    };
    const cancel = (timer) => {
      if (timers.includes(timer)) timers.splice(timers.indexOf(timer), 1);
    };

    const textarea = {
      get innerText() { return x.text; },
      focus() {},
      dispatchEvent(event) { x.text = event.clipboardData.getData('text/plain'); }
    };
    const fileInput = {
      files: [],
      dispatchEvent() {
        x.attachCalls += 1;
        if (!x.options.attachmentsAppear) return;
        x.media.push(...this.files);
        readyAt = x.now + x.options.uploadMs;
        if (rejectAfterMs) later(() => { x.media = []; }, rejectAfterMs);
        if (redrawAfterMs) later(() => removeButtons.clear(), redrawAfterMs);
      }
    };
    const postButton = {
      get disabled() {
        return x.options.tooLong || x.now < readyAt || (!x.text && x.media.length === 0);
      },
      getAttribute: () => null,
      click() {
        const post = { id: String(x.posts.length + 1), text: x.text, media: [...x.media] };
        x.posts.push(post);
        later(() => {
          x.text = '';
          x.media = [];
          listeners.get('x-writer:tweet-created')?.({ detail: post });
        }, x.options.confirmMs);
      }
    };

    const windowObj = {
      location: { hostname: 'x.com', pathname: '/home' },
      getSelection: () => null,
      addEventListener: (type, fn) => listeners.set(type, fn),
      removeEventListener: (type) => listeners.delete(type)
    };
    runScript('src/x-bridge.js', {
      window: windowObj,
      document: {
        execCommand: () => false,
        querySelector(sel) {
          if (sel.includes('tweetTextarea_0')) return textarea;
          if (sel.includes('fileInput')) return fileInput;
          if (sel.includes('attachments')) {
            if (x.media.length === 0) return null;
            return sel.includes('Remove') ? removeButtonFor(x.media[0]) : attachmentsNode;
          }
          return sel.includes('tweetButtonInline') ? postButton : null;
        },
        querySelectorAll: (sel) => (sel.includes('Remove') ? x.media.map(removeButtonFor) : []),
        documentElement: { classList: { add() {}, remove() {} } }
      },
      DataTransfer: class {
        constructor() {
          this.data = {};
          this.files = [];
          this.items = { add: (file) => this.files.push(file) };
        }
        setData(type, value) { this.data[type] = value; }
        getData(type) { return this.data[type]; }
      },
      ClipboardEvent: class { constructor(type, init) { this.clipboardData = init.clipboardData; } },
      Event: class {},
      MutationObserver: class { observe() {} disconnect() {} },
      Date: { now: () => x.now },
      setTimeout: later,
      clearTimeout: cancel,
      console
    });

    x.count = windowObj.XWriterBridge.countXCharacters;
    x.publish = async (post) => {
      let result = null;
      let failure = null;
      windowObj.XWriterBridge.publishPost(post).then((r) => { result = r; }, (e) => { failure = e; });
      while (!result && !failure) {
        await new Promise((r) => setImmediate(r));
        timers.sort((a, b) => a.at - b.at);
        const timer = timers.shift();
        if (!timer) continue;
        x.now = Math.max(x.now, timer.at);
        timer.fn();
      }
      if (failure) throw failure;
      return result;
    };
    return x;
  }

  const video = { name: 'promo.mp4', type: 'video/mp4' };
  const photo = { name: 'photo.png', type: 'image/png' };

  const slow = openFakeX({ uploadMs: 90000, confirmMs: 20000 });
  const slowRes = await slow.publish({ text: 'With a video', files: [video] });
  assert.equal(slowRes.ok, true, 'A video that needs 90 s to upload must still post');
  assert.deepEqual(slow.posts[0].media, [video]);

  const long = openFakeX({ tooLong: true });
  const longRes = await long.publish({ text: 'word '.repeat(60) + 'end', files: [video] });
  assert.equal(longRes.ok, false);
  assert.match(longRes.error, /303 characters.*280/, 'The error must give the length and the limit');
  assert.equal(long.attachCalls, 0, 'Over-limit text must fail before the upload starts');
  assert.ok(long.now < 5000);

  const premium = openFakeX();
  assert.equal((await premium.publish({ text: 'word '.repeat(60) })).ok, true, 'X decides the limit, so Premium text still posts');

  const lost = openFakeX({ attachmentsAppear: false });
  const lostRes = await lost.publish({ text: 'Where is the video', files: [video] });
  assert.match(lostRes.error, /did not take your media/);
  assert.equal(lost.posts.length, 0, 'A post must never go out without its media');

  const rejected = openFakeX({ uploadMs: 200000, rejectAfterMs: 3000 });
  const rejectedRes = await rejected.publish({ text: 'Bad codec', files: [video] });
  assert.equal(rejectedRes.ok, false);
  assert.equal(rejected.posts.length, 0, 'If X drops the file, the text must not post alone');
  assert.ok(rejected.now < 15000, 'A dropped file must fail at once');

  const stuck = openFakeX({ uploadMs: 400000 });
  assert.equal((await stuck.publish({ text: 'Slow line', files: [video] })).ok, false);
  assert.equal((await stuck.publish({ text: 'Slow line', files: [video] })).ok, true);
  assert.equal(stuck.attachCalls, 1, 'A retry must reuse the upload that X already holds');
  assert.deepEqual(stuck.posts[0].media, [video]);

  const slowPremium = openFakeX({ uploadMs: 900000 });
  const slowPremiumRes = await slowPremium.publish({ text: 'x'.repeat(400), files: [video] });
  assert.match(slowPremiumRes.error, /upload/, 'If X accepted long text, a slow upload must not be reported as a length error');

  const swapped = openFakeX({ uploadMs: 400000 });
  await swapped.publish({ text: 'Swap', files: [video] });
  swapped.options.uploadMs = 0;
  swapped.now += 400000;
  assert.equal((await swapped.publish({ text: 'Swap', files: [photo] })).ok, true);
  assert.deepEqual(swapped.posts[0].media, [photo], 'A replaced file must not post beside the old one');

  const removed = openFakeX({ uploadMs: 400000, removable: false });
  await removed.publish({ text: 'Text only now', files: [video] });
  removed.now += 400000;
  const removedRes = await removed.publish({ text: 'Text only now' });
  assert.equal(removedRes.ok, false);
  assert.match(removedRes.error, /Reload/);
  assert.equal(removed.posts.length, 0, 'A removed file must never post');

  const longGif = openFakeX({ tooLong: true });
  longGif.media = [{ name: 'native.gif' }];
  assert.match((await longGif.publish({ text: 'x'.repeat(300) })).error, /300 characters/);

  const gif = openFakeX();
  const nativeGif = { name: 'native.gif' };
  gif.media = [nativeGif];
  assert.equal((await gif.publish({ text: 'GIF from the X picker' })).ok, true);
  assert.deepEqual(gif.posts[0].media, [nativeGif], 'Media the user added in X must stay');

  const videoThenGif = openFakeX();
  await videoThenGif.publish({ text: 'Video first', files: [video] });
  videoThenGif.media = [nativeGif];
  assert.equal((await videoThenGif.publish({ text: 'Then a GIF' })).ok, true);
  assert.deepEqual(videoThenGif.posts[1].media, [nativeGif], 'A finished post must not claim the next GIF');

  for (const files of [[video], []]) {
    const swappedInX = openFakeX({ uploadMs: 400000 });
    await swappedInX.publish({ text: 'Swapped in Standard mode', files: [video] });
    swappedInX.media = [nativeGif];
    swappedInX.now += 400000;
    assert.match((await swappedInX.publish({ text: 'Swapped in Standard mode', files })).error, /Reload/);
    assert.equal(swappedInX.posts.length, 0);
    assert.deepEqual(swappedInX.media, [nativeGif], 'Twitta must not remove media that it did not add');
  }

  const secondPhoto = { name: 'second.png', type: 'image/png' };
  for (const files of [[photo, secondPhoto], [video], []]) {
    const partSwapped = openFakeX({ uploadMs: 400000 });
    await partSwapped.publish({ text: 'One of two swapped', files: [photo, secondPhoto] });
    partSwapped.media = [photo, nativeGif];
    partSwapped.now += 400000;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      assert.match((await partSwapped.publish({ text: 'One of two swapped', files })).error || '', /Reload/);
      assert.equal(partSwapped.posts.length, 0, 'A file the user swapped in X must not post for Twitta');
      assert.deepEqual(partSwapped.media, [photo, nativeGif], 'Twitta must keep the file that the user added in X');
    }
  }

  const oneLeft = openFakeX({ uploadMs: 400000 });
  await oneLeft.publish({ text: 'One of two removed', files: [photo, secondPhoto] });
  oneLeft.media = [photo];
  oneLeft.now += 400000;
  assert.match((await oneLeft.publish({ text: 'One of two removed', files: [photo, secondPhoto] })).error || '', /Reload/);
  assert.equal(oneLeft.posts.length, 0, 'A post must never go out with only part of its media');

  const pair = openFakeX({ uploadMs: 100000, redrawAfterMs: 3000 });
  assert.equal((await pair.publish({ text: 'Two photos', files: [photo, secondPhoto] })).ok, false);
  assert.equal((await pair.publish({ text: 'Two photos', files: [photo, secondPhoto] })).ok, true);
  assert.equal(pair.attachCalls, 1);
  assert.deepEqual(pair.posts[0].media, [photo, secondPhoto]);

  const mixed = openFakeX();
  mixed.media = [nativeGif];
  assert.match((await mixed.publish({ text: 'GIF and video', files: [video] })).error, /already holds media/);
  assert.equal(mixed.posts.length, 0);

  const twice = openFakeX({ uploadMs: 90000 });
  const [first, second] = await Promise.all([
    twice.publish({ text: 'Once only', files: [video] }),
    twice.publish({ text: 'Once only', files: [video] })
  ]);
  assert.equal(first.ok, true);
  assert.match(second.error, /Still posting/);
  assert.equal(twice.posts.length, 1);
  assert.equal((await twice.publish({ text: 'Next post' })).ok, true, 'The lock must open after each post');

  const cleared = openFakeX({ uploadMs: 400000 });
  await cleared.publish({ text: 'Deleted later', files: [video] });
  assert.equal((await cleared.publish({ text: '', files: [video] })).ok, true);
  assert.equal(cleared.posts[0].text, '', 'Text the user deleted must never post');

  const grown = openFakeX({ uploadMs: 400000 });
  await grown.publish({ text: 'Short', files: [video] });
  grown.options.tooLong = true;
  const retryStart = grown.now;
  assert.match((await grown.publish({ text: 'x'.repeat(300), files: [video] })).error, /300 characters/);
  assert.ok(grown.now - retryStart < 6000, 'Text made too long for a retry must fail at once');

  assert.match(
    (await slowPremium.publish({ text: 'x'.repeat(400), files: [video] })).error || '',
    /^$|upload/,
    'A Premium retry must not be reported as a length error'
  );

  const silent = openFakeX({ confirmMs: 1e9 });
  assert.match((await silent.publish({ text: 'No answer' })).error, /Check your profile/);

  for (const [text, expected] of [
    ['', 0],
    ['plain text', 10],
    ['line\n\nline', 10],
    ['https://github.com/weskcode/twitta', 23],
    ['See https://a.co, then (http://example.com/' + 'x'.repeat(90) + ').', 60],
    ['日本語', 6],
    ['“quotes” — and…', 16],
    ['👍🏽👨‍👩‍👧‍👦🇯🇵❤️1️⃣', 10]
  ]) {
    assert.equal(slow.count(text), expected, `Wrong count for ${JSON.stringify(text)}`);
  }
}

// 5. Ambient animation lifecycle stress (25 rapid mount/unmount cycles, all modes, hidden/reduced-motion)
{
  let activeRafs = new Set();
  let nextRaf = 1;
  let activeObservers = 0;
  let activeDocListeners = 0;
  let reducedMotion = false;
  let docHidden = false;

  class FakeResizeObserver {
    observe() { activeObservers += 1; }
    disconnect() { activeObservers -= 1; }
  }

  const fakeCtx = {
    setTransform() {},
    clearRect() {},
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    arc() {},
    fill() {},
    createRadialGradient: () => ({ addColorStop() {} })
  };

  const windowObj = {
    devicePixelRatio: 2,
    matchMedia: () => ({
      get matches() { return reducedMotion; },
      addEventListener() {},
      removeEventListener() {}
    }),
    requestAnimationFrame(fn) {
      const id = nextRaf++;
      activeRafs.add(id);
      this.__lastTick = () => {
        activeRafs.delete(id);
        fn(Date.now());
      };
      return id;
    },
    cancelAnimationFrame(id) {
      activeRafs.delete(id);
    }
  };

  const documentObj = {
    get hidden() { return docHidden; },
    addEventListener() { activeDocListeners += 1; },
    removeEventListener() { activeDocListeners -= 1; }
  };

  runScript('src/ambient.js', {
    window: windowObj,
    document: documentObj,
    ResizeObserver: FakeResizeObserver,
    Math,
    Date,
    console
  });

  const { resolveEffect, createAmbientController } = windowObj.XWriterAmbient;
  assert.equal(resolveEffect('auto', 'rainy-midnight'), 'rain');
  assert.equal(resolveEffect('auto', 'sunlit-study'), 'dust');
  assert.equal(resolveEffect('auto', 'rainy-veranda'), 'rain-fireflies');
  assert.equal(resolveEffect('auto', 'minimal-night'), 'stars');
  assert.equal(resolveEffect('off', 'rainy-midnight'), 'off');
  assert.equal(resolveEffect('auto', 'pattern-waves'), 'off', 'Patterns stay still unless an effect is chosen');
  assert.equal(resolveEffect('snow', 'pattern-waves'), 'snow');

  const modes = ['auto', 'rain', 'dust', 'fireflies', 'snow', 'stars', 'off'];
  const scenes = ['rainy-midnight', 'sunlit-study', 'rainy-veranda', 'minimal-night', 'pattern-waves', 'custom'];

  assert.equal(resolveEffect('snow', 'rainy-midnight'), 'snow');
  assert.equal(resolveEffect('stars', 'rainy-midnight'), 'stars');

  for (let i = 0; i < 35; i += 1) {
    const canvas = {
      width: 0,
      height: 0,
      clientWidth: 1200,
      clientHeight: 720,
      getBoundingClientRect: () => ({ width: 1200, height: 720 }),
      getContext: () => fakeCtx
    };
    const ctrl = createAmbientController(canvas);
    ctrl.setConfig({ ambientMode: modes[i % modes.length], wallpaperId: scenes[i % scenes.length] });
    if (windowObj.__lastTick) {
      windowObj.__lastTick();
      windowObj.__lastTick = null;
    }
    docHidden = i % 2 === 0;
    ctrl.start();
    docHidden = false;
    reducedMotion = i % 5 === 0;
    ctrl.start();
    reducedMotion = false;
    ctrl.destroy();
  }

  assert.equal(activeRafs.size, 0, 'All animation frames must be cancelled after destroy');
  assert.equal(activeObservers, 0, 'All ResizeObservers must be disconnected after destroy');
  assert.equal(activeDocListeners, 0, 'All document listeners must be removed after destroy');
}

// 6. Media store classification stress (GIF, WebP, MP4, WebM allowed; SVG/HTML/oversized rejected)
{
  const windowObj = {};
  runScript('src/media-store.js', { window: windowObj, console });
  const { classifyMediaFile, MAX_BYTES } = windowObj.XWriterMediaStore;

  const gifRes = classifyMediaFile({ type: 'image/gif', size: 1024 });
  assert.equal(gifRes.ok, true);
  assert.equal(gifRes.kind, 'image');
  assert.equal(gifRes.mimeType, 'image/gif');

  const webpRes = classifyMediaFile({ type: 'image/webp', size: 1024 });
  assert.equal(webpRes.ok, true);
  assert.equal(webpRes.kind, 'image');

  const mp4Res = classifyMediaFile({ type: 'video/mp4', size: 5_000_000 });
  assert.equal(mp4Res.ok, true);
  assert.equal(mp4Res.kind, 'video');

  const webmRes = classifyMediaFile({ type: 'video/webm', size: 5_000_000 });
  assert.equal(webmRes.ok, true);
  assert.equal(webmRes.kind, 'video');
  assert.equal(classifyMediaFile({ type: 'image/svg+xml', size: 1024 }).ok, false, 'SVG must be rejected');
  assert.equal(classifyMediaFile({ type: 'text/html', size: 100 }).ok, false, 'HTML must be rejected');
  assert.equal(classifyMediaFile({ type: 'video/mp4', size: MAX_BYTES + 1 }).ok, false, 'Oversized media must be rejected');
}

// 7. Public-safety PII audit across all repo text files
{
  const forbiddenPatterns = [
    /\/Users\/[^/\s]+/i,
    /\/home\/[^/\s]+/i,
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
    /\.t3\//i
  ];
  const textExts = new Set(['.js', '.mjs', '.css', '.html', '.json', '.md']);

  function scanDir(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.git')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanDir(full);
      } else if (textExts.has(path.extname(entry.name))) {
        const rel = path.relative(ROOT, full);
        if (rel === 'tests/stress.mjs') continue;
        const content = fs.readFileSync(full, 'utf8');
        for (const pat of forbiddenPatterns) {
          assert.equal(pat.test(content), false, `Public-safety leak (${pat}) found in ${rel}`);
        }
      }
    }
  }
  scanDir(ROOT);
}

console.log('ALL STRESS TESTS PASSED (7 suites)');
