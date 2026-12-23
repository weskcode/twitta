(() => {
  'use strict';

  function createNoiseBuffer(ctx, type = 'pink', seconds = 3) {
    const sampleRate = ctx.sampleRate || 44100;
    const length = Math.floor(sampleRate * seconds);
    const fade = Math.floor(sampleRate * 0.25);
    const buffer = ctx.createBuffer(2, length, sampleRate);

    for (let ch = 0; ch < 2; ch += 1) {
      const data = buffer.getChannelData(ch);
      const raw = new Float32Array(length + fade);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      let lastBrown = 0;

      for (let i = 0; i < raw.length; i += 1) {
        const white = Math.random() * 2 - 1;
        if (type === 'brown') {
          lastBrown = (lastBrown + 0.02 * white) / 1.02;
          raw[i] = Math.max(-1, Math.min(1, lastBrown * 3.2));
        } else {
          // Paul Kellet pink-noise approximation
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.0168980;
          const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.05;
          b6 = white * 0.115926;
          raw[i] = Math.max(-1, Math.min(1, pink));
        }
      }

      // Blend the tail into the head so the loop point has no audible click
      data.set(raw.subarray(0, length));
      for (let i = 0; i < fade; i += 1) {
        const t = i / fade;
        data[i] = raw[i] * t + raw[length + i] * (1 - t);
      }
    }
    return buffer;
  }

  // Measured so each soundscape sits at a similar level for the same slider position
  const MODE_TRIM = { rain: 2, fireplace: 0.8, room: 1.3 };

  function createSoundController() {
    let ctx = null;
    let masterGain = null;
    let activeNodes = [];
    let crackleTimer = null;
    let mode = 'off';
    let volume = 0.35;
    let muted = false;
    let destroyed = false;
    let suspendTimer = null;
    let chimeUntil = 0;

    function getAudioCtor() {
      return window.AudioContext || window.webkitAudioContext || null;
    }

    function ensureContext() {
      if (destroyed) return null;
      if (ctx) return ctx;
      const Ctor = getAudioCtor();
      if (!Ctor) return null;
      ctx = new Ctor();
      masterGain = ctx.createGain();
      masterGain.gain.value = 0.0001;
      masterGain.connect(ctx.destination);
      return ctx;
    }

    function isAudible() {
      return mode !== 'off' && !muted && !document.hidden;
    }

    function resume() {
      if (!ctx || destroyed || ctx.state !== 'suspended') return;
      if (isAudible() || Date.now() < chimeUntil) ctx.resume().catch(() => {});
    }

    function scheduleSuspend() {
      clearTimeout(suspendTimer);
      const wait = Math.max(320, chimeUntil - Date.now());
      suspendTimer = setTimeout(() => {
        if (destroyed || !ctx || isAudible()) return;
        if (mode === 'off') stopNodes();
        if (ctx.state === 'running') ctx.suspend().catch(() => {});
      }, wait);
    }

    function stopNodes() {
      clearInterval(crackleTimer);
      crackleTimer = null;
      for (const node of activeNodes) {
        try {
          if (typeof node.stop === 'function') node.stop();
        } catch {
          // Already stopped
        }
        try {
          if (typeof node.disconnect === 'function') node.disconnect();
        } catch {
          // Already disconnected
        }
      }
      activeNodes = [];
    }

    function scheduleSoftPop(freqMin, freqMax, duration, gainPeak) {
      if (!ctx || !masterGain || ctx.state !== 'running' || !isAudible()) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const popGain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freqMin + Math.random() * (freqMax - freqMin), now);
      osc.frequency.exponentialRampToValueAtTime(freqMin * 0.45, now + duration);
      popGain.gain.setValueAtTime(0.0001, now);
      popGain.gain.linearRampToValueAtTime(gainPeak, now + 0.004);
      popGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(popGain);
      popGain.connect(masterGain);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    function buildGraph(nextMode) {
      stopNodes();
      if (nextMode === 'off' || destroyed) return;

      const audio = ensureContext();
      if (!audio) return;

      if (nextMode === 'rain') {
        const src = audio.createBufferSource();
        src.buffer = createNoiseBuffer(audio, 'pink', 3);
        src.loop = true;

        const lowpass = audio.createBiquadFilter();
        lowpass.type = 'lowpass';
        lowpass.frequency.value = 1450;

        const highpass = audio.createBiquadFilter();
        highpass.type = 'highpass';
        highpass.frequency.value = 260;

        src.connect(highpass);
        highpass.connect(lowpass);
        lowpass.connect(masterGain);
        src.start();
        activeNodes.push(src, highpass, lowpass);

        // Occasional delicate raindrop taps on window glass
        crackleTimer = setInterval(() => {
          if (Math.random() < 0.42) {
            scheduleSoftPop(950, 1850, 0.045, 0.028);
          }
        }, 420);
      } else if (nextMode === 'fireplace') {
        const src = audio.createBufferSource();
        src.buffer = createNoiseBuffer(audio, 'brown', 3);
        src.loop = true;

        const lowpass = audio.createBiquadFilter();
        lowpass.type = 'lowpass';
        lowpass.frequency.value = 340;

        src.connect(lowpass);
        lowpass.connect(masterGain);
        src.start();
        activeNodes.push(src, lowpass);

        // Soft hearth crackles
        crackleTimer = setInterval(() => {
          if (Math.random() < 0.52) {
            scheduleSoftPop(1600, 3400, 0.022, 0.045);
          }
        }, 280);
      } else if (nextMode === 'room') {
        const src = audio.createBufferSource();
        src.buffer = createNoiseBuffer(audio, 'brown', 3);
        src.loop = true;

        const bandpass = audio.createBiquadFilter();
        bandpass.type = 'bandpass';
        bandpass.frequency.value = 520;
        bandpass.Q.value = 0.7;

        src.connect(bandpass);
        bandpass.connect(masterGain);
        src.start();
        activeNodes.push(src, bandpass);
      }
    }

    function rampVolume(target, duration = 0.35) {
      if (!ctx || !masterGain) return;
      const now = ctx.currentTime;
      const clamped = Math.max(0.0001, Math.min(1.8, target));
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), now);
      masterGain.gain.linearRampToValueAtTime(clamped, now + duration);
    }

    function applyLevel() {
      if (!ctx) return;
      if (isAudible()) {
        clearTimeout(suspendTimer);
        resume();
        rampVolume(volume * MODE_TRIM[mode], 0.4);
      } else {
        rampVolume(0.0001, 0.25);
        scheduleSuspend();
      }
    }

    function setConfig({ soundMode = 'off', soundVolume = 0.35, soundMuted = false } = {}) {
      if (destroyed) return;
      const nextMode = ['off', 'rain', 'fireplace', 'room'].includes(soundMode) ? soundMode : 'off';
      const nextVolume = Math.max(0.05, Math.min(0.85, Number(soundVolume) || 0.35));
      const nextMuted = Boolean(soundMuted);
      const modeChanged = nextMode !== mode;
      if (!modeChanged && nextVolume === volume && nextMuted === muted) return;

      mode = nextMode;
      volume = nextVolume;
      muted = nextMuted;
      if (modeChanged && mode !== 'off') buildGraph(mode);
      applyLevel();
    }

    function playChime() {
      if (destroyed) return;
      const audio = ensureContext();
      if (!audio) return;
      chimeUntil = Date.now() + 1600;
      if (audio.state === 'suspended') audio.resume().catch(() => {});
      scheduleSuspend();
      const now = audio.currentTime;
      const notes = [523.25, 659.25, 783.99];
      notes.forEach((freq, idx) => {
        const osc = audio.createOscillator();
        const g = audio.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.14);
        g.gain.setValueAtTime(0.0001, now + idx * 0.14);
        g.gain.linearRampToValueAtTime(0.09, now + idx * 0.14 + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.9);
        osc.connect(g);
        g.connect(audio.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.95);
      });
    }

    const onVisibility = () => applyLevel();
    document.addEventListener('visibilitychange', onVisibility);

    function destroy() {
      destroyed = true;
      mode = 'off';
      clearTimeout(suspendTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      stopNodes();
      if (ctx) {
        if (typeof ctx.close === 'function') {
          ctx.close().catch(() => {});
        }
        ctx = null;
        masterGain = null;
      }
    }

    return {
      setConfig,
      resume,
      playChime,
      getMode: () => mode,
      destroy
    };
  }

  window.XWriterSound = {
    createSoundController
  };
})();
