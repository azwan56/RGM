import os
import sqlite3
import sys
import time
import jwt
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from config import settings
from main import app
from utils.local_store import DB_PATH, LocalStore
from utils.points_engine import (
    get_ai_plan_points_cost,
    get_points_rules_spec,
    get_user_points_summary,
    refresh_user_point_balances,
)

assert DB_PATH.startswith("/tmp/") or "test" in os.path.basename(DB_PATH).lower(), (
    f"Unsafe DB_PATH for tests: {DB_PATH}"
)

client = TestClient(app)


def _super_admin_headers():
    token = jwt.encode(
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
    return {"Authorization": f"Bearer {token}"}


def _seed_points(uid: str, amount: int, tag: str):
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            INSERT INTO user_points_ledger (
                id, user_id, source_type, source_key, points, raw_score,
                event_date, title, formula_desc, meta_json, created_at, updated_at
            ) VALUES (?, ?, 'admin_adjust', ?, ?, ?, '2026-10-15', '测试补发', '测试补发', '{}', '2026-10-15T00:00:00+08:00', '2026-10-15T00:00:00+08:00')
            """,
            (tag, uid, tag, amount, float(amount)),
        )
        refresh_user_point_balances(conn, uid)
        conn.commit()


def test_admin_grant_club_creation_bypass_mandatory_500_points_and_refund_rollback():
    ts = int(time.time() * 1000)
    uid = f"pts_grant_u_{ts}"
    # Use garmin_connected=0 initially so watch_bind_welcome (+100) is not auto-added yet
    LocalStore.upsert_profile(uid, {"display_name": "特批新团长", "garmin_connected": 0})

    # Initially: 0 referrals, no bypass, 0 points -> blocked
    el0 = client.get(f"/api/team/creation-eligibility/{uid}").json()
    assert el0["admin_bypass_referral"] is False
    assert el0["referral_unlocked"] is False
    assert el0["can_create_club"] is False

    # Super Admin grants bypass -> 3-referral hurdle bypassed, sends notification
    grant_res = client.post(
        f"/api/admin/users/{uid}/club-creation-grant",
        json={"enabled": True, "reason": "线下活动合作跑团长"},
        headers=_super_admin_headers(),
    )
    assert grant_res.status_code == 200
    assert grant_res.json()["club_create_bypass_referral"] is True
    notifs = LocalStore.get_user_notifications(uid)
    assert any(n.get("type") == "club_creation_grant" for n in notifs)

    # Bypass granted, but 0 points -> still CANNOT create club (500 points is strictly non-waivable!)
    el1 = client.get(f"/api/team/creation-eligibility/{uid}").json()
    assert el1["admin_bypass_referral"] is True
    assert el1["referral_unlocked"] is True
    assert el1["points_sufficient"] is False
    assert el1["can_create_club"] is False
    fail_pts = client.post("/api/team/clubs", json={"owner_id": uid, "name": f"缺分团_{ts}"})
    assert fail_pts.status_code == 400
    assert "500" in fail_pts.json()["detail"]

    # Seed 600 points -> create club #1 succeeds, deducts 500 available_points, lifetime stays 600
    _seed_points(uid, 600, f"seed_gr_{ts}")
    ok1 = client.post(
        "/api/team/clubs",
        json={"owner_id": uid, "name": f"特批首团_{ts}", "invite_code": f"UP{ts % 10000:04d}"},
    )
    assert ok1.status_code == 200
    assert ok1.json()["points_spent"] == 500
    assert ok1.json()["available_points"] == 100
    assert get_user_points_summary(uid)["lifetime_points"] == 600

    # Top up another 500 (available = 600, lifetime = 1100), simulate duplicate invite_code failure -> auto refunds!
    _seed_points(uid, 500, f"seed_gr2_{ts}")
    dup_res = client.post(
        "/api/team/clubs",
        json={"owner_id": uid, "name": f"重复邀请码团_{ts}", "invite_code": f"UP{ts % 10000:04d}"},
    )
    assert dup_res.status_code == 400
    bal_after_refund = get_user_points_summary(uid)
    assert bal_after_refund["available_points"] == 600
    assert bal_after_refund["lifetime_points"] == 1100

    # Admin revokes bypass -> blocked again by referral gate
    rev_res = client.post(
        f"/api/admin/users/{uid}/club-creation-grant",
        json={"enabled": False, "reason": "回收资格"},
        headers=_super_admin_headers(),
    )
    assert rev_res.status_code == 200
    assert client.get(f"/api/team/creation-eligibility/{uid}").json()["admin_bypass_referral"] is False
    fail_rev = client.post("/api/team/clubs", json={"owner_id": uid, "name": f"撤销后尝试_{ts}"})
    assert fail_rev.status_code == 403


def test_ai_plan_spending_personal_and_club_batch_multipliers_and_free_templates():
    ts = int(time.time() * 1000)
    assert get_ai_plan_points_cost(4, False) == 100
    assert get_ai_plan_points_cost(6, False) == 150
    assert get_ai_plan_points_cost(8, False) == 200
    assert get_ai_plan_points_cost(12, False) == 250
    assert get_ai_plan_points_cost(12, True) == 500

    coach_uid = f"pt_coach_{ts}"
    a1_uid = f"pt_a1_{ts}"
    a2_uid = f"pt_a2_{ts}"
    a3_uid = f"pt_a3_{ts}"

    for uid, name in [(coach_uid, "消费教练"), (a1_uid, "消费队员1"), (a2_uid, "消费队员2"), (a3_uid, "消费队员3")]:
        LocalStore.upsert_profile(uid, {"display_name": name, "garmin_connected": 0, "marathon_pb": "03:30:00"})
        LocalStore.upsert_goal(uid, {"weekly_target": 50.0, "monthly_target": 200.0})

    # Seed athlete1 300 pts -> 8w plan costs 200 -> leaves 100, then 6w plan (150) fails 400!
    _seed_points(a1_uid, 300, f"seed_a1_{ts}")
    p8 = client.post(
        "/api/coach/plan/generate",
        json={"athlete_uid": a1_uid, "operator_uid": a1_uid, "weeks_count": 8, "use_fast_engine": True},
    )
    assert p8.status_code == 200
    assert p8.json()["points_spent"] == 200
    assert p8.json()["available_points"] == 100
    assert get_user_points_summary(a1_uid)["lifetime_points"] == 300

    p6_fail = client.post(
        "/api/coach/plan/generate",
        json={"athlete_uid": a1_uid, "operator_uid": a1_uid, "weeks_count": 6, "use_fast_engine": True},
    )
    assert p6_fail.status_code == 400
    assert "150" in p6_fail.json()["detail"]

    # Create club with coach + 1 unscheduled member first -> club batch costs 1x (4w = 100)
    club = LocalStore.create_club(owner_id=coach_uid, name=f"批量计费团_{ts}", city="上海")
    club_id = club["id"]
    LocalStore.join_club_by_id(a1_uid, club_id)  # already has active plan from p8!
    _seed_points(coach_uid, 600, f"seed_c_{ts}")

    # Only coach_uid has no active plan (only_without_plan=True -> 1 eligible -> 1x = 100 pts)
    b1 = client.post(
        "/api/coach/plan/club-batch-generate",
        json={"club_id": club_id, "operator_uid": coach_uid, "weeks": 4, "only_without_plan": True},
    )
    assert b1.status_code == 200
    assert b1.json()["generated_count"] == 1
    assert b1.json()["pricing_multiplier"] == 1
    assert b1.json()["points_spent"] == 100
    assert b1.json()["available_points"] == 500

    # Add a2 and a3 -> re-gen with only_without_plan=False -> >=2 eligible -> 2x ONCE (4w = 200 pts)!
    LocalStore.join_club_by_id(a2_uid, club_id)
    LocalStore.join_club_by_id(a3_uid, club_id)
    b2 = client.post(
        "/api/coach/plan/club-batch-generate",
        json={"club_id": club_id, "operator_uid": coach_uid, "weeks": 4, "only_without_plan": False},
    )
    assert b2.status_code == 200
    assert b2.json()["generated_count"] == 4
    assert b2.json()["pricing_multiplier"] == 2
    assert b2.json()["points_spent"] == 200
    assert b2.json()["available_points"] == 300
    assert get_user_points_summary(coach_uid)["lifetime_points"] == 600

    # Static template assignment MUST remain free (available_points stays 300)
    tpl_res = client.post(
        "/api/coach/plan/assign-template",
        json={
            "club_id": club_id,
            "operator_uid": coach_uid,
            "template_id": "group_b_sub330",
            "user_ids": [a1_uid, a2_uid],
            "apply_scope": "full_plan",
        },
    )
    assert tpl_res.status_code == 200
    assert get_user_points_summary(coach_uid)["available_points"] == 300

    # Rules spec exposes spend_rules
    spec = get_points_rules_spec()
    assert len(spec["spend_rules"]) >= 3
