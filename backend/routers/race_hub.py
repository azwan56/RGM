"""
FastAPI Router for Race Squads, Global Race Calendar, Open Group Runs Plaza,
and User Race-Squad Creation Requests (mounted at `/api/races`).
"""

import logging
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

import utils.local_store as ls_mod
from routers.admin import verify_super_admin
from utils.race_calendar_crawler import (
    generate_90day_pending_race_squads,
    list_sync_runs,
    recheck_upcoming_races_against_official_sites,
    run_weekly_global_race_crawl,
    verify_race_with_official_source,
)
from utils.race_squad_store import (
    OPEN_STANDALONE_CLUB_ID,
    clone_race_squad,
    close_expired_race_squads_and_open_runs,
    close_race_squad,
    create_open_group_run,
    create_race_squad,
    create_squad_from_calendar_race,
    get_calendar_race,
    get_open_group_run_detail,
    get_race_squad_detail,
    ignore_calendar_race,
    ignore_race_squad_draft,
    join_open_group_run,
    join_race_squad,
    leave_open_group_run,
    leave_race_squad,
    list_global_race_calendar,
    list_open_group_runs,
    list_race_squad_requests,
    list_race_squads,
    open_upcoming_race_squads,
    publish_race_squad,
    review_race_squad_request,
    seed_initial_race_catalog_and_squads,
    send_closing_soon_reminders,
    submit_race_squad_request,
    update_calendar_race,
    update_race_squad,
    upsert_calendar_race,
)
from utils.security import is_strict_auth_mode
from utils.wechat import wechat_client

logger = logging.getLogger("router_race_hub")
router = APIRouter()


# ─────────────────────────────────────────────────────────────────────────────
# Auth, UGC Safety & Error Mapping Helpers
# ─────────────────────────────────────────────────────────────────────────────

def _resolve_caller(
    request: Optional[Request],
    explicit_uid: Optional[str] = None,
    required: bool = True,
) -> Optional[str]:
    """
    Resolves acting user_id from JWT middleware (`request.state.user_id`) and
    explicit payload/query fields, enforcing `is_strict_auth_mode()` and blocking
    cross-user spoofing when a JWT is present.
    """
    token_uid = getattr(getattr(request, "state", None), "user_id", None) if request else None
    token_is_sa = bool(getattr(getattr(request, "state", None), "is_super_admin", False)) if request else False
    req_uid = (explicit_uid or "").strip() or None
    header_uid = (request.headers.get("x-user-id") or "").strip() or None if request else None

    if token_is_sa:
        return req_uid or token_uid or "rgm_super_admin"

    if token_uid:
        canon_token = ls_mod.LocalStore.resolve_user_id(token_uid)
        is_sa_user = ls_mod.LocalStore.is_super_admin(token_uid)
        for candidate in (req_uid, header_uid):
            if candidate and not is_sa_user:
                if ls_mod.LocalStore.resolve_user_id(candidate) != canon_token:
                    raise HTTPException(status_code=403, detail="安全拦截：操作身份与当前登录账号不一致")
        return req_uid if (is_sa_user and req_uid) else token_uid

    if is_strict_auth_mode():
        if required:
            raise HTTPException(status_code=401, detail="安全拦截：请先登录后再操作")
        return None

    uid = req_uid or header_uid
    if required and not uid:
        raise HTTPException(status_code=401, detail="缺少用户身份标识，请先登录")
    return uid


def _check_ugc(user_id: Optional[str], *texts: Optional[str], scene: int = 2) -> None:
    """Runs WeChat msg_sec_check UGC moderation across non-empty user text fields."""
    combined = "\n".join(str(t).strip() for t in texts if t and str(t).strip())
    if not combined:
        return
    openid = None
    if user_id:
        prof = ls_mod.LocalStore.get_profile(user_id) or {}
        openid = prof.get("wechat_openid")
    wechat_client.ensure_ugc_text_safe(combined, openid=openid, scene=scene)


def _raise_value_http(exc: ValueError) -> None:
    msg = str(exc)
    if any(k in msg for k in ("不存在", "尚未发布")):
        raise HTTPException(status_code=404, detail=msg)
    raise HTTPException(status_code=400, detail=msg)


def _assert_can_host_club_open_run(club_id: str, caller_uid: str) -> None:
    """Verifies caller belongs to `club_id` (or is super admin) when hosting an open plaza run."""
    if ls_mod.LocalStore.is_super_admin(caller_uid):
        return
    try:
        ls_mod.LocalStore.validate_sub_club_access(club_id, caller_uid)
    except ValueError as exc:
        raise HTTPException(status_code=403, detail=str(exc))

    canon_uid = ls_mod.LocalStore.resolve_user_id(caller_uid)
    with ls_mod.db_connect() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT owner_id FROM clubs WHERE id = ? LIMIT 1", (club_id,))
        c_row = cursor.fetchone()
        if not c_row:
            raise HTTPException(status_code=404, detail="所属跑团不存在")
        if c_row[0] == canon_uid:
            return
        cursor.execute(
            "SELECT 1 FROM club_memberships WHERE club_id = ? AND user_id = ? AND status = 'active' LIMIT 1",
            (club_id, canon_uid),
        )
        if not cursor.fetchone():
            raise HTTPException(status_code=403, detail="仅本跑团成员可代表该跑团发布公开约跑")


# ─────────────────────────────────────────────────────────────────────────────
# Pydantic Request Schemas
# ─────────────────────────────────────────────────────────────────────────────

class JoinRaceSquadRequest(BaseModel):
    user_id: Optional[str] = None
    pace_group: Optional[str] = None
    target_time: Optional[str] = None
    sync_race_plan: bool = True


class LeaveRaceActionRequest(BaseModel):
    user_id: Optional[str] = None


class CreateOpenGroupRunRequest(BaseModel):
    creator_uid: Optional[str] = None
    user_id: Optional[str] = None
    club_id: Optional[str] = None
    title: str
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    start_time: Optional[str] = None
    meet_time: Optional[str] = None
    location: Optional[str] = None
    location_detail: Optional[str] = None
    city: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    cover_image: Optional[str] = None
    target_km: Optional[float] = 10.0
    pace_requirement: Optional[str] = None
    max_participants: Optional[int] = 0
    rules: Optional[str] = None
    description: Optional[str] = None
    visibility_mode: Optional[str] = "public"
    publish_to_plaza: bool = False
    auto_close_at: Optional[str] = None


class JoinOpenGroupRunRequest(BaseModel):
    user_id: Optional[str] = None
    pace_group: Optional[str] = None
    runner_role: Optional[str] = None
    checkin_note: Optional[str] = None


class SubmitRaceSquadRequestModel(BaseModel):
    requester_uid: Optional[str] = None
    user_id: Optional[str] = None
    race_name: str
    race_date: str
    race_start_time: Optional[str] = "07:00"
    race_city: Optional[str] = None
    race_category: Optional[str] = "marathon"
    race_distance_km: Optional[float] = None
    description: Optional[str] = None


class AdminCreateRaceSquadRequest(BaseModel):
    race_name: str
    race_date: str
    race_end_date: Optional[str] = None
    race_start_time: Optional[str] = "07:00"
    race_category: Optional[str] = "marathon"
    race_distance_km: Optional[float] = None
    distances: Optional[List[Dict[str, Any]]] = None
    race_city: Optional[str] = ""
    race_location: Optional[str] = ""
    description: Optional[str] = ""
    logo_url: Optional[str] = None
    status: Optional[str] = "active"
    calendar_race_id: Optional[str] = None


class AdminUpdateRaceSquadRequest(BaseModel):
    name: Optional[str] = None
    race_name: Optional[str] = None
    race_date: Optional[str] = None
    race_end_date: Optional[str] = None
    race_start_time: Optional[str] = None
    race_category: Optional[str] = None
    race_distance_km: Optional[float] = None
    distances: Optional[List[Dict[str, Any]]] = None
    city: Optional[str] = None
    race_location: Optional[str] = None
    auto_close_at: Optional[str] = None
    description: Optional[str] = None
    logo_url: Optional[str] = None
    status: Optional[str] = None


class AdminCloneRaceSquadRequest(BaseModel):
    race_date: str
    race_name: Optional[str] = None
    race_start_time: Optional[str] = None
    race_end_date: Optional[str] = None
    status: Optional[str] = "active"


class AdminUpsertCalendarRaceRequest(BaseModel):
    id: Optional[str] = None
    race_name: str
    race_name_en: Optional[str] = None
    race_category: Optional[str] = "marathon"
    country: Optional[str] = None
    region: Optional[str] = "china"
    city: Optional[str] = None
    location: Optional[str] = None
    race_date: str
    race_end_date: Optional[str] = None
    race_start_time: Optional[str] = "07:00"
    distance_km: Optional[float] = None
    distances: Optional[List[Dict[str, Any]]] = None
    elevation_gain_m: Optional[float] = None
    race_level: Optional[str] = None
    registration_status: Optional[str] = None
    official_url: Optional[str] = None
    registration_guide: Optional[str] = None
    registration_qr_url: Optional[str] = None
    registration_pay_qr_url: Optional[str] = None
    logo_url: Optional[str] = None
    source_summary: Optional[str] = None
    description: Optional[str] = None
    status: Optional[str] = "active"
    verify_official: bool = False
    auto_sync_official: bool = False


class AdminUpdateCalendarRaceRequest(BaseModel):
    race_name: Optional[str] = None
    race_name_en: Optional[str] = None
    race_category: Optional[str] = None
    country: Optional[str] = None
    region: Optional[str] = None
    city: Optional[str] = None
    location: Optional[str] = None
    race_date: Optional[str] = None
    race_end_date: Optional[str] = None
    race_start_time: Optional[str] = None
    distance_km: Optional[float] = None
    distances: Optional[List[Dict[str, Any]]] = None
    elevation_gain_m: Optional[float] = None
    race_level: Optional[str] = None
    registration_status: Optional[str] = None
    official_url: Optional[str] = None
    registration_guide: Optional[str] = None
    registration_qr_url: Optional[str] = None
    registration_pay_qr_url: Optional[str] = None
    logo_url: Optional[str] = None
    source_summary: Optional[str] = None
    description: Optional[str] = None
    status: Optional[str] = None
    squad_auto_state: Optional[str] = None
    date_changed_alert: Optional[bool] = None
    verify_official: bool = False
    auto_sync_official: bool = False


class AdminVerifyCalendarRaceRequest(BaseModel):
    calendar_race_id: Optional[str] = None
    race_name: Optional[str] = None
    race_date: Optional[str] = None
    race_end_date: Optional[str] = None
    race_start_time: Optional[str] = None
    official_url: Optional[str] = None
    city: Optional[str] = None
    race_category: Optional[str] = None
    apply_updates: bool = False


class AdminRecheckOfficialRequest(BaseModel):
    days: int = Field(default=180, ge=7, le=365)
    limit: int = Field(default=20, ge=1, le=50)
    auto_apply: bool = True


class AdminFetchRaceLogoRequest(BaseModel):
    official_url: Optional[str] = None
    race_name: Optional[str] = None
    club_id: Optional[str] = None
    calendar_race_id: Optional[str] = None
    race_category: Optional[str] = None


class AdminCrawlRequest(BaseModel):
    enable_live_search: bool = True
    trigger_source: str = "admin"


class AdminCreateSquadFromCalendarRequest(BaseModel):
    publish: bool = True


class AdminOpenUpcomingSquadsRequest(BaseModel):
    days: int = Field(default=90, ge=7, le=365)
    calendar_race_ids: Optional[List[str]] = None
    publish: bool = True
    include_ignored: bool = False


class ReviewRaceSquadRequestModel(BaseModel):
    action: str  # 'approve' | 'reject'
    admin_note: Optional[str] = None
    race_name: Optional[str] = None
    race_date: Optional[str] = None
    race_start_time: Optional[str] = None
    race_city: Optional[str] = None
    race_location: Optional[str] = None
    race_category: Optional[str] = None
    race_distance_km: Optional[float] = None
    description: Optional[str] = None


# ─────────────────────────────────────────────────────────────────────────────
# Global Race Calendar (Public Read)
# ─────────────────────────────────────────────────────────────────────────────

@router.get("/calendar")
def get_global_race_calendar_endpoint(
    region: Optional[str] = None,
    category: Optional[str] = None,
    month: Optional[str] = None,
    search: Optional[str] = None,
    status: Optional[str] = "active",
    limit: int = Query(100, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    """Lists verified upcoming China & Global marathons, half marathons, 10Ks, and trail races."""
    return list_global_race_calendar(
        region=region,
        category=category,
        month=month,
        search=search,
        status=status,
        limit=limit,
        offset=offset,
    )


@router.get("/calendar/{calendar_race_id}")
def get_calendar_race_detail_endpoint(calendar_race_id: str):
    """Returns a single entry from `global_race_calendar`."""
    try:
        return {"race": get_calendar_race(calendar_race_id)}
    except ValueError as exc:
        _raise_value_http(exc)


# ─────────────────────────────────────────────────────────────────────────────
# Race Squads (Public Read & Authenticated Join/Leave)
# ─────────────────────────────────────────────────────────────────────────────

@router.get("/squads")
def list_race_squads_endpoint(
    request: Request,
    user_id: Optional[str] = None,
    status: Optional[str] = "active",
    category: Optional[str] = None,
    city: Optional[str] = None,
    search: Optional[str] = None,
    include_closed: bool = False,
):
    """Lists active (and optionally closed) race squads; `pending_publish` drafts stay hidden."""
    caller_uid = _resolve_caller(request, user_id, required=False)
    squads = list_race_squads(
        user_id=caller_uid,
        status_filter=status,
        include_pending=False,
        include_closed=include_closed,
        search=search,
        category=category,
        city=city,
    )
    return {"squads": squads, "total": len(squads)}


@router.get("/squads/{club_id}")
def get_race_squad_detail_endpoint(
    club_id: str,
    request: Request,
    user_id: Optional[str] = None,
):
    """Returns enriched detail for a published/closed race squad."""
    caller_uid = _resolve_caller(request, user_id, required=False)
    is_sa = bool(getattr(getattr(request, "state", None), "is_super_admin", False)) or (
        bool(caller_uid) and ls_mod.LocalStore.is_super_admin(caller_uid)
    )
    try:
        squad = get_race_squad_detail(club_id, user_id=caller_uid, is_admin=is_sa)
        return {"squad": squad}
    except ValueError as exc:
        _raise_value_http(exc)


@router.post("/squads/{club_id}/join")
def join_race_squad_endpoint(
    club_id: str,
    req: JoinRaceSquadRequest,
    request: Request,
):
    """Joins a race squad, auto-joins its primary race-day event, and optionally syncs race_plans."""
    caller_uid = _resolve_caller(request, req.user_id, required=True)
    _check_ugc(caller_uid, req.pace_group, scene=2)
    try:
        return join_race_squad(
            club_id=club_id,
            user_id=caller_uid,
            pace_group=req.pace_group,
            target_time=req.target_time,
            sync_race_plan=req.sync_race_plan,
        )
    except ValueError as exc:
        _raise_value_http(exc)


@router.post("/squads/{club_id}/leave")
def leave_race_squad_endpoint(
    club_id: str,
    request: Request,
    req: Optional[LeaveRaceActionRequest] = None,
):
    """Leaves a race squad and cancels the caller's primary race event registration."""
    caller_uid = _resolve_caller(request, req.user_id if req else None, required=True)
    return leave_race_squad(club_id=club_id, user_id=caller_uid)


# ─────────────────────────────────────────────────────────────────────────────
# Open Group Runs Plaza (公开约跑广场)
# ─────────────────────────────────────────────────────────────────────────────

@router.get("/open-runs")
def list_open_group_runs_endpoint(
    request: Request,
    user_id: Optional[str] = None,
    city: Optional[str] = None,
    search: Optional[str] = None,
    include_closed: bool = False,
    joined_only: bool = False,
):
    """Lists `open_public` group runs (plaza-published by default, or caller's joined runs when `joined_only=True`)."""
    caller_uid = _resolve_caller(request, user_id, required=False)
    runs = list_open_group_runs(
        user_id=caller_uid,
        city=city,
        search=search,
        include_closed=include_closed,
        joined_only=joined_only,
    )
    return {"open_runs": runs, "total": len(runs)}


@router.post("/open-runs")
def create_open_group_run_endpoint(
    req: CreateOpenGroupRunRequest,
    request: Request,
):
    """Creates a standalone or club-hosted open_public group run on the plaza."""
    explicit_uid = req.creator_uid or req.user_id
    caller_uid = _resolve_caller(request, explicit_uid, required=True)
    _check_ugc(
        caller_uid,
        req.title,
        req.city,
        req.location,
        req.location_detail,
        req.pace_requirement,
        req.rules,
        req.description,
        scene=2,
    )
    if req.club_id and req.club_id.strip() and req.club_id.strip() != OPEN_STANDALONE_CLUB_ID:
        _assert_can_host_club_open_run(req.club_id.strip(), caller_uid)

    try:
        ev = create_open_group_run(caller_uid, req.model_dump())
        return {"success": True, "open_run": ev}
    except ValueError as exc:
        _raise_value_http(exc)


@router.get("/open-runs/{event_id}")
def get_open_group_run_detail_endpoint(
    event_id: str,
    request: Request,
    user_id: Optional[str] = None,
):
    """Returns open group run detail, or a clean closed status payload when expired/closed."""
    caller_uid = _resolve_caller(request, user_id, required=False)
    try:
        ev = get_open_group_run_detail(event_id, user_id=caller_uid)
        return {"open_run": ev}
    except ValueError as exc:
        _raise_value_http(exc)


@router.post("/open-runs/{event_id}/join")
def join_open_group_run_endpoint(
    event_id: str,
    req: JoinOpenGroupRunRequest,
    request: Request,
):
    """Joins an active open_public group run."""
    caller_uid = _resolve_caller(request, req.user_id, required=True)
    _check_ugc(caller_uid, req.pace_group, req.runner_role, req.checkin_note, scene=2)
    try:
        ev = join_open_group_run(
            event_id=event_id,
            user_id=caller_uid,
            pace_group=req.pace_group,
            runner_role=req.runner_role,
            checkin_note=req.checkin_note,
        )
        return {"success": True, "open_run": ev}
    except ValueError as exc:
        _raise_value_http(exc)


@router.post("/open-runs/{event_id}/leave")
def leave_open_group_run_endpoint(
    event_id: str,
    request: Request,
    req: Optional[LeaveRaceActionRequest] = None,
):
    """Cancels registration in an open_public group run."""
    caller_uid = _resolve_caller(request, req.user_id if req else None, required=True)
    return leave_open_group_run(event_id=event_id, user_id=caller_uid)


# ─────────────────────────────────────────────────────────────────────────────
# User Race Squad Requests (申请建团)
# ─────────────────────────────────────────────────────────────────────────────

@router.post("/requests")
def submit_race_squad_request_endpoint(
    req: SubmitRaceSquadRequestModel,
    request: Request,
):
    """Submits a user request to create an official race squad for an unlisted race."""
    explicit_uid = req.requester_uid or req.user_id
    caller_uid = _resolve_caller(request, explicit_uid, required=True)
    _check_ugc(caller_uid, req.race_name, req.race_city, req.description, scene=2)
    try:
        created = submit_race_squad_request(caller_uid, req.model_dump())
        return {"success": True, "request": created}
    except ValueError as exc:
        _raise_value_http(exc)


@router.get("/requests/mine")
def get_my_race_squad_requests_endpoint(
    request: Request,
    user_id: Optional[str] = None,
):
    """Lists race-squad creation requests submitted by the authenticated caller."""
    caller_uid = _resolve_caller(request, user_id, required=True)
    reqs = list_race_squad_requests(requester_uid=caller_uid)
    return {"requests": reqs, "total": len(reqs)}


# ─────────────────────────────────────────────────────────────────────────────
# Super Admin Management Endpoints
# ─────────────────────────────────────────────────────────────────────────────

@router.get("/admin/squads")
def admin_list_race_squads_endpoint(
    status: Optional[str] = None,
    include_closed: bool = True,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: lists all race squads including `pending_publish` drafts and `closed`."""
    squads = list_race_squads(
        status_filter=status or "all",
        include_pending=True,
        include_closed=include_closed,
    )
    return {"squads": squads, "total": len(squads)}


@router.post("/admin/squads")
def admin_create_race_squad_endpoint(
    req: AdminCreateRaceSquadRequest,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: creates a race squad (active or pending_publish) with primary race-day event."""
    try:
        squad = create_race_squad(
            race_name=req.race_name,
            race_date=req.race_date,
            race_end_date=req.race_end_date,
            race_start_time=req.race_start_time,
            race_category=req.race_category,
            race_distance_km=req.race_distance_km,
            distances=req.distances,
            race_city=req.race_city,
            race_location=req.race_location,
            description=req.description,
            logo_url=req.logo_url,
            owner_id=admin_info.get("sub"),
            status=req.status or "active",
            calendar_race_id=req.calendar_race_id,
        )
        return {"success": True, "squad": squad}
    except ValueError as exc:
        _raise_value_http(exc)


@router.post("/admin/squads/{club_id}/publish")
def admin_publish_race_squad_endpoint(
    club_id: str,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: publishes a `pending_publish` race squad draft to `active`."""
    try:
        squad = publish_race_squad(club_id, admin_uid=admin_info.get("sub"))
        return {"success": True, "squad": squad}
    except ValueError as exc:
        _raise_value_http(exc)


@router.post("/admin/squads/{club_id}/close")
def admin_close_race_squad_endpoint(
    club_id: str,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: manually closes a race squad early and archives its events."""
    try:
        squad = close_race_squad(club_id)
        return {"success": True, "squad": squad}
    except ValueError as exc:
        _raise_value_http(exc)


@router.put("/admin/squads/{club_id}")
def admin_update_race_squad_endpoint(
    club_id: str,
    req: AdminUpdateRaceSquadRequest,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: edits race squad info (`auto_close_at`, `race_start_time`, `race_location`, `description`, `logo_url`, `status`, etc.)."""
    try:
        squad = update_race_squad(club_id, req.model_dump(exclude_unset=True))
        return {"success": True, "squad": squad}
    except ValueError as exc:
        _raise_value_http(exc)


@router.post("/admin/fetch-logo")
def admin_fetch_race_logo_endpoint(
    req: AdminFetchRaceLogoRequest,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: fetches official race logo from official website URL or returns best curated emblem."""
    import sqlite3
    from utils.local_store import DB_PATH
    from utils.race_squad_store import (
        _match_builtin_race_logo,
        fetch_official_race_logo_to_local,
        resolve_race_logo_url,
    )

    has_explicit_url = bool(str(req.official_url or "").strip())
    eff_url = str(req.official_url or "").strip()
    eff_name = str(req.race_name or "").strip()
    eff_cal_id = str(req.calendar_race_id or "").strip() or None
    eff_cat = str(req.race_category or "").strip() or None

    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        cur = conn.cursor()
        if req.club_id:
            cur.execute(
                """
                SELECT c.race_name, c.name, c.calendar_race_id, g.official_url, g.race_category
                FROM clubs c
                LEFT JOIN global_race_calendar g ON c.calendar_race_id = g.id
                WHERE c.id = ? LIMIT 1
                """,
                (req.club_id,),
            )
            crow = cur.fetchone()
            if crow:
                if not eff_name:
                    eff_name = str(crow["race_name"] or crow["name"] or "").strip()
                if not eff_cal_id and crow["calendar_race_id"]:
                    eff_cal_id = str(crow["calendar_race_id"])
                if not eff_url and crow["official_url"]:
                    eff_url = str(crow["official_url"])
                if not eff_cat and crow["race_category"]:
                    eff_cat = str(crow["race_category"])
        if eff_cal_id and (not eff_url or not eff_name or not eff_cat):
            cur.execute(
                "SELECT race_name, official_url, race_category FROM global_race_calendar WHERE id = ? LIMIT 1",
                (eff_cal_id,),
            )
            grow = cur.fetchone()
            if grow:
                if not eff_name:
                    eff_name = str(grow["race_name"] or "").strip()
                if not eff_url and grow["official_url"]:
                    eff_url = str(grow["official_url"])
                if not eff_cat and grow["race_category"]:
                    eff_cat = str(grow["race_category"])

    if not has_explicit_url:
        curated_official = _match_builtin_race_logo(
            eff_name,
            calendar_race_id=eff_cal_id,
            race_category=eff_cat,
            series_only=True,
        )
        if curated_official == "/api/race-logos/chiang_mai_utmb.jpg":
            return {
                "success": True,
                "logo_url": curated_official,
                "source": "official_bundled",
                "message": "已匹配官方赛事 Logo！",
            }

    fetched_url = fetch_official_race_logo_to_local(
        eff_url,
        race_key=eff_cal_id or req.club_id or eff_name,
    ) if eff_url else None
    if fetched_url:
        return {
            "success": True,
            "logo_url": fetched_url,
            "source": "official_website",
            "message": "已从赛事官网抓取并保存 Logo！",
        }

    fallback = resolve_race_logo_url(
        eff_name or "马拉松",
        calendar_race_id=eff_cal_id,
        race_category=eff_cat,
        official_url=None,
        allow_remote_fetch=False,
    )
    return {
        "success": True,
        "logo_url": fallback,
        "source": "builtin_emblem",
        "message": "未从官网提取到可用图片，已匹配内置赛事徽章，也可本地上传图片",
    }


@router.post("/admin/squads/{club_id}/ignore")
def admin_ignore_race_squad_draft_endpoint(
    club_id: str,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: deletes a `pending_publish` draft squad/events and marks linked calendar race `squad_auto_state='ignored'`."""
    try:
        return ignore_race_squad_draft(club_id)
    except ValueError as exc:
        _raise_value_http(exc)


@router.post("/admin/squads/{club_id}/clone")
def admin_clone_race_squad_endpoint(
    club_id: str,
    req: AdminCloneRaceSquadRequest,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: clones a closed/past race squad to a new edition/year."""
    try:
        squad = clone_race_squad(
            club_id,
            race_date=req.race_date,
            race_name=req.race_name,
            race_start_time=req.race_start_time,
            race_end_date=req.race_end_date,
            status=req.status or "active",
            admin_uid=admin_info.get("sub"),
        )
        return {"success": True, "squad": squad}
    except ValueError as exc:
        _raise_value_http(exc)


@router.get("/admin/calendar")
def admin_list_calendar_races_endpoint(
    region: Optional[str] = None,
    category: Optional[str] = None,
    month: Optional[str] = None,
    search: Optional[str] = None,
    status: Optional[str] = None,
    squad_auto_state: Optional[str] = None,
    date_changed_alert: Optional[bool] = None,
    limit: int = Query(200, ge=1, le=500),
    offset: int = Query(0, ge=0),
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: lists all calendar races including past/cancelled/draft state/date_changed_alert."""
    include_all = (not status) or status.strip().lower() == "all"
    return list_global_race_calendar(
        region=region,
        category=category,
        month=month,
        search=search,
        status=status,
        include_all_statuses=include_all,
        squad_auto_state=squad_auto_state,
        date_changed_alert=date_changed_alert,
        include_draft_info=True,
        limit=limit,
        offset=offset,
    )


def _enforce_official_verification_if_requested(
    payload: Dict[str, Any],
    *,
    existing: Optional[Dict[str, Any]] = None,
) -> Tuple[Dict[str, Any], Optional[Dict[str, Any]]]:
    """
    Runs live official-site verification when `verify_official=True`.
    Blocks unreachable explicit URLs (400) or date/time mismatches (409) unless `auto_sync_official=True`.
    """
    verify_flag = bool(payload.pop("verify_official", False))
    auto_sync = bool(payload.pop("auto_sync_official", False))
    if not verify_flag:
        return payload, None

    eff_name = str(payload.get("race_name") or (existing.get("race_name") if existing else "") or "").strip()
    eff_date = payload.get("race_date") if "race_date" in payload else (existing.get("race_date") if existing else None)
    eff_end = payload.get("race_end_date") if "race_end_date" in payload else (existing.get("race_end_date") if existing else None)
    eff_time = payload.get("race_start_time") if "race_start_time" in payload else (existing.get("race_start_time") if existing else None)
    eff_url = payload.get("official_url") if "official_url" in payload else (existing.get("official_url") if existing else None)
    eff_city = payload.get("city") if "city" in payload else (existing.get("city") if existing else None)
    eff_cat = payload.get("race_category") if "race_category" in payload else (existing.get("race_category") if existing else None)

    try:
        vres = verify_race_with_official_source(
            race_name=eff_name,
            race_date=eff_date,
            race_end_date=eff_end,
            race_start_time=eff_time,
            official_url=eff_url,
            city=eff_city,
            race_category=eff_cat,
            enable_live_search=True,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.warning(f"[race_hub] Official verification soft failure for '{eff_name}': {exc}")
        return payload, {"verified": False, "error": str(exc)}

    explicit_url = str(payload.get("official_url") or "").strip()
    sub_check = vres.get("submitted_url_check") or vres.get("url_check") or {}
    if explicit_url and sub_check.get("reachable") is False:
        raise HTTPException(
            status_code=400,
            detail=f"赛事官网链接无法访问 ({sub_check.get('reason')})，请填写真实有效的赛事官网地址",
        )

    discs = vres.get("discrepancies") or []
    if vres.get("verified") and vres.get("is_confirmed_official") and discs:
        off_data = vres.get("official_data") or {}
        if auto_sync:
            for k in ("race_date", "race_end_date", "race_start_time", "registration_status", "official_url", "source_summary"):
                if off_data.get(k):
                    payload[k] = off_data[k]
        else:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": "OFFICIAL_MISMATCH",
                    "message": "提交的赛事信息与赛事官网不一致，请核对后采用官网数据保存",
                    "discrepancies": discs,
                    "official_data": off_data,
                    "evidence": vres.get("evidence"),
                },
            )
    elif vres.get("verified") and vres.get("is_confirmed_official"):
        off_data = vres.get("official_data") or {}
        if not str(payload.get("source_summary") or "").strip() and off_data.get("source_summary"):
            payload["source_summary"] = off_data["source_summary"]
        if not str(payload.get("official_url") or "").strip() and off_data.get("official_url"):
            payload["official_url"] = off_data["official_url"]

    return payload, vres


@router.post("/admin/calendar")
def admin_upsert_calendar_race_endpoint(
    req: AdminUpsertCalendarRaceRequest,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: creates or upserts a `global_race_calendar` entry."""
    try:
        payload = req.model_dump(exclude_none=True)
        payload, verification = _enforce_official_verification_if_requested(payload)
        res = upsert_calendar_race(payload)
        out: Dict[str, Any] = {"success": True, "action": res["action"], "race": get_calendar_race(res["id"])}
        if verification is not None:
            out["official_verification"] = verification
        return out
    except ValueError as exc:
        _raise_value_http(exc)


@router.post("/admin/calendar/verify-official")
def admin_verify_calendar_race_official_endpoint(
    req: AdminVerifyCalendarRaceRequest,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: checks a race against its official website & live web announcements, optionally applying updates."""
    existing: Optional[Dict[str, Any]] = None
    if req.calendar_race_id:
        try:
            existing = get_calendar_race(req.calendar_race_id)
        except ValueError as exc:
            _raise_value_http(exc)

    eff_name = (req.race_name or (existing.get("race_name") if existing else "") or "").strip()
    if not eff_name:
        raise HTTPException(status_code=400, detail="请提供赛事名称或 calendar_race_id")

    try:
        vres = verify_race_with_official_source(
            race_name=eff_name,
            race_date=req.race_date if req.race_date is not None else (existing.get("race_date") if existing else None),
            race_end_date=req.race_end_date if req.race_end_date is not None else (existing.get("race_end_date") if existing else None),
            race_start_time=req.race_start_time if req.race_start_time is not None else (existing.get("race_start_time") if existing else None),
            official_url=req.official_url if req.official_url is not None else (existing.get("official_url") if existing else None),
            city=req.city if req.city is not None else (existing.get("city") if existing else None),
            race_category=req.race_category if req.race_category is not None else (existing.get("race_category") if existing else None),
            enable_live_search=True,
        )
    except ValueError as exc:
        _raise_value_http(exc)

    updated = False
    updated_race = existing
    if req.apply_updates and req.calendar_race_id and vres.get("verified") and vres.get("is_confirmed_official"):
        off = vres.get("official_data") or {}
        patch_data: Dict[str, Any] = {}
        for k in ("race_date", "race_end_date", "race_start_time", "location", "registration_status", "official_url", "source_summary", "status"):
            if off.get(k) is not None and off.get(k) != (existing or {}).get(k):
                patch_data[k] = off[k]
        if patch_data:
            updated_race = update_calendar_race(req.calendar_race_id, patch_data)
            updated = True

    return {
        "success": True,
        "verification": vres,
        "updated": updated,
        "race": updated_race,
    }


@router.post("/admin/calendar/recheck-official")
def admin_recheck_official_calendar_endpoint(
    req: Optional[AdminRecheckOfficialRequest] = None,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: batch-verifies upcoming calendar races individually against official websites."""
    body = req or AdminRecheckOfficialRequest()
    return recheck_upcoming_races_against_official_sites(
        days=body.days,
        limit=body.limit,
        auto_apply=body.auto_apply,
    )


@router.post("/admin/calendar/crawl")
def admin_trigger_calendar_crawl_endpoint(
    req: Optional[AdminCrawlRequest] = None,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: triggers a 6-batch live-search race calendar crawl and 90-day draft scan."""
    eff_req = req or AdminCrawlRequest()
    return run_weekly_global_race_crawl(
        trigger_source=eff_req.trigger_source or "admin",
        enable_live_search=eff_req.enable_live_search,
    )


@router.get("/admin/calendar/sync-runs")
def admin_list_sync_runs_endpoint(
    limit: int = Query(20, ge=1, le=100),
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: returns `race_calendar_sync_runs` audit history."""
    runs = list_sync_runs(limit=limit)
    return {"runs": runs, "total": len(runs)}


@router.post("/admin/calendar/generate-90day-drafts")
def admin_generate_90day_drafts_endpoint(
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: runs the 90-day pending race squad draft generator."""
    return generate_90day_pending_race_squads()


@router.put("/admin/calendar/{race_id}")
def admin_update_calendar_race_endpoint(
    race_id: str,
    req: AdminUpdateCalendarRaceRequest,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: updates or reschedules an existing `global_race_calendar` entry."""
    try:
        payload = req.model_dump(exclude_unset=True)
        existing = get_calendar_race(race_id)
        payload, verification = _enforce_official_verification_if_requested(payload, existing=existing)
        race = update_calendar_race(race_id, payload)
        out: Dict[str, Any] = {"success": True, "race": race}
        if verification is not None:
            out["official_verification"] = verification
        return out
    except ValueError as exc:
        _raise_value_http(exc)


@router.post("/admin/calendar/{calendar_race_id}/create-squad")
def admin_create_squad_from_calendar_endpoint(
    calendar_race_id: str,
    req: Optional[AdminCreateSquadFromCalendarRequest] = None,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: creates or publishes a race squad directly from a `global_race_calendar` entry."""
    publish = True if req is None else bool(req.publish)
    try:
        squad = create_squad_from_calendar_race(
            calendar_race_id=calendar_race_id,
            publish=publish,
            admin_uid=admin_info.get("sub"),
        )
        return {"success": True, "squad": squad}
    except ValueError as exc:
        _raise_value_http(exc)


@router.post("/admin/calendar/open-upcoming-squads")
def admin_open_upcoming_squads_endpoint(
    req: Optional[AdminOpenUpcomingSquadsRequest] = None,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: one-click open/publish race squads for upcoming N-day (default 90d) calendar races."""
    body = req or AdminOpenUpcomingSquadsRequest()
    try:
        return open_upcoming_race_squads(
            days=body.days,
            calendar_race_ids=body.calendar_race_ids,
            publish=body.publish,
            include_ignored=body.include_ignored,
            admin_uid=admin_info.get("sub"),
        )
    except ValueError as exc:
        _raise_value_http(exc)


@router.post("/admin/calendar/{calendar_race_id}/ignore")
def admin_ignore_calendar_race_endpoint(
    calendar_race_id: str,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: ignores a calendar race so the 90-day draft engine will not create a draft."""
    try:
        return ignore_calendar_race(calendar_race_id)
    except ValueError as exc:
        _raise_value_http(exc)


@router.post("/admin/lifecycle/run")
def admin_run_lifecycle_endpoint(
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: forces auto-close sweep and 24-hour closing-soon reminder notifications."""
    closed_res = close_expired_race_squads_and_open_runs(force=True)
    rem_res = send_closing_soon_reminders()
    return {"success": True, "auto_close": closed_res, "reminders": rem_res}


@router.post("/admin/seed")
def admin_seed_race_catalog_endpoint(
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: idempotently seeds the initial race calendar catalog and flagship race squads."""
    return seed_initial_race_catalog_and_squads()


@router.get("/admin/requests")
def admin_list_race_requests_endpoint(
    status: Optional[str] = None,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: lists user race-squad creation requests."""
    reqs = list_race_squad_requests(status=status)
    return {"requests": reqs, "total": len(reqs)}


@router.post("/admin/requests/{request_id}/review")
def admin_review_race_request_endpoint(
    request_id: str,
    req: ReviewRaceSquadRequestModel,
    admin_info: Dict[str, Any] = Depends(verify_super_admin),
):
    """Super Admin: approves or rejects a user race-squad creation request."""
    try:
        return review_race_squad_request(
            request_id=request_id,
            action=req.action,
            admin_uid=admin_info.get("sub"),
            admin_note=req.admin_note,
            override_data=req.model_dump(exclude={"action", "admin_note"}, exclude_none=True),
        )
    except ValueError as exc:
        _raise_value_http(exc)
