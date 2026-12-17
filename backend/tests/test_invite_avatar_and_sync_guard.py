import base64
import hashlib
import os
import struct
import time
import zlib
from fastapi.testclient import TestClient

from main import app
from routers import sync as sync_router
from routers import team as team_router
from utils.local_store import LocalStore

client = TestClient(app)


def _make_png_bytes(width: int = 32, height: int = 32) -> bytes:
    def _chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack("!IIBBBBB", width, height, 8, 2, 0, 0, 0)
    raw = bytearray()
    for y in range(height):
        raw.append(0)
        for x in range(width):
            raw.extend(((x * 37 + y * 17) & 255, (x * 13 + y * 53) & 255, (x * 71 + y * 29) & 255))
    idat = zlib.compress(bytes(raw), level=1)
    data = b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", idat) + _chunk(b"IEND", b"")
    assert len(data) > 200
    return data


def _make_fake_garmin_adapter(remote_avatar_url: str):
    class _FakeGarminAdapter:
        def __init__(self, email, password, domain="garmin.cn"):
            self.domain = domain
            self._login_failed = False
            self.auth_blocked = False
            self.last_error = None

        def fetch_user_profile_info(self):
            return {"avatar_url": remote_avatar_url, "display_name": "GarminName"}

        def fetch_activities_by_date(self, start_date=None):
            return []

        def fetch_recent_activities(self, limit=100):
            return []

        def fetch_daily_health_metrics(self, d):
            return None

    return _FakeGarminAdapter


def test_garmin_sync_preserves_existing_avatar_and_fills_when_empty(monkeypatch):
    ts = int(time.time() * 1000)
    remote_url = f"https://s3.amazonaws.com/garmin-connect-prod/profile_images/test_{ts}-prof.png"
    existing_url = f"https://rgm.vanpower.net/api/avatars/custom_{ts}.jpg"

    monkeypatch.setattr(sync_router, "decrypt_string", lambda _v: "dummy_pwd")
    monkeypatch.setattr(sync_router, "GarminAdapter", _make_fake_garmin_adapter(remote_url))

    # 1. Existing uploaded avatar MUST NOT be overwritten by Garmin sync
    uid_keep = f"u_garmin_keep_{ts}"
    LocalStore.upsert_profile(uid_keep, {
        "display_name": "已上传头像跑友",
        "avatar_url": existing_url,
        "garmin_connected": 1,
        "garmin_email": f"keep_{ts}@test.com",
        "garmin_encrypted_password": "enc",
        "coros_connected": 0,
    })
    res_keep = sync_router.sync_single_user(uid_keep)
    assert res_keep.get("success") is True
    assert (LocalStore.get_profile(uid_keep) or {}).get("avatar_url") == existing_url

    # 2. Blank avatar IS populated from Garmin sync
    uid_fill = f"u_garmin_fill_{ts}"
    LocalStore.upsert_profile(uid_fill, {
        "display_name": "空头像跑友",
        "avatar_url": "   ",
        "garmin_connected": 1,
        "garmin_email": f"fill_{ts}@test.com",
        "garmin_encrypted_password": "enc",
        "coros_connected": 0,
    })
    res_fill = sync_router.sync_single_user(uid_fill)
    assert res_fill.get("success") is True
    assert (LocalStore.get_profile(uid_fill) or {}).get("avatar_url") == remote_url


def test_share_info_resolves_local_and_cached_external_inviter_avatar(monkeypatch):
    ts = int(time.time() * 1000)
    png_bytes = _make_png_bytes()
    expected_b64 = base64.b64encode(png_bytes).decode("ascii")

    avatar_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "avatars")
    os.makedirs(avatar_dir, exist_ok=True)
    local_fname = f"test_inviter_local_{ts}.png"
    local_svg_fname = f"test_inviter_local_{ts}.svg"
    local_path = os.path.join(avatar_dir, local_fname)
    local_svg_path = os.path.join(avatar_dir, local_svg_fname)
    ext_url = f"https://s3.cn-north-1.amazonaws.com.cn/garmin-cn/profile_{ts}.png"
    bad_url = f"https://s3.cn-north-1.amazonaws.com.cn/garmin-cn/bad_{ts}.png"
    ext_cache_path = os.path.join(avatar_dir, f"poster_cache_{hashlib.md5(ext_url.encode('utf-8')).hexdigest()[:16]}.jpg")
    bad_cache_path = os.path.join(avatar_dir, f"poster_cache_{hashlib.md5(bad_url.encode('utf-8')).hexdigest()[:16]}.jpg")

    with open(local_path, "wb") as f:
        f.write(png_bytes)
    with open(local_svg_path, "wb") as f:
        f.write(b"<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64'>" + b" " * 220 + b"</svg>")

    fetch_calls = []

    def _fake_fetch(url, max_bytes=2 * 1024 * 1024, timeout=5.0):
        fetch_calls.append(url)
        if url == ext_url:
            return png_bytes
        if url == bad_url:
            return b"<html><body>403 Forbidden" + b"x" * 250 + b"</body></html>"
        return None

    monkeypatch.setattr(team_router, "is_safe_external_url", lambda _u: True)
    monkeypatch.setattr(team_router, "safe_fetch_external_bytes", _fake_fetch)
    team_router._POSTER_IMG_FAIL_CACHE.clear()

    try:
        owner_uid = f"u_share_av_{ts}"
        LocalStore.upsert_profile(owner_uid, {
            "display_name": "测试团长",
            "real_name": "测试团长",
            "avatar_url": f"https://rgm.vanpower.net/api/avatars/{local_fname}",
        })
        club = LocalStore.create_club(
            owner_id=owner_uid,
            name=f"头像海报测试团_{ts}",
            city="上海",
            join_mode="invite",
        )
        club_id = club["id"]

        # 1. Local raster avatar resolves without hitting network
        r_local = client.get(f"/api/team/{club_id}/share-info?user_id={owner_uid}")
        assert r_local.status_code == 200
        d_local = r_local.json()
        assert d_local["inviter_avatar"] == f"https://rgm.vanpower.net/api/avatars/{local_fname}"
        assert d_local["inviter_avatar_base64"] == expected_b64
        assert fetch_calls == []

        # 2. Local SVG is skipped when raster_only=True
        assert team_router._resolve_poster_image_b64(f"/api/avatars/{local_svg_fname}", raster_only=True) == ""

        # 3. External raster PNG is fetched once, cached to disk, and reused on second call
        LocalStore.upsert_profile(owner_uid, {"avatar_url": ext_url})
        r_ext1 = client.get(f"/api/team/{club_id}/share-info?user_id={owner_uid}")
        r_ext2 = client.get(f"/api/team/{club_id}/share-info?user_id={owner_uid}")
        assert r_ext1.status_code == 200 and r_ext2.status_code == 200
        assert r_ext1.json()["inviter_avatar_base64"] == expected_b64
        assert r_ext2.json()["inviter_avatar_base64"] == expected_b64
        assert os.path.isfile(ext_cache_path)
        assert fetch_calls.count(ext_url) == 1

        # 4. Non-image HTML response is rejected, never cached to disk, and negative-cached in memory
        LocalStore.upsert_profile(owner_uid, {"avatar_url": bad_url})
        r_bad1 = client.get(f"/api/team/{club_id}/share-info?user_id={owner_uid}")
        r_bad2 = client.get(f"/api/team/{club_id}/share-info?user_id={owner_uid}")
        assert r_bad1.status_code == 200 and r_bad2.status_code == 200
        assert r_bad1.json()["inviter_avatar_base64"] == ""
        assert r_bad2.json()["inviter_avatar_base64"] == ""
        assert not os.path.exists(bad_cache_path)
        assert fetch_calls.count(bad_url) == 1
    finally:
        for p in (local_path, local_svg_path, ext_cache_path, bad_cache_path):
            if os.path.exists(p):
                os.remove(p)
        team_router._POSTER_IMG_FAIL_CACHE.clear()
