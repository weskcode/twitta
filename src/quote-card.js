(() => {
  'use strict';

  const FONT_SIZES = [38, 33, 28, 24];

  function splitGraphemes(text) {
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      return Array.from(new Intl.Segmenter().segment(text), (part) => part.segment);
    }
    return Array.from(text);
  }

  function wrapLines(ctx, text, maxWidth) {
    const paragraphs = String(text || '').replace(/\r\n/g, '\n').split('\n');
    const lines = [];

    for (const para of paragraphs) {
      if (!para.trim()) {
        lines.push('');
        continue;
      }
      const words = para.split(/\s+/);
      let current = '';
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (ctx.measureText(candidate).width <= maxWidth) {
          current = candidate;
        } else {
          if (current) lines.push(current);
          // Break overly long unspaced tokens cleanly
          if (ctx.measureText(word).width > maxWidth) {
            let chunk = '';
            for (const ch of splitGraphemes(word)) {
              if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
                lines.push(chunk);
                chunk = ch;
              } else {
                chunk += ch;
              }
            }
            current = chunk;
          } else {
            current = word;
          }
        }
      }
      if (current) lines.push(current);
    }

    return lines;
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function fitText(ctx, text, maxWidth, maxHeight, fontStack) {
    let fit = null;
    for (const fontSize of FONT_SIZES) {
      ctx.font = `500 ${fontSize}px ${fontStack}`;
      const lineHeight = Math.round(fontSize * 1.48);
      fit = { fontSize, lineHeight, lines: wrapLines(ctx, text, maxWidth), truncated: false };
      if (fit.lines.length * lineHeight <= maxHeight) return fit;
    }

    const maxLines = Math.floor(maxHeight / fit.lineHeight);
    const lines = fit.lines.slice(0, maxLines);
    const last = splitGraphemes(lines[maxLines - 1]);
    while (last.length > 0 && ctx.measureText(`${last.join('')}…`).width > maxWidth) last.pop();
    lines[maxLines - 1] = `${last.join('').trimEnd()}…`;
    return { ...fit, lines, truncated: true };
  }

  // Fetching from the content script keeps the canvas untainted and avoids X's img-src policy
  async function loadBackground(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Background returned status ${response.status}`);
    return createImageBitmap(await response.blob());
  }

  // createImageBitmap rejects SVG, so pattern tiles load as an image element
  async function loadTile(url) {
    const tile = new Image();
    tile.src = url;
    await tile.decode();
    return tile;
  }

  async function renderQuoteCard({
    text,
    handle = null,
    wallpaperUrl = null,
    isPattern = false,
    videoFrame = null,
    isLightTheme = false,
    fontFamily = 'editorial'
  }) {
    const trimmed = String(text || '').trim();
    if (!trimmed) {
      throw new Error('Write something first to export a quote card.');
    }

    const width = 1200;
    const height = 675;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');

    // Background base gradient
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#141720');
    bgGrad.addColorStop(0.55, '#0e1015');
    bgGrad.addColorStop(1, '#1c1511');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    let background = videoFrame;
    let backgroundMissing = false;
    if (!background && wallpaperUrl) {
      try {
        background = isPattern ? await loadTile(wallpaperUrl) : await loadBackground(wallpaperUrl);
      } catch {
        backgroundMissing = true;
      }
    }
    if (background && isPattern) {
      ctx.fillStyle = ctx.createPattern(background, 'repeat');
      ctx.fillRect(0, 0, width, height);
    } else if (background) {
      const sourceWidth = background.videoWidth || background.width;
      const sourceHeight = background.videoHeight || background.height;
      const scale = Math.max(width / sourceWidth, height / sourceHeight);
      const dw = sourceWidth * scale;
      const dh = sourceHeight * scale;
      ctx.drawImage(background, (width - dw) / 2, (height - dh) / 2, dw, dh);
    }

    // Soft atmospheric vignette
    const scrim = ctx.createRadialGradient(
      width / 2,
      height / 2,
      width * 0.14,
      width / 2,
      height / 2,
      width * 0.7
    );
    const tiled = background && isPattern;
    scrim.addColorStop(0, `rgba(8, 9, 12, ${tiled ? 0 : 0.24})`);
    scrim.addColorStop(1, `rgba(6, 7, 10, ${tiled ? 0.16 : 0.62})`);
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, width, height);

    // Font selection
    const fontStack =
      fontFamily === 'mono'
        ? '"SF Mono", Menlo, Consolas, monospace'
        : fontFamily === 'sans'
          ? '-apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif'
          : '"Iowan Old Style", "New York", Georgia, serif';

    const cardWidth = 860;
    const padX = 56;
    const padY = 48;
    const footerHeight = 46;
    const maxCardHeight = 560;
    const { fontSize, lineHeight, lines, truncated } = fitText(
      ctx,
      trimmed,
      cardWidth - padX * 2,
      maxCardHeight - padY * 2 - footerHeight,
      fontStack
    );
    const cardHeight = Math.max(240, lines.length * lineHeight + padY * 2 + footerHeight);
    const cardX = (width - cardWidth) / 2;
    const cardY = (height - cardHeight) / 2;

    // Frosted card surface
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 44;
    ctx.shadowOffsetY = 18;
    drawRoundedRect(ctx, cardX, cardY, cardWidth, cardHeight, 26);
    ctx.fillStyle = isLightTheme ? 'rgba(250, 246, 239, 0.9)' : 'rgba(16, 16, 19, 0.82)';
    ctx.fill();
    ctx.restore();

    drawRoundedRect(ctx, cardX, cardY, cardWidth, cardHeight, 26);
    ctx.strokeStyle = isLightTheme ? 'rgba(40, 32, 24, 0.16)' : 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Body text
    ctx.fillStyle = isLightTheme ? '#1c1917' : '#f5f5f7';
    ctx.font = `500 ${fontSize}px ${fontStack}`;
    ctx.textBaseline = 'top';
    let cursorY = cardY + padY;
    for (const line of lines) {
      ctx.fillText(line, cardX + padX, cursorY);
      cursorY += lineHeight;
    }

    // Subtle footer divider & attribution
    const footY = cardY + cardHeight - padY - 14;
    ctx.font = '500 18px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillStyle = isLightTheme ? 'rgba(28, 25, 23, 0.56)' : 'rgba(244, 244, 245, 0.55)';
    const leftMeta = handle ? `@${String(handle).replace(/^@/, '')}` : '';
    if (leftMeta) {
      ctx.fillText(leftMeta, cardX + padX, footY);
    }

    const brandText = 'Twitta';
    const brandWidth = ctx.measureText(brandText).width;
    ctx.fillText(brandText, cardX + cardWidth - padX - brandWidth, footY);

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('Could not encode PNG image.'));
        },
        'image/png'
      );
    });
    return { blob, truncated, backgroundMissing };
  }

  function downloadBlob(blob, filename = 'twitta-card.png') {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  window.XWriterQuoteCard = {
    wrapLines,
    fitText,
    renderQuoteCard,
    downloadBlob
  };
})();
