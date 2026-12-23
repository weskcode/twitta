(() => {
  'use strict';

  const storage = window.XWriterStorage;
  const mediaStore = window.XWriterMediaStore || null;
  const bridge = window.XWriterBridge;
  const ui = window.XWriterUI;
  const icons = window.XWriterIcons;

  if (!storage || !bridge || !ui) return;

  let currentState = { ...storage.DEFAULT_STATE };
  // Twitta saves its whole state, so it must stay closed until the saved state has loaded
  let stateLoaded = false;
  let customWallpaperUrl = null;
  let customMedia = null;
  let writerApp = null;
  let hostEl = null;
  let returnPillEl = null;
  let cachedCss = null;
  let mountToken = 0;
  let lastPath = window.location.pathname;

  async function loadSavedState() {
    if (stateLoaded) return true;
    const beforeLoad = currentState;
    try {
      const [loaded, wallpaper] = await Promise.all([
        storage.loadState(),
        storage.loadCustomWallpaper()
      ]);
      customWallpaperUrl = wallpaper;
      if (currentState === beforeLoad) currentState = loaded;
      stateLoaded = true;
    } catch (err) {
      console.warn('Twitta could not load its saved state:', err?.message);
    }
    return stateLoaded;
  }

  async function loadWriterCss() {
    if (cachedCss) return cachedCss;
    const url = storage.resolveAssetUrl('src/writer.css');
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to load writer.css (${response.status})`);
    }
    cachedCss = await response.text();
    return cachedCss;
  }

  function shouldShowWriterOverlay() {
    if (!stateLoaded || currentState.mode !== 'writer') return false;
    if (!bridge.isOnXHost()) return true;
    return bridge.isHomePath(window.location.pathname) && bridge.isLoggedInOnX();
  }

  function removeReturnPill() {
    if (returnPillEl) {
      returnPillEl.remove();
      returnPillEl = null;
    }
  }

  function setReturnPillLabel(text) {
    if (returnPillEl) returnPillEl.shadowRoot.querySelector('span').textContent = text;
  }

  function ensureReturnPill() {
    if (!bridge.isOnXHost()) return;
    if (shouldShowWriterOverlay() || !bridge.isLoggedInOnX()) {
      removeReturnPill();
      return;
    }

    if (returnPillEl) {
      if (stateLoaded) setReturnPillLabel('Twitta');
      return;
    }
    returnPillEl = document.createElement('div');
    returnPillEl.id = 'x-writer-return-host';

    const shadow = returnPillEl.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        button {
          all: unset;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          gap: 7px;
          height: 36px;
          padding: 0 14px;
          border-radius: 999px;
          background: rgba(16, 16, 19, 0.88);
          backdrop-filter: blur(16px);
          border: 1px solid rgba(255, 255, 255, 0.16);
          color: #f4f4f5;
          font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
          font-size: 13px;
          font-weight: 500;
          box-shadow: 0 10px 28px rgba(0, 0, 0, 0.42);
          transition: background 140ms ease, transform 140ms ease;
        }
        button:hover {
          background: rgba(28, 28, 33, 0.96);
          transform: translateY(-1px);
        }
      </style>
      <button type="button" title="Return to Twitta">
        ${icons.brandBird}
        <span>Twitta</span>
      </button>
    `;

    shadow.querySelector('button').addEventListener('click', async () => {
      try {
        if (!(await loadSavedState())) throw new Error('No saved state');
        if (currentState.mode !== 'writer') {
          currentState = await storage.updateState((prev) => ({ ...prev, mode: 'writer' }));
        }
      } catch {
        setReturnPillLabel('Drafts did not load. Try again');
        return;
      }
      if (!bridge.isHomePath(window.location.pathname)) {
        const homeLink = document.querySelector('a[data-testid="AppTabBar_Home_Link"]');
        if (homeLink) {
          homeLink.click();
        } else {
          window.location.assign('https://x.com/home');
        }
      }
      await syncOverlay();
    });

    (document.body || document.documentElement).appendChild(returnPillEl);
  }

  async function loadStoredCustomMedia() {
    if (!mediaStore) return null;
    const record = await mediaStore.loadCustomMedia();
    if (!record || !record.blob) return null;
    return {
      url: URL.createObjectURL(record.blob),
      kind: record.kind || 'image',
      isObjectUrl: true
    };
  }

  function releaseCustomMedia() {
    if (customMedia && customMedia.isObjectUrl && customMedia.url) {
      URL.revokeObjectURL(customMedia.url);
    }
    customMedia = null;
  }

  function unmountOverlay() {
    mountToken += 1;
    bridge.cleanupNativeLayer();
    document.documentElement.classList.remove('x-writer-active');
    if (writerApp) {
      writerApp.destroy();
      writerApp = null;
      customMedia = null;
    } else {
      releaseCustomMedia();
    }
    if (hostEl) {
      hostEl.remove();
      hostEl = null;
    }
    // Defensive cleanup in case of any stale node
    const stale = document.getElementById('x-writer-host');
    if (stale) stale.remove();
  }

  async function mountOverlay() {
    const token = ++mountToken;
    removeReturnPill();

    if (writerApp && hostEl && document.contains(hostEl)) {
      document.documentElement.classList.add('x-writer-active');
      writerApp.updateState(currentState, customWallpaperUrl, customMedia);
      return;
    }

    let cssText;
    try {
      cssText = await loadWriterCss();
    } catch {
      document.documentElement.classList.remove('x-writer-active');
      return;
    }

    // Abort quietly if a newer mount or unmount superseded this async load
    if (token !== mountToken) return;
    if (!shouldShowWriterOverlay()) {
      document.documentElement.classList.remove('x-writer-active');
      return;
    }

    if (currentState.wallpaperId === 'custom' && !customMedia) {
      customMedia = await loadStoredCustomMedia();
    }
    if (token !== mountToken) {
      releaseCustomMedia();
      return;
    }

    const existingStale = document.getElementById('x-writer-host');
    if (existingStale) existingStale.remove();

    document.documentElement.classList.add('x-writer-active');
    hostEl = document.createElement('div');
    hostEl.id = 'x-writer-host';
    (document.body || document.documentElement).appendChild(hostEl);

    writerApp = ui.createWriterApp({
      mountNode: hostEl,
      cssText,
      initialState: currentState,
      initialCustomWallpaper: customWallpaperUrl,
      initialCustomMedia: customMedia,
      bridge,
      onSaveCustomWallpaper: async (dataUrl) => {
        const saved = await storage.saveCustomWallpaper(dataUrl);
        customWallpaperUrl = saved;
        return saved;
      },
      onSaveCustomMedia: async (file) => {
        if (!mediaStore) throw new Error('Media storage unavailable.');
        const record = await mediaStore.saveCustomMedia(file);
        const nextMedia = {
          url: URL.createObjectURL(record.blob),
          kind: record.kind,
          isObjectUrl: true
        };
        customMedia = nextMedia;
        return nextMedia;
      },
      onClearCustomMedia: async () => {
        customMedia = null;
        if (mediaStore) await mediaStore.clearCustomMedia();
      },
      onStateChange: async (nextState) => {
        const modeChanged = nextState.mode !== currentState.mode;
        const saved = await storage.saveState(nextState);
        currentState = saved;
        if (modeChanged) {
          await syncOverlay();
        }
        return saved;
      }
    });
  }

  async function syncOverlay() {
    if (shouldShowWriterOverlay()) {
      await mountOverlay();
    } else {
      unmountOverlay();
      ensureReturnPill();
    }
  }

  async function syncHandleAndProfilePosts() {
    if (!bridge.isOnXHost()) return;
    const detected = bridge.detectLoggedInHandle();
    const handle = detected || currentState.userHandle;
    if (!handle) return;

    const scraped = bridge.scrapeOwnPostsFromDOM(handle);
    if (!detected && scraped.length === 0) return;

    try {
      const updated = await storage.updateState((latest) => {
        const resolvedHandle = detected || latest.userHandle;
        const merged = scraped.length > 0
          ? storage.mergePosts(latest.posts, scraped, resolvedHandle)
          : latest.posts;
        const handleChanged = resolvedHandle !== latest.userHandle;
        const postsChanged =
          merged.length !== (latest.posts || []).length ||
          merged[0]?.id !== latest.posts?.[0]?.id;
        if (!handleChanged && !postsChanged) return null;
        return { ...latest, userHandle: resolvedHandle, posts: merged };
      });
      currentState = updated;
      if (writerApp) writerApp.updateState(currentState, customWallpaperUrl);
    } catch {
      // Ignore transient storage errors on background sync
    }
  }

  // Passive GraphQL events from MAIN-world page-bridge.js
  window.addEventListener('x-writer:posts-captured', async (event) => {
    const incoming = event?.detail?.tweets;
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    const handle = bridge.detectLoggedInHandle() || currentState.userHandle;
    if (!handle) return;

    try {
      const updated = await storage.updateState((latest) => {
        const resolvedHandle = bridge.detectLoggedInHandle() || latest.userHandle;
        if (!resolvedHandle) return null;
        const merged = storage.mergePosts(latest.posts, incoming, resolvedHandle);
        return { ...latest, userHandle: resolvedHandle, posts: merged };
      });
      currentState = updated;
      if (writerApp) writerApp.updateState(currentState, customWallpaperUrl);
    } catch {
      // Ignore background capture storage errors
    }
  });

  window.addEventListener('x-writer:tweet-created', async (event) => {
    const post = event?.detail;
    if (!post || !post.id || post.scheduled) return;
    const handle = bridge.detectLoggedInHandle() || currentState.userHandle;
    if (!handle) return;

    try {
      const updated = await storage.updateState((latest) => {
        const resolvedHandle = bridge.detectLoggedInHandle() || latest.userHandle;
        if (!resolvedHandle) return null;
        const merged = storage.mergePosts(latest.posts, [post], resolvedHandle);
        return { ...latest, userHandle: resolvedHandle, posts: merged };
      });
      currentState = updated;
      if (writerApp) writerApp.updateState(currentState, customWallpaperUrl);
    } catch {
      // Ignore background capture storage errors
    }
  });

  function watchRouteChanges() {
    const check = () => {
      if (window.location.pathname !== lastPath) {
        lastPath = window.location.pathname;
        syncOverlay();
        setTimeout(syncHandleAndProfilePosts, 900);
      } else if (!stateLoaded) {
        ensureReturnPill();
      } else if (
        bridge.isOnXHost() &&
        currentState.mode === 'writer' &&
        bridge.isHomePath(window.location.pathname) &&
        !writerApp &&
        bridge.isLoggedInOnX()
      ) {
        // Logged-in marker appeared after SPA hydration on `/`
        syncOverlay();
      }
    };

    window.addEventListener('popstate', check);
    setInterval(check, 400);
  }

  function isEventInsideWriter(event) {
    if (!hostEl || !document.contains(hostEl)) return false;
    if (event.target === hostEl) return true;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    return path.includes(hostEl);
  }

  // Register at document_start before X attaches its own window/document capture hotkey listeners
  function interceptWriterKeys(event) {
    if (!isEventInsideWriter(event)) return;
    if (event.type === 'keydown' && writerApp && typeof writerApp.handleKeyDown === 'function') {
      writerApp.handleKeyDown(event);
    }
    event.stopImmediatePropagation();
  }

  window.addEventListener('keydown', interceptWriterKeys, true);
  window.addEventListener('keypress', interceptWriterKeys, true);
  window.addEventListener('keyup', interceptWriterKeys, true);

  async function init() {
    storage.subscribeState(async (nextState) => {
      currentState = nextState;
      stateLoaded = true;
      if (nextState.wallpaperId === 'custom') {
        customWallpaperUrl = await storage.loadCustomWallpaper();
        const prevMedia = customMedia;
        customMedia = await loadStoredCustomMedia();
        if (!writerApp && prevMedia && prevMedia.isObjectUrl && prevMedia.url) {
          URL.revokeObjectURL(prevMedia.url);
        }
      }
      await syncOverlay();
    });

    for (const delay of [0, 100, 300, 900]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (await loadSavedState()) break;
    }

    // Only apply pre-paint cover on explicit /home so logged-out / never flashes black
    if (
      stateLoaded &&
      currentState.mode === 'writer' &&
      window.location.pathname.replace(/\/+$/, '') === '/home'
    ) {
      document.documentElement.classList.add('x-writer-active');
    }

    const startMount = async () => {
      await syncOverlay();
      setTimeout(syncHandleAndProfilePosts, 1200);
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', startMount, { once: true });
    } else {
      await startMount();
    }

    watchRouteChanges();
  }

  init();
})();
