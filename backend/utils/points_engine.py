"""
Pillar D: Wanpao Points System Engine (万跑积分制)

Implements the unified ledger (`user_points_ledger`), balance denormalization
(`profiles.lifetime_points`, `profiles.available_points`), and all 6 official
point rules with strict Decimal ROUND_HALF_UP rounding and anti-abuse guards.
"""

import hashlib
import json
import logging
import os
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Dict, List, Optional, Set, Tuple

import utils.local_store as local_store
from utils.local_store import (
    LocalStore,
    get_beijing_iso,
    get_beijing_today,
    parse_iso_datetime,
    to_beijing_iso,
)

logger = logging.getLogger("points_engine")

POINTS_SOURCE_TYPES = (
    "watch_bind_welcome",
    "run_activity",
    "race_finish_bonus",
    "coach_critique",
    "club_create_spend",
    "ai_plan_spend",
    "club_plan_spend",
    "points_refund",
    "redeem",
    "admin_adjust",
)

CLUB_CREATE_POINTS_COST = int(os.environ.get("RGM_CLUB_CREATE_POINTS_COST") or 500)
AI_PLAN_POINTS_BY_WEEKS = {4: 100, 6: 150, 8: 200, 12: 250}


class InsufficientPointsError(ValueError):
    """Raised when a user's available_points cannot cover a requested points spend."""

    def __init__(self, required: int, available: int, message: str):
        super().__init__(message)
        self.required = int(required)
        self.available = int(available)
        self.remaining = max(0, self.required - self.available)
        self.message = message


def get_ai_plan_points_cost(weeks_count: int, is_club_multi_member: bool = False) -> int:
    """
    Returns required points for AI training plan generation.
    Personal or single-athlete (1x): <=4w->100, <=6w->150, <=8w->200, <=12w->250, >12w->300.
    Club multi-member batch (>=2 athletes, 2x): doubled regardless of member count.
    """
    try:
        w = int(weeks_count or 8)
    except (TypeError, ValueError):
        w = 8
    if w <= 4:
        base = 100
    elif w <= 6:
        base = 150
    elif w <= 8:
        base = 200
    elif w <= 12:
        base = 250
    else:
        base = 300
    return base * 2 if is_club_multi_member else base

ROAD_10K_MIN_WATCH_KM = Decimal("9.0")
ROAD_HALF_MIN_WATCH_KM = Decimal("19.5")
ROAD_FULL_MIN_WATCH_KM = Decimal("40.0")
TRAIL_MIN_WATCH_RATIO = Decimal("0.85")

WATCH_BIND_WELCOME_POINTS = 100
COACH_CRITIQUE_POINTS = 1
CRITIQUE_MIN_CONTENT_LEN = 2

_CN_TZ = timezone(timedelta(hours=8))
_GUEST_EXACT_IDS = {"", "guest", "runner_001", "u_demo_runner", "demo", "anonymous", "anon"}
_GUEST_PREFIXES = ("guest_", "u_guest_", "demo_", "u_demo_", "anon_")
_MANUAL_SOURCES = {"manual", "manual_checkin", "manual_entry", "user_manual", "self_report"}
_MANUAL_ID_PREFIXES = ("manual_", "manual-", "club_manual_", "demo_act_")

_TRAIL_KEYWORDS = (
    "trail",
    "越野",
    "戈壁",
    "玄奘",
    "戈赛",
    "gobi",
    "utmb",
    "itra",
    "柴古",
    "武功山",
    "灵鹫山",
    "宁海",
    "崇礼168",
    "hk100",
    "百公里",
)


def get_points_start_date() -> str:
    """Returns the effective start date (YYYY-MM-DD) for mileage and race points."""
    raw = (os.environ.get("RGM_POINTS_START_DATE") or "2026-01-01").strip()
    return raw[:10] if len(raw) >= 10 else "2026-01-01"


def round_half_up_points(value: float) -> int:
    """Rounds a numeric point score to the nearest integer using Decimal ROUND_HALF_UP."""
    if value is None:
        return 0
    try:
        dec = value if isinstance(value, Decimal) else Decimal(str(value))
        if not dec.is_finite():
            return 0
        return int(dec.quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    except (InvalidOperation, ValueError, TypeError):
        return 0


def _table_exists(cursor, table_name: str) -> bool:
    row = cursor.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
        (table_name,),
    ).fetchone()
    return row is not None


def _table_columns(cursor, table_name: str) -> Set[str]:
    if not _table_exists(cursor, table_name):
        return set()
    rows = cursor.execute(f"PRAGMA table_info({table_name})").fetchall()
    cols: Set[str] = set()
    for row in rows:
        try:
            cols.add(str(row["name"]))
        except Exception:
            cols.add(str(row[1]))
    return cols


def init_points_schema(cursor) -> None:
    """
    Idempotently applies additive profile balance columns and creates
    `user_points_ledger` with its lookup indexes.
    """
    profile_cols = _table_columns(cursor, "profiles")
    if "lifetime_points" not in profile_cols:
        cursor.execute("ALTER TABLE profiles ADD COLUMN lifetime_points INTEGER DEFAULT 0")
    if "available_points" not in profile_cols:
        cursor.execute("ALTER TABLE profiles ADD COLUMN available_points INTEGER DEFAULT 0")

    cursor.execute(
        """
        CREATE TABLE IF NOT EXISTS user_points_ledger (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            source_type TEXT NOT NULL,
            source_key TEXT NOT NULL,
            points INTEGER NOT NULL,
            raw_score REAL,
            distance_km REAL,
            elevation_gain_m REAL,
            event_date TEXT,
            title TEXT,
            formula_desc TEXT,
            meta_json TEXT,
            created_at TEXT,
            updated_at TEXT,
            UNIQUE(user_id, source_type, source_key)
        )
        """
    )
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_user_points_ledger_user_date "
        "ON user_points_ledger(user_id, event_date DESC)"
    )
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_user_points_ledger_event_date "
        "ON user_points_ledger(event_date)"
    )
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_user_points_ledger_user_type "
        "ON user_points_ledger(user_id, source_type)"
    )


def _ensure_points_schema(conn) -> None:
    """Ensures points tables and columns exist on the active database connection."""
    cur = conn.cursor()
    if not _table_exists(cur, "user_points_ledger"):
        init_points_schema(cur)
        return
    p_cols = _table_columns(cur, "profiles")
    if "lifetime_points" not in p_cols or "available_points" not in p_cols:
        init_points_schema(cur)


def _commit_if_not_nested(conn, was_in_tx: bool) -> None:
    """Commits changes only when this call did not enter an existing outer transaction."""
    if not was_in_tx:
        try:
            conn.commit()
        except Exception:
            pass


def _to_beijing_date_str(dt_val: Any) -> str:
    """Normalizes an ISO timestamp or date string into a Beijing YYYY-MM-DD date string."""
    if not dt_val:
        return ""
    s = str(dt_val).strip()
    if not s:
        return ""
    has_tz = s.endswith(("Z", "z")) or bool(re.search(r"[+-]\d{2}:?\d{2}$", s))
    if not has_tz and re.match(r"^\d{4}-\d{2}-\d{2}", s[:10]):
        return s[:10]
    bj = to_beijing_iso(s)
    if bj and re.match(r"^\d{4}-\d{2}-\d{2}", bj[:10]):
        return bj[:10]
    parsed = parse_iso_datetime(s)
    if parsed is not None:
        if parsed.tzinfo is not None:
            return parsed.astimezone(_CN_TZ).date().isoformat()
        return parsed.date().isoformat()
    return s[:10] if re.match(r"^\d{4}-\d{2}-\d{2}", s[:10]) else ""


def _resolve_profile_uid_on_conn(cursor, uid: str) -> str:
    """Resolves canonical UID without letting stale cache miss rows already in `profiles`."""
    clean = str(uid or "").strip()
    if not clean:
        return ""
    row = cursor.execute("SELECT id FROM profiles WHERE id = ? LIMIT 1", (clean,)).fetchone()
    if row:
        return str(row[0])
    return LocalStore.resolve_user_id(clean)


def _is_guest_or_demo_user(uid: str, profile: Optional[Dict[str, Any]] = None) -> bool:
    """Returns True for guest/demo/placeholder accounts ineligible for formal user bonuses."""
    clean = str(uid or "").strip()
    low = clean.lower()
    if low in _GUEST_EXACT_IDS or low.startswith(_GUEST_PREFIXES):
        return True
    if profile is not None:
        if profile.get("is_guest") or profile.get("is_demo"):
            return True
        if str(profile.get("email") or "").strip().lower() == "demo@rgm.run":
            return True
    return False


def _has_connected_watch(profile: Optional[Dict[str, Any]]) -> bool:
    """Returns True if any supported watch brand is marked connected on the profile."""
    if not profile:
        return False
    return bool(
        profile.get("garmin_connected")
        or profile.get("coros_connected")
        or profile.get("apple_watch_connected")
        or profile.get("huawei_connected")
        or profile.get("suunto_connected")
    )


def _is_eligible_watch_running_activity(act: Dict[str, Any]) -> bool:
    """Checks watch-synced, non-manual, non-excluded running eligibility for an activity row."""
    act_id = str(act.get("id") or "").strip()
    if not act_id or act_id.lower().startswith(_MANUAL_ID_PREFIXES):
        return False
    if str(act.get("exclude_mode") or "normal").strip().lower() == "excluded":
        return False
    if act.get("exclude_from_stats") or act.get("is_excluded") or act.get("is_manual"):
        return False
    src = str(act.get("source") or act.get("device_source") or "").strip().lower()
    if src in _MANUAL_SOURCES:
        return False
    try:
        dist_m = float(act.get("distance_meters") or 0.0)
    except (TypeError, ValueError):
        return False
    if dist_m <= 0.0:
        return False
    return LocalStore.is_running_activity(act.get("sport_type"))


def _upsert_ledger_entry(
    cursor,
    *,
    user_id: str,
    source_type: str,
    source_key: str,
    points: int,
    raw_score: Optional[float],
    distance_km: Optional[float],
    elevation_gain_m: Optional[float],
    event_date: str,
    title: str,
    formula_desc: str,
    meta_dict: Optional[Dict[str, Any]],
    now_iso: str,
    preserve_existing: bool = False,
) -> bool:
    """Idempotently inserts or updates a ledger row; returns True when DB state changed."""
    meta_str = json.dumps(meta_dict or {}, ensure_ascii=False, sort_keys=True)
    existing = cursor.execute(
        """
        SELECT id, points, raw_score, distance_km, elevation_gain_m,
               event_date, title, formula_desc, meta_json
        FROM user_points_ledger
        WHERE user_id = ? AND source_type = ? AND source_key = ?
        LIMIT 1
        """,
        (user_id, source_type, source_key),
    ).fetchone()

    if existing:
        if preserve_existing:
            return False
        ex_id = existing[0]
        unchanged = (
            int(existing[1] or 0) == int(points)
            and existing[2] == raw_score
            and existing[3] == distance_km
            and existing[4] == elevation_gain_m
            and (existing[5] or "") == (event_date or "")
            and (existing[6] or "") == (title or "")
            and (existing[7] or "") == (formula_desc or "")
            and (existing[8] or "") == meta_str
        )
        if unchanged:
            return False
        cursor.execute(
            """
            UPDATE user_points_ledger
            SET points = ?, raw_score = ?, distance_km = ?, elevation_gain_m = ?,
                event_date = ?, title = ?, formula_desc = ?, meta_json = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                int(points),
                raw_score,
                distance_km,
                elevation_gain_m,
                event_date,
                title,
                formula_desc,
                meta_str,
                now_iso,
                ex_id,
            ),
        )
        return True

    entry_id = f"pts_{uuid.uuid4().hex[:16]}"
    cursor.execute(
        """
        INSERT OR IGNORE INTO user_points_ledger (
            id, user_id, source_type, source_key, points, raw_score,
            distance_km, elevation_gain_m, event_date, title, formula_desc,
            meta_json, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            entry_id,
            user_id,
            source_type,
            source_key,
            int(points),
            raw_score,
            distance_km,
            elevation_gain_m,
            event_date,
            title,
            formula_desc,
            meta_str,
            now_iso,
            now_iso,
        ),
    )
    return cursor.rowcount > 0


def refresh_user_point_balances(conn, uid: str) -> Dict[str, Any]:
    """
    Recomputes and persists `profiles.lifetime_points` (sum of positive entries)
    and `profiles.available_points` (net sum) for `uid` on an open connection.
    """
    was_in_tx = bool(getattr(conn, "in_transaction", False))
    _ensure_points_schema(conn)
    cur = conn.cursor()
    target_uid = _resolve_profile_uid_on_conn(cur, uid)
    row = cur.execute(
        """
        SELECT
            COALESCE(SUM(CASE WHEN points > 0 AND source_type != 'points_refund' THEN points ELSE 0 END), 0) AS lifetime_pts,
            COALESCE(SUM(points), 0) AS available_pts
        FROM user_points_ledger
        WHERE user_id = ?
        """,
        (target_uid,),
    ).fetchone()
    lifetime_pts = int(row[0] or 0) if row else 0
    available_pts = int(row[1] or 0) if row else 0
    cur.execute(
        "UPDATE profiles SET lifetime_points = ?, available_points = ? WHERE id = ?",
        (lifetime_pts, available_pts, target_uid),
    )
    _commit_if_not_nested(conn, was_in_tx)
    return {
        "user_id": target_uid,
        "lifetime_points": lifetime_pts,
        "available_points": available_pts,
    }


def merge_user_points_ledger(conn, source_uid: str, target_uid: str) -> Dict[str, Any]:
    """
    Migrates ledger entries from `source_uid` to `target_uid`, deduplicating on
    `(target_uid, source_type, source_key)` and refreshing target balances.
    """
    was_in_tx = bool(getattr(conn, "in_transaction", False))
    _ensure_points_schema(conn)
    src = str(source_uid or "").strip()
    tgt = str(target_uid or "").strip()
    if not tgt:
        return {"user_id": tgt, "lifetime_points": 0, "available_points": 0}
    if src and src != tgt:
        cur = conn.cursor()
        cur.execute(
            "UPDATE OR IGNORE user_points_ledger SET user_id = ? WHERE user_id = ?",
            (tgt, src),
        )
        cur.execute("DELETE FROM user_points_ledger WHERE user_id = ?", (src,))
    res = refresh_user_point_balances(conn, tgt)
    _commit_if_not_nested(conn, was_in_tx)
    return res


def _normalize_race_name_token(name: str) -> str:
    """Builds a stable comparable token for race deduplication across plans and squads."""
    s = str(name or "").strip().lower()
    s = re.sub(r"202\d年?", "", s)
    s = re.sub(
        r"[（(]\s*(?:全马|半马|全程|半程|10k|10公里|5k|5公里|越野|健康跑|欢乐跑|迷你跑)\s*[)）]",
        "",
        s,
    )
    s = re.sub(r"[\s·•\-_—()（）【】\[\]\"'‘’“”,，.。:：]+", "", s)
    return s


def _safe_json_obj(raw: Any, default: Any) -> Any:
    if isinstance(raw, type(default)):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, type(default)):
                return parsed
        except Exception:
            pass
    return default


def _extract_distances_from_json(raw_json: Any) -> List[float]:
    """Parses official distance list (in km) from `race_distances_json` / `distances_json`."""
    parsed = _safe_json_obj(raw_json, [])
    out: List[float] = []
    for item in parsed:
        val = None
        if isinstance(item, (int, float)):
            val = float(item)
        elif isinstance(item, str):
            m = re.search(r"(\d+(?:\.\d+)?)", item)
            if m:
                val = float(m.group(1))
        elif isinstance(item, dict):
            raw_d = item.get("distance_km") or item.get("km") or item.get("distance")
            if raw_d is not None:
                try:
                    val = float(raw_d)
                except (TypeError, ValueError):
                    val = None
        if val and val > 0 and val not in out:
            out.append(val)
    return out


def _is_trail_race_spec(race_name: str, race_type: str, race_category: str) -> bool:
    """Determines whether a race registration represents a trail race vs road race."""
    cat = str(race_category or "").strip().lower()
    if cat == "trail":
        return True
    if cat in ("marathon", "half_marathon", "10k", "5k", "road"):
        return False
    combined = f"{race_name or ''} {race_type or ''}".lower()
    if any(kw in combined for kw in _TRAIL_KEYWORDS):
        return True
    rtype_low = str(race_type or "").strip().lower()
    if any(tok in rtype_low for tok in ("50k", "100k", "100英里", "168", "山地")):
        return True
    return False


def _extract_explicit_km(
    race_name: str,
    race_type: str,
    raw_km: Any = None,
    is_trail: bool = False,
) -> Optional[float]:
    """Extracts official distance (km) from explicit fields, race_type, or race_name."""
    if raw_km is not None:
        try:
            val = float(raw_km)
            if val > 0:
                return val
        except (TypeError, ValueError):
            pass

    for src in (str(race_type or ""), str(race_name or "")):
        low = src.lower()
        # Check specific road qualifiers before generic "马拉松"
        if any(k in low for k in ("5k", "5公里", "迷你", "欢乐跑", "健康跑", "亲子")):
            return 5.0
        if any(k in low for k in ("10k", "10公里")):
            return 10.0
        if any(k in low for k in ("半马", "半程", "half")):
            return 21.0975
        if any(k in low for k in ("全马", "全程", "full")):
            return 42.195

    # Extract explicit numeric distance with unit (or bare trail distance token)
    for src in (str(race_type or ""), str(race_name or "")):
        cleaned = re.sub(r"202\d年?", "", src)
        cleaned = re.sub(r"戈\s*[0-9]{1,2}", "", cleaned)
        m = re.search(r"(\d{1,3}(?:\.\d+)?)\s*(km|k|公里|英里|mile)\b", cleaned, re.IGNORECASE)
        if not m:
            m = re.search(r"(\d{1,3}(?:\.\d+)?)\s*(km|k|公里|英里|mile)", cleaned, re.IGNORECASE)
        if m:
            val = float(m.group(1))
            unit = m.group(2).lower()
            if unit in ("英里", "mile"):
                val = round(val * 1.60934, 1)
            if 3.0 <= val <= 350.0:
                return val
        if is_trail:
            nums = [float(x) for x in re.findall(r"\d{1,3}(?:\.\d+)?", cleaned)]
            # Handle names like "崇礼168 50组" or "武功山56"
            candidates = [n for n in nums if 10.0 <= n <= 350.0]
            if candidates:
                return candidates[-1]

    combined_low = f"{race_name or ''} {race_type or ''}".lower()
    if not is_trail and ("马拉松" in combined_low or "marathon" in combined_low):
        return 42.195
    return None


def _evaluate_road_bucket(
    race_category: str,
    official_km: Optional[float],
) -> Optional[Tuple[str, Decimal, int]]:
    """
    Maps a road race to `(label, min_watch_km_decimal, bonus_points)`, or None if
    not strictly one of Road 10K / Half Marathon / Full Marathon.
    """
    if official_km is not None and official_km > 0:
        if 9.5 <= official_km <= 10.5:
            return ("10K路跑", ROAD_10K_MIN_WATCH_KM, 10)
        if 20.5 <= official_km <= 21.6:
            return ("半程马拉松", ROAD_HALF_MIN_WATCH_KM, 21)
        if 41.5 <= official_km <= 43.0:
            return ("全程马拉松", ROAD_FULL_MIN_WATCH_KM, 42)
        return None

    cat = str(race_category or "").strip().lower()
    if cat == "10k":
        return ("10K路跑", ROAD_10K_MIN_WATCH_KM, 10)
    if cat == "half_marathon":
        return ("半程马拉松", ROAD_HALF_MIN_WATCH_KM, 21)
    if cat == "marathon":
        return ("全程马拉松", ROAD_FULL_MIN_WATCH_KM, 42)
    return None


def _compute_trail_race_bonus(
    official_km: float,
    candidate_acts: List[Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    """Checks trail race watch completion >= official_km * 0.85 and computes bonus."""
    if official_km <= 0:
        return None
    official_dec = Decimal(str(official_km))
    threshold_dec = official_dec * TRAIL_MIN_WATCH_RATIO
    qualifying = [
        a for a in candidate_acts
        if (Decimal(str(a["distance_meters"])) / Decimal("1000")) >= threshold_dec
    ]
    if not qualifying:
        return None
    best_act = max(qualifying, key=lambda a: float(a["distance_meters"]))
    bonus_pts = round_half_up_points(official_dec)
    if bonus_pts <= 0:
        return None
    return {
        "points": bonus_pts,
        "official_km": round(official_km, 2),
        "threshold_km": round(float(threshold_dec), 2),
        "activity": best_act,
        "formula_desc": (
            f"越野赛事完赛激励（官方 {official_km:g}km，"
            f"实测 {best_act['distance_km']:.2f}km ≥ {float(threshold_dec):.2f}km）→ +{bonus_pts}分"
        ),
    }


def _compute_road_race_bonus(
    race_category: str,
    official_km: Optional[float],
    candidate_acts: List[Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    """Checks strict 10K / Half / Full road race thresholds and returns bonus payload."""
    bucket = _evaluate_road_bucket(race_category, official_km)
    if not bucket:
        return None
    label, min_watch_dec, bonus_pts = bucket
    qualifying = [
        a for a in candidate_acts
        if (Decimal(str(a["distance_meters"])) / Decimal("1000")) >= min_watch_dec
    ]
    if not qualifying:
        return None
    best_act = max(qualifying, key=lambda a: float(a["distance_meters"]))
    eff_official = official_km if official_km and official_km > 0 else (
        10.0 if bonus_pts == 10 else (21.1 if bonus_pts == 21 else 42.2)
    )
    return {
        "points": bonus_pts,
        "official_km": round(eff_official, 3),
        "threshold_km": float(min_watch_dec),
        "activity": best_act,
        "formula_desc": (
            f"{label}完赛激励（实测 {best_act['distance_km']:.2f}km ≥ {float(min_watch_dec):.1f}km）"
            f"→ +{bonus_pts}分"
        ),
    }


def _match_race_bonus_for_registration(
    reg: Dict[str, Any],
    eligible_acts: List[Dict[str, Any]],
    start_date: str,
    used_activity_ids: Set[str],
) -> Optional[Dict[str, Any]]:
    """Evaluates a single canonical race registration against eligible watch activities."""
    race_date = str(reg.get("race_date") or "")[:10]
    if not race_date or race_date < start_date:
        return None
    end_date = str(reg.get("race_end_date") or race_date)[:10]
    if end_date < race_date:
        end_date = race_date
    try:
        window_end = (date.fromisoformat(end_date) + timedelta(days=1)).isoformat()
    except ValueError:
        return None

    candidate_acts = [
        a for a in eligible_acts
        if a["id"] not in used_activity_ids
        and a["event_date"] >= start_date
        and race_date <= a["event_date"] <= window_end
    ]
    if not candidate_acts:
        return None

    is_trail = bool(reg.get("is_trail"))
    race_category = str(reg.get("race_category") or "")
    strict_km = reg.get("strict_official_km")
    multi_distances: List[float] = reg.get("multi_distances_km") or []

    if is_trail:
        if strict_km and strict_km > 0:
            return _compute_trail_race_bonus(strict_km, candidate_acts)
        for cand_km in sorted(multi_distances, reverse=True):
            res = _compute_trail_race_bonus(cand_km, candidate_acts)
            if res:
                return res
        return None

    if strict_km is not None or race_category in ("10k", "half_marathon", "marathon", "5k"):
        res = _compute_road_race_bonus(race_category, strict_km, candidate_acts)
        if res:
            return res
    if strict_km is None and multi_distances:
        for cand_km in sorted(multi_distances, reverse=True):
            res = _compute_road_race_bonus("", cand_km, candidate_acts)
            if res:
                return res
    return None


def _load_calendar_and_squad_catalog(cursor) -> Tuple[Dict[str, Dict[str, Any]], Dict[str, Dict[str, Any]]]:
    """Loads `global_race_calendar` and `race_squad` club metadata when those tables/cols exist."""
    cal_by_id: Dict[str, Dict[str, Any]] = {}
    if _table_exists(cursor, "global_race_calendar"):
        for r in cursor.execute("SELECT * FROM global_race_calendar").fetchall():
            d = dict(r)
            cal_by_id[str(d["id"])] = d

    squads_by_id: Dict[str, Dict[str, Any]] = {}
    club_cols = _table_columns(cursor, "clubs")
    if "club_type" in club_cols:
        rows = cursor.execute(
            """
            SELECT * FROM clubs
            WHERE club_type = 'race_squad'
              AND COALESCE(status, 'active') NOT IN ('deleted', 'pending_publish')
            """
        ).fetchall()
        for r in rows:
            d = dict(r)
            squads_by_id[str(d["id"])] = d

    return cal_by_id, squads_by_id


def _find_matching_catalog_entry(
    race_date: str,
    race_name: str,
    calendar_race_id: Optional[str],
    club_id: Optional[str],
    cal_by_id: Dict[str, Dict[str, Any]],
    squads_by_id: Dict[str, Dict[str, Any]],
) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
    """Resolves matching calendar & race_squad records for canonical race deduplication."""
    matched_squad = squads_by_id.get(str(club_id)) if club_id else None
    eff_cal_id = calendar_race_id or (matched_squad.get("calendar_race_id") if matched_squad else None)
    matched_cal = cal_by_id.get(str(eff_cal_id)) if eff_cal_id else None

    norm_name = _normalize_race_name_token(race_name)
    if not matched_cal and norm_name and race_date:
        for c in cal_by_id.values():
            c_date = str(c.get("race_date") or "")[:10]
            if c_date != race_date:
                continue
            c_norm = _normalize_race_name_token(c.get("race_name") or "")
            if c_norm and (c_norm == norm_name or (len(norm_name) >= 3 and (norm_name in c_norm or c_norm in norm_name))):
                matched_cal = c
                break

    if not matched_squad and norm_name and race_date:
        for s in squads_by_id.values():
            s_date = str(s.get("race_date") or "")[:10]
            if s_date != race_date:
                continue
            if matched_cal and s.get("calendar_race_id") == matched_cal.get("id"):
                matched_squad = s
                break
            s_norm = _normalize_race_name_token(s.get("race_name") or s.get("name") or "")
            if s_norm and (s_norm == norm_name or (len(norm_name) >= 3 and (norm_name in s_norm or s_norm in norm_name))):
                matched_squad = s
                break

    return matched_cal, matched_squad


def _collect_user_race_registrations(
    cursor,
    uid_variants: Tuple[str, ...],
) -> List[Dict[str, Any]]:
    """
    Collects and deduplicates a user's race registrations across `race_plans`
    and `race_squad` clubs (`club_memberships` / `club_event_participants`).
    """
    cal_by_id, squads_by_id = _load_calendar_and_squad_catalog(cursor)
    ph = ",".join("?" for _ in uid_variants)
    merged: Dict[str, Dict[str, Any]] = {}

    def _register_candidate(
        *,
        race_name: str,
        race_date: str,
        race_end_date: Optional[str],
        race_type: str,
        race_category: str,
        strict_km: Optional[float],
        multi_distances: List[float],
        calendar_race_id: Optional[str],
        club_id: Optional[str],
        source_origin: str,
    ) -> None:
        clean_date = str(race_date or "")[:10]
        if not clean_date:
            return
        matched_cal, matched_squad = _find_matching_catalog_entry(
            clean_date, race_name, calendar_race_id, club_id, cal_by_id, squads_by_id
        )
        canonical_key = ""
        if matched_cal and matched_cal.get("canonical_key"):
            raw_ck = str(matched_cal["canonical_key"]).strip().lower()
            if raw_ck.startswith(f"{clean_date}::"):
                raw_ck = raw_ck[len(f"{clean_date}::"):]
            canonical_key = _normalize_race_name_token(raw_ck) or raw_ck
        elif matched_squad and matched_squad.get("id"):
            s_name = matched_squad.get("race_name") or matched_squad.get("name") or race_name
            canonical_key = _normalize_race_name_token(s_name) or str(matched_squad["id"]).lower()
        else:
            canonical_key = _normalize_race_name_token(race_name) or "unnamed_race"

        source_key = f"{clean_date}_{canonical_key}"
        eff_cat = race_category or (matched_cal.get("race_category") if matched_cal else "") or ""
        is_trail = _is_trail_race_spec(race_name, race_type, eff_cat)
        eff_end = str(
            race_end_date
            or (matched_squad.get("race_end_date") if matched_squad else "")
            or (matched_cal.get("race_end_date") if matched_cal else "")
            or clean_date
        )[:10]

        eff_multi = list(multi_distances)
        if not eff_multi and matched_squad:
            eff_multi = _extract_distances_from_json(matched_squad.get("race_distances_json"))
        if not eff_multi and matched_cal:
            eff_multi = _extract_distances_from_json(matched_cal.get("distances_json"))

        entry = merged.get(source_key)
        if not entry:
            merged[source_key] = {
                "source_key": source_key,
                "canonical_race_key": canonical_key,
                "race_name": race_name or (matched_squad.get("race_name") if matched_squad else "") or canonical_key,
                "race_date": clean_date,
                "race_end_date": eff_end,
                "race_type": race_type,
                "race_category": eff_cat,
                "is_trail": is_trail,
                "strict_official_km": strict_km,
                "multi_distances_km": eff_multi,
                "origins": [source_origin],
            }
        else:
            if source_origin not in entry["origins"]:
                entry["origins"].append(source_origin)
            # Prefer specific race_plan distance/type when user registered in both plan & squad
            if source_origin == "race_plans":
                if strict_km is not None:
                    entry["strict_official_km"] = strict_km
                if race_type:
                    entry["race_type"] = race_type
                if race_name:
                    entry["race_name"] = race_name
            if not entry["race_category"] and eff_cat:
                entry["race_category"] = eff_cat
            entry["is_trail"] = entry["is_trail"] or is_trail
            if eff_end > entry["race_end_date"]:
                entry["race_end_date"] = eff_end
            for d in eff_multi:
                if d not in entry["multi_distances_km"]:
                    entry["multi_distances_km"].append(d)

    # 1. Registrations from `race_plans`
    if _table_exists(cursor, "race_plans"):
        rp_rows = cursor.execute(
            f"""
            SELECT id, name, race_type, race_date, race_info, status
            FROM race_plans
            WHERE user_id IN ({ph})
              AND LOWER(COALESCE(status, 'upcoming')) != 'cancelled'
            ORDER BY race_date ASC, created_at ASC
            """,
            uid_variants,
        ).fetchall()
        for r in rp_rows:
            rd = dict(r)
            ri = _safe_json_obj(rd.get("race_info"), {})
            r_name = str(rd.get("name") or "").strip()
            r_type = str(rd.get("race_type") or "").strip()
            r_cat = str(ri.get("race_category") or "").strip().lower()
            is_trail = _is_trail_race_spec(r_name, r_type, r_cat)
            strict_km = _extract_explicit_km(
                r_name,
                r_type,
                raw_km=ri.get("race_distance_km") or ri.get("distance_km"),
                is_trail=is_trail,
            )
            _register_candidate(
                race_name=r_name,
                race_date=str(rd.get("race_date") or ""),
                race_end_date=str(ri.get("race_end_date") or "") or None,
                race_type=r_type,
                race_category=r_cat,
                strict_km=strict_km,
                multi_distances=[],
                calendar_race_id=ri.get("calendar_race_id"),
                club_id=ri.get("club_id") or ri.get("race_squad_club_id"),
                source_origin="race_plans",
            )

    # 2. Registrations from `race_squad` clubs (`club_memberships` and `club_event_participants`)
    if squads_by_id:
        squad_ids: Set[str] = set()
        if _table_exists(cursor, "club_memberships"):
            for r in cursor.execute(
                f"SELECT DISTINCT club_id FROM club_memberships WHERE user_id IN ({ph}) AND status = 'active'",
                uid_variants,
            ).fetchall():
                cid = str(r[0] or "")
                if cid in squads_by_id:
                    squad_ids.add(cid)
        if _table_exists(cursor, "club_event_participants") and _table_exists(cursor, "club_events"):
            for r in cursor.execute(
                f"""
                SELECT DISTINCT e.club_id
                FROM club_event_participants p
                JOIN club_events e ON e.id = p.event_id
                WHERE p.user_id IN ({ph}) AND p.status = 'joined'
                """,
                uid_variants,
            ).fetchall():
                cid = str(r[0] or "")
                if cid in squads_by_id:
                    squad_ids.add(cid)

        for cid in sorted(squad_ids):
            sq = squads_by_id[cid]
            cal = cal_by_id.get(str(sq.get("calendar_race_id") or ""))
            s_name = str(sq.get("race_name") or sq.get("name") or "").strip()
            s_date = str(sq.get("race_date") or (cal.get("race_date") if cal else "") or "")[:10]
            s_end = str(sq.get("race_end_date") or (cal.get("race_end_date") if cal else "") or s_date)[:10]
            s_cat = str((cal.get("race_category") if cal else "") or "").strip().lower()
            is_trail = _is_trail_race_spec(s_name, "", s_cat)
            multi_dists = _extract_distances_from_json(sq.get("race_distances_json"))
            if not multi_dists and cal:
                multi_dists = _extract_distances_from_json(cal.get("distances_json"))
            raw_sq_km = sq.get("race_distance_km") or (cal.get("distance_km") if cal else None)
            strict_km = None
            if len(multi_dists) <= 1:
                strict_km = _extract_explicit_km(s_name, "", raw_km=raw_sq_km, is_trail=is_trail)
            _register_candidate(
                race_name=s_name,
                race_date=s_date,
                race_end_date=s_end,
                race_type="",
                race_category=s_cat,
                strict_km=strict_km,
                multi_distances=multi_dists,
                calendar_race_id=sq.get("calendar_race_id"),
                club_id=cid,
                source_origin="race_squad",
            )

    return list(merged.values())


def _has_active_critique_relationship(
    cursor,
    canonical_reviewer: str,
    canonical_target: str,
    raw_reviewer: Optional[str] = None,
    raw_target: Optional[str] = None,
) -> bool:
    """
    Verifies active mentoring/coaching relationship between reviewer and target:
    1) Active `mentor_relationships`, OR
    2) `coach_assignments` (non-deleted club), OR
    3) Shared active club in `club_memberships` with reviewer role in ('coach', 'owner').
    """
    rev_ids = tuple({canonical_reviewer, str(raw_reviewer or canonical_reviewer)})
    tgt_ids = tuple({canonical_target, str(raw_target or canonical_target)})
    r_ph = ",".join("?" for _ in rev_ids)
    t_ph = ",".join("?" for _ in tgt_ids)

    if _table_exists(cursor, "mentor_relationships"):
        row = cursor.execute(
            f"""
            SELECT 1 FROM mentor_relationships
            WHERE mentor_id IN ({r_ph}) AND mentee_id IN ({t_ph}) AND status = 'active'
            LIMIT 1
            """,
            rev_ids + tgt_ids,
        ).fetchone()
        if row is not None:
            return True

    if _table_exists(cursor, "coach_assignments"):
        row = cursor.execute(
            f"""
            SELECT 1
            FROM coach_assignments ca
            LEFT JOIN clubs c ON c.id = ca.club_id
            WHERE ca.coach_id IN ({r_ph})
              AND ca.student_id IN ({t_ph})
              AND COALESCE(c.status, 'active') NOT IN ('deleted', 'closed', 'pending_publish')
            LIMIT 1
            """,
            rev_ids + tgt_ids,
        ).fetchone()
        if row is not None:
            return True

    if _table_exists(cursor, "club_memberships"):
        row = cursor.execute(
            f"""
            SELECT 1
            FROM club_memberships cm_rev
            INNER JOIN club_memberships cm_tgt ON cm_rev.club_id = cm_tgt.club_id
            LEFT JOIN clubs c ON c.id = cm_rev.club_id
            WHERE cm_rev.user_id IN ({r_ph})
              AND cm_rev.status = 'active'
              AND cm_rev.role IN ('coach', 'owner')
              AND cm_tgt.user_id IN ({t_ph})
              AND cm_tgt.status = 'active'
              AND COALESCE(c.status, 'active') NOT IN ('deleted', 'closed', 'pending_publish')
            LIMIT 1
            """,
            rev_ids + tgt_ids,
        ).fetchone()
        if row is not None:
            return True

    return False


def _award_critique_ledger_entry(
    cursor,
    *,
    canonical_reviewer: str,
    canonical_target: str,
    source_key: str,
    event_date: str,
    title: str,
    formula_desc: str,
    meta_dict: Dict[str, Any],
    now_iso: str,
) -> bool:
    """Inserts a +1 coach_critique ledger row idempotently if none exists for source_key."""
    return _upsert_ledger_entry(
        cursor,
        user_id=canonical_reviewer,
        source_type="coach_critique",
        source_key=source_key,
        points=COACH_CRITIQUE_POINTS,
        raw_score=float(COACH_CRITIQUE_POINTS),
        distance_km=None,
        elevation_gain_m=None,
        event_date=event_date,
        title=title,
        formula_desc=formula_desc,
        meta_dict={**meta_dict, "target_uid": canonical_target},
        now_iso=now_iso,
        preserve_existing=True,
    )


def award_critique_points_for_comment(
    reviewer_uid: str,
    activity_id: str,
    comment_id: str,
    content: str,
) -> Dict[str, Any]:
    """
    Awards +1 point to a mentor/coach/club-owner for commenting (>=2 chars) on a
    mentee/student/member's activity (non-self, max 1 pt per reviewer per activity).
    """
    clean_content = str(content or "").strip()
    if len(clean_content) < CRITIQUE_MIN_CONTENT_LEN:
        return {"awarded": False, "reason": "content_too_short"}
    if not reviewer_uid or not activity_id:
        return {"awarded": False, "reason": "missing_ids"}

    with local_store.db_connect() as conn:
        _ensure_points_schema(conn)
        cur = conn.cursor()
        act_row = cur.execute(
            "SELECT user_id, name, start_time FROM activities WHERE id = ? LIMIT 1",
            (activity_id,),
        ).fetchone()
        if not act_row or not act_row[0]:
            return {"awarded": False, "reason": "activity_not_found"}

        target_uid = str(act_row[0])
        canonical_reviewer = _resolve_profile_uid_on_conn(cur, reviewer_uid)
        canonical_target = _resolve_profile_uid_on_conn(cur, target_uid)
        if not canonical_reviewer or canonical_reviewer == canonical_target:
            return {"awarded": False, "reason": "self_critique"}

        rev_prof = cur.execute("SELECT id, email FROM profiles WHERE id = ?", (canonical_reviewer,)).fetchone()
        if not rev_prof or _is_guest_or_demo_user(canonical_reviewer, {"email": rev_prof[1]}):
            return {"awarded": False, "reason": "reviewer_not_formal_user"}

        if not _has_active_critique_relationship(
            cur, canonical_reviewer, canonical_target, reviewer_uid, target_uid
        ):
            return {"awarded": False, "reason": "no_active_relationship"}

        cmt_date = ""
        if comment_id and _table_exists(cur, "activity_comments"):
            cmt_row = cur.execute(
                "SELECT created_at FROM activity_comments WHERE id = ? LIMIT 1",
                (comment_id,),
            ).fetchone()
            if cmt_row and cmt_row[0]:
                cmt_date = _to_beijing_date_str(cmt_row[0])
        event_date = cmt_date or get_beijing_today().isoformat()
        now_iso = get_beijing_iso()
        act_name = str(act_row[1] or "跑步动态")
        inserted = _award_critique_ledger_entry(
            cur,
            canonical_reviewer=canonical_reviewer,
            canonical_target=canonical_target,
            source_key=f"act:{activity_id}",
            event_date=event_date,
            title=f"点评训练：{act_name}",
            formula_desc="教练/师傅训练点评（≥2字）→ +1分",
            meta_dict={"activity_id": activity_id, "comment_id": comment_id},
            now_iso=now_iso,
        )
        balances = refresh_user_point_balances(conn, canonical_reviewer)
        conn.commit()
        return {
            "awarded": inserted,
            "points": COACH_CRITIQUE_POINTS if inserted else 0,
            **balances,
        }


def revoke_critique_points_for_comment(reviewer_uid: str, activity_id: str) -> Dict[str, Any]:
    """
    Revokes the `act:{activity_id}` critique point for `reviewer_uid` only if zero
    remaining qualifying comments (>=2 chars) by that reviewer exist on `activity_id`.
    """
    if not reviewer_uid or not activity_id:
        return {"revoked": False, "reason": "missing_ids"}

    with local_store.db_connect() as conn:
        _ensure_points_schema(conn)
        cur = conn.cursor()
        canonical_reviewer = _resolve_profile_uid_on_conn(cur, reviewer_uid)
        rev_variants = tuple({canonical_reviewer, str(reviewer_uid)})
        ph = ",".join("?" for _ in rev_variants)

        remaining_qualifying = 0
        if _table_exists(cur, "activity_comments"):
            rows = cur.execute(
                f"SELECT content FROM activity_comments WHERE activity_id = ? AND user_id IN ({ph})",
                (activity_id, *rev_variants),
            ).fetchall()
            remaining_qualifying = sum(
                1 for r in rows if len(str(r[0] or "").strip()) >= CRITIQUE_MIN_CONTENT_LEN
            )

        if remaining_qualifying > 0:
            balances = refresh_user_point_balances(conn, canonical_reviewer)
            conn.commit()
            return {"revoked": False, "remaining_comments": remaining_qualifying, **balances}

        cur.execute(
            """
            DELETE FROM user_points_ledger
            WHERE user_id = ? AND source_type = 'coach_critique' AND source_key = ?
            """,
            (canonical_reviewer, f"act:{activity_id}"),
        )
        revoked = cur.rowcount > 0
        balances = refresh_user_point_balances(conn, canonical_reviewer)
        conn.commit()
        return {"revoked": revoked, "remaining_comments": 0, **balances}


def award_critique_points_for_week_summary(
    reviewer_uid: str,
    plan_id: str,
    week_index: int,
    target_uid: str,
    diagnosis_text: str,
) -> Dict[str, Any]:
    """
    Awards +1 point to a mentor/coach/club-owner for writing a weekly training plan
    diagnosis (>=2 chars) for a mentee/student/member (max 1 pt per reviewer per week).
    """
    clean_diag = str(diagnosis_text or "").strip()
    if len(clean_diag) < CRITIQUE_MIN_CONTENT_LEN:
        return {"awarded": False, "reason": "content_too_short"}
    if not reviewer_uid or not plan_id:
        return {"awarded": False, "reason": "missing_ids"}

    with local_store.db_connect() as conn:
        _ensure_points_schema(conn)
        cur = conn.cursor()
        eff_target = str(target_uid or "").strip()
        plan_title = "训练计划"
        if _table_exists(cur, "training_plans"):
            prow = cur.execute(
                "SELECT user_id, title FROM training_plans WHERE id = ? LIMIT 1",
                (plan_id,),
            ).fetchone()
            if prow:
                if not eff_target and prow[0]:
                    eff_target = str(prow[0])
                if prow[1]:
                    plan_title = str(prow[1])
        if not eff_target:
            return {"awarded": False, "reason": "target_not_found"}

        canonical_reviewer = _resolve_profile_uid_on_conn(cur, reviewer_uid)
        canonical_target = _resolve_profile_uid_on_conn(cur, eff_target)
        if not canonical_reviewer or canonical_reviewer == canonical_target:
            return {"awarded": False, "reason": "self_critique"}

        rev_prof = cur.execute("SELECT id, email FROM profiles WHERE id = ?", (canonical_reviewer,)).fetchone()
        if not rev_prof or _is_guest_or_demo_user(canonical_reviewer, {"email": rev_prof[1]}):
            return {"awarded": False, "reason": "reviewer_not_formal_user"}

        if not _has_active_critique_relationship(
            cur, canonical_reviewer, canonical_target, reviewer_uid, eff_target
        ):
            return {"awarded": False, "reason": "no_active_relationship"}

        now_iso = get_beijing_iso()
        event_date = get_beijing_today().isoformat()
        inserted = _award_critique_ledger_entry(
            cur,
            canonical_reviewer=canonical_reviewer,
            canonical_target=canonical_target,
            source_key=f"plan:{plan_id}:w{int(week_index)}",
            event_date=event_date,
            title=f"周计划复盘：{plan_title} 第{int(week_index)}周",
            formula_desc="教练/师傅周复盘诊断（≥2字）→ +1分",
            meta_dict={"plan_id": plan_id, "week_index": int(week_index)},
            now_iso=now_iso,
        )
        balances = refresh_user_point_balances(conn, canonical_reviewer)
        conn.commit()
        return {
            "awarded": inserted,
            "points": COACH_CRITIQUE_POINTS if inserted else 0,
            **balances,
        }


def _reconcile_user_on_conn(
    conn,
    uid: str,
    *,
    include_activities: bool = True,
    include_races: bool = True,
    include_welcome: bool = True,
    include_critique_backfill: bool = True,
) -> Dict[str, Any]:
    """Core single-transaction points reconciliation logic for one user."""
    _ensure_points_schema(conn)
    cur = conn.cursor()
    canonical_uid = _resolve_profile_uid_on_conn(cur, uid)
    uid_variants = tuple({canonical_uid, str(uid)})
    ph = ",".join("?" for _ in uid_variants)

    prof_row = cur.execute("SELECT * FROM profiles WHERE id = ? LIMIT 1", (canonical_uid,)).fetchone()
    if not prof_row:
        return {
            "user_id": canonical_uid,
            "lifetime_points": 0,
            "available_points": 0,
            "run_activities_synced": 0,
            "race_bonuses_synced": 0,
        }
    profile = dict(prof_row)
    is_guest = _is_guest_or_demo_user(canonical_uid, profile)
    start_date = get_points_start_date()
    today_str = get_beijing_today().isoformat()
    now_iso = get_beijing_iso()

    # Consolidate any stray alias ledger rows into canonical_uid
    if str(uid) != canonical_uid:
        cur.execute(
            "UPDATE OR IGNORE user_points_ledger SET user_id = ? WHERE user_id = ?",
            (canonical_uid, str(uid)),
        )
        cur.execute("DELETE FROM user_points_ledger WHERE user_id = ?", (str(uid),))

    # Rule 5: Watch-bind welcome bonus (+100 once per lifetime for formal users; never revoked)
    if include_welcome and not is_guest and _has_connected_watch(profile):
        _upsert_ledger_entry(
            cur,
            user_id=canonical_uid,
            source_type="watch_bind_welcome",
            source_key="welcome_watch_bind",
            points=WATCH_BIND_WELCOME_POINTS,
            raw_score=float(WATCH_BIND_WELCOME_POINTS),
            distance_km=None,
            elevation_gain_m=None,
            event_date=today_str,
            title="首次绑定运动手表欢迎积分",
            formula_desc="首次绑定运动手表一次性奖励 → +100分",
            meta_dict={"rule": "watch_bind_welcome"},
            now_iso=now_iso,
            preserve_existing=True,
        )

    # Load activities for Rule 1/2 and/or Rule 3/4
    eligible_acts: List[Dict[str, Any]] = []
    if (include_activities or include_races) and _table_exists(cur, "activities"):
        act_cols = _table_columns(cur, "activities")
        select_cols = [
            c for c in (
                "id",
                "user_id",
                "name",
                "sport_type",
                "start_time",
                "distance_meters",
                "elevation_gain_meters",
                "exclude_mode",
                "exclude_from_stats",
                "is_manual",
                "source",
                "device_source",
            )
            if c in act_cols
        ]
        if select_cols:
            rows = cur.execute(
                f"SELECT {', '.join(select_cols)} FROM activities WHERE user_id IN ({ph})",
                uid_variants,
            ).fetchall()
            for r in rows:
                act = dict(r)
                if not _is_eligible_watch_running_activity(act):
                    continue
                ev_date = _to_beijing_date_str(act.get("start_time"))
                if not ev_date or ev_date < start_date:
                    continue
                dist_m = float(act.get("distance_meters") or 0.0)
                act["event_date"] = ev_date
                act["distance_meters"] = dist_m
                act["distance_km"] = float(Decimal(str(dist_m)) / Decimal("1000"))
                eligible_acts.append(act)

    # Rules 1 & 2: Road & Trail daily running points
    desired_run_keys: Set[str] = set()
    if include_activities and not is_guest:
        for act in eligible_acts:
            act_id = str(act["id"])
            dist_dec = Decimal(str(act["distance_meters"])) / Decimal("1000")
            is_trail = LocalStore.is_trail_activity(act)
            raw_elev = float(act.get("elevation_gain_meters") or 0.0)
            elev_m = max(0.0, raw_elev)
            if is_trail:
                elev_dec = Decimal(str(elev_m))
                raw_dec = dist_dec + (elev_dec / Decimal("100"))
                pts = round_half_up_points(raw_dec)
                formula = (
                    f"越野跑 {float(dist_dec):.2f}km + 爬升{elev_m:.0f}m/100 "
                    f"= {float(raw_dec):.2f} → +{pts}分"
                )
                stored_elev = round(elev_m, 1)
            else:
                raw_dec = dist_dec
                pts = round_half_up_points(raw_dec)
                formula = f"路跑 {float(dist_dec):.2f}km → +{pts}分"
                stored_elev = round(elev_m, 1) if elev_m > 0 else None

            if pts <= 0:
                continue
            desired_run_keys.add(act_id)
            _upsert_ledger_entry(
                cur,
                user_id=canonical_uid,
                source_type="run_activity",
                source_key=act_id,
                points=pts,
                raw_score=round(float(raw_dec), 3),
                distance_km=round(float(dist_dec), 3),
                elevation_gain_m=stored_elev,
                event_date=act["event_date"],
                title=str(act.get("name") or ("越野跑" if is_trail else "跑步打卡")),
                formula_desc=formula,
                meta_dict={"activity_id": act_id, "is_trail": is_trail},
                now_iso=now_iso,
                preserve_existing=False,
            )

        existing_run_keys = {
            str(r[0])
            for r in cur.execute(
                "SELECT source_key FROM user_points_ledger WHERE user_id = ? AND source_type = 'run_activity'",
                (canonical_uid,),
            ).fetchall()
        }
        for stale_key in existing_run_keys - desired_run_keys:
            cur.execute(
                "DELETE FROM user_points_ledger WHERE user_id = ? AND source_type = 'run_activity' AND source_key = ?",
                (canonical_uid, stale_key),
            )

    # Rules 3 & 4: Race finish double-credit bonus
    desired_race_keys: Set[str] = set()
    if include_races and not is_guest:
        registrations = _collect_user_race_registrations(cur, uid_variants)
        used_activity_ids: Set[str] = set()
        for reg in registrations:
            matched = _match_race_bonus_for_registration(reg, eligible_acts, start_date, used_activity_ids)
            if not matched:
                continue
            matched_act = matched["activity"]
            used_activity_ids.add(str(matched_act["id"]))
            s_key = reg["source_key"]
            desired_race_keys.add(s_key)
            _upsert_ledger_entry(
                cur,
                user_id=canonical_uid,
                source_type="race_finish_bonus",
                source_key=s_key,
                points=matched["points"],
                raw_score=float(matched["official_km"]),
                distance_km=round(float(matched_act["distance_km"]), 3),
                elevation_gain_m=None,
                event_date=reg["race_date"],
                title=f"完赛双倍奖励：{reg['race_name']}",
                formula_desc=matched["formula_desc"],
                meta_dict={
                    "activity_id": matched_act["id"],
                    "official_km": matched["official_km"],
                    "threshold_km": matched["threshold_km"],
                    "origins": reg["origins"],
                    "is_trail": reg["is_trail"],
                },
                now_iso=now_iso,
                preserve_existing=False,
            )

        existing_race_keys = {
            str(r[0])
            for r in cur.execute(
                "SELECT source_key FROM user_points_ledger WHERE user_id = ? AND source_type = 'race_finish_bonus'",
                (canonical_uid,),
            ).fetchall()
        }
        for stale_key in existing_race_keys - desired_race_keys:
            cur.execute(
                "DELETE FROM user_points_ledger WHERE user_id = ? AND source_type = 'race_finish_bonus' AND source_key = ?",
                (canonical_uid, stale_key),
            )

    # Rule 6 backfill: scan historical 2026+ activity_comments & training_plans week summaries
    if include_critique_backfill and not is_guest:
        if _table_exists(cur, "activity_comments") and _table_exists(cur, "activities"):
            cmt_rows = cur.execute(
                f"""
                SELECT c.id, c.activity_id, c.content, c.created_at,
                       a.user_id AS target_uid, a.name AS act_name
                FROM activity_comments c
                JOIN activities a ON a.id = c.activity_id
                WHERE c.user_id IN ({ph})
                ORDER BY c.created_at ASC
                """,
                uid_variants,
            ).fetchall()
            for cr in cmt_rows:
                c_text = str(cr["content"] or "").strip()
                if len(c_text) < CRITIQUE_MIN_CONTENT_LEN or not cr["target_uid"]:
                    continue
                ev_date = _to_beijing_date_str(cr["created_at"]) or today_str
                if ev_date < start_date:
                    continue
                c_target = _resolve_profile_uid_on_conn(cur, str(cr["target_uid"]))
                if c_target == canonical_uid:
                    continue
                if not _has_active_critique_relationship(cur, canonical_uid, c_target, uid, cr["target_uid"]):
                    continue
                _award_critique_ledger_entry(
                    cur,
                    canonical_reviewer=canonical_uid,
                    canonical_target=c_target,
                    source_key=f"act:{cr['activity_id']}",
                    event_date=ev_date,
                    title=f"点评训练：{cr['act_name'] or '跑步动态'}",
                    formula_desc="教练/师傅训练点评（≥2字）→ +1分",
                    meta_dict={"activity_id": cr["activity_id"], "comment_id": cr["id"]},
                    now_iso=now_iso,
                )

        if _table_exists(cur, "training_plans"):
            tp_rows = cur.execute("SELECT id, user_id, title, schedule_data FROM training_plans").fetchall()
            for tpr in tp_rows:
                t_uid = str(tpr["user_id"] or "")
                if not t_uid:
                    continue
                c_target = _resolve_profile_uid_on_conn(cur, t_uid)
                if c_target == canonical_uid:
                    continue
                sched = _safe_json_obj(tpr["schedule_data"], {})
                for idx, w in enumerate(sched.get("weeks") or [], start=1):
                    ws = w.get("week_summary") if isinstance(w, dict) else None
                    if not isinstance(ws, dict):
                        continue
                    diag = str(ws.get("coach_weekly_diagnosis") or "").strip()
                    upd_by = str(ws.get("updated_by") or "").strip()
                    if len(diag) < CRITIQUE_MIN_CONTENT_LEN or not upd_by:
                        continue
                    if _resolve_profile_uid_on_conn(cur, upd_by) != canonical_uid:
                        continue
                    ev_date = _to_beijing_date_str(ws.get("updated_at")) or today_str
                    if ev_date < start_date:
                        continue
                    if not _has_active_critique_relationship(cur, canonical_uid, c_target, uid, t_uid):
                        continue
                    w_idx = int(w.get("week_index") or idx)
                    _award_critique_ledger_entry(
                        cur,
                        canonical_reviewer=canonical_uid,
                        canonical_target=c_target,
                        source_key=f"plan:{tpr['id']}:w{w_idx}",
                        event_date=ev_date,
                        title=f"周计划复盘：{tpr['title'] or '训练计划'} 第{w_idx}周",
                        formula_desc="教练/师傅周复盘诊断（≥2字）→ +1分",
                        meta_dict={"plan_id": tpr["id"], "week_index": w_idx},
                        now_iso=now_iso,
                    )

    balances = refresh_user_point_balances(conn, canonical_uid)
    return {
        **balances,
        "run_activities_synced": len(desired_run_keys),
        "race_bonuses_synced": len(desired_race_keys),
    }


def recalculate_user_points(uid: str) -> Dict[str, Any]:
    """Fully reconciles all points rules for `uid` and refreshes profile balances."""
    if not uid:
        return {"user_id": "", "lifetime_points": 0, "available_points": 0}
    with local_store.db_connect() as conn:
        conn.row_factory = local_store.sqlite3.Row
        res = _reconcile_user_on_conn(conn, uid)
        conn.commit()
        return res


def sync_activity_points(uid: str, activity_id: Optional[str] = None) -> Dict[str, Any]:
    """Reconciles run activity and race finish bonus points after an activity write/delete."""
    if not uid:
        return {"user_id": "", "lifetime_points": 0, "available_points": 0}
    with local_store.db_connect() as conn:
        conn.row_factory = local_store.sqlite3.Row
        res = _reconcile_user_on_conn(
            conn,
            uid,
            include_activities=True,
            include_races=True,
            include_welcome=False,
            include_critique_backfill=False,
        )
        conn.commit()
        return res


def sync_watch_bind_welcome_bonus(uid: str) -> Dict[str, Any]:
    """Awards the one-time +100 welcome bonus when a formal user connects a watch."""
    if not uid:
        return {"user_id": "", "lifetime_points": 0, "available_points": 0}
    with local_store.db_connect() as conn:
        conn.row_factory = local_store.sqlite3.Row
        res = _reconcile_user_on_conn(
            conn,
            uid,
            include_activities=False,
            include_races=False,
            include_welcome=True,
            include_critique_backfill=False,
        )
        conn.commit()
        return res


def sync_race_bonus_for_race(
    uid: Optional[str] = None,
    *,
    club_id: Optional[str] = None,
    race_plan_id: Optional[str] = None,
    calendar_race_id: Optional[str] = None,
    race_name: Optional[str] = None,
    race_date: Optional[str] = None,
    race_end_date: Optional[str] = None,
    race_category: Optional[str] = None,
    official_km: Optional[float] = None,
) -> Dict[str, Any]:
    """
    Reconciles race finish bonus entries for a single user (`uid`) or all runners
    registered in the specified `club_id` / `race_plan_id` / `calendar_race_id` / `race_date`.
    """
    with local_store.db_connect() as conn:
        conn.row_factory = local_store.sqlite3.Row
        _ensure_points_schema(conn)
        cur = conn.cursor()

        target_uids: Set[str] = set()
        if uid:
            target_uids.add(_resolve_profile_uid_on_conn(cur, uid))
        else:
            eff_club_ids: Set[str] = set()
            if club_id:
                eff_club_ids.add(str(club_id))
            if calendar_race_id and _table_exists(cur, "clubs"):
                club_cols = _table_columns(cur, "clubs")
                if "calendar_race_id" in club_cols:
                    for r in cur.execute(
                        "SELECT id FROM clubs WHERE calendar_race_id = ?", (calendar_race_id,)
                    ).fetchall():
                        eff_club_ids.add(str(r[0]))
            if eff_club_ids:
                c_ph = ",".join("?" for _ in eff_club_ids)
                if _table_exists(cur, "club_memberships"):
                    for r in cur.execute(
                        f"SELECT user_id FROM club_memberships WHERE club_id IN ({c_ph}) AND status = 'active'",
                        tuple(eff_club_ids),
                    ).fetchall():
                        target_uids.add(_resolve_profile_uid_on_conn(cur, str(r[0])))
                if _table_exists(cur, "club_event_participants") and _table_exists(cur, "club_events"):
                    for r in cur.execute(
                        f"""
                        SELECT p.user_id
                        FROM club_event_participants p
                        JOIN club_events e ON e.id = p.event_id
                        WHERE e.club_id IN ({c_ph}) AND p.status = 'joined'
                        """,
                        tuple(eff_club_ids),
                    ).fetchall():
                        target_uids.add(_resolve_profile_uid_on_conn(cur, str(r[0])))

            if race_plan_id and _table_exists(cur, "race_plans"):
                row = cur.execute("SELECT user_id FROM race_plans WHERE id = ?", (race_plan_id,)).fetchone()
                if row and row[0]:
                    target_uids.add(_resolve_profile_uid_on_conn(cur, str(row[0])))

            if race_date and _table_exists(cur, "race_plans"):
                d10 = str(race_date)[:10]
                for r in cur.execute(
                    "SELECT user_id, name FROM race_plans WHERE substr(race_date, 1, 10) = ?",
                    (d10,),
                ).fetchall():
                    if not race_name or _normalize_race_name_token(race_name) == _normalize_race_name_token(r[1] or ""):
                        target_uids.add(_resolve_profile_uid_on_conn(cur, str(r[0])))

        results: List[Dict[str, Any]] = []
        for t_uid in sorted(u for u in target_uids if u):
            res = _reconcile_user_on_conn(
                conn,
                t_uid,
                include_activities=False,
                include_races=True,
                include_welcome=False,
                include_critique_backfill=False,
            )
            results.append(res)
        conn.commit()
        if uid and results:
            return results[0]
        return {
            "processed_users": len(results),
            "results": results,
        }


def backfill_all_users_points() -> Dict[str, Any]:
    """Backfills and reconciles points for all formal non-guest profiles."""
    with local_store.db_connect() as conn:
        conn.row_factory = local_store.sqlite3.Row
        _ensure_points_schema(conn)
        rows = conn.execute("SELECT id, email FROM profiles ORDER BY created_at ASC").fetchall()
        user_ids = [
            str(r["id"])
            for r in rows
            if r["id"] and not _is_guest_or_demo_user(str(r["id"]), {"email": r["email"]})
        ]

    processed = 0
    total_lifetime = 0
    total_available = 0
    errors: List[Dict[str, str]] = []
    for u_id in user_ids:
        try:
            res = recalculate_user_points(u_id)
            processed += 1
            total_lifetime += int(res.get("lifetime_points") or 0)
            total_available += int(res.get("available_points") or 0)
        except Exception as exc:
            logger.warning(f"[points] Backfill failed for {u_id}: {exc}")
            errors.append({"user_id": u_id, "error": str(exc)})

    return {
        "processed_users": processed,
        "total_lifetime_points": total_lifetime,
        "total_available_points": total_available,
        "errors": errors,
    }


def get_user_points_summary(
    uid: str,
    limit: int = 20,
    offset: int = 0,
    source_type: Optional[str] = None,
) -> Dict[str, Any]:
    """Returns a user's lifetime/available balances, breakdown, and paginated ledger entries."""
    eff_limit = max(1, min(100, int(limit or 20)))
    eff_offset = max(0, int(offset or 0))
    clean_type = str(source_type or "").strip() or None

    with local_store.db_connect() as conn:
        conn.row_factory = local_store.sqlite3.Row
        _ensure_points_schema(conn)
        cur = conn.cursor()
        canonical_uid = _resolve_profile_uid_on_conn(cur, uid)

        prof_row = cur.execute(
            """
            SELECT id, display_name, avatar_url,
                   COALESCE(lifetime_points, 0) AS lifetime_points,
                   COALESCE(available_points, 0) AS available_points
            FROM profiles WHERE id = ? LIMIT 1
            """,
            (canonical_uid,),
        ).fetchone()
        profile = dict(prof_row) if prof_row else {
            "id": canonical_uid,
            "display_name": "跑者",
            "avatar_url": "",
            "lifetime_points": 0,
            "available_points": 0,
        }

        breakdown = {st: {"count": 0, "points": 0} for st in POINTS_SOURCE_TYPES}
        for r in cur.execute(
            """
            SELECT source_type, COUNT(*) AS cnt, COALESCE(SUM(points), 0) AS total_pts
            FROM user_points_ledger
            WHERE user_id = ?
            GROUP BY source_type
            """,
            (canonical_uid,),
        ).fetchall():
            st = str(r["source_type"])
            breakdown[st] = {"count": int(r["cnt"] or 0), "points": int(r["total_pts"] or 0)}

        today = get_beijing_today()
        month_start = date(today.year, today.month, 1).isoformat()
        year_start = date(today.year, 1, 1).isoformat()
        period_row = cur.execute(
            """
            SELECT
                COALESCE(SUM(CASE WHEN event_date >= ? AND points > 0 THEN points ELSE 0 END), 0) AS month_pts,
                COALESCE(SUM(CASE WHEN event_date >= ? AND points > 0 THEN points ELSE 0 END), 0) AS year_pts
            FROM user_points_ledger
            WHERE user_id = ?
            """,
            (month_start, year_start, canonical_uid),
        ).fetchone()

        where_sql = "user_id = ?"
        params: List[Any] = [canonical_uid]
        if clean_type:
            where_sql += " AND source_type = ?"
            params.append(clean_type)

        total_count = int(
            cur.execute(
                f"SELECT COUNT(*) FROM user_points_ledger WHERE {where_sql}",
                tuple(params),
            ).fetchone()[0]
            or 0
        )
        rows = cur.execute(
            f"""
            SELECT id, user_id, source_type, source_key, points, raw_score,
                   distance_km, elevation_gain_m, event_date, title, formula_desc,
                   meta_json, created_at, updated_at
            FROM user_points_ledger
            WHERE {where_sql}
            ORDER BY COALESCE(event_date, '') DESC, COALESCE(created_at, '') DESC, id DESC
            LIMIT ? OFFSET ?
            """,
            tuple(params) + (eff_limit, eff_offset),
        ).fetchall()

        entries = []
        for r in rows:
            item = dict(r)
            for field in ("title", "formula_desc"):
                val = item.get(field)
                if isinstance(val, str) and "AI" in val:
                    item[field] = val.replace("AI制定", "周期制定").replace("AI定制", "周期定制").replace("AI", "周期")
            item["meta"] = _safe_json_obj(item.pop("meta_json", None), {})
            entries.append(item)

        return {
            "user_id": canonical_uid,
            "display_name": profile.get("display_name") or "跑者",
            "avatar_url": profile.get("avatar_url") or "",
            "lifetime_points": int(profile.get("lifetime_points") or 0),
            "available_points": int(profile.get("available_points") or 0),
            "month_points": int(period_row[0] or 0) if period_row else 0,
            "year_points": int(period_row[1] or 0) if period_row else 0,
            "points_start_date": get_points_start_date(),
            "breakdown_by_source": breakdown,
            "total_count": total_count,
            "limit": eff_limit,
            "offset": eff_offset,
            "source_type": clean_type,
            "entries": entries,
        }


def get_points_leaderboard(
    scope: str = "platform",
    club_id: Optional[str] = None,
    time_range: str = "all",
    limit: int = 50,
    viewer_uid: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Returns ranked points leaderboard for `scope='platform' | 'club'` and
    `time_range='month' | 'year' | 'all'`.
    """
    clean_scope = str(scope or "platform").strip().lower()
    clean_range = str(time_range or "all").strip().lower()
    if clean_scope not in ("platform", "club"):
        raise ValueError("scope 仅支持 platform 或 club")
    if clean_range not in ("month", "year", "all"):
        raise ValueError("time_range 仅支持 month、year 或 all")
    eff_limit = max(1, min(200, int(limit or 50)))

    today = get_beijing_today()
    date_floor: Optional[str] = None
    if clean_range == "month":
        date_floor = date(today.year, today.month, 1).isoformat()
    elif clean_range == "year":
        date_floor = date(today.year, 1, 1).isoformat()

    with local_store.db_connect() as conn:
        conn.row_factory = local_store.sqlite3.Row
        _ensure_points_schema(conn)
        cur = conn.cursor()

        club_name: Optional[str] = None
        if clean_scope == "club":
            if not club_id or not str(club_id).strip():
                raise ValueError("跑团榜必须提供 club_id")
            c_row = cur.execute(
                "SELECT id, name, status FROM clubs WHERE id = ? LIMIT 1",
                (club_id,),
            ).fetchone()
            if not c_row or str(c_row["status"] or "active") == "deleted":
                raise ValueError("跑团不存在或已解散")
            club_name = str(c_row["name"] or "跑团")

        join_cond = "l.user_id = p.id AND l.points > 0"
        params: List[Any] = []
        if date_floor:
            join_cond += " AND l.event_date >= ?"
            params.append(date_floor)

        if clean_scope == "club":
            params.append(club_id)
            rows = cur.execute(
                f"""
                SELECT p.id AS user_id,
                       COALESCE(p.email, '') AS email,
                       COALESCE(NULLIF(p.display_name, ''), '跑友') AS display_name,
                       COALESCE(p.avatar_url, '') AS avatar_url,
                       m.role AS role,
                       COALESCE(p.lifetime_points, 0) AS lifetime_points,
                       COALESCE(SUM(l.points), 0) AS range_points
                FROM club_memberships m
                JOIN profiles p ON p.id = m.user_id
                LEFT JOIN user_points_ledger l ON {join_cond}
                WHERE m.club_id = ? AND m.status = 'active'
                GROUP BY p.id, p.email, p.display_name, p.avatar_url, m.role, p.lifetime_points
                ORDER BY range_points DESC, lifetime_points DESC, m.joined_at ASC
                """,
                tuple(params),
            ).fetchall()
        else:
            rows = cur.execute(
                f"""
                SELECT p.id AS user_id,
                       COALESCE(p.email, '') AS email,
                       COALESCE(NULLIF(p.display_name, ''), '跑友') AS display_name,
                       COALESCE(p.avatar_url, '') AS avatar_url,
                       'member' AS role,
                       COALESCE(p.lifetime_points, 0) AS lifetime_points,
                       COALESCE(SUM(l.points), 0) AS range_points
                FROM profiles p
                LEFT JOIN user_points_ledger l ON {join_cond}
                GROUP BY p.id, p.email, p.display_name, p.avatar_url, p.lifetime_points
                HAVING range_points > 0
                ORDER BY range_points DESC, lifetime_points DESC, p.created_at ASC
                """,
                tuple(params),
            ).fetchall()

        canonical_viewer = _resolve_profile_uid_on_conn(cur, viewer_uid) if viewer_uid else None
        full_ranked: List[Dict[str, Any]] = []
        my_entry: Optional[Dict[str, Any]] = None
        rank_num = 0
        for r in rows:
            uid_val = str(r["user_id"])
            if _is_guest_or_demo_user(uid_val, {"email": r["email"]}):
                continue
            rank_num += 1
            item = {
                "rank": rank_num,
                "user_id": uid_val,
                "display_name": r["display_name"],
                "avatar_url": r["avatar_url"],
                "role": r["role"],
                "points": int(r["range_points"] or 0),
                "lifetime_points": int(r["lifetime_points"] or 0),
            }
            if canonical_viewer and uid_val == canonical_viewer:
                my_entry = item
            full_ranked.append(item)

        return {
            "scope": clean_scope,
            "club_id": club_id if clean_scope == "club" else None,
            "club_name": club_name,
            "time_range": clean_range,
            "date_floor": date_floor,
            "total_participants": len(full_ranked),
            "leaderboard": full_ranked[:eff_limit],
            "my_entry": my_entry,
        }


def spend_user_points(
    uid: str,
    *,
    cost: int,
    source_type: str,
    source_key: str,
    title: str,
    formula_desc: str,
    meta_dict: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Atomically verifies `available_points >= cost` under a SQLite IMMEDIATE lock,
    inserts a negative ledger entry (leaving `lifetime_points` untouched),
    and updates `profiles.available_points`.
    """
    clean_cost = int(cost or 0)
    if clean_cost <= 0:
        return {"spent": 0, "user_id": LocalStore.resolve_user_id(uid)}

    now_iso = get_beijing_iso()
    event_date = get_beijing_today().isoformat()
    meta_str = json.dumps(meta_dict or {}, ensure_ascii=False, sort_keys=True)

    with local_store.db_connect() as conn:
        conn.row_factory = local_store.sqlite3.Row
        _ensure_points_schema(conn)
        conn.execute("BEGIN IMMEDIATE")
        try:
            cur = conn.cursor()
            canonical_uid = _resolve_profile_uid_on_conn(cur, uid)
            if not canonical_uid:
                raise ValueError("缺少有效的用户账号，无法扣除积分")

            # Idempotency check if same source_key already recorded
            existing = cur.execute(
                "SELECT id, points FROM user_points_ledger WHERE user_id = ? AND source_type = ? AND source_key = ? LIMIT 1",
                (canonical_uid, source_type, source_key),
            ).fetchone()
            if existing:
                balances = refresh_user_point_balances(conn, canonical_uid)
                conn.commit()
                return {
                    "spent": abs(int(existing["points"] or 0)),
                    "source_type": source_type,
                    "source_key": source_key,
                    "idempotent": True,
                    **balances,
                }

            bal_row = cur.execute(
                "SELECT COALESCE(SUM(points), 0) AS available_pts FROM user_points_ledger WHERE user_id = ?",
                (canonical_uid,),
            ).fetchone()
            available_pts = int(bal_row["available_pts"] or 0) if bal_row else 0
            if available_pts < clean_cost:
                conn.rollback()
                short = clean_cost - available_pts
                raise InsufficientPointsError(
                    required=clean_cost,
                    available=available_pts,
                    message=f"可用万跑积分不足：本次需要 {clean_cost} 积分，当前可用 {available_pts} 积分（还差 {short} 积分）。快去跑步打卡或完成赛事赚取积分吧！",
                )

            entry_id = f"pts_{uuid.uuid4().hex[:16]}"
            cur.execute(
                """
                INSERT INTO user_points_ledger (
                    id, user_id, source_type, source_key, points, raw_score,
                    distance_km, elevation_gain_m, event_date, title, formula_desc,
                    meta_json, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)
                """,
                (
                    entry_id,
                    canonical_uid,
                    source_type,
                    source_key,
                    -clean_cost,
                    float(-clean_cost),
                    event_date,
                    title,
                    formula_desc,
                    meta_str,
                    now_iso,
                    now_iso,
                ),
            )
            balances = refresh_user_point_balances(conn, canonical_uid)
            conn.commit()
            return {
                "spent": clean_cost,
                "source_type": source_type,
                "source_key": source_key,
                "idempotent": False,
                **balances,
            }
        except Exception:
            try:
                conn.rollback()
            except Exception:
                pass
            raise


def revert_spent_points(
    uid: str,
    *,
    source_type: str,
    source_key: str,
) -> Dict[str, Any]:
    """
    Atomically deletes a pre-deducted spend ledger entry when downstream execution fails,
    restoring `available_points` cleanly without polluting `lifetime_points`.
    """
    if not uid or not source_key:
        return {"reverted": False, "user_id": uid}
    with local_store.db_connect() as conn:
        conn.row_factory = local_store.sqlite3.Row
        _ensure_points_schema(conn)
        conn.execute("BEGIN IMMEDIATE")
        try:
            cur = conn.cursor()
            canonical_uid = _resolve_profile_uid_on_conn(cur, uid)
            cur.execute(
                "DELETE FROM user_points_ledger WHERE user_id = ? AND source_type = ? AND source_key = ?",
                (canonical_uid, source_type, source_key),
            )
            deleted = cur.rowcount > 0
            balances = refresh_user_point_balances(conn, canonical_uid)
            conn.commit()
            return {"reverted": deleted, **balances}
        except Exception:
            try:
                conn.rollback()
            except Exception:
                pass
            raise


def get_points_rules_spec() -> Dict[str, Any]:
    """Returns the structured public specification of Wanpao Points earn and spend rules."""
    return {
        "currency_name": "万跑积分",
        "points_start_date": get_points_start_date(),
        "rounding_rule": "ROUND_HALF_UP",
        "rounding_desc": "小数部分采用四舍五入取整（0.5 进 1）；越野跑先相加总分后再取整。消费积分仅扣减可用积分，不影响累计积分与排行榜。",
        "thresholds": {
            "watch_bind_welcome_points": WATCH_BIND_WELCOME_POINTS,
            "road_10k_min_watch_km": float(ROAD_10K_MIN_WATCH_KM),
            "road_half_min_watch_km": float(ROAD_HALF_MIN_WATCH_KM),
            "road_full_min_watch_km": float(ROAD_FULL_MIN_WATCH_KM),
            "trail_min_watch_ratio": float(TRAIL_MIN_WATCH_RATIO),
            "coach_critique_points": COACH_CRITIQUE_POINTS,
            "critique_min_chars": CRITIQUE_MIN_CONTENT_LEN,
            "club_create_points_cost": CLUB_CREATE_POINTS_COST,
        },
        "pricing": {
            "club_create_cost": CLUB_CREATE_POINTS_COST,
            "ai_plan_personal": {
                "4": 100,
                "6": 150,
                "8": 200,
                "12": 250,
            },
            "ai_plan_club_multi": {
                "4": 200,
                "6": 300,
                "8": 400,
                "12": 500,
            },
            "free_actions": [
                "套用预置/自定义配速分组模版",
                "拍照/文本导入周课表并派发",
                "手动编辑单日课表与查看已有计划",
            ],
        },
        "spend_rules": [
            {
                "id": "club_create_spend",
                "source_type": "club_create_spend",
                "title": "自建专属新跑团",
                "points_label": f"-{CLUB_CREATE_POINTS_COST} 分 / 次",
                "formula": f"满足前置资格（邀满 3 位绑表新用户或管理员特批豁免）+ 消耗 {CLUB_CREATE_POINTS_COST} 可用积分",
                "description": f"每位跑友达成前置开团门槛后，每新开设 1 个跑团固定消耗 {CLUB_CREATE_POINTS_COST} 可用积分（不可减免）。",
            },
            {
                "id": "ai_plan_spend",
                "source_type": "ai_plan_spend",
                "title": "个人周期训练计划定制",
                "points_label": "100 ~ 250 分 / 次",
                "formula": "4周 100分 | 6周 150分 | 8周 200分 | 12周 250分",
                "description": "跑友按赛事与目标定制或重排个人周期训练计划（或团长为单名队员定制），每次消耗对应周期积分；套用模版与导入课表免费。",
            },
            {
                "id": "club_plan_spend",
                "source_type": "club_plan_spend",
                "title": "跑团团长批量周期排课",
                "points_label": "2× 翻倍（整批 1 次）",
                "formula": "4周 200分 | 6周 300分 | 8周 400分 | 12周 500分（≥2人）",
                "description": "团长/教练为跑团（≥2 位团员）批量定制周期训练计划，积分按个人标准的 2 倍扣费，不论派发给多少位团员整批仅扣 1 次；仅选 1 人按 1 倍计费。",
            },
        ],
        "rules": [
            {
                "id": "watch_bind_welcome",
                "source_type": "watch_bind_welcome",
                "title": "首次绑定运动手表欢迎礼",
                "points_label": "+100 分（终身一次）",
                "formula": "100",
                "description": "正式注册用户首次绑定任一品牌运动手表（佳明/高驰/Apple Watch/华为/颂拓）获 100 积分；解绑或换绑不重复发放、不扣回。",
            },
            {
                "id": "road_run_activity",
                "source_type": "run_activity",
                "title": "日常路跑打卡",
                "points_label": "1km ≈ 1 分",
                "formula": "ROUND_HALF_UP(公里数)",
                "description": "起算日期起手表同步的有效路跑记录（非手动、非忽略），按公里数四舍五入取整积分。",
            },
            {
                "id": "trail_run_activity",
                "source_type": "run_activity",
                "title": "越野跑打卡（含爬升加成）",
                "points_label": "距离 + 爬升/100",
                "formula": "ROUND_HALF_UP(公里数 + max(0, 累计爬升m) / 100)",
                "description": "起算日期起手表同步的有效越野跑，先计算 公里数 + 爬升米数/100 的总和再四舍五入取整（例：14.8km + 1230m → 27.1 → 27 分）。",
            },
            {
                "id": "road_race_finish_bonus",
                "source_type": "race_finish_bonus",
                "title": "路跑赛事完赛双倍激励",
                "points_label": "10K +10 / 半马 +21 / 全马 +42",
                "formula": "10K(≥9.0km): +10 | 半马(≥19.5km): +21 | 全马(≥40.0km): +42",
                "description": "已报名赛事计划或赛事跑团，且比赛日及次日内有达标手表跑步记录，在日常跑量积分外额外赠送完赛激励；仅限 10K/半马/全马，同赛事不重复叠加。",
            },
            {
                "id": "trail_race_finish_bonus",
                "source_type": "race_finish_bonus",
                "title": "越野赛事完赛双倍激励",
                "points_label": "官方距离取整",
                "formula": "实测 ≥ 官方距离 × 85% → ROUND_HALF_UP(官方距离km)",
                "description": "已报名越野赛事计划或赛事跑团，且比赛窗口内有达标手表跑步记录（≥ 官方里程 85%），额外赠送官方里程四舍五入积分。",
            },
            {
                "id": "coach_critique",
                "source_type": "coach_critique",
                "title": "教练 / 团长 / 师傅训练点评",
                "points_label": "+1 分 / 次",
                "formula": "1 分（非自评且 ≥2 字）",
                "description": "1对1师傅、指定教练或跑团团长/教练对成员跑步动态发表有效评论，或对训练计划周小结写复盘诊断，每条动态或每周计划最多获 1 分。",
            },
        ],
    }
