/**
 * Client-side signature trimming & gentle contrast sharpening helper.
 * Removes excess transparent/white padding around ink strokes so saved
 * signatures display clearly on screen and in PDF reports without altering
 * the original database record.
 */
export interface TrimSignatureOptions {
  /** Target minimum pixel height for the output canvas (helps crisp PDF printing). */
  minHeight?: number;
  /** Maximum pixel width for the output canvas. */
  maxWidth?: number;
  /** Maximum pixel height for the output canvas. */
  maxHeight?: number;
  /** Fill background with solid white (recommended for PDF) or keep transparent. */
  whiteBackground?: boolean;
  /** Darken/sharpen faint anti-aliased ink pixels to reduce muddy/pixelated edges. */
  enhanceInk?: boolean;
}

export async function trimAndSharpenSignature(
  dataUrl: string | null | undefined,
  options: TrimSignatureOptions = {}
): Promise<string | null> {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return dataUrl;
  }

  const {
    minHeight = 220,
    maxWidth = 1000,
    maxHeight = 360,
    whiteBackground = true,
    enhanceInk = true,
  } = options;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(dataUrl);
          return;
        }

        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        const ctx = off.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }

        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, w, h);
        const { data } = imgData;

        let minX = w;
        let minY = h;
        let maxX = -1;
        let maxY = -1;

        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const idx = (y * w + x) * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const a = data[idx + 3];
            const isInk = a > 20 && (r < 242 || g < 242 || b < 242);
            if (isInk) {
              if (x < minX) minX = x;
              if (y < minY) minY = y;
              if (x > maxX) maxX = x;
              if (y > maxY) maxY = y;
            }
          }
        }

        if (maxX < minX || maxY < minY) {
          resolve(dataUrl);
          return;
        }

        const cropW = maxX - minX + 1;
        const cropH = maxY - minY + 1;
        const pad = Math.round(Math.max(cropW, cropH) * 0.06) + 6;
        const sx = Math.max(0, minX - pad);
        const sy = Math.max(0, minY - pad);
        const sw = Math.min(w - sx, cropW + pad * 2);
        const sh = Math.min(h - sy, cropH + pad * 2);

        // Compute clean target scale (upscale gently for crisp output, cap extremes)
        let scale = 1;
        if (sh < minHeight) {
          scale = Math.min(minHeight / sh, 3);
        }
        if (sw * scale > maxWidth) {
          scale = maxWidth / sw;
        }
        if (sh * scale > maxHeight) {
          scale = maxHeight / sh;
        }

        const outW = Math.max(1, Math.round(sw * scale));
        const outH = Math.max(1, Math.round(sh * scale));

        const out = document.createElement('canvas');
        out.width = outW;
        out.height = outH;
        const octx = out.getContext('2d');
        if (!octx) {
          resolve(dataUrl);
          return;
        }

        if (whiteBackground) {
          octx.fillStyle = '#FFFFFF';
          octx.fillRect(0, 0, outW, outH);
        }

        octx.imageSmoothingEnabled = true;
        octx.imageSmoothingQuality = 'high';
        octx.drawImage(off, sx, sy, sw, sh, 0, 0, outW, outH);

        // Gentle ink contrast boost so upscaled strokes read smoothly dark & crisp
        if (enhanceInk) {
          const outImg = octx.getImageData(0, 0, outW, outH);
          const px = outImg.data;
          for (let i = 0; i < px.length; i += 4) {
            const a = px[i + 3];
            if (a < 15) continue;
            const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
            if (lum < 215) {
              // Darken faint stroke pixels smoothly toward crisp charcoal #111111
              const strength = Math.min(1, (215 - lum) / 140);
              const target = Math.round(255 - strength * 238);
              px[i] = Math.min(px[i], target);
              px[i + 1] = Math.min(px[i + 1], target);
              px[i + 2] = Math.min(px[i + 2], target);
              if (!whiteBackground) {
                px[i + 3] = Math.min(255, Math.round(a + (255 - a) * strength * 0.65));
              }
            } else if (whiteBackground) {
              px[i] = 255;
              px[i + 1] = 255;
              px[i + 2] = 255;
            }
          }
          octx.putImageData(outImg, 0, 0);
        }

        resolve(out.toDataURL('image/png'));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
