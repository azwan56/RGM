import io
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from PIL import Image

import routers.assistant as assistant_mod
import routers.coach as coach_mod
import utils.local_store as ls_mod
import utils.race_calendar_crawler as crawler_mod
from config import settings
from main import app
from utils.llm import (
    LLMClient,
    clear_vision_ocr_cache,
    get_llm_usage_summary,
)
from utils.local_store import LocalStore, init_db


@pytest.fixture()
def opt_env(tmp_path, monkeypatch):
    db_file = str(tmp_path / "llm_opt_test.db")
    monkeypatch.setattr(ls_mod, "DB_PATH", db_file)
    LocalStore.invalidate_uid_cache()
    assistant_mod.clear_nav_llm_cache()
    clear_vision_ocr_cache()
    init_db()
    with TestClient(app) as client:
        yield client


def test_coach_analysis_compact_prompt_and_fingerprint_cache(opt_env, monkeypatch):
    uid = "runner_opt_001"
    LocalStore.upsert_profile(uid, {
        "display_name": "测试跑者",
        "gender": "male",
        "years_running": 4,
        "marathon_pb": 12600,
    })

    calls = []

    def fake_chat(messages, **kwargs):
        calls.append({"messages": messages, "kwargs": kwargs})
        return json.dumps({
            "summary": "稳步推进专项期",
            "fitness_status": "体能基础良好",
            "periodization_phase": "专项期 (Specific Period)",
            "key_suggestions": ["控制有氧心率", "保持周跑量稳定", "重视睡前恢复"],
            "focus_workout_of_the_week": "热身2km + 3x3000m @ MP + 冷身2km",
            "recovery_advice": "保证8小时睡眠",
            "multi_race_strategy": {
                "macro_cycle_overview": "单目标聚焦",
                "race_timeline_advice": [],
                "conflict_resolution": "无赛程冲突",
            },
        }, ensure_ascii=False)

    monkeypatch.setattr(coach_mod.llm_client, "chat_completion", fake_chat)

    # First call invokes LLM with compact prompt + disable_thinking + qwen-plus
    r1 = opt_env.post("/api/coach/analysis", json={"uid": uid, "target_race": "上海马拉松", "target_time": "3:15:00"})
    assert r1.status_code == 200
    assert len(calls) == 1
    sys_msg = calls[0]["messages"][0]["content"]
    assert len(sys_msg) < 1200  # Down from 3980 chars (~75% reduction)
    assert calls[0]["kwargs"].get("model") == settings.LLM_MODEL_REASONING == "qwen-plus"
    assert calls[0]["kwargs"].get("disable_thinking") is True
    assert calls[0]["kwargs"].get("max_tokens") <= 1100

    # Second identical call hits fingerprint cache -> 0 LLM calls
    r2 = opt_env.post("/api/coach/analysis", json={"uid": uid, "target_race": "上海马拉松", "target_time": "3:15:00"})
    assert r2.status_code == 200
    assert r2.json().get("cache_hit") is True
    assert len(calls) == 1

    # Explicit force_refresh bypasses cache
    r3 = opt_env.post(
        "/api/coach/analysis",
        json={"uid": uid, "target_race": "上海马拉松", "target_time": "3:15:00", "force_refresh": True},
    )
    assert r3.status_code == 200
    assert len(calls) == 2


def test_coach_chat_routes_fast_vs_complex_tier(opt_env, monkeypatch):
    uid = "runner_chat_002"
    LocalStore.upsert_profile(uid, {"display_name": "小跑", "gender": "male"})

    captured = []

    def fake_chat(messages, **kwargs):
        captured.append({"messages": messages, "kwargs": kwargs})
        return "可以跑，建议控制心率在142bpm以内轻松完成8公里。"

    monkeypatch.setattr(coach_mod.llm_client, "chat_completion", fake_chat)

    # Simple routine question -> qwen-flash
    r_simple = opt_env.post("/api/coach/chat", json={"uid": uid, "message": "今天能轻松跑8公里吗？"})
    assert r_simple.status_code == 200
    assert captured[-1]["kwargs"]["model"] == settings.LLM_MODEL_FAST == "qwen-flash"
    assert captured[-1]["kwargs"]["max_tokens"] <= 420
    assert captured[-1]["kwargs"]["disable_thinking"] is True

    # Injury / complex question -> qwen-plus
    r_complex = opt_env.post(
        "/api/coach/chat",
        json={"uid": uid, "message": "最近右膝盖外侧下坡刺痛，距离越野赛还有10天怎么减量？", "rpe": 8},
    )
    assert r_complex.status_code == 200
    assert captured[-1]["kwargs"]["model"] == settings.LLM_MODEL_WORKHORSE == "qwen-plus"


def test_assistant_top8_catalog_and_ttl_cache(opt_env, monkeypatch):
    monkeypatch.setattr(assistant_mod.llm_client, "_get_client", lambda: object())
    calls = []

    def fake_chat(messages, **kwargs):
        calls.append({"messages": messages, "kwargs": kwargs})
        return json.dumps({
            "primary_id": "privacy-settings",
            "alternative_ids": ["data-purge"],
            "reply": "已前往隐私开关页。",
            "confidence": 0.94,
        }, ensure_ascii=False)

    monkeypatch.setattr(assistant_mod.llm_client, "chat_completion", fake_chat)

    r1 = opt_env.post("/api/assistant/navigate", json={"query": "不想让别人看到我跑步路线", "user_roles": {"logged_in": True}})
    assert r1.status_code == 200
    assert len(calls) == 1
    # System prompt only contains Top-8 candidates instead of all 55 workflows
    sys_prompt = calls[0]["messages"][0]["content"]
    candidate_lines = [ln for ln in sys_prompt.splitlines() if "|" in ln]
    assert len(candidate_lines) <= 9
    assert calls[0]["kwargs"]["max_tokens"] <= 200

    # Repeated query hits TTL cache -> no second LLM call
    r2 = opt_env.post("/api/assistant/navigate", json={"query": "不想让别人看到我跑步路线", "user_roles": {"logged_in": True}})
    assert r2.status_code == 200
    assert r2.json()["primary_id"] == "privacy-settings"
    assert len(calls) == 1


def test_vision_ocr_downscale_cache_and_usage_tracking(opt_env, monkeypatch):
    # Create a large synthetic 2000x2000 RGB image (> max_pixels=896*896)
    img = Image.new("RGB", (2000, 2000), color=(240, 240, 240))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    big_bytes = buf.getvalue()

    create_calls = []

    class _FakeCompletions:
        def create(self, **kwargs):
            create_calls.append(kwargs)
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content='{"records":[]}'))],
                usage=SimpleNamespace(
                    prompt_tokens=620,
                    completion_tokens=85,
                    prompt_tokens_details=SimpleNamespace(cached_tokens=0),
                ),
            )

    fake_openai = SimpleNamespace(chat=SimpleNamespace(completions=_FakeCompletions()))
    client = LLMClient()
    monkeypatch.setattr(client, "_get_client", lambda: fake_openai)

    out1 = client.call_vision_ocr(big_bytes, mime_type="image/png", prompt="提取跑步记录", max_pixels=896 * 896, scene="sync_screenshot_ocr")
    assert out1 == '{"records":[]}'
    assert len(create_calls) == 1
    assert create_calls[0]["messages"][0]["content"][0]["max_pixels"] == 896 * 896

    # Second identical image + prompt hits SHA256 cache -> 0 API calls
    out2 = client.call_vision_ocr(big_bytes, mime_type="image/png", prompt="提取跑步记录", max_pixels=896 * 896, scene="sync_screenshot_ocr")
    assert out2 == out1
    assert len(create_calls) == 1

    # Usage recorded into SQLite summary
    summary = get_llm_usage_summary(days=7)
    assert summary["totals"]["prompt_tokens"] >= 620
    assert any(s["scene"] == "sync_screenshot_ocr" for s in summary["by_scene"])


def test_admin_only_token_daily_report_rbac_export_and_digest(opt_env):
    import sqlite3
    import time
    import jwt
    from utils.llm import _bj_now

    # Seed normal user + super admin profile
    LocalStore.upsert_profile("normal_runner_99", {"display_name": "普通跑者"})

    now_bj = _bj_now()
    today_str = now_bj.strftime("%Y-%m-%d")
    yday_str = (now_bj - __import__("datetime").timedelta(days=1)).strftime("%Y-%m-%d")

    # Seed two days of usage directly into llm_usage_daily
    from utils.llm import _record_llm_usage
    _record_llm_usage("coach_analysis", "qwen-plus", prompt_tokens=10000, completion_tokens=2000, cached_tokens=4000)
    _record_llm_usage("coach_chat_fast", "qwen-flash", prompt_tokens=5000, completion_tokens=1000, cached_tokens=0)
    with sqlite3.connect(ls_mod.DB_PATH) as conn:
        conn.execute(
            """
            INSERT INTO llm_usage_daily (
                usage_date, scene, model, call_count, prompt_tokens, completion_tokens, cached_tokens, updated_at
            ) VALUES (?, 'race_calendar_crawl', 'qwen-flash', 5, 20000, 4000, 0, ?)
            """,
            (yday_str, now_bj.isoformat()),
        )
        conn.commit()

    # 1. Anonymous caller -> 401
    assert opt_env.get("/api/admin/llm-usage").status_code == 401
    assert opt_env.get("/api/admin/llm-usage/export").status_code == 401
    assert opt_env.post("/api/admin/llm-usage/send-digest").status_code == 401

    # 2. Normal runner JWT (not super admin) -> 403
    user_tok = jwt.encode(
        {"sub": "normal_runner_99", "role": "authenticated", "aud": "authenticated", "exp": int(time.time()) + 3600},
        settings.SUPABASE_JWT_SECRET,
        algorithm="HS256",
    )
    user_hdrs = {"Authorization": f"Bearer {user_tok}"}
    assert opt_env.get("/api/admin/llm-usage", headers=user_hdrs).status_code == 403
    assert opt_env.get("/api/admin/llm-usage/export", headers=user_hdrs).status_code == 403
    assert opt_env.post("/api/admin/llm-usage/send-digest", headers=user_hdrs).status_code == 403

    # 3. Super admin JWT -> 200 with full daily report structure
    admin_tok = jwt.encode(
        {"sub": "rgm_super_admin", "is_super_admin": True, "aud": "authenticated", "exp": int(time.time()) + 3600},
        settings.SUPABASE_JWT_SECRET,
        algorithm="HS256",
    )
    admin_hdrs = {"Authorization": f"Bearer {admin_tok}"}

    rep = opt_env.get(f"/api/admin/llm-usage?days=7&date={today_str}", headers=admin_hdrs)
    assert rep.status_code == 200
    body = rep.json()
    assert body["success"] is True
    assert body["selected_date"] == today_str
    assert len(body["daily_trend"]) == 7
    assert body["today"]["total_tokens"] == 18000
    assert body["yesterday"]["total_tokens"] == 24000
    assert body["today"]["vs_yesterday_tokens_pct"] == -25.0
    assert body["today"]["estimated_cost_cny"] > 0
    assert body["active_models"]["reasoning"] == "qwen-plus"
    assert any(s["scene_label"] == "Canova 深度诊断" for s in body["selected_day"]["by_scene"])
    assert "万跑 AI Token 使用日报" in body["text_summary"]

    # 4. CSV export
    csv_res = opt_env.get("/api/admin/llm-usage/export?days=7", headers=admin_hdrs)
    assert csv_res.status_code == 200
    assert "text/csv" in csv_res.headers.get("content-type", "")
    assert "Canova 深度诊断" in csv_res.text

    # 5. Digest notification goes ONLY to super admins, never to normal runners
    dig_res = opt_env.post(f"/api/admin/llm-usage/send-digest?date={yday_str}", headers=admin_hdrs)
    assert dig_res.status_code == 200
    assert dig_res.json()["notified_admin_count"] >= 1
    with sqlite3.connect(ls_mod.DB_PATH) as conn:
        normal_notifs = conn.execute(
            "SELECT COUNT(*) FROM system_notifications WHERE user_id = ? AND type = 'admin_token_daily_report'",
            ("normal_runner_99",),
        ).fetchone()[0]
        admin_notifs = conn.execute(
            "SELECT COUNT(*) FROM system_notifications WHERE type = 'admin_token_daily_report'",
        ).fetchone()[0]
    assert normal_notifs == 0
    assert admin_notifs >= 1

