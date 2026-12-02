"""
Global Race Calendar Crawler & 90-Day Pending Race Squad Draft Engine
Executes weekly/manual live-search grounded LLM crawls across 6 focused batches,
validates strict JSON payloads, deduplicates via canonical_key, flags date-change
alerts on linked clubs, logs audit runs in `race_calendar_sync_runs`, and generates
`pending_publish` race-squad drafts 90 days ahead of upcoming races.
"""

import hashlib
import json
import logging
import re
import time
import uuid
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

from config import settings
import utils.local_store as ls_mod
from utils.llm import llm_client
from utils.race_squad_store import (
    VALID_CALENDAR_STATUSES,
    VALID_RACE_CATEGORIES,
    _create_race_squad_in_conn,
    _find_unclosed_race_squad,
    _get_super_admin_notify_uids,
    _insert_notification_deduped,
    ensure_race_hub_schema,
    get_bj_iso,
    get_bj_now,
    normalize_race_category,
    normalize_race_date,
    normalize_race_start_time,
    upsert_calendar_race,
)

logger = logging.getLogger("race_calendar_crawler")


_CRAWL_BATCHES: List[Dict[str, Any]] = [
    {
        "key": "china_road",
        "label": "中国全程/半程马拉松及10K路跑",
        "default_region": "china",
        "allowed_categories": ("marathon", "half_marathon", "10k"),
        "query_focus": (
            "检索未来12个月中国境内（含港澳台）田协/WA标牌全马、半马及知名10K官方赛事"
            "（北马/上马/厦马/锡马/汉马/广马/深马/成马/重马/杭马/兰马/港马/扬州半马/上海10K等）"
            "已官宣定档或常规赛期、起跑时间与规模。"
        ),
    },
    {
        "key": "china_apac_trail_gobi",
        "label": "中国及亚太越野赛与戈壁挑战赛",
        "default_region": "china",
        "allowed_categories": ("trail",),
        "query_focus": (
            "检索未来12个月中国/亚太ITRA/UTMB越野赛（崇礼168/宁海/柴古/莫干山/武功山/HK100/清迈/富士100等）"
            "及玄奘之路商学院戈壁挑战赛/戈壁友谊赛官方日期（含race_end_date）、主组别距离与爬升。"
        ),
    },
    {
        "key": "global_majors_trail",
        "label": "全球大满贯马拉松、SuperHalfs与顶级越野",
        "default_region": "overseas",
        "allowed_categories": ("marathon", "half_marathon", "trail"),
        "query_focus": (
            "检索未来12个月海外世界马拉松大满贯(WMM 7大满贯)、SuperHalfs半马、瓦伦西亚/巴黎马拉松"
            "及欧美旗舰越野(UTMB Mont-Blanc/WS100/Hardrock/Lavaredo/Eiger/巨人之旅)官方日期与组别。"
        ),
    },
    {
        "key": "relay_and_platforms",
        "label": "国内外人车接力及主流报名平台热门赛",
        "default_region": "china",
        "allowed_categories": VALID_RACE_CATEGORIES,
        "query_focus": (
            "检索未来3~12个月越山向海/环淀山湖/Ragnar等人车接力赛，及最酷(zuicool.com)/赛客/汇跑/数字心动/凯乐石FUGA"
            "等小程序正在报名或即将开赛的热门越野与路跑，附official_url与含小程序名的registration_guide。"
        ),
    },
    {
        "key": "existing_upcoming_recheck",
        "label": "未来90天已收录赛事复核",
        "default_region": "china",
        "allowed_categories": VALID_RACE_CATEGORIES,
        "is_recheck": True,
        "query_focus": (
            "核对以下已收录赛事最新官方公告：日期是否改期/取消、开枪时间与报名状态。原样保留id字段。"
        ),
    },
]


def _extract_json_payload(raw_text: str) -> Any:
    """Extracts JSON array or object from raw LLM response text cleanly."""
    clean = str(raw_text or "").strip()
    if not clean:
        raise ValueError("LLM 返回内容为空")

    if "```json" in clean:
        clean = clean.split("```json", 1)[1].split("```", 1)[0].strip()
    elif "```" in clean:
        clean = clean.split("```", 1)[1].split("```", 1)[0].strip()

    try:
        return json.loads(clean)
    except json.JSONDecodeError:
        pass

    arr_start = clean.find("[")
    arr_end = clean.rfind("]")
    obj_start = clean.find("{")
    obj_end = clean.rfind("}")

    candidates: List[str] = []
    if obj_start != -1 and obj_end > obj_start:
        candidates.append(clean[obj_start : obj_end + 1])
    if arr_start != -1 and arr_end > arr_start:
        candidates.append(clean[arr_start : arr_end + 1])
    candidates.sort(key=len, reverse=True)

    for cand in candidates:
        try:
            return json.loads(cand)
        except json.JSONDecodeError:
            continue
    raise ValueError("无法从搜索结果中解析有效 JSON")


def _extract_race_list(payload: Any) -> List[Dict[str, Any]]:
    if isinstance(payload, list):
        return [x for x in payload if isinstance(x, dict)]
    if isinstance(payload, dict):
        for key in ("races", "items", "data", "events"):
            val = payload.get(key)
            if isinstance(val, list):
                return [x for x in val if isinstance(x, dict)]
    raise ValueError("JSON 结构必须为赛事数组或包含 races 数组的对象")


def _validate_crawled_race_item(
    raw_item: Dict[str, Any],
    *,
    default_region: str,
    allowed_categories: Tuple[str, ...],
    is_recheck: bool = False,
) -> Optional[Dict[str, Any]]:
    """
    Strictly validates and normalizes a single crawled race JSON record.
    Returns None if mandatory fields or formats fail validation.
    """
    if not isinstance(raw_item, dict):
        return None

    race_name = str(raw_item.get("race_name") or raw_item.get("name") or "").strip()
    if not race_name or len(race_name) < 2 or len(race_name) > 120:
        return None

    try:
        race_date = normalize_race_date(raw_item.get("race_date"))
    except ValueError:
        return None

    race_end_date: Optional[str] = None
    raw_end = str(raw_item.get("race_end_date") or "").strip()
    if raw_end:
        try:
            parsed_end = normalize_race_date(raw_end)
            if parsed_end >= race_date:
                race_end_date = parsed_end
        except ValueError:
            race_end_date = None

    dist_km: Optional[float] = None
    if raw_item.get("distance_km") is not None:
        try:
            val = float(raw_item["distance_km"])
            if 0.5 <= val <= 500.0:
                dist_km = round(val, 4)
        except (TypeError, ValueError):
            dist_km = None

    raw_cat = raw_item.get("race_category")
    norm_cat = normalize_race_category(raw_cat, distance_km=dist_km)
    if norm_cat not in VALID_RACE_CATEGORIES:
        return None
    if allowed_categories and norm_cat not in allowed_categories and not is_recheck:
        if raw_cat is None or str(raw_cat).strip().lower() not in allowed_categories:
            return None

    elev_gain_m: Optional[float] = None
    if raw_item.get("elevation_gain_m") is not None:
        try:
            ev = float(raw_item["elevation_gain_m"])
            if 0.0 <= ev <= 30000.0:
                elev_gain_m = round(ev, 1)
        except (TypeError, ValueError):
            elev_gain_m = None

    region_raw = str(raw_item.get("region") or "").strip().lower()
    country = str(raw_item.get("country") or "").strip()
    if region_raw in ("china", "overseas"):
        region = region_raw
    elif country:
        region = "china" if any(k in country.lower() for k in ("china", "中国", "香港", "澳门", "台湾")) else "overseas"
    else:
        region = default_region

    status = str(raw_item.get("status") or "active").strip().lower()
    if status not in VALID_CALENDAR_STATUSES:
        status = "active"

    official_url = str(raw_item.get("official_url") or "").strip()
    if official_url and not re.match(r"^https?://[^\s]+$", official_url, re.IGNORECASE):
        official_url = ""

    validated: Dict[str, Any] = {
        "race_name": race_name,
        "race_name_en": str(raw_item.get("race_name_en") or "").strip()[:150] or None,
        "race_category": norm_cat,
        "country": country[:60] or ("中国" if region == "china" else ""),
        "region": region,
        "city": str(raw_item.get("city") or "").strip()[:60] or None,
        "location": str(raw_item.get("location") or "").strip()[:160] or None,
        "race_date": race_date,
        "race_end_date": race_end_date,
        "race_start_time": normalize_race_start_time(raw_item.get("race_start_time"), default="07:00"),
        "distance_km": dist_km,
        "distances": raw_item.get("distances") if isinstance(raw_item.get("distances"), list) else None,
        "elevation_gain_m": elev_gain_m,
        "race_level": str(raw_item.get("race_level") or "").strip()[:80] or None,
        "registration_status": str(raw_item.get("registration_status") or "").strip()[:80] or None,
        "official_url": official_url[:300] or None,
        "registration_guide": str(raw_item.get("registration_guide") or "").strip()[:1000] or None,
        "source_summary": str(raw_item.get("source_summary") or "").strip()[:200] or None,
        "description": str(raw_item.get("description") or "").strip()[:600] or None,
        "status": status,
    }
    if is_recheck and raw_item.get("id"):
        validated["id"] = str(raw_item["id"]).strip()
    return validated


def _build_batch_prompts(
    batch: Dict[str, Any],
    now_dt: datetime,
    recheck_items: Optional[List[Dict[str, Any]]] = None,
) -> Tuple[str, str]:
    today_str = now_dt.date().isoformat()
    horizon_str = (now_dt.date() + timedelta(days=365)).isoformat()

    system_prompt = (
        "你是全球路跑/越野/接力权威赛历专员。基于联网搜索的官方公告，严格仅输出纯JSON（无代码块）：\n"
        '{"races":[{"race_name":"2027 东京马拉松","race_name_en":"2027 Tokyo Marathon",'
        '"race_category":"marathon|half_marathon|10k|trail|relay","country":"日本","region":"china|overseas",'
        '"city":"东京","location":"起点","race_date":"YYYY-MM-DD","race_end_date":null,"race_start_time":"07:30",'
        '"distance_km":42.195,"elevation_gain_m":38,"race_level":"级别","registration_status":"报名状态",'
        '"official_url":"https://...","registration_guide":"官方/小程序报名入口","description":"≤30字简介","status":"active|postponed|cancelled|completed"}]}\n'
        "约束：race_date必须精确YYYY-MM-DD，禁编造假日期。"
    )

    if batch.get("is_recheck"):
        compact_list = [
            {
                "id": item["id"],
                "race_name": item["race_name"],
                "race_date": item["race_date"],
                "city": item.get("city"),
                "status": item.get("status"),
            }
            for item in (recheck_items or [])
        ]
        user_prompt = (
            f"今日:{today_str} | 任务:{batch['query_focus']}\n"
            f"待复核:{json.dumps(compact_list, ensure_ascii=False, separators=(',', ':'))}\n"
            "联网核对并返回最新JSON。"
        )
    else:
        user_prompt = (
            f"今日:{today_str}，窗口:{today_str}~{horizon_str} | 批次:【{batch['label']}】\n"
            f"重点:{batch['query_focus']}\n联网检索6~10场权威真实赛事，仅输出JSON。"
        )
    return system_prompt, user_prompt


def generate_90day_pending_race_squads(now_bj: Optional[datetime] = None) -> Dict[str, Any]:
    """
    Scans `global_race_calendar` for active races within (today, today + 90 days] whose
    `squad_auto_state = 'none'`, creates `status='pending_publish'` race_squad drafts
    (invisible to non-admins) + primary race-day events, links existing unclosed squads
    if present, and notifies platform super admins.
    """
    ensure_race_hub_schema()
    now_dt = get_bj_now(now_bj)
    today_d = now_dt.date()
    today_str = today_d.isoformat()
    horizon_str = (today_d + timedelta(days=90)).isoformat()
    now_iso = get_bj_iso(now_dt)

    drafts_created = 0
    linked_existing = 0
    created_club_ids: List[str] = []
    draft_races: List[Dict[str, str]] = []

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()

        cursor.execute(
            """
            SELECT * FROM global_race_calendar
            WHERE status = 'active'
              AND squad_auto_state = 'none'
              AND (linked_club_id IS NULL OR linked_club_id = '')
              AND race_date > ?
              AND race_date <= ?
            ORDER BY race_date ASC
            """,
            (today_str, horizon_str),
        )
        candidates = [dict(r) for r in cursor.fetchall()]

        for cal in candidates:
            cal_id = str(cal["id"])
            existing_squad = _find_unclosed_race_squad(cursor, cal["race_name"], cal["race_date"])
            if existing_squad:
                cid = str(existing_squad["id"])
                new_state = "published" if existing_squad.get("status") == "active" else "draft_created"
                cursor.execute(
                    """
                    UPDATE global_race_calendar
                    SET linked_club_id = ?, squad_auto_state = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (cid, new_state, now_iso, cal_id),
                )
                cursor.execute(
                    "UPDATE clubs SET calendar_race_id = COALESCE(calendar_race_id, ?) WHERE id = ?",
                    (cal_id, cid),
                )
                linked_existing += 1
                continue

            squad = _create_race_squad_in_conn(
                cursor,
                race_name=cal["race_name"],
                race_date=cal["race_date"],
                race_end_date=cal.get("race_end_date"),
                race_start_time=cal.get("race_start_time") or "07:00",
                race_category=cal.get("race_category"),
                race_distance_km=cal.get("distance_km"),
                distances=cal.get("distances_json"),
                race_city=cal.get("city") or "",
                race_location=cal.get("location") or "",
                description=cal.get("description") or "",
                logo_url=cal.get("logo_url"),
                status="pending_publish",
                calendar_race_id=cal_id,
                now_iso=now_iso,
            )
            drafts_created += 1
            created_club_ids.append(squad["id"])
            draft_races.append({
                "club_id": squad["id"],
                "race_name": cal["race_name"],
                "race_date": cal["race_date"],
            })

        if drafts_created > 0:
            batch_sig = hashlib.md5(",".join(sorted(created_club_ids)).encode("utf-8")).hexdigest()[:12]
            preview_names = "、".join(f"{d['race_name']}({d['race_date']})" for d in draft_races[:5])
            if len(draft_races) > 5:
                preview_names += f" 等共 {len(draft_races)} 场"
            for admin_uid in _get_super_admin_notify_uids(cursor):
                _insert_notification_deduped(
                    cursor,
                    admin_uid,
                    f"📋 新增 {drafts_created} 个待发布赛事跑团草稿",
                    f"90天开赛预警引擎已自动生成待发布赛事跑团：{preview_names}。请前往管理后台审核发布。",
                    "race_drafts_generated",
                    f"race_drafts:{today_str}:{batch_sig}",
                    now_iso=now_iso,
                )

        conn.commit()

    return {
        "drafts_created": drafts_created,
        "linked_existing": linked_existing,
        "created_club_ids": created_club_ids,
        "draft_races": draft_races,
        "horizon_end_date": horizon_str,
    }


def run_weekly_global_race_crawl(
    trigger_source: str = "scheduler",
    enable_live_search: bool = True,
    now_bj: Optional[datetime] = None,
    recheck_only: bool = False,
) -> Dict[str, Any]:
    """
    Runs the 5-batch global race calendar web-search crawl (or 1-batch near-term recheck when `recheck_only=True`),
    strictly validates returned JSON, deduplicates & flags date-change alerts, records a `race_calendar_sync_runs`
    audit row, and triggers 90-day pending race-squad draft generation.
    """
    ensure_race_hub_schema()
    now_dt = get_bj_now(now_bj)
    started_at = get_bj_iso(now_dt)
    run_id = f"sync_{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}"
    today_str = now_dt.date().isoformat()
    recheck_days = 90 if recheck_only else 180
    recheck_horizon_str = (now_dt.date() + timedelta(days=recheck_days)).isoformat()

    with ls_mod.db_connect() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            INSERT INTO race_calendar_sync_runs (
                id, trigger_source, started_at, added_count, updated_count, drafts_created, status
            )
            VALUES (?, ?, ?, 0, 0, 0, 'running')
            """,
            (run_id, trigger_source, started_at),
        )
        conn.commit()

    added_count = 0
    updated_count = 0
    rejected_count = 0
    date_changed_alerts: List[Dict[str, Any]] = []
    batch_summaries: List[Dict[str, Any]] = []
    batch_errors: List[str] = []

    try:
        if enable_live_search:
            target_batches = [b for b in _CRAWL_BATCHES if b.get("is_recheck")] if recheck_only else _CRAWL_BATCHES
            for batch in target_batches:
                batch_key = batch["key"]
                is_recheck = bool(batch.get("is_recheck"))
                recheck_items: List[Dict[str, Any]] = []

                if is_recheck:
                    with ls_mod.db_connect() as conn:
                        conn.row_factory = ls_mod.sqlite3.Row
                        cur = conn.cursor()
                        cur.execute(
                            """
                            SELECT id, race_name, race_date, city, status
                            FROM global_race_calendar
                            WHERE status = 'active' AND race_date >= ? AND race_date <= ?
                            ORDER BY race_date ASC
                            LIMIT 15
                            """,
                            (today_str, recheck_horizon_str),
                        )
                        recheck_items = [dict(r) for r in cur.fetchall()]
                    if not recheck_items:
                        batch_summaries.append({
                            "batch": batch_key,
                            "status": "skipped",
                            "reason": "no_upcoming_races",
                        })
                        continue

                try:
                    sys_p, usr_p = _build_batch_prompts(batch, now_dt, recheck_items=recheck_items)
                    raw_resp = llm_client.chat_completion(
                        messages=[
                            {"role": "system", "content": sys_p},
                            {"role": "user", "content": usr_p},
                        ],
                        model=getattr(settings, "LLM_MODEL_FAST", "qwen-flash"),
                        temperature=0.1,
                        max_tokens=1500,
                        enable_search=True,
                        search_strategy="turbo",
                        disable_thinking=True,
                        raise_on_error=True,
                        scene="race_calendar_crawl",
                    )
                    payload = _extract_json_payload(raw_resp)
                    raw_races = _extract_race_list(payload)

                    b_added = 0
                    b_updated = 0
                    b_rejected = 0
                    with ls_mod.db_connect() as conn:
                        conn.row_factory = ls_mod.sqlite3.Row
                        cur = conn.cursor()
                        for raw_item in raw_races:
                            valid_item = _validate_crawled_race_item(
                                raw_item,
                                default_region=batch["default_region"],
                                allowed_categories=batch["allowed_categories"],
                                is_recheck=is_recheck,
                            )
                            if not valid_item:
                                b_rejected += 1
                                rejected_count += 1
                                continue
                            res = upsert_calendar_race(valid_item, cursor=cur, now_iso=started_at)
                            if res["action"] == "added":
                                b_added += 1
                                added_count += 1
                            else:
                                b_updated += 1
                                updated_count += 1
                            if res.get("date_changed") and res.get("linked_club_id"):
                                date_changed_alerts.append({
                                    "calendar_race_id": res["id"],
                                    "linked_club_id": res["linked_club_id"],
                                    "race_name": valid_item["race_name"],
                                    "new_race_date": valid_item["race_date"],
                                })
                        conn.commit()

                    batch_summaries.append({
                        "batch": batch_key,
                        "status": "success",
                        "added": b_added,
                        "updated": b_updated,
                        "rejected": b_rejected,
                    })
                except Exception as batch_err:
                    err_msg = f"{batch_key}: {batch_err}"
                    logger.warning(f"[crawler] Batch failed softly: {err_msg}")
                    batch_errors.append(err_msg)
                    batch_summaries.append({
                        "batch": batch_key,
                        "status": "error",
                        "error": str(batch_err),
                    })
        else:
            batch_summaries.append({"batch": "live_search", "status": "skipped", "reason": "disabled"})

        draft_res = generate_90day_pending_race_squads(now_bj=now_dt)
        drafts_created = int(draft_res.get("drafts_created") or 0)
        finished_at = get_bj_iso()

        if enable_live_search and len(batch_errors) == len([b for b in batch_summaries if b.get("status") != "skipped"]):
            final_status = "failed"
        elif batch_errors:
            final_status = "partial"
        else:
            final_status = "success"

        summary_obj = {
            "enable_live_search": enable_live_search,
            "batches": batch_summaries,
            "rejected_count": rejected_count,
            "date_changed_alerts": date_changed_alerts,
            "drafts": draft_res,
        }
        error_text = "; ".join(batch_errors) if batch_errors else None

        with ls_mod.db_connect() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """
                UPDATE race_calendar_sync_runs
                SET finished_at = ?, added_count = ?, updated_count = ?, drafts_created = ?,
                    status = ?, summary_json = ?, error_message = ?
                WHERE id = ?
                """,
                (
                    finished_at,
                    added_count,
                    updated_count,
                    drafts_created,
                    final_status,
                    json.dumps(summary_obj, ensure_ascii=False),
                    error_text,
                    run_id,
                ),
            )
            conn.commit()

        return {
            "run_id": run_id,
            "trigger_source": trigger_source,
            "status": final_status,
            "started_at": started_at,
            "finished_at": finished_at,
            "added_count": added_count,
            "updated_count": updated_count,
            "drafts_created": drafts_created,
            "rejected_count": rejected_count,
            "date_changed_alerts": date_changed_alerts,
            "batches": batch_summaries,
            "drafts": draft_res,
            "error_message": error_text,
        }
    except Exception as fatal_err:
        finished_at = get_bj_iso()
        logger.error(f"[crawler] Fatal crawl error: {fatal_err}")
        with ls_mod.db_connect() as conn:
            cursor = conn.cursor()
            cursor.execute(
                """
                UPDATE race_calendar_sync_runs
                SET finished_at = ?, added_count = ?, updated_count = ?,
                    status = 'failed', error_message = ?
                WHERE id = ?
                """,
                (finished_at, added_count, updated_count, str(fatal_err), run_id),
            )
            conn.commit()
        raise


def list_sync_runs(limit: int = 20) -> List[Dict[str, Any]]:
    """Returns recent `race_calendar_sync_runs` audit log entries."""
    ensure_race_hub_schema()
    eff_limit = max(1, min(100, int(limit or 20)))
    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cursor = conn.cursor()
        cursor.execute(
            "SELECT * FROM race_calendar_sync_runs ORDER BY started_at DESC LIMIT ?",
            (eff_limit,),
        )
        items = []
        for row in cursor.fetchall():
            d = dict(row)
            if d.get("summary_json"):
                try:
                    d["summary"] = json.loads(d["summary_json"])
                except Exception:
                    d["summary"] = {}
            else:
                d["summary"] = {}
            items.append(d)
        return items
