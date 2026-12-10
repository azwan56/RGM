import pytest
import sqlite3
import os
import json
from datetime import date, timedelta
from utils.local_store import LocalStore, DB_PATH
from routers.coach import (
    generate_scientific_training_plan,
    get_user_training_plan,
    update_plan_workout_item,
    GenerateTrainingPlanRequest,
    UpdateWorkoutRequest,
    generate_fallback_training_plan
)

@pytest.fixture(autouse=True)
def setup_test_runner():
    """Sets up a test athlete with real biometrics and historical activities."""
    uid = "u_test_plan_athlete"
    LocalStore.upsert_profile(uid, {
        "email": "athlete_plan_test@example.com",
        "display_name": "测试先锋跑者",
        "gender": "female",
        "date_of_birth": "1974-05-12", # 52 years old (Masters 50+)
        "vo2max": 53.5,
        "marathon_pb": 11520, # 3:12:00
        "half_pb": 5400, # 1:30:00
        "max_heart_rate": 185,
        "resting_heart_rate": 52
    })

    # Add 12-18 months of activities
    today = date.today()
    with sqlite3.connect(DB_PATH) as conn:
        cursor = conn.cursor()
        # Clean previous test activities
        cursor.execute("DELETE FROM activities WHERE user_id = ?", (uid,))
        cursor.execute("DELETE FROM training_plans WHERE user_id = ?", (uid,))
        cursor.execute("DELETE FROM race_plans WHERE user_id = ?", (uid,))
        cursor.execute("DELETE FROM user_points_ledger WHERE user_id = ?", (uid,))
        cursor.execute(
            """
            INSERT INTO user_points_ledger (
                id, user_id, source_type, source_key, points, raw_score,
                event_date, title, formula_desc, meta_json, created_at, updated_at
            ) VALUES ('seed_tp_u', ?, 'admin_adjust', 'seed_tp_u', 1000, 1000.0, '2026-10-15', '测试积分', '测试积分', '{}', '2026-10-15T00:00:00+08:00', '2026-10-15T00:00:00+08:00')
            """,
            (uid,),
        )
        
        # Insert a long run 30km from 3 months ago
        d1 = (today - timedelta(days=90)).isoformat()
        cursor.execute("""
            INSERT INTO activities (id, user_id, name, sport_type, start_time, distance_meters, moving_time_seconds, avg_pace_str, elevation_gain_meters, average_heartrate, trimp)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (f"act_test_1_{uid}", uid, "长距离 30km 有氧拉练", "running", f"{d1}T07:00:00", 30100, 9600, "5:18 /km", 120, 150, 220))

        # Insert a half marathon race from 6 months ago
        d2 = (today - timedelta(days=180)).isoformat()
        cursor.execute("""
            INSERT INTO activities (id, user_id, name, sport_type, start_time, distance_meters, moving_time_seconds, avg_pace_str, elevation_gain_meters, average_heartrate, trimp)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (f"act_test_2_{uid}", uid, "春季半程马拉松", "running", f"{d2}T08:00:00", 21100, 5460, "4:18 /km", 60, 168, 185))

        # Insert a trail run with elevation
        d3 = (today - timedelta(days=60)).isoformat()
        cursor.execute("""
            INSERT INTO activities (id, user_id, name, sport_type, start_time, distance_meters, moving_time_seconds, avg_pace_str, elevation_gain_meters, average_heartrate, trimp)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (f"act_test_3_{uid}", uid, "佘山越野爬坡拉练", "running", f"{d3}T06:30:00", 22000, 7800, "5:54 /km", 650, 152, 195))

        from utils.points_engine import refresh_user_point_balances
        refresh_user_point_balances(conn, uid)
        conn.commit()

    yield uid


def test_extract_runner_race_history(setup_test_runner):
    uid = setup_test_runner
    hist = LocalStore.extract_runner_race_history(uid, days=540)

    assert hist["total_activities_count"] >= 3
    assert hist["max_single_distance_km"] >= 30.0
    assert hist["long_runs_count"] >= 3
    assert len(hist["recent_races"]) >= 1
    assert any("半程马拉松" in r["name"] for r in hist["recent_races"])
    assert len(hist["trail_climbing_runs"]) >= 1


def test_generate_race_prep_training_plan(setup_test_runner):
    uid = setup_test_runner
    req = GenerateTrainingPlanRequest(
        athlete_uid=uid,
        goal_type="race_prep",
        target_race_name="上海马拉松",
        target_time="3:09:30",
        race_type="marathon",
        weeks_count=8,
        days_per_week=4,
        preferred_long_run_day="Sunday",
        operator_uid=uid
    )

    res = generate_scientific_training_plan(req)
    assert res["success"] is True
    plan = res["plan"]
    assert plan["id"].startswith("plan_")
    assert plan["goal_type"] == "race_prep"
    assert plan["status"] == "active"
    assert plan["weeks_count"] == 8

    sched = plan["schedule_data"]
    assert "weeks" in sched
    assert len(sched["weeks"]) == 8

    # Check week 1 and week 8 structure
    w1 = sched["weeks"][0]
    assert "days" in w1
    assert len(w1["days"]) == 7
    assert w1["weekly_mileage_km"] > 0

    # Check Sunday long run exists
    sunday_w1 = w1["days"][-1]
    assert sunday_w1["workout_type"] == "long_run"
    assert sunday_w1["distance_km"] >= 15.0


def test_generate_fitness_maintenance_training_plan(setup_test_runner):
    uid = setup_test_runner
    req = GenerateTrainingPlanRequest(
        athlete_uid=uid,
        goal_type="fitness_maintenance",
        maintenance_focus="trail_climbing",
        weeks_count=4,
        days_per_week=4,
        operator_uid=uid
    )

    res = generate_scientific_training_plan(req)
    assert res["success"] is True
    plan = res["plan"]
    assert plan["goal_type"] == "fitness_maintenance"
    assert plan["maintenance_focus"] == "trail_climbing"
    sched = plan["schedule_data"]
    assert len(sched["weeks"]) == 4


def test_collaborative_workout_editing(setup_test_runner):
    uid = setup_test_runner
    coach_uid = "u_coach_test_specialist"

    # 1. Generate plan
    gen_req = GenerateTrainingPlanRequest(
        athlete_uid=uid,
        goal_type="race_prep",
        target_race_name="上海马拉松",
        target_time="3:09:30",
        weeks_count=4,
        days_per_week=4,
        operator_uid=uid
    )
    gen_res = generate_scientific_training_plan(gen_req)
    plan_id = gen_res["plan"]["id"]

    # 2. Coach modifies Week 1, Day 1 (Tuesday Easy Run -> 12km, new target pace, adds coach notes)
    patch_req = UpdateWorkoutRequest(
        week_index=1,
        day_index=1, # Tuesday (0 is Monday, 1 is Tuesday)
        distance_km=12.5,
        target_pace="5:15 - 5:25 /km",
        coach_notes="教练建议：近期TSB处于黄金适应期，本次有氧跑距离提升至 12.5km，注意压稳心率不超过142bpm！",
        completed=True,
        operator_uid=coach_uid
    )
    patch_res = update_plan_workout_item(plan_id, patch_req)
    assert patch_res["success"] is True

    updated_plan = patch_res["plan"]
    sched = updated_plan["schedule_data"]
    tue_day = sched["weeks"][0]["days"][1]
    assert tue_day["distance_km"] == 12.5
    assert tue_day["target_pace"] == "5:15 - 5:25 /km"
    assert "教练建议" in tue_day["coach_notes"]
    assert tue_day["completed"] is True
    assert tue_day["last_modified_by"] == coach_uid

    # 3. Retrieve user plan and verify persistence
    get_res = get_user_training_plan(uid)
    active_plan = get_res["active_plan"]
    assert active_plan["id"] == plan_id
    day_retrieved = active_plan["schedule_data"]["weeks"][0]["days"][1]
    assert day_retrieved["distance_km"] == 12.5
    assert day_retrieved["completed"] is True


def test_integrate_scheduled_race_into_plan(setup_test_runner):
    uid = setup_test_runner

    # 1. Register a race on Saturday of current week (e.g. 武功山 50K C 类模拟拉练赛)
    today = date.today()
    start_monday = today - timedelta(days=today.weekday())
    sat_date = (start_monday + timedelta(days=5)).isoformat()
    sun_date = (start_monday + timedelta(days=6)).isoformat()

    LocalStore.upsert_race_plan(uid, {
        "name": "武功山 50K",
        "race_type": "越野跑 50K",
        "race_date": sat_date,
        "priority": 3,
        "target_time": "9:00:00"
    })

    # 2. Generate training plan
    req = GenerateTrainingPlanRequest(
        athlete_uid=uid,
        goal_type="fitness_maintenance",
        maintenance_focus="trail_climbing",
        weeks_count=4,
        days_per_week=4,
        operator_uid=uid
    )
    res = generate_scientific_training_plan(req)
    assert res["success"] is True
    plan = res["plan"]
    sched = plan["schedule_data"]

    # 3. Check Week 1 Saturday (Race Day)
    w1 = sched["weeks"][0]
    sat_workout = w1["days"][5]
    assert sat_workout["date"] == sat_date
    assert sat_workout["workout_type"] == "race"
    assert "武功山" in sat_workout["title"]
    assert "C 标" in sat_workout["title"]
    assert sat_workout["distance_km"] == 50.0

    # 4. Check Week 1 Sunday (Post-race day: MUST be rest, NOT 21km long run!)
    sun_workout = w1["days"][6]
    assert sun_workout["date"] == sun_date
    assert sun_workout["workout_type"] == "rest"
    assert sun_workout["distance_km"] == 0.0
    assert "超量恢复" in sun_workout["title"] or "休整" in sun_workout["title"]

    # 5. Check Week 1 Title and Phase
    assert "武功山" in w1["week_title"]
    assert "实战比赛周" in w1["phase"]


def test_ended_race_plan_hidden_from_training_page_and_coach_context(setup_test_runner):
    """Verify plans ended in a past calendar week are hidden on Training page & AI Coach context, while current-week plans stay active."""
    from fastapi.testclient import TestClient
    from main import app
    from utils.local_store import get_beijing_today
    from routers.coach import _build_athlete_coach_dialog_context

    uid = setup_test_runner
    today = get_beijing_today()
    current_monday = today - timedelta(days=today.weekday())
    last_monday = current_monday - timedelta(days=7)
    last_sunday = current_monday - timedelta(days=1)
    this_sunday = current_monday + timedelta(days=6)

    # Completed race from last week; no upcoming race target
    LocalStore.upsert_race_plan(uid, {
        "name": "清迈 160",
        "race_type": "越野跑",
        "race_date": (last_sunday - timedelta(days=1)).isoformat(),
        "status": "completed",
        "priority": 1,
    })

    ended_days = [
        {
            "day_of_week": wd,
            "date": (last_monday + timedelta(days=idx)).isoformat(),
            "workout_type": "rest" if idx == 0 else "easy_run",
            "title": "恢复休息" if idx == 0 else "赛周轻松跑",
            "distance_km": 0.0 if idx == 0 else 6.0,
            "completed": False,
        }
        for idx, wd in enumerate(["周一", "周二", "周三", "周四", "周五", "周六", "周日"])
    ]
    ended_plan_id = "plan_test_ended_last_week"
    LocalStore.upsert_training_plan({
        "id": ended_plan_id,
        "user_id": uid,
        "title": "清迈 160 4周赛前冲刺计划",
        "goal_type": "race_prep",
        "target_race_name": "清迈 160",
        "target_date": (last_sunday - timedelta(days=1)).isoformat(),
        "start_date": last_monday.isoformat(),
        "end_date": last_sunday.isoformat(),
        "weeks_count": 1,
        "status": "active",
        "schedule_data": {"weeks": [{"week_index": 1, "phase": "减量比赛周", "days": ended_days}]},
    })

    client = TestClient(app)
    res = client.get(f"/api/coach/plan/user/{uid}")
    assert res.status_code == 200
    body = res.json()
    assert body["active_plan"] is None
    assert body["ended_plan"] is not None
    assert body["ended_plan"]["id"] == ended_plan_id
    assert body["ended_plan"]["is_plan_ended"] is True
    assert body["upcoming_races"] == []

    # AI Coach dialog context & today's workout must also treat ended plan as inactive
    ctx = _build_athlete_coach_dialog_context(uid)
    assert ctx["plan_status"]["has_plan"] is False
    assert LocalStore.get_today_workout(uid) is None
    assert LocalStore.get_user_onboarding_status(uid)["details"]["has_any_plan"] is True

    # Now activate a current-week plan ending this Sunday >= today -> still active
    active_days = [
        {
            "day_of_week": wd,
            "date": (current_monday + timedelta(days=idx)).isoformat(),
            "workout_type": "easy_run",
            "title": "有氧巩固跑",
            "distance_km": 8.0,
            "completed": False,
        }
        for idx, wd in enumerate(["周一", "周二", "周三", "周四", "周五", "周六", "周日"])
    ]
    active_plan_id = "plan_test_active_this_week"
    LocalStore.upsert_training_plan({
        "id": active_plan_id,
        "user_id": uid,
        "title": "日常有氧进阶 4周计划",
        "goal_type": "fitness_maintenance",
        "start_date": current_monday.isoformat(),
        "end_date": this_sunday.isoformat(),
        "weeks_count": 1,
        "status": "active",
        "schedule_data": {"weeks": [{"week_index": 1, "phase": "基础筑底", "days": active_days}]},
    })

    res2 = client.get(f"/api/coach/plan/user/{uid}")
    assert res2.status_code == 200
    body2 = res2.json()
    assert body2["active_plan"] is not None
    assert body2["active_plan"]["id"] == active_plan_id
    assert body2["active_plan"]["is_plan_ended"] is False
    assert body2["ended_plan"] is None


