import hashlib
import os
import tempfile
import time
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def isolated_env(monkeypatch):
    fd, tmp_db = tempfile.mkstemp(suffix="_rgm_invite_only.db")
    os.close(fd)
    import utils.local_store as ls
    import middleware.auth as auth_mw

    old_db_env = os.environ.get("RGM_DB_PATH")
    old_ls_db = ls.DB_PATH
    monkeypatch.setenv("RGM_PAUSE_SOLO_REGISTRATION", "1")
    os.environ["RGM_DB_PATH"] = tmp_db
    ls.DB_PATH = tmp_db
    ls.init_db()

    from main import app

    client = TestClient(app)
    yield client, ls.LocalStore, auth_mw

    if old_db_env is not None:
        os.environ["RGM_DB_PATH"] = old_db_env
    else:
        os.environ.pop("RGM_DB_PATH", None)
    ls.DB_PATH = old_ls_db
    try:
        os.remove(tmp_db)
    except OSError:
        pass


def test_registration_policy_and_uninvited_new_user_blocked_403(isolated_env):
    client, LocalStore, _ = isolated_env
    ts = int(time.time() * 1000)

    pol_res = client.get("/api/auth/registration-policy")
    assert pol_res.status_code == 200
    assert pol_res.json()["solo_registration_paused"] is True
    assert pol_res.json()["invite_only"] is True

    fake_openid = f"o_uninvited_{ts}"
    # 1. check_only returns 200 without creating user
    with patch("routers.auth.wechat_client.code_to_session", return_value={"openid": fake_openid}):
        chk = client.post(
            "/api/auth/wechat/miniapp-login",
            json={"code": f"wx_chk_{ts}", "check_only": True},
        )
    assert chk.status_code == 200
    assert chk.json()["found_existing"] is False
    assert chk.json()["uid"] is None
    assert chk.json()["solo_registration_paused"] is True

    # 2. Direct uninvited new registration MUST return 403 INVITE_ONLY_REGISTRATION & create nothing
    with patch("routers.auth.wechat_client.code_to_session", return_value={"openid": fake_openid}):
        res = client.post(
            "/api/auth/wechat/miniapp-login",
            json={"code": f"wx_new_{ts}", "nick_name": "自由跑友A"},
        )
    assert res.status_code == 403
    body = res.json()
    assert body["code"] == "INVITE_ONLY_REGISTRATION"
    assert body["solo_registration_paused"] is True
    assert LocalStore.get_profile_by_openid(fake_openid) is None


def test_regular_member_cannot_invite_new_user_and_share_info_hides_code(isolated_env):
    client, LocalStore, _ = isolated_env
    ts = int(time.time() * 1000)

    owner_uid = f"u_inv_owner_{ts}"
    member_uid = f"u_inv_member_{ts}"
    LocalStore.upsert_profile(owner_uid, {"display_name": "张团长"})
    LocalStore.upsert_profile(member_uid, {"display_name": "普通队员小李"})

    club = LocalStore.create_club(
        owner_id=owner_uid,
        name=f"沪上菁英跑团_{ts}",
        description="团长教练严格邀请制测试",
        city="上海",
        join_mode="invite",
        invite_code=f"ELITE{ts % 10000}",
    )
    club_id = club["id"]
    LocalStore.join_club_by_id(member_uid, club_id, invite_code=club["invite_code"])

    # Member share-info MUST hide invite_code & signal restriction
    share_member = client.get(f"/api/team/{club_id}/share-info?user_id={member_uid}")
    assert share_member.status_code == 200
    sm_json = share_member.json()
    assert sm_json["can_invite_new_users"] is False
    assert sm_json["solo_registration_paused"] is True
    assert sm_json["invite_code"] == ""

    # Member invite preview shows cannot register brand-new user directly
    inv_member = client.get(f"/api/team/{club_id}/invite-info?inviter_uid={member_uid}")
    assert inv_member.status_code == 200
    assert inv_member.json()["inviter_is_leader"] is False
    assert inv_member.json()["can_register_new_user"] is False

    # New user trying to register via regular member invite_club_id + inviter_uid is BLOCKED
    new_openid = f"o_by_mem_{ts}"
    with patch("routers.auth.wechat_client.code_to_session", return_value={"openid": new_openid}):
        res = client.post(
            "/api/auth/wechat/miniapp-login",
            json={
                "code": f"wx_mem_{ts}",
                "nick_name": "朋友甲",
                "invite_club_id": club_id,
                "inviter_uid": member_uid,
            },
        )
    assert res.status_code == 403
    assert res.json()["code"] == "INVITE_ONLY_REGISTRATION"
    assert LocalStore.get_profile_by_openid(new_openid) is None


def test_owner_and_coach_invites_register_and_auto_join_club(isolated_env):
    client, LocalStore, _ = isolated_env
    ts = int(time.time() * 1000)

    owner_uid = f"u_lead_owner_{ts}"
    coach_uid = f"u_lead_coach_{ts}"
    LocalStore.upsert_profile(owner_uid, {"display_name": "王团长"})
    LocalStore.upsert_profile(coach_uid, {"display_name": "刘教练"})

    club = LocalStore.create_club(
        owner_id=owner_uid,
        name=f"朝阳精英跑团_{ts}",
        description="团长与教练带练",
        city="北京",
        join_mode="invite",
        invite_code=f"CY{ts % 10000}",
    )
    club_id = club["id"]
    LocalStore.join_club_by_id(coach_uid, club_id, invite_code=club["invite_code"])
    role_res = client.post(
        f"/api/team/{club_id}/role",
        json={"operator_uid": owner_uid, "target_uid": coach_uid, "role": "coach"},
    )
    assert role_res.status_code == 200, role_res.text

    # 1. Owner invite -> registers & auto-joins club
    owner_invitee_oid = f"o_owner_inv_{ts}"
    with patch("routers.auth.wechat_client.code_to_session", return_value={"openid": owner_invitee_oid}):
        r_own = client.post(
            "/api/auth/wechat/miniapp-login",
            json={
                "code": f"wx_o_{ts}",
                "nick_name": "团长直邀新跑友",
                "invite_club_id": club_id,
                "inviter_uid": owner_uid,
            },
        )
    assert r_own.status_code == 200, r_own.text
    d_own = r_own.json()
    assert d_own["is_new_user"] is True
    assert d_own["joined_club_id"] == club_id
    assert d_own["joined_club_name"] == club["name"]

    # 2. Coach invite -> registers & auto-joins club
    coach_invitee_oid = f"o_coach_inv_{ts}"
    with patch("routers.auth.wechat_client.code_to_session", return_value={"openid": coach_invitee_oid}):
        r_coach = client.post(
            "/api/auth/wechat/miniapp-login",
            json={
                "code": f"wx_c_{ts}",
                "nick_name": "教练直邀新跑友",
                "invite_club_id": club_id,
                "inviter_uid": coach_uid,
            },
        )
    assert r_coach.status_code == 200, r_coach.text
    d_coach = r_coach.json()
    assert d_coach["is_new_user"] is True
    assert d_coach["joined_club_id"] == club_id

    members = LocalStore.get_club_members(club_id)
    member_ids = {m["user_id"] for m in members}
    assert d_own["uid"] in member_ids
    assert d_coach["uid"] in member_ids


def test_valid_invite_code_registers_and_auto_joins_and_rejects_invalid_code(isolated_env):
    client, LocalStore, _ = isolated_env
    ts = int(time.time() * 1000)

    owner_uid = f"u_code_owner_{ts}"
    LocalStore.upsert_profile(owner_uid, {"display_name": "代码团长"})
    club_code = f"JOIN{ts % 10000}"
    club = LocalStore.create_club(
        owner_id=owner_uid,
        name=f"西湖晨跑团_{ts}",
        description="凭邀请码注册并自动入团",
        city="杭州",
        join_mode="invite",
        invite_code=club_code,
    )
    club_id = club["id"]

    # Invalid code rejected 403
    bad_oid = f"o_bad_code_{ts}"
    with patch("routers.auth.wechat_client.code_to_session", return_value={"openid": bad_oid}):
        r_bad = client.post(
            "/api/auth/wechat/miniapp-login",
            json={"code": f"wx_bad_{ts}", "invite_code": "INVALID999"},
        )
    assert r_bad.status_code == 403
    assert r_bad.json()["code"] == "INVITE_ONLY_REGISTRATION"
    assert LocalStore.get_profile_by_openid(bad_oid) is None

    # Valid code creates user AND auto-joins club
    good_oid = f"o_good_code_{ts}"
    with patch("routers.auth.wechat_client.code_to_session", return_value={"openid": good_oid}):
        r_ok = client.post(
            "/api/auth/wechat/miniapp-login",
            json={
                "code": f"wx_ok_{ts}",
                "nick_name": "凭码入团新人",
                "invite_code": club_code.lower(),
            },
        )
    assert r_ok.status_code == 200, r_ok.text
    d_ok = r_ok.json()
    assert d_ok["is_new_user"] is True
    assert d_ok["joined_club_id"] == club_id
    assert any(m["user_id"] == d_ok["uid"] for m in LocalStore.get_club_members(club_id))


def test_existing_wechat_user_still_logs_in_and_web_qr_new_user_blocked(isolated_env):
    client, LocalStore, _ = isolated_env
    ts = int(time.time() * 1000)

    # Pre-existing solo runner profile
    old_oid = f"o_existing_solo_{ts}"
    old_uid = f"u_wx_{hashlib.md5(old_oid.encode('utf-8')).hexdigest()[:10]}"
    LocalStore.upsert_profile(
        old_uid,
        {
            "id": old_uid,
            "wechat_openid": old_oid,
            "display_name": "老自由跑友",
            "garmin_connected": 0,
            "created_at": "2026-01-01T00:00:00Z",
        },
    )

    with patch("routers.auth.wechat_client.code_to_session", return_value={"openid": old_oid}):
        r_old = client.post(
            "/api/auth/wechat/miniapp-login",
            json={"code": f"wx_old_{ts}"},
        )
    assert r_old.status_code == 200
    assert r_old.json()["uid"] == old_uid
    assert r_old.json()["is_new_user"] is False

    # Uninvited brand-new user confirming Web QR session MUST return 403 INVITE_ONLY_REGISTRATION
    qr_create = client.post("/api/auth/wechat/web-qr/create", json={"env_version": "release"})
    assert qr_create.status_code == 200
    scene_id = qr_create.json()["scene_id"]

    new_webqr_oid = f"o_webqr_new_{ts}"
    with patch("routers.auth.wechat_client.code_to_session", return_value={"openid": new_webqr_oid}):
        r_qr = client.post(
            "/api/auth/wechat/web-qr/confirm",
            json={"scene_id": scene_id, "code": f"wx_qr_{ts}", "display_name": "偷跑新人"},
        )
    assert r_qr.status_code == 403
    assert r_qr.json()["code"] == "INVITE_ONLY_REGISTRATION"
    assert LocalStore.get_profile_by_openid(new_webqr_oid) is None


def test_public_invite_preview_works_under_strict_auth(isolated_env, monkeypatch):
    client, LocalStore, auth_mw = isolated_env
    ts = int(time.time() * 1000)

    owner_uid = f"u_pub_owner_{ts}"
    LocalStore.upsert_profile(owner_uid, {"display_name": "严格鉴权团长"})
    club_code = f"PUB{ts % 10000}"
    club = LocalStore.create_club(
        owner_id=owner_uid,
        name=f"公开预览跑团_{ts}",
        description="未登录预览邀请卡测试",
        city="深圳",
        join_mode="invite",
        invite_code=club_code,
    )
    club_id = club["id"]

    with patch.object(auth_mw, "is_strict_auth_mode", return_value=True):
        r_pol = client.get("/api/auth/registration-policy")
        assert r_pol.status_code == 200

        r_inv = client.get(f"/api/team/{club_id}/invite-info?inviter_uid={owner_uid}")
        assert r_inv.status_code == 200
        assert r_inv.json()["inviter_is_leader"] is True
        assert r_inv.json()["can_register_new_user"] is True

        r_code = client.get(f"/api/team/invite-by-code?invite_code={club_code}&inviter_uid={owner_uid}")
        assert r_code.status_code == 200
        assert r_code.json()["club"]["id"] == club_id
