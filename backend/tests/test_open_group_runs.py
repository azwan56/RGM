import os
import sqlite3
import time
from datetime import datetime, timedelta
from unittest.mock import patch

import jwt
import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("RGM_DB_PATH", "/tmp/rgm_verify_open_runs_default.db")

from config import settings
from main import app
from utils.local_store import DB_PATH, LocalStore, init_db
from utils.race_squad_store import (
    OPEN_STANDALONE_CLUB_ID,
    close_expired_race_squads_and_open_runs,
    ensure_race_hub_schema,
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
    yield
    reset_rate_limits()


client = TestClient(app)


def test_standalone_open_run_with_zero_clubs_and_no_club_membership():
    ts = int(time.time() * 1000)
    creator = f"u_open_creator_{ts}"
    joiner = f"u_open_joiner_{ts}"
    LocalStore.upsert_profile(creator, {"display_name": "独立发起人", "email": "c@test.com", "phone": "13800001111"})
    LocalStore.upsert_profile(joiner, {"display_name": "路人跑友", "email": "j@test.com", "phone": "13800002222"})

    creator_headers = {"Authorization": f"Bearer {_make_user_jwt(creator)}"}
    joiner_headers = {"Authorization": f"Bearer {_make_user_jwt(joiner)}"}

    # Both creator and joiner start with 0 clubs
    assert client.get(f"/api/team/my-clubs/{creator}").json()["clubs"] == []
    assert client.get(f"/api/team/my-clubs/{joiner}").json()["clubs"] == []

    now_bj = datetime.utcnow() + timedelta(hours=8)
    meet_dt = now_bj + timedelta(days=2)
    start_date = meet_dt.strftime("%Y-%m-%d")
    meet_time = f"{start_date} 07:00"

    with patch("utils.wechat.wechat_client.ensure_ugc_text_safe", return_value=None):
        create_res = client.post(
            "/api/races/open-runs",
            headers=creator_headers,
            json={
                "creator_uid": creator,
                "title": f"徐汇滨江周末15K公开约跑_{ts}",
                "start_date": start_date,
                "meet_time": meet_time,
                "location": "徐汇滨江海事塔",
                "city": "上海",
                "target_km": 15.0,
                "pace_requirement": "500-530",
                "publish_to_plaza": True,
            },
        )
    assert create_res.status_code == 200, create_res.text
    evt = create_res.json()["open_run"]
    evt_id = evt["id"]
    assert evt["club_id"] == OPEN_STANDALONE_CLUB_ID
    assert evt["open_scope"] == "open_public"
    assert evt.get("publish_to_plaza") in (1, True)

    # Public plaza exposes zero PII & finds standalone run by city filter
    list_res = client.get("/api/races/open-runs?city=上海")
    assert list_res.status_code == 200
    _assert_no_pii(list_res.json())
    assert any(r["id"] == evt_id for r in list_res.json()["open_runs"])

    # Joiner signs up without joining any club (even if auto_join_club=True passed!)
    join_res = client.post(
        f"/api/races/open-runs/{evt_id}/join",
        headers=joiner_headers,
        json={"user_id": joiner, "pace_group": "515", "auto_join_club": True},
    )
    assert join_res.status_code == 200, join_res.text
    assert join_res.json().get("joined_club") in (False, None)

    # Joiner STILL has 0 clubs & onboarding club step False
    assert client.get(f"/api/team/my-clubs/{joiner}").json()["clubs"] == []
    assert client.get(f"/api/team/my-clubs/{creator}").json()["clubs"] == []
    onb = client.get(f"/api/profile/{joiner}/onboarding-status", headers=joiner_headers).json()
    assert onb["steps"]["club"] is False

    # Joiner receives Home upcoming_group_runs boarding pass
    dash = client.get(f"/api/miniapp/dashboard/{joiner}?include_home_extras=1", headers=joiner_headers).json()
    assert any(r["id"] == evt_id for r in (dash.get("upcoming_group_runs") or []))

    # Detail returns participants cleanly with zero PII
    det = client.get(f"/api/races/open-runs/{evt_id}?user_id={joiner}")
    assert det.status_code == 200
    det_json = det.json()
    _assert_no_pii(det_json)
    assert det_json["open_run"]["is_joined"] is True
    assert any(p["user_id"] == joiner for p in (det_json["open_run"].get("participants") or []))


def test_club_hosted_open_public_never_joins_club_or_org_and_qr_skips_join_club():
    ts = int(time.time() * 1000)
    owner = f"u_host_owner_{ts}"
    guest = f"u_open_guest_{ts}"
    LocalStore.upsert_profile(owner, {"display_name": "跑团团长"})
    LocalStore.upsert_profile(guest, {"display_name": "外部路人"})
    owner_headers = {"Authorization": f"Bearer {_make_user_jwt(owner)}"}
    guest_headers = {"Authorization": f"Bearer {_make_user_jwt(guest)}"}

    org = LocalStore.create_organization(
        name=f"大群联盟_{ts}",
        invite_code=f"OPENORG{ts % 10000}",
        description="大群测试",
        owner_id=owner,
    )
    club = LocalStore.create_club(owner, f"世纪公园跑团_{ts}", "开放约跑宿主团", city="上海", join_mode="approval")
    club_id = club["id"]
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("UPDATE clubs SET org_id = ? WHERE id = ?", (org["id"], club_id))
        conn.commit()

    now_bj = datetime.utcnow() + timedelta(hours=8)
    meet_dt = now_bj + timedelta(days=3)
    start_date = meet_dt.strftime("%Y-%m-%d")

    # Club creates open_public run with publish_to_plaza=False (link/QR only)
    with patch("utils.wechat.wechat_client.ensure_ugc_text_safe", return_value=None):
        ev_private_res = client.post(
            f"/api/team/{club_id}/events",
            headers=owner_headers,
            json={
                "operator_uid": owner,
                "title": f"仅限分享链接开放约跑_{ts}",
                "event_type": "group_run",
                "start_date": start_date,
                "meet_time": f"{start_date} 06:30",
                "location": "世纪公园1号门",
                "target_km": 12.0,
                "open_scope": "open_public",
                "publish_to_plaza": False,
            },
        )
    assert ev_private_res.status_code == 200, ev_private_res.text
    priv_evt_id = ev_private_res.json()["event_id"]

    # publish_to_plaza=0 must NOT leak into public plaza or community showcase/plaza!
    public_open = client.get("/api/races/open-runs").json()["open_runs"]
    assert not any(r["id"] == priv_evt_id for r in public_open)
    plaza_events = client.get("/api/community/showcase/plaza?tab=events").json().get("items", [])
    assert not any(r.get("id") == priv_evt_id for r in plaza_events)

    # Club creates second open_public run with publish_to_plaza=True -> visible on plaza
    with patch("utils.wechat.wechat_client.ensure_ugc_text_safe", return_value=None):
        ev_pub_res = client.post(
            f"/api/team/{club_id}/events",
            headers=owner_headers,
            json={
                "operator_uid": owner,
                "title": f"广场公开可搜约跑_{ts}",
                "event_type": "group_run",
                "start_date": start_date,
                "meet_time": f"{start_date} 07:30",
                "location": "世纪公园7号门",
                "target_km": 18.0,
                "open_scope": "open_public",
                "publish_to_plaza": True,
            },
        )
    assert ev_pub_res.status_code == 200, ev_pub_res.text
    pub_evt_id = ev_pub_res.json()["event_id"]
    public_open2 = client.get("/api/races/open-runs").json()["open_runs"]
    assert any(r["id"] == pub_evt_id for r in public_open2)

    # QR endpoint for open_public event routes to pages/group-run/group-run?...&open=1 WITHOUT action=join_club
    cached_qr_path = os.path.join(
        os.path.dirname(os.path.dirname(__file__)),
        "data",
        "avatars",
        f"wxacode_v2_open_release_{''.join(c for c in priv_evt_id if c.isalnum() or c in ('_', '-'))[:40]}.jpg",
    )
    try:
        with patch("utils.wechat.wechat_client.get_wxacode_unlimit", return_value=b"\x89PNG\r\n\x1a\nfakepng") as mock_wx:
            qr_res = client.get(f"/api/team/{club_id}/events/{priv_evt_id}/qrcode")
        assert qr_res.status_code == 200, qr_res.text
        qr_json = qr_res.json()
        qr_path = str(qr_json.get("path") or "")
        assert "pages/group-run/group-run" in qr_path
        assert "open=1" in qr_path
        assert "action=join_club" not in qr_path
        if mock_wx.called:
            assert mock_wx.call_args.kwargs.get("page") == "pages/group-run/group-run"
    finally:
        if os.path.exists(cached_qr_path):
            os.remove(cached_qr_path)

    # Guest joins the publish_to_plaza=0 open run via open link even with auto_join_club=True attempt
    join_priv = client.post(
        f"/api/team/{club_id}/events/{priv_evt_id}/join",
        headers=guest_headers,
        json={"user_id": guest, "pace_group": "500", "auto_join_club": True},
    )
    assert join_priv.status_code == 200, join_priv.text

    # Guest MUST NOT become club or org member!
    assert client.get(f"/api/team/my-clubs/{guest}").json()["clubs"] == []
    with sqlite3.connect(DB_PATH) as conn:
        cm = conn.execute(
            "SELECT 1 FROM club_memberships WHERE club_id = ? AND user_id = ?",
            (club_id, guest),
        ).fetchone()
        om = conn.execute(
            "SELECT 1 FROM organization_members WHERE org_id = ? AND user_id = ?",
            (org["id"], guest),
        ).fetchone()
    assert cm is None
    assert om is None

    # Guest DOES receive Home upcoming_group_runs boarding pass AND ?joined_only=1 sees joined hidden run
    dash = client.get(f"/api/miniapp/dashboard/{guest}?include_home_extras=1", headers=guest_headers).json()
    assert any(r["id"] == priv_evt_id for r in (dash.get("upcoming_group_runs") or []))
    joined_list = client.get(
        f"/api/races/open-runs?user_id={guest}&joined_only=1",
        headers=guest_headers,
    ).json()["open_runs"]
    assert any(r["id"] == priv_evt_id for r in joined_list)


def test_open_run_7day_post_window_then_auto_dissolution_preserves_activities():
    ts = int(time.time() * 1000)
    creator = f"u_open_life_{ts}"
    joiner = f"u_open_life_joiner_{ts}"
    LocalStore.upsert_profile(creator, {"display_name": "约跑老张"})
    LocalStore.upsert_profile(joiner, {"display_name": "约跑小李"})
    creator_headers = {"Authorization": f"Bearer {_make_user_jwt(creator)}"}
    joiner_headers = {"Authorization": f"Bearer {_make_user_jwt(joiner)}"}

    # Open run started 3 days ago (still inside 7-day post_race window right now)
    now_bj = datetime.utcnow() + timedelta(hours=8)
    start_3d_ago = now_bj - timedelta(days=3)
    start_date_str = start_3d_ago.strftime("%Y-%m-%d")
    meet_time_str = f"{start_date_str} 07:00"

    with patch("utils.wechat.wechat_client.ensure_ugc_text_safe", return_value=None):
        res = client.post(
            "/api/races/open-runs",
            headers=creator_headers,
            json={
                "creator_uid": creator,
                "title": f"黄浦江7天生命周期测试约跑_{ts}",
                "start_date": start_date_str,
                "meet_time": meet_time_str,
                "location": "外滩金牛广场",
                "city": "上海",
                "target_km": 10.0,
                "publish_to_plaza": True,
            },
        )
    assert res.status_code == 200, res.text
    evt_id = res.json()["open_run"]["id"]

    join_res = client.post(
        f"/api/races/open-runs/{evt_id}/join",
        headers=joiner_headers,
        json={"user_id": joiner},
    )
    assert join_res.status_code == 200

    # Personal activity for joiner (must remain untouched after dissolution)
    act_id = f"act_open_keep_{ts}"
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            INSERT INTO activities (
                id, user_id, name, sport_type, start_time,
                distance_meters, moving_time_seconds, avg_pace_str, elevation_gain_meters
            ) VALUES (?, ?, '外滩夜跑记录', 'running', ?, 10200, 3100, '5:04 /km', 20)
            """,
            (act_id, joiner, start_3d_ago.strftime("%Y-%m-%dT07:05:00")),
        )
        conn.commit()

    # Within 7 days: still active/post_race in plaza & Home
    assert any(r["id"] == evt_id for r in client.get("/api/races/open-runs").json()["open_runs"])
    dash_mid = client.get(f"/api/miniapp/dashboard/{joiner}?include_home_extras=1", headers=joiner_headers).json()
    assert any(r["id"] == evt_id for r in (dash_mid.get("upcoming_group_runs") or []))

    # Fast-forward past 7-day auto_close_at -> sweep closes open run completely
    expired_bj = now_bj + timedelta(days=5)
    sweep = close_expired_race_squads_and_open_runs(now_bj=expired_bj, force=True)
    assert sweep["closed_open_events"] >= 1

    # Disappears from plaza, club events, showcase plaza, Home
    assert not any(r["id"] == evt_id for r in client.get("/api/races/open-runs").json()["open_runs"])
    assert not any(
        r["id"] == evt_id
        for r in client.get(f"/api/team/{OPEN_STANDALONE_CLUB_ID}/events?user_id={joiner}").json()["events"]
    )
    plaza_events = client.get("/api/community/showcase/plaza?tab=events").json().get("items", [])
    assert not any(r.get("id") == evt_id for r in plaza_events)
    dash_end = client.get(f"/api/miniapp/dashboard/{joiner}?include_home_extras=1", headers=joiner_headers).json()
    assert not any(r["id"] == evt_id for r in (dash_end.get("upcoming_group_runs") or []))

    # Detail returns friendly closed status, join blocked
    det_closed = client.get(f"/api/races/open-runs/{evt_id}?user_id={joiner}")
    assert det_closed.status_code == 200
    assert det_closed.json()["open_run"]["is_closed"] is True
    assert det_closed.json()["open_run"]["status"] == "closed"

    late_join = client.post(
        f"/api/races/open-runs/{evt_id}/join",
        headers=joiner_headers,
        json={"user_id": joiner},
    )
    assert late_join.status_code == 400

    # Personal activity intact
    with sqlite3.connect(DB_PATH) as conn:
        assert conn.execute("SELECT 1 FROM activities WHERE id = ?", (act_id,)).fetchone() is not None


def test_open_runs_strict_auth_and_idor(monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setenv("RGM_STRICT_AUTH", "1")

    alice = f"u_open_alice_{int(time.time() * 1000)}"
    bob = f"u_open_bob_{int(time.time() * 1000)}"
    LocalStore.upsert_profile(alice, {"display_name": "Alice"})
    LocalStore.upsert_profile(bob, {"display_name": "Bob"})
    alice_headers = {"Authorization": f"Bearer {_make_user_jwt(alice)}"}

    # Public GET open-runs works without token
    assert client.get("/api/races/open-runs").status_code == 200

    # Unauthenticated POST fails 401/403
    assert (
        client.post(
            "/api/races/open-runs",
            json={"creator_uid": alice, "title": "未鉴权", "start_date": "2026-12-01", "location": "A"},
        ).status_code
        in (401, 403)
    )

    # Cross-user IDOR on create fails 403
    assert (
        client.post(
            "/api/races/open-runs",
            headers=alice_headers,
            json={"creator_uid": bob, "title": "冒充创建", "start_date": "2026-12-01", "location": "A"},
        ).status_code
        == 403
    )
