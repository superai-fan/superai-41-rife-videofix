import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookmarkPlus,
  CheckCircle2,
  Command,
  Download,
  FileJson,
  Film,
  ImageDown,
  Layers,
  PlayCircle,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  Video,
} from 'lucide-react';
import { checkBridgeHealth, submitBridgeJob } from './api/bridgeClient';
import { CommandPalette, PaletteAction } from './components/CommandPalette';
import { ComparisonStage } from './components/ComparisonStage';
import { FilmstripBar } from './components/FilmstripBar';
import { SettingsModal } from './components/SettingsModal';
import {
  exportComparisonPng,
  exportInterpolatedWebm,
  exportProcessingReport,
} from './engine/exporter';
import { interpolateSequence } from './engine/interpolator';
import { generateSampleLowFpsClip } from './engine/sampleGenerator';
import {
  extractFramesFromImageFiles,
  extractFramesFromVideoFile,
} from './engine/videoExtractor';
import {
  AppSettings,
  BUILTIN_PRESETS,
  ClipMetadata,
  DEFAULT_APP_SETTINGS,
  INTERPOLATION_MODES,
  InterpolationModeConfig,
  InterpolationModeId,
  InterpolationPreset,
  OutputFrame,
  PairAnalysis,
  QualityScale,
  QueueTaskItem,
  SourceFrame,
  ViewCompareMode,
} from './types';

export default function App() {
  // Media state (clean empty initial state — zero fake preloaded data)
  const [clip, setClip] = useState<ClipMetadata | null>(null);
  const [sourceFrames, setSourceFrames] = useState<SourceFrame[]>([]);
  const [outputFrames, setOutputFrames] = useState<OutputFrame[]>([]);
  const [pairAnalyses, setPairAnalyses] = useState<PairAnalysis[]>([]);

  // Core interpolation parameters
  const [modeId, setModeId] = useState<InterpolationModeId>('x2');
  const [qualityScale, setQualityScale] = useState<QualityScale>(1.0);
  const [sceneCutThreshold, setSceneCutThreshold] = useState<number>(0.30);
  const [keepAudio, setKeepAudio] = useState<boolean>(true);
  const [showVectors, setShowVectors] = useState<boolean>(false);

  // Playback & comparison UI state
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [loopEnabled, setLoopEnabled] = useState<boolean>(true);
  const [compareMode, setCompareMode] = useState<ViewCompareMode>('side-by-side');

  // Processing & exporting states
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [processProgress, setProcessProgress] = useState<number>(0);
  const [processStageText, setProcessStageText] = useState<string>('');
  const [isExportingWebm, setIsExportingWebm] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<number>(0);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  // Presets, Queue, Settings & Command Palette
  const [presets, setPresets] = useState<InterpolationPreset[]>(BUILTIN_PRESETS);
  const [activePresetId, setActivePresetId] = useState<string>('preset-cinema');
  const [newPresetName, setNewPresetName] = useState<string>('');
  const [queueTasks, setQueueTasks] = useState<QueueTaskItem[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [bridgeConnected, setBridgeConnected] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const presetImportRef = useRef<HTMLInputElement | null>(null);

  const activeMode = useMemo(
    () => INTERPOLATION_MODES.find((m) => m.id === modeId) ?? INTERPOLATION_MODES[0],
    [modeId]
  );

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => setToastMessage(null), 3200);
    return () => clearTimeout(t);
  }, [toastMessage]);

  // Passive local bridge probe on mount (silent if offline)
  useEffect(() => {
    let mounted = true;
    checkBridgeHealth(settings.bridgeBaseUrl).then((res) => {
      if (mounted && res && res.status === 'ok') {
        setBridgeConnected(true);
      }
    });
    return () => {
      mounted = false;
    };
  }, [settings.bridgeBaseUrl]);

  // Global keyboard shortcuts (Ctrl+K for Command Palette)
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Real-time playback timer matching effective target FPS / slow-motion speed
  useEffect(() => {
    if (!isPlaying || outputFrames.length <= 1 || !clip) return;
    const targetFps = Math.max(
      6,
      Math.min(60, Math.round(clip.sourceFps * activeMode.multiplier * activeMode.playbackSpeed))
    );
    const intervalMs = Math.max(16, Math.round(1000 / targetFps));
    const timer = window.setInterval(() => {
      setCurrentIndex((prev) => {
        if (prev + 1 < outputFrames.length) return prev + 1;
        if (loopEnabled) return 0;
        setIsPlaying(false);
        return prev;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, outputFrames.length, clip, activeMode, loopEnabled]);

  const runInterpolationPipeline = useCallback(
    async (
      targetClip: ClipMetadata,
      frames: SourceFrame[],
      targetMode: InterpolationModeConfig,
      threshold: number
    ) => {
      setIsProcessing(true);
      setIsPlaying(false);
      setProcessProgress(5);
      setProcessStageText('正在分析帧间光流与转场特征...');
      const startTime = performance.now();

      try {
        const result = await interpolateSequence(frames, {
          multiplier: targetMode.multiplier,
          sceneCutThreshold: threshold,
          blockSize: qualityScale === 1.0 ? 16 : 20,
          searchRadius: qualityScale === 1.0 ? 12 : 8,
          onProgress: (pct, stage) => {
            setProcessProgress(pct);
            setProcessStageText(stage);
          },
        });

        const elapsedMs = Math.max(1, Math.round(performance.now() - startTime));
        setOutputFrames(result.outputFrames);
        setPairAnalyses(result.pairAnalyses);
        setCurrentIndex(0);

        const targetFps = Math.round(
          targetClip.sourceFps * targetMode.multiplier * targetMode.playbackSpeed
        );
        const taskEntry: QueueTaskItem = {
          id: `job-${Date.now().toString(36)}`,
          clipName: targetClip.name,
          modeLabel: targetMode.shortLabel,
          sourceFps: targetClip.sourceFps,
          targetFps,
          sourceFrames: frames.length,
          outputFrames: result.outputFrames.length,
          sceneCutsDetected: result.sceneCutsCount,
          avgMotionPx: result.avgMotionPx,
          status: 'completed',
          progress: 100,
          createdAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
          elapsedMs,
        };
        setQueueTasks((prev) => [taskEntry, ...prev.slice(0, 11)]);

        // Optionally mirror job record to local Python bridge if running
        if (bridgeConnected) {
          submitBridgeJob(settings.bridgeBaseUrl, {
            clip_name: targetClip.name,
            source_fps: targetClip.sourceFps,
            multiplier: targetMode.multiplier,
            scene_cut_threshold: threshold,
            keep_audio: keepAudio,
          });
        }

        showToast(
          `补帧完成：${frames.length} 帧 → ${result.outputFrames.length} 帧（防重影转场 ${result.sceneCutsCount} 处）`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : '补帧处理发生异常';
        showToast(msg);
      } finally {
        setIsProcessing(false);
        setProcessProgress(100);
        setProcessStageText('');
      }
    },
    [bridgeConnected, keepAudio, qualityScale, settings.bridgeBaseUrl, showToast]
  );

  // Load sample 15fps motion + scene-cut clip and immediately run real interpolation
  const handleLoadSample = useCallback(async () => {
    const sampleWidth = qualityScale === 1.0 ? 480 : 360;
    const sampleHeight = qualityScale === 1.0 ? 270 : 202;
    const { clip: sampleClip, frames } = generateSampleLowFpsClip(sampleWidth, sampleHeight);
    setClip(sampleClip);
    setSourceFrames(frames);
    await runInterpolationPipeline(sampleClip, frames, activeMode, sceneCutThreshold);
  }, [activeMode, qualityScale, runInterpolationPipeline, sceneCutThreshold]);

  // Handle dropped or selected local video / image sequence
  const handleFilesSelected = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const videoFile = files.find(
        (f) => f.type.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/i.test(f.name)
      );
      const imageFiles = files.filter(
        (f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(f.name)
      );

      try {
        if (videoFile) {
          setIsProcessing(true);
          setProcessProgress(10);
          setProcessStageText(`正在读取视频关键帧：${videoFile.name}`);
          const extracted = await extractFramesFromVideoFile(videoFile, qualityScale);
          setClip(extracted.clip);
          setSourceFrames(extracted.frames);
          await runInterpolationPipeline(
            extracted.clip,
            extracted.frames,
            activeMode,
            sceneCutThreshold
          );
        } else if (imageFiles.length >= 2) {
          setIsProcessing(true);
          setProcessProgress(10);
          setProcessStageText(`正在解析 ${imageFiles.length} 张序列帧...`);
          const extracted = await extractFramesFromImageFiles(imageFiles, qualityScale);
          setClip(extracted.clip);
          setSourceFrames(extracted.frames);
          await runInterpolationPipeline(
            extracted.clip,
            extracted.frames,
            activeMode,
            sceneCutThreshold
          );
        } else {
          showToast('请拖入 MP4 / WebM 视频文件，或同时选择至少 2 张序列图片');
        }
      } catch (err) {
        setIsProcessing(false);
        showToast(err instanceof Error ? err.message : '读取本地素材失败');
      }
    },
    [activeMode, qualityScale, runInterpolationPipeline, sceneCutThreshold, showToast]
  );

  const handleRunCurrentClip = useCallback(async () => {
    if (!clip || sourceFrames.length < 2) {
      showToast('请先导入本地视频或点击「载入示例低帧率片段」');
      return;
    }
    await runInterpolationPipeline(clip, sourceFrames, activeMode, sceneCutThreshold);
  }, [activeMode, clip, runInterpolationPipeline, sceneCutThreshold, showToast, sourceFrames]);

  const handleApplyPreset = (preset: InterpolationPreset) => {
    setActivePresetId(preset.id);
    setModeId(preset.modeId);
    setQualityScale(preset.qualityScale);
    setSceneCutThreshold(preset.sceneCutThreshold);
    setKeepAudio(preset.keepAudio);
    setShowVectors(preset.showVectors);
    showToast(`已切换方案：${preset.name}`);
  };

  const handleSaveCustomPreset = () => {
    const trimmed = newPresetName.trim();
    if (!trimmed) {
      showToast('请输入自定义方案名称');
      return;
    }
    const created: InterpolationPreset = {
      id: `preset-${Date.now().toString(36)}`,
      name: trimmed,
      category: '自定义',
      modeId,
      qualityScale,
      sceneCutThreshold,
      keepAudio,
      showVectors,
    };
    setPresets((prev) => [...prev, created]);
    setActivePresetId(created.id);
    setNewPresetName('');
    showToast(`已保存预设方案「${trimmed}」`);
  };

  const handleDeletePreset = (id: string) => {
    setPresets((prev) => prev.filter((p) => p.id !== id));
    if (activePresetId === id) {
      setActivePresetId('');
    }
  };

  const handleExportPresetsJson = () => {
    const blob = new Blob([JSON.stringify(presets, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'superai-补帧方案配置.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('已导出当前全部补帧方案');
  };

  const handleImportPresetsJson = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].name) {
        setPresets(parsed as InterpolationPreset[]);
        showToast(`已导入 ${parsed.length} 组补帧方案`);
      } else {
        showToast('方案文件格式不正确');
      }
    } catch {
      showToast('无法解析导入的方案文件');
    } finally {
      ev.target.value = '';
    }
  };

  const handleExportPng = () => {
    if (!clip || outputFrames.length === 0 || sourceFrames.length === 0) return;
    const outFrame = outputFrames[Math.min(currentIndex, outputFrames.length - 1)];
    const srcFrame = sourceFrames[outFrame.sourceIndex] ?? sourceFrames[0];
    exportComparisonPng(srcFrame, outFrame, clip, activeMode, showVectors);
    showToast('已导出当前对比帧 (.png)');
  };

  const handleExportWebm = async () => {
    if (!clip || outputFrames.length === 0) return;
    setIsExportingWebm(true);
    setExportProgress(0);
    try {
      await exportInterpolatedWebm(outputFrames, clip, activeMode, showVectors, (pct) =>
        setExportProgress(pct)
      );
      showToast('高帧率补帧视频 (.webm) 已导出');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '视频导出失败');
    } finally {
      setIsExportingWebm(false);
      setExportProgress(0);
    }
  };

  const handleExportReport = () => {
    if (!clip || outputFrames.length === 0) return;
    exportProcessingReport(clip, activeMode, sceneCutThreshold, outputFrames);
    showToast('已导出补帧参数分析报告 (.json)');
  };

  const activeOutputFrame = outputFrames[Math.min(currentIndex, Math.max(0, outputFrames.length - 1))];
  const detectedCutsTotal = useMemo(
    () => pairAnalyses.filter((p) => p.isSceneCut).length,
    [pairAnalyses]
  );

  const paletteActions: PaletteAction[] = useMemo(
    () => [
      {
        id: 'load-sample',
        label: '载入示例低帧率片段 (15fps)',
        hint: '含平移运动与硬切转场',
        run: () => {
          void handleLoadSample();
        },
      },
      {
        id: 'run-interp',
        label: '重新执行当前光流补帧',
        hint: activeMode.shortLabel,
        disabled: !clip || isProcessing,
        run: () => {
          void handleRunCurrentClip();
        },
      },
      {
        id: 'mode-x2',
        label: '切换模式：2× 丝滑补帧 (60fps)',
        hint: '倍率 2×',
        run: () => setModeId('x2'),
      },
      {
        id: 'mode-x4',
        label: '切换模式：4× 超清高帧 (120fps)',
        hint: '倍率 4×',
        run: () => setModeId('x4'),
      },
      {
        id: 'mode-slow05',
        label: '切换模式：慢动作 0.5×',
        hint: '半速升格',
        run: () => setModeId('slow05'),
      },
      {
        id: 'toggle-vectors',
        label: showVectors ? '隐藏运动矢量叠加' : '显示运动矢量叠加',
        hint: '光流方向箭头',
        run: () => setShowVectors((v) => !v),
      },
      {
        id: 'export-png',
        label: '导出当前双屏对比帧 (.png)',
        hint: '高清截图',
        disabled: outputFrames.length === 0,
        run: handleExportPng,
      },
      {
        id: 'open-settings',
        label: '打开引擎连接与凭据设置',
        hint: '本地加速服务',
        run: () => setSettingsOpen(true),
      },
    ],
    [
      activeMode.shortLabel,
      clip,
      handleLoadSample,
      handleRunCurrentClip,
      isProcessing,
      outputFrames.length,
      showVectors,
    ]
  );

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-white text-[#0F172A]">
      {/* Hidden file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/webm,video/*,image/png,image/jpeg,image/webp"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) {
            void handleFilesSelected(e.target.files);
            e.target.value = '';
          }
        }}
      />
      <input
        ref={presetImportRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={handleImportPresetsJson}
      />

      {/* Top Command Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-[#E5E7EB] bg-white px-4">
        <div className="flex items-center gap-3">
          <img
            src="./superai-icon.svg"
            alt="SuperAI 标志"
            className="h-7 w-7 rounded-md"
          />
          <div className="flex items-center gap-2">
            <h1 className="text-sm font-semibold tracking-tight text-[#0F172A]">
              SuperAI 丝滑补帧台
            </h1>
            <span
              className={`hidden items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium sm:inline-flex ${
                bridgeConnected
                  ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#16A34A]'
                  : 'border-[#E5E7EB] bg-[#F9FAFB] text-[#475569]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  bridgeConnected ? 'bg-[#16A34A]' : 'bg-[#0F172A]'
                }`}
              />
              {bridgeConnected ? '本地加速服务已连' : '本地离线光流引擎'}
            </span>
          </div>
        </div>

        {/* Center Multiplier / Slow-Motion Segmented Control */}
        <div
          className="hidden items-center rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-0.5 md:flex"
          role="group"
          aria-label="补帧倍率切换"
        >
          {INTERPOLATION_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setModeId(m.id)}
              className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                modeId === m.id
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              {m.shortLabel}
            </button>
          ))}
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-1.5 text-xs text-[#475569] transition hover:border-[#94A3B8] hover:text-[#0F172A]"
          >
            <Command className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">快捷指令</span>
            <kbd className="rounded border border-[#E5E7EB] bg-white px-1 text-[10px] font-mono text-[#94A3B8]">
              Ctrl+K
            </kbd>
          </button>

          <button
            type="button"
            aria-label="打开设置"
            onClick={() => setSettingsOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] transition hover:bg-[#F9FAFB]"
          >
            <Settings className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">设置</span>
          </button>
        </div>
      </header>

      {/* Main 3-Pane Workspace */}
      <div className="flex flex-1 overflow-hidden">
        {/* Left Control Rail */}
        <aside className="flex w-[276px] shrink-0 flex-col overflow-y-auto border-r border-[#E5E7EB] bg-[#F9FAFB] p-4">
          {/* Import Box */}
          <section className="mb-5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-[#0F172A]">素材导入</span>
              {clip && (
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setClip(null);
                    setSourceFrames([]);
                    setOutputFrames([]);
                    setPairAnalyses([]);
                    setCurrentIndex(0);
                  }}
                  className="text-[11px] text-[#94A3B8] hover:text-[#0F172A]"
                >
                  清空素材
                </button>
              )}
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragOver(false);
                if (e.dataTransfer.files?.length) {
                  void handleFilesSelected(e.dataTransfer.files);
                }
              }}
              className={`rounded-xl border border-dashed p-3.5 text-center transition ${
                isDragOver
                  ? 'border-[#0F172A] bg-white'
                  : 'border-[#CBD5E1] bg-white hover:border-[#94A3B8]'
              }`}
            >
              <Upload className="mx-auto mb-1.5 h-5 w-5 text-[#475569]" />
              <p className="text-xs font-medium text-[#0F172A]">拖入本地视频或序列帧</p>
              <p className="mt-0.5 text-[11px] text-[#94A3B8]">支持 MP4 / WebM 或多张 PNG / JPG</p>
              <div className="mt-3 flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-1.5 text-xs font-medium text-[#0F172A] transition hover:bg-[#F1F5F9]"
                >
                  选择本地文件
                </button>
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => void handleLoadSample()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#1E293B] disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  载入示例低帧率片段
                </button>
              </div>
            </div>

            {clip && (
              <div className="mt-2.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-[11px]">
                <div className="truncate font-medium text-[#0F172A]" title={clip.name}>
                  {clip.name}
                </div>
                <div className="mt-1 flex items-center justify-between font-mono text-[#475569]">
                  <span>
                    {clip.width}×{clip.height}
                  </span>
                  <span>
                    {clip.sourceFps}fps · {clip.frameCount}帧
                  </span>
                </div>
              </div>
            )}
          </section>

          {/* Interpolation Parameters */}
          <section className="mb-5 space-y-3.5 border-t border-[#E5E7EB] pt-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
              <Sliders className="h-3.5 w-3.5 text-[#475569]" />
              补帧引擎参数
            </div>

            {/* Mode grid */}
            <div>
              <label className="mb-1.5 block text-[11px] font-medium text-[#475569]">
                补帧倍率与升格模式
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {INTERPOLATION_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setModeId(m.id)}
                    className={`rounded-lg border px-2.5 py-2 text-left text-xs transition ${
                      modeId === m.id
                        ? 'border-[#0F172A] bg-[#0F172A] text-white'
                        : 'border-[#E5E7EB] bg-white text-[#475569] hover:border-[#94A3B8] hover:text-[#0F172A]'
                    }`}
                  >
                    <div className="font-medium">{m.shortLabel}</div>
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#94A3B8]">
                {activeMode.description}
              </p>
            </div>

            {/* Resolution Scale */}
            <div>
              <label className="mb-1.5 block text-[11px] font-medium text-[#475569]">
                光流分析精细度
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setQualityScale(0.5)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                    qualityScale === 0.5
                      ? 'border-[#0F172A] bg-[#0F172A] text-white'
                      : 'border-[#E5E7EB] bg-white text-[#475569]'
                  }`}
                >
                  标准流畅
                </button>
                <button
                  type="button"
                  onClick={() => setQualityScale(1.0)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                    qualityScale === 1.0
                      ? 'border-[#0F172A] bg-[#0F172A] text-white'
                      : 'border-[#E5E7EB] bg-white text-[#475569]'
                  }`}
                >
                  高清精细
                </button>
              </div>
            </div>

            {/* Scene-Cut Threshold */}
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <label htmlFor="scene-cut-slider" className="font-medium text-[#475569]">
                  场景切换防重影阈值
                </label>
                <span className="font-mono font-medium text-[#0F172A]">
                  {sceneCutThreshold.toFixed(2)}
                </span>
              </div>
              <input
                id="scene-cut-slider"
                type="range"
                min={0.10}
                max={0.50}
                step={0.02}
                value={sceneCutThreshold}
                onChange={(e) => setSceneCutThreshold(Number(e.target.value))}
                className="h-1.5 w-full cursor-pointer"
              />
              <div className="mt-0.5 flex justify-between text-[10px] text-[#94A3B8]">
                <span>更敏感 (0.10)</span>
                <span>更宽容 (0.50)</span>
              </div>
            </div>

            {/* Toggles */}
            <div className="space-y-2 pt-1">
              <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs">
                <span className="text-[#0F172A]">保留原片音轨直通</span>
                <input
                  type="checkbox"
                  checked={keepAudio}
                  onChange={(e) => setKeepAudio(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#0F172A]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs">
                <span className="text-[#0F172A]">叠加运动矢量箭头</span>
                <input
                  type="checkbox"
                  checked={showVectors}
                  onChange={(e) => setShowVectors(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#0F172A]"
                />
              </label>
            </div>

            <button
              type="button"
              disabled={!clip || isProcessing}
              onClick={() => void handleRunCurrentClip()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-[#1E293B] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <PlayCircle className="h-4 w-4" />
              {isProcessing ? `正在计算光流 (${processProgress}%)` : '按当前参数重新补帧'}
            </button>
          </section>

          {/* Presets */}
          <section className="border-t border-[#E5E7EB] pt-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
                <Layers className="h-3.5 w-3.5 text-[#475569]" />
                场景方案库
              </span>
              <div className="flex items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => presetImportRef.current?.click()}
                  className="text-[#475569] hover:text-[#0F172A]"
                >
                  导入
                </button>
                <span className="text-[#CBD5E1]">/</span>
                <button
                  type="button"
                  onClick={handleExportPresetsJson}
                  className="text-[#475569] hover:text-[#0F172A]"
                >
                  导出
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              {presets.map((p) => {
                const isSelected = activePresetId === p.id;
                const isCustom = !BUILTIN_PRESETS.some((b) => b.id === p.id);
                return (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between rounded-lg border px-2.5 py-2 text-xs transition ${
                      isSelected
                        ? 'border-[#0F172A] bg-[#0F172A] text-white'
                        : 'border-[#E5E7EB] bg-white text-[#0F172A] hover:border-[#94A3B8]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleApplyPreset(p)}
                      className="flex flex-1 items-center justify-between text-left"
                    >
                      <span className="font-medium">{p.name}</span>
                      <span
                        className={`text-[10px] ${
                          isSelected ? 'text-white/75' : 'text-[#94A3B8]'
                        }`}
                      >
                        阈值 {p.sceneCutThreshold.toFixed(2)}
                      </span>
                    </button>
                    {isCustom && (
                      <button
                        type="button"
                        aria-label={`删除方案 ${p.name}`}
                        onClick={() => handleDeletePreset(p.id)}
                        className={`ml-2 p-0.5 ${
                          isSelected ? 'text-white/70 hover:text-white' : 'text-[#94A3B8] hover:text-[#0F172A]'
                        }`}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-2.5 flex gap-1.5">
              <input
                type="text"
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                placeholder="新方案名称..."
                className="min-w-0 flex-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] placeholder-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSaveCustomPreset}
                aria-label="保存方案"
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                存为方案
              </button>
            </div>
          </section>
        </aside>

        {/* Center Stage: Empty State OR Active Dual Comparison + Filmstrip */}
        <main className="flex flex-1 flex-col overflow-hidden bg-white">
          {!clip || outputFrames.length === 0 ? (
            <div className="flex flex-1 items-center justify-center p-8">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragOver(true);
                }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragOver(false);
                  if (e.dataTransfer.files?.length) {
                    void handleFilesSelected(e.dataTransfer.files);
                  }
                }}
                className={`w-full max-w-xl rounded-2xl border border-dashed p-10 text-center transition ${
                  isDragOver
                    ? 'border-[#0F172A] bg-[#F9FAFB]'
                    : 'border-[#E5E7EB] bg-white'
                }`}
              >
                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#F9FAFB]">
                  <Film className="h-6 w-6 text-[#0F172A]" />
                </div>
                <h2 className="text-lg font-semibold tracking-tight text-[#0F172A]">
                  将低帧率视频提升至丝滑高帧率
                </h2>
                <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-[#475569]">
                  拖入本地 MP4 / WebM 视频或图像序列，即可实时体验块匹配光流补帧、慢动作升格、转场防重影检测与双屏对比导出。
                </p>

                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={() => void handleLoadSample()}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#0F172A] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-[#1E293B] disabled:opacity-50"
                  >
                    <Sparkles className="h-4 w-4" />
                    {isProcessing ? '正在生成并计算光流...' : '载入示例低帧率片段'}
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-white px-5 py-2.5 text-xs font-medium text-[#0F172A] transition hover:bg-[#F9FAFB]"
                  >
                    <Upload className="h-4 w-4" />
                    选择本地视频或图像序列
                  </button>
                </div>

                <div className="mt-8 grid grid-cols-3 gap-3 border-t border-[#E5E7EB] pt-6 text-left">
                  <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3">
                    <Activity className="mb-1.5 h-4 w-4 text-[#0F172A]" />
                    <div className="text-xs font-medium text-[#0F172A]">运动补偿插帧</div>
                    <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                      双向块匹配预测中间画面轨迹
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3">
                    <ShieldCheck className="mb-1.5 h-4 w-4 text-[#16A34A]" />
                    <div className="text-xs font-medium text-[#0F172A]">转场防重影</div>
                    <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                      自动识别硬切镜头避免鬼影叠帧
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3">
                    <Video className="mb-1.5 h-4 w-4 text-[#0F172A]" />
                    <div className="text-xs font-medium text-[#0F172A]">高帧成品导出</div>
                    <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                      一键保存对比 PNG 与 WebM 视频
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <>
              <ComparisonStage
                clip={clip}
                sourceFrames={sourceFrames}
                outputFrames={outputFrames}
                currentIndex={currentIndex}
                isPlaying={isPlaying}
                loopEnabled={loopEnabled}
                showVectors={showVectors}
                compareMode={compareMode}
                modeConfig={activeMode}
                isProcessing={isProcessing}
                processProgress={processProgress}
                processStageText={processStageText}
                onSelectIndex={(idx) => {
                  setIsPlaying(false);
                  setCurrentIndex(idx);
                }}
                onTogglePlay={() => setIsPlaying((p) => !p)}
                onToggleLoop={() => setLoopEnabled((l) => !l)}
                onToggleVectors={() => setShowVectors((v) => !v)}
                onChangeCompareMode={setCompareMode}
              />
              <FilmstripBar
                frames={outputFrames}
                activeIndex={currentIndex}
                onSelect={(idx) => {
                  setIsPlaying(false);
                  setCurrentIndex(idx);
                }}
              />
            </>
          )}
        </main>

        {/* Right Inspector & Export Drawer */}
        <aside className="hidden w-[296px] shrink-0 flex-col overflow-y-auto border-l border-[#E5E7EB] bg-[#F9FAFB] p-4 xl:flex">
          {/* Motion Analysis Card */}
          <section className="mb-4 rounded-xl border border-[#E5E7EB] bg-white p-3.5">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-semibold text-[#0F172A]">当前帧运动检测</span>
              {activeOutputFrame && (
                <span className="font-mono text-[11px] text-[#94A3B8]">
                  #{activeOutputFrame.index + 1}
                </span>
              )}
            </div>

            {!activeOutputFrame ? (
              <p className="py-4 text-center text-xs text-[#94A3B8]">
                载入素材后实时显示帧间位移与场景切分数值
              </p>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-2.5">
                    <div className="text-[11px] text-[#94A3B8]">平均运动幅值</div>
                    <div className="mt-1 font-mono text-sm font-semibold text-[#0F172A]">
                      {activeOutputFrame.avgMotionPx.toFixed(1)} px
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-2.5">
                    <div className="text-[11px] text-[#94A3B8]">峰值块位移</div>
                    <div className="mt-1 font-mono text-sm font-semibold text-[#0F172A]">
                      {activeOutputFrame.maxMotionPx.toFixed(1)} px
                    </div>
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="text-[#475569]">场景切换分值</span>
                    <span
                      className={`font-mono font-medium ${
                        activeOutputFrame.sceneScore >= sceneCutThreshold
                          ? 'text-[#B45309]'
                          : 'text-[#16A34A]'
                      }`}
                    >
                      {activeOutputFrame.sceneScore.toFixed(3)} / 阈值 {sceneCutThreshold.toFixed(2)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E5E7EB]">
                    <div
                      className={`h-full rounded-full ${
                        activeOutputFrame.sceneScore >= sceneCutThreshold
                          ? 'bg-[#D97706]'
                          : 'bg-[#16A34A]'
                      }`}
                      style={{
                        width: `${Math.min(100, Math.round(activeOutputFrame.sceneScore * 100))}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-[#E5E7EB] pt-2.5 text-[11px]">
                  <span className="text-[#475569]">本片段防重影转场</span>
                  <span className="font-mono font-semibold text-[#0F172A]">
                    {detectedCutsTotal} 处
                  </span>
                </div>
              </div>
            )}
          </section>

          {/* Export Actions */}
          <section className="mb-4 rounded-xl border border-[#E5E7EB] bg-white p-3.5">
            <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
              <Download className="h-3.5 w-3.5 text-[#475569]" />
              成品导出
            </div>
            <div className="space-y-2">
              <button
                type="button"
                disabled={outputFrames.length === 0 || isExportingWebm}
                onClick={handleExportPng}
                className="flex w-full items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2 text-xs font-medium text-[#0F172A] transition hover:border-[#0F172A] hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span className="inline-flex items-center gap-2">
                  <ImageDown className="h-3.5 w-3.5 text-[#475569]" />
                  导出当前对比帧
                </span>
                <span className="font-mono text-[10px] text-[#94A3B8]">.PNG</span>
              </button>

              <button
                type="button"
                disabled={outputFrames.length === 0 || isExportingWebm}
                onClick={() => void handleExportWebm()}
                className="flex w-full items-center justify-between rounded-lg bg-[#0F172A] px-3 py-2 text-xs font-medium text-white transition hover:bg-[#1E293B] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span className="inline-flex items-center gap-2">
                  <Video className="h-3.5 w-3.5" />
                  {isExportingWebm ? `正在合成视频 ${exportProgress}%` : '导出高帧率视频'}
                </span>
                <span className="font-mono text-[10px] text-white/75">.WEBM</span>
              </button>

              <button
                type="button"
                disabled={outputFrames.length === 0}
                onClick={handleExportReport}
                className="flex w-full items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2 text-xs font-medium text-[#0F172A] transition hover:border-[#0F172A] hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span className="inline-flex items-center gap-2">
                  <FileJson className="h-3.5 w-3.5 text-[#475569]" />
                  导出处理参数报告
                </span>
                <span className="font-mono text-[10px] text-[#94A3B8]">.JSON</span>
              </button>
            </div>
          </section>

          {/* Local Task Queue */}
          <section className="flex flex-1 flex-col rounded-xl border border-[#E5E7EB] bg-white p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-[#0F172A]">本地处理记录</span>
              <span className="font-mono text-[11px] text-[#94A3B8]">{queueTasks.length}</span>
            </div>

            {queueTasks.length === 0 ? (
              <div className="flex flex-1 items-center justify-center py-8 text-center text-xs text-[#94A3B8]">
                暂无已完成任务，执行一次补帧后将在此记录参数与耗时
              </div>
            ) : (
              <div className="space-y-2 overflow-y-auto">
                {queueTasks.map((task) => (
                  <div
                    key={task.id}
                    className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-2.5 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-[#0F172A]" title={task.clipName}>
                        {task.clipName}
                      </span>
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#16A34A]" />
                    </div>
                    <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-[#475569]">
                      <span>
                        {task.sourceFps}→{task.targetFps}fps ({task.modeLabel})
                      </span>
                      <span>{task.elapsedMs}ms</span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] text-[#94A3B8]">
                      <span>
                        {task.sourceFrames}帧 → {task.outputFrames}帧 · 转场保护 {task.sceneCutsDetected}
                      </span>
                      <span>{task.createdAt}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* Toast Notice */}
      {toastMessage && (
        <div className="pointer-events-none fixed bottom-5 left-1/2 z-40 -translate-x-1/2 rounded-lg border border-[#E5E7EB] bg-[#0F172A] px-4 py-2 text-xs font-medium text-white shadow-lg">
          {toastMessage}
        </div>
      )}

      {/* Modals */}
      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onSave={(next) => {
          setSettings(next);
          showToast('设置已保存');
        }}
        onBridgeStatusChange={setBridgeConnected}
      />

      <CommandPalette
        open={paletteOpen}
        actions={paletteActions}
        onClose={() => setPaletteOpen(false)}
      />
    </div>
  );
}
