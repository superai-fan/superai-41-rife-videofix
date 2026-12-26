import type { MotionBlock, OutputFrame, PairAnalysis, SourceFrame } from '../types';

export interface InterpolationOptions {
  multiplier: 2 | 4;
  sceneCutThreshold: number; // 0.10 .. 0.50
  blockSize?: number;
  searchRadius?: number;
  onProgress?: (percent: number, stageLabel: string) => void;
}

/**
 * Computes luminance (0..255) array for fast block-matching SAD.
 */
export function computeLuminance(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const len = width * height;
  const luma = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    const p = i * 4;
    // Rec.709 integer approximation
    luma[i] = (rgba[p] * 54 + rgba[p + 1] * 183 + rgba[p + 2] * 19) >> 8;
  }
  return luma;
}

/**
 * Computes normalized scene-cut score in [0, 1] combining pixel MAD and 16-bin RGB histogram L1 distance.
 */
export function computeSceneScore(
  frameA: Uint8ClampedArray,
  frameB: Uint8ClampedArray,
  width: number,
  height: number
): number {
  const totalPixels = width * height;
  if (totalPixels === 0) return 0;

  const stride = Math.max(1, Math.floor(totalPixels / 12000));
  let sampled = 0;
  let madSum = 0;

  const histA = new Float32Array(48); // 16 bins * 3 channels
  const histB = new Float32Array(48);

  for (let i = 0; i < totalPixels; i += stride) {
    const p = i * 4;
    const rA = frameA[p];
    const gA = frameA[p + 1];
    const bA = frameA[p + 2];
    const rB = frameB[p];
    const gB = frameB[p + 1];
    const bB = frameB[p + 2];

    madSum += Math.abs(rA - rB) + Math.abs(gA - gB) + Math.abs(bA - bB);

    histA[rA >> 4] += 1;
    histA[16 + (gA >> 4)] += 1;
    histA[32 + (bA >> 4)] += 1;

    histB[rB >> 4] += 1;
    histB[16 + (gB >> 4)] += 1;
    histB[32 + (bB >> 4)] += 1;

    sampled++;
  }

  const madNorm = madSum / (sampled * 3 * 255);

  let histDiff = 0;
  for (let i = 0; i < 48; i++) {
    histDiff += Math.abs(histA[i] - histB[i]);
  }
  // Max L1 distance across 3 channels is 6 * sampled
  const histNorm = histDiff / (sampled * 6);

  const combined = 0.55 * madNorm + 0.45 * histNorm;
  return Math.min(1, Math.max(0, Number(combined.toFixed(4))));
}

/**
 * Estimates block-wise motion vectors from Frame A -> Frame B using coarse-to-fine block matching (SAD).
 */
export function estimateMotionField(
  frameA: Uint8ClampedArray,
  frameB: Uint8ClampedArray,
  width: number,
  height: number,
  blockSize = 16,
  searchRadius = 12
): {
  blocks: MotionBlock[];
  gridCols: number;
  gridRows: number;
  dxGrid: Float32Array;
  dyGrid: Float32Array;
  avgMotionPx: number;
  maxMotionPx: number;
} {
  const lumaA = computeLuminance(frameA, width, height);
  const lumaB = computeLuminance(frameB, width, height);

  const gridCols = Math.ceil(width / blockSize);
  const gridRows = Math.ceil(height / blockSize);
  const dxGrid = new Float32Array(gridCols * gridRows);
  const dyGrid = new Float32Array(gridCols * gridRows);
  const blocks: MotionBlock[] = [];

  let magSum = 0;
  let maxMag = 0;
  let activeBlocks = 0;

  const evalSad = (bx: number, by: number, bw: number, bh: number, dx: number, dy: number): number => {
    let sad = 0;
    // Sample every 2nd pixel inside block for speed while preserving accuracy
    for (let y = 0; y < bh; y += 2) {
      const syA = by + y;
      const syB = Math.min(height - 1, Math.max(0, syA + dy));
      const rowA = syA * width;
      const rowB = syB * width;
      for (let x = 0; x < bw; x += 2) {
        const sxA = bx + x;
        const sxB = Math.min(width - 1, Math.max(0, sxA + dx));
        sad += Math.abs(lumaA[rowA + sxA] - lumaB[rowB + sxB]);
      }
    }
    return sad;
  };

  for (let gr = 0; gr < gridRows; gr++) {
    const by = gr * blockSize;
    const bh = Math.min(blockSize, height - by);
    for (let gc = 0; gc < gridCols; gc++) {
      const bx = gc * blockSize;
      const bw = Math.min(blockSize, width - bx);

      // Compute block variance to skip completely flat background regions
      let mean = 0;
      let count = 0;
      for (let y = 0; y < bh; y += 4) {
        const row = (by + y) * width;
        for (let x = 0; x < bw; x += 4) {
          mean += lumaA[row + bx + x];
          count++;
        }
      }
      mean /= Math.max(1, count);
      let variance = 0;
      for (let y = 0; y < bh; y += 4) {
        const row = (by + y) * width;
        for (let x = 0; x < bw; x += 4) {
          const d = lumaA[row + bx + x] - mean;
          variance += d * d;
        }
      }
      variance /= Math.max(1, count);

      const zeroSad = evalSad(bx, by, bw, bh, 0, 0);
      let bestDx = 0;
      let bestDy = 0;
      let bestSad = zeroSad;

      // Only search if block has texture or changed significantly
      if (variance > 6 || zeroSad > (bw * bh) / 4) {
        // Coarse pass (step 3)
        for (let dy = -searchRadius; dy <= searchRadius; dy += 3) {
          for (let dx = -searchRadius; dx <= searchRadius; dx += 3) {
            if (dx === 0 && dy === 0) continue;
            const sad = evalSad(bx, by, bw, bh, dx, dy);
            // Slight penalty for motion distance to prevent flat-region jitter
            const penalized = sad + (Math.abs(dx) + Math.abs(dy)) * 1.5;
            if (penalized < bestSad) {
              bestSad = penalized;
              bestDx = dx;
              bestDy = dy;
            }
          }
        }

        // Fine refinement pass around coarse optimum (step 1 in [-2, +2])
        const cDx = bestDx;
        const cDy = bestDy;
        for (let dy = cDy - 2; dy <= cDy + 2; dy++) {
          if (dy < -searchRadius || dy > searchRadius) continue;
          for (let dx = cDx - 2; dx <= cDx + 2; dx++) {
            if (dx < -searchRadius || dx > searchRadius) continue;
            const sad = evalSad(bx, by, bw, bh, dx, dy);
            const penalized = sad + (Math.abs(dx) + Math.abs(dy)) * 1.2;
            if (penalized < bestSad) {
              bestSad = penalized;
              bestDx = dx;
              bestDy = dy;
            }
          }
        }
      }

      const idx = gr * gridCols + gc;
      dxGrid[idx] = bestDx;
      dyGrid[idx] = bestDy;

      const mag = Math.hypot(bestDx, bestDy);
      if (mag > 0.5) {
        magSum += mag;
        activeBlocks++;
      }
      if (mag > maxMag) {
        maxMag = mag;
      }

      blocks.push({
        cx: bx + bw * 0.5,
        cy: by + bh * 0.5,
        dx: bestDx,
        dy: bestDy,
        magnitude: Number(mag.toFixed(2)),
      });
    }
  }

  // 3x3 median/box smoothing pass on the motion vector grid to prevent blocky seams
  const smoothDx = new Float32Array(dxGrid.length);
  const smoothDy = new Float32Array(dyGrid.length);
  for (let r = 0; r < gridRows; r++) {
    for (let c = 0; c < gridCols; c++) {
      let sx = 0;
      let sy = 0;
      let wSum = 0;
      for (let dr = -1; dr <= 1; dr++) {
        const nr = r + dr;
        if (nr < 0 || nr >= gridRows) continue;
        for (let dc = -1; dc <= 1; dc++) {
          const nc = c + dc;
          if (nc < 0 || nc >= gridCols) continue;
          const weight = dr === 0 && dc === 0 ? 4 : 1;
          const nIdx = nr * gridCols + nc;
          sx += dxGrid[nIdx] * weight;
          sy += dyGrid[nIdx] * weight;
          wSum += weight;
        }
      }
      const idx = r * gridCols + c;
      smoothDx[idx] = sx / wSum;
      smoothDy[idx] = sy / wSum;
    }
  }

  const avgMotionPx = activeBlocks > 0 ? Number((magSum / activeBlocks).toFixed(2)) : 0;
  return {
    blocks,
    gridCols,
    gridRows,
    dxGrid: smoothDx,
    dyGrid: smoothDy,
    avgMotionPx,
    maxMotionPx: Number(maxMag.toFixed(2)),
  };
}

function sampleBilinear(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  out: [number, number, number]
): void {
  const cx = Math.min(width - 1, Math.max(0, x));
  const cy = Math.min(height - 1, Math.max(0, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;

  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;

  const p00 = (y0 * width + x0) * 4;
  const p10 = (y0 * width + x1) * 4;
  const p01 = (y1 * width + x0) * 4;
  const p11 = (y1 * width + x1) * 4;

  out[0] = rgba[p00] * w00 + rgba[p10] * w10 + rgba[p01] * w01 + rgba[p11] * w11;
  out[1] = rgba[p00 + 1] * w00 + rgba[p10 + 1] * w10 + rgba[p01 + 1] * w01 + rgba[p11 + 1] * w11;
  out[2] = rgba[p00 + 2] * w00 + rgba[p10 + 2] * w10 + rgba[p01 + 2] * w01 + rgba[p11 + 2] * w11;
}

/**
 * Bidirectional motion-compensated frame synthesis at time t in (0, 1).
 */
export function warpInterpolateFrame(
  frameA: Uint8ClampedArray,
  frameB: Uint8ClampedArray,
  width: number,
  height: number,
  dxGrid: Float32Array,
  dyGrid: Float32Array,
  gridCols: number,
  gridRows: number,
  blockSize: number,
  t: number
): Uint8ClampedArray {
  const output = new Uint8ClampedArray(width * height * 4);
  const colA: [number, number, number] = [0, 0, 0];
  const colB: [number, number, number] = [0, 0, 0];
  const invBlock = 1 / blockSize;
  const oneMinusT = 1 - t;

  for (let y = 0; y < height; y++) {
    // Bilinear interpolation of flow grid coordinates
    const gy = Math.min(gridRows - 1, Math.max(0, (y + 0.5) * invBlock - 0.5));
    const gy0 = Math.floor(gy);
    const gy1 = Math.min(gridRows - 1, gy0 + 1);
    const wy = gy - gy0;
    const row0 = gy0 * gridCols;
    const row1 = gy1 * gridCols;

    for (let x = 0; x < width; x++) {
      const gx = Math.min(gridCols - 1, Math.max(0, (x + 0.5) * invBlock - 0.5));
      const gx0 = Math.floor(gx);
      const gx1 = Math.min(gridCols - 1, gx0 + 1);
      const wx = gx - gx0;

      const f00 = (1 - wx) * (1 - wy);
      const f10 = wx * (1 - wy);
      const f01 = (1 - wx) * wy;
      const f11 = wx * wy;

      const dx =
        dxGrid[row0 + gx0] * f00 +
        dxGrid[row0 + gx1] * f10 +
        dxGrid[row1 + gx0] * f01 +
        dxGrid[row1 + gx1] * f11;
      const dy =
        dyGrid[row0 + gx0] * f00 +
        dyGrid[row0 + gx1] * f10 +
        dyGrid[row1 + gx0] * f01 +
        dyGrid[row1 + gx1] * f11;

      sampleBilinear(frameA, width, height, x - t * dx, y - t * dy, colA);
      sampleBilinear(frameB, width, height, x + oneMinusT * dx, y + oneMinusT * dy, colB);

      const p = (y * width + x) * 4;
      output[p] = Math.round(colA[0] * oneMinusT + colB[0] * t);
      output[p + 1] = Math.round(colA[1] * oneMinusT + colB[1] * t);
      output[p + 2] = Math.round(colA[2] * oneMinusT + colB[2] * t);
      output[p + 3] = 255;
    }
  }

  return output;
}

/**
 * Generates a compact data URL thumbnail from RGBA bytes if browser Canvas is available.
 */
export function makeThumbnailDataUrl(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  thumbWidth = 112
): string {
  if (typeof document === 'undefined') return '';
  try {
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = width;
    srcCanvas.height = height;
    const srcCtx = srcCanvas.getContext('2d');
    if (!srcCtx) return '';
    const imgData = srcCtx.createImageData(width, height);
    imgData.data.set(rgba);
    srcCtx.putImageData(imgData, 0, 0);

    const thumbHeight = Math.max(1, Math.round((height / width) * thumbWidth));
    const dstCanvas = document.createElement('canvas');
    dstCanvas.width = thumbWidth;
    dstCanvas.height = thumbHeight;
    const dstCtx = dstCanvas.getContext('2d');
    if (!dstCtx) return '';
    dstCtx.drawImage(srcCanvas, 0, 0, thumbWidth, thumbHeight);
    return dstCanvas.toDataURL('image/jpeg', 0.72);
  } catch {
    return '';
  }
}

/**
 * Runs complete optical-flow block-matching interpolation across a sequence of source frames.
 */
export async function interpolateSequence(
  sourceFrames: SourceFrame[],
  options: InterpolationOptions
): Promise<{
  outputFrames: OutputFrame[];
  pairAnalyses: PairAnalysis[];
  sceneCutsCount: number;
  avgMotionPx: number;
}> {
  const { multiplier, sceneCutThreshold, blockSize = 16, searchRadius = 12, onProgress } = options;
  if (sourceFrames.length === 0) {
    return { outputFrames: [], pairAnalyses: [], sceneCutsCount: 0, avgMotionPx: 0 };
  }

  if (sourceFrames.length === 1) {
    const f = sourceFrames[0];
    return {
      outputFrames: [
        {
          index: 0,
          sourceIndex: 0,
          nextSourceIndex: 0,
          t: 0,
          kind: 'source',
          width: f.width,
          height: f.height,
          data: f.data,
          thumbnailUrl: f.thumbnailUrl,
          pairIndex: 0,
          sceneScore: 0,
          avgMotionPx: 0,
          maxMotionPx: 0,
          blocks: [],
        },
      ],
      pairAnalyses: [],
      sceneCutsCount: 0,
      avgMotionPx: 0,
    };
  }

  const outputFrames: OutputFrame[] = [];
  const pairAnalyses: PairAnalysis[] = [];
  const totalPairs = sourceFrames.length - 1;
  let sceneCutsCount = 0;
  let motionSum = 0;

  for (let i = 0; i < totalPairs; i++) {
    const frameA = sourceFrames[i];
    const frameB = sourceFrames[i + 1];

    const sceneScore = computeSceneScore(frameA.data, frameB.data, frameA.width, frameA.height);
    const isSceneCut = sceneScore >= sceneCutThreshold;

    let motionResult: {
      blocks: MotionBlock[];
      gridCols: number;
      gridRows: number;
      dxGrid: Float32Array;
      dyGrid: Float32Array;
      avgMotionPx: number;
      maxMotionPx: number;
    } = {
      blocks: [],
      gridCols: Math.ceil(frameA.width / blockSize),
      gridRows: Math.ceil(frameA.height / blockSize),
      dxGrid: new Float32Array(1),
      dyGrid: new Float32Array(1),
      avgMotionPx: 0,
      maxMotionPx: 0,
    };

    if (isSceneCut) {
      sceneCutsCount++;
    } else {
      motionResult = estimateMotionField(
        frameA.data,
        frameB.data,
        frameA.width,
        frameA.height,
        blockSize,
        searchRadius
      );
      motionSum += motionResult.avgMotionPx;
    }

    pairAnalyses.push({
      pairIndex: i,
      sceneScore,
      isSceneCut,
      avgMotionPx: motionResult.avgMotionPx,
      maxMotionPx: motionResult.maxMotionPx,
      blocks: motionResult.blocks,
    });

    // Push source frame A
    outputFrames.push({
      index: outputFrames.length,
      sourceIndex: i,
      nextSourceIndex: i + 1,
      t: 0,
      kind: 'source',
      width: frameA.width,
      height: frameA.height,
      data: frameA.data,
      thumbnailUrl: frameA.thumbnailUrl,
      pairIndex: i,
      sceneScore,
      avgMotionPx: motionResult.avgMotionPx,
      maxMotionPx: motionResult.maxMotionPx,
      blocks: motionResult.blocks,
    });

    // Synthesize intermediate frames
    for (let step = 1; step < multiplier; step++) {
      const t = step / multiplier;
      if (isSceneCut) {
        const heldFrame = t < 0.5 ? frameA : frameB;
        outputFrames.push({
          index: outputFrames.length,
          sourceIndex: i,
          nextSourceIndex: i + 1,
          t,
          kind: 'scene-cut-hold',
          width: heldFrame.width,
          height: heldFrame.height,
          data: heldFrame.data,
          thumbnailUrl: heldFrame.thumbnailUrl,
          pairIndex: i,
          sceneScore,
          avgMotionPx: 0,
          maxMotionPx: 0,
          blocks: [],
        });
      } else {
        const warped = warpInterpolateFrame(
          frameA.data,
          frameB.data,
          frameA.width,
          frameA.height,
          motionResult.dxGrid,
          motionResult.dyGrid,
          motionResult.gridCols,
          motionResult.gridRows,
          blockSize,
          t
        );
        outputFrames.push({
          index: outputFrames.length,
          sourceIndex: i,
          nextSourceIndex: i + 1,
          t,
          kind: 'interpolated',
          width: frameA.width,
          height: frameA.height,
          data: warped,
          thumbnailUrl: makeThumbnailDataUrl(warped, frameA.width, frameA.height),
          pairIndex: i,
          sceneScore,
          avgMotionPx: motionResult.avgMotionPx,
          maxMotionPx: motionResult.maxMotionPx,
          blocks: motionResult.blocks,
        });
      }
    }

    if (onProgress) {
      const pct = Math.round(((i + 1) / totalPairs) * 100);
      const stage = isSceneCut
        ? `检测到转场 #${i + 1}，自动防重影保护`
        : `正在计算第 ${i + 1}/${totalPairs} 组光流运动矢量`;
      onProgress(pct, stage);
    }

    // Yield to browser event loop between frame pairs for responsive progress UI
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }

  // Push final source frame
  const last = sourceFrames[sourceFrames.length - 1];
  const lastPair = pairAnalyses[pairAnalyses.length - 1];
  outputFrames.push({
    index: outputFrames.length,
    sourceIndex: sourceFrames.length - 1,
    nextSourceIndex: sourceFrames.length - 1,
    t: 0,
    kind: 'source',
    width: last.width,
    height: last.height,
    data: last.data,
    thumbnailUrl: last.thumbnailUrl,
    pairIndex: Math.max(0, pairAnalyses.length - 1),
    sceneScore: lastPair?.sceneScore ?? 0,
    avgMotionPx: lastPair?.avgMotionPx ?? 0,
    maxMotionPx: lastPair?.maxMotionPx ?? 0,
    blocks: [],
  });

  const nonCutPairs = Math.max(1, totalPairs - sceneCutsCount);
  return {
    outputFrames,
    pairAnalyses,
    sceneCutsCount,
    avgMotionPx: Number((motionSum / nonCutPairs).toFixed(2)),
  };
}
