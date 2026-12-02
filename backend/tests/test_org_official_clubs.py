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


def test_org_official_clubs_pk_and_mandatory_primary_rule():
    ts = int(time.time() * 1000)
    org_admin_uid = f"ooc_admin_{ts}"
    runner1_uid = f"ooc_r1_{ts}"  # belongs to org, clubs A (official), C (non-official), D (indep)
    runner2_uid = f"ooc_r2_{ts}"  # belongs to org, clubs C (non-official) & D (indep) only initially
    outsider_uid = f"ooc_out_{ts}"  # not in org, belongs to independent club D

    for uid, name in (
        (org_admin_uid, "大群主理人"),
        (runner1_uid, "官方双团跑友"),
        (runner2_uid, "未进官方团跑友"),
        (outsider_uid, "群外自由跑友"),
    ):
        LocalStore.upsert_profile(uid, {"display_name": name, "garmin_connected": 1})

    org = LocalStore.create_organization(
        name=f"官方跑团测试大群_{ts}",
        invite_code=f"OOC{ts % 100000}",
        owner_id=org_admin_uid,
        join_mode="free",
    )
    org_id = org["id"]
    LocalStore.join_organization(user_id=runner1_uid, org_id=org_id, skip_code_check=True)
    LocalStore.join_organization(user_id=runner2_uid, org_id=org_id, skip_code_check=True)

    club_a = LocalStore.create_club(owner_id=org_admin_uid, name=f"官方一团A_{ts}", city="上海", org_id=org_id)
    club_b = LocalStore.create_club(owner_id=org_admin_uid, name=f"官方二团B_{ts}", city="上海", org_id=org_id)
    club_c = LocalStore.create_club(owner_id=org_admin_uid, name=f"非官方分团C_{ts}", city="上海", org_id=org_id)
    club_d = LocalStore.create_club(owner_id=outsider_uid, name=f"独立跑团D_{ts}", city="上海")

    cid_a, cid_b, cid_c, cid_d = club_a["id"], club_b["id"], club_c["id"], club_d["id"]

    # Join memberships BEFORE designating official clubs:
    # runner1 joins C first (so initial auto-primary is C), then A and D
    LocalStore.join_club_by_id(runner1_uid, cid_c)
    LocalStore.join_club_by_id(runner1_uid, cid_a)
    LocalStore.join_club_by_id(runner1_uid, cid_d)
    assert LocalStore.ensure_user_primary_club(runner1_uid) == cid_c

    # runner2 joins C and D
    LocalStore.join_club_by_id(runner2_uid, cid_c)
    LocalStore.join_club_by_id(runner2_uid, cid_d)
    assert LocalStore.ensure_user_primary_club(runner2_uid) == cid_c

    # 1. Non-admin member cannot designate official sub-clubs -> HTTP 403
    unauth_res = client.put(
        f"/api/org/{org_id}/sub-clubs/{cid_a}/official",
        json={"operator_uid": runner1_uid, "is_official": True},
    )
    assert unauth_res.status_code == 403

    # 2. Org Admin designates A and B as official sub-clubs (C stays non-official)
    res_a = client.put(
        f"/api/org/{org_id}/sub-clubs/{cid_a}/official",
        json={"operator_uid": org_admin_uid, "is_official": True},
    )
    assert res_a.status_code == 200
    assert res_a.json()["is_org_official"] is True

    res_b = client.put(
        f"/api/org/{org_id}/sub-clubs/{cid_b}/official",
        json={"operator_uid": org_admin_uid, "is_official": True},
    )
    assert res_b.status_code == 200
    assert res_b.json()["is_org_official"] is True

    # Verify reconciliation immediately moved runner1 from non-official C -> official A,
    # and cleared runner2's primary club because runner2 isn't in any official club yet
    r1_status = client.get(f"/api/team/primary-club/{runner1_uid}").json()
    assert r1_status["must_use_org_official_club"] is True
    assert r1_status["primary_club_id"] == cid_a
    assert set(r1_status["org_official_club_ids"]) == {cid_a, cid_b}

    r2_status = client.get(f"/api/team/primary-club/{runner2_uid}").json()
    assert r2_status["must_use_org_official_club"] is True
    assert r2_status["primary_club_id"] is None

    # 3. Org PK report includes ONLY official clubs A & B, excludes non-official C
    rep_res = client.get(f"/api/org/{org_id}/reports?operator_uid={org_admin_uid}")
    assert rep_res.status_code == 200
    rep = rep_res.json()
    assert rep["pk_scope"] == "official_primary_only"
    assert rep["official_sub_clubs_count"] == 2
    pk_ids = {sc["club_id"] for sc in rep["sub_club_rankings"]}
    assert pk_ids == {cid_a, cid_b}
    all_map = {sc["club_id"]: sc for sc in rep["all_sub_clubs"]}
    assert set(all_map.keys()) == {cid_a, cid_b, cid_c}
    assert all_map[cid_a]["is_org_official"] is True
    assert all_map[cid_b]["is_org_official"] is True
    assert all_map[cid_c]["is_org_official"] is False

    # 4. Org members are strictly blocked from setting non-official clubs (C or D) as primary
    for bad_cid in (cid_c, cid_d):
        bad_r1 = client.put(
            "/api/team/primary-club",
            json={"user_id": runner1_uid, "club_id": bad_cid},
        )
        assert bad_r1.status_code == 400
        assert "官方跑团" in bad_r1.json()["detail"]

        bad_r2 = client.put(
            "/api/team/primary-club",
            json={"user_id": runner2_uid, "club_id": bad_cid},
        )
        assert bad_r2.status_code == 400

    # Outsider (not in any org) CAN still set independent club D as primary
    out_res = client.put(
        "/api/team/primary-club",
        json={"user_id": outsider_uid, "club_id": cid_d},
    )
    assert out_res.status_code == 200
    assert out_res.json()["primary_club_id"] == cid_d
    assert out_res.json()["must_use_org_official_club"] is False

    # 5. Once runner2 joins official Club B, ensure_user_primary_club auto-selects B,
    #    and runner1 joining B + admin unmarking A reconciles runner1 from A to B without cooldown block
    LocalStore.join_club_by_id(runner2_uid, cid_b)
    assert LocalStore.ensure_user_primary_club(runner2_uid) == cid_b

    LocalStore.join_club_by_id(runner1_uid, cid_b)
    unmark_a = client.put(
        f"/api/org/{org_id}/sub-clubs/{cid_a}/official",
        json={"operator_uid": org_admin_uid, "is_official": False},
    )
    assert unmark_a.status_code == 200
    assert unmark_a.json()["is_org_official"] is False

    # runner1 should have reconciled to official Club B; PK now contains only Club B
    assert LocalStore.get_primary_club_status(runner1_uid)["primary_club_id"] == cid_b
    rep2 = client.get(f"/api/org/{org_id}/reports?operator_uid={org_admin_uid}").json()
    assert rep2["official_sub_clubs_count"] == 1
    assert {sc["club_id"] for sc in rep2["sub_club_rankings"]} == {cid_b}

    # If a legacy DB row still pointed runner1 to non-official cid_c, switching to official cid_b bypasses cooldown
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            "UPDATE profiles SET primary_club_id = ?, primary_club_switch_count = 2, primary_club_switched_at = ? WHERE id = ?",
            (cid_c, "2026-11-27T00:00:00+08:00", runner1_uid),
        )
        conn.commit()
    bypass_res = client.put(
        "/api/team/primary-club",
        json={"user_id": runner1_uid, "club_id": cid_b},
    )
    assert bypass_res.status_code == 200
    assert bypass_res.json()["primary_club_id"] == cid_b
