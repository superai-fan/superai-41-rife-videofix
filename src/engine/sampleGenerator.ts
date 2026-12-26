import type { ClipMetadata, SourceFrame } from '../types';
import { makeThumbnailDataUrl } from './interpolator';

/**
 * Generates a realistic 15fps studio motion sequence on Canvas with two distinct scenes
 * separated by a crisp scene cut (between frame 8 and frame 9), enabling immediate
 * visual comparison of 2x/4x smooth interpolation, slow-motion, motion vectors, and anti-ghosting.
 */
export function generateSampleLowFpsClip(width = 480, height = 270): {
  clip: ClipMetadata;
  frames: SourceFrame[];
} {
  const frameCount = 16;
  const sourceFps = 15;
  const frames: SourceFrame[] = [];

  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  const ctx = canvas ? canvas.getContext('2d') : null;
  if (canvas) {
    canvas.width = width;
    canvas.height = height;
  }

  for (let i = 0; i < frameCount; i++) {
    let data: Uint8ClampedArray;
    let thumbnailUrl = '';

    if (ctx && canvas) {
      drawSampleFrame(ctx, width, height, i, frameCount);
      const imageData = ctx.getImageData(0, 0, width, height);
      data = new Uint8ClampedArray(imageData.data);
      thumbnailUrl = makeThumbnailDataUrl(data, width, height);
    } else {
      // Fallback deterministic pixel buffer for headless/JSDOM unit tests
      data = synthesizeFallbackFrame(width, height, i);
    }

    frames.push({
      index: i,
      timestampMs: Math.round((i / sourceFps) * 1000),
      width,
      height,
      data,
      thumbnailUrl,
    });
  }

  return {
    clip: {
      name: '示例_低帧率运动与转场片段_15fps.mp4',
      sourceType: 'sample',
      width,
      height,
      sourceFps,
      frameCount,
      durationSec: Number((frameCount / sourceFps).toFixed(2)),
    },
    frames,
  };
}

function drawSampleFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frameIdx: number,
  totalFrames: number
): void {
  const isSceneTwo = frameIdx >= 9;

  if (!isSceneTwo) {
    // Scene 1: Bright minimalist architectural studio track with smooth horizontal & orbital motion
    const p = frameIdx / 8; // 0 .. 1
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, w, h);

    // Subtle parallax background grid
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    const gridOffset = (frameIdx * 10) % 32;
    for (let x = -gridOffset; x < w; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Precision track rail
    const trackY = h * 0.62;
    ctx.fillStyle = '#E2E8F0';
    ctx.fillRect(32, trackY - 3, w - 64, 6);

    // Moving dark studio shuttle block (clear 18px/frame horizontal displacement for block-matching)
    const shuttleX = 56 + p * (w - 168);
    ctx.fillStyle = '#0F172A';
    roundRect(ctx, shuttleX, trackY - 28, 76, 56, 10);
    ctx.fill();

    // High-contrast emerald indicator stripe on shuttle
    ctx.fillStyle = '#16A34A';
    roundRect(ctx, shuttleX + 12, trackY - 14, 14, 28, 4);
    ctx.fill();

    // Inner white calibration lines
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(shuttleX + 34, trackY - 10, 28, 4);
    ctx.fillRect(shuttleX + 34, trackY + 2, 18, 4);

    // Orbiting studio lens disc in upper region
    const orbX = w * 0.72 - p * 150;
    const orbY = h * 0.27 + Math.sin(p * Math.PI) * 26;
    ctx.beginPath();
    ctx.arc(orbX, orbY, 24, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#0F172A';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(orbX, orbY, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#0F172A';
    ctx.fill();

    // Minimal editorial scene label
    ctx.fillStyle = '#475569';
    ctx.font = '600 12px sans-serif';
    ctx.fillText('镜头 01 · 平移与弧线运动', 20, 28);
  } else {
    // Scene 2 (after crisp scene cut at frame 9): Warm slate-contrast studio composition with diagonal gliding cards
    const p = (frameIdx - 9) / Math.max(1, totalFrames - 10); // 0 .. 1
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(0, 0, w, h);

    // Subtle diagonal architectural stripes
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 2;
    for (let k = -h; k < w + h; k += 36) {
      ctx.beginPath();
      ctx.moveTo(k, 0);
      ctx.lineTo(k - h * 0.6, h);
      ctx.stroke();
    }

    // Gliding white prism card moving right & slightly up
    const cardX = 52 + p * (w - 190);
    const cardY = h * 0.52 - p * 54;
    ctx.fillStyle = '#FFFFFF';
    roundRect(ctx, cardX, cardY, 96, 60, 10);
    ctx.fill();

    ctx.fillStyle = '#0F172A';
    ctx.fillRect(cardX + 14, cardY + 14, 42, 8);
    ctx.fillStyle = '#16A34A';
    ctx.fillRect(cardX + 14, cardY + 30, 66, 6);
    ctx.fillStyle = '#94A3B8';
    ctx.fillRect(cardX + 14, cardY + 42, 50, 5);

    // Counter-moving amber beacon circle
    const dotX = w - 64 - p * (w - 160);
    const dotY = h * 0.74;
    ctx.beginPath();
    ctx.arc(dotX, dotY, 18, 0, Math.PI * 2);
    ctx.fillStyle = '#F8FAFC';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#16A34A';
    ctx.stroke();

    ctx.fillStyle = '#E2E8F0';
    ctx.font = '600 12px sans-serif';
    ctx.fillText('镜头 02 · 硬切转场防重影测试', 20, 28);
  }

  // Subtle frame index stamp in bottom right
  ctx.fillStyle = isSceneTwo ? 'rgba(255,255,255,0.75)' : '#64748B';
  ctx.font = '600 11px monospace';
  ctx.fillText(`SRC #${String(frameIdx + 1).padStart(2, '0')}`, w - 72, h - 14);
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function synthesizeFallbackFrame(width: number, height: number, frameIdx: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  const isSceneTwo = frameIdx >= 9;
  const bg = isSceneTwo ? 30 : 246;
  const fg = isSceneTwo ? 245 : 18;
  const boxSize = Math.max(12, Math.floor(Math.min(width, height) * 0.2));
  const offsetX = isSceneTwo
    ? Math.floor(((frameIdx - 9) / 7) * (width - boxSize - 16)) + 8
    : Math.floor((frameIdx / 8) * (width - boxSize - 16)) + 8;
  const offsetY = Math.floor(height * 0.4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside =
        x >= offsetX && x < offsetX + boxSize && y >= offsetY && y < offsetY + boxSize;
      const p = (y * width + x) * 4;
      const val = inside ? fg : bg;
      buf[p] = val;
      buf[p + 1] = val;
      buf[p + 2] = val;
      buf[p + 3] = 255;
    }
  }
  return buf;
}
