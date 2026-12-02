import json
import os
import time
from unittest.mock import patch

import jwt
from fastapi.testclient import TestClient

from config import settings
from main import app
from utils.local_store import LocalStore, get_beijing_today
from utils.workout_segmentation import analyze_activity_segments, has_large_plan_discrepancy

client = TestClient(app)


def _make_jwt(uid: str) -> str:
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


def test_personal_share_card_with_active_scheduled_plan_and_json_journal():
    """
    Regression test for production 500 TypeError in GET /api/miniapp/personal-share-card/{uid}
    when the runner has an active scheduled training plan on the activity date.
    """
    ts = int(time.time() * 1000)
    uid = f"u_share_plan_{ts}"
    today_iso = get_beijing_today().isoformat()

    LocalStore.upsert_profile(
        uid,
        {
            "id": uid,
            "display_name": "分享卡计划跑者",
            "gender": "male",
            "max_heart_rate": 188,
            "resting_heart_rate": 52,
        },
    )

    LocalStore.save_training_plan(
        {
            "id": f"tp_share_{ts}",
            "user_id": uid,
            "title": "复旦戈专项周期课表",
            "goal_type": "marathon",
            "start_date": today_iso,
            "weeks_count": 1,
            "status": "active",
            "schedule_data": {
                "weeks": [
                    {
                        "week_index": 1,
                        "week_title": "专项有氧周",
                        "weekly_mileage_km": 60.0,
                        "days": [
                            {
                                "day_of_week": "周三",
                                "date": today_iso,
                                "workout_type": "easy_run",
                                "title": "有氧稳态跑 14km",
                                "distance_km": 14.0,
                                "target_pace": "5:05 - 5:25 /km",
                                "target_hr_zone": "140-152 bpm",
                                "description": "全程保持平稳呼吸与高步频。",
                                "completed": False,
                            }
                        ],
                    }
                ]
            },
        }
    )

    # 1. Matching workout (14.3km @ 5:12/km) + JSON ai_journal
    act_match_id = f"coros_match_{ts}"
    LocalStore.upsert_activity(
        {
            "id": act_match_id,
            "user_id": uid,
            "name": "晚间有氧稳态跑",
            "sport_type": "Run",
            "start_time": f"{today_iso}T18:08:00",
            "distance_meters": 14300.0,
            "moving_time_seconds": 4462,
            "avg_pace_str": "5:12",
            "average_heartrate": 146,
            "elevation_gain_meters": 28.0,
            "ai_journal": json.dumps(
                {"summary": "AI教练点评：本次 14.3km 有氧稳态跑配速与心率高度契合周期目标。"},
                ensure_ascii=False,
            ),
        },
        notify=False,
        reconcile_plan=False,
    )

    with patch("utils.wechat.wechat_client.get_wxacode_by_path", return_value=b""), patch(
        "utils.wechat.wechat_client.get_wxacode_unlimit", return_value=b""
    ):
        resp = client.get(
            f"/api/miniapp/personal-share-card/{uid}?env_version=release&activity_id={act_match_id}",
            headers={"Authorization": f"Bearer {_make_jwt(uid)}"},
        )

    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["success"] is True
    assert data["qr_path"] == "pages/index/index"
    assert data["user"]["club_id"] == ""
    assert data["user"]["club_name"] == ""
    assert data["user"]["club_invite_code"] == ""
    assert data["day_plan"]["has_scheduled_plan"] is True
    assert data["actual_data"]["distance_km"] == 14.3
    opts = {o["key"]: o for o in data["commentary_options"]}
    assert opts["exec"]["label"] == "📊 计划执行复盘"
    assert "有氧稳态跑 14km" in opts["exec"]["text"]
    # Removed options (phys, journal) must not be present, and canova_commentary is clean & AI-term-free
    assert "phys" not in opts
    assert "journal" not in opts
    assert not data["canova_commentary"].startswith("{")
    assert "AI教练" not in data["canova_commentary"]

    # 2. Large discrepancy workout on same planned day (5.0km short shakeout vs 14.0km plan)
    act_disc_id = f"coros_disc_{ts}"
    LocalStore.upsert_activity(
        {
            "id": act_disc_id,
            "user_id": uid,
            "name": "晨间排酸慢跑",
            "sport_type": "Run",
            "start_time": f"{today_iso}T07:00:00",
            "distance_meters": 5000.0,
            "moving_time_seconds": 1800,
            "avg_pace_str": "6:00",
            "average_heartrate": 135,
        },
        notify=False,
        reconcile_plan=False,
    )

    with patch("utils.wechat.wechat_client.get_wxacode_by_path", return_value=b""), patch(
        "utils.wechat.wechat_client.get_wxacode_unlimit", return_value=b""
    ):
        resp2 = client.get(
            f"/api/miniapp/personal-share-card/{uid}?env_version=release&activity_id={act_disc_id}",
            headers={"Authorization": f"Bearer {_make_jwt(uid)}"},
        )

    assert resp2.status_code == 200, resp2.text
    data2 = resp2.json()
    assert data2["success"] is True
    opts2 = {o["key"]: o for o in data2["commentary_options"]}
    assert opts2["exec"]["label"] == "📊 训练效果复盘"

    # Also verify direct 2-arg call to has_large_plan_discrepancy never raises TypeError
    assert (
        has_large_plan_discrepancy(
            planned_day={"workout_type": "easy_run", "distance_km": 14.0, "target_pace": "5:10-5:30"},
            activity={"distance_meters": 5000.0, "avg_pace_str": "6:00"},
        )
        is True
    )


def test_personal_share_card_respects_gps_and_biometrics_privacy():
    """
    When a runner enables hide_gps_route & hide_biometrics:
    - Owner loading their own share card gets 200 OK with full GPS polyline + heart rate.
    - Anyone else (including same-club teammate) loading that runner's share card gets 403 Forbidden.
    """
    ts = int(time.time() * 1000)
    owner_uid = f"u_share_priv_owner_{ts}"
    mate_uid = f"u_share_priv_mate_{ts}"
    today_iso = get_beijing_today().isoformat()

    LocalStore.upsert_profile(
        owner_uid,
        {
            "id": owner_uid,
            "display_name": "隐私保护跑者",
            "hide_gps_route": True,
            "hide_biometrics": True,
        },
    )
    LocalStore.upsert_profile(
        mate_uid,
        {
            "id": mate_uid,
            "display_name": "同团跑友",
        },
    )
    club = LocalStore.create_club(owner_uid, f"测试跑团_{ts}", "隐私测试")
    club_id = club["id"]
    LocalStore.join_club_by_code(mate_uid, club["invite_code"])

    act_id = f"coros_priv_{ts}"
    LocalStore.upsert_activity(
        {
            "id": act_id,
            "user_id": owner_uid,
            "name": "保密轨迹跑",
            "sport_type": "Run",
            "start_time": f"{today_iso}T19:00:00",
            "distance_meters": 10000.0,
            "moving_time_seconds": 3000,
            "avg_pace_str": "5:00",
            "average_heartrate": 152,
            "max_heartrate": 168,
        },
        notify=False,
        reconcile_plan=False,
    )
    LocalStore.save_activity_streams(
        act_id,
        user_id=owner_uid,
        gps_track_data={
            "activity_id": act_id,
            "points": [
                {"lat": 31.2981, "lng": 121.5012},
                {"lat": 31.2995, "lng": 121.5030},
                {"lat": 31.3010, "lng": 121.5051},
            ],
            "elevation_profile": [
                {"dist_km": 0.0, "elevation_m": 8.0},
                {"dist_km": 5.0, "elevation_m": 14.0},
                {"dist_km": 10.0, "elevation_m": 9.0},
            ],
        },
    )

    with patch("utils.wechat.wechat_client.get_wxacode_by_path", return_value=b""), patch(
        "utils.wechat.wechat_client.get_wxacode_unlimit", return_value=b""
    ):
        # Owner sees own GPS track + HR
        r_self = client.get(
            f"/api/miniapp/personal-share-card/{owner_uid}?activity_id={act_id}&club_id={club_id}",
            headers={"Authorization": f"Bearer {_make_jwt(owner_uid)}"},
        )
        assert r_self.status_code == 200
        d_self = r_self.json()
        assert d_self["qr_path"] == "pages/index/index"
        assert d_self["user"]["club_id"] == ""
        assert d_self["user"]["club_name"] == ""
        assert d_self["user"]["club_invite_code"] == ""
        assert d_self["track_overlay"]["has_gps_track"] is True
        assert d_self["actual_data"]["average_heartrate"] == 152

        # Regular teammate cannot share another user's check-in card -> 403
        r_mate = client.get(
            f"/api/miniapp/personal-share-card/{owner_uid}?activity_id={act_id}&club_id={club_id}",
            headers={"Authorization": f"Bearer {_make_jwt(mate_uid)}"},
        )
        assert r_mate.status_code == 403


def test_personal_share_card_omits_club_info_and_points_qr_to_home():
    """
    Personal share cards must NOT attach club info or club-invite routing;
    their WeChat QR code (wxacode) must point purely to the homepage (pages/index/index).
    """
    ts = int(time.time() * 1000)
    uid = f"u_share_pure_home_{ts}"
    today_iso = get_beijing_today().isoformat()

    LocalStore.upsert_profile(
        uid,
        {
            "id": uid,
            "display_name": "主页扫码跑者",
            "gender": "male",
        },
    )
    club = LocalStore.create_club(uid, f"复旦测试跑团_{ts}", "纯主页二维码测试")
    club_id = club["id"]

    act_id = f"coros_pure_{ts}"
    LocalStore.upsert_activity(
        {
            "id": act_id,
            "user_id": uid,
            "name": "晨跑 10km",
            "sport_type": "Run",
            "start_time": f"{today_iso}T07:30:00",
            "distance_meters": 10000.0,
            "moving_time_seconds": 3100,
            "avg_pace_str": "5:10",
            "average_heartrate": 144,
        },
        notify=False,
        reconcile_plan=False,
    )

    backend_dir = os.path.dirname(os.path.dirname(__file__))
    trial_qr_path = os.path.join(backend_dir, "data", "avatars", "wxacode_pure_home_trial.jpg")
    had_existing = os.path.exists(trial_qr_path)
    existing_bytes = b""
    if had_existing:
        with open(trial_qr_path, "rb") as f:
            existing_bytes = f.read()
        os.remove(trial_qr_path)

    fake_qr = b"\xff\xd8\xff\xe0" + b"Q" * 600
    try:
        with patch("utils.wechat.wechat_client.get_wxacode_by_path", return_value=fake_qr) as mock_by_path, patch(
            "utils.wechat.wechat_client.get_wxacode_unlimit", return_value=b""
        ):
            resp = client.get(
                f"/api/miniapp/personal-share-card/{uid}?env_version=trial&activity_id={act_id}&club_id={club_id}",
                headers={"Authorization": f"Bearer {_make_jwt(uid)}"},
            )
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert data["success"] is True
        assert data["qr_path"] == "pages/index/index"
        assert data["qrcode_base64"]
        assert data["user"]["club_id"] == ""
        assert data["user"]["club_name"] == ""
        assert data["user"]["club_invite_code"] == ""
        mock_by_path.assert_called_once()
        assert mock_by_path.call_args.kwargs.get("path") == "pages/index/index"
        assert mock_by_path.call_args.kwargs.get("env_version") == "trial"
    finally:
        if os.path.exists(trial_qr_path):
            os.remove(trial_qr_path)
        if had_existing and existing_bytes:
            with open(trial_qr_path, "wb") as f:
                f.write(existing_bytes)


def test_workout_segmentation_handles_partial_tail_lap_with_none_pace():
    """
    Regression test for COROS tail lap where pace_sec is None (e.g. 8m / 0s button-press tail).
    Must not raise TypeError: int() argument must be ... not 'NoneType'.
    """
    activity = {
        "id": "coros_tail_none_test",
        "name": "阈值巡航跑",
        "sport_type": "Run",
        "distance_meters": 10008.0,
        "moving_time_seconds": 2850,
        "avg_pace_str": "4:45",
        "average_heartrate": 158,
    }
    laps = [
        {"lap_index": i + 1, "distance_m": 1000.0, "duration_s": 285, "pace_sec": 285, "avg_hr": 156 + (i % 4)}
        for i in range(10)
    ] + [
        {"lap_index": 11, "distance_m": 8.0, "duration_s": 0, "pace_sec": None, "avg_hr": 160},
    ]

    result = analyze_activity_segments(
        activity=activity,
        track_data={"laps": laps, "points": []},
        planned_day=None,
        preset_race=None,
        max_hr=188.0,
    )
    assert isinstance(result, dict)
    assert result.get("phases")


def test_personal_share_card_punchy_commentary_and_privacy():
    ts = int(time.time() * 1000)
    uid = f"u_share_punchy_{ts}"
    today_iso = get_beijing_today().isoformat()

    LocalStore.upsert_profile(
        uid,
        {
            "id": uid,
            "display_name": "高九凯",
            "gender": "male",
            "max_heart_rate": 188,
            "resting_heart_rate": 52,
            "canova_critique_visibility": "self",
            "hide_biometrics": 0,
        },
    )

    act_id = f"coros_punchy_{ts}"
    LocalStore.upsert_activity(
        {
            "id": act_id,
            "user_id": uid,
            "name": "上海市 巡航有氧",
            "sport_type": "Run",
            "start_time": f"{today_iso}T07:30:00",
            "distance_meters": 17410.0,
            "moving_time_seconds": 4885,
            "avg_pace_str": "4:41",
            "average_heartrate": 155,
            "elevation_gain_meters": 45.0,
        },
        notify=False,
        reconcile_plan=False,
    )

    with patch("utils.wechat.wechat_client.get_wxacode_by_path", return_value=b""), patch(
        "utils.wechat.wechat_client.get_wxacode_unlimit", return_value=b""
    ):
        # 1. Owner sees concise punchy option at index 0 with highlight_tag
        resp = client.get(
            f"/api/miniapp/personal-share-card/{uid}?env_version=release&activity_id={act_id}",
            headers={"Authorization": f"Bearer {_make_jwt(uid)}"},
        )
        assert resp.status_code == 200, resp.text
        d = resp.json()
        assert d["is_critique_hidden"] is False
        assert d["highlight_tag"] == "⚡ 巡航导弹"
        assert d["verdict_badge"] == "⚡ 巡航导弹"
        assert d["punchy_commentary"]
        assert len(d["punchy_commentary"]) <= 70
        assert "AI" not in d["punchy_commentary"]
        assert d["commentary_options"][0]["key"] == "punchy"
        assert d["commentary_options"][0]["text"] == d["punchy_commentary"]

        # 2. Unauthenticated caller gets 401
        resp_pub = client.get(
            f"/api/miniapp/personal-share-card/{uid}?env_version=release&activity_id={act_id}",
        )
        assert resp_pub.status_code == 401

        # 3. Same-club peer is strictly forbidden (403), even with all_clubs visibility
        peer_uid = f"u_share_peer_{ts}"
        LocalStore.upsert_profile(peer_uid, {"id": peer_uid, "display_name": "同团跑友"})
        club = LocalStore.create_club(uid, f"金句测试团_{ts}", "测试")
        club_id = club["id"]
        LocalStore.join_club_by_code(peer_uid, club["invite_code"])
        LocalStore.upsert_profile(uid, {"canova_critique_visibility": "all_clubs", "hide_biometrics": 1})
        resp_bio = client.get(
            f"/api/miniapp/personal-share-card/{uid}?env_version=release&activity_id={act_id}&viewer_uid={peer_uid}&club_id={club_id}",
            headers={"Authorization": f"Bearer {_make_jwt(peer_uid)}"},
        )
        assert resp_bio.status_code == 403


def test_personal_share_card_forbids_all_non_owners_including_privileged_roles():
    """
    Strictly nobody — including Super Admin, Club Owner, Coach, Mentor, or Teammate —
    may generate or share another user's check-in share card, nor inject another user's activity_id.
    """
    import sqlite3
    import utils.local_store as ls_mod

    ts = int(time.time() * 1000)
    owner_uid = f"u_sc_owner_{ts}"
    captain_uid = f"u_sc_captain_{ts}"
    coach_uid = f"u_sc_coach_{ts}"
    mentor_uid = f"u_sc_mentor_{ts}"
    mate_uid = f"u_sc_mate_{ts}"
    super_admin_uid = "super_admin"
    today_iso = get_beijing_today().isoformat()

    for uid, name, extra in [
        (owner_uid, "打卡跑者", {"canova_critique_visibility": "all_clubs"}),
        (captain_uid, "跑团团长", {}),
        (coach_uid, "认证教练", {"is_coach": True}),
        (mentor_uid, "一对一师傅", {"is_coach": True}),
        (mate_uid, "同团跑友", {}),
    ]:
        LocalStore.upsert_profile(uid, {"id": uid, "display_name": name, **extra})
    if not LocalStore.get_profile(super_admin_uid):
        LocalStore.upsert_profile(super_admin_uid, {"id": super_admin_uid, "display_name": "超级管理员"})

    club = LocalStore.create_club(captain_uid, f"权限测试跑团_{ts}", "严格自享")
    club_id = club["id"]
    for u in (owner_uid, coach_uid, mentor_uid, mate_uid):
        LocalStore.join_club_by_code(u, club["invite_code"])
    with sqlite3.connect(ls_mod.DB_PATH) as conn:
        conn.execute(
            "UPDATE club_memberships SET role = 'coach', status = 'active' WHERE club_id = ? AND user_id = ?",
            (club_id, coach_uid),
        )
        conn.execute(
            """
            INSERT OR IGNORE INTO mentor_relationships (id, mentor_id, mentee_id, club_id, status)
            VALUES (?, ?, ?, ?, 'active')
            """,
            (f"mr_sc_{ts}", mentor_uid, owner_uid, club_id),
        )
        conn.commit()

    act_id = f"coros_strict_{ts}"
    LocalStore.upsert_activity(
        {
            "id": act_id,
            "user_id": owner_uid,
            "name": "严格自享晨跑",
            "sport_type": "Run",
            "start_time": f"{today_iso}T07:00:00",
            "distance_meters": 10730.0,
            "moving_time_seconds": 3500,
            "avg_pace_str": "5:26",
            "average_heartrate": 148,
        },
        notify=False,
        reconcile_plan=False,
    )

    with patch("utils.wechat.wechat_client.get_wxacode_by_path", return_value=b""), patch(
        "utils.wechat.wechat_client.get_wxacode_unlimit", return_value=b""
    ):
        # Owner gets 200 on share card and is_owner=True on activity track
        r_own_card = client.get(
            f"/api/miniapp/personal-share-card/{owner_uid}?activity_id={act_id}&club_id={club_id}",
            headers={"Authorization": f"Bearer {_make_jwt(owner_uid)}"},
        )
        assert r_own_card.status_code == 200
        r_own_track = client.get(
            f"/api/miniapp/activities/{act_id}/track?viewer_uid={owner_uid}&club_id={club_id}",
            headers={"Authorization": f"Bearer {_make_jwt(owner_uid)}"},
        )
        assert r_own_track.status_code == 200
        assert r_own_track.json()["is_owner"] is True
        assert r_own_track.json()["activity"]["is_owner"] is True

        # Privileged roles + teammate are ALL rejected with 403
        super_admin_jwt = jwt.encode(
            {
                "sub": super_admin_uid,
                "uid": super_admin_uid,
                "is_super_admin": True,
                "aud": "authenticated",
                "exp": int(time.time()) + 3600,
            },
            settings.SUPABASE_JWT_SECRET,
            algorithm="HS256",
        )
        non_owners = [
            (captain_uid, _make_jwt(captain_uid), False),
            (coach_uid, _make_jwt(coach_uid), False),
            (mentor_uid, _make_jwt(mentor_uid), False),
            (mate_uid, _make_jwt(mate_uid), False),
            (super_admin_uid, super_admin_jwt, True),
        ]
        for uid_val, tok, is_sa in non_owners:
            # (a) Direct personal-share-card request targeting owner_uid -> 403
            r_direct = client.get(
                f"/api/miniapp/personal-share-card/{owner_uid}?activity_id={act_id}&club_id={club_id}",
                headers={"Authorization": f"Bearer {tok}"},
            )
            assert r_direct.status_code == 403, f"Expected 403 for {uid_val}, got {r_direct.status_code}"

            # (b) Cross-user activity_id injection using caller's own uid -> 403
            r_inject = client.get(
                f"/api/miniapp/personal-share-card/{uid_val}?activity_id={act_id}&club_id={club_id}",
                headers={"Authorization": f"Bearer {tok}"},
            )
            assert r_inject.status_code == 403, f"Expected 403 on activity injection for {uid_val}"

            # (c) Even if super admin passes ?viewer_uid={owner_uid} -> 403
            if is_sa:
                r_spoof = client.get(
                    f"/api/miniapp/personal-share-card/{owner_uid}?activity_id={act_id}&viewer_uid={owner_uid}",
                    headers={"Authorization": f"Bearer {tok}"},
                )
                assert r_spoof.status_code == 403

            # (d) Track API reports is_owner=False
            r_trk = client.get(
                f"/api/miniapp/activities/{act_id}/track?viewer_uid={uid_val}&club_id={club_id}",
                headers={"Authorization": f"Bearer {tok}"},
            )
            assert r_trk.status_code == 200
            assert r_trk.json()["is_owner"] is False
            assert r_trk.json()["activity"]["is_owner"] is False


def test_personal_share_card_athlete_summary_and_workout_telemetry():
    """
    Verifies athlete_summary (PBs, monthly mileage, upcoming race countdown) and
    workout_telemetry (interval rep bars, pause bands, curve points, and >12 split bucketing).
    """
    ts = int(time.time() * 1000)
    uid = f"u_tel_sc_{ts}"
    today = get_beijing_today()
    today_iso = today.isoformat()
    from datetime import timedelta

    race_iso = (today + timedelta(days=8)).isoformat()
    prev_m_date = f"{today.year - 1}-12-15" if today.month == 1 else f"{today.year:04d}-{today.month - 1:02d}-15"

    LocalStore.upsert_profile(
        uid,
        {
            "id": uid,
            "display_name": "数据海报跑者",
            "gender": "male",
            "marathon_pb": 10800,
            "half_pb": 5100,
            "ten_k_pb": 2400,
            "max_heart_rate": 195,
            "resting_heart_rate": 48,
        },
    )
    LocalStore.upsert_race_plan(
        uid,
        {
            "id": f"race_up_{ts}",
            "user_id": uid,
            "name": "2026上海马拉松",
            "race_type": "全马",
            "race_date": race_iso,
            "target_time": "3：00",
            "priority": 1,
            "status": "upcoming",
        },
    )

    # Extra earlier run in same month + previous month run
    LocalStore.upsert_activity(
        {
            "id": f"coros_easy_{ts}",
            "user_id": uid,
            "name": "有氧热身",
            "sport_type": "Run",
            "start_time": f"{today_iso}T06:00:00",
            "distance_meters": 10000.0,
            "moving_time_seconds": 3000,
            "avg_pace_str": "5:00",
        },
        notify=False,
        reconcile_plan=False,
    )
    LocalStore.upsert_activity(
        {
            "id": f"coros_prev_{ts}",
            "user_id": uid,
            "name": "上月拉练",
            "sport_type": "Run",
            "start_time": f"{prev_m_date}T07:00:00",
            "distance_meters": 15000.0,
            "moving_time_seconds": 4500,
            "avg_pace_str": "5:00",
        },
        notify=False,
        reconcile_plan=False,
    )

    # 1. Interval workout with 3x2km grouped laps + pauses + telemetry_series
    act_iv_id = f"garmin_iv_{ts}"
    iv_laps = [
        {"lap_index": 1, "distance_m": 1000.0, "duration_s": 272.0, "elapsed_s": 272.0, "pause_s": 0.0, "pace_sec": 272, "avg_hr": 158},
        {"lap_index": 2, "distance_m": 1000.0, "duration_s": 268.0, "elapsed_s": 268.0, "pause_s": 0.0, "pace_sec": 268, "avg_hr": 164},
        {"lap_index": 3, "distance_m": 1000.0, "duration_s": 265.0, "elapsed_s": 375.0, "pause_s": 110.0, "pace_sec": 265, "avg_hr": 150},
        {"lap_index": 4, "distance_m": 1000.0, "duration_s": 263.0, "elapsed_s": 263.0, "pause_sec": 0.0, "pace_sec": 263, "avg_hr": 166},
        {"lap_index": 5, "distance_m": 1000.0, "duration_s": 264.0, "elapsed_s": 394.0, "pause_s": 130.0, "pace_sec": 264, "avg_hr": 149},
        {"lap_index": 6, "distance_m": 1000.0, "duration_s": 262.0, "elapsed_s": 262.0, "pause_sec": 0.0, "pace_sec": 262, "avg_hr": 167},
    ]
    iv_tel = [
        {"dist_km": round(i * 0.25, 2), "pace_sec": 266, "hr": 131 if abs(i * 0.25 - 2.0) <= 0.26 else (127 if abs(i * 0.25 - 4.0) <= 0.26 else 163)}
        for i in range(25)
    ]
    LocalStore.upsert_activity(
        {
            "id": act_iv_id,
            "user_id": uid,
            "name": "2km间歇*3",
            "sport_type": "Run",
            "start_time": f"{today_iso}T08:00:00",
            "distance_meters": 6000.0,
            "moving_time_seconds": 1594,
            "elapsed_time_seconds": 1834,
            "avg_pace_str": "4:26",
            "average_heartrate": 161,
            "laps_data": json.dumps(iv_laps),
        },
        notify=False,
        reconcile_plan=False,
    )
    LocalStore.save_activity_streams(
        act_iv_id,
        user_id=uid,
        gps_track_data={"points": [{"latitude": 31.2, "longitude": 121.4}, {"latitude": 31.21, "longitude": 121.41}], "laps": iv_laps, "telemetry_series": iv_tel},
        laps_data=iv_laps,
        splits_data=iv_laps,
    )

    # 2. Steady half marathon with 21 km_splits -> must bucket into <= 12 bars
    act_hm_id = f"coros_hm_{ts}"
    hm_splits = [
        {"lap_index": i + 1, "distance_m": 1000.0, "duration_s": 300.0 - (i % 4), "elapsed_s": 300.0 - (i % 4), "pause_s": 0.0, "pace_sec": 300 - (i % 4), "avg_hr": 152 + (i % 5)}
        for i in range(21)
    ]
    LocalStore.upsert_activity(
        {
            "id": act_hm_id,
            "user_id": uid,
            "name": "半马稳态拉练",
            "sport_type": "Run",
            "start_time": f"{today_iso}T09:30:00",
            "distance_meters": 21000.0,
            "moving_time_seconds": 6270,
            "avg_pace_str": "4:59",
            "average_heartrate": 154,
            "laps_data": json.dumps(hm_splits),
        },
        notify=False,
        reconcile_plan=False,
    )
    LocalStore.save_activity_streams(
        act_hm_id,
        user_id=uid,
        gps_track_data={"points": [{"latitude": 31.2, "longitude": 121.4}, {"latitude": 31.25, "longitude": 121.45}], "km_splits": hm_splits},
        laps_data=hm_splits,
        splits_data=hm_splits,
    )

    with patch("utils.wechat.wechat_client.get_wxacode_by_path", return_value=b""), patch(
        "utils.wechat.wechat_client.get_wxacode_unlimit", return_value=b""
    ):
        r1 = client.get(
            f"/api/miniapp/personal-share-card/{uid}?activity_id={act_iv_id}",
            headers={"Authorization": f"Bearer {_make_jwt(uid)}"},
        )
        assert r1.status_code == 200, r1.text
        d1 = r1.json()
        ath = d1["athlete_summary"]
        assert ath["marathon_pb"] == "3:00:00"
        assert ath["half_pb"] == "1:25:00"
        assert ath["ten_k_pb"] == "40:00"
        assert ath["month_km"] == 37.0
        assert ath["month_runs"] == 3
        assert ath["prev_month_km"] == 15.0
        assert ath["upcoming_race"]["name"] == "2026上海马拉松"
        assert ath["upcoming_race"]["target_time"] == "3:00"
        assert ath["upcoming_race"]["days_left"] == 8

        wt1 = d1["workout_telemetry"]
        assert wt1["is_interval"] is True
        assert wt1["rep_count"] == 3
        assert wt1["has_splits"] is True
        assert len(wt1["bars"]) == 3
        assert wt1["bars"][0]["pause_after_sec"] == 110
        assert wt1["has_curve"] is True
        assert len(wt1["curve_points"]) == 25
        assert len(wt1["pause_bands"]) == 2
        assert "间歇" in d1["interval_analysis"]
        assert "4分00秒" in d1["interval_analysis"] or "2次停表" in d1["interval_analysis"] or "停表" in d1["interval_analysis"]
        iv_opts = [o for o in d1["commentary_options"] if o["key"] == "interval"]
        assert len(iv_opts) == 1
        assert iv_opts[0]["label"] == "⚡ 间歇分析"

        r2 = client.get(
            f"/api/miniapp/personal-share-card/{uid}?activity_id={act_hm_id}",
            headers={"Authorization": f"Bearer {_make_jwt(uid)}"},
        )
        assert r2.status_code == 200, r2.text
        d2 = r2.json()
        wt2 = d2["workout_telemetry"]
        assert wt2["is_interval"] is False
        assert wt2["has_splits"] is True
        assert 2 <= len(wt2["bars"]) <= 12
        assert any(b["is_fastest"] for b in wt2["bars"])
        assert "最快分段" in d2["interval_analysis"]
        assert any(o["key"] == "interval" and o["label"] == "📊 分段分析" for o in d2["commentary_options"])
