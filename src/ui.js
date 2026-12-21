(() => {
  'use strict';

  const EMOJIS = [
    '😀', '😅', '😂', '🥹', '😍', '🤔', '😎', '🤯',
    '🔥', '✨', '💡', '🚀', '💻', '🎨', '🎧', '☕',
    '🌙', '🌧️', '☀️', '🌿', '🐱', '🫶', '👏', '🙏',
    '💯', '⚡', '🎯', '📌', '🧵', '👀', '🫡', '🎉'
  ];

  const AUDIENCE_OPTIONS = [
    { id: 'everyone', label: 'Everyone can reply' },
    { id: 'following', label: 'Accounts you follow' },
    { id: 'verified', label: 'Verified accounts' },
    { id: 'mentioned', label: 'Only accounts you mention' }
  ];

  const AMBIENT_OPTIONS = [
    { id: 'auto', label: 'Auto' },
    { id: 'rain', label: 'Rain' },
    { id: 'dust', label: 'Dust' },
    { id: 'fireflies', label: 'Fireflies' },
    { id: 'snow', label: 'Snow' },
    { id: 'stars', label: 'Stars' },
    { id: 'off', label: 'Off' }
  ];

  const COMPOSER_STYLES = [
    { id: 'frosted', label: 'Frosted' },
    { id: 'deep', label: 'Deep' },
    { id: 'minimal', label: 'Minimal' },
    { id: 'solid', label: 'Solid' }
  ];

  const FONT_FAMILIES = [
    { id: 'editorial', label: 'Editorial' },
    { id: 'serif', label: 'Book Serif' },
    { id: 'sans', label: 'Sans' },
    { id: 'mono', label: 'Mono' }
  ];

  const FONT_SIZES = [
    { id: 'compact', label: 'Compact' },
    { id: 'default', label: 'Default' },
    { id: 'large', label: 'Large' }
  ];

  const COMPOSER_WIDTHS = [
    { id: 'cozy', label: 'Cozy' },
    { id: 'standard', label: 'Standard' },
    { id: 'wide', label: 'Wide' }
  ];

  const CHAR_COUNT_MODES = [
    { id: 'off', label: 'Off' },
    { id: 'count', label: 'Count' },
    { id: 'remaining', label: '280 left' }
  ];

  function getDynamicGreeting() {
    const hour = new Date().getHours();
    if (hour < 5) return 'Late night thoughts?';
    if (hour < 12) return "Good morning — what's on your mind?";
    if (hour < 17) return "Good afternoon — what's on your mind?";
    return "Good evening — what's on your mind?";
  }

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatRelativeDate(isoString) {
    const ms = Date.parse(isoString);
    if (!ms) return '';
    try {
      return new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit'
      }).format(new Date(ms));
    } catch {
      return '';
    }
  }

  function compressImageToDataUrl(file, maxWidth = 1920, quality = 0.86) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type || !file.type.startsWith('image/')) {
        reject(new Error('Please select an image file.'));
        return;
      }

      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
          const width = Math.max(1, Math.round(img.naturalWidth * scale));
          const height = Math.max(1, Math.round(img.naturalHeight * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          URL.revokeObjectURL(objectUrl);
          resolve(dataUrl);
        } catch (err) {
          URL.revokeObjectURL(objectUrl);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Could not decode that image file.'));
      };
      img.src = objectUrl;
    });
  }

  function createWriterApp({
    mountNode,
    cssText,
    initialState,
    initialCustomWallpaper = null,
    initialCustomMedia = null,
    onStateChange,
    onSaveCustomWallpaper,
    onSaveCustomMedia,
    onClearCustomMedia,
    bridge
  }) {
    const storage = window.XWriterStorage;
    const mediaStore = window.XWriterMediaStore || null;
    const icons = window.XWriterIcons;

    let state = { ...initialState };
    let customWallpaperUrl = initialCustomWallpaper;
    let customMedia = initialCustomMedia; // { url, kind: 'image' | 'video', isObjectUrl?: boolean }
    let composerText = typeof state.composerScratch === 'string' ? state.composerScratch : '';
    let activeDraftId = null;
    let searchOpen = false;
    let searchQuery = '';
    let brandMenuOpen = false;
    let emojiOpen = false;
    let audienceOpen = false;
    let sceneModalOpen = false;
    let settingsModalOpen = false;
    let activePostModal = null;
    let isPublishing = false;
    let audience = 'everyone';
    let attachedFiles = [];
    let poll = { enabled: false, choices: ['', ''], days: 1 };
    let toastTimer = null;
    let scratchTimer = null;

    const shadow = mountNode.shadowRoot || mountNode.attachShadow({ mode: 'open' });
    shadow.innerHTML = '';

    const styleEl = document.createElement('style');
    styleEl.textContent = cssText;
    shadow.appendChild(styleEl);

    const root = document.createElement('div');
    root.className = 'app';
    shadow.appendChild(root);

    // Keep one persistent canvas so ambient particles do not reset across UI re-renders
    const ambientCanvas = document.createElement('canvas');
    ambientCanvas.className = 'ambient-canvas';
    ambientCanvas.setAttribute('aria-hidden', 'true');
    const ambientController =
      window.XWriterAmbient && typeof window.XWriterAmbient.createAmbientController === 'function'
        ? window.XWriterAmbient.createAmbientController(ambientCanvas)
        : null;

    // Persistent video element for looping MP4/WebM animated backgrounds
    const bgVideo = document.createElement('video');
    bgVideo.className = 'wallpaper-video';
    bgVideo.autoplay = true;
    bgVideo.loop = true;
    bgVideo.muted = true;
    bgVideo.playsInline = true;
    bgVideo.setAttribute('aria-hidden', 'true');

    const reducedMotionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    function syncVideoPlayback() {
      if (!bgVideo.src) return;
      const shouldPause =
        document.hidden || Boolean(reducedMotionQuery && reducedMotionQuery.matches);
      if (shouldPause) {
        bgVideo.pause();
      } else {
        bgVideo.play().catch(() => {});
      }
    }

    document.addEventListener('visibilitychange', syncVideoPlayback);

    function replaceCustomMedia(nextMedia) {
      if (customMedia === nextMedia) return;
      if (customMedia && customMedia.isObjectUrl && customMedia.url) {
        URL.revokeObjectURL(customMedia.url);
      }
      customMedia = nextMedia;
    }

    function showToast(message, isError = false) {
      const toast = shadow.querySelector('[data-role="toast"]');
      if (!toast) return;
      toast.textContent = message;
      toast.classList.toggle('is-error', Boolean(isError));
      toast.classList.add('is-visible');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        toast.classList.remove('is-visible');
      }, 2800);
    }

    async function commitState(patch, { rerender = true } = {}) {
      const previous = state;
      const next = { ...state, ...patch };
      state = next;
      if (rerender) render();

      try {
        const persisted = await onStateChange(next);
        if (persisted && typeof persisted === 'object') {
          state = persisted;
        }
        return true;
      } catch (err) {
        state = previous;
        if (rerender) render();
        showToast(err?.message || 'Could not save changes', true);
        return false;
      }
    }

    function scheduleScratchPersist() {
      clearTimeout(scratchTimer);
      scratchTimer = setTimeout(() => {
        commitState({ composerScratch: composerText }, { rerender: false });
      }, 400);
    }

    function applyWallpaperBackground() {
      const bgEl = shadow.querySelector('[data-role="wallpaper-bg"]');
      const stageEl = shadow.querySelector('[data-role="stage"]');
      if (!bgEl || !stageEl) return;

      const usingCustomVideo =
        state.wallpaperId === 'custom' && customMedia && customMedia.kind === 'video' && customMedia.url;

      if (usingCustomVideo) {
        bgEl.style.backgroundImage = 'none';
        if (bgVideo.src !== customMedia.url) {
          bgVideo.src = customMedia.url;
        }
        if (bgVideo.parentNode !== stageEl) {
          bgEl.insertAdjacentElement('afterend', bgVideo);
        }
        syncVideoPlayback();
        return;
      }

      if (bgVideo.parentNode) bgVideo.remove();
      if (bgVideo.src) {
        bgVideo.pause();
        bgVideo.removeAttribute('src');
        bgVideo.load();
      }

      const customImgUrl =
        state.wallpaperId === 'custom'
          ? (customMedia && customMedia.kind === 'image' && customMedia.url) ||
            (typeof customWallpaperUrl === 'string' && customWallpaperUrl.startsWith('data:image/')
              ? customWallpaperUrl
              : null)
          : null;

      if (customImgUrl) {
        bgEl.style.backgroundImage = `url("${customImgUrl.replace(/"/g, '\\"')}")`;
        return;
      }

      const preset =
        storage.DEFAULT_WALLPAPERS.find((w) => w.id === state.wallpaperId) ||
        storage.DEFAULT_WALLPAPERS[0];
      if (preset.type === 'asset' && preset.assetPath) {
        const resolvedUrl = storage.resolveAssetUrl(preset.assetPath).replace(/"/g, '\\"');
        bgEl.style.backgroundImage = `url("${resolvedUrl}"), ${preset.fallbackGradient}`;
      } else {
        bgEl.style.backgroundImage = preset.fallbackGradient;
      }
    }

    function clearAttachedFiles() {
      for (const item of attachedFiles) {
        if (item.url) URL.revokeObjectURL(item.url);
      }
      attachedFiles = [];
    }

    function hasUnsavedComposerChanges() {
      const trimmed = composerText.trim();
      if (!trimmed) return false;
      if (!activeDraftId) return true;
      const currentDraft = (state.drafts || []).find((d) => d.id === activeDraftId);
      return !currentDraft || currentDraft.text !== trimmed;
    }

    async function autoPreserveUnsavedDraft() {
      if (!hasUnsavedComposerChanges()) return true;
      const trimmed = composerText.trim();
      const now = new Date().toISOString();
      const existing = state.drafts || [];
      const hasExisting = activeDraftId && existing.some((d) => d.id === activeDraftId);
      const nextDrafts = hasExisting
        ? existing.map((d) =>
            d.id === activeDraftId ? { ...d, text: trimmed, updatedAt: now } : d
          )
        : [{ id: 'draft-' + Date.now(), text: trimmed, updatedAt: now }, ...existing];
      const saved = await commitState({ drafts: nextDrafts, draftsOpen: true }, { rerender: false });
      if (saved) showToast('Previous text saved to Drafts');
      return saved;
    }

    async function resetComposer() {
      const preserved = await autoPreserveUnsavedDraft();
      if (!preserved) return;
      composerText = '';
      activeDraftId = null;
      audience = 'everyone';
      poll = { enabled: false, choices: ['', ''], days: 1 };
      clearAttachedFiles();
      await commitState({ composerScratch: '' });
      const input = shadow.querySelector('[data-role="composer-input"]');
      if (input) input.focus();
    }

    function canSaveDraft() {
      return !isPublishing && composerText.trim().length > 0;
    }

    function canPublish() {
      const hasText = composerText.trim().length > 0;
      const hasMedia = attachedFiles.length > 0;
      const hasPoll = poll.enabled && poll.choices.filter((c) => c.trim()).length >= 2;
      return !isPublishing && (hasText || hasMedia || hasPoll);
    }

    async function saveCurrentDraft() {
      const trimmed = composerText.trim();
      if (!trimmed || isPublishing) return;
      const now = new Date().toISOString();
      const existing = state.drafts || [];
      let nextDrafts;
      let nextActiveId = activeDraftId;

      if (activeDraftId) {
        nextDrafts = existing.map((d) =>
          d.id === activeDraftId ? { ...d, text: trimmed, updatedAt: now } : d
        );
      } else {
        nextActiveId = 'draft-' + Date.now();
        nextDrafts = [{ id: nextActiveId, text: trimmed, updatedAt: now }, ...existing];
      }

      const prevActiveId = activeDraftId;
      activeDraftId = nextActiveId;
      const ok = await commitState({ drafts: nextDrafts, draftsOpen: true, composerScratch: trimmed });
      if (ok) {
        showToast('Draft saved');
      } else {
        activeDraftId = prevActiveId;
      }
    }

    async function deleteDraft(id) {
      const nextDrafts = (state.drafts || []).filter((d) => d.id !== id);
      const prevActiveId = activeDraftId;
      if (activeDraftId === id) {
        activeDraftId = null;
      }
      const ok = await commitState({ drafts: nextDrafts });
      if (ok) {
        showToast('Draft removed');
      } else {
        activeDraftId = prevActiveId;
      }
    }

    async function loadDraft(draft) {
      if (activeDraftId !== draft.id) {
        const preserved = await autoPreserveUnsavedDraft();
        if (!preserved) return;
      }
      composerText = draft.text || '';
      activeDraftId = draft.id;
      emojiOpen = false;
      audienceOpen = false;
      await commitState({ composerScratch: composerText });
      const input = shadow.querySelector('[data-role="composer-input"]');
      if (input) {
        autoResizeTextarea(input);
        input.focus();
      }
    }

    async function handlePublish() {
      if (!canPublish()) return;
      isPublishing = true;
      let publishedOk = false;
      updateComposerControls();

      try {
        const result = await bridge.publishPost({
          text: composerText,
          files: attachedFiles.map((item) => item.file),
          poll,
          audience
        });

        if (!result.ok) {
          showToast(result.error || 'Could not publish post', true);
          return;
        }

        const nextDrafts = activeDraftId
          ? (state.drafts || []).filter((d) => d.id !== activeDraftId)
          : state.drafts;

        const nextHandle = result.post?.screenName || state.userHandle;
        const nextPosts = result.post
          ? storage.mergePosts(state.posts, [result.post], nextHandle)
          : state.posts;

        composerText = '';
        activeDraftId = null;
        audience = 'everyone';
        poll = { enabled: false, choices: ['', ''], days: 1 };
        clearAttachedFiles();

        await commitState({
          userHandle: nextHandle,
          drafts: nextDrafts,
          posts: nextPosts,
          postsOpen: true,
          composerScratch: ''
        });

        publishedOk = true;
        const msg = result.simulated
          ? 'Published (preview mode)'
          : result.scheduled
            ? 'Post scheduled'
            : 'Post published';
        showToast(msg);
      } catch (err) {
        showToast(err?.message || 'Publishing failed', true);
      } finally {
        isPublishing = false;
        updateComposerControls();
        if (publishedOk) {
          shadow.querySelector('[data-role="composer-input"]')?.focus();
        }
      }
    }

    function autoResizeTextarea(el) {
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = Math.min(Math.max(el.scrollHeight, 60), 260) + 'px';
    }

    function insertAtCursor(snippet) {
      const input = shadow.querySelector('[data-role="composer-input"]');
      if (!input) {
        composerText += snippet;
        scheduleScratchPersist();
        render();
        return;
      }
      const start = input.selectionStart ?? composerText.length;
      const end = input.selectionEnd ?? composerText.length;
      composerText = composerText.slice(0, start) + snippet + composerText.slice(end);
      input.value = composerText;
      const nextPos = start + snippet.length;
      input.setSelectionRange(nextPos, nextPos);
      autoResizeTextarea(input);
      input.focus();
      scheduleScratchPersist();
      updateComposerControls();
    }

    function updateComposerControls() {
      const input = shadow.querySelector('[data-role="composer-input"]');
      const draftBtn = shadow.querySelector('[data-action="save-draft"]');
      const postBtn = shadow.querySelector('[data-action="publish"]');
      const countEl = shadow.querySelector('[data-role="char-count"]');

      if (input) input.disabled = isPublishing;
      if (draftBtn) draftBtn.disabled = !canSaveDraft();
      if (postBtn) {
        postBtn.disabled = !canPublish();
        postBtn.textContent = isPublishing ? 'Posting...' : 'Post';
      }
      if (countEl) {
        const len = composerText.length;
        const mode = state.charCountMode || (state.showCharCount ? 'count' : 'off');
        if (mode !== 'off' && len > 0) {
          countEl.hidden = false;
          countEl.textContent = mode === 'remaining' ? `${280 - len}` : `${len}`;
          countEl.classList.toggle('is-warn', len >= 240 && len <= 280);
          countEl.classList.toggle('is-over', len > 280);
        } else {
          countEl.hidden = true;
        }
      }
    }

    function filteredItems(items) {
      const q = searchQuery.trim().toLowerCase();
      if (!q) return items;
      return items.filter((item) => (item.text || '').toLowerCase().includes(q));
    }

    function buildDraftsMarkup() {
      const drafts = filteredItems(state.drafts || []);
      if (drafts.length === 0) {
        return `<div class="empty-label">${searchQuery.trim() ? 'No matching drafts' : 'No drafts yet'}</div>`;
      }
      return drafts
        .map(
          (draft) => `
        <div class="list-row ${activeDraftId === draft.id ? 'is-active' : ''}">
          <button type="button" class="list-btn" data-action="load-draft" data-id="${escapeHtml(draft.id)}" title="${escapeHtml(draft.text)}">
            ${escapeHtml(draft.text)}
          </button>
          <button type="button" class="row-delete" data-action="delete-draft" data-id="${escapeHtml(draft.id)}" aria-label="Delete draft" title="Delete draft">
            ${icons.trash}
          </button>
        </div>`
        )
        .join('');
    }

    function buildPostsMarkup() {
      const posts = filteredItems(state.posts || []);
      if (posts.length === 0) {
        return searchQuery.trim()
          ? `<div class="empty-label">No matching posts</div>`
          : `<button type="button" class="empty-action" data-action="go-profile">Open My profile to sync posts</button>`;
      }
      return posts
        .map(
          (post) => `
        <div class="list-row">
          <button type="button" class="list-btn" data-action="view-post" data-id="${escapeHtml(post.id)}" title="${escapeHtml(post.text)}">
            ${escapeHtml(post.text)}
          </button>
        </div>`
        )
        .join('');
    }

    function updateSidebarListsInPlace() {
      const draftsList = shadow.querySelector('[data-role="drafts-list"]');
      const postsList = shadow.querySelector('[data-role="posts-list"]');
      const clearBtn = shadow.querySelector('[data-action="clear-search"]');
      if (draftsList) draftsList.innerHTML = buildDraftsMarkup();
      if (postsList) postsList.innerHTML = buildPostsMarkup();
      if (clearBtn) clearBtn.hidden = !searchQuery;
    }

    function render() {
      const activeAudience = AUDIENCE_OPTIONS.find((opt) => opt.id === audience);
      const themeId = state.themeId || 'midnight';
      const fontFamily = state.fontFamily || 'editorial';
      const fontSize = state.fontSize || 'default';
      const composerWidth = state.composerWidth || 'standard';
      const brandIconId = state.brandIcon || 'bird';
      const safeDim = Math.min(0.72, Math.max(0, Number(state.wallpaperDim) || 0));
      const safeBlur = Math.min(14, Math.max(0, Number(state.wallpaperBlur) || 0));
      const activeScene =
        storage.DEFAULT_WALLPAPERS.find((w) => w.id === state.wallpaperId) ||
        storage.DEFAULT_WALLPAPERS[0];
      const activeSceneLabel =
        state.wallpaperId === 'custom' && state.customWallpaperName
          ? state.customWallpaperName
          : activeScene.name;
      const activeHeading = state.dynamicGreeting
        ? getDynamicGreeting()
        : (state.promptHeading || '').trim();

      const customBrandEmoji = (state.brandEmoji || '').trim();
      const brandMarkHtml = customBrandEmoji
        ? `<span class="brand-emoji" aria-hidden="true">${escapeHtml(Array.from(customBrandEmoji).slice(0, 2).join(''))}</span>`
        : (() => {
            const entry =
              (storage.DEFAULT_BRAND_ICONS || []).find((b) => b.id === brandIconId) ||
              (storage.DEFAULT_BRAND_ICONS || [])[0];
            return (entry && icons[entry.iconKey]) || icons.brandBird;
          })();

      root.dataset.theme = themeId;
      root.className = [
        'app',
        state.sidebarCollapsed ? 'is-collapsed' : '',
        `font-${fontFamily}`,
        `size-${fontSize}`
      ]
        .filter(Boolean)
        .join(' ');

      const mediaMarkup =
        attachedFiles.length > 0
          ? `<div class="media-strip">
              ${attachedFiles
                .map(
                  (item) => `
                <div class="media-thumb">
                  <img src="${item.url}" alt="Attached media" />
                  <button type="button" class="media-remove" data-action="remove-media" data-id="${escapeHtml(item.id)}" aria-label="Remove attachment">
                    ${icons.close}
                  </button>
                </div>`
                )
                .join('')}
            </div>`
          : '';

      const pollMarkup = poll.enabled
        ? `<div class="poll-panel">
            <div class="poll-head">
              <span>Poll</span>
              <button type="button" class="poll-link-btn" data-action="toggle-poll">Remove</button>
            </div>
            ${poll.choices
              .map(
                (choice, idx) => `
              <input
                type="text"
                class="poll-input"
                maxlength="25"
                placeholder="Choice ${idx + 1}"
                value="${escapeHtml(choice)}"
                data-role="poll-choice"
                data-index="${idx}"
              />`
              )
              .join('')}
            <div class="poll-foot">
              <div>
                ${
                  poll.choices.length < 4
                    ? `<button type="button" class="poll-link-btn" data-action="add-poll-choice">+ Add choice</button>`
                    : ''
                }
              </div>
              <select class="poll-days" data-role="poll-days" aria-label="Poll length">
                <option value="1" ${poll.days === 1 ? 'selected' : ''}>1 day</option>
                <option value="3" ${poll.days === 3 ? 'selected' : ''}>3 days</option>
                <option value="7" ${poll.days === 7 ? 'selected' : ''}>7 days</option>
              </select>
            </div>
          </div>`
        : '';

      const chipsMarkup =
        audience !== 'everyone'
          ? `<div class="composer-chips">
              <span class="composer-chip">
                ${escapeHtml(activeAudience?.label || '')}
                <button type="button" data-action="reset-audience" aria-label="Reset reply audience">${icons.close}</button>
              </span>
            </div>`
          : '';

      const brandMenuMarkup = brandMenuOpen
        ? `<div class="popover brand-menu" role="menu" data-stop-prop="true">
            <button type="button" class="menu-item" data-action="set-mode" data-mode="writer" role="menuitem">
              <span class="menu-item-left">Twitta mode</span>
              <span>${state.mode === 'writer' ? icons.check : ''}</span>
            </button>
            <button type="button" class="menu-item" data-action="set-mode" data-mode="standard" role="menuitem">
              <span class="menu-item-left">Standard X feed</span>
              <span>${state.mode === 'standard' ? icons.check : ''}</span>
            </button>
            <div class="menu-divider"></div>
            <button type="button" class="menu-item" data-action="open-scenes" role="menuitem">
              <span class="menu-item-left">${icons.scene} Themes &amp; scenes</span>
            </button>
            <button type="button" class="menu-item" data-action="open-settings" role="menuitem">
              <span class="menu-item-left">${icons.sliders} Customize</span>
            </button>
          </div>`
        : '';

      const emojiPopoverMarkup = emojiOpen
        ? `<div class="popover emoji-popover" role="dialog" aria-label="Emoji picker" data-stop-prop="true">
            <div class="emoji-grid">
              ${EMOJIS.map(
                (emoji) => `<button type="button" class="emoji-cell" data-action="pick-emoji" data-emoji="${emoji}">${emoji}</button>`
              ).join('')}
            </div>
          </div>`
        : '';

      const audiencePopoverMarkup = audienceOpen
        ? `<div class="popover audience-popover" role="menu" data-stop-prop="true">
            <div class="popover-title">Who can reply?</div>
            ${AUDIENCE_OPTIONS.map(
              (opt) => `
              <button type="button" class="menu-item" data-action="pick-audience" data-audience="${opt.id}" role="menuitem">
                <span>${escapeHtml(opt.label)}</span>
                <span>${audience === opt.id ? icons.check : ''}</span>
              </button>`
            ).join('')}
          </div>`
        : '';

      const sceneModalMarkup = sceneModalOpen
        ? `<div class="modal-backdrop" data-action="close-modals">
            <div class="modal-card" data-stop-prop="true" role="dialog" aria-modal="true" aria-label="Themes and scenes">
              <div class="modal-header">
                <span class="modal-title">Themes &amp; scenes</span>
                <button type="button" class="icon-btn" data-action="close-modals" aria-label="Close">${icons.close}</button>
              </div>
              <div class="modal-sublabel">Theme</div>
              <div class="theme-grid">
                ${(storage.DEFAULT_THEMES || []).map(
                  (theme) => `
                  <button
                    type="button"
                    class="theme-pill ${themeId === theme.id ? 'is-selected' : ''}"
                    data-action="select-theme"
                    data-theme-id="${escapeHtml(theme.id)}"
                    title="${escapeHtml(theme.name)}"
                  >
                    <span class="theme-swatch" style="background:${theme.swatch}">
                      <span class="theme-swatch-dot" style="background:${theme.accent}"></span>
                    </span>
                    <span class="theme-name">${escapeHtml(theme.name.split(' ')[0])}</span>
                  </button>`
                ).join('')}
              </div>
              <div class="modal-sublabel">Scene</div>
              <div class="scene-grid">
                ${storage.DEFAULT_WALLPAPERS.map(
                  (wp) => `
                    <button
                      type="button"
                      class="scene-card ${state.wallpaperId === wp.id ? 'is-selected' : ''}"
                      data-action="select-wallpaper"
                      data-wallpaper="${escapeHtml(wp.id)}"
                      data-scene-thumb="${escapeHtml(wp.id)}"
                    >
                      <span class="scene-card-name">${escapeHtml(wp.name)}</span>
                    </button>`
                ).join('')}
              </div>
              <div class="control-row">
                <span>Ambient effect</span>
                <div class="segmented">
                  ${AMBIENT_OPTIONS.map(
                    (opt) => `
                    <button
                      type="button"
                      class="seg-btn ${(state.ambientMode || 'auto') === opt.id ? 'is-active' : ''}"
                      data-action="select-ambient"
                      data-ambient="${opt.id}"
                    >${opt.label}</button>`
                  ).join('')}
                </div>
              </div>
              <div class="control-row">
                <span>Subtle camera drift</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked="${state.sceneMotion !== false}"
                  aria-label="Subtle camera drift"
                  class="toggle-btn ${state.sceneMotion !== false ? 'is-on' : ''}"
                  data-action="toggle-scene-motion"
                ></button>
              </div>
              <div class="slider-pair">
                <div class="slider-col">
                  <div class="slider-head">
                    <label for="xw-dim-slider">Dim</label>
                    <span data-role="dim-val">${Math.round(safeDim * 100)}%</span>
                  </div>
                  <input
                    id="xw-dim-slider"
                    type="range"
                    min="0"
                    max="0.72"
                    step="0.04"
                    value="${safeDim}"
                    data-role="dim-slider"
                  />
                </div>
                <div class="slider-col">
                  <div class="slider-head">
                    <label for="xw-blur-slider">Blur</label>
                    <span data-role="blur-val">${safeBlur}px</span>
                  </div>
                  <input
                    id="xw-blur-slider"
                    type="range"
                    min="0"
                    max="14"
                    step="1"
                    value="${safeBlur}"
                    data-role="blur-slider"
                  />
                </div>
              </div>
              <div class="upload-row">
                <span class="post-reader-meta">${
                  state.wallpaperId === 'custom' && state.customWallpaperName
                    ? `Custom${state.customWallpaperKind === 'video' ? ' video' : ''}: ${escapeHtml(state.customWallpaperName)}`
                    : 'Upload PNG, JPG, animated GIF/WebP, or looping MP4/WebM'
                }</span>
                <div class="upload-actions">
                  ${
                    state.wallpaperId === 'custom'
                      ? `<button type="button" class="secondary-btn" data-action="clear-custom-wallpaper">Remove</button>`
                      : ''
                  }
                  <button type="button" class="secondary-btn" data-action="trigger-wallpaper-upload">
                    ${icons.upload} Upload
                  </button>
                </div>
                <input type="file" accept="image/*,video/mp4,video/webm" class="sr-only" data-role="wallpaper-file" />
              </div>
            </div>
          </div>`
        : '';

      const settingsModalMarkup = settingsModalOpen
        ? `<div class="modal-backdrop" data-action="close-modals">
            <div class="modal-card" data-stop-prop="true" role="dialog" aria-modal="true" aria-label="Customize Twitta">
              <div class="modal-header">
                <span class="modal-title">Customize</span>
                <button type="button" class="icon-btn" data-action="close-modals" aria-label="Close">${icons.close}</button>
              </div>
              <div class="control-row">
                <span>Brand icon</span>
                <div class="segmented">
                  ${(storage.DEFAULT_BRAND_ICONS || [])
                    .map(
                      (b) => `
                    <button
                      type="button"
                      class="icon-pick-btn ${!customBrandEmoji && brandIconId === b.id ? 'is-active' : ''}"
                      data-action="select-brand-icon"
                      data-brand-icon="${escapeHtml(b.id)}"
                      title="${escapeHtml(b.name)}"
                      aria-label="${escapeHtml(b.name)}"
                    >${icons[b.iconKey] || ''}</button>`
                    )
                    .join('')}
                </div>
              </div>
              <div class="control-row">
                <label for="xw-brand-emoji">Custom emoji icon</label>
                <input
                  id="xw-brand-emoji"
                  type="text"
                  maxlength="4"
                  class="text-setting-input emoji-input"
                  placeholder="Optional (e.g. 🐦 🐱 🌿)"
                  value="${escapeHtml(state.brandEmoji || '')}"
                  data-role="brand-emoji-input"
                />
              </div>
              <div class="control-row">
                <span>Writing font</span>
                <div class="segmented">
                  ${FONT_FAMILIES.map(
                    (opt) => `
                    <button
                      type="button"
                      class="seg-btn ${fontFamily === opt.id ? 'is-active' : ''}"
                      data-action="select-font-family"
                      data-font="${opt.id}"
                    >${opt.label}</button>`
                  ).join('')}
                </div>
              </div>
              <div class="control-row">
                <span>Text size</span>
                <div class="segmented">
                  ${FONT_SIZES.map(
                    (opt) => `
                    <button
                      type="button"
                      class="seg-btn ${fontSize === opt.id ? 'is-active' : ''}"
                      data-action="select-font-size"
                      data-size="${opt.id}"
                    >${opt.label}</button>`
                  ).join('')}
                </div>
              </div>
              <div class="control-row">
                <span>Composer width</span>
                <div class="segmented">
                  ${COMPOSER_WIDTHS.map(
                    (opt) => `
                    <button
                      type="button"
                      class="seg-btn ${composerWidth === opt.id ? 'is-active' : ''}"
                      data-action="select-composer-width"
                      data-width="${opt.id}"
                    >${opt.label}</button>`
                  ).join('')}
                </div>
              </div>
              <div class="control-row">
                <span>Composer glass</span>
                <div class="segmented">
                  ${COMPOSER_STYLES.map(
                    (opt) => `
                    <button
                      type="button"
                      class="seg-btn ${(state.composerStyle || 'frosted') === opt.id ? 'is-active' : ''}"
                      data-action="select-composer-style"
                      data-style="${opt.id}"
                    >${opt.label}</button>`
                  ).join('')}
                </div>
              </div>
              <div class="control-row">
                <label for="xw-heading-input">Prompt heading</label>
                <input
                  id="xw-heading-input"
                  type="text"
                  maxlength="80"
                  class="text-setting-input"
                  placeholder="Blank hides heading"
                  value="${escapeHtml(state.promptHeading || '')}"
                  data-role="heading-input"
                />
              </div>
              <div class="control-row">
                <span>Time-of-day greeting</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked="${Boolean(state.dynamicGreeting)}"
                  aria-label="Time-of-day greeting"
                  class="toggle-btn ${state.dynamicGreeting ? 'is-on' : ''}"
                  data-action="toggle-dynamic-greeting"
                ></button>
              </div>
              <div class="control-row">
                <span>Character counter</span>
                <div class="segmented">
                  ${CHAR_COUNT_MODES.map(
                    (opt) => `
                    <button
                      type="button"
                      class="seg-btn ${(state.charCountMode || (state.showCharCount ? 'count' : 'off')) === opt.id ? 'is-active' : ''}"
                      data-action="select-char-count-mode"
                      data-mode="${opt.id}"
                    >${opt.label}</button>`
                  ).join('')}
                </div>
              </div>
              <div class="control-row">
                <span>Cmd+Enter to post</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked="${Boolean(state.cmdEnterToPost)}"
                  aria-label="Cmd+Enter to post"
                  class="toggle-btn ${state.cmdEnterToPost ? 'is-on' : ''}"
                  data-action="toggle-cmd-enter"
                ></button>
              </div>
              <div class="control-row">
                <span>Show My posts in sidebar</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked="${state.showMyPosts !== false}"
                  aria-label="Show My posts in sidebar"
                  class="toggle-btn ${state.showMyPosts !== false ? 'is-on' : ''}"
                  data-action="toggle-show-posts"
                ></button>
              </div>
              <div class="control-row">
                <span>Floating Grok &amp; Messages</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked="${state.showFloatingActions !== false}"
                  aria-label="Floating Grok and Messages"
                  class="toggle-btn ${state.showFloatingActions !== false ? 'is-on' : ''}"
                  data-action="toggle-floating-actions"
                ></button>
              </div>
              <div class="modal-actions">
                <button type="button" class="secondary-btn" data-action="reset-preferences">Reset defaults</button>
              </div>
            </div>
          </div>`
        : '';

      const postModalMarkup = activePostModal
        ? `<div class="modal-backdrop" data-action="close-modals">
            <div class="modal-card" data-stop-prop="true" role="dialog" aria-modal="true" aria-label="Post details">
              <div class="modal-header">
                <span class="modal-title">Your post</span>
                <button type="button" class="icon-btn" data-action="close-modals" aria-label="Close">${icons.close}</button>
              </div>
              <div class="post-reader-body">${escapeHtml(activePostModal.text)}</div>
              <div class="post-reader-meta">${escapeHtml(formatRelativeDate(activePostModal.createdAt))}</div>
              <div class="modal-actions">
                <button type="button" class="secondary-btn" data-action="reuse-post">Edit as new draft</button>
                <button type="button" class="secondary-btn" data-action="open-post-url">
                  Open on X ${icons.external}
                </button>
              </div>
            </div>
          </div>`
        : '';

      root.innerHTML = `
        <aside class="sidebar" aria-label="Twitta navigation">
          <div class="sidebar-header">
            <button type="button" class="brand-btn" data-action="toggle-brand-menu" aria-expanded="${brandMenuOpen}">
              <span class="brand-mark">${brandMarkHtml}</span>
              <span>Twitta</span>
              <span class="chevron">${icons.chevronDown}</span>
            </button>
            <div class="header-actions">
              <button type="button" class="icon-btn" data-action="toggle-search" aria-label="Search posts and drafts" title="Search">
                ${icons.search}
              </button>
              <button type="button" class="icon-btn" data-action="toggle-sidebar" aria-label="Collapse sidebar" title="Collapse sidebar">
                ${icons.sidebarToggle}
              </button>
            </div>
          </div>

          ${brandMenuMarkup}

          ${
            searchOpen
              ? `<div class="search-wrap">
                  <div class="search-input-row">
                    ${icons.search}
                    <input
                      type="text"
                      class="search-input"
                      placeholder="Filter or press Enter for X..."
                      value="${escapeHtml(searchQuery)}"
                      data-role="search-input"
                    />
                    <button type="button" class="search-clear" data-action="clear-search" aria-label="Clear search" ${searchQuery ? '' : 'hidden'}>${icons.close}</button>
                  </div>
                  <div class="search-hint">Press Enter to search X directly</div>
                </div>`
              : ''
          }

          <nav class="nav-primary">
            <button type="button" class="nav-item ${!activeDraftId ? 'is-active' : ''}" data-action="new-post">
              <span class="nav-icon">${icons.newPost}</span>
              <span>New post</span>
            </button>
            <button type="button" class="nav-item" data-action="go-profile">
              <span class="nav-icon">${icons.profile}</span>
              <span>My profile</span>
            </button>
          </nav>

          <div class="sidebar-scroll">
            <section class="section ${state.draftsOpen ? '' : 'is-closed'}">
              <button type="button" class="section-header" data-action="toggle-drafts" aria-expanded="${state.draftsOpen}">
                <span>Drafts</span>
                ${(state.drafts || []).length > 0 ? `<span class="section-count">${state.drafts.length}</span>` : ''}
                <span class="chevron">${icons.chevronDown}</span>
              </button>
              <div class="section-list" data-role="drafts-list">${buildDraftsMarkup()}</div>
            </section>

            ${
              state.showMyPosts !== false
                ? `<section class="section ${state.postsOpen ? '' : 'is-closed'}">
                    <button type="button" class="section-header" data-action="toggle-posts" aria-expanded="${state.postsOpen}">
                      <span>My posts</span>
                      ${(state.posts || []).length > 0 ? `<span class="section-count">${state.posts.length}</span>` : ''}
                      <span class="chevron">${icons.chevronDown}</span>
                    </button>
                    <div class="section-list" data-role="posts-list">${buildPostsMarkup()}</div>
                  </section>`
                : ''
            }
          </div>

          <div class="sidebar-footer">
            <button type="button" class="footer-pill" data-action="open-scenes" title="Themes &amp; scenes">
              <span class="footer-dot"></span>
              <span class="footer-pill-label">${escapeHtml(activeSceneLabel)}</span>
            </button>
            <button type="button" class="icon-btn" data-action="open-settings" aria-label="Customize Twitta" title="Customize">
              ${icons.sliders}
            </button>
          </div>
        </aside>

        <main class="stage-frame">
          <div
            class="stage ${state.sceneMotion !== false ? 'has-motion' : ''} scene-${escapeHtml(state.wallpaperId || 'rainy-midnight')}"
            data-role="stage"
            style="--dim: ${safeDim}; --blur: ${safeBlur}px"
          >
            <div class="wallpaper-bg" data-role="wallpaper-bg"></div>
            <div class="ambient-glow" aria-hidden="true"></div>
            <div class="wallpaper-scrim"></div>

            ${
              state.sidebarCollapsed
                ? `<div class="stage-top-left">
                    <button type="button" class="glass-pill-btn" data-action="toggle-sidebar" aria-label="Expand sidebar">
                      ${icons.sidebarToggle}
                      <span>Twitta</span>
                    </button>
                  </div>`
                : ''
            }

            <div class="toast" data-role="toast" role="status" aria-live="polite"></div>

            <div class="composer-shell width-${escapeHtml(composerWidth)}">
              ${
                activeHeading
                  ? `<h1 class="composer-heading">${escapeHtml(activeHeading)}</h1>`
                  : ''
              }
              <div class="composer-card style-${escapeHtml(state.composerStyle || 'frosted')}">
                <textarea
                  class="composer-input"
                  rows="2"
                  placeholder="Write a post..."
                  data-role="composer-input"
                  aria-label="Write a post"
                ></textarea>

                ${mediaMarkup}
                ${pollMarkup}
                ${chipsMarkup}
                ${emojiPopoverMarkup}
                ${audiencePopoverMarkup}

                <div class="composer-footer">
                  <div class="tool-row">
                    <button type="button" class="tool-btn" data-action="add-media" aria-label="Add media" title="Add image or video">
                      ${icons.media}
                    </button>
                    <input type="file" accept="image/*,video/*" multiple class="sr-only" data-role="media-file" />
                    <button type="button" class="tool-btn" data-action="native-gif" aria-label="Add GIF" title="Add GIF">
                      ${icons.gif}
                    </button>
                    <button type="button" class="tool-btn ${poll.enabled ? 'is-active' : ''}" data-action="toggle-poll" aria-label="Add poll" title="Poll">
                      ${icons.poll}
                    </button>
                    <button type="button" class="tool-btn ${emojiOpen ? 'is-active' : ''}" data-action="toggle-emoji" aria-label="Add emoji" title="Emoji">
                      ${icons.emoji}
                    </button>
                    <button type="button" class="tool-btn" data-action="native-schedule" aria-label="Schedule post" title="Schedule">
                      ${icons.schedule}
                    </button>
                    <button type="button" class="tool-btn" data-action="native-location" aria-label="Add location" title="Location">
                      ${icons.location}
                    </button>
                    <button type="button" class="tool-btn ${audience !== 'everyone' || audienceOpen ? 'is-active' : ''}" data-action="toggle-audience" aria-label="Who can reply" title="Reply audience">
                      ${icons.flag}
                    </button>
                  </div>

                  <div class="submit-row">
                    <span class="char-count" data-role="char-count" hidden></span>
                    <button type="button" class="draft-btn" data-action="save-draft">
                      ${icons.bookmark}
                      <span>Save draft</span>
                    </button>
                    <button type="button" class="post-btn" data-action="publish">
                      Post
                    </button>
                  </div>
                </div>
              </div>
            </div>

            ${
              state.showFloatingActions !== false
                ? `<div class="floating-actions">
                    <button type="button" class="glass-square-btn" data-action="open-grok" aria-label="Open Grok" title="Grok">
                      ${icons.grok}
                    </button>
                    <button type="button" class="glass-square-btn" data-action="open-messages" aria-label="Open Messages" title="Messages">
                      ${icons.messages}
                    </button>
                  </div>`
                : ''
            }

            ${sceneModalMarkup}
            ${settingsModalMarkup}
            ${postModalMarkup}
          </div>
        </main>
      `;

      applyWallpaperBackground();

      const stageEl = shadow.querySelector('[data-role="stage"]');
      const bgEl = shadow.querySelector('[data-role="wallpaper-bg"]');
      if (stageEl && bgEl) {
        bgEl.insertAdjacentElement('afterend', ambientCanvas);
      }
      if (ambientController) {
        ambientController.setConfig({
          ambientMode: state.ambientMode || 'auto',
          wallpaperId: state.wallpaperId || 'rainy-midnight'
        });
      }

      if (sceneModalOpen) {
        for (const wp of storage.DEFAULT_WALLPAPERS) {
          const thumb = shadow.querySelector(`[data-scene-thumb="${wp.id}"]`);
          if (!thumb) continue;
          if (wp.type === 'asset' && wp.assetPath) {
            const url = storage.resolveAssetUrl(wp.assetPath).replace(/"/g, '\\"');
            thumb.style.backgroundImage = `url("${url}"), ${wp.fallbackGradient}`;
          } else {
            thumb.style.backgroundImage = wp.fallbackGradient;
          }
        }
      }

      const textarea = shadow.querySelector('[data-role="composer-input"]');
      if (textarea) {
        textarea.value = composerText;
        autoResizeTextarea(textarea);
      }
      updateComposerControls();
    }

    // Isolate keyboard events inside Writer so X's document-level hotkeys (j, k, l, n, /) never fire
    const stopKeyLeak = (event) => {
      event.stopPropagation();
    };
    shadow.addEventListener('keydown', stopKeyLeak);
    shadow.addEventListener('keypress', stopKeyLeak);
    shadow.addEventListener('keyup', stopKeyLeak);

    const onWindowKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (sceneModalOpen || settingsModalOpen || activePostModal || brandMenuOpen || emojiOpen || audienceOpen) {
          sceneModalOpen = false;
          settingsModalOpen = false;
          activePostModal = null;
          brandMenuOpen = false;
          emojiOpen = false;
          audienceOpen = false;
          render();
        }
      }
    };
    window.addEventListener('keydown', onWindowKeyDown);

    shadow.addEventListener('click', async (event) => {
      const target = event.target.closest('[data-action]');
      const insideStop = event.target.closest('[data-stop-prop="true"]');

      if (!target) {
        if (!insideStop && (brandMenuOpen || emojiOpen || audienceOpen)) {
          brandMenuOpen = false;
          emojiOpen = false;
          audienceOpen = false;
          render();
        }
        return;
      }

      const action = target.dataset.action;

      if (action !== 'toggle-brand-menu') brandMenuOpen = false;
      if (action !== 'toggle-emoji' && action !== 'pick-emoji') emojiOpen = false;
      if (action !== 'toggle-audience' && action !== 'pick-audience') audienceOpen = false;

      switch (action) {
        case 'toggle-brand-menu':
          brandMenuOpen = !brandMenuOpen;
          render();
          break;
        case 'set-mode':
          await commitState({
            composerScratch: composerText,
            mode: target.dataset.mode === 'standard' ? 'standard' : 'writer'
          });
          break;
        case 'open-scenes':
          sceneModalOpen = true;
          settingsModalOpen = false;
          render();
          break;
        case 'open-settings':
          settingsModalOpen = true;
          sceneModalOpen = false;
          render();
          break;
        case 'select-theme':
          await commitState({ themeId: target.dataset.themeId || 'midnight' });
          break;
        case 'select-brand-icon':
          await commitState({ brandIcon: target.dataset.brandIcon || 'bird', brandEmoji: '' });
          break;
        case 'select-ambient':
          await commitState({ ambientMode: target.dataset.ambient || 'auto' });
          break;
        case 'toggle-scene-motion':
          await commitState({ sceneMotion: state.sceneMotion === false });
          break;
        case 'select-font-family':
          await commitState({ fontFamily: target.dataset.font || 'sans' });
          break;
        case 'select-font-size':
          await commitState({ fontSize: target.dataset.size || 'default' });
          break;
        case 'select-composer-width':
          await commitState({ composerWidth: target.dataset.width || 'standard' });
          break;
        case 'select-composer-style':
          await commitState({ composerStyle: target.dataset.style || 'frosted' });
          break;
        case 'select-char-count-mode': {
          const nextMode = target.dataset.mode || 'count';
          await commitState({ charCountMode: nextMode, showCharCount: nextMode !== 'off' });
          break;
        }
        case 'toggle-dynamic-greeting':
          await commitState({ dynamicGreeting: !state.dynamicGreeting });
          break;
        case 'toggle-show-posts':
          await commitState({ showMyPosts: state.showMyPosts === false });
          break;
        case 'toggle-char-count':
          await commitState({
            showCharCount: !state.showCharCount,
            charCountMode: !state.showCharCount ? 'count' : 'off'
          });
          break;
        case 'toggle-cmd-enter':
          await commitState({ cmdEnterToPost: !state.cmdEnterToPost });
          break;
        case 'toggle-floating-actions':
          await commitState({ showFloatingActions: state.showFloatingActions === false });
          break;
        case 'clear-custom-wallpaper':
          customWallpaperUrl = null;
          replaceCustomMedia(null);
          if (typeof onClearCustomMedia === 'function') {
            await onClearCustomMedia();
          } else if (mediaStore) {
            await mediaStore.clearCustomMedia();
          }
          await commitState({
            wallpaperId: 'rainy-midnight',
            customWallpaperName: null,
            customWallpaperKind: null
          });
          showToast('Reverted to Rainy Midnight');
          break;
        case 'reset-preferences':
          await commitState({
            themeId: storage.DEFAULT_STATE.themeId,
            brandIcon: storage.DEFAULT_STATE.brandIcon,
            brandEmoji: storage.DEFAULT_STATE.brandEmoji,
            wallpaperId: 'rainy-midnight',
            wallpaperDim: storage.DEFAULT_STATE.wallpaperDim,
            wallpaperBlur: storage.DEFAULT_STATE.wallpaperBlur,
            ambientMode: storage.DEFAULT_STATE.ambientMode,
            sceneMotion: storage.DEFAULT_STATE.sceneMotion,
            composerStyle: storage.DEFAULT_STATE.composerStyle,
            composerWidth: storage.DEFAULT_STATE.composerWidth,
            fontFamily: storage.DEFAULT_STATE.fontFamily,
            fontSize: storage.DEFAULT_STATE.fontSize,
            charCountMode: storage.DEFAULT_STATE.charCountMode,
            dynamicGreeting: storage.DEFAULT_STATE.dynamicGreeting,
            showMyPosts: storage.DEFAULT_STATE.showMyPosts,
            showFloatingActions: storage.DEFAULT_STATE.showFloatingActions,
            promptHeading: storage.DEFAULT_STATE.promptHeading,
            showCharCount: storage.DEFAULT_STATE.showCharCount,
            cmdEnterToPost: storage.DEFAULT_STATE.cmdEnterToPost
          });
          showToast('Settings reset to defaults');
          break;
        case 'toggle-sidebar':
          await commitState({ sidebarCollapsed: !state.sidebarCollapsed });
          break;
        case 'toggle-search':
          searchOpen = !searchOpen;
          if (!searchOpen) searchQuery = '';
          render();
          if (searchOpen) {
            shadow.querySelector('[data-role="search-input"]')?.focus();
          }
          break;
        case 'clear-search': {
          searchQuery = '';
          const input = shadow.querySelector('[data-role="search-input"]');
          if (input) {
            input.value = '';
            input.focus();
          }
          updateSidebarListsInPlace();
          break;
        }
        case 'new-post':
          await resetComposer();
          break;
        case 'go-profile': {
          await commitState({ composerScratch: composerText }, { rerender: false });
          const res = bridge.navigateToProfile(state.userHandle);
          if (!res.ok) {
            showToast('Profile navigation runs on x.com');
          }
          break;
        }
        case 'toggle-drafts':
          await commitState({ draftsOpen: !state.draftsOpen });
          break;
        case 'toggle-posts':
          await commitState({ postsOpen: !state.postsOpen });
          break;
        case 'load-draft': {
          const draft = (state.drafts || []).find((d) => d.id === target.dataset.id);
          if (draft) await loadDraft(draft);
          break;
        }
        case 'delete-draft':
          await deleteDraft(target.dataset.id);
          break;
        case 'view-post': {
          const post = (state.posts || []).find((p) => p.id === target.dataset.id);
          if (post) {
            activePostModal = post;
            render();
          }
          break;
        }
        case 'reuse-post':
          if (activePostModal) {
            const preserved = await autoPreserveUnsavedDraft();
            if (!preserved) break;
            composerText = activePostModal.text;
            activeDraftId = null;
            activePostModal = null;
            await commitState({ composerScratch: composerText });
            shadow.querySelector('[data-role="composer-input"]')?.focus();
          }
          break;
        case 'open-post-url': {
          const safeUrl = storage.sanitizeXPostUrl(
            activePostModal?.url,
            activePostModal?.screenName,
            activePostModal?.id
          );
          if (safeUrl) {
            window.open(safeUrl, '_blank', 'noopener');
          } else {
            showToast('External post links open on x.com');
          }
          break;
        }
        case 'save-draft':
          await saveCurrentDraft();
          break;
        case 'publish':
          await handlePublish();
          break;
        case 'add-media':
          shadow.querySelector('[data-role="media-file"]')?.click();
          break;
        case 'remove-media': {
          const id = target.dataset.id;
          const match = attachedFiles.find((f) => f.id === id);
          if (match?.url) URL.revokeObjectURL(match.url);
          attachedFiles = attachedFiles.filter((f) => f.id !== id);
          render();
          break;
        }
        case 'toggle-poll':
          poll = poll.enabled
            ? { enabled: false, choices: ['', ''], days: 1 }
            : { enabled: true, choices: ['', ''], days: 1 };
          render();
          break;
        case 'add-poll-choice':
          if (poll.choices.length < 4) {
            poll = { ...poll, choices: [...poll.choices, ''] };
            render();
          }
          break;
        case 'toggle-emoji':
          emojiOpen = !emojiOpen;
          render();
          break;
        case 'pick-emoji':
          insertAtCursor(target.dataset.emoji || '');
          emojiOpen = false;
          render();
          break;
        case 'toggle-audience':
          audienceOpen = !audienceOpen;
          render();
          break;
        case 'pick-audience':
          audience = target.dataset.audience || 'everyone';
          audienceOpen = false;
          render();
          break;
        case 'reset-audience':
          audience = 'everyone';
          render();
          break;
        case 'native-gif':
        case 'native-schedule':
        case 'native-location': {
          const toolName = action.replace('native-', '');
          const res = await bridge.openNativeTool(toolName);
          if (!res.ok) {
            showToast(`Native ${toolName} picker runs on x.com`);
          }
          break;
        }
        case 'open-grok': {
          await commitState({ composerScratch: composerText }, { rerender: false });
          const res = bridge.openGrok();
          if (!res.ok) showToast('Grok opens directly on x.com');
          break;
        }
        case 'open-messages': {
          await commitState({ composerScratch: composerText }, { rerender: false });
          const res = bridge.openMessages();
          if (!res.ok) showToast('Messages open directly on x.com');
          break;
        }
        case 'select-wallpaper':
          await commitState({ wallpaperId: target.dataset.wallpaper });
          break;
        case 'trigger-wallpaper-upload':
          shadow.querySelector('[data-role="wallpaper-file"]')?.click();
          break;
        case 'close-modals':
          if (event.target === target || target.tagName === 'BUTTON') {
            sceneModalOpen = false;
            settingsModalOpen = false;
            activePostModal = null;
            render();
          }
          break;
        default:
          break;
      }
    });

    shadow.addEventListener('input', (event) => {
      const target = event.target;
      const role = target.dataset?.role;

      if (role === 'composer-input') {
        composerText = target.value;
        autoResizeTextarea(target);
        updateComposerControls();
        scheduleScratchPersist();
      } else if (role === 'search-input') {
        searchQuery = target.value;
        updateSidebarListsInPlace();
      } else if (role === 'poll-choice') {
        const idx = Number(target.dataset.index);
        if (!Number.isNaN(idx)) {
          poll.choices[idx] = target.value;
          updateComposerControls();
        }
      } else if (role === 'dim-slider') {
        const dim = Number(target.value);
        state = { ...state, wallpaperDim: dim };
        const stage = shadow.querySelector('[data-role="stage"]');
        if (stage) stage.style.setProperty('--dim', String(dim));
        const dimVal = shadow.querySelector('[data-role="dim-val"]');
        if (dimVal) dimVal.textContent = `${Math.round(dim * 100)}%`;
      } else if (role === 'blur-slider') {
        const blur = Number(target.value);
        state = { ...state, wallpaperBlur: blur };
        const stage = shadow.querySelector('[data-role="stage"]');
        if (stage) stage.style.setProperty('--blur', `${blur}px`);
        const blurVal = shadow.querySelector('[data-role="blur-val"]');
        if (blurVal) blurVal.textContent = `${blur}px`;
      } else if (role === 'heading-input') {
        state = { ...state, promptHeading: target.value };
        const heading = shadow.querySelector('.composer-heading');
        if (heading) heading.textContent = target.value;
      } else if (role === 'brand-emoji-input') {
        state = { ...state, brandEmoji: target.value };
      }
    });

    shadow.addEventListener('change', async (event) => {
      const target = event.target;
      const role = target.dataset?.role;

      if (role === 'dim-slider') {
        const dim = Number(target.value);
        await commitState({ wallpaperDim: dim }, { rerender: false });
      } else if (role === 'blur-slider') {
        const blur = Number(target.value);
        await commitState({ wallpaperBlur: blur }, { rerender: false });
      } else if (role === 'heading-input') {
        await commitState({ promptHeading: target.value });
      } else if (role === 'brand-emoji-input') {
        await commitState({ brandEmoji: target.value.trim() });
      } else if (role === 'poll-days') {
        poll.days = Number(target.value) || 1;
      } else if (role === 'media-file') {
        const files = Array.from(target.files || []).slice(0, 4 - attachedFiles.length);
        for (const file of files) {
          attachedFiles.push({
            id: 'media-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
            file,
            url: URL.createObjectURL(file)
          });
        }
        target.value = '';
        render();
      } else if (role === 'wallpaper-file') {
        const file = target.files?.[0];
        target.value = '';
        if (!file) return;
        try {
          if (typeof onSaveCustomMedia === 'function') {
            const savedMedia = await onSaveCustomMedia(file);
            replaceCustomMedia(savedMedia);
            const ok = await commitState({
              wallpaperId: 'custom',
              customWallpaperName: file.name,
              customWallpaperKind: savedMedia.kind
            });
            if (ok) {
              showToast(
                savedMedia.kind === 'video' ? 'Animated video background applied' : 'Custom scene applied'
              );
            }
          } else if (mediaStore) {
            const record = await mediaStore.saveCustomMedia(file);
            const objectUrl = URL.createObjectURL(record.blob);
            replaceCustomMedia({ url: objectUrl, kind: record.kind, isObjectUrl: true });
            const ok = await commitState({
              wallpaperId: 'custom',
              customWallpaperName: record.name,
              customWallpaperKind: record.kind
            });
            if (ok) {
              showToast(
                record.kind === 'video' ? 'Animated video background applied' : 'Custom scene applied'
              );
            }
          } else {
            const compressed = await compressImageToDataUrl(file);
            if (typeof onSaveCustomWallpaper === 'function') {
              await onSaveCustomWallpaper(compressed);
            } else {
              await storage.saveCustomWallpaper(compressed);
            }
            customWallpaperUrl = compressed;
            const ok = await commitState({
              wallpaperId: 'custom',
              customWallpaperName: file.name,
              customWallpaperKind: 'image'
            });
            if (ok) showToast('Custom scene applied');
          }
        } catch (err) {
          showToast(err?.message || 'Could not apply custom scene', true);
        }
      }
    });

    function handleKeyDown(event) {
      const origin =
        (typeof event.composedPath === 'function' ? event.composedPath()[0] : null) ||
        event.target;
      const role = origin?.dataset?.role;

      if (role === 'composer-input' && (event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        if (state.cmdEnterToPost) {
          event.preventDefault();
          handlePublish();
        }
      } else if (role === 'search-input' && event.key === 'Enter') {
        event.preventDefault();
        if (searchQuery.trim()) {
          bridge.searchOnX(searchQuery);
        }
      } else if (event.key === 'Escape') {
        if (sceneModalOpen || settingsModalOpen || activePostModal || brandMenuOpen || emojiOpen || audienceOpen) {
          sceneModalOpen = false;
          settingsModalOpen = false;
          activePostModal = null;
          brandMenuOpen = false;
          emojiOpen = false;
          audienceOpen = false;
          render();
        }
      }
    }

    shadow.addEventListener('keydown', handleKeyDown);

    render();

    return {
      handleKeyDown,
      updateState(nextState, nextCustomWallpaper, nextCustomMedia) {
        state = { ...nextState };
        if (nextCustomWallpaper !== undefined) {
          customWallpaperUrl = nextCustomWallpaper;
        }
        if (nextCustomMedia !== undefined) {
          replaceCustomMedia(nextCustomMedia);
        }
        render();
      },
      destroy() {
        if (scratchTimer) {
          clearTimeout(scratchTimer);
          scratchTimer = null;
          Promise.resolve(onStateChange({ ...state, composerScratch: composerText })).catch(() => {});
        }
        if (ambientController) ambientController.destroy();
        document.removeEventListener('visibilitychange', syncVideoPlayback);
        if (bgVideo.src) {
          bgVideo.pause();
          bgVideo.removeAttribute('src');
        }
        replaceCustomMedia(null);
        clearAttachedFiles();
        clearTimeout(toastTimer);
        window.removeEventListener('keydown', onWindowKeyDown);
        shadow.innerHTML = '';
      }
    };
  }

  window.XWriterUI = { createWriterApp, compressImageToDataUrl };
})();
