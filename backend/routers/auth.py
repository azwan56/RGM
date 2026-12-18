from fastapi import APIRouter, HTTPException, BackgroundTasks, Request, Header
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from typing import Optional, Dict, Any, Tuple
import os
import hashlib
import hmac
import logging
from config import settings, is_solo_registration_paused
from db import supabase_admin
from utils.encryption import encrypt_string, decrypt_string
from utils.garmin_adapter import GarminAdapter, HAS_GARMINCONNECT, remove_cached_garmin_tokens
from utils.coros_adapter import CorosAdapter, remove_cached_coros_tokens
from utils.security import hash_password, verify_password
from utils.wechat import wechat_client

logger = logging.getLogger("router_auth")
router = APIRouter()

# ── Request Models ────────────────────────────────────────────────────────────

class WeChatMiniAppLoginRequest(BaseModel):
    code: str
    client_uuid: Optional[str] = None
    phone_code: Optional[str] = None
    nick_name: Optional[str] = None
    avatar_url: Optional[str] = None
    inviter_uid: Optional[str] = None
    check_only: Optional[bool] = False
    invite_club_id: Optional[str] = None
    invite_code: Optional[str] = None
    invite_org_id: Optional[str] = None
    invite_event_id: Optional[str] = None
    targeted_invite_token: Optional[str] = None

class WeChatAppLoginRequest(BaseModel):
    code: Optional[str] = None
    unionid: Optional[str] = None
    openid: Optional[str] = None
    access_token: Optional[str] = None
    nick_name: Optional[str] = None
    avatar_url: Optional[str] = None
    client_uuid: Optional[str] = None
    inviter_uid: Optional[str] = None

class AppleLoginRequest(BaseModel):
    apple_user_id: str
    identity_token: Optional[str] = None
    email: Optional[str] = None
    full_name: Optional[str] = None
    client_uuid: Optional[str] = None

class WeChatConfirmLoginRequest(BaseModel):
    uid: Optional[str] = None
    wechat_id: Optional[str] = None
    agree_terms: bool = True

class EmailSignUpRequest(BaseModel):
    email: str
    password: str
    display_name: Optional[str] = None
    invite_code: Optional[str] = None

class EmailLoginRequest(BaseModel):
    email: str
    password: str

class GarminBindRequest(BaseModel):
    uid: str
    email: str
    password: str
    domain: str = "garmin.cn" # "garmin.cn" or "garmin.com"
    mfa_code: Optional[str] = None
    inviter_uid: Optional[str] = None

class GarminUnbindRequest(BaseModel):
    uid: str

class CorosBindRequest(BaseModel):
    uid: str
    account: str
    password: Optional[str] = ""
    domain: str = "teamcnapi.coros.com" # "teamcnapi.coros.com" or "teamapi.coros.com"
    code: Optional[str] = None
    mfa_code: Optional[str] = None
    inviter_uid: Optional[str] = None

class CorosUnbindRequest(BaseModel):
    uid: str

class DeviceLoginRequest(BaseModel):
    brand: str = "garmin" # "garmin" or "coros"
    account: str
    password: str
    domain: Optional[str] = None
    mfa_code: Optional[str] = None
    client_uuid: Optional[str] = None
    code: Optional[str] = None
    uid: Optional[str] = None

class SwitchAccountRequest(BaseModel):
    target_uid: str
    client_uuid: Optional[str] = None
    code: Optional[str] = None

import threading
import time as _auth_time
from utils.security import (
    is_strict_auth_mode,
    get_client_ip,
    enforce_rate_limit,
    verify_apple_identity_token,
)

PENDING_MFA_ADAPTERS: Dict[str, Any] = {}
PENDING_COROS_2FA_ADAPTERS: Dict[str, Any] = {}
_PENDING_LOCK = threading.Lock()
_PENDING_TTL_SECONDS = 300
_PENDING_MAX_ENTRIES = 256
_GARMIN_BIND_LOCKS: Dict[str, threading.Lock] = {}


def _set_pending_adapter(store: Dict[str, Any], key: str, adapter: Any) -> None:
    now = _auth_time.time()
    with _PENDING_LOCK:
        expired = [
            k
            for k, v in list(store.items())
            if isinstance(v, dict) and float(v.get("expires_at") or 0.0) <= now
        ]
        for k in expired:
            store.pop(k, None)
        while len(store) >= _PENDING_MAX_ENTRIES:
            oldest_key = next(iter(store))
            store.pop(oldest_key, None)
        store[key] = {
            "adapter": adapter,
            "created_at": now,
            "expires_at": now + _PENDING_TTL_SECONDS,
        }


def _get_pending_adapter_entry(store: Dict[str, Any], key: str) -> Optional[Dict[str, Any]]:
    now = _auth_time.time()
    with _PENDING_LOCK:
        entry = store.get(key)
        if not entry:
            return None
        if isinstance(entry, dict) and "adapter" in entry:
            if float(entry.get("expires_at") or 0.0) <= now:
                store.pop(key, None)
                return None
            return dict(entry)
        return {"adapter": entry, "created_at": 0.0, "expires_at": now + _PENDING_TTL_SECONDS}


def _get_pending_adapter(store: Dict[str, Any], key: str) -> Any:
    entry = _get_pending_adapter_entry(store, key)
    return entry.get("adapter") if entry else None


def _get_garmin_bind_lock(email_key: str) -> threading.Lock:
    with _PENDING_LOCK:
        lock = _GARMIN_BIND_LOCKS.get(email_key)
        if lock is None:
            if len(_GARMIN_BIND_LOCKS) >= _PENDING_MAX_ENTRIES:
                for k in list(_GARMIN_BIND_LOCKS.keys()):
                    cand = _GARMIN_BIND_LOCKS[k]
                    if not cand.locked():
                        _GARMIN_BIND_LOCKS.pop(k, None)
                        break
            lock = threading.Lock()
            _GARMIN_BIND_LOCKS[email_key] = lock
        return lock


def _find_recent_pending_mfa(
    email_key: str,
    primary_domain: str,
    alt_domain: str,
    password: str,
    max_age_sec: float = 20.0,
) -> Optional[Tuple[Any, str]]:
    now = _auth_time.time()
    for dom in (primary_domain, alt_domain):
        entry = _get_pending_adapter_entry(PENDING_MFA_ADAPTERS, f"{email_key}::{dom}")
        if not entry:
            continue
        adapter = entry.get("adapter")
        created_at = float(entry.get("created_at") or 0.0)
        if (
            adapter
            and getattr(adapter, "client", None)
            and getattr(adapter, "password", None) == password
            and (now - created_at) < max_age_sec
        ):
            resolved_dom = getattr(adapter, "domain", None) or dom
            return adapter, resolved_dom
    return None


def _can_skip_garmin_relogin(
    existing_p: Optional[Dict[str, Any]],
    account: str,
    password: str,
    domain: str,
    for_device_login: bool = False,
) -> bool:
    if not existing_p or not account or not password:
        return False
    saved_pwd = decrypt_string(existing_p.get("garmin_encrypted_password", ""))
    if not saved_pwd or not hmac.compare_digest(saved_pwd.encode("utf-8"), password.encode("utf-8")):
        return False
    if for_device_login:
        return bool(existing_p.get("garmin_connected"))
    saved_dom = str(existing_p.get("garmin_domain") or "garmin.cn").lower().strip()
    saved_dom = "garmin.com" if ("garmin.com" in saved_dom or saved_dom in ("global", "us")) else "garmin.cn"
    if saved_dom != domain:
        return False
    probe = GarminAdapter(email=account, password=password, domain=domain)
    if not os.path.exists(probe.token_path):
        return False
    if os.path.exists(probe.auth_blocked_path):
        return False
    return True


def _pop_pending_adapter(store: Dict[str, Any], key: str) -> Any:
    now = _auth_time.time()
    with _PENDING_LOCK:
        entry = store.pop(key, None)
        if not entry:
            return None
        if isinstance(entry, dict) and "adapter" in entry:
            if float(entry.get("expires_at") or 0.0) <= now:
                return None
            return entry.get("adapter")
        return entry


def _verify_watch_bind_caller(http_req: Optional[Request], target_uid: Optional[str]) -> str:
    from utils.local_store import LocalStore

    clean_uid = (target_uid or "").strip()
    if not clean_uid:
        raise HTTPException(status_code=400, detail="缺少用户标识")

    token_uid = getattr(getattr(http_req, "state", None), "user_id", None) if http_req is not None else None
    if token_uid:
        if LocalStore.is_super_admin(token_uid):
            return clean_uid
        if LocalStore.resolve_user_id(token_uid) == LocalStore.resolve_user_id(clean_uid):
            return clean_uid
        caller_p = LocalStore.get_profile(token_uid) or {}
        target_p = LocalStore.get_profile(clean_uid) or {}
        c_oid = (caller_p.get("wechat_openid") or "").strip()
        t_oid = (target_p.get("wechat_openid") or "").strip()
        if c_oid and t_oid and c_oid == t_oid:
            return clean_uid
        raise HTTPException(status_code=403, detail="安全拦截：无权操作其他用户的手表绑定")

    if is_strict_auth_mode():
        raise HTTPException(status_code=401, detail="安全拦截：请先登录后再绑定或解绑手表")
    return clean_uid


# ── Endpoints ─────────────────────────────────────────────────────────────────

@router.get("/registration-policy")
def get_registration_policy():
    """Returns current public registration policy for MiniProgram and Web login UI."""
    paused = is_solo_registration_paused()
    return {
        "solo_registration_paused": paused,
        "invite_only": paused,
        "policy_title": "当前仅限跑团团长 / 教练受邀入团" if paused else "开放注册中",
        "policy_message": (
            "已暂停自由跑者自主注册，请通过跑团团长或教练的邀请卡/邀请码进入万跑团并加入跑团。"
            if paused
            else ""
        ),
    }


@router.post("/email/signup")
def email_signup(request: EmailSignUpRequest, http_req: Request = None):
    """
    Email registration endpoint for Web client.
    Hashes password with PBKDF2-SHA256, persists profile in LocalStore, and returns JWT session.
    """
    enforce_rate_limit(
        "auth_signup",
        get_client_ip(http_req),
        max_calls=10,
        window_seconds=600,
        detail="注册请求过于频繁，请稍后再试",
    )
    import hashlib
    import time
    import jwt
    from datetime import datetime
    from utils.local_store import LocalStore, sqlite3, DB_PATH

    email = request.email.strip().lower()
    if "@" not in email or len(email) < 5:
        raise HTTPException(status_code=400, detail="请输入有效的邮箱地址")
    if len(request.password) < 6:
        raise HTTPException(status_code=400, detail="密码长度不能少于 6 位")

    clean_invite_code = (request.invite_code or "").strip().upper()
    invite_check = None
    if clean_invite_code:
        invite_check = LocalStore.validate_leader_invite_for_registration(invite_code=clean_invite_code)
        if not invite_check.get("allowed"):
            raise HTTPException(status_code=400, detail=invite_check.get("detail") or "无效的跑团邀请码")

    uid = "u_" + hashlib.md5(email.encode("utf-8")).hexdigest()[:12]
    display_name = (request.display_name or email.split("@")[0]).strip()

    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        existing = conn.execute(
            "SELECT id, email, garmin_email, password_hash FROM profiles WHERE id = ? OR LOWER(COALESCE(email, '')) = ? OR LOWER(COALESCE(garmin_email, '')) = ?",
            (uid, email, email),
        ).fetchone()
        if existing:
            raise HTTPException(status_code=400, detail="该邮箱已被注册或已关联运动手表，请直接登录")

    pw_hash = hash_password(request.password)
    LocalStore.upsert_profile(uid, {
        "id": uid,
        "email": email,
        "display_name": display_name,
        "password_hash": pw_hash,
        "garmin_connected": 0,
        "created_at": datetime.utcnow().isoformat() + "Z",
    })

    joined_club_id = None
    joined_club_name = ""
    if invite_check and invite_check.get("club_id"):
        try:
            jres = LocalStore.join_club_by_id(
                user_id=uid,
                club_id=invite_check["club_id"],
                privacy_consent=True,
                invite_code=clean_invite_code,
                inviter_uid=invite_check.get("inviter_uid"),
                via_invite=True,
            )
            if jres:
                joined_club_id = invite_check["club_id"]
                joined_club_name = invite_check.get("club_name") or jres.get("name") or ""
        except Exception as e:
            logger.warning(f"[email_signup] Auto-join club failed for {uid}: {e}")

    if supabase_admin:
        try:
            supabase_admin.table("profiles").upsert({
                "id": uid,
                "email": email,
                "display_name": display_name,
                "garmin_connected": False
            }).execute()
        except Exception as e:
            logger.warning(f"[auth] Supabase register fallback ({e})")

    payload = {
        "sub": uid,
        "uid": uid,
        "email": email,
        "aud": "authenticated",
        "exp": int(time.time()) + 86400 * 30,
        "iat": int(time.time()),
    }
    token = jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")

    return {
        "token": token,
        "user": {
            "id": uid,
            "email": email,
            "display_name": display_name,
            "garmin_connected": False,
            "is_coach_or_owner": LocalStore.is_user_coach_or_owner(uid),
            "is_admin": LocalStore.is_super_admin(uid),
            "joined_club_id": joined_club_id,
            "joined_club_name": joined_club_name,
        },
        "message": "注册成功"
    }

@router.post("/email/login")
def email_login(request: EmailLoginRequest, http_req: Request = None):
    """
    Email / Account login endpoint for Web client.
    Supports email, bound Garmin email/phone, bound COROS account (phone/email), or registered phone number.
    Strictly verifies PBKDF2 password_hash or bound watch password on every login.
    """
    import hashlib
    import hmac
    import time
    import jwt

    account_input = request.email.strip()
    if account_input.startswith("+86"):
        account_input = account_input[3:].lstrip("- ").strip()
    email = account_input.lower()
    pwd = (request.password or "").strip()
    if not account_input or not pwd:
        raise HTTPException(status_code=400, detail="请输入登录账号和密码")

    enforce_rate_limit(
        "auth_login",
        f"{email}:{get_client_ip(http_req)}",
        max_calls=15,
        window_seconds=300,
        detail="登录尝试过于频繁，请 5 分钟后再试",
    )

    # Also support phone@coros.com or phone@rgm.run convenience format
    alt_account = email.split("@")[0] if email.endswith(("@coros.com", "@rgm.run", "@garmin.cn")) else email

    uid = "u_" + hashlib.md5(email.encode("utf-8")).hexdigest()[:12]
    display_name = account_input.split("@")[0]
    garmin_connected = False
    coros_connected = False

    from utils.local_store import LocalStore, sqlite3, DB_PATH
    from utils.encryption import decrypt_pii, compute_phone_hmac
    local_p = LocalStore.get_profile(uid)
    if not local_p:
        try:
            with sqlite3.connect(DB_PATH) as conn:
                conn.row_factory = sqlite3.Row
                rows = conn.execute(
                    """
                    SELECT * FROM profiles
                    WHERE LOWER(COALESCE(email, '')) IN (?, ?)
                       OR LOWER(COALESCE(garmin_email, '')) IN (?, ?)
                       OR LOWER(COALESCE(coros_account, '')) IN (?, ?)
                    """,
                    (email, alt_account, email, alt_account, email, alt_account),
                ).fetchall()
                matched_row = rows[0] if rows else None
                if not matched_row:
                    hmac_a = compute_phone_hmac(account_input)
                    hmac_b = compute_phone_hmac(alt_account)
                    hmac_vals = [h for h in (hmac_a, hmac_b) if h]
                    if hmac_vals:
                        placeholders = ",".join("?" for _ in hmac_vals)
                        matched_row = conn.execute(
                            f"SELECT * FROM profiles WHERE phone_hmac IN ({placeholders}) LIMIT 1",
                            tuple(hmac_vals),
                        ).fetchone()
                if not matched_row:
                    phone_rows = conn.execute(
                        "SELECT * FROM profiles WHERE phone IS NOT NULL AND phone != '' AND (phone_hmac IS NULL OR phone_hmac = '')"
                    ).fetchall()
                    for r in phone_rows:
                        dec_phone = decrypt_pii(r["phone"] or "")
                        if dec_phone in (account_input, alt_account):
                            matched_row = r
                            try:
                                LocalStore.upsert_profile(r["id"], {"phone": dec_phone})
                            except Exception:
                                pass
                            break
                if matched_row:
                    local_p = dict(matched_row)
                    uid = local_p.get("id") or uid
        except Exception as e:
            logger.warning(f"[auth] LocalStore account lookup fallback ({e})")

    if not local_p:
        if "@" not in account_input:
            raise HTTPException(
                status_code=400,
                detail="未找到该手机号关联的跑者档案。若您使用高驰或佳明手表，请切换至「高驰 / 佳明直登」直接使用手表账号密码登录",
            )
        raise HTTPException(
            status_code=401,
            detail="该邮箱尚未注册，请先注册账号或使用「高驰 / 佳明直登」",
        )

    stored_pw_hash = local_p.get("password_hash") or ""
    saved_coros_pwd = decrypt_string(local_p.get("coros_encrypted_password") or "") if local_p.get("coros_encrypted_password") else ""
    saved_garmin_pwd = decrypt_string(local_p.get("garmin_encrypted_password") or "") if local_p.get("garmin_encrypted_password") else ""

    pwd_ok = False
    if stored_pw_hash and verify_password(pwd, stored_pw_hash):
        pwd_ok = True
    elif saved_coros_pwd and hmac.compare_digest(pwd.encode("utf-8"), saved_coros_pwd.encode("utf-8")):
        pwd_ok = True
    elif saved_garmin_pwd and hmac.compare_digest(pwd.encode("utf-8"), saved_garmin_pwd.encode("utf-8")):
        pwd_ok = True

    if not pwd_ok and local_p.get("coros_account"):
        c_dom = local_p.get("coros_domain") or "teamcnapi.coros.com"
        c_adp = CorosAdapter(account=local_p["coros_account"], password=pwd, domain=c_dom)
        if c_adp.login(force=True, trigger_2fa_sms=False):
            pwd_ok = True
            LocalStore.upsert_profile(uid, {"coros_encrypted_password": encrypt_string(pwd)})
        elif c_adp.needs_2fa:
            raise HTTPException(
                status_code=400,
                detail="该高驰账号已开启手机短信二次验证，请切换至上方「高驰 / 佳明直登」标签页完成验证码登录",
            )
    if not pwd_ok and local_p.get("garmin_email") and HAS_GARMINCONNECT:
        g_dom = local_p.get("garmin_domain") or "garmin.cn"
        g_adp = GarminAdapter(email=local_p["garmin_email"], password=pwd, domain=g_dom)
        if g_adp.login(use_token=False):
            pwd_ok = True
            LocalStore.upsert_profile(
                uid,
                {
                    "garmin_encrypted_password": encrypt_string(pwd),
                    "garmin_domain": getattr(g_adp, "domain", None) or g_dom,
                },
            )

    if not pwd_ok:
        raise HTTPException(status_code=401, detail="登录密码不正确，请核对您的账号密码或绑定的高驰/佳明密码")

    if not stored_pw_hash:
        LocalStore.upsert_profile(uid, {"password_hash": hash_password(pwd)})

    display_name = local_p.get("display_name") or display_name
    garmin_connected = bool(local_p.get("garmin_connected", False))
    coros_connected = bool(local_p.get("coros_connected", False))
    if not local_p.get("email"):
        email = local_p.get("garmin_email") or local_p.get("coros_account") or email

    payload = {
        "sub": uid,
        "uid": uid,
        "email": email,
        "aud": "authenticated",
        "exp": int(time.time()) + 86400 * 30,
        "iat": int(time.time()),
    }
    token = jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")

    return {
        "token": token,
        "user": {
            "id": uid,
            "email": email,
            "display_name": display_name,
            "avatar_url": (local_p or {}).get("avatar_url") or "",
            "garmin_connected": garmin_connected or coros_connected,
            "coros_connected": coros_connected,
            "is_coach_or_owner": LocalStore.is_user_coach_or_owner(uid),
            "is_admin": LocalStore.is_super_admin(uid),
        }
    }

@router.post("/wechat/miniapp-login")
def wechat_miniapp_login(request: WeChatMiniAppLoginRequest):
    """
    WeChat Mini Program Login.
    Resolves openid from WeChat or stable client_uuid, ensures unique user profile
    in LocalStore, auto-joins flagship club as regular member, and issues JWT token.
    """
    import hashlib
    import time
    import jwt
    from datetime import datetime
    from utils.local_store import LocalStore

    openid = None
    unionid = None
    res = wechat_client.code_to_session(request.code)
    if res and res.get("openid"):
        openid = res["openid"]
        unionid = (res.get("unionid") or "").strip() or None
    elif settings.ENVIRONMENT.lower() == "production":
        raise HTTPException(status_code=401, detail="微信登录凭证无效或已过期，请重新进入小程序重试")
    elif request.client_uuid:
        openid = f"wx_{hashlib.md5(request.client_uuid.encode('utf-8')).hexdigest()[:20]}"
    else:
        openid = f"wx_{hashlib.md5(request.code.encode('utf-8')).hexdigest()[:20]}"

    phone_number = None
    if request.phone_code:
        phone_res = wechat_client.get_phone_number(request.phone_code)
        if phone_res.get("errcode") == 0:
            phone_number = phone_res.get("phone_info", {}).get("phoneNumber")

    # 1. Lookup existing user by unionid first, then openid in LocalStore
    profile_data = LocalStore.get_profile_by_unionid(unionid) if unionid else None
    if not profile_data:
        profile_data = LocalStore.get_profile_by_openid(openid)
    is_new_user = False
    referral_recorded = False
    solo_paused = is_solo_registration_paused()
    joined_club_id = None
    joined_club_name = ""
    if profile_data:
        user_id = profile_data["id"]
        update_dict = {}
        if openid and not profile_data.get("wechat_openid"):
            update_dict["wechat_openid"] = openid
        if unionid and profile_data.get("wechat_unionid") != unionid:
            update_dict["wechat_unionid"] = unionid
        cur_name = str(profile_data.get("display_name") or "").strip()
        clean_nick = (request.nick_name or "").strip()
        if clean_nick and clean_nick not in ("微信跑者", "微信用户") and (
            cur_name in ("", "微信跑者", "微信用户", "跑者")
            or cur_name.startswith(("跑者_", "新跑友", "Apple跑者_"))
        ):
            update_dict["display_name"] = clean_nick
        clean_avatar = (request.avatar_url or "").strip()
        if clean_avatar and not clean_avatar.endswith("/logo-square.png") and (
            not profile_data.get("avatar_url") or clean_nick
        ):
            update_dict["avatar_url"] = clean_avatar
        if phone_number and not profile_data.get("phone"):
            update_dict["phone"] = phone_number
        if update_dict:
            LocalStore.upsert_profile(user_id, update_dict)
            profile_data.update(update_dict)

        # If this user was created recently or has not bound any watch yet and has no inviter yet
        if request.inviter_uid and not profile_data.get("invited_by"):
            has_any_watch = bool(
                profile_data.get("garmin_connected")
                or profile_data.get("coros_connected")
                or profile_data.get("apple_watch_connected")
                or profile_data.get("huawei_connected")
                or profile_data.get("suunto_connected")
            )
            created_at_str = profile_data.get("created_at") or ""
            within_window = False
            try:
                clean_dt = created_at_str.replace("Z", "")
                created_dt = datetime.fromisoformat(clean_dt)
                if (datetime.utcnow() - created_dt).total_seconds() < 86400 * 7:
                    within_window = True
            except Exception:
                pass
            if not has_any_watch or within_window:
                referral_recorded = LocalStore.record_referral(request.inviter_uid, user_id)
    else:
        if request.check_only:
            return {
                "found_existing": False,
                "is_new_user": True,
                "uid": None,
                "token": None,
                "solo_registration_paused": solo_paused,
            }

        has_invite_context = any([
            request.inviter_uid,
            request.invite_club_id,
            request.invite_code,
            request.invite_org_id,
            request.invite_event_id,
            request.targeted_invite_token,
        ])
        invite_check = None
        if solo_paused or has_invite_context:
            invite_check = LocalStore.validate_leader_invite_for_registration(
                inviter_uid=request.inviter_uid,
                invite_club_id=request.invite_club_id,
                invite_code=request.invite_code,
                invite_org_id=request.invite_org_id,
                invite_event_id=request.invite_event_id,
                targeted_invite_token=request.targeted_invite_token,
            )
        if solo_paused and (not invite_check or not invite_check.get("allowed")):
            return JSONResponse(
                status_code=403,
                content={
                    "code": "INVITE_ONLY_REGISTRATION",
                    "detail": (invite_check or {}).get("detail")
                    or "当前已暂停自由跑者自主注册，请通过跑团团长或教练邀请进入万跑团并加入跑团。",
                    "solo_registration_paused": True,
                },
            )

        # 2. Create brand new unique user
        is_new_user = True
        user_id = f"u_wx_{hashlib.md5(openid.encode('utf-8')).hexdigest()[:10]}"
        display_name = request.nick_name or f"跑者_{user_id[-4:]}"
        profile_data = {
            "id": user_id,
            "wechat_openid": openid,
            "wechat_unionid": unionid,
            "display_name": display_name,
            "avatar_url": request.avatar_url or "",
            "phone": phone_number,
            "garmin_connected": 0,
            "is_solo_runner": 0,
            "created_at": datetime.utcnow().isoformat() + "Z"
        }
        LocalStore.upsert_profile(user_id, profile_data)

        effective_inviter = (invite_check or {}).get("inviter_uid") or request.inviter_uid
        if effective_inviter:
            referral_recorded = LocalStore.record_referral(effective_inviter, user_id)

        target_cid = (invite_check or {}).get("club_id") if (invite_check and invite_check.get("allowed")) else None
        if target_cid:
            try:
                jres = LocalStore.join_club_by_id(
                    user_id=user_id,
                    club_id=target_cid,
                    privacy_consent=True,
                    invite_code=(invite_check or {}).get("invite_code") or request.invite_code or None,
                    inviter_uid=effective_inviter or None,
                    via_invite=True,
                )
                if jres:
                    joined_club_id = target_cid
                    joined_club_name = (invite_check or {}).get("club_name") or jres.get("name") or ""
            except Exception as join_err:
                logger.warning(f"[wechat_miniapp_login] Auto-join club {target_cid} failed for {user_id}: {join_err}")
                if solo_paused:
                    LocalStore.delete_profile(user_id)
                    return JSONResponse(
                        status_code=403,
                        content={
                            "code": "INVITE_ONLY_REGISTRATION",
                            "detail": f"无法加入受邀跑团：{join_err}",
                            "solo_registration_paused": True,
                        },
                    )

    LocalStore.bind_user_identity(user_id, "wechat_openid", openid)
    if unionid:
        LocalStore.bind_user_identity(user_id, "wechat_unionid", unionid)

    # 3. Issue standard JWT token
    payload = {
        "sub": user_id,
        "uid": user_id,
        "openid": openid,
        "aud": "authenticated",
        "exp": int(time.time()) + 86400 * 30,  # 30 days
        "iat": int(time.time()),
    }
    token = jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")

    return {
        "token": token,
        "uid": user_id,
        "openid": openid,
        "display_name": profile_data.get("display_name") or "微信跑者",
        "avatar_url": profile_data.get("avatar_url") or "",
        "garmin_connected": bool(profile_data.get("garmin_connected", False)),
        "garmin_email": profile_data.get("garmin_email") or "",
        "garmin_domain": profile_data.get("garmin_domain") or "garmin.cn",
        "coros_connected": bool(profile_data.get("coros_connected", False)),
        "coros_account": profile_data.get("coros_account") or "",
        "coros_domain": profile_data.get("coros_domain") or "teamcnapi.coros.com",
        "apple_watch_connected": bool(profile_data.get("apple_watch_connected", False)),
        "huawei_connected": bool(profile_data.get("huawei_connected", False)),
        "huawei_account": profile_data.get("huawei_account") or "",
        "suunto_connected": bool(profile_data.get("suunto_connected", False)),
        "suunto_account": profile_data.get("suunto_account") or "",
        "role": "coach" if LocalStore.is_user_coach_or_owner(user_id) else "member",
        "is_coach_or_owner": LocalStore.is_user_coach_or_owner(user_id),
        "is_admin": LocalStore.is_super_admin(user_id),
        "is_new_user": is_new_user,
        "found_existing": not is_new_user,
        "referral_recorded": referral_recorded,
        "joined_club_id": joined_club_id,
        "joined_club_name": joined_club_name,
        "solo_registration_paused": solo_paused,
    }


@router.post("/app/wechat-login")
def wechat_app_login(request: WeChatAppLoginRequest):
    """
    iOS / Android App Native WeChat Login.
    Matches user profile via wechat_unionid or openid across WeChat Mini Program and App,
    ensuring 100% data consistency.
    """
    import hashlib
    import time
    import jwt
    from datetime import datetime
    from utils.local_store import LocalStore

    is_prod = settings.ENVIRONMENT.lower() == "production"
    unionid = None if is_prod else request.unionid
    openid = None if is_prod else request.openid

    if request.code and (not openid or not unionid):
        try:
            import urllib.request
            import json
            app_id = getattr(settings, "WECHAT_APP_ID", None) or getattr(settings, "WECHAT_MINIAPP_APPID", "")
            app_secret = getattr(settings, "WECHAT_APP_SECRET", None) or getattr(settings, "WECHAT_MINIAPP_SECRET", "")
            if app_id and app_secret:
                url = f"https://api.weixin.qq.com/sns/oauth2/access_token?appid={app_id}&secret={app_secret}&code={request.code}&grant_type=authorization_code"
                req = urllib.request.Request(url, headers={"User-Agent": "RGM-Backend"})
                with urllib.request.urlopen(req, timeout=10) as resp:
                    token_data = json.loads(resp.read().decode())
                    if token_data.get("openid"):
                        openid = token_data.get("openid")
                    if token_data.get("unionid"):
                        unionid = token_data.get("unionid")
        except Exception as e:
            logger.warning(f"[wechat_app_login] code exchange notice: {e}")

    if is_prod and not openid:
        raise HTTPException(status_code=401, detail="缺少或无效的微信授权 code")
    if not unionid and not openid and not request.client_uuid:
        raise HTTPException(status_code=400, detail="缺少微信授权凭证 (openid/unionid/code)")

    profile_data = None
    # 1. First priority: match by unionid (Cross-platform unified identity between Mini Program & App)
    if unionid:
        profile_data = LocalStore.get_profile_by_unionid(unionid)

    # 2. Second priority: match by openid
    if not profile_data and openid:
        profile_data = LocalStore.get_profile_by_openid(openid)

    if profile_data:
        user_id = profile_data["id"]
        update_dict = {}
        if unionid and not profile_data.get("wechat_unionid"):
            update_dict["wechat_unionid"] = unionid
        if openid and not profile_data.get("wechat_openid"):
            update_dict["wechat_openid"] = openid
        cur_app_name = str(profile_data.get("display_name") or "").strip()
        if request.nick_name and (
            cur_app_name in ("", "微信跑者", "微信用户", "跑者")
            or cur_app_name.startswith(("跑者_", "新跑友", "Apple跑者_"))
        ):
            update_dict["display_name"] = request.nick_name
        if request.avatar_url and not profile_data.get("avatar_url"):
            update_dict["avatar_url"] = request.avatar_url
        if update_dict:
            LocalStore.upsert_profile(user_id, update_dict)
            profile_data.update(update_dict)
    else:
        # Create brand new user
        key_seed = unionid or openid or request.client_uuid or str(time.time())
        user_id = f"u_app_{hashlib.md5(key_seed.encode('utf-8')).hexdigest()[:10]}"
        display_name = request.nick_name or f"跑者_{user_id[-4:]}"
        profile_data = {
            "id": user_id,
            "wechat_unionid": unionid,
            "wechat_openid": openid,
            "display_name": display_name,
            "avatar_url": request.avatar_url or "",
            "garmin_connected": 0,
            "created_at": datetime.utcnow().isoformat() + "Z"
        }
        LocalStore.upsert_profile(user_id, profile_data)

    # Issue standard JWT token
    payload = {
        "sub": user_id,
        "uid": user_id,
        "aud": "authenticated",
        "exp": int(time.time()) + 86400 * 30,  # 30 days
        "iat": int(time.time()),
    }
    token = jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")

    return {
        "token": token,
        "uid": user_id,
        "openid": openid or "",
        "unionid": unionid or "",
        "display_name": profile_data.get("display_name") or "跑者",
        "avatar_url": profile_data.get("avatar_url") or "",
        "garmin_connected": bool(profile_data.get("garmin_connected", False)),
        "garmin_email": profile_data.get("garmin_email") or "",
        "garmin_domain": profile_data.get("garmin_domain") or "garmin.cn",
        "coros_connected": bool(profile_data.get("coros_connected", False)),
        "coros_account": profile_data.get("coros_account") or "",
        "coros_domain": profile_data.get("coros_domain") or "teamcnapi.coros.com",
        "apple_watch_connected": bool(profile_data.get("apple_watch_connected", False)),
        "huawei_connected": bool(profile_data.get("huawei_connected", False)),
        "huawei_account": profile_data.get("huawei_account") or "",
        "suunto_connected": bool(profile_data.get("suunto_connected", False)),
        "suunto_account": profile_data.get("suunto_account") or "",
        "role": "member"
    }


@router.post("/apple/login")
def apple_login(request: AppleLoginRequest, http_req: Request = None):
    """
    Sign in with Apple (Mandatory for iOS App Store).
    Identifies or creates user by apple_user_id or email, maintaining consistency with web/miniapp.
    """
    import hashlib
    import time
    import jwt
    from datetime import datetime
    from utils.local_store import LocalStore

    enforce_rate_limit(
        "apple_login",
        get_client_ip(http_req),
        max_calls=20,
        window_seconds=300,
        detail="Apple 登录请求过于频繁，请稍后再试",
    )

    if not request.apple_user_id:
        raise HTTPException(status_code=400, detail="缺少 Apple 用户凭证 (apple_user_id)")

    if is_strict_auth_mode() or bool((request.identity_token or "").strip()):
        verify_apple_identity_token(
            request.identity_token or "",
            expected_sub=request.apple_user_id,
        )

    profile_data = LocalStore.get_profile_by_apple_id(request.apple_user_id)

    if not profile_data:
        user_id = f"u_apl_{hashlib.md5(request.apple_user_id.encode('utf-8')).hexdigest()[:10]}"
        display_name = request.full_name or f"Apple跑者_{user_id[-4:]}"
        profile_data = {
            "id": user_id,
            "apple_user_id": request.apple_user_id,
            "email": request.email or "",
            "display_name": display_name,
            "avatar_url": "",
            "garmin_connected": 0,
            "created_at": datetime.utcnow().isoformat() + "Z"
        }
        LocalStore.upsert_profile(user_id, profile_data)
    else:
        user_id = profile_data["id"]
        update_dict = {}
        if not profile_data.get("apple_user_id"):
            update_dict["apple_user_id"] = request.apple_user_id
        cur_apl_name = str(profile_data.get("display_name") or "").strip()
        if request.full_name and (
            cur_apl_name in ("", "跑者", "微信跑者", "微信用户")
            or cur_apl_name.startswith(("跑者_", "Apple跑者_", "新跑友"))
        ):
            update_dict["display_name"] = request.full_name
        if update_dict:
            LocalStore.upsert_profile(user_id, update_dict)
            profile_data.update(update_dict)

    # Issue standard JWT token
    payload = {
        "sub": user_id,
        "uid": user_id,
        "aud": "authenticated",
        "exp": int(time.time()) + 86400 * 30,  # 30 days
        "iat": int(time.time()),
    }
    token = jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")

    return {
        "token": token,
        "uid": user_id,
        "display_name": profile_data.get("display_name") or "Apple跑者",
        "avatar_url": profile_data.get("avatar_url") or "",
        "garmin_connected": bool(profile_data.get("garmin_connected", False)),
        "garmin_email": profile_data.get("garmin_email") or "",
        "garmin_domain": profile_data.get("garmin_domain") or "garmin.cn",
        "coros_connected": bool(profile_data.get("coros_connected", False)),
        "coros_account": profile_data.get("coros_account") or "",
        "coros_domain": profile_data.get("coros_domain") or "teamcnapi.coros.com",
        "apple_watch_connected": bool(profile_data.get("apple_watch_connected", False)),
        "huawei_connected": bool(profile_data.get("huawei_connected", False)),
        "huawei_account": profile_data.get("huawei_account") or "",
        "suunto_connected": bool(profile_data.get("suunto_connected", False)),
        "suunto_account": profile_data.get("suunto_account") or "",
        "role": "member"
    }


@router.post("/demo-login")
def demo_login():
    """
    Demo account login for App Store reviewers / product demos.
    Always signs into a dedicated synthetic account (no real user data),
    seeding / topping up its synthetic activities, health and races.
    """
    import time
    import jwt
    from utils.demo_seed import ensure_demo_account, DEMO_UID

    profile_data = ensure_demo_account()
    payload = {
        "sub": DEMO_UID,
        "uid": DEMO_UID,
        "aud": "authenticated",
        "exp": int(time.time()) + 86400 * 7,
        "iat": int(time.time()),
    }
    token = jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")
    return {
        "token": token,
        "uid": DEMO_UID,
        "display_name": profile_data.get("display_name") or "演示跑者",
        "avatar_url": profile_data.get("avatar_url") or "",
        "garmin_connected": False,
        "garmin_email": "",
        "garmin_domain": "garmin.cn",
        "coros_connected": False,
        "coros_account": "",
        "coros_domain": "teamcnapi.coros.com",
        "role": "member",
        "is_demo": True
    }


@router.get("/available-users")
@router.get("/wechat/available-users")
def get_available_users():
    """
    Strict security protection: do not leak existing user identities.
    """
    return {"users": []}


@router.post("/wechat/switch-account")
@router.post("/switch-account")
def switch_account(request: SwitchAccountRequest):
    """
    Strict security protection: forbid arbitrary switching into other runners' accounts.
    Users must authenticate through their own WeChat OpenID or bind Garmin/COROS
    with their own credentials.
    """
    raise HTTPException(
        status_code=403,
        detail="安全保护：非本人微信授权不可进入他人账号。如需同步历史运动数据，请在个人中心通过账号密码绑定您的佳明或高驰设备。"
    )


@router.post("/device-login")
def device_login(request: DeviceLoginRequest, background_tasks: BackgroundTasks, http_req: Request = None):
    """
    Direct Watch Device Authentication (Garmin / COROS).
    Authenticates directly with official Garmin or COROS servers using user's credentials.
    If valid:
    - Finds or links their existing runner profile in LocalStore (e.g. u_df65d9a588c9 for azwan56@hotmail.com)
    - Updates wechat_openid to link their current WeChat session
    - Issues authenticated JWT session
    - Triggers background sync
    Provides 100% secure, password-verified account login and recovery.
    """
    import hashlib
    import time
    import jwt
    from datetime import datetime
    from utils.local_store import LocalStore, DB_PATH, sqlite3
    from utils.encryption import encrypt_string, decrypt_string

    brand = (request.brand or "garmin").lower().strip()
    account = (request.account or "").strip()
    if account.startswith("+86"):
        account = account[3:].lstrip("- ").strip()
    pwd = (request.password or "").strip()

    if not account or not pwd:
        raise HTTPException(status_code=400, detail="请输入账号和密码")

    enforce_rate_limit(
        "device_login",
        f"{account.lower()}:{get_client_ip(http_req)}",
        max_calls=12,
        window_seconds=300,
        detail="手表直登尝试过于频繁，请 5 分钟后再试",
    )

    openid = None
    if request.code:
        res = wechat_client.code_to_session(request.code)
        if res and res.get("openid"):
            openid = res["openid"]
    if not openid and request.client_uuid:
        openid = f"wx_{hashlib.md5(request.client_uuid.encode('utf-8')).hexdigest()[:20]}"

    encrypted_pwd = encrypt_string(pwd)

    if brand == "garmin":
        domain = (request.domain or "garmin.cn").lower().strip()
        if "garmin.com" in domain or domain in ("global", "us"):
            domain = "garmin.com"
        else:
            domain = "garmin.cn"

        acct_lower = account.lower()
        email_key = f"{acct_lower}::{domain}"
        alt_garmin_dom = "garmin.com" if domain == "garmin.cn" else "garmin.cn"
        alt_email_key = f"{acct_lower}::{alt_garmin_dom}"
        existing_p = LocalStore.get_profile_by_garmin_email(account)
        password_verified = False
        if request.mfa_code:
            resolved_mfa_key = email_key
            adapter = _get_pending_adapter(PENDING_MFA_ADAPTERS, email_key)
            if not adapter:
                adapter = _get_pending_adapter(PENDING_MFA_ADAPTERS, alt_email_key)
                if adapter:
                    domain = getattr(adapter, "domain", None) or alt_garmin_dom
                    resolved_mfa_key = alt_email_key
            if not adapter or not getattr(adapter, "client", None):
                raise HTTPException(status_code=400, detail="安全验证码会话已过期，请重新点击登录获取新验证码")
            ok = adapter.complete_mfa(request.mfa_code)
            if not ok:
                raise HTTPException(status_code=400, detail=adapter.last_error or "验证码错误或已失效")
            domain = getattr(adapter, "domain", None) or domain
            _pop_pending_adapter(PENDING_MFA_ADAPTERS, resolved_mfa_key)
            password_verified = True
        elif _can_skip_garmin_relogin(existing_p, account, pwd, domain, for_device_login=True):
            password_verified = True
            saved_dom = str(existing_p.get("garmin_domain") or domain).lower().strip()
            domain = "garmin.com" if ("garmin.com" in saved_dom or saved_dom in ("global", "us")) else "garmin.cn"

        if not password_verified:
            with _get_garmin_bind_lock(acct_lower):
                recent = _find_recent_pending_mfa(acct_lower, domain, alt_garmin_dom, pwd)
                if recent:
                    _, pending_domain = recent
                    return {
                        "success": False,
                        "needs_mfa": True,
                        "message": "佳明官方已向您的注册邮箱或手机发送安全验证码，请输入验证码完成登录",
                        "email": account,
                        "domain": pending_domain,
                    }
                adapter = GarminAdapter(email=account, password=pwd, domain=domain)
                if HAS_GARMINCONNECT:
                    ok = adapter.login(use_token=False)
                    if not ok:
                        if adapter.needs_mfa:
                            resolved_dom = getattr(adapter, "domain", None) or domain
                            _set_pending_adapter(PENDING_MFA_ADAPTERS, f"{acct_lower}::{resolved_dom}", adapter)
                            return {
                                "success": False,
                                "needs_mfa": True,
                                "message": "佳明官方已向您的注册邮箱或手机发送安全验证码，请输入验证码完成登录",
                                "email": account,
                                "domain": resolved_dom,
                            }
                        raise HTTPException(status_code=400, detail=adapter.last_error or f"佳明账号或密码错误（区域：{domain}）")
                    domain = getattr(adapter, "domain", None) or domain
        if existing_p:
            user_id = existing_p["id"]
            update_data = {
                "garmin_connected": 1,
                "garmin_email": account,
                "garmin_encrypted_password": encrypted_pwd,
                "garmin_domain": domain,
            }
            if openid and (not openid.startswith("wx_") or not existing_p.get("wechat_openid")):
                old_wx_p = LocalStore.get_profile_by_openid(openid)
                if old_wx_p and old_wx_p["id"] != user_id:
                    if str(old_wx_p["id"]).startswith("u_wx_") and not old_wx_p.get("garmin_connected") and not old_wx_p.get("coros_connected"):
                        LocalStore.merge_user_profiles(old_wx_p["id"], user_id, drop_transient_watch_activities=False)
                    else:
                        with sqlite3.connect(DB_PATH) as conn:
                            conn.execute("UPDATE profiles SET wechat_openid = NULL WHERE id = ?", (old_wx_p["id"],))
                            conn.commit()
                update_data["wechat_openid"] = openid
            LocalStore.upsert_profile(user_id, update_data)
            LocalStore.bind_user_identity(user_id, "garmin", account.lower())
            if openid:
                LocalStore.bind_user_identity(user_id, "wechat_openid", openid)
            profile = LocalStore.get_profile(user_id)
        else:
            user_id = f"u_garmin_{hashlib.md5(account.lower().encode('utf-8')).hexdigest()[:10]}"
            name = account.split("@")[0]
            profile = {
                "id": user_id,
                "email": account,
                "display_name": name,
                "garmin_connected": 1,
                "garmin_email": account,
                "garmin_encrypted_password": encrypted_pwd,
                "garmin_domain": domain,
                "created_at": datetime.utcnow().isoformat() + "Z"
            }
            LocalStore.upsert_profile(user_id, profile)
            if openid:
                old_wx_p = LocalStore.get_profile_by_openid(openid)
                if old_wx_p and old_wx_p["id"] != user_id:
                    if str(old_wx_p["id"]).startswith("u_wx_") and not old_wx_p.get("garmin_connected") and not old_wx_p.get("coros_connected"):
                        LocalStore.merge_user_profiles(old_wx_p["id"], user_id, profile_updates={"wechat_openid": openid}, drop_transient_watch_activities=False)
                    else:
                        with sqlite3.connect(DB_PATH) as conn:
                            conn.execute("UPDATE profiles SET wechat_openid = NULL WHERE id = ?", (old_wx_p["id"],))
                            conn.commit()
                        LocalStore.upsert_profile(user_id, {"wechat_openid": openid})
                else:
                    LocalStore.upsert_profile(user_id, {"wechat_openid": openid})
                LocalStore.bind_user_identity(user_id, "wechat_openid", openid)
            LocalStore.bind_user_identity(user_id, "garmin", account.lower())
            profile = LocalStore.get_profile(user_id) or profile

    elif brand == "coros":
        domain = (request.domain or "teamcnapi.coros.com").lower().strip()
        if "teamapi" not in domain and "teamcnapi" not in domain:
            domain = "teamcnapi.coros.com"

        account_key = f"{account.lower()}::{domain}"
        alt_coros_dom = "teamapi.coros.com" if "teamcnapi" in domain else "teamcnapi.coros.com"
        alt_account_key = f"{account.lower()}::{alt_coros_dom}"
        code = (request.mfa_code or request.code or "").strip()

        existing_p = LocalStore.get_profile_by_coros_account(account)
        if code:
            resolved_coros_key = account_key
            adapter = _get_pending_adapter(PENDING_COROS_2FA_ADAPTERS, account_key)
            if not adapter:
                adapter = _get_pending_adapter(PENDING_COROS_2FA_ADAPTERS, alt_account_key)
                if adapter:
                    domain = alt_coros_dom
                    resolved_coros_key = alt_account_key
            if not adapter or not getattr(adapter, "login_ticket", None):
                raise HTTPException(status_code=400, detail="高驰验证码会话已过期，请重新点击登录获取短信验证码")
            ok = adapter.complete_2fa(code)
            if not ok:
                raise HTTPException(status_code=400, detail=adapter.last_error or "高驰验证码错误或已失效")
            _pop_pending_adapter(PENDING_COROS_2FA_ADAPTERS, resolved_coros_key)
        else:
            password_verified = False
            if existing_p:
                saved_pwd = decrypt_string(existing_p.get("coros_encrypted_password", ""))
                c_state = CorosAdapter.get_cached_auth_state(account, domain)
                if saved_pwd and saved_pwd == pwd and not c_state.get("needs_reauth") and c_state.get("has_token"):
                    password_verified = True

            if not password_verified:
                adapter = CorosAdapter(account=account, password=pwd, domain=domain)
                ok = adapter.login(force=True, trigger_2fa_sms=True)
                if not ok:
                    if adapter.needs_2fa:
                        _set_pending_adapter(PENDING_COROS_2FA_ADAPTERS, account_key, adapter)
                        return {
                            "success": False,
                            "needs_mfa": True,
                            "needs_2fa": True,
                            "message": adapter.last_error or "高驰官方已向您的注册手机发送安全验证码，请输入验证码完成登录",
                            "account": account,
                            "domain": domain
                        }
                    raise HTTPException(status_code=400, detail=adapter.last_error or f"高驰账号或密码错误（区域：{domain}）")
        if existing_p:
            user_id = existing_p["id"]
            update_data = {
                "coros_connected": 1,
                "coros_account": account,
                "coros_encrypted_password": encrypted_pwd,
                "coros_domain": domain,
            }
            if openid and (not openid.startswith("wx_") or not existing_p.get("wechat_openid")):
                old_wx_p = LocalStore.get_profile_by_openid(openid)
                if old_wx_p and old_wx_p["id"] != user_id:
                    if str(old_wx_p["id"]).startswith("u_wx_") and not old_wx_p.get("garmin_connected") and not old_wx_p.get("coros_connected"):
                        LocalStore.merge_user_profiles(old_wx_p["id"], user_id, drop_transient_watch_activities=False)
                    else:
                        with sqlite3.connect(DB_PATH) as conn:
                            conn.execute("UPDATE profiles SET wechat_openid = NULL WHERE id = ?", (old_wx_p["id"],))
                            conn.commit()
                update_data["wechat_openid"] = openid
            LocalStore.upsert_profile(user_id, update_data)
            LocalStore.bind_user_identity(user_id, "coros", account.lower())
            if openid:
                LocalStore.bind_user_identity(user_id, "wechat_openid", openid)
            profile = LocalStore.get_profile(user_id)
        else:
            user_id = f"u_coros_{hashlib.md5(account.lower().encode('utf-8')).hexdigest()[:10]}"
            profile = {
                "id": user_id,
                "display_name": account,
                "coros_connected": 1,
                "coros_account": account,
                "coros_encrypted_password": encrypted_pwd,
                "coros_domain": domain,
                "created_at": datetime.utcnow().isoformat() + "Z"
            }
            LocalStore.upsert_profile(user_id, profile)
            if openid:
                old_wx_p = LocalStore.get_profile_by_openid(openid)
                if old_wx_p and old_wx_p["id"] != user_id:
                    if str(old_wx_p["id"]).startswith("u_wx_") and not old_wx_p.get("garmin_connected") and not old_wx_p.get("coros_connected"):
                        LocalStore.merge_user_profiles(old_wx_p["id"], user_id, profile_updates={"wechat_openid": openid}, drop_transient_watch_activities=False)
                    else:
                        with sqlite3.connect(DB_PATH) as conn:
                            conn.execute("UPDATE profiles SET wechat_openid = NULL WHERE id = ?", (old_wx_p["id"],))
                            conn.commit()
                        LocalStore.upsert_profile(user_id, {"wechat_openid": openid})
                else:
                    LocalStore.upsert_profile(user_id, {"wechat_openid": openid})
                LocalStore.bind_user_identity(user_id, "wechat_openid", openid)
            LocalStore.bind_user_identity(user_id, "coros", account.lower())
            profile = LocalStore.get_profile(user_id) or profile
    else:
        raise HTTPException(status_code=400, detail="不支持的设备品牌")

    from routers.sync import sync_single_user
    background_tasks.add_task(sync_single_user, user_id)

    payload = {
        "sub": user_id,
        "uid": user_id,
        "aud": "authenticated",
        "exp": int(time.time()) + 86400 * 30,
        "iat": int(time.time()),
    }
    token = jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")

    user_email_val = profile.get("email") or profile.get("garmin_email") or profile.get("coros_account") or account
    is_coach_owner = LocalStore.is_user_coach_or_owner(user_id)
    return {
        "success": True,
        "token": token,
        "uid": user_id,
        "display_name": profile.get("display_name", "微信跑者"),
        "avatar_url": profile.get("avatar_url", ""),
        "garmin_connected": bool(profile.get("garmin_connected")),
        "garmin_email": profile.get("garmin_email", ""),
        "garmin_domain": profile.get("garmin_domain", "garmin.cn"),
        "coros_connected": bool(profile.get("coros_connected")),
        "coros_account": profile.get("coros_account", ""),
        "coros_domain": profile.get("coros_domain", "teamcnapi.coros.com"),
        "apple_watch_connected": bool(profile.get("apple_watch_connected", False)),
        "huawei_connected": bool(profile.get("huawei_connected", False)),
        "huawei_account": profile.get("huawei_account", ""),
        "suunto_connected": bool(profile.get("suunto_connected", False)),
        "suunto_account": profile.get("suunto_account", ""),
        "is_coach_or_owner": is_coach_owner,
        "user": {
            "id": user_id,
            "email": user_email_val,
            "display_name": profile.get("display_name") or account,
            "avatar_url": profile.get("avatar_url") or "",
            "garmin_connected": bool(profile.get("garmin_connected") or profile.get("coros_connected")),
            "coros_connected": bool(profile.get("coros_connected")),
            "is_coach_or_owner": is_coach_owner,
            "is_admin": LocalStore.is_super_admin(user_id),
        },
        "message": "运动手表验证通过，已成功进入跑者档案！"
    }


@router.post("/wechat/confirm-login")
def wechat_confirm_login(request: WeChatConfirmLoginRequest):
    """
    Explicit login flow:
    - Sets user display name / custom identity
    - Strictly blocks hijacking of ALL existing accounts
    - Must agree to terms
    - Issues JWT session and sets profile
    """
    if not request.agree_terms:
        raise HTTPException(status_code=400, detail="必须同意用户条款与隐私政策")

    import hashlib
    import time
    import jwt
    from datetime import datetime
    from utils.local_store import LocalStore

    wechat_id = (request.wechat_id or "").strip()
    uid = (request.uid or "").strip()

    if not uid and not wechat_id:
        raise HTTPException(status_code=400, detail="请输入您的微信号或跑者昵称")

    if not uid:
        uid = f"u_wx_{hashlib.md5(wechat_id.encode('utf-8')).hexdigest()[:10]}"

    existing_profile = LocalStore.get_profile(uid)
    if existing_profile:
        raise HTTPException(
            status_code=403,
            detail="安全保护：该跑者档案已存在，不可无凭证选定登录。请通过微信授权、邮箱密码或运动手表账号验证登录。",
        )

    if is_solo_registration_paused():
        return JSONResponse(
            status_code=403,
            content={
                "code": "INVITE_ONLY_REGISTRATION",
                "detail": "当前已暂停自由跑者自主注册，请通过跑团团长或教练邀请进入万跑团。",
                "solo_registration_paused": True,
            },
        )

    profile = {
        "id": uid,
        "display_name": wechat_id or f"跑者_{uid[-4:]}",
        "avatar_url": "",
        "garmin_connected": 0,
        "created_at": datetime.utcnow().isoformat() + "Z"
    }
    LocalStore.upsert_profile(uid, profile)
    LocalStore.join_club_by_code(uid, "RGM888")

    payload = {
        "sub": uid,
        "uid": uid,
        "aud": "authenticated",
        "exp": int(time.time()) + 86400 * 30,
        "iat": int(time.time()),
    }
    token = jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")

    return {
        "token": token,
        "user": {
            "id": uid,
            "display_name": profile.get("display_name") or "微信跑者",
            "avatar_url": profile.get("avatar_url") or "",
            "garmin_connected": bool(profile.get("garmin_connected", False)),
            "garmin_email": profile.get("garmin_email") or "",
            "garmin_domain": profile.get("garmin_domain") or "garmin.cn",
            "coros_connected": bool(profile.get("coros_connected", False)),
            "coros_account": profile.get("coros_account") or "",
            "coros_domain": profile.get("coros_domain") or "teamcnapi.coros.com",
            "apple_watch_connected": bool(profile.get("apple_watch_connected", False)),
            "huawei_connected": bool(profile.get("huawei_connected", False)),
            "huawei_account": profile.get("huawei_account") or "",
        }
    }


@router.post("/garmin/bind")
@router.post("/garmin/connect")
def bind_garmin(request: GarminBindRequest, background_tasks: BackgroundTasks, http_req: Request = None):
    """
    Binds Garmin Connect account (garmin.cn or garmin.com), encrypts password,
    and initiates an initial sync.
    """
    domain = request.domain.lower().strip()
    if domain not in ["garmin.cn", "garmin.com"]:
        raise HTTPException(status_code=400, detail="无效的佳明区域。请选择 garmin.cn (中国版) 或 garmin.com (国际版)")

    if request.uid:
        _verify_watch_bind_caller(http_req, request.uid)

    from utils.local_store import LocalStore, DB_PATH, sqlite3

    clean_email = "".join((request.email or "").split())
    email_key = clean_email.lower()
    enforce_rate_limit(
        "garmin_bind",
        f"{(request.uid or email_key)}:{get_client_ip(http_req)}",
        max_calls=12,
        window_seconds=300,
        detail="佳明绑定尝试过于频繁，请 5 分钟后再试",
    )
    mfa_key = f"{email_key}::{domain}"
    alt_domain_key = "garmin.com" if domain == "garmin.cn" else "garmin.cn"
    alt_mfa_key = f"{email_key}::{alt_domain_key}"
    existing_p = LocalStore.get_profile_by_garmin_email(clean_email)
    password_verified = False
    if not request.mfa_code and _can_skip_garmin_relogin(existing_p, clean_email, request.password, domain):
        password_verified = True

    if request.mfa_code:
        # MFA submission path
        resolved_mfa_key = mfa_key
        adapter = _get_pending_adapter(PENDING_MFA_ADAPTERS, mfa_key)
        if not adapter:
            adapter = _get_pending_adapter(PENDING_MFA_ADAPTERS, alt_mfa_key)
            if adapter:
                domain = getattr(adapter, "domain", None) or alt_domain_key
                resolved_mfa_key = alt_mfa_key
        if not adapter or not getattr(adapter, "client", None):
            raise HTTPException(status_code=400, detail="验证码会话已过期，请重新点击绑定获取新验证码")
        ok = adapter.complete_mfa(request.mfa_code)
        if not ok:
            raise HTTPException(status_code=400, detail=adapter.last_error or "验证码错误或已失效，请重新输入邮件/短信中的 6 位验证码")
        domain = getattr(adapter, "domain", None) or domain
        _pop_pending_adapter(PENDING_MFA_ADAPTERS, resolved_mfa_key)
    elif not password_verified:
        # Serialize initial login per email so duplicate double-taps cannot overwrite the pending MFA session
        with _get_garmin_bind_lock(email_key):
            recent = _find_recent_pending_mfa(email_key, domain, alt_domain_key, request.password)
            if recent:
                _, pending_domain = recent
                return {
                    "success": False,
                    "connected": False,
                    "needs_mfa": True,
                    "message": "佳明官方已向您的注册邮箱或手机发送了 6 位安全验证码，请输入验证码完成绑定。",
                    "email": clean_email,
                    "domain": pending_domain,
                }
            # Initial login path
            adapter = GarminAdapter(email=clean_email, password=request.password, domain=domain)
            # Clear any stale token file on disk so binding always tests fresh credentials
            if os.path.exists(adapter.token_path):
                try:
                    os.remove(adapter.token_path)
                except Exception:
                    pass
            if HAS_GARMINCONNECT:
                ok = adapter.login(use_token=False)
                if ok:
                    domain = getattr(adapter, "domain", None) or domain
                else:
                    if adapter.needs_mfa:
                        resolved_dom = getattr(adapter, "domain", None) or domain
                        _set_pending_adapter(PENDING_MFA_ADAPTERS, f"{email_key}::{resolved_dom}", adapter)
                        return {
                            "success": False,
                            "connected": False,
                            "needs_mfa": True,
                            "message": "佳明官方已向您的注册邮箱或手机发送了 6 位安全验证码，请输入验证码完成绑定。",
                            "email": clean_email,
                            "domain": resolved_dom,
                        }
                    err_msg = adapter.last_error or ""
                    err_low = err_msg.lower()
                    is_rate_limit = any(
                        k in err_low
                        for k in (
                            "429",
                            "频繁",
                            "too many",
                            "rate limit",
                            "风控",
                            "多次登录",
                            "短时间",
                            "锁定",
                            "手机号",
                            "修改密码",
                        )
                    )
                    if not is_rate_limit and not getattr(adapter, "attempted_alt_region", False):
                        alt_domain = "garmin.com" if domain == "garmin.cn" else "garmin.cn"
                        alt_adapter = GarminAdapter(email=clean_email, password=request.password, domain=alt_domain)
                        if os.path.exists(alt_adapter.token_path):
                            try:
                                os.remove(alt_adapter.token_path)
                            except Exception:
                                pass
                        if alt_adapter.login(use_token=False):
                            ok = True
                            adapter = alt_adapter
                            domain = getattr(alt_adapter, "domain", None) or alt_domain
                        elif alt_adapter.needs_mfa:
                            resolved_alt_dom = getattr(alt_adapter, "domain", None) or alt_domain
                            _set_pending_adapter(PENDING_MFA_ADAPTERS, f"{email_key}::{resolved_alt_dom}", alt_adapter)
                            return {
                                "success": False,
                                "connected": False,
                                "needs_mfa": True,
                                "message": f"已为您自动切换至佳明{'国际区' if resolved_alt_dom == 'garmin.com' else '中国区'}并发送 6 位安全验证码，请输入验证码完成绑定。",
                                "email": clean_email,
                                "domain": resolved_alt_dom,
                            }
                    if not ok:
                        raise HTTPException(status_code=400, detail=err_msg or f"绑定失败，请检查佳明账号、密码及选择的区域（{domain}）。")

    # 2. Encrypt password
    encrypted_pwd = encrypt_string(request.password)
    effective_uid = request.uid

    # Check if this Garmin email is already associated with an existing profile (e.g. u_df65d9a588c9 for Zhong Wan)
    if existing_p and existing_p["id"] != request.uid:
        effective_uid = existing_p["id"]
        # Link current user's wechat openid and apple_user_id to this existing account losslessly
        curr_p = LocalStore.get_profile(request.uid)
        oid = curr_p.get("wechat_openid") if curr_p else None
        apl_id = curr_p.get("apple_user_id") if curr_p else None
        update_data = {
            "garmin_connected": 1,
            "garmin_email": clean_email,
            "garmin_encrypted_password": encrypted_pwd,
            "garmin_domain": domain,
            "coros_connected": 0,
            "apple_watch_connected": 0,
            "huawei_connected": 0,
        }
        if oid and (not oid.startswith("wx_") or not existing_p.get("wechat_openid")):
            update_data["wechat_openid"] = oid
        if apl_id:
            update_data["apple_user_id"] = apl_id
        old_inviter = curr_p.get("invited_by") if curr_p else None
        if old_inviter and not existing_p.get("invited_by"):
            update_data["invited_by"] = old_inviter
        LocalStore.merge_user_profiles(
            request.uid,
            effective_uid,
            profile_updates=update_data,
            drop_transient_watch_activities=False,
        )
    else:
        LocalStore.upsert_profile(effective_uid, {
            "garmin_connected": 1,
            "garmin_email": request.email,
            "garmin_encrypted_password": encrypted_pwd,
            "garmin_domain": domain,
            "coros_connected": 0,
            "apple_watch_connected": 0,
            "huawei_connected": 0,
        })
    LocalStore.bind_user_identity(effective_uid, "garmin", email_key)

    if request.inviter_uid:
        LocalStore.record_referral(request.inviter_uid, effective_uid)

    if supabase_admin:
        try:
            supabase_admin.table("profiles").update({
                "garmin_connected": True,
                "garmin_email": clean_email,
                "garmin_encrypted_password": encrypted_pwd,
                "garmin_domain": domain,
            }).eq("id", effective_uid).execute()
        except Exception as e:
            logger.warning(f"[auth] Supabase garmin update fallback: {e}")

    # 3. Trigger initial background sync
    from routers.sync import sync_single_user
    background_tasks.add_task(sync_single_user, effective_uid)

    import time
    import jwt
    payload = {
        "sub": effective_uid,
        "uid": effective_uid,
        "aud": "authenticated",
        "exp": int(time.time()) + 86400 * 30,
        "iat": int(time.time()),
    }
    token = jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")

    final_p = LocalStore.get_profile(effective_uid) or {}
    return {
        "success": True,
        "connected": True,
        "uid": effective_uid,
        "token": token,
        "display_name": final_p.get("display_name") or clean_email.split("@")[0],
        "avatar_url": final_p.get("avatar_url") or "",
        "garmin_connected": True,
        "garmin_email": clean_email,
        "garmin_domain": domain,
        "coros_connected": bool(final_p.get("coros_connected")),
        "coros_account": final_p.get("coros_account") or "",
        "coros_domain": final_p.get("coros_domain") or "teamcnapi.coros.com",
        "apple_watch_connected": bool(final_p.get("apple_watch_connected")),
        "huawei_connected": bool(final_p.get("huawei_connected")),
        "huawei_account": final_p.get("huawei_account") or "",
        "message": f"佳明 ({domain}) 账号绑定成功！已开始自动同步最近运动数据。",
        "email": clean_email,
        "domain": domain
    }


@router.post("/garmin/unbind")
@router.post("/garmin/disconnect")
def unbind_garmin(request: GarminUnbindRequest, authorization: Optional[str] = Header(None)):
    """Unbinds Garmin account with caller ownership verification."""
    from utils.local_store import LocalStore

    if not request.uid or not request.uid.strip():
        raise HTTPException(status_code=400, detail="缺少用户标识")

    target_p = LocalStore.get_profile(request.uid)
    if not target_p:
        raise HTTPException(status_code=404, detail="未找到对应的跑者档案")

    # Require valid bearer token in strict mode; verify caller ownership whenever token is supplied
    if is_strict_auth_mode() and (not authorization or not authorization.startswith("Bearer ")):
        raise HTTPException(status_code=401, detail="安全拦截：解绑手表必须提供有效的登录令牌")

    if authorization and authorization.startswith("Bearer "):
        token = authorization.split(" ", 1)[1].strip()
        try:
            import jwt
            payload = jwt.decode(token, settings.SUPABASE_JWT_SECRET, algorithms=["HS256"], options={"verify_aud": False})
            caller_uid = payload.get("uid") or payload.get("sub")
            is_admin = payload.get("is_super_admin", False) or LocalStore.is_super_admin(caller_uid)
            if (
                not is_admin
                and caller_uid
                and LocalStore.resolve_user_id(caller_uid) != LocalStore.resolve_user_id(request.uid)
            ):
                caller_p = LocalStore.get_profile(caller_uid)
                c_oid = caller_p.get("wechat_openid") if caller_p else None
                t_oid = target_p.get("wechat_openid") if target_p else None
                if not c_oid or c_oid != t_oid:
                    raise HTTPException(status_code=403, detail="安全拦截：无权操作其他用户的佳明账号绑定")
        except jwt.PyJWTError as e:
            logger.debug(f"[unbind_garmin] Token expired or invalid: {e}")
            raise HTTPException(status_code=401, detail="登录状态已失效，请重新登录后再解绑")

    try:
        remove_cached_garmin_tokens(target_p.get("garmin_email"))
    except Exception as te:
        logger.warning(f"[auth] Failed removing cached Garmin token file: {te}")

    from utils.local_store import LocalStore
    LocalStore.upsert_profile(request.uid, {
        "garmin_connected": 0,
        "garmin_encrypted_password": "",
        "garmin_email": "",
    })

    if supabase_admin:
        try:
            supabase_admin.table("profiles").update({
                "garmin_connected": False,
                "garmin_encrypted_password": "",
                "garmin_email": "",
            }).eq("id", request.uid).execute()
        except Exception as e:
            logger.warning(f"[auth] Supabase garmin unbind fallback: {e}")

    return {
        "success": True,
        "connected": False,
        "message": "佳明账号已成功解除绑定"
    }


@router.post("/coros/bind")
@router.post("/coros/connect")
def bind_coros(request: CorosBindRequest, background_tasks: BackgroundTasks, http_req: Request = None):
    """
    Binds COROS (高驰) account (China: teamcnapi.coros.com or Global: teamapi.coros.com),
    encrypts password, and initiates an initial sync.
    Supports 2FA (手机二次安全验证) and passwordless 1-click SMS re-authorization for already-bound owners.
    """
    from utils.local_store import LocalStore, DB_PATH, sqlite3

    if request.uid:
        _verify_watch_bind_caller(http_req, request.uid)

    domain = (request.domain or "teamcnapi.coros.com").lower().strip()
    if "teamapi" not in domain and "teamcnapi" not in domain and domain not in ["cn", "global"]:
        domain = "teamcnapi.coros.com"
    elif domain == "cn":
        domain = "teamcnapi.coros.com"
    elif domain == "global":
        domain = "teamapi.coros.com"

    clean_account = (request.account or "").strip()
    if "@" not in clean_account:
        clean_account = clean_account.replace(" ", "").replace("-", "")
    else:
        clean_account = "".join(clean_account.split())
    if clean_account.startswith("+86"):
        clean_account = clean_account[3:].lstrip("- ").strip()

    enforce_rate_limit(
        "coros_bind",
        f"{(request.uid or clean_account.lower())}:{get_client_ip(http_req)}",
        max_calls=12,
        window_seconds=300,
        detail="高驰绑定尝试过于频繁，请 5 分钟后再试",
    )

    effective_pwd = (request.password or "").strip()
    if not effective_pwd and request.uid:
        curr_owner = LocalStore.get_profile(request.uid)
        if curr_owner and (curr_owner.get("coros_account") or "").strip().lower() == clean_account.lower():
            saved_enc = curr_owner.get("coros_encrypted_password") or ""
            if saved_enc:
                effective_pwd = decrypt_string(saved_enc) or ""

    if not clean_account or not effective_pwd:
        raise HTTPException(status_code=400, detail="请输入高驰账号与登录密码")

    account_key = f"{clean_account.lower()}::{domain}"
    code = (request.code or request.mfa_code or "").strip()

    if code:
        # 2FA code submission path (also check alternate region key in case auto-fallback triggered on initial attempt)
        alt_domain_for_key = "teamapi.coros.com" if "teamcnapi" in domain else "teamcnapi.coros.com"
        alt_account_key = f"{clean_account.lower()}::{alt_domain_for_key}"
        resolved_key = account_key
        adapter = _get_pending_adapter(PENDING_COROS_2FA_ADAPTERS, account_key)
        if not adapter:
            alt_adp = _get_pending_adapter(PENDING_COROS_2FA_ADAPTERS, alt_account_key)
            if alt_adp:
                adapter = alt_adp
                domain = alt_domain_for_key
                resolved_key = alt_account_key
        if not adapter or not getattr(adapter, "login_ticket", None):
            raise HTTPException(status_code=400, detail="验证码已过期，请重新点击获取短信验证码")
        ok = adapter.complete_2fa(code)
        if not ok:
            raise HTTPException(status_code=400, detail=adapter.last_error or "验证码错误或已失效，请重新输入手机短信中的 6 位验证码")
        if adapter.domain:
            domain = adapter.domain
        _pop_pending_adapter(PENDING_COROS_2FA_ADAPTERS, resolved_key)
    else:
        # Initial login attempt (force=True ignores cache while preserving needs_2fa circuit-breaker until verified)
        adapter = CorosAdapter(account=clean_account, password=effective_pwd, domain=domain)
        ok = adapter.login(force=True, trigger_2fa_sms=True)
        if ok and adapter.domain:
            domain = adapter.domain
        if not ok:
            if adapter.needs_2fa:
                _set_pending_adapter(PENDING_COROS_2FA_ADAPTERS, account_key, adapter)
                return {
                    "success": False,
                    "connected": False,
                    "needs_2fa": True,
                    "message": adapter.last_error or "高驰官方已向您的注册手机发送了 6 位安全验证码，请输入验证码完成绑定。",
                    "account": clean_account,
                    "domain": domain
                }
            err_msg = adapter.last_error or ""
            is_rate_limit = any(k in err_msg for k in ("429", "频繁", "Too Many Requests", "Rate limit", "锁定"))
            if not is_rate_limit:
                alt_domain = "teamapi.coros.com" if "teamcnapi" in domain else "teamcnapi.coros.com"
                alt_account_key = f"{clean_account.lower()}::{alt_domain}"
                alt_adapter = CorosAdapter(account=clean_account, password=effective_pwd, domain=alt_domain)
                if alt_adapter.login(force=True, trigger_2fa_sms=True):
                    ok = True
                    adapter = alt_adapter
                    domain = alt_domain
                elif alt_adapter.needs_2fa:
                    _set_pending_adapter(PENDING_COROS_2FA_ADAPTERS, alt_account_key, alt_adapter)
                    return {
                        "success": False,
                        "connected": False,
                        "needs_2fa": True,
                        "message": alt_adapter.last_error or f"已自动识别为高驰{'国际版' if 'teamapi' in alt_domain else '中国版'}账号并发送 6 位安全验证码，请输入完成绑定。",
                        "account": clean_account,
                        "domain": alt_domain,
                    }
            if not ok:
                raise HTTPException(status_code=400, detail=err_msg or "高驰绑定失败，请检查高驰账号、密码及选择的区域。")

    # 2. Encrypt password
    encrypted_pwd = encrypt_string(effective_pwd)
    effective_uid = request.uid

    # Check if this COROS account is already associated with an existing profile
    existing_p = LocalStore.get_profile_by_coros_account(clean_account)
    if existing_p and existing_p["id"] != request.uid:
        effective_uid = existing_p["id"]
        # Link current user's wechat openid and apple_user_id to this existing account losslessly
        curr_p = LocalStore.get_profile(request.uid)
        oid = curr_p.get("wechat_openid") if curr_p else None
        apl_id = curr_p.get("apple_user_id") if curr_p else None
        update_data = {
            "coros_connected": 1,
            "coros_account": clean_account,
            "coros_encrypted_password": encrypted_pwd,
            "coros_domain": domain,
            "garmin_connected": 0,
            "apple_watch_connected": 0,
            "huawei_connected": 0,
        }
        if oid and (not oid.startswith("wx_") or not existing_p.get("wechat_openid")):
            update_data["wechat_openid"] = oid
        if apl_id:
            update_data["apple_user_id"] = apl_id
        old_inviter = curr_p.get("invited_by") if curr_p else None
        if old_inviter and not existing_p.get("invited_by"):
            update_data["invited_by"] = old_inviter
        LocalStore.merge_user_profiles(
            request.uid,
            effective_uid,
            profile_updates=update_data,
            drop_transient_watch_activities=False,
        )
    else:
        LocalStore.upsert_profile(effective_uid, {
            "coros_connected": 1,
            "coros_account": clean_account,
            "coros_encrypted_password": encrypted_pwd,
            "coros_domain": domain,
            "garmin_connected": 0,
            "apple_watch_connected": 0,
            "huawei_connected": 0,
        })
    LocalStore.bind_user_identity(effective_uid, "coros", clean_account.lower())

    if request.inviter_uid:
        LocalStore.record_referral(request.inviter_uid, effective_uid)

    if supabase_admin:
        try:
            supabase_admin.table("profiles").update({
                "coros_connected": True,
                "coros_account": clean_account,
                "coros_encrypted_password": encrypted_pwd,
                "coros_domain": domain,
            }).eq("id", effective_uid).execute()
        except Exception as e:
            logger.warning(f"[auth] Supabase coros update fallback: {e}")

    # 3. Trigger initial background sync
    from routers.sync import sync_single_user
    background_tasks.add_task(sync_single_user, effective_uid)

    import time
    import jwt
    payload = {
        "sub": effective_uid,
        "uid": effective_uid,
        "aud": "authenticated",
        "exp": int(time.time()) + 86400 * 30,
        "iat": int(time.time()),
    }
    token = jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")

    final_p = LocalStore.get_profile(effective_uid) or {}
    return {
        "success": True,
        "connected": True,
        "uid": effective_uid,
        "token": token,
        "display_name": final_p.get("display_name") or clean_account,
        "avatar_url": final_p.get("avatar_url") or "",
        "garmin_connected": bool(final_p.get("garmin_connected")),
        "garmin_email": final_p.get("garmin_email") or "",
        "garmin_domain": final_p.get("garmin_domain") or "garmin.cn",
        "coros_connected": True,
        "coros_account": clean_account,
        "coros_domain": domain,
        "apple_watch_connected": bool(final_p.get("apple_watch_connected")),
        "huawei_connected": bool(final_p.get("huawei_connected")),
        "huawei_account": final_p.get("huawei_account") or "",
        "message": f"高驰 ({domain}) 账号绑定成功！已开始自动同步最近运动数据。",
        "account": clean_account,
        "domain": domain
    }


@router.post("/coros/resend-code")
def resend_coros_code(request: CorosBindRequest, http_req: Request = None):
    """
    Resends 2FA SMS verification code for COROS account.
    """
    if request.uid:
        _verify_watch_bind_caller(http_req, request.uid)
    clean_account = (request.account or "").strip()
    if "@" not in clean_account:
        clean_account = clean_account.replace(" ", "").replace("-", "")
    else:
        clean_account = "".join(clean_account.split())
    if clean_account.startswith("+86"):
        clean_account = clean_account[3:].lstrip("- ").strip()

    enforce_rate_limit(
        "coros_resend",
        f"{clean_account.lower()}:{get_client_ip(http_req)}",
        max_calls=5,
        window_seconds=300,
        detail="重发验证码过于频繁，请稍后再试",
    )
    domain = request.domain.lower().strip()
    if "teamapi" not in domain and "teamcnapi" not in domain and domain not in ["cn", "global"]:
        domain = "teamcnapi.coros.com"
    elif domain == "cn":
        domain = "teamcnapi.coros.com"
    elif domain == "global":
        domain = "teamapi.coros.com"
    account_key = f"{clean_account.lower()}::{domain}"
    alt_domain = "teamapi.coros.com" if "teamcnapi" in domain else "teamcnapi.coros.com"
    alt_account_key = f"{clean_account.lower()}::{alt_domain}"
    adapter = _get_pending_adapter(PENDING_COROS_2FA_ADAPTERS, account_key)
    if not adapter:
        adapter = _get_pending_adapter(PENDING_COROS_2FA_ADAPTERS, alt_account_key)
        if adapter:
            account_key = alt_account_key
            domain = getattr(adapter, "domain", None) or alt_domain
    if not adapter or not getattr(adapter, "two_fa_account", None):
        adapter = CorosAdapter(account=clean_account, password=request.password, domain=domain)
        adapter.login(force=True, trigger_2fa_sms=True)
        if adapter.needs_2fa:
            _set_pending_adapter(PENDING_COROS_2FA_ADAPTERS, account_key, adapter)
            return {"success": True, "message": "已重新发送高驰安全验证码", "domain": domain}
        raise HTTPException(status_code=400, detail=adapter.last_error or "重新发送验证码失败")

    ok = adapter.send_2fa_code()
    if not ok:
        raise HTTPException(status_code=400, detail=adapter.last_error or "重发验证码失败，请稍后重试")
    return {"success": True, "message": "已重新向您的手机发送 6 位验证码", "domain": domain}


@router.post("/coros/unbind")
@router.post("/coros/disconnect")
def unbind_coros(request: CorosUnbindRequest, authorization: Optional[str] = Header(None), http_req: Request = None):
    """Unbinds COROS account with caller ownership verification."""
    from utils.local_store import LocalStore

    if not request.uid or not request.uid.strip():
        raise HTTPException(status_code=400, detail="缺少用户标识")

    target_p = LocalStore.get_profile(request.uid)
    if not target_p:
        raise HTTPException(status_code=404, detail="未找到对应的跑者档案")

    # Require valid bearer token in strict mode; verify caller ownership whenever token is supplied
    if is_strict_auth_mode() and (not authorization or not authorization.startswith("Bearer ")):
        raise HTTPException(status_code=401, detail="安全拦截：解绑手表必须提供有效的登录令牌")

    if authorization and authorization.startswith("Bearer "):
        token = authorization.split(" ", 1)[1].strip()
        try:
            import jwt
            payload = jwt.decode(token, settings.SUPABASE_JWT_SECRET, algorithms=["HS256"], options={"verify_aud": False})
            caller_uid = payload.get("uid") or payload.get("sub")
            is_admin = payload.get("is_super_admin", False) or LocalStore.is_super_admin(caller_uid)
            if (
                not is_admin
                and caller_uid
                and LocalStore.resolve_user_id(caller_uid) != LocalStore.resolve_user_id(request.uid)
            ):
                caller_p = LocalStore.get_profile(caller_uid)
                c_oid = caller_p.get("wechat_openid") if caller_p else None
                t_oid = target_p.get("wechat_openid") if target_p else None
                if not c_oid or c_oid != t_oid:
                    raise HTTPException(status_code=403, detail="安全拦截：无权操作其他用户的高驰账号绑定")
        except jwt.PyJWTError as e:
            logger.debug(f"[unbind_coros] Token expired or invalid: {e}")
            raise HTTPException(status_code=401, detail="登录状态已失效，请重新登录后再解绑")

    # Remove any cached token files on disk
    try:
        remove_cached_coros_tokens(target_p.get("coros_account"))
    except Exception as te:
        logger.warning(f"[auth] Failed removing cached token file: {te}")

    LocalStore.upsert_profile(request.uid, {
        "coros_connected": 0,
        "coros_encrypted_password": "",
        "coros_account": "",
    })

    if supabase_admin:
        try:
            supabase_admin.table("profiles").update({
                "coros_connected": False,
                "coros_encrypted_password": "",
                "coros_account": "",
            }).eq("id", request.uid).execute()
        except Exception as e:
            logger.warning(f"[auth] Supabase coros unbind fallback: {e}")

    return {
        "success": True,
        "connected": False,
        "message": "高驰账号已成功解除绑定"
    }


class WatchStatusBindRequest(BaseModel):
    uid: str
    account: Optional[str] = None
    inviter_uid: Optional[str] = None


def _get_other_connected_watch_label(profile: Dict[str, Any], target_brand: str) -> Optional[str]:
    if not profile:
        return None
    if target_brand != "garmin" and profile.get("garmin_connected"):
        return "佳明 Garmin"
    if target_brand != "coros" and profile.get("coros_connected"):
        return "高驰 COROS"
    if target_brand != "apple_watch" and profile.get("apple_watch_connected"):
        return "Apple Watch"
    if target_brand != "huawei" and profile.get("huawei_connected"):
        return "华为手表"
    if target_brand != "suunto" and profile.get("suunto_connected"):
        return "颂拓 Suunto"
    return None


@router.post("/apple-watch/bind")
def bind_apple_watch(request: WatchStatusBindRequest, http_req: Request = None):
    """Marks Apple Watch (HealthKit / screenshot / track sync) as bound on the user's profile."""
    from datetime import datetime
    from utils.local_store import LocalStore

    _verify_watch_bind_caller(http_req, request.uid)

    curr_p = LocalStore.get_profile(request.uid) or {}
    if curr_p.get("garmin_connected"):
        raise HTTPException(
            status_code=400,
            detail="您当前已连接【佳明 Garmin】，每个账号仅限连接一个运动手表。如需切换为 Apple Watch，请先解绑佳明账号。"
        )
    if curr_p.get("coros_connected"):
        raise HTTPException(
            status_code=400,
            detail="您当前已连接【高驰 COROS】，每个账号仅限连接一个运动手表。如需切换为 Apple Watch，请先解绑高驰账号。"
        )

    now_iso = datetime.utcnow().isoformat() + "Z"
    LocalStore.upsert_profile(request.uid, {
        "apple_watch_connected": 1,
        "huawei_connected": 0,
        "suunto_connected": 0,
        "apple_watch_last_sync_at": now_iso,
    })
    if request.inviter_uid:
        LocalStore.record_referral(request.inviter_uid, request.uid)
    final_p = LocalStore.get_profile(request.uid) or {}
    return {
        "success": True,
        "connected": True,
        "uid": request.uid,
        "display_name": final_p.get("display_name") or "跑者",
        "avatar_url": final_p.get("avatar_url") or "",
        "garmin_connected": bool(final_p.get("garmin_connected")),
        "garmin_email": final_p.get("garmin_email") or "",
        "garmin_domain": final_p.get("garmin_domain") or "garmin.cn",
        "coros_connected": bool(final_p.get("coros_connected")),
        "coros_account": final_p.get("coros_account") or "",
        "coros_domain": final_p.get("coros_domain") or "teamcnapi.coros.com",
        "apple_watch_connected": True,
        "huawei_connected": False,
        "huawei_account": final_p.get("huawei_account") or "",
        "suunto_connected": False,
        "suunto_account": final_p.get("suunto_account") or "",
        "message": "Apple Watch 已成功连接 ✓ 可点击【选运动截图导入】或【导入 GPX/TCX】同步跑步记录"
    }


@router.post("/apple-watch/unbind")
def unbind_apple_watch(request: WatchStatusBindRequest, http_req: Request = None):
    """Unbinds Apple Watch from the user's profile."""
    from utils.local_store import LocalStore

    _verify_watch_bind_caller(http_req, request.uid)

    LocalStore.upsert_profile(request.uid, {
        "apple_watch_connected": 0,
    })
    return {
        "success": True,
        "connected": False,
        "removed_activities": 0,
        "message": "Apple Watch 已解除连接"
    }


@router.post("/huawei/bind")
def bind_huawei_watch(request: WatchStatusBindRequest, http_req: Request = None):
    """Marks Huawei Watch (via screenshot / track file / Apple Health bridge) as bound."""
    from datetime import datetime
    from utils.local_store import LocalStore

    _verify_watch_bind_caller(http_req, request.uid)

    curr_p = LocalStore.get_profile(request.uid) or {}
    if curr_p.get("garmin_connected"):
        raise HTTPException(
            status_code=400,
            detail="您当前已连接【佳明 Garmin】，每个账号仅限连接一个运动手表。如需切换为华为手表，请先解绑佳明账号。"
        )
    if curr_p.get("coros_connected"):
        raise HTTPException(
            status_code=400,
            detail="您当前已连接【高驰 COROS】，每个账号仅限连接一个运动手表。如需切换为华为手表，请先解绑高驰账号。"
        )

    now_iso = datetime.utcnow().isoformat() + "Z"
    acc = (request.account or "华为运动健康 App").strip()
    LocalStore.upsert_profile(request.uid, {
        "huawei_connected": 1,
        "apple_watch_connected": 0,
        "suunto_connected": 0,
        "huawei_account": acc,
        "huawei_last_sync_at": now_iso,
    })
    if request.inviter_uid:
        LocalStore.record_referral(request.inviter_uid, request.uid)
    final_p = LocalStore.get_profile(request.uid) or {}
    return {
        "success": True,
        "connected": True,
        "uid": request.uid,
        "display_name": final_p.get("display_name") or "跑者",
        "avatar_url": final_p.get("avatar_url") or "",
        "garmin_connected": bool(final_p.get("garmin_connected")),
        "garmin_email": final_p.get("garmin_email") or "",
        "garmin_domain": final_p.get("garmin_domain") or "garmin.cn",
        "coros_connected": bool(final_p.get("coros_connected")),
        "coros_account": final_p.get("coros_account") or "",
        "coros_domain": final_p.get("coros_domain") or "teamcnapi.coros.com",
        "apple_watch_connected": False,
        "huawei_connected": True,
        "huawei_account": acc,
        "suunto_connected": False,
        "suunto_account": final_p.get("suunto_account") or "",
        "message": "华为手表已成功连接 ✓ 可点击【选运动截图导入】或【导入 GPX/TCX】同步跑步记录"
    }


@router.post("/huawei/unbind")
def unbind_huawei_watch(request: WatchStatusBindRequest, http_req: Request = None):
    """Unbinds Huawei Watch from the user's profile (preserving imported activities)."""
    from utils.local_store import LocalStore

    _verify_watch_bind_caller(http_req, request.uid)

    LocalStore.upsert_profile(request.uid, {
        "huawei_connected": 0,
    })
    return {
        "success": True,
        "connected": False,
        "removed_activities": 0,
        "message": "华为手表已解除连接"
    }


@router.post("/suunto/bind")
def bind_suunto_watch(request: WatchStatusBindRequest, http_req: Request = None):
    """Marks Suunto Watch (via screenshot / FIT/GPX track file / Apple Health bridge) as bound."""
    from datetime import datetime
    from utils.local_store import LocalStore

    _verify_watch_bind_caller(http_req, request.uid)

    curr_p = LocalStore.get_profile(request.uid) or {}
    if curr_p.get("garmin_connected"):
        raise HTTPException(
            status_code=400,
            detail="您当前已连接【佳明 Garmin】，每个账号仅限连接一个运动手表。如需切换为颂拓 Suunto，请先解绑佳明账号。"
        )
    if curr_p.get("coros_connected"):
        raise HTTPException(
            status_code=400,
            detail="您当前已连接【高驰 COROS】，每个账号仅限连接一个运动手表。如需切换为颂拓 Suunto，请先解绑高驰账号。"
        )

    now_iso = datetime.utcnow().isoformat() + "Z"
    acc = (request.account or "Suunto App").strip()
    LocalStore.upsert_profile(request.uid, {
        "suunto_connected": 1,
        "apple_watch_connected": 0,
        "huawei_connected": 0,
        "suunto_account": acc,
        "suunto_last_sync_at": now_iso,
    })
    if request.inviter_uid:
        LocalStore.record_referral(request.inviter_uid, request.uid)
    final_p = LocalStore.get_profile(request.uid) or {}
    return {
        "success": True,
        "connected": True,
        "uid": request.uid,
        "display_name": final_p.get("display_name") or "跑者",
        "avatar_url": final_p.get("avatar_url") or "",
        "garmin_connected": bool(final_p.get("garmin_connected")),
        "garmin_email": final_p.get("garmin_email") or "",
        "garmin_domain": final_p.get("garmin_domain") or "garmin.cn",
        "coros_connected": bool(final_p.get("coros_connected")),
        "coros_account": final_p.get("coros_account") or "",
        "coros_domain": final_p.get("coros_domain") or "teamcnapi.coros.com",
        "apple_watch_connected": False,
        "huawei_connected": False,
        "huawei_account": final_p.get("huawei_account") or "",
        "suunto_connected": True,
        "suunto_account": acc,
        "message": "颂拓 Suunto 手表已成功连接 ✓ 可点击【选运动截图导入】或【导入 FIT/GPX】同步跑步记录"
    }


@router.post("/suunto/unbind")
def unbind_suunto_watch(request: WatchStatusBindRequest, http_req: Request = None):
    """Unbinds Suunto Watch from the user's profile (preserving imported activities)."""
    from utils.local_store import LocalStore

    _verify_watch_bind_caller(http_req, request.uid)

    LocalStore.upsert_profile(request.uid, {
        "suunto_connected": 0,
    })
    return {
        "success": True,
        "connected": False,
        "removed_activities": 0,
        "message": "颂拓 Suunto 手表已解除连接"
    }


# ── Dynamic WeChat Mini-Program QR Scan Login for Web (wxacode.getUnlimited) ──

class WebQrScanRequest(BaseModel):
    scene_id: str
    display_name: Optional[str] = None
    avatar_url: Optional[str] = None


class WebQrConfirmRequest(BaseModel):
    scene_id: str
    code: Optional[str] = None
    display_name: Optional[str] = None
    avatar_url: Optional[str] = None


class WebQrCreateRequest(BaseModel):
    env_version: Optional[str] = None


@router.post("/wechat/web-qr/create")
def create_wechat_web_qr_login(request: Optional[WebQrCreateRequest] = None):
    """
    Creates a 5-minute dynamic WeChat Mini-Program QR login session for Web.
    Generates an official `wxacode.getUnlimited` code pointing to `pages/share/share?scene=wlogin_<hex>`.
    """
    import base64
    import secrets
    from utils.local_store import LocalStore

    scene_id = f"wlogin_{secrets.token_hex(8)}"  # 23 chars (<= 32 WeChat scene limit)
    sess = LocalStore.create_web_qr_session(scene_id, ttl_seconds=300)

    req_env = (request.env_version if request and request.env_version else "").strip().lower()
    raw_state = req_env or (getattr(settings, "WECHAT_MINIPROGRAM_STATE", "formal") or "formal").lower()
    env_map = {"formal": "release", "release": "release", "trial": "trial", "developer": "develop", "develop": "develop"}
    env_version = env_map.get(raw_state, "release")

    img_bytes = wechat_client.get_wxacode_unlimit(
        scene=scene_id,
        page="pages/share/share",
        width=320,
        env_version=env_version,
    )
    b64_str = None
    if img_bytes:
        mime = "image/png" if img_bytes[:4] == b"\x89PNG" else "image/jpeg"
        b64_str = f"data:{mime};base64,{base64.b64encode(img_bytes).decode('ascii')}"

    return {
        "scene_id": scene_id,
        "env_version": env_version,
        "qrcode_base64": b64_str,
        "has_official_wxacode": bool(b64_str),
        "miniapp_path": f"/pages/share/share?scene={scene_id}",
        "expires_in": sess["expires_in"],
        "expires_at": sess["expires_at"],
    }


@router.post("/wechat/web-qr/scan")
def mark_wechat_web_qr_scanned(request: WebQrScanRequest):
    """Marks a Web QR login session as scanned when the user opens the Mini-Program code on phone."""
    from utils.local_store import LocalStore

    scene_id = (request.scene_id or "").strip()
    if not scene_id.startswith("wlogin_"):
        raise HTTPException(status_code=400, detail="无效的扫码登录标识")

    ok = LocalStore.mark_web_qr_scanned(
        scene_id,
        display_name=(request.display_name or "").strip(),
        avatar_url=(request.avatar_url or "").strip(),
    )
    if not ok:
        raise HTTPException(status_code=400, detail="二维码已过期或已使用，请在电脑网页端刷新二维码")
    return {"success": True, "status": "scanned", "scene_id": scene_id}


@router.post("/wechat/web-qr/confirm")
def confirm_wechat_web_qr_login(
    request: WebQrConfirmRequest,
    authorization: Optional[str] = Header(None),
):
    """
    Confirms Web QR login from inside the WeChat Mini-Program.
    Strictly authenticates the caller via Mini-Program Bearer JWT or fresh WeChat `code` (jscode2session).
    """
    import jwt
    from datetime import datetime
    from utils.local_store import LocalStore

    scene_id = (request.scene_id or "").strip()
    if not scene_id.startswith("wlogin_"):
        raise HTTPException(status_code=400, detail="无效的扫码登录标识")

    caller_uid: Optional[str] = None

    if authorization and authorization.startswith("Bearer "):
        token = authorization.split(" ", 1)[1].strip()
        try:
            payload = jwt.decode(
                token,
                settings.SUPABASE_JWT_SECRET,
                algorithms=["HS256"],
                options={"verify_aud": False},
            )
            caller_uid = payload.get("uid") or payload.get("sub")
        except jwt.PyJWTError:
            raise HTTPException(status_code=401, detail="小程序登录态已失效，请重新授权后再确认")

    if not caller_uid and request.code:
        res = wechat_client.code_to_session(request.code)
        if res and res.get("openid"):
            openid = res["openid"]
            unionid = (res.get("unionid") or "").strip() or None
            prof_wx = LocalStore.get_profile_by_unionid(unionid) if unionid else None
            if not prof_wx:
                prof_wx = LocalStore.get_profile_by_openid(openid)
            if prof_wx:
                caller_uid = prof_wx["id"]
            else:
                if is_solo_registration_paused():
                    return JSONResponse(
                        status_code=403,
                        content={
                            "code": "INVITE_ONLY_REGISTRATION",
                            "detail": "当前已暂停自由跑者自主注册，请先通过跑团团长或教练的邀请卡加入跑团后再扫码登录网页端。",
                            "solo_registration_paused": True,
                        },
                    )
                caller_uid = f"u_wx_{hashlib.md5(openid.encode('utf-8')).hexdigest()[:10]}"
                LocalStore.upsert_profile(caller_uid, {
                    "id": caller_uid,
                    "wechat_openid": openid,
                    "wechat_unionid": unionid,
                    "display_name": (request.display_name or "").strip() or f"跑者_{caller_uid[-4:]}",
                    "avatar_url": (request.avatar_url or "").strip(),
                    "garmin_connected": 0,
                    "created_at": datetime.utcnow().isoformat() + "Z",
                })
            LocalStore.bind_user_identity(caller_uid, "wechat_openid", openid)
            if unionid:
                LocalStore.bind_user_identity(caller_uid, "wechat_unionid", unionid)

    if not caller_uid:
        raise HTTPException(status_code=401, detail="安全拦截：请先在微信小程序内完成微信授权登录")

    canonical_uid = LocalStore.resolve_user_id(caller_uid)
    prof = LocalStore.get_profile(canonical_uid)
    if not prof:
        raise HTTPException(status_code=404, detail="未找到对应的跑者档案，请重新进入小程序后再试")

    disp_name = prof.get("display_name") or (request.display_name or "").strip() or "微信跑者"
    avatar = prof.get("avatar_url") or (request.avatar_url or "").strip()
    ok = LocalStore.confirm_web_qr_session(scene_id, canonical_uid, display_name=disp_name, avatar_url=avatar)
    if not ok:
        raise HTTPException(status_code=400, detail="二维码已过期或已被使用，请在网页端点击刷新二维码")

    return {
        "success": True,
        "status": "confirmed",
        "uid": canonical_uid,
        "display_name": disp_name,
    }


@router.get("/wechat/web-qr/status/{scene_id}")
def poll_wechat_web_qr_status(scene_id: str):
    """
    Polls a Web QR login session. When confirmed, atomically consumes the session once
    and issues a 30-day JWT session identical to Web email/watch login.
    """
    import time
    import jwt
    from utils.local_store import LocalStore

    clean_scene = (scene_id or "").strip()
    sess = LocalStore.get_web_qr_session(clean_scene)
    if not sess:
        return {"status": "expired", "message": "二维码不存在或已过期"}

    if sess["status"] == "confirmed":
        consumed = LocalStore.consume_web_qr_session(clean_scene)
        if not consumed:
            return {"status": "consumed"}
        uid = LocalStore.resolve_user_id(consumed["user_id"])
        prof = LocalStore.get_profile(uid) or {}
        email_val = prof.get("email") or prof.get("garmin_email") or prof.get("coros_account") or ""
        payload = {
            "sub": uid,
            "uid": uid,
            "email": email_val,
            "aud": "authenticated",
            "exp": int(time.time()) + 86400 * 30,
            "iat": int(time.time()),
        }
        token = jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm="HS256")
        disp_name = prof.get("display_name") or consumed.get("display_name") or "微信跑者"
        avatar_val = prof.get("avatar_url") or consumed.get("avatar_url") or ""
        garmin_conn = bool(prof.get("garmin_connected"))
        coros_conn = bool(prof.get("coros_connected"))
        return {
            "status": "confirmed",
            "token": token,
            "uid": uid,
            "user": {
                "id": uid,
                "email": email_val,
                "display_name": disp_name,
                "avatar_url": avatar_val,
                "garmin_connected": garmin_conn or coros_conn,
                "coros_connected": coros_conn,
                "apple_watch_connected": bool(prof.get("apple_watch_connected")),
                "huawei_connected": bool(prof.get("huawei_connected")),
                "suunto_connected": bool(prof.get("suunto_connected")),
                "is_coach_or_owner": LocalStore.is_user_coach_or_owner(uid),
                "is_admin": LocalStore.is_super_admin(uid),
            },
        }

    return {
        "status": sess["status"],
        "display_name": sess.get("display_name") or "",
        "avatar_url": sess.get("avatar_url") or "",
    }

