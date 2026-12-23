(() => {
  'use strict';

  function resolveEffect(ambientMode, wallpaperId) {
    if (ambientMode === 'off') return 'off';
    if (ambientMode === 'rain') return 'rain';
    if (ambientMode === 'dust') return 'dust';
    if (ambientMode === 'fireflies') return 'fireflies';
    if (ambientMode === 'snow') return 'snow';
    if (ambientMode === 'stars') return 'stars';

    if (String(wallpaperId).startsWith('pattern-')) return 'off';

    // 'auto' matches each Studio Ghibli scene naturally
    switch (wallpaperId) {
      case 'rainy-midnight':
        return 'rain';
      case 'sunlit-study':
        return 'dust';
      case 'rainy-veranda':
        return 'rain-fireflies';
      case 'minimal-night':
        return 'stars';
      default:
        return 'dust';
    }
  }

  function createRainParticles(width, height, count) {
    const drops = [];
    for (let i = 0; i < count; i += 1) {
      drops.push({
        x: Math.random() * (width + 160) - 80,
        y: Math.random() * height,
        len: 14 + Math.random() * 22,
        speed: 260 + Math.random() * 240,
        drift: -28 - Math.random() * 24,
        alpha: 0.08 + Math.random() * 0.14,
        width: 0.7 + Math.random() * 0.7
      });
    }
    const beads = [];
    for (let i = 0; i < 14; i += 1) {
      beads.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 1.1 + Math.random() * 1.4,
        speed: 6 + Math.random() * 14,
        alpha: 0.12 + Math.random() * 0.14,
        wobble: Math.random() * Math.PI * 2
      });
    }
    return { drops, beads };
  }

  function createDustParticles(width, height, count) {
    const motes = [];
    for (let i = 0; i < count; i += 1) {
      motes.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 0.9 + Math.random() * 2.1,
        vx: 4 + Math.random() * 9,
        vy: -2 - Math.random() * 6,
        phase: Math.random() * Math.PI * 2,
        phaseSpeed: 0.4 + Math.random() * 0.7,
        alpha: 0.12 + Math.random() * 0.28,
        warmth: Math.random()
      });
    }
    return motes;
  }

  function createFireflies(width, height, count) {
    const flies = [];
    for (let i = 0; i < count; i += 1) {
      // Keep fireflies subtly framed along the outer garden edges, not over the composer text
      const side = Math.random() < 0.5 ? Math.random() * 0.3 : 0.7 + Math.random() * 0.3;
      flies.push({
        x: side * width,
        y: (0.28 + Math.random() * 0.65) * height,
        r: 1.8 + Math.random() * 2.2,
        vx: (Math.random() - 0.5) * 14,
        vy: (Math.random() - 0.5) * 10,
        phase: Math.random() * Math.PI * 2,
        pulseSpeed: 0.9 + Math.random() * 1.1,
        alpha: 0.3 + Math.random() * 0.45
      });
    }
    return flies;
  }

  function createSnowflakes(width, height, count) {
    const flakes = [];
    for (let i = 0; i < count; i += 1) {
      flakes.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 0.9 + Math.random() * 2.1,
        vy: 18 + Math.random() * 28,
        vx: -8 + Math.random() * 16,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.18 + Math.random() * 0.36
      });
    }
    return flakes;
  }

  function createStars(width, height, count) {
    const stars = [];
    for (let i = 0; i < count; i += 1) {
      stars.push({
        x: Math.random() * width,
        y: Math.random() * height * 0.72,
        r: 0.6 + Math.random() * 1.1,
        phase: Math.random() * Math.PI * 2,
        speed: 0.3 + Math.random() * 0.8,
        alpha: 0.12 + Math.random() * 0.24
      });
    }
    return stars;
  }

  function createAmbientController(canvas) {
    let ctx = null;
    try {
      ctx = canvas ? canvas.getContext('2d') : null;
    } catch {
      ctx = null;
    }

    let width = 0;
    let height = 0;
    let rafId = null;
    let lastTime = 0;
    let destroyed = false;
    let effect = 'rain';
    let particles = null;

    const reducedMotionQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    function isReducedMotion() {
      return Boolean(reducedMotionQuery && reducedMotionQuery.matches);
    }

    function resize() {
      if (!canvas || !ctx || destroyed) return;
      const rect = canvas.getBoundingClientRect();
      const nextW = Math.max(1, Math.round(rect.width || canvas.clientWidth || 800));
      const nextH = Math.max(1, Math.round(rect.height || canvas.clientHeight || 500));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (nextW === width && nextH === height && canvas.width === Math.round(nextW * dpr)) {
        return;
      }

      width = nextW;
      height = nextH;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      rebuildParticles();
    }

    function rebuildParticles() {
      if (width <= 0 || height <= 0) return;
      if (effect === 'rain') {
        particles = { rain: createRainParticles(width, height, 68) };
      } else if (effect === 'dust') {
        particles = { dust: createDustParticles(width, height, 42) };
      } else if (effect === 'fireflies') {
        particles = { fireflies: createFireflies(width, height, 18) };
      } else if (effect === 'rain-fireflies') {
        particles = {
          rain: createRainParticles(width, height, 52),
          fireflies: createFireflies(width, height, 14)
        };
      } else if (effect === 'snow') {
        particles = { snow: createSnowflakes(width, height, 58) };
      } else if (effect === 'stars') {
        particles = { stars: createStars(width, height, 48) };
      } else {
        particles = null;
      }
    }

    function drawRain(rain, dt) {
      ctx.save();
      ctx.lineCap = 'round';
      for (const drop of rain.drops) {
        drop.x += drop.drift * dt;
        drop.y += drop.speed * dt;
        if (drop.y > height + 30) {
          drop.y = -drop.len - Math.random() * 40;
          drop.x = Math.random() * (width + 160) - 40;
        }
        if (drop.x < -80) {
          drop.x = width + 40;
        }

        ctx.strokeStyle = `rgba(208, 224, 245, ${drop.alpha.toFixed(3)})`;
        ctx.lineWidth = drop.width;
        ctx.beginPath();
        ctx.moveTo(drop.x, drop.y);
        ctx.lineTo(drop.x + drop.drift * 0.045, drop.y + drop.len);
        ctx.stroke();
      }

      for (const bead of rain.beads) {
        bead.wobble += dt * 1.4;
        bead.y += bead.speed * dt;
        bead.x += Math.sin(bead.wobble) * 3 * dt;
        if (bead.y > height + 12) {
          bead.y = -10;
          bead.x = Math.random() * width;
        }
        ctx.fillStyle = `rgba(225, 236, 250, ${bead.alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(bead.x, bead.y, bead.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    function drawDust(motes, dt) {
      ctx.save();
      for (const mote of motes) {
        mote.phase += mote.phaseSpeed * dt;
        mote.x += (mote.vx + Math.sin(mote.phase) * 4) * dt;
        mote.y += (mote.vy + Math.cos(mote.phase * 0.7) * 3) * dt;

        if (mote.x > width + 16) mote.x = -12;
        if (mote.y < -16) mote.y = height + 12;

        const twinkle = 0.55 + 0.45 * Math.sin(mote.phase);
        const alpha = mote.alpha * twinkle;
        const r = mote.warmth > 0.4 ? 255 : 244;
        const g = mote.warmth > 0.4 ? 226 : 210;
        const b = mote.warmth > 0.4 ? 172 : 155;

        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(mote.x, mote.y, mote.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    function drawFireflies(flies, dt) {
      ctx.save();
      for (const fly of flies) {
        fly.phase += fly.pulseSpeed * dt;
        fly.x += (fly.vx + Math.sin(fly.phase * 0.6) * 8) * dt;
        fly.y += (fly.vy + Math.cos(fly.phase * 0.8) * 6) * dt;

        if (fly.x < -20) fly.x = width + 10;
        if (fly.x > width + 20) fly.x = -10;
        if (fly.y < height * 0.2) fly.vy = Math.abs(fly.vy);
        if (fly.y > height * 0.96) fly.vy = -Math.abs(fly.vy);

        const glow = 0.22 + 0.78 * (0.5 + 0.5 * Math.sin(fly.phase));
        const alpha = fly.alpha * glow;
        const radius = fly.r * (2.6 + glow);
        const grad = ctx.createRadialGradient(fly.x, fly.y, 0, fly.x, fly.y, radius);
        grad.addColorStop(0, `rgba(255, 240, 170, ${alpha.toFixed(3)})`);
        grad.addColorStop(0.4, `rgba(246, 200, 102, ${(alpha * 0.42).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(246, 200, 102, 0)');

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(fly.x, fly.y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    function drawSnow(flakes, dt) {
      ctx.save();
      for (const flake of flakes) {
        flake.phase += dt * 1.1;
        flake.x += (flake.vx + Math.sin(flake.phase) * 10) * dt;
        flake.y += flake.vy * dt;
        if (flake.y > height + 10) {
          flake.y = -8;
          flake.x = Math.random() * width;
        }
        if (flake.x < -10) flake.x = width + 8;
        if (flake.x > width + 10) flake.x = -8;

        ctx.fillStyle = `rgba(240, 246, 255, ${flake.alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(flake.x, flake.y, flake.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    function drawStars(stars, dt) {
      ctx.save();
      for (const star of stars) {
        star.phase += star.speed * dt;
        const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(star.phase));
        ctx.fillStyle = `rgba(232, 238, 255, ${(star.alpha * twinkle).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    function clearCanvas() {
      if (!ctx || !canvas) return;
      ctx.clearRect(0, 0, width || canvas.width, height || canvas.height);
    }

    function tick(now) {
      if (destroyed) return;
      rafId = null;
      if (effect === 'off' || isReducedMotion() || document.hidden) {
        clearCanvas();
        return;
      }

      const dt = lastTime ? Math.min((now - lastTime) / 1000, 0.05) : 0.016;
      lastTime = now;

      clearCanvas();
      if (particles?.rain) drawRain(particles.rain, dt);
      if (particles?.dust) drawDust(particles.dust, dt);
      if (particles?.fireflies) drawFireflies(particles.fireflies, dt);
      if (particles?.snow) drawSnow(particles.snow, dt);
      if (particles?.stars) drawStars(particles.stars, dt);

      rafId = window.requestAnimationFrame(tick);
    }

    function start() {
      if (destroyed || !ctx) return;
      if (effect === 'off' || isReducedMotion() || document.hidden) {
        stop();
        clearCanvas();
        return;
      }
      resize();
      if (!particles) rebuildParticles();
      if (rafId == null) {
        lastTime = 0;
        rafId = window.requestAnimationFrame(tick);
      }
    }

    function stop() {
      if (rafId != null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    }

    function setConfig({ ambientMode = 'auto', wallpaperId = 'rainy-midnight' } = {}) {
      const nextEffect = resolveEffect(ambientMode, wallpaperId);
      if (nextEffect !== effect) {
        effect = nextEffect;
        particles = null;
      }
      if (effect === 'off' || isReducedMotion()) {
        stop();
        clearCanvas();
      } else {
        start();
      }
    }

    const onVisibility = () => {
      if (document.hidden) {
        stop();
      } else {
        start();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const onMotionChange = () => {
      if (isReducedMotion()) {
        stop();
        clearCanvas();
      } else {
        start();
      }
    };
    if (reducedMotionQuery && typeof reducedMotionQuery.addEventListener === 'function') {
      reducedMotionQuery.addEventListener('change', onMotionChange);
    }

    let resizeObserver = null;
    if (typeof ResizeObserver === 'function' && canvas) {
      resizeObserver = new ResizeObserver(() => resize());
      resizeObserver.observe(canvas);
    }

    function destroy() {
      destroyed = true;
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      if (reducedMotionQuery && typeof reducedMotionQuery.removeEventListener === 'function') {
        reducedMotionQuery.removeEventListener('change', onMotionChange);
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      particles = null;
    }

    return { setConfig, start, stop, destroy };
  }

  window.XWriterAmbient = {
    resolveEffect,
    createAmbientController
  };
})();
