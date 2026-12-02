import os
import sqlite3
import sys
import time
from datetime import datetime, timedelta
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from main import app
from utils.local_store import DB_PATH, LocalStore

assert DB_PATH.startswith("/tmp/") or "test" in os.path.basename(DB_PATH).lower(), (
    f"Unsafe DB_PATH for tests: {DB_PATH}"
)

client = TestClient(app)


def _insert_act(
    act_id: str,
    uid: str,
    start_time: str,
    distance_m: float,
    moving_sec: int,
    sport_type: str = "running",
    name: str = "跑步记录",
):
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO activities (
                id, user_id, name, sport_type, start_time,
                distance_meters, moving_time_seconds, elevation_gain_meters,
                average_heartrate, exclude_mode
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 20.0, 145, 'normal')
            """,
            (act_id, uid, name, sport_type, start_time, distance_m, moving_sec),
        )
        conn.commit()


def test_slow_pace_over_9min_excluded_in_club_and_org_only_not_personal():
    ts = int(time.time() * 1000)
    owner_uid = f"sp_owner_{ts}"
    runner_uid = f"sp_runner_{ts}"
    today = datetime.now().strftime("%Y-%m-%d")

    LocalStore.upsert_profile(owner_uid, {"display_name": "战报团长", "garmin_connected": 1})
    LocalStore.upsert_profile(runner_uid, {"display_name": "配速队员", "garmin_connected": 1})
    LocalStore.upsert_goal(runner_uid, {"weekly_target": 40.0, "monthly_target": 160.0})

    org_res = LocalStore.create_organization(
        name=f"大群配速测试_{ts}",
        owner_id=owner_uid,
        invite_code=f"ORGP{ts % 10000:04d}",
    )
    org_id = org_res["id"]

    club = LocalStore.create_club(
        owner_id=owner_uid,
        name=f"分团配速测试_{ts}",
        city="上海",
        org_id=org_id,
    )
    club_id = club["id"]
    LocalStore.join_organization(user_id=runner_uid, org_id=org_id, skip_code_check=True)
    LocalStore.join_club_by_id(runner_uid, club_id)

    # 1) Normal road run: 10km in 50min (5:00 /km = 300 s/km)
    _insert_act(f"act_fast_{ts}", runner_uid, f"{today}T07:00:00", 10000.0, 3000, "running", "标准路跑")
    # 2) Boundary exact 9:00 /km: 10km in 90min (540 s/km -> strictly NOT > 540, kept!)
    _insert_act(f"act_eq9_{ts}", runner_uid, f"{today}T08:30:00", 10000.0, 5400, "running", "临界9分配")
    # 3) Slow activity > 9:00 /km: 10km in 95min (9:30 /km = 570 s/km -> excluded in exclude_pace / exclude_all!)
    _insert_act(f"act_slow_{ts}", runner_uid, f"{today}T10:30:00", 10000.0, 5700, "running", "溜达慢跑")
    # 4) Trail run: 10km in 70min (7:00 /km)
    _insert_act(f"act_trail_{ts}", runner_uid, f"{today}T14:00:00", 10000.0, 4200, "trail_running", "越野拉练")

    # Club report: include -> all 40 km
    rep_inc = LocalStore.get_club_periodic_report(club_id, "week", trail_mode="include", member_scope="all")
    assert rep_inc["total_distance_km"] == 40.0
    assert rep_inc["slow_activities_count"] == 1
    assert rep_inc["slow_distance_km"] == 10.0

    # Club report: exclude_pace -> total distance keeps all 40 km, avg pace uses 20km (fast 3000s + eq9 5400s = 8400s / 20km = 420s = 7'00")
    rep_ep = LocalStore.get_club_periodic_report(club_id, "week", trail_mode="exclude_pace", member_scope="all")
    assert rep_ep["total_distance_km"] == 40.0
    assert rep_ep["avg_pace_str"] == "7:00 /km"

    # Club report: exclude_all -> distance & pace both exclude trail AND >9:00/km -> 20 km (fast + eq9), 7'00" pace
    rep_ea = LocalStore.get_club_periodic_report(club_id, "week", trail_mode="exclude_all", member_scope="all")
    assert rep_ea["total_distance_km"] == 20.0
    assert rep_ea["avg_pace_str"] == "7:00 /km"

    # Org report: exclude_all also excludes >9:00/km
    org_rep = LocalStore.get_org_periodic_report(org_id, operator_uid=owner_uid, period_type="week", trail_mode="exclude_all")
    assert org_rep["summary"]["total_distance_km"] == 20.0

    # Personal report: exclude_all MUST NOT exclude slow 9:30/km road run (keeps 30 km, excludes only trail!)
    pers_rep = LocalStore.get_user_periodic_report(runner_uid, "week", trail_mode="exclude_all")
    assert pers_rep["total_distance_km"] == 30.0

    # Startup captain notification idempotency check
    LocalStore.notify_captains_report_rule_update()
    n2 = LocalStore.notify_captains_report_rule_update()
    assert n2 == 0
    notifs = LocalStore.get_user_notifications(owner_uid)
    rule_notifs = [n for n in notifs if n.get("type") == "report_rule_update_9min"]
    assert len(rule_notifs) == 1


def test_globally_unique_primary_club_cooldowns_and_pk_report_scopes():
    ts = int(time.time() * 1000)
    owner1 = f"pc_owner1_{ts}"
    owner2 = f"pc_owner2_{ts}"
    runner = f"pc_runner_{ts}"
    today = datetime.now().strftime("%Y-%m-%d")

    for uid, name in [(owner1, "一团长"), (owner2, "二团长"), (runner, "双团跑友")]:
        LocalStore.upsert_profile(uid, {"display_name": name, "garmin_connected": 1})
        LocalStore.upsert_goal(uid, {"weekly_target": 20.0, "monthly_target": 80.0})

    org = LocalStore.create_organization(
        name=f"PK大群_{ts}",
        owner_id=owner1,
        invite_code=f"PKOG{ts % 10000:04d}",
    )
    org_id = org["id"]
    LocalStore.join_organization(user_id=owner2, org_id=org_id, skip_code_check=True)
    LocalStore.join_organization(user_id=runner, org_id=org_id, skip_code_check=True)

    c1 = LocalStore.create_club(owner_id=owner1, name=f"A分团_{ts}", city="上海", org_id=org_id)
    c2 = LocalStore.create_club(owner_id=owner2, name=f"B分团_{ts}", city="上海", org_id=org_id)

    # Runner joins C1 first -> auto-assigned primary = C1
    LocalStore.join_club_by_id(runner, c1["id"])
    st0 = LocalStore.get_primary_club_status(runner)
    assert st0["primary_club_id"] == c1["id"]
    assert st0["switch_count"] == 0
    assert st0["can_switch"] is True

    # Runner also joins C2 -> primary stays C1
    LocalStore.join_club_by_id(runner, c2["id"])
    assert LocalStore.get_primary_club_status(runner)["primary_club_id"] == c1["id"]

    # Runner logs 15km run
    _insert_act(f"act_pk_{ts}", runner, f"{today}T06:00:00", 15000.0, 4500, "running", "晨跑15K")

    # Club B default report ("primary_only"): excludes runner because runner's primary club is C1
    rep_b_prim = client.get(f"/api/team/{c2['id']}/reports?operator_uid={owner2}&period_type=week").json()
    assert rep_b_prim["member_scope"] == "primary_only"
    assert rep_b_prim["total_distance_km"] == 0.0
    assert rep_b_prim["total_members_count"] == 1  # only owner2

    # Club B "all" scope: includes runner's 15km
    rep_b_all = client.get(f"/api/team/{c2['id']}/reports?operator_uid={owner2}&period_type=week&member_scope=all").json()
    assert rep_b_all["member_scope"] == "all"
    assert rep_b_all["total_distance_km"] == 15.0
    assert rep_b_all["total_members_count"] == 2

    # Org PK rankings: A has 15km (runner primary), B has 0km (runner not counted in B)
    org_pk = LocalStore.get_org_periodic_report(org_id, operator_uid=owner1, period_type="week")
    by_id = {x["club_id"]: x for x in org_pk["sub_club_rankings"]}
    assert by_id[c1["id"]]["total_distance_km"] == 15.0
    assert by_id[c1["id"]]["primary_member_count"] == 2
    assert by_id[c2["id"]]["total_distance_km"] == 0.0
    assert by_id[c2["id"]]["primary_member_count"] == 1
    assert by_id[c2["id"]]["total_club_member_count"] == 2

    # 1st active switch (C1 -> C2): succeeds immediately, sets switch_count=1, enters 7-day cooldown
    sw1 = client.put("/api/team/primary-club", json={"user_id": runner, "club_id": c2["id"]})
    assert sw1.status_code == 200
    st1 = sw1.json()
    assert st1["primary_club_id"] == c2["id"]
    assert st1["switch_count"] == 1
    assert st1["can_switch"] is False
    assert st1["cooldown_days_remaining"] >= 6

    # Immediate re-switch back to C1 is blocked (400 cooldown)
    sw_blocked = client.put("/api/team/primary-club", json={"user_id": runner, "club_id": c1["id"]})
    assert sw_blocked.status_code == 400
    assert "7" in sw_blocked.json()["detail"] or "冷却" in sw_blocked.json()["detail"]

    # Simulate 8 days passed -> 2nd active switch succeeds and sets switch_count=2, entering 30-day cooldown
    past_8d = (datetime.now() - timedelta(days=8)).strftime("%Y-%m-%dT%H:%M:%S+08:00")
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("UPDATE profiles SET primary_club_switched_at = ? WHERE id = ?", (past_8d, runner))
        conn.commit()
    sw2 = client.put("/api/team/primary-club", json={"user_id": runner, "club_id": c1["id"]})
    assert sw2.status_code == 200
    assert sw2.json()["switch_count"] == 2
    assert sw2.json()["cooldown_days_remaining"] >= 29

    # Auto-reassign without consuming cooldown if primary club C1 removes runner
    LocalStore.remove_club_member(c1["id"], runner, operator_uid=owner1)
    st_after_leave = LocalStore.get_primary_club_status(runner)
    assert st_after_leave["primary_club_id"] == c2["id"]
    assert st_after_leave["switch_count"] == 2
