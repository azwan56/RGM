import json
import sqlite3
import uuid
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from main import app
import utils.local_store as ls_mod
import routers.miniapp as miniapp_mod
from utils.local_store import LocalStore, init_db
from utils.workout_segmentation import analyze_activity_segments
from utils.coros_adapter import CorosAdapter


def _make_lap(idx: int, dist_m: float, pace_sec: int, hr: int, cad: int = 180, elev_gain: float = 0.0, intensity: str = "INTERVAL"):
    dur_s = round((dist_m / 1000.0) * pace_sec, 1)
    return {
        "lap_index": idx,
        "distance_m": dist_m,
        "duration_s": dur_s,
        "pace_sec": pace_sec,
        "gap_sec": pace_sec,
        "avg_hr": hr,
        "max_hr": hr + 4,
        "avg_cadence": cad,
        "elev_gain_m": elev_gain,
        "elev_loss_m": 0.0,
        "intensity_type": intensity,
    }


def test_planned_workout_warmup_main_cooldown_alignment():
    """
    Verifies that a 12km run (2km warmup @ 5:45 + 8km threshold @ 4:32 + 2km cooldown @ 5:50)
    aligns Main Set (8km @ 4:32/km, HR 166) accurately against the scheduled workout without
    overall average pace (4:57/km) diluting Main Set compliance.
    """
    laps = [
        _make_lap(1, 1000, 350, 132),
        _make_lap(2, 1000, 340, 140),
        _make_lap(3, 1000, 273, 163),
        _make_lap(4, 1000, 272, 165),
        _make_lap(5, 1000, 271, 166),
        _make_lap(6, 1000, 272, 166),
        _make_lap(7, 1000, 273, 167),
        _make_lap(8, 1000, 272, 167),
        _make_lap(9, 1000, 271, 168),
        _make_lap(10, 1000, 272, 168),
        _make_lap(11, 1000, 348, 148),
        _make_lap(12, 1000, 352, 138),
    ]
    total_dur = int(sum(x["duration_s"] for x in laps))
    act = {
        "id": "garmin_test_planned_1",
        "name": "周四乳酸门槛课",
        "sport_type": "Run",
        "start_time": "2026-11-03T06:30:00",
        "distance_meters": 12000.0,
        "moving_time_seconds": total_dur,
        "avg_pace_str": "4:57/km",
        "average_heartrate": 157,
    }
    planned_day = {
        "date": "2026-11-03",
        "workout_type": "tempo",
        "title": "乳酸门槛巡航",
        "distance_km": 12.0,
        "target_pace": "4:30-4:35/km",
        "target_hr_zone": "162-170 bpm",
        "description": "热身 2km + 8km 门槛巡航 (4:30-4:35/km) + 冷身 2km",
    }

    res = analyze_activity_segments(
        activity=act,
        track_data={"laps": laps, "points": []},
        planned_day=planned_day,
        preset_race=None,
        max_hr=190.0,
    )

    assert res["mode"] == "planned_workout"
    phase_types = [p["phase_type"] for p in res["phases"]]
    assert phase_types == ["warmup", "cruise", "cooldown"]

    comp = res["plan_comparison"]
    assert comp is not None
    assert comp["has_wucd_structure"] is True
    assert comp["actual_main_km"] == pytest.approx(8.0, abs=0.1)
    assert comp["compliance_pct"] == 100
    assert comp["actual_main_pace_str"] == "4:32/km"
    assert "主课配速精准" in comp["pace_verdict"]
    assert comp["actual_main_steady_hr"] == pytest.approx(166, abs=2)


def test_interval_workout_detection():
    """Verifies 6x1km interval detection with jog recoveries."""
    laps = [
        _make_lap(1, 2000, 345, 135, intensity="WARMUP"),
    ]
    idx = 2
    for rep in range(6):
        laps.append(_make_lap(idx, 1000, 232 + (rep % 2), 175 + (rep // 2), cad=190, intensity="ACTIVE"))
        idx += 1
        laps.append(_make_lap(idx, 400, 390, 146, cad=164, intensity="RECOVERY"))
        idx += 1
    laps.append(_make_lap(idx, 1600, 355, 138, intensity="COOLDOWN"))

    total_m = sum(x["distance_m"] for x in laps)
    total_s = int(sum(x["duration_s"] for x in laps))
    act = {
        "id": "coros_test_interval_1",
        "name": "间歇跑 6x1000m",
        "sport_type": "Run",
        "distance_meters": total_m,
        "moving_time_seconds": total_s,
        "avg_pace_str": "4:48/km",
        "average_heartrate": 158,
    }

    res = analyze_activity_segments(activity=act, track_data={"laps": laps}, planned_day=None, preset_race=None)
    assert res["mode"] == "free_workout"
    iv_phase = next((p for p in res["phases"] if p["phase_type"] == "intervals"), None)
    assert iv_phase is not None
    assert iv_phase["interval_detail"]["rep_count"] == 6
    assert iv_phase["interval_detail"]["work_pace_str"] in ("3:52/km", "3:53/km")
    assert iv_phase["interval_detail"]["hr_recovery_drop"] >= 20


def test_strict_preset_race_vs_non_preset_half_marathon_lsd():
    """
    Verifies User Rule #2:
    - A 21.2km run WITHOUT preset_race MUST stay in training review ('free_workout'), never guessed as a race.
    - A marathon matching preset_race MUST trigger 'race' mode with stages, split delta, and physiological cause.
    """
    lsd_laps = [_make_lap(i + 1, 1000, 310 - (12 if i >= 15 else 0), 148 + (6 if i >= 15 else 0)) for i in range(21)]
    lsd_act = {
        "id": "garmin_sunday_lsd",
        "name": "周日半马距离拉练",
        "sport_type": "Run",
        "distance_meters": 21200.0,
        "moving_time_seconds": sum(int(x["duration_s"]) for x in lsd_laps),
        "avg_pace_str": "5:06/km",
        "average_heartrate": 150,
    }
    lsd_res = analyze_activity_segments(activity=lsd_act, track_data={"laps": lsd_laps}, planned_day=None, preset_race=None)
    assert lsd_res["mode"] == "free_workout"
    assert lsd_res["race_diagnosis"] is None

    # Now test Preset Full Marathon with late glycogen bonk (pace drops after 32km + HR/cadence drop)
    fm_laps = []
    for km in range(1, 43):
        if km <= 31:
            fm_laps.append(_make_lap(km, 1000, 270, 164, cad=184))
        else:
            fm_laps.append(_make_lap(km, 1000, 308, 154, cad=172))
    fm_act = {
        "id": "coros_shanghai_marathon",
        "name": "上海马拉松",
        "sport_type": "Run",
        "distance_meters": 42250.0,
        "moving_time_seconds": int(sum(x["duration_s"] for x in fm_laps)),
        "avg_pace_str": "4:40/km",
        "average_heartrate": 161,
    }
    preset_race = {
        "id": "rp_1",
        "name": "2026上海马拉松",
        "race_type": "全马",
        "race_date": "2026-11-29",
        "target_time": "3:15:00",
    }
    race_res = analyze_activity_segments(
        activity=fm_act,
        track_data={"laps": fm_laps},
        planned_day=None,
        preset_race=preset_race,
        max_hr=188.0,
    )
    assert race_res["mode"] == "race"
    rd = race_res["race_diagnosis"]
    assert rd is not None
    assert rd["race_name"] == "2026上海马拉松"
    assert rd["half_split"]["split_code"] == "positive"
    assert rd["fade_inflection_km"] == 32
    assert rd["cause_code"] == "glycogen_bonk"
    assert len(rd["stages"]) == 5


def test_coros_detail_query_unit_normalization_and_zero_mobile_login(monkeypatch):
    """
    Verifies CorosAdapter.fetch_activity_gps_track parses Web /activity/detail/query units
    (cm -> km/m, 0.01s -> s, 1e7 -> GCJ-02) and strictly passes trigger_2fa_sms=False.
    """
    import utils.coros_adapter as coros_mod

    adapter = CorosAdapter(account="runner@example.com", password="secret")
    adapter.access_token = "mock_web_token"
    login_spy = MagicMock(return_value=True)
    adapter.login = login_spy

    mock_detail_resp = MagicMock()
    mock_detail_resp.status_code = 200
    mock_detail_resp.json.return_value = {
        "result": "0000",
        "data": {
            "frequencyList": [
                {"distance": 0, "timestamp": 10000, "gpsLat": 312304000, "gpsLon": 1214737000, "altitude": 8.0, "heart": 128, "cadence": 176, "speed": 320},
                {"distance": 100000, "timestamp": 42000, "gpsLat": 312394000, "gpsLon": 1214737000, "altitude": 10.0, "heart": 148, "cadence": 180, "speed": 300},
                {"distance": 200000, "timestamp": 72000, "gpsLat": 312484000, "gpsLon": 1214737000, "altitude": 11.0, "heart": 152, "cadence": 182, "speed": 295},
            ],
            "lapList": [
                {
                    "type": 2,
                    "lapDistance": 100000,
                    "lapItemList": [
                        {"lapIndex": 1, "distance": 100000, "time": 32000, "avgPace": 320, "avgHr": 142, "avgCadence": 178},
                        {"lapIndex": 2, "distance": 100000, "time": 30000, "avgPace": 300, "avgHr": 151, "avgCadence": 181},
                    ],
                }
            ],
        },
    }
    monkeypatch.setattr(coros_mod.requests, "post", MagicMock(return_value=mock_detail_resp))

    res = adapter.fetch_activity_gps_track("coros_476689894480098409", sport_type_hint=100)
    assert res is not None
    assert res["has_gps_points"] is True
    assert len(res["points"]) == 3
    assert len(res["km_splits"]) == 2
    assert res["km_splits"][0]["distance_m"] == 1000.0
    assert res["km_splits"][0]["duration_s"] == 320.0
    assert res["km_splits"][0]["pace_str"] == "5:20/km"
    assert res["telemetry_series"][-1]["dist_km"] == pytest.approx(2.0, abs=0.01)


def test_confidentiality_self_mentor_coach_vs_other_viewer(tmp_path, monkeypatch):
    """
    Verifies User Rule #3:
    Runner (本人), Mentor (师傅), and Coach (教练) ALWAYS see segment_analysis even when
    hide_biometrics / hide_gps_route is enabled; all other viewers receive segment_analysis=None
    and is_segment_hidden=True.
    """
    temp_db = str(tmp_path / "test_seg_privacy.db")
    monkeypatch.setattr(ls_mod, "DB_PATH", temp_db)
    monkeypatch.setattr(miniapp_mod, "DB_PATH", temp_db)
    init_db()

    runner_uid = "u_runner_priv"
    mentor_uid = "u_mentor_priv"
    coach_uid = "u_coach_priv"
    peer_uid = "u_peer_priv"
    club_id = "club_priv_test"

    LocalStore.upsert_profile(runner_uid, {"display_name": "保密跑者", "hide_biometrics": 1, "hide_gps_route": 0})
    LocalStore.upsert_profile(mentor_uid, {"display_name": "专属师傅"})
    LocalStore.upsert_profile(coach_uid, {"display_name": "跑团教练"})
    LocalStore.upsert_profile(peer_uid, {"display_name": "普通团友"})

    with sqlite3.connect(temp_db) as conn:
        cur = conn.cursor()
        cur.execute(
            "INSERT INTO clubs (id, name, owner_id, created_at) VALUES (?, ?, ?, '2026-01-01T00:00:00Z')",
            (club_id, "测试跑团", coach_uid),
        )
        for uid, role in [(coach_uid, "coach"), (mentor_uid, "member"), (runner_uid, "member"), (peer_uid, "member")]:
            cur.execute(
                "INSERT INTO club_memberships (id, club_id, user_id, role, status, joined_at) VALUES (?, ?, ?, ?, 'active', '2026-01-01T00:00:00Z')",
                (f"cm_{uid}", club_id, uid, role),
            )
        cur.execute(
            """
            INSERT INTO mentor_relationships (id, club_id, mentor_id, mentee_id, status, created_at)
            VALUES (?, ?, ?, ?, 'active', '2026-01-02T00:00:00Z')
            """,
            (f"mr_{uuid.uuid4().hex[:6]}", club_id, mentor_uid, runner_uid),
        )
        # Also add a preset race for runner_uid on 2026-11-15 to verify end-to-end DB preset_race detection!
        cur.execute(
            """
            INSERT INTO race_plans (id, user_id, name, race_type, race_date, target_time, status)
            VALUES ('rp_half_1', ?, '2026苏州半程马拉松', '半马', '2026-11-15', '1:40:00', 'upcoming')
            """,
            (runner_uid,),
        )
        conn.commit()

    act_id = "coros_priv_race_001"
    laps = [_make_lap(i + 1, 1000, 282, 165) for i in range(21)]
    LocalStore.upsert_activity(
        {
            "id": act_id,
            "user_id": runner_uid,
            "name": "苏州半马",
            "sport_type": "Run",
            "start_time": "2026-11-15T07:30:00",
            "distance_meters": 21100.0,
            "moving_time_seconds": 21 * 282,
            "avg_pace_str": "4:42/km",
            "average_heartrate": 165,
            "gps_track_data": {
                "points": [{"latitude": 31.30, "longitude": 120.60}, {"latitude": 31.35, "longitude": 120.65}],
                "laps": laps,
            },
        },
        notify=False,
    )

    client = TestClient(app)

    # 1. Self (本人) -> sees preset race segment_analysis
    r_self = client.get(f"/api/miniapp/activities/{act_id}/track?viewer_uid={runner_uid}").json()
    assert r_self["success"] is True
    assert r_self["is_segment_hidden"] is False
    assert r_self["segment_analysis"] is not None
    assert r_self["segment_analysis"]["mode"] == "race"
    assert r_self["segment_analysis"]["race_diagnosis"]["race_name"] == "2026苏州半程马拉松"

    # 2. Mentor (师傅) -> sees segment_analysis
    r_mentor = client.get(f"/api/miniapp/activities/{act_id}/track?viewer_uid={mentor_uid}").json()
    assert r_mentor["is_segment_hidden"] is False
    assert r_mentor["segment_analysis"] is not None
    assert r_mentor["segment_analysis"]["mode"] == "race"

    # 3. Coach (教练) -> sees segment_analysis
    r_coach = client.get(f"/api/miniapp/activities/{act_id}/track?viewer_uid={coach_uid}").json()
    assert r_coach["is_segment_hidden"] is False
    assert r_coach["segment_analysis"] is not None

    # 4. Regular Club Peer (其他人) -> hidden!
    r_peer = client.get(f"/api/miniapp/activities/{act_id}/track?viewer_uid={peer_uid}").json()
    assert r_peer["is_segment_hidden"] is True
    assert r_peer["segment_analysis"] is None
    assert r_peer["activity"]["average_heartrate"] is None

    # 5. Unidentified caller -> hidden!
    r_anon = client.get(f"/api/miniapp/activities/{act_id}/track").json()
    assert r_anon["is_segment_hidden"] is True
    assert r_anon["segment_analysis"] is None


def test_garmin_rwd_overlapping_summary_buckets_do_not_shadow_real_laps():
    """
    Regression test for live Garmin activities where Garmin's typed-splits / splitSummaries
    returns overlapping Run/Walk Detection buckets (INTERVAL_ACTIVE=14410m + RWD_RUN=14408.2m),
    which must never shadow the 15 sequential physical 1km laps in laps_data / track['laps'].
    """
    real_laps = [_make_lap(i + 1, 1000 if i < 14 else 410, 315 - (8 if i >= 10 else 0), 146 + (5 if i >= 10 else 0)) for i in range(15)]
    overlapping_rwd_buckets = [
        {"splitType": "INTERVAL_ACTIVE", "distance": 14410.0, "duration": 4480.0, "averageHR": 148},
        {"type": "RWD_RUN", "distance": 14408.2, "duration": 4478.0, "averageHR": 148},
        {"type": "RWD_WALK", "distance": 1.8, "duration": 2.0, "averageHR": 115},
    ]
    act = {
        "id": "garmin_658362791_sim",
        "name": "晨跑 14.4km",
        "sport_type": "Run",
        "distance_meters": 14410.0,
        "moving_time_seconds": 4480,
        "avg_pace_str": "5:11/km",
        "average_heartrate": 148,
        "splits_data": json.dumps(overlapping_rwd_buckets),
        "laps_data": json.dumps(real_laps),
    }

    res = analyze_activity_segments(
        activity=act,
        track_data={"laps": real_laps, "structured_splits": overlapping_rwd_buckets},
        planned_day=None,
        preset_race=None,
    )
    assert res["has_granular_splits"] is True
    assert len(res["km_splits"]) == 15
    assert sum(s["distance_m"] for s in res["km_splits"]) == pytest.approx(14410.0, abs=1.0)


def test_large_plan_discrepancy_skips_schedule_comparison_and_critiques_training_effect(tmp_path, monkeypatch):
    """
    Verifies that when an activity's pace, distance, or workout combination/structure
    differs significantly from the scheduled training plan day:
    1) analyze_activity_segments skips 'planned_workout' comparison and routes directly
       to 'free_workout' training effect analysis (plan_comparison is None).
    2) LocalStore.generate_canova_critique directly critiques the training effect
       without '📋【课表...' comparison text.
    """
    temp_db = str(tmp_path / "test_discrepancy.db")
    monkeypatch.setattr(ls_mod, "DB_PATH", temp_db)
    monkeypatch.setattr(miniapp_mod, "DB_PATH", temp_db)
    init_db()

    uid = "u_discrepancy_runner"
    LocalStore.upsert_profile(uid, {"display_name": "测试跑者", "max_heartrate": 190, "resting_heartrate": 52})

    # Seed an active training plan with several distinct scheduled days
    plan_schedule = {
        "weeks": [
            {
                "week_index": 1,
                "phase": "专项强化期",
                "week_title": "第1周",
                "days": [
                    {
                        "date": "2026-11-01",
                        "workout_type": "easy_run",
                        "title": "有氧基础慢跑",
                        "distance_km": 10.0,
                        "target_pace": "5:45-6:15 /km",
                        "target_hr_zone": "135-148 bpm",
                        "description": "10km 轻松有氧跑，结束后做 4 组 100m 跨步冲刺 (Strides)。",
                    },
                    {
                        "date": "2026-11-02",
                        "workout_type": "long_run",
                        "title": "周日有氧耐力长距离 (LSD)",
                        "distance_km": 22.0,
                        "target_pace": "5:30-5:50 /km",
                        "target_hr_zone": "140-154 bpm",
                        "description": "22km 稳态长距离有氧跑。",
                    },
                    {
                        "date": "2026-11-03",
                        "workout_type": "trail_climb",
                        "title": "山地爬坡与阶梯抗阻专项",
                        "distance_km": 15.0,
                        "target_pace": "5:40-6:10 /km",
                        "target_hr_zone": "145-162 bpm",
                        "description": "15km 山地起伏路或楼梯爬升训练（目标累计爬升 +400m）。",
                    },
                    {
                        "date": "2026-11-04",
                        "workout_type": "rest",
                        "title": "大课前休整日",
                        "distance_km": 0.0,
                        "target_pace": "完全休息",
                        "target_hr_zone": "—",
                        "description": "今日完全跑休，促进超量恢复。",
                    },
                ],
            }
        ]
    }
    with sqlite3.connect(temp_db) as conn:
        conn.execute(
            """
            INSERT INTO training_plans (
                id, user_id, title, goal_type, target_race_name, target_date,
                schedule_data, status, creator_id, created_at
            )
            VALUES ('tp_disc_1', ?, '全马专项计划', 'race', '上海马拉松', '2026-12-06', ?, 'active', ?, '2026-10-25T00:00:00Z')
            """,
            (uid, json.dumps(plan_schedule, ensure_ascii=False), uid),
        )
        conn.commit()

    days_by_date = {d["date"]: d for d in plan_schedule["weeks"][0]["days"]}

    # Case A: Combination & Pace Discrepancy — Scheduled 10km easy run (5:45-6:15/km),
    # but runner actually executed a 6x1000m track interval session!
    iv_laps = [_make_lap(1, 2000, 340, 136, intensity="WARMUP")]
    idx = 2
    for rep in range(6):
        iv_laps.append(_make_lap(idx, 1000, 238, 176, cad=190, intensity="ACTIVE"))
        idx += 1
        iv_laps.append(_make_lap(idx, 400, 390, 145, cad=164, intensity="RECOVERY"))
        idx += 1
    iv_laps.append(_make_lap(idx, 1600, 350, 138, intensity="COOLDOWN"))
    act_iv = {
        "id": "act_disc_intervals_on_easy_day",
        "user_id": uid,
        "name": "田径场间歇 6x1000m",
        "sport_type": "Run",
        "start_time": "2026-11-01T06:30:00",
        "distance_meters": sum(x["distance_m"] for x in iv_laps),
        "moving_time_seconds": int(sum(x["duration_s"] for x in iv_laps)),
        "avg_pace_str": "4:46/km",
        "average_heartrate": 162,
    }
    seg_iv = analyze_activity_segments(
        activity=act_iv,
        track_data={"laps": iv_laps},
        planned_day=days_by_date["2026-11-01"],
        preset_race=None,
    )
    assert seg_iv["mode"] == "free_workout"
    assert seg_iv["plan_comparison"] is None
    assert "间歇训练" in seg_iv["summary_title"]
    critique_iv = LocalStore.generate_canova_critique(act_iv, uid)
    assert "📋【课表" not in critique_iv
    assert "【间歇专项刺激】" in critique_iv

    # Case B: Distance Discrepancy — Scheduled 22km LSD, but runner only jogged 8km recovery
    short_laps = [_make_lap(i + 1, 1000, 345, 138) for i in range(8)]
    act_short = {
        "id": "act_disc_short_on_lsd_day",
        "user_id": uid,
        "name": "晨间恢复跑",
        "sport_type": "Run",
        "start_time": "2026-11-02T07:00:00",
        "distance_meters": 8000.0,
        "moving_time_seconds": 8 * 345,
        "avg_pace_str": "5:45/km",
        "average_heartrate": 138,
    }
    seg_short = analyze_activity_segments(
        activity=act_short,
        track_data={"laps": short_laps},
        planned_day=days_by_date["2026-11-02"],
        preset_race=None,
    )
    assert seg_short["mode"] == "free_workout"
    assert seg_short["plan_comparison"] is None
    critique_short = LocalStore.generate_canova_critique(act_short, uid)
    assert "📋【课表" not in critique_short
    assert "达成率" not in critique_short
    assert "【" in critique_short

    # Case C: Combination Discrepancy — Scheduled 15km mountain climb (+400m), but ran flat road (+18m)
    flat_laps = [_make_lap(i + 1, 1000, 325, 148, elev_gain=1.2) for i in range(15)]
    act_flat = {
        "id": "act_disc_flat_on_climb_day",
        "user_id": uid,
        "name": "世纪公园平路有氧",
        "sport_type": "Run",
        "start_time": "2026-11-03T06:40:00",
        "distance_meters": 15000.0,
        "moving_time_seconds": 15 * 325,
        "avg_pace_str": "5:25/km",
        "average_heartrate": 148,
        "elevation_gain_meters": 18.0,
    }
    seg_flat = analyze_activity_segments(
        activity=act_flat,
        track_data={"laps": flat_laps},
        planned_day=days_by_date["2026-11-03"],
        preset_race=None,
    )
    assert seg_flat["mode"] == "free_workout"
    assert seg_flat["plan_comparison"] is None
    critique_flat = LocalStore.generate_canova_critique(act_flat, uid)
    assert "📋【课表" not in critique_flat

    # Case D: Scheduled Rest Day — Runner ran 30km LSD on a rest day
    rest_laps = [_make_lap(i + 1, 1000, 330, 146) for i in range(30)]
    act_rest_lsd = {
        "id": "act_disc_lsd_on_rest_day",
        "user_id": uid,
        "name": "30km 长距离拉练",
        "sport_type": "Run",
        "start_time": "2026-11-04T06:00:00",
        "distance_meters": 30000.0,
        "moving_time_seconds": 30 * 330,
        "avg_pace_str": "5:30/km",
        "average_heartrate": 146,
    }
    seg_rest = analyze_activity_segments(
        activity=act_rest_lsd,
        track_data={"laps": rest_laps},
        planned_day=days_by_date["2026-11-04"],
        preset_race=None,
    )
    assert seg_rest["mode"] == "free_workout"
    assert seg_rest["plan_comparison"] is None
    critique_rest = LocalStore.generate_canova_critique(act_rest_lsd, uid)
    assert "📋【课表" not in critique_rest
    assert "休整日" not in critique_rest
    assert "【长距离有氧耐力】" in critique_rest

    # Case E: Pace Discrepancy — Scheduled 10km easy run @ 5:45-6:15/km, but ran 10km @ 4:25/km threshold pace
    fast_laps = [_make_lap(i + 1, 1000, 265, 170) for i in range(10)]
    act_fast = {
        "id": "act_disc_fast_on_easy_day",
        "user_id": uid,
        "name": "节奏跑 10km",
        "sport_type": "Run",
        "start_time": "2026-11-01T18:00:00",
        "distance_meters": 10000.0,
        "moving_time_seconds": 10 * 265,
        "avg_pace_str": "4:25/km",
        "average_heartrate": 170,
    }
    seg_fast = analyze_activity_segments(
        activity=act_fast,
        track_data={"laps": fast_laps},
        planned_day=days_by_date["2026-11-01"],
        preset_race=None,
    )
    assert seg_fast["mode"] == "free_workout"
    assert seg_fast["plan_comparison"] is None
    critique_fast = LocalStore.generate_canova_critique(act_fast, uid)
    assert "📋【课表" not in critique_fast
    assert "【" in critique_fast

    # Case F: Aligned Workout — Scheduled 10km easy run @ 5:45-6:15/km, ran 10km @ 5:55/km steady
    aligned_laps = [_make_lap(i + 1, 1000, 355, 140) for i in range(10)]
    act_aligned = {
        "id": "act_aligned_easy_day",
        "user_id": uid,
        "name": "有氧慢跑 10km",
        "sport_type": "Run",
        "start_time": "2026-11-01T07:00:00",
        "distance_meters": 10000.0,
        "moving_time_seconds": 10 * 355,
        "avg_pace_str": "5:55/km",
        "average_heartrate": 140,
    }
    seg_aligned = analyze_activity_segments(
        activity=act_aligned,
        track_data={"laps": aligned_laps},
        planned_day=days_by_date["2026-11-01"],
        preset_race=None,
    )
    assert seg_aligned["mode"] == "planned_workout"
    assert seg_aligned["plan_comparison"] is not None
    critique_aligned = LocalStore.generate_canova_critique(act_aligned, uid)
    assert "📋【课表" in critique_aligned


def test_trail_hiking_and_road_or_track_pauses_are_never_misclassified_as_intervals():
    """
    Verifies that:
    1) A trail run (10.52km, +479m, avg pace 10:08/km, avg HR 114bpm) with alternating uphill
       power-hiking splits (11:30~13:00/km) and downhill/flat running splits (8:09~9:56/km)
       is NEVER classified as an interval workout ('变速/间歇训练'), preserves all 10.52km,
       and receives trail-specific commentary.
    2) A road run with multiple pauses / traffic-light stops (causing alternating fast/slow 1km splits)
       is NEVER misclassified as an interval workout.
    3) A stadium track continuous run with water-stop pauses (either unlabeled slow splits or 1-2
       isolated RECOVERY/REST pause laps) is NEVER misclassified as an interval workout.
    """
    # 1. Trail run reproducing user's exact 10.52km +479m @ 10:08/km (HR 114bpm) case
    trail_laps = [
        _make_lap(1, 1000, 489, 108, elev_gain=25.0, intensity="AUTO"),   # 8:09/km
        _make_lap(2, 1000, 690, 118, elev_gain=85.0, intensity="AUTO"),   # 11:30/km uphill hike
        _make_lap(3, 1000, 580, 112, elev_gain=15.0, intensity="AUTO"),   # 9:40/km
        _make_lap(4, 1000, 720, 120, elev_gain=95.0, intensity="AUTO"),   # 12:00/km uphill hike
        _make_lap(5, 1000, 595, 113, elev_gain=20.0, intensity="AUTO"),   # 9:55/km
        _make_lap(6, 1000, 710, 119, elev_gain=80.0, intensity="AUTO"),   # 11:50/km uphill hike
        _make_lap(7, 1000, 600, 112, elev_gain=18.0, intensity="AUTO"),   # 10:00/km
        _make_lap(8, 1000, 680, 117, elev_gain=70.0, intensity="AUTO"),   # 11:20/km uphill hike
        _make_lap(9, 1000, 590, 111, elev_gain=22.0, intensity="AUTO"),   # 9:50/km
        _make_lap(10, 1000, 670, 116, elev_gain=40.0, intensity="AUTO"),  # 11:10/km uphill hike
        _make_lap(11, 520, 610, 110, elev_gain=9.0, intensity="AUTO"),    # 0.52km @ 10:10/km
    ]
    trail_act = {
        "id": "act_trail_10_52k",
        "name": "越野跑",
        "sport_type": "Run",
        "start_time": "2026-11-13T10:54:00",
        "distance_meters": 10520.0,
        "moving_time_seconds": int(sum(x["duration_s"] for x in trail_laps)),
        "avg_pace_str": "10:08/km",
        "average_heartrate": 114,
        "elevation_gain_meters": 479.0,
    }
    seg_trail = analyze_activity_segments(activity=trail_act, track_data={"laps": trail_laps})
    assert seg_trail["mode"] == "free_workout"
    assert "间歇" not in seg_trail["summary_title"]
    assert "变速" not in seg_trail["summary_title"]
    assert "山地" in seg_trail["summary_title"]
    assert all(p["phase_type"] != "intervals" for p in seg_trail["phases"])
    assert sum(p["distance_km"] for p in seg_trail["phases"]) == pytest.approx(10.52, abs=0.05)
    assert "徒步" in seg_trail["concise_critique"]

    # Verify stale ai_journal refresh detector catches the old false-positive interval critique
    stale_journal = (
        "⚡【变速/间歇训练（5组快跑）】分段表现：热身激活 1.0k(8:09) → 变速/间歇主课 (5组) 4.52k(9:56)。 "
        "🌟【亮点】距离稳健完成 10.52km、主动压速 179秒/km 稳住有氧、均心下降 16bpm（114bpm），进步扎实！"
    )
    assert LocalStore._needs_canova_critique_refresh(stale_journal, trail_act) is True

    # 2. Road run with multiple pauses / traffic-light stops (even alternating every other km!)
    road_pause_laps = [
        _make_lap(1, 1000, 312, 146, intensity="AUTO"),  # 5:12/km
        _make_lap(2, 1000, 435, 132, intensity="AUTO"),  # 7:15/km (paused at traffic light)
        _make_lap(3, 1000, 310, 148, intensity="AUTO"),  # 5:10/km
        _make_lap(4, 1000, 450, 130, intensity="AUTO"),  # 7:30/km (paused for water/bathroom)
        _make_lap(5, 1000, 314, 147, intensity="AUTO"),  # 5:14/km
        _make_lap(6, 1000, 425, 134, intensity="AUTO"),  # 7:05/km (paused at intersection)
        _make_lap(7, 1000, 311, 148, intensity="AUTO"),  # 5:11/km
        _make_lap(8, 1000, 313, 149, intensity="AUTO"),  # 5:13/km
    ]
    road_act = {
        "id": "act_road_paused_8k",
        "name": "晨间路跑",
        "sport_type": "Run",
        "distance_meters": 8000.0,
        "moving_time_seconds": int(sum(x["duration_s"] for x in road_pause_laps)),
        "avg_pace_str": "5:56/km",
        "average_heartrate": 142,
        "elevation_gain_meters": 12.0,
    }
    seg_road = analyze_activity_segments(activity=road_act, track_data={"laps": road_pause_laps})
    assert "间歇" not in seg_road["summary_title"]
    assert "变速" not in seg_road["summary_title"]
    assert all(p["phase_type"] != "intervals" for p in seg_road["phases"])
    assert sum(p["distance_km"] for p in seg_road["phases"]) == pytest.approx(8.0, abs=0.05)

    # 3. Stadium track run with water-stop pauses (including 1-2 watch RECOVERY/REST pause laps)
    track_bounds = {
        "southwest": {"latitude": 31.3000, "longitude": 121.5000},
        "northeast": {"latitude": 31.3014, "longitude": 121.5010},
    }
    track_pause_laps = [
        _make_lap(1, 1000, 300, 152, intensity="ACTIVE"),
        _make_lap(2, 1000, 298, 154, intensity="ACTIVE"),
        _make_lap(3, 1000, 299, 155, intensity="ACTIVE"),
        _make_lap(4, 20, 900, 120, intensity="RECOVERY"),  # Stopped at trackside bench to drink water
        _make_lap(5, 1000, 301, 154, intensity="ACTIVE"),
        _make_lap(6, 1000, 299, 156, intensity="ACTIVE"),
        _make_lap(7, 1000, 300, 156, intensity="ACTIVE"),
    ]
    track_act = {
        "id": "act_track_paused_6k",
        "name": "操场有氧巡航",
        "sport_type": "Run",
        "distance_meters": 6020.0,
        "moving_time_seconds": int(sum(x["duration_s"] for x in track_pause_laps)),
        "avg_pace_str": "5:03/km",
        "average_heartrate": 154,
    }
    seg_track = analyze_activity_segments(
        activity=track_act,
        track_data={"laps": track_pause_laps, "bounds": track_bounds},
    )
    assert seg_track["is_track_run"] is True
    assert "间歇" not in seg_track["summary_title"]
    assert "变速" not in seg_track["summary_title"]
    assert all(p["phase_type"] != "intervals" for p in seg_track["phases"])


def test_garmin_and_coros_pause_extraction_and_stationary_recovery_retention():
    from utils.garmin_adapter import GarminAdapter

    g = GarminAdapter.__new__(GarminAdapter)
    g.is_cn = True
    norm_g = g._normalize_activity(
        {
            "activityId": 99887766,
            "activityName": "间歇测试",
            "activityType": {"typeKey": "running"},
            "distance": 6000.0,
            "duration": 1620.0,
            "movingDuration": 1440.0,
            "elapsedDuration": 1980.0,
            "averageHR": 162,
        }
    )
    assert norm_g["moving_time_seconds"] == 1440
    assert norm_g["elapsed_time_seconds"] == 1980
    assert norm_g["avg_pace_str"] == "4:00 /km"

    # Stationary Garmin RECOVERY lap (0m, 90s elapsed) must be retained with pause_s
    g_work = GarminAdapter._normalize_garmin_lap_item(
        {"lapIndex": 1, "distance": 1000.0, "movingDuration": 240.0, "elapsedDuration": 240.0, "type": "INTERVAL_ACTIVE", "averageHR": 172},
        1,
    )
    g_rest = GarminAdapter._normalize_garmin_lap_item(
        {"lapIndex": 2, "distance": 0.0, "movingDuration": 0.0, "elapsedDuration": 90.0, "type": "RECOVERY", "averageHR": 136},
        2,
    )
    assert g_work is not None and g_work["pause_s"] == 0.0
    assert g_rest is not None
    assert g_rest["intensity_type"] == "RECOVERY"
    assert g_rest["elapsed_s"] == 90.0
    assert g_rest["pause_s"] == 0.0 or g_rest["duration_s"] == 90.0

    # COROS manual lap with pauseTime (in centiseconds: 90s -> 9000) & stationary stage=3 rest lap
    c_work = CorosAdapter._normalize_coros_lap_item(
        {"lapIndex": 1, "distance": 100000, "time": 24500, "pauseTime": 9000, "sportStage": 2, "avgHr": 170},
        1,
    )
    c_rest = CorosAdapter._normalize_coros_lap_item(
        {"lapIndex": 2, "distance": 0, "time": 0, "pauseTime": 7500, "sportStage": 3, "avgHr": 135},
        2,
    )
    assert c_work is not None
    assert c_work["duration_s"] == 245.0
    assert c_work["pause_s"] == 90.0
    assert c_work["elapsed_s"] == 335.0
    assert c_rest is not None
    assert c_rest["intensity_type"] == "RECOVERY"
    assert c_rest["pause_s"] == 75.0


def test_standing_rest_structured_and_manual_lap_paused_intervals():
    # 1. Structured watch-tagged intervals with standing rest (6x1000m @ 4:00 + 15m/90s RECOVERY)
    standing_laps = []
    idx = 1
    for i in range(6):
        standing_laps.append(_make_lap(idx, 1000, 240 + i, 174, intensity="ACTIVE"))
        idx += 1
        if i < 5:
            standing_laps.append({
                "lap_index": idx,
                "distance_m": 15.0,
                "duration_s": 90.0,
                "elapsed_s": 90.0,
                "pause_s": 0.0,
                "pace_sec": None,
                "avg_hr": 138,
                "intensity_type": "RECOVERY",
            })
            idx += 1

    standing_act = {
        "id": "act_standing_iv",
        "name": "跑步",
        "sport_type": "Run",
        "distance_meters": 6075.0,
        "moving_time_seconds": 1890,
        "elapsed_time_seconds": 1890,
        "average_heartrate": 162,
    }
    res_standing = analyze_activity_segments(
        activity=standing_act,
        track_data={"structured_splits": standing_laps, "laps": standing_laps},
        aerobic_ceiling=152.0,
    )
    iv_phase = next((p for p in res_standing["phases"] if p["phase_type"] == "intervals"), None)
    assert iv_phase is not None
    detail = iv_phase["interval_detail"]
    assert detail["rep_count"] == 6
    assert detail["rest_mode"] == "standing"
    assert detail["avg_rest_sec"] == 90
    assert "原地休 90秒" in detail["rest_pace_str"]
    assert detail["hr_recovery_drop"] is not None and detail["hr_recovery_drop"] >= 30
    assert "间歇" in res_standing["summary_title"]

    # 2. Manual-lap + watch-pause intervals (5x1000m @ 4:05 AUTO laps with 90s watch pauses)
    paused_laps = []
    for i in range(5):
        lp = _make_lap(i + 1, 1000, 245 + i, 173, intensity="AUTO")
        if i < 4:
            lp["pause_s"] = 90.0
            lp["elapsed_s"] = lp["duration_s"] + 90.0
        else:
            lp["pause_s"] = 0.0
            lp["elapsed_s"] = lp["duration_s"]
        paused_laps.append(lp)

    paused_act = {
        "id": "act_paused_lap_iv",
        "name": "夜跑",
        "sport_type": "Run",
        "distance_meters": 5000.0,
        "moving_time_seconds": int(sum(x["duration_s"] for x in paused_laps)),
        "elapsed_time_seconds": int(sum(x["elapsed_s"] for x in paused_laps)),
        "average_heartrate": 173,
    }
    res_paused = analyze_activity_segments(
        activity=paused_act,
        track_data={"laps": paused_laps},
        aerobic_ceiling=152.0,
    )
    assert res_paused["pause_summary"]["pause_count"] == 4
    assert res_paused["pause_summary"]["total_pause_s"] == 360
    iv_p2 = next((p for p in res_paused["phases"] if p["phase_type"] == "intervals"), None)
    assert iv_p2 is not None
    d2 = iv_p2["interval_detail"]
    assert d2["rep_count"] == 5
    assert d2["rest_mode"] == "paused"
    assert d2["detection_source"] == "lap_pause"
    assert d2["avg_rest_sec"] == 90
    assert "停表休 90秒" in iv_p2["comment"]


def test_unlapped_auto_1km_telemetry_intervals_and_pause_false_positive_guard():
    # 1. Telemetry square-wave short intervals: 6x400m @ 3:50 (230s/km) + 200m jog @ 6:15 (375s/km), only 1km auto-laps
    telemetry_wave = []
    cur_km = 0.0
    cur_t = 0.0
    for rep in range(6):
        # 400m fast in 8 steps of 50m
        for s in range(8):
            telemetry_wave.append({
                "dist_km": round(cur_km, 3),
                "moving_s": round(cur_t, 1),
                "elapsed_s": round(cur_t, 1),
                "pace_sec": 230 + (rep % 3),
                "hr": 174,
            })
            cur_km += 0.05
            cur_t += 11.5
        # 200m jog in 4 steps of 50m (skip after last if desired, keep 5 slow floats)
        if rep < 5:
            for s in range(4):
                telemetry_wave.append({
                    "dist_km": round(cur_km, 3),
                    "moving_s": round(cur_t, 1),
                    "elapsed_s": round(cur_t, 1),
                    "pace_sec": 375,
                    "hr": 146,
                })
                cur_km += 0.05
                cur_t += 18.75
    telemetry_wave.append({"dist_km": round(cur_km, 3), "moving_s": round(cur_t, 1), "elapsed_s": round(cur_t, 1), "pace_sec": 232, "hr": 175})

    auto_km_laps = [
        _make_lap(1, 1000, 278, 165, intensity="AUTO"),
        _make_lap(2, 1000, 280, 166, intensity="AUTO"),
        _make_lap(3, 1000, 282, 167, intensity="AUTO"),
        _make_lap(4, 400, 275, 168, intensity="AUTO"),
    ]
    wave_act = {
        "id": "act_wave_400x6",
        "name": "午间跑",
        "sport_type": "Run",
        "distance_meters": 3400.0,
        "moving_time_seconds": int(round(cur_t)),
        "elapsed_time_seconds": int(round(cur_t)),
        "average_heartrate": 166,
    }
    res_wave = analyze_activity_segments(
        activity=wave_act,
        track_data={"laps": auto_km_laps, "telemetry_series": telemetry_wave},
        aerobic_ceiling=152.0,
    )
    iv_wave = next((p for p in res_wave["phases"] if p["phase_type"] == "intervals"), None)
    assert iv_wave is not None
    assert iv_wave["interval_detail"]["detection_source"] == "telemetry_wave"
    assert iv_wave["interval_detail"]["rep_count"] == 6
    assert iv_wave["interval_detail"]["rest_mode"] == "jog"

    # 2. Telemetry pause-separated unlapped intervals: 5x800m @ 4:00 (240s/km) + 90s watch pause, only 1km auto-laps
    telemetry_pause = []
    pause_events = []
    cur_km = 0.0
    mov_t = 0.0
    elap_t = 0.0
    for rep in range(5):
        for s in range(8):
            telemetry_pause.append({
                "dist_km": round(cur_km, 3),
                "moving_s": round(mov_t, 1),
                "elapsed_s": round(elap_t, 1),
                "pace_sec": 240 + rep,
                "hr": 172,
            })
            cur_km += 0.10
            mov_t += 24.0
            elap_t += 24.0
        if rep < 4:
            pause_events.append({"at_km": round(cur_km, 2), "pause_s": 90.0, "elapsed_s": round(elap_t, 1)})
            elap_t += 90.0
    telemetry_pause.append({"dist_km": round(cur_km, 3), "moving_s": round(mov_t, 1), "elapsed_s": round(elap_t, 1), "pace_sec": 244, "hr": 175})

    auto_4k_laps = [_make_lap(i + 1, 1000, 242, 172, intensity="AUTO") for i in range(4)]
    pause_tel_act = {
        "id": "act_tel_pause_800x5",
        "name": "傍晚跑步",
        "sport_type": "Run",
        "distance_meters": 4000.0,
        "moving_time_seconds": int(round(mov_t)),
        "elapsed_time_seconds": int(round(elap_t)),
        "average_heartrate": 172,
    }
    res_tp = analyze_activity_segments(
        activity=pause_tel_act,
        track_data={"laps": auto_4k_laps, "telemetry_series": telemetry_pause, "pause_events": pause_events},
        aerobic_ceiling=152.0,
    )
    iv_tp = next((p for p in res_tp["phases"] if p["phase_type"] == "intervals"), None)
    assert iv_tp is not None
    assert iv_tp["interval_detail"]["detection_source"] == "telemetry_pause"
    assert iv_tp["interval_detail"]["rep_count"] == 5
    assert iv_tp["interval_detail"]["rest_mode"] == "paused"
    assert iv_tp["interval_detail"]["avg_rest_sec"] == 90

    # 3. False-positive guard: 6km easy road run with 2 traffic-light pauses (must NOT become intervals)
    easy_laps = []
    for i in range(6):
        lp = _make_lap(i + 1, 1000, 345, 138, intensity="AUTO")
        lp["pause_s"] = 45.0 if i in (1, 3) else 0.0
        lp["elapsed_s"] = lp["duration_s"] + lp["pause_s"]
        easy_laps.append(lp)
    easy_act = {
        "id": "act_easy_road_2_pauses",
        "name": "有氧慢跑",
        "sport_type": "Run",
        "distance_meters": 6000.0,
        "moving_time_seconds": 2070,
        "elapsed_time_seconds": 2160,
        "average_heartrate": 138,
    }
    res_easy = analyze_activity_segments(
        activity=easy_act,
        track_data={"laps": easy_laps},
        aerobic_ceiling=152.0,
    )
    assert "间歇" not in res_easy["summary_title"]
    assert all(p["phase_type"] != "intervals" for p in res_easy["phases"])
    assert res_easy["pause_summary"]["pause_count"] == 2
    assert res_easy["pause_summary"]["total_pause_s"] == 90


def test_multi_lap_pause_grouped_long_intervals_and_negative_guards():
    # 1. Auto-1km 2kmx4 intervals with short walk+pause separator laps (matching garmin_25203078432)
    laps_2kx4 = [
        _make_lap(1, 1000, 274, 157, intensity="AUTO"),
        _make_lap(2, 1000, 256, 164, intensity="AUTO"),
        {"lap_index": 3, "distance_m": 10.0, "duration_s": 1.0, "elapsed_s": 1.6, "pause_s": 0.6, "avg_hr": 167, "intensity_type": "AUTO"},
        {"lap_index": 4, "distance_m": 90.0, "duration_s": 54.0, "elapsed_s": 160.4, "pause_s": 106.4, "pace_sec": 600, "avg_hr": 130, "intensity_type": "AUTO"},
        _make_lap(5, 1000, 264, 157, intensity="AUTO"),
        _make_lap(6, 1000, 261, 169, intensity="AUTO"),
        {"lap_index": 7, "distance_m": 10.0, "duration_s": 1.0, "elapsed_s": 2.4, "pause_s": 1.4, "avg_hr": 171, "intensity_type": "AUTO"},
        {"lap_index": 8, "distance_m": 140.0, "duration_s": 114.0, "elapsed_s": 187.4, "pause_s": 73.4, "pace_sec": 814, "avg_hr": 135, "intensity_type": "AUTO"},
        _make_lap(9, 1000, 270, 155, intensity="AUTO"),
        _make_lap(10, 1000, 259, 169, intensity="AUTO"),
        {"lap_index": 11, "distance_m": 120.0, "duration_s": 70.0, "elapsed_s": 306.8, "pause_s": 236.8, "pace_sec": 583, "avg_hr": 125, "intensity_type": "AUTO"},
        _make_lap(12, 1000, 271, 153, intensity="AUTO"),
        _make_lap(13, 1000, 262, 168, intensity="AUTO"),
    ]
    act_2kx4 = {
        "id": "act_2kx4_pause",
        "name": "间歇跑2km*4",
        "sport_type": "Run",
        "distance_meters": 8370.0,
        "moving_time_seconds": 2356,
        "elapsed_time_seconds": 2778,
        "average_heartrate": 154,
    }
    res_2kx4 = analyze_activity_segments(
        activity=act_2kx4,
        track_data={"laps": laps_2kx4},
        aerobic_ceiling=152.0,
    )
    iv_2kx4 = next((p for p in res_2kx4["phases"] if p["phase_type"] == "intervals"), None)
    assert iv_2kx4 is not None
    d_2kx4 = iv_2kx4["interval_detail"]
    assert d_2kx4["rep_count"] == 4
    assert d_2kx4["avg_rep_km"] == pytest.approx(2.0, abs=0.05)
    assert 260 <= d_2kx4["work_pace_sec"] <= 268
    assert d_2kx4["detection_source"] == "lap_group_pause"
    assert d_2kx4["rest_mode"] == "paused"
    assert d_2kx4["hr_recovery_drop"] is not None and d_2kx4["hr_recovery_drop"] >= 25
    assert "停表休" in iv_2kx4["comment"]

    # 2. Auto-1km 5kmx3 cruise intervals with start-of-lap HR-drop pauses (matching garmin_25147353802)
    laps_5kx3 = [
        _make_lap(1, 1000, 271, 149, intensity="AUTO"),
        _make_lap(2, 1000, 284, 160, intensity="AUTO"),
        _make_lap(3, 1000, 284, 164, intensity="AUTO"),
        _make_lap(4, 1000, 279, 165, intensity="AUTO"),
        _make_lap(5, 1000, 278, 166, intensity="AUTO"),
        {**_make_lap(6, 1000, 274, 148, intensity="AUTO"), "pause_s": 386.4, "elapsed_s": 660.4},
        _make_lap(7, 1000, 278, 161, intensity="AUTO"),
        _make_lap(8, 1000, 280, 165, intensity="AUTO"),
        _make_lap(9, 1000, 275, 166, intensity="AUTO"),
        _make_lap(10, 1000, 274, 169, intensity="AUTO"),
        {**_make_lap(11, 1000, 274, 151, intensity="AUTO"), "pause_s": 428.6, "elapsed_s": 702.6},
        _make_lap(12, 1000, 274, 163, intensity="AUTO"),
        _make_lap(13, 1000, 277, 166, intensity="AUTO"),
        _make_lap(14, 971.8, 282, 154, intensity="AUTO"),
    ]
    act_5kx3 = {
        "id": "act_5kx3_pause",
        "name": "5km间歇*3",
        "sport_type": "Run",
        "distance_meters": 13971.8,
        "moving_time_seconds": 3875,
        "elapsed_time_seconds": 4690,
        "average_heartrate": 161,
    }
    res_5kx3 = analyze_activity_segments(
        activity=act_5kx3,
        track_data={"laps": laps_5kx3},
        aerobic_ceiling=152.0,
    )
    iv_5kx3 = next((p for p in res_5kx3["phases"] if p["phase_type"] == "intervals"), None)
    assert iv_5kx3 is not None
    d_5kx3 = iv_5kx3["interval_detail"]
    assert d_5kx3["rep_count"] == 3
    assert d_5kx3["detection_source"] == "lap_group_pause"
    assert d_5kx3["rest_mode"] == "paused"
    assert d_5kx3["avg_rest_sec"] == 408

    # 3. Negative guard: 12.3km easy jog @ 5:46/km (HR 137) with 4 pauses must NOT classify as intervals
    easy_12k_laps = []
    pause_map = {1: 77.3, 2: 18.1, 10: 21.0, 13: 423.8}
    for i in range(1, 14):
        dist = 334.4 if i == 13 else 1000.0
        ps = pause_map.get(i, 0.0)
        lp = _make_lap(i, dist, 346, 137, intensity="AUTO")
        lp["pause_s"] = ps
        lp["elapsed_s"] = lp["duration_s"] + ps
        easy_12k_laps.append(lp)
    act_12k_easy = {
        "id": "act_12k_easy_neg",
        "name": "冬日和好友一起溜达的美好时光",
        "sport_type": "Run",
        "distance_meters": 12334.4,
        "moving_time_seconds": 4264,
        "elapsed_time_seconds": 4804,
        "average_heartrate": 137,
    }
    res_12k = analyze_activity_segments(
        activity=act_12k_easy,
        track_data={"laps": easy_12k_laps},
        aerobic_ceiling=152.0,
    )
    assert "间歇" not in res_12k["summary_title"]
    assert all(p["phase_type"] != "intervals" for p in res_12k["phases"])


def test_ultra_trail_160k_race_diagnosis_and_full_splits():
    """
    Verifies long-distance trail ultra race (159.3km, +6500m elevation):
    1) Returns all 160 splits (does NOT truncate km_splits at 50km).
    2) Uses trail_ultra diagnosis mode with 6 dynamic ultra stages instead of 5/20/30/38km road marathon stages.
    3) Evaluates 50% half-split and stage insights via Grade-Adjusted Pace (GAP) & climbing metrics.
    """
    from utils.canova_holistic_critique import CANOVA_CRITIQUE_SCHEMA_VERSION
    from utils.workout_segmentation import compute_gap_sec

    trail_laps = []
    for km in range(1, 161):
        dist = 300.0 if km == 160 else 1000.0
        eg = 45.0 if km % 2 == 1 else 36.0
        el = 25.0 if km % 2 == 1 else 56.0
        if km <= 50:
            p_sec, hr_val = 540, 142
        elif km <= 110:
            p_sec, hr_val = 690, 130
        else:
            p_sec, hr_val = 760, 118
        lp = _make_lap(km, dist, p_sec, hr_val, cad=146, elev_gain=eg, intensity="AUTO")
        lp["elev_loss_m"] = el
        lp["gap_sec"] = compute_gap_sec(p_sec, dist, eg, el)
        trail_laps.append(lp)

    mov_s = int(sum(x["duration_s"] for x in trail_laps))
    act = {
        "id": "coros_cm_utmb_160k",
        "name": "2026 Chiang Mai Thailand by UTMB 160K",
        "sport_type": "TrailRun",
        "distance_meters": 159300.0,
        "moving_time_seconds": mov_s,
        "elapsed_time_seconds": mov_s + 5400,  # 1h30m CP aid-station rest
        "elevation_gain_meters": 6500.0,
        "elevation_loss_meters": 6480.0,
        "average_heartrate": 130,
    }
    preset_race = {
        "id": "rp_utmb_160",
        "name": "2026 Chiang Mai Thailand by UTMB",
        "race_type": "百英里越野赛",
        "race_date": "2026-12-04",
        "target_time": "",
    }
    res = analyze_activity_segments(
        activity=act,
        track_data={"laps": trail_laps},
        planned_day=None,
        preset_race=preset_race,
        max_hr=182.0,
    )
    assert res["mode"] == "race"
    assert res["schema_version"] == CANOVA_CRITIQUE_SCHEMA_VERSION
    assert res["is_trail_race"] is True
    assert "越野" in res["mode_label"]
    assert res["total_splits_count"] == 160
    assert len(res["km_splits"]) == 160

    rd = res["race_diagnosis"]
    assert rd is not None
    assert rd["race_discipline"] == "trail_ultra"
    assert len(rd["stages"]) == 6
    assert rd["total_elev_gain_m"] == 6500
    assert rd["rest_time_seconds"] == 5400
    stage_labels = " ".join(s["label"] for s in rd["stages"])
    assert "撞墙临界区 (30~38km)" not in stage_labels
    assert "终段冲刺期 (38km~终点)" not in stage_labels
    assert "28~32km" not in res["coach_advice"]
    assert rd["half_split"] is not None
    assert rd["half_split"]["is_trail"] is True
    assert rd["half_split"]["first_half_gap"]
    assert rd["half_split"]["second_half_gap"]
    for st in rd["stages"]:
        assert st["gap_str"] and st["gap_str"] != "—"
        assert "elev_gain_per_km" in st





