"""
Club Monthly Mileage Target & Compensation Rules Store

Rules:
- Each club can enable monthly mileage rules configured strictly by the Club Owner ("团长").
- Two target modes:
  1. `member_self`: Each active member sets their own target for a calendar month `YYYY-MM`
     (falling back to club `default_target_km` or personal monthly goal if not explicitly set).
  2. `club_fixed`: Club Owner configures one uniform fixed monthly target `fixed_target_km`.
- Compensation formula (with `x >= 0`, `y >= 0`, allowing 0, and standard half-up rounding "四舍五入"):
  - `actual_km = round_half_up(raw_actual_km)`
  - `target_km = round_half_up(raw_target_km)`
  - If `actual_km < target_km`: `shortfall_km = target_km - actual_km`,
    `shortfall_yuan = round_half_up(shortfall_km * x)`
  - If `actual_km > target_km`: `excess_km = actual_km - target_km`,
    `excess_yuan = round_half_up(excess_km * y)`
- Strictly Club Owner ONLY (`LocalStore.is_club_owner`) may configure, execute, mark settled, or export rules.
"""

import calendar
import copy
import csv
import io
import json
import re
import sqlite3
import uuid
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Dict, List, Optional

import utils.local_store as local_store
from utils.local_store import LocalStore, RUNNING_SQL_FILTER, get_beijing_iso, get_beijing_today

DEFAULT_MILEAGE_RULE_CONFIG: Dict[str, Any] = {
    "enabled": False,
    "target_mode": "member_self",  # "member_self" | "club_fixed"
    "fixed_target_km": 100,
    "default_target_km": 0,
    "shortfall_rate_x": 2.0,
    "excess_rate_y": 0.0,
    "shortfall_cap_yuan": 0,
    "excess_cap_yuan": 0,
    "member_scope": "all",  # "all" | "primary_only"
    "trail_mode": "include",  # "include" | "exclude_all"
    "compensation_note": "未完成月跑量目标按每公里 x 元折算补偿，超过设定目标按每公里 y 元折算补偿；里程与金额均四舍五入取整。",
}


def _round_half_up_int(val: Any) -> int:
    try:
        dec = Decimal(str(val if val is not None else 0))
    except (InvalidOperation, ValueError, TypeError):
        dec = Decimal("0")
    return int(dec.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _normalize_ym(ym: Optional[str] = None) -> str:
    if ym is None or not str(ym).strip():
        return get_beijing_today().strftime("%Y-%m")
    s = str(ym).strip()
    if not re.match(r"^\d{4}-(0[1-9]|1[0-2])$", s):
        raise ValueError("结算月份格式需为 YYYY-MM（例如 2026-11）")
    return s


def _ym_bounds_iso(ym: str) -> tuple[str, str, int]:
    year, month = int(ym[:4]), int(ym[5:7])
    start_d = date(year, month, 1)
    if month == 12:
        next_d = date(year + 1, 1, 1)
    else:
        next_d = date(year, month + 1, 1)
    return f"{start_d.isoformat()}T00:00:00", f"{next_d.isoformat()}T00:00:00", month


def _parse_json_dict(raw: Any) -> Dict[str, Any]:
    if isinstance(raw, dict):
        return copy.deepcopy(raw)
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            pass
    return {}


def _normalize_rule_config(raw: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    cfg = copy.deepcopy(DEFAULT_MILEAGE_RULE_CONFIG)
    if not isinstance(raw, dict):
        return cfg
    cfg["enabled"] = bool(raw.get("enabled", False))
    mode = str(raw.get("target_mode") or cfg["target_mode"]).strip().lower()
    cfg["target_mode"] = mode if mode in ("member_self", "club_fixed") else "member_self"

    for int_k in ("fixed_target_km", "default_target_km"):
        if raw.get(int_k) is not None:
            try:
                v = float(raw.get(int_k))
                if v < 0:
                    raise ValueError("跑量目标不能为负数")
                cfg[int_k] = _round_half_up_int(v)
            except (TypeError, ValueError) as exc:
                if "不能为负数" in str(exc):
                    raise
                cfg[int_k] = DEFAULT_MILEAGE_RULE_CONFIG[int_k]

    for rate_k in ("shortfall_rate_x", "excess_rate_y"):
        if raw.get(rate_k) is not None:
            try:
                rv = round(float(raw.get(rate_k)), 2)
            except (TypeError, ValueError):
                rv = DEFAULT_MILEAGE_RULE_CONFIG[rate_k]
            if rv < 0:
                raise ValueError("每公里补偿金额不能为负数（可设为 0）")
            cfg[rate_k] = rv

    for cap_k in ("shortfall_cap_yuan", "excess_cap_yuan"):
        if raw.get(cap_k) is not None:
            try:
                cv_dec = Decimal(str(raw.get(cap_k)))
            except (InvalidOperation, TypeError, ValueError):
                cv_dec = Decimal(str(DEFAULT_MILEAGE_RULE_CONFIG[cap_k]))
            if cv_dec < 0:
                raise ValueError("封顶金额不能为负数（0 表示不封顶）")
            cfg[cap_k] = _round_half_up_int(cv_dec)

    scope = str(raw.get("member_scope") or cfg["member_scope"]).strip().lower()
    cfg["member_scope"] = scope if scope in ("all", "primary_only") else "all"

    tmode = str(raw.get("trail_mode") or cfg["trail_mode"]).strip().lower()
    cfg["trail_mode"] = tmode if tmode in ("include", "exclude_all") else "include"

    if raw.get("compensation_note") is not None:
        cfg["compensation_note"] = str(raw.get("compensation_note") or "").strip() or cfg["compensation_note"]
    return cfg


def init_mileage_rule_schema(cursor) -> None:
    """Idempotently creates tables and indexes for club monthly mileage target & compensation rules."""
    cursor.execute(
        """
        CREATE TABLE IF NOT EXISTS club_member_monthly_targets (
            id TEXT PRIMARY KEY,
            club_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            ym TEXT NOT NULL,
            target_km INTEGER NOT NULL DEFAULT 0,
            note TEXT,
            updated_at TEXT,
            UNIQUE(club_id, user_id, ym)
        )
        """
    )
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_club_mmt_club_ym ON club_member_monthly_targets(club_id, ym)"
    )

    cursor.execute(
        """
        CREATE TABLE IF NOT EXISTS club_mileage_settlement_runs (
            id TEXT PRIMARY KEY,
            club_id TEXT NOT NULL,
            ym TEXT NOT NULL,
            target_mode TEXT NOT NULL,
            fixed_target_km INTEGER DEFAULT 0,
            shortfall_rate_x REAL DEFAULT 0,
            excess_rate_y REAL DEFAULT 0,
            shortfall_cap_yuan INTEGER DEFAULT 0,
            excess_cap_yuan INTEGER DEFAULT 0,
            member_scope TEXT DEFAULT 'all',
            trail_mode TEXT DEFAULT 'include',
            compensation_note TEXT,
            executed_by TEXT NOT NULL,
            executed_at TEXT NOT NULL,
            total_members INTEGER DEFAULT 0,
            completed_count INTEGER DEFAULT 0,
            shortfall_count INTEGER DEFAULT 0,
            excess_count INTEGER DEFAULT 0,
            no_target_count INTEGER DEFAULT 0,
            total_shortfall_km INTEGER DEFAULT 0,
            total_shortfall_yuan INTEGER DEFAULT 0,
            total_excess_km INTEGER DEFAULT 0,
            total_excess_yuan INTEGER DEFAULT 0,
            UNIQUE(club_id, ym)
        )
        """
    )
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_club_msr_club ON club_mileage_settlement_runs(club_id, ym DESC)"
    )
    cursor.execute("PRAGMA table_info(club_mileage_settlement_runs)")
    msr_cols = {row[1] for row in cursor.fetchall()}
    for col_name in ("shortfall_cap_yuan", "excess_cap_yuan"):
        if col_name not in msr_cols:
            cursor.execute(f"ALTER TABLE club_mileage_settlement_runs ADD COLUMN {col_name} INTEGER DEFAULT 0")

    cursor.execute(
        """
        CREATE TABLE IF NOT EXISTS club_mileage_settlement_items (
            id TEXT PRIMARY KEY,
            run_id TEXT NOT NULL,
            club_id TEXT NOT NULL,
            ym TEXT NOT NULL,
            user_id TEXT NOT NULL,
            display_name TEXT,
            target_source TEXT,
            raw_actual_km REAL DEFAULT 0,
            actual_km INTEGER DEFAULT 0,
            target_km INTEGER DEFAULT 0,
            result_type TEXT DEFAULT 'no_target',
            shortfall_km INTEGER DEFAULT 0,
            shortfall_yuan INTEGER DEFAULT 0,
            excess_km INTEGER DEFAULT 0,
            excess_yuan INTEGER DEFAULT 0,
            settlement_status TEXT DEFAULT 'none',
            settled_by TEXT,
            settled_at TEXT,
            settlement_note TEXT,
            UNIQUE(club_id, ym, user_id)
        )
        """
    )
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_club_msi_run ON club_mileage_settlement_items(run_id)"
    )


def _ensure_schema(conn) -> None:
    init_mileage_rule_schema(conn.cursor())


def _assert_club_owner_only(club_id: str, operator_uid: Optional[str]) -> str:
    if not operator_uid or not LocalStore.is_club_owner(club_id, operator_uid):
        raise PermissionError("只有跑团团长有权设定或执行跑团跑量奖惩规则")
    return LocalStore.resolve_user_id(operator_uid)


def _assert_active_club_member(cur, club_id: str, user_id: str) -> str:
    canon_uid = LocalStore.resolve_user_id(user_id)
    if LocalStore.is_club_owner(club_id, user_id):
        return canon_uid
    row = cur.execute(
        "SELECT 1 FROM club_memberships WHERE club_id = ? AND user_id IN (?, ?) AND status = 'active' LIMIT 1",
        (club_id, user_id, canon_uid),
    ).fetchone()
    if not row:
        raise PermissionError("只有本跑团活跃成员或团长有权查看/设定月度跑量目标")
    return canon_uid


def get_club_mileage_rule_config(club_id: str) -> Dict[str, Any]:
    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        row = conn.execute("SELECT id, name, settings FROM clubs WHERE id = ? LIMIT 1", (club_id,)).fetchone()
        if not row:
            raise ValueError("跑团不存在")
        settings_dict = _parse_json_dict(row["settings"])
        return {
            "club_id": row["id"],
            "club_name": row["name"] or "跑团",
            "rule": _normalize_rule_config(settings_dict.get("mileage_compensation_rule")),
        }


def update_club_mileage_rule_config(
    club_id: str,
    operator_uid: str,
    patch: Dict[str, Any],
) -> Dict[str, Any]:
    """Updates monthly mileage & compensation rule configuration (strictly Club Owner only)."""
    _assert_club_owner_only(club_id, operator_uid)

    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        cur = conn.cursor()
        row = cur.execute("SELECT id, name, settings FROM clubs WHERE id = ? LIMIT 1", (club_id,)).fetchone()
        if not row:
            raise ValueError("跑团不存在")
        settings_dict = _parse_json_dict(row["settings"])
        existing_rule = _parse_json_dict(settings_dict.get("mileage_compensation_rule"))
        merged = {**existing_rule, **{k: v for k, v in (patch or {}).items() if v is not None}}
        normalized = _normalize_rule_config(merged)
        settings_dict["mileage_compensation_rule"] = normalized
        cur.execute(
            "UPDATE clubs SET settings = ? WHERE id = ?",
            (json.dumps(settings_dict, ensure_ascii=False), club_id),
        )
        conn.commit()
    return {
        "club_id": row["id"],
        "club_name": row["name"] or "跑团",
        "rule": normalized,
    }


def set_member_monthly_target(
    club_id: str,
    user_id: str,
    *,
    ym: Optional[str] = None,
    target_km: float,
    note: str = "",
) -> Dict[str, Any]:
    """Allows a club member to set or update their own monthly mileage target before owner settlement."""
    norm_ym = _normalize_ym(ym)
    if target_km is None or float(target_km) < 0:
        raise ValueError("月跑量目标不能为负数")
    rounded_target = _round_half_up_int(target_km)

    cfg = get_club_mileage_rule_config(club_id)
    rule = cfg["rule"]
    if not rule["enabled"]:
        raise ValueError("当前跑团尚未开启跑量目标与补偿规则")
    if rule["target_mode"] == "club_fixed":
        raise ValueError(f"当前跑团采用统一固定目标（{rule['fixed_target_km']} km），无需队员单独设定")

    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        cur = conn.cursor()
        canon_uid = _assert_active_club_member(cur, club_id, user_id)

        executed = cur.execute(
            "SELECT id FROM club_mileage_settlement_runs WHERE club_id = ? AND ym = ? LIMIT 1",
            (club_id, norm_ym),
        ).fetchone()
        if executed:
            raise ValueError(f"{norm_ym} 已由团长执行规则结算，目标已锁定不可修改")

        now_iso = get_beijing_iso()
        rec_id = f"mmt_{uuid.uuid4().hex[:16]}"
        cur.execute(
            """
            INSERT INTO club_member_monthly_targets (id, club_id, user_id, ym, target_km, note, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(club_id, user_id, ym) DO UPDATE SET
                target_km = excluded.target_km,
                note = excluded.note,
                updated_at = excluded.updated_at
            """,
            (rec_id, club_id, canon_uid, norm_ym, rounded_target, str(note or "").strip(), now_iso),
        )
        conn.commit()

    return {
        "club_id": club_id,
        "user_id": canon_uid,
        "ym": norm_ym,
        "target_km": rounded_target,
        "note": str(note or "").strip(),
        "updated_at": now_iso,
    }


def _compute_month_ledger(conn, club_id: str, ym: str, rule: Dict[str, Any]) -> Dict[str, Any]:
    cur = conn.cursor()
    start_iso, end_iso, month_num = _ym_bounds_iso(ym)

    all_members = LocalStore.get_club_members(club_id)
    if rule.get("member_scope") == "primary_only":
        members = [m for m in all_members if m.get("is_primary_member")]
    else:
        members = all_members

    member_uid_map: Dict[str, Dict[str, Any]] = {}
    alias_to_canon: Dict[str, str] = {}
    query_uids: List[str] = []
    for m in members:
        raw_u = str(m["user_id"])
        canon_u = LocalStore.resolve_user_id(raw_u)
        member_uid_map[canon_u] = m
        for candidate in (raw_u, canon_u):
            alias_to_canon[candidate] = canon_u
            if candidate not in query_uids:
                query_uids.append(candidate)

    raw_meters_by_uid: Dict[str, float] = {uid: 0.0 for uid in member_uid_map}
    self_targets: Dict[str, Dict[str, Any]] = {}
    personal_goal_km: Dict[str, float] = {}

    if query_uids:
        ph = ",".join("?" for _ in query_uids)
        act_rows = cur.execute(
            f"""
            SELECT *
            FROM activities
            WHERE user_id IN ({ph})
              AND start_time >= ? AND start_time < ?
              AND {RUNNING_SQL_FILTER}
            """,
            tuple(query_uids) + (start_iso, end_iso),
        ).fetchall()
        for ar in act_rows:
            ad = dict(ar)
            if rule.get("trail_mode") == "exclude_all" and LocalStore.is_excluded_by_trail_or_slow(ad):
                continue
            cu = alias_to_canon.get(str(ad["user_id"]))
            if cu:
                raw_meters_by_uid[cu] = raw_meters_by_uid.get(cu, 0.0) + float(ad.get("distance_meters") or 0.0)

        t_rows = cur.execute(
            f"SELECT user_id, target_km, note, updated_at FROM club_member_monthly_targets WHERE club_id = ? AND ym = ? AND user_id IN ({ph})",
            (club_id, ym) + tuple(query_uids),
        ).fetchall()
        for tr in t_rows:
            cu = alias_to_canon.get(str(tr["user_id"])) or LocalStore.resolve_user_id(tr["user_id"])
            self_targets[cu] = dict(tr)

        g_rows = cur.execute(
            f"SELECT user_id, monthly_targets, target_distance FROM goals WHERE user_id IN ({ph})",
            tuple(query_uids),
        ).fetchall()
        for gr in g_rows:
            cu = alias_to_canon.get(str(gr["user_id"])) or LocalStore.resolve_user_id(gr["user_id"])
            mt_list = None
            if gr["monthly_targets"]:
                try:
                    parsed = json.loads(gr["monthly_targets"])
                    if isinstance(parsed, list):
                        mt_list = parsed
                except Exception:
                    mt_list = None
            if mt_list and len(mt_list) >= month_num:
                val = float(mt_list[month_num - 1] or 0.0)
            else:
                val = float(gr["target_distance"] or 0.0)
            if val > 0:
                personal_goal_km[cu] = val

    rate_x = Decimal(str(rule.get("shortfall_rate_x") or 0.0))
    rate_y = Decimal(str(rule.get("excess_rate_y") or 0.0))
    shortfall_cap = _round_half_up_int(rule.get("shortfall_cap_yuan") or 0)
    excess_cap = _round_half_up_int(rule.get("excess_cap_yuan") or 0)
    target_mode = rule.get("target_mode") or "member_self"
    fixed_km = _round_half_up_int(rule.get("fixed_target_km") or 0)
    default_km = _round_half_up_int(rule.get("default_target_km") or 0)

    items: List[Dict[str, Any]] = []
    summary = {
        "total_members": len(member_uid_map),
        "completed_count": 0,
        "shortfall_count": 0,
        "excess_count": 0,
        "no_target_count": 0,
        "total_shortfall_km": 0,
        "total_shortfall_yuan": 0,
        "total_excess_km": 0,
        "total_excess_yuan": 0,
    }

    for cu, m in member_uid_map.items():
        raw_actual_km = round(raw_meters_by_uid.get(cu, 0.0) / 1000.0, 2)
        actual_km = _round_half_up_int(raw_actual_km)

        if target_mode == "club_fixed":
            target_km = fixed_km
            target_source = "club_fixed"
            target_note = ""
        else:
            st_row = self_targets.get(cu)
            if st_row is not None:
                target_km = _round_half_up_int(st_row.get("target_km") or 0)
                target_source = "member_self"
                target_note = st_row.get("note") or ""
            elif default_km > 0:
                target_km = default_km
                target_source = "club_default"
                target_note = ""
            elif personal_goal_km.get(cu, 0.0) > 0:
                target_km = _round_half_up_int(personal_goal_km[cu])
                target_source = "personal_goal"
                target_note = ""
            else:
                target_km = 0
                target_source = "unset"
                target_note = ""

        shortfall_km = 0
        shortfall_yuan = 0
        shortfall_capped = False
        excess_km = 0
        excess_yuan = 0
        excess_capped = False
        if target_km <= 0:
            result_type = "no_target"
            summary["no_target_count"] += 1
        elif actual_km < target_km:
            result_type = "shortfall"
            shortfall_km = target_km - actual_km
            raw_shortfall_yuan = _round_half_up_int(Decimal(shortfall_km) * rate_x)
            if shortfall_cap > 0 and raw_shortfall_yuan > shortfall_cap:
                shortfall_yuan = shortfall_cap
                shortfall_capped = True
            else:
                shortfall_yuan = raw_shortfall_yuan
            summary["shortfall_count"] += 1
            summary["total_shortfall_km"] += shortfall_km
            summary["total_shortfall_yuan"] += shortfall_yuan
        elif actual_km > target_km:
            result_type = "excess"
            excess_km = actual_km - target_km
            raw_excess_yuan = _round_half_up_int(Decimal(excess_km) * rate_y)
            if excess_cap > 0 and raw_excess_yuan > excess_cap:
                excess_yuan = excess_cap
                excess_capped = True
            else:
                excess_yuan = raw_excess_yuan
            summary["completed_count"] += 1
            summary["excess_count"] += 1
            summary["total_excess_km"] += excess_km
            summary["total_excess_yuan"] += excess_yuan
        else:
            result_type = "exact"
            summary["completed_count"] += 1

        items.append({
            "user_id": cu,
            "display_name": m.get("display_name") or "跑友",
            "avatar_url": m.get("avatar_url") or "",
            "role": m.get("role") or "member",
            "is_primary_member": bool(m.get("is_primary_member")),
            "target_source": target_source,
            "target_note": target_note,
            "raw_actual_km": raw_actual_km,
            "actual_km": actual_km,
            "target_km": target_km,
            "result_type": result_type,
            "shortfall_km": shortfall_km,
            "shortfall_yuan": shortfall_yuan,
            "shortfall_capped": shortfall_capped,
            "excess_km": excess_km,
            "excess_yuan": excess_yuan,
            "excess_capped": excess_capped,
            "settlement_status": "pending" if (shortfall_yuan > 0 or excess_yuan > 0) else "none",
            "settled_by": "",
            "settled_at": "",
            "settlement_note": "",
        })

    items.sort(key=lambda r: (-r["shortfall_yuan"], -r["excess_yuan"], -r["actual_km"], r["display_name"]))
    return {"summary": summary, "items": items}


def _fetch_executed_run(cur, club_id: str, ym: str) -> Optional[Dict[str, Any]]:
    run_row = cur.execute(
        "SELECT * FROM club_mileage_settlement_runs WHERE club_id = ? AND ym = ? LIMIT 1",
        (club_id, ym),
    ).fetchone()
    if not run_row:
        return None
    run_dict = dict(run_row)
    item_rows = cur.execute(
        """
        SELECT * FROM club_mileage_settlement_items
        WHERE club_id = ? AND ym = ?
        ORDER BY shortfall_yuan DESC, excess_yuan DESC, actual_km DESC, display_name ASC
        """,
        (club_id, ym),
    ).fetchall()
    run_dict["items"] = [dict(r) for r in item_rows]
    return run_dict


def get_club_mileage_rule_overview(
    club_id: str,
    viewer_uid: str,
    ym: Optional[str] = None,
) -> Dict[str, Any]:
    """Returns club mileage rule config, member's monthly target, live ledger preview, and persisted settlement run."""
    norm_ym = _normalize_ym(ym)
    cfg = get_club_mileage_rule_config(club_id)
    rule = cfg["rule"]
    canon_viewer = LocalStore.resolve_user_id(viewer_uid)
    viewer_is_owner = LocalStore.is_club_owner(club_id, viewer_uid)

    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        cur = conn.cursor()
        _assert_active_club_member(cur, club_id, viewer_uid)

        live_preview = _compute_month_ledger(conn, club_id, norm_ym, rule)
        executed_run = _fetch_executed_run(cur, club_id, norm_ym)
        history_rows = cur.execute(
            """
            SELECT ym, target_mode, shortfall_rate_x, excess_rate_y,
                   shortfall_cap_yuan, excess_cap_yuan, executed_at,
                   total_members, completed_count, shortfall_count, excess_count,
                   total_shortfall_yuan, total_excess_yuan
            FROM club_mileage_settlement_runs
            WHERE club_id = ?
            ORDER BY ym DESC
            LIMIT 12
            """,
            (club_id,),
        ).fetchall()

        mt_row = cur.execute(
            "SELECT target_km, note, updated_at FROM club_member_monthly_targets WHERE club_id = ? AND user_id IN (?, ?) AND ym = ? LIMIT 1",
            (club_id, viewer_uid, canon_viewer, norm_ym),
        ).fetchone()

    my_live = next((it for it in live_preview["items"] if it["user_id"] == canon_viewer), None)
    my_settled = next((it for it in (executed_run or {}).get("items", []) if it["user_id"] == canon_viewer), None)

    return {
        "club_id": cfg["club_id"],
        "club_name": cfg["club_name"],
        "ym": norm_ym,
        "rule": rule,
        "viewer_is_owner": viewer_is_owner,
        "my_target": {
            "ym": norm_ym,
            "explicit_target_km": int(mt_row["target_km"]) if mt_row else None,
            "effective_target_km": (my_settled or my_live or {}).get("target_km", 0),
            "target_source": (my_settled or my_live or {}).get("target_source", "unset"),
            "note": (mt_row["note"] if mt_row else "") or "",
            "updated_at": (mt_row["updated_at"] if mt_row else "") or "",
            "locked": bool(executed_run),
        },
        "my_settlement": my_settled or my_live,
        "live_preview": live_preview,
        "executed_run": executed_run,
        "history_runs": [dict(r) for r in history_rows],
    }


def execute_club_mileage_rule(
    club_id: str,
    operator_uid: str,
    *,
    ym: Optional[str] = None,
    notify_members: bool = True,
) -> Dict[str, Any]:
    """Computes and persists monthly mileage settlement (strictly Club Owner only)."""
    canon_op = _assert_club_owner_only(club_id, operator_uid)
    norm_ym = _normalize_ym(ym)
    cfg = get_club_mileage_rule_config(club_id)
    rule = cfg["rule"]
    if not rule["enabled"]:
        raise ValueError("请先开启跑团月度跑量目标与补偿规则并保存设置")

    club_name = cfg["club_name"]
    now_iso = get_beijing_iso()
    notify_payloads: List[tuple[str, str, str]] = []

    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        cur = conn.cursor()

        ledger = _compute_month_ledger(conn, club_id, norm_ym, rule)
        summary = ledger["summary"]
        items = ledger["items"]

        existing_run = cur.execute(
            "SELECT id FROM club_mileage_settlement_runs WHERE club_id = ? AND ym = ? LIMIT 1",
            (club_id, norm_ym),
        ).fetchone()
        run_id = existing_run["id"] if existing_run else f"cmr_{uuid.uuid4().hex[:16]}"

        existing_items_rows = cur.execute(
            "SELECT user_id, settlement_status, settled_by, settled_at, settlement_note FROM club_mileage_settlement_items WHERE club_id = ? AND ym = ?",
            (club_id, norm_ym),
        ).fetchall()
        prev_status_map = {r["user_id"]: dict(r) for r in existing_items_rows}

        cur.execute(
            """
            INSERT INTO club_mileage_settlement_runs (
                id, club_id, ym, target_mode, fixed_target_km, shortfall_rate_x, excess_rate_y,
                shortfall_cap_yuan, excess_cap_yuan,
                member_scope, trail_mode, compensation_note, executed_by, executed_at,
                total_members, completed_count, shortfall_count, excess_count, no_target_count,
                total_shortfall_km, total_shortfall_yuan, total_excess_km, total_excess_yuan
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(club_id, ym) DO UPDATE SET
                target_mode = excluded.target_mode,
                fixed_target_km = excluded.fixed_target_km,
                shortfall_rate_x = excluded.shortfall_rate_x,
                excess_rate_y = excluded.excess_rate_y,
                shortfall_cap_yuan = excluded.shortfall_cap_yuan,
                excess_cap_yuan = excluded.excess_cap_yuan,
                member_scope = excluded.member_scope,
                trail_mode = excluded.trail_mode,
                compensation_note = excluded.compensation_note,
                executed_by = excluded.executed_by,
                executed_at = excluded.executed_at,
                total_members = excluded.total_members,
                completed_count = excluded.completed_count,
                shortfall_count = excluded.shortfall_count,
                excess_count = excluded.excess_count,
                no_target_count = excluded.no_target_count,
                total_shortfall_km = excluded.total_shortfall_km,
                total_shortfall_yuan = excluded.total_shortfall_yuan,
                total_excess_km = excluded.total_excess_km,
                total_excess_yuan = excluded.total_excess_yuan
            """,
            (
                run_id,
                club_id,
                norm_ym,
                rule["target_mode"],
                rule["fixed_target_km"],
                rule["shortfall_rate_x"],
                rule["excess_rate_y"],
                rule["shortfall_cap_yuan"],
                rule["excess_cap_yuan"],
                rule["member_scope"],
                rule["trail_mode"],
                rule["compensation_note"],
                canon_op,
                now_iso,
                summary["total_members"],
                summary["completed_count"],
                summary["shortfall_count"],
                summary["excess_count"],
                summary["no_target_count"],
                summary["total_shortfall_km"],
                summary["total_shortfall_yuan"],
                summary["total_excess_km"],
                summary["total_excess_yuan"],
            ),
        )

        cur.execute("DELETE FROM club_mileage_settlement_items WHERE club_id = ? AND ym = ?", (club_id, norm_ym))

        for it in items:
            uid = it["user_id"]
            prev = prev_status_map.get(uid)
            needs_settlement = (it["shortfall_yuan"] > 0) or (it["excess_yuan"] > 0)
            if prev and prev.get("settlement_status") in ("settled", "waived") and needs_settlement:
                s_status = prev["settlement_status"]
                s_by = prev.get("settled_by") or ""
                s_at = prev.get("settled_at") or ""
                s_note = prev.get("settlement_note") or ""
            else:
                s_status = "pending" if needs_settlement else "none"
                s_by = ""
                s_at = ""
                s_note = ""

            item_id = f"cmi_{uuid.uuid4().hex[:16]}"
            cur.execute(
                """
                INSERT INTO club_mileage_settlement_items (
                    id, run_id, club_id, ym, user_id, display_name, target_source,
                    raw_actual_km, actual_km, target_km, result_type,
                    shortfall_km, shortfall_yuan, excess_km, excess_yuan,
                    settlement_status, settled_by, settled_at, settlement_note
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    item_id,
                    run_id,
                    club_id,
                    norm_ym,
                    uid,
                    it["display_name"],
                    it["target_source"],
                    it["raw_actual_km"],
                    it["actual_km"],
                    it["target_km"],
                    it["result_type"],
                    it["shortfall_km"],
                    it["shortfall_yuan"],
                    it["excess_km"],
                    it["excess_yuan"],
                    s_status,
                    s_by,
                    s_at,
                    s_note,
                ),
            )

            if notify_members and it["target_km"] > 0:
                if it["result_type"] == "shortfall":
                    n_title = f"🎯 【{club_name}】{norm_ym} 跑量规则结算通知"
                    cap_note = f"（封顶 {rule['shortfall_cap_yuan']} 元）" if it.get("shortfall_capped") else ""
                    n_content = (
                        f"本月设定目标 {it['target_km']} km，实际完成 {it['actual_km']} km（四舍五入），"
                        f"未完成 {it['shortfall_km']} km，按每公里 {rule['shortfall_rate_x']:g} 元折算应补 {it['shortfall_yuan']} 元{cap_note}。"
                    )
                elif it["result_type"] == "excess":
                    n_title = f"🏅 【{club_name}】{norm_ym} 超额完成跑量目标"
                    cap_note = f"（封顶 {rule['excess_cap_yuan']} 元）" if it.get("excess_capped") else ""
                    n_content = (
                        f"本月设定目标 {it['target_km']} km，实际完成 {it['actual_km']} km（四舍五入），"
                        f"超额 {it['excess_km']} km，按每公里 {rule['excess_rate_y']:g} 元折算奖励/补偿 {it['excess_yuan']} 元{cap_note}。"
                    )
                else:
                    n_title = f"✅ 【{club_name}】{norm_ym} 已精准达成跑量目标"
                    n_content = f"本月设定目标 {it['target_km']} km，实际完成 {it['actual_km']} km（四舍五入），圆满达标（折算 0 元）。"
                notify_payloads.append((uid, n_title, n_content))

        conn.commit()
        persisted = _fetch_executed_run(cur, club_id, norm_ym)

    for uid, n_title, n_content in notify_payloads:
        try:
            LocalStore.create_system_notification(
                user_id=uid,
                title=n_title,
                content=n_content,
                activity_id=f"club_mileage_rule:{club_id}:{norm_ym}",
                notif_type="club_mileage_rule_settled",
            )
        except Exception:
            pass

    return {
        "club_id": club_id,
        "club_name": club_name,
        "ym": norm_ym,
        "executed_run": persisted,
    }


def mark_mileage_settlement_item(
    club_id: str,
    item_id: str,
    operator_uid: str,
    *,
    status: str,
    note: str = "",
) -> Dict[str, Any]:
    """Marks an executed settlement item as pending/settled/waived (strictly Club Owner only)."""
    canon_op = _assert_club_owner_only(club_id, operator_uid)
    clean_st = str(status or "").strip().lower()
    if clean_st not in ("pending", "settled", "waived"):
        raise ValueError("结算状态仅支持 pending、settled 或 waived")
    now_iso = get_beijing_iso() if clean_st in ("settled", "waived") else ""
    settled_by = canon_op if clean_st in ("settled", "waived") else ""

    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        cur = conn.cursor()
        row = cur.execute(
            "SELECT * FROM club_mileage_settlement_items WHERE id = ? AND club_id = ? LIMIT 1",
            (item_id, club_id),
        ).fetchone()
        if not row:
            raise ValueError("未找到对应的月度结算明细记录")
        cur.execute(
            """
            UPDATE club_mileage_settlement_items
            SET settlement_status = ?, settled_by = ?, settled_at = ?, settlement_note = ?
            WHERE id = ?
            """,
            (clean_st, settled_by, now_iso, str(note or "").strip(), item_id),
        )
        conn.commit()
        updated = cur.execute("SELECT * FROM club_mileage_settlement_items WHERE id = ? LIMIT 1", (item_id,)).fetchone()
        return dict(updated)


def export_club_mileage_settlement_csv(
    club_id: str,
    operator_uid: str,
    ym: Optional[str] = None,
) -> str:
    """Exports monthly mileage rule settlement table as UTF-8 BOM CSV (strictly Club Owner only)."""
    _assert_club_owner_only(club_id, operator_uid)
    overview = get_club_mileage_rule_overview(club_id, operator_uid, ym=ym)
    norm_ym = overview["ym"]
    club_name = overview["club_name"]
    executed_run = overview.get("executed_run")
    items = (executed_run or overview["live_preview"]).get("items") or []
    mode_label = "团长已执行结算" if executed_run else "实时预估(未执行)"

    result_cn = {
        "shortfall": "未完成目标",
        "excess": "超额完成",
        "exact": "刚好达标",
        "no_target": "未设目标",
    }
    source_cn = {
        "member_self": "队员自设",
        "club_fixed": "跑团固定",
        "club_default": "团默认兜底",
        "personal_goal": "个人月计划",
        "unset": "未设置",
    }
    settled_cn = {
        "pending": "待结算",
        "settled": "已结清",
        "waived": "已免除",
        "none": "无需结算",
    }

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "跑团名称",
        "结算月份",
        "数据状态",
        "成员昵称",
        "目标来源",
        "设定目标(km)",
        "原始实跑(km)",
        "四舍五入实跑(km)",
        "达标状态",
        "未完成差额(km)",
        "未完成折算补偿(元)",
        "超额跑量(km)",
        "超额折算补偿(元)",
        "结算状态",
        "结算备注",
    ])
    for it in items:
        writer.writerow([
            club_name,
            norm_ym,
            mode_label,
            it.get("display_name") or "",
            source_cn.get(str(it.get("target_source") or ""), str(it.get("target_source") or "")),
            it.get("target_km", 0),
            it.get("raw_actual_km", 0),
            it.get("actual_km", 0),
            result_cn.get(str(it.get("result_type") or ""), str(it.get("result_type") or "")),
            it.get("shortfall_km", 0),
            it.get("shortfall_yuan", 0),
            it.get("excess_km", 0),
            it.get("excess_yuan", 0),
            settled_cn.get(str(it.get("settlement_status") or "none"), str(it.get("settlement_status") or "")),
            it.get("settlement_note") or "",
        ])
    return "\ufeff" + buf.getvalue()
