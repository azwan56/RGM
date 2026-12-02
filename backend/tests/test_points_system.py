import os
import sqlite3
import time
from datetime import datetime, timedelta
from unittest.mock import patch

import jwt
import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("RGM_DB_PATH", "/tmp/rgm_verify_points_default.db")

from config import settings
from main import app
from utils.local_store import DB_PATH, LocalStore, init_db
from utils.points_engine import (
    get_points_leaderboard,
    get_points_start_date,
    get_user_points_summary,
    init_points_schema,
    merge_user_points_ledger,
    recalculate_user_points,
    round_half_up_points,
    sync_activity_points,
    sync_race_bonus_for_race,
    sync_watch_bind_welcome_bonus,
)
from utils.race_squad_store import (
    create_race_squad,
    ensure_race_hub_schema,
    join_race_squad,
)
from utils.security import reset_rate_limits

assert os.path.basename(os.path.abspath(DB_PATH)) != "rgm.db" or "/tmp/" in os.path.abspath(
    DB_PATH
), f"Unsafe DB_PATH for tests: {DB_PATH}"


def _make_user_jwt(uid: str) -> str:
    return jwt.encode(
        {
            "sub": uid,
            "uid": uid,
            "aud": "authenticated",
            "exp": int(time.time()) + 3600,
            "iat": int(time.time()),
        },
        settings.SUPABASE_JWT_SECRET,
        algorithm="HS256",
    )


def _make_super_admin_jwt() -> str:
    return jwt.encode(
        {
            "sub": "rgm_super_admin",
            "is_super_admin": True,
            "aud": "authenticated",
            "exp": int(time.time()) + 3600,
            "iat": int(time.time()),
        },
        settings.SUPABASE_JWT_SECRET,
        algorithm="HS256",
    )


def _insert_activity(
    act_id: str,
    uid: str,
    start_time: str,
    distance_m: float,
    elev_m: float = 0.0,
    sport_type: str = "running",
    exclude_mode: str = "normal",
    name: str = "日常跑步",
):
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO activities (
                id, user_id, name, sport_type, start_time,
                distance_meters, moving_time_seconds, avg_pace_str,
                elevation_gain_meters, exclude_mode
            ) VALUES (?, ?, ?, ?, ?, ?, 3600, '5:00 /km', ?, ?)
            """,
            (act_id, uid, name, sport_type, start_time, distance_m, elev_m, exclude_mode),
        )
        conn.commit()


@pytest.fixture(autouse=True)
def _setup_db():
    reset_rate_limits()
    init_db()
    with sqlite3.connect(DB_PATH) as conn:
        init_points_schema(conn.cursor())
        ensure_race_hub_schema(conn)
        conn.commit()
    yield
    reset_rate_limits()


client = TestClient(app)


def test_half_up_rounding_and_trail_formula():
    assert round_half_up_points(14.8) == 15
    assert round_half_up_points(10.5) == 11
    assert round_half_up_points(10.4) == 10
    assert round_half_up_points(27.1) == 27
    assert round_half_up_points(25.5) == 26
    assert round_half_up_points(14.8 + 1230.0 / 100.0) == 27


def test_daily_run_trail_cutoff_resync_and_exclusion_revocation(monkeypatch):
    monkeypatch.setenv("RGM_POINTS_START_DATE", "2026-10-01")
    assert get_points_start_date() == "2026-10-01"

    ts = int(time.time() * 1000)
    uid = f"u_pts_daily_{ts}"
    LocalStore.upsert_profile(uid, {"display_name": "积分跑者", "garmin_connected": 1, "garmin_email": "runner@garmin.test"})

    # Watch bind +100 once
    sync_watch_bind_welcome_bonus(uid)

    # Pre-cutoff run -> 0 points
    _insert_activity(f"act_old_{ts}", uid, "2026-09-30T07:00:00", 10500, elev_m=0)
    # 10.5 km road run -> 11 pts
    _insert_activity(f"act_105_{ts}", uid, "2026-10-02T07:00:00", 10500, elev_m=0)
    # 10.4 km road run -> 10 pts
    _insert_activity(f"act_104_{ts}", uid, "2026-10-03T07:00:00", 10400, elev_m=0)
    # 14.8 km + 1230 m trail run -> 14.8 + 12.3 = 27.1 -> 27 pts
    _insert_activity(f"act_trl_{ts}", uid, "2026-10-04T07:00:00", 14800, elev_m=1230, sport_type="trail_running")
    # Cycling activity -> 0 pts
    _insert_activity(f"act_cyc_{ts}", uid, "2026-10-05T07:00:00", 40000, elev_m=500, sport_type="cycling")
    # Manual activity id prefix -> 0 pts
    _insert_activity(f"manual_{ts}", uid, "2026-10-06T07:00:00", 10000, elev_m=0, sport_type="running")

    res = recalculate_user_points(uid)
    # 100 (watch) + 11 + 10 + 27 = 148
    assert res["lifetime_points"] == 148, res

    # Idempotent re-sync updates distance cleanly without duplicate ledger rows
    _insert_activity(f"act_104_{ts}", uid, "2026-10-03T07:00:00", 14800, elev_m=0)
    sync_activity_points(uid, f"act_104_{ts}")
    summary_up = get_user_points_summary(uid)
    # 10.4 -> 14.8 (15) => +5 delta => 153
    assert summary_up["lifetime_points"] == 153

    # Excluding activity revokes its points
    LocalStore.set_activity_exclude_mode(uid, f"act_trl_{ts}", "excluded")
    summary_ex = get_user_points_summary(uid)
    assert summary_ex["lifetime_points"] == 153 - 27

    # Deleting activity row + recalculating revokes its points
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("DELETE FROM activities WHERE id = ?", (f"act_105_{ts}",))
        conn.commit()
    summary_del = recalculate_user_points(uid)
    assert summary_del["lifetime_points"] == 153 - 27 - 11


def test_double_credit_road_and_trail_races_and_anti_abuse(monkeypatch):
    monkeypatch.setenv("RGM_POINTS_START_DATE", "2026-01-01")
    ts = int(time.time() * 1000)
    uid = f"u_pts_race_{ts}"
    LocalStore.upsert_profile(uid, {"display_name": "参赛大神", "coros_connected": 1, "coros_account": "coros_hero"})

    # 1. Eligible road distances: 10K (+10), Half (+21), Full (+42)
    sq_10k = create_race_squad(
        race_name=f"2026 测试10K路跑_{ts}",
        race_date="2026-05-10",
        race_category="10k",
        race_distance_km=10.0,
        status="active",
    )["id"]
    sq_fm = create_race_squad(
        race_name=f"2026 测试全马_{ts}",
        race_date="2026-09-20",
        race_category="marathon",
        race_distance_km=42.195,
        status="active",
    )["id"]
    sq_trail = create_race_squad(
        race_name=f"2026 莫干山32.5K越野赛_{ts}",
        race_date="2026-08-08",
        race_category="trail",
        race_distance_km=32.5,
        status="active",
    )["id"]

    # Join squads as of spring 2026 before their auto_close_at
    with patch("utils.race_squad_store.get_bj_now", return_value=datetime(2026, 4, 1, 10, 0, 0)):
        join_race_squad(sq_10k, uid, sync_race_plan=True)
        join_race_squad(sq_fm, uid, sync_race_plan=False)
        join_race_squad(sq_trail, uid, sync_race_plan=True)

    _insert_activity(f"act_r10k_{ts}", uid, "2026-05-10T08:00:00", 10200, elev_m=20)
    plans = LocalStore.get_race_plans(uid)
    plan_10k = next(p for p in plans if "测试10K路跑" in p["name"])
    LocalStore.update_race_completion(uid=uid, race_id=plan_10k["id"], status="completed", finish_time="0:42:10")
    sync_race_bonus_for_race(uid=uid, race_plan_id=plan_10k["id"])

    # Half marathon (+21) via race_plan + watch run
    hm_id = f"race_hm_{ts}"
    LocalStore.upsert_race_plan(uid, {"id": hm_id, "name": f"2026 测试半马_{ts}", "race_type": "半马", "race_date": "2026-06-14"})
    _insert_activity(f"act_rhm_{ts}", uid, "2026-06-14T07:00:00", 21200, elev_m=50)
    LocalStore.update_race_completion(uid=uid, race_id=hm_id, status="completed", finish_time="1:35:00")
    sync_race_bonus_for_race(uid=uid, race_plan_id=hm_id)

    # Full marathon watch activity
    _insert_activity(f"act_rfm_{ts}", uid, "2026-09-20T07:30:00", 42400, elev_m=80)

    # 2. Non-standard road distances (5K, 15K) -> NO race_finish_bonus
    p5_id = f"race_5k_{ts}"
    LocalStore.upsert_race_plan(uid, {"id": p5_id, "name": f"2026 测试5K欢乐跑_{ts}", "race_type": "5K", "race_date": "2026-07-01"})
    _insert_activity(f"act_r5k_{ts}", uid, "2026-07-01T07:30:00", 5000)
    LocalStore.update_race_completion(uid=uid, race_id=p5_id, status="completed", finish_time="0:22:00")
    sync_race_bonus_for_race(uid=uid, race_plan_id=p5_id)

    p15_id = f"race_15k_{ts}"
    LocalStore.upsert_race_plan(uid, {"id": p15_id, "name": f"2026 测试15K路跑_{ts}", "race_type": "15K", "race_date": "2026-07-15"})
    _insert_activity(f"act_r15k_{ts}", uid, "2026-07-15T07:30:00", 15000)
    LocalStore.update_race_completion(uid=uid, race_id=p15_id, status="completed", finish_time="1:08:00")
    sync_race_bonus_for_race(uid=uid, race_plan_id=p15_id)

    # 3. Trail race: official 32.5 km (-> +33 bonus) + watch trail activity 32.8km + 1850m (-> 51.3 -> 51 daily)
    _insert_activity(
        f"act_rtrl_{ts}",
        uid,
        "2026-08-08T06:00:00",
        32800,
        elev_m=1850,
        sport_type="trail_running",
    )

    # 4. Anti-abuse: manual completion WITHOUT watch activity -> NO bonus
    ghost_id = f"race_ghost_{ts}"
    LocalStore.upsert_race_plan(uid, {"id": ghost_id, "name": f"2026 虚假全马打卡_{ts}", "race_type": "全马", "race_date": "2026-04-05"})
    LocalStore.update_race_completion(uid=uid, race_id=ghost_id, status="completed", finish_time="2:59:00")
    sync_race_bonus_for_race(uid=uid, race_plan_id=ghost_id)

    res = recalculate_user_points(uid)
    summary = get_user_points_summary(uid, limit=100)
    race_entries = [e for e in summary["entries"] if e["source_type"] == "race_finish_bonus"]
    run_entries = [e for e in summary["entries"] if e["source_type"] == "run_activity"]

    # Bonus expected: 10 (10K) + 21 (Half) + 42 (Full) + 33 (Trail 32.5->33) = 106
    assert sum(int(e["points"]) for e in race_entries) == 106, race_entries
    # Daily run expected: 10 (10.2) + 21 (21.2) + 42 (42.4) + 5 (5.0) + 15 (15.0) + 51 (32.8+18.5) = 144
    assert sum(int(e["points"]) for e in run_entries) == 144, run_entries
    # Total = 100 (watch bind) + 144 (runs) + 106 (race bonuses) = 350
    assert res["lifetime_points"] == 350


def test_watch_bind_once_per_lifetime_survives_unbind_rebind(monkeypatch):
    monkeypatch.setenv("RGM_POINTS_START_DATE", "2026-01-01")
    ts = int(time.time() * 1000)
    uid = f"u_watch_life_{ts}"
    LocalStore.upsert_profile(uid, {"display_name": "换表跑友", "garmin_connected": 1, "garmin_email": "watch1@test.com"})
    sync_watch_bind_welcome_bonus(uid)
    assert recalculate_user_points(uid)["lifetime_points"] == 100

    # Unbind all watch flags -> +100 NEVER revoked!
    LocalStore.upsert_profile(
        uid,
        {"garmin_connected": 0, "garmin_email": "", "coros_connected": 0, "coros_account": ""},
    )
    assert recalculate_user_points(uid)["lifetime_points"] == 100

    # Rebind another watch brand -> NEVER duplicated (still +100)!
    LocalStore.upsert_profile(uid, {"coros_connected": 1, "coros_account": "new_coros_99"})
    sync_watch_bind_welcome_bonus(uid)
    assert recalculate_user_points(uid)["lifetime_points"] == 100


def test_critique_points_mentor_coach_owner_only_once_and_revoke_on_delete(monkeypatch):
    monkeypatch.setenv("RGM_POINTS_START_DATE", "2026-01-01")
    ts = int(time.time() * 1000)
    owner = f"u_crit_owner_{ts}"
    coach = f"u_crit_coach_{ts}"
    peer = f"u_crit_peer_{ts}"
    member = f"u_crit_member_{ts}"

    for u, name in [(owner, "团长"), (coach, "教练"), (peer, "路人队友"), (member, "队员")]:
        LocalStore.upsert_profile(u, {"display_name": name})

    club = LocalStore.create_club(owner, f"点评积分跑团_{ts}", "点评测试", city="上海")
    club_id = club["id"]
    for u in (coach, peer, member):
        LocalStore.join_club_by_id(u, club_id, privacy_consent=True)
    LocalStore.update_member_role(club_id, coach, "coach")

    today = (datetime.utcnow() + timedelta(hours=8)).strftime("%Y-%m-%d")
    act_id = f"act_crit_{ts}"
    _insert_activity(act_id, member, f"{today}T07:00:00", 12000)

    # 1. Member self-comment = 0
    LocalStore.add_activity_comment(act_id, member, "队员", "", "自己打卡很累")
    assert recalculate_user_points(member)["lifetime_points"] == 12

    # 2. Random peer comment = 0
    LocalStore.add_activity_comment(act_id, peer, "路人队友", "", "加油路过点赞")
    assert recalculate_user_points(peer)["lifetime_points"] == 0

    # 3. Coach comments twice on same activity -> ONLY +1 once
    c1 = LocalStore.add_activity_comment(act_id, coach, "教练", "", "心率控制不错，注意后程步频")
    c2 = LocalStore.add_activity_comment(act_id, coach, "教练", "", "补充：明天安排E跑恢复")
    assert get_user_points_summary(coach)["lifetime_points"] == 1

    # 4. Deleting one comment keeps +1 while remaining qualifying comment exists;
    # deleting the last comment revokes +1 for (reviewer, activity_id)
    assert LocalStore.delete_activity_comment(c1["id"], coach) is True
    assert get_user_points_summary(coach)["lifetime_points"] == 1
    assert LocalStore.delete_activity_comment(c2["id"], coach) is True
    assert get_user_points_summary(coach)["lifetime_points"] == 0

    # 5. Club owner posts training plan week summary for member -> +1 once per plan week
    plan_id = f"plan_crit_{ts}"
    LocalStore.upsert_training_plan(
        {
            "id": plan_id,
            "user_id": member,
            "title": "测试周课表",
            "status": "active",
            "schedule_data": {"weeks": [{"week_index": 1, "start_date": today, "workouts": []}]},
        },
        skip_backup=True,
    )
    LocalStore.update_training_plan_week_summary(
        plan_id,
        1,
        {"coach_weekly_diagnosis": "本周有氧跑量达标，周末LSD执行到位。"},
        owner,
    )
    LocalStore.update_training_plan_week_summary(
        plan_id,
        1,
        {"coach_weekly_diagnosis": "更新：下周加两组间歇。"},
        owner,
    )
    assert get_user_points_summary(owner)["lifetime_points"] == 1


def test_merge_user_profiles_dedups_ledger_and_club_platform_leaderboards(monkeypatch):
    monkeypatch.setenv("RGM_POINTS_START_DATE", "2024-01-01")
    ts = int(time.time() * 1000)
    old_uid = f"u_wx_old_{ts}"
    main_uid = f"u_main_tgt_{ts}"
    rival_uid = f"u_rival_{ts}"

    LocalStore.upsert_profile(old_uid, {"display_name": "微信账号", "apple_watch_connected": 1})
    LocalStore.upsert_profile(main_uid, {"display_name": "主账号跑者", "garmin_connected": 1})
    LocalStore.upsert_profile(rival_uid, {"display_name": "榜单对手", "coros_connected": 1})

    # Guest/demo profiles never earn points
    LocalStore.upsert_profile("runner_001", {"display_name": "游客", "garmin_connected": 1})
    sync_watch_bind_welcome_bonus("runner_001")
    assert get_user_points_summary("runner_001")["lifetime_points"] == 0

    sync_watch_bind_welcome_bonus(old_uid)
    sync_watch_bind_welcome_bonus(main_uid)
    sync_watch_bind_welcome_bonus(rival_uid)

    # Same month & previous year runs for leaderboard slicing
    now_bj = datetime.utcnow() + timedelta(hours=8)
    this_month_str = now_bj.strftime("%Y-%m-%dT07:00:00")
    last_year_str = f"{now_bj.year - 1}-05-10T07:00:00"

    _insert_activity(f"act_g1_{ts}", old_uid, this_month_str, 15000)
    _insert_activity(f"act_m1_{ts}", main_uid, this_month_str, 20000)
    _insert_activity(f"act_r_old_{ts}", rival_uid, last_year_str, 50000)

    recalculate_user_points(old_uid)
    recalculate_user_points(main_uid)
    recalculate_user_points(rival_uid)

    # Merge old_uid into main_uid -> watch_bind (+100) MUST NOT double-count!
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            "UPDATE activities SET user_id = ? WHERE user_id = ?",
            (main_uid, old_uid),
        )
        merge_res = merge_user_points_ledger(conn, old_uid, main_uid)
        conn.commit()
    assert merge_res["lifetime_points"] >= 100

    main_pts = recalculate_user_points(main_uid)["lifetime_points"]
    # 100 (watch once) + 15 + 20 = 135
    assert main_pts == 135

    # Club leaderboard includes only club members; platform excludes non-members in club scope
    club = LocalStore.create_club(main_uid, f"积分榜单跑团_{ts}", "积分榜测试", city="上海")
    club_lb = get_points_leaderboard(scope="club", club_id=club["id"], time_range="all")
    assert [e["user_id"] for e in club_lb["leaderboard"]] == [main_uid]

    # time_range=month vs all: rival only had last-year run (plus watch bind today)
    plat_month = get_points_leaderboard(scope="platform", time_range="month")
    plat_all = get_points_leaderboard(scope="platform", time_range="all")
    m_main = next(e for e in plat_month["leaderboard"] if e["user_id"] == main_uid)
    m_rival = next(e for e in plat_month["leaderboard"] if e["user_id"] == rival_uid)
    a_rival = next(e for e in plat_all["leaderboard"] if e["user_id"] == rival_uid)
    assert m_main["points"] > m_rival["points"]
    assert a_rival["points"] >= m_rival["points"] + 50


def test_points_endpoints_strict_auth_idor_and_public_rules(monkeypatch):
    ts = int(time.time() * 1000)
    alice = f"u_pts_alice_{ts}"
    bob = f"u_pts_bob_{ts}"
    LocalStore.upsert_profile(alice, {"display_name": "Alice"})
    LocalStore.upsert_profile(bob, {"display_name": "Bob"})
    org = LocalStore.create_organization(
        name=f"Bob私有校友会_{ts}",
        invite_code=f"PTSORG{ts % 10000}",
        description="私有大群",
        owner_id=bob,
    )
    club = LocalStore.create_club(bob, f"Bob私人跑团_{ts}", "仅团员可见积分榜", city="北京")
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("UPDATE clubs SET org_id = ? WHERE id = ?", (org["id"], club["id"]))
        conn.commit()

    # Public rules route remains open in strict auth mode
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setenv("RGM_STRICT_AUTH", "1")

    rules_res = client.get("/api/points/rules")
    assert rules_res.status_code == 200
    assert "rules" in rules_res.json()

    # Unauthenticated private points routes MUST return 401/403
    assert client.get("/api/points/me").status_code in (401, 403)
    assert client.get(f"/api/points/summary/{alice}").status_code in (401, 403)
    assert client.get("/api/points/leaderboard").status_code in (401, 403)
    assert client.post(f"/api/points/recalculate/{alice}").status_code in (401, 403)
    assert client.post("/api/points/admin/backfill").status_code in (401, 403)

    alice_headers = {"Authorization": f"Bearer {_make_user_jwt(alice)}"}
    sa_headers = {"Authorization": f"Bearer {_make_super_admin_jwt()}"}

    # Alice accessing own points works
    assert client.get("/api/points/me", headers=alice_headers).status_code == 200
    assert client.get(f"/api/points/summary/{alice}", headers=alice_headers).status_code == 200
    assert client.post(f"/api/points/recalculate/{alice}", headers=alice_headers).status_code == 200

    # Cross-user IDOR blocked with 403
    assert client.get(f"/api/points/me?user_id={bob}", headers=alice_headers).status_code == 403
    assert client.get("/api/points/me", headers={**alice_headers, "x-user-id": bob}).status_code == 403
    assert client.get(f"/api/points/summary/{bob}", headers=alice_headers).status_code == 403
    assert client.post(f"/api/points/recalculate/{bob}", headers=alice_headers).status_code == 403

    # Unauthorized cross-org club leaderboard blocked with 403
    assert (
        client.get(f"/api/points/leaderboard?scope=club&club_id={club['id']}", headers=alice_headers).status_code
        == 403
    )

    # Admin backfill rejects regular user (403), accepts Super Admin (200)
    assert client.post("/api/points/admin/backfill", headers=alice_headers).status_code == 403
    assert client.post("/api/points/admin/backfill", headers=sa_headers).status_code == 200
