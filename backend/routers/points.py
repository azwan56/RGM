"""
FastAPI Router for Pillar D: Wanpao Points System (`/api/points`)

Provides public rules discovery, strict-auth / IDOR-protected personal points
summary & recalculation, platform/club leaderboards, and super-admin backfill.
"""

from typing import Any, Dict, Optional, Tuple

import jwt
from fastapi import APIRouter, Depends, HTTPException, Query, Request

from config import settings
from routers.admin import verify_super_admin
from utils.local_store import LocalStore
from utils.points_engine import (
    POINTS_SOURCE_TYPES,
    backfill_all_users_points,
    get_points_leaderboard,
    get_points_rules_spec,
    get_user_points_summary,
    recalculate_user_points,
)
from utils.security import is_strict_auth_mode

router = APIRouter()


def _extract_auth_identity(request: Optional[Request]) -> Tuple[Optional[str], bool]:
    """
    Extracts `(token_uid, is_super_admin)` from `request.state` or falls back to
    decoding the Bearer JWT header directly (for standalone router mounts).
    """
    if request is None:
        return None, False

    state_uid = getattr(getattr(request, "state", None), "user_id", None)
    state_sa = bool(getattr(getattr(request, "state", None), "is_super_admin", False))
    if state_uid or state_sa:
        return state_uid, state_sa

    auth_header = request.headers.get("Authorization") or ""
    if not auth_header.startswith("Bearer "):
        return None, False

    token = auth_header.split(" ", 1)[1].strip()
    if not token:
        return None, False

    try:
        payload = jwt.decode(
            token,
            settings.SUPABASE_JWT_SECRET,
            algorithms=["HS256"],
            options={"verify_aud": False},
        )
        uid = payload.get("sub") or payload.get("uid")
        is_sa = bool(payload.get("is_super_admin", False))
        return uid, is_sa
    except Exception:
        if (
            not is_strict_auth_mode()
            and settings.ENVIRONMENT.lower() != "production"
            and not token.startswith("eyJ")
        ):
            import os

            if os.getenv("RGM_ALLOW_TEST_RAW_TOKEN") == "1":
                return token, False
        raise HTTPException(status_code=401, detail="登录凭证已过期或无效，请重新登录")


def _verify_self_or_super_admin(request: Optional[Request], target_uid: str) -> None:
    """Enforces strict auth and IDOR protection: only `target_uid` or super_admin may access."""
    if not target_uid or not str(target_uid).strip():
        raise HTTPException(status_code=400, detail="缺少用户标识")

    token_uid, token_is_sa = _extract_auth_identity(request)
    if is_strict_auth_mode() and not token_uid and not token_is_sa:
        raise HTTPException(status_code=401, detail="安全拦截：请先登录后再访问积分数据")

    canon_target = LocalStore.resolve_user_id(target_uid)

    if token_uid:
        if token_is_sa or LocalStore.is_super_admin(token_uid):
            return
        canon_caller = LocalStore.resolve_user_id(token_uid)
        if canon_caller != canon_target:
            raise HTTPException(status_code=403, detail="安全拦截：无权查看或操作他人积分数据")
        if request is not None:
            hdr_uid = (request.headers.get("x-user-id") or "").strip()
            if hdr_uid and LocalStore.resolve_user_id(hdr_uid) != canon_caller:
                raise HTTPException(status_code=403, detail="安全拦截：请求头 x-user-id 与当前登录身份不一致")
            for qp in ("viewer_uid", "operator_uid"):
                qv = (request.query_params.get(qp) or "").strip()
                if qv and LocalStore.resolve_user_id(qv) != canon_caller:
                    raise HTTPException(status_code=403, detail=f"安全拦截：请求参数 {qp} 与当前登录身份不一致")
        return

    if request is not None:
        hdr_uid = (request.headers.get("x-user-id") or "").strip()
        if hdr_uid and not LocalStore.is_super_admin(hdr_uid):
            if LocalStore.resolve_user_id(hdr_uid) != canon_target:
                raise HTTPException(status_code=403, detail="安全拦截：无权查看或操作他人积分数据")


def _validate_source_type_filter(source_type: Optional[str]) -> Optional[str]:
    clean = (source_type or "").strip() or None
    if clean and clean not in POINTS_SOURCE_TYPES:
        raise HTTPException(status_code=400, detail=f"无效的积分类型筛选: {clean}")
    return clean


@router.get("/rules")
def get_points_rules():
    """Public endpoint returning the official 6 rules of Wanpao Points (万跑积分制)."""
    return get_points_rules_spec()


@router.get("/me")
def get_my_points_summary(
    request: Request,
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    source_type: Optional[str] = Query(None),
    uid: Optional[str] = Query(None),
    user_id: Optional[str] = Query(None),
):
    """Returns the authenticated caller's points balance and ledger entries."""
    clean_type = _validate_source_type_filter(source_type)
    token_uid, token_is_sa = _extract_auth_identity(request)
    explicit_uid = (uid or user_id or "").strip() or None
    hdr_uid = (request.headers.get("x-user-id") or "").strip() or None

    if token_uid:
        if not token_is_sa and not LocalStore.is_super_admin(token_uid):
            canon_caller = LocalStore.resolve_user_id(token_uid)
            for candidate in (explicit_uid, hdr_uid):
                if candidate and LocalStore.resolve_user_id(candidate) != canon_caller:
                    raise HTTPException(status_code=403, detail="安全拦截：无权查询他人积分数据")
            target_uid = canon_caller
        else:
            target_uid = explicit_uid or token_uid
    else:
        if is_strict_auth_mode():
            raise HTTPException(status_code=401, detail="安全拦截：请先登录后再查看个人积分")
        target_uid = explicit_uid or hdr_uid
        if not target_uid:
            raise HTTPException(status_code=401, detail="请先登录后再查看个人积分")

    return get_user_points_summary(
        target_uid,
        limit=limit,
        offset=offset,
        source_type=clean_type,
    )


@router.get("/summary/{uid}")
def get_user_points_summary_endpoint(
    uid: str,
    request: Request,
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    source_type: Optional[str] = Query(None),
):
    """Returns points balance and paginated ledger for `uid` (self or super_admin only)."""
    _verify_self_or_super_admin(request, uid)
    clean_type = _validate_source_type_filter(source_type)
    return get_user_points_summary(
        uid,
        limit=limit,
        offset=offset,
        source_type=clean_type,
    )


@router.get("/leaderboard")
def get_points_leaderboard_endpoint(
    request: Request,
    scope: str = Query("platform"),
    club_id: Optional[str] = Query(None),
    time_range: str = Query("all"),
    limit: int = Query(50, ge=1, le=200),
    uid: Optional[str] = Query(None),
):
    """Returns platform or club points leaderboard for `month`, `year`, or `all`."""
    token_uid, token_is_sa = _extract_auth_identity(request)
    if is_strict_auth_mode() and not token_uid and not token_is_sa:
        raise HTTPException(status_code=401, detail="安全拦截：请先登录后再查看积分榜")

    hdr_uid = (request.headers.get("x-user-id") or "").strip() or None
    viewer_uid = token_uid or hdr_uid or ((uid or "").strip() or None)

    clean_scope = (scope or "platform").strip().lower()
    if clean_scope == "club":
        if not club_id or not club_id.strip():
            raise HTTPException(status_code=400, detail="查询跑团积分榜必须提供 club_id")
        if viewer_uid and not token_is_sa and not LocalStore.is_super_admin(viewer_uid):
            try:
                LocalStore.validate_sub_club_access(club_id, viewer_uid)
            except ValueError as err:
                raise HTTPException(status_code=403, detail=str(err))

    try:
        return get_points_leaderboard(
            scope=clean_scope,
            club_id=club_id,
            time_range=time_range,
            limit=limit,
            viewer_uid=viewer_uid,
        )
    except ValueError as err:
        msg = str(err)
        status_code = 404 if "不存在" in msg else 400
        raise HTTPException(status_code=status_code, detail=msg)


@router.post("/recalculate/{uid}")
def recalculate_user_points_endpoint(uid: str, request: Request):
    """Recalculates all point rules for `uid` (self or super_admin only)."""
    _verify_self_or_super_admin(request, uid)
    result = recalculate_user_points(uid)
    return {"success": True, **result}


@router.post("/admin/backfill")
def admin_backfill_points_endpoint(admin_info: Dict[str, Any] = Depends(verify_super_admin)):
    """Super Admin endpoint to backfill and reconcile points across all formal runners."""
    result = backfill_all_users_points()
    return {
        "success": True,
        "operator": admin_info.get("email") or admin_info.get("sub") or "super_admin",
        **result,
    }
