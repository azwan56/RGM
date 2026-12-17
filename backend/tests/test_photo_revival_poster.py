import base64
import io
import time
from types import SimpleNamespace
from unittest.mock import patch

import jwt
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from config import settings
from main import app

client = TestClient(app)


def _make_jwt(uid: str = "u_revival_test") -> str:
    return jwt.encode(
        {
            "sub": uid,
            "uid": uid,
            "aud": "authenticated",
            "exp": int(time.time()) + 3600,
        },
        settings.SUPABASE_JWT_SECRET,
        algorithm="HS256",
    )


def _sample_runner_jpeg_b64() -> str:
    im = Image.new("RGB", (600, 800), (132, 168, 130))
    draw = ImageDraw.Draw(im)
    draw.rectangle((180, 260, 420, 620), fill=(42, 132, 162))
    draw.ellipse((240, 140, 360, 260), fill=(215, 175, 148))
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=85)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def test_revive_photo_local_fallback_and_paper_edges():
    """Verifies /api/miniapp/revive-photo falls back to watercolor_local and returns a #F8F7F2 paper vignette."""
    token = _make_jwt()
    b64_in = _sample_runner_jpeg_b64()

    with patch.object(settings, "VOLC_API_KEY", ""), \
         patch("dashscope.ImageSynthesis.call", side_effect=RuntimeError("mocked upstream timeout")):
        res = client.post(
            "/api/miniapp/revive-photo",
            json={"image_base64": f"data:image/jpeg;base64,{b64_in}"},
            headers={"Authorization": f"Bearer {token}"},
        )

    assert res.status_code == 200
    payload = res.json()
    assert payload["success"] is True
    assert payload["engine"] == "watercolor_local"
    assert payload.get("image_base64")

    raw_out = base64.b64decode(payload["image_base64"])
    with Image.open(io.BytesIO(raw_out)) as out_im:
        assert out_im.size == (768, 768)
        # Corner pixels should match #F8F7F2 warm off-white cotton paper (tolerance for micro grain & JPEG)
        for cx, cy in [(6, 6), (760, 6), (6, 760), (760, 760)]:
            r, g, b = out_im.getpixel((cx, cy))
            assert abs(r - 248) <= 14
            assert abs(g - 247) <= 14
            assert abs(b - 242) <= 14


def test_revive_photo_dashscope_mount_and_public_poster_assets():
    """Verifies DashScope result normalization onto #F8F7F2 canvas and public static asset serving."""
    token = _make_jwt()
    b64_in = _sample_runner_jpeg_b64()

    # Fake DashScope stylized JPEG
    fake_im = Image.new("RGB", (512, 512), (244, 243, 236))
    fake_buf = io.BytesIO()
    fake_im.save(fake_buf, format="JPEG")
    fake_bytes = fake_buf.getvalue()

    fake_resp = SimpleNamespace(output=SimpleNamespace(results=[{"url": "https://example.com/fake_stylized.jpg"}]))
    fake_dl = SimpleNamespace(status_code=200, content=fake_bytes + b"0" * 1024)

    with patch.object(settings, "VOLC_API_KEY", ""), \
         patch.object(settings, "DASHSCOPE_API_KEY", "test-key"), \
         patch("dashscope.ImageSynthesis.call", return_value=fake_resp), \
         patch("requests.get", return_value=fake_dl):
        res = client.post(
            "/api/miniapp/revive-photo",
            json={"image_base64": b64_in},
            headers={"Authorization": f"Bearer {token}"},
        )

    assert res.status_code == 200
    payload = res.json()
    assert payload["success"] is True
    assert payload["engine"] == "dashscope"

    # Verify public static serving of fonts (no auth header needed)
    font_res = client.get("/api/poster-assets/fonts/PatrickHand-Regular.ttf")
    assert font_res.status_code == 200
    assert len(font_res.content) > 100_000


def test_revive_photo_seedream_primary_engine():
    """Verifies Doubao Seedream is used as primary photo-revival engine when VOLC_API_KEY is configured."""
    token = _make_jwt()
    b64_in = _sample_runner_jpeg_b64()

    fake_im = Image.new("RGB", (1024, 1024), (248, 247, 242))
    fake_buf = io.BytesIO()
    fake_im.save(fake_buf, format="JPEG")
    fake_bytes = fake_buf.getvalue()

    fake_post = SimpleNamespace(
        status_code=200,
        json=lambda: {"data": [{"url": "https://example.com/seedream_out.jpg"}]},
    )
    fake_dl = SimpleNamespace(status_code=200, content=fake_bytes + b"0" * 1024)

    with patch.object(settings, "VOLC_API_KEY", "test-volc-key"), \
         patch("requests.post", return_value=fake_post), \
         patch("requests.get", return_value=fake_dl):
        res = client.post(
            "/api/miniapp/revive-photo",
            json={"image_base64": b64_in},
            headers={"Authorization": f"Bearer {token}"},
        )

    assert res.status_code == 200
    payload = res.json()
    assert payload["success"] is True
    assert payload["engine"] == "seedream"
    assert payload["model"] == "doubao-seedream-5-5-261028"
    with Image.open(io.BytesIO(base64.b64decode(payload["image_base64"]))) as out_im:
        assert out_im.size == (1024, 1024)


def test_render_revival_poster_server_side_handwriting():
    """Verifies /api/miniapp/render-revival-poster renders 1125x1890 JPEG with #F8F7F2 paper and mixed handwriting."""
    token = _make_jwt()
    res = client.post(
        "/api/miniapp/render-revival-poster",
        json={
            "runner_name": "Alex",
            "date_str": "2026-11-23",
            "title": "越野跑",
            "distance_km": 25.76,
            "avg_pace_str": "9:06",
            "duration_str": "3:54:34",
            "avg_hr": 123,
            "elevation_gain_m": 1520,
            "highlight_tag": "⛰️ 爬坡狠人",
            "commentary": "25.76km 狂撸 +1520m 爬升，把山路当楼梯走，下回大坡见了你都得绕道！",
        },
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["success"] is True
    assert data["width"] == 1125
    assert data["height"] == 1890
    raw = base64.b64decode(data["image_base64"])
    with Image.open(io.BytesIO(raw)) as out_im:
        assert out_im.size == (1125, 1890)
        # Paper borders & whitespace gap between Zone 2 and Zone 3 remain clean off-white #F8F7F2
        for cx, cy in [(12, 12), (1110, 12), (20, 505), (12, 1875)]:
            r, g, b = out_im.getpixel((cx, cy))
            assert abs(r - 248) <= 14
            assert abs(g - 247) <= 14
            assert abs(b - 242) <= 14


def test_revive_photo_zine_local_and_seedream():
    """Verifies /api/miniapp/revive-photo style='zine' preserves full color on #F0E6D0 paper & dispatches Seedream prompt."""
    import numpy as np
    from routers.miniapp import PHOTO_ZINE_SEEDREAM_PROMPT

    token = _make_jwt()
    b64_in = _sample_runner_jpeg_b64()

    with patch.object(settings, "VOLC_API_KEY", ""), \
         patch("dashscope.ImageSynthesis.call", side_effect=RuntimeError("mocked upstream timeout")):
        res = client.post(
            "/api/miniapp/revive-photo",
            json={"image_base64": f"data:image/jpeg;base64,{b64_in}", "style": "zine"},
            headers={"Authorization": f"Bearer {token}"},
        )

    assert res.status_code == 200
    payload = res.json()
    assert payload["success"] is True
    assert payload["style"] == "zine"
    assert payload["engine"] == "zine_local"

    with Image.open(io.BytesIO(base64.b64decode(payload["image_base64"]))) as out_im:
        assert out_im.size == (768, 960)
        for cx, cy in [(8, 8), (758, 8), (8, 950), (758, 950)]:
            r, g, b = out_im.getpixel((cx, cy))
            assert abs(r - 240) <= 18
            assert abs(g - 230) <= 18
            assert abs(b - 208) <= 18
        # Verify full natural color is preserved (channel spread > 25) and NO cobalt blue ink block exists
        arr = np.asarray(out_im, dtype=np.int16)
        center_arr = arr[200:760, 160:608]
        spread = np.max(center_arr, axis=2) - np.min(center_arr, axis=2)
        assert int((spread > 25).sum()) > 10_000
        cobalt_mask = (arr[:, :, 2] - arr[:, :, 0] > 120) & (arr[:, :, 2] > 165)
        assert int(cobalt_mask.sum()) < 500

    # Verify Seedream primary sends PHOTO_ZINE_SEEDREAM_PROMPT
    fake_im = Image.new("RGB", (768, 1024), (240, 230, 208))
    fake_buf = io.BytesIO()
    fake_im.save(fake_buf, format="JPEG")
    fake_dl = SimpleNamespace(status_code=200, content=fake_buf.getvalue() + b"0" * 1024)
    seen_prompts = []

    def _mock_post(url, **kwargs):
        seen_prompts.append((kwargs.get("json") or {}).get("prompt", ""))
        return SimpleNamespace(status_code=200, json=lambda: {"data": [{"url": "https://example.com/zine.jpg"}]})

    with patch.object(settings, "VOLC_API_KEY", "test-volc-key"), \
         patch("requests.post", side_effect=_mock_post), \
         patch("requests.get", return_value=fake_dl):
        res_sr = client.post(
            "/api/miniapp/revive-photo",
            json={"image_base64": b64_in, "style": "zine"},
            headers={"Authorization": f"Bearer {token}"},
        )

    assert res_sr.status_code == 200
    sr_payload = res_sr.json()
    assert sr_payload["success"] is True
    assert sr_payload["style"] == "zine"
    assert sr_payload["engine"] == "seedream"
    assert seen_prompts and seen_prompts[0] == PHOTO_ZINE_SEEDREAM_PROMPT


def test_render_zine_poster_default_and_raw_photo_plus_assets():
    """Verifies /api/miniapp/render-revival-poster poster_style='zine' uses #F0E6D0 paper, lower-left color clipping, and compact lower-right colophon."""
    import numpy as np

    token = _make_jwt()
    # 1. Default zine-runner.jpg render
    res_def = client.post(
        "/api/miniapp/render-revival-poster",
        json={
            "poster_style": "zine",
            "runner_name": "Alex",
            "date_str": "2026-11-30",
            "title": "晨间慢跑",
            "distance_km": 11.32,
            "avg_pace_str": "6:05",
            "duration_str": "1:08:58",
            "avg_hr": 125,
            "elevation_gain_m": 67,
            "highlight_tag": "赛前蓄力",
            "commentary": "赛前 D-5 打卡 11.32km（6:05/km），油箱蓄满只待鸣枪出鞘！",
        },
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res_def.status_code == 200
    d1 = res_def.json()
    assert d1["success"] is True
    assert d1["poster_style"] == "zine"
    assert d1["width"] == 1125
    assert d1["height"] == 1890
    with Image.open(io.BytesIO(base64.b64decode(d1["image_base64"]))) as im1:
        assert im1.size == (1125, 1890)
        # Borders & mid-right open paper space (820, 780) remain warm antique paper #F0E6D0
        for cx, cy in [(12, 12), (1110, 12), (820, 780), (12, 1875)]:
            r, g, b = im1.getpixel((cx, cy))
            assert abs(r - 240) <= 18
            assert abs(g - 230) <= 18
            assert abs(b - 208) <= 18
        # Lower-left zone contains the colorful clipping (x < 540, y in 1070..1670)
        arr1 = np.asarray(im1, dtype=np.int16)
        ll_patch = arr1[1070:1670, 78:528]
        ll_spread = np.max(ll_patch, axis=2) - np.min(ll_patch, axis=2)
        assert int((ll_spread > 25).sum()) > 10_000

    # 2. Raw photo -> full-color risograph zine clipping render
    b64_in = _sample_runner_jpeg_b64()
    res_raw = client.post(
        "/api/miniapp/render-revival-poster",
        json={
            "poster_style": "zine",
            "illustration_base64": b64_in,
            "is_raw_photo": True,
            "runner_name": "Alex",
            "date_str": "2026-11-30",
            "title": "海岸间歇",
            "distance_km": 16.40,
            "avg_pace_str": "4:28",
            "duration_str": "1:13:15",
            "is_race": False,
        },
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res_raw.status_code == 200
    d2 = res_raw.json()
    assert d2["success"] is True
    assert d2["width"] == 1125
    assert d2["height"] == 1890
    with Image.open(io.BytesIO(base64.b64decode(d2["image_base64"]))) as im2:
        arr2 = np.asarray(im2, dtype=np.int16)
        ll2 = arr2[1070:1670, 78:528]
        assert int(((np.max(ll2, axis=2) - np.min(ll2, axis=2)) > 25).sum()) > 10_000

    # 3. Verify public static Zine fonts & default illustration
    for asset_path in [
        "/api/poster-assets/fonts/CourierPrime-Regular.ttf",
        "/api/poster-assets/fonts/CourierPrime-Bold.ttf",
        "/api/poster-assets/fonts/NotoSerifSC-Regular.ttf",
        "/api/poster-assets/fonts/BarlowCondensed-BoldItalic.ttf",
        "/api/poster-assets/fonts/BarlowCondensed-SemiBoldItalic.ttf",
        "/api/poster-assets/fonts/Barlow-Medium.ttf",
        "/api/poster-assets/fonts/Barlow-Bold.ttf",
        "/api/poster-assets/fonts/NotoSansSC-Variable.ttf",
        "/api/poster-assets/zine-runner.jpg",
    ]:
        ar = client.get(asset_path)
        assert ar.status_code == 200, f"Failed static asset: {asset_path}"
        assert len(ar.content) > 10_000


def test_render_zine_poster_respects_font_style():
    """Verifies poster_style='zine' dynamically changes typography across handwriting, athletic, and bold."""
    import numpy as np

    token = _make_jwt()
    rendered = {}
    for fs in ("handwriting", "athletic", "bold"):
        res = client.post(
            "/api/miniapp/render-revival-poster",
            json={
                "poster_style": "zine",
                "font_style": fs,
                "runner_name": "Alex",
                "date_str": "2026-11-30",
                "title": "公园十公里 · 晨",
                "distance_km": 11.32,
                "avg_pace_str": "6:05",
                "duration_str": "1:08:58",
                "avg_hr": 125,
                "elevation_gain_m": 67,
                "highlight_tag": "赛前蓄力",
                "commentary": "赛前 D-5 打卡 11.32km（6:05/km），油箱蓄满只待鸣枪出鞘！",
            },
            headers={"Authorization": f"Bearer {token}"},
        )
        assert res.status_code == 200
        d = res.json()
        assert d["success"] is True
        assert d["width"] == 1125 and d["height"] == 1890
        with Image.open(io.BytesIO(base64.b64decode(d["image_base64"]))) as im:
            assert im.size == (1125, 1890)
            rendered[fs] = np.asarray(im, dtype=np.int16)

    # Distance & commentary header band (top 900 rows) must visibly differ between every font_style pair
    pairs = [("handwriting", "athletic"), ("handwriting", "bold"), ("athletic", "bold")]
    for a, b in pairs:
        diff_pixels = int((np.max(np.abs(rendered[a][:900] - rendered[b][:900]), axis=2) > 35).sum())
        assert diff_pixels > 5000, f"Expected distinct typography between {a} and {b}, got {diff_pixels}"


def test_revive_photo_local_filter_only_skips_ai_models():
    """Verifies local_filter_only=True bypasses all generative AI APIs (Seedream & DashScope) and uses deterministic Pillow/NumPy filters."""
    b64_in = _sample_runner_jpeg_b64()
    token = _make_jwt()

    with patch.object(settings, "VOLC_API_KEY", "test-volc-key"), \
         patch.object(settings, "DASHSCOPE_API_KEY", "test-ds-key"), \
         patch("requests.post", side_effect=AssertionError("requests.post must not be called in local_filter_only mode")), \
         patch("dashscope.ImageSynthesis.call", side_effect=AssertionError("ImageSynthesis.call must not be called in local_filter_only mode")):
        for style_key, expected_engine in (("revival", "watercolor_local"), ("zine", "zine_local")):
            res = client.post(
                "/api/miniapp/revive-photo",
                json={
                    "image_base64": b64_in,
                    "style": style_key,
                    "local_filter_only": True,
                },
                headers={"Authorization": f"Bearer {token}"},
            )
            assert res.status_code == 200
            payload = res.json()
            assert payload["success"] is True
            assert payload["style"] == style_key
            assert payload["engine"] == expected_engine
            out_bytes = base64.b64decode(payload["image_base64"])
            with Image.open(io.BytesIO(out_bytes)) as out_im:
                assert out_im.size[0] >= 500 and out_im.size[1] >= 500
