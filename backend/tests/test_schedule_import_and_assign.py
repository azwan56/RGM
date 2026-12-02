"""
End-to-end tests for Assistant Coach Weekly Schedule Import & Multi-Group Batch Assignment:
1. Parsing Gobi 22 Pre-A Week 2 schedule (A/B/C/D/E 5 pace groups + E group custom distance + strength footnotes a/b/c + group run venues)
2. Parsing Shangma Week 2 & Week 3 schedules (Male/Female split + compound tempo/interval + duration-based LSD)
3. Batch assigning imported multi-group schedule to corresponding club members & persisting member training_group
"""

import os
import sys
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from main import app
from utils.local_store import LocalStore

client = TestClient(app)


def test_import_presets_and_parse_gobi22_pre_a():
    # 1. Fetch presets
    r_pre = client.get("/api/coach/plan/import-presets")
    assert r_pre.status_code == 200
    presets = r_pre.json()["presets"]
    assert len(presets) >= 3

    # 2. Parse Gobi 22 Pre-A Week 2 schedule
    r_parse = client.post(
        "/api/coach/plan/import-weekly-schedule",
        json={"preset_id": "gobi22_pre_a_w2"},
    )
    assert r_parse.status_code == 200
    data = r_parse.json()
    assert data["success"] is True
    parsed = data["parsed_schedule"]
    assert "戈22预备A队" in parsed["plan_title"]
    assert parsed["source_week_index"] == 2
    assert parsed["grouping_mode"] == "pace_groups"

    groups = {g["group_code"]: g for g in parsed["groups"]}
    assert set(groups.keys()) == {"A组", "B组", "C组", "D组", "E组"}

    # Check A组 vs E组 distances & paces
    assert groups["A组"]["weekly_km"] == 86.0
    assert groups["E组"]["weekly_km"] == 76.0  # Tue 14km + Sat 16km

    tue_a = groups["A组"]["days"][1]
    tue_e = groups["E组"]["days"][1]
    assert tue_a["distance_km"] == 18.0
    assert tue_a["target_pace"] == "4:20-4:15/km"
    assert tue_e["distance_km"] == 14.0
    assert tue_e["target_pace"] == "6:00-5:50/km"

    # Check Wednesday strength footnote (a) merged into description
    wed_a = groups["A组"]["days"][2]
    assert wed_a["has_strength"] is True
    assert "垫步单腿提拉20次" in wed_a["description"]
    assert "每个练习间歇30秒" in wed_a["description"]


def test_parse_shangma_week3_compound_and_duration_lsd():
    r_parse = client.post(
        "/api/coach/plan/import-weekly-schedule",
        json={"preset_id": "shangma_w3"},
    )
    assert r_parse.status_code == 200
    parsed = r_parse.json()["parsed_schedule"]
    assert parsed["grouping_mode"] == "gender"
    groups = {g["group_code"]: g for g in parsed["groups"]}
    assert set(groups.keys()) == {"男组", "女组"}

    # Tuesday compound session: 节奏跑16km + 间歇跑1200米×5
    tue_m = groups["男组"]["days"][1]
    tue_f = groups["女组"]["days"][1]
    assert tue_m["workout_type"] == "interval"
    assert "4:00-3:55-3:50/km" in tue_m["target_pace"]
    assert "3:35/km" in tue_m["target_pace"]
    assert "4:35-4:30-4:25/km" in tue_f["target_pace"]
    assert "4:15/km" in tue_f["target_pace"]

    # Sunday 120min LSD + strength(c)
    sun_m = groups["男组"]["days"][6]
    assert sun_m["workout_type"] == "long_run"
    assert sun_m["distance_km"] > 15.0
    assert "半蹲跳25次+直膝跳30次" in sun_m["description"]


def test_batch_assign_imported_week_and_persist_member_groups():
    from utils.local_store import init_db, DB_PATH
    import sqlite3
    init_db()
    club_id = "test_gobi_pre_a_club"
    coach_uid = "test_asst_coach_01"
    runner_a = "test_runner_gobi_a"
    runner_e = "test_runner_gobi_e"

    # Ensure profiles & club exist
    LocalStore.upsert_profile(coach_uid, {"display_name": "预A助教", "gender": "男"})
    LocalStore.upsert_profile(runner_a, {"display_name": "队员甲(A组)", "gender": "男", "marathon_pb": "2:58:00"})
    LocalStore.upsert_profile(runner_e, {"display_name": "队员乙(E组)", "gender": "女", "marathon_pb": "4:20:00"})

    with sqlite3.connect(DB_PATH) as conn:
        cur = conn.cursor()
        cur.execute(
            "INSERT OR REPLACE INTO clubs (id, name, owner_id, invite_code, status) VALUES (?, ?, ?, ?, 'active')",
            (club_id, "复旦戈22预备A队", coach_uid, "GOBI22"),
        )
        cur.execute(
            "INSERT OR REPLACE INTO club_memberships (id, club_id, user_id, role, status) VALUES (?, ?, ?, 'coach', 'active')",
            (f"{club_id}_{coach_uid}", club_id, coach_uid),
        )
        cur.execute(
            "INSERT OR REPLACE INTO club_memberships (id, club_id, user_id, role, status) VALUES (?, ?, ?, 'member', 'active')",
            (f"{club_id}_{runner_a}", club_id, runner_a),
        )
        cur.execute(
            "INSERT OR REPLACE INTO club_memberships (id, club_id, user_id, role, status) VALUES (?, ?, ?, 'member', 'active')",
            (f"{club_id}_{runner_e}", club_id, runner_e),
        )
        conn.commit()

    # 1. Parse schedule with club_id
    r_parse = client.post(
        "/api/coach/plan/import-weekly-schedule",
        json={
            "preset_id": "gobi22_pre_a_w2",
            "club_id": club_id,
            "operator_uid": coach_uid,
        },
    )
    assert r_parse.status_code == 200
    parsed = r_parse.json()["parsed_schedule"]
    groups_map = {g["group_code"]: g for g in parsed["groups"]}

    # 2. Batch assign A组 to runner_a and E组 to runner_e for target_monday="2026-11-02"
    r_assign = client.post(
        "/api/coach/plan/batch-assign-imported-week",
        json={
            "club_id": club_id,
            "operator_uid": coach_uid,
            "plan_title": parsed["plan_title"],
            "source_week_index": 2,
            "target_monday": "2026-11-02",
            "coach_review_note": parsed["coach_review_note"],
            "as_draft": False,
            "save_as_templates": True,
            "group_assignments": [
                {
                    "group_code": "A组",
                    "group_name": "预备队 A组",
                    "days": groups_map["A组"]["days"],
                    "user_ids": [runner_a],
                },
                {
                    "group_code": "E组",
                    "group_name": "预备队 E组",
                    "days": groups_map["E组"]["days"],
                    "user_ids": [runner_e],
                },
            ],
        },
    )
    assert r_assign.status_code == 200
    assign_res = r_assign.json()
    assert assign_res["success"] is True
    assert assign_res["total_assigned_count"] == 2

    # 3. Verify runner_a got 86km plan and runner_e got 76km plan with exact dates 2026-11-02 ~ 2026-11-08
    plan_a = LocalStore.get_user_active_training_plan(runner_a)
    plan_e = LocalStore.get_user_active_training_plan(runner_e)
    assert plan_a is not None
    assert plan_e is not None
    wk_a = [w for w in plan_a["schedule_data"]["weeks"] if w["days"][0]["date"] == "2026-11-02"][0]
    wk_e = [w for w in plan_e["schedule_data"]["weeks"] if w["days"][0]["date"] == "2026-11-02"][0]
    assert wk_a["weekly_mileage_km"] == 86.0
    assert wk_e["weekly_mileage_km"] == 76.0
    assert wk_e["days"][1]["distance_km"] == 14.0
    assert wk_e["days"][1]["target_pace"] == "6:00-5:50/km"

    # 4. Verify training_group is persisted in club_memberships for next week's auto-matching
    r_parse_next = client.post(
        "/api/coach/plan/import-weekly-schedule",
        json={
            "preset_id": "gobi22_pre_a_w2",
            "club_id": club_id,
            "operator_uid": coach_uid,
        },
    )
    rec_map = r_parse_next.json()["recommended_member_mapping"]
    assert rec_map[runner_a] == "A组"
    assert rec_map[runner_e] == "E组"


def test_draft_isolation_and_batch_rollback():
    """
    Verify that:
    1) Dispatching with as_draft=True NEVER modifies an athlete's existing active plan in-place.
    2) Rolling back a draft batch removes the draft while keeping the active plan untouched.
    3) Dispatching with as_draft=False creates an automatic snapshot that can be rolled back in 1 click.
    """
    club_id = "test_gobi_pre_a_club"
    coach_uid = "test_asst_coach_01"
    runner_a = "test_runner_gobi_a"

    # Give runner_a a clean AI active plan first
    ai_plan = LocalStore.upsert_training_plan(
        {
            "user_id": runner_a,
            "title": "队员甲 · 上海马拉松 8周科学训练计划",
            "goal_type": "race_prep",
            "target_race_name": "上海马拉松",
            "target_time": "2:58:00",
            "weeks_count": 8,
            "days_per_week": 5,
            "overview_summary": "Canova 8周周期计划",
            "schedule_data": {
                "weeks": [
                    {
                        "week_index": 1,
                        "week_number": 1,
                        "theme": "Canova 基础期",
                        "weekly_mileage_km": 70.0,
                        "days": [
                            {
                                "day_of_week": "周一",
                                "date": "2026-11-02",
                                "workout_type": "easy_run",
                                "title": "AI原计划轻松跑 10km",
                                "distance_km": 10.0,
                                "target_pace": "4:55/km",
                                "completed": True,
                                "actual_distance_km": 10.2,
                            }
                        ],
                    }
                ]
            },
            "status": "active",
            "review_status": "self_active",
        }
    )
    assert ai_plan["title"] == "队员甲 · 上海马拉松 8周科学训练计划"

    r_parse = client.post(
        "/api/coach/plan/import-weekly-schedule",
        json={"preset_id": "shangma_w2", "club_id": club_id, "operator_uid": coach_uid},
    )
    parsed = r_parse.json()["parsed_schedule"]
    male_days = [g for g in parsed["groups"] if g["group_code"] == "男组"][0]["days"]

    # 1. Dispatch as_draft=True -> Active AI plan must remain untouched!
    r_draft = client.post(
        "/api/coach/plan/batch-assign-imported-week",
        json={
            "club_id": club_id,
            "operator_uid": coach_uid,
            "plan_title": parsed["plan_title"],
            "source_week_index": 2,
            "target_monday": "2026-11-02",
            "coach_review_note": parsed["coach_review_note"],
            "as_draft": True,
            "save_as_templates": False,
            "group_assignments": [
                {
                    "group_code": "男组",
                    "group_name": "上马男组",
                    "days": male_days,
                    "user_ids": [runner_a],
                }
            ],
        },
    )
    assert r_draft.status_code == 200
    draft_batch_id = r_draft.json()["batch_id"]

    active_after_draft = LocalStore.get_user_active_training_plan(runner_a)
    draft_after_draft = LocalStore.get_user_draft_training_plan(runner_a)
    assert active_after_draft is not None
    assert active_after_draft["id"] == ai_plan["id"]
    assert active_after_draft["title"] == "队员甲 · 上海马拉松 8周科学训练计划"
    assert draft_after_draft is not None
    assert draft_after_draft["id"] != ai_plan["id"]
    assert "上马赛中赛周训练计划" in draft_after_draft["title"]

    # 2. Rollback the draft batch -> draft is removed, active AI plan still intact
    r_rb_draft = client.post(
        f"/api/coach/plan/club-batches/{draft_batch_id}/rollback",
        json={"operator_uid": coach_uid},
    )
    assert r_rb_draft.status_code == 200
    assert LocalStore.get_user_draft_training_plan(runner_a) is None
    assert LocalStore.get_user_active_training_plan(runner_a)["title"] == "队员甲 · 上海马拉松 8周科学训练计划"

    # 3. Dispatch as_draft=False (direct publish) -> updates active plan, then rollback restores AI plan!
    r_pub = client.post(
        "/api/coach/plan/batch-assign-imported-week",
        json={
            "club_id": club_id,
            "operator_uid": coach_uid,
            "plan_title": parsed["plan_title"],
            "source_week_index": 2,
            "target_monday": "2026-11-02",
            "coach_review_note": parsed["coach_review_note"],
            "as_draft": False,
            "save_as_templates": False,
            "group_assignments": [
                {
                    "group_code": "男组",
                    "group_name": "上马男组",
                    "days": male_days,
                    "user_ids": [runner_a],
                }
            ],
        },
    )
    assert r_pub.status_code == 200
    pub_batch_id = r_pub.json()["batch_id"]
    assert "上马赛中赛周训练计划" in LocalStore.get_user_active_training_plan(runner_a)["title"]

    # Rollback the published batch -> restores "队员甲 · 上海马拉松 8周科学训练计划"!
    r_rb_pub = client.post(
        f"/api/coach/plan/club-batches/{pub_batch_id}/rollback",
        json={"operator_uid": coach_uid},
    )
    assert r_rb_pub.status_code == 200
    restored_active = LocalStore.get_user_active_training_plan(runner_a)
    assert restored_active["title"] == "队员甲 · 上海马拉松 8周科学训练计划"
    assert restored_active["schedule_data"]["weeks"][0]["days"][0]["title"] == "AI原计划轻松跑 10km"
    assert restored_active["schedule_data"]["weeks"][0]["days"][0]["completed"] is True


def test_parse_intensity_relative_dual_track_schedule():
    from utils.schedule_importer import PRESET_SCHEDULES, parse_weekly_schedule_text

    r_parse = client.post(
        "/api/coach/plan/import-weekly-schedule",
        json={"preset_id": "intensity_dual_track_w1"},
    )
    assert r_parse.status_code == 200
    data = r_parse.json()
    assert data["success"] is True
    parsed = data["parsed_schedule"]

    assert parsed["schedule_style"] == "intensity_relative"
    assert parsed["grouping_mode"] == "track_groups"
    assert parsed["source_week_index"] == 1
    assert "比赛周+训练周" in parsed["plan_title"]
    assert "比赛周建议" in parsed["week_description"]
    assert "泡腾片" in parsed["week_description"]

    groups = {g["group_code"]: g for g in parsed["groups"]}
    assert set(groups.keys()) == {"训练组", "比赛组"}

    # 训练组 checks (preset has 目标400 -> default reference MP = 4:00/km)
    tr_days = groups["训练组"]["days"]
    assert tr_days[0]["workout_type"] == "rest"
    for d in tr_days:
        assert "【本周周描述】" not in (d.get("description") or "")

    # Tue: 训练组配速日（小）：不低于10k，低于目标马配15-30s
    assert tr_days[1]["workout_type"] == "tempo_run"
    assert tr_days[1]["intensity_code"] == "小"
    assert tr_days[1]["distance_km"] == 10.0
    assert "10-12 km" in tr_days[1]["distance_display"]
    assert tr_days[1]["target_pace"] == "4:15-4:30/km"

    # Wed: 训练组强度日（中）：800m*8+6k，总距离不低于16k（必须不能误抓成6k）
    assert tr_days[2]["workout_type"] == "interval"
    assert tr_days[2]["intensity_code"] == "中"
    assert tr_days[2]["distance_km"] == 16.0
    assert "12.4km" in tr_days[2]["distance_display"]
    assert "800m 3:30-3:37/km" in tr_days[2]["target_pace"]

    # Thu: 轻松日（小）：不低于75min -> E配转距离范围
    assert tr_days[3]["workout_type"] == "easy_run"
    assert tr_days[3]["intensity_code"] == "小"
    assert "≥75min" in tr_days[3]["distance_display"]
    assert "14.8-" in tr_days[3]["distance_display"]
    assert "4:41-5:05/km" in tr_days[3]["target_pace"]

    # Fri: 动态调整日 jog@55min -> JOG配转距离范围
    assert tr_days[4]["workout_type"] == "easy_run"
    assert tr_days[4]["intensity_code"] == "调"
    assert "55min" in tr_days[4]["distance_display"]
    assert "10.2-11.2 km" in tr_days[4]["distance_display"]
    assert "4:55-5:25/km" in tr_days[4]["target_pace"]

    # Sun: 训练组配速日（中）：22-26k 渐快跑 60%低于8-15s + 40%低于5-8s或靠近马配
    assert tr_days[6]["workout_type"] == "long_run"
    assert tr_days[6]["intensity_code"] == "中"
    assert tr_days[6]["distance_km"] == 24.0
    assert "22-26 km" in tr_days[6]["distance_display"]
    assert tr_days[6]["target_pace"] == "前60% 4:08-4:15/km · 后40% 4:00-4:08/km"

    # 比赛组 checks
    rc_days = groups["比赛组"]["days"]
    assert rc_days[1]["workout_type"] == "easy_run"
    assert rc_days[1]["intensity_code"] == "小"
    assert "≤45min弹性" in rc_days[1]["distance_display"]
    assert rc_days[2]["workout_type"] == "rest"
    assert rc_days[3]["intensity_code"] == "调"
    assert rc_days[5]["intensity_code"] == "调"
    assert rc_days[6]["workout_type"] == "rest"

    # Also verify implicit multi-card splitting without [卡片] markers
    raw_no_markers = PRESET_SCHEDULES["intensity_dual_track_w1"]["raw_text"].replace("[卡片]\n", "")
    parsed_no_markers = parse_weekly_schedule_text(raw_no_markers)
    assert set(g["group_code"] for g in parsed_no_markers["groups"]) == {"训练组", "比赛组"}
    for idx in range(7):
        assert parsed_no_markers["groups"][0]["days"][idx]["title"] == tr_days[idx]["title"]
        assert parsed_no_markers["groups"][1]["days"][idx]["title"] == rc_days[idx]["title"]


def test_individualized_pace_and_distance_dispatch_with_week_description():
    from datetime import date, timedelta
    from utils.local_store import init_db, DB_PATH
    import sqlite3
    init_db()

    today_dt = date.today()
    next_mon = (today_dt - timedelta(days=today_dt.weekday())) + timedelta(days=7)
    next_sun = next_mon + timedelta(days=6)
    next_mon_iso = next_mon.isoformat()
    next_sun_iso = next_sun.isoformat()

    club_id = "test_dual_track_club"
    coach_uid = "test_dual_track_coach"
    runner_fast = "test_dual_runner_fast"
    runner_mid = "test_dual_runner_mid"
    runner_racer = "test_dual_runner_racer"

    LocalStore.upsert_profile(coach_uid, {"display_name": "主教练", "gender": "男"})
    LocalStore.upsert_profile(runner_fast, {"display_name": "四分配队员", "gender": "男"})
    LocalStore.upsert_profile(runner_mid, {"display_name": "五分配队员", "gender": "女"})
    LocalStore.upsert_profile(runner_racer, {"display_name": "参赛周队员", "gender": "男", "marathon_pb": "3:15:00"})

    # Reset any previous race plans for these test athletes
    with sqlite3.connect(DB_PATH) as conn:
        cur = conn.cursor()
        cur.execute("DELETE FROM race_plans WHERE user_id IN (?, ?, ?)", (runner_fast, runner_mid, runner_racer))
        cur.execute(
            "INSERT OR REPLACE INTO clubs (id, name, owner_id, invite_code, status) VALUES (?, ?, ?, ?, 'active')",
            (club_id, "双轨测试跑团", coach_uid, "DUAL01"),
        )
        for uid, role in ((coach_uid, "coach"), (runner_fast, "member"), (runner_mid, "member"), (runner_racer, "member")):
            cur.execute(
                "INSERT OR REPLACE INTO club_memberships (id, club_id, user_id, role, status, training_group) VALUES (?, ?, ?, ?, 'active', NULL)",
                (f"{club_id}_{uid}", club_id, uid, role),
            )
        conn.commit()

    # runner_fast target marathon 2:48:47 (MP = 4:00/km), far future race -> 训练组
    LocalStore.upsert_race_plan(runner_fast, {
        "name": "春季全马A标", "race_type": "marathon", "race_date": (today_dt + timedelta(days=90)).isoformat(),
        "target_time": "2:48:47", "priority": "A",
    })
    # runner_mid target marathon 3:31:00 (MP = 5:00/km), far future race -> 训练组
    LocalStore.upsert_race_plan(runner_mid, {
        "name": "春季全马B标", "race_type": "marathon", "race_date": (today_dt + timedelta(days=90)).isoformat(),
        "target_time": "3:31:00", "priority": "A",
    })
    # runner_racer has a race on next week's Sunday inside target week -> auto-matched 比赛组
    LocalStore.upsert_race_plan(runner_racer, {
        "name": "本周目标大赛", "race_type": "marathon", "race_date": next_sun_iso,
        "target_time": "3:10:00", "priority": "A",
    })

    r_parse = client.post(
        "/api/coach/plan/import-weekly-schedule",
        json={"preset_id": "intensity_dual_track_w1", "club_id": club_id, "operator_uid": coach_uid},
    )
    assert r_parse.status_code == 200
    body = r_parse.json()
    parsed = body["parsed_schedule"]
    rec_map = body["recommended_member_mapping"]
    pace_profiles = body["member_pace_profiles"]

    assert rec_map[runner_fast] == "训练组"
    assert rec_map[runner_mid] == "训练组"
    assert rec_map[runner_racer] == "比赛组"
    assert pace_profiles[runner_fast]["mp_str"] == "4:00/km"
    assert pace_profiles[runner_mid]["mp_str"] == "5:00/km"

    groups_map = {g["group_code"]: g for g in parsed["groups"]}
    r_assign = client.post(
        "/api/coach/plan/batch-assign-imported-week",
        json={
            "club_id": club_id,
            "operator_uid": coach_uid,
            "plan_title": parsed["plan_title"],
            "source_week_index": 1,
            "target_monday": next_mon_iso,
            "coach_review_note": parsed["coach_review_note"],
            "week_description": parsed["week_description"],
            "as_draft": False,
            "save_as_templates": True,
            "group_assignments": [
                {"group_code": "训练组", "group_name": "训练组", "days": groups_map["训练组"]["days"], "user_ids": [runner_fast, runner_mid]},
                {"group_code": "比赛组", "group_name": "比赛组", "days": groups_map["比赛组"]["days"], "user_ids": [runner_racer]},
            ],
        },
    )
    assert r_assign.status_code == 200
    assert r_assign.json()["total_assigned_count"] == 3

    p_fast = LocalStore.get_user_active_training_plan(runner_fast)
    p_mid = LocalStore.get_user_active_training_plan(runner_mid)
    p_racer = LocalStore.get_user_active_training_plan(runner_racer)

    wk_fast = [w for w in p_fast["schedule_data"]["weeks"] if w["days"][0]["date"] == next_mon_iso][0]
    wk_mid = [w for w in p_mid["schedule_data"]["weeks"] if w["days"][0]["date"] == next_mon_iso][0]
    wk_racer = [w for w in p_racer["schedule_data"]["weeks"] if w["days"][0]["date"] == next_mon_iso][0]

    assert "比赛周建议" in wk_fast["week_description"]
    assert "比赛周建议" in wk_racer["week_description"]
    # Compare personalized paces & time-to-distance conversion between 4:00 MP and 5:00 MP runners
    assert wk_fast["days"][1]["target_pace"] == "4:15-4:30/km"
    assert wk_mid["days"][1]["target_pace"] == "5:15-5:30/km"
    assert wk_fast["days"][6]["target_pace"] == "前60% 4:08-4:15/km · 后40% 4:00-4:08/km"
    assert wk_mid["days"][6]["target_pace"] == "前60% 5:08-5:15/km · 后40% 5:00-5:08/km"
    assert wk_fast["days"][3]["distance_km"] > wk_mid["days"][3]["distance_km"]
    assert "≥75min" in wk_mid["days"][3]["distance_display"]

    # Week description stays at the week header only and is NOT duplicated inside daily descriptions
    for d in wk_fast["days"]:
        assert "【本周周描述】" not in (d.get("description") or "")
    for d in wk_racer["days"]:
        assert "【本周周描述】" not in (d.get("description") or "")
    assert wk_racer["days"][1]["workout_type"] == "easy_run"
    assert "≤45min弹性" in wk_racer["days"][1]["distance_display"]

    # Verify coach inline pace override takes precedence on re-dispatch
    r_ov = client.post(
        "/api/coach/plan/batch-assign-imported-week",
        json={
            "club_id": club_id,
            "operator_uid": coach_uid,
            "plan_title": parsed["plan_title"],
            "source_week_index": 1,
            "target_monday": next_mon_iso,
            "week_description": parsed["week_description"],
            "member_pace_overrides": {runner_mid: "4:30"},
            "as_draft": False,
            "group_assignments": [
                {"group_code": "训练组", "group_name": "训练组", "days": groups_map["训练组"]["days"], "user_ids": [runner_mid]},
            ],
        },
    )
    assert r_ov.status_code == 200
    p_mid_ov = LocalStore.get_user_active_training_plan(runner_mid)
    wk_mid_ov = [w for w in p_mid_ov["schedule_data"]["weeks"] if w["days"][0]["date"] == next_mon_iso][0]
    assert wk_mid_ov["days"][1]["target_pace"] == "4:45-5:00/km"


def test_schedule_glossary_and_detected_terms():
    r_pre = client.get("/api/coach/plan/import-presets")
    assert r_pre.status_code == 200
    glossary = r_pre.json().get("glossary") or []
    assert len(glossary) >= 20
    cats = {item["category"] for item in glossary}
    assert {"intensity_and_day_type", "pace_and_zones", "symbols_and_metrics"}.issubset(cats)

    r_parse = client.post(
        "/api/coach/plan/import-weekly-schedule",
        json={"preset_id": "intensity_dual_track_w1"},
    )
    assert r_parse.status_code == 200
    detected_ids = {t["id"] for t in r_parse.json()["parsed_schedule"]["detected_terms"]}
    assert {"intensity_medium", "intensity_low", "slower_than_mp", "jog_pace", "interval_notation", "week_description"}.issubset(detected_ids)


def test_dynamic_training_level_overrides_historical_pb_and_draft_week_focus():
    """
    Verify that:
    1) An athlete's pace profile is computed from current dynamic training fitness
       (recent 42d/56d runs + watch VO2max + CTL/TSB), NOT inflated by an old historical marathon_pb.
    2) Saving as a draft on a runner with an existing multi-week active plan records
       `last_imported_week_index` and `draft_focus_week_index` on the newly imported week,
       while keeping `week_description` at the week level (not duplicated daily).
    """
    from datetime import date, timedelta
    from utils.local_store import init_db, DB_PATH
    import sqlite3

    init_db()
    today_dt = date.today()
    cur_mon = today_dt - timedelta(days=today_dt.weekday())
    next_mon = cur_mon + timedelta(days=7)
    next_mon_iso = next_mon.isoformat()

    club_id = "test_dynamic_fitness_club"
    coach_uid = "test_dyn_coach_01"
    runner_uid = "test_dyn_runner_01"

    LocalStore.upsert_profile(coach_uid, {"display_name": "动态配速教练", "gender": "男"})
    # Runner has fast historical PB (3:09:30 -> 4:29/km), plus resting/max HR & watch VO2max=48
    LocalStore.upsert_profile(runner_uid, {
        "display_name": "回归训练队员",
        "gender": "男",
        "marathon_pb": "3:09:30",
        "resting_heart_rate": 55,
        "max_heart_rate": 185,
        "vo2max": 48.0,
    })

    with sqlite3.connect(DB_PATH) as conn:
        cur = conn.cursor()
        cur.execute("DELETE FROM activities WHERE user_id = ?", (runner_uid,))
        cur.execute("DELETE FROM race_plans WHERE user_id = ?", (runner_uid,))
        cur.execute("DELETE FROM training_plans WHERE user_id = ?", (runner_uid,))
        cur.execute(
            "INSERT OR REPLACE INTO clubs (id, name, owner_id, invite_code, status) VALUES (?, ?, ?, ?, 'active')",
            (club_id, "动态跑力测试团", coach_uid, "DYNFIT"),
        )
        for uid, role in ((coach_uid, "coach"), (runner_uid, "member")):
            cur.execute(
                "INSERT OR REPLACE INTO club_memberships (id, club_id, user_id, role, status) VALUES (?, ?, ?, ?, 'active')",
                (f"{club_id}_{uid}", club_id, uid, role),
            )
        # Seed 8 recent easy runs over the past 28 days at ~6:00/km (10km in 3600s) and moderate HR 148
        for i in range(8):
            run_d = (today_dt - timedelta(days=3 + i * 3)).isoformat()
            cur.execute(
                """
                INSERT INTO activities (
                    id, user_id, name, sport_type, start_time, distance_meters,
                    moving_time_seconds, elapsed_time_seconds, average_heartrate, trimp
                ) VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?, ?)
                """,
                (
                    f"act_dyn_{i}",
                    runner_uid,
                    "有氧慢跑",
                    f"{run_d}T07:00:00",
                    10000.0,
                    3600,
                    3620,
                    148,
                    75.0,
                ),
            )
        conn.commit()

    # Give runner an existing 2-week active plan covering current week (W1) and far week (W2 = next+7d)
    w1_days = [
        {"day_index": i + 1, "date": (cur_mon + timedelta(days=i)).isoformat(), "workout_type": "easy_run", "title": "旧计划有氧", "distance_km": 8.0, "target_pace": "5:30/km", "completed": False}
        for i in range(7)
    ]
    w2_days = [
        {"day_index": i + 1, "date": (next_mon + timedelta(days=7 + i)).isoformat(), "workout_type": "easy_run", "title": "远期周", "distance_km": 8.0, "target_pace": "5:30/km", "completed": False}
        for i in range(7)
    ]
    LocalStore.upsert_training_plan({
        "user_id": runner_uid,
        "title": "原有跨周计划",
        "goal_type": "fitness_maintenance",
        "weeks_count": 2,
        "days_per_week": 5,
        "start_date": cur_mon.isoformat(),
        "end_date": (next_mon + timedelta(days=13)).isoformat(),
        "status": "active",
        "review_status": "published",
        "schedule_data": {"weeks": [{"week_index": 1, "days": w1_days}, {"week_index": 2, "days": w2_days}]},
    })

    r_parse = client.post(
        "/api/coach/plan/import-weekly-schedule",
        json={"preset_id": "intensity_dual_track_w1", "club_id": club_id, "operator_uid": coach_uid},
    )
    assert r_parse.status_code == 200
    body = r_parse.json()
    runner_prof = body["member_pace_profiles"][runner_uid]
    # Historical PB 3:09:30 = 269s/km (4:29/km). Dynamic training fitness should be slower (~320-360s/km), NOT 4:29/km!
    assert "当前训练水平" in runner_prof["source_label"]
    assert "全马PB" not in runner_prof["source_label"]
    assert runner_prof["mp_sec"] >= 300.0

    groups_map = {g["group_code"]: g for g in body["parsed_schedule"]["groups"]}
    r_draft = client.post(
        "/api/coach/plan/batch-assign-imported-week",
        json={
            "club_id": club_id,
            "operator_uid": coach_uid,
            "plan_title": body["parsed_schedule"]["plan_title"],
            "source_week_index": 1,
            "target_monday": next_mon_iso,
            "coach_review_note": body["parsed_schedule"]["coach_review_note"],
            "week_description": body["parsed_schedule"]["week_description"],
            "as_draft": True,
            "save_as_templates": False,
            "group_assignments": [
                {"group_code": "训练组", "group_name": "训练组", "days": groups_map["训练组"]["days"], "user_ids": [runner_uid]},
            ],
        },
    )
    assert r_draft.status_code == 200
    assert r_draft.json()["as_draft"] is True

    # Active plan remains untouched, draft plan focuses on the newly inserted middle week (W2 = next_mon_iso)
    act_after = LocalStore.get_user_active_training_plan(runner_uid, reconcile=False)
    assert act_after["title"] == "原有跨周计划"
    drf = LocalStore.get_user_draft_training_plan(runner_uid, reconcile=False)
    assert drf is not None
    assert drf["schedule_data"]["last_imported_week_index"] == 2
    assert drf["draft_focus_week_index"] == 2

    imported_wk = [w for w in drf["schedule_data"]["weeks"] if w["days"][0]["date"] == next_mon_iso][0]
    assert "当前训练水平" in (imported_wk.get("personalized_pace_source") or "")
    assert "比赛周建议" in (imported_wk.get("week_description") or "")
    for d in imported_wk["days"]:
        assert "【本周周描述】" not in (d.get("description") or "")
    # Tuesday workout (MP + 15-30s) must reflect dynamic slower pace (>= 5:15/km), NOT 4:44-4:59/km from PB
    tue_fast_pace = imported_wk["days"][1]["target_pace"]
    fast_min = int(tue_fast_pace.split(":")[0])
    assert fast_min >= 5


def test_imported_schedule_one_off_by_default_and_deduplicates_when_saved_as_template():
    """
    Verify that:
    1) By default (`save_as_templates` omitted or False), scanned/imported schedules
       are strictly one-off and do NOT pollute the coach's template library.
    2) When a coach explicitly opts to save as templates repeatedly for the same
       plan title & group, `save_coach_custom_template` updates in place / deduplicates
       so duplicate template cards never accumulate.
    """
    from datetime import date, timedelta
    from utils.local_store import init_db, DB_PATH
    import sqlite3

    init_db()
    today_dt = date.today()
    next_mon = (today_dt - timedelta(days=today_dt.weekday())) + timedelta(days=7)
    next_mon_iso = next_mon.isoformat()

    club_id = "test_tpl_dedup_club"
    coach_uid = "test_tpl_dedup_coach"
    runner_uid = "test_tpl_dedup_runner"

    LocalStore.upsert_profile(coach_uid, {"display_name": "去重模版教练", "gender": "男"})
    LocalStore.upsert_profile(runner_uid, {"display_name": "去重模版队员", "gender": "男"})
    with sqlite3.connect(DB_PATH) as conn:
        cur = conn.cursor()
        cur.execute("DELETE FROM coach_custom_templates WHERE creator_id = ?", (coach_uid,))
        cur.execute(
            "INSERT OR REPLACE INTO clubs (id, name, owner_id, invite_code, status) VALUES (?, ?, ?, ?, 'active')",
            (club_id, "模版防重跑团", coach_uid, "TPLDEDUP"),
        )
        cur.execute(
            "INSERT OR REPLACE INTO club_memberships (id, club_id, user_id, role, status) VALUES (?, ?, ?, 'coach', 'active')",
            (f"{club_id}_{coach_uid}", club_id, coach_uid),
        )
        cur.execute(
            "INSERT OR REPLACE INTO club_memberships (id, club_id, user_id, role, status) VALUES (?, ?, ?, 'member', 'active')",
            (f"{club_id}_{runner_uid}", club_id, runner_uid),
        )
        conn.commit()

    r_parse = client.post(
        "/api/coach/plan/import-weekly-schedule",
        json={"preset_id": "intensity_dual_track_w1", "club_id": club_id, "operator_uid": coach_uid},
    )
    assert r_parse.status_code == 200
    parsed = r_parse.json()["parsed_schedule"]
    groups_map = {g["group_code"]: g for g in parsed["groups"]}

    # 1. Default one-off import (save_as_templates omitted -> False): zero custom templates created
    r_oneoff = client.post(
        "/api/coach/plan/batch-assign-imported-week",
        json={
            "club_id": club_id,
            "operator_uid": coach_uid,
            "plan_title": parsed["plan_title"],
            "source_week_index": 1,
            "target_monday": next_mon_iso,
            "week_description": parsed["week_description"],
            "as_draft": True,
            "group_assignments": [
                {"group_code": "训练组", "group_name": "训练组", "days": groups_map["训练组"]["days"], "user_ids": [runner_uid]},
                {"group_code": "比赛组", "group_name": "比赛组", "days": groups_map["比赛组"]["days"], "user_ids": []},
            ],
        },
    )
    assert r_oneoff.status_code == 200
    assert r_oneoff.json()["saved_templates_count"] == 0

    r_tpls_0 = client.get(f"/api/coach/plan/templates?club_id={club_id}&operator_uid={coach_uid}")
    assert r_tpls_0.status_code == 200
    custom_0 = [t for t in r_tpls_0.json()["templates"] if t.get("is_custom")]
    assert len(custom_0) == 0

    # 2. Explicitly opt in to save as templates TWICE -> should stay 1 per group (2 total, zero duplicates)
    for _ in range(2):
        r_save = client.post(
            "/api/coach/plan/batch-assign-imported-week",
            json={
                "club_id": club_id,
                "operator_uid": coach_uid,
                "plan_title": parsed["plan_title"],
                "source_week_index": 1,
                "target_monday": next_mon_iso,
                "week_description": parsed["week_description"],
                "as_draft": True,
                "save_as_templates": True,
                "group_assignments": [
                    {"group_code": "训练组", "group_name": "训练组", "days": groups_map["训练组"]["days"], "user_ids": [runner_uid]},
                    {"group_code": "比赛组", "group_name": "比赛组", "days": groups_map["比赛组"]["days"], "user_ids": []},
                ],
            },
        )
        assert r_save.status_code == 200

    r_tpls_1 = client.get(f"/api/coach/plan/templates?club_id={club_id}&operator_uid={coach_uid}")
    assert r_tpls_1.status_code == 200
    custom_1 = [t for t in r_tpls_1.json()["templates"] if t.get("is_custom")]
    assert len(custom_1) == 2
    assert {t["group_code"] for t in custom_1} == {"训练组", "比赛组"}




