import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Eye,
  Maximize2,
  Pause,
  Play,
  Repeat,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import { drawMotionVectorsOverlay } from '../engine/exporter';
import type {
  ClipMetadata,
  InterpolationModeConfig,
  OutputFrame,
  SourceFrame,
  ViewCompareMode,
} from '../types';

interface ComparisonStageProps {
  clip: ClipMetadata;
  sourceFrames: SourceFrame[];
  outputFrames: OutputFrame[];
  currentIndex: number;
  isPlaying: boolean;
  loopEnabled: boolean;
  showVectors: boolean;
  compareMode: ViewCompareMode;
  modeConfig: InterpolationModeConfig;
  isProcessing: boolean;
  processProgress: number;
  processStageText: string;
  onSelectIndex: (index: number) => void;
  onTogglePlay: () => void;
  onToggleLoop: () => void;
  onToggleVectors: () => void;
  onChangeCompareMode: (mode: ViewCompareMode) => void;
}

export const ComparisonStage: React.FC<ComparisonStageProps> = ({
  clip,
  sourceFrames,
  outputFrames,
  currentIndex,
  isPlaying,
  loopEnabled,
  showVectors,
  compareMode,
  modeConfig,
  isProcessing,
  processProgress,
  processStageText,
  onSelectIndex,
  onTogglePlay,
  onToggleLoop,
  onToggleVectors,
  onChangeCompareMode,
}) => {
  const leftCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rightCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const splitCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [splitRatio, setSplitRatio] = useState(0.5);

  const safeIndex = Math.min(Math.max(0, currentIndex), Math.max(0, outputFrames.length - 1));
  const activeOutput = outputFrames[safeIndex];
  const activeSource =
    sourceFrames[activeOutput ? activeOutput.sourceIndex : 0] ?? sourceFrames[0];

  const effectiveTargetFps = Math.round(
    clip.sourceFps * modeConfig.multiplier * modeConfig.playbackSpeed
  );

  // Paint side-by-side or single viewport canvases whenever frame or overlay changes
  useEffect(() => {
    if (!activeSource || !activeOutput) return;

    const paintRgba = (
      canvas: HTMLCanvasElement | null,
      rgba: Uint8ClampedArray,
      w: number,
      h: number,
      overlayFrame?: OutputFrame
    ) => {
      if (!canvas) return;
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const img = ctx.createImageData(w, h);
      img.data.set(rgba);
      ctx.putImageData(img, 0, 0);
      if (overlayFrame && showVectors) {
        drawMotionVectorsOverlay(ctx, overlayFrame);
      }
    };

    if (compareMode === 'side-by-side') {
      paintRgba(leftCanvasRef.current, activeSource.data, activeSource.width, activeSource.height);
      paintRgba(
        rightCanvasRef.current,
        activeOutput.data,
        activeOutput.width,
        activeOutput.height,
        activeOutput
      );
    } else if (compareMode === 'interpolated-only') {
      paintRgba(
        rightCanvasRef.current,
        activeOutput.data,
        activeOutput.width,
        activeOutput.height,
        activeOutput
      );
    } else if (compareMode === 'split-slider') {
      const canvas = splitCanvasRef.current;
      if (!canvas) return;
      const w = activeOutput.width;
      const h = activeOutput.height;
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Render interpolated full frame on right
      const outImg = ctx.createImageData(w, h);
      outImg.data.set(activeOutput.data);
      ctx.putImageData(outImg, 0, 0);
      if (showVectors) {
        drawMotionVectorsOverlay(ctx, activeOutput);
      }

      // Clip left half and draw original source frame
      const splitX = Math.round(w * splitRatio);
      const srcCanvas = document.createElement('canvas');
      srcCanvas.width = w;
      srcCanvas.height = h;
      const srcCtx = srcCanvas.getContext('2d');
      if (srcCtx) {
        const srcImg = srcCtx.createImageData(w, h);
        srcImg.data.set(activeSource.data);
        srcCtx.putImageData(srcImg, 0, 0);
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, splitX, h);
        ctx.clip();
        ctx.drawImage(srcCanvas, 0, 0);
        ctx.restore();
      }

      // Crisp split divider line
      ctx.save();
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(splitX, 0);
      ctx.lineTo(splitX, h);
      ctx.stroke();
      ctx.restore();
    }
  }, [activeSource, activeOutput, compareMode, showVectors, splitRatio]);

  const frameKindLabel =
    activeOutput?.kind === 'scene-cut-hold'
      ? '转场防重影帧'
      : activeOutput?.kind === 'interpolated'
      ? `光流补帧 (t=${activeOutput.t.toFixed(2)})`
      : '原片关键帧';

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-white">
      {/* Stage Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] bg-white px-5 py-2.5">
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-0.5">
            <button
              type="button"
              onClick={() => onChangeCompareMode('side-by-side')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                compareMode === 'side-by-side'
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" />
              双屏对比
            </button>
            <button
              type="button"
              onClick={() => onChangeCompareMode('split-slider')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                compareMode === 'split-slider'
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              滑块卷帘
            </button>
            <button
              type="button"
              onClick={() => onChangeCompareMode('interpolated-only')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                compareMode === 'interpolated-only'
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <Maximize2 className="h-3.5 w-3.5" />
              单屏补帧
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleVectors}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              showVectors
                ? 'border-[#16A34A] bg-[#F0FDF4] text-[#16A34A]'
                : 'border-[#E5E7EB] bg-white text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            运动矢量叠加
          </button>
        </div>

        {/* Telemetry status pills */}
        <div className="flex items-center gap-2 text-xs">
          <span className="rounded-md border border-[#E5E7EB] bg-[#F9FAFB] px-2 py-1 font-mono text-[11px] text-[#475569]">
            原片 {clip.sourceFps} fps
          </span>
          <span className="text-[#94A3B8]">→</span>
          <span className="rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-2 py-1 font-mono text-[11px] font-medium text-[#16A34A]">
            输出 {effectiveTargetFps} fps ({modeConfig.shortLabel})
          </span>
          {activeOutput?.kind === 'scene-cut-hold' && (
            <span className="inline-flex items-center gap-1 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2 py-1 text-[11px] font-medium text-[#B45309]">
              <ShieldAlert className="h-3 w-3" />
              转场防重影已触发
            </span>
          )}
        </div>
      </div>

      {/* Processing Progress Banner */}
      {isProcessing && (
        <div className="border-b border-[#E5E7EB] bg-[#F9FAFB] px-5 py-2">
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="font-medium text-[#0F172A]">{processStageText}</span>
            <span className="font-mono text-[#475569]">{processProgress}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E5E7EB]">
            <div
              className="h-full rounded-full bg-[#0F172A] transition-all duration-150"
              style={{ width: `${processProgress}%` }}
            />
          </div>
        </div>
      )}

      {/* Main Viewport Canvas Area */}
      <div className="flex flex-1 items-center justify-center overflow-auto bg-white p-5">
        {compareMode === 'side-by-side' && (
          <div className="grid w-full max-w-5xl grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Left Original Viewport */}
            <div className="flex flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#F9FAFB]">
              <div className="flex items-center justify-between border-b border-[#E5E7EB] bg-white px-3.5 py-2">
                <span className="text-xs font-medium text-[#0F172A]">原片低帧率参考</span>
                <span className="font-mono text-[11px] text-[#94A3B8]">
                  原帧 #{(activeSource?.index ?? 0) + 1}/{sourceFrames.length}
                </span>
              </div>
              <div className="flex items-center justify-center bg-[#F9FAFB] p-3">
                <canvas
                  ref={leftCanvasRef}
                  className="max-h-[340px] w-full rounded-lg border border-[#E5E7EB] bg-white object-contain"
                />
              </div>
            </div>

            {/* Right Interpolated Viewport */}
            <div className="flex flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#F9FAFB]">
              <div className="flex items-center justify-between border-b border-[#E5E7EB] bg-white px-3.5 py-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-[#0F172A]">丝滑补帧实时画布</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      activeOutput?.kind === 'interpolated'
                        ? 'bg-[#F0FDF4] text-[#16A34A]'
                        : activeOutput?.kind === 'scene-cut-hold'
                        ? 'bg-[#FFFBEB] text-[#B45309]'
                        : 'bg-[#F1F5F9] text-[#475569]'
                    }`}
                  >
                    {frameKindLabel}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-[#94A3B8]">
                  输出 #{safeIndex + 1}/{outputFrames.length}
                </span>
              </div>
              <div className="flex items-center justify-center bg-[#F9FAFB] p-3">
                <canvas
                  ref={rightCanvasRef}
                  className="max-h-[340px] w-full rounded-lg border border-[#E5E7EB] bg-white object-contain"
                />
              </div>
            </div>
          </div>
        )}

        {compareMode === 'split-slider' && (
          <div className="flex w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#F9FAFB]">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] bg-white px-4 py-2 text-xs">
              <span className="font-medium text-[#475569]">左侧：原片低帧率</span>
              <span className="font-mono text-[11px] text-[#94A3B8]">
                分割位置 {Math.round(splitRatio * 100)}%
              </span>
              <span className="font-medium text-[#16A34A]">右侧：丝滑补帧 ({frameKindLabel})</span>
            </div>
            <div className="flex flex-col items-center gap-3 p-4">
              <canvas
                ref={splitCanvasRef}
                className="max-h-[360px] w-full rounded-lg border border-[#E5E7EB] bg-white object-contain"
              />
              <div className="flex w-full items-center gap-3 px-2">
                <span className="text-[11px] text-[#94A3B8]">原片</span>
                <input
                  type="range"
                  aria-label="对比分割滑块"
                  min={5}
                  max={95}
                  value={Math.round(splitRatio * 100)}
                  onChange={(e) => setSplitRatio(Number(e.target.value) / 100)}
                  className="h-1.5 flex-1 cursor-pointer"
                />
                <span className="text-[11px] text-[#0F172A]">补帧</span>
              </div>
            </div>
          </div>
        )}

        {compareMode === 'interpolated-only' && (
          <div className="flex w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#F9FAFB]">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] bg-white px-4 py-2">
              <div className="flex items-center gap-2 text-xs">
                <Eye className="h-3.5 w-3.5 text-[#0F172A]" />
                <span className="font-medium text-[#0F172A]">单屏高清补帧预览</span>
                <span className="rounded bg-[#F0FDF4] px-1.5 py-0.5 text-[10px] font-medium text-[#16A34A]">
                  {frameKindLabel}
                </span>
              </div>
              <span className="font-mono text-[11px] text-[#94A3B8]">
                {clip.width} × {clip.height} · 输出 #{safeIndex + 1}/{outputFrames.length}
              </span>
            </div>
            <div className="flex items-center justify-center p-4">
              <canvas
                ref={rightCanvasRef}
                className="max-h-[380px] w-full rounded-lg border border-[#E5E7EB] bg-white object-contain"
              />
            </div>
          </div>
        )}
      </div>

      {/* Transport Playback Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] bg-white px-5 py-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onTogglePlay}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-[#1E293B]"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {isPlaying ? '暂停对比' : '同屏播放'}
          </button>

          <button
            type="button"
            aria-label="上一帧"
            onClick={() => onSelectIndex(Math.max(0, safeIndex - 1))}
            className="rounded-lg border border-[#E5E7EB] bg-white p-1.5 text-[#475569] transition hover:bg-[#F9FAFB] hover:text-[#0F172A]"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <button
            type="button"
            aria-label="下一帧"
            onClick={() => onSelectIndex(Math.min(outputFrames.length - 1, safeIndex + 1))}
            className="rounded-lg border border-[#E5E7EB] bg-white p-1.5 text-[#475569] transition hover:bg-[#F9FAFB] hover:text-[#0F172A]"
          >
            <ChevronRight className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onToggleLoop}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              loopEnabled
                ? 'border-[#0F172A] bg-[#F9FAFB] text-[#0F172A]'
                : 'border-[#E5E7EB] bg-white text-[#94A3B8] hover:text-[#475569]'
            }`}
          >
            <Repeat className="h-3.5 w-3.5" />
            循环
          </button>
        </div>

        {/* Frame Scrubber */}
        <div className="flex min-w-[180px] flex-1 items-center gap-3">
          <input
            type="range"
            aria-label="逐帧时间轴"
            min={0}
            max={Math.max(0, outputFrames.length - 1)}
            value={safeIndex}
            onChange={(e) => onSelectIndex(Number(e.target.value))}
            className="h-1.5 flex-1 cursor-pointer"
          />
          <span className="shrink-0 font-mono text-xs text-[#475569]">
            {String(safeIndex + 1).padStart(2, '0')} / {String(outputFrames.length).padStart(2, '0')}
          </span>
        </div>
      </div>
    </div>
  );
};
