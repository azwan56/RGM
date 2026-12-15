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
import socket
import time
import urllib.parse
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
    _is_safe_public_http_url,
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
        "你是全球路跑/越野/接力权威赛历专员。严格依据联网检索到的赛事官网或官方组委会公告，仅输出纯JSON（无代码块）：\n"
        '{"races":[{"race_name":"2027 东京马拉松","race_name_en":"2027 Tokyo Marathon",'
        '"race_category":"marathon|half_marathon|10k|trail|relay","country":"日本","region":"china|overseas",'
        '"city":"东京","location":"起点","race_date":"YYYY-MM-DD","race_end_date":null,"race_start_time":"07:30",'
        '"distance_km":42.195,"elevation_gain_m":38,"race_level":"级别","registration_status":"报名状态",'
        '"official_url":"https://...","registration_guide":"官方/小程序报名入口","source_summary":"官网/官方公告来源","description":"≤30字简介","status":"active|postponed|cancelled|completed"}]}\n'
        "铁律约束：1) 只收录已官宣确切日期的赛事，必须附真实官网 official_url；2) 严禁凭往年惯例推算或编造日期与域名；3) race_date必须精确YYYY-MM-DD。"
    )

    if batch.get("is_recheck"):
        compact_list = [
            {
                "id": item["id"],
                "race_name": item["race_name"],
                "race_date": item["race_date"],
                "official_url": item.get("official_url"),
                "city": item.get("city"),
                "status": item.get("status"),
            }
            for item in (recheck_items or [])
        ]
        user_prompt = (
            f"今日:{today_str} | 任务:{batch['query_focus']}\n"
            f"待复核:{json.dumps(compact_list, ensure_ascii=False, separators=(',', ':'))}\n"
            "逐场核对官网公告并返回最新JSON（保持id不变，同步最新race_date/race_start_time/registration_status）。"
        )
    else:
        user_prompt = (
            f"今日:{today_str}，窗口:{today_str}~{horizon_str} | 批次:【{batch['label']}】\n"
            f"重点:{batch['query_focus']}\n联网检索4~6场官网已官宣定档的真实赛事（每场带真实official_url与source_summary），仅输出JSON。"
        )
    return system_prompt, user_prompt


_OFFICIAL_URL_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
}


def verify_official_url_reachable(official_url: Optional[str], timeout: float = 5.0) -> Dict[str, Any]:
    """
    Validates that `official_url` is a public HTTP(S) URL whose hostname resolves in DNS
    and responds with HTTP < 400, returning a stripped plain-text excerpt for inspection.
    """
    raw_url = str(official_url or "").strip()
    if not raw_url or not re.match(r"^https?://[^\s]+$", raw_url, re.IGNORECASE):
        return {"reachable": False, "reason": "invalid_url", "url": raw_url, "status_code": None, "title": "", "excerpt": ""}

    if not _is_safe_public_http_url(raw_url):
        return {"reachable": False, "reason": "unsafe_url", "url": raw_url, "status_code": None, "title": "", "excerpt": ""}

    try:
        parsed = urllib.parse.urlparse(raw_url)
        host = parsed.hostname
        if not host:
            return {"reachable": False, "reason": "invalid_host", "url": raw_url, "status_code": None, "title": "", "excerpt": ""}
        port = parsed.port or (443 if parsed.scheme.lower() == "https" else 80)
        socket.getaddrinfo(host, port)
    except Exception:
        return {"reachable": False, "reason": "dns_failed", "url": raw_url, "status_code": None, "title": "", "excerpt": ""}

    try:
        import requests
        import urllib3
    except Exception as exc:
        return {"reachable": False, "reason": f"http_client_unavailable:{exc}", "url": raw_url, "status_code": None, "title": "", "excerpt": ""}

    def _fetch(verify_ssl: bool):
        return requests.get(
            raw_url,
            headers=_OFFICIAL_URL_HEADERS,
            timeout=timeout,
            allow_redirects=True,
            stream=True,
            verify=verify_ssl,
        )

    resp = None
    try:
        try:
            resp = _fetch(True)
        except requests.exceptions.SSLError:
            urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
            resp = _fetch(False)

        status_code = int(resp.status_code)
        final_url = str(resp.url or raw_url)
        if not _is_safe_public_http_url(final_url):
            return {"reachable": False, "reason": "unsafe_redirect", "url": raw_url, "final_url": final_url, "status_code": status_code, "title": "", "excerpt": ""}

        chunks: List[bytes] = []
        total_bytes = 0
        for chunk in resp.iter_content(chunk_size=8192):
            if not chunk:
                continue
            chunks.append(chunk)
            total_bytes += len(chunk)
            if total_bytes >= 150 * 1024:
                break
        raw_bytes = b"".join(chunks)

        enc = (resp.encoding or "").strip().lower()
        if not enc or enc in ("iso-8859-1", "latin-1", "ascii"):
            enc = (getattr(resp, "apparent_encoding", None) or "utf-8").strip() or "utf-8"
        try:
            html_text = raw_bytes.decode(enc, errors="replace")
        except Exception:
            html_text = raw_bytes.decode("utf-8", errors="replace")

        title_match = re.search(r"<title[^>]*>(.*?)</title>", html_text, flags=re.S | re.I)
        title = re.sub(r"\s+", " ", title_match.group(1)).strip()[:200] if title_match else ""
        stripped = re.sub(r"<script[^>]*>.*?</script>|<style[^>]*>.*?</style>|<[^>]+>", " ", html_text, flags=re.S | re.I)
        stripped = re.sub(r"\s+", " ", stripped).strip()
        excerpt = stripped[:1500]
        return {
            "reachable": status_code < 400,
            "status_code": status_code,
            "url": raw_url,
            "final_url": final_url,
            "title": title,
            "excerpt": excerpt,
            "reason": "ok" if status_code < 400 else f"http_{status_code}",
        }
    except Exception as exc:
        return {"reachable": False, "reason": f"fetch_error:{type(exc).__name__}", "url": raw_url, "status_code": None, "title": "", "excerpt": ""}
    finally:
        if resp is not None:
            try:
                resp.close()
            except Exception:
                pass


def verify_race_with_official_source(
    *,
    race_name: str,
    race_date: Optional[str] = None,
    race_end_date: Optional[str] = None,
    race_start_time: Optional[str] = None,
    official_url: Optional[str] = None,
    city: Optional[str] = None,
    race_category: Optional[str] = None,
    enable_live_search: bool = True,
) -> Dict[str, Any]:
    """
    Verifies a single race's date, start time, location, registration status, and official URL
    against its official website and live web search announcements, returning structured discrepancies.
    """
    clean_name = str(race_name or "").strip()
    if not clean_name:
        raise ValueError("race_name 不能为空")

    submitted_url_check: Optional[Dict[str, Any]] = None
    url_check: Optional[Dict[str, Any]] = None
    clean_url = str(official_url or "").strip()
    if clean_url:
        submitted_url_check = verify_official_url_reachable(clean_url)
        url_check = submitted_url_check

    excerpt_hint = ""
    if submitted_url_check and submitted_url_check.get("reachable") and submitted_url_check.get("excerpt"):
        excerpt_hint = f"\n官网首页抓取摘要(title={submitted_url_check.get('title', '')}): {submitted_url_check['excerpt'][:800]}"

    system_prompt = (
        "你是极其严谨的赛事官网核验专员。只依据赛事官网、组委会官方公告、中国田协/世界田联/ITRA/UTMB或官方报名平台核实赛事信息。\n"
        "严禁依据往年日期推算未官宣赛事！如果官网尚未官宣确切比赛日，必须返回 is_confirmed_official=false 且 race_date=null。\n"
        "严格仅输出纯 JSON 对象（无代码块、无多余文字）：\n"
        '{"verified":true,"is_confirmed_official":true,"official_url":"https://...","race_date":"YYYY-MM-DD或null",'
        '"race_end_date":"YYYY-MM-DD或null","race_start_time":"HH:MM或null","location":"起点/地点或null",'
        '"registration_status":"报名状态","status":"active|postponed|cancelled|completed",'
        '"source_summary":"官网/官方公告来源","evidence":"简洁引用官网公告日期与依据"}'
    )
    user_prompt = (
        f"请联网核验以下赛事的官方最新定档信息：\n"
        f"- 赛事名称：{clean_name}\n"
        f"- 城市：{city or '未知'} | 类别：{race_category or '未知'}\n"
        f"- 当前待核验数据：race_date={race_date or '未提供'}, race_end_date={race_end_date or '无'}, "
        f"race_start_time={race_start_time or '未提供'}, official_url={clean_url or '未提供'}"
        f"{excerpt_hint}\n"
        "请核对官网最新公告，若待核验日期/起跑时间与官网不一致请在JSON中给出官网真实值，仅输出JSON。"
    )

    raw_resp = llm_client.chat_completion(
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        model=getattr(settings, "LLM_MODEL_WORKHORSE", "qwen-plus"),
        temperature=0.0,
        max_tokens=800,
        enable_search=enable_live_search,
        search_strategy="max",
        disable_thinking=True,
        raise_on_error=True,
        scene="race_official_verify",
    )
    parsed = _extract_json_payload(raw_resp)
    if not isinstance(parsed, dict):
        raise ValueError("官网核验返回格式必须为 JSON 对象")

    verified = bool(parsed.get("verified", True))
    is_confirmed_official = bool(parsed.get("is_confirmed_official", False))

    off_date: Optional[str] = None
    if parsed.get("race_date"):
        try:
            off_date = normalize_race_date(parsed.get("race_date"))
        except ValueError:
            off_date = None

    off_end_date: Optional[str] = None
    if parsed.get("race_end_date"):
        try:
            cand_end = normalize_race_date(parsed.get("race_end_date"))
            if not off_date or cand_end >= off_date:
                off_end_date = cand_end
        except ValueError:
            off_end_date = None

    off_start_time: Optional[str] = None
    if parsed.get("race_start_time"):
        raw_t = str(parsed.get("race_start_time")).strip()
        if raw_t.lower() not in ("null", "none", ""):
            off_start_time = normalize_race_start_time(raw_t, default="07:00")

    off_url = str(parsed.get("official_url") or clean_url or "").strip()
    if off_url and not re.match(r"^https?://[^\s]+$", off_url, re.IGNORECASE):
        off_url = clean_url or ""

    if off_url and (not url_check or off_url != clean_url):
        discovered_check = verify_official_url_reachable(off_url)
        if not url_check or (discovered_check.get("reachable") and not url_check.get("reachable")):
            url_check = discovered_check

    off_status = str(parsed.get("status") or "active").strip().lower()
    if off_status not in VALID_CALENDAR_STATUSES:
        off_status = "active"

    off_reg = str(parsed.get("registration_status") or "").strip()[:80] or None
    off_loc = str(parsed.get("location") or "").strip()[:160] or None
    source_summary = str(parsed.get("source_summary") or "").strip()[:200] or ""
    evidence = str(parsed.get("evidence") or "").strip()[:500] or ""

    official_data: Dict[str, Any] = {
        "official_url": off_url or None,
        "race_date": off_date,
        "race_end_date": off_end_date,
        "race_start_time": off_start_time,
        "location": off_loc,
        "registration_status": off_reg,
        "status": off_status,
        "source_summary": source_summary or None,
    }

    discrepancies: List[Dict[str, str]] = []
    if verified and is_confirmed_official:
        if off_date and race_date:
            try:
                norm_sub_date = normalize_race_date(race_date)
                if norm_sub_date != off_date:
                    discrepancies.append({
                        "field": "race_date",
                        "label": "比赛日期",
                        "submitted": norm_sub_date,
                        "official": off_date,
                    })
            except ValueError:
                pass
        if off_end_date and race_end_date:
            try:
                norm_sub_end = normalize_race_date(race_end_date)
                if norm_sub_end != off_end_date:
                    discrepancies.append({
                        "field": "race_end_date",
                        "label": "结束日期",
                        "submitted": norm_sub_end,
                        "official": off_end_date,
                    })
            except ValueError:
                pass
        if off_start_time and race_start_time:
            norm_sub_time = normalize_race_start_time(race_start_time, default="07:00")
            if norm_sub_time != off_start_time:
                discrepancies.append({
                    "field": "race_start_time",
                    "label": "起跑时间",
                    "submitted": norm_sub_time,
                    "official": off_start_time,
                })

    return {
        "verified": verified,
        "is_confirmed_official": is_confirmed_official,
        "official_data": official_data,
        "url_check": url_check,
        "submitted_url_check": submitted_url_check,
        "discrepancies": discrepancies,
        "evidence": evidence,
        "source_summary": source_summary,
    }


def recheck_upcoming_races_against_official_sites(
    days: int = 180,
    limit: int = 20,
    auto_apply: bool = True,
    now_bj: Optional[datetime] = None,
) -> Dict[str, Any]:
    """
    Individually verifies upcoming active calendar races against their official websites
    and optionally applies verified corrections (cascading to linked race squads).
    """
    ensure_race_hub_schema()
    now_dt = get_bj_now(now_bj)
    started_at = get_bj_iso(now_dt)
    today_str = now_dt.date().isoformat()
    horizon_str = (now_dt.date() + timedelta(days=max(7, int(days or 180)))).isoformat()
    eff_limit = max(1, min(50, int(limit or 20)))
    run_id = f"sync_{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}"

    with ls_mod.db_connect() as conn:
        conn.row_factory = ls_mod.sqlite3.Row
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO race_calendar_sync_runs (
                id, trigger_source, started_at, added_count, updated_count, drafts_created, status
            )
            VALUES (?, 'official_recheck', ?, 0, 0, 0, 'running')
            """,
            (run_id, started_at),
        )
        cur.execute(
            """
            SELECT * FROM global_race_calendar
            WHERE status = 'active'
              AND COALESCE(NULLIF(race_end_date, ''), race_date) >= ?
              AND race_date <= ?
            ORDER BY race_date ASC, COALESCE(last_verified_at, '') ASC
            LIMIT ?
            """,
            (today_str, horizon_str, eff_limit),
        )
        targets = [dict(r) for r in cur.fetchall()]
        conn.commit()

    checked_count = 0
    verified_count = 0
    updated_count = 0
    mismatch_count = 0
    updated_races: List[Dict[str, Any]] = []
    mismatches: List[Dict[str, Any]] = []
    errors: List[Dict[str, str]] = []

    for row in targets:
        cal_id = str(row["id"])
        checked_count += 1
        try:
            vres = verify_race_with_official_source(
                race_name=row["race_name"],
                race_date=row.get("race_date"),
                race_end_date=row.get("race_end_date"),
                race_start_time=row.get("race_start_time"),
                official_url=row.get("official_url"),
                city=row.get("city"),
                race_category=row.get("race_category"),
                enable_live_search=True,
            )
            if vres.get("verified"):
                verified_count += 1

            discs = vres.get("discrepancies") or []
            if discs:
                mismatch_count += 1
                mismatches.append({
                    "id": cal_id,
                    "race_name": row["race_name"],
                    "discrepancies": discs,
                    "evidence": vres.get("evidence"),
                })

            off = vres.get("official_data") or {}
            can_apply = bool(auto_apply and vres.get("verified") and vres.get("is_confirmed_official"))
            has_meta_update = bool(
                (off.get("registration_status") and off["registration_status"] != row.get("registration_status"))
                or (off.get("official_url") and not str(row.get("official_url") or "").strip())
                or (off.get("status") and off["status"] != row.get("status"))
            )

            now_stamp = get_bj_iso()
            if can_apply and (discs or has_meta_update):
                patch_payload: Dict[str, Any] = {
                    "id": cal_id,
                    "race_name": row["race_name"],
                    "race_category": row["race_category"],
                    "country": row.get("country"),
                    "region": row.get("region"),
                    "city": row.get("city"),
                    "race_date": off.get("race_date") or row["race_date"],
                    "race_end_date": off.get("race_end_date") if off.get("race_end_date") is not None else row.get("race_end_date"),
                    "race_start_time": off.get("race_start_time") or row.get("race_start_time"),
                    "location": off.get("location") or row.get("location"),
                    "registration_status": off.get("registration_status") or row.get("registration_status"),
                    "official_url": off.get("official_url") or row.get("official_url"),
                    "source_summary": off.get("source_summary") or row.get("source_summary"),
                    "status": off.get("status") or row.get("status") or "active",
                }
                upsert_calendar_race(patch_payload, now_iso=now_stamp)
                updated_count += 1
                updated_races.append({
                    "id": cal_id,
                    "race_name": row["race_name"],
                    "changes": discs,
                    "evidence": vres.get("evidence"),
                })
            elif vres.get("verified"):
                with ls_mod.db_connect() as conn:
                    conn.execute(
                        "UPDATE global_race_calendar SET last_verified_at = ? WHERE id = ?",
                        (now_stamp, cal_id),
                    )
                    conn.commit()
        except Exception as exc:
            errors.append({"id": cal_id, "race_name": row.get("race_name", ""), "error": str(exc)})

    finished_at = get_bj_iso()
    final_status = "failed" if (targets and len(errors) == len(targets)) else ("partial" if errors else "success")
    summary_obj = {
        "checked_count": checked_count,
        "verified_count": verified_count,
        "updated_count": updated_count,
        "mismatch_count": mismatch_count,
        "updated_races": updated_races,
        "mismatches": mismatches,
        "errors": errors,
    }
    with ls_mod.db_connect() as conn:
        conn.execute(
            """
            UPDATE race_calendar_sync_runs
            SET finished_at = ?, added_count = 0, updated_count = ?, drafts_created = 0,
                status = ?, summary_json = ?, error_message = ?
            WHERE id = ?
            """,
            (
                finished_at,
                updated_count,
                final_status,
                json.dumps(summary_obj, ensure_ascii=False),
                "; ".join(f"{e['race_name']}:{e['error']}" for e in errors) if errors else None,
                run_id,
            ),
        )
        conn.commit()

    return {
        "success": final_status != "failed",
        "run_id": run_id,
        "checked_count": checked_count,
        "verified_count": verified_count,
        "updated_count": updated_count,
        "mismatch_count": mismatch_count,
        "error_count": len(errors),
        "updated_races": updated_races,
        "mismatches": mismatches,
        "errors": errors,
    }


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
    verify_official_urls: bool = True,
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
                            SELECT id, race_name, race_date, official_url, city, status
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
                        model=getattr(settings, "LLM_MODEL_WORKHORSE", "qwen-plus"),
                        temperature=0.0,
                        max_tokens=3000,
                        enable_search=True,
                        search_strategy="max",
                        disable_thinking=True,
                        raise_on_error=True,
                        scene="race_calendar_crawl",
                    )
                    payload = _extract_json_payload(raw_resp)
                    raw_races = _extract_race_list(payload)

                    b_added = 0
                    b_updated = 0
                    b_rejected = 0
                    url_reach_cache: Dict[str, bool] = {}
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
                            if verify_official_urls and not (is_recheck and valid_item.get("id")):
                                cand_url = str(valid_item.get("official_url") or "").strip()
                                if not cand_url:
                                    b_rejected += 1
                                    rejected_count += 1
                                    continue
                                if cand_url not in url_reach_cache:
                                    url_reach_cache[cand_url] = bool(
                                        verify_official_url_reachable(cand_url).get("reachable")
                                    )
                                if not url_reach_cache[cand_url]:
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
