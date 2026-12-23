(() => {
  'use strict';

  const STORAGE_KEY = 'xWriterStateV1';
  const WALLPAPER_KEY = 'xWriterCustomWallpaperV1';

  const DEFAULT_WALLPAPERS = [
    {
      id: 'rainy-midnight',
      name: 'Rainy Midnight',
      type: 'asset',
      assetPath: 'assets/wallpapers/rainy-midnight.jpg',
      accent: '#e0672b',
      fallbackGradient:
        'radial-gradient(circle at 22% 58%, rgba(224,103,43,0.34), transparent 44%), linear-gradient(160deg, #16181f 0%, #0e1015 48%, #1d1512 100%)'
    },
    {
      id: 'sunlit-study',
      name: 'Sunlit Study',
      type: 'asset',
      assetPath: 'assets/wallpapers/sunlit-study.jpg',
      accent: '#d6994b',
      fallbackGradient:
        'radial-gradient(circle at 72% 34%, rgba(214,153,75,0.28), transparent 46%), linear-gradient(155deg, #1a1510 0%, #11100f 55%, #1e1812 100%)'
    },
    {
      id: 'rainy-veranda',
      name: 'Rainy Veranda',
      type: 'asset',
      assetPath: 'assets/wallpapers/rainy-veranda.jpg',
      accent: '#6f9a88',
      fallbackGradient:
        'radial-gradient(circle at 75% 42%, rgba(111,154,136,0.22), transparent 45%), linear-gradient(160deg, #101417 0%, #0c0f12 52%, #151412 100%)'
    },
    {
      id: 'minimal-night',
      name: 'Minimal Night',
      type: 'gradient',
      accent: '#8a8f98',
      fallbackGradient:
        'radial-gradient(circle at 50% 0%, rgba(255,255,255,0.06), transparent 55%), linear-gradient(180deg, #111214 0%, #09090b 100%)'
    }
  ];

  // Each pattern is one seamless SVG tile; `shade` tints the dim layer so light patterns stay warm
  const PATTERNS = [
    {
      id: 'pattern-gingham',
      name: 'Meadow Gingham',
      base: '#dce5cb',
      shade: '46, 62, 40',
      tile: [56, 56],
      art: '<g fill="#86a87f" fill-opacity=".5"><path d="M0 0h28v56H0z"/><path d="M0 0h56v28H0z"/></g>'
    },
    {
      id: 'pattern-waves',
      name: 'Sea Waves',
      base: '#24435d',
      shade: '10, 20, 32',
      tile: [96, 48],
      art: [[0, 0], [96, 0], [48, 24], [0, 48], [96, 48], [-48, 24], [144, 24], [48, 72], [-48, 72], [144, 72]]
        .sort((a, b) => a[1] - b[1])
        .map(
          ([x, y]) =>
            `<g transform="translate(${x} ${y})" fill="#24435d" stroke="#8dbac6" stroke-opacity=".62" stroke-width="2"><circle r="46"/><circle r="34"/><circle r="22"/><circle r="10"/></g>`
        )
        .join('')
    },
    {
      id: 'pattern-clouds',
      name: 'Soft Clouds',
      base: '#94c1d6',
      shade: '24, 52, 74',
      tile: [260, 180],
      art: [[62, 62, 1], [192, 152, 0.82]]
        .map(
          ([x, y, k]) =>
            `<path transform="translate(${x} ${y}) scale(${k})" fill="#eef5f1" d="M-46 18a16 16 0 0 1 3-31 25 25 0 0 1 46-9 19 19 0 0 1 30 14 14 14 0 0 1 7 26z"/>`
        )
        .join('')
    },
    {
      id: 'pattern-sprigs',
      name: 'Leaf Sprigs',
      base: '#2f4b3c',
      shade: '12, 24, 18',
      tile: [150, 150],
      art: [[38, 40, 18], [113, 115, -24]]
        .map(
          ([x, y, turn]) =>
            `<g transform="translate(${x} ${y}) rotate(${turn})" fill="#9ebd88"><path d="M0 27C1 9 1-7 0-23" fill="none" stroke="#9ebd88" stroke-width="2" stroke-linecap="round"/><path d="M0-35c6 6 6 12 0 17-6-5-6-11 0-17zM1-4c3-9 10-12 18-11-1 8-8 13-18 11zM-1 3c-3-9-10-12-18-11 1 8 8 13 18 11zM1 14c3-9 10-12 18-11-1 8-8 13-18 11zM-1 21c-3-9-10-12-18-11 1 8 8 13 18 11z"/></g>`
        )
        .join('') + '<g fill="#e3a06f"><circle cx="110" cy="38" r="4"/><circle cx="121" cy="44" r="3"/><circle cx="35" cy="114" r="4"/><circle cx="46" cy="108" r="3"/></g>'
    },
    {
      id: 'pattern-stars',
      name: 'Little Stars',
      base: '#262c4c',
      shade: '10, 12, 28',
      tile: [200, 200],
      art: '<g fill="#f2d796"><path d="M42 30q3 13 14 16-11 3-14 16-3-13-14-16 11-3 14-16zM146 122q3 13 14 16-11 3-14 16-3-13-14-16 11-3 14-16z"/><path d="M132 40q1.5 7 7 8.5-5.5 1.5-7 8.5-1.5-7-7-8.5 5.5-1.5 7-8.5zM52 140q1.5 7 7 8.5-5.5 1.5-7 8.5-1.5-7-7-8.5 5.5-1.5 7-8.5z"/><g fill-opacity=".65"><circle cx="92" cy="88" r="2"/><circle cx="184" cy="78" r="2"/><circle cx="96" cy="180" r="2"/><circle cx="12" cy="98" r="2"/></g></g>'
    },
    {
      id: 'pattern-stripes',
      name: 'Awning Stripes',
      base: '#eccfaa',
      shade: '74, 40, 26',
      tile: [88, 88],
      art: '<path fill="#d88f6c" fill-opacity=".72" d="M0 0h44v88H0z"/>'
    },
    {
      id: 'pattern-grid',
      name: 'Notebook Grid',
      base: '#efeadb',
      shade: '66, 58, 44',
      tile: [36, 36],
      art: '<path fill="none" stroke="#7fa3b3" stroke-opacity=".55" stroke-width="1.5" d="M0 18h36M18 0v36"/>'
    },
    {
      id: 'pattern-dots',
      name: 'Polka Dots',
      base: '#d99a96',
      shade: '66, 28, 32',
      tile: [64, 64],
      art: '<g fill="#f8e7d8"><circle cx="16" cy="16" r="7"/><circle cx="48" cy="48" r="7"/></g>'
    }
  ];

  function patternTileUrl({ base, tile: [width, height], art }) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><path fill="${base}" d="M0 0h${width}v${height}H0z"/>${art}</svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }

  for (const pattern of PATTERNS) {
    DEFAULT_WALLPAPERS.push({
      ...pattern,
      type: 'pattern',
      tileUrl: patternTileUrl(pattern),
      fallbackGradient: `linear-gradient(${pattern.base}, ${pattern.base})`
    });
  }

  const DEFAULT_THEMES = [
    { id: 'midnight', name: 'Midnight', mode: 'dark', swatch: '#141417', accent: '#ffffff' },
    { id: 'warm-paper', name: 'Warm Study', mode: 'dark', swatch: '#231912', accent: '#f3c892' },
    { id: 'matcha', name: 'Matcha Dusk', mode: 'dark', swatch: '#132018', accent: '#b7d9b3' },
    { id: 'indigo', name: 'Twilight', mode: 'dark', swatch: '#13182a', accent: '#b8c8ff' },
    { id: 'sakura', name: 'Sakura Night', mode: 'dark', swatch: '#221520', accent: '#f5b8cd' },
    { id: 'nordic', name: 'Nordic Slate', mode: 'dark', swatch: '#16202a', accent: '#8fd3e8' },
    { id: 'solarized', name: 'Solarized Ink', mode: 'dark', swatch: '#0b2933', accent: '#e5b567' },
    { id: 'oled', name: 'Obsidian OLED', mode: 'dark', swatch: '#000000', accent: '#ffffff' },
    { id: 'daylight', name: 'Daylight Paper', mode: 'light', swatch: '#f3ede3', accent: '#1c1917' },
    { id: 'cloud', name: 'Cloud White', mode: 'light', swatch: '#f6f7f9', accent: '#111113' }
  ];

  const DEFAULT_BRAND_ICONS = [
    { id: 'bird', name: 'Bird', iconKey: 'brandBird' },
    { id: 'cat', name: 'Cat', iconKey: 'brandCat' },
    { id: 'feather', name: 'Quill', iconKey: 'brandFeather' },
    { id: 'sprout', name: 'Sprout', iconKey: 'brandSprout' },
    { id: 'sparkle', name: 'Sparkle', iconKey: 'brandSparkle' },
    { id: 'moon', name: 'Moon', iconKey: 'brandMoon' }
  ];

  function resolveAutoScene(hour = new Date().getHours()) {
    if (hour >= 5 && hour < 16) return 'sunlit-study';
    if (hour >= 16 && hour < 20) return 'rainy-veranda';
    return 'rainy-midnight';
  }

  const DEFAULT_STATE = {
    mode: 'writer',
    themeId: 'midnight',
    brandIcon: 'bird',
    brandEmoji: '',
    sidebarCollapsed: false,
    zenMode: false,
    draftsOpen: true,
    postsOpen: true,
    showMyPosts: true,
    wallpaperId: 'rainy-midnight',
    autoScene: false,
    customWallpaperName: null,
    customWallpaperKind: null, // 'image' | 'video' | null
    wallpaperDim: 0.28,
    wallpaperBlur: 0,
    ambientMode: 'auto', // 'auto' | 'rain' | 'dust' | 'fireflies' | 'snow' | 'stars' | 'off'
    soundMode: 'off', // 'off' | 'rain' | 'fireplace' | 'room'
    soundVolume: 0.35,
    sprintMinutes: 15,
    sceneMotion: true,
    composerStyle: 'frosted', // 'frosted' | 'deep' | 'minimal' | 'solid'
    composerWidth: 'standard', // 'cozy' | 'standard' | 'wide'
    fontFamily: 'editorial', // 'editorial' | 'serif' | 'sans' | 'mono'
    fontSize: 'default', // 'compact' | 'default' | 'large'
    charCountMode: 'count', // 'off' | 'count' | 'remaining'
    dynamicGreeting: false,
    showFloatingActions: true,
    promptHeading: "What's on your mind today?",
    showCharCount: true,
    cmdEnterToPost: true,
    userHandle: null,
    composerScratch: '',
    drafts: [],
    posts: []
  };

  const recentLocalWriteNonces = new Set();

  function trackLocalNonce(nonce) {
    recentLocalWriteNonces.add(nonce);
    if (recentLocalWriteNonces.size > 20) {
      const oldest = recentLocalWriteNonces.values().next().value;
      recentLocalWriteNonces.delete(oldest);
    }
  }

  function hasChromeStorage() {
    return typeof chrome !== 'undefined' && Boolean(chrome.storage && chrome.storage.local);
  }

  function resolveAssetUrl(assetPath) {
    if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function') {
      return chrome.runtime.getURL(assetPath);
    }
    return assetPath;
  }

  function sanitizeXPostUrl(url, handle, id) {
    const cleanHandle =
      typeof handle === 'string' && /^[A-Za-z0-9_]{1,15}$/.test(handle.replace(/^@/, ''))
        ? handle.replace(/^@/, '')
        : null;
    const cleanId = typeof id === 'string' && /^\d+$/.test(id) ? id : null;
    if (cleanHandle && cleanId) {
      return `https://x.com/${cleanHandle}/status/${cleanId}`;
    }
    if (typeof url === 'string') {
      try {
        const parsed = new URL(url);
        const host = parsed.hostname.toLowerCase();
        if (parsed.protocol === 'https:' && (host === 'x.com' || host === 'twitter.com')) {
          return parsed.toString();
        }
      } catch {
        // Fall through
      }
    }
    return cleanId ? `https://x.com/i/status/${cleanId}` : null;
  }

  function normalizeLoadedState(raw) {
    return {
      ...DEFAULT_STATE,
      ...(raw && typeof raw === 'object' ? raw : {}),
      drafts: Array.isArray(raw?.drafts) ? raw.drafts : [],
      posts: Array.isArray(raw?.posts) ? raw.posts : []
    };
  }

  async function loadState() {
    let raw = null;
    if (hasChromeStorage()) {
      raw = await new Promise((resolve, reject) => {
        try {
          chrome.storage.local.get([STORAGE_KEY], (result) => {
            if (chrome.runtime?.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
            } else {
              resolve(result ? result[STORAGE_KEY] : null);
            }
          });
        } catch (err) {
          reject(err);
        }
      });
    } else {
      try {
        const stored = window.localStorage.getItem(STORAGE_KEY);
        raw = stored ? JSON.parse(stored) : null;
      } catch {
        raw = null;
      }
    }

    return normalizeLoadedState(raw);
  }

  async function saveState(nextState) {
    const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const sanitized = {
      ...DEFAULT_STATE,
      ...nextState,
      drafts: Array.isArray(nextState.drafts) ? nextState.drafts : [],
      posts: Array.isArray(nextState.posts) ? nextState.posts.slice(0, 60) : [],
      __writeNonce: nonce
    };
    // Keep custom wallpaper binary out of the main state blob
    delete sanitized.customWallpaperDataUrl;

    trackLocalNonce(nonce);

    if (hasChromeStorage()) {
      await new Promise((resolve, reject) => {
        try {
          chrome.storage.local.set({ [STORAGE_KEY]: sanitized }, () => {
            if (chrome.runtime?.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
            } else {
              resolve();
            }
          });
        } catch (err) {
          reject(err);
        }
      });
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
    }

    return sanitized;
  }

  // Atomic read-modify-write helper to avoid overwriting concurrent changes from popup or other tabs
  async function updateState(mutator) {
    const latest = await loadState();
    const updated = mutator(latest);
    if (!updated) return latest;
    return saveState(updated);
  }

  async function loadCustomWallpaper() {
    if (hasChromeStorage()) {
      return new Promise((resolve) => {
        try {
          chrome.storage.local.get([WALLPAPER_KEY], (result) => {
            if (chrome.runtime?.lastError) {
              resolve(null);
            } else {
              const val = result?.[WALLPAPER_KEY];
              resolve(typeof val === 'string' && val.startsWith('data:image/') ? val : null);
            }
          });
        } catch {
          resolve(null);
        }
      });
    }
    try {
      const val = window.localStorage.getItem(WALLPAPER_KEY);
      return typeof val === 'string' && val.startsWith('data:image/') ? val : null;
    } catch {
      return null;
    }
  }

  async function saveCustomWallpaper(dataUrl) {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      throw new Error('Invalid image format.');
    }
    if (dataUrl.length > 4_000_000) {
      throw new Error('Image is too large after compression.');
    }

    if (hasChromeStorage()) {
      await new Promise((resolve, reject) => {
        try {
          chrome.storage.local.set({ [WALLPAPER_KEY]: dataUrl }, () => {
            if (chrome.runtime?.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
            } else {
              resolve();
            }
          });
        } catch (err) {
          reject(err);
        }
      });
    } else {
      window.localStorage.setItem(WALLPAPER_KEY, dataUrl);
    }
    return dataUrl;
  }

  function subscribeState(listener) {
    if (hasChromeStorage() && chrome.storage.onChanged) {
      const handler = (changes, areaName) => {
        if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
        const next = changes[STORAGE_KEY].newValue;
        if (!next) return;
        // Ignore echoes of this tab's own recent writes to avoid dropping focus or rolling back rapid edits
        if (next.__writeNonce && recentLocalWriteNonces.has(next.__writeNonce)) return;
        listener(normalizeLoadedState(next));
      };
      chrome.storage.onChanged.addListener(handler);
      return () => chrome.storage.onChanged.removeListener(handler);
    }

    const storageHandler = (event) => {
      if (event.key !== STORAGE_KEY || !event.newValue) return;
      try {
        const parsed = JSON.parse(event.newValue);
        if (parsed.__writeNonce && recentLocalWriteNonces.has(parsed.__writeNonce)) return;
        listener(normalizeLoadedState(parsed));
      } catch {
        // Ignore invalid JSON
      }
    };
    window.addEventListener('storage', storageHandler);
    return () => window.removeEventListener('storage', storageHandler);
  }

  function mergePosts(existingPosts, incomingPosts, ownHandle) {
    const normalizedHandle =
      typeof ownHandle === 'string' && ownHandle.trim()
        ? ownHandle.replace(/^@/, '').toLowerCase()
        : null;

    const map = new Map();
    for (const post of existingPosts || []) {
      if (post && post.id) map.set(String(post.id), post);
    }

    // Fail closed: require a known handle before merging external timeline captures
    if (!normalizedHandle) {
      return Array.from(map.values());
    }

    for (const post of incomingPosts || []) {
      if (!post || !post.id || !post.text) continue;
      if (!post.screenName || typeof post.screenName !== 'string') continue;
      if (post.screenName.replace(/^@/, '').toLowerCase() !== normalizedHandle) {
        continue;
      }

      const id = String(post.id);
      const prev = map.get(id);
      const incomingText = String(post.text).trim();
      // Preserve longer text so truncated DOM scrapes never overwrite full NoteTweet API text
      const chosenText =
        prev && typeof prev.text === 'string' && prev.text.length > incomingText.length
          ? prev.text
          : incomingText;

      const cleanHandle = post.screenName.replace(/^@/, '');
      map.set(id, {
        id,
        text: chosenText,
        createdAt: prev?.createdAt || post.createdAt || new Date().toISOString(),
        screenName: cleanHandle,
        url: sanitizeXPostUrl(post.url, cleanHandle, id)
      });
    }

    return Array.from(map.values())
      .sort((a, b) => {
        const ta = Date.parse(a.createdAt) || 0;
        const tb = Date.parse(b.createdAt) || 0;
        if (tb !== ta) return tb - ta;
        if (b.id.length !== a.id.length) return b.id.length - a.id.length;
        return b.id.localeCompare(a.id);
      })
      .slice(0, 50);
  }

  window.XWriterStorage = {
    STORAGE_KEY,
    WALLPAPER_KEY,
    DEFAULT_STATE,
    DEFAULT_THEMES,
    DEFAULT_BRAND_ICONS,
    DEFAULT_WALLPAPERS,
    resolveAutoScene,
    resolveAssetUrl,
    sanitizeXPostUrl,
    loadState,
    saveState,
    updateState,
    loadCustomWallpaper,
    saveCustomWallpaper,
    subscribeState,
    mergePosts
  };
})();
