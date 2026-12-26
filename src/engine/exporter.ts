import type { ClipMetadata, InterpolationModeConfig, OutputFrame, SourceFrame } from '../types';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Draws motion vectors onto a 2D canvas context.
 */
export function drawMotionVectorsOverlay(
  ctx: CanvasRenderingContext2D,
  frame: OutputFrame,
  offsetX = 0,
  offsetY = 0
): void {
  if (!frame.blocks || frame.blocks.length === 0) return;
  ctx.save();
  ctx.strokeStyle = '#16A34A';
  ctx.fillStyle = '#16A34A';
  ctx.lineWidth = 1.4;

  for (const b of frame.blocks) {
    if (b.magnitude < 1.2) continue;
    const x1 = offsetX + b.cx;
    const y1 = offsetY + b.cy;
    const scale = 1.6;
    const x2 = x1 + b.dx * scale;
    const y2 = y1 + b.dy * scale;

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Small arrowhead
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const headLen = 4.5;
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
    ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Exports a clean side-by-side comparison frame (.png) showing Original vs Interpolated frame.
 */
export function exportComparisonPng(
  sourceFrame: SourceFrame,
  outputFrame: OutputFrame,
  clip: ClipMetadata,
  mode: InterpolationModeConfig,
  showVectors: boolean
): void {
  const pad = 20;
  const headerH = 44;
  const footerH = 36;
  const gap = 16;
  const w = sourceFrame.width;
  const h = sourceFrame.height;

  const canvas = document.createElement('canvas');
  canvas.width = pad * 2 + w * 2 + gap;
  canvas.height = headerH + h + footerH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Clean white editorial card
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Header labels
  ctx.fillStyle = '#0F172A';
  ctx.font = '600 14px sans-serif';
  ctx.fillText(`原片低帧率 (${clip.sourceFps} fps · 第 ${sourceFrame.index + 1} 帧)`, pad, 28);
  const kindLabel =
    outputFrame.kind === 'scene-cut-hold'
      ? '转场防重影保护帧'
      : outputFrame.kind === 'interpolated'
      ? `光流合成帧 (t=${outputFrame.t.toFixed(2)})`
      : '原片关键帧';
  ctx.fillText(
    `SuperAI 丝滑补帧 (${mode.label} · ${kindLabel})`,
    pad + w + gap,
    28
  );

  // Put source and interpolated pixel buffers
  const leftImg = ctx.createImageData(w, h);
  leftImg.data.set(sourceFrame.data);
  ctx.putImageData(leftImg, pad, headerH);

  const rightImg = ctx.createImageData(w, h);
  rightImg.data.set(outputFrame.data);
  ctx.putImageData(rightImg, pad + w + gap, headerH);

  if (showVectors) {
    drawMotionVectorsOverlay(ctx, outputFrame, pad + w + gap, headerH);
  }

  // Crisp 1px borders around frames
  ctx.strokeStyle = '#E5E7EB';
  ctx.lineWidth = 1;
  ctx.strokeRect(pad + 0.5, headerH + 0.5, w - 1, h - 1);
  ctx.strokeRect(pad + w + gap + 0.5, headerH + 0.5, w - 1, h - 1);

  // Footer telemetry
  ctx.fillStyle = '#475569';
  ctx.font = '12px monospace';
  ctx.fillText(
    `素材: ${clip.name}  |  平均运动幅值: ${outputFrame.avgMotionPx}px  |  场景变化分值: ${outputFrame.sceneScore.toFixed(3)}`,
    pad,
    headerH + h + 23
  );

  canvas.toBlob((blob) => {
    if (blob) {
      const base = clip.name.replace(/\.[^.]+$/, '');
      triggerDownload(blob, `${base}_对比帧_${outputFrame.index + 1}.png`);
    }
  }, 'image/png');
}

/**
 * Exports the interpolated frame sequence as a real playable .webm video using
 * Canvas captureStream + MediaRecorder.
 */
export async function exportInterpolatedWebm(
  outputFrames: OutputFrame[],
  clip: ClipMetadata,
  mode: InterpolationModeConfig,
  showVectors: boolean,
  onProgress?: (pct: number) => void
): Promise<boolean> {
  if (outputFrames.length === 0) return false;
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('当前浏览器环境不支持本地视频录制导出');
  }

  const w = outputFrames[0].width;
  const h = outputFrames[0].height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof canvas.captureStream !== 'function') {
    throw new Error('当前环境不支持画布视频流导出');
  }

  const targetFps = Math.max(
    12,
    Math.min(60, Math.round(clip.sourceFps * mode.multiplier * mode.playbackSpeed))
  );
  const stream = canvas.captureStream(targetFps);
  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
    ? 'video/webm;codecs=vp9'
    : 'video/webm';

  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 4_500_000,
  });

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  const donePromise = new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: 'video/webm' }));
    };
  });

  recorder.start();
  const frameIntervalMs = Math.max(16, Math.round(1000 / targetFps));
  const imgData = ctx.createImageData(w, h);

  // Repeat sequence twice if very short so exported video is pleasant to play
  const loops = outputFrames.length < 30 ? 2 : 1;
  const totalSteps = outputFrames.length * loops;
  let step = 0;

  for (let loop = 0; loop < loops; loop++) {
    for (let i = 0; i < outputFrames.length; i++) {
      const f = outputFrames[i];
      imgData.data.set(f.data);
      ctx.putImageData(imgData, 0, 0);
      if (showVectors) {
        drawMotionVectorsOverlay(ctx, f);
      }
      step++;
      if (onProgress) {
        onProgress(Math.round((step / totalSteps) * 100));
      }
      await new Promise<void>((r) => setTimeout(r, frameIntervalMs));
    }
  }

  recorder.stop();
  const blob = await donePromise;
  const base = clip.name.replace(/\.[^.]+$/, '');
  triggerDownload(blob, `${base}_${mode.id}_${targetFps}fps.webm`);
  return true;
}

/**
 * Exports a clean JSON processing report containing motion & scene-cut metrics.
 */
export function exportProcessingReport(
  clip: ClipMetadata,
  mode: InterpolationModeConfig,
  sceneCutThreshold: number,
  outputFrames: OutputFrame[]
): void {
  const sceneCutFrames = outputFrames
    .filter((f) => f.kind === 'scene-cut-hold')
    .map((f) => ({
      outputFrameIndex: f.index + 1,
      pairIndex: f.pairIndex + 1,
      sceneScore: f.sceneScore,
    }));

  const interpolatedFrames = outputFrames.filter((f) => f.kind === 'interpolated');
  const avgMotion =
    interpolatedFrames.length > 0
      ? Number(
          (
            interpolatedFrames.reduce((acc, f) => acc + f.avgMotionPx, 0) /
            interpolatedFrames.length
          ).toFixed(2)
        )
      : 0;

  const report = {
    product: 'SuperAI 丝滑补帧台',
    generatedAt: new Date().toISOString(),
    sourceClip: clip,
    processingConfig: {
      mode: mode.label,
      multiplier: mode.multiplier,
      playbackSpeed: mode.playbackSpeed,
      effectiveOutputFps: Math.round(clip.sourceFps * mode.multiplier * mode.playbackSpeed),
      sceneCutThreshold,
    },
    summary: {
      sourceFrameCount: clip.frameCount,
      outputFrameCount: outputFrames.length,
      synthesizedFrameCount: interpolatedFrames.length,
      sceneCutProtectedCount: sceneCutFrames.length,
      averageMotionDisplacementPx: avgMotion,
    },
    sceneCutEvents: sceneCutFrames,
  };

  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json;charset=utf-8' });
  const base = clip.name.replace(/\.[^.]+$/, '');
  triggerDownload(blob, `${base}_补帧分析报告.json`);
}
