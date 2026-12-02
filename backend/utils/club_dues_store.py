"""
Club Member Archive & Self-Managed Dues Store (Phase 4)

Zero-intermediary ("零二清") club member profile archive + dues management:
- Custom member field rules per club (reusing org field_rules pattern)
- Encrypted PII storage (`encrypt_pii` / `decrypt_pii`) with role-based masking
- Self-managed club payment QR codes / bank transfer details, payment proof upload,
  captain verification (approve/reject), manual marking, unpaid reminders, and CSV export.
"""

import calendar
import copy
import csv
import io
import json
import re
import sqlite3
import uuid
from datetime import date, timedelta
from typing import Any, Dict, List, Optional

from utils.encryption import decrypt_pii, encrypt_pii, mask_id_card, mask_name, mask_passport, mask_phone
import utils.local_store as local_store
from utils.local_store import LocalStore, get_beijing_iso, get_beijing_today

CLOTHING_SIZE_OPTIONS: List[str] = ["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL"]
SHOE_SIZE_OPTIONS: List[str] = [
    "35", "35.5", "36", "36.5", "37", "37.5", "38", "38.5",
    "39", "39.5", "40", "40.5", "41", "41.5", "42", "42.5",
    "43", "43.5", "44", "44.5", "45", "45.5", "46", "47", "48",
]

DEFAULT_CLUB_FIELD_RULES: List[Dict[str, Any]] = [
    {"field": "real_name", "label": "真实姓名", "required": True, "hidden": False, "mode": "required", "type": "text"},
    {"field": "gender", "label": "性别", "required": False, "hidden": False, "mode": "optional", "type": "select", "options": ["male", "female"]},
    {"field": "date_of_birth", "label": "出生日期", "required": False, "hidden": False, "mode": "optional", "type": "date"},
    {"field": "phone", "label": "手机号码", "required": True, "hidden": False, "mode": "required", "type": "phone"},
    {"field": "emergency_contact_name", "label": "紧急联系人姓名", "required": True, "hidden": False, "mode": "required", "type": "text"},
    {"field": "emergency_contact_phone", "label": "紧急联系人电话", "required": True, "hidden": False, "mode": "required", "type": "phone"},
    {"field": "clothing_size", "label": "队服尺码", "required": False, "hidden": False, "mode": "optional", "type": "select", "options": CLOTHING_SIZE_OPTIONS},
    {"field": "shoe_size", "label": "跑鞋尺码", "required": False, "hidden": False, "mode": "optional", "type": "select", "options": SHOE_SIZE_OPTIONS},
    {"field": "marathon_pb", "label": "全马个人最好成绩(PB)", "required": False, "hidden": False, "mode": "optional", "type": "text"},
    {"field": "id_card", "label": "身份证号码", "required": False, "hidden": True, "mode": "hidden", "type": "id_card"},
    {"field": "passport_number", "label": "护照号码", "required": False, "hidden": True, "mode": "hidden", "type": "passport"},
    {"field": "health_declaration", "label": "健康安全承诺书", "required": False, "hidden": False, "mode": "optional", "type": "boolean"},
]

DEFAULT_HEALTH_DECLARATION_TITLE = "跑团训练健康安全与自愿参跑免责承诺书"
DEFAULT_HEALTH_DECLARATION_TEMPLATE = """一、身体健康自查确认
本人自愿加入【{club_name}】并参与跑团组织的日常训练、约跑、拉练及交流活动。本人郑重确认：目前身体健康，心肺功能正常，无先天性心脏病、风湿性心脏病、高血压、脑血管疾病、心肌炎、冠状动脉病、严重心律不齐、血糖过高或过低的糖尿病等不适宜剧烈运动的疾病或既往病史。若身体状态欠佳（如感冒发热、胸闷不适、熬夜疲劳或伤病未愈），本人承诺主动停止或降负荷训练，不带病勉强参加高强度活动。

二、科学训练与自身能力评估
本人充分理解长跑及耐力运动具有一定身体负荷与潜在风险，承诺根据自身实际体能水平合理选择配速分组与训练距离，不盲目攀比配速，做好充分热身与跑后拉伸。如在训练过程中出现头晕、心悸、呼吸困难、胸痛或肌肉剧痛等异常情况，将立即停止运动并及时向领跑人或同伴求助。

三、户外安全与交通法规遵守
参与路跑、夜跑或公园/户外拉练期间，本人将严格遵守国家交通法规及场地管理规定，注意来往车辆与路面障碍，绝不闯红灯或违规占用机动车道；夜跑时尽量穿着反光或亮色装备，注意个人人身及财物安全。

四、意外保险与紧急联络授权
跑团建议全体成员在参跑前自行购买涵盖跑步及户外运动的人身意外伤害保险。本人所填报的真实姓名、联系电话及紧急联系人信息仅用于跑团安全管理、应急救援联系及队服物资统计；如遇突发伤病或紧急情况，本人授权跑团组织者或现场跑友第一时间联系本人的紧急联系人及医疗急救机构。

五、自愿参跑与风险自担免责
跑团常规约跑与训练属跑友自愿参与的非营利性运动交流活动，组织者、领跑人及教练仅提供路线召集与科学训练交流参考。对因个人身体原因、不可抗力、第三方行为或个人违规引发的意外伤害与财产损失，由本人及个人投保机构自行承担相应责任，跑团、组织者及同伴在履行必要现场救助与通知义务后不承担超出法律规定的额外赔偿责任。

六、个人隐私与活动影像授权
跑团承诺对本人敏感信息进行加密存储与脱敏保护。本人同意在跑团宣传、战报海报及公益展示中合理使用本人参与团练的集体合影或活动影像（如涉特殊隐私需要可随时联系团长撤下）。"""

DEFAULT_DUES_CONFIG: Dict[str, Any] = {
    "enabled": False,
    "title": "跑团年度会费",
    "amount_yuan": 0.0,
    "period_label": "2026年度",
    "validity_mode": "rolling_days",  # "rolling_days" | "fixed_end_ym"
    "valid_days": 365,
    "valid_until_ym": "",
    "valid_until_preview": "",
    "description": "会费由跑团自主管理与收取，用于团服定制、周末拉练补给及团建活动。",
    "pay_qr_url": "",
    "alipay_qr_url": "",
    "bank_account_info": "",
    "contact_wechat": "",
}

DEFAULT_ORG_DUES_CONFIG: Dict[str, Any] = {
    "enabled": False,
    "title": "大群年度统一会费",
    "amount_yuan": 0.0,
    "period_label": "2026年度",
    "validity_mode": "rolling_days",  # "rolling_days" | "fixed_end_ym"
    "valid_days": 365,
    "valid_until_ym": "",
    "valid_until_preview": "",
    "description": "会费由大群统一管理与收取，用于大群共同事务、联合拉练及集体活动。",
    "pay_qr_url": "",
    "alipay_qr_url": "",
    "bank_account_info": "",
    "contact_wechat": "",
}

_SENSITIVE_CLUB_FIELDS = (
    "real_name",
    "phone",
    "id_card",
    "passport_number",
    "date_of_birth",
    "emergency_contact",
    "emergency_contact_name",
    "emergency_contact_phone",
)


def build_default_health_declaration(club_name: str = "") -> Dict[str, Any]:
    cname = str(club_name or "").strip() or "本跑团"
    return {
        "title": DEFAULT_HEALTH_DECLARATION_TITLE,
        "content": DEFAULT_HEALTH_DECLARATION_TEMPLATE.replace("{club_name}", cname),
        "updated_at": "",
        "is_custom": False,
    }


def _normalize_health_declaration_doc(raw: Any, club_name: str = "") -> Dict[str, Any]:
    default_doc = build_default_health_declaration(club_name)
    if not isinstance(raw, dict):
        return default_doc
    title = str(raw.get("title") or "").strip() or default_doc["title"]
    content = str(raw.get("content") or "").strip() or default_doc["content"]
    is_custom = (title != default_doc["title"]) or (content != default_doc["content"])
    return {
        "title": title,
        "content": content,
        "updated_at": str(raw.get("updated_at") or "").strip(),
        "is_custom": is_custom,
    }


def _ym_to_month_end_date(ym: str) -> str:
    s = str(ym or "").strip()
    m = re.match(r"^(\d{4})-(0[1-9]|1[0-2])$", s)
    if not m:
        return ""
    year, month = int(m.group(1)), int(m.group(2))
    last_day = calendar.monthrange(year, month)[1]
    return f"{year:04d}-{month:02d}-{last_day:02d}"


def _resolve_dues_valid_until(dues_cfg: Dict[str, Any], explicit_valid_until: Optional[str] = None) -> str:
    if explicit_valid_until:
        ev = str(explicit_valid_until).strip()
        if re.match(r"^\d{4}-(0[1-9]|1[0-2])$", ev):
            return _ym_to_month_end_date(ev)
        return ev[:10]
    if str(dues_cfg.get("validity_mode") or "") == "fixed_end_ym":
        ym_end = _ym_to_month_end_date(str(dues_cfg.get("valid_until_ym") or ""))
        if ym_end:
            return ym_end
    valid_days = int(dues_cfg.get("valid_days") or 365)
    return (get_beijing_today() + timedelta(days=valid_days)).isoformat()


def _split_legacy_emergency_contact(raw: str) -> tuple[str, str]:
    text = str(raw or "").strip()
    if not text:
        return ("", "")
    m = re.search(r"(?:\+?86[-\s]?)?(1\d{10}|0\d{2,3}-?\d{7,8}|\d{7,12})", text)
    if not m:
        return (text, "")
    phone = m.group(1).strip()
    name = (text[:m.start()] + text[m.end():]).strip(" -—:：,，/()")
    return (name, phone)


def init_club_dues_schema(cursor) -> None:
    """Idempotently creates `club_member_profiles` and `club_dues_records` tables and migrates new columns."""
    cursor.execute(
        """
        CREATE TABLE IF NOT EXISTS club_member_profiles (
            id TEXT PRIMARY KEY,
            club_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            real_name TEXT,
            gender TEXT,
            date_of_birth TEXT,
            phone TEXT,
            id_card TEXT,
            passport_number TEXT,
            emergency_contact TEXT,
            emergency_contact_name TEXT,
            emergency_contact_phone TEXT,
            clothing_size TEXT,
            shoe_size TEXT,
            marathon_pb TEXT,
            health_declaration INTEGER DEFAULT 0,
            health_declaration_signed_at TEXT,
            extra_data TEXT,
            updated_at TEXT,
            UNIQUE(club_id, user_id)
        )
        """
    )
    existing_cols = {
        row[1]
        for row in cursor.execute("PRAGMA table_info(club_member_profiles)").fetchall()
    }
    for col_name, col_def in (
        ("passport_number", "TEXT"),
        ("emergency_contact_name", "TEXT"),
        ("emergency_contact_phone", "TEXT"),
        ("health_declaration_signed_at", "TEXT"),
    ):
        if col_name not in existing_cols:
            cursor.execute(f"ALTER TABLE club_member_profiles ADD COLUMN {col_name} {col_def}")
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_club_member_profiles_club ON club_member_profiles(club_id)"
    )
    cursor.execute(
        """
        CREATE TABLE IF NOT EXISTS club_dues_records (
            id TEXT PRIMARY KEY,
            club_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            period_label TEXT,
            amount_yuan REAL DEFAULT 0,
            status TEXT DEFAULT 'unpaid',
            proof_image_url TEXT,
            payer_note TEXT,
            submitted_at TEXT,
            verified_by TEXT,
            verified_at TEXT,
            verify_note TEXT,
            valid_until TEXT,
            created_at TEXT,
            updated_at TEXT
        )
        """
    )
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_club_dues_club_user ON club_dues_records(club_id, user_id, created_at DESC)"
    )
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_club_dues_club_status ON club_dues_records(club_id, status)"
    )

    cursor.execute(
        """
        CREATE TABLE IF NOT EXISTS org_member_archives (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            real_name TEXT,
            gender TEXT,
            date_of_birth TEXT,
            phone TEXT,
            id_card TEXT,
            passport_number TEXT,
            emergency_contact TEXT,
            emergency_contact_name TEXT,
            emergency_contact_phone TEXT,
            clothing_size TEXT,
            shoe_size TEXT,
            marathon_pb TEXT,
            health_declaration INTEGER DEFAULT 0,
            health_declaration_signed_at TEXT,
            extra_data TEXT,
            updated_at TEXT,
            UNIQUE(org_id, user_id)
        )
        """
    )
    existing_org_cols = {
        row[1]
        for row in cursor.execute("PRAGMA table_info(org_member_archives)").fetchall()
    }
    if "passport_number" not in existing_org_cols:
        cursor.execute("ALTER TABLE org_member_archives ADD COLUMN passport_number TEXT")
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_org_member_archives_org ON org_member_archives(org_id)"
    )
    cursor.execute(
        """
        CREATE TABLE IF NOT EXISTS org_dues_records (
            id TEXT PRIMARY KEY,
            org_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            period_label TEXT,
            amount_yuan REAL DEFAULT 0,
            status TEXT DEFAULT 'unpaid',
            proof_image_url TEXT,
            payer_note TEXT,
            submitted_at TEXT,
            verified_by TEXT,
            verified_at TEXT,
            verify_note TEXT,
            valid_until TEXT,
            created_at TEXT,
            updated_at TEXT
        )
        """
    )
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_org_dues_org_user ON org_dues_records(org_id, user_id, created_at DESC)"
    )
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_org_dues_org_status ON org_dues_records(org_id, status)"
    )


def _ensure_schema(conn) -> None:
    cur = conn.cursor()
    init_club_dues_schema(cur)


def _parse_club_settings(settings_raw: Any) -> Dict[str, Any]:
    if isinstance(settings_raw, dict):
        return copy.deepcopy(settings_raw)
    if isinstance(settings_raw, str) and settings_raw.strip():
        try:
            parsed = json.loads(settings_raw)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            pass
    return {}


def _normalize_dues_config(
    raw: Optional[Dict[str, Any]],
    default_base: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    cfg = copy.deepcopy(default_base or DEFAULT_DUES_CONFIG)
    if not isinstance(raw, dict):
        return cfg
    cfg["enabled"] = bool(raw.get("enabled", False))
    if raw.get("title") is not None:
        cfg["title"] = str(raw.get("title") or "").strip() or cfg["title"]
    if raw.get("amount_yuan") is not None:
        try:
            cfg["amount_yuan"] = max(0.0, round(float(raw.get("amount_yuan") or 0.0), 2))
        except (TypeError, ValueError):
            cfg["amount_yuan"] = 0.0
    if raw.get("period_label") is not None:
        cfg["period_label"] = str(raw.get("period_label") or "").strip() or cfg["period_label"]
    if raw.get("valid_days") is not None:
        try:
            cfg["valid_days"] = max(1, min(3650, int(raw.get("valid_days") or 365)))
        except (TypeError, ValueError):
            cfg["valid_days"] = 365
    raw_ym = str(raw.get("valid_until_ym") or "").strip()
    ym_end = _ym_to_month_end_date(raw_ym)
    cfg["valid_until_ym"] = raw_ym if ym_end else ""
    raw_vmode = str(raw.get("validity_mode") or "").strip().lower()
    if raw_vmode == "fixed_end_ym" and ym_end:
        cfg["validity_mode"] = "fixed_end_ym"
        cfg["valid_until_preview"] = ym_end
    else:
        cfg["validity_mode"] = "rolling_days"
        cfg["valid_until_preview"] = ""
    for k in ("description", "pay_qr_url", "alipay_qr_url", "bank_account_info", "contact_wechat"):
        if raw.get(k) is not None:
            cfg[k] = str(raw.get(k) or "").strip()
    return cfg


_DEFAULT_CLUB_FIELD_MAP: Dict[str, Dict[str, Any]] = {
    str(r["field"]): r for r in DEFAULT_CLUB_FIELD_RULES
}


def _normalize_club_field_rules(raw_rules: Optional[List[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    """Normalizes club member field rules using DEFAULT_CLUB_FIELD_RULES (expanding legacy fields & enforcing select options)."""
    source = raw_rules if isinstance(raw_rules, list) and len(raw_rules) > 0 else copy.deepcopy(DEFAULT_CLUB_FIELD_RULES)
    has_split_ec = any(
        isinstance(it, dict) and str(it.get("field") or it.get("field_key") or "").strip() in ("emergency_contact_name", "emergency_contact_phone")
        for it in source
    )
    expanded_source: List[Dict[str, Any]] = []
    for item in source:
        if not isinstance(item, dict):
            continue
        f_name = str(item.get("field") or item.get("field_key") or "").strip()
        if f_name == "emergency_contact" and not has_split_ec:
            inherited_mode = item.get("mode") or ("hidden" if item.get("hidden") else ("required" if item.get("required") else "optional"))
            expanded_source.append({
                "field": "emergency_contact_name",
                "label": "紧急联系人姓名",
                "mode": inherited_mode,
                "required": inherited_mode == "required",
                "hidden": inherited_mode == "hidden",
                "type": "text",
            })
            expanded_source.append({
                "field": "emergency_contact_phone",
                "label": "紧急联系人电话",
                "mode": inherited_mode,
                "required": inherited_mode == "required",
                "hidden": inherited_mode == "hidden",
                "type": "phone",
            })
            continue
        if f_name == "emergency_contact" and has_split_ec:
            continue
        expanded_source.append(item)

    normalized: List[Dict[str, Any]] = []
    seen = set()
    for item in expanded_source:
        f_name = str(item.get("field") or item.get("field_key") or "").strip()
        if not f_name or f_name in seen:
            continue
        seen.add(f_name)
        base = _DEFAULT_CLUB_FIELD_MAP.get(f_name, {})
        raw_mode = str(item.get("mode") or "").strip().lower()
        if raw_mode in ("required", "optional", "hidden"):
            mode = raw_mode
        elif item.get("hidden"):
            mode = "hidden"
        elif item.get("required"):
            mode = "required"
        else:
            mode = "optional"
        f_type = str(item.get("type") or base.get("type") or "text")
        if f_name in ("clothing_size", "shoe_size"):
            f_type = "select"
        raw_label = str(item.get("label") or base.get("label") or f_name)
        if f_name == "id_card" and raw_label == "证件号码(身份证/护照)":
            raw_label = "身份证号码"
        entry: Dict[str, Any] = {
            "field": f_name,
            "field_key": f_name,
            "label": raw_label,
            "required": mode == "required",
            "hidden": mode == "hidden",
            "mode": mode,
            "type": f_type,
        }
        opts = item.get("options") if (isinstance(item.get("options"), list) and len(item.get("options")) > 0) else base.get("options")
        if opts is not None:
            entry["options"] = copy.deepcopy(opts)
        normalized.append(entry)
    if "passport_number" not in seen:
        pp_entry = copy.deepcopy(_DEFAULT_CLUB_FIELD_MAP["passport_number"])
        pp_entry["field_key"] = "passport_number"
        id_idx = next((i for i, r in enumerate(normalized) if r.get("field") == "id_card"), -1)
        if id_idx >= 0:
            normalized.insert(id_idx + 1, pp_entry)
        else:
            normalized.append(pp_entry)
    return normalized


def _is_org_manager(org_id: str, user_id: Optional[str]) -> bool:
    if not user_id:
        return False
    return bool(LocalStore.is_org_organizer(org_id, user_id) or LocalStore.is_super_admin(user_id))


def _parse_org_archive_policy(org_row: Any) -> Dict[str, Any]:
    org_name = (org_row["name"] if org_row and org_row["name"] else None) or "大群"
    settings_dict = _parse_club_settings(org_row["settings"] if org_row else None)
    raw_rules = settings_dict.get("unified_member_field_rules")
    field_rules = _normalize_club_field_rules(raw_rules if isinstance(raw_rules, list) and raw_rules else None)
    default_doc = build_default_health_declaration(org_name)
    health_doc = _normalize_health_declaration_doc(settings_dict.get("unified_health_declaration_doc"), org_name)
    dues_config = _normalize_dues_config(settings_dict.get("unified_dues_config"), DEFAULT_ORG_DUES_CONFIG)
    return {
        "org_id": org_row["id"],
        "org_name": org_name,
        "unified_archive_enabled": bool(settings_dict.get("unified_archive_enabled", False)),
        "unified_dues_enabled": bool(settings_dict.get("unified_dues_enabled", False)),
        "field_rules": field_rules,
        "dues_config": dues_config,
        "health_declaration_doc": health_doc,
        "default_health_declaration_doc": default_doc,
    }


def _get_parent_org_policy(conn, club_row: Any) -> Optional[Dict[str, Any]]:
    if not club_row:
        return None
    org_id = str(club_row["org_id"] or "").strip() if "org_id" in club_row.keys() else ""
    club_type = str(club_row["club_type"] or "regular").strip() if "club_type" in club_row.keys() else "regular"
    if not org_id or club_type == "race_squad":
        return None
    org_row = conn.execute(
        "SELECT id, name, settings FROM organizations WHERE id = ? LIMIT 1",
        (org_id,),
    ).fetchone()
    if not org_row:
        return None
    return _parse_org_archive_policy(org_row)


def _get_org_sub_clubs_map(cur, org_id: str) -> tuple[Dict[str, str], Dict[str, List[str]]]:
    club_rows = cur.execute(
        """
        SELECT id, name FROM clubs
        WHERE org_id = ? AND COALESCE(club_type, 'regular') != 'race_squad'
        ORDER BY created_at ASC
        """,
        (org_id,),
    ).fetchall()
    club_names: Dict[str, str] = {r["id"]: (r["name"] or "分跑团") for r in club_rows}
    user_clubs: Dict[str, List[str]] = {}
    if not club_names:
        return club_names, user_clubs
    placeholders = ",".join("?" for _ in club_names)
    mem_rows = cur.execute(
        f"""
        SELECT club_id, user_id FROM club_memberships
        WHERE club_id IN ({placeholders}) AND status = 'active'
        """,
        tuple(club_names.keys()),
    ).fetchall()
    for mr in mem_rows:
        uid = LocalStore.resolve_user_id(mr["user_id"])
        cname = club_names.get(mr["club_id"])
        if cname:
            bucket = user_clubs.setdefault(uid, [])
            if cname not in bucket:
                bucket.append(cname)
    return club_names, user_clubs


def _collect_org_member_entries(cur, org_id: str) -> List[Dict[str, Any]]:
    club_names, user_clubs = _get_org_sub_clubs_map(cur, org_id)
    members_by_uid: Dict[str, Dict[str, Any]] = {}

    org_rows = cur.execute(
        "SELECT * FROM organization_members WHERE org_id = ?",
        (org_id,),
    ).fetchall()
    for r in org_rows:
        rd = dict(r)
        uid = LocalStore.resolve_user_id(rd["user_id"])
        members_by_uid[uid] = {
            "user_id": uid,
            "role": rd.get("role") or "member",
            "status": rd.get("status") or "confirmed",
            "class_name": rd.get("class_name") or "",
            "org_member_row": rd,
            "sub_clubs": list(user_clubs.get(uid, [])),
        }

    if club_names:
        placeholders = ",".join("?" for _ in club_names)
        cm_rows = cur.execute(
            f"""
            SELECT club_id, user_id, role FROM club_memberships
            WHERE club_id IN ({placeholders}) AND status = 'active'
            """,
            tuple(club_names.keys()),
        ).fetchall()
        for cm in cm_rows:
            uid = LocalStore.resolve_user_id(cm["user_id"])
            if uid not in members_by_uid:
                members_by_uid[uid] = {
                    "user_id": uid,
                    "role": "member",
                    "status": "active",
                    "class_name": "",
                    "org_member_row": None,
                    "sub_clubs": list(user_clubs.get(uid, [])),
                }

    if members_by_uid:
        uids = list(members_by_uid.keys())
        placeholders = ",".join("?" for _ in uids)
        prof_rows = cur.execute(
            f"SELECT id, display_name, avatar_url FROM profiles WHERE id IN ({placeholders})",
            tuple(uids),
        ).fetchall()
        prof_map = {r["id"]: dict(r) for r in prof_rows}
        for uid, entry in members_by_uid.items():
            p = prof_map.get(uid) or {}
            entry["display_name"] = p.get("display_name") or "跑友"
            entry["avatar_url"] = p.get("avatar_url") or ""

    entries = list(members_by_uid.values())
    entries.sort(key=lambda x: (0 if x.get("role") in ("owner", "admin") else 1, x.get("display_name") or ""))
    return entries


def _assert_org_member(cur, org_id: str, user_id: str) -> str:
    canon_uid = LocalStore.resolve_user_id(user_id)
    if _is_org_manager(org_id, user_id):
        return canon_uid
    row = cur.execute(
        "SELECT 1 FROM organization_members WHERE org_id = ? AND user_id IN (?, ?) LIMIT 1",
        (org_id, user_id, canon_uid),
    ).fetchone()
    if row:
        return canon_uid
    sub_row = cur.execute(
        """
        SELECT 1 FROM club_memberships cm
        JOIN clubs c ON c.id = cm.club_id
        WHERE c.org_id = ? AND COALESCE(c.club_type, 'regular') != 'race_squad'
          AND cm.user_id IN (?, ?) AND cm.status = 'active'
        LIMIT 1
        """,
        (org_id, user_id, canon_uid),
    ).fetchone()
    if not sub_row:
        raise PermissionError("您尚未加入该大群或旗下分跑团，无法填报或查看大群档案与会费")
    return canon_uid


def get_club_archive_config(club_id: str) -> Dict[str, Any]:
    """Returns a club's custom member field_rules, dues_config, health declaration doc, and parent org unified policy."""
    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        row = conn.execute(
            "SELECT id, name, org_id, club_type, settings FROM clubs WHERE id = ? LIMIT 1",
            (club_id,),
        ).fetchone()
        if not row:
            raise ValueError("跑团不存在")
        club_name = row["name"] or "跑团"
        settings_dict = _parse_club_settings(row["settings"])
        raw_rules = settings_dict.get("member_field_rules")
        if isinstance(raw_rules, list) and raw_rules:
            field_rules = _normalize_club_field_rules(raw_rules)
        else:
            field_rules = _normalize_club_field_rules(None)
        dues_config = _normalize_dues_config(settings_dict.get("dues_config"))
        default_doc = build_default_health_declaration(club_name)
        health_doc = _normalize_health_declaration_doc(settings_dict.get("health_declaration_doc"), club_name)

        parent_org = _get_parent_org_policy(conn, row)
        org_unified_archive = {
            "enabled": bool(parent_org and parent_org["unified_archive_enabled"]),
            "org_id": parent_org["org_id"] if parent_org else "",
            "org_name": parent_org["org_name"] if parent_org else "",
        }
        org_unified_dues = {
            "enabled": bool(parent_org and parent_org["unified_dues_enabled"]),
            "org_id": parent_org["org_id"] if parent_org else "",
            "org_name": parent_org["org_name"] if parent_org else "",
            "dues_config": parent_org["dues_config"] if (parent_org and parent_org["unified_dues_enabled"]) else None,
        }
        if parent_org and parent_org["unified_archive_enabled"]:
            field_rules = parent_org["field_rules"]
            health_doc = parent_org["health_declaration_doc"]
            default_doc = parent_org["default_health_declaration_doc"]

        return {
            "club_id": row["id"],
            "club_name": club_name,
            "field_rules": field_rules,
            "dues_config": dues_config,
            "health_declaration_doc": health_doc,
            "default_health_declaration_doc": default_doc,
            "parent_org": {"org_id": parent_org["org_id"], "org_name": parent_org["org_name"]} if parent_org else None,
            "org_unified_archive": org_unified_archive,
            "org_unified_dues": org_unified_dues,
        }


def update_club_archive_config(
    club_id: str,
    operator_uid: str,
    field_rules: Optional[List[Dict[str, Any]]] = None,
    dues_config: Optional[Dict[str, Any]] = None,
    health_declaration_doc: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Updates custom member field rules, dues config, and/or health declaration document."""
    if not (LocalStore.is_club_owner(club_id, operator_uid) or LocalStore.is_super_admin(operator_uid)):
        raise PermissionError("只有跑团团长或平台超级管理员有权配置成员档案字段与会费设置")

    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        cur = conn.cursor()
        row = cur.execute(
            "SELECT id, name, org_id, club_type, settings FROM clubs WHERE id = ? LIMIT 1",
            (club_id,),
        ).fetchone()
        if not row:
            raise ValueError("跑团不存在")
        club_name = row["name"] or "跑团"
        parent_org = _get_parent_org_policy(conn, row)
        org_controls_archive = bool(parent_org and parent_org["unified_archive_enabled"])

        settings_dict = _parse_club_settings(row["settings"])
        if not org_controls_archive:
            if field_rules is not None:
                settings_dict["member_field_rules"] = _normalize_club_field_rules(field_rules)
            elif "member_field_rules" not in settings_dict:
                settings_dict["member_field_rules"] = _normalize_club_field_rules(None)

            if health_declaration_doc is not None:
                norm_doc = _normalize_health_declaration_doc(health_declaration_doc, club_name)
                norm_doc["updated_at"] = get_beijing_iso()
                settings_dict["health_declaration_doc"] = norm_doc

        if dues_config is not None:
            merged_dues = {**(_parse_club_settings(settings_dict.get("dues_config"))), **dues_config}
            settings_dict["dues_config"] = _normalize_dues_config(merged_dues)
        elif "dues_config" not in settings_dict:
            settings_dict["dues_config"] = copy.deepcopy(DEFAULT_DUES_CONFIG)

        cur.execute(
            "UPDATE clubs SET settings = ? WHERE id = ?",
            (json.dumps(settings_dict, ensure_ascii=False), club_id),
        )
        conn.commit()

    return get_club_archive_config(club_id)


def get_org_archive_config(org_id: str) -> Dict[str, Any]:
    """Returns organization-level unified archive & dues configuration."""
    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        row = conn.execute("SELECT id, name, settings FROM organizations WHERE id = ? LIMIT 1", (org_id,)).fetchone()
        if not row:
            raise ValueError("大群体组织不存在")
        return _parse_org_archive_policy(row)


def update_org_archive_config(
    org_id: str,
    operator_uid: str,
    *,
    unified_archive_enabled: Optional[bool] = None,
    unified_dues_enabled: Optional[bool] = None,
    field_rules: Optional[List[Dict[str, Any]]] = None,
    dues_config: Optional[Dict[str, Any]] = None,
    health_declaration_doc: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Updates organization-level unified archive/dues governance switches, field rules, doc, and dues config."""
    if not _is_org_manager(org_id, operator_uid):
        raise PermissionError("只有大群主理人、大群管理员或平台超级管理员有权配置大群统一档案与会费")

    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        cur = conn.cursor()
        row = cur.execute("SELECT id, name, settings FROM organizations WHERE id = ? LIMIT 1", (org_id,)).fetchone()
        if not row:
            raise ValueError("大群体组织不存在")
        org_name = row["name"] or "大群"
        settings_dict = _parse_club_settings(row["settings"])

        if unified_archive_enabled is not None:
            settings_dict["unified_archive_enabled"] = bool(unified_archive_enabled)

        if field_rules is not None:
            settings_dict["unified_member_field_rules"] = _normalize_club_field_rules(field_rules)
        elif "unified_member_field_rules" not in settings_dict:
            settings_dict["unified_member_field_rules"] = _normalize_club_field_rules(None)

        if health_declaration_doc is not None:
            norm_doc = _normalize_health_declaration_doc(health_declaration_doc, org_name)
            norm_doc["updated_at"] = get_beijing_iso()
            settings_dict["unified_health_declaration_doc"] = norm_doc

        existing_dues = _parse_club_settings(settings_dict.get("unified_dues_config"))
        merged_dues = {**existing_dues, **(dues_config or {})}
        if unified_dues_enabled is not None:
            settings_dict["unified_dues_enabled"] = bool(unified_dues_enabled)
            merged_dues["enabled"] = bool(unified_dues_enabled)
        elif dues_config is not None and "enabled" in dues_config:
            settings_dict["unified_dues_enabled"] = bool(dues_config.get("enabled"))
        settings_dict["unified_dues_config"] = _normalize_dues_config(merged_dues, DEFAULT_ORG_DUES_CONFIG)

        cur.execute(
            "UPDATE organizations SET settings = ? WHERE id = ?",
            (json.dumps(settings_dict, ensure_ascii=False), org_id),
        )
        conn.commit()

    return get_org_archive_config(org_id)


def _assert_active_club_member(cur, club_id: str, user_id: str) -> str:
    canon_uid = LocalStore.resolve_user_id(user_id)
    if LocalStore.is_super_admin(user_id) or LocalStore.is_club_owner(club_id, user_id):
        return canon_uid
    row = cur.execute(
        "SELECT 1 FROM club_memberships WHERE club_id = ? AND user_id IN (?, ?) AND status = 'active' LIMIT 1",
        (club_id, user_id, canon_uid),
    ).fetchone()
    if not row:
        raise PermissionError("您尚未加入该跑团，无法填报或查看跑团档案")
    return canon_uid


_ARCHIVE_MERGE_FIELDS = (
    "real_name",
    "gender",
    "date_of_birth",
    "phone",
    "id_card",
    "passport_number",
    "emergency_contact",
    "emergency_contact_name",
    "emergency_contact_phone",
    "clothing_size",
    "shoe_size",
    "marathon_pb",
    "health_declaration_signed_at",
    "updated_at",
)


def _build_org_member_archive_fallback(om_row: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Maps an `organization_members` row + its `extra_data` into standard archive row shape."""
    if not om_row:
        return {}
    extra = _parse_club_settings(om_row.get("extra_data"))
    ec_raw = str(extra.get("emergency_contact") or "").strip()
    ec_name = str(extra.get("emergency_contact_name") or "").strip()
    ec_phone = str(extra.get("emergency_contact_phone") or "").strip()
    if ec_raw and not ec_name and not ec_phone:
        ec_name, ec_phone = _split_legacy_emergency_contact(decrypt_pii(ec_raw) or "")
    return {
        "real_name": om_row.get("real_name") or "",
        "gender": om_row.get("gender") or "",
        "date_of_birth": om_row.get("date_of_birth") or "",
        "phone": om_row.get("phone") or "",
        "id_card": om_row.get("id_card") or "",
        "passport_number": extra.get("passport_number") or "",
        "emergency_contact": ec_raw,
        "emergency_contact_name": ec_name,
        "emergency_contact_phone": ec_phone,
        "clothing_size": str(extra.get("clothing_size") or extra.get("jersey_size") or "").strip(),
        "shoe_size": str(extra.get("shoe_size") or extra.get("running_shoe_size") or "").strip(),
        "marathon_pb": str(extra.get("marathon_pb") or extra.get("full_marathon_pb") or "").strip(),
        "health_declaration": 1 if extra.get("health_declaration") else 0,
        "health_declaration_signed_at": str(extra.get("health_declaration_signed_at") or "").strip(),
        "extra_data": extra,
    }


def _merge_archive_rows(*rows: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Merges archive rows in priority order (first non-empty value per field wins)."""
    merged: Dict[str, Any] = {}
    merged_extra: Dict[str, Any] = {}
    valid_rows = [dict(r) for r in rows if r]
    if not valid_rows:
        return {}
    for r in reversed(valid_rows):
        ex = r.get("extra_data")
        if isinstance(ex, str):
            ex = _parse_club_settings(ex)
        if isinstance(ex, dict):
            merged_extra.update(ex)
    for k in _ARCHIVE_MERGE_FIELDS:
        chosen: Any = ""
        for r in valid_rows:
            raw_v = r.get(k)
            if raw_v is None:
                continue
            plain_v = (decrypt_pii(raw_v) or "") if k in _SENSITIVE_CLUB_FIELDS else str(raw_v)
            if str(plain_v).strip():
                chosen = raw_v
                break
        merged[k] = chosen
    merged["health_declaration"] = 1 if any(bool(r.get("health_declaration")) for r in valid_rows) else 0
    if valid_rows[0].get("id"):
        merged["id"] = valid_rows[0]["id"]
    merged["extra_data"] = merged_extra
    return merged


def _upsert_archive_row(
    cur,
    *,
    table_name: str,
    scope_col: str,
    scope_id: str,
    id_prefix: str,
    canon_uid: str,
    rules: List[Dict[str, Any]],
    data: Dict[str, Any],
    fallback_row: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    existing_row = cur.execute(
        f"SELECT * FROM {table_name} WHERE {scope_col} = ? AND user_id = ? LIMIT 1",
        (scope_id, canon_uid),
    ).fetchone()
    if existing_row and fallback_row:
        existing = _merge_archive_rows(dict(existing_row), fallback_row)
    elif existing_row:
        existing = dict(existing_row)
    elif fallback_row:
        existing = dict(fallback_row)
    else:
        existing = {}
    existing_extra = _parse_club_settings(existing.get("extra_data"))

    merged_plain: Dict[str, Any] = {}
    for k in (
        "real_name",
        "gender",
        "date_of_birth",
        "phone",
        "id_card",
        "passport_number",
        "emergency_contact",
        "emergency_contact_name",
        "emergency_contact_phone",
        "clothing_size",
        "shoe_size",
        "marathon_pb",
    ):
        if k in data and data[k] is not None:
            merged_plain[k] = str(data[k]).strip()
        else:
            raw_old = existing.get(k)
            merged_plain[k] = decrypt_pii(raw_old) if k in _SENSITIVE_CLUB_FIELDS and raw_old else (raw_old or "")

    if not merged_plain["emergency_contact_name"] and not merged_plain["emergency_contact_phone"] and merged_plain["emergency_contact"]:
        sp_name, sp_phone = _split_legacy_emergency_contact(merged_plain["emergency_contact"])
        merged_plain["emergency_contact_name"] = sp_name
        merged_plain["emergency_contact_phone"] = sp_phone
    if merged_plain["emergency_contact_name"] or merged_plain["emergency_contact_phone"]:
        merged_plain["emergency_contact"] = f"{merged_plain['emergency_contact_name']} {merged_plain['emergency_contact_phone']}".strip()

    if "health_declaration" in data and data["health_declaration"] is not None:
        hd = data["health_declaration"]
        if isinstance(hd, str):
            merged_plain["health_declaration"] = hd.strip().lower() not in ("", "0", "false", "否", "no")
        else:
            merged_plain["health_declaration"] = bool(hd)
    else:
        merged_plain["health_declaration"] = bool(existing.get("health_declaration"))

    now_iso = get_beijing_iso()
    signed_at = (
        (existing.get("health_declaration_signed_at") or now_iso)
        if merged_plain["health_declaration"]
        else ""
    )

    incoming_extra = data.get("extra_data") if isinstance(data.get("extra_data"), dict) else {}
    merged_extra = {**existing_extra, **incoming_extra}

    missing_labels = []
    for rule in rules:
        mode = str(rule.get("mode") or ("hidden" if rule.get("hidden") else ("required" if rule.get("required") else "optional")))
        if mode != "required":
            continue
        f_name = rule.get("field")
        f_type = rule.get("type", "text")
        val = merged_plain.get(f_name) if f_name in merged_plain else merged_extra.get(f_name)
        if (f_type == "boolean" and not bool(val)) or (
            f_type != "boolean" and LocalStore.is_field_missing(str(f_name), f_type, val, merged_extra)
        ):
            missing_labels.append(rule.get("label") or f_name)
    if missing_labels:
        raise ValueError(f"请补齐必填档案信息：{', '.join(missing_labels)}")

    rec_id = (dict(existing_row).get("id") if existing_row else None) or f"{id_prefix}_{uuid.uuid4().hex[:16]}"
    cur.execute(
        f"""
        INSERT INTO {table_name} (
            id, {scope_col}, user_id, real_name, gender, date_of_birth,
            phone, id_card, passport_number, emergency_contact, emergency_contact_name, emergency_contact_phone,
            clothing_size, shoe_size, marathon_pb, health_declaration, health_declaration_signed_at,
            extra_data, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT({scope_col}, user_id) DO UPDATE SET
            real_name = excluded.real_name,
            gender = excluded.gender,
            date_of_birth = excluded.date_of_birth,
            phone = excluded.phone,
            id_card = excluded.id_card,
            passport_number = excluded.passport_number,
            emergency_contact = excluded.emergency_contact,
            emergency_contact_name = excluded.emergency_contact_name,
            emergency_contact_phone = excluded.emergency_contact_phone,
            clothing_size = excluded.clothing_size,
            shoe_size = excluded.shoe_size,
            marathon_pb = excluded.marathon_pb,
            health_declaration = excluded.health_declaration,
            health_declaration_signed_at = excluded.health_declaration_signed_at,
            extra_data = excluded.extra_data,
            updated_at = excluded.updated_at
        """,
        (
            rec_id,
            scope_id,
            canon_uid,
            encrypt_pii(merged_plain["real_name"]) if merged_plain["real_name"] else "",
            merged_plain["gender"],
            encrypt_pii(merged_plain["date_of_birth"]) if merged_plain["date_of_birth"] else "",
            encrypt_pii(merged_plain["phone"]) if merged_plain["phone"] else "",
            encrypt_pii(merged_plain["id_card"]) if merged_plain["id_card"] else "",
            encrypt_pii(merged_plain["passport_number"]) if merged_plain["passport_number"] else "",
            encrypt_pii(merged_plain["emergency_contact"]) if merged_plain["emergency_contact"] else "",
            encrypt_pii(merged_plain["emergency_contact_name"]) if merged_plain["emergency_contact_name"] else "",
            encrypt_pii(merged_plain["emergency_contact_phone"]) if merged_plain["emergency_contact_phone"] else "",
            merged_plain["clothing_size"],
            merged_plain["shoe_size"],
            merged_plain["marathon_pb"],
            1 if merged_plain["health_declaration"] else 0,
            signed_at,
            json.dumps(merged_extra, ensure_ascii=False),
            now_iso,
        ),
    )
    return {
        "id": rec_id,
        scope_col: scope_id,
        "user_id": canon_uid,
        **merged_plain,
        "health_declaration_signed_at": signed_at,
        "extra_data": merged_extra,
        "updated_at": now_iso,
    }


def _find_org_profile_archive_row(cur, org_id: str, canon_uid: str) -> Dict[str, Any]:
    """Combines `org_member_archives` with `organization_members` fields for inheritance."""
    oma_row = cur.execute(
        "SELECT * FROM org_member_archives WHERE org_id = ? AND user_id = ? LIMIT 1",
        (org_id, canon_uid),
    ).fetchone()
    om_row = cur.execute(
        "SELECT real_name, gender, date_of_birth, phone, id_card, extra_data FROM organization_members WHERE org_id = ? AND user_id = ? LIMIT 1",
        (org_id, canon_uid),
    ).fetchone()
    return _merge_archive_rows(
        dict(oma_row) if oma_row else None,
        _build_org_member_archive_fallback(dict(om_row) if om_row else None),
    )


def _find_org_fallback_archive_row(cur, org_id: str, canon_uid: str) -> Optional[Dict[str, Any]]:
    """Falls back to organization_members + most recent sub-club archive when org archive is empty."""
    om_row = cur.execute(
        "SELECT real_name, gender, date_of_birth, phone, id_card, extra_data FROM organization_members WHERE org_id = ? AND user_id = ? LIMIT 1",
        (org_id, canon_uid),
    ).fetchone()
    sub_row = cur.execute(
        """
        SELECT cmp.* FROM club_member_profiles cmp
        JOIN clubs c ON c.id = cmp.club_id
        WHERE c.org_id = ? AND COALESCE(c.club_type, 'regular') != 'race_squad'
          AND cmp.user_id = ?
        ORDER BY cmp.updated_at DESC
        LIMIT 1
        """,
        (org_id, canon_uid),
    ).fetchone()
    merged = _merge_archive_rows(
        _build_org_member_archive_fallback(dict(om_row) if om_row else None),
        dict(sub_row) if sub_row else None,
    )
    return merged or None


def upsert_org_member_profile(
    org_id: str,
    user_id: str,
    data: Dict[str, Any],
) -> Dict[str, Any]:
    """Creates or updates a runner's unified profile archive at the Organization level."""
    cfg = get_org_archive_config(org_id)
    rules = cfg["field_rules"]

    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        cur = conn.cursor()
        canon_uid = _assert_org_member(cur, org_id, user_id)
        fallback = _find_org_fallback_archive_row(cur, org_id, canon_uid)
        prof = _upsert_archive_row(
            cur,
            table_name="org_member_archives",
            scope_col="org_id",
            scope_id=org_id,
            id_prefix="oma",
            canon_uid=canon_uid,
            rules=rules,
            data=data,
            fallback_row=fallback,
        )
        conn.commit()
    return prof


def upsert_club_member_profile(
    club_id: str,
    user_id: str,
    data: Dict[str, Any],
) -> Dict[str, Any]:
    """Creates or updates a runner's profile archive (inheriting from parent Org when bound to an Organization)."""
    cfg = get_club_archive_config(club_id)
    rules = cfg["field_rules"]
    parent_org_info = cfg.get("parent_org") or {}
    parent_org_id = str(parent_org_info.get("org_id") or "")

    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        cur = conn.cursor()
        canon_uid = _assert_active_club_member(cur, club_id, user_id)

        if (cfg.get("org_unified_archive") or {}).get("enabled") and parent_org_id:
            fallback = _find_org_fallback_archive_row(cur, parent_org_id, canon_uid)
            prof = _upsert_archive_row(
                cur,
                table_name="org_member_archives",
                scope_col="org_id",
                scope_id=parent_org_id,
                id_prefix="oma",
                canon_uid=canon_uid,
                rules=rules,
                data=data,
                fallback_row=fallback,
            )
            prof["club_id"] = club_id
            conn.commit()
            return prof

        org_fallback = _find_org_profile_archive_row(cur, parent_org_id, canon_uid) if parent_org_id else None
        prof = _upsert_archive_row(
            cur,
            table_name="club_member_profiles",
            scope_col="club_id",
            scope_id=club_id,
            id_prefix="cmp",
            canon_uid=canon_uid,
            rules=rules,
            data=data,
            fallback_row=org_fallback or None,
        )
        conn.commit()
        return prof


def _decrypt_archive_row(row: Optional[Dict[str, Any]], *, mask_sensitive: bool = False) -> Dict[str, Any]:
    if not row:
        return {}
    real_name = decrypt_pii(row.get("real_name")) or ""
    phone = decrypt_pii(row.get("phone")) or ""
    id_card = decrypt_pii(row.get("id_card")) or ""
    passport_number = decrypt_pii(row.get("passport_number")) or ""
    dob = decrypt_pii(row.get("date_of_birth")) or ""
    emergency = decrypt_pii(row.get("emergency_contact")) or ""
    ec_name = decrypt_pii(row.get("emergency_contact_name")) or ""
    ec_phone = decrypt_pii(row.get("emergency_contact_phone")) or ""
    if not ec_name and not ec_phone and emergency:
        ec_name, ec_phone = _split_legacy_emergency_contact(emergency)
    if not emergency and (ec_name or ec_phone):
        emergency = f"{ec_name} {ec_phone}".strip()
    if mask_sensitive:
        real_name = mask_name(real_name) if real_name else ""
        phone = mask_phone(phone) if phone else ""
        id_card = mask_id_card(id_card) if id_card else ""
        passport_number = mask_passport(passport_number) if passport_number else ""
        emergency = mask_phone(emergency) if emergency else ""
        ec_name = mask_name(ec_name) if ec_name else ""
        ec_phone = mask_phone(ec_phone) if ec_phone else ""
    return {
        "real_name": real_name,
        "gender": row.get("gender") or "",
        "date_of_birth": dob if not mask_sensitive else (dob[:4] + "-**-**" if len(dob) >= 4 else ""),
        "phone": phone,
        "id_card": id_card,
        "passport_number": passport_number,
        "emergency_contact": emergency,
        "emergency_contact_name": ec_name,
        "emergency_contact_phone": ec_phone,
        "clothing_size": row.get("clothing_size") or "",
        "shoe_size": row.get("shoe_size") or "",
        "marathon_pb": row.get("marathon_pb") or "",
        "health_declaration": bool(row.get("health_declaration")),
        "health_declaration_signed_at": row.get("health_declaration_signed_at") or "",
        "extra_data": _parse_club_settings(row.get("extra_data")),
        "updated_at": row.get("updated_at") or "",
    }


def _effective_dues_status(rec: Optional[Dict[str, Any]], today_str: str) -> str:
    if not rec:
        return "unpaid"
    st = str(rec.get("status") or "unpaid").lower()
    if st == "paid" and rec.get("valid_until") and str(rec["valid_until"])[:10] < today_str:
        return "expired"
    return st


def _has_archive_data(raw_arch: Optional[Dict[str, Any]]) -> bool:
    return bool(
        raw_arch
        and (
            raw_arch.get("real_name")
            or raw_arch.get("phone")
            or raw_arch.get("id_card")
            or raw_arch.get("passport_number")
            or raw_arch.get("clothing_size")
            or raw_arch.get("emergency_contact_name")
            or raw_arch.get("emergency_contact_phone")
        )
    )


def _serialize_dues_record(dues_rec: Optional[Dict[str, Any]], eff_status: str, valid_until: str) -> Optional[Dict[str, Any]]:
    if not dues_rec:
        return None
    return {
        "id": dues_rec.get("id"),
        "period_label": dues_rec.get("period_label"),
        "amount_yuan": float(dues_rec.get("amount_yuan") or 0.0),
        "status": eff_status,
        "proof_image_url": dues_rec.get("proof_image_url") or "",
        "payer_note": dues_rec.get("payer_note") or "",
        "submitted_at": dues_rec.get("submitted_at") or "",
        "verified_by": dues_rec.get("verified_by") or "",
        "verified_at": dues_rec.get("verified_at") or "",
        "verify_note": dues_rec.get("verify_note") or "",
        "valid_until": valid_until,
    }


def _collect_latest_dues_map(cur, table_name: str, scope_col: str, scope_id: str) -> Dict[str, Dict[str, Any]]:
    dues_rows = cur.execute(
        f"""
        SELECT * FROM {table_name}
        WHERE {scope_col} = ?
        ORDER BY created_at DESC, rowid DESC
        """,
        (scope_id,),
    ).fetchall()
    latest_map: Dict[str, Dict[str, Any]] = {}
    for dr in dues_rows:
        du = LocalStore.resolve_user_id(dr["user_id"])
        if du not in latest_map:
            latest_map[du] = dict(dr)
    return latest_map


def get_club_archive_roster(
    club_id: str,
    viewer_uid: str,
    status_filter: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Returns club archive config + member profiles + dues status.
    When parent Org enables unified_archive_enabled / unified_dues_enabled, seamlessly integrates Org unified archive & dues status alongside sub-club additional fees.
    """
    cfg = get_club_archive_config(club_id)
    canon_viewer = LocalStore.resolve_user_id(viewer_uid)
    parent_org_info = cfg.get("parent_org") or {}
    parent_org_arch = cfg.get("org_unified_archive") or {}
    parent_org_dues = cfg.get("org_unified_dues") or {}
    org_arch_enabled = bool(parent_org_arch.get("enabled") and parent_org_arch.get("org_id"))
    org_dues_enabled = bool(parent_org_dues.get("enabled") and parent_org_dues.get("org_id"))
    parent_org_id = str(parent_org_info.get("org_id") or parent_org_arch.get("org_id") or parent_org_dues.get("org_id") or "")
    parent_org_name = str(parent_org_info.get("org_name") or parent_org_arch.get("org_name") or parent_org_dues.get("org_name") or "")

    is_owner_or_sa = LocalStore.is_club_owner(club_id, viewer_uid) or LocalStore.is_super_admin(viewer_uid)
    is_coach = LocalStore.is_club_coach(club_id, viewer_uid)

    members = LocalStore.get_club_members(club_id)
    if not (is_owner_or_sa or is_coach):
        if not any(LocalStore.resolve_user_id(m["user_id"]) == canon_viewer for m in members):
            raise PermissionError("只有跑团成员、教练或团长有权查看本团档案与会费信息")

    today = get_beijing_today()
    today_str = today.isoformat()
    soon_str = (today + timedelta(days=30)).isoformat()

    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        cur = conn.cursor()

        prof_rows = cur.execute(
            "SELECT * FROM club_member_profiles WHERE club_id = ?",
            (club_id,),
        ).fetchall()
        club_archive_map = {LocalStore.resolve_user_id(r["user_id"]): dict(r) for r in prof_rows}

        org_archive_map: Dict[str, Dict[str, Any]] = {}
        org_members_map: Dict[str, Dict[str, Any]] = {}
        if parent_org_id:
            org_prof_rows = cur.execute(
                "SELECT * FROM org_member_archives WHERE org_id = ?",
                (parent_org_id,),
            ).fetchall()
            org_archive_map = {LocalStore.resolve_user_id(r["user_id"]): dict(r) for r in org_prof_rows}

            om_rows = cur.execute(
                "SELECT user_id, real_name, gender, date_of_birth, phone, id_card, extra_data FROM organization_members WHERE org_id = ?",
                (parent_org_id,),
            ).fetchall()
            org_members_map = {LocalStore.resolve_user_id(r["user_id"]): dict(r) for r in om_rows}

        latest_dues_map = _collect_latest_dues_map(cur, "club_dues_records", "club_id", club_id)
        latest_org_dues_map = (
            _collect_latest_dues_map(cur, "org_dues_records", "org_id", parent_org_id)
            if org_dues_enabled
            else {}
        )

    roster = []
    summary = {
        "total_members": len(members),
        "archive_completed_count": 0,
        "paid_count": 0,
        "pending_review_count": 0,
        "unpaid_count": 0,
        "expiring_soon_count": 0,
        "expired_count": 0,
        "total_collected_yuan": 0.0,
        "org_paid_count": 0,
        "org_pending_review_count": 0,
        "org_unpaid_count": 0,
        "org_expiring_soon_count": 0,
        "org_expired_count": 0,
    }

    for m in members:
        uid = LocalStore.resolve_user_id(m["user_id"])
        is_self = uid == canon_viewer
        org_row = (
            _merge_archive_rows(
                org_archive_map.get(uid),
                _build_org_member_archive_fallback(org_members_map.get(uid)),
            )
            if parent_org_id
            else {}
        )
        club_row = club_archive_map.get(uid)
        if parent_org_id:
            raw_arch = _merge_archive_rows(org_row, club_row) if org_arch_enabled else _merge_archive_rows(club_row, org_row)
        else:
            raw_arch = club_row or {}

        dues_rec = latest_dues_map.get(uid)
        eff_status = _effective_dues_status(dues_rec, today_str)
        valid_until = str((dues_rec or {}).get("valid_until") or "")[:10]
        is_expiring_soon = bool(eff_status == "paid" and valid_until and today_str <= valid_until <= soon_str)

        org_dues_rec = latest_org_dues_map.get(uid) if org_dues_enabled else None
        org_eff_status = _effective_dues_status(org_dues_rec, today_str) if org_dues_enabled else "unpaid"
        org_valid_until = str((org_dues_rec or {}).get("valid_until") or "")[:10]
        org_is_expiring_soon = bool(
            org_dues_enabled and org_eff_status == "paid" and org_valid_until and today_str <= org_valid_until <= soon_str
        )

        has_archive = _has_archive_data(raw_arch)
        if has_archive:
            summary["archive_completed_count"] += 1
        if eff_status == "paid":
            summary["paid_count"] += 1
            summary["total_collected_yuan"] += float((dues_rec or {}).get("amount_yuan") or 0.0)
            if is_expiring_soon:
                summary["expiring_soon_count"] += 1
        elif eff_status == "pending_review":
            summary["pending_review_count"] += 1
        elif eff_status == "expired":
            summary["expired_count"] += 1
        else:
            summary["unpaid_count"] += 1

        if org_dues_enabled:
            if org_eff_status == "paid":
                summary["org_paid_count"] += 1
                if org_is_expiring_soon:
                    summary["org_expiring_soon_count"] += 1
            elif org_eff_status == "pending_review":
                summary["org_pending_review_count"] += 1
            elif org_eff_status == "expired":
                summary["org_expired_count"] += 1
            else:
                summary["org_unpaid_count"] += 1

        if not (is_owner_or_sa or is_coach) and not is_self:
            continue
        if status_filter:
            sf = status_filter.strip().lower()
            if sf == "expiring_soon" and not is_expiring_soon:
                continue
            if sf in ("paid", "pending_review", "unpaid", "expired", "rejected") and eff_status != sf:
                continue

        mask_sensitive = not (is_owner_or_sa or is_self)
        decrypted = _decrypt_archive_row(raw_arch, mask_sensitive=mask_sensitive)
        if not is_self:
            if decrypted.get("id_card"):
                decrypted["id_card"] = mask_id_card(decrypted["id_card"])
            if decrypted.get("passport_number"):
                decrypted["passport_number"] = mask_passport(decrypted["passport_number"])

        roster.append({
            "user_id": uid,
            "display_name": m.get("display_name") or "跑友",
            "avatar_url": m.get("avatar_url") or "",
            "role": m.get("role") or "member",
            "is_primary_member": bool(m.get("is_primary_member")),
            "archive_completed": has_archive,
            "inherited_from_org": bool(parent_org_id and _has_archive_data(org_row)),
            "inherited_org_name": parent_org_name,
            "archive": decrypted,
            "dues_status": eff_status,
            "is_expiring_soon": is_expiring_soon,
            "dues_record": _serialize_dues_record(dues_rec, eff_status, valid_until),
            "org_dues_status": org_eff_status if org_dues_enabled else None,
            "org_is_expiring_soon": org_is_expiring_soon if org_dues_enabled else False,
            "org_dues_record": _serialize_dues_record(org_dues_rec, org_eff_status, org_valid_until) if org_dues_enabled else None,
        })

    summary["total_collected_yuan"] = round(summary["total_collected_yuan"], 2)
    return {
        **cfg,
        "viewer_is_manager": is_owner_or_sa,
        "viewer_is_coach": is_coach,
        "summary": summary,
        "roster": roster,
    }


def get_org_archive_roster(
    org_id: str,
    viewer_uid: str,
    status_filter: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Returns organization unified archive config + member profiles + unified dues status.
    - Org Owner / Org Admin / Super Admin: sees full roster with unmasked contact/size/dues info (id_card masked unless self).
    - Regular Org Member: sees only their own record.
    """
    cfg = get_org_archive_config(org_id)
    canon_viewer = LocalStore.resolve_user_id(viewer_uid)
    is_manager = _is_org_manager(org_id, viewer_uid)

    today = get_beijing_today()
    today_str = today.isoformat()
    soon_str = (today + timedelta(days=30)).isoformat()

    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        cur = conn.cursor()

        if not is_manager:
            _assert_org_member(cur, org_id, viewer_uid)

        members = _collect_org_member_entries(cur, org_id)

        org_prof_rows = cur.execute(
            "SELECT * FROM org_member_archives WHERE org_id = ?",
            (org_id,),
        ).fetchall()
        org_archive_map = {LocalStore.resolve_user_id(r["user_id"]): dict(r) for r in org_prof_rows}

        sub_prof_rows = cur.execute(
            """
            SELECT cmp.* FROM club_member_profiles cmp
            JOIN clubs c ON c.id = cmp.club_id
            WHERE c.org_id = ? AND COALESCE(c.club_type, 'regular') != 'race_squad'
            ORDER BY cmp.updated_at ASC
            """,
            (org_id,),
        ).fetchall()
        sub_fallback_map = {LocalStore.resolve_user_id(r["user_id"]): dict(r) for r in sub_prof_rows}

        latest_dues_map = _collect_latest_dues_map(cur, "org_dues_records", "org_id", org_id)

    roster = []
    summary = {
        "total_members": len(members),
        "archive_completed_count": 0,
        "paid_count": 0,
        "pending_review_count": 0,
        "unpaid_count": 0,
        "expiring_soon_count": 0,
        "expired_count": 0,
        "total_collected_yuan": 0.0,
    }

    for m in members:
        uid = m["user_id"]
        is_self = uid == canon_viewer
        merged_org = _merge_archive_rows(
            org_archive_map.get(uid),
            _build_org_member_archive_fallback(m.get("org_member_row")),
            sub_fallback_map.get(uid),
        )
        has_archive = _has_archive_data(merged_org)

        prefill_row = merged_org
        dues_rec = latest_dues_map.get(uid)
        eff_status = _effective_dues_status(dues_rec, today_str)
        valid_until = str((dues_rec or {}).get("valid_until") or "")[:10]
        is_expiring_soon = bool(eff_status == "paid" and valid_until and today_str <= valid_until <= soon_str)

        if has_archive:
            summary["archive_completed_count"] += 1
        if eff_status == "paid":
            summary["paid_count"] += 1
            summary["total_collected_yuan"] += float((dues_rec or {}).get("amount_yuan") or 0.0)
            if is_expiring_soon:
                summary["expiring_soon_count"] += 1
        elif eff_status == "pending_review":
            summary["pending_review_count"] += 1
        elif eff_status == "expired":
            summary["expired_count"] += 1
        else:
            summary["unpaid_count"] += 1

        if not is_manager and not is_self:
            continue
        if status_filter:
            sf = status_filter.strip().lower()
            if sf == "expiring_soon" and not is_expiring_soon:
                continue
            if sf in ("paid", "pending_review", "unpaid", "expired", "rejected") and eff_status != sf:
                continue

        mask_sensitive = not (is_manager or is_self)
        decrypted = _decrypt_archive_row(prefill_row, mask_sensitive=mask_sensitive)
        if not is_self:
            if decrypted.get("id_card"):
                decrypted["id_card"] = mask_id_card(decrypted["id_card"])
            if decrypted.get("passport_number"):
                decrypted["passport_number"] = mask_passport(decrypted["passport_number"])

        roster.append({
            "user_id": uid,
            "display_name": m.get("display_name") or "跑友",
            "avatar_url": m.get("avatar_url") or "",
            "role": m.get("role") or "member",
            "class_name": m.get("class_name") or "",
            "sub_clubs": m.get("sub_clubs") or [],
            "archive_completed": has_archive,
            "archive": decrypted,
            "dues_status": eff_status,
            "is_expiring_soon": is_expiring_soon,
            "dues_record": _serialize_dues_record(dues_rec, eff_status, valid_until),
        })

    summary["total_collected_yuan"] = round(summary["total_collected_yuan"], 2)
    return {
        **cfg,
        "viewer_is_manager": is_manager,
        "viewer_is_coach": False,
        "summary": summary,
        "roster": roster,
    }


def submit_club_dues_proof(
    club_id: str,
    user_id: str,
    *,
    proof_image_url: str,
    amount_yuan: Optional[float] = None,
    period_label: Optional[str] = None,
    payer_note: Optional[str] = None,
) -> Dict[str, Any]:
    """Member submits a payment proof screenshot after paying directly to the club."""
    cfg = get_club_archive_config(club_id)
    dues_cfg = cfg["dues_config"]
    clean_proof = str(proof_image_url or "").strip()
    if not clean_proof:
        raise ValueError("请先上传转账或扫码付款凭证截图")

    eff_amount = float(amount_yuan) if amount_yuan is not None else float(dues_cfg.get("amount_yuan") or 0.0)
    eff_period = str(period_label or dues_cfg.get("period_label") or "年度会费").strip()
    now_iso = get_beijing_iso()
    rec_id = f"dues_{uuid.uuid4().hex[:16]}"

    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        cur = conn.cursor()
        canon_uid = _assert_active_club_member(cur, club_id, user_id)

        prof_row = cur.execute("SELECT display_name FROM profiles WHERE id = ? LIMIT 1", (canon_uid,)).fetchone()
        runner_name = (prof_row["display_name"] if prof_row and prof_row["display_name"] else None) or "跑友"
        club_row = cur.execute("SELECT name, owner_id FROM clubs WHERE id = ? LIMIT 1", (club_id,)).fetchone()
        club_name = (club_row["name"] if club_row else None) or "跑团"
        owner_id = club_row["owner_id"] if club_row else None

        cur.execute(
            """
            INSERT INTO club_dues_records (
                id, club_id, user_id, period_label, amount_yuan, status,
                proof_image_url, payer_note, submitted_at, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, 'pending_review', ?, ?, ?, ?, ?)
            """,
            (
                rec_id,
                club_id,
                canon_uid,
                eff_period,
                eff_amount,
                clean_proof,
                str(payer_note or "").strip(),
                now_iso,
                now_iso,
                now_iso,
            ),
        )
        conn.commit()

    if owner_id and LocalStore.resolve_user_id(owner_id) != canon_uid:
        try:
            LocalStore.create_system_notification(
                user_id=owner_id,
                title=f"💰 会费待核销：{runner_name} 提交了【{club_name}】缴费凭证",
                content=f"队员【{runner_name}】已提交「{eff_period}」（¥{eff_amount:g}）付款凭证截图，请前往跑团「档案与会费」核销确认。",
                activity_id=f"club_dues_submit:{club_id}:{rec_id}",
                notif_type="club_dues_pending",
            )
        except Exception:
            pass

    return {
        "id": rec_id,
        "club_id": club_id,
        "user_id": canon_uid,
        "period_label": eff_period,
        "amount_yuan": eff_amount,
        "status": "pending_review",
        "proof_image_url": clean_proof,
        "payer_note": str(payer_note or "").strip(),
        "submitted_at": now_iso,
    }


def verify_club_dues_record(
    club_id: str,
    record_id: str,
    operator_uid: str,
    *,
    action: str,
    verify_note: Optional[str] = None,
    valid_until: Optional[str] = None,
) -> Dict[str, Any]:
    """Club Owner or Super Admin approves or rejects a submitted dues payment proof."""
    if not (LocalStore.is_club_owner(club_id, operator_uid) or LocalStore.is_super_admin(operator_uid)):
        raise PermissionError("只有跑团团长或平台超级管理员有权核销会费")
    clean_act = str(action or "").strip().lower()
    if clean_act not in ("approve", "reject"):
        raise ValueError("核销动作仅支持 approve 或 reject")

    cfg = get_club_archive_config(club_id)
    dues_cfg = cfg.get("dues_config") or {}
    now_iso = get_beijing_iso()
    canon_op = LocalStore.resolve_user_id(operator_uid)

    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        cur = conn.cursor()
        row = cur.execute(
            "SELECT * FROM club_dues_records WHERE id = ? AND club_id = ? LIMIT 1",
            (record_id, club_id),
        ).fetchone()
        if not row:
            raise ValueError("未找到对应的会费提交记录")
        rec = dict(row)
        new_status = "paid" if clean_act == "approve" else "rejected"
        eff_valid_until = (
            _resolve_dues_valid_until(dues_cfg, valid_until)
            if clean_act == "approve"
            else (rec.get("valid_until") or "")
        )
        cur.execute(
            """
            UPDATE club_dues_records
            SET status = ?, verified_by = ?, verified_at = ?, verify_note = ?, valid_until = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                new_status,
                canon_op,
                now_iso,
                str(verify_note or "").strip(),
                eff_valid_until,
                now_iso,
                record_id,
            ),
        )
        conn.commit()

    try:
        club_name = cfg.get("club_name") or "跑团"
        if clean_act == "approve":
            LocalStore.create_system_notification(
                user_id=rec["user_id"],
                title=f"✅ 【{club_name}】会费核销通过",
                content=f"您提交的「{rec.get('period_label') or '跑团会费'}」（¥{float(rec.get('amount_yuan') or 0):g}）已核销确认，有效期至 {eff_valid_until}。",
                activity_id=f"club_dues_verified:{club_id}:{record_id}",
                notif_type="club_dues_verified",
            )
        else:
            reason_txt = f"原因：{verify_note}" if verify_note else "请核对付款信息后重新上传凭证。"
            LocalStore.create_system_notification(
                user_id=rec["user_id"],
                title=f"⚠️ 【{club_name}】会费凭证未通过核销",
                content=f"您提交的「{rec.get('period_label') or '跑团会费'}」凭证暂未通过确认。{reason_txt}",
                activity_id=f"club_dues_rejected:{club_id}:{record_id}",
                notif_type="club_dues_rejected",
            )
    except Exception:
        pass

    return {
        "id": record_id,
        "club_id": club_id,
        "user_id": rec["user_id"],
        "status": new_status,
        "valid_until": eff_valid_until,
        "verified_by": canon_op,
        "verified_at": now_iso,
        "verify_note": str(verify_note or "").strip(),
    }


def manual_mark_club_dues_paid(
    club_id: str,
    target_user_id: str,
    operator_uid: str,
    *,
    amount_yuan: Optional[float] = None,
    period_label: Optional[str] = None,
    valid_until: Optional[str] = None,
    note: Optional[str] = None,
) -> Dict[str, Any]:
    """Allows Club Owner or Super Admin to manually mark an offline-paid member as paid."""
    if not (LocalStore.is_club_owner(club_id, operator_uid) or LocalStore.is_super_admin(operator_uid)):
        raise PermissionError("只有跑团团长或平台超级管理员有权手动标记会费已缴")
    cfg = get_club_archive_config(club_id)
    dues_cfg = cfg["dues_config"]
    eff_amount = float(amount_yuan) if amount_yuan is not None else float(dues_cfg.get("amount_yuan") or 0.0)
    eff_period = str(period_label or dues_cfg.get("period_label") or "年度会费").strip()
    eff_valid_until = _resolve_dues_valid_until(dues_cfg, valid_until)
    now_iso = get_beijing_iso()
    canon_target = LocalStore.resolve_user_id(target_user_id)
    canon_op = LocalStore.resolve_user_id(operator_uid)
    rec_id = f"dues_{uuid.uuid4().hex[:16]}"

    with local_store.db_connect() as conn:
        _ensure_schema(conn)
        cur = conn.cursor()
        _assert_active_club_member(cur, club_id, canon_target)
        cur.execute(
            """
            INSERT INTO club_dues_records (
                id, club_id, user_id, period_label, amount_yuan, status,
                proof_image_url, payer_note, submitted_at, verified_by, verified_at,
                verify_note, valid_until, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, 'paid', '', ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                rec_id,
                club_id,
                canon_target,
                eff_period,
                eff_amount,
                "团长手动登记已缴",
                now_iso,
                canon_op,
                now_iso,
                str(note or "线下收款已确认").strip(),
                eff_valid_until,
                now_iso,
                now_iso,
            ),
        )
        conn.commit()

    return {
        "id": rec_id,
        "club_id": club_id,
        "user_id": canon_target,
        "period_label": eff_period,
        "amount_yuan": eff_amount,
        "status": "paid",
        "valid_until": eff_valid_until,
        "verified_by": canon_op,
        "verified_at": now_iso,
    }


def remind_unpaid_club_dues(club_id: str, operator_uid: str) -> Dict[str, Any]:
    """Sends an in-app dues reminder notification to all unpaid or expired members."""
    if not (LocalStore.is_club_owner(club_id, operator_uid) or LocalStore.is_super_admin(operator_uid)):
        raise PermissionError("只有跑团团长或平台超级管理员有权发送会费提醒")
    data = get_club_archive_roster(club_id, operator_uid)
    club_name = data.get("club_name") or "跑团"
    dues_cfg = data.get("dues_config") or {}
    amount = float(dues_cfg.get("amount_yuan") or 0.0)
    period = dues_cfg.get("period_label") or "本周期会费"
    reminded_uids: List[str] = []
    for item in data.get("roster") or []:
        if item.get("dues_status") in ("unpaid", "expired", "rejected") or item.get("is_expiring_soon"):
            uid = item["user_id"]
            try:
                LocalStore.create_system_notification(
                    user_id=uid,
                    title=f"💳 【{club_name}】会费续费提醒",
                    content=f"请及时前往跑团「档案与会费」完成{period}（¥{amount:g}）登记并上传付款凭证。",
                    activity_id=f"club_dues_remind:{club_id}:{get_beijing_today().isoformat()}",
                    notif_type="club_dues_remind",
                )
                reminded_uids.append(uid)
            except Exception:
                pass
    return {"club_id": club_id, "reminded_count": len(reminded_uids), "reminded_uids": reminded_uids}


def export_club_archive_csv(club_id: str, operator_uid: str) -> str:
    """Exports unmasked club archive + dues ledger as UTF-8 BOM CSV for Club Owner / Super Admin."""
    if not (LocalStore.is_club_owner(club_id, operator_uid) or LocalStore.is_super_admin(operator_uid)):
        raise PermissionError("只有跑团团长或平台超级管理员有权导出跑团档案台账")
    data = get_club_archive_roster(club_id, operator_uid)
    org_dues_enabled = bool((data.get("org_unified_dues") or {}).get("enabled"))
    buf = io.StringIO()
    writer = csv.writer(buf)
    header = [
        "跑团名称",
        "昵称",
        "真实姓名",
        "性别",
        "出生日期",
        "手机号",
        "身份证号",
        "护照号",
        "紧急联系人姓名",
        "紧急联系人电话",
        "队服尺码",
        "跑鞋尺码",
        "全马PB",
        "健康承诺",
        "承诺书签署时间",
        "主跑团成员",
        "本团另收费状态" if org_dues_enabled else "会费状态",
        "本团另收费周期" if org_dues_enabled else "缴费周期",
        "本团另收费金额(元)" if org_dues_enabled else "缴费金额(元)",
        "本团另收费有效期至" if org_dues_enabled else "有效期至",
        "本团另收费核销备注" if org_dues_enabled else "核销备注",
    ]
    if org_dues_enabled:
        header.extend(["大群统一会费状态", "大群会费有效期至"])
    writer.writerow(header)
    status_cn = {
        "paid": "已缴费",
        "pending_review": "待核销",
        "unpaid": "未缴费",
        "expired": "已过期",
        "rejected": "已驳回",
    }
    club_name = data.get("club_name") or club_id
    for item in data.get("roster") or []:
        arch = item.get("archive") or {}
        dues = item.get("dues_record") or {}
        st = item.get("dues_status") or "unpaid"
        row_vals = [
            club_name,
            item.get("display_name") or "",
            arch.get("real_name") or "",
            "女" if arch.get("gender") == "female" else ("男" if arch.get("gender") == "male" else ""),
            arch.get("date_of_birth") or "",
            arch.get("phone") or "",
            arch.get("id_card") or "",
            arch.get("passport_number") or "",
            arch.get("emergency_contact_name") or "",
            arch.get("emergency_contact_phone") or "",
            arch.get("clothing_size") or "",
            arch.get("shoe_size") or "",
            arch.get("marathon_pb") or "",
            "已签署" if arch.get("health_declaration") else "未签署",
            arch.get("health_declaration_signed_at") or "",
            "是" if item.get("is_primary_member") else "否",
            status_cn.get(st, st),
            dues.get("period_label") or "",
            dues.get("amount_yuan") if dues else "",
            dues.get("valid_until") or "",
            dues.get("verify_note") or "",
        ]
        if org_dues_enabled:
            ost = item.get("org_dues_status") or "unpaid"
            odues = item.get("org_dues_record") or {}
            row_vals.extend([status_cn.get(ost, ost), odues.get("valid_until") or ""])
        writer.writerow(row_vals)
    return "\ufeff" + buf.getvalue()


def submit_org_dues_proof(
    org_id: str,
    user_id: str,
    *,
    proof_image_url: str,
    amount_yuan: Optional[float] = None,
    period_label: Optional[str] = None,
    payer_note: Optional[str] = None,
) -> Dict[str, Any]:
    """Organization member submits a payment proof screenshot for unified organization dues."""
    cfg = get_org_archive_config(org_id)
    dues_cfg = cfg["dues_config"]
    clean_proof = str(proof_image_url or "").strip()
    if not clean_proof:
        raise ValueError("请先上传转账或扫码付款凭证截图")

    eff_amount = float(amount_yuan) if amount_yuan is not None else float(dues_cfg.get("amount_yuan") or 0.0)
    eff_period = str(period_label or dues_cfg.get("period_label") or "大群年度会费").strip()
    now_iso = get_beijing_iso()
    rec_id = f"odues_{uuid.uuid4().hex[:16]}"
    notify_uids: List[str] = []

    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        cur = conn.cursor()
        canon_uid = _assert_org_member(cur, org_id, user_id)

        prof_row = cur.execute("SELECT display_name FROM profiles WHERE id = ? LIMIT 1", (canon_uid,)).fetchone()
        runner_name = (prof_row["display_name"] if prof_row and prof_row["display_name"] else None) or "跑友"
        org_row = cur.execute("SELECT name, owner_id FROM organizations WHERE id = ? LIMIT 1", (org_id,)).fetchone()
        org_name = (org_row["name"] if org_row else None) or "大群"
        if org_row and org_row["owner_id"]:
            notify_uids.append(LocalStore.resolve_user_id(org_row["owner_id"]))
        admin_rows = cur.execute(
            "SELECT user_id FROM organization_members WHERE org_id = ? AND role IN ('owner', 'admin')",
            (org_id,),
        ).fetchall()
        for ar in admin_rows:
            au = LocalStore.resolve_user_id(ar["user_id"])
            if au not in notify_uids:
                notify_uids.append(au)

        cur.execute(
            """
            INSERT INTO org_dues_records (
                id, org_id, user_id, period_label, amount_yuan, status,
                proof_image_url, payer_note, submitted_at, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, 'pending_review', ?, ?, ?, ?, ?)
            """,
            (
                rec_id,
                org_id,
                canon_uid,
                eff_period,
                eff_amount,
                clean_proof,
                str(payer_note or "").strip(),
                now_iso,
                now_iso,
                now_iso,
            ),
        )
        conn.commit()

    for n_uid in notify_uids:
        if n_uid and n_uid != canon_uid:
            try:
                LocalStore.create_system_notification(
                    user_id=n_uid,
                    title=f"💰 大群会费待核销：{runner_name} 提交了【{org_name}】缴费凭证",
                    content=f"跑友【{runner_name}】已提交「{eff_period}」（¥{eff_amount:g}）大群统一会费凭证，请前往大群「统一档案与会费」核销确认。",
                    activity_id=f"org_dues_submit:{org_id}:{rec_id}",
                    notif_type="org_dues_pending",
                )
            except Exception:
                pass

    return {
        "id": rec_id,
        "org_id": org_id,
        "user_id": canon_uid,
        "period_label": eff_period,
        "amount_yuan": eff_amount,
        "status": "pending_review",
        "proof_image_url": clean_proof,
        "payer_note": str(payer_note or "").strip(),
        "submitted_at": now_iso,
    }


def verify_org_dues_record(
    org_id: str,
    record_id: str,
    operator_uid: str,
    *,
    action: str,
    verify_note: Optional[str] = None,
    valid_until: Optional[str] = None,
) -> Dict[str, Any]:
    """Org Admin / Owner / Super Admin approves or rejects an organization dues proof."""
    if not _is_org_manager(org_id, operator_uid):
        raise PermissionError("只有大群主理人、大群管理员或平台超级管理员有权核销大群会费")
    clean_act = str(action or "").strip().lower()
    if clean_act not in ("approve", "reject"):
        raise ValueError("核销动作仅支持 approve 或 reject")

    cfg = get_org_archive_config(org_id)
    dues_cfg = cfg.get("dues_config") or {}
    now_iso = get_beijing_iso()
    canon_op = LocalStore.resolve_user_id(operator_uid)

    with local_store.db_connect() as conn:
        conn.row_factory = sqlite3.Row
        _ensure_schema(conn)
        cur = conn.cursor()
        row = cur.execute(
            "SELECT * FROM org_dues_records WHERE id = ? AND org_id = ? LIMIT 1",
            (record_id, org_id),
        ).fetchone()
        if not row:
            raise ValueError("未找到对应的大群会费提交记录")
        rec = dict(row)
        new_status = "paid" if clean_act == "approve" else "rejected"
        eff_valid_until = (
            _resolve_dues_valid_until(dues_cfg, valid_until)
            if clean_act == "approve"
            else (rec.get("valid_until") or "")
        )
        cur.execute(
            """
            UPDATE org_dues_records
            SET status = ?, verified_by = ?, verified_at = ?, verify_note = ?, valid_until = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                new_status,
                canon_op,
                now_iso,
                str(verify_note or "").strip(),
                eff_valid_until,
                now_iso,
                record_id,
            ),
        )
        conn.commit()

    try:
        org_name = cfg.get("org_name") or "大群"
        if clean_act == "approve":
            LocalStore.create_system_notification(
                user_id=rec["user_id"],
                title=f"✅ 【{org_name}】大群统一会费核销通过",
                content=f"您提交的「{rec.get('period_label') or '大群会费'}」（¥{float(rec.get('amount_yuan') or 0):g}）已核销确认，有效期至 {eff_valid_until}。",
                activity_id=f"org_dues_verified:{org_id}:{record_id}",
                notif_type="org_dues_verified",
            )
        else:
            reason_txt = f"原因：{verify_note}" if verify_note else "请核对付款信息后重新上传凭证。"
            LocalStore.create_system_notification(
                user_id=rec["user_id"],
                title=f"⚠️ 【{org_name}】大群统一会费凭证未通过核销",
                content=f"您提交的「{rec.get('period_label') or '大群会费'}」凭证暂未通过确认。{reason_txt}",
                activity_id=f"org_dues_rejected:{org_id}:{record_id}",
                notif_type="org_dues_rejected",
            )
    except Exception:
        pass

    return {
        "id": record_id,
        "org_id": org_id,
        "user_id": rec["user_id"],
        "status": new_status,
        "valid_until": eff_valid_until,
        "verified_by": canon_op,
        "verified_at": now_iso,
        "verify_note": str(verify_note or "").strip(),
    }


def manual_mark_org_dues_paid(
    org_id: str,
    target_user_id: str,
    operator_uid: str,
    *,
    amount_yuan: Optional[float] = None,
    period_label: Optional[str] = None,
    valid_until: Optional[str] = None,
    note: Optional[str] = None,
) -> Dict[str, Any]:
    """Allows Org Admin / Owner / Super Admin to manually mark a runner as paid for unified Org dues."""
    if not _is_org_manager(org_id, operator_uid):
        raise PermissionError("只有大群主理人、大群管理员或平台超级管理员有权手动标记大群会费已缴")
    cfg = get_org_archive_config(org_id)
    dues_cfg = cfg["dues_config"]
    eff_amount = float(amount_yuan) if amount_yuan is not None else float(dues_cfg.get("amount_yuan") or 0.0)
    eff_period = str(period_label or dues_cfg.get("period_label") or "大群年度会费").strip()
    eff_valid_until = _resolve_dues_valid_until(dues_cfg, valid_until)
    now_iso = get_beijing_iso()
    canon_target = LocalStore.resolve_user_id(target_user_id)
    canon_op = LocalStore.resolve_user_id(operator_uid)
    rec_id = f"odues_{uuid.uuid4().hex[:16]}"

    with local_store.db_connect() as conn:
        _ensure_schema(conn)
        cur = conn.cursor()
        _assert_org_member(cur, org_id, canon_target)
        cur.execute(
            """
            INSERT INTO org_dues_records (
                id, org_id, user_id, period_label, amount_yuan, status,
                proof_image_url, payer_note, submitted_at, verified_by, verified_at,
                verify_note, valid_until, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, 'paid', '', ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                rec_id,
                org_id,
                canon_target,
                eff_period,
                eff_amount,
                "大群管理员手动登记已缴",
                now_iso,
                canon_op,
                now_iso,
                str(note or "线下收款已确认").strip(),
                eff_valid_until,
                now_iso,
                now_iso,
            ),
        )
        conn.commit()

    return {
        "id": rec_id,
        "org_id": org_id,
        "user_id": canon_target,
        "period_label": eff_period,
        "amount_yuan": eff_amount,
        "status": "paid",
        "valid_until": eff_valid_until,
        "verified_by": canon_op,
        "verified_at": now_iso,
    }


def remind_unpaid_org_dues(org_id: str, operator_uid: str) -> Dict[str, Any]:
    """Sends an in-app unified dues reminder notification to all unpaid or expired org members."""
    if not _is_org_manager(org_id, operator_uid):
        raise PermissionError("只有大群主理人、大群管理员或平台超级管理员有权发送大群会费提醒")
    data = get_org_archive_roster(org_id, operator_uid)
    org_name = data.get("org_name") or "大群"
    dues_cfg = data.get("dues_config") or {}
    amount = float(dues_cfg.get("amount_yuan") or 0.0)
    period = dues_cfg.get("period_label") or "本周期会费"
    reminded_uids: List[str] = []
    for item in data.get("roster") or []:
        if item.get("dues_status") in ("unpaid", "expired", "rejected") or item.get("is_expiring_soon"):
            uid = item["user_id"]
            try:
                LocalStore.create_system_notification(
                    user_id=uid,
                    title=f"💳 【{org_name}】大群统一会费续费提醒",
                    content=f"请及时前往大群「统一档案与会费」或所属分跑团会费入口完成{period}（¥{amount:g}）登记并上传付款凭证。",
                    activity_id=f"org_dues_remind:{org_id}:{get_beijing_today().isoformat()}",
                    notif_type="org_dues_remind",
                )
                reminded_uids.append(uid)
            except Exception:
                pass
    return {"org_id": org_id, "reminded_count": len(reminded_uids), "reminded_uids": reminded_uids}


def export_org_archive_csv(org_id: str, operator_uid: str) -> str:
    """Exports unmasked unified org archive + dues ledger as UTF-8 BOM CSV for Org Managers."""
    if not _is_org_manager(org_id, operator_uid):
        raise PermissionError("只有大群主理人、大群管理员或平台超级管理员有权导出大群统一档案台账")
    data = get_org_archive_roster(org_id, operator_uid)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "大群名称",
        "所属分跑团",
        "班级",
        "昵称",
        "真实姓名",
        "性别",
        "出生日期",
        "手机号",
        "身份证号",
        "护照号",
        "紧急联系人姓名",
        "紧急联系人电话",
        "队服尺码",
        "跑鞋尺码",
        "全马PB",
        "健康承诺",
        "承诺书签署时间",
        "大群会费状态",
        "缴费周期",
        "缴费金额(元)",
        "有效期至",
        "核销备注",
    ])
    status_cn = {
        "paid": "已缴费",
        "pending_review": "待核销",
        "unpaid": "未缴费",
        "expired": "已过期",
        "rejected": "已驳回",
    }
    org_name = data.get("org_name") or org_id
    for item in data.get("roster") or []:
        arch = item.get("archive") or {}
        dues = item.get("dues_record") or {}
        st = item.get("dues_status") or "unpaid"
        writer.writerow([
            org_name,
            " / ".join(item.get("sub_clubs") or []) or "暂未分团",
            item.get("class_name") or "",
            item.get("display_name") or "",
            arch.get("real_name") or "",
            "女" if arch.get("gender") == "female" else ("男" if arch.get("gender") == "male" else ""),
            arch.get("date_of_birth") or "",
            arch.get("phone") or "",
            arch.get("id_card") or "",
            arch.get("passport_number") or "",
            arch.get("emergency_contact_name") or "",
            arch.get("emergency_contact_phone") or "",
            arch.get("clothing_size") or "",
            arch.get("shoe_size") or "",
            arch.get("marathon_pb") or "",
            "已签署" if arch.get("health_declaration") else "未签署",
            arch.get("health_declaration_signed_at") or "",
            status_cn.get(st, st),
            dues.get("period_label") or "",
            dues.get("amount_yuan") if dues else "",
            dues.get("valid_until") or "",
            dues.get("verify_note") or "",
        ])
    return "\ufeff" + buf.getvalue()
