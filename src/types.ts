export type InterpolationModeId = 'x2' | 'x4' | 'slow05' | 'slow025';

export type QualityScale = 0.5 | 1.0;

export type ViewCompareMode = 'side-by-side' | 'split-slider' | 'interpolated-only';

export interface InterpolationModeConfig {
  id: InterpolationModeId;
  label: string;
  shortLabel: string;
  multiplier: 2 | 4;
  playbackSpeed: number; // 1.0 for normal high-fps, 0.5 or 0.25 for slow motion
  description: string;
}

export const INTERPOLATION_MODES: InterpolationModeConfig[] = [
  {
    id: 'x2',
    label: '2× 丝滑补帧',
    shortLabel: '2× 60fps',
    multiplier: 2,
    playbackSpeed: 1,
    description: '每两帧间合成 1 帧中间画面，帧率翻倍更顺滑',
  },
  {
    id: 'x4',
    label: '4× 超清高帧',
    shortLabel: '4× 120fps',
    multiplier: 4,
    playbackSpeed: 1,
    description: '每两帧间合成 3 帧中间画面，极致流畅细节',
  },
  {
    id: 'slow05',
    label: '慢动作 0.5×',
    shortLabel: '慢动作 0.5×',
    multiplier: 2,
    playbackSpeed: 0.5,
    description: '补帧 2× 并以半速播放，清晰定格动态瞬间',
  },
  {
    id: 'slow025',
    label: '超慢 0.25×',
    shortLabel: '超慢 0.25×',
    multiplier: 4,
    playbackSpeed: 0.25,
    description: '补帧 4× 并以四分之一速播放，升格电影慢镜',
  },
];

export interface MotionBlock {
  cx: number;
  cy: number;
  dx: number;
  dy: number;
  magnitude: number;
}

export interface PairAnalysis {
  pairIndex: number;
  sceneScore: number; // 0..1
  isSceneCut: boolean;
  avgMotionPx: number;
  maxMotionPx: number;
  blocks: MotionBlock[];
}

export interface SourceFrame {
  index: number;
  timestampMs: number;
  width: number;
  height: number;
  data: Uint8ClampedArray;
  thumbnailUrl: string;
}

export interface OutputFrame {
  index: number;
  sourceIndex: number;
  nextSourceIndex: number;
  t: number; // 0 for original frame, (0,1) for interpolated
  kind: 'source' | 'interpolated' | 'scene-cut-hold';
  width: number;
  height: number;
  data: Uint8ClampedArray;
  thumbnailUrl: string;
  pairIndex: number;
  sceneScore: number;
  avgMotionPx: number;
  maxMotionPx: number;
  blocks: MotionBlock[];
}

export interface ClipMetadata {
  name: string;
  sourceType: 'sample' | 'video' | 'image-sequence';
  width: number;
  height: number;
  sourceFps: number;
  frameCount: number;
  durationSec: number;
}

export interface InterpolationPreset {
  id: string;
  name: string;
  category: string;
  modeId: InterpolationModeId;
  qualityScale: QualityScale;
  sceneCutThreshold: number;
  keepAudio: boolean;
  showVectors: boolean;
}

export interface QueueTaskItem {
  id: string;
  clipName: string;
  modeLabel: string;
  sourceFps: number;
  targetFps: number;
  sourceFrames: number;
  outputFrames: number;
  sceneCutsDetected: number;
  avgMotionPx: number;
  status: 'running' | 'completed' | 'failed';
  progress: number;
  createdAt: string;
  elapsedMs: number;
}

export interface AppSettings {
  bridgeBaseUrl: string;
  aiEndpointUrl: string;
  aiApiKey: string;
  aiModelName: string;
  mediaAccessKey: string;
  mediaSecretKey: string;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  bridgeBaseUrl: '',
  aiEndpointUrl: '',
  aiApiKey: '',
  aiModelName: '',
  mediaAccessKey: '',
  mediaSecretKey: '',
};

export const BUILTIN_PRESETS: InterpolationPreset[] = [
  {
    id: 'preset-cinema',
    name: '实拍电影',
    category: '影视',
    modeId: 'x2',
    qualityScale: 1.0,
    sceneCutThreshold: 0.30,
    keepAudio: true,
    showVectors: false,
  },
  {
    id: 'preset-anime',
    name: '动漫流畅',
    category: '动画',
    modeId: 'x4',
    qualityScale: 1.0,
    sceneCutThreshold: 0.24,
    keepAudio: true,
    showVectors: false,
  },
  {
    id: 'preset-aigc',
    name: 'AI 生成视频',
    category: '创作',
    modeId: 'slow05',
    qualityScale: 1.0,
    sceneCutThreshold: 0.28,
    keepAudio: false,
    showVectors: true,
  },
];
