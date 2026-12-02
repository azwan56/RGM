"""
Domestic LLM Integration Utility (DashScope Qwen — Cost-Optimized Tiered Routing)
Uses OpenAI-compatible client interface with built-in token usage telemetry,
default non-thinking mode, vision pre-downscaling, and OCR deduplication cache.
"""

import io
import os
import math
import time
import base64
import hashlib
import logging
import threading
from datetime import datetime, timedelta, timezone
from typing import Optional, List, Dict, Any, Tuple
from config import settings

logger = logging.getLogger("rgm_llm")

_VISION_OCR_CACHE_LOCK = threading.Lock()
_VISION_OCR_CACHE: Dict[str, Tuple[float, str]] = {}
_VISION_OCR_CACHE_TTL_SEC = 86400  # 24 hours
_VISION_OCR_CACHE_MAX_ITEMS = 128

_USAGE_DB_LOCK = threading.Lock()
_USAGE_TABLE_READY_PATH: Optional[str] = None

SCENE_LABELS: Dict[str, str] = {
    "coach_analysis": "Canova 深度诊断",
    "coach_chat_fast": "教练日常对话 (极速)",
    "coach_chat_complex": "教练深度对话",
    "coach_plan_overlay": "训练计划周度摘要",
    "assistant_navigate": "AI 操作向导",
    "race_calendar_crawl": "全球赛历联网爬虫",
    "race_intel_search": "赛事情报联网检索",
    "pacer_prescription": "官兔评估处方",
    "sync_screenshot_ocr": "运动截图 OCR",
    "schedule_image_ocr": "课表截图 OCR",
    "vision_ocr": "通用视觉 OCR",
    "general": "其他调用",
}


def get_scene_label(scene: str) -> str:
    return SCENE_LABELS.get(scene or "general", scene or "其他调用")


def _estimate_cost_cny(
    model: str,
    prompt_tokens: int,
    completion_tokens: int,
    cached_tokens: int = 0,
) -> float:
    """Estimates DashScope pay-as-you-go cost in CNY (yuan) per 1M tokens; cached input discounted by 90%."""
    low = (model or "").strip().lower()
    if "qwen-max" in low or "qwen3-max" in low:
        in_rate, out_rate = 2.4, 9.6
    elif "qwen-flash" in low or "qwen-turbo" in low or "qwen-vl-flash" in low:
        in_rate, out_rate = 0.15, 1.5
    elif "ocr" in low:
        in_rate, out_rate = 0.30, 1.2
    elif "vl-plus" in low:
        in_rate, out_rate = 1.5, 4.5
    elif "qwen-plus" in low or "qwen3.5-plus" in low:
        in_rate, out_rate = 0.8, 2.0
    else:
        in_rate, out_rate = 0.8, 2.0

    cached = max(0, min(int(cached_tokens or 0), int(prompt_tokens or 0)))
    uncached_in = max(0, int(prompt_tokens or 0) - cached)
    cost = (uncached_in * in_rate + cached * in_rate * 0.1 + max(0, int(completion_tokens or 0)) * out_rate) / 1_000_000.0
    return round(cost, 4)


def _bj_now() -> datetime:
    return datetime.now(timezone.utc) + timedelta(hours=8)


def _bj_today_str() -> str:
    return _bj_now().strftime("%Y-%m-%d")


def _bj_now_iso() -> str:
    return _bj_now().isoformat()


def _extract_usage_counts(response: Any) -> Tuple[int, int, int]:
    """Returns (prompt_tokens, completion_tokens, cached_tokens) safely from OpenAI/DashScope response."""
    usage = getattr(response, "usage", None)
    if usage is None:
        return 0, 0, 0
    if isinstance(usage, dict):
        prompt_toks = int(usage.get("prompt_tokens") or 0)
        comp_toks = int(usage.get("completion_tokens") or 0)
        details = usage.get("prompt_tokens_details") or {}
        cached_toks = int(details.get("cached_tokens") or 0) if isinstance(details, dict) else 0
        return prompt_toks, comp_toks, cached_toks
    prompt_toks = int(getattr(usage, "prompt_tokens", 0) or 0)
    comp_toks = int(getattr(usage, "completion_tokens", 0) or 0)
    details = getattr(usage, "prompt_tokens_details", None)
    cached_toks = 0
    if isinstance(details, dict):
        cached_toks = int(details.get("cached_tokens") or 0)
    elif details is not None:
        cached_toks = int(getattr(details, "cached_tokens", 0) or 0)
    return prompt_toks, comp_toks, cached_toks


def _record_llm_usage(
    scene: str,
    model: str,
    prompt_tokens: int,
    completion_tokens: int,
    cached_tokens: int = 0,
) -> None:
    """Persists daily per-scene token usage metrics into SQLite without blocking or breaking callers."""
    if prompt_tokens <= 0 and completion_tokens <= 0:
        return
    logger.info(
        "[llm_usage] scene=%s model=%s prompt=%d completion=%d cached=%d total=%d",
        scene,
        model,
        prompt_tokens,
        completion_tokens,
        cached_tokens,
        prompt_tokens + completion_tokens,
    )
    try:
        import utils.local_store as ls_mod

        global _USAGE_TABLE_READY_PATH
        today_str = _bj_today_str()
        now_iso = _bj_now_iso()
        with _USAGE_DB_LOCK:
            with ls_mod.db_connect() as conn:
                if _USAGE_TABLE_READY_PATH != ls_mod.DB_PATH:
                    conn.execute(
                        """
                        CREATE TABLE IF NOT EXISTS llm_usage_daily (
                            usage_date TEXT NOT NULL,
                            scene TEXT NOT NULL,
                            model TEXT NOT NULL,
                            call_count INTEGER NOT NULL DEFAULT 0,
                            prompt_tokens INTEGER NOT NULL DEFAULT 0,
                            completion_tokens INTEGER NOT NULL DEFAULT 0,
                            cached_tokens INTEGER NOT NULL DEFAULT 0,
                            updated_at TEXT NOT NULL,
                            PRIMARY KEY (usage_date, scene, model)
                        )
                        """
                    )
                    _USAGE_TABLE_READY_PATH = ls_mod.DB_PATH
                conn.execute(
                    """
                    INSERT INTO llm_usage_daily (
                        usage_date, scene, model, call_count, prompt_tokens, completion_tokens, cached_tokens, updated_at
                    )
                    VALUES (?, ?, ?, 1, ?, ?, ?, ?)
                    ON CONFLICT(usage_date, scene, model) DO UPDATE SET
                        call_count = call_count + 1,
                        prompt_tokens = prompt_tokens + excluded.prompt_tokens,
                        completion_tokens = completion_tokens + excluded.completion_tokens,
                        cached_tokens = cached_tokens + excluded.cached_tokens,
                        updated_at = excluded.updated_at
                    """,
                    (today_str, scene or "general", model or "unknown", prompt_tokens, completion_tokens, cached_tokens, now_iso),
                )
                conn.commit()
    except Exception as e:
        logger.debug("[llm_usage] Skipped SQLite persistence: %s", e)


def _build_day_summary_obj(
    day_str: str,
    rows: List[Dict[str, Any]],
) -> Dict[str, Any]:
    call_count = 0
    prompt_tokens = 0
    completion_tokens = 0
    cached_tokens = 0
    cost_cny = 0.0
    by_scene: Dict[str, Dict[str, Any]] = {}
    by_model: Dict[str, Dict[str, Any]] = {}

    for r in rows:
        cnt = int(r.get("call_count") or 0)
        p_tok = int(r.get("prompt_tokens") or 0)
        c_tok = int(r.get("completion_tokens") or 0)
        ca_tok = int(r.get("cached_tokens") or 0)
        tot = p_tok + c_tok
        est_cost = _estimate_cost_cny(str(r.get("model") or ""), p_tok, c_tok, ca_tok)

        call_count += cnt
        prompt_tokens += p_tok
        completion_tokens += c_tok
        cached_tokens += ca_tok
        cost_cny += est_cost

        sc_key = str(r.get("scene") or "general")
        sc = by_scene.setdefault(
            sc_key,
            {
                "scene": sc_key,
                "scene_label": get_scene_label(sc_key),
                "call_count": 0,
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "cached_tokens": 0,
                "total_tokens": 0,
                "estimated_cost_cny": 0.0,
            },
        )
        sc["call_count"] += cnt
        sc["prompt_tokens"] += p_tok
        sc["completion_tokens"] += c_tok
        sc["cached_tokens"] += ca_tok
        sc["total_tokens"] += tot
        sc["estimated_cost_cny"] = round(sc["estimated_cost_cny"] + est_cost, 4)

        md_key = str(r.get("model") or "unknown")
        md = by_model.setdefault(
            md_key,
            {
                "model": md_key,
                "call_count": 0,
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "cached_tokens": 0,
                "total_tokens": 0,
                "estimated_cost_cny": 0.0,
            },
        )
        md["call_count"] += cnt
        md["prompt_tokens"] += p_tok
        md["completion_tokens"] += c_tok
        md["cached_tokens"] += ca_tok
        md["total_tokens"] += tot
        md["estimated_cost_cny"] = round(md["estimated_cost_cny"] + est_cost, 4)

    total_tokens = prompt_tokens + completion_tokens
    cache_rate = round((cached_tokens / prompt_tokens) * 100.0, 1) if prompt_tokens > 0 else 0.0

    scene_list = sorted(by_scene.values(), key=lambda x: x["total_tokens"], reverse=True)
    for item in scene_list:
        item["share_pct"] = round((item["total_tokens"] / total_tokens) * 100.0, 1) if total_tokens > 0 else 0.0

    model_list = sorted(by_model.values(), key=lambda x: x["total_tokens"], reverse=True)
    for item in model_list:
        item["share_pct"] = round((item["total_tokens"] / total_tokens) * 100.0, 1) if total_tokens > 0 else 0.0

    return {
        "date": day_str,
        "call_count": call_count,
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "cached_tokens": cached_tokens,
        "total_tokens": total_tokens,
        "cache_hit_rate_pct": cache_rate,
        "estimated_cost_cny": round(cost_cny, 4),
        "by_scene": scene_list,
        "by_model": model_list,
    }


def _pct_delta(curr: float, prev: float) -> Optional[float]:
    if prev <= 0:
        return None if curr <= 0 else 100.0
    return round(((curr - prev) / prev) * 100.0, 1)


def _format_daily_text_digest(day_obj: Dict[str, Any], prev_day_obj: Optional[Dict[str, Any]] = None) -> str:
    d_str = day_obj["date"]
    tot = int(day_obj["total_tokens"])
    calls = int(day_obj["call_count"])
    p_tok = int(day_obj["prompt_tokens"])
    c_tok = int(day_obj["completion_tokens"])
    ca_tok = int(day_obj["cached_tokens"])
    cache_pct = day_obj["cache_hit_rate_pct"]
    cost = day_obj["estimated_cost_cny"]

    delta_txt = ""
    if prev_day_obj is not None:
        d_pct = _pct_delta(tot, int(prev_day_obj.get("total_tokens") or 0))
        if d_pct is not None:
            sign = "+" if d_pct > 0 else ""
            delta_txt = f"（较前日 {sign}{d_pct}%）"

    lines = [
        f"【万跑 AI Token 使用日报 · {d_str}】",
        f"• 总消耗：{tot:,} tokens{delta_txt} | 调用 {calls:,} 次 | 预估费用 ¥{cost:.4f}",
        f"• 构成：输入 {p_tok:,} / 输出 {c_tok:,} / 缓存命中 {ca_tok:,}（命中率 {cache_pct}%）",
    ]
    top_scenes = (day_obj.get("by_scene") or [])[:4]
    if top_scenes:
        lines.append("• 场景 Top 消耗：")
        for s in top_scenes:
            lines.append(
                f"  - {s['scene_label']}：{s['total_tokens']:,} tok ({s['share_pct']}%, {s['call_count']}次, ≈¥{s['estimated_cost_cny']:.4f})"
            )
    else:
        lines.append("• 当日无 LLM Token 消耗记录。")
    top_models = (day_obj.get("by_model") or [])[:4]
    if top_models:
        model_parts = [f"{m['model']}({m['share_pct']}%)" for m in top_models]
        lines.append(f"• 模型占比：{' / '.join(model_parts)}")
    return "\n".join(lines)


def get_llm_usage_summary(days: int = 14, target_date: Optional[str] = None) -> Dict[str, Any]:
    """Returns comprehensive admin-only daily token usage report over the past `days` days."""
    days = max(1, min(90, int(days or 14)))
    now_bj = _bj_now()
    today_str = now_bj.strftime("%Y-%m-%d")
    yesterday_str = (now_bj - timedelta(days=1)).strftime("%Y-%m-%d")
    cutoff = (now_bj - timedelta(days=days - 1)).strftime("%Y-%m-%d")

    selected_date = (target_date or "").strip()[:10] or today_str
    query_since = min(cutoff, yesterday_str, selected_date)

    active_models = {
        "default": getattr(settings, "LLM_MODEL", "qwen-plus"),
        "reasoning": getattr(settings, "LLM_MODEL_REASONING", "qwen-plus"),
        "workhorse": getattr(settings, "LLM_MODEL_WORKHORSE", "qwen-plus"),
        "fast": getattr(settings, "LLM_MODEL_FAST", "qwen-flash"),
        "ocr": getattr(settings, "LLM_MODEL_OCR", "qwen3.5-ocr"),
    }

    try:
        import utils.local_store as ls_mod

        with ls_mod.db_connect() as conn:
            conn.row_factory = ls_mod.sqlite3.Row
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS llm_usage_daily (
                    usage_date TEXT NOT NULL,
                    scene TEXT NOT NULL,
                    model TEXT NOT NULL,
                    call_count INTEGER NOT NULL DEFAULT 0,
                    prompt_tokens INTEGER NOT NULL DEFAULT 0,
                    completion_tokens INTEGER NOT NULL DEFAULT 0,
                    cached_tokens INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (usage_date, scene, model)
                )
                """
            )
            all_rows = [
                dict(r)
                for r in conn.execute(
                    """
                    SELECT usage_date, scene, model, call_count, prompt_tokens, completion_tokens, cached_tokens, updated_at
                    FROM llm_usage_daily
                    WHERE usage_date >= ?
                    ORDER BY usage_date DESC, (prompt_tokens + completion_tokens) DESC
                    """,
                    (query_since,),
                ).fetchall()
            ]

        rows_by_date: Dict[str, List[Dict[str, Any]]] = {}
        period_rows: List[Dict[str, Any]] = []
        daily: List[Dict[str, Any]] = []

        for d in all_rows:
            u_date = str(d["usage_date"])
            p_tok = int(d["prompt_tokens"] or 0)
            c_tok = int(d["completion_tokens"] or 0)
            ca_tok = int(d["cached_tokens"] or 0)
            d["total_tokens"] = p_tok + c_tok
            d["scene_label"] = get_scene_label(str(d["scene"] or "general"))
            d["estimated_cost_cny"] = _estimate_cost_cny(str(d["model"] or ""), p_tok, c_tok, ca_tok)
            rows_by_date.setdefault(u_date, []).append(d)
            if u_date >= cutoff:
                period_rows.append(d)
                daily.append(d)

        period_agg = _build_day_summary_obj(f"{cutoff}~{today_str}", period_rows)
        today_obj = _build_day_summary_obj(today_str, rows_by_date.get(today_str, []))
        yesterday_obj = _build_day_summary_obj(yesterday_str, rows_by_date.get(yesterday_str, []))
        today_obj["vs_yesterday_tokens_pct"] = _pct_delta(today_obj["total_tokens"], yesterday_obj["total_tokens"])
        today_obj["vs_yesterday_cost_pct"] = _pct_delta(today_obj["estimated_cost_cny"], yesterday_obj["estimated_cost_cny"])

        selected_obj = (
            today_obj
            if selected_date == today_str
            else (
                yesterday_obj
                if selected_date == yesterday_str
                else _build_day_summary_obj(selected_date, rows_by_date.get(selected_date, []))
            )
        )
        try:
            prev_sel_date = (datetime.strptime(selected_date, "%Y-%m-%d") - timedelta(days=1)).strftime("%Y-%m-%d")
            prev_sel_obj = _build_day_summary_obj(prev_sel_date, rows_by_date.get(prev_sel_date, []))
        except Exception:
            prev_sel_obj = None
        selected_obj["vs_prev_day_tokens_pct"] = (
            _pct_delta(selected_obj["total_tokens"], prev_sel_obj["total_tokens"]) if prev_sel_obj else None
        )

        # Build continuous ascending daily trend for charts
        daily_trend: List[Dict[str, Any]] = []
        for offset in range(days - 1, -1, -1):
            ds = (now_bj - timedelta(days=offset)).strftime("%Y-%m-%d")
            agg = _build_day_summary_obj(ds, rows_by_date.get(ds, []))
            daily_trend.append({
                "date": ds,
                "call_count": agg["call_count"],
                "prompt_tokens": agg["prompt_tokens"],
                "completion_tokens": agg["completion_tokens"],
                "cached_tokens": agg["cached_tokens"],
                "total_tokens": agg["total_tokens"],
                "cache_hit_rate_pct": agg["cache_hit_rate_pct"],
                "estimated_cost_cny": agg["estimated_cost_cny"],
            })

        return {
            "days": days,
            "since": cutoff,
            "today_date": today_str,
            "yesterday_date": yesterday_str,
            "selected_date": selected_date,
            "active_models": active_models,
            "pricing_note": "费用按阿里云百炼按量付费参考单价估算（命中缓存输入按1折计算），不含联网搜索附加费与资源包折扣。",
            "totals": {
                "call_count": period_agg["call_count"],
                "prompt_tokens": period_agg["prompt_tokens"],
                "completion_tokens": period_agg["completion_tokens"],
                "cached_tokens": period_agg["cached_tokens"],
                "total_tokens": period_agg["total_tokens"],
                "cache_hit_rate_pct": period_agg["cache_hit_rate_pct"],
                "estimated_cost_cny": period_agg["estimated_cost_cny"],
            },
            "today": today_obj,
            "yesterday": yesterday_obj,
            "selected_day": selected_obj,
            "daily_trend": daily_trend,
            "by_scene": period_agg["by_scene"],
            "by_model": period_agg["by_model"],
            "daily": daily,
            "text_summary": _format_daily_text_digest(selected_obj, prev_sel_obj),
        }
    except Exception as e:
        logger.warning("[llm_usage] Failed to read usage summary: %s", e)
        empty_day = _build_day_summary_obj(selected_date, [])
        return {
            "days": days,
            "since": cutoff,
            "today_date": today_str,
            "yesterday_date": yesterday_str,
            "selected_date": selected_date,
            "active_models": active_models,
            "pricing_note": "费用按阿里云百炼按量付费参考单价估算。",
            "totals": {
                "call_count": 0,
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "cached_tokens": 0,
                "total_tokens": 0,
                "cache_hit_rate_pct": 0.0,
                "estimated_cost_cny": 0.0,
            },
            "today": empty_day,
            "yesterday": _build_day_summary_obj(yesterday_str, []),
            "selected_day": empty_day,
            "daily_trend": [],
            "by_scene": [],
            "by_model": [],
            "daily": [],
            "text_summary": _format_daily_text_digest(empty_day),
        }


def send_admin_token_daily_digest(report_date: Optional[str] = None) -> Dict[str, Any]:
    """
    Sends an in-app Token Usage Daily Report notification strictly to platform super admins.
    Defaults to yesterday (Beijing time) for the morning scheduled digest.
    """
    now_bj = _bj_now()
    target_date = (report_date or "").strip()[:10] or (now_bj - timedelta(days=1)).strftime("%Y-%m-%d")
    report = get_llm_usage_summary(days=14, target_date=target_date)
    day_obj = report["selected_day"]
    digest_text = report["text_summary"]
    title = f"📊 AI Token 使用日报 ({target_date}) · {day_obj['total_tokens']:,} tokens / ≈¥{day_obj['estimated_cost_cny']:.2f}"

    notified_uids: List[str] = []
    try:
        import utils.local_store as ls_mod
        from utils.race_squad_store import _get_super_admin_notify_uids, _insert_notification_deduped

        with ls_mod.db_connect() as conn:
            cur = conn.cursor()
            admin_uids = _get_super_admin_notify_uids(cur)
            now_iso = _bj_now_iso()
            for a_uid in admin_uids:
                _insert_notification_deduped(
                    cur,
                    a_uid,
                    title,
                    digest_text,
                    "admin_token_daily_report",
                    f"admin_token_daily:{target_date}",
                    now_iso=now_iso,
                )
                notified_uids.append(a_uid)
            conn.commit()
    except Exception as e:
        logger.warning("[llm_usage] Admin daily digest notification failed: %s", e)

    return {
        "date": target_date,
        "title": title,
        "text_summary": digest_text,
        "notified_admin_count": len(notified_uids),
        "total_tokens": day_obj["total_tokens"],
        "estimated_cost_cny": day_obj["estimated_cost_cny"],
    }


def _downscale_image_for_ocr(
    image_bytes: bytes,
    mime_type: str,
    max_pixels: int,
) -> Tuple[bytes, str]:
    """Pre-downscales large screenshots/photos to fit within `max_pixels` to cut Vision Token cost & upload latency."""
    if not image_bytes or max_pixels <= 0:
        return image_bytes, mime_type
    try:
        from PIL import Image, ImageOps

        with Image.open(io.BytesIO(image_bytes)) as img:
            img = ImageOps.exif_transpose(img)
            w, h = img.size
            if w <= 0 or h <= 0:
                return image_bytes, mime_type
            total_px = w * h
            needs_resize = total_px > max_pixels
            needs_reencode = needs_resize or len(image_bytes) > 650_000
            if not needs_reencode:
                return image_bytes, mime_type
            if needs_resize:
                scale = math.sqrt(max_pixels / float(total_px))
                new_w = max(64, int(round(w * scale)))
                new_h = max(64, int(round(h * scale)))
                img = img.resize((new_w, new_h), Image.Resampling.LANCZOS)
            if img.mode not in ("RGB", "L"):
                img = img.convert("RGB")
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=82, optimize=True)
            compressed = buf.getvalue()
            if compressed and (needs_resize or len(compressed) < len(image_bytes)):
                return compressed, "image/jpeg"
    except Exception:
        pass
    return image_bytes, mime_type


def clear_vision_ocr_cache() -> None:
    with _VISION_OCR_CACHE_LOCK:
        _VISION_OCR_CACHE.clear()


class LLMClient:
    def __init__(self):
        self.api_key = settings.DASHSCOPE_API_KEY or settings.OPENAI_API_KEY
        self.base_url = settings.OPENAI_API_BASE
        self.model = settings.LLM_MODEL
        self._client = None

    def _get_client(self):
        if not self._client and self.api_key:
            try:
                import httpx
                from openai import OpenAI
                extra_headers = {}
                if settings.DASHSCOPE_WORKSPACE_ID:
                    extra_headers["X-DashScope-WorkSpace"] = settings.DASHSCOPE_WORKSPACE_ID

                self._client = OpenAI(
                    api_key=self.api_key,
                    base_url=self.base_url,
                    timeout=httpx.Timeout(45.0, connect=8.0),
                    max_retries=1,
                    default_headers=extra_headers if extra_headers else None,
                )
            except Exception as e:
                logger.error(f"[llm] Failed to initialize OpenAI/DashScope client: {e}")
        return self._client

    def chat_completion(
        self,
        messages: List[Dict[str, Any]],
        temperature: float = 0.7,
        max_tokens: int = 1200,
        model: Optional[str] = None,
        enable_search: bool = False,
        response_format: Optional[Dict[str, Any]] = None,
        disable_thinking: bool = True,
        raise_on_error: bool = False,
        search_strategy: str = "turbo",
        scene: str = "general",
    ) -> str:
        """Calls DashScope / OpenAI compatible LLM endpoint with non-thinking default and usage tracking."""
        client = self._get_client()
        if not client:
            if raise_on_error:
                raise RuntimeError("LLM client not configured (missing API key)")
            logger.warning("[llm] LLM client not configured (no API key). Returning fallback response.")
            return "【Canova教练提示】分析服务未配置 API Key，请在后端环境变量中设置 DASHSCOPE_API_KEY。"

        target_model = model or self.model
        try:
            kwargs: Dict[str, Any] = {
                "model": target_model,
                "messages": messages,
                "temperature": temperature,
                "max_tokens": max_tokens,
            }
            if response_format is not None:
                kwargs["response_format"] = response_format

            extra_body: Dict[str, Any] = {}
            if disable_thinking:
                extra_body["enable_thinking"] = False
            if enable_search:
                extra_body["enable_search"] = True
                extra_body["search_options"] = {
                    "forced_search": True,
                    "search_strategy": search_strategy or "turbo",
                }
            if extra_body:
                kwargs["extra_body"] = extra_body

            try:
                response = client.chat.completions.create(**kwargs)
            except Exception as search_err:
                err_low = str(search_err).lower()
                if enable_search and any(k in err_low for k in ("search_strategy", "search_options", "invalid", "parameter", "400")):
                    logger.warning(f"[llm] Search strategy option rejected ({search_err}), retrying with basic forced_search...")
                    fallback_extra: Dict[str, Any] = {
                        "enable_search": True,
                        "search_options": {"forced_search": True},
                    }
                    if disable_thinking:
                        fallback_extra["enable_thinking"] = False
                    kwargs["extra_body"] = fallback_extra
                    response = client.chat.completions.create(**kwargs)
                else:
                    raise search_err

            p_tok, c_tok, ca_tok = _extract_usage_counts(response)
            _record_llm_usage(scene, target_model, p_tok, c_tok, ca_tok)

            content = response.choices[0].message.content
            return content or ""
        except Exception as e:
            logger.error(f"[llm] Chat completion failed on model {target_model} (scene={scene}): {e}")
            if raise_on_error:
                raise
            return f"AI 分析生成失败：{str(e)}"

    def call_vision_ocr(
        self,
        image_bytes: bytes,
        mime_type: str = "image/jpeg",
        prompt: str = "",
        max_tokens: int = 1600,
        max_pixels: int = 1024 * 1024,
        scene: str = "vision_ocr",
        use_cache: bool = True,
    ) -> str:
        """Calls dedicated OCR vision model with resolution pre-downscaling, SHA256 deduplication cache & usage tracking."""
        if not image_bytes:
            raise ValueError("图片内容为空")
        client = self._get_client()
        if not client:
            raise ValueError("服务端视觉识别配置缺失，请联系管理员")

        primary_ocr = getattr(settings, "LLM_MODEL_OCR", "qwen3.5-ocr") or "qwen3.5-ocr"
        bounded_max_pixels = max(256 * 256, min(1280 * 1280, int(max_pixels or 1024 * 1024)))

        cache_key = ""
        if use_cache:
            img_hash = hashlib.sha256(image_bytes).hexdigest()[:24]
            prompt_hash = hashlib.sha256((prompt or "").encode("utf-8")).hexdigest()[:16]
            cache_key = f"{primary_ocr}:{bounded_max_pixels}:{img_hash}:{prompt_hash}"
            now_mono = time.monotonic()
            with _VISION_OCR_CACHE_LOCK:
                cached = _VISION_OCR_CACHE.get(cache_key)
                if cached and (now_mono - cached[0]) < _VISION_OCR_CACHE_TTL_SEC:
                    return cached[1]

        opt_bytes, opt_mime = _downscale_image_for_ocr(image_bytes, mime_type, bounded_max_pixels)
        b64_str = base64.b64encode(opt_bytes).decode("ascii")
        models_to_try = [primary_ocr]
        if primary_ocr != "qwen-vl-plus":
            models_to_try.append("qwen-vl-plus")

        last_err: Optional[Exception] = None
        for model_name in models_to_try:
            try:
                resp = client.chat.completions.create(
                    model=model_name,
                    messages=[
                        {
                            "role": "user",
                            "content": [
                                {
                                    "type": "image_url",
                                    "image_url": {"url": f"data:{opt_mime};base64,{b64_str}"},
                                    "min_pixels": 3136,
                                    "max_pixels": bounded_max_pixels,
                                },
                                {"type": "text", "text": prompt},
                            ],
                        }
                    ],
                    temperature=0.1,
                    max_tokens=max_tokens,
                    extra_body={"enable_thinking": False},
                )
                p_tok, c_tok, ca_tok = _extract_usage_counts(resp)
                _record_llm_usage(scene, model_name, p_tok, c_tok, ca_tok)
                content = (resp.choices[0].message.content or "").strip()
                if content:
                    if use_cache and cache_key:
                        with _VISION_OCR_CACHE_LOCK:
                            if len(_VISION_OCR_CACHE) >= _VISION_OCR_CACHE_MAX_ITEMS:
                                _VISION_OCR_CACHE.pop(next(iter(_VISION_OCR_CACHE)), None)
                            _VISION_OCR_CACHE[cache_key] = (time.monotonic(), content)
                    return content
            except Exception as e:
                last_err = e
                logger.warning(f"[llm] Vision OCR failed on {model_name}: {e}")
        raise ValueError(f"图片文字识别失败: {last_err}")


llm_client = LLMClient()
