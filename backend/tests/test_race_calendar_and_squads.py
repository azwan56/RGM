import json
import os
import sqlite3
import time
from datetime import datetime, timedelta
from unittest.mock import patch

import jwt
import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("RGM_DB_PATH", "/tmp/rgm_verify_races_default.db")

from config import settings
from main import app
from utils.local_store import DB_PATH, LocalStore, init_db
from utils.race_calendar_crawler import (
    generate_90day_pending_race_squads,
    list_sync_runs,
    run_weekly_global_race_crawl,
)
from utils.race_squad_store import (
    compute_auto_close_at,
    compute_race_phase,
    close_expired_race_squads_and_open_runs,
    ensure_race_hub_schema,
    seed_initial_race_catalog_and_squads,
    send_closing_soon_reminders,
)
from utils.security import reset_rate_limits

assert os.path.basename(os.path.abspath(DB_PATH)) != "rgm.db" or "/tmp/" in os.path.abspath(
    DB_PATH
), f"Unsafe DB_PATH for tests: {DB_PATH}"

PII_FORBIDDEN_KEYS = {
    "email",
    "phone",
    "phone_hmac",
    "id_card",
    "real_name",
    "wechat_openid",
    "garmin_password",
    "coros_password",
    "password",
    "password_hash",
}


def _make_user_jwt(uid: str, extra: dict | None = None) -> str:
    payload = {
        "sub": uid,
        "uid": uid,
        "aud": "authenticated",
        "exp": int(time.time()) + 3600,
        "iat": int(time.time()),
    }
    if extra:
        payload.update(extra)
    return jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")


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


def _assert_no_pii(obj):
    if isinstance(obj, dict):
        for k, v in obj.items():
            assert k not in PII_FORBIDDEN_KEYS, f"Unexpected PII field exposed: {k}"
            _assert_no_pii(v)
    elif isinstance(obj, list):
        for item in obj:
            _assert_no_pii(item)


@pytest.fixture(autouse=True)
def _setup_db():
    reset_rate_limits()
    init_db()
    with sqlite3.connect(DB_PATH) as conn:
        ensure_race_hub_schema(conn)
    seed_initial_race_catalog_and_squads()
    yield
    reset_rate_limits()


client = TestClient(app)


def test_initial_seed_contains_shanghai_marathon_and_westbund_10k():
    cal_res = client.get("/api/races/calendar")
    assert cal_res.status_code == 200
    _assert_no_pii(cal_res.json())

    sq_res = client.get("/api/races/squads")
    assert sq_res.status_code == 200
    sq_data = sq_res.json()
    _assert_no_pii(sq_data)

    squads = sq_data.get("squads") or []
    by_name = {s.get("name"): s for s in squads}

    sh_full = next((v for k, v in by_name.items() if "2026 上海马拉松" in str(k)), None)
    assert sh_full is not None, f"Missing 2026 上海马拉松 in seeded squads: {list(by_name)}"
    assert sh_full.get("status") == "active"
    assert str(sh_full.get("race_date") or "").startswith("2026-12-06")
    assert "07:00" in str(sh_full.get("race_start_time") or "")
    assert 42.195 in [float(x) for x in (sh_full.get("distances_km") or [])] or "42.195" in json.dumps(sh_full)

    sh_10k = next((v for k, v in by_name.items() if "2026 上海西岸10K" in str(k)), None)
    assert sh_10k is not None, f"Missing 2026 上海西岸10K in seeded squads: {list(by_name)}"
    assert sh_10k.get("status") == "active"
    assert str(sh_10k.get("race_date") or "").startswith("2026-12-27")
    assert "08:18" in str(sh_10k.get("race_start_time") or "")
    assert 10.0 in [float(x) for x in (sh_10k.get("distances_km") or [])] or "10" in json.dumps(sh_10k)

    # Squad detail exposes zero PII
    detail_res = client.get(f"/api/races/squads/{sh_full['id']}")
    assert detail_res.status_code == 200
    _assert_no_pii(detail_res.json())


def test_crawler_six_batch_sync_dedup_audit_and_date_change_alert():
    sa_uid = "u_admin_crawler"
    LocalStore.upsert_profile(sa_uid, {"display_name": "超管测试"})

    now_bj = datetime(2026, 6, 1, 10, 0, 0)
    batch_call_count = 0

    def fake_chat_completion(messages, *args, **kwargs):
        nonlocal batch_call_count
        batch_call_count += 1
        if batch_call_count == 1:
            races = [
                {
                    "race_name": "2026 测试杭州国际马拉松",
                    "race_date": "2026-11-01",
                    "race_start_time": "07:30",
                    "country": "中国",
                    "region": "china",
                    "city": "杭州",
                    "race_category": "marathon",
                    "distance_km": 42.195,
                    "distances": [{"label": "全马", "km": 42.195}, {"label": "半马", "km": 21.0975}],
                    "official_url": "https://hzim.example.com",
                },
                # Duplicate of first item within same batch
                {
                    "race_name": "2026 测试杭州国际马拉松",
                    "race_date": "2026-11-01",
                    "race_start_time": "07:30",
                    "country": "中国",
                    "region": "china",
                    "city": "杭州",
                    "race_category": "marathon",
                    "distance_km": 42.195,
                },
                {
                    "race_name": "2026 测试杭州10K精英赛",
                    "race_date": "2026-10-18",
                    "race_start_time": "07:30",
                    "country": "中国",
                    "region": "china",
                    "city": "杭州",
                    "race_category": "10k",
                    "distance_km": 10.0,
                },
                # Invalid garbage date should be rejected by validator
                {
                    "race_name": "无效日期比赛",
                    "race_date": "not-a-date",
                    "city": "未知",
                    "race_category": "10k",
                    "distance_km": 10.0,
                },
            ]
        elif batch_call_count == 2:
            races = [
                {
                    "race_name": "2026 崇礼168超级越野赛",
                    "race_date": "2026-07-10",
                    "race_end_date": "2026-07-12",
                    "race_start_time": "18:00",
                    "country": "中国",
                    "region": "china",
                    "city": "张家口",
                    "race_category": "trail",
                    "distance_km": 168.0,
                    "elevation_gain_m": 8200,
                },
                {
                    "race_name": "2026 测试商学院戈壁友谊赛",
                    "race_date": "2026-10-02",
                    "race_end_date": "2026-10-04",
                    "race_start_time": "07:00",
                    "country": "中国",
                    "region": "china",
                    "city": "敦煌",
                    "race_category": "trail",
                    "distance_km": 88.0,
                },
            ]
        elif batch_call_count == 3:
            races = [
                {
                    "race_name": "2026 海外测试赛事 Batch 3",
                    "race_date": "2026-09-14",
                    "race_start_time": "08:00",
                    "country": "日本",
                    "region": "overseas",
                    "city": "东京",
                    "race_category": "marathon",
                    "distance_km": 42.195,
                }
            ]
        elif batch_call_count == 4:
            races = [
                {
                    "race_name": "2026 测试越山向海人车接力赛",
                    "race_date": "2026-08-29",
                    "race_start_time": "00:00",
                    "country": "中国",
                    "region": "china",
                    "city": "张家口",
                    "race_category": "relay",
                    "distance_km": 142.8,
                },
                {
                    "race_name": "2027 测试最酷杭州西湖越野赛",
                    "race_date": "2027-03-14",
                    "race_start_time": "07:30",
                    "country": "中国",
                    "region": "china",
                    "city": "杭州",
                    "race_category": "trail",
                    "distance_km": 35.0,
                    "official_url": "https://zuicool.com",
                    "registration_guide": "请前往「最酷越野赛报名」微信小程序官方入口完成报名，加入约跑团不等于官方报名。",
                },
            ]
        else:
            # Batch 5: official recheck batch (keep existing dates unchanged)
            races = []
        return json.dumps({"races": races}, ensure_ascii=False)

    with patch("utils.race_calendar_crawler.llm_client.chat_completion", side_effect=fake_chat_completion), patch(
        "utils.race_calendar_crawler.verify_official_url_reachable",
        side_effect=lambda url, timeout=5.0: {"reachable": True, "status_code": 200, "excerpt": ""},
    ):
        res1 = run_weekly_global_race_crawl(
            trigger_source="test_manual",
            enable_live_search=True,
            now_bj=now_bj,
        )

    assert batch_call_count == 5, f"Expected 5 LLM crawl batches, got {batch_call_count} ({res1})"
    assert len(res1.get("batches") or []) == 5
    assert int(res1.get("rejected_count") or 0) >= 1

    runs = list_sync_runs(limit=10)
    assert len(runs) >= 1
    assert runs[0].get("trigger_source") == "test_manual"
    assert runs[0].get("status") in ("success", "partial", "completed")

    # Find Hangzhou race and create + publish a linked race squad
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        row = conn.execute(
            "SELECT * FROM global_race_calendar WHERE race_name = ?",
            ("2026 测试杭州国际马拉松",),
        ).fetchone()
    assert row is not None
    hz_cal_id = row["id"]

    sa_headers = {"Authorization": f"Bearer {_make_super_admin_jwt()}"}
    sq_create = client.post(
        f"/api/races/admin/calendar/{hz_cal_id}/create-squad",
        headers=sa_headers,
        json={"publish_now": True},
    )
    assert sq_create.status_code == 200, sq_create.text
    hz_squad_id = sq_create.json()["squad"]["id"]

    # Second crawl: Batch 5 (recheck) shifts Hangzhou race date while squad is linked -> triggers alert
    shift_call_idx = 0

    def fake_crawl_date_shift(messages, *args, **kwargs):
        nonlocal shift_call_idx
        shift_call_idx += 1
        if shift_call_idx == 5:
            return json.dumps(
                {
                    "races": [
                        {
                            "id": hz_cal_id,
                            "race_name": "2026 测试杭州国际马拉松",
                            "race_date": "2026-11-08",
                            "race_start_time": "07:30",
                            "country": "中国",
                            "region": "china",
                            "city": "杭州",
                            "race_category": "marathon",
                            "distance_km": 42.195,
                            "official_url": "https://hzim.example.com",
                        }
                    ]
                },
                ensure_ascii=False,
            )
        return json.dumps({"races": []})

    with patch("utils.race_calendar_crawler.llm_client.chat_completion", side_effect=fake_crawl_date_shift), patch(
        "utils.race_calendar_crawler.verify_official_url_reachable",
        side_effect=lambda url, timeout=5.0: {"reachable": True, "status_code": 200, "excerpt": ""},
    ):
        res2 = run_weekly_global_race_crawl(
            trigger_source="test_date_shift",
            enable_live_search=True,
            now_bj=now_bj + timedelta(days=7),
        )

    assert len(res2.get("date_changed_alerts") or []) >= 1
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        cal_after = conn.execute("SELECT * FROM global_race_calendar WHERE id = ?", (hz_cal_id,)).fetchone()
        assert cal_after["date_changed_alert"] == 1
        assert cal_after["race_date"] == "2026-11-08"
        assert hz_squad_id

    # Alternate-week lightweight recheck_only mode invokes only 1 batch (near-term 90d)
    recheck_calls = 0

    def fake_recheck_only(messages, *args, **kwargs):
        nonlocal recheck_calls
        recheck_calls += 1
        return json.dumps({"races": []})

    with patch("utils.race_calendar_crawler.llm_client.chat_completion", side_effect=fake_recheck_only), patch(
        "utils.race_calendar_crawler.verify_official_url_reachable",
        side_effect=lambda url, timeout=5.0: {"reachable": True, "status_code": 200, "excerpt": ""},
    ):
        res3 = run_weekly_global_race_crawl(
            trigger_source="scheduler_recheck",
            enable_live_search=True,
            now_bj=now_bj + timedelta(days=14),
            recheck_only=True,
        )
    assert recheck_calls == 1
    assert len(res3.get("batches") or []) == 1


def test_90day_auto_draft_publish_and_ignore_workflow():
    sa_headers = {"Authorization": f"Bearer {_make_super_admin_jwt()}"}
    now_bj = datetime(2026, 8, 1, 9, 0, 0)
    near_date = (now_bj + timedelta(days=45)).strftime("%Y-%m-%d")
    near_ignore_date = (now_bj + timedelta(days=60)).strftime("%Y-%m-%d")
    far_date = (now_bj + timedelta(days=130)).strftime("%Y-%m-%d")

    r_near = client.post(
        "/api/races/admin/calendar",
        headers=sa_headers,
        json={
            "race_name": "2026 90天内自动草稿测试赛",
            "race_date": near_date,
            "race_start_time": "07:00",
            "country": "中国",
            "region": "china",
            "city": "宁波",
            "race_category": "half_marathon",
            "distance_km": 21.0975,
            "status": "active",
        },
    )
    assert r_near.status_code == 200, r_near.text
    near_cal_id = r_near.json()["race"]["id"]

    r_ignore = client.post(
        "/api/races/admin/calendar",
        headers=sa_headers,
        json={
            "race_name": "2026 90天内待忽略测试赛",
            "race_date": near_ignore_date,
            "race_start_time": "07:00",
            "country": "中国",
            "region": "china",
            "city": "苏州",
            "race_category": "10k",
            "distance_km": 10.0,
            "status": "active",
        },
    )
    assert r_ignore.status_code == 200, r_ignore.text
    ignore_cal_id = r_ignore.json()["race"]["id"]

    r_far = client.post(
        "/api/races/admin/calendar",
        headers=sa_headers,
        json={
            "race_name": "2026 130天外远期测试赛",
            "race_date": far_date,
            "race_start_time": "07:00",
            "country": "中国",
            "region": "china",
            "city": "厦门",
            "race_category": "marathon",
            "distance_km": 42.195,
            "status": "active",
        },
    )
    assert r_far.status_code == 200, r_far.text

    gen_res = generate_90day_pending_race_squads(now_bj=now_bj)
    assert gen_res["drafts_created"] >= 2

    admin_sq = client.get("/api/races/admin/squads?include_closed=true", headers=sa_headers)
    assert admin_sq.status_code == 200
    all_admin_squads = admin_sq.json()["squads"]
    near_sq = next((s for s in all_admin_squads if s.get("calendar_race_id") == near_cal_id), None)
    ign_sq = next((s for s in all_admin_squads if s.get("calendar_race_id") == ignore_cal_id), None)
    far_sq = next((s for s in all_admin_squads if "130天外远期测试赛" in str(s.get("name"))), None)

    assert near_sq is not None and near_sq["status"] == "pending_publish"
    assert ign_sq is not None and ign_sq["status"] == "pending_publish"
    assert far_sq is None

    # Public and regular club APIs MUST hide pending_publish drafts
    uid = f"u_draft_viewer_{int(time.time() * 1000)}"
    LocalStore.upsert_profile(uid, {"display_name": "普通跑友"})
    pub_sq = client.get(f"/api/races/squads?user_id={uid}").json()["squads"]
    all_clubs = client.get(f"/api/team/all-clubs?user_id={uid}").json()["clubs"]
    assert not any(s["id"] in (near_sq["id"], ign_sq["id"]) for s in pub_sq)
    assert not any(c["id"] in (near_sq["id"], ign_sq["id"]) for c in all_clubs)

    # Publish near_sq -> now visible publicly
    pub_action = client.post(
        f"/api/races/admin/squads/{near_sq['id']}/publish",
        headers=sa_headers,
    )
    assert pub_action.status_code == 200
    assert pub_action.json()["squad"]["status"] == "active"

    pub_sq_after = client.get(f"/api/races/squads?user_id={uid}").json()["squads"]
    assert any(s["id"] == near_sq["id"] for s in pub_sq_after)

    # Ignore ign_sq -> stays hidden and NOT recreated by subsequent 90-day run
    ign_action = client.post(
        f"/api/races/admin/squads/{ign_sq['id']}/ignore",
        headers=sa_headers,
    )
    assert ign_action.status_code == 200

    generate_90day_pending_race_squads(now_bj=now_bj + timedelta(days=1))
    admin_sq_after = client.get("/api/races/admin/squads?include_closed=true", headers=sa_headers).json()["squads"]
    matching_ign = [s for s in admin_sq_after if s.get("calendar_race_id") == ignore_cal_id]
    assert all(s.get("status") not in ("pending_publish", "active") for s in matching_ign)


def test_runner_race_request_dedup_review_and_notification():
    ts = int(time.time() * 1000)
    requester_uid = f"u_req_{ts}"
    LocalStore.upsert_profile(requester_uid, {"display_name": "申请跑友"})
    user_headers = {"Authorization": f"Bearer {_make_user_jwt(requester_uid)}"}
    sa_headers = {"Authorization": f"Bearer {_make_super_admin_jwt()}"}

    # 1. Requesting an already-active seeded race must be deduplicated/blocked
    dup_seeded = client.post(
        "/api/races/requests",
        headers=user_headers,
        json={
            "requester_uid": requester_uid,
            "race_name": "2026 上海马拉松",
            "race_date": "2026-12-06",
            "race_city": "上海",
            "race_category": "marathon",
            "race_distance_km": 42.195,
        },
    )
    assert dup_seeded.status_code == 400

    # 2. Valid new race request succeeds
    req_date = (datetime.utcnow() + timedelta(hours=8) + timedelta(days=40)).strftime("%Y-%m-%d")
    with patch("utils.wechat.wechat_client.ensure_ugc_text_safe", return_value=None):
        ok_req = client.post(
            "/api/races/requests",
            headers=user_headers,
            json={
                "requester_uid": requester_uid,
                "race_name": f"2026 金陵山地越野赛_{ts}",
                "race_date": req_date,
                "race_city": "南京",
                "race_category": "trail",
                "race_distance_km": 50.0,
                "description": "很多南京跑友参赛想抱团",
            },
        )
    assert ok_req.status_code == 200, ok_req.text
    req_id = ok_req.json()["request"]["id"]

    # 3. Duplicate pending request for same race/date blocked
    with patch("utils.wechat.wechat_client.ensure_ugc_text_safe", return_value=None):
        dup_req = client.post(
            "/api/races/requests",
            headers=user_headers,
            json={
                "requester_uid": requester_uid,
                "race_name": f"2026 金陵山地越野赛_{ts}",
                "race_date": req_date,
                "race_city": "南京",
                "race_category": "trail",
                "race_distance_km": 50.0,
            },
        )
    assert dup_req.status_code == 400

    # 4. Super Admin approves -> squad created & requester notified
    rev_res = client.post(
        f"/api/races/admin/requests/{req_id}/review",
        headers=sa_headers,
        json={"action": "approve", "admin_note": "欢迎共建官方赛事团"},
    )
    assert rev_res.status_code == 200, rev_res.text
    rev_data = rev_res.json()
    assert rev_data["status"] == "approved"
    created_squad = rev_data.get("club")
    assert created_squad is not None and created_squad["status"] == "active"
    assert requester_uid in (rev_data.get("notified_uids") or [])

    # Verify requester received system notification
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        notifs = conn.execute(
            "SELECT * FROM system_notifications WHERE user_id = ? ORDER BY created_at DESC",
            (requester_uid,),
        ).fetchall()
    assert len(notifs) >= 1
    assert any("金陵山地越野赛" in str(n["title"]) or "金陵山地越野赛" in str(n["content"]) for n in notifs)


def test_race_squad_isolation_permissions_unaffiliated_and_onboarding():
    ts = int(time.time() * 1000)
    beijing_runner = f"u_bj_runner_{ts}"
    org_owner = f"u_org_own_{ts}"
    LocalStore.upsert_profile(
        beijing_runner,
        {"display_name": "北京跑友小王", "city": "北京", "wechat_openid": f"ogD_bj_{ts}"},
    )
    LocalStore.upsert_profile(org_owner, {"display_name": "校友会主理人", "city": "上海"})

    # Grab active 2026 上海马拉松 squad
    squads = client.get(f"/api/races/squads?user_id={beijing_runner}").json()["squads"]
    sh_squad = next(s for s in squads if "2026 上海马拉松" in s["name"])
    squad_id = sh_squad["id"]
    assert sh_squad.get("org_id") is None
    assert sh_squad.get("location_unrestricted") == 1

    # Visible to Beijing user even when filtering city=北京 on /api/team/all-clubs
    all_clubs_bj = client.get(f"/api/team/all-clubs?user_id={beijing_runner}&city=北京").json()["clubs"]
    assert any(c["id"] == squad_id for c in all_clubs_bj)

    # Cannot bind race_squad to any org via /bind-club, /api/admin/clubs/{id}, or LocalStore.update_club
    org = LocalStore.create_organization(
        name=f"某高校校友总会_{ts}",
        invite_code=f"ALUM{ts % 10000}",
        description="高校总会",
        owner_id=org_owner,
    )
    org_headers = {"Authorization": f"Bearer {_make_user_jwt(org_owner)}"}
    bind_res = client.post(
        f"/api/org/{org['id']}/bind-club",
        headers=org_headers,
        json={"operator_uid": org_owner, "club_id": squad_id, "action": "bind"},
    )
    assert bind_res.status_code == 400

    with pytest.raises(ValueError):
        LocalStore.update_club(squad_id, {"org_id": org["id"]})

    sa_headers = {"Authorization": f"Bearer {_make_super_admin_jwt()}"}
    admin_upd_res = client.put(
        f"/api/admin/clubs/{squad_id}",
        headers=sa_headers,
        json={"org_id": org["id"]},
    )
    assert admin_upd_res.status_code == 400

    # Beijing runner joins ONLY this race squad
    runner_headers = {"Authorization": f"Bearer {_make_user_jwt(beijing_runner)}"}
    join_res = client.post(
        f"/api/races/squads/{squad_id}/join",
        headers=runner_headers,
        json={
            "user_id": beijing_runner,
            "pace_group": "430",
            "target_time": "3:10:00",
            "sync_race_plan": True,
        },
    )
    assert join_res.status_code == 200, join_res.text

    # Joining ONLY a race squad keeps onboarding club step False AND stays in unaffiliated-users!
    onb_res = client.get(f"/api/profile/{beijing_runner}/onboarding-status", headers=runner_headers)
    assert onb_res.status_code == 200
    assert onb_res.json()["steps"]["club"] is False

    unaff_res = client.get("/api/admin/unaffiliated-users", headers=sa_headers)
    assert unaff_res.status_code == 200
    unaff_ids = {m["user_id"] for m in unaff_res.json().get("members", [])}
    assert beijing_runner in unaff_ids

    # Regular member CAN create sub-group-run <= auto_close_at
    with patch("utils.wechat.wechat_client.ensure_ugc_text_safe", return_value=None):
        sub_ok = client.post(
            f"/api/team/{squad_id}/events",
            headers=runner_headers,
            json={
                "operator_uid": beijing_runner,
                "title": "上马赛前430配速慢摇拉练",
                "event_type": "group_run",
                "start_date": "2026-12-05",
                "meet_time": "2026-12-05 07:00",
                "location": "世纪公园7号门",
                "target_km": 6.0,
            },
        )
    assert sub_ok.status_code == 200, sub_ok.text
    sub_evt_id = sub_ok.json()["event_id"]

    # Sub-group-run AFTER auto_close_at must be rejected!
    with patch("utils.wechat.wechat_client.ensure_ugc_text_safe", return_value=None):
        sub_late = client.post(
            f"/api/team/{squad_id}/events",
            headers=runner_headers,
            json={
                "operator_uid": beijing_runner,
                "title": "上马结束一个月后的过期约跑",
                "event_type": "group_run",
                "start_date": "2027-01-15",
                "meet_time": "2027-01-15 07:00",
                "location": "奥森南园",
                "target_km": 10.0,
            },
        )
    assert sub_late.status_code == 400

    # Regular member CANNOT edit or delete is_race_primary=1 event, CAN delete own sub event
    evts_res = client.get(f"/api/team/{squad_id}/events?user_id={beijing_runner}")
    assert evts_res.status_code == 200
    evts = evts_res.json()["events"]
    primary_evt = next(e for e in evts if e.get("is_race_primary"))

    edit_primary = client.put(
        f"/api/team/{squad_id}/events/{primary_evt['id']}",
        headers=runner_headers,
        json={"operator_uid": beijing_runner, "title": "篡改主赛事"},
    )
    assert edit_primary.status_code == 403

    del_primary = client.delete(
        f"/api/team/{squad_id}/events/{primary_evt['id']}?operator_uid={beijing_runner}",
        headers=runner_headers,
    )
    assert del_primary.status_code == 403

    del_sub = client.delete(
        f"/api/team/{squad_id}/events/{sub_evt_id}?operator_uid={beijing_runner}",
        headers=runner_headers,
    )
    assert del_sub.status_code == 200


def test_race_squad_lifecycle_post_race_close_preserve_personal_data_and_clone():
    ts = int(time.time() * 1000)
    uid = f"u_lifecycle_race_{ts}"
    LocalStore.upsert_profile(uid, {"display_name": "生命周期跑者"})
    user_headers = {"Authorization": f"Bearer {_make_user_jwt(uid)}"}
    sa_headers = {"Authorization": f"Bearer {_make_super_admin_jwt()}"}

    now_bj = datetime.utcnow() + timedelta(hours=8)
    # Race started 2 days ago -> right now it is in the 7-day post_race window!
    race_dt = now_bj - timedelta(days=2)
    race_date = race_dt.strftime("%Y-%m-%d")
    auto_close_at = compute_auto_close_at(race_date)
    expected_close_date = (race_dt.date() + timedelta(days=7)).isoformat()
    assert auto_close_at.startswith(expected_close_date)

    create_res = client.post(
        "/api/races/admin/squads",
        headers=sa_headers,
        json={
            "race_name": f"2026 北京马拉松测试团_{ts}",
            "race_date": race_date,
            "race_start_time": "07:30",
            "race_location": "北京天安门广场",
            "race_category": "marathon",
            "race_distance_km": 42.195,
            "status": "active",
        },
    )
    assert create_res.status_code == 200, create_res.text
    squad = create_res.json()["squad"]
    squad_id = squad["id"]

    # Member joins during post_race + creates race_plan + logs activity + receives ledger row
    LocalStore.upsert_profile(uid, {"display_name": "生命周期跑者", "garmin_connected": 1})
    join_res = client.post(
        f"/api/races/squads/{squad_id}/join",
        headers=user_headers,
        json={"user_id": uid, "pace_group": "400", "sync_race_plan": True},
    )
    assert join_res.status_code == 200, join_res.text

    act_id = f"act_race_preserve_{ts}"
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            INSERT INTO activities (
                id, user_id, name, sport_type, start_time,
                distance_meters, moving_time_seconds, avg_pace_str, elevation_gain_meters
            ) VALUES (?, ?, ?, 'running', ?, 42195, 11400, '4:30 /km', 120)
            """,
            (act_id, uid, "2026北马完赛记录", f"{race_date}T07:30:00"),
        )
        conn.commit()
    from utils.points_engine import sync_activity_points
    sync_activity_points(uid, act_id)

    # Phase checks: upcoming before race -> post_race within 7d -> closed after auto_close_at
    assert compute_race_phase(squad, now_bj=race_dt - timedelta(days=1))["phase"] == "upcoming"
    assert compute_race_phase(squad, now_bj=now_bj)["phase"] == "post_race"
    assert compute_race_phase(squad, now_bj=race_dt + timedelta(days=8))["phase"] == "closed"

    # In real-time post_race window: primary event stays non-archived on Home
    dash_post = client.get(f"/api/miniapp/dashboard/{uid}?include_home_extras=1", headers=user_headers)
    assert dash_post.status_code == 200
    upcoming_runs = dash_post.json().get("upcoming_group_runs") or []
    assert any(r.get("club_id") == squad_id and r.get("is_race_primary") for r in upcoming_runs)

    # 24h closing reminder fires during [auto_close_at - 24h, auto_close_at)
    rem_dt = datetime.combine(race_dt.date() + timedelta(days=7), datetime.min.time()) + timedelta(hours=10)
    rem_res = send_closing_soon_reminders(now_bj=rem_dt)
    assert rem_res.get("total_sent", 0) >= 1

    # Past auto_close_at (+8d): close_expired_race_squads_and_open_runs marks closed
    expired_dt = race_dt + timedelta(days=8)
    sweep_res = close_expired_race_squads_and_open_runs(now_bj=expired_dt, force=True)
    assert sweep_res["closed_squads"] >= 1

    # Closed squad completely disappears from public & user surfaces
    assert not any(s["id"] == squad_id for s in client.get(f"/api/races/squads?user_id={uid}").json()["squads"])
    assert not any(c["id"] == squad_id for c in client.get(f"/api/team/my-clubs/{uid}").json()["clubs"])
    assert not any(c["id"] == squad_id for c in client.get(f"/api/team/all-clubs?user_id={uid}").json()["clubs"])
    plaza_clubs = client.get(f"/api/community/showcase/plaza?tab=clubs&viewer_uid={uid}").json().get("items", [])
    assert not any(c.get("id") == squad_id or c.get("club_id") == squad_id for c in plaza_clubs)
    dash_closed = client.get(f"/api/miniapp/dashboard/{uid}?include_home_extras=1", headers=user_headers).json()
    assert not any(r.get("club_id") == squad_id for r in (dash_closed.get("upcoming_group_runs") or []))

    # CRITICAL DATA SAFETY: personal profiles, activities, race_plans, and ledger 100% preserved
    with sqlite3.connect(DB_PATH) as conn:
        assert conn.execute("SELECT 1 FROM profiles WHERE id = ?", (uid,)).fetchone() is not None
        assert conn.execute("SELECT 1 FROM activities WHERE id = ?", (act_id,)).fetchone() is not None
        assert conn.execute("SELECT 1 FROM race_plans WHERE user_id = ?", (uid,)).fetchone() is not None
        assert (
            conn.execute(
                "SELECT points FROM user_points_ledger WHERE user_id = ? AND source_type = 'run_activity'",
                (uid,),
            ).fetchone()[0]
            == 42
        )

    # Super Admin lists closed & clones to next year
    admin_closed = client.get("/api/races/admin/squads?include_closed=true", headers=sa_headers).json()["squads"]
    closed_row = next(s for s in admin_closed if s["id"] == squad_id)
    assert closed_row["status"] == "closed"

    next_year_date = f"{race_dt.year + 1}-{race_dt.strftime('%m-%d')}"
    clone_res = client.post(
        f"/api/races/admin/squads/{squad_id}/clone",
        headers=sa_headers,
        json={"race_date": next_year_date, "race_name": f"2027 北京马拉松测试团_{ts}", "status": "active"},
    )
    assert clone_res.status_code == 200, clone_res.text
    cloned = clone_res.json()["squad"]
    assert cloned["id"] != squad_id
    assert cloned["status"] == "active"
    assert cloned["race_date"] == next_year_date


def test_race_hub_strict_auth_and_idor_blocked(monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setenv("RGM_STRICT_AUTH", "1")

    alice = f"u_strict_alice_{int(time.time() * 1000)}"
    bob = f"u_strict_bob_{int(time.time() * 1000)}"
    LocalStore.upsert_profile(alice, {"display_name": "Alice"})
    LocalStore.upsert_profile(bob, {"display_name": "Bob"})
    alice_headers = {"Authorization": f"Bearer {_make_user_jwt(alice)}"}

    # Public GET endpoints remain accessible with zero PII
    assert client.get("/api/races/calendar").status_code == 200
    assert client.get("/api/races/squads").status_code == 200

    # Admin endpoints without token -> 401/403
    assert client.get("/api/races/admin/squads").status_code in (401, 403)
    assert client.post("/api/races/admin/calendar/crawl").status_code in (401, 403)

    # Regular user on admin endpoints -> 403
    assert client.get("/api/races/admin/squads", headers=alice_headers).status_code == 403
    assert client.post("/api/races/admin/lifecycle/run", headers=alice_headers).status_code == 403

    # Unauthenticated POST -> 401/403
    squads = client.get("/api/races/squads").json()["squads"]
    squad_id = squads[0]["id"]
    assert client.post(f"/api/races/squads/{squad_id}/join", json={"user_id": alice}).status_code in (401, 403)
    assert client.post(
        "/api/races/requests",
        json={"requester_uid": alice, "race_name": "未登录测试", "race_date": "2026-11-20", "race_city": "北京"},
    ).status_code in (401, 403)

    # Cross-user IDOR: Alice tries to join / submit request acting as Bob -> 403
    assert (
        client.post(
            f"/api/races/squads/{squad_id}/join",
            headers=alice_headers,
            json={"user_id": bob},
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/races/requests",
            headers=alice_headers,
            json={"requester_uid": bob, "race_name": "冒充申请", "race_date": "2026-11-21", "race_city": "上海"},
        ).status_code
        == 403
    )


def test_relay_dianshan_lake_and_gobi_support():
    import asyncio
    from routers.coach import resolve_race_category
    from utils.race_intel import fetch_race_intelligence
    from utils.race_squad_store import init_race_hub_schema

    # 1. Verify legacy 4-category CHECK constraint migrates losslessly to include 'relay'
    legacy_db = "/tmp/rgm_legacy_check_migrate.db"
    if os.path.exists(legacy_db):
        os.remove(legacy_db)
    try:
        with sqlite3.connect(legacy_db) as conn:
            conn.execute(
                """
                CREATE TABLE global_race_calendar (
                    id TEXT PRIMARY KEY,
                    canonical_key TEXT UNIQUE,
                    race_name TEXT NOT NULL,
                    race_name_en TEXT,
                    race_category TEXT NOT NULL CHECK(race_category IN ('marathon', 'half_marathon', '10k', 'trail')),
                    country TEXT,
                    region TEXT NOT NULL CHECK(region IN ('china', 'overseas')),
                    city TEXT,
                    location TEXT,
                    race_date TEXT NOT NULL,
                    race_end_date TEXT,
                    race_start_time TEXT,
                    distance_km REAL,
                    distances_json TEXT,
                    elevation_gain_m REAL,
                    race_level TEXT,
                    registration_status TEXT,
                    official_url TEXT,
                    source_summary TEXT,
                    description TEXT,
                    status TEXT DEFAULT 'active' CHECK(status IN ('active', 'postponed', 'cancelled', 'completed')),
                    linked_club_id TEXT,
                    squad_auto_state TEXT DEFAULT 'none' CHECK(squad_auto_state IN ('none', 'draft_created', 'published', 'ignored')),
                    date_changed_alert INTEGER DEFAULT 0,
                    last_verified_at TEXT,
                    created_at TEXT,
                    updated_at TEXT
                )
                """
            )
            conn.execute(
                """
                INSERT INTO global_race_calendar (id, canonical_key, race_name, race_category, region, race_date, distance_km)
                VALUES ('legacy_row_1', 'legacy_row_1', '2026 上海马拉松', 'marathon', 'china', '2026-12-06', 42.195)
                """
            )
            init_race_hub_schema(conn.cursor())
            conn.execute(
                """
                INSERT INTO global_race_calendar (id, canonical_key, race_name, race_category, region, race_date, distance_km)
                VALUES ('legacy_relay_row', 'legacy_relay_row', '2026 人车接力测试', 'relay', 'china', '2026-12-19', 86.0)
                """
            )
            cnt = conn.execute("SELECT COUNT(*) FROM global_race_calendar").fetchone()[0]
            assert cnt == 2
    finally:
        if os.path.exists(legacy_db):
            os.remove(legacy_db)

    # 2. Seeded 2026第六届商学院环淀山湖人车接力赛 calendar + active squad
    cal_relay = client.get("/api/races/calendar?category=relay").json()["races"]
    ds_cal = next((r for r in cal_relay if r["id"] == "cal_2026_dianshan_lake_relay"), None)
    assert ds_cal is not None
    assert ds_cal["race_name"] == "2026第六届商学院环淀山湖人车接力赛"
    assert ds_cal["race_date"] == "2026-12-19"
    assert float(ds_cal["distance_km"]) == 86.0
    assert [d.get("label") for d in (ds_cal.get("distances") or [])] == ["商学院组", "复旦组", "大众跑团组"]
    assert "5棒次" in str(ds_cal.get("description") or "") and "17.6km" in str(ds_cal.get("description") or "")
    assert "race_dianshan_2026_reg_guide.pdf" in str(ds_cal.get("official_url") or "")
    assert ds_cal.get("registration_qr_url") == "/api/avatars/race_dianshan_2026_saike_mp.png"
    assert ds_cal.get("registration_pay_qr_url") == "/api/avatars/race_dianshan_2026_pay_qr.png"
    assert "东软赛客" in str(ds_cal.get("registration_guide") or "")
    assert "不等同" in str(ds_cal.get("registration_notice") or "")

    avatars_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "data", "avatars")
    for fname in (
        "race_dianshan_2026_reg_guide.pdf",
        "race_dianshan_2026_saike_mp.png",
        "race_dianshan_2026_pay_qr.png",
    ):
        assert os.path.isfile(os.path.join(avatars_dir, fname)), f"Missing {fname}"

    sq_relay = client.get("/api/races/squads?category=relay").json()["squads"]
    ds_sq = next((s for s in sq_relay if s["id"] == "club_race_dianshan_relay_2026"), None)
    assert ds_sq is not None
    assert ds_sq["status"] == "active"
    assert ds_sq["auto_close_at"].startswith("2026-12-26")
    assert ds_sq.get("registration_qr_url") == "/api/avatars/race_dianshan_2026_saike_mp.png"
    assert "不等同" in str(ds_sq.get("registration_notice") or "")

    # 2b. Joining Dianshan Lake Relay triggers registration warning, returns official links/QR, and notifies user
    reg_uid = f"u_relay_reg_{int(time.time() * 1000)}"
    LocalStore.upsert_profile(reg_uid, {"display_name": "接力队员测试"})
    reg_headers = {"Authorization": f"Bearer {_make_user_jwt(reg_uid)}"}
    join_res = client.post(
        "/api/races/squads/club_race_dianshan_relay_2026/join",
        headers=reg_headers,
        json={"user_id": reg_uid, "pace_group": "17km精英棒"},
    )
    assert join_res.status_code == 200, join_res.text
    join_data = join_res.json()
    assert "不等同" in str(join_data.get("registration_notice") or "")
    assert "race_dianshan_2026_reg_guide.pdf" in str(join_data.get("official_url") or "")
    assert join_data.get("registration_qr_url") == "/api/avatars/race_dianshan_2026_saike_mp.png"

    with sqlite3.connect(DB_PATH) as conn:
        notif_row = conn.execute(
            "SELECT title, content FROM system_notifications WHERE user_id = ? AND type = 'race_squad_reg_reminder'",
            (reg_uid,),
        ).fetchone()
        assert notif_row is not None
        assert "不等同" in str(notif_row[0])

    user_clubs = LocalStore.get_user_clubs(reg_uid)
    ds_club = next((c for c in user_clubs if c["id"] == "club_race_dianshan_relay_2026"), None)
    assert ds_club is not None
    assert ds_club.get("registration_qr_url") == "/api/avatars/race_dianshan_2026_saike_mp.png"
    assert "不等同" in str(ds_club.get("registration_notice") or "")

    # 2c. All OTHER race squads & calendar races (Shanghai Marathon, West Bund 10K) also carry notice + official_url + guide
    cal_all = client.get("/api/races/calendar?limit=200").json()["races"]
    shm_cal = next((r for r in cal_all if r["id"] == "cal_2026_shanghai_marathon"), None)
    xb_cal = next((r for r in cal_all if r["id"] == "cal_2026_shanghai_westbund_10k"), None)
    assert shm_cal and shm_cal.get("official_url") == "https://www.shang-ma.com"
    assert "不等同" in str(shm_cal.get("registration_notice") or "")
    assert "shang-ma.com" in str(shm_cal.get("registration_guide") or "")
    assert xb_cal and xb_cal.get("official_url") == "https://www.westbund.com"
    assert "westbund.com" in str(xb_cal.get("registration_guide") or "")

    sq_all = client.get("/api/races/squads").json()["squads"]
    xb_sq = next((s for s in sq_all if s["id"] == "club_race_sh_westbund10k_2026"), None)
    shm_sq = next((s for s in sq_all if s["id"] == "club_race_sh_marathon_2026"), None)
    assert xb_sq is not None and xb_sq.get("official_url") == "https://www.westbund.com"
    assert "不等同" in str(xb_sq.get("registration_notice") or "")
    assert shm_sq is not None and shm_sq.get("official_url") == "https://www.shang-ma.com"
    assert "不等同" in str(shm_sq.get("registration_notice") or "")

    # Primary group-run detail for West Bund 10K includes race_squad official_url & notice (used by group-run.vue)
    xb_ev_res = client.get(f"/api/team/club_race_sh_westbund10k_2026/events/{xb_sq['primary_event_id']}")
    assert xb_ev_res.status_code == 200, xb_ev_res.text
    xb_ev = xb_ev_res.json()["event"]
    assert xb_ev.get("club_type") == "race_squad"
    assert xb_ev.get("official_url") == "https://www.westbund.com"
    assert "不等同" in str(xb_ev.get("registration_notice") or "")
    assert "westbund.com" in str(xb_ev.get("registration_guide") or "")

    # Joining West Bund 10K via /api/races/squads/{id}/join AND Shanghai Marathon via LocalStore.join_club_by_id both trigger reminder
    xb_join = client.post(
        "/api/races/squads/club_race_sh_westbund10k_2026/join",
        headers=reg_headers,
        json={"user_id": reg_uid, "pace_group": "10K破50"},
    )
    assert xb_join.status_code == 200, xb_join.text
    assert xb_join.json().get("official_url") == "https://www.westbund.com"
    assert "不等同" in str(xb_join.json().get("registration_notice") or "")

    joined_shm = LocalStore.join_club_by_id(reg_uid, "club_race_sh_marathon_2026", via_invite=True)
    assert joined_shm is not None
    assert joined_shm.get("official_url") == "https://www.shang-ma.com"
    assert "不等同" in str(joined_shm.get("registration_notice") or "")

    with sqlite3.connect(DB_PATH) as conn:
        for cid in ("club_race_sh_westbund10k_2026", "club_race_sh_marathon_2026"):
            row_n = conn.execute(
                "SELECT title FROM system_notifications WHERE user_id = ? AND type = 'race_squad_reg_reminder' AND activity_id = ?",
                (reg_uid, f"race_squad_reg_reminder:{cid}"),
            ).fetchone()
            assert row_n is not None and "不等同" in str(row_n[0])

    # 3. Seeded Gobi Challenge & Friendship in calendar
    gobi_races = client.get("/api/races/calendar?search=戈壁").json()["races"]
    gobi_ids = {r["id"] for r in gobi_races}
    assert "cal_2027_gobi_challenge_21" in gobi_ids
    assert "cal_2027_gobi_friendship" in gobi_ids

    # 4. AI Coach race category detection for Relay and Gobi
    assert resolve_race_category("2026第六届商学院环淀山湖人车接力赛", "relay", None)[0] == "relay"
    gobi_key1, gobi_name1 = resolve_race_category("玄奘之路商学院戈壁挑战赛", "gobi", None)
    assert gobi_key1 == "trail" and "戈壁" in gobi_name1
    gobi_key2, gobi_name2 = resolve_race_category("商学院戈壁友谊赛", "", None)
    assert gobi_key2 == "trail" and "戈壁" in gobi_name2

    # 5. Race intelligence lookup for Dianshan Lake Relay & Gobi races
    res_ds = fetch_race_intelligence("2026第六届商学院环淀山湖人车接力赛", "人车接力赛")
    assert res_ds.get("race_category") == "relay"
    assert float(res_ds["race_info"]["race_distance_km"]) == 86.0

    res_gf = fetch_race_intelligence("商学院戈壁友谊赛", "戈壁友谊赛")
    assert res_gf.get("race_category") == "trail"
    assert float(res_gf["race_info"]["race_distance_km"]) == 88.0

    res_gc = fetch_race_intelligence("玄奘之路商学院戈壁挑战赛", "戈壁挑战赛")
    assert res_gc.get("race_category") == "trail"


def test_zuicool_races_and_admin_one_click_open_upcoming_squads():
    """Verify seeded Zuicool platform trail races & Admin single/batch 1-click open for 90-day upcoming races."""
    reset_rate_limits()
    init_db()
    ensure_race_hub_schema()
    seed_initial_race_catalog_and_squads()

    client = TestClient(app)

    # 1. Seeded 最酷越野赛报名 platform trail races appear in global calendar with official URL & registration notice
    cal_trail = client.get("/api/races/calendar?category=trail&limit=200").json()["races"]
    cal_by_id = {r["id"]: r for r in cal_trail}
    for zuicool_id in (
        "cal_2026_salomon_daqinggu_trail",
        "cal_2027_guangzhou_100_fuga",
        "cal_2027_panda_shudaoshan",
        "cal_2027_moganshan_utmb",
    ):
        assert zuicool_id in cal_by_id, f"Missing seeded Zuicool race {zuicool_id}"
        row = cal_by_id[zuicool_id]
        assert row.get("official_url") == "https://zuicool.com"
        assert "最酷" in str(row.get("registration_guide") or "")
        assert "不等同" in str(row.get("registration_notice") or "")

    # 2. Strict auth check: regular non-admin user gets 403 on batch 1-click open endpoint
    regular_uid = f"u_non_admin_open_{int(time.time() * 1000)}"
    LocalStore.upsert_profile(regular_uid, {"display_name": "普通跑友"})
    regular_headers = {"Authorization": f"Bearer {_make_user_jwt(regular_uid)}"}
    forbidden_res = client.post(
        "/api/races/admin/calendar/open-upcoming-squads",
        headers=regular_headers,
        json={"days": 90, "publish": True},
    )
    assert forbidden_res.status_code == 403, forbidden_res.text

    # 3. Super Admin single-race 1-click open for Chiang Mai Thailand by UTMB (2026-12-04, within 90 days)
    admin_headers = {"Authorization": f"Bearer {_make_super_admin_jwt()}"}
    cm_res = client.post(
        "/api/races/admin/calendar/cal_2026_chiang_mai_utmb/create-squad",
        headers=admin_headers,
        json={"publish": True},
    )
    assert cm_res.status_code == 200, cm_res.text
    cm_data = cm_res.json()
    assert cm_data["success"] is True
    cm_squad = cm_data["squad"]
    assert cm_squad["status"] == "active"
    assert cm_squad["club_type"] == "race_squad"
    assert cm_squad["official_url"] == "https://chiangmai.utmb.world"

    sq_trail = client.get("/api/races/squads?category=trail").json()["squads"]
    assert any(s["id"] == cm_squad["id"] and s["status"] == "active" for s in sq_trail)

    # 4. Ignore one 90-day calendar race, then batch 1-click open remaining upcoming 90-day races
    ig_res = client.post(
        "/api/races/admin/calendar/cal_2027_jingshan_trail/ignore",
        headers=admin_headers,
        json={"reason": "test_skip_jingshan"},
    )
    assert ig_res.status_code == 200, ig_res.text

    batch_res = client.post(
        "/api/races/admin/calendar/open-upcoming-squads",
        headers=admin_headers,
        json={"days": 90, "publish": True},
    )
    assert batch_res.status_code == 200, batch_res.text
    batch_data = batch_res.json()
    assert batch_data["success"] is True
    assert batch_data["window_days"] == 90
    assert batch_data["opened_count"] >= 1
    assert batch_data["already_published_count"] >= 1  # includes Chiang Mai & seeded active squads
    assert batch_data["errors"] == []

    sq_all = client.get("/api/races/squads").json()["squads"]
    active_cal_ids = {s.get("calendar_race_id") for s in sq_all if s.get("status") == "active"}
    assert "cal_2026_chiang_mai_utmb" in active_cal_ids
    assert "cal_2026_guangzhou_marathon" in active_cal_ids
    assert "cal_2027_guangzhou_100_fuga" in active_cal_ids
    assert "cal_2027_jingshan_trail" not in active_cal_ids

    # 5. Re-running batch open is idempotent (no new squads opened)
    batch_res2 = client.post(
        "/api/races/admin/calendar/open-upcoming-squads",
        headers=admin_headers,
        json={"days": 90, "publish": True},
    )
    assert batch_res2.status_code == 200, batch_res2.text
    assert batch_res2.json()["opened_count"] == 0


def test_trail_and_category_specific_race_group_options():
    """Trail races expose distance-division group_options (100英里组, 100公里组, 50公里组...) & sync chosen km to race_plans."""
    from utils.race_squad_store import (
        TRAIL_DEFAULT_GROUP_OPTIONS,
        build_race_group_options,
        create_squad_from_calendar_race,
        upsert_calendar_race,
    )

    reset_rate_limits()
    init_db()
    ensure_race_hub_schema()
    seed_initial_race_catalog_and_squads()

    client = TestClient(app)
    admin_headers = {"Authorization": f"Bearer {_make_super_admin_jwt()}"}

    # 1. Chiang Mai UTMB squad exposes full 2-week 10 official divisions sorted chronologically (11/28 ~ 12/06)
    cm_sq = create_squad_from_calendar_race("cal_2026_chiang_mai_utmb", publish=True, admin_uid="rgm_super_admin")
    assert cm_sq["group_selector_label"] == "选择参赛赛程分组"
    cm_opts = cm_sq["group_options"]
    cm_items = cm_sq["group_option_items"]
    assert len(cm_opts) == 10 and len(cm_items) == 10
    expected_cm_items = [
        ("Pagoda 50 白天组", "2026-11-28", "07:00", 57.0, 3600.0, False, "第一周 · 因他暖山"),
        ("Pagoda 50 夜间组", "2026-11-28", "18:00", 57.0, 3600.0, True, "第一周 · 因他暖山"),
        ("Inthanon 20", "2026-11-29", "07:00", 20.0, 800.0, False, "第一周 · 因他暖山"),
        ("Elephant 100", "2026-12-04", "08:00", 100.0, 5500.0, False, "第二周 · 清迈PAO"),
        ("Chiang Dao 160", "2026-12-04", "10:00", 173.0, 9800.0, False, "第二周 · 清迈PAO"),
        ("Hmong 50 白天组", "2026-12-05", "06:00", 63.0, 3000.0, False, "第二周 · 清迈PAO"),
        ("Suthep 20 夜间组", "2026-12-05", "16:00", 26.0, 1100.0, True, "第二周 · 清迈PAO"),
        ("Hmong 50 夜间组", "2026-12-05", "18:00", 63.0, 3000.0, True, "第二周 · 清迈PAO"),
        ("Suthep 20 白天组", "2026-12-06", "06:30", 26.0, 1100.0, False, "第二周 · 清迈PAO"),
        ("Chedi 20", "2026-12-06", "07:30", 17.0, 700.0, False, "第二周 · 清迈PAO"),
    ]
    for idx, (exp_lbl, exp_d, exp_t, exp_km, exp_el, exp_night, exp_stage) in enumerate(expected_cm_items):
        it = cm_items[idx]
        assert it["label"] == exp_lbl
        assert it["start_date"] == exp_d
        assert it["start_time"] == exp_t
        assert float(it["distance_km"]) == exp_km
        assert float(it["elevation_gain_m"]) == exp_el
        assert bool(it["is_night"]) is exp_night
        assert it["stage"] == exp_stage
    assert not any("破3精英组" in opt for opt in cm_opts)

    # 2. Guangzhou 100 FUGA has 100公里组 / 60公里组 / 30公里组 via GET /api/races/squads
    create_squad_from_calendar_race("cal_2027_guangzhou_100_fuga", publish=True, admin_uid="rgm_super_admin")
    sq_trail = client.get("/api/races/squads?category=trail").json()["squads"]
    gz_sq = next((s for s in sq_trail if s.get("calendar_race_id") == "cal_2027_guangzhou_100_fuga"), None)
    assert gz_sq is not None
    assert gz_sq["group_selector_label"] == "选择参赛赛程分组"
    assert gz_sq["group_options"] == ["⛰️ 100公里组", "🌲 60公里组", "🥾 30公里组"]

    # 3. Trail race without explicit divisions falls back to TRAIL_DEFAULT_GROUP_OPTIONS (including 100英里组 & 100公里组)
    fallback_opts = build_race_group_options("trail", None, 50.0)
    assert fallback_opts == list(TRAIL_DEFAULT_GROUP_OPTIONS)
    custom_cal = upsert_calendar_race(
        {
            "race_name": "2027 测试无组别越野赛",
            "race_date": "2027-04-18",
            "race_category": "trail",
            "country": "中国",
            "region": "china",
            "city": "宁波",
        }
    )
    custom_sq = create_squad_from_calendar_race(custom_cal["id"], publish=True, admin_uid="rgm_super_admin")
    assert custom_sq["group_options"] == list(TRAIL_DEFAULT_GROUP_OPTIONS)

    # 4. Joining Chiang Mai UTMB with Hmong 50 夜间组 syncs start_date=2026-12-05, 63.0km, elev 3000m; Pagoda 50 白天组 syncs 2026-11-28, 57.0km
    uid = f"u_trail_div_{int(time.time() * 1000)}"
    LocalStore.upsert_profile(uid, {"display_name": "越野跑友测试"})
    user_headers = {"Authorization": f"Bearer {_make_user_jwt(uid)}"}
    hmong_night_val = next(i["value"] for i in cm_items if i["label"] == "Hmong 50 夜间组")
    join_res = client.post(
        f"/api/races/squads/{cm_sq['id']}/join",
        headers=user_headers,
        json={
            "user_id": uid,
            "pace_group": hmong_night_val,
            "target_time": "12:00:00",
            "sync_race_plan": True,
        },
    )
    assert join_res.status_code == 200, join_res.text

    with sqlite3.connect(DB_PATH) as conn:
        part_row = conn.execute(
            "SELECT pace_group FROM club_event_participants WHERE club_id = ? AND user_id = ?",
            (cm_sq["id"], uid),
        ).fetchone()
        assert part_row is not None and part_row[0] == hmong_night_val

        plan_row = conn.execute(
            "SELECT race_type, race_date, target_time, race_info FROM race_plans WHERE user_id = ? AND SUBSTR(race_date, 1, 10) = '2026-12-05' AND LOWER(name) LIKE '%chiang mai%'",
            (uid,),
        ).fetchone()
        assert plan_row is not None
        assert plan_row[0] == "越野跑"
        assert plan_row[1].startswith("2026-12-05")
        assert plan_row[2] == "12:00:00"
        plan_info = json.loads(plan_row[3] or "{}")
        assert float(plan_info["race_distance_km"]) == 63.0
        assert float(plan_info["elevation_gain_m"]) == 3000.0
        assert plan_info["start_time"] == "18:00"
        assert plan_info["race_group"] == hmong_night_val

    uid2 = f"u_trail_w1_{int(time.time() * 1000)}"
    LocalStore.upsert_profile(uid2, {"display_name": "清迈第一周跑友"})
    user2_headers = {"Authorization": f"Bearer {_make_user_jwt(uid2)}"}
    pagoda_day_val = next(i["value"] for i in cm_items if i["label"] == "Pagoda 50 白天组")
    join_res2 = client.post(
        f"/api/races/squads/{cm_sq['id']}/join",
        headers=user2_headers,
        json={
            "user_id": uid2,
            "pace_group": pagoda_day_val,
            "target_time": "10:30:00",
            "sync_race_plan": True,
        },
    )
    assert join_res2.status_code == 200, join_res2.text
    with sqlite3.connect(DB_PATH) as conn:
        w1_plan = conn.execute(
            "SELECT race_date, race_info FROM race_plans WHERE user_id = ? AND SUBSTR(race_date, 1, 10) = '2026-11-28'",
            (uid2,),
        ).fetchone()
        assert w1_plan is not None
        w1_info = json.loads(w1_plan[1] or "{}")
        assert float(w1_info["race_distance_km"]) == 57.0
        assert float(w1_info["elevation_gain_m"]) == 3600.0
        assert w1_info["start_time"] == "07:00"

    # 5. Primary group-run event detail endpoint carries trail group_options, group_option_items & multi-week summary
    ev_res = client.get(
        f"/api/team/{cm_sq['id']}/events/{cm_sq['primary_event_id']}?user_id={uid}",
        headers=admin_headers,
    )
    assert ev_res.status_code == 200, ev_res.text
    ev_data = ev_res.json()["event"]
    assert ev_data["group_selector_label"] == "选择参赛赛程分组"
    assert ev_data["group_options"] == cm_opts
    assert len(ev_data["group_option_items"]) == 10
    assert "第一周·因他暖山" in ev_data["pace_requirement"] and "第二周·清迈PAO" in ev_data["pace_requirement"]

    # 6. Relay race (2026第六届商学院环淀山湖人车接力赛) exposes 商学院组 / 复旦组 / 大众跑团组
    sq_relay = client.get("/api/races/squads?category=relay").json()["squads"]
    ds_sq = next((s for s in sq_relay if s["id"] == "club_race_dianshan_relay_2026"), None)
    assert ds_sq is not None
    assert ds_sq["group_selector_label"] == "选择赛事组别"
    assert ds_sq["group_options"] == ["🏫 商学院组", "🎓 复旦组", "🏃 大众跑团组"]

    ds_ev_res = client.get(
        f"/api/team/{ds_sq['id']}/events/{ds_sq['primary_event_id']}?user_id={uid}",
        headers=admin_headers,
    )
    assert ds_ev_res.status_code == 200, ds_ev_res.text
    ds_ev = ds_ev_res.json()["event"]
    assert ds_ev["pace_requirement"] == "商学院组 / 复旦组 / 大众跑团组"
    assert ds_ev["group_selector_label"] == "选择赛事组别"
    assert ds_ev["group_options"] == ["🏫 商学院组", "🎓 复旦组", "🏃 大众跑团组"]

    # 7. Backfill upgrade when an older DB row still has '全配速分组集结' and old 5-leg distances_json
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            "UPDATE global_race_calendar SET distances_json = '[]' WHERE id = 'cal_2026_dianshan_lake_relay'"
        )
        conn.execute(
            "UPDATE clubs SET race_distances_json = '[]' WHERE id = 'club_race_dianshan_relay_2026'"
        )
        conn.execute(
            "UPDATE club_events SET pace_requirement = '全配速分组集结' WHERE club_id = 'club_race_dianshan_relay_2026' AND is_race_primary = 1"
        )
        conn.commit()

    seed_initial_race_catalog_and_squads()
    ds_ev_after = client.get(
        f"/api/team/{ds_sq['id']}/events/{ds_sq['primary_event_id']}?user_id={uid}",
        headers=admin_headers,
    ).json()["event"]
    assert ds_ev_after["pace_requirement"] == "商学院组 / 复旦组 / 大众跑团组"
    assert ds_ev_after["group_options"] == ["🏫 商学院组", "🎓 复旦组", "🏃 大众跑团组"]

    # 8. Legacy Chiang Mai UTMB DB row (4 distances, race_date=2026-12-04) upgrades cleanly on seed
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            "UPDATE global_race_calendar SET race_date = '2026-12-04', distances_json = '[{\"label\":\"Suthep 50\",\"distance_km\":51.0}]' WHERE id = 'cal_2026_chiang_mai_utmb'"
        )
        conn.execute(
            "UPDATE clubs SET race_date = '2026-12-04', race_distances_json = '[{\"label\":\"Suthep 50\",\"distance_km\":51.0}]' WHERE id = ?",
            (cm_sq["id"],),
        )
        conn.execute(
            "UPDATE club_events SET pace_requirement = '全配速分组集结' WHERE club_id = ? AND is_race_primary = 1",
            (cm_sq["id"],),
        )
        conn.commit()

    seed_initial_race_catalog_and_squads()
    cm_ev_after = client.get(
        f"/api/team/{cm_sq['id']}/events/{cm_sq['primary_event_id']}?user_id={uid}",
        headers=admin_headers,
    ).json()["event"]
    assert len(cm_ev_after["group_option_items"]) == 10
    # Shared DB festival start date is 2026-11-28, while uid (joined Hmong 50 night) sees personalized 2026-12-05
    assert cm_ev_after["default_start_date"] == "2026-11-28"
    assert cm_ev_after["start_date"] == "2026-12-05"
    cm_ev_guest = client.get(
        f"/api/team/{cm_sq['id']}/events/{cm_sq['primary_event_id']}",
        headers=admin_headers,
    ).json()["event"]
    assert cm_ev_guest["start_date"] == "2026-11-28"
    assert cm_ev_after["end_date"] == "2026-12-06"
    assert "第一周·因他暖山" in cm_ev_after["pace_requirement"]


def test_personalized_division_meet_time_and_plan_sync_for_multi_date_race():
    """Runners in different divisions see their own meet_time/target_km without mutating the shared event row."""
    from utils.race_squad_store import create_squad_from_calendar_race

    reset_rate_limits()
    init_db()
    ensure_race_hub_schema()
    seed_initial_race_catalog_and_squads()

    client = TestClient(app)
    admin_headers = {"Authorization": f"Bearer {_make_super_admin_jwt()}"}

    cm_sq = create_squad_from_calendar_race("cal_2026_chiang_mai_utmb", publish=True, admin_uid="rgm_super_admin")
    club_id = cm_sq["id"]
    event_id = cm_sq["primary_event_id"]

    ts_tag = int(time.time() * 1000)
    uid_a = f"test_cm_div_runner_a_{ts_tag}"
    uid_b = f"test_cm_div_runner_b_{ts_tag}"
    uid_c = f"test_cm_div_runner_c_{ts_tag}"
    uid_guest = f"test_cm_div_guest_{ts_tag}"
    for uid, name in [
        (uid_a, "清迈160跑友A"),
        (uid_b, "清迈50夜跑友B"),
        (uid_c, "清迈50日跑友C"),
    ]:
        LocalStore.upsert_profile(uid, {"display_name": name})

    opts = cm_sq["group_options"]
    chiang_dao_160 = next(o for o in opts if "Chiang Dao 160" in o)
    hmong_50_night = next(o for o in opts if "Hmong 50 夜间组" in o)
    pagoda_50_day = next(o for o in opts if "Pagoda 50 白天组" in o)
    hmong_50_day = next(o for o in opts if "Hmong 50 白天组" in o)

    for uid, group_opt, target_t in [
        (uid_a, chiang_dao_160, "34:00:00"),
        (uid_b, hmong_50_night, "11:00:00"),
        (uid_c, pagoda_50_day, "10:00:00"),
    ]:
        res = client.post(
            f"/api/races/squads/{club_id}/join",
            headers={"Authorization": f"Bearer {_make_user_jwt(uid)}"},
            json={
                "user_id": uid,
                "pace_group": group_opt,
                "target_time": target_t,
                "sync_race_plan": True,
            },
        )
        assert res.status_code == 200, res.text

    # 1. Event detail returns per-viewer meet_time, start_date & target_km without mutating shared DB row
    ev_a = client.get(f"/api/team/{club_id}/events/{event_id}?user_id={uid_a}", headers=admin_headers).json()["event"]
    ev_b = client.get(f"/api/team/{club_id}/events/{event_id}?user_id={uid_b}", headers=admin_headers).json()["event"]
    ev_c = client.get(f"/api/team/{club_id}/events/{event_id}?user_id={uid_c}", headers=admin_headers).json()["event"]
    ev_guest = client.get(f"/api/team/{club_id}/events/{event_id}?user_id={uid_guest}", headers=admin_headers).json()["event"]

    assert ev_a["meet_time"] == "2026-12-04 10:00"
    assert ev_a["start_date"] == "2026-12-04"
    assert float(ev_a["target_km"]) == 173.0
    assert ev_a["is_personalized_schedule"] is True
    assert ev_a["selected_division_meta"]["label"] == "Chiang Dao 160"

    assert ev_b["meet_time"] == "2026-12-05 18:00"
    assert ev_b["start_date"] == "2026-12-05"
    assert float(ev_b["target_km"]) == 63.0
    assert ev_b["is_personalized_schedule"] is True

    assert ev_c["meet_time"] == "2026-11-28 07:00"
    assert ev_c["start_date"] == "2026-11-28"
    assert float(ev_c["target_km"]) == 57.0
    assert ev_c["is_personalized_schedule"] is True

    assert ev_guest["meet_time"] == "2026-11-28 07:00"
    assert ev_guest["is_personalized_schedule"] is False

    with sqlite3.connect(DB_PATH) as conn:
        shared_row = conn.execute(
            "SELECT meet_time, start_date, target_km FROM club_events WHERE id = ?",
            (event_id,),
        ).fetchone()
        assert shared_row[0] == "2026-11-28 07:00"

    # 2. Club event list & upcoming runs helpers/endpoints also return viewer-specific meet_time/target_km
    list_b = client.get(f"/api/team/{club_id}/events?user_id={uid_b}", headers=admin_headers).json()["events"]
    prim_b = next(e for e in list_b if e["id"] == event_id)
    assert prim_b["meet_time"] == "2026-12-05 18:00"
    assert float(prim_b["target_km"]) == 63.0
    assert prim_b["is_personalized_schedule"] is True

    up_b = client.get(f"/api/team/upcoming-runs/{uid_b}", headers=admin_headers).json()["upcoming_runs"]
    up_prim_b = next(e for e in up_b if e["id"] == event_id)
    assert up_prim_b["meet_time"] == "2026-12-05 18:00"
    assert float(up_prim_b["target_km"]) == 63.0

    # Mock Beijing "now" to 2026-11-26 so Chiang Mai 2026 events remain upcoming regardless of host wall-clock
    with patch("utils.local_store.datetime") as mock_dt:
        mock_dt.utcnow.return_value = datetime(2026, 11, 26, 2, 0, 0)
        mock_dt.side_effect = lambda *a, **kw: datetime(*a, **kw)
        grp_runs_b = LocalStore.get_user_upcoming_group_runs(uid_b, limit=10)
    grp_prim_b = next(e for e in grp_runs_b if e["id"] == event_id)
    assert grp_prim_b["meet_time"] == "2026-12-05 18:00"
    assert float(grp_prim_b["target_km"]) == 63.0
    assert grp_prim_b["is_personalized_schedule"] is True

    # 3. Switching Runner A via 修改分队 (POST /checkin) immediately updates meet_time & existing race_plans row
    sw_res = client.post(
        f"/api/team/{club_id}/events/{event_id}/checkin",
        headers={"Authorization": f"Bearer {_make_user_jwt(uid_a)}"},
        json={"user_id": uid_a, "pace_group": hmong_50_day, "post_to_wall": False},
    )
    assert sw_res.status_code == 200, sw_res.text

    ev_a_after = client.get(f"/api/team/{club_id}/events/{event_id}?user_id={uid_a}", headers=admin_headers).json()["event"]
    assert ev_a_after["meet_time"] == "2026-12-05 06:00"
    assert ev_a_after["start_date"] == "2026-12-05"
    assert float(ev_a_after["target_km"]) == 63.0
    assert ev_a_after["is_personalized_schedule"] is True

    with sqlite3.connect(DB_PATH) as conn:
        plans_a = conn.execute(
            "SELECT race_date, race_info FROM race_plans WHERE user_id = ?",
            (uid_a,),
        ).fetchall()
        assert len(plans_a) == 1
        assert str(plans_a[0][0])[:10] == "2026-12-05"
        plan_info = json.loads(plans_a[0][1] or "{}")
        assert float(plan_info["race_distance_km"]) == 63.0
        assert plan_info["start_time"] == "06:00"
        assert plan_info["race_group"] == hmong_50_day


def test_race_squad_logo_auto_resolution_backfill_and_admin_update():
    """Race squads auto-select curated/category race logos on creation & backfill, and admins can update them."""
    from utils.race_squad_store import (
        create_squad_from_calendar_race,
        upsert_calendar_race,
    )

    reset_rate_limits()
    init_db()
    ensure_race_hub_schema()
    seed_initial_race_catalog_and_squads()

    client = TestClient(app)
    admin_headers = {"Authorization": f"Bearer {_make_super_admin_jwt()}"}
    user_headers = {"Authorization": f"Bearer {_make_user_jwt('u_logo_checker')}"}

    # 1. Chiang Mai UTMB uses bundled official logo & /api/race-logos serves HTTP 200
    cm_sq = create_squad_from_calendar_race("cal_2026_chiang_mai_utmb", publish=True, admin_uid="rgm_super_admin")
    assert cm_sq["logo_url"] == "/api/race-logos/chiang_mai_utmb.jpg"

    static_res = client.get("/api/race-logos/chiang_mai_utmb.jpg")
    assert static_res.status_code == 200
    assert "image" in (static_res.headers.get("content-type") or "").lower()

    # 2. Legacy Chiang Mai UTMB DB row still holding generic /api/avatars/rgm-logo.png gets backfilled automatically
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("UPDATE clubs SET logo_url = '/api/avatars/rgm-logo.png' WHERE id = ?", (cm_sq["id"],))
        conn.execute("UPDATE global_race_calendar SET logo_url = NULL WHERE id = 'cal_2026_chiang_mai_utmb'")
        conn.commit()
    seed_initial_race_catalog_and_squads()
    with sqlite3.connect(DB_PATH) as conn:
        cm_logo_after = conn.execute("SELECT logo_url FROM clubs WHERE id = ?", (cm_sq["id"],)).fetchone()[0]
        assert cm_logo_after == "/api/race-logos/chiang_mai_utmb.jpg"

    # 3. Creating a brand new trail/marathon/relay squad without explicit logo_url resolves its category/series emblem
    cal_new = upsert_calendar_race(
        {
            "race_name": "2027 大理苍山越野赛",
            "race_date": "2027-05-15",
            "race_category": "trail",
            "country": "中国",
            "region": "china",
            "city": "大理",
        }
    )
    sq_new = create_squad_from_calendar_race(cal_new["id"], publish=True, admin_uid="rgm_super_admin")
    assert sq_new["logo_url"] == "/api/race-logos/default_trail.svg"
    assert "/api/avatars/rgm-logo.png" not in sq_new["logo_url"]

    # 4. Super Admin can update race squad logo via PUT /api/races/admin/squads/{club_id} & seed won't overwrite custom logo
    custom_logo = "/api/avatars/custom_admin_cm_logo.png"
    upd_res = client.put(
        f"/api/races/admin/squads/{cm_sq['id']}",
        headers=admin_headers,
        json={"logo_url": custom_logo},
    )
    assert upd_res.status_code == 200, upd_res.text
    assert upd_res.json()["squad"]["logo_url"] == custom_logo

    with sqlite3.connect(DB_PATH) as conn:
        cal_logo = conn.execute(
            "SELECT logo_url FROM global_race_calendar WHERE id = 'cal_2026_chiang_mai_utmb'"
        ).fetchone()[0]
        ev_cov = conn.execute(
            "SELECT cover_image FROM club_events WHERE club_id = ? AND is_race_primary = 1",
            (cm_sq["id"],),
        ).fetchone()[0]
        assert cal_logo == custom_logo
        assert ev_cov == custom_logo

    # Re-seeding preserves the admin's custom uploaded logo
    seed_initial_race_catalog_and_squads()
    with sqlite3.connect(DB_PATH) as conn:
        kept_logo = conn.execute("SELECT logo_url FROM clubs WHERE id = ?", (cm_sq["id"],)).fetchone()[0]
        assert kept_logo == custom_logo

    # Clearing logo_url via PUT resets back to the curated race logo
    reset_res = client.put(
        f"/api/races/admin/squads/{cm_sq['id']}",
        headers=admin_headers,
        json={"logo_url": ""},
    )
    assert reset_res.status_code == 200, reset_res.text
    assert reset_res.json()["squad"]["logo_url"] == "/api/race-logos/chiang_mai_utmb.jpg"

    # 5. Fetch-logo endpoint requires Super Admin auth & resolves fallback emblem safely
    unauth_fetch = client.post(
        "/api/races/admin/fetch-logo",
        headers=user_headers,
        json={"club_id": cm_sq["id"]},
    )
    assert unauth_fetch.status_code in (401, 403)

    ok_fetch = client.post(
        "/api/races/admin/fetch-logo",
        headers=admin_headers,
        json={"club_id": cm_sq["id"]},
    )
    assert ok_fetch.status_code == 200, ok_fetch.text
    assert ok_fetch.json()["logo_url"] == "/api/race-logos/chiang_mai_utmb.jpg"

    # 6. Upcoming group run & club event APIs carry club_logo + cover_image for miniapp cards
    uid_card = "u_logo_card_viewer"
    LocalStore.upsert_profile(uid_card, {"display_name": "卡面Logo跑友"})
    j_card = client.post(
        f"/api/races/squads/{cm_sq['id']}/join",
        headers={"Authorization": f"Bearer {_make_user_jwt(uid_card)}"},
        json={"user_id": uid_card, "pace_group": cm_sq["group_options"][0]},
    )
    assert j_card.status_code == 200, j_card.text

    ev_list_card = client.get(
        f"/api/team/{cm_sq['id']}/events?user_id={uid_card}",
        headers=admin_headers,
    ).json()["events"]
    prim_card = next(e for e in ev_list_card if e["id"] == cm_sq["primary_event_id"])
    assert prim_card["club_logo"] == "/api/race-logos/chiang_mai_utmb.jpg"
    assert prim_card["cover_image"] == "/api/race-logos/chiang_mai_utmb.jpg"

    with patch("utils.local_store.datetime") as mock_dt:
        mock_dt.utcnow.return_value = datetime(2026, 11, 26, 2, 0, 0)
        mock_dt.side_effect = lambda *a, **kw: datetime(*a, **kw)
        up_card = LocalStore.get_user_upcoming_group_runs(uid_card, limit=10)
    up_prim_card = next(e for e in up_card if e["id"] == cm_sq["primary_event_id"])
    assert up_prim_card["club_logo"] == "/api/race-logos/chiang_mai_utmb.jpg"
    assert up_prim_card["cover_image"] == "/api/race-logos/chiang_mai_utmb.jpg"


def test_race_logo_ssrf_ico_parser_and_mocked_fetch(monkeypatch):
    """SSRF guard, ICO embedded PNG extraction, noise filtering, and mocked live logo download work cleanly."""
    import os
    import struct
    from utils.local_store import DB_PATH
    from utils.race_squad_store import (
        _RaceLogoHTMLParser,
        _extract_ico_image_bytes,
        _is_safe_public_http_url,
        fetch_official_race_logo_to_local,
    )

    # 1. SSRF blocks localhost/private/metadata IP literals
    assert _is_safe_public_http_url("http://127.0.0.1/logo.png") is False
    assert _is_safe_public_http_url("http://169.254.169.254/latest/meta-data") is False
    assert _is_safe_public_http_url("http://localhost:8000/test.png") is False
    assert _is_safe_public_http_url("http://10.0.0.5/logo.png") is False
    assert _is_safe_public_http_url("file:///etc/passwd") is False

    # 2. ICO extractor pulls embedded PNG cleanly
    tiny_png = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x02\x00\x00\x00\x02"
        b"\x08\x06\x00\x00\x00r\xb6\r$\x00\x00\x00\x10IDATx\x9ccddbf\xa0\x040Q"
        b"\x00\x00\x01\x06\x00\x09\xa0\x8d\x1c\x18\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    ico_hdr = b"\x00\x00\x01\x00\x01\x00" + bytes([32, 32, 0, 0, 1, 0, 32, 0]) + struct.pack("<II", len(tiny_png), 22)
    ext, extracted = _extract_ico_image_bytes(ico_hdr + tiny_png)
    assert ext == ".png"
    assert extracted == tiny_png

    # 3. HTML parser drops supporter/press-release noise & percent-encodes spaces
    parser = _RaceLogoHTMLParser("https://example-marathon.org/")
    parser.feed(
        """
        <html><head>
          <meta property="og:image" content="/press-release/Photo 2.jpg"/>
          <link rel="icon" href="/favicon.ico"/>
        </head><body>
          <img class="supporter-logo" src="/supporter/Logo.png"/>
          <img class="header-logo" src="/images/Official Logo.png"/>
        </body></html>
        """
    )
    cands = parser.ranked_candidates()
    assert not any("supporter" in c for c in cands)
    assert not any("press-release" in c for c in cands)
    assert "https://example-marathon.org/images/Official%20Logo.png" in cands

    # 4. Mocked HTTP logo fetch saves validated PNG under avatars dir (cleaned afterward)
    import utils.race_squad_store as rss

    monkeypatch.setattr(rss, "_is_safe_public_http_url", lambda u: str(u).startswith("https://"))

    class FakeResp:
        def __init__(self, url, ctype, content=b"", text=""):
            self.url = url
            self.status_code = 200
            self.headers = {"Content-Type": ctype}
            self.content = content
            self.text = text

    class FakeSession:
        def __init__(self):
            self.headers = {}

        def get(self, url, timeout=5, allow_redirects=True, verify=True):
            if url.endswith(".png"):
                return FakeResp(url, "image/png", content=tiny_png)
            return FakeResp(
                url,
                "text/html; charset=utf-8",
                text='<html><head><link rel="apple-touch-icon" href="/site-logo.png"></head></html>',
            )

    import requests

    monkeypatch.setattr(requests, "Session", FakeSession)
    saved_rel = fetch_official_race_logo_to_local("https://example-marathon.org", race_key="test_mock_race")
    assert saved_rel and saved_rel.startswith("/api/avatars/race_logo_") and saved_rel.endswith(".png")
    saved_abs = os.path.join(os.path.dirname(os.path.dirname(DB_PATH)), "data", "avatars", os.path.basename(saved_rel))
    if not os.path.exists(saved_abs):
        # Match module path used by fetch_official_race_logo_to_local
        saved_abs = os.path.join(os.path.dirname(os.path.dirname(rss.__file__)), "data", "avatars", os.path.basename(saved_rel))
    assert os.path.exists(saved_abs)
    os.remove(saved_abs)


def test_chongqing_marathon_2027_date_and_idempotent_migration():
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        row = conn.execute(
            "SELECT race_date, race_start_time, registration_status, canonical_key FROM global_race_calendar WHERE id = ?",
            ("cal_2027_chongqing_marathon",),
        ).fetchone()
    assert row is not None
    assert row["race_date"] == "2027-01-10"
    assert row["race_start_time"] == "08:00"
    assert row["registration_status"] == "已抽签"
    assert row["canonical_key"] == "2027-01-10::2027重庆马拉松"

    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            UPDATE global_race_calendar
            SET race_date = '2027-03-21',
                race_start_time = '07:30',
                registration_status = '即将开启',
                canonical_key = '2027-03-21::2027重庆马拉松'
            WHERE id = 'cal_2027_chongqing_marathon'
            """
        )
        conn.commit()

    seed_initial_race_catalog_and_squads()

    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        migrated = conn.execute(
            "SELECT race_date, race_start_time, registration_status, canonical_key FROM global_race_calendar WHERE id = ?",
            ("cal_2027_chongqing_marathon",),
        ).fetchone()
    assert migrated is not None
    assert migrated["race_date"] == "2027-01-10"
    assert migrated["race_start_time"] == "08:00"
    assert migrated["registration_status"] == "已抽签"
    assert migrated["canonical_key"] == "2027-01-10::2027重庆马拉松"


def test_official_race_dates_migration_cascade_and_dead_domain_cleanup():
    from utils.race_squad_store import create_squad_from_calendar_race

    expected_official = {
        "cal_2026_shenzhen_marathon": ("2026-12-06", None, "07:30"),
        "cal_2027_xiamen_marathon": ("2027-01-10", None, "07:00"),
        "cal_2027_nanjing_xianlin_hm": ("2027-02-28", None, "08:00"),
        "cal_2027_wuxi_marathon": ("2027-03-14", None, "07:00"),
        "cal_2027_shanghai_half_marathon": ("2027-03-21", None, "07:00"),
        "cal_2027_london_marathon": ("2027-04-24", "2027-04-25", "09:30"),
        "cal_2027_utmb_mont_blanc": ("2027-08-22", "2027-08-28", "18:00"),
    }
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        for cid, (exp_d, exp_e, exp_t) in expected_official.items():
            row = conn.execute(
                "SELECT race_date, race_end_date, race_start_time FROM global_race_calendar WHERE id = ?",
                (cid,),
            ).fetchone()
            assert row is not None, f"Missing {cid}"
            assert row["race_date"] == exp_d, f"{cid} date={row['race_date']} != {exp_d}"
            assert row["race_end_date"] == exp_e, f"{cid} end={row['race_end_date']} != {exp_e}"
            assert row["race_start_time"] == exp_t, f"{cid} time={row['race_start_time']} != {exp_t}"

    # Create a linked squad for Xiamen Marathon, revert DB row to stale 2027-01-03 07:30, then re-seed
    xm_sq = create_squad_from_calendar_race("cal_2027_xiamen_marathon", publish=True, admin_uid="rgm_super_admin")
    assert xm_sq["id"]

    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            UPDATE global_race_calendar
            SET race_date = '2027-01-03', race_start_time = '07:30', canonical_key = '2027-01-03::2027厦门马拉松'
            WHERE id = 'cal_2027_xiamen_marathon'
            """
        )
        conn.execute(
            "UPDATE clubs SET race_date = '2027-01-03', race_start_time = '07:30' WHERE id = ?",
            (xm_sq["id"],),
        )
        conn.execute(
            "UPDATE club_events SET start_date = '2027-01-03', meet_time = '2027-01-03 07:30' WHERE club_id = ? AND is_race_primary = 1",
            (xm_sq["id"],),
        )
        # Insert hallucinated dead-domain 10K row
        conn.execute(
            """
            INSERT INTO global_race_calendar (
                id, canonical_key, race_name, race_category, region, country, city,
                race_date, race_start_time, official_url, status, created_at, updated_at
            )
            VALUES (
                'cal_fake_westbund', '2027-04-10::fake', '2027假西岸10K', '10k', 'china', '中国', '上海',
                '2027-04-10', '07:30', 'https://www.westbund10k.com', 'active', '2026-11-30T00:00:00+08:00', '2026-11-30T00:00:00+08:00'
            )
            """
        )
        conn.commit()

    seed_initial_race_catalog_and_squads()

    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        xm_cal = conn.execute(
            "SELECT race_date, race_start_time FROM global_race_calendar WHERE id = 'cal_2027_xiamen_marathon'"
        ).fetchone()
        xm_club = conn.execute("SELECT race_date, race_start_time FROM clubs WHERE id = ?", (xm_sq["id"],)).fetchone()
        xm_ev = conn.execute(
            "SELECT start_date, meet_time FROM club_events WHERE club_id = ? AND is_race_primary = 1",
            (xm_sq["id"],),
        ).fetchone()
        fake_row = conn.execute("SELECT id FROM global_race_calendar WHERE id = 'cal_fake_westbund'").fetchone()

    assert xm_cal["race_date"] == "2027-01-10" and xm_cal["race_start_time"] == "07:00"
    assert xm_club["race_date"] == "2027-01-10" and xm_club["race_start_time"] == "07:00"
    assert xm_ev["start_date"] == "2027-01-10" and xm_ev["meet_time"] == "2027-01-10 07:00"
    assert fake_row is None


def test_official_verification_gate_on_add_update_and_recheck():
    from utils.race_calendar_crawler import (
        recheck_upcoming_races_against_official_sites,
        verify_race_with_official_source,
    )
    from utils.race_squad_store import create_squad_from_calendar_race

    sa_headers = {"Authorization": f"Bearer {_make_super_admin_jwt()}"}

    def fake_reach(url, timeout=5.0):
        u = str(url or "")
        if "unreachable-fake.invalid" in u:
            return {"reachable": False, "reason": "dns_failed", "url": u, "status_code": None, "excerpt": ""}
        return {"reachable": True, "reason": "ok", "url": u, "status_code": 200, "title": "官网", "excerpt": "2027年1月10日 7:00开跑"}

    def fake_llm_verify(messages, *args, **kwargs):
        return json.dumps(
            {
                "verified": True,
                "is_confirmed_official": True,
                "official_url": "https://www.xmim.org",
                "race_date": "2027-01-10",
                "race_end_date": None,
                "race_start_time": "07:00",
                "location": "厦门国际会展中心",
                "registration_status": "报名已截止",
                "status": "active",
                "source_summary": "厦门马拉松官网(xmim.org)",
                "evidence": "官网竞赛规程确认2027-01-10 07:00发枪",
            },
            ensure_ascii=False,
        )

    with patch("utils.race_calendar_crawler.verify_official_url_reachable", side_effect=fake_reach), patch(
        "utils.race_calendar_crawler.llm_client.chat_completion", side_effect=fake_llm_verify
    ):
        # 1. Direct verifier detects discrepancy
        v = verify_race_with_official_source(
            race_name="2027 官网核验测试赛",
            race_date="2027-01-03",
            race_start_time="07:30",
            official_url="https://www.xmim.org",
            city="厦门",
        )
        assert v["verified"] is True and v["is_confirmed_official"] is True
        assert len(v["discrepancies"]) == 2
        assert {d["field"] for d in v["discrepancies"]} == {"race_date", "race_start_time"}

        # 2. POST with unreachable URL -> 400
        bad_url_res = client.post(
            "/api/races/admin/calendar",
            headers=sa_headers,
            json={
                "race_name": "2027 无效官网测试赛",
                "race_date": "2027-01-10",
                "race_start_time": "07:00",
                "official_url": "https://unreachable-fake.invalid",
                "verify_official": True,
            },
        )
        assert bad_url_res.status_code == 400

        # 3. POST with wrong date + verify_official=True -> 409 OFFICIAL_MISMATCH
        mismatch_res = client.post(
            "/api/races/admin/calendar",
            headers=sa_headers,
            json={
                "race_name": "2027 核验阻断测试赛",
                "race_date": "2027-01-03",
                "race_start_time": "07:30",
                "official_url": "https://www.xmim.org",
                "city": "厦门",
                "verify_official": True,
                "auto_sync_official": False,
            },
        )
        assert mismatch_res.status_code == 409, mismatch_res.text
        detail = mismatch_res.json()["detail"]
        assert detail["code"] == "OFFICIAL_MISMATCH"
        assert detail["official_data"]["race_date"] == "2027-01-10"

        # 4. POST with auto_sync_official=True saves corrected official date automatically
        synced_res = client.post(
            "/api/races/admin/calendar",
            headers=sa_headers,
            json={
                "race_name": "2027 自动同步官网测试赛",
                "race_date": "2027-01-03",
                "race_start_time": "07:30",
                "official_url": "https://www.xmim.org",
                "city": "厦门",
                "verify_official": True,
                "auto_sync_official": True,
            },
        )
        assert synced_res.status_code == 200, synced_res.text
        saved_cal = synced_res.json()["race"]
        assert saved_cal["race_date"] == "2027-01-10"
        assert saved_cal["race_start_time"] == "07:00"

        # 5. PUT with stale date + auto_sync_official=True cascades to linked squad
        sq = create_squad_from_calendar_race(saved_cal["id"], publish=True, admin_uid="rgm_super_admin")
        put_res = client.put(
            f"/api/races/admin/calendar/{saved_cal['id']}",
            headers=sa_headers,
            json={
                "race_date": "2027-01-03",
                "race_start_time": "07:30",
                "verify_official": True,
                "auto_sync_official": True,
            },
        )
        assert put_res.status_code == 200, put_res.text
        assert put_res.json()["race"]["race_date"] == "2027-01-10"

        # Force calendar & linked squad stale again and test verify-official apply_updates + batch recheck
        with sqlite3.connect(DB_PATH) as conn:
            conn.execute(
                "UPDATE global_race_calendar SET race_date = '2027-01-03', race_start_time = '07:30' WHERE id = ?",
                (saved_cal["id"],),
            )
            conn.execute(
                "UPDATE clubs SET race_date = '2027-01-03', race_start_time = '07:30' WHERE id = ?",
                (sq["id"],),
            )
            conn.commit()

        v_apply = client.post(
            "/api/races/admin/calendar/verify-official",
            headers=sa_headers,
            json={"calendar_race_id": saved_cal["id"], "apply_updates": True},
        )
        assert v_apply.status_code == 200, v_apply.text
        assert v_apply.json()["updated"] is True
        assert v_apply.json()["race"]["race_date"] == "2027-01-10"

        with sqlite3.connect(DB_PATH) as conn:
            conn.row_factory = sqlite3.Row
            cl_row = conn.execute("SELECT race_date, race_start_time FROM clubs WHERE id = ?", (sq["id"],)).fetchone()
        assert cl_row["race_date"] == "2027-01-10" and cl_row["race_start_time"] == "07:00"

        # Batch recheck also works deterministically
        with sqlite3.connect(DB_PATH) as conn:
            conn.execute(
                "UPDATE global_race_calendar SET race_date = '2027-01-03', race_start_time = '07:30', last_verified_at = '2026-01-01' WHERE id = ?",
                (saved_cal["id"],),
            )
            conn.commit()
        rec_res = recheck_upcoming_races_against_official_sites(
            days=180,
            limit=3,
            auto_apply=True,
            now_bj=datetime(2026, 12, 15, 10, 0, 0),
        )
        assert rec_res["checked_count"] >= 1
        assert rec_res["verified_count"] >= 1
        assert rec_res["error_count"] == 0

    # 6. Crawler rejects non-recheck crawled races whose official_url is unreachable
    def fake_crawl_with_dead_url(messages, *args, **kwargs):
        return json.dumps(
            {
                "races": [
                    {
                        "race_name": "2027 虚假域名测试赛",
                        "race_date": "2027-05-01",
                        "race_start_time": "07:00",
                        "country": "中国",
                        "region": "china",
                        "city": "上海",
                        "race_category": "10k",
                        "distance_km": 10.0,
                        "official_url": "https://unreachable-fake.invalid",
                    }
                ]
            },
            ensure_ascii=False,
        )

    with patch("utils.race_calendar_crawler.verify_official_url_reachable", side_effect=fake_reach), patch(
        "utils.race_calendar_crawler.llm_client.chat_completion", side_effect=fake_crawl_with_dead_url
    ):
        crawl_rej = run_weekly_global_race_crawl(
            trigger_source="test_url_gate",
            enable_live_search=True,
            recheck_only=False,
            now_bj=datetime(2026, 12, 15, 10, 0, 0),
        )
        assert crawl_rej["added_count"] == 0
        assert crawl_rej["rejected_count"] >= 4







