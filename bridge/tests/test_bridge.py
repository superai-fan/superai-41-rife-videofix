from __future__ import annotations

import base64
import io
import sys
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

# Ensure bridge directory is importable regardless of working directory
BRIDGE_DIR = Path(__file__).resolve().parents[1]
if str(BRIDGE_DIR) not in sys.path:
    sys.path.insert(0, str(BRIDGE_DIR))

from server import app  # noqa: E402

client = TestClient(app)


def _encode_rgb(arr: np.ndarray) -> str:
    img = Image.fromarray(arr.astype(np.uint8), mode="RGB")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _decode_rgb(b64_str: str) -> np.ndarray:
    raw = base64.b64decode(b64_str)
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    return np.asarray(img, dtype=np.float32)


def _make_shifted_square(width: int, height: int, x0: int, y0: int, size: int) -> np.ndarray:
    arr = np.full((height, width, 3), 24, dtype=np.uint8)
    arr[y0 : y0 + size, x0 : x0 + size] = [245, 245, 245]
    return arr


def _bright_centroid_x(arr: np.ndarray) -> float:
    mask = arr[:, :, 0] > 150
    xs = np.where(mask)[1]
    assert xs.size > 0, "expected bright object pixels"
    return float(np.mean(xs))


def test_health_endpoint() -> None:
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["service"] == "superai-41-rife-videofix-bridge"
    assert body["presets_count"] >= 3


def test_presets_crud() -> None:
    list_res = client.get("/api/presets")
    assert list_res.status_code == 200
    initial_count = len(list_res.json()["presets"])
    assert initial_count >= 3

    create_res = client.post(
        "/api/presets",
        json={
            "name": "运动赛事 4×",
            "category": "体育",
            "mode_id": "x4",
            "quality_scale": 1.0,
            "scene_cut_threshold": 0.26,
            "keep_audio": True,
            "show_vectors": False,
        },
    )
    assert create_res.status_code == 201
    created_id = create_res.json()["id"]
    assert create_res.json()["name"] == "运动赛事 4×"

    del_res = client.delete(f"/api/presets/{created_id}")
    assert del_res.status_code == 200
    assert del_res.json()["deleted"] is True

    missing_del = client.delete("/api/presets/preset-does-not-exist")
    assert missing_del.status_code == 404


def test_interpolate_pair_motion_compensated_accuracy() -> None:
    # Synthesize a crisp bright square shifted +8px horizontally between Frame A and Frame B
    frame_a = _make_shifted_square(96, 64, x0=24, y0=20, size=20)
    frame_b = _make_shifted_square(96, 64, x0=32, y0=20, size=20)

    res = client.post(
        "/api/rife/interpolate-pair",
        json={
            "frame_a_b64": _encode_rgb(frame_a),
            "frame_b_b64": _encode_rgb(frame_b),
            "t": 0.5,
            "scene_cut_threshold": 0.30,
            "block_size": 16,
            "search_radius": 10,
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["is_scene_cut"] is False
    assert body["scene_score"] < 0.25
    assert body["avg_motion_px"] > 2.0
    assert len(body["motion_blocks"]) > 0

    interp = _decode_rgb(body["interpolated_b64"])
    assert interp.shape == (64, 96, 3)

    cx_a = _bright_centroid_x(frame_a)
    cx_b = _bright_centroid_x(frame_b)
    cx_mid = _bright_centroid_x(interp)
    expected_mid = (cx_a + cx_b) / 2.0

    # Motion-compensated midpoint should align tightly with expected midpoint
    assert abs(cx_mid - expected_mid) < 1.5
    # Verify center of the midpoint square is crisp & bright (not faint double-exposure ghosting)
    center_val = float(interp[30, int(round(expected_mid)), 0])
    assert center_val > 200.0


def test_interpolate_pair_scene_cut_anti_ghosting() -> None:
    # Two sharply contrasting scenes triggering automatic scene-cut protection
    scene_a = np.full((64, 96, 3), [18, 22, 30], dtype=np.uint8)
    scene_b = np.full((64, 96, 3), [240, 236, 228], dtype=np.uint8)

    res = client.post(
        "/api/rife/interpolate-pair",
        json={
            "frame_a_b64": _encode_rgb(scene_a),
            "frame_b_b64": _encode_rgb(scene_b),
            "t": 0.5,
            "scene_cut_threshold": 0.30,
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["is_scene_cut"] is True
    assert body["scene_score"] >= 0.30
    assert body["avg_motion_px"] == 0.0

    # Because t=0.5 holds frame B cleanly instead of blending to mid-gray (~129), pixel mean stays crisp near 235
    out = _decode_rgb(body["interpolated_b64"])
    assert float(np.mean(out)) > 220.0


def test_interpolate_pair_rejects_mismatched_dimensions() -> None:
    img_a = np.zeros((32, 32, 3), dtype=np.uint8)
    img_b = np.zeros((48, 32, 3), dtype=np.uint8)
    res = client.post(
        "/api/rife/interpolate-pair",
        json={
            "frame_a_b64": _encode_rgb(img_a),
            "frame_b_b64": _encode_rgb(img_b),
        },
    )
    assert res.status_code == 400


def test_jobs_and_batch_endpoints() -> None:
    create_res = client.post(
        "/api/jobs",
        json={
            "clip_name": "测试镜头_15fps.mp4",
            "source_fps": 15,
            "multiplier": 4,
            "scene_cut_threshold": 0.28,
            "keep_audio": True,
        },
    )
    assert create_res.status_code == 201
    job = create_res.json()
    job_id = job["job_id"]
    assert job["target_fps"] == 60.0

    get_res = client.get(f"/api/jobs/{job_id}")
    assert get_res.status_code == 200
    assert get_res.json()["clip_name"] == "测试镜头_15fps.mp4"

    cancel_res = client.post(f"/api/jobs/{job_id}/cancel")
    assert cancel_res.status_code == 200
    assert cancel_res.json()["status"] == "cancelled"

    batch_res = client.post(
        "/api/batch",
        json={
            "items": [
                {"clip_name": "shot_01.mp4", "source_fps": 24, "multiplier": 2},
                {"clip_name": "shot_02.mp4", "source_fps": 30, "multiplier": 2},
            ]
        },
    )
    assert batch_res.status_code == 201
    assert batch_res.json()["count"] == 2
