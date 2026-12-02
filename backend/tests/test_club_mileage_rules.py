import os
import sqlite3
import sys
import time
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from main import app
from utils.local_store import DB_PATH, LocalStore

assert DB_PATH.startswith("/tmp/") or "test" in os.path.basename(DB_PATH).lower(), (
    f"Unsafe DB_PATH for tests: {DB_PATH}"
)

client = TestClient(app)


def _insert_run(uid: str, start_time: str, distance_meters: float, act_id: str) -> None:
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            INSERT INTO activities (
                id, user_id, name, sport_type, start_time,
                distance_meters, moving_time_seconds, elapsed_time_seconds
            )
            VALUES (?, ?, '测试打卡跑', 'running', ?, ?, 3600, 3600)
            """,
            (act_id, uid, start_time, distance_meters),
        )
        conn.commit()


def test_mileage_rule_owner_only_member_self_rounding_and_zero_rates():
    ts = int(time.time() * 1000)
    owner_uid = f"mr_owner_{ts}"
    coach_uid = f"mr_coach_{ts}"
    ma_uid = f"mr_a_{ts}"
    mb_uid = f"mr_b_{ts}"
    mc_uid = f"mr_c_{ts}"

    for uid, name in (
        (owner_uid, "规则团长"),
        (coach_uid, "带班教练"),
        (ma_uid, "未完成队员A"),
        (mb_uid, "超额队员B"),
        (mc_uid, "刚好达标队员C"),
    ):
        LocalStore.upsert_profile(uid, {"display_name": name, "garmin_connected": 1})

    club = LocalStore.create_club(owner_id=owner_uid, name=f"月跑量规则测试团_{ts}", city="上海")
    club_id = club["id"]
    for uid in (coach_uid, ma_uid, mb_uid, mc_uid):
        LocalStore.join_club_by_id(uid, club_id)
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            "UPDATE club_memberships SET role = 'coach' WHERE club_id = ? AND user_id = ?",
            (club_id, coach_uid),
        )
        conn.commit()

    # 1. Strict Club-Owner-Only enforcement (member, coach, non-owner super_admin all get 403)
    for forbidden_uid in (ma_uid, coach_uid, "super_admin"):
        r_cfg = client.put(
            f"/api/team/{club_id}/mileage-rule/config",
            json={"operator_uid": forbidden_uid, "enabled": True},
        )
        assert r_cfg.status_code == 403
        r_exec = client.post(
            f"/api/team/{club_id}/mileage-rule/execute",
            json={"operator_uid": forbidden_uid, "ym": "2026-11"},
        )
        assert r_exec.status_code == 403
        r_exp = client.get(f"/api/team/{club_id}/mileage-rule/export?operator_uid={forbidden_uid}&ym=2026-11")
        assert r_exp.status_code == 403

    # 2. Club Owner configures member_self mode with x=3.5 (shortfall), y=1.5 (excess)
    cfg_res = client.put(
        f"/api/team/{club_id}/mileage-rule/config",
        json={
            "operator_uid": owner_uid,
            "enabled": True,
            "target_mode": "member_self",
            "shortfall_rate_x": 3.5,
            "excess_rate_y": 1.5,
            "member_scope": "all",
            "compensation_note": "未完每km补3.5元，超额每km奖1.5元，均四舍五入",
        },
    )
    assert cfg_res.status_code == 200
    assert cfg_res.json()["rule"]["shortfall_rate_x"] == 3.5

    # Members set their own monthly targets for 2026-11
    for uid, tgt in ((ma_uid, 100), (mb_uid, 100), (mc_uid, 100)):
        t_res = client.post(
            f"/api/team/{club_id}/mileage-rule/my-target",
            json={"user_id": uid, "ym": "2026-11", "target_km": tgt},
        )
        assert t_res.status_code == 200
        assert t_res.json()["target"]["target_km"] == 100

    # Seed activities in 2026-11 testing ROUND_HALF_UP boundary values
    _insert_run(ma_uid, "2026-11-10T07:00:00", 84500.0, f"act_ma_{ts}")   # 84.5 -> 85km ->缺15 -> 15*3.5=52.5 -> 53元
    _insert_run(mb_uid, "2026-11-12T07:00:00", 115400.0, f"act_mb_{ts}")  # 115.4 -> 115km ->超15 -> 15*1.5=22.5 -> 23元
    _insert_run(mc_uid, "2026-11-15T07:00:00", 99600.0, f"act_mc_{ts}")   # 99.6 -> 100km ->刚好达标 -> 0元

    # Live preview check before execution
    ov = client.get(f"/api/team/{club_id}/mileage-rule/overview?operator_uid={coach_uid}&ym=2026-11").json()
    assert ov["viewer_is_owner"] is False
    items_by_uid = {it["user_id"]: it for it in ov["live_preview"]["items"]}
    assert items_by_uid[ma_uid]["actual_km"] == 85
    assert items_by_uid[ma_uid]["shortfall_km"] == 15
    assert items_by_uid[ma_uid]["shortfall_yuan"] == 53
    assert items_by_uid[mb_uid]["actual_km"] == 115
    assert items_by_uid[mb_uid]["excess_km"] == 15
    assert items_by_uid[mb_uid]["excess_yuan"] == 23
    assert items_by_uid[mc_uid]["actual_km"] == 100
    assert items_by_uid[mc_uid]["result_type"] == "exact"

    # 3. Captain executes monthly settlement -> persists, sends notification, and locks self-targets
    exec_res = client.post(
        f"/api/team/{club_id}/mileage-rule/execute",
        json={"operator_uid": owner_uid, "ym": "2026-11", "notify_members": True},
    )
    assert exec_res.status_code == 200
    run = exec_res.json()["executed_run"]
    assert run["total_shortfall_yuan"] == 53
    assert run["total_excess_yuan"] == 23

    ma_notifs = LocalStore.get_user_notifications(ma_uid)
    assert any(n.get("type") == "club_mileage_rule_settled" for n in ma_notifs)

    locked_res = client.post(
        f"/api/team/{club_id}/mileage-rule/my-target",
        json={"user_id": ma_uid, "ym": "2026-11", "target_km": 50},
    )
    assert locked_res.status_code == 400

    # Coach cannot mark settlement items; Owner marks Member A settled
    ma_item = next(it for it in run["items"] if it["user_id"] == ma_uid)
    assert client.post(
        f"/api/team/{club_id}/mileage-rule/settlements/{ma_item['id']}/mark",
        json={"operator_uid": coach_uid, "status": "settled"},
    ).status_code == 403

    mark_res = client.post(
        f"/api/team/{club_id}/mileage-rule/settlements/{ma_item['id']}/mark",
        json={"operator_uid": owner_uid, "status": "settled", "note": "已微信转入团费"},
    )
    assert mark_res.status_code == 200
    assert mark_res.json()["item"]["settlement_status"] == "settled"

    csv_res = client.get(f"/api/team/{club_id}/mileage-rule/export?operator_uid={owner_uid}&ym=2026-11")
    assert csv_res.status_code == 200
    assert "未完成队员A,队员自设,100,84.5,85,未完成目标,15,53,0,0,已结清" in csv_res.text

    # 4. club_fixed mode with x=2, y=0 (2026-10)
    _insert_run(ma_uid, "2026-10-08T07:00:00", 100000.0, f"act_ma_oct_{ts}")  #缺20 * 2 = 40
    _insert_run(mb_uid, "2026-10-09T07:00:00", 150000.0, f"act_mb_oct_{ts}")  #超30 * 0 = 0
    assert client.put(
        f"/api/team/{club_id}/mileage-rule/config",
        json={
            "operator_uid": owner_uid,
            "enabled": True,
            "target_mode": "club_fixed",
            "fixed_target_km": 120,
            "shortfall_rate_x": 2,
            "excess_rate_y": 0,
        },
    ).status_code == 200

    # Under club_fixed, member cannot set self target
    assert client.post(
        f"/api/team/{club_id}/mileage-rule/my-target",
        json={"user_id": ma_uid, "ym": "2026-10", "target_km": 80},
    ).status_code == 400

    oct_exec = client.post(
        f"/api/team/{club_id}/mileage-rule/execute",
        json={"operator_uid": owner_uid, "ym": "2026-10", "notify_members": False},
    ).json()["executed_run"]
    oct_map = {it["user_id"]: it for it in oct_exec["items"]}
    assert oct_map[ma_uid]["shortfall_yuan"] == 40
    assert oct_map[mb_uid]["excess_km"] == 30
    assert oct_map[mb_uid]["excess_yuan"] == 0

    # 5. club_fixed mode with x=0, y=5 (2026-09)
    _insert_run(ma_uid, "2026-09-08T07:00:00", 90000.0, f"act_ma_sep_{ts}")   #缺30 * 0 = 0
    _insert_run(mb_uid, "2026-09-09T07:00:00", 130000.0, f"act_mb_sep_{ts}")  #超10 * 5 = 50
    assert client.put(
        f"/api/team/{club_id}/mileage-rule/config",
        json={"operator_uid": owner_uid, "shortfall_rate_x": 0, "excess_rate_y": 5},
    ).status_code == 200
    sep_exec = client.post(
        f"/api/team/{club_id}/mileage-rule/execute",
        json={"operator_uid": owner_uid, "ym": "2026-09", "notify_members": False},
    ).json()["executed_run"]
    sep_map = {it["user_id"]: it for it in sep_exec["items"]}
    assert sep_map[ma_uid]["shortfall_km"] == 30
    assert sep_map[ma_uid]["shortfall_yuan"] == 0
    assert sep_map[mb_uid]["excess_yuan"] == 50


def test_mileage_rule_cap_amounts():
    ts = int(time.time() * 1000) + 1
    owner_uid = f"mrc_owner_{ts}"
    ma_uid = f"mrc_a_{ts}"
    mb_uid = f"mrc_b_{ts}"

    for uid, name in (
        (owner_uid, "封顶团长"),
        (ma_uid, "未完成封顶A"),
        (mb_uid, "超额封顶B"),
    ):
        LocalStore.upsert_profile(uid, {"display_name": name, "garmin_connected": 1})

    club = LocalStore.create_club(owner_id=owner_uid, name=f"封顶规则测试团_{ts}", city="上海")
    club_id = club["id"]
    LocalStore.join_club_by_id(ma_uid, club_id)
    LocalStore.join_club_by_id(mb_uid, club_id)

    # Negative cap values must be rejected with HTTP 400
    assert client.put(
        f"/api/team/{club_id}/mileage-rule/config",
        json={"operator_uid": owner_uid, "shortfall_cap_yuan": -10},
    ).status_code == 400
    assert client.put(
        f"/api/team/{club_id}/mileage-rule/config",
        json={"operator_uid": owner_uid, "excess_cap_yuan": -1},
    ).status_code == 400

    # Set caps: shortfall_cap_yuan=30, excess_cap_yuan=15
    cfg_res = client.put(
        f"/api/team/{club_id}/mileage-rule/config",
        json={
            "operator_uid": owner_uid,
            "enabled": True,
            "target_mode": "club_fixed",
            "fixed_target_km": 100,
            "shortfall_rate_x": 3.5,
            "excess_rate_y": 2.3,
            "shortfall_cap_yuan": 30,
            "excess_cap_yuan": 15,
            "trail_mode": "include",
        },
    )
    assert cfg_res.status_code == 200
    saved_rule = cfg_res.json()["rule"]
    assert saved_rule["shortfall_cap_yuan"] == 30
    assert saved_rule["excess_cap_yuan"] == 15

    # 2026-08: A=84.5km (rounds to 85 -> 15*3.5=52.5->53, capped to 30), B=110km (10*2.3=23, capped to 15)
    _insert_run(owner_uid, "2026-08-05T07:00:00", 100000.0, f"act_cap_own_aug_{ts}")
    _insert_run(ma_uid, "2026-08-06T07:00:00", 84500.0, f"act_cap_ma_aug_{ts}")
    _insert_run(mb_uid, "2026-08-07T07:00:00", 110000.0, f"act_cap_mb_aug_{ts}")

    preview_res = client.get(f"/api/team/{club_id}/mileage-rule/overview?user_id={owner_uid}&ym=2026-08")
    assert preview_res.status_code == 200
    preview_map = {it["user_id"]: it for it in preview_res.json()["live_preview"]["items"]}
    assert preview_map[ma_uid]["shortfall_yuan"] == 30
    assert preview_map[ma_uid]["shortfall_capped"] is True
    assert preview_map[mb_uid]["excess_yuan"] == 15
    assert preview_map[mb_uid]["excess_capped"] is True

    exec_res = client.post(
        f"/api/team/{club_id}/mileage-rule/execute",
        json={"operator_uid": owner_uid, "ym": "2026-08", "notify_members": True},
    )
    assert exec_res.status_code == 200
    run = exec_res.json()["executed_run"]
    assert run["shortfall_cap_yuan"] == 30
    assert run["excess_cap_yuan"] == 15
    assert run["total_shortfall_yuan"] == 30
    assert run["total_excess_yuan"] == 15
    run_map = {it["user_id"]: it for it in run["items"]}
    assert run_map[ma_uid]["shortfall_yuan"] == 30
    assert run_map[mb_uid]["excess_yuan"] == 15

    with sqlite3.connect(DB_PATH) as conn:
        notifs_a = conn.execute(
            "SELECT content FROM system_notifications WHERE user_id = ? ORDER BY created_at DESC",
            (ma_uid,),
        ).fetchall()
        notifs_b = conn.execute(
            "SELECT content FROM system_notifications WHERE user_id = ? ORDER BY created_at DESC",
            (mb_uid,),
        ).fetchall()
    assert any("封顶 30 元" in row[0] for row in notifs_a)
    assert any("封顶 15 元" in row[0] for row in notifs_b)

    # Reset caps to 0 (uncapped) and verify 2026-07 amounts remain uncapped (53 & 23)
    assert client.put(
        f"/api/team/{club_id}/mileage-rule/config",
        json={"operator_uid": owner_uid, "shortfall_cap_yuan": 0, "excess_cap_yuan": 0},
    ).status_code == 200
    _insert_run(owner_uid, "2026-07-05T07:00:00", 100000.0, f"act_cap_own_jul_{ts}")
    _insert_run(ma_uid, "2026-07-06T07:00:00", 84500.0, f"act_cap_ma_jul_{ts}")
    _insert_run(mb_uid, "2026-07-07T07:00:00", 110000.0, f"act_cap_mb_jul_{ts}")

    jul_res = client.get(f"/api/team/{club_id}/mileage-rule/overview?user_id={owner_uid}&ym=2026-07")
    assert jul_res.status_code == 200
    jul_map = {it["user_id"]: it for it in jul_res.json()["live_preview"]["items"]}
    assert jul_map[ma_uid]["shortfall_yuan"] == 53
    assert jul_map[ma_uid]["shortfall_capped"] is False
    assert jul_map[mb_uid]["excess_yuan"] == 23
    assert jul_map[mb_uid]["excess_capped"] is False

