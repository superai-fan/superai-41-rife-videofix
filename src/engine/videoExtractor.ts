import type { ClipMetadata, QualityScale, SourceFrame } from '../types';
import { makeThumbnailDataUrl } from './interpolator';

function computeTargetDimensions(
  srcW: number,
  srcH: number,
  qualityScale: QualityScale
): { width: number; height: number } {
  const maxWidth = qualityScale === 1.0 ? 512 : 360;
  if (srcW <= maxWidth) {
    return { width: Math.max(64, srcW - (srcW % 2)), height: Math.max(64, srcH - (srcH % 2)) };
  }
  const ratio = maxWidth / srcW;
  const width = Math.max(64, Math.round(srcW * ratio));
  const height = Math.max(64, Math.round(srcH * ratio));
  return { width: width - (width % 2), height: height - (height % 2) };
}

/**
 * Extracts real frames from a local .mp4 / .webm video file via HTMLVideoElement + Canvas.
 */
export async function extractFramesFromVideoFile(
  file: File,
  qualityScale: QualityScale,
  maxFrames = 18
): Promise<{ clip: ClipMetadata; frames: SourceFrame[] }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = objectUrl;

    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('无法解码该视频文件，请尝试标准 MP4 或 WebM 格式'));
    });

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1.5;
    const sampleDuration = Math.min(duration, 4.0);
    const frameCount = Math.min(maxFrames, Math.max(4, Math.round(sampleDuration * 8)));
    const sourceFps = Math.max(1, Math.round(frameCount / sampleDuration));

    const { width, height } = computeTargetDimensions(
      video.videoWidth || 480,
      video.videoHeight || 270,
      qualityScale
    );

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('当前环境无法创建画布上下文');
    }

    const frames: SourceFrame[] = [];
    for (let i = 0; i < frameCount; i++) {
      const targetTime = Math.min(
        Math.max(0, duration - 0.02),
        (i / Math.max(1, frameCount - 1)) * sampleDuration
      );

      await new Promise<void>((resolve) => {
        const handleSeeked = () => {
          video.removeEventListener('seeked', handleSeeked);
          resolve();
        };
        video.addEventListener('seeked', handleSeeked);
        video.currentTime = targetTime;
      });

      ctx.drawImage(video, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height);
      const data = new Uint8ClampedArray(imageData.data);
      frames.push({
        index: i,
        timestampMs: Math.round(targetTime * 1000),
        width,
        height,
        data,
        thumbnailUrl: makeThumbnailDataUrl(data, width, height),
      });
    }

    return {
      clip: {
        name: file.name,
        sourceType: 'video',
        width,
        height,
        sourceFps,
        frameCount: frames.length,
        durationSec: Number(sampleDuration.toFixed(2)),
      },
      frames,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Loads a sequence of local image files (.png / .jpg / .webp) as ordered source frames.
 */
export async function extractFramesFromImageFiles(
  files: File[],
  qualityScale: QualityScale
): Promise<{ clip: ClipMetadata; frames: SourceFrame[] }> {
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const loadedImages: HTMLImageElement[] = [];

  for (const file of sorted.slice(0, 24)) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error(`图像读取失败：${file.name}`));
        el.src = url;
      });
      loadedImages.push(img);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  if (loadedImages.length < 2) {
    throw new Error('图像序列至少需要 2 张图片才能执行插帧');
  }

  const first = loadedImages[0];
  const { width, height } = computeTargetDimensions(
    first.naturalWidth || 480,
    first.naturalHeight || 270,
    qualityScale
  );

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('当前环境无法创建画布上下文');
  }

  const sourceFps = 12;
  const frames: SourceFrame[] = loadedImages.map((img, i) => {
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const data = new Uint8ClampedArray(ctx.getImageData(0, 0, width, height).data);
    return {
      index: i,
      timestampMs: Math.round((i / sourceFps) * 1000),
      width,
      height,
      data,
      thumbnailUrl: makeThumbnailDataUrl(data, width, height),
    };
  });

  return {
    clip: {
      name: `${sorted[0].name.replace(/\.[^.]+$/, '')}_序列(${frames.length}帧)`,
      sourceType: 'image-sequence',
      width,
      height,
      sourceFps,
      frameCount: frames.length,
      durationSec: Number((frames.length / sourceFps).toFixed(2)),
    },
    frames,
  };
}
