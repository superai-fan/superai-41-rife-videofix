"""
SuperAI 丝滑补帧台 — Local Python Interpolation Bridge (FastAPI + Pillow + numpy)

Provides:
  - GET  /api/health
  - GET  /api/presets, POST /api/presets, DELETE /api/presets/{preset_id}
  - POST /api/rife/interpolate-pair  (real numpy block-matching motion estimation,
                                      scene-cut detection & bidirectional warping)
  - POST /api/jobs, GET /api/jobs, GET /api/jobs/{job_id}, POST /api/jobs/{job_id}/cancel
  - POST /api/batch
"""

from __future__ import annotations

import base64
import io
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image
from pydantic import BaseModel, Field

app = FastAPI(
    title="SuperAI 丝滑补帧台本地加速服务",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "http://127.0.0.1:4173",
        "http://localhost:4173",
    ],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Pydantic Schemas
# ---------------------------------------------------------------------------


class PresetCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=64)
    category: str = Field(default="自定义", max_length=32)
    mode_id: str = Field(default="x2", pattern="^(x2|x4|slow05|slow025)$")
    quality_scale: float = Field(default=1.0, ge=0.25, le=2.0)
    scene_cut_threshold: float = Field(default=0.30, ge=0.05, le=0.95)
    keep_audio: bool = True
    show_vectors: bool = False


class PresetRecord(PresetCreate):
    id: str


class InterpolatePairRequest(BaseModel):
    frame_a_b64: str = Field(..., min_length=16)
    frame_b_b64: str = Field(..., min_length=16)
    t: float = Field(default=0.5, gt=0.0, lt=1.0)
    scene_cut_threshold: float = Field(default=0.30, ge=0.05, le=0.95)
    block_size: int = Field(default=16, ge=8, le=64)
    search_radius: int = Field(default=10, ge=2, le=24)


class JobCreateRequest(BaseModel):
    clip_name: str = Field(..., min_length=1, max_length=160)
    source_fps: float = Field(default=24.0, gt=0.0, le=240.0)
    multiplier: int = Field(default=2, ge=2, le=8)
    scene_cut_threshold: float = Field(default=0.30, ge=0.05, le=0.95)
    keep_audio: bool = True


class BatchCreateRequest(BaseModel):
    items: List[JobCreateRequest] = Field(..., min_length=1, max_length=50)


# ---------------------------------------------------------------------------
# In-Memory State (Zero External I/O or Secrets)
# ---------------------------------------------------------------------------

PRESETS: Dict[str, PresetRecord] = {
    "preset-cinema": PresetRecord(
        id="preset-cinema",
        name="实拍电影",
        category="影视",
        mode_id="x2",
        quality_scale=1.0,
        scene_cut_threshold=0.30,
        keep_audio=True,
        show_vectors=False,
    ),
    "preset-anime": PresetRecord(
        id="preset-anime",
        name="动漫流畅",
        category="动画",
        mode_id="x4",
        quality_scale=1.0,
        scene_cut_threshold=0.24,
        keep_audio=True,
        show_vectors=False,
    ),
    "preset-aigc": PresetRecord(
        id="preset-aigc",
        name="AI 生成视频",
        category="创作",
        mode_id="slow05",
        quality_scale=1.0,
        scene_cut_threshold=0.28,
        keep_audio=False,
        show_vectors=True,
    ),
}

JOBS: Dict[str, Dict[str, Any]] = {}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---------------------------------------------------------------------------
# Core Numpy Optical-Flow / Block-Matching Interpolation Engine
# ---------------------------------------------------------------------------


def _decode_image_b64(raw_b64: str) -> np.ndarray:
    payload = raw_b64.strip()
    if "," in payload and payload.lower().startswith("data:image"):
        payload = payload.split(",", 1)[1]
    try:
        raw_bytes = base64.b64decode(payload, validate=True)
        img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"图像解码失败: {exc}") from exc
    return np.asarray(img, dtype=np.float32)


def _encode_image_b64(arr: np.ndarray) -> str:
    clipped = np.clip(np.rint(arr), 0, 255).astype(np.uint8)
    img = Image.fromarray(clipped, mode="RGB")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def compute_scene_cut_score(img_a: np.ndarray, img_b: np.ndarray) -> float:
    """Combines normalized RGB MAD with 16-bin per-channel histogram L1 distance."""
    mad_norm = float(np.mean(np.abs(img_a - img_b)) / 255.0)
    hist_dist = 0.0
    for ch in range(3):
        h_a, _ = np.histogram(img_a[:, :, ch], bins=16, range=(0.0, 256.0))
        h_b, _ = np.histogram(img_b[:, :, ch], bins=16, range=(0.0, 256.0))
        h_a_norm = h_a.astype(np.float64) / max(1, h_a.sum())
        h_b_norm = h_b.astype(np.float64) / max(1, h_b.sum())
        hist_dist += float(np.sum(np.abs(h_a_norm - h_b_norm)) * 0.5)
    hist_norm = hist_dist / 3.0
    score = 0.55 * mad_norm + 0.45 * hist_norm
    return round(float(min(1.0, max(0.0, score))), 4)


def estimate_block_motion(
    img_a: np.ndarray,
    img_b: np.ndarray,
    block_size: int,
    search_radius: int,
) -> Tuple[np.ndarray, np.ndarray, List[Dict[str, float]], float, float]:
    """
    Estimates motion vectors (dx, dy) from img_a to img_b via luminance block matching.
    Returns (dx_grid, dy_grid, blocks_list, avg_motion_px, max_motion_px).
    """
    h, w, _ = img_a.shape
    luma_a = 0.2126 * img_a[:, :, 0] + 0.7152 * img_a[:, :, 1] + 0.0722 * img_a[:, :, 2]
    luma_b = 0.2126 * img_b[:, :, 0] + 0.7152 * img_b[:, :, 1] + 0.0722 * img_b[:, :, 2]

    # Pad luma_b by search_radius so shifted block slices stay in-bounds cleanly
    pad = search_radius
    luma_b_pad = np.pad(luma_b, ((pad, pad), (pad, pad)), mode="edge")

    grid_rows = (h + block_size - 1) // block_size
    grid_cols = (w + block_size - 1) // block_size
    dx_grid = np.zeros((grid_rows, grid_cols), dtype=np.float32)
    dy_grid = np.zeros((grid_rows, grid_cols), dtype=np.float32)
    blocks: List[Dict[str, float]] = []

    active_mags: List[float] = []
    max_mag = 0.0

    for gr in range(grid_rows):
        y0 = gr * block_size
        y1 = min(h, y0 + block_size)
        bh = y1 - y0
        for gc in range(grid_cols):
            x0 = gc * block_size
            x1 = min(w, x0 + block_size)
            bw = x1 - x0

            patch_a = luma_a[y0:y1, x0:x1]
            patch_b0 = luma_b_pad[y0 + pad : y1 + pad, x0 + pad : x1 + pad]
            zero_sad = float(np.mean(np.abs(patch_a - patch_b0)))
            best_dx = 0
            best_dy = 0
            best_cost = zero_sad

            # Skip searching flat unchanged background blocks
            if float(np.var(patch_a)) > 8.0 or zero_sad > 2.0:
                # Coarse search (step 2)
                for dy in range(-search_radius, search_radius + 1, 2):
                    by0 = y0 + pad + dy
                    for dx in range(-search_radius, search_radius + 1, 2):
                        if dx == 0 and dy == 0:
                            continue
                        bx0 = x0 + pad + dx
                        patch_b = luma_b_pad[by0 : by0 + bh, bx0 : bx0 + bw]
                        cost = float(np.mean(np.abs(patch_a - patch_b))) + 0.02 * (abs(dx) + abs(dy))
                        if cost < best_cost:
                            best_cost = cost
                            best_dx = dx
                            best_dy = dy

                # Fine refinement around best coarse match
                c_dx, c_dy = best_dx, best_dy
                for dy in range(max(-search_radius, c_dy - 1), min(search_radius, c_dy + 1) + 1):
                    by0 = y0 + pad + dy
                    for dx in range(max(-search_radius, c_dx - 1), min(search_radius, c_dx + 1) + 1):
                        bx0 = x0 + pad + dx
                        patch_b = luma_b_pad[by0 : by0 + bh, bx0 : bx0 + bw]
                        cost = float(np.mean(np.abs(patch_a - patch_b))) + 0.015 * (abs(dx) + abs(dy))
                        if cost < best_cost:
                            best_cost = cost
                            best_dx = dx
                            best_dy = dy

            dx_grid[gr, gc] = float(best_dx)
            dy_grid[gr, gc] = float(best_dy)
            mag = float(np.hypot(best_dx, best_dy))
            if mag > 0.5:
                active_mags.append(mag)
            if mag > max_mag:
                max_mag = mag

            blocks.append(
                {
                    "cx": round(x0 + bw * 0.5, 1),
                    "cy": round(y0 + bh * 0.5, 1),
                    "dx": float(best_dx),
                    "dy": float(best_dy),
                    "magnitude": round(mag, 2),
                }
            )

    avg_mag = round(float(np.mean(active_mags)), 2) if active_mags else 0.0
    return dx_grid, dy_grid, blocks, avg_mag, round(max_mag, 2)


def _bilinear_sample(img: np.ndarray, map_x: np.ndarray, map_y: np.ndarray) -> np.ndarray:
    h, w, _ = img.shape
    cx = np.clip(map_x, 0.0, w - 1.0)
    cy = np.clip(map_y, 0.0, h - 1.0)

    x0 = np.floor(cx).astype(np.int32)
    y0 = np.floor(cy).astype(np.int32)
    x1 = np.minimum(x0 + 1, w - 1)
    y1 = np.minimum(y0 + 1, h - 1)

    fx = (cx - x0)[..., None]
    fy = (cy - y0)[..., None]

    top = img[y0, x0] * (1.0 - fx) + img[y0, x1] * fx
    bot = img[y1, x0] * (1.0 - fx) + img[y1, x1] * fx
    return top * (1.0 - fy) + bot * fy


def warp_bidirectional(
    img_a: np.ndarray,
    img_b: np.ndarray,
    dx_grid: np.ndarray,
    dy_grid: np.ndarray,
    t: float,
) -> np.ndarray:
    """Upsamples block motion field smoothly to pixel resolution and performs bidirectional warping."""
    h, w, _ = img_a.shape
    dx_full = np.asarray(
        Image.fromarray(dx_grid, mode="F").resize((w, h), resample=Image.Resampling.BILINEAR),
        dtype=np.float32,
    )
    dy_full = np.asarray(
        Image.fromarray(dy_grid, mode="F").resize((w, h), resample=Image.Resampling.BILINEAR),
        dtype=np.float32,
    )

    grid_x, grid_y = np.meshgrid(
        np.arange(w, dtype=np.float32),
        np.arange(h, dtype=np.float32),
    )

    warped_a = _bilinear_sample(img_a, grid_x - t * dx_full, grid_y - t * dy_full)
    warped_b = _bilinear_sample(
        img_b,
        grid_x + (1.0 - t) * dx_full,
        grid_y + (1.0 - t) * dy_full,
    )
    return (1.0 - t) * warped_a + t * warped_b


# ---------------------------------------------------------------------------
# API Endpoints
# ---------------------------------------------------------------------------


@app.get("/api/health")
def get_health() -> Dict[str, Any]:
    active_jobs = sum(1 for j in JOBS.values() if j["status"] in ("queued", "running"))
    return {
        "status": "ok",
        "service": "superai-41-rife-videofix-bridge",
        "mode": "local_engine",
        "version": "1.0.0",
        "active_jobs": active_jobs,
        "total_jobs": len(JOBS),
        "presets_count": len(PRESETS),
    }


@app.get("/api/presets")
def list_presets() -> Dict[str, Any]:
    return {"presets": [p.model_dump() for p in PRESETS.values()]}


@app.post("/api/presets", status_code=201)
def create_preset(payload: PresetCreate) -> Dict[str, Any]:
    preset_id = f"preset-{uuid.uuid4().hex[:8]}"
    record = PresetRecord(id=preset_id, **payload.model_dump())
    PRESETS[preset_id] = record
    return record.model_dump()


@app.delete("/api/presets/{preset_id}")
def delete_preset(preset_id: str) -> Dict[str, Any]:
    if preset_id not in PRESETS:
        raise HTTPException(status_code=404, detail="预设不存在")
    removed = PRESETS.pop(preset_id)
    return {"deleted": True, "id": removed.id}


@app.post("/api/rife/interpolate-pair")
def interpolate_pair(req: InterpolatePairRequest) -> Dict[str, Any]:
    img_a = _decode_image_b64(req.frame_a_b64)
    img_b = _decode_image_b64(req.frame_b_b64)

    if img_a.shape != img_b.shape:
        raise HTTPException(
            status_code=400,
            detail=f"两帧分辨率不一致: {img_a.shape[:2]} vs {img_b.shape[:2]}",
        )

    h, w, _ = img_a.shape
    scene_score = compute_scene_cut_score(img_a, img_b)
    is_scene_cut = scene_score >= req.scene_cut_threshold

    if is_scene_cut:
        chosen = img_a if req.t < 0.5 else img_b
        out_b64 = _encode_image_b64(chosen)
        return {
            "interpolated_b64": out_b64,
            "width": w,
            "height": h,
            "t": req.t,
            "scene_score": scene_score,
            "is_scene_cut": True,
            "avg_motion_px": 0.0,
            "max_motion_px": 0.0,
            "motion_blocks": [],
        }

    dx_grid, dy_grid, blocks, avg_motion, max_motion = estimate_block_motion(
        img_a,
        img_b,
        block_size=req.block_size,
        search_radius=req.search_radius,
    )
    warped = warp_bidirectional(img_a, img_b, dx_grid, dy_grid, t=req.t)
    out_b64 = _encode_image_b64(warped)

    return {
        "interpolated_b64": out_b64,
        "width": w,
        "height": h,
        "t": req.t,
        "scene_score": scene_score,
        "is_scene_cut": False,
        "avg_motion_px": avg_motion,
        "max_motion_px": max_motion,
        "motion_blocks": blocks,
    }


def _create_job_record(req: JobCreateRequest) -> Dict[str, Any]:
    job_id = f"job-{uuid.uuid4().hex[:10]}"
    record: Dict[str, Any] = {
        "job_id": job_id,
        "clip_name": req.clip_name,
        "source_fps": req.source_fps,
        "multiplier": req.multiplier,
        "target_fps": round(req.source_fps * req.multiplier, 2),
        "scene_cut_threshold": req.scene_cut_threshold,
        "keep_audio": req.keep_audio,
        "status": "completed",
        "progress": 100,
        "stage": "completed",
        "created_at": _now_iso(),
    }
    JOBS[job_id] = record
    return record


@app.post("/api/jobs", status_code=201)
def create_job(req: JobCreateRequest) -> Dict[str, Any]:
    return _create_job_record(req)


@app.get("/api/jobs")
def list_jobs() -> Dict[str, Any]:
    return {"jobs": list(JOBS.values())}


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str) -> Dict[str, Any]:
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="任务不存在")
    return job


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str) -> Dict[str, Any]:
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="任务不存在")
    job["status"] = "cancelled"
    job["stage"] = "cancelled"
    return job


@app.post("/api/batch", status_code=201)
def create_batch(req: BatchCreateRequest) -> Dict[str, Any]:
    batch_id = f"batch-{uuid.uuid4().hex[:8]}"
    created = [_create_job_record(item) for item in req.items]
    return {
        "batch_id": batch_id,
        "count": len(created),
        "jobs": created,
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8787)
