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
