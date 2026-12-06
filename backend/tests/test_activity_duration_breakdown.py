import struct
import time
from datetime import datetime, timedelta, timezone

import jwt
from fastapi.testclient import TestClient

from config import settings
from main import app
from routers.sync import _parse_fit_bytes, _parse_gpx_or_tcx_bytes
from utils.local_store import LocalStore, get_beijing_today

client = TestClient(app)


def _auth_headers(uid: str) -> dict:
    tok = jwt.encode(
        {
            "sub": uid,
            "uid": uid,
            "aud": "authenticated",
            "exp": int(time.time()) + 3600,
        },
        settings.SUPABASE_JWT_SECRET,
        algorithm="HS256",
    )
    return {"Authorization": f"Bearer {tok}", "x-user-id": uid}


def _build_minimal_fit_bytes(*, elapsed_ms: int, timer_ms: int, dist_cm: int) -> bytes:
    """Builds a minimal valid binary FIT file with a single session (global_num=18) record."""
    # Definition message for local_num=0, global_num=18 (little-endian), 4 fields:
    # field 253 (timestamp uint32, 4B), field 7 (total_elapsed_time uint32, 4B),
    # field 8 (total_timer_time uint32, 4B), field 9 (total_distance uint32, 4B)
    fit_ts = int(time.time()) - 631065600
    def_msg = struct.pack(
        "<BBBH B BBB BBB BBB BBB",
        0x40,  # definition message, local_num=0
        0,     # reserved
        0,     # arch = little endian
        18,    # global_mesg_num = 18 (session)
        4,     # num_fields
        253, 4, 6,  # timestamp, 4 bytes, uint32
        7, 4, 6,    # total_elapsed_time, 4 bytes, uint32
        8, 4, 6,    # total_timer_time, 4 bytes, uint32
        9, 4, 6,    # total_distance, 4 bytes, uint32
    )
    data_msg = struct.pack("<BIIII", 0x00, fit_ts, elapsed_ms, timer_ms, dist_cm)
    payload = def_msg + data_msg
    header = struct.pack("<BBHI4sH", 14, 0x10, 2100, len(payload), b".FIT", 0)
    return header + payload + b"\x00\x00"


def test_compute_activity_duration_breakdown_variants():
    # 1. Long trail race with 3h27m rest at checkpoints
    bd = LocalStore.compute_activity_duration_breakdown(
        {"moving_time_seconds": 57398, "elapsed_time_seconds": 69818}
    )
    assert bd["moving_time_seconds"] == 57398
    assert bd["elapsed_time_seconds"] == 69818
    assert bd["rest_time_seconds"] == 12420
    assert bd["moving_time_str"] == "15:56:38"
    assert bd["elapsed_time_str"] == "19:23:38"
    assert bd["rest_time_str"] == "3:27:00"
    assert bd["has_rest_time"] is True

    # 2. Normal road run (< 60s rest)
    bd_normal = LocalStore.compute_activity_duration_breakdown(
        {"moving_time_seconds": 2700, "elapsed_time_seconds": 2725}
    )
    assert bd_normal["rest_time_seconds"] == 25
    assert bd_normal["has_rest_time"] is False

    # 3. Missing elapsed_time_seconds defaults cleanly to moving_time_seconds
    bd_missing = LocalStore.compute_activity_duration_breakdown(
        {"moving_time_seconds": 3600}
    )
    assert bd_missing["elapsed_time_seconds"] == 3600
    assert bd_missing["rest_time_seconds"] == 0
    assert bd_missing["has_rest_time"] is False

    # 4. Guard against inverted elapsed < moving
    bd_inverted = LocalStore.compute_activity_duration_breakdown(
        {"moving_time_seconds": 4000, "elapsed_time_seconds": 3500}
    )
    assert bd_inverted["elapsed_time_seconds"] == 4000
    assert bd_inverted["rest_time_seconds"] == 0


def test_parse_fit_and_gpx_preserve_moving_vs_elapsed_time():
    # 1. Binary FIT file with distinct total_elapsed_time (5h20m) and total_timer_time (4h20m)
    fit_raw = _build_minimal_fit_bytes(
        elapsed_ms=19200 * 1000,
        timer_ms=15600 * 1000,
        dist_cm=50000 * 100,
    )
    parsed_fit = _parse_fit_bytes(fit_raw)
    assert parsed_fit["moving_time_seconds"] == 15600
    assert parsed_fit["elapsed_time_seconds"] == 19200
    assert parsed_fit["duration_seconds"] == 15600

    # 2. Synthetic GPX track with 20 minutes standing still at an aid station
    t0 = datetime(2026, 12, 1, 7, 0, 0, tzinfo=timezone.utc)
    pts = []
    # First 5 minutes running (~1000m)
    for step in range(0, 31):
        lat = 31.2000 + step * 0.0003
        ts = (t0 + timedelta(seconds=step * 10)).isoformat().replace("+00:00", "Z")
        pts.append(f'<trkpt lat="{lat:.6f}" lon="121.400000"><time>{ts}</time></trkpt>')
    # Aid station stop: 20 minutes (1200s) stationary
    stop_lat = 31.2000 + 30 * 0.0003
    for step in range(1, 21):
        ts = (t0 + timedelta(seconds=300 + step * 60)).isoformat().replace("+00:00", "Z")
        pts.append(f'<trkpt lat="{stop_lat:.6f}" lon="121.400000"><time>{ts}</time></trkpt>')
    # Next 5 minutes running again
    for step in range(1, 31):
        lat = stop_lat + step * 0.0003
        ts = (t0 + timedelta(seconds=1500 + step * 10)).isoformat().replace("+00:00", "Z")
        pts.append(f'<trkpt lat="{lat:.6f}" lon="121.400000"><time>{ts}</time></trkpt>')

    gpx_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<gpx version="1.1"><trk><trkseg>' + "".join(pts) + "</trkseg></trk></gpx>"
    ).encode("utf-8")
    parsed_gpx = _parse_gpx_or_tcx_bytes(gpx_xml)
    assert parsed_gpx["elapsed_time_seconds"] == 1800
    assert 580 <= parsed_gpx["moving_time_seconds"] <= 620
    assert (parsed_gpx["elapsed_time_seconds"] - parsed_gpx["moving_time_seconds"]) >= 1180


def test_activity_endpoints_expose_duration_breakdown():
    ts = int(time.time() * 1000)
    uid = f"u_dur_trail_{ts}"
    today_iso = get_beijing_today().isoformat()
    act_id = f"coros_dur_{ts}"

    LocalStore.upsert_profile(
        uid,
        {
            "id": uid,
            "display_name": "百公里越野测试跑者",
            "gender": "male",
            "max_heart_rate": 185,
            "resting_heart_rate": 50,
        },
    )
    LocalStore.upsert_activity(
        {
            "id": act_id,
            "user_id": uid,
            "name": "莫干山 50K 越野赛",
            "sport_type": "Run",
            "start_time": f"{today_iso}T06:00:00",
            "distance_meters": 50000.0,
            "moving_time_seconds": 21600,   # 6:00:00 running
            "elapsed_time_seconds": 25200,  # 7:00:00 total elapsed (1h checkpoint rest)
            "avg_pace_str": "7:12 /km",
            "average_heartrate": 152,
            "elevation_gain_meters": 2400.0,
        },
        notify=False,
        reconcile_plan=False,
    )

    headers = _auth_headers(uid)

    def _check_fields(item: dict):
        assert item["moving_time_seconds"] == 21600
        assert item["elapsed_time_seconds"] == 25200
        assert item["rest_time_seconds"] == 3600
        assert item["moving_time_str"] == "6:00:00"
        assert item["elapsed_time_str"] == "7:00:00"
        assert item["rest_time_str"] == "1:00:00"
        assert item["has_rest_time"] is True

    # 1. Dashboard endpoint
    r_dash = client.get(f"/api/miniapp/dashboard/{uid}", headers=headers)
    assert r_dash.status_code == 200
    dash_acts = r_dash.json().get("current_month_activities") or r_dash.json().get("recent_activities") or []
    _check_fields(next(a for a in dash_acts if a["id"] == act_id))

    # 2. Activities list endpoint
    r_list = client.get(f"/api/miniapp/activities/{uid}", headers=headers)
    assert r_list.status_code == 200
    _check_fields(next(a for a in r_list.json()["activities"] if a["id"] == act_id))

    # 3. Month activities endpoint
    today = get_beijing_today()
    r_month = client.get(
        f"/api/miniapp/activities/month/{uid}?year={today.year}&month={today.month}",
        headers=headers,
    )
    assert r_month.status_code == 200
    _check_fields(next(a for a in r_month.json()["activities"] if a["id"] == act_id))

    # 4. Track detail endpoint
    r_track = client.get(f"/api/miniapp/activities/{act_id}/track", headers=headers)
    assert r_track.status_code == 200
    _check_fields(r_track.json()["activity"])

    # 5. Personal share-card endpoint
    r_card = client.get(f"/api/miniapp/personal-share-card/{uid}?activity_id={act_id}", headers=headers)
    assert r_card.status_code == 200
    _check_fields(r_card.json()["actual_data"])


def test_render_revival_and_zine_poster_with_rest_duration():
    import base64

    uid = f"u_dur_poster_{int(time.time() * 1000)}"
    headers = _auth_headers(uid)
    for style in ("revival", "zine"):
        resp = client.post(
            "/api/miniapp/render-revival-poster",
            headers=headers,
            json={
                "poster_style": style,
                "font_style": "bold",
                "runner_name": "越野测试跑者",
                "date_str": "2026-12-06",
                "title": "港百 96K 越野赛",
                "distance_km": 95.7,
                "avg_pace_str": "9:59",
                "duration_str": "15:56:38",
                "moving_time_str": "15:56:38",
                "elapsed_time_str": "19:23:38",
                "rest_time_str": "3:27:00",
                "rest_time_seconds": 12420,
                "avg_hr": 148,
                "elevation_gain_m": 4650,
                "is_race": True,
                "show_daily_plan": True,
                "plan_text": "目标 20:00:00 完赛",
                "commentary": "打卡点补给从容，总奔跑节奏稳健。",
            },
        )
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert data["success"] is True
        raw = base64.b64decode(data["image_base64"])
        assert raw.startswith(b"\xff\xd8\xff")  # valid JPEG bytes
