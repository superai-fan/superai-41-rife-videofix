import { describe, expect, it } from 'vitest';
import {
  computeSceneScore,
  estimateMotionField,
  interpolateSequence,
  warpInterpolateFrame,
} from './interpolator';
import type { SourceFrame } from '../types';

function makeBoxFrame(
  width: number,
  height: number,
  boxX: number,
  boxY: number,
  boxSize: number,
  bg = 20,
  fg = 240
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside = x >= boxX && x < boxX + boxSize && y >= boxY && y < boxY + boxSize;
      const p = (y * width + x) * 4;
      const v = inside ? fg : bg;
      buf[p] = v;
      buf[p + 1] = v;
      buf[p + 2] = v;
      buf[p + 3] = 255;
    }
  }
  return buf;
}

function computeBrightCentroidX(rgba: Uint8ClampedArray, width: number, height: number): number {
  let sumX = 0;
  let weight = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const lum = rgba[(y * width + x) * 4];
      if (lum > 140) {
        sumX += x * lum;
        weight += lum;
      }
    }
  }
  return weight > 0 ? sumX / weight : -1;
}

describe('optical-flow block-matching interpolation engine', () => {
  it('estimates horizontal displacement and warps intermediate frame centroid accurately', () => {
    const w = 96;
    const h = 64;
    const frameA = makeBoxFrame(w, h, 24, 20, 20);
    const frameB = makeBoxFrame(w, h, 32, 20, 20); // shifted +8px on X

    const score = computeSceneScore(frameA, frameB, w, h);
    expect(score).toBeLessThan(0.25);

    const motion = estimateMotionField(frameA, frameB, w, h, 16, 10);
    expect(motion.avgMotionPx).toBeGreaterThan(2);

    const mid = warpInterpolateFrame(
      frameA,
      frameB,
      w,
      h,
      motion.dxGrid,
      motion.dyGrid,
      motion.gridCols,
      motion.gridRows,
      16,
      0.5
    );

    const cxA = computeBrightCentroidX(frameA, w, h);
    const cxB = computeBrightCentroidX(frameB, w, h);
    const cxMid = computeBrightCentroidX(mid, w, h);

    expect(cxMid).toBeGreaterThan(cxA + 2);
    expect(cxMid).toBeLessThan(cxB - 2);
    expect(Math.abs(cxMid - (cxA + cxB) / 2)).toBeLessThan(1.5);
  });

  it('detects hard scene cut and prevents ghosting via scene-cut-hold', async () => {
    const w = 64;
    const h = 48;
    const darkFrame = makeBoxFrame(w, h, 8, 8, 12, 15, 35);
    const brightFrame = makeBoxFrame(w, h, 30, 18, 16, 240, 210);

    const score = computeSceneScore(darkFrame, brightFrame, w, h);
    expect(score).toBeGreaterThan(0.5);

    const sources: SourceFrame[] = [
      { index: 0, timestampMs: 0, width: w, height: h, data: darkFrame, thumbnailUrl: '' },
      { index: 1, timestampMs: 66, width: w, height: h, data: brightFrame, thumbnailUrl: '' },
    ];

    const result = await interpolateSequence(sources, {
      multiplier: 2,
      sceneCutThreshold: 0.3,
    });

    expect(result.sceneCutsCount).toBe(1);
    expect(result.outputFrames).toHaveLength(3);
    expect(result.outputFrames[1].kind).toBe('scene-cut-hold');
  });
});
