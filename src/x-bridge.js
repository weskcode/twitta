(() => {
  'use strict';

  const ATTACHMENTS = '[data-testid="attachments"]';
  const REMOVE_MEDIA = `${ATTACHMENTS} [aria-label="Remove media"]`;
  const X_TEXT_LIMIT = 280;
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let filesLeftInX = [];
  let mediaFromTwitta = [];
  let textAcceptedByX = null;
  let isPosting = false;

  function isOnXHost() {
    const host = window.location.hostname.toLowerCase();
    return host === 'x.com' || host.endsWith('.x.com') || host === 'twitter.com' || host.endsWith('.twitter.com');
  }

  function isHomePath(pathname = window.location.pathname) {
    const clean = (pathname || '/').replace(/\/+$/, '') || '/';
    return clean === '/' || clean === '/home';
  }

  function isLoggedInOnX() {
    if (!isOnXHost()) return true;
    if (window.location.pathname.replace(/\/+$/, '') === '/home') return true;
    return Boolean(
      document.querySelector(
        'a[data-testid="AppTabBar_Home_Link"], a[data-testid="AppTabBar_Profile_Link"], [data-testid="SideNav_AccountSwitcher_Button"]'
      )
    );
  }

  function detectLoggedInHandle() {
    const profileLink = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    if (profileLink) {
      const href = profileLink.getAttribute('href') || '';
      const match = href.match(/^\/([A-Za-z0-9_]{1,15})(?:\/|$)/);
      if (match) return match[1];
    }

    const accountButton = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    if (accountButton) {
      const match = (accountButton.textContent || '').match(/@([A-Za-z0-9_]{1,15})/);
      if (match) return match[1];
    }

    return null;
  }

  function normalizeComposerText(value) {
    return String(value || '')
      .replace(/\r\n/g, '\n')
      .replace(/\n{2,}/g, '\n')
      .trim();
  }

  // X counts every link as 23, and emoji or wide characters such as CJK as 2
  function countXCharacters(value) {
    const text = String(value || '').normalize('NFC');
    const withoutLinks = text.replace(/https?:\/\/[!-~]*[\w/#=&~+-]/gi, '');
    let count = (text.match(/https?:\/\/[!-~]*[\w/#=&~+-]/gi) || []).length * 23;
    for (const { segment } of segmenter.segment(withoutLinks)) {
      if (/\p{Emoji_Presentation}|\ufe0f|\u20e3/u.test(segment)) {
        count += 2;
        continue;
      }
      for (const char of segment) {
        count += /[\0-\u10ff\u2000-\u200d\u2010-\u201f\u2032-\u2037]/.test(char) ? 1 : 2;
      }
    }
    return count;
  }

  function tooLongError(text) {
    const count = countXCharacters(text);
    if (count <= X_TEXT_LIMIT) return null;
    return `Too long for X: ${count} characters. The limit is ${X_TEXT_LIMIT} without Premium.`;
  }

  function scrapeOwnPostsFromDOM(handle) {
    if (!handle) return [];
    const normalized = handle.toLowerCase();
    const pathLower = window.location.pathname.toLowerCase();
    if (!pathLower.startsWith(`/${normalized}`)) {
      return [];
    }

    const articles = document.querySelectorAll('article[data-testid="tweet"]');
    const results = [];
    const seen = new Set();

    for (const article of articles) {
      const socialContext = article.querySelector('[data-testid="socialContext"]');
      if (socialContext && /reposted|retweeted/i.test(socialContext.textContent || '')) {
        continue;
      }

      const statusLink = article.querySelector(`a[href*="/${handle}/status/"], a[href*="/status/"]`);
      const href = statusLink?.getAttribute('href') || '';
      const idMatch = href.match(/^\/([A-Za-z0-9_]+)\/status\/(\d+)/i);
      if (!idMatch) continue;
      if (idMatch[1].toLowerCase() !== normalized) continue;

      const id = idMatch[2];
      if (seen.has(id)) continue;

      const textEl = article.querySelector('[data-testid="tweetText"]');
      const text = (textEl?.innerText || textEl?.textContent || '').trim();
      if (!text) continue;

      const timeEl = article.querySelector('time');
      const createdAt = timeEl?.getAttribute('datetime') || new Date().toISOString();

      seen.add(id);
      results.push({
        id,
        text,
        createdAt,
        screenName: handle,
        url: `https://x.com/${handle}/status/${id}`
      });
    }

    return results;
  }

  function waitForSelector(selector, timeoutMs = 4000) {
    return new Promise((resolve) => {
      const existing = document.querySelector(selector);
      if (existing) {
        resolve(existing);
        return;
      }

      const observer = new MutationObserver(() => {
        const found = document.querySelector(selector);
        if (found) {
          observer.disconnect();
          clearTimeout(timer);
          resolve(found);
        }
      });

      observer.observe(document.documentElement, { childList: true, subtree: true });
      const timer = setTimeout(() => {
        observer.disconnect();
        resolve(document.querySelector(selector));
      }, timeoutMs);
    });
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function setNativeInputValue(input, value) {
    const prototype = Object.getPrototypeOf(input);
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
    if (descriptor && descriptor.set) {
      descriptor.set.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function ensureNativeComposer() {
    let textarea = document.querySelector('[data-testid="tweetTextarea_0"]');
    if (textarea) return { textarea, isModal: false };

    const composeTrigger = document.querySelector('[data-testid="SideNav_NewTweet_Button"]');
    if (composeTrigger) {
      composeTrigger.click();
      textarea = await waitForSelector('[data-testid="tweetTextarea_0"]', 3500);
      if (textarea) return { textarea, isModal: true };
    }

    return { textarea: null, isModal: false };
  }

  function closeNativeComposeModal() {
    const closeBtn = document.querySelector('[role="dialog"] [data-testid="app-bar-close"]');
    if (closeBtn) {
      closeBtn.click();
    }
  }

  async function replaceDraftJsText(textarea, text) {
    const expected = normalizeComposerText(text);
    textarea.focus();
    await delay(40);

    const selection = window.getSelection();
    if (selection) {
      const range = document.createRange();
      range.selectNodeContents(textarea);
      selection.removeAllRanges();
      selection.addRange(range);
    }

    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/plain', text);

    const pasteEvent = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dataTransfer
    });

    textarea.dispatchEvent(pasteEvent);
    await delay(100);

    const afterPaste = normalizeComposerText(textarea.innerText || textarea.textContent || '');
    if (afterPaste === expected) return true;

    // Fallback for Draft.js builds that ignore synthetic ClipboardEvent
    textarea.focus();
    document.execCommand('selectAll', false);
    document.execCommand('insertText', false, text);
    await delay(100);

    const afterFallback = normalizeComposerText(textarea.innerText || textarea.textContent || '');
    return afterFallback === expected;
  }

  // After a failed post, X's composer still holds the files that Twitta attached
  async function clearFilesLeftInX() {
    for (let i = 0; i < filesLeftInX.length; i += 1) {
      document.querySelector(REMOVE_MEDIA)?.click();
      await delay(150);
    }
    if (document.querySelector(ATTACHMENTS)) return false;
    filesLeftInX = [];
    return true;
  }

  async function attachMediaFilesToX(files) {
    const fileInput = document.querySelector('input[data-testid="fileInput"]');
    if (!fileInput) return false;

    const dt = new DataTransfer();
    for (const file of files) {
      dt.items.add(file);
    }
    fileInput.files = dt.files;
    filesLeftInX = files;
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));

    const attachments = await waitForSelector(ATTACHMENTS, 10000);
    await delay(250);
    mediaFromTwitta = attachments ? [...document.querySelectorAll(REMOVE_MEDIA)] : [];
    return Boolean(attachments);
  }

  async function applyPollToX(poll) {
    if (!poll || !poll.enabled) return true;
    const validChoices = (poll.choices || []).map((c) => c.trim()).filter(Boolean);
    if (validChoices.length < 2) return true;

    let choice1 = document.querySelector('input[name="Choice1"]');
    if (!choice1) {
      const pollBtn = document.querySelector('[data-testid="createPollButton"]');
      if (!pollBtn) return false;
      pollBtn.click();
      choice1 = await waitForSelector('input[name="Choice1"]', 2500);
      if (!choice1) return false;
    }

    for (let i = 0; i < validChoices.length; i += 1) {
      let input = document.querySelector(`input[name="Choice${i + 1}"]`);
      if (!input && i >= 2) {
        const addBtn = document.querySelector('[data-testid="addPollChoice"]');
        if (addBtn) {
          addBtn.click();
          input = await waitForSelector(`input[name="Choice${i + 1}"]`, 1500);
        }
      }
      if (input) {
        setNativeInputValue(input, validChoices[i]);
      }
    }

    if (poll.days != null) {
      const daysSelect = document.querySelector('select[data-testid="selectPollDays"]');
      if (daysSelect) setNativeInputValue(daysSelect, String(poll.days));
    }

    await delay(80);
    return true;
  }

  async function applyReplyRestrictionToX(audience) {
    if (!audience || audience === 'everyone') return;
    const trigger = document.querySelector('[data-testid="replyRestrictionButton"], [aria-label*="can reply"]');
    if (!trigger) return;

    const labels = {
      following: /accounts you follow/i,
      verified: /verified accounts/i,
      mentioned: /only accounts you mention/i
    };
    const matcher = labels[audience];
    if (!matcher) return;

    trigger.click();
    await delay(140);
    const items = document.querySelectorAll('[role="menuitem"]');
    for (const item of items) {
      if (matcher.test(item.textContent || '')) {
        item.click();
        await delay(80);
        return;
      }
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }

  function findEnabledPostButton() {
    const candidates = [
      document.querySelector('[data-testid="tweetButtonInline"]'),
      document.querySelector('[data-testid="tweetButton"]')
    ].filter(Boolean);

    for (const btn of candidates) {
      if (!btn.disabled && btn.getAttribute('aria-disabled') !== 'true') {
        return btn;
      }
    }
    return null;
  }

  async function waitForEnabledPostButton(timeoutMs, needsMedia = false) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (needsMedia && !document.querySelector(ATTACHMENTS)) return null;
      const btn = findEnabledPostButton();
      if (btn) return btn;
      await delay(100);
    }
    return null;
  }

  let nativeLayerObserver = null;
  let nativeLayerTimeout = null;

  function cleanupNativeLayer() {
    document.documentElement.classList.remove('x-writer-native-layer-open');
    if (nativeLayerObserver) {
      nativeLayerObserver.disconnect();
      nativeLayerObserver = null;
    }
    if (nativeLayerTimeout) {
      clearTimeout(nativeLayerTimeout);
      nativeLayerTimeout = null;
    }
  }

  function hasActiveNativeOverlay(layers) {
    if (!layers) return false;
    return Boolean(
      layers.querySelector('[role="dialog"], [data-testid="mask"], [data-testid="Dropdown"]')
    );
  }

  function revealNativeLayerUntilClosed() {
    const layers = document.getElementById('layers');
    if (!layers) return;

    cleanupNativeLayer();
    document.documentElement.classList.add('x-writer-native-layer-open');

    const checkClosed = () => {
      if (!hasActiveNativeOverlay(layers)) {
        cleanupNativeLayer();
      }
    };

    nativeLayerObserver = new MutationObserver(() => {
      setTimeout(checkClosed, 90);
    });
    nativeLayerObserver.observe(layers, { childList: true, subtree: true });

    // If the click did not open any dialog within 1.5s, clear the layer boost so it never sticks
    nativeLayerTimeout = setTimeout(() => {
      if (!hasActiveNativeOverlay(layers)) {
        cleanupNativeLayer();
      }
    }, 1500);
  }

  async function openNativeTool(toolName) {
    if (!isOnXHost()) {
      return { ok: false, reason: 'preview-mode' };
    }

    await ensureNativeComposer();

    const selectorMap = {
      gif: '[data-testid="gifSearchButton"]',
      schedule: '[data-testid="scheduleOption"]',
      location: '[data-testid="geoButton"]',
      media: 'input[data-testid="fileInput"]'
    };

    const selector = selectorMap[toolName];
    if (!selector) return { ok: false, reason: 'unknown-tool' };

    const target = document.querySelector(selector);
    if (!target) return { ok: false, reason: 'control-not-found' };

    if (toolName !== 'media') {
      revealNativeLayerUntilClosed();
    }
    target.click();
    return { ok: true };
  }

  async function publishPost(post) {
    if (isPosting) return { ok: false, error: 'Still posting to X. Wait until it finishes.' };
    isPosting = true;
    try {
      return await postThroughX(post);
    } finally {
      isPosting = false;
    }
  }

  async function postThroughX({ text, files = [], poll = null, audience = 'everyone' }) {
    if (!isOnXHost()) {
      await delay(260);
      return {
        ok: true,
        simulated: true,
        post: {
          id: String(Date.now()),
          text: text.trim(),
          createdAt: new Date().toISOString(),
          screenName: 'writer',
          url: 'https://x.com/writer/status/' + Date.now()
        }
      };
    }

    const { textarea, isModal } = await ensureNativeComposer();
    if (!textarea) {
      return {
        ok: false,
        error: 'Could not find X composer on this page. Reload x.com/home and try again.'
      };
    }

    if (!document.querySelector(ATTACHMENTS)) filesLeftInX = [];
    const mediaInX = [...document.querySelectorAll(REMOVE_MEDIA)];
    const isTwittaMedia =
      mediaInX.length === filesLeftInX.length && mediaInX.every((item, i) => item === mediaFromTwitta[i]);
    const alreadyAttached =
      isTwittaMedia &&
      files.length > 0 &&
      files.length === filesLeftInX.length &&
      files.every((file, i) => file === filesLeftInX[i]) &&
      (text === textAcceptedByX || !tooLongError(text));
    if (filesLeftInX.length > 0 && !alreadyAttached && !(isTwittaMedia && (await clearFilesLeftInX()))) {
      if (isModal) closeNativeComposeModal();
      return {
        ok: false,
        error: 'X still holds media from your last try. Reload the page, then post again. Your text was kept.'
      };
    }

    if (files.length > 0 && !alreadyAttached && document.querySelector(ATTACHMENTS)) {
      if (isModal) closeNativeComposeModal();
      return {
        ok: false,
        error: 'X already holds media that you added there. Post it alone, or remove it in Standard mode first.'
      };
    }

    if (text.trim() || normalizeComposerText(textarea.innerText)) {
      const synced = await replaceDraftJsText(textarea, text);
      if (!synced) {
        if (isModal) closeNativeComposeModal();
        return {
          ok: false,
          error: 'Could not sync your text into X safely. Your draft was kept.'
        };
      }
    }

    // With text alone in the composer, a disabled button means that X refuses the text
    const canCheckText = Boolean(text.trim()) && !document.querySelector(ATTACHMENTS);
    if (canCheckText && !(await waitForEnabledPostButton(4500))) {
      if (isModal) closeNativeComposeModal();
      return {
        ok: false,
        error: tooLongError(text) || 'X did not accept this text. Reload the page and try again. Your text was kept.'
      };
    }

    if (canCheckText) textAcceptedByX = text;

    if (files.length > 0 && !alreadyAttached) {
      const attached = await attachMediaFilesToX(files);
      if (!attached) {
        if (isModal) closeNativeComposeModal();
        return {
          ok: false,
          error: 'X did not take your media, so nothing was posted. Your text was kept.'
        };
      }
    }

    if (poll && poll.enabled) {
      const pollOk = await applyPollToX(poll);
      if (!pollOk) {
        if (isModal) closeNativeComposeModal();
        return {
          ok: false,
          error: 'Could not attach poll to X composer. Your draft was kept.'
        };
      }
    }

    if (audience && audience !== 'everyone') {
      await applyReplyRestrictionToX(audience);
    }

    const hasMedia = Boolean(document.querySelector(ATTACHMENTS));
    const hasVideo = files.some((file) => file.type.startsWith('video/'));
    const postButton = await waitForEnabledPostButton(
      hasVideo ? 300000 : hasMedia ? 60000 : 4500,
      files.length > 0
    );
    if (files.length > 0) mediaFromTwitta = [...document.querySelectorAll(REMOVE_MEDIA)];
    if (!postButton) {
      let error = 'X kept its Post button off. Reload the page and try again. Your text was kept.';
      if (files.length > 0 && !document.querySelector(ATTACHMENTS)) {
        error = 'X removed your media, so nothing was posted. Try another file. Your text was kept.';
      } else if (text !== textAcceptedByX && tooLongError(text)) {
        error = tooLongError(text);
      } else if (hasMedia) {
        error = 'X did not finish the media upload in time. Post again to keep waiting. Your text was kept.';
      }
      if (isModal) closeNativeComposeModal();
      return { ok: false, error };
    }

    let capturedTweet = null;
    let capturedError = null;
    const onCreated = (event) => {
      if (event?.detail) capturedTweet = event.detail;
    };
    const onError = (event) => {
      capturedError = event?.detail?.message || 'X rejected this post.';
    };

    window.addEventListener('x-writer:tweet-created', onCreated, { once: true });
    window.addEventListener('x-writer:tweet-error', onError, { once: true });

    postButton.click();

    const start = Date.now();
    while (Date.now() - start < (hasMedia ? 60000 : 8000)) {
      if (capturedTweet || capturedError) break;
      await delay(120);
    }

    window.removeEventListener('x-writer:tweet-created', onCreated);
    window.removeEventListener('x-writer:tweet-error', onError);

    if (capturedError) {
      if (isModal) closeNativeComposeModal();
      return { ok: false, error: capturedError };
    }

    if (capturedTweet) {
      filesLeftInX = [];
      return {
        ok: true,
        scheduled: Boolean(capturedTweet.scheduled),
        post: capturedTweet.scheduled ? null : capturedTweet
      };
    }

    // Do not fake success on timeout — preserve user's text unless X confirmed it
    if (isModal) closeNativeComposeModal();
    return {
      ok: false,
      error: 'X did not confirm the post. Check your profile before you post again. Your text was kept.'
    };
  }

  function navigateToProfile(handle) {
    if (!isOnXHost()) return { ok: false, reason: 'preview-mode' };
    const resolved = handle || detectLoggedInHandle();
    const profileLink = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    if (profileLink) {
      profileLink.click();
      return { ok: true };
    }
    if (resolved) {
      window.location.assign(`https://x.com/${resolved}`);
      return { ok: true };
    }
    return { ok: false, reason: 'no-handle' };
  }

  function openGrok() {
    if (!isOnXHost()) return { ok: false, reason: 'preview-mode' };
    const grokNavLink = document.querySelector('a[href="/i/grok"]');
    if (grokNavLink) {
      grokNavLink.click();
      return { ok: true, mode: 'route' };
    }
    window.location.assign('https://x.com/i/grok');
    return { ok: true, mode: 'navigate' };
  }

  function openMessages() {
    if (!isOnXHost()) return { ok: false, reason: 'preview-mode' };
    const dmNavLink = document.querySelector('a[data-testid="AppTabBar_DirectMessage_Link"], a[href="/messages"]');
    if (dmNavLink) {
      dmNavLink.click();
      return { ok: true, mode: 'route' };
    }
    window.location.assign('https://x.com/messages');
    return { ok: true, mode: 'navigate' };
  }

  function searchOnX(query) {
    const trimmed = (query || '').trim();
    if (!trimmed) return;
    const url = `https://x.com/search?q=${encodeURIComponent(trimmed)}&src=typed_query`;
    if (isOnXHost()) {
      window.open(url, '_blank', 'noopener');
    }
  }

  window.XWriterBridge = {
    isOnXHost,
    isHomePath,
    isLoggedInOnX,
    detectLoggedInHandle,
    normalizeComposerText,
    countXCharacters,
    scrapeOwnPostsFromDOM,
    publishPost,
    openNativeTool,
    cleanupNativeLayer,
    navigateToProfile,
    openGrok,
    openMessages,
    searchOnX
  };
})();
