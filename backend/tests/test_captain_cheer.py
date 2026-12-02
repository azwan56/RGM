import sqlite3
import time

import jwt
import pytest
from fastapi.testclient import TestClient

import routers.coach as coach_mod
import routers.miniapp as miniapp_mod
import utils.local_store as ls_mod
from config import settings
from main import app
from utils.captain_cheer import (
    CAPTAIN_CHEER_ENABLED,
    enrich_activities_with_captain_cheer,
    generate_activity_captain_cheer,
)
from utils.local_store import LocalStore, init_db


client = TestClient(app)


def _make_jwt(uid: str) -> str:
    return jwt.encode(
        {
            "sub": uid,
            "uid": uid,
            "aud": "authenticated",
            "exp": int(time.time()) + 3600,
        },
        settings.SUPABASE_JWT_SECRET,
        algorithm="HS256",
    )


@pytest.fixture
def isolated_db(tmp_path, monkeypatch):
    db_file = tmp_path / "test_captain_cheer_disabled.db"
    monkeypatch.setattr(ls_mod, "DB_PATH", str(db_file))
    monkeypatch.setattr(miniapp_mod, "DB_PATH", str(db_file))
    monkeypatch.setattr(coach_mod, "DB_PATH", str(db_file))
    LocalStore.invalidate_uid_cache()
    init_db()
    yield db_file


def _seed_club_and_run():
    LocalStore.upsert_profile("cap_owner_1", {"display_name": "老周", "gender": "male"})
    LocalStore.upsert_profile("runner_mem_1", {"display_name": "陈晓韵", "gender": "female"})
    with sqlite3.connect(ls_mod.DB_PATH) as conn:
        conn.execute(
            "INSERT OR REPLACE INTO clubs (id, name, invite_code, owner_id, status) VALUES (?, ?, ?, ?, 'active')",
            ("club_cheer_off", "滨江晨跑团", "CHOFF1", "cap_owner_1"),
        )
        for uid, role in (("cap_owner_1", "owner"), ("runner_mem_1", "member")):
            conn.execute(
                """
                INSERT OR REPLACE INTO club_memberships (id, club_id, user_id, role, status, privacy_consent)
                VALUES (?, ?, ?, ?, 'active', 1)
                """,
                (f"cm_off_{uid}", "club_cheer_off", uid, role),
            )
        conn.execute(
            """
            INSERT OR REPLACE INTO activities (
                id, user_id, name, sport_type, start_time, distance_meters,
                moving_time_seconds, avg_pace_str, exclude_mode
            ) VALUES (?, ?, ?, 'Run', '2026-11-10T07:00:00+08:00', 10000.0, 3000, '5:00', 'normal')
            """,
            ("act_off_1", "runner_mem_1", "滨江晨跑10K"),
        )
        conn.commit()


def test_captain_cheer_retired_across_helpers_and_all_endpoints(isolated_db):
    assert CAPTAIN_CHEER_ENABLED is False
    _seed_club_and_run()

    # Direct helper calls clear captain_cheer without generating captain commentary
    sample = {
        "id": "act_off_1",
        "user_id": "runner_mem_1",
        "name": "滨江晨跑10K",
        "sport_type": "Run",
        "start_time": "2026-11-10T07:00:00+08:00",
        "distance_meters": 10000.0,
        "captain_cheer": "stale",
        "captain_cheer_meta": {"club_id": "club_cheer_off"},
    }
    enrich_activities_with_captain_cheer([sample], club_id="club_cheer_off")
    assert sample["captain_cheer"] is None
    assert sample["captain_cheer_meta"] is None

    cheer, meta = generate_activity_captain_cheer(sample, club_id="club_cheer_off")
    assert cheer is None
    assert meta is None

    # Club feed
    rows, _ = LocalStore.get_club_recent_activities("club_cheer_off", current_uid="cap_owner_1", limit=10)
    assert rows and rows[0]["captain_cheer"] is None and rows[0]["captain_cheer_meta"] is None

    headers = {"Authorization": f"Bearer {_make_jwt('runner_mem_1')}"}

    # Dashboard
    dash = client.get("/api/miniapp/dashboard/runner_mem_1", headers=headers)
    assert dash.status_code == 200
    for item in dash.json().get("recent_activities") or []:
        assert item.get("captain_cheer") is None
        assert item.get("captain_cheer_meta") is None

    # Recent & monthly activities
    rec = client.get("/api/miniapp/activities/runner_mem_1", headers=headers)
    assert rec.status_code == 200
    assert rec.json()["activities"][0]["captain_cheer"] is None

    mon = client.get("/api/miniapp/activities/month/runner_mem_1?year=2026&month=11", headers=headers)
    assert mon.status_code == 200
    assert mon.json()["activities"][0]["captain_cheer"] is None

    # Track detail
    trk = client.get("/api/miniapp/activities/act_off_1/track?club_id=club_cheer_off", headers=headers)
    assert trk.status_code == 200
    tj = trk.json()
    assert tj.get("captain_cheer") is None
    assert tj.get("captain_cheer_meta") is None
    assert tj["activity"].get("captain_cheer") is None

    # Personal share card
    sc = client.get("/api/miniapp/personal-share-card/runner_mem_1?activity_id=act_off_1", headers=headers)
    assert sc.status_code == 200
    assert sc.json().get("captain_cheer") is None
    assert sc.json().get("captain_cheer_meta") is None
