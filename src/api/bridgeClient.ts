import type { InterpolationPreset } from '../types';

export interface BridgeHealthResponse {
  status: string;
  service: string;
  mode: string;
  version: string;
  active_jobs: number;
  total_jobs: number;
  presets_count: number;
}

export interface BridgeJobRecord {
  job_id: string;
  clip_name: string;
  source_fps: number;
  multiplier: number;
  target_fps: number;
  scene_cut_threshold: number;
  status: string;
  progress: number;
  stage: string;
  created_at: string;
}

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  if (!trimmed) return 'http://127.0.0.1:8787';
  return trimmed.replace(/\/+$/, '');
}

export async function checkBridgeHealth(baseUrl: string): Promise<BridgeHealthResponse | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`${normalizeBaseUrl(baseUrl)}/api/health`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return (await res.json()) as BridgeHealthResponse;
  } catch {
    return null;
  }
}

export async function submitBridgeJob(
  baseUrl: string,
  payload: {
    clip_name: string;
    source_fps: number;
    multiplier: number;
    scene_cut_threshold: number;
    keep_audio: boolean;
  }
): Promise<BridgeJobRecord | null> {
  try {
    const res = await fetch(`${normalizeBaseUrl(baseUrl)}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    return (await res.json()) as BridgeJobRecord;
  } catch {
    return null;
  }
}

export async function fetchBridgePresets(baseUrl: string): Promise<InterpolationPreset[] | null> {
  try {
    const res = await fetch(`${normalizeBaseUrl(baseUrl)}/api/presets`);
    if (!res.ok) return null;
    const data = (await res.json()) as { presets?: InterpolationPreset[] };
    return data.presets ?? null;
  } catch {
    return null;
  }
}
