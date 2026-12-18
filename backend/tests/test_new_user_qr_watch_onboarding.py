import base64
import os
import sqlite3
import tempfile
import time
from datetime import datetime, timedelta
from unittest.mock import patch

import jwt
import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def sim_env():
    fd, tmp_db = tempfile.mkstemp(suffix="_rgm_qr_onboarding.db")
    os.close(fd)
    import utils.local_store as ls
    import routers.auth as auth_router

    old_env = os.environ.get("RGM_DB_PATH")
    old_ls_db = ls.DB_PATH
    os.environ["RGM_DB_PATH"] = tmp_db
    ls.DB_PATH = tmp_db
    ls.init_db()

    with auth_router._PENDING_LOCK:
        auth_router.PENDING_MFA_ADAPTERS.clear()
        auth_router.PENDING_COROS_2FA_ADAPTERS.clear()

    from main import app

    client = TestClient(app)
    yield client, ls.LocalStore, auth_router
    with auth_router._PENDING_LOCK:
        auth_router.PENDING_MFA_ADAPTERS.clear()
        auth_router.PENDING_COROS_2FA_ADAPTERS.clear()
    if old_env is not None:
        os.environ["RGM_DB_PATH"] = old_env
    else:
        os.environ.pop("RGM_DB_PATH", None)
    ls.DB_PATH = old_ls_db
    try:
        os.remove(tmp_db)
    except OSError:
        pass


def test_new_user_club_qr_garmin_mfa_region_fallback_and_merge(sim_env):
    client, LocalStore, _ = sim_env
    ts = int(time.time() * 1000)

    # 1. Owner creates a club with an invite code and generates share QR
    owner_uid = f"u_qr_owner_{ts}"
    LocalStore.upsert_profile(owner_uid, {"display_name": "宋团长"})
    club = LocalStore.create_club(
        owner_id=owner_uid,
        name=f"上海世纪跑团_{ts}",
        description="扫码入团与Garmin直连测试",
        city="上海",
        join_mode="invite",
        invite_code="SH2026",
    )
    club_id = club["id"]

    captured_unlimit_calls = []

    def fake_unlimit(scene, page="pages/team/team", width=280, env_version="release"):
        captured_unlimit_calls.append({"scene": scene, "page": page})
        return b"\xff\xd8\xff" + b"0" * 600  # > 500 bytes dummy JPEG

    with (
        patch("utils.wechat.wechat_client.get_wxacode_by_path", return_value=None),
        patch("utils.wechat.wechat_client.get_wxacode_unlimit", side_effect=fake_unlimit),
    ):
        share_res = client.get(f"/api/team/{club_id}/share-info?user_id={owner_uid}")
    assert share_res.status_code == 200
    assert captured_unlimit_calls, "Fallback get_wxacode_unlimit should have been called"
    fallback_scene = captured_unlimit_calls[0]["scene"]
    assert "c=SH2026" in fallback_scene
    assert "u=" in fallback_scene
    assert len(fallback_scene) <= 32

    # 2. Brand-new user scans QR -> preview card via /api/team/invite-by-code, then registers with invite context
    inv_res = client.get(
        f"/api/team/invite-by-code?invite_code=sh2026&inviter_uid={owner_uid}"
    )
    assert inv_res.status_code == 200
    inv_json = inv_res.json()
    assert inv_json["club"]["id"] == club_id
    assert inv_json["one_click_join"] is True
    assert inv_json["can_register_new_user"] is True

    with patch("routers.auth.wechat_client.code_to_session", return_value={"openid": f"oid_garmin_{ts}"}):
        login_res = client.post(
            "/api/auth/wechat/miniapp-login",
            json={
                "code": f"wx_g_{ts}",
                "invite_club_id": club_id,
                "invite_code": "SH2026",
                "inviter_uid": owner_uid,
            },
        )
    assert login_res.status_code == 200
    u_data = login_res.json()
    wx_uid = u_data["uid"]
    wx_token = u_data["token"]
    assert u_data["is_new_user"] is True
    assert u_data["display_name"].startswith("跑者_")
    assert u_data["joined_club_id"] == club_id

    # 3. Verify invite card status after auto-join
    inv_res_after = client.get(
        f"/api/team/invite-by-code?invite_code=sh2026&user_id={wx_uid}&inviter_uid={owner_uid}"
    )
    assert inv_res_after.status_code == 200
    assert inv_res_after.json()["is_club_member"] is True

    # 4. User picks WeChat nickname & joins club via invite card
    join_res = client.post(
        "/api/team/join-club",
        json={
            "user_id": wx_uid,
            "club_id": club_id,
            "invite_code": "SH2026",
            "privacy_consent": True,
            "display_name": "林佳明",
            "inviter_uid": owner_uid,
            "via_invite": True,
        },
    )
    assert join_res.status_code == 200
    assert join_res.json()["display_name"] == "林佳明"

    # 5. Simulate an earlier Garmin profile that exists on international domain garmin.com
    legacy_uid = f"u_garmin_legacy_{ts}"
    LocalStore.upsert_profile(
        legacy_uid,
        {
            "display_name": "林佳明",
            "garmin_email": "runner_garmin@example.com",
            "garmin_domain": "garmin.com",
            "garmin_connected": 0,
        },
    )

    class FakeGarminAdapter:
        def __init__(self, email, password, domain="garmin.cn"):
            self.email = email
            self.password = password
            self.domain = domain
            self.needs_mfa = False
            self.last_error = ""
            self.client = "mock_client"
            self.token_path = f"/tmp/nonexistent_garmin_{ts}.json"
            self.auth_blocked_path = f"/tmp/nonexistent_garmin_block_{ts}.flag"

        def login(self, use_token=False):
            if self.domain == "garmin.cn":
                self.last_error = "401 Unauthorized"
                return False
            # garmin.com requires 6-digit MFA
            self.needs_mfa = True
            return False

        def complete_mfa(self, code):
            return code == "654321"

    with (
        patch("routers.auth.HAS_GARMINCONNECT", True),
        patch("routers.auth.GarminAdapter", FakeGarminAdapter),
        patch("routers.sync.sync_single_user", return_value={"success": True}),
    ):
        # First tap submits with accidental whitespace + garmin.cn -> auto-switches to garmin.com & requests MFA
        bind_step1 = client.post(
            "/api/auth/garmin/bind",
            headers={"Authorization": f"Bearer {wx_token}"},
            json={
                "uid": wx_uid,
                "email": " runner_garmin@example.com ",
                "password": "secret_garmin_pw",
                "domain": "garmin.cn",
            },
        )
        assert bind_step1.status_code == 200, bind_step1.text
        step1_json = bind_step1.json()
        assert step1_json["needs_mfa"] is True
        assert step1_json["domain"] == "garmin.com"

        # Second tap submits 6-digit MFA code
        bind_step2 = client.post(
            "/api/auth/garmin/bind",
            headers={"Authorization": f"Bearer {wx_token}"},
            json={
                "uid": wx_uid,
                "email": " runner_garmin@example.com ",
                "password": "secret_garmin_pw",
                "domain": "garmin.com",
                "mfa_code": "654321",
            },
        )
        assert bind_step2.status_code == 200, bind_step2.text
        step2_json = bind_step2.json()
        assert step2_json["connected"] is True
        assert step2_json["uid"] == legacy_uid
        assert step2_json["garmin_email"] == "runner_garmin@example.com"
        assert step2_json["garmin_domain"] == "garmin.com"
        assert step2_json["token"]
        decoded = jwt.decode(step2_json["token"], options={"verify_signature": False})
        assert decoded["uid"] == legacy_uid

    # 6. Verify club status accurately shows Garmin bound & default goals remain 0
    nm_res = client.get(f"/api/team/{club_id}/new-members?user_id={owner_uid}")
    assert nm_res.status_code == 200
    members = nm_res.json()["members"]
    g_member = next((m for m in members if m["user_id"] == legacy_uid), None)
    assert g_member is not None
    assert g_member["display_name"] == "林佳明"
    assert g_member["watch_bound"] is True
    assert g_member["watch_status_label"] == "已绑佳明"
    assert g_member["goal_set"] is False
    assert g_member["weekly_target_km"] == 0.0
    assert g_member["monthly_target_km"] == 0.0


def test_new_user_group_run_qr_coros_phone_2fa_resend(sim_env):
    client, LocalStore, _ = sim_env
    ts = int(time.time() * 1000)

    owner_uid = f"u_coros_owner_{ts}"
    LocalStore.upsert_profile(owner_uid, {"display_name": "陈团长"})
    club = LocalStore.create_club(
        owner_id=owner_uid,
        name=f"奥森晨跑团_{ts}",
        description="约跑海报扫码直达与COROS绑定测试",
        city="北京",
        join_mode="free",
    )
    club_id = club["id"]
    tomorrow = (datetime.utcnow() + timedelta(hours=8, days=1)).strftime("%Y-%m-%d")
    evt_res = client.post(
        f"/api/team/{club_id}/events",
        json={
            "operator_uid": owner_uid,
            "title": "奥森南园 10K 节奏跑",
            "event_type": "group_run",
            "start_date": tomorrow,
            "meet_time": f"{tomorrow} 06:30",
            "location": "奥森南门",
            "target_km": 10.0,
        },
    )
    assert evt_res.status_code == 200
    event_id = evt_res.json()["event_id"]

    # 1. Brand-new user scans group run poster -> WeChat login with leader/event invite
    with patch("routers.auth.wechat_client.code_to_session", return_value={"openid": f"oid_coros_{ts}"}):
        login_res = client.post(
            "/api/auth/wechat/miniapp-login",
            json={
                "code": f"wx_c_{ts}",
                "invite_club_id": club_id,
                "invite_event_id": event_id,
                "inviter_uid": owner_uid,
            },
        )
    assert login_res.status_code == 200
    uid = login_res.json()["uid"]
    token = login_res.json()["token"]
    assert login_res.json()["joined_club_id"] == club_id

    # 2. One-tap join event (already auto-joined club during invited login)
    join_evt = client.post(
        f"/api/team/{club_id}/events/{event_id}/join",
        json={
            "user_id": uid,
            "pace_group": "500配速组",
            "runner_role": "runner",
            "display_name": "陈高驰",
            "auto_join_club": True,
            "join_event": True,
            "inviter_uid": owner_uid,
        },
    )
    assert join_evt.status_code == 200
    assert join_evt.json()["is_club_member"] is True

    # 3. Bind COROS with messy "+86 138-0013-8000" -> 2FA required -> resend -> submit code
    resend_calls = []

    class FakeCorosAdapter:
        def __init__(self, account, password="", domain="teamcnapi.coros.com"):
            self.account = account
            self.password = password
            self.domain = domain
            self.needs_2fa = False
            self.login_ticket = "ticket_coros_123"
            self.two_fa_account = account
            self.last_error = ""

        def login(self, force=True, trigger_2fa_sms=True):
            assert self.account == "13800138000", f"Phone was not sanitized: {self.account}"
            self.needs_2fa = True
            self.last_error = "已向手机发送短信验证码"
            return False

        def send_2fa_code(self):
            resend_calls.append(self.account)
            return True

        def complete_2fa(self, code):
            return code == "889900"

    with (
        patch("routers.auth.CorosAdapter", FakeCorosAdapter),
        patch("routers.sync.sync_single_user", return_value={"success": True}),
    ):
        b1 = client.post(
            "/api/auth/coros/bind",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "uid": uid,
                "account": "+86 138-0013-8000",
                "password": "coros_pw_123",
                "domain": "teamcnapi.coros.com",
            },
        )
        assert b1.status_code == 200, b1.text
        assert b1.json()["needs_2fa"] is True

        resend = client.post(
            "/api/auth/coros/resend-code",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "uid": uid,
                "account": "+86 138-0013-8000",
                "password": "coros_pw_123",
                "domain": "teamcnapi.coros.com",
            },
        )
        assert resend.status_code == 200, resend.text
        assert resend.json()["success"] is True
        assert resend_calls == ["13800138000"]

        b2 = client.post(
            "/api/auth/coros/bind",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "uid": uid,
                "account": "+86 138-0013-8000",
                "password": "coros_pw_123",
                "domain": "teamcnapi.coros.com",
                "code": "889900",
            },
        )
        assert b2.status_code == 200, b2.text
        b2_json = b2.json()
        assert b2_json["connected"] is True
        assert b2_json["coros_connected"] is True
        assert b2_json["coros_account"] == "13800138000"

    nm_res = client.get(f"/api/team/{club_id}/new-members?user_id={owner_uid}")
    assert nm_res.status_code == 200
    c_member = next((m for m in nm_res.json()["members"] if m["user_id"] == uid), None)
    assert c_member is not None
    assert c_member["display_name"] == "陈高驰"
    assert c_member["watch_bound"] is True
    assert c_member["watch_status_label"] == "已绑高驰"


def test_new_user_share_card_qr_apple_watch_bind_and_track_import(sim_env):
    client, LocalStore, _ = sim_env
    ts = int(time.time() * 1000)

    owner_uid = f"u_aw_owner_{ts}"
    LocalStore.upsert_profile(owner_uid, {"display_name": "周团长"})
    club = LocalStore.create_club(
        owner_id=owner_uid,
        name=f"滨江夜跑团_{ts}",
        description="个人分享卡落地与Apple Watch接入测试",
        city="上海",
        join_mode="invite",
        invite_code="AW8888",
    )
    club_id = club["id"]

    # 1. Brand-new user enters via club owner invite / invite code -> home dashboard loads with default 0 goals
    with patch("routers.auth.wechat_client.code_to_session", return_value={"openid": f"oid_aw_{ts}"}):
        login_res = client.post(
            "/api/auth/wechat/miniapp-login",
            json={
                "code": f"wx_a_{ts}",
                "invite_club_id": club_id,
                "invite_code": "AW8888",
                "inviter_uid": owner_uid,
            },
        )
    assert login_res.status_code == 200
    uid = login_res.json()["uid"]
    token = login_res.json()["token"]
    auth_headers = {"Authorization": f"Bearer {token}"}

    dash_res = client.get(f"/api/miniapp/dashboard/{uid}", headers=auth_headers)
    assert dash_res.status_code == 200
    dash = dash_res.json()
    assert dash["weekly_progress"]["target_week_km"] == 0.0
    assert dash["progress"]["target_month_km"] == 0.0
    assert dash["yearly_stats"]["target_year_km"] == 0.0

    # 2. User sets nickname from home starter card -> joins club by invite code
    prof_res = client.put(
        f"/api/profile/{uid}",
        headers=auth_headers,
        json={"display_name": "王苹果"},
    )
    assert prof_res.status_code == 200

    join_res = client.post(
        "/api/team/join",
        json={"user_id": uid, "invite_code": "AW8888", "privacy_consent": True},
    )
    assert join_res.status_code == 200
    assert join_res.json()["club"]["id"] == club_id

    # 3. User binds Apple Watch + imports GPX track file
    aw_bind = client.post(
        "/api/auth/apple-watch/bind",
        headers=auth_headers,
        json={"uid": uid, "inviter_uid": owner_uid},
    )
    assert aw_bind.status_code == 200, aw_bind.text
    assert aw_bind.json()["apple_watch_connected"] is True

    gpx_xml = """<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Apple Watch">
  <trk><name>Morning Run</name><trkseg>
    <trkpt lat="31.2000" lon="121.4500"><ele>10</ele><time>2026-12-01T00:00:00Z</time></trkpt>
    <trkpt lat="31.2090" lon="121.4500"><ele>12</ele><time>2026-12-01T00:05:00Z</time></trkpt>
    <trkpt lat="31.2180" lon="121.4500"><ele>14</ele><time>2026-12-01T00:10:00Z</time></trkpt>
  </trkseg></trk>
</gpx>""".encode("utf-8")
    import_res = client.post(
        "/api/sync/import-track-file",
        headers=auth_headers,
        json={
            "uid": uid,
            "filename": "apple_morning_run.gpx",
            "content_base64": base64.b64encode(gpx_xml).decode("ascii"),
            "source_brand": "apple_watch",
        },
    )
    assert import_res.status_code == 200, import_res.text
    imp_json = import_res.json()
    assert imp_json["success"] is True
    assert float(imp_json.get("distance_km") or 0) > 1.5

    # 4. Verify club status shows Apple Watch bound and mutual exclusion against dual brands
    nm_res = client.get(f"/api/team/{club_id}/new-members?user_id={owner_uid}")
    assert nm_res.status_code == 200
    aw_member = next((m for m in nm_res.json()["members"] if m["user_id"] == uid), None)
    assert aw_member is not None
    assert aw_member["display_name"] == "王苹果"
    assert aw_member["watch_bound"] is True
    assert aw_member["watch_status_label"] == "已绑苹果"

    # Simulate user who already has Garmin connected trying to mark Apple Watch
    garmin_uid = f"u_already_garmin_{ts}"
    LocalStore.upsert_profile(garmin_uid, {"display_name": "已绑佳明者", "garmin_connected": 1})
    conflict_res = client.post("/api/auth/apple-watch/bind", json={"uid": garmin_uid})
    assert conflict_res.status_code == 400
    assert "佳明" in conflict_res.json()["detail"]
