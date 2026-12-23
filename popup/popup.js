(() => {
  'use strict';

  const storage = window.XWriterStorage;
  const statusPill = document.getElementById('status-pill');
  const themeList = document.getElementById('theme-list');
  const sceneList = document.getElementById('scene-list');
  const ambientRow = document.getElementById('ambient-row');
  const openBtn = document.getElementById('open-x');
  const modeButtons = Array.from(document.querySelectorAll('.mode-btn'));

  const AMBIENT_MODES = [
    { id: 'auto', label: 'Auto' },
    { id: 'rain', label: 'Rain' },
    { id: 'dust', label: 'Dust' },
    { id: 'fireflies', label: 'Glow' },
    { id: 'snow', label: 'Snow' },
    { id: 'stars', label: 'Stars' },
    { id: 'off', label: 'Off' }
  ];

  let state = { ...storage.DEFAULT_STATE };

  function render() {
    const isWriter = state.mode === 'writer';
    statusPill.textContent = isWriter ? 'Active' : 'Standard';
    statusPill.classList.toggle('is-on', isWriter);

    for (const btn of modeButtons) {
      btn.classList.toggle('is-active', btn.dataset.mode === state.mode);
    }

    const currentTheme = state.themeId || 'midnight';
    themeList.innerHTML = (storage.DEFAULT_THEMES || [])
      .map(
        (t) =>
          `<button type="button" class="theme-btn ${currentTheme === t.id ? 'is-active' : ''}" data-theme="${t.id}"><span class="dot" style="background:${t.accent}"></span><span>${t.name}</span></button>`
      )
      .join('');

    const currentScene = state.autoScene ? storage.resolveAutoScene() : state.wallpaperId;
    sceneList.innerHTML = storage.DEFAULT_WALLPAPERS.map(
      (wp) =>
        `<button type="button" class="scene-btn ${currentScene === wp.id ? 'is-active' : ''}" data-wallpaper="${wp.id}">${wp.name}</button>`
    ).join('');

    const currentAmbient = state.ambientMode || 'auto';
    ambientRow.innerHTML = AMBIENT_MODES.map(
      (opt) =>
        `<button type="button" class="ambient-btn ${currentAmbient === opt.id ? 'is-active' : ''}" data-ambient="${opt.id}">${opt.label}</button>`
    ).join('');
  }

  async function patchState(patch) {
    state = await storage.updateState((latest) => ({ ...latest, ...patch }));
    render();
  }

  for (const btn of modeButtons) {
    btn.addEventListener('click', () => {
      patchState({ mode: btn.dataset.mode });
    });
  }

  themeList.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-theme]');
    if (!btn) return;
    patchState({ themeId: btn.dataset.theme });
  });

  sceneList.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-wallpaper]');
    if (!btn) return;
    patchState({ wallpaperId: btn.dataset.wallpaper, autoScene: false });
  });

  ambientRow.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-ambient]');
    if (!btn) return;
    patchState({ ambientMode: btn.dataset.ambient });
  });

  openBtn.addEventListener('click', () => {
    if (typeof chrome !== 'undefined' && chrome.tabs) {
      chrome.tabs.create({ url: 'https://x.com/home' });
    } else {
      window.open('https://x.com/home', '_blank', 'noopener');
    }
  });

  storage.loadState().then((loaded) => {
    state = loaded;
    render();
  });
})();
