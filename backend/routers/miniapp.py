"""
Dedicated High-Performance Endpoints for WeChat Mini Program & Web Dashboard
Reduces network roundtrips by bundling essential dashboard data into single fast responses.
Includes smart user mapping so newly opened Mini Programs automatically resolve to the active runner profile.
"""

import json
import hashlib
import calendar
import ipaddress
import logging
import re
import time
from datetime import datetime, date, timedelta
from typing import Dict, Any, List, Optional, Tuple
from fastapi import APIRouter, HTTPException, Query, Request, Header
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from config import settings
from db import supabase_admin
from utils.local_store import LocalStore, DB_PATH, sqlite3
from utils.running_metrics import compute_ctl_atl_tsb, compute_canova_athlete_matrix
from utils.encryption import decrypt_string
from utils.garmin_adapter import GarminAdapter
from utils.security import is_safe_external_url, safe_fetch_external_bytes, is_strict_auth_mode
from utils.coros_adapter import CorosAdapter

logger = logging.getLogger("router_miniapp")
router = APIRouter()


@router.get("/dashboard/{uid}")
def get_miniapp_dashboard_data(
    uid: str,
    viewer_uid: Optional[str] = Query(None, description="Viewer user ID"),
    include_home_extras: bool = Query(False, description="Bundle unread notifications, onboarding, orgs, and next group run"),
    lite_activities: bool = Query(False, description="Limit returned activity rows to top 3 while keeping full month summary"),
    request: Request = None,
) -> Dict[str, Any]:
    """
    Bundles all data needed for Home Screen & Web Dashboard:
    1. Monthly & Weekly Goal Progress (Distance, Target, %, Daily needed)
    2. 6-Month Monthly Running Distance Trend & Recent 3-month breakdown
    3. Yearly Totals, Projected KM, Run Counts, Circular Gauge Stats
    4. Garmin Connection Status & Last Sync Time
    5. Recent Running Activities
    6. Today's Health Metrics (Sleep Score & Hours, RHR, Body Battery, HRV)
    7. AI Coach Tip of the Day
    """
    try:
        eff_uid = LocalStore.resolve_user_id(uid)
        eff_viewer = (
            viewer_uid
            if isinstance(viewer_uid, str) and viewer_uid.strip()
            else (
                (request.headers.get("x-user-id") if request else None)
                or (getattr(getattr(request, "state", None), "user_id", None) if request else None)
            )
        )
        resolved_viewer = LocalStore.resolve_user_id(str(eff_viewer).strip()) if eff_viewer else None
        if resolved_viewer and not LocalStore.can_view_specific_workout_records(resolved_viewer, eff_uid):
            raise HTTPException(
                status_code=403,
                detail="不在同一跑团的用户之间仅可查看基本状态，不能相互查看具体仪表盘与运动明细",
            )
        is_cross_viewer = bool(resolved_viewer != eff_uid) if is_strict_auth_mode() else bool(resolved_viewer and resolved_viewer != eff_uid)
        profile = LocalStore.get_profile(eff_uid) or {
            "id": eff_uid,
            "display_name": "微信跑者",
            "garmin_connected": False,
        }
        if any(
            profile.get(k)
            for k in (
                "garmin_connected",
                "coros_connected",
                "apple_watch_connected",
                "huawei_connected",
                "suunto_connected",
            )
        ) and int(profile.get("lifetime_points") or 0) == 0:
            try:
                from utils.points_engine import sync_watch_bind_welcome_bonus
                pts_res = sync_watch_bind_welcome_bonus(eff_uid)
                profile["lifetime_points"] = int(pts_res.get("lifetime_points") or 0)
                profile["available_points"] = int(pts_res.get("available_points") or 0)
            except Exception as pe:
                logger.warning(f"[miniapp] sync_watch_bind_welcome_bonus skipped: {pe}")
        dash_privacy_cache: Dict[str, Dict[str, Any]] = {eff_uid: profile}
        hide_dash_bio = (
            is_cross_viewer
            and bool(profile.get("hide_biometrics"))
            and not LocalStore.can_view_confidential_runner_data(resolved_viewer, eff_uid)
        )

        user_orgs: Optional[List[Dict[str, Any]]] = None
        preloaded_org_status: Optional[Dict[str, Dict[str, Any]]] = None
        if include_home_extras:
            user_orgs = LocalStore.get_user_organizations(eff_uid)
            preloaded_org_status = {
                o["id"]: {
                    "is_member": True,
                    "status": o.get("status"),
                    "role": o.get("role"),
                    "is_valid": o.get("is_valid", True),
                    "days_remaining": o.get("days_remaining"),
                    "deadline_at": o.get("deadline_at"),
                    "missing_fields": o.get("missing_fields", []),
                }
                for o in user_orgs
                if o.get("id") and o.get("is_member") and o.get("status") != "none"
            }

        user_clubs = LocalStore.get_user_clubs(eff_uid, preloaded_org_status=preloaded_org_status)
        clubs_by_uid = {eff_uid: user_clubs}

        # 2. Compute Monthly Goal Progress
        today = LocalStore.get_beijing_today()
        _, total_days = calendar.monthrange(today.year, today.month)
        days_left = max(1, total_days - today.day + 1)

        unread_notif_holder: Optional[List[int]] = [] if include_home_extras else None
        goal = LocalStore.get_goal(eff_uid, unread_notif_out=unread_notif_holder)
        monthly_targets = goal.get("monthly_targets")
        if monthly_targets and isinstance(monthly_targets, list) and len(monthly_targets) >= today.month:
            m_val = monthly_targets[today.month - 1]
            target_km = float(m_val) if m_val is not None and float(m_val) > 0 else float(goal.get("target_distance") or 0.0)
        else:
            target_km = float(goal.get("target_distance") or 0.0)

        # 2.1 Weekly Progress (respect locked current_week_target when next week was modified)
        weekly_progress = LocalStore.get_weekly_stats(
            eff_uid,
            target_km=goal.get("current_week_target") if goal.get("current_week_target") is not None else goal.get("weekly_target"),
            goal_info=goal,
        )

        # 3. Monthly Trend (6 months), Current Year Stats & Current Month Summary (1 connection, 1 SQL query)
        period_bundle = LocalStore.get_dashboard_period_stats_bundle(
            eff_uid, year=today.year, num_months=6, goal_info=goal
        )
        monthly_trend = period_bundle["monthly_trend"]
        yearly_stats = period_bundle["yearly_stats"]

        # 4. Current Month Activities (lite mode fetches top 3 + aggregate summary)
        month_summary: Optional[Dict[str, Any]] = None
        if lite_activities:
            month_summary = period_bundle["month_summary"]
            month_acts = LocalStore.get_month_activities(
                eff_uid,
                today.year,
                today.month,
                limit=3,
                include_route_preview=False,
                profile=profile,
            )
            current_m = float(month_summary.get("total_meters") or 0.0)
        else:
            month_acts = LocalStore.get_month_activities(
                eff_uid,
                today.year,
                today.month,
                include_route_preview=False,
                profile=profile,
            )
            current_m = sum(
                float(a.get("distance_meters") or 0.0)
                for a in month_acts
                if (a.get("exclude_mode") or "normal") != "excluded"
            )

        current_km = round(current_m / 1000.0, 1)
        progress_pct = round((current_km / target_km) * 100, 1) if target_km > 0 else 0.0
        remaining_km = max(0.0, round(target_km - current_km, 1))
        daily_req = round(remaining_km / days_left, 1)

        formatted_month_acts = []
        for a in month_acts:
            dist_m = float(a.get("distance_meters") or 0)
            dist_km = round(dist_m / 1000.0, 2)
            has_gps = bool(
                a.get("gps_track_data")
                or a.get("map_image_url")
                or (
                    str(a.get("id")).startswith(("garmin_", "coros_"))
                    and (LocalStore.is_running_activity(a.get("sport_type")) or a.get("sport_type") in ["Ride", "Hike", "Walk"])
                )
            )
            if is_cross_viewer:
                filtered_journal, j_hidden = LocalStore.filter_canova_critique_for_viewer(
                    a.get("ai_journal"),
                    viewer_uid=resolved_viewer,
                    target_uid=eff_uid,
                    profile_cache=dash_privacy_cache,
                )
            else:
                filtered_journal, j_hidden = a.get("ai_journal"), False
            formatted_month_acts.append({
                "id": a["id"],
                "name": a["name"],
                "start_time": a["start_time"],
                "distance_meters": dist_m,
                "distance_km": dist_km,
                **LocalStore.compute_activity_duration_breakdown(a),
                "avg_pace_str": a.get("avg_pace_str") or "—",
                "average_heartrate": None if hide_dash_bio else a.get("average_heartrate"),
                "elevation_gain_meters": round(float(a.get("elevation_gain_meters") or a.get("total_elevation_gain") or 0), 1),
                "trimp": None if hide_dash_bio else a.get("trimp"),
                "workout_effective_vdot": a.get("workout_effective_vdot"),
                "exclude_mode": a.get("exclude_mode") or "normal",
                "ai_journal": filtered_journal,
                "is_critique_hidden": j_hidden,
                "captain_cheer": None,
                "captain_cheer_meta": None,
                "has_gps_track": has_gps,
                "map_image_url": a.get("map_image_url")
            })

        # Recent activities (scalar-only for fitness form & fallback)
        local_acts = LocalStore.get_recent_activities(
            eff_uid,
            limit=100,
            include_splits=False,
            include_critiques=False,
            include_route_preview=False,
            profile=profile,
        )
        fallback_recent = []
        if not formatted_month_acts:
            fb_limit = 3 if lite_activities else 10
            fallback_src = [a for a in local_acts if (a.get("exclude_mode") or "normal") != "excluded"][:fb_limit]
            pending_fb_critiques = []
            for fb_act in fallback_src:
                LocalStore._heal_stale_activity_critique(
                    fb_act, profile, pending_updates=pending_fb_critiques
                )
            if pending_fb_critiques:
                try:
                    with sqlite3.connect(DB_PATH) as c_upd:
                        c_upd.executemany(
                            "UPDATE activities SET ai_journal = ? WHERE id = ?",
                            pending_fb_critiques,
                        )
                        c_upd.commit()
                except Exception as fb_ex:
                    logger.warning(f"[miniapp] Fallback critique persist skipped: {fb_ex}")
            for a in fallback_src:
                dist_m = float(a.get("distance_meters") or 0)
                dist_km = round(dist_m / 1000.0, 2)
                has_gps = bool(
                a.get("gps_track_data")
                or a.get("map_image_url")
                or (
                    str(a.get("id")).startswith(("garmin_", "coros_"))
                    and (LocalStore.is_running_activity(a.get("sport_type")) or a.get("sport_type") in ["Ride", "Hike", "Walk"])
                )
            )
                if is_cross_viewer:
                    filtered_journal, j_hidden = LocalStore.filter_canova_critique_for_viewer(
                        a.get("ai_journal"),
                        viewer_uid=resolved_viewer,
                        target_uid=eff_uid,
                        profile_cache=dash_privacy_cache,
                    )
                else:
                    filtered_journal, j_hidden = a.get("ai_journal"), False
                fallback_recent.append({
                    "id": a["id"],
                    "name": a["name"],
                    "start_time": a["start_time"],
                    "distance_meters": dist_m,
                    "distance_km": dist_km,
                    **LocalStore.compute_activity_duration_breakdown(a),
                    "avg_pace_str": a.get("avg_pace_str") or "—",
                    "average_heartrate": None if hide_dash_bio else a.get("average_heartrate"),
                    "elevation_gain_meters": round(float(a.get("elevation_gain_meters") or a.get("total_elevation_gain") or 0), 1),
                    "trimp": None if hide_dash_bio else a.get("trimp"),
                    "workout_effective_vdot": a.get("workout_effective_vdot"),
                    "exclude_mode": a.get("exclude_mode") or "normal",
                    "ai_journal": filtered_journal,
                    "is_critique_hidden": j_hidden,
                    "captain_cheer": None,
                    "captain_cheer_meta": None,
                    "has_gps_track": has_gps,
                    "map_image_url": a.get("map_image_url")
                })

        recent_activities = formatted_month_acts if formatted_month_acts else fallback_recent

        # 5. Today's Health Snapshot (4-grid card data + 30d bundle in 1 connection)
        if profile.get("garmin_connected"):
            device_brand = "garmin"
        elif profile.get("coros_connected"):
            device_brand = "coros"
        elif profile.get("apple_watch_connected"):
            device_brand = "apple_watch"
        elif profile.get("huawei_connected"):
            device_brand = "huawei"
        elif profile.get("suunto_connected"):
            device_brand = "suunto"
        else:
            device_brand = "none"

        health_bundle = LocalStore.get_health_bundle_30d(eff_uid)
        health_data = health_bundle.get("latest_health")
        recovery_avail = LocalStore.assess_recovery_data_availability(
            eff_uid,
            health_row=health_data,
            profile=profile,
            recent_acts=local_acts,
            health_rows_14d=health_bundle.get("rows_14d"),
            has_older_health_history=health_bundle.get("has_older_history"),
        )
        garmin_auth_state = (
            GarminAdapter.get_cached_auth_state(
                profile.get("garmin_email") or profile.get("email") or "",
                profile.get("garmin_domain") or "garmin.com",
            )
            if profile.get("garmin_connected")
            else {}
        )
        garmin_needs_reauth = bool(garmin_auth_state.get("needs_reauth"))
        coros_auth_state = (
            CorosAdapter.get_cached_auth_state(
                profile.get("coros_account") or "",
                profile.get("coros_domain") or "teamcnapi.coros.com",
            )
            if profile.get("coros_connected") and profile.get("coros_account")
            else {}
        )
        coros_needs_reauth = bool(coros_auth_state.get("needs_reauth"))

        sync_reauth_warning = None
        if garmin_needs_reauth and (device_brand == "garmin" or not coros_needs_reauth):
            last_sync_date = str(profile.get("garmin_last_sync_at") or "")[:10]
            date_note = f"（最近同步 {last_sync_date}）" if len(last_sync_date) == 10 else ""
            sync_reauth_warning = (
                f"佳明同步已中断{date_note}：登录授权已失效，请前往【手表绑定】重新验证佳明账号，验证后将自动补齐近期生理数据。"
            )
        elif coros_needs_reauth and device_brand == "coros":
            last_sync_date = str(profile.get("coros_last_sync_at") or "")[:10]
            date_note = f"（最近同步 {last_sync_date}）" if len(last_sync_date) == 10 else ""
            sync_reauth_warning = (
                f"高驰同步已中断{date_note}：登录授权需短信重新验证，请前往【手表绑定】重新验证高驰账号。"
            )
        if health_data:
            is_rec_ok = bool(recovery_avail.get("recovery_data_available"))
            sleep_hours = health_data.get("sleep_duration_hours") if is_rec_ok else None
            sleep_sec = health_data.get("sleep_duration_seconds") if is_rec_ok else None
            sleep_score = health_data.get("sleep_score") if is_rec_ok else None
            rhr = health_data.get("resting_heart_rate") if is_rec_ok else None
            body_battery = health_data.get("body_battery_max") if is_rec_ok else None
            hrv_val = health_data.get("hrv_last_night_avg") if is_rec_ok else None
            hrv_weekly = health_data.get("hrv_weekly_avg") if is_rec_ok else None
            if sleep_score is None and is_rec_ok and hrv_val is not None:
                try:
                    base_hrv = float(hrv_weekly) if hrv_weekly and float(hrv_weekly) > 0 else 66.0
                    ratio = float(hrv_val) / base_hrv
                    if ratio > 0:
                        sleep_score = max(45, min(99, int(round(85.0 * (ratio ** 0.7)))))
                except Exception:
                    pass
            vo2 = health_data.get("vo2_max") or profile.get("vo2max")

            sleep_text = None
            if sleep_sec and sleep_sec > 0:
                hours = int(sleep_sec // 3600)
                mins = int((sleep_sec % 3600) // 60)
                sleep_text = f"{hours}h {mins}m"
            elif sleep_hours and sleep_hours > 0:
                hours = int(sleep_hours)
                mins = int(round((sleep_hours % 1) * 60))
                sleep_text = f"{hours}h {mins}m"

            nap_sec = health_data.get("nap_duration_seconds")
            nap_mins = int(round(float(nap_sec) / 60.0)) if nap_sec and int(nap_sec) > 0 else None

            today_health = {
                "date": health_data.get("date") or today.isoformat(),
                "device_brand": device_brand,
                "sleep_score": sleep_score,
                "sleep_duration_hours": sleep_hours,
                "sleep_duration_seconds": sleep_sec,
                "sleep_duration_text": sleep_text,
                "resting_heart_rate": rhr,
                "body_battery_max": body_battery,
                "body_battery_min": health_data.get("body_battery_min") if is_rec_ok else None,
                "body_battery_current": (health_data.get("body_battery_current") or body_battery) if is_rec_ok else None,
                "hrv_ms": int(hrv_val) if hrv_val is not None else None,
                "hrv_weekly_avg": int(hrv_weekly) if hrv_weekly is not None else None,
                "hrv_status": (health_data.get("hrv_status") or "BALANCED") if is_rec_ok else "MISSING",
                "vo2_max": vo2,
                "steps": health_data.get("steps"),
                "active_calories": health_data.get("active_calories"),
                "nap_duration_seconds": nap_sec,
                "nap_duration_minutes": nap_mins,
                "stress_avg": health_data.get("stress_avg"),
                "stress_max": health_data.get("stress_max"),
                "hr_min": health_data.get("hr_min") or rhr,
                "hr_max": health_data.get("hr_max"),
                "updated_at": health_data.get("updated_at"),
                "recovery_data_available": is_rec_ok,
                "night_wear_missing": bool(recovery_avail.get("night_wear_missing")),
                "missing_recovery_fields": recovery_avail.get("missing_recovery_fields", []),
                "recovery_status_label": recovery_avail.get("recovery_status_label", ""),
                "recovery_data_warning": (sync_reauth_warning or recovery_avail.get("user_warning")) if not is_rec_ok else None,
                "sync_auth_blocked": bool(sync_reauth_warning and not is_rec_ok),
            }
        else:
            today_health = {
                "date": today.isoformat(),
                "device_brand": device_brand,
                "sleep_score": None,
                "sleep_duration_hours": None,
                "sleep_duration_seconds": None,
                "sleep_duration_text": None,
                "resting_heart_rate": None,
                "body_battery_max": None,
                "body_battery_min": None,
                "body_battery_current": None,
                "hrv_ms": None,
                "hrv_weekly_avg": None,
                "hrv_status": "MISSING",
                "vo2_max": profile.get("vo2max"),
                "steps": None,
                "active_calories": None,
                "nap_duration_seconds": None,
                "nap_duration_minutes": None,
                "stress_avg": None,
                "stress_max": None,
                "hr_min": None,
                "hr_max": None,
                "updated_at": None,
                "recovery_data_available": False,
                "night_wear_missing": bool(recovery_avail.get("night_wear_missing")),
                "missing_recovery_fields": recovery_avail.get("missing_recovery_fields", []),
                "recovery_status_label": recovery_avail.get("recovery_status_label", ""),
                "recovery_data_warning": sync_reauth_warning or recovery_avail.get("user_warning"),
                "sync_auth_blocked": bool(sync_reauth_warning),
            }

        # 6. Compute Fitness & Form (CTL, ATL, TSB) via unified MetricsDomainService
        is_any_watch_connected = (device_brand != "none")
        fitness_form = {
            "ctl": 0.0,
            "atl": 0.0,
            "tsb": 0.0,
            "status_label": "待导入首跑" if is_any_watch_connected else "未连接",
            "status_color": "#38bdf8" if is_any_watch_connected else "#6b7280",
            "history": []
        }
        if local_acts:
            try:
                from utils.metrics_domain import MetricsDomainService
                load_summary = MetricsDomainService.compute_load_and_form(
                    activities=local_acts,
                    profile=profile,
                    window_days=30,
                    warmup_days=180,
                )
                if load_summary["history"]:
                    badge = load_summary["current_tsb_badge"]
                    fitness_form = {
                        "ctl": load_summary["current_ctl"],
                        "atl": load_summary["current_atl"],
                        "tsb": load_summary["current_tsb"],
                        "status_label": badge["label"],
                        "status_color": badge["color"],
                        "history": load_summary["history"][-30:],
                    }
            except Exception as e:
                logger.warning(f"[miniapp] Fitness form calc error: {e}")

        # 6.1 Compute authoritative personal VDOT (matching /api/science/analysis/{uid})
        current_vdot: Optional[float] = None
        is_recovery_phase: bool = False
        peak_vdot_val: Optional[float] = None
        try:
            has_watch_vo2 = bool(
                (health_data and health_data.get("vo2_max") and float(health_data.get("vo2_max") or 0) > 0)
                or (profile.get("vo2max") is not None and float(profile.get("vo2max") or 0) > 0)
            )
            v_meta_pb = LocalStore.resolve_verified_runner_profile_and_pbs(
                eff_uid,
                profile=profile,
                recent_acts=local_acts,
                query_activities=(len(local_acts) >= 100),
            )
            has_verified_pb = bool(
                v_meta_pb.get("verified_mp_sec")
                or v_meta_pb.get("verified_hp_sec")
                or v_meta_pb.get("verified_10k_sec")
                or v_meta_pb.get("verified_5k_sec")
            )
            if local_acts or has_watch_vo2 or has_verified_pb:
                clean_prof = {
                    **profile,
                    "marathon_pb": v_meta_pb.get("verified_mp_sec"),
                    "half_pb": v_meta_pb.get("verified_hp_sec"),
                    "ten_k_pb": v_meta_pb.get("verified_10k_sec"),
                    "five_k_pb": v_meta_pb.get("verified_5k_sec"),
                    "peak_vdot": v_meta_pb.get("peak_vdot"),
                    "peak_endurance_vdot": v_meta_pb.get("peak_endurance_vdot"),
                }
                trend_30d = health_bundle.get("trend_30d") or ([health_data] if health_data else [])
                canova_mat = compute_canova_athlete_matrix(
                    profile=clean_prof,
                    activities=local_acts,
                    current_ctl=float(fitness_form.get("ctl") or 0.0),
                    current_tsb=float(fitness_form.get("tsb") or 0.0),
                    health_trend=trend_30d,
                )
                eff_v = canova_mat.get("effective_vdot")
                if eff_v and float(eff_v) > 0:
                    current_vdot = round(float(eff_v), 1)
                is_recovery_phase = bool(canova_mat.get("is_recovery_phase"))
                peak_vdot_val = canova_mat.get("peak_vdot")
        except Exception as ve:
            logger.warning(f"[miniapp] VDOT calc error: {ve}")

        fitness_form["vdot"] = current_vdot
        fitness_form["is_recovery_phase"] = is_recovery_phase
        fitness_form["peak_vdot"] = peak_vdot_val

        extra_bundle: Dict[str, Any] = {}
        if include_home_extras:
            unread_fallback: Optional[List[int]] = None
            if not unread_notif_holder:
                unread_notif_holder = []
                unread_fallback = unread_notif_holder
            onboarding_status = LocalStore.get_user_onboarding_status(
                eff_uid,
                preloaded_profile=profile,
                preloaded_clubs=user_clubs,
                preloaded_goal=goal,
                preloaded_has_activities=True if local_acts else None,
                unread_notif_out=unread_fallback,
            )
            upcoming_group_runs = LocalStore.get_user_upcoming_group_runs(
                eff_uid, preloaded_clubs=user_clubs, limit=10
            )
            extra_bundle = {
                "unread_notif_count": unread_notif_holder[0] if unread_notif_holder else 0,
                "onboarding_status": onboarding_status,
                "organizations": user_orgs or [],
                "next_group_run": upcoming_group_runs[0] if upcoming_group_runs else None,
                "upcoming_group_runs": upcoming_group_runs,
            }

        payload = {
            "user": {
                "id": eff_uid,
                "display_name": profile.get("display_name") or "跑者",
                "avatar_url": profile.get("avatar_url"),
                "garmin_connected": bool(profile.get("garmin_connected")),
                "garmin_email": profile.get("garmin_email"),
                "garmin_last_sync_at": profile.get("garmin_last_sync_at"),
                "garmin_domain": profile.get("garmin_domain") or "garmin.com",
                "garmin_needs_reauth": garmin_needs_reauth,
                "garmin_auth_reason": garmin_auth_state.get("reason") or "",
                "garmin_auth_error": garmin_auth_state.get("error") or "",
                "coros_connected": bool(profile.get("coros_connected")),
                "coros_account": profile.get("coros_account"),
                "coros_domain": profile.get("coros_domain") or "teamcnapi.coros.com",
                "coros_last_sync_at": profile.get("coros_last_sync_at"),
                "coros_needs_reauth": coros_needs_reauth,
                "apple_watch_connected": bool(profile.get("apple_watch_connected")),
                "huawei_connected": bool(profile.get("huawei_connected")),
                "huawei_account": profile.get("huawei_account"),
                "suunto_connected": bool(profile.get("suunto_connected")),
                "suunto_account": profile.get("suunto_account"),
                "suunto_last_sync_at": profile.get("suunto_last_sync_at"),
                "resting_heart_rate": profile.get("resting_heart_rate"),
                "max_heart_rate": profile.get("max_heart_rate"),
                "vo2max": profile.get("vo2max"),
                "hide_gps_route": bool(profile.get("hide_gps_route")),
                "hide_biometrics": bool(profile.get("hide_biometrics")),
                "canova_critique_visibility": LocalStore.normalize_canova_critique_visibility(
                    profile.get("canova_critique_visibility")
                ),
                "canova_critique_club_ids": LocalStore.parse_canova_critique_club_ids(
                    profile.get("canova_critique_club_ids")
                ),
                "city": profile.get("city") or "",
                "running_landmarks": LocalStore.parse_running_landmarks(profile.get("running_landmarks")),
                "usual_time_slot": profile.get("usual_time_slot") or "",
                "looking_for_buddy": True if profile.get("looking_for_buddy") is None else bool(profile.get("looking_for_buddy")),
                "allow_buddy_search_scope": LocalStore.normalize_buddy_search_scope(
                    profile.get("allow_buddy_search_scope")
                ),
                "allow_club_search_scope": LocalStore.normalize_club_search_scope(
                    profile.get("allow_club_search_scope")
                ),
                "is_coach_or_owner": LocalStore.is_user_coach_or_owner(
                    eff_uid, preloaded_clubs=user_clubs, preloaded_orgs=user_orgs
                ),
                "lifetime_points": int(profile.get("lifetime_points") or 0),
                "available_points": int(profile.get("available_points") or 0),
            },
            "vdot": current_vdot,
            "fitness_form": fitness_form,
            "progress": {
                "current_month_km": current_km,
                "target_month_km": target_km,
                "progress_pct": progress_pct,
                "remaining_km": remaining_km,
                "days_left_in_month": days_left,
                "daily_required_km": daily_req,
            },
            "goal": goal,
            "weekly_progress": weekly_progress,
            "today_workout": weekly_progress.get("today_workout") if weekly_progress else None,
            "monthly_trend": monthly_trend,
            "yearly_stats": yearly_stats,
            "current_month_activities": formatted_month_acts,
            "current_month_info": {
                "year": today.year,
                "month": today.month,
                "month_label": f"{today.year}年{today.month}月",
                "total_count": int(month_summary["total_count"]) if month_summary is not None else len(formatted_month_acts),
                "total_km": float(month_summary["total_km"]) if month_summary is not None else round(sum(a["distance_km"] for a in formatted_month_acts), 1),
            },
            "recent_activities": recent_activities,
            "today_health": today_health,
            "recovery_data_availability": recovery_avail,
            "club_feed_summary": LocalStore.get_user_club_feed_summary(eff_uid, preloaded_clubs=user_clubs),
            "ai_coach_tip": (
                recovery_avail.get("user_warning")
                if recovery_avail.get("night_wear_missing")
                else "保持耐心，专注有氧节奏构建，专项能力水到渠成。"
            )
        }
        if extra_bundle:
            payload.update(extra_bundle)
        return payload
    except Exception as e:
        logger.error(f"[miniapp] Error compiling dashboard: {e}")
        today = LocalStore.get_beijing_today()
        iso_year, iso_week, _ = today.isocalendar()
        return {
            "user": {
                "id": uid,
                "display_name": "跑者",
                "avatar_url": None,
                "garmin_connected": False,
                "garmin_email": None,
                "garmin_last_sync_at": None,
                "garmin_domain": "garmin.com",
                "coros_connected": False,
                "coros_account": None,
                "coros_domain": "teamcnapi.coros.com",
                "coros_last_sync_at": None,
                "apple_watch_connected": False,
                "huawei_connected": False,
                "huawei_account": None,
                "suunto_connected": False,
                "suunto_account": None,
                "suunto_last_sync_at": None,
                "resting_heart_rate": None,
                "max_heart_rate": None,
                "vo2max": None,
                "lifetime_points": 0,
                "available_points": 0,
            },
            "progress": {
                "current_month_km": 0.0,
                "target_month_km": 0.0,
                "progress_pct": 0.0,
                "remaining_km": 0.0,
                "days_left_in_month": 14,
                "daily_required_km": 0.0,
            },
            "weekly_progress": {
                "week_number": iso_week,
                "week_label": f"第{iso_week}周",
                "week_start": "",
                "week_end": "",
                "current_week_km": 0.0,
                "target_week_km": 0.0,
                "total_runs": 0,
                "progress_pct": 0.0,
                "remaining_km": 0.0,
                "days_left_in_week": 7,
                "daily_required_km": 0.0,
                "daily_breakdown": []
            },
            "monthly_trend": {
                "trend": [],
                "current_month_km": 0.0,
                "prev_month_km": 0.0,
                "pct_change": 0.0,
                "recent_3_months": []
            },
            "yearly_stats": {
                "year": today.year,
                "total_km": 0.0,
                "total_runs": 0,
                "avg_monthly_km": 0.0,
                "projected_year_km": 0.0,
                "target_year_km": 0.0,
                "progress_pct": 0.0,
                "best_month": {
                    "name": f"{today.month}月",
                    "distance_km": 0.0,
                    "avg_pace": "—"
                }
            },
            "recent_activities": [],
            "today_health": None,
            "ai_coach_tip": "欢迎使用 RGM 跑团助手！请在【我的】页面绑定佳明设备以开启全自动化训练分析。"
        }

@router.get("/activities/{uid}")
def get_miniapp_activities(
    uid: str,
    limit: int = 50,
    viewer_uid: Optional[str] = Query(None, description="Viewer user ID"),
    request: Request = None,
) -> Dict[str, Any]:
    """Returns activity list for activities tab in mini program."""
    eff_viewer = (
        viewer_uid
        if isinstance(viewer_uid, str) and viewer_uid.strip()
        else (
            (request.headers.get("x-user-id") if request else None)
            or (getattr(getattr(request, "state", None), "user_id", None) if request else None)
        )
    )
    if eff_viewer and not LocalStore.can_view_specific_workout_records(eff_viewer, uid):
        raise HTTPException(
            status_code=403,
            detail="不在同一跑团的用户之间仅可查看基本状态，不能相互查看具体的运动记录",
        )
    eff_uid = uid
    canon_uid = LocalStore.resolve_user_id(uid)
    resolved_viewer = LocalStore.resolve_user_id(str(eff_viewer).strip()) if eff_viewer else None
    is_cross_viewer = bool(resolved_viewer != canon_uid) if is_strict_auth_mode() else bool(resolved_viewer and resolved_viewer != canon_uid)
    owner_prof_acts = (LocalStore.get_profile(canon_uid) or {}) if is_cross_viewer else {}
    act_privacy_cache: Dict[str, Dict[str, Any]] = {canon_uid: owner_prof_acts} if owner_prof_acts else {}
    hide_bio_viewer = (
        is_cross_viewer
        and bool(owner_prof_acts.get("hide_biometrics"))
        and not LocalStore.can_view_confidential_runner_data(resolved_viewer, canon_uid)
    )
    acts = LocalStore.get_recent_activities(eff_uid, limit=limit)
    formatted = []
    for a in acts:
        dist_m = float(a.get("distance_meters") or 0)
        has_gps = bool(
            a.get("gps_track_data")
            or a.get("map_image_url")
            or (
                str(a.get("id")).startswith(("garmin_", "coros_"))
                and (LocalStore.is_running_activity(a.get("sport_type")) or a.get("sport_type") in ["Ride", "Hike", "Walk"])
            )
        )
        if is_cross_viewer:
            filtered_j, j_hidden = LocalStore.filter_canova_critique_for_viewer(
                a.get("ai_journal"),
                viewer_uid=resolved_viewer,
                target_uid=canon_uid,
                profile_cache=act_privacy_cache,
            )
        else:
            filtered_j, j_hidden = a.get("ai_journal"), False
        formatted.append({
            "id": a["id"],
            "name": a["name"],
            "start_time": a["start_time"],
            "distance_meters": dist_m,
            "distance_km": round(dist_m / 1000.0, 2),
            **LocalStore.compute_activity_duration_breakdown(a),
            "avg_pace_str": a.get("avg_pace_str") or "—",
            "average_heartrate": None if hide_bio_viewer else a.get("average_heartrate"),
            "elevation_gain_meters": round(float(a.get("elevation_gain_meters") or a.get("total_elevation_gain") or 0), 1),
            "trimp": None if hide_bio_viewer else a.get("trimp"),
            "workout_effective_vdot": a.get("workout_effective_vdot"),
            "exclude_mode": a.get("exclude_mode") or "normal",
            "ai_journal": filtered_j,
            "is_critique_hidden": j_hidden,
            "captain_cheer": None,
            "captain_cheer_meta": None,
            "has_gps_track": has_gps,
            "map_image_url": a.get("map_image_url")
        })
    return {"activities": formatted}


@router.get("/activities/month/{uid}")
def get_user_month_activities(
    uid: str,
    year: Optional[int] = None,
    month: Optional[int] = None,
    viewer_uid: Optional[str] = Query(None, description="Viewer user ID"),
    request: Request = None,
) -> Dict[str, Any]:
    """Returns all running activities for a specific month with summary statistics."""
    eff_viewer = (
        viewer_uid
        if isinstance(viewer_uid, str) and viewer_uid.strip()
        else (
            (request.headers.get("x-user-id") if request else None)
            or (getattr(getattr(request, "state", None), "user_id", None) if request else None)
        )
    )
    if eff_viewer and not LocalStore.can_view_specific_workout_records(eff_viewer, uid):
        raise HTTPException(
            status_code=403,
            detail="不在同一跑团的用户之间仅可查看基本状态，不能相互查看具体的运动记录",
        )
    eff_uid = LocalStore.resolve_user_id(uid)
    resolved_viewer = LocalStore.resolve_user_id(str(eff_viewer).strip()) if eff_viewer else None
    is_cross_viewer = bool(resolved_viewer != eff_uid) if is_strict_auth_mode() else bool(resolved_viewer and resolved_viewer != eff_uid)
    owner_prof_m = (LocalStore.get_profile(eff_uid) or {}) if is_cross_viewer else {}
    month_privacy_cache: Dict[str, Dict[str, Any]] = {eff_uid: owner_prof_m} if owner_prof_m else {}
    hide_bio_viewer = (
        is_cross_viewer
        and bool(owner_prof_m.get("hide_biometrics"))
        and not LocalStore.can_view_confidential_runner_data(resolved_viewer, eff_uid)
    )
    today = LocalStore.get_beijing_today()
    target_year = year or today.year
    target_month = month or today.month

    acts = LocalStore.get_month_activities(eff_uid, target_year, target_month)
    formatted = []
    total_meters = 0.0
    for a in acts:
        if not LocalStore.is_running_activity(a.get("sport_type")):
            continue
        dist_m = float(a.get("distance_meters") or 0)
        total_meters += dist_m
        dist_km = round(dist_m / 1000.0, 2)
        has_gps = bool(
            a.get("gps_track_data")
            or a.get("map_image_url")
            or (
                str(a.get("id")).startswith(("garmin_", "coros_"))
                and (LocalStore.is_running_activity(a.get("sport_type")) or a.get("sport_type") in ["Ride", "Hike", "Walk"])
            )
        )
        if is_cross_viewer:
            filtered_j, j_hidden = LocalStore.filter_canova_critique_for_viewer(
                a.get("ai_journal"),
                viewer_uid=resolved_viewer,
                target_uid=eff_uid,
                profile_cache=month_privacy_cache,
            )
        else:
            filtered_j, j_hidden = a.get("ai_journal"), False
        formatted.append({
            "id": a["id"],
            "name": a["name"],
            "start_time": a["start_time"],
            "distance_meters": dist_m,
            "distance_km": dist_km,
            **LocalStore.compute_activity_duration_breakdown(a),
            "avg_pace_str": a.get("avg_pace_str") or "—",
            "average_heartrate": None if hide_bio_viewer else a.get("average_heartrate"),
            "elevation_gain_meters": round(float(a.get("elevation_gain_meters") or a.get("total_elevation_gain") or 0), 1),
            "trimp": None if hide_bio_viewer else a.get("trimp"),
            "workout_effective_vdot": a.get("workout_effective_vdot"),
            "exclude_mode": a.get("exclude_mode") or "normal",
            "ai_journal": filtered_j,
            "is_critique_hidden": j_hidden,
            "captain_cheer": None,
            "captain_cheer_meta": None,
            "has_gps_track": has_gps,
            "map_image_url": a.get("map_image_url")
        })

    return {
        "year": target_year,
        "month": target_month,
        "month_label": f"{target_year}年{target_month}月",
        "total_count": len(formatted),
        "total_km": round(total_meters / 1000.0, 1),
        "activities": formatted
    }


@router.get("/activities/{act_id}/track")
def get_activity_track(
    act_id: str,
    request: Request = None,
    uid: Optional[str] = Query(None, description="Viewer user ID"),
    viewer_uid: Optional[str] = Query(None, description="Viewer user ID alias"),
    club_id: Optional[str] = Query(None, description="Optional club ID context"),
) -> Dict[str, Any]:
    """
    Returns GPS track polyline coordinates (GCJ-02), bounds, elevation profile, and structured
    Workout / Preset-Race Segment Diagnosis (`segment_analysis`) for an activity.
    Automatically fetches and caches granular telemetry + splits on-the-fly for Garmin and COROS
    (via COROS Web Training Hub, zero mobile kickout).
    Enforces strict confidentiality: Self / Mentor (师傅) / Coach (教练) always see segment_analysis;
    if hide_gps_route or hide_biometrics is enabled, other viewers cannot see segment_analysis.
    """
    try:
        track_row = LocalStore.get_activity_gps_track(act_id)
        if not track_row:
            raise HTTPException(status_code=404, detail="运动记录不存在")

        raw_viewer = (
            viewer_uid
            if isinstance(viewer_uid, str) and viewer_uid.strip()
            else (
                uid
                if isinstance(uid, str) and uid.strip()
                else (
                    (request.headers.get("x-user-id") if request else None)
                    or getattr(getattr(request, "state", None), "user_id", None)
                    or ""
                )
            )
        )
        eff_viewer = str(raw_viewer).strip() or None
        owner_uid = track_row.get("user_id")
        is_self_owner = bool(
            eff_viewer
            and owner_uid
            and LocalStore.resolve_user_id(eff_viewer) == LocalStore.resolve_user_id(str(owner_uid))
        )
        if eff_viewer and owner_uid and not LocalStore.can_view_specific_workout_records(eff_viewer, owner_uid):
            raise HTTPException(
                status_code=403,
                detail="不在同一跑团的用户之间仅可查看基本状态，不能相互查看具体运动记录与轨迹",
            )
        owner_prof = (LocalStore.get_profile(owner_uid) or {}) if owner_uid else {}

        hide_gps = bool(owner_prof.get("hide_gps_route"))
        hide_bio = bool(owner_prof.get("hide_biometrics"))
        has_privacy_hide = hide_gps or hide_bio
        can_view = (
            LocalStore.can_view_confidential_runner_data(eff_viewer, owner_uid)
            if (owner_uid and eff_viewer)
            else False
        )

        is_gps_hidden = bool(hide_gps and not can_view)
        is_bio_hidden = bool(hide_bio and not can_view)
        is_segment_hidden = bool(has_privacy_hide and not can_view)

        track_data = track_row.get("gps_track_data")
        if isinstance(track_data, str):
            try:
                track_data = json.loads(track_data)
            except Exception:
                track_data = None

        cached_seg = track_row.get("segment_analysis_json")
        if isinstance(cached_seg, str):
            try:
                cached_seg = json.loads(cached_seg)
            except Exception:
                cached_seg = None

        def _has_nonempty_json_items(raw_val: Any) -> bool:
            if isinstance(raw_val, list):
                return len(raw_val) >= 2
            if isinstance(raw_val, str) and raw_val.strip() not in ("", "[]", "null"):
                try:
                    parsed_v = json.loads(raw_val)
                    return isinstance(parsed_v, list) and len(parsed_v) >= 2
                except Exception:
                    return False
            return False

        # Determine if we should fetch granular detail on-demand from Garmin or COROS Web Hub
        has_granular_in_track = bool(
            isinstance(track_data, dict)
            and (track_data.get("laps") or track_data.get("km_splits") or track_data.get("telemetry_series"))
        )
        has_laps_col = _has_nonempty_json_items(track_row.get("laps_data"))
        need_detail_fetch = (not is_gps_hidden or not is_segment_hidden) and (
            not track_data or (not has_granular_in_track and not has_laps_col and not (isinstance(cached_seg, dict) and cached_seg.get("has_granular_splits")))
        )

        if need_detail_fetch and owner_uid:
            user = owner_prof or LocalStore.get_profile(owner_uid) or {}
            act_id_str = str(act_id)
            if act_id_str.startswith("garmin_") and user.get("garmin_connected") and user.get("garmin_encrypted_password"):
                try:
                    pwd = decrypt_string(user["garmin_encrypted_password"])
                    domain = user.get("garmin_domain") or "garmin.cn"
                    adapter = GarminAdapter(user["garmin_email"], pwd, domain=domain)
                    fetched_track = adapter.fetch_activity_gps_track(act_id_str)
                    if not getattr(adapter, "_login_failed", False) and adapter.domain and adapter.domain != domain:
                        try:
                            LocalStore.upsert_profile(owner_uid, {"garmin_domain": adapter.domain})
                        except Exception:
                            pass
                    if fetched_track:
                        track_data = fetched_track
                        laps_list = fetched_track.get("laps")
                        LocalStore.save_activity_streams(
                            act_id_str,
                            user_id=owner_uid,
                            gps_track_data=fetched_track,
                            laps_data=laps_list if laps_list else None,
                            splits_data=laps_list if laps_list else None,
                        )
                        logger.info(f"[miniapp] Cached fetched Garmin detail+track for {act_id_str}")
                except Exception as fe:
                    logger.warning(f"[miniapp] On-demand Garmin detail fetch failed for {act_id_str}: {fe}")
            elif act_id_str.startswith("coros_") and user.get("coros_connected") and user.get("coros_encrypted_password"):
                try:
                    pwd = decrypt_string(user["coros_encrypted_password"])
                    account = user.get("coros_account") or ""
                    domain = user.get("coros_domain") or "teamcnapi.coros.com"
                    if pwd and account:
                        c_adapter = CorosAdapter(account=account, password=pwd, domain=domain)
                        fetched_track = c_adapter.fetch_activity_gps_track(act_id_str)
                        if fetched_track:
                            track_data = fetched_track
                            laps_list = fetched_track.get("laps")
                            splits_list = fetched_track.get("km_splits")
                            LocalStore.save_activity_streams(
                                act_id_str,
                                user_id=owner_uid,
                                gps_track_data=fetched_track,
                                laps_data=laps_list if laps_list else None,
                                splits_data=splits_list if splits_list else None,
                            )
                            logger.info(f"[miniapp] Cached fetched COROS Web detail+track for {act_id_str}")
                except Exception as cfe:
                    logger.warning(f"[miniapp] On-demand COROS detail fetch failed for {act_id_str}: {cfe}")

        # Compute & cache segment_analysis for running activities (when authorized to view)
        segment_analysis = None
        raw_journal = track_row.get("ai_journal")
        if not is_segment_hidden and LocalStore.is_running_activity(track_row.get("sport_type")):
            segment_analysis = LocalStore.compute_and_cache_segment_analysis(
                act_id, track_override=track_data if isinstance(track_data, dict) else None
            )
            if isinstance(segment_analysis, dict) and segment_analysis.get("updated_ai_journal"):
                raw_journal = segment_analysis["updated_ai_journal"]

        crit_cache: Dict[str, Dict[str, Any]] = {owner_uid: owner_prof} if owner_uid else {}
        ai_journal_out, is_critique_hidden = LocalStore.filter_canova_critique_for_viewer(
            raw_journal,
            viewer_uid=eff_viewer,
            target_uid=owner_uid,
            profile_cache=crit_cache,
        )

        segment_analysis_out = None
        if not is_segment_hidden and isinstance(segment_analysis, dict):
            segment_analysis_out = dict(segment_analysis)
            if is_critique_hidden:
                segment_analysis_out["concise_critique"] = None
                segment_analysis_out["coach_advice"] = None
                if "updated_ai_journal" in segment_analysis_out:
                    segment_analysis_out["updated_ai_journal"] = None
            elif is_bio_hidden:
                if segment_analysis_out.get("concise_critique"):
                    segment_analysis_out["concise_critique"] = LocalStore.sanitize_canova_critique_biometrics(
                        segment_analysis_out["concise_critique"]
                    )
                if segment_analysis_out.get("coach_advice"):
                    segment_analysis_out["coach_advice"] = LocalStore.sanitize_canova_critique_biometrics(
                        segment_analysis_out["coach_advice"]
                    )
                if segment_analysis_out.get("updated_ai_journal"):
                    segment_analysis_out["updated_ai_journal"] = LocalStore.sanitize_canova_critique_biometrics(
                        segment_analysis_out["updated_ai_journal"]
                    )

        # Club captain auto-commentary disabled
        captain_cheer = None
        captain_cheer_meta = None

        dist_m = float(track_row.get("distance_meters") or 0)
        act_payload = {
            "id": track_row["id"],
            "user_id": owner_uid,
            "is_owner": is_self_owner,
            "name": track_row.get("name"),
            "sport_type": track_row.get("sport_type"),
            "start_time": track_row.get("start_time"),
            "distance_meters": dist_m,
            "distance_km": round(dist_m / 1000.0, 2),
            **LocalStore.compute_activity_duration_breakdown(track_row),
            "elevation_gain_meters": track_row.get("elevation_gain_meters"),
            "avg_pace_str": track_row.get("avg_pace_str"),
            "average_heartrate": None if is_bio_hidden else track_row.get("average_heartrate"),
            "ai_journal": ai_journal_out,
            "is_critique_hidden": is_critique_hidden,
            "captain_cheer": captain_cheer,
            "captain_cheer_meta": captain_cheer_meta,
        }

        if is_gps_hidden:
            return {
                "success": True,
                "is_owner": is_self_owner,
                "is_gps_hidden": True,
                "is_biometrics_hidden": is_bio_hidden,
                "is_segment_hidden": is_segment_hidden,
                "is_critique_hidden": is_critique_hidden,
                "captain_cheer": captain_cheer,
                "captain_cheer_meta": captain_cheer_meta,
                "has_track": False,
                "track": None,
                "has_segment_analysis": False,
                "segment_analysis": None,
                "map_image_url": None,
                "message": "该跑者已将运动轨迹与分段诊断设为保密（仅本人、师傅及教练可见）",
                "activity": act_payload,
            }

        # Prepare sanitized public track payload (strip heavy telemetry_series; scrub HR if is_bio_hidden)
        public_track = None
        has_gps_points = False
        if isinstance(track_data, dict):
            pts = track_data.get("points") or []
            has_gps_points = len(pts) >= 2
            if has_gps_points:
                try:
                    from utils.geo_utils import smooth_sparse_stadium_track
                    pts = smooth_sparse_stadium_track(pts, max_output_points=900)
                except Exception:
                    pass
                elev_prof = track_data.get("elevation_profile") or []
                if is_bio_hidden and elev_prof:
                    elev_prof = [{k: v for k, v in ep.items() if k != "hr"} for ep in elev_prof if isinstance(ep, dict)]
                public_track = {
                    "activity_id": track_data.get("activity_id") or act_id,
                    "total_points": track_data.get("total_points") or len(pts),
                    "original_point_count": track_data.get("original_point_count") or len(pts),
                    "center": track_data.get("center"),
                    "bounds": track_data.get("bounds"),
                    "start_point": track_data.get("start_point") or pts[0],
                    "end_point": track_data.get("end_point") or pts[-1],
                    "points": pts,
                    "elevation_profile": elev_prof,
                }

        return {
            "success": True,
            "is_owner": is_self_owner,
            "is_gps_hidden": False,
            "is_biometrics_hidden": is_bio_hidden,
            "is_segment_hidden": is_segment_hidden,
            "is_critique_hidden": is_critique_hidden,
            "captain_cheer": captain_cheer,
            "captain_cheer_meta": captain_cheer_meta,
            "activity": act_payload,
            "has_track": has_gps_points,
            "track": public_track,
            "has_segment_analysis": bool(segment_analysis_out) and not is_segment_hidden,
            "segment_analysis": None if is_segment_hidden else segment_analysis_out,
            "segment_hidden_message": "该跑者已开启运动隐私保护，分段诊断仅对本人、师傅及教练开放" if is_segment_hidden else None,
            "map_image_url": track_row.get("map_image_url"),
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[miniapp] Error getting activity track for {act_id}: {e}", exc_info=True)
        return {
            "success": False,
            "message": f"获取轨迹失败: {str(e)}"
        }


class SupportTicketCreateRequest(BaseModel):
    uid: Optional[str] = None
    user_id: Optional[str] = None
    category: Optional[str] = "device_sync"
    content: str
    contact_info: Optional[str] = None
    client_env: Optional[str] = "mp-weixin"
    device_info: Optional[Dict[str, Any]] = None


@router.post("/support/tickets")
def create_miniapp_support_ticket(req: SupportTicketCreateRequest, request: Request = None):
    """
    Creates a user technical support / feedback ticket with automatic diagnostic context
    (UID, connected watch status, joined clubs, activity count).
    """
    from utils.local_store import LocalStore

    target_uid = (req.uid or req.user_id or "").strip()
    token_uid = getattr(getattr(request, "state", None), "user_id", None) if request else None
    token_is_sa = bool(getattr(getattr(request, "state", None), "is_super_admin", False)) if request else False
    if is_strict_auth_mode() and not token_uid and not token_is_sa:
        raise HTTPException(status_code=401, detail="请先登录后提交反馈工单")
    if token_uid and not token_is_sa and not LocalStore.is_super_admin(token_uid):
        if target_uid and LocalStore.resolve_user_id(token_uid) != LocalStore.resolve_user_id(target_uid):
            raise HTTPException(status_code=403, detail="安全拦截：无权代他人提交工单")
        target_uid = target_uid or token_uid
    if not target_uid:
        raise HTTPException(status_code=400, detail="缺少用户标识")
    if not req.content or len(req.content.strip()) < 2:
        raise HTTPException(status_code=400, detail="请填写问题或反馈内容（至少 2 个字）")

    ticket = LocalStore.create_support_ticket(
        user_id=target_uid,
        category=(req.category or "device_sync").strip(),
        content=req.content.strip(),
        contact_info=req.contact_info,
        client_env=req.client_env,
        device_info=req.device_info,
    )
    return {
        "success": True,
        "ticket": ticket,
        "message": "反馈已提交！已自动附带您的设备与账号诊断信息，管理员将在后台尽快为您核查回复。",
    }


@router.get("/support/tickets")
def list_miniapp_support_tickets(
    uid: Optional[str] = Query(None, description="User ID"),
    user_id: Optional[str] = Query(None, description="User ID alias"),
    request: Request = None,
):
    """
    Returns the user's submitted support tickets and any administrator replies.
    """
    from utils.local_store import LocalStore

    target_uid = (uid or user_id or "").strip()
    token_uid = getattr(getattr(request, "state", None), "user_id", None) if request else None
    token_is_sa = bool(getattr(getattr(request, "state", None), "is_super_admin", False)) if request else False
    if is_strict_auth_mode() and not token_uid and not token_is_sa:
        raise HTTPException(status_code=401, detail="请先登录后查看工单记录")
    if token_uid and not token_is_sa and not LocalStore.is_super_admin(token_uid):
        if target_uid and LocalStore.resolve_user_id(token_uid) != LocalStore.resolve_user_id(target_uid):
            raise HTTPException(status_code=403, detail="安全拦截：无权查看他人反馈工单")
        target_uid = target_uid or token_uid
    if not target_uid:
        return {"tickets": []}
    tickets = LocalStore.get_user_support_tickets(target_uid)
    return {"tickets": tickets}


class FaceFocusDetectRequest(BaseModel):
    image_base64: str


class RevivePhotoRequest(BaseModel):
    image_base64: str
    style: str = "revival"
    local_filter_only: bool = False


class RenderRevivalPosterRequest(BaseModel):
    illustration_base64: Optional[str] = ""
    poster_style: str = "revival"
    font_style: str = "bold"
    is_raw_photo: bool = False
    photo_focus_x: float = 0.5
    photo_focus_y: float = 0.22
    runner_name: str = "跑者"
    avatar_base64: Optional[str] = ""
    qrcode_base64: Optional[str] = ""
    date_str: str = ""
    title: str = "户外跑步"
    distance_km: float = 0.0
    avg_pace_str: str = "—"
    duration_str: str = "00:00"
    moving_time_str: Optional[str] = ""
    elapsed_time_str: Optional[str] = ""
    rest_time_str: Optional[str] = ""
    rest_time_seconds: int = 0
    avg_hr: Optional[int] = None
    elevation_gain_m: Optional[float] = 0.0
    is_race: bool = False
    show_daily_plan: bool = False
    plan_text: Optional[str] = ""
    highlight_tag: Optional[str] = ""
    commentary: Optional[str] = ""
    is_critique_hidden: bool = False
    hide_commentary: bool = False


PHOTO_REVIVAL_NO_TEXT_PROMPT = (
    "将这张照片重新绘制成白纸上的小幅水彩、彩色铅笔与干刷手绘插画，完整保留人物容貌特征、眼镜、帽子、"
    "服饰与水景/远景构图，完全重绘为温暖质感的手绘插画艺术（不要照片滤镜感）。"
    "让手绘插画集中在画面中央约45%的区域，四周是干净留白的米白色水彩棉纸(#F8F7F2)，"
    "色彩仅集中在中央手绘插画内部。严禁出现任何文字、字母、数字、签名或水印。"
)

PHOTO_ZINE_NO_TEXT_PROMPT = (
    "将这张照片制作成极简独立志（Minimal Zine）彩色孔版印刷剪裁贴片，完整保留人物容貌特征、眼镜、帽子、"
    "姿态、服饰以及环境原有自然色彩（务必保持彩色画面，严禁转为黑白灰度，严禁出现蓝色色块或双联拼贴）。"
    "照片边缘呈现轻柔的手撕毛边与微细印刷网点颗粒质感，平整贴合在带有植物纤维与天然浅斑点的复古暖米色手工桑皮纸(#F0E6D0)中央，"
    "四周留有干净纸边。严禁出现任何文字、字母、数字、日期、签名或水印。"
)


def _create_cotton_paper_canvas(width: int = 768, height: Optional[int] = None):
    """Creates a handmade warm off-white #F7F6F0 cotton/washi paper canvas with subtle organic fibers."""
    import math
    import numpy as np
    from PIL import Image, ImageDraw

    w = width
    h = height or width
    rng = np.random.default_rng(42)
    base = np.zeros((h, w, 3), dtype=np.float32)
    base[:, :, 0] = 247.0
    base[:, :, 1] = 246.0
    base[:, :, 2] = 240.0
    noise = rng.normal(0.0, 1.8, (h, w, 1)).astype(np.float32)
    paper_arr = np.clip(base + noise, 236, 255).astype(np.uint8)
    im = Image.fromarray(paper_arr, mode="RGB")

    # Add delicate sparse plant/cotton paper fibers like handmade watercolor/washi paper
    draw = ImageDraw.Draw(im)
    fiber_count = max(70, min(360, int(w * h * 0.00014)))
    fiber_colors = [(222, 217, 206), (214, 209, 198), (229, 225, 215)]
    for i in range(fiber_count):
        x0 = float(rng.uniform(4, w - 4))
        y0 = float(rng.uniform(4, h - 4))
        ang = float(rng.uniform(0, math.pi * 2))
        length = float(rng.uniform(3.0, 9.5))
        x1 = x0 + math.cos(ang) * length
        y1 = y0 + math.sin(ang) * length
        draw.line((x0, y0, x1, y1), fill=fiber_colors[i % 3], width=1)
    return im


def _create_zine_paper_canvas(width: int = 768, height: Optional[int] = None):
    """Creates a #F0E6D0 warm antique mulberry plant-fiber zine paper field with organic flecks and fibers."""
    import math
    import numpy as np
    from PIL import Image, ImageDraw, ImageFilter

    w = width
    h = height or width
    rng = np.random.default_rng(73)
    base = np.zeros((h, w, 3), dtype=np.float32)
    base[:, :, 0] = 240.0
    base[:, :, 1] = 230.0
    base[:, :, 2] = 208.0

    # Subtle low-frequency handmade paper clouds
    low_h = max(16, h // 24)
    low_w = max(16, w // 24)
    mottle_sm = rng.normal(0.0, 4.0, (low_h, low_w)).astype(np.float32)
    mottle_im = Image.fromarray(np.clip(mottle_sm + 128.0, 0, 255).astype(np.uint8), mode="L").resize(
        (w, h), Image.Resampling.BILINEAR
    ).filter(ImageFilter.GaussianBlur(radius=9))
    mottle = (np.asarray(mottle_im, dtype=np.float32) - 128.0)[:, :, None]

    grain = rng.normal(0.0, 2.2, (h, w, 1)).astype(np.float32)
    paper_arr = np.clip(base + mottle * 0.72 + grain, 208, 250).astype(np.uint8)
    im = Image.fromarray(paper_arr, mode="RGB")

    draw = ImageDraw.Draw(im)
    # Multi-tone organic plant flecks (straw, olive, warm charcoal, soft ochre)
    fleck_count = max(140, min(720, int(w * h * 0.00030)))
    fleck_colors = [
        (196, 176, 132),
        (162, 154, 128),
        (108, 102, 92),
        (212, 198, 168),
        (142, 132, 112),
    ]
    for i in range(fleck_count):
        fx = int(rng.integers(3, max(4, w - 3)))
        fy = int(rng.integers(3, max(4, h - 3)))
        rx = 1 if (i % 4) else 2
        ry = 1 if (i % 6) else 2
        c = fleck_colors[i % len(fleck_colors)]
        draw.ellipse((fx, fy, fx + rx, fy + ry), fill=c)

    # Organic handmade mulberry plant fibers (short straight & gently bent threads)
    fiber_count = max(130, min(680, int(w * h * 0.00028)))
    fiber_colors = [
        (196, 176, 132),
        (162, 154, 128),
        (224, 212, 186),
        (134, 124, 108),
        (206, 190, 150),
    ]
    for i in range(fiber_count):
        x0 = float(rng.uniform(4, w - 4))
        y0 = float(rng.uniform(4, h - 4))
        ang = float(rng.uniform(0, math.pi * 2))
        length = float(rng.uniform(3.5, 13.0))
        x1 = x0 + math.cos(ang) * length * 0.55
        y1 = y0 + math.sin(ang) * length * 0.55
        ang2 = ang + float(rng.uniform(-0.45, 0.45))
        x2 = x1 + math.cos(ang2) * length * 0.45
        y2 = y1 + math.sin(ang2) * length * 0.45
        col = fiber_colors[i % len(fiber_colors)]
        draw.line((x0, y0, x1, y1), fill=col, width=1)
        draw.line((x1, y1, x2, y2), fill=col, width=1)
    return im


def _prepare_revival_input_square(
    img_bytes: bytes,
    focus: Optional[Dict[str, Any]] = None,
    size: int = 768,
) -> bytes:
    """
    Normalizes any user photo to a valid 768x768 (#F8F7F2 bordered) square so DashScope wanx2.1-imageedit
    receives >= 512px dimensions and sees a pre-framed vignette with generous paper margins.
    """
    import io
    import numpy as np
    from PIL import Image, ImageFilter, ImageOps

    paper = _create_cotton_paper_canvas(size, size)
    with Image.open(io.BytesIO(img_bytes)) as raw:
        im = ImageOps.exif_transpose(raw).convert("RGB")
        w, h = im.size
        fx = float((focus or {}).get("focus_x", 0.5))
        fy = float((focus or {}).get("focus_y", 0.24))
        side = min(w, h)
        cx = int(fx * w)
        cy = int(max(side * 0.36, min(h - side * 0.36, fy * h + side * 0.08)))
        left = max(0, min(w - side, cx - side // 2))
        top = max(0, min(h - side, cy - side // 2))
        sq = im.crop((left, top, left + side, top + side))

        vig_size = 512
        sq = sq.resize((vig_size, vig_size), Image.Resampling.LANCZOS)

        yy, xx = np.mgrid[0:vig_size, 0:vig_size].astype(np.float32)
        dx = (xx - vig_size / 2.0) / (vig_size * 0.46)
        dy = (yy - vig_size / 2.0) / (vig_size * 0.46)
        dist = np.sqrt(dx * dx + dy * dy)
        theta = np.arctan2(dy, dx)
        wobble = 0.055 * np.sin(5.0 * theta + 0.5) + 0.036 * np.cos(9.0 * theta - 1.0)
        alpha_arr = np.clip((0.98 - (dist - wobble)) / 0.18, 0.0, 1.0)
        alpha_img = Image.fromarray((alpha_arr * 255.0).astype(np.uint8), mode="L").filter(
            ImageFilter.GaussianBlur(radius=6)
        )
        pad = (size - vig_size) // 2
        paper.paste(sq, (pad, pad), alpha_img)

    out = io.BytesIO()
    paper.save(out, format="JPEG", quality=92)
    return out.getvalue()


def _mount_on_paper_canvas(img_bytes: bytes, size: int = 768, add_halftone_dots: bool = True) -> bytes:
    """Feathers an existing illustration onto a #F8F7F2 square cotton-paper canvas with optional halftone dots."""
    import io
    import numpy as np
    from PIL import Image, ImageDraw, ImageFilter, ImageOps

    paper = _create_cotton_paper_canvas(size, size)
    with Image.open(io.BytesIO(img_bytes)) as raw:
        im = ImageOps.exif_transpose(raw).convert("RGB")
        im.thumbnail((size - 24, size - 24), Image.Resampling.LANCZOS)
        w, h = im.size

        # Soft organic perimeter fade so illustration dissolves seamlessly into #F8F7F2
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        dx = np.minimum(xx, (w - 1) - xx) / max(1.0, min(w, h) * 0.15)
        dy = np.minimum(yy, (h - 1) - yy) / max(1.0, min(w, h) * 0.15)
        edge_alpha = np.clip(np.minimum(dx, dy), 0.0, 1.0)
        mask_arr = (edge_alpha * 255.0).astype(np.uint8)
        mask = Image.fromarray(mask_arr, mode="L").filter(ImageFilter.GaussianBlur(radius=5))
        px = (size - w) // 2
        py = (size - h) // 2

        if add_halftone_dots:
            draw = ImageDraw.Draw(paper)
            dot_clusters = [
                (px + int(w * 0.14), py + int(h * 0.72), -1, 1),
                (px + int(w * 0.86), py + int(h * 0.70), 1, 1),
            ]
            for bx, by, sx, sy in dot_clusters:
                for row in range(5):
                    for col in range(5):
                        if row + col > 6:
                            continue
                        rad = max(1.0, 2.8 - (row + col) * 0.34)
                        dx_dot = bx + col * 10 * sx + (row % 2) * 5 * sx
                        dy_dot = by + row * 9 * sy
                        draw.ellipse((dx_dot - rad, dy_dot - rad, dx_dot + rad, dy_dot + rad), fill=(86, 84, 80))

        paper.paste(im, (px, py), mask)

    out = io.BytesIO()
    paper.save(out, format="JPEG", quality=88, optimize=True)
    return out.getvalue()


def _mount_on_zine_paper_canvas(img_bytes: bytes, size: int = 1024) -> bytes:
    """Feathers an existing zine artwork onto a #DFDDD5 raw flecked archive paper canvas."""
    import io
    import numpy as np
    from PIL import Image, ImageFilter, ImageOps

    paper = _create_zine_paper_canvas(size, size)
    with Image.open(io.BytesIO(img_bytes)) as raw:
        im = ImageOps.exif_transpose(raw).convert("RGB")
        im.thumbnail((size - 24, size - 24), Image.Resampling.LANCZOS)
        w, h = im.size

        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        dx = np.minimum(xx, (w - 1) - xx) / max(1.0, min(w, h) * 0.14)
        dy = np.minimum(yy, (h - 1) - yy) / max(1.0, min(w, h) * 0.14)
        edge_alpha = np.clip(np.minimum(dx, dy), 0.0, 1.0)
        mask = Image.fromarray((edge_alpha * 255.0).astype(np.uint8), mode="L").filter(
            ImageFilter.GaussianBlur(radius=5)
        )
        px = (size - w) // 2
        py = (size - h) // 2
        paper.paste(im, (px, py), mask)

    out = io.BytesIO()
    paper.save(out, format="JPEG", quality=88, optimize=True)
    return out.getvalue()


def _box_filter_2d(arr: "np.ndarray", r: int) -> "np.ndarray":
    """Fast O(1)-per-pixel 2D box mean filter using edge padding and cumulative sums."""
    import numpy as np

    if r <= 0:
        return arr.astype(np.float32, copy=False)
    a = arr.astype(np.float32, copy=False)
    h, w = a.shape[:2]
    padded = np.pad(a, ((r + 1, r), (r + 1, r)), mode="edge")
    # Zero out the extra top/left strip used for clean integral differences
    padded[:1, :] = 0.0
    padded[:, :1] = 0.0
    csum = np.cumsum(np.cumsum(padded, axis=0), axis=1)
    y0, y1 = 0, 2 * r + 1
    x0, x1 = 0, 2 * r + 1
    win_sum = (
        csum[y1 : y1 + h, x1 : x1 + w]
        - csum[y0 : y0 + h, x1 : x1 + w]
        - csum[y1 : y1 + h, x0 : x0 + w]
        + csum[y0 : y0 + h, x0 : x0 + w]
    )
    area = float((2 * r + 1) * (2 * r + 1))
    return win_sum / area


def _guided_filter_rgb(img_01: "np.ndarray", r: int, eps: float) -> "np.ndarray":
    """
    Edge-preserving He et al. Guided Filter on [0, 1] RGB array using luminance guide I.
    Flattens broad surfaces into silky watercolor washes while preserving crisp contours.
    """
    import numpy as np

    guide = (
        0.299 * img_01[:, :, 0]
        + 0.587 * img_01[:, :, 1]
        + 0.114 * img_01[:, :, 2]
    ).astype(np.float32)
    mean_i = _box_filter_2d(guide, r)
    mean_ii = _box_filter_2d(guide * guide, r)
    var_i = np.maximum(mean_ii - mean_i * mean_i, 0.0)

    out = np.empty_like(img_01, dtype=np.float32)
    denom = var_i + float(eps)
    for c in range(3):
        p = img_01[:, :, c]
        mean_p = _box_filter_2d(p, r)
        mean_ip = _box_filter_2d(guide * p, r)
        cov_ip = mean_ip - mean_i * mean_p
        a = cov_ip / denom
        b = mean_p - a * mean_i
        mean_a = _box_filter_2d(a, r)
        mean_b = _box_filter_2d(b, r)
        out[:, :, c] = np.clip(mean_a * guide + mean_b, 0.0, 1.0)
    return out


def _stylize_photo_revival_local(img_bytes: bytes, focus: Optional[Dict[str, Any]] = None) -> bytes:
    """
    Pure classical digital-image-processing watercolor + fine ink/graphite illustration filter
    (NumPy + Pillow only — zero AI / neural networks) mounted on #F7F6F0 cotton paper.
    """
    import io
    import numpy as np
    from PIL import Image, ImageDraw, ImageFilter, ImageOps

    size = 768
    vig_size = 540
    paper = _create_cotton_paper_canvas(size, size)

    with Image.open(io.BytesIO(img_bytes)) as raw:
        im = ImageOps.exif_transpose(raw).convert("RGB")
        w, h = im.size
        # Focus-aware square crop around primary runner head/subject
        fx = float((focus or {}).get("focus_x", 0.5))
        fy = float((focus or {}).get("focus_y", 0.25))
        side = min(w, h)
        cx = int(fx * w)
        cy = int(max(side * 0.36, min(h - side * 0.36, fy * h + side * 0.08)))
        left = max(0, min(w - side, cx - side // 2))
        top = max(0, min(h - side, cy - side // 2))
        sq = im.crop((left, top, left + side, top + side)).resize(
            (vig_size, vig_size), Image.Resampling.LANCZOS
        )

        img_01 = np.asarray(sq, dtype=np.float32) / 255.0

        # 1. 2-pass crisp edge-preserving Guided Filter watercolor wash (preserves facial & clothing detail)
        pass1 = _guided_filter_rgb(img_01, r=5, eps=0.009)
        pass2 = _guided_filter_rgb(pass1, r=3, eps=0.004)

        # 2. Painterly saturation lift + gentle warm brightness
        lum_w = (0.299 * pass2[:, :, 0] + 0.587 * pass2[:, :, 1] + 0.114 * pass2[:, :, 2])[:, :, None]
        sat_lift = np.clip(lum_w + (pass2 - lum_w) * 1.24, 0.0, 1.0)
        warmed = np.clip(
            sat_lift * np.array([1.05, 1.04, 1.01], dtype=np.float32)[None, None, :],
            0.0,
            1.0,
        )

        # Smooth watercolor pigment steps (subtle flat washes without harsh banding)
        wash = np.clip(
            warmed - 0.18 * np.sin(2.0 * np.pi * warmed * 7.0) / (2.0 * np.pi),
            0.0,
            1.0,
        )

        # Watercolor backrun rim pooling where wash transitions across edges
        wash_blur = np.stack([_box_filter_2d(wash[:, :, c], r=4) for c in range(3)], axis=2)
        rim_delta = np.clip(wash_blur - wash - 0.012, 0.0, 0.25)
        wash = np.clip(wash * (1.0 - rim_delta * 0.58), 0.0, 1.0)

        # Translucent paper highlight bleed toward #F7F6F0 cotton paper
        paper_rgb = np.array([247.0 / 255.0, 246.0 / 255.0, 240.0 / 255.0], dtype=np.float32)[None, None, :]
        lum_cur = 0.299 * wash[:, :, 0] + 0.587 * wash[:, :, 1] + 0.114 * wash[:, :, 2]
        hi_bleed = np.clip((lum_cur - 0.80) / 0.20, 0.0, 0.52)[:, :, None]
        wash = np.clip(wash * (1.0 - hi_bleed) + paper_rgb * hi_bleed, 0.0, 1.0)

        # 3. Crisp hand-drawn fine-liner ink (XDoG) + color-dodge graphite pencil contours
        gray_im = sq.convert("L")
        gray_01 = np.asarray(gray_im, dtype=np.float32) / 255.0
        g1 = np.asarray(gray_im.filter(ImageFilter.GaussianBlur(radius=0.7)), dtype=np.float32) / 255.0
        g2 = np.asarray(gray_im.filter(ImageFilter.GaussianBlur(radius=1.8)), dtype=np.float32) / 255.0
        dog = g1 - 0.96 * g2
        ink = np.where(dog >= 0.0, 1.0, 1.0 + np.tanh(26.0 * dog)).astype(np.float32)

        inv_im = Image.fromarray(((1.0 - gray_01) * 255.0).astype(np.uint8), mode="L")
        inv_blur = np.asarray(inv_im.filter(ImageFilter.GaussianBlur(radius=4.0)), dtype=np.float32) / 255.0
        pencil = np.clip(gray_01 / np.maximum(1.0 - inv_blur, 0.06), 0.0, 1.0)

        line_mask = np.clip(0.62 * ink + 0.38 * (0.45 + 0.55 * pencil), 0.28, 1.0)
        line_strength = (1.0 - line_mask) * np.where(lum_cur > 0.65, 0.65, 0.88)
        ink_rgb = np.array([46.0 / 255.0, 42.0 / 255.0, 38.0 / 255.0], dtype=np.float32)[None, None, :]
        sketched = np.clip(
            wash * (1.0 - line_strength[:, :, None]) + ink_rgb * line_strength[:, :, None],
            0.0,
            1.0,
        )

        # 4. Cold-press paper tooth grain multiply
        rng_tooth = np.random.default_rng(17)
        tooth = 1.0 + rng_tooth.normal(0.0, 0.012, (vig_size, vig_size, 1)).astype(np.float32)
        tooth = np.clip(tooth, 0.96, 1.018)
        final_arr = np.clip(sketched * tooth * 255.0, 0.0, 255.0).astype(np.uint8)
        illust = Image.fromarray(final_arr, mode="RGB")

    # 5. Organic dry-brush feathered mask with angular wobble + multi-scale grain erosion
    yy, xx = np.mgrid[0:vig_size, 0:vig_size].astype(np.float32)
    cx_m = vig_size / 2.0
    cy_m = vig_size / 2.0
    dx = (xx - cx_m) / (vig_size * 0.455)
    dy = (yy - cy_m) / (vig_size * 0.455)
    dist = np.sqrt(dx * dx + dy * dy)
    theta = np.arctan2(dy, dx)
    wobble = (
        0.070 * np.sin(5.0 * theta + 0.6)
        + 0.045 * np.cos(9.0 * theta - 1.1)
        + 0.025 * np.sin(13.0 * theta + 0.3)
    )
    rng_mask = np.random.default_rng(7)
    rim_noise = rng_mask.normal(0.0, 0.036, (vig_size, vig_size)).astype(np.float32)
    rim_noise_sm = np.asarray(
        Image.fromarray(np.clip((rim_noise + 0.12) * 1000.0, 0, 255).astype(np.uint8), mode="L").filter(
            ImageFilter.GaussianBlur(radius=3)
        ),
        dtype=np.float32,
    ) / 1000.0 - 0.12
    r_eff = dist - wobble + rim_noise_sm * np.clip((dist - 0.68) * 2.6, 0.0, 1.0)
    alpha_arr = np.clip((0.99 - r_eff) / 0.16, 0.0, 1.0)
    alpha_img = Image.fromarray((alpha_arr * 255.0).astype(np.uint8), mode="L").filter(
        ImageFilter.GaussianBlur(radius=3.5)
    )

    # Subtle risograph halftone dot clusters anchored right along the lower-left & lower-right brush rim
    draw = ImageDraw.Draw(paper)
    pad = (size - vig_size) // 2
    dot_clusters = [
        (pad + 72, pad + vig_size - 122, -1, 1),
        (pad + vig_size - 96, pad + vig_size - 126, 1, 1),
    ]
    for bx, by, sx, sy in dot_clusters:
        for row in range(6):
            for col in range(6):
                if row + col > 7:
                    continue
                rad = max(1.0, 3.0 - (row + col) * 0.32)
                px = bx + col * 11 * sx + (row % 2) * 5 * sx
                py = by + row * 10 * sy
                draw.ellipse((px - rad, py - rad, px + rad, py + rad), fill=(86, 84, 80))

    paper.paste(illust, (pad, pad), alpha_img)
    out = io.BytesIO()
    paper.save(out, format="JPEG", quality=90, optimize=True)
    return out.getvalue()


def _stylize_photo_zine_local(img_bytes: bytes, focus: Optional[Dict[str, Any]] = None) -> bytes:
    """
    Pure classical digital-image-processing Minimal Zine full-color risograph photo clipping
    mounted on #F0E6D0 warm plant-fiber paper: preserves full natural color with matte editorial
    risograph halftone grain and organic rough hand-torn / dry-ink edges (zero B&W conversion, zero blue block).
    """
    import io
    import numpy as np
    from PIL import Image, ImageFilter, ImageOps

    out_w, out_h = 768, 960
    clip_w, clip_h = 540, 720  # 3:4 portrait clipping
    pad_x = (out_w - clip_w) // 2
    pad_y = (out_h - clip_h) // 2
    paper = _create_zine_paper_canvas(out_w, out_h)

    with Image.open(io.BytesIO(img_bytes)) as raw:
        im = ImageOps.exif_transpose(raw).convert("RGB")
        iw, ih = im.size
        fx = float((focus or {}).get("focus_x", 0.5))
        fy = float((focus or {}).get("focus_y", 0.22))

        target_ratio = float(clip_w) / float(clip_h)
        if float(iw) / float(ih) > target_ratio:
            crop_h = ih
            crop_w = max(1, int(round(crop_h * target_ratio)))
            cx = int(fx * iw)
            x0 = max(0, min(iw - crop_w, cx - crop_w // 2))
            y0 = 0
        else:
            crop_w = iw
            crop_h = max(1, int(round(crop_w / target_ratio)))
            cy = int(max(crop_h * 0.34, min(ih - crop_h * 0.34, fy * ih + crop_h * 0.10)))
            x0 = 0
            y0 = max(0, min(ih - crop_h, cy - crop_h // 2))

        panel = im.crop((x0, y0, x0 + crop_w, y0 + crop_h)).resize(
            (clip_w, clip_h), Image.Resampling.LANCZOS
        )
        arr = np.asarray(panel, dtype=np.float32) / 255.0

        # Full-color matte risograph tone curve: lifted ink blacks + slight warm highlight paper tint (#F0E6D0)
        lum = 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]
        # Rich but natural editorial print color balance (preserve natural colors!)
        color_lift = np.clip(lum[:, :, None] + (arr - lum[:, :, None]) * 1.08, 0.0, 1.0)
        warm_hi = np.array([242.0 / 255.0, 232.0 / 255.0, 212.0 / 255.0], dtype=np.float32)[None, None, :]
        ink_lo = np.array([22.0 / 255.0, 20.0 / 25.0, 18.0 / 255.0], dtype=np.float32)[None, None, :]
        toned = np.clip(ink_lo + np.power(color_lift, 0.96) * (warm_hi - ink_lo), 0.0, 1.0)

        # Subtle halftone dot print screen + fine analog scan grain
        yy, xx = np.mgrid[0:clip_h, 0:clip_w].astype(np.float32)
        dot_screen = 0.018 * (np.sin(xx * 1.45 + yy * 0.85) * np.cos(xx * 0.85 - yy * 1.45))
        rng_g = np.random.default_rng(109)
        fine_grain = rng_g.normal(0.0, 0.022, (clip_h, clip_w, 1)).astype(np.float32)
        printed = np.clip(toned + dot_screen[:, :, None] + fine_grain, 0.0, 1.0)
        clip_im = Image.fromarray((printed * 255.0).astype(np.uint8), mode="RGB")

    # Organic rough hand-torn / dry-ink edge mask around the 3:4 portrait rectangle
    yy, xx = np.mgrid[0:clip_h, 0:clip_w].astype(np.float32)
    rng_e = np.random.default_rng(313)
    top_wobble = 6.0 + 3.2 * np.sin(xx[0, :] * 0.07) + 2.0 * np.cos(xx[0, :] * 0.19) + rng_e.uniform(-2.0, 2.0, clip_w)
    bot_wobble = 6.0 + 3.2 * np.sin(xx[0, :] * 0.08 + 1.4) + 2.0 * np.cos(xx[0, :] * 0.21) + rng_e.uniform(-2.0, 2.0, clip_w)
    left_wobble = 6.0 + 3.2 * np.sin(yy[:, 0] * 0.065) + 2.0 * np.cos(yy[:, 0] * 0.18) + rng_e.uniform(-2.0, 2.0, clip_h)
    right_wobble = 6.0 + 3.2 * np.sin(yy[:, 0] * 0.075 + 2.1) + 2.0 * np.cos(yy[:, 0] * 0.22) + rng_e.uniform(-2.0, 2.0, clip_h)

    dist_edge = np.minimum(
        np.minimum(yy - top_wobble[None, :], (clip_h - 1 - bot_wobble[None, :]) - yy),
        np.minimum(xx - left_wobble[:, None], (clip_w - 1 - right_wobble[:, None]) - xx),
    )
    edge_stipple = rng_e.normal(0.0, 1.6, (clip_h, clip_w)).astype(np.float32)
    alpha_arr = np.clip((dist_edge + edge_stipple) / 3.2, 0.0, 1.0)
    edge_mask = Image.fromarray((alpha_arr * 255.0).astype(np.uint8), mode="L").filter(ImageFilter.GaussianBlur(radius=0.8))

    paper.paste(clip_im, (pad_x, pad_y), edge_mask)
    out = io.BytesIO()
    paper.save(out, format="JPEG", quality=90, optimize=True)
    return out.getvalue()


_REVIVAL_FONT_CACHE: Dict[str, Any] = {}


def _get_revival_font(kind: str, px_size: int):
    import os
    from PIL import ImageFont

    key = f"{kind}:{px_size}"
    cached = _REVIVAL_FONT_CACHE.get(key)
    if cached is not None:
        return cached
    base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "static", "poster-assets", "fonts"))
    fname = "LongCang-Regular.ttf" if kind == "cn" else "PatrickHand-Regular.ttf"
    fpath = os.path.join(base_dir, fname)
    font = ImageFont.truetype(fpath, px_size)
    _REVIVAL_FONT_CACHE[key] = font
    return font


def _get_zine_font(kind: str, px_size: int):
    import os
    from PIL import ImageFont

    key = f"zine:{kind}:{px_size}"
    cached = _REVIVAL_FONT_CACHE.get(key)
    if cached is not None:
        return cached
    base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "static", "poster-assets", "fonts"))
    if kind == "cn":
        fname = "NotoSerifSC-Regular.ttf"
    elif kind == "en_bold":
        fname = "CourierPrime-Bold.ttf"
    else:
        fname = "CourierPrime-Regular.ttf"
    fpath = os.path.join(base_dir, fname)
    if not os.path.exists(fpath):
        return _get_revival_font("cn" if kind == "cn" else "en", px_size)
    font = ImageFont.truetype(fpath, px_size)
    if kind == "cn" and hasattr(font, "set_variation_by_axes"):
        try:
            font.set_variation_by_axes([400])
        except Exception:
            pass
    _REVIVAL_FONT_CACHE[key] = font
    return font


def _make_zine_font_resolver(font_style: str):
    """
    Returns (font_fn, en_scale) for the Minimal Zine poster according to the chosen font_style:
      - handwriting (文艺手写): LongCang + PatrickHand
      - athletic    (速度斜体): NotoSansSC w500 + BarlowCondensed-SemiBoldItalic / BoldItalic
      - bold        (现代黑体): NotoSansSC w600 + Barlow-Medium / Bold
      - serif       (backward compat): NotoSerifSC + CourierPrime-Regular / Bold
    """
    import os
    from PIL import ImageFont

    fs = (font_style or "bold").strip().lower()
    if fs == "serif":
        return _get_zine_font, 0.98

    base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "static", "poster-assets", "fonts"))

    def _resolve(kind: str, px_size: int):
        eff_sz = int(round(px_size * 1.14)) if (fs == "handwriting" and kind == "cn") else px_size
        key = f"zine:{fs}:{kind}:{eff_sz}"
        cached = _REVIVAL_FONT_CACHE.get(key)
        if cached is not None:
            return cached

        weight_axis = None
        if fs == "handwriting":
            fname = "LongCang-Regular.ttf" if kind == "cn" else "PatrickHand-Regular.ttf"
        elif fs == "athletic":
            if kind == "cn":
                fname = "NotoSansSC-Variable.ttf"
                weight_axis = 500
            elif kind == "en_bold":
                fname = "BarlowCondensed-BoldItalic.ttf"
            else:
                fname = "BarlowCondensed-SemiBoldItalic.ttf"
        else:  # "bold" default
            if kind == "cn":
                fname = "NotoSansSC-Variable.ttf"
                weight_axis = 600
            elif kind == "en_bold":
                fname = "Barlow-Bold.ttf"
            else:
                fname = "Barlow-Medium.ttf"

        fpath = os.path.join(base_dir, fname)
        if not os.path.exists(fpath):
            return _get_zine_font(kind, px_size)

        font = ImageFont.truetype(fpath, eff_sz)
        if weight_axis is not None and hasattr(font, "set_variation_by_axes"):
            try:
                font.set_variation_by_axes([weight_axis])
            except Exception:
                pass
        _REVIVAL_FONT_CACHE[key] = font
        return font

    en_scale = 0.96 if fs == "handwriting" else (1.06 if fs == "athletic" else 1.00)
    return _resolve, en_scale


def _strip_emojis_for_handwriting(text: str) -> str:
    import re

    if not text:
        return ""
    cleaned = re.sub(r"[\U00010000-\U0010ffff\u2600-\u27bf\ufe0e\ufe0f\u200d]+", "", text)
    return re.sub(r"\s{2,}", " ", cleaned).strip()


def _is_en_hand_char(ch: str) -> bool:
    code = ord(ch)
    if 0x20 <= code <= 0x7E:
        return True
    return ch in "·•"


def _split_mixed_runs(text: str):
    runs = []
    cur_kind = None
    cur_buf = []
    for ch in text:
        kind = "en" if _is_en_hand_char(ch) else "cn"
        if kind != cur_kind and cur_buf:
            runs.append((cur_kind, "".join(cur_buf)))
            cur_buf = []
        cur_kind = kind
        cur_buf.append(ch)
    if cur_buf:
        runs.append((cur_kind, "".join(cur_buf)))
    return runs


def _measure_mixed_text(
    draw,
    text: str,
    cn_size: int,
    en_size: Optional[int] = None,
    font_fn=None,
    en_kind: str = "en",
) -> float:
    if not text:
        return 0.0
    es = en_size or cn_size
    resolver = font_fn or _get_revival_font
    total = 0.0
    for kind, seg in _split_mixed_runs(text):
        font = resolver("cn" if kind == "cn" else en_kind, cn_size if kind == "cn" else es)
        total += draw.textlength(seg, font=font)
    return total


def _draw_mixed_text(
    draw,
    text: str,
    x: float,
    y: float,
    fill,
    cn_size: int,
    en_size: Optional[int] = None,
    align: str = "left",
    font_fn=None,
    en_kind: str = "en",
    baseline_align: bool = False,
):
    if not text:
        return
    es = en_size or cn_size
    resolver = font_fn or _get_revival_font
    total_w = _measure_mixed_text(draw, text, cn_size, es, font_fn=resolver, en_kind=en_kind) if align in ("right", "center") else 0.0
    if align == "right":
        cur_x = x - total_w
    elif align == "center":
        cur_x = x - total_w / 2.0
    else:
        cur_x = x
    if baseline_align:
        cn_ascent = resolver("cn", cn_size).getmetrics()[0]
        baseline_y = y + cn_ascent
        for kind, seg in _split_mixed_runs(text):
            font = resolver("cn" if kind == "cn" else en_kind, cn_size if kind == "cn" else es)
            draw.text((cur_x, baseline_y), seg, fill=fill, font=font, anchor="ls")
            cur_x += draw.textlength(seg, font=font)
        return
    for kind, seg in _split_mixed_runs(text):
        font = resolver("cn" if kind == "cn" else en_kind, cn_size if kind == "cn" else es)
        y_off = int(round((cn_size - es) * 0.28)) if kind == "en" and es < cn_size else 0
        draw.text((cur_x, y + y_off), seg, fill=fill, font=font)
        cur_x += draw.textlength(seg, font=font)


def _draw_fitted_mixed_text(
    draw,
    text: str,
    x: float,
    y: float,
    max_width: float,
    max_cn: int,
    min_cn: int,
    fill,
    en_scale: float = 0.94,
    align: str = "left",
    font_fn=None,
    en_kind: str = "en",
    baseline_align: bool = False,
):
    clean = _strip_emojis_for_handwriting(text)
    if not clean:
        return
    sz = max_cn
    while sz > min_cn and _measure_mixed_text(draw, clean, sz, int(round(sz * en_scale)), font_fn=font_fn, en_kind=en_kind) > max_width:
        sz -= 2
    en_sz = int(round(sz * en_scale))
    out = clean
    if _measure_mixed_text(draw, out, sz, en_sz, font_fn=font_fn, en_kind=en_kind) > max_width:
        acc = ""
        for ch in out:
            if _measure_mixed_text(draw, acc + ch + "…", sz, en_sz, font_fn=font_fn, en_kind=en_kind) > max_width:
                break
            acc += ch
        out = (acc or out[:1]) + "…"
    _draw_mixed_text(
        draw,
        out,
        x,
        y,
        fill,
        sz,
        en_sz,
        align=align,
        font_fn=font_fn,
        en_kind=en_kind,
        baseline_align=baseline_align,
    )


def _wrap_mixed_lines(
    draw,
    text: str,
    max_width: float,
    cn_size: int,
    max_lines: int = 4,
    font_fn=None,
    en_kind: str = "en",
) -> List[str]:
    clean = _strip_emojis_for_handwriting(text)
    if not clean:
        return []
    en_sz = int(round(cn_size * 0.92))
    lines: List[str] = []
    cur = ""
    for i, ch in enumerate(clean):
        if ch == "\n":
            lines.append(cur)
            cur = ""
            if len(lines) >= max_lines:
                return lines
            continue
        if _measure_mixed_text(draw, cur + ch, cn_size, en_sz, font_fn=font_fn, en_kind=en_kind) > max_width and cur:
            if len(lines) == max_lines - 1:
                acc = cur
                while acc and _measure_mixed_text(draw, acc + "…", cn_size, en_sz, font_fn=font_fn, en_kind=en_kind) > max_width:
                    acc = acc[:-1]
                lines.append((acc or cur[:1]) + "…")
                return lines
            lines.append(cur)
            cur = ch
        else:
            cur += ch
    if cur and len(lines) < max_lines:
        lines.append(cur)
    return lines[:max_lines]


def _detect_photo_face_focus(img_bytes: bytes) -> Dict[str, Any]:
    """
    Detects the primary runner's face / head center (focus_x, focus_y in [0.0, 1.0])
    using OpenCV Haar cascades (frontalface, profileface, upperbody) with a smart
    portrait head-zone fallback so the runner's face is never cropped off.
    """
    if not img_bytes or len(img_bytes) < 100:
        return {"face_detected": False, "focus_x": 0.5, "focus_y": 0.20, "width": 0, "height": 0}
    try:
        import cv2
        import numpy as np

        arr = np.frombuffer(img_bytes, dtype=np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None or img.size == 0:
            return {"face_detected": False, "focus_x": 0.5, "focus_y": 0.20, "width": 0, "height": 0}

        orig_h, orig_w = img.shape[:2]
        max_dim = 640
        scale = min(1.0, float(max_dim) / float(max(orig_h, orig_w)))
        if scale < 1.0:
            work_img = cv2.resize(img, (int(orig_w * scale), int(orig_h * scale)), interpolation=cv2.INTER_AREA)
        else:
            work_img = img

        wh, ww = work_img.shape[:2]
        gray = cv2.cvtColor(work_img, cv2.COLOR_BGR2GRAY)
        gray = cv2.equalizeHist(gray)

        cascade_names = [
            "haarcascade_frontalface_default.xml",
            "haarcascade_frontalface_alt2.xml",
            "haarcascade_profileface.xml",
        ]

        best_box = None
        for cname in cascade_names:
            cpath = cv2.data.haarcascades + cname
            detector = cv2.CascadeClassifier(cpath)
            if detector.empty():
                continue
            min_s = max(24, int(min(ww, wh) * 0.06))
            faces = detector.detectMultiScale(
                gray,
                scaleFactor=1.1,
                minNeighbors=4,
                minSize=(min_s, min_s),
            )
            if faces is not None and len(faces) > 0:
                # Score faces by area and proximity to upper-center (where the main runner's head usually is)
                def _face_score(box):
                    bx, by, bw, bh = box
                    cx = (bx + bw / 2.0) / float(ww)
                    cy = (by + bh / 2.0) / float(wh)
                    area_ratio = (bw * bh) / float(ww * wh)
                    center_bias = 1.0 - 0.6 * abs(cx - 0.5) - 0.4 * max(0.0, cy - 0.55)
                    return area_ratio * max(0.2, center_bias)

                best_box = max(faces, key=_face_score)
                break

        if best_box is not None:
            bx, by, bw, bh = best_box
            fx = round(float(bx + bw / 2.0) / float(ww), 3)
            fy = round(float(by + bh / 2.0) / float(wh), 3)
            return {
                "face_detected": True,
                "focus_x": max(0.08, min(0.92, fx)),
                "focus_y": max(0.08, min(0.85, fy)),
                "width": orig_w,
                "height": orig_h,
            }

        # Fallback: try upperbody cascade or skin-tone cluster in upper 55% of portrait image
        ub_detector = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_upperbody.xml")
        if not ub_detector.empty():
            min_ub = max(40, int(min(ww, wh) * 0.12))
            ubs = ub_detector.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=3, minSize=(min_ub, min_ub))
            if ubs is not None and len(ubs) > 0:
                bx, by, bw, bh = max(ubs, key=lambda b: b[2] * b[3])
                # Head is in the upper 35% of the upperbody box
                fx = round(float(bx + bw / 2.0) / float(ww), 3)
                fy = round(float(by + bh * 0.32) / float(wh), 3)
                return {
                    "face_detected": True,
                    "focus_x": max(0.08, min(0.92, fx)),
                    "focus_y": max(0.08, min(0.85, fy)),
                    "width": orig_w,
                    "height": orig_h,
                }

        # Smart portrait head-priority fallback (prevents cutting off head on vertical running photos)
        default_fy = 0.18 if orig_h > orig_w else 0.30
        return {
            "face_detected": False,
            "focus_x": 0.5,
            "focus_y": default_fy,
            "width": orig_w,
            "height": orig_h,
        }
    except Exception as e:
        logger.warning(f"[miniapp] Face focus detection warning: {e}")
        return {"face_detected": False, "focus_x": 0.5, "focus_y": 0.18, "width": 0, "height": 0}


@router.post("/detect-face-focus")
def detect_face_focus_endpoint(req: FaceFocusDetectRequest) -> Dict[str, Any]:
    """
    Detects face center coordinates (focus_x, focus_y in [0.0, 1.0]) from a base64 image
    so the share card canvas can automatically center the runner's face.
    """
    import base64

    raw_b64 = (req.image_base64 or "").strip()
    if "," in raw_b64:
        raw_b64 = raw_b64.split(",", 1)[1]
    try:
        img_bytes = base64.b64decode(raw_b64)
    except Exception:
        return {"success": False, "face_detected": False, "focus_x": 0.5, "focus_y": 0.18}

    res = _detect_photo_face_focus(img_bytes)
    return {"success": True, **res}


PHOTO_REVIVAL_SEEDREAM_PROMPT = (
    "Transform the reference photo into a poetic hand-drawn watercolor, pencil, and dry-brush illustration page "
    "on clean off-white textured cotton paper (#F8F7F2). "
    "Preserve the runner likeness, hair, headwear, glasses, athletic clothing, and natural scenery. "
    "Redraw the scene completely as a fresh handmade watercolor & colored-pencil illustration, NOT a photo filter and NOT a photorealistic edit. "
    "Composition: The illustrated subject vignette occupies 48-58% in the center of the square page, with organic rough brush-feathered edges dissolving naturally into the paper, "
    "and tiny subtle black risograph halftone dot clusters peeking near the bottom-left and bottom-right outer edge of the vignette. "
    "Keep 42-52% of the surrounding page as completely untouched blank off-white cotton paper (#F8F7F2). "
    "Vivid color stays localized inside the small illustrated area only. "
    "STRICTLY AVOID: any text, any letters, any numbers, any dates, any signatures, any watermarks, rectangular frames, photo-filter look."
)

PHOTO_ZINE_SEEDREAM_PROMPT = (
    "Vertical 3:4 warm antique handmade mulberry plant-fiber paper sheet (#F0E6D0) filled with delicate multi-toned organic "
    "straw, olive, and charcoal plant flecks and fine fibers, zero outer border and zero photographic mockup.\n\n"
    "Use the supplied photograph as an edit target with high preservation: keep every subject's exact facial identity, glasses, headwear, "
    "pose, athletic outfit, scenery, and FULL NATURAL COLORS clearly recognizable (strictly keep the photograph in full color; do NOT convert to black-and-white). "
    "Stage the photo as ONE single vertical portrait clipping centered on the #F0E6D0 paper sheet occupying 72-82% of the frame.\n\n"
    "Print texture: subtle matte risograph / halftone dot grain texture across the color photograph clipping with organic rough "
    "hand-torn / dry-ink deckled rectangular edges resting softly on the warm #F0E6D0 plant-fiber paper.\n\n"
    "Flat orthographic scanned editorial zine appearance, diffuse light, natural print absorbency. "
    "STRICTLY AVOID: black-and-white or monochrome photo, blue color blocks, solid ink panels, split diptychs, "
    "any text, any letters, any numbers, any dates, any signatures, any watermarks, glossy mockup, or 3D drop shadows."
)


def _call_seedream_photo_revival(
    img_bytes: bytes,
    api_key: str,
    preferred_model: str = "",
    prompt_override: Optional[str] = None,
) -> tuple[Optional[bytes], str]:
    """Calls Volcano Ark Doubao Seedream images/generations endpoint with model fallback."""
    import base64
    import requests as ext_req

    default_models = [
        "doubao-seedream-5-5-261028",
        "doubao-seedream-5-0-pro-260628",
        "doubao-seedream-5-0-flash-260915",
        "doubao-seedream-4-0-20260415",
    ]
    pref = (preferred_model or "").strip()
    candidate_models = [pref, *[m for m in default_models if m != pref]] if pref else default_models

    data_uri = "data:image/jpeg;base64," + base64.b64encode(img_bytes).decode("ascii")
    prompt_text = (prompt_override or "").strip() or PHOTO_REVIVAL_SEEDREAM_PROMPT
    last_err = None
    for model in candidate_models:
        try:
            resp = ext_req.post(
                "https://ark.cn-beijing.volces.com/api/v3/images/generations",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": model,
                    "prompt": prompt_text,
                    "image": [data_uri],
                    "size": "2048x2048",
                    "n": 1,
                    "watermark": False,
                },
                timeout=90,
            )
            if resp.status_code != 200:
                err_txt = resp.text[:300]
                is_unavail = resp.status_code == 404 or (
                    resp.status_code == 400 and any(k in err_txt for k in ("ClosedEndpoint", "ModelNotOpen", "NotFound"))
                )
                last_err = RuntimeError(f"Seedream ({model}) HTTP {resp.status_code}: {err_txt}")
                if is_unavail:
                    logger.warning(f"[miniapp] Seedream model {model} unavailable, trying next candidate")
                    continue
                raise last_err

            data = resp.json()
            url = ((data.get("data") or [{}])[0] or {}).get("url", "")
            if not url:
                raise RuntimeError(f"Seedream ({model}) returned 200 without image URL")
            dl = ext_req.get(url, timeout=25)
            if dl.status_code == 200 and dl.content and len(dl.content) > 1000:
                return dl.content, model
            raise RuntimeError(f"Seedream ({model}) image download failed: HTTP {dl.status_code}")
        except Exception as e:
            last_err = e
            msg = str(e)
            if any(k in msg for k in ("ClosedEndpoint", "ModelNotOpen", "NotFound", "HTTP 404")):
                continue
            raise
    if last_err:
        raise last_err
    return None, ""


@router.post("/revive-photo")
def revive_photo_endpoint(req: RevivePhotoRequest) -> Dict[str, Any]:
    """
    Transforms a user's running/race photo into a stylized poster illustration mounted seamlessly on textured paper
    with zero embedded text:
      - style="revival": watercolor & colored-pencil vignette on #F8F7F2 cotton paper
      - style="zine": dual-panel xerox monochrome + risograph cobalt (#2146B8) minimal zine collage on #DFDDD5 paper
    Priority: Volcano Ark Doubao Seedream (VOLC_API_KEY) -> DashScope Wanx -> Pillow/NumPy local engine.
    """
    import base64
    import io
    import requests as ext_req
    from PIL import Image, ImageOps

    raw_b64 = (req.image_base64 or "").strip()
    if "," in raw_b64:
        raw_b64 = raw_b64.split(",", 1)[1]
    if not raw_b64:
        return {"success": False, "detail": "missing_image_base64"}

    try:
        img_bytes = base64.b64decode(raw_b64)
        with Image.open(io.BytesIO(img_bytes)) as im_check:
            norm = ImageOps.exif_transpose(im_check).convert("RGB")
            norm.thumbnail((1280, 1280), Image.Resampling.LANCZOS)
            norm_buf = io.BytesIO()
            norm.save(norm_buf, format="JPEG", quality=92)
            norm_bytes = norm_buf.getvalue()
    except Exception:
        return {"success": False, "detail": "invalid_image_data"}

    style_key = (req.style or "revival").strip().lower()
    is_zine = style_key == "zine"
    focus = _detect_photo_face_focus(norm_bytes)
    seedream_prompt = PHOTO_ZINE_SEEDREAM_PROMPT if is_zine else PHOTO_REVIVAL_SEEDREAM_PROMPT
    dashscope_prompt = PHOTO_ZINE_NO_TEXT_PROMPT if is_zine else PHOTO_REVIVAL_NO_TEXT_PROMPT

    # 1. Primary: Volcano Ark Doubao Seedream (shared VOLC_API_KEY)
    if not req.local_filter_only:
        volc_key = (getattr(settings, "VOLC_API_KEY", "") or "").strip()
        volc_model = (getattr(settings, "VOLC_IMAGE_MODEL", "") or "").strip()
        if volc_key:
            try:
                seedream_bytes, used_model = _call_seedream_photo_revival(
                    norm_bytes,
                    api_key=volc_key,
                    preferred_model=volc_model,
                    prompt_override=seedream_prompt,
                )
                if seedream_bytes:
                    paper_bytes = (
                        _mount_on_zine_paper_canvas(seedream_bytes, size=1024)
                        if is_zine
                        else _mount_on_paper_canvas(seedream_bytes, size=1024, add_halftone_dots=False)
                    )
                    return {
                        "success": True,
                        "style": "zine" if is_zine else "revival",
                        "engine": "seedream",
                        "model": used_model,
                        "image_base64": base64.b64encode(paper_bytes).decode("ascii"),
                    }
            except Exception as e:
                logger.warning(f"[miniapp] Seedream photo ({style_key}) fallback to DashScope/local: {e}")

        # 2. Secondary: DashScope Wanx2.1 ImageEdit
        prepared_sq_bytes = _prepare_revival_input_square(norm_bytes, focus=focus, size=768)
        dashscope_key = (getattr(settings, "DASHSCOPE_API_KEY", "") or "").strip()
        if dashscope_key:
            try:
                import dashscope
                from dashscope import ImageSynthesis

                dashscope.api_key = dashscope_key
                prep_b64 = base64.b64encode(prepared_sq_bytes).decode("ascii")
                resp = ImageSynthesis.call(
                    model="wanx2.1-imageedit",
                    function="stylization_all",
                    base_image_url=f"data:image/jpeg;base64,{prep_b64}",
                    prompt=dashscope_prompt,
                    n=1,
                    watermark=False,
                )
                results = getattr(getattr(resp, "output", None), "results", None) or []
                img_url = ""
                if results and isinstance(results, list):
                    first = results[0]
                    img_url = first.get("url", "") if isinstance(first, dict) else getattr(first, "url", "")
                if img_url:
                    dl = ext_req.get(img_url, timeout=20)
                    if dl.status_code == 200 and dl.content and len(dl.content) > 1000:
                        paper_bytes = (
                            _mount_on_zine_paper_canvas(dl.content, size=768)
                            if is_zine
                            else _mount_on_paper_canvas(dl.content, size=768, add_halftone_dots=True)
                        )
                        return {
                            "success": True,
                            "style": "zine" if is_zine else "revival",
                            "engine": "dashscope",
                            "image_base64": base64.b64encode(paper_bytes).decode("ascii"),
                        }
            except Exception as e:
                logger.warning(f"[miniapp] DashScope photo ({style_key}) fallback to local engine: {e}")

    # 3. Tertiary: Offline Pillow + NumPy stylized vignette engine
    local_bytes = (
        _stylize_photo_zine_local(norm_bytes, focus=focus)
        if is_zine
        else _stylize_photo_revival_local(norm_bytes, focus=focus)
    )
    return {
        "success": True,
        "style": "zine" if is_zine else "revival",
        "engine": "zine_local" if is_zine else "watercolor_local",
        "image_base64": base64.b64encode(local_bytes).decode("ascii"),
    }


def _trim_excess_paper_margin(
    im: "Image.Image", pad_ratio: float = 0.14, min_bg_lum: float = 225.0
) -> "Image.Image":
    """
    Trims excessive neutral paper border around vignettes/collages while keeping
    soft feathered margins intact so illustrations occupy their intended poster stage.
    """
    import numpy as np
    from PIL import Image

    w, h = im.size
    if w < 64 or h < 64:
        return im
    thumb_sz = 128
    sm = np.asarray(im.resize((thumb_sz, thumb_sz), Image.Resampling.BILINEAR), dtype=np.float32)
    corners = np.concatenate(
        [
            sm[:4, :4].reshape(-1, 3),
            sm[:4, -4:].reshape(-1, 3),
            sm[-4:, :4].reshape(-1, 3),
            sm[-4:, -4:].reshape(-1, 3),
        ],
        axis=0,
    )
    bg = np.median(corners, axis=0)
    if float(np.min(bg)) < min_bg_lum or float(np.max(bg) - np.min(bg)) > 24.0:
        return im

    diff = np.max(np.abs(sm - bg[None, None, :]), axis=2)
    ys, xs = np.where(diff > 14.0)
    if len(xs) == 0:
        return im

    x0_t, x1_t = int(xs.min()), int(xs.max()) + 1
    y0_t, y1_t = int(ys.min()), int(ys.max()) + 1
    bw_t, bh_t = x1_t - x0_t, y1_t - y0_t
    if (bw_t / thumb_sz) >= 0.88 and (bh_t / thumb_sz) >= 0.88:
        return im
    if (bw_t / thumb_sz) < 0.20 and (bh_t / thumb_sz) < 0.20:
        return im

    x0 = int(x0_t * w / thumb_sz)
    x1 = int(x1_t * w / thumb_sz)
    y0 = int(y0_t * h / thumb_sz)
    y1 = int(y1_t * h / thumb_sz)
    pad = int(round(max(x1 - x0, y1 - y0) * pad_ratio))
    crop_box = (
        max(0, x0 - pad),
        max(0, y0 - pad),
        min(w, x1 + pad),
        min(h, y1 + pad),
    )
    if crop_box[2] - crop_box[0] < 32 or crop_box[3] - crop_box[1] < 32:
        return im
    return im.crop(crop_box)


def _draw_poster_avatar_badge(
    paper,
    draw,
    avatar_b64: str,
    runner_name: str,
    av_x: int,
    av_y: int,
    av_sz: int,
    ring_color,
    fallback_fill,
    initial_fill,
    font_fn=None,
    initial_sz: int = 28,
):
    """Draws the circular runner avatar badge with initial-letter fallback."""
    import base64
    import io
    from PIL import Image, ImageDraw, ImageOps

    avatar_ok = False
    raw_av = (avatar_b64 or "").strip()
    if "," in raw_av:
        raw_av = raw_av.split(",", 1)[1]
    if raw_av:
        try:
            with Image.open(io.BytesIO(base64.b64decode(raw_av))) as av_raw:
                av_im = ImageOps.exif_transpose(av_raw).convert("RGB").resize((av_sz, av_sz), Image.Resampling.LANCZOS)
                mask = Image.new("L", (av_sz, av_sz), 0)
                ImageDraw.Draw(mask).ellipse((0, 0, av_sz - 1, av_sz - 1), fill=255)
                paper.paste(av_im, (av_x, av_y), mask)
                draw.ellipse((av_x, av_y, av_x + av_sz, av_y + av_sz), outline=ring_color, width=2)
                avatar_ok = True
        except Exception:
            avatar_ok = False
    if not avatar_ok:
        draw.ellipse((av_x, av_y, av_x + av_sz, av_y + av_sz), fill=fallback_fill, outline=ring_color, width=2)
        _draw_mixed_text(
            draw,
            runner_name[:1],
            av_x + av_sz // 2,
            av_y + int(round((av_sz - initial_sz) * 0.35)),
            initial_fill,
            initial_sz,
            initial_sz,
            align="center",
            font_fn=font_fn,
        )


def _draw_poster_qr_box(
    paper,
    draw,
    qrcode_b64: str,
    qr_x: int,
    qr_y: int,
    qr_sz: int,
    radius: int,
    bg_fill,
    outline_color,
    inner_pad: int,
):
    """Draws the miniapp footer QR frame."""
    import base64
    import io
    from PIL import Image

    draw.rounded_rectangle((qr_x, qr_y, qr_x + qr_sz, qr_y + qr_sz), radius=radius, fill=bg_fill, outline=outline_color, width=2)
    raw_qr = (qrcode_b64 or "").strip()
    if "," in raw_qr:
        raw_qr = raw_qr.split(",", 1)[1]
    if raw_qr:
        try:
            with Image.open(io.BytesIO(base64.b64decode(raw_qr))) as qr_raw:
                qr_im = qr_raw.convert("RGB").resize((qr_sz - inner_pad * 2, qr_sz - inner_pad * 2), Image.Resampling.LANCZOS)
                paper.paste(qr_im, (qr_x + inner_pad, qr_y + inner_pad))
        except Exception:
            pass


def _resolve_poster_duration_fields(req: RenderRevivalPosterRequest):
    """Return normalized (dur_str, mov_str, elap_str, rest_str, has_rest) for poster headers."""
    dur_str = _strip_emojis_for_handwriting(req.duration_str or "00:00") or "00:00"
    mov_str = _strip_emojis_for_handwriting(req.moving_time_str or dur_str) or dur_str
    elap_str = _strip_emojis_for_handwriting(req.elapsed_time_str or dur_str) or dur_str
    rest_str = _strip_emojis_for_handwriting(req.rest_time_str or "") or ""
    has_rest = int(req.rest_time_seconds or 0) >= 60 and bool(rest_str)
    return dur_str, mov_str, elap_str, rest_str, has_rest


def _render_zine_poster(req: RenderRevivalPosterRequest) -> Dict[str, Any]:
    """
    Renders the complete 1.5x retina (1125 x 1890) Minimal Zine personal share poster
    using NotoSerifSC + CourierPrime on warm #F0E6D0 handmade mulberry plant-fiber paper
    with riso vermilion (#C83E2B) accent, strict single-baseline alignment across mixed fonts,
    and asymmetric lower-left full-color photo clipping + compact lower-right colophon/QR.
    """
    import base64
    import io
    import os
    import numpy as np
    from PIL import Image, ImageDraw, ImageFilter, ImageOps

    SCALE = 1.5
    def S(val: float) -> int:
        return int(round(val * SCALE))

    W, H = S(750), S(1260)  # 1125 x 1890
    padX = S(56)
    contentW = W - padX * 2

    paper = _create_zine_paper_canvas(W, H)
    draw = ImageDraw.Draw(paper)

    ink_dark = (36, 33, 29)
    ink_body = (52, 48, 42)
    ink_muted = (116, 109, 96)
    vermilion = (200, 62, 43)

    zine_font_fn, en_scale = _make_zine_font_resolver(req.font_style)

    runner_name = _strip_emojis_for_handwriting(req.runner_name or "跑者")[:12] or "跑者"
    date_dot = (req.date_str or "").replace("-", ".").strip() or "TODAY"
    run_title = _strip_emojis_for_handwriting(req.title or ("比赛完赛手记" if req.is_race else "晨间慢跑"))
    if not run_title:
        run_title = "比赛完赛手记" if req.is_race else "晨间慢跑"
    dist_str = f"{float(req.distance_km or 0):.2f}"
    pace_str = _strip_emojis_for_handwriting(req.avg_pace_str or "—") or "—"
    dur_str, mov_str, elap_str, rest_str, has_rest = _resolve_poster_duration_fields(req)

    # ── Zone 1 (upper open paper): Top-Left Baseline-Aligned Metrics & Top-Right Runner Signature ──
    eyebrow = f"{'RACE ARCHIVE' if req.is_race else 'MORNING RUN'} / {date_dot}"
    _draw_fitted_mixed_text(
        draw,
        eyebrow,
        padX,
        S(68),
        S(400),
        S(15),
        S(13),
        ink_muted,
        en_scale=en_scale,
        font_fn=zine_font_fn,
        baseline_align=True,
    )

    av_sz = S(40)
    av_x = W - padX - av_sz
    av_y = S(62)
    _draw_poster_avatar_badge(
        paper,
        draw,
        req.avatar_base64 or "",
        runner_name,
        av_x,
        av_y,
        av_sz,
        ring_color=(198, 188, 166),
        fallback_fill=(226, 215, 192),
        initial_fill=ink_dark,
        font_fn=zine_font_fn,
        initial_sz=S(18),
    )

    _draw_fitted_mixed_text(
        draw,
        runner_name,
        av_x - S(12),
        S(70),
        S(170),
        S(20),
        S(15),
        ink_body,
        en_scale=en_scale,
        align="right",
        font_fn=zine_font_fn,
        baseline_align=True,
    )

    # Distance + "km" on one exact typographic baseline (anchor="ls")
    dist_font = zine_font_fn("en_bold", S(74))
    km_font = zine_font_fn("en_bold", S(26))
    dist_base_y = S(118) + dist_font.getmetrics()[0]
    draw.text((padX, dist_base_y), dist_str, fill=ink_dark, font=dist_font, anchor="ls")
    dist_w = draw.textlength(dist_str, font=dist_font)
    draw.text((padX + dist_w + S(10), dist_base_y), "km", fill=vermilion, font=km_font, anchor="ls")

    meta_parts = [
        f"配速 {pace_str}/km",
        f"总耗时 {elap_str}" if has_rest else (f"净成绩 {dur_str}" if req.is_race else f"用时 {dur_str}"),
    ]
    if req.avg_hr:
        meta_parts.append(f"心率 {int(req.avg_hr)} bpm")
    if req.elevation_gain_m and float(req.elevation_gain_m) > 0:
        meta_parts.append(f"爬升 +{int(round(float(req.elevation_gain_m)))}m")
    _draw_fitted_mixed_text(
        draw,
        "  ·  ".join(meta_parts),
        padX,
        S(214),
        contentW,
        S(20),
        S(14),
        ink_muted,
        en_scale=en_scale,
        font_fn=zine_font_fn,
        baseline_align=True,
    )

    if has_rest:
        _draw_fitted_mixed_text(
            draw,
            f"总奔跑时长 {mov_str}  ·  打卡/休息 {rest_str}",
            padX,
            S(246),
            contentW,
            S(18),
            S(14),
            vermilion,
            en_scale=en_scale,
            font_fn=zine_font_fn,
            baseline_align=True,
        )

    if req.show_daily_plan and req.plan_text:
        _draw_fitted_mixed_text(
            draw,
            _strip_emojis_for_handwriting(req.plan_text),
            padX,
            S(276 if has_rest else 252),
            contentW,
            S(16),
            S(13),
            ink_muted,
            en_scale=en_scale,
            font_fn=zine_font_fn,
            baseline_align=True,
        )

    # ── Zone 2 (upper-mid right open paper): Asymmetric Floating Margin-Note Commentary ──
    comm_x = S(210)
    comm_w = W - padX - comm_x
    tag_clean = _strip_emojis_for_handwriting(req.highlight_tag or "")
    eyebrow_comm = f"— {'Canova 完赛手记' if req.is_race else 'Canova 随笔'}{f' · {tag_clean}' if tag_clean else ''}"
    _draw_fitted_mixed_text(
        draw,
        eyebrow_comm,
        comm_x,
        S(340),
        comm_w,
        S(18),
        S(14),
        vermilion,
        en_scale=en_scale,
        font_fn=zine_font_fn,
        baseline_align=True,
    )

    comm_clean = _strip_emojis_for_handwriting(req.commentary or "")
    if not req.hide_commentary and comm_clean:
        quote_str = f"“{comm_clean}”"
        c_sz = S(21 if len(comm_clean) > 38 else 24)
        line_h = S(34 if len(comm_clean) > 38 else 38)
        lines = _wrap_mixed_lines(draw, quote_str, comm_w, c_sz, max_lines=3, font_fn=zine_font_fn)
        for idx, ln in enumerate(lines):
            _draw_mixed_text(
                draw,
                ln,
                comm_x,
                S(380) + idx * line_h,
                ink_body,
                c_sz,
                int(round(c_sz * en_scale)),
                font_fn=zine_font_fn,
                baseline_align=True,
            )
    elif not req.hide_commentary and req.is_critique_hidden:
        _draw_mixed_text(
            draw,
            "教练随笔已设为隐私可见",
            comm_x,
            S(386),
            ink_muted,
            S(20),
            int(round(S(20) * en_scale)),
            font_fn=zine_font_fn,
            baseline_align=True,
        )
    else:
        _draw_mixed_text(
            draw,
            "“把每一次奔跑，写进日常纸页。”",
            comm_x,
            S(386),
            ink_muted,
            S(22),
            int(round(S(22) * en_scale)),
            font_fn=zine_font_fn,
            baseline_align=True,
        )

    # ── Zone 3 (lower-left corner): Full-Color Riso Photo Clipping + Title/Micro Archive Under Clipping ──
    ill_bytes = None
    raw_ill = (req.illustration_base64 or "").strip()
    if "," in raw_ill:
        raw_ill = raw_ill.split(",", 1)[1]
    if raw_ill:
        try:
            decoded_ill = base64.b64decode(raw_ill)
            if req.is_raw_photo:
                ill_bytes = _stylize_photo_zine_local(
                    decoded_ill,
                    focus={"focus_x": req.photo_focus_x, "focus_y": req.photo_focus_y},
                )
            else:
                ill_bytes = decoded_ill
        except Exception:
            ill_bytes = None

    if not ill_bytes:
        default_ill_path = os.path.abspath(
            os.path.join(os.path.dirname(__file__), "..", "static", "poster-assets", "zine-runner.jpg")
        )
        if os.path.exists(default_ill_path):
            with open(default_ill_path, "rb") as f:
                ill_bytes = f.read()

    box_x, box_y, box_w, box_h = S(52), S(568), S(410), S(546)
    if ill_bytes:
        try:
            with Image.open(io.BytesIO(ill_bytes)) as ill_raw:
                ill = ImageOps.exif_transpose(ill_raw).convert("RGB")
                ill = _trim_excess_paper_margin(ill, pad_ratio=0.05, min_bg_lum=200.0)
                ill = ImageOps.contain(ill, (box_w, box_h), Image.Resampling.LANCZOS)
                iw, ih = ill.size
                yy, xx = np.mgrid[0:ih, 0:iw].astype(np.float32)
                rng_edge = np.random.default_rng(91)
                wobble_x = 1.5 + rng_edge.normal(0.0, 1.0, (ih, iw)).astype(np.float32)
                dx = np.minimum(xx, (iw - 1) - xx) / max(1.0, min(iw, ih) * 0.045)
                dy = np.minimum(yy, (ih - 1) - yy) / max(1.0, min(iw, ih) * 0.045)
                edge_a = np.clip(np.minimum(dx, dy) + (wobble_x - 1.5) * 0.12, 0.0, 1.0)
                mask = Image.fromarray((edge_a * 255.0).astype(np.uint8), mode="L").filter(
                    ImageFilter.GaussianBlur(radius=1.8)
                )
                paste_x = box_x
                paste_y = box_y + (box_h - ih)
                paper.paste(ill, (paste_x, paste_y), mask)
        except Exception as e:
            logger.warning(f"[miniapp] Zine poster Zone 3 illustration error: {e}")

    # Caption tightly anchored directly beneath the lower-left photo clipping (baseline aligned)
    cap_max_w = S(375)
    _draw_fitted_mixed_text(
        draw,
        run_title,
        box_x,
        S(1134),
        cap_max_w,
        S(23),
        S(17),
        ink_dark,
        en_scale=en_scale,
        font_fn=zine_font_fn,
        baseline_align=True,
    )
    field_caption = f"ARCHIVE · {date_dot} · {dist_str} KM · RISO PRINT · FRAG."
    _draw_fitted_mixed_text(
        draw,
        field_caption,
        box_x,
        S(1172),
        cap_max_w,
        S(11),
        S(9),
        ink_muted,
        en_scale=en_scale,
        font_fn=zine_font_fn,
        baseline_align=True,
    )

    # ── Zone 4 (lower-right open space): Compact QR + Right-Aligned Colophon (NO full-width bottom bar) ──
    qr_sz = S(84)
    qr_x = W - padX - qr_sz
    qr_y = S(1018)
    _draw_poster_qr_box(
        paper,
        draw,
        req.qrcode_base64 or "",
        qr_x,
        qr_y,
        qr_sz,
        radius=S(6),
        bg_fill=(251, 248, 240),
        outline_color=(200, 191, 168),
        inner_pad=S(4),
    )

    col_max_w = S(245)
    journal_tag = f"RUNNING ZINE · {'RACE ARCHIVE' if req.is_race else 'DAILY LOG'}"
    _draw_fitted_mixed_text(
        draw,
        journal_tag,
        W - padX,
        S(1122),
        col_max_w,
        S(11),
        S(9),
        ink_muted,
        en_scale=en_scale,
        align="right",
        font_fn=zine_font_fn,
        baseline_align=True,
    )
    _draw_fitted_mixed_text(
        draw,
        f"万跑团 · {runner_name} 的跑步手记",
        W - padX,
        S(1148),
        col_max_w,
        S(18),
        S(14),
        ink_dark,
        en_scale=en_scale,
        align="right",
        font_fn=zine_font_fn,
        baseline_align=True,
    )

    out = io.BytesIO()
    paper.save(out, format="JPEG", quality=92, optimize=True)
    return {
        "success": True,
        "poster_style": "zine",
        "width": W,
        "height": H,
        "image_base64": base64.b64encode(out.getvalue()).decode("ascii"),
    }


@router.post("/render-revival-poster")
def render_revival_poster_endpoint(req: RenderRevivalPosterRequest) -> Dict[str, Any]:
    """
    Renders the complete 1.5x retina (1125 x 1890) personal share poster:
      - poster_style="revival": Photo-Revival watercolor paper poster (LongCang + PatrickHand on #F8F7F2)
      - poster_style="zine": Minimal Zine archive poster (NotoSerifSC + CourierPrime on #DFDDD5 with #2146B8 cobalt accent)
    with 4 strictly disjoint non-overlapping zones.
    """
    if (req.poster_style or "revival").strip().lower() == "zine":
        return _render_zine_poster(req)

    import base64
    import io
    import os
    import numpy as np
    from PIL import Image, ImageDraw, ImageFilter, ImageOps

    SCALE = 1.5
    def S(val: float) -> int:
        return int(round(val * SCALE))

    W, H = S(750), S(1260)  # 1125 x 1890
    padX = S(68)
    contentW = W - padX * 2

    paper = _create_cotton_paper_canvas(W, H)
    draw = ImageDraw.Draw(paper)

    ink_dark = (28, 25, 23)
    ink_body = (41, 37, 36)
    ink_muted = (87, 83, 78)
    ink_subtle = (140, 133, 123)
    terracotta = (194, 65, 12)
    rule_line = (230, 226, 217)

    runner_name = _strip_emojis_for_handwriting(req.runner_name or "跑者")[:12] or "跑者"
    date_dot = (req.date_str or "").replace("-", ".").strip() or "TODAY"
    run_title = _strip_emojis_for_handwriting(req.title or ("比赛完赛手记" if req.is_race else "晨间慢跑"))
    if not run_title:
        run_title = "比赛完赛手记" if req.is_race else "晨间慢跑"
    dist_str = f"{float(req.distance_km or 0):.2f}"
    pace_str = _strip_emojis_for_handwriting(req.avg_pace_str or "—") or "—"
    dur_str, mov_str, elap_str, rest_str, has_rest = _resolve_poster_duration_fields(req)

    # ── Zone 1 (logical y = 66 .. 302): Upper-Left Handwritten Metrics & Top-Right Runner Signature ──
    eyebrow = f"{'RACE ARCHIVE' if req.is_race else 'MORNING RUN'} / {date_dot}"
    _draw_mixed_text(draw, eyebrow, padX, S(68), ink_subtle, S(17), S(17))

    av_sz = S(40)
    av_x = W - padX - av_sz
    av_y = S(62)
    avatar_ok = False
    raw_av = (req.avatar_base64 or "").strip()
    if "," in raw_av:
        raw_av = raw_av.split(",", 1)[1]
    if raw_av:
        try:
            with Image.open(io.BytesIO(base64.b64decode(raw_av))) as av_raw:
                av_im = ImageOps.exif_transpose(av_raw).convert("RGB").resize((av_sz, av_sz), Image.Resampling.LANCZOS)
                mask = Image.new("L", (av_sz, av_sz), 0)
                ImageDraw.Draw(mask).ellipse((0, 0, av_sz - 1, av_sz - 1), fill=255)
                paper.paste(av_im, (av_x, av_y), mask)
                draw.ellipse((av_x, av_y, av_x + av_sz, av_y + av_sz), outline=(214, 211, 201), width=2)
                avatar_ok = True
        except Exception:
            avatar_ok = False
    if not avatar_ok:
        draw.ellipse((av_x, av_y, av_x + av_sz, av_y + av_sz), fill=(231, 226, 214), outline=(214, 211, 201), width=2)
        _draw_mixed_text(draw, runner_name[:1], av_x + S(10), av_y + S(7), (68, 64, 60), S(19), S(19))

    _draw_fitted_mixed_text(draw, runner_name, av_x - S(12), S(70), S(170), S(22), S(16), (68, 64, 60), align="right")
    _draw_fitted_mixed_text(draw, run_title, padX, S(104), S(440), S(32), S(22), ink_dark)

    _draw_mixed_text(draw, dist_str, padX, S(152), ink_dark, S(76), S(76))
    dist_w = _measure_mixed_text(draw, dist_str, S(76), S(76))
    _draw_mixed_text(draw, "km", padX + dist_w + S(10), S(198), terracotta, S(26), S(26))

    meta_parts = [
        f"配速 {pace_str}/km",
        f"总耗时 {elap_str}" if has_rest else (f"净成绩 {dur_str}" if req.is_race else f"用时 {dur_str}"),
    ]
    if req.avg_hr:
        meta_parts.append(f"心率 {int(req.avg_hr)} bpm")
    if req.elevation_gain_m and float(req.elevation_gain_m) > 0:
        meta_parts.append(f"爬升 +{int(round(float(req.elevation_gain_m)))}m")
    _draw_fitted_mixed_text(draw, "  ·  ".join(meta_parts), padX, S(248), contentW, S(22), S(16), ink_muted)

    if has_rest:
        _draw_fitted_mixed_text(
            draw,
            f"总奔跑时长 {mov_str}  ·  打卡/休息 {rest_str}",
            padX,
            S(278),
            contentW,
            S(19),
            S(15),
            terracotta,
        )

    if req.show_daily_plan and req.plan_text:
        _draw_fitted_mixed_text(draw, _strip_emojis_for_handwriting(req.plan_text), padX, S(304 if has_rest else 282), contentW, S(17), S(14), ink_subtle)

    # ── Zone 2 (logical y = 328 .. 508): Asymmetric Margin-Note Canova Commentary ──
    comm_x = S(128)
    comm_w = W - padX - comm_x  # S(554)
    tag_clean = _strip_emojis_for_handwriting(req.highlight_tag or "")
    eyebrow_comm = f"— {'Canova 完赛手记' if req.is_race else 'Canova 随笔'}{f' · {tag_clean}' if tag_clean else ''}"
    _draw_fitted_mixed_text(draw, eyebrow_comm, comm_x, S(332), comm_w, S(20), S(16), terracotta)

    comm_clean = _strip_emojis_for_handwriting(req.commentary or "")
    if not req.hide_commentary and comm_clean:
        quote_str = f"“{comm_clean}”"
        c_sz = S(24 if len(comm_clean) > 40 else 28)
        line_h = S(35 if len(comm_clean) > 40 else 40)
        lines = _wrap_mixed_lines(draw, quote_str, comm_w, c_sz, max_lines=3)
        for idx, ln in enumerate(lines):
            _draw_mixed_text(draw, ln, comm_x, S(372) + idx * line_h, ink_body, c_sz, int(round(c_sz * 0.92)))
    elif not req.hide_commentary and req.is_critique_hidden:
        _draw_mixed_text(draw, "教练随笔已设为隐私可见", comm_x, S(380), ink_subtle, S(22), S(20))
    else:
        _draw_mixed_text(draw, "“把每一次奔跑，写进日常纸页。”", comm_x, S(382), ink_muted, S(24), S(22))

    # ── Zone 3 (logical y = 528 .. 1018): Lower-Anchored Illustration Stage (ZERO text inside) ──
    ill_bytes = None
    raw_ill = (req.illustration_base64 or "").strip()
    if "," in raw_ill:
        raw_ill = raw_ill.split(",", 1)[1]
    if raw_ill:
        try:
            decoded_ill = base64.b64decode(raw_ill)
            if req.is_raw_photo:
                ill_bytes = _stylize_photo_revival_local(
                    decoded_ill,
                    focus={"focus_x": req.photo_focus_x, "focus_y": req.photo_focus_y},
                )
            else:
                ill_bytes = decoded_ill
        except Exception:
            ill_bytes = None

    if not ill_bytes:
        default_ill_path = os.path.abspath(
            os.path.join(os.path.dirname(__file__), "..", "static", "poster-assets", "revival-runner.jpg")
        )
        if os.path.exists(default_ill_path):
            with open(default_ill_path, "rb") as f:
                ill_bytes = f.read()

    if ill_bytes:
        try:
            with Image.open(io.BytesIO(ill_bytes)) as ill_raw:
                ill = ImageOps.exif_transpose(ill_raw).convert("RGB")
                ill = _trim_excess_paper_margin(ill, pad_ratio=0.14)
                box_x, box_y, box_w, box_h = S(66), S(488), S(618), S(546)
                ill = ImageOps.contain(ill, (box_w, box_h), Image.Resampling.LANCZOS)
                iw, ih = ill.size
                yy, xx = np.mgrid[0:ih, 0:iw].astype(np.float32)
                dx = np.minimum(xx, (iw - 1) - xx) / max(1.0, min(iw, ih) * 0.12)
                dy = np.minimum(yy, (ih - 1) - yy) / max(1.0, min(iw, ih) * 0.12)
                edge_a = np.clip(np.minimum(dx, dy), 0.0, 1.0)
                mask = Image.fromarray((edge_a * 255.0).astype(np.uint8), mode="L").filter(
                    ImageFilter.GaussianBlur(radius=4)
                )
                paper.paste(ill, (box_x + (box_w - iw) // 2, box_y + (box_h - ih) // 2), mask)
        except Exception as e:
            logger.warning(f"[miniapp] Poster Zone 3 illustration error: {e}")

    # Centered micro archive caption directly beneath the lower illustration
    field_caption = f"FIELD NOTE  /  {date_dot}  ·  {dist_str} KM"
    _draw_mixed_text(draw, field_caption, W / 2.0, S(1046), ink_subtle, S(16), S(16), align="center")

    # ── Zone 4 (logical y = 1094 .. 1218): Bottom 万跑团 Archive Footer & Minimal QR ──
    draw.line((padX, S(1094), padX + contentW, S(1094)), fill=rule_line, width=1)
    qr_sz = S(82)
    qr_x = W - padX - qr_sz
    qr_y = S(1114)
    left_max = qr_x - padX - S(18)

    journal_tag = f"RUNNING JOURNAL · {'RACE ARCHIVE' if req.is_race else 'DAILY LOG'}"
    _draw_fitted_mixed_text(draw, journal_tag, padX, S(1122), left_max, S(16), S(13), ink_subtle)
    _draw_fitted_mixed_text(draw, f"万跑团 · {runner_name} 的跑步手记", padX, S(1154), left_max, S(23), S(17), (68, 64, 60))

    draw.rounded_rectangle((qr_x, qr_y, qr_x + qr_sz, qr_y + qr_sz), radius=S(10), fill=(255, 255, 255), outline=(222, 217, 206), width=2)
    raw_qr = (req.qrcode_base64 or "").strip()
    if "," in raw_qr:
        raw_qr = raw_qr.split(",", 1)[1]
    if raw_qr:
        try:
            with Image.open(io.BytesIO(base64.b64decode(raw_qr))) as qr_raw:
                qr_im = qr_raw.convert("RGB").resize((qr_sz - S(8), qr_sz - S(8)), Image.Resampling.LANCZOS)
                paper.paste(qr_im, (qr_x + S(4), qr_y + S(4)))
        except Exception:
            pass

    out = io.BytesIO()
    paper.save(out, format="JPEG", quality=92, optimize=True)
    return {
        "success": True,
        "width": W,
        "height": H,
        "image_base64": base64.b64encode(out.getvalue()).decode("ascii"),
    }


@router.get("/personal-share-card/{uid}")
def get_personal_share_card_data(
    uid: str,
    request: Request = None,
    activity_id: Optional[str] = Query(None, description="Optional specific activity ID"),
    race_id: Optional[str] = Query(None, description="Optional completed race ID or name"),
    target_date: Optional[str] = Query(None, description="Optional YYYY-MM-DD date"),
    club_id: Optional[str] = Query(None, description="Optional preferred club ID for invite QR"),
    viewer_uid: Optional[str] = Query(None, description="Optional viewer user ID"),
    env_version: Optional[str] = Query("release", description="WeChat QR code env_version"),
) -> Dict[str, Any]:
    """
    Bundles all data needed for the Personal Moments Share Card (个人分享朋友圈卡片)
    for BOTH Daily Workouts (日常训练打卡) and Completed Races (已完赛赛事纪念战报):
    1. Today's Plan OR Race Target (当天计划 / 赛事目标)
    2. Actual Completed Running / Race Data (实际完成的数据)
    3. Canova Coach's Commentary (Canova 教练的点评 - multiple tactical perspectives)
    4. GPS Route Polyline & Elevation Profile for Photo Overlay (地图轨迹与海拔剖面叠加数据)
    5. Official WeChat Invitation QR Code Base64 (邀请二维码) + Auto Face Focus for saved race photos
    """
    import os
    import base64
    import hashlib
    import math
    import requests as ext_req
    from utils.wechat import wechat_client

    eff_uid = LocalStore.resolve_user_id(uid)
    auth_uid = getattr(getattr(request, "state", None), "user_id", None) if request else None
    if auth_uid:
        caller_uid = LocalStore.resolve_user_id(str(auth_uid).strip())
    else:
        raw_fallback = (
            (request.headers.get("x-user-id") if request else None)
            or (viewer_uid if isinstance(viewer_uid, str) and viewer_uid.strip() else None)
        )
        caller_uid = LocalStore.resolve_user_id(str(raw_fallback).strip()) if raw_fallback else None
    if not caller_uid:
        raise HTTPException(status_code=401, detail="请先登录后再分享自己的打卡记录")
    if caller_uid != eff_uid:
        raise HTTPException(status_code=403, detail="仅本人可分享自己的打卡记录，任何人（含管理员/团长/教练）不可分享他人打卡")

    profile = LocalStore.get_profile(eff_uid) or {}
    today_iso = LocalStore.get_beijing_today().isoformat()
    avatar_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "data", "avatars")
    race_photos_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "data", "race_photos")
    os.makedirs(avatar_dir, exist_ok=True)

    def _resolve_img_bytes(img_url: Optional[str]) -> bytes:
        if not img_url:
            return b""
        u = img_url.strip()
        if "/api/avatars/" in u:
            fname = os.path.basename(u.split("?")[0])
            local_p = os.path.join(avatar_dir, fname)
            if os.path.exists(local_p) and os.path.getsize(local_p) > 200:
                with open(local_p, "rb") as f:
                    return f.read()
        if "/api/race-photos/" in u:
            fname = os.path.basename(u.split("?")[0])
            local_rp = os.path.join(race_photos_dir, fname)
            if os.path.exists(local_rp) and os.path.getsize(local_rp) > 200:
                with open(local_rp, "rb") as f:
                    return f.read()
        if u.startswith("http") and is_safe_external_url(u):
            cache_name = f"poster_cache_{hashlib.md5(u.encode('utf-8')).hexdigest()[:16]}.jpg"
            cache_p = os.path.join(avatar_dir, cache_name)
            if not os.path.exists(cache_p) or os.path.getsize(cache_p) < 200:
                img_data = safe_fetch_external_bytes(u, timeout=5.0)
                if img_data and len(img_data) > 200:
                    try:
                        with open(cache_p, "wb") as f:
                            f.write(img_data)
                    except Exception:
                        pass
            if os.path.exists(cache_p) and os.path.getsize(cache_p) > 200:
                with open(cache_p, "rb") as f:
                    return f.read()
        return b""

    def _resolve_img_b64(img_url: Optional[str]) -> str:
        raw = _resolve_img_bytes(img_url)
        return base64.b64encode(raw).decode("ascii") if raw else ""

    # 1. Fetch recent running activities & completed races
    all_recent = LocalStore.get_recent_activities(eff_uid, limit=50)
    run_acts = [a for a in all_recent if LocalStore.is_running_activity(a.get("sport_type"))]
    if not run_acts and all_recent:
        run_acts = all_recent[:10]

    all_races = LocalStore.get_race_plans(eff_uid) or []
    completed_races_list = [
        r for r in all_races if r.get("is_completed") or r.get("status") == "completed" or bool(r.get("finish_time"))
    ]

    selected_race: Optional[Dict[str, Any]] = None
    if race_id:
        for r in all_races:
            if str(r.get("id")) == str(race_id) or str(r.get("name")) == str(race_id):
                selected_race = r
                break

    card_mode = "race" if selected_race else "workout"

    selected_act: Optional[Dict[str, Any]] = None
    if selected_race:
        r_date = str(selected_race.get("race_date") or "")[:10]
        r_info = selected_race.get("race_info") or {}
        r_type_str = str(selected_race.get("race_type") or "")
        if r_info.get("race_distance_km"):
            expected_km = float(r_info["race_distance_km"])
        elif "全马" in r_type_str or "Full" in r_type_str:
            expected_km = 42.195
        elif "半马" in r_type_str or "Half" in r_type_str:
            expected_km = 21.0975
        elif "10" in r_type_str:
            expected_km = 10.0
        elif "5" in r_type_str:
            expected_km = 5.0
        else:
            expected_km = 21.0

        matched = LocalStore.find_matched_activity_for_race(
            eff_uid, r_date, min_distance_km=max(3.0, expected_km * 0.5)
        )
        if not matched and r_date:
            matched = LocalStore.find_matched_activity_for_race(eff_uid, r_date, min_distance_km=1.0)
        if matched and matched.get("id"):
            with sqlite3.connect(DB_PATH) as conn:
                conn.row_factory = sqlite3.Row
                c = conn.cursor()
                c.execute("SELECT * FROM activities WHERE id = ?", (matched["id"],))
                row = c.fetchone()
                if row:
                    selected_act = dict(row)
    else:
        if activity_id:
            for a in run_acts:
                if str(a.get("id")) == str(activity_id):
                    selected_act = a
                    break
            if not selected_act:
                with sqlite3.connect(DB_PATH) as conn:
                    conn.row_factory = sqlite3.Row
                    c = conn.cursor()
                    c.execute("SELECT * FROM activities WHERE id = ?", (activity_id,))
                    row = c.fetchone()
                    if row:
                        selected_act = dict(row)
                        act_owner_uid = selected_act.get("user_id")
                        if act_owner_uid:
                            resolved_owner = LocalStore.resolve_user_id(str(act_owner_uid))
                            if resolved_owner and resolved_owner != eff_uid:
                                raise HTTPException(
                                    status_code=403,
                                    detail="仅本人可分享自己的打卡记录，不能分享他人打卡",
                                )

        if not selected_act and target_date:
            for a in run_acts:
                if str(a.get("start_time") or "")[:10] == target_date[:10]:
                    selected_act = a
                    break

        if not selected_act and run_acts:
            for a in run_acts:
                if str(a.get("start_time") or "")[:10] == today_iso:
                    selected_act = a
                    break
            if not selected_act:
                selected_act = run_acts[0]

    eff_date = (
        str(selected_race.get("race_date") or "")[:10]
        if selected_race
        else (
            target_date[:10]
            if target_date
            else (str(selected_act.get("start_time") or "")[:10] if selected_act else today_iso)
        )
    )
    if not eff_date:
        eff_date = today_iso

    # 2. Resolve Day Plan OR Race Target
    goal = LocalStore.get_goal(eff_uid)
    weekly_target = float(goal.get("current_week_target") or goal.get("weekly_target") or 50.0)
    fallback_daily_km = round(max(5.0, min(16.0, weekly_target / 5.0)), 1)

    default_photo_b64 = ""
    default_photo_focus = {"face_detected": False, "focus_x": 0.5, "focus_y": 0.18, "width": 0, "height": 0}
    race_photos_list: List[str] = []

    if selected_race:
        r_info = selected_race.get("race_info") or {}
        r_type_str = str(selected_race.get("race_type") or "马拉松")
        if r_info.get("race_distance_km"):
            r_target_km = float(r_info["race_distance_km"])
        elif "全马" in r_type_str or "Full" in r_type_str:
            r_target_km = 42.2
        elif "半马" in r_type_str or "Half" in r_type_str:
            r_target_km = 21.1
        elif "10" in r_type_str:
            r_target_km = 10.0
        elif "5" in r_type_str:
            r_target_km = 5.0
        elif selected_act:
            r_target_km = round(float(selected_act.get("distance_meters") or 0) / 1000.0, 1) or 21.1
        else:
            r_target_km = 42.2

        pri_raw = str(selected_race.get("priority") or "1")
        pri_label = "A标核心赛" if pri_raw in ("1", "A") else ("B标以赛代练" if pri_raw in ("2", "B") else "C标拉练赛")
        target_t = selected_race.get("target_time") or "顺利完赛"
        finish_t = selected_race.get("finish_time") or (
            LocalStore.seconds_to_time_str(int(selected_act.get("moving_time_seconds") or 0)) if selected_act else "—"
        )
        perf_badge = selected_race.get("performance_badge") or "顺利完赛 🏅"
        diff_str = selected_race.get("diff_str") or ""

        day_plan = {
            "is_race": True,
            "card_header_label": "🏁 赛前目标",
            "badge_text": perf_badge,
            "has_scheduled_plan": True,
            "date": eff_date,
            "plan_title": selected_race.get("finish_notes") or f"{eff_date} · {selected_race.get('name')} 官方完赛纪念",
            "phase": pri_label,
            "week_title": f"比目标 {diff_str}" if diff_str else "",
            "workout_type": "race",
            "title": f"{selected_race.get('name')} ({r_type_str})",
            "distance_km": round(r_target_km, 1),
            "target_pace": f"目标 {target_t}",
            "target_hr_zone": f"完赛 {finish_t}",
            "description": selected_race.get("finish_notes") or "全力以赴，突破自我！",
            "coach_notes": "",
        }

        # Check saved race photos & run automatic face focus detection on primary race photo
        raw_photos = selected_race.get("photos") or []
        if isinstance(raw_photos, str):
            try:
                raw_photos = json.loads(raw_photos)
            except Exception:
                raw_photos = []
        if selected_race.get("photo_url") and selected_race["photo_url"] not in raw_photos:
            raw_photos = [selected_race["photo_url"]] + list(raw_photos)
        race_photos_list = [p for p in raw_photos if p]
        if race_photos_list:
            p_bytes = _resolve_img_bytes(race_photos_list[0])
            if p_bytes:
                default_photo_b64 = base64.b64encode(p_bytes).decode("ascii")
                default_photo_focus = _detect_photo_face_focus(p_bytes)
    else:
        active_plan = LocalStore.get_user_active_training_plan(eff_uid)
        matched_plan_day: Optional[Dict[str, Any]] = None
        plan_meta = {
            "plan_id": None,
            "plan_title": "Canova 科学耐力周期计划",
            "phase": "有氧基础构建期",
            "week_title": "",
        }
        if active_plan:
            plan_meta["plan_id"] = active_plan.get("id")
            plan_meta["plan_title"] = active_plan.get("title") or "Canova 科学耐力周期计划"
            sched = active_plan.get("schedule_data") or {}
            for w in (sched.get("weeks") or []):
                for d_idx, day in enumerate(w.get("days") or []):
                    if str(day.get("date") or "")[:10] == eff_date:
                        matched_plan_day = day
                        plan_meta["phase"] = w.get("phase") or "专项耐力周期"
                        plan_meta["week_title"] = w.get("week_title") or f"第{w.get('week_index', 1)}周"
                        break
                if matched_plan_day:
                    break

        if matched_plan_day:
            p_dist = float(matched_plan_day.get("distance_km") or 0.0)
            p_type = str(matched_plan_day.get("workout_type") or "easy_run")
            if p_dist <= 0 and selected_act:
                p_title = matched_plan_day.get("title") or "主动恢复与有氧慢跑"
                p_dist = round(float(selected_act.get("distance_meters") or 0) / 1000.0, 1) or fallback_daily_km
                p_pace = matched_plan_day.get("target_pace") or "轻松体感配速"
                p_hr = matched_plan_day.get("target_hr_zone") or "Zone 1-2 (恢复区)"
            else:
                p_title = matched_plan_day.get("title") or "有氧耐力训练"
                p_pace = matched_plan_day.get("target_pace") or "5:30-6:15 /km"
                p_hr = matched_plan_day.get("target_hr_zone") or "Zone 2 (有氧耐力区)"
            clean_hr = str(p_hr).replace("心率：", "").replace("心率:", "").replace("心率", "").strip()
            day_plan = {
                "is_race": False,
                "card_header_label": "📋 当天计划",
                "badge_text": "",
                "has_scheduled_plan": True,
                "date": eff_date,
                "plan_title": plan_meta["plan_title"],
                "phase": plan_meta["phase"],
                "week_title": plan_meta["week_title"],
                "workout_type": p_type,
                "title": p_title,
                "distance_km": round(p_dist, 1),
                "target_pace": p_pace,
                "target_hr_zone": clean_hr,
                "description": matched_plan_day.get("description") or "保持均匀呼吸与稳定步频，专注有氧底座积累。",
                "coach_notes": matched_plan_day.get("coach_notes") or "",
                "feeling_tag": matched_plan_day.get("feeling_tag") or "",
                "rpe": matched_plan_day.get("rpe"),
                "athlete_notes": matched_plan_day.get("athlete_notes") or "",
            }
            # Load runner's uploaded workout check-in photos as default share card photo if present
            raw_w_photos = matched_plan_day.get("workout_photos") or []
            if isinstance(raw_w_photos, str):
                try:
                    raw_w_photos = json.loads(raw_w_photos)
                except Exception:
                    raw_w_photos = []
            if matched_plan_day.get("photo_url") and matched_plan_day["photo_url"] not in raw_w_photos:
                raw_w_photos = [matched_plan_day["photo_url"]] + list(raw_w_photos)
            race_photos_list = [p for p in raw_w_photos if p]
            if race_photos_list:
                p_bytes = _resolve_img_bytes(race_photos_list[0])
                if p_bytes:
                    default_photo_b64 = base64.b64encode(p_bytes).decode("ascii")
                    default_photo_focus = _detect_photo_face_focus(p_bytes)
        else:
            day_plan = {
                "is_race": False,
                "card_header_label": "📋 当天计划",
                "badge_text": "",
                "has_scheduled_plan": False,
                "date": eff_date,
                "plan_title": f"周目标 {weekly_target:.0f}km · 科学耐力打卡",
                "phase": "日常有氧周期",
                "week_title": "",
                "workout_type": "easy_run",
                "title": "有氧耐力基础跑",
                "distance_km": fallback_daily_km,
                "target_pace": "稳态有氧配速",
                "target_hr_zone": "135-155 bpm",
                "description": "依据 Canova 有氧容量原则，以稳定心率完成日常耐力积累。",
                "coach_notes": "",
            }

    # 3. Format Actual Completed Activity / Race Data & GPS/Elevation Overlay
    actual_data: Dict[str, Any] = {
        "has_activity": False,
        "id": "",
        "name": selected_race.get("name") if selected_race else "今日训练待同步",
        "date": eff_date,
        "start_time": eff_date,
        "distance_km": 0.0,
        "moving_time_seconds": 0,
        "elapsed_time_seconds": 0,
        "rest_time_seconds": 0,
        "moving_time_str": "00:00",
        "elapsed_time_str": "00:00",
        "rest_time_str": "00:00",
        "has_rest_time": False,
        "duration_str": "00:00",
        "avg_pace_str": "—",
        "average_heartrate": None,
        "max_heartrate": None,
        "average_cadence": None,
        "elevation_gain_meters": 0.0,
        "trimp": 0.0,
        "calories": 0,
        "completion_pct": 0,
    }

    track_overlay: Dict[str, Any] = {
        "has_gps_track": False,
        "has_elevation_profile": False,
        "points": [],
        "elevation_profile": [],
        "min_elev": 0.0,
        "max_elev": 0.0,
        "elevation_gain_m": 0.0,
    }

    can_view_confidential = (
        LocalStore.can_view_confidential_runner_data(caller_uid, eff_uid)
        if caller_uid
        else False
    )
    is_bio_hidden = bool(profile.get("hide_biometrics")) and not can_view_confidential
    can_view_critique = (
        LocalStore.can_view_canova_critique(caller_uid, eff_uid, club_id=club_id)
        if caller_uid
        else False
    )
    is_critique_hidden = not can_view_critique

    track_seg_data: Optional[Dict[str, Any]] = None
    if selected_act:
        act_id = str(selected_act["id"])
        dist_m = float(selected_act.get("distance_meters") or 0.0)
        dist_km = round(dist_m / 1000.0, 2)
        dur_bd = LocalStore.compute_activity_duration_breakdown(selected_act)
        mov_s = int(dur_bd["moving_time_seconds"] or 0)
        dur_str = (
            selected_race.get("finish_time")
            if (selected_race and selected_race.get("finish_time"))
            else dur_bd["moving_time_str"]
        )
        elev_gain = round(float(selected_act.get("elevation_gain_meters") or selected_act.get("total_elevation_gain") or 0.0), 1)
        if selected_race and elev_gain <= 0:
            r_info_elev = (selected_race.get("race_info") or {}).get("elevation_gain_m")
            if r_info_elev:
                elev_gain = round(float(r_info_elev), 1)

        avg_hr = None if is_bio_hidden else selected_act.get("average_heartrate")
        max_hr = None if is_bio_hidden else selected_act.get("max_heartrate")
        trimp_val = round(float(selected_act.get("trimp") or 0.0), 1)
        plan_km = float(day_plan.get("distance_km") or 0.0)
        comp_pct = 100 if selected_race else (int(round((dist_km / plan_km) * 100)) if plan_km > 0 else (100 if dist_km > 0 else 0))

        actual_data = {
            "has_activity": True,
            "id": act_id,
            "name": selected_race.get("name") if selected_race else (selected_act.get("name") or "户外跑步"),
            "date": str(selected_act.get("start_time") or eff_date)[:10],
            "start_time": str(selected_act.get("start_time") or "")[:16].replace("T", " "),
            "distance_km": dist_km,
            **dur_bd,
            "duration_str": dur_str,
            "avg_pace_str": (selected_act.get("avg_pace_str") or "—").replace(" /km", "").replace("/km", "").strip(),
            "average_heartrate": int(avg_hr) if avg_hr else None,
            "max_heartrate": int(max_hr) if max_hr else None,
            "average_cadence": selected_act.get("average_cadence"),
            "elevation_gain_meters": elev_gain,
            "trimp": trimp_val,
            "calories": int(selected_act.get("calories") or 0),
            "completion_pct": comp_pct,
        }

        try:
            track_viewer = caller_uid if caller_uid else (None if is_strict_auth_mode() else eff_uid)
            track_resp = get_activity_track(act_id, request=None, uid=eff_uid, viewer_uid=track_viewer)
            tr_obj = track_resp.get("track") if isinstance(track_resp, dict) else None
            if isinstance(track_resp, dict) and isinstance(track_resp.get("segment_analysis"), dict):
                track_seg_data = track_resp.get("segment_analysis")
            if isinstance(tr_obj, dict):
                raw_pts = tr_obj.get("points") or []
                if raw_pts and len(raw_pts) >= 2:
                    step = max(1, len(raw_pts) // 150)
                    sampled_pts = raw_pts[::step]
                    if sampled_pts[-1] != raw_pts[-1]:
                        sampled_pts.append(raw_pts[-1])
                    track_overlay["points"] = [
                        {
                            "lat": float(p.get("latitude") or p.get("lat")),
                            "lng": float(p.get("longitude") or p.get("lng") or p.get("lon")),
                        }
                        for p in sampled_pts
                        if (p.get("latitude") or p.get("lat")) is not None
                    ]
                    track_overlay["has_gps_track"] = len(track_overlay["points"]) >= 2

                raw_elev = tr_obj.get("elevation_profile") or []
                if raw_elev and len(raw_elev) >= 2:
                    e_step = max(1, len(raw_elev) // 80)
                    sampled_elev = raw_elev[::e_step]
                    if sampled_elev[-1] != raw_elev[-1]:
                        sampled_elev.append(raw_elev[-1])
                    elev_list = [
                        {
                            "dist_km": round(float(e.get("dist_km") or 0.0), 2),
                            "elevation_m": round(float(e.get("elevation_m") or 0.0), 1),
                        }
                        for e in sampled_elev
                    ]
                    e_vals = [x["elevation_m"] for x in elev_list]
                    track_overlay["elevation_profile"] = elev_list
                    track_overlay["has_elevation_profile"] = True
                    track_overlay["min_elev"] = round(min(e_vals), 1)
                    track_overlay["max_elev"] = round(max(e_vals), 1)
                    track_overlay["elevation_gain_m"] = elev_gain
        except Exception as te:
            logger.warning(f"[miniapp] Share card track load warning for {act_id}: {te}")

    elif selected_race:
        # Completed race without a matched watch activity (manual race entry)
        r_dist_km = float(day_plan.get("distance_km") or 42.2)
        f_time_str = str(selected_race.get("finish_time") or selected_race.get("target_time") or "3:30:00")
        f_secs = LocalStore.time_str_to_seconds(f_time_str) or 12600
        pace_s = int(round(f_secs / max(1.0, r_dist_km)))
        calc_pace = f"{pace_s // 60}:{pace_s % 60:02d}"
        r_info_obj = selected_race.get("race_info") or {}
        r_elev = round(float(r_info_obj.get("elevation_gain_m") or (180.0 if r_dist_km >= 20 else 65.0)), 1)

        actual_data = {
            "has_activity": True,
            "id": str(selected_race.get("id") or "race"),
            "name": selected_race.get("name") or "完赛纪念",
            "date": eff_date,
            "start_time": eff_date,
            "distance_km": r_dist_km,
            "moving_time_seconds": f_secs,
            "elapsed_time_seconds": f_secs,
            "rest_time_seconds": 0,
            "moving_time_str": f_time_str,
            "elapsed_time_str": f_time_str,
            "rest_time_str": "00:00",
            "has_rest_time": False,
            "duration_str": f_time_str,
            "avg_pace_str": calc_pace,
            "average_heartrate": None if is_bio_hidden else 162,
            "max_heartrate": None if is_bio_hidden else 182,
            "average_cadence": 180,
            "elevation_gain_meters": r_elev,
            "trimp": round(r_dist_km * 4.8, 1),
            "calories": int(r_dist_km * 62),
            "completion_pct": 100,
        }

    # 4. Build Canova Coach Commentary (Punchy highlight-first quote + 3 detailed options)
    def _clean_ai_terms(txt: str) -> str:
        if not txt:
            return ""
        return (
            txt.replace("AI教练", "Canova 教练")
            .replace("AI 教练", "Canova 教练")
            .replace("人工智能", "科学耐力")
            .replace("AI", "Canova")
            .strip()
        )

    def _build_punchy_coach_commentary(
        *,
        is_race_mode: bool,
        race_name_val: str = "",
        finish_time_val: str = "",
        diff_s_val: Optional[int] = None,
        act_km_val: float = 0.0,
        act_pace_val: str = "—",
        act_pace_sec_val: Optional[int] = None,
        act_hr_val: Optional[int] = None,
        act_elev_val: float = 0.0,
        start_time_val: str = "",
        is_trail_val: bool = False,
        days_to_race_val: Optional[int] = None,
        race_short_val: str = "",
        week_km_val: float = 0.0,
        bio_visible_val: bool = True,
        seed_val: str = "",
    ) -> Tuple[str, str]:
        seed_idx = int(hashlib.md5((seed_val or "rgm").encode("utf-8")).hexdigest()[:8], 16)
        km_s = f"{act_km_val:g}km" if abs(act_km_val - round(act_km_val)) < 0.01 else f"{act_km_val:.2f}km"

        if is_race_mode:
            if diff_s_val is not None and diff_s_val <= 0:
                variants = [
                    f"{race_name_val} {finish_time_val} 稳稳兑现！赛前流的汗全算利息，今晚碳水自由！",
                    f"{race_name_val} {finish_time_val} 成功达标！脚感丝滑到飞起，领奖台气质拉满！",
                ]
                return variants[seed_idx % len(variants)], "⚡ 兑现目标"
            variants = [
                f"{race_name_val} {finish_time_val} 硬核冲线！{km_s} 步步算数，今夜你就是朋友圈MVP！",
                f"稳稳拿下 {race_name_val}（{finish_time_val}）！终点线从不缺席，明天睡到自然醒！",
            ]
            return variants[seed_idx % len(variants)], "🔥 热血完赛"

        hm_part = start_time_val[11:16] if len(start_time_val) >= 16 else ""
        is_early = ("04:30" <= hm_part <= "06:45") if hm_part else False
        is_night = ("20:30" <= hm_part <= "23:59") if hm_part else False

        if act_pace_sec_val and act_pace_sec_val < 240 and act_km_val >= 3.0:
            variants = [
                f"均速 {act_pace_val}/km 跑完 {km_s}，风都追不上你，碳板推进器直接开满档！",
                f"{km_s} 飙出 {act_pace_val}/km，这是把配速表当发射台？腿脚稳得吓人！",
            ]
            tag = "🚀 配速炸裂"
        elif act_pace_sec_val and act_pace_sec_val <= 285 and act_km_val >= 14.0:
            variants = [
                f"{km_s} 全程 {act_pace_val}/km 贴地巡航，有氧发动机满油在线，大赛气质稳了！",
                f"别人长距离靠硬扛，你拿 {act_pace_val} 巡航 {km_s}，高阶跑者的松弛狠活！",
            ]
            tag = "⚡ 巡航导弹"
        elif is_trail_val or act_elev_val >= 220:
            elev_i = int(round(act_elev_val))
            variants = [
                f"{km_s} 狂撸 +{elev_i}m 爬升，把山路当楼梯走，下回大坡见了你都得绕道！",
                f"进山解锁 {km_s}（+{elev_i}m 爬升），腿力抗造指数拉满，下坡别忘护好膝盖！",
            ]
            tag = "⛰️ 爬坡狠人"
        elif act_km_val >= 28.0:
            variants = [
                f"单次干翻 {km_s} 长距离！地图被跑成史诗涂鸦，今天碳水必须双倍安排！",
                f"{km_s}（{act_pace_val}/km）硬核入账，有氧底座直接焊死，跑道扛把子认证！",
            ]
            tag = "💪 耐力铁人"
        elif act_km_val >= 18.0:
            variants = [
                f"轻描淡写跑完 {km_s}（{act_pace_val}/km），把半马当早点吃，稳得离谱！",
                f"{km_s} 稳健收工！全团有氧卷王席位已锁定，跑后记得及时拉伸补水！",
            ]
            tag = "🔥 半马早餐"
        elif is_early:
            variants = [
                f"清晨别人还在按闹钟，你已收割 {km_s}（{act_pace_val}/km），自律到离谱！",
                f"破晓抢跑 {km_s}！城市刚醒你已充完多巴胺，今日状态直接领先半个身位！",
            ]
            tag = "🌅 破晓卷王"
        elif is_night:
            variants = [
                f"夜晚果断推掉宵夜局，用 {km_s}（{act_pace_val}/km）换一身透汗，这波血赚！",
                f"晚风配夜跑最解压！打卡 {km_s} 收工，今晚深度好眠直接安排上！",
            ]
            tag = "🌙 夜跑吸氧"
        elif days_to_race_val and 1 <= days_to_race_val <= 14:
            r_lbl = race_short_val or "目标赛"
            variants = [
                f"距 {r_lbl} 仅剩 {days_to_race_val} 天！今天 {km_s} 收放自如，好钢留给发令枪！",
                f"赛前 D-{days_to_race_val} 打卡 {km_s}（{act_pace_val}/km），油箱蓄满只待鸣枪出鞘！",
            ]
            tag = "🎯 赛前蓄力"
        elif act_km_val < 8.0 or (act_pace_sec_val and act_pace_sec_val >= 360) or (bio_visible_val and act_hr_val and act_hr_val <= 142):
            variants = [
                f"配速 {act_pace_val} 轻松拿捏 {km_s}，懂放慢才会变快，这松弛感很 Canova！",
                f"{km_s} 快乐排酸局，不飙速不内耗，细水长流才跑得又快又久！",
            ]
            tag = "✨ 松弛有氧"
        else:
            wk_tail = f"本周攒下 {week_km_val:g}km，" if week_km_val >= 20 else ""
            variants = [
                f"{km_s} 均速 {act_pace_val}/km 丝滑落袋，有氧银行又存进一笔高息 PB 本金！",
                f"这趟 {km_s}（{act_pace_val}/km）稳如节拍器，跑完神清气爽，今日好评！",
                f"{km_s} 准时交卷！{wk_tail}稳定输出才是真·大招！",
            ]
            tag = "🎯 稳如节拍器"

        return variants[seed_idx % len(variants)], tag

    plan_title_short = day_plan["title"]
    plan_km = day_plan["distance_km"]
    act_km = actual_data["distance_km"]
    act_pace = actual_data["avg_pace_str"]
    act_hr = actual_data["average_heartrate"]
    act_elev = actual_data["elevation_gain_meters"]
    comp_pct = actual_data["completion_pct"]
    commentary_punchy = ""
    highlight_tag = ""

    if selected_race:
        r_name = selected_race.get("name") or "本次赛事"
        t_time = selected_race.get("target_time") or "赛前目标"
        f_time = actual_data["duration_str"]
        diff_s = selected_race.get("diff_seconds")
        diff_label = selected_race.get("diff_str") or ""
        if diff_s is not None and diff_s <= 0:
            race_verdict = f"祝贺在【{r_name}】以 {f_time} 强势完赛，成功达成赛前目标（{t_time}，{diff_label or '精准兑现'}）！"
        else:
            race_verdict = f"祝贺在【{r_name}】以 {f_time} 坚韧冲线（赛前目标 {t_time}），用脚步兑现了整个备赛周期的汗水！"

        commentary_exec = (
            f"{race_verdict}全程 {act_km}km 平均配速 {act_pace}/km"
            f"{f'，平均心率 {act_hr} bpm' if act_hr else ''}"
            f"{f'，克服累计爬升 +{act_elev:.0f}m' if act_elev >= 15 else ''}。"
            f"从 Canova 专项周期视角看，前半程克制稳健、后半程抗衰减能力出色，是一场教科书级的科学实战！"
        )
        commentary_phys = (
            f"【{r_name}】赛后生理与恢复处方：全程 {act_km}km 高强度输出消耗了大量肌糖原并伴随肌纤维微损伤。"
            f"未来 72 小时请执行再生恢复协议（充足睡眠、优质蛋白碳水补充与轻柔泡沫轴放松），建议休整 5~7 天后再开启下一周期有氧慢跑。"
        )
        notes_clean = _clean_ai_terms(str(selected_race.get("finish_notes") or ""))
        commentary_journal = (
            f"跑者完赛感言：“{notes_clean}” —— Canova 教练寄语：每一场完赛都是有氧底座与意志力的勋章，享受属于你的荣耀时刻！"
            if notes_clean
            else commentary_exec
        )
        commentary_punchy, highlight_tag = _build_punchy_coach_commentary(
            is_race_mode=True,
            race_name_val=r_name,
            finish_time_val=f_time,
            diff_s_val=diff_s,
            act_km_val=act_km,
            act_pace_val=act_pace,
            act_elev_val=act_elev,
            seed_val=f"{eff_uid}:{r_name}:{f_time}",
        )
        commentary_options = [
            {"key": "punchy", "label": "🔥 有梗金句", "text": commentary_punchy},
            {"key": "exec", "label": "🏆 完赛目标复盘", "text": commentary_exec},
            {"key": "phys", "label": "❤️ 赛后恢复处方", "text": commentary_phys},
            {"key": "journal", "label": "🏅 完赛感言与致敬", "text": commentary_journal},
        ]
    else:
        exec_label = "📊 计划执行复盘"
        if actual_data["has_activity"]:
            from utils.workout_segmentation import has_large_plan_discrepancy, parse_pace_str_to_sec

            def _extract_journal_text(raw_val: Any) -> str:
                if not raw_val:
                    return ""
                obj = raw_val
                if isinstance(obj, str):
                    s = obj.strip()
                    if s.startswith("{") and s.endswith("}"):
                        try:
                            parsed = json.loads(s)
                            if isinstance(parsed, dict):
                                obj = parsed
                        except Exception:
                            pass
                if isinstance(obj, dict):
                    for k in ("summary", "critique", "coach_comment", "commentary", "content", "text", "verdict"):
                        v = obj.get(k)
                        if isinstance(v, str) and v.strip():
                            return v.strip()
                    return ""
                return str(obj).strip()

            hr_clause = f"，平均心率 {act_hr} bpm" if act_hr else ""
            elev_clause = f"，克服累计爬升 +{act_elev:.0f}m" if act_elev >= 15 else ""
            if act_hr and act_hr <= 148:
                phys_verdict = "心率稳居有氧燃脂与毛细血管扩张甜区，线粒体有氧底座扎实推进。"
            elif act_hr and act_hr <= 165:
                phys_verdict = "心率处于稳态有氧至乳酸阈值过渡区间，专项抗疲劳耐力得到有效刺激。"
            elif act_hr:
                phys_verdict = "高心率输出充分调动了最大摄氧量与神经肌肉募集，跑后需重点做好糖原补充与睡眠恢复。"
            else:
                phys_verdict = "配速输出平稳，步频节奏连贯，很好地贯彻了周期化耐力积累原则。"

            act_pace_sec = parse_pace_str_to_sec(act_pace)
            if act_pace_sec is None and act_km > 0.1 and actual_data.get("moving_time_seconds"):
                p_cand = int(round(float(actual_data["moving_time_seconds"]) / act_km))
                if 90 <= p_cand <= 1200:
                    act_pace_sec = p_cand

            large_discrepancy = True
            if day_plan.get("has_scheduled_plan") and matched_plan_day:
                try:
                    planned_km_val = float(matched_plan_day.get("distance_km") or day_plan.get("distance_km") or 0.0)
                    large_discrepancy = has_large_plan_discrepancy(
                        planned_day=matched_plan_day,
                        activity=selected_act or actual_data,
                        eval_total_km=float(act_km or 0.0),
                        eval_main_km=float(act_km or 0.0),
                        planned_main_km=planned_km_val,
                        eval_pace_sec=act_pace_sec,
                    )
                except Exception as disc_err:
                    logger.warning(f"[miniapp] Plan discrepancy eval fallback for {eff_uid}: {disc_err}")
                    large_discrepancy = False
            if large_discrepancy:
                exec_label = "📊 训练效果复盘"
                if act_km >= 20:
                    effect_intro = f"今日高质量完成 {act_km}km 长距离耐力拉练（平均配速 {act_pace}/km{hr_clause}{elev_clause}）。"
                elif act_km >= 10:
                    effect_intro = f"今日扎实完成 {act_km}km 专项有氧训练（平均配速 {act_pace}/km{hr_clause}{elev_clause}）。"
                else:
                    effect_intro = f"今日完成 {act_km}km 跑步训练（平均配速 {act_pace}/km{hr_clause}{elev_clause}）。"
                commentary_exec = f"{effect_intro}{phys_verdict}"
            else:
                if comp_pct >= 95:
                    exec_verdict = f"今日课目【{plan_title_short}】高质量达成（完成率 {comp_pct}%）！"
                elif comp_pct >= 75:
                    exec_verdict = f"今日课目【{plan_title_short}】稳健完成 {comp_pct}%，训练节奏控制得当。"
                else:
                    exec_verdict = f"今日完成跑量 {act_km}km，根据身体体感灵活调整负荷非常明智。"

                commentary_exec = (
                    f"{exec_verdict}计划 {plan_km}km（{day_plan['target_pace']}），实际完成 {act_km}km"
                    f"（配速 {act_pace}{hr_clause}{elev_clause}）。{phys_verdict}"
                )

            try:
                holistic_ctx = LocalStore.build_canova_holistic_context(
                    eff_uid,
                    selected_act or actual_data,
                    profile=profile,
                )
            except Exception as h_err:
                logger.warning(f"[miniapp] Holistic context eval fallback for {eff_uid}: {h_err}")
                holistic_ctx = {}

            bio_visible = not is_bio_hidden

            phys_extras: List[str] = []
            h_load = (holistic_ctx or {}).get("load") or {}
            h_rec = (holistic_ctx or {}).get("recovery") or {}
            h_plan = (holistic_ctx or {}).get("plan") or {}
            h_race = (holistic_ctx or {}).get("race")

            wk_runs = int((holistic_ctx or {}).get("week_runs_count") or 0)
            wk_km = float((holistic_ctx or {}).get("week_km") or 0.0)
            wk_tgt = (holistic_ctx or {}).get("weekly_target_km")
            if wk_runs >= 1:
                if wk_tgt and wk_tgt > 0:
                    phys_extras.append(f"本周{wk_runs}练累计{wk_km:g}/{int(round(float(wk_tgt)))}km")
                else:
                    phys_extras.append(f"本周{wk_runs}练累计{wk_km:g}km")
            if h_load.get("has_load_history"):
                tsb_i = int(round(float(h_load.get("tsb_post") or 0.0)))
                ctl_i = int(round(float(h_load.get("ctl") or 0.0)))
                phys_extras.append(f"CTL {ctl_i} / TSB {tsb_i:+d}")
            if bio_visible and h_rec.get("overnight_available"):
                r_bits: List[str] = []
                if h_rec.get("sleep_hours") is not None:
                    r_bits.append(f"睡眠{h_rec['sleep_hours']}h")
                if h_rec.get("hrv_ms") is not None:
                    r_bits.append(f"HRV {h_rec['hrv_ms']}ms")
                elif h_rec.get("rhr_bpm") is not None:
                    r_bits.append(f"静息{h_rec['rhr_bpm']}bpm")
                if r_bits:
                    phys_extras.append("·".join(r_bits))
            tmr_w = h_plan.get("tomorrow_workout")
            nxt_k = h_plan.get("next_key_workout")
            if tmr_w and not tmr_w.get("is_rest"):
                phys_extras.append(tmr_w["phrase"])
            elif nxt_k:
                phys_extras.append(nxt_k["phrase"])
            elif h_race and h_race.get("days_left"):
                r_label = h_race.get("short_name") or h_race.get("name") or "目标赛"
                phys_extras.append(f"距{r_label} D-{h_race['days_left']}")
            extra_phys_sentence = f"（{'；'.join(phys_extras)}）。" if phys_extras else ""

            commentary_phys = (
                f"从 Canova 专项耐力视角审视：本次 {act_km}km 训练（配速 {act_pace}{hr_clause}）"
                f"{'结合 +' + str(int(act_elev)) + 'm 地形起伏，显著强化了臀腿离心力量与抗衰减能力。' if act_elev >= 20 else '节奏控制克制精准，在极低机械压力下完成了高质量有氧刺激。'}"
                f"{extra_phys_sentence}建议跑后 30 分钟内补充碳水与电解质，保障超量恢复。"
            ).replace("休整日", "跑休")

            act_journal_txt = _extract_journal_text((selected_act or {}).get("ai_journal"))
            if (
                selected_act
                and bio_visible
                and LocalStore._needs_canova_critique_refresh(
                    selected_act.get("ai_journal"),
                    selected_act,
                    strict_format_upgrade=False,
                )
            ):
                try:
                    fresh_txt = LocalStore.generate_canova_critique(selected_act, profile)
                    if fresh_txt:
                        act_journal_txt = fresh_txt
                except Exception:
                    pass
            plan_notes_txt = "" if large_discrepancy else _extract_journal_text(day_plan.get("coach_notes"))
            raw_journal = _clean_ai_terms(act_journal_txt or plan_notes_txt)
            if not bio_visible:
                if raw_journal:
                    raw_journal = LocalStore.sanitize_canova_critique_biometrics(raw_journal)
                commentary_exec = LocalStore.sanitize_canova_critique_biometrics(commentary_exec)
                commentary_phys = LocalStore.sanitize_canova_critique_biometrics(commentary_phys)
            commentary_journal = raw_journal.replace("休整日", "跑休") if len(raw_journal) >= 15 else commentary_exec

            act_name_low = str((selected_act or {}).get("name") or actual_data.get("name") or "").lower()
            act_sport_low = str((selected_act or {}).get("sport_type") or "").lower()
            is_trail_act = any(k in act_name_low or k in act_sport_low for k in ("trail", "越野", "hike", "山"))
            days_to_r = h_race.get("days_left") if isinstance(h_race, dict) else None
            race_short_s = (h_race.get("short_name") or h_race.get("name") or "") if isinstance(h_race, dict) else ""
            commentary_punchy, highlight_tag = _build_punchy_coach_commentary(
                is_race_mode=False,
                act_km_val=act_km,
                act_pace_val=act_pace,
                act_pace_sec_val=act_pace_sec,
                act_hr_val=act_hr,
                act_elev_val=act_elev,
                start_time_val=str((selected_act or {}).get("start_time") or actual_data.get("start_time") or ""),
                is_trail_val=is_trail_act,
                days_to_race_val=days_to_r,
                race_short_val=race_short_s,
                week_km_val=wk_km,
                bio_visible_val=bio_visible,
                seed_val=f"{eff_uid}:{actual_data.get('id') or eff_date}:{act_km}",
            )
            commentary_punchy = _clean_ai_terms(commentary_punchy)
            if not bio_visible:
                commentary_punchy = LocalStore.sanitize_canova_critique_biometrics(commentary_punchy)
        else:
            commentary_exec = (
                f"今日计划课目为【{plan_title_short} · {plan_km}km】，目标配速 {day_plan['target_pace']}，"
                f"目标心率 {day_plan['target_hr_zone']}。专注呼吸与步频节奏，跑出属于你的科学耐力节奏！"
            )
            if is_bio_hidden:
                commentary_exec = LocalStore.sanitize_canova_critique_biometrics(commentary_exec)
            commentary_phys = commentary_exec
            commentary_journal = commentary_exec
            commentary_punchy = "今日课表待解锁，系紧鞋带出门跑出第一公里就有话聊！"
            highlight_tag = "👟 待命出发"

        commentary_options = [
            {"key": "punchy", "label": "🔥 有梗金句", "text": commentary_punchy},
            {"key": "exec", "label": exec_label, "text": commentary_exec},
        ]

    if is_critique_hidden:
        commentary_exec = ""
        commentary_punchy = ""
        highlight_tag = ""
        commentary_options = []

    # Club captain auto-commentary disabled
    captain_cheer = None
    captain_cheer_meta = None

    # 5. Generate Official WeChat Mini Program Home QR Code (wxacode -> pages/index/index, no club info)
    eff_env = env_version if env_version in ("release", "trial", "develop") else "release"
    qr_info = LocalStore.get_pure_miniapp_qrcode(eff_env)
    qrcode_b64 = qr_info.get("qrcode_base64", "")
    qrcode_url = qr_info.get("qrcode_url", "")
    qr_path = qr_info.get("qr_path", "pages/index/index")

    avatar_b64 = _resolve_img_b64(profile.get("avatar_url"))

    # Recent runs selector list (up to 8 runs)
    recent_selector = []
    for a in run_acts[:8]:
        d_m = float(a.get("distance_meters") or 0.0)
        d_km = round(d_m / 1000.0, 2)
        st_date = str(a.get("start_time") or "")[:10]
        recent_selector.append({
            "id": a["id"],
            "name": a.get("name") or "跑步",
            "date": st_date,
            "distance_km": d_km,
            "avg_pace_str": (a.get("avg_pace_str") or "—").replace(" /km", ""),
            "elevation_gain_meters": round(float(a.get("elevation_gain_meters") or 0.0), 1),
            "label": f"{st_date[5:]} · {d_km}km ({(a.get('avg_pace_str') or '—').replace(' /km', '')})",
        })

    # Completed races selector list
    races_selector = []
    for r in completed_races_list:
        r_id = r.get("id") or r.get("name")
        r_date = str(r.get("race_date") or "")[:10]
        r_ft = r.get("finish_time") or "已完赛"
        races_selector.append({
            "id": r_id,
            "name": r.get("name") or "赛事",
            "race_type": r.get("race_type") or "马拉松",
            "date": r_date,
            "finish_time": r_ft,
            "target_time": r.get("target_time") or "",
            "performance_badge": r.get("performance_badge") or "顺利完赛",
            "label": f"🏅 {r.get('name')} ({r_ft})",
        })

    # 6. Build Athlete Summary (PBs, Monthly Mileage, Upcoming Race) & Workout Telemetry (for Data Poster styles)
    from datetime import date as _dt_date

    def _format_pb_val(raw_val: Any) -> str:
        if raw_val is None or raw_val == "":
            return ""
        s_raw = str(raw_val).strip().replace("：", ":")
        if s_raw.isdigit() or (isinstance(raw_val, (int, float)) and not isinstance(raw_val, bool)):
            try:
                sec = int(round(float(raw_val)))
                if sec <= 0:
                    return ""
                hrs = sec // 3600
                mins = (sec % 3600) // 60
                rem = sec % 60
                return f"{hrs}:{mins:02d}:{rem:02d}" if hrs > 0 else f"{mins}:{rem:02d}"
            except Exception:
                return ""
        return s_raw

    def _fmt_pause_cn(sec_val: float) -> str:
        s_int = max(0, int(round(sec_val)))
        if s_int >= 60:
            return f"{s_int // 60}分{s_int % 60:02d}秒"
        return f"{s_int}s"

    eff_ym = eff_date[:7] if len(eff_date) >= 7 else today_iso[:7]
    try:
        y_num, m_num = int(eff_ym[:4]), int(eff_ym[5:7])
        prev_y, prev_m = (y_num - 1, 12) if m_num == 1 else (y_num, m_num - 1)
    except Exception:
        y_num, m_num = int(today_iso[:4]), int(today_iso[5:7])
        prev_y, prev_m = (y_num - 1, 12) if m_num == 1 else (y_num, m_num - 1)
    prev_ym = f"{prev_y:04d}-{prev_m:02d}"
    month_km = 0.0
    month_runs = 0
    prev_month_km = 0.0
    try:
        with sqlite3.connect(DB_PATH) as conn:
            conn.row_factory = sqlite3.Row
            m_rows = conn.execute(
                "SELECT sport_type, start_time, distance_meters FROM activities WHERE user_id = ? AND (start_time LIKE ? OR start_time LIKE ?)",
                (eff_uid, f"{eff_ym}%", f"{prev_ym}%"),
            ).fetchall()
            for mr in m_rows:
                if not LocalStore.is_running_activity(mr["sport_type"]):
                    continue
                km_v = float(mr["distance_meters"] or 0.0) / 1000.0
                st_v = str(mr["start_time"] or "")[:7]
                if st_v == eff_ym:
                    month_km += km_v
                    month_runs += 1
                elif st_v == prev_ym:
                    prev_month_km += km_v
    except Exception as m_err:
        logger.warning(f"[miniapp] Share card monthly mileage query skipped: {m_err}")

    upcoming_race_out = None
    upcoming_cands = []
    for rc in all_races:
        if rc.get("is_completed") or rc.get("status") == "completed" or bool(rc.get("finish_time")):
            continue
        r_d = str(rc.get("race_date") or "")[:10]
        if len(r_d) == 10 and r_d >= today_iso:
            upcoming_cands.append((r_d, rc))
    upcoming_cands.sort(key=lambda item: item[0])
    if upcoming_cands:
        up_date_s, up_rc = upcoming_cands[0]
        try:
            days_left_val = (_dt_date.fromisoformat(up_date_s) - _dt_date.fromisoformat(today_iso)).days
        except Exception:
            days_left_val = None
        up_name = str(up_rc.get("name") or "目标赛事").strip()
        up_tgt = _format_pb_val(up_rc.get("target_time")) or str(up_rc.get("target_time") or "").replace("：", ":").strip()
        upcoming_race_out = {
            "name": up_name,
            "short_name": up_name[:12],
            "race_date": up_date_s,
            "target_time": up_tgt,
            "days_left": days_left_val,
        }

    athlete_summary = {
        "marathon_pb": _format_pb_val(profile.get("marathon_pb")),
        "half_pb": _format_pb_val(profile.get("half_pb")),
        "ten_k_pb": _format_pb_val(profile.get("ten_k_pb")),
        "five_k_pb": _format_pb_val(profile.get("five_k_pb")),
        "month_label": f"{m_num}月",
        "month_km": round(month_km, 1),
        "month_runs": month_runs,
        "prev_month_label": f"{prev_m}月",
        "prev_month_km": round(prev_month_km, 1),
        "upcoming_race": upcoming_race_out,
    }

    workout_telemetry: Dict[str, Any] = {
        "has_splits": False,
        "has_curve": False,
        "is_interval": False,
        "short_tag": "",
        "overall_pace_sec": None,
        "overall_pace_str": actual_data.get("avg_pace_str") or "—",
        "work_pace_sec": None,
        "work_pace_str": actual_data.get("avg_pace_str") or "—",
        "pace_delta_sec": 0,
        "rep_count": 0,
        "fade_sec": 0,
        "rest_mode": None,
        "avg_rest_sec": None,
        "total_pause_sec": 0,
        "pause_count": 0,
        "steady_hr": None if is_bio_hidden else actual_data.get("average_heartrate"),
        "hr_recovery_drop": None,
        "decoupling_pct": None,
        "bars": [],
        "curve_points": [],
        "pause_bands": [],
    }

    if selected_act and LocalStore.is_running_activity(selected_act.get("sport_type")):
        from utils.workout_segmentation import parse_pace_str_to_sec, fmt_pace_sec

        act_id_tel = str(selected_act["id"])
        act_dist_km = float(actual_data.get("distance_km") or 0.0)
        act_mov_s = int(actual_data.get("moving_time_seconds") or 0)
        ov_p_sec = parse_pace_str_to_sec(actual_data.get("avg_pace_str"))
        if ov_p_sec is None and act_dist_km > 0.1 and act_mov_s > 0:
            ov_p_sec = int(round(act_mov_s / act_dist_km))
        workout_telemetry["overall_pace_sec"] = ov_p_sec
        if ov_p_sec:
            workout_telemetry["overall_pace_str"] = fmt_pace_sec(ov_p_sec, with_unit=False)

        gps_row_tel = LocalStore.get_activity_gps_track(act_id_tel) or {}
        gps_track_tel = gps_row_tel.get("gps_track_data") if isinstance(gps_row_tel.get("gps_track_data"), dict) else {}
        seg_tel = track_seg_data if isinstance(track_seg_data, dict) else (
            gps_row_tel.get("segment_analysis_json") if isinstance(gps_row_tel.get("segment_analysis_json"), dict) else None
        )
        if seg_tel is None and not is_segment_hidden:
            try:
                seg_tel = LocalStore.compute_and_cache_segment_analysis(act_id_tel)
            except Exception as seg_err:
                logger.warning(f"[miniapp] Share card telemetry segmentation skipped for {act_id_tel}: {seg_err}")
                seg_tel = None

        phases_tel = (seg_tel.get("phases") or []) if isinstance(seg_tel, dict) else []
        interval_phase = next((p for p in phases_tel if p.get("phase_type") == "intervals" and isinstance(p.get("interval_detail"), dict)), None)
        interval_detail = interval_phase.get("interval_detail") if interval_phase else None
        pause_summary_tel = (seg_tel.get("pause_summary") or {}) if isinstance(seg_tel, dict) else {}
        km_splits_tel = (seg_tel.get("km_splits") or []) if isinstance(seg_tel, dict) else []
        if not km_splits_tel and isinstance(gps_track_tel, dict):
            km_splits_tel = gps_track_tel.get("km_splits") or gps_track_tel.get("laps") or []

        # Sample up to 60 curve points from telemetry_series (fallback to km_splits)
        raw_tel_series = gps_track_tel.get("telemetry_series") or []
        curve_pts: List[Dict[str, Any]] = []
        if isinstance(raw_tel_series, list) and len(raw_tel_series) >= 4:
            step_c = max(1, len(raw_tel_series) // 60)
            sampled_c = raw_tel_series[::step_c]
            if sampled_c[-1] != raw_tel_series[-1]:
                sampled_c.append(raw_tel_series[-1])
            for idx_c, pt in enumerate(sampled_c[:60]):
                if not isinstance(pt, dict):
                    continue
                dk_v = pt.get("dist_km")
                if dk_v is None and pt.get("distance_m") is not None:
                    dk_v = float(pt["distance_m"]) / 1000.0
                if dk_v is None:
                    dk_v = round((act_dist_km or 1.0) * (idx_c / max(1, len(sampled_c) - 1)), 2)
                p_v = pt.get("pace_sec")
                if p_v is None and pt.get("speed_mps") and float(pt["speed_mps"]) > 0.3:
                    p_v = int(round(1000.0 / float(pt["speed_mps"])))
                if p_v is not None and not (100 <= int(p_v) <= 1200):
                    p_v = None
                hr_v = None if is_bio_hidden else (pt.get("hr") or pt.get("heartrate") or pt.get("average_hr"))
                curve_pts.append({
                    "d": round(float(dk_v), 2),
                    "p": int(p_v) if p_v is not None else None,
                    "h": int(round(float(hr_v))) if hr_v else None,
                })
        elif isinstance(km_splits_tel, list) and len(km_splits_tel) >= 2:
            cum_dk = 0.0
            for sp in km_splits_tel[:60]:
                if not isinstance(sp, dict):
                    continue
                d_m = float(sp.get("distance_m") or sp.get("distance") or 1000.0)
                cum_dk += d_m / 1000.0
                p_v = sp.get("pace_sec") or parse_pace_str_to_sec(sp.get("pace_str"))
                hr_v = None if is_bio_hidden else (sp.get("avg_hr") or sp.get("averageHR"))
                if p_v is not None and 100 <= int(p_v) <= 1200:
                    curve_pts.append({
                        "d": round(cum_dk, 2),
                        "p": int(p_v),
                        "h": int(round(float(hr_v))) if hr_v else None,
                    })
        workout_telemetry["curve_points"] = curve_pts
        workout_telemetry["has_curve"] = len(curve_pts) >= 4

        # Extract significant pause bands (>= 30s)
        pause_bands_out: List[Dict[str, Any]] = []
        for pe in (pause_summary_tel.get("pauses") or []):
            ps_val = float(pe.get("pause_s") or 0.0)
            if ps_val >= 30.0:
                pause_bands_out.append({
                    "d": round(float(pe.get("at_km") or 0.0), 2),
                    "sec": int(round(ps_val)),
                    "label": _fmt_pause_cn(ps_val),
                })
        workout_telemetry["pause_bands"] = pause_bands_out[:6]
        bands_pause_sum = sum(pb["sec"] for pb in pause_bands_out)
        raw_tot_pause = int(round(float(pause_summary_tel.get("total_pause_sec") or 0.0)))
        workout_telemetry["total_pause_sec"] = max(raw_tot_pause, bands_pause_sum)
        workout_telemetry["pause_count"] = max(int(pause_summary_tel.get("pause_count") or 0), len(pause_bands_out))

        # Helper to look up minimum HR right after a pause km in raw telemetry_series
        def _hr_drop_near_km(at_km_val: float) -> Optional[int]:
            if is_bio_hidden or not isinstance(raw_tel_series, list) or not raw_tel_series:
                return None
            hrs_near = [
                int(round(float(pt.get("hr") or pt.get("heartrate") or 0)))
                for pt in raw_tel_series
                if isinstance(pt, dict)
                and pt.get("dist_km") is not None
                and (at_km_val - 0.05) <= float(pt["dist_km"]) <= (at_km_val + 0.35)
                and (pt.get("hr") or pt.get("heartrate"))
            ]
            return min(hrs_near) if hrs_near else None

        bars_out: List[Dict[str, Any]] = []
        if interval_detail and len(interval_detail.get("rep_paces") or []) >= 2:
            rep_paces_raw = [str(x) for x in (interval_detail.get("rep_paces") or [])[:12]]
            rep_secs = [parse_pace_str_to_sec(rp) for rp in rep_paces_raw]
            valid_rep_secs = [s for s in rep_secs if s is not None]
            fastest_s = min(valid_rep_secs) if valid_rep_secs else None
            avg_rep_km = float(interval_detail.get("avg_rep_km") or 0.0)
            rest_mode_val = interval_detail.get("rest_mode")
            is_paused_rest = rest_mode_val == "paused" and len(pause_bands_out) >= len(rep_paces_raw) - 1
            fastest_marked = False
            for r_i, (rp_s, rp_sec) in enumerate(zip(rep_paces_raw, rep_secs)):
                is_fast = bool(fastest_s is not None and rp_sec == fastest_s and not fastest_marked)
                if is_fast:
                    fastest_marked = True
                bar_item: Dict[str, Any] = {
                    "label": f"第{r_i + 1}组",
                    "pace_sec": rp_sec,
                    "pace_str": rp_s.replace("/km", "").strip(),
                    "dist_km": round(avg_rep_km, 2) if avg_rep_km > 0 else None,
                    "avg_hr": None,
                    "is_fastest": is_fast,
                }
                if is_paused_rest and r_i < len(rep_paces_raw) - 1:
                    pb = pause_bands_out[r_i]
                    bar_item["pause_after_sec"] = pb["sec"]
                    bar_item["pause_after_label"] = pb["label"]
                    bar_item["hr_after_pause"] = _hr_drop_near_km(pb["d"])
                bars_out.append(bar_item)

            wp_sec = interval_detail.get("work_pace_sec")
            workout_telemetry["is_interval"] = True
            workout_telemetry["work_pace_sec"] = wp_sec
            workout_telemetry["work_pace_str"] = str(interval_detail.get("work_pace_str") or actual_data.get("avg_pace_str") or "—").replace("/km", "").strip()
            workout_telemetry["pace_delta_sec"] = (ov_p_sec - int(wp_sec)) if (ov_p_sec and wp_sec) else 0
            workout_telemetry["rep_count"] = int(interval_detail.get("rep_count") or len(bars_out))
            workout_telemetry["fade_sec"] = int(interval_detail.get("fade_sec") or 0)
            workout_telemetry["rest_mode"] = rest_mode_val
            workout_telemetry["avg_rest_sec"] = interval_detail.get("avg_rest_sec")
            workout_telemetry["steady_hr"] = None if is_bio_hidden else (interval_detail.get("work_steady_hr") or actual_data.get("average_heartrate"))
            workout_telemetry["hr_recovery_drop"] = None if is_bio_hidden else interval_detail.get("hr_recovery_drop")

            if avg_rep_km >= 1.5:
                rep_lbl = f"{avg_rep_km:g}km×{workout_telemetry['rep_count']}"
            elif avg_rep_km >= 0.15:
                rep_m = int(round(avg_rep_km * 1000.0 / 50.0) * 50)
                rep_lbl = f"{workout_telemetry['rep_count']}×{rep_m}m"
            else:
                rep_lbl = f"{workout_telemetry['rep_count']}组"
            workout_telemetry["short_tag"] = f"⚡ {rep_lbl} 间歇"
        else:
            # Non-interval running workout: use km_splits, bucketing to <= 10 bars if > 12 splits
            valid_splits = [
                sp for sp in km_splits_tel
                if isinstance(sp, dict)
                and float(sp.get("distance_m") or sp.get("distance") or 0.0) >= 200.0
                and (sp.get("pace_sec") or parse_pace_str_to_sec(sp.get("pace_str"))) is not None
            ]
            if len(valid_splits) >= 2:
                n_sp = len(valid_splits)
                group_sz = 1 if n_sp <= 12 else max(2, math.ceil(n_sp / 10))
                bucketed: List[Dict[str, Any]] = []
                for b_start in range(0, n_sp, group_sz):
                    chunk = valid_splits[b_start:b_start + group_sz]
                    tot_m = sum(float(x.get("distance_m") or x.get("distance") or 1000.0) for x in chunk)
                    tot_s = 0.0
                    for x in chunk:
                        dm = float(x.get("distance_m") or x.get("distance") or 1000.0)
                        ds = x.get("duration_s") or x.get("movingDuration")
                        if ds and float(ds) > 0:
                            tot_s += float(ds)
                        else:
                            xp = x.get("pace_sec") or parse_pace_str_to_sec(x.get("pace_str")) or 330
                            tot_s += float(xp) * (dm / 1000.0)
                    b_pace_sec = int(round(tot_s / max(0.1, tot_m / 1000.0)))
                    hrs_c = [float(x.get("avg_hr") or x.get("averageHR")) for x in chunk if (x.get("avg_hr") or x.get("averageHR"))]
                    b_hr = None if (is_bio_hidden or not hrs_c) else int(round(sum(hrs_c) / len(hrs_c)))
                    lbl = f"{b_start + 1}k" if len(chunk) == 1 else f"{b_start + 1}-{b_start + len(chunk)}k"
                    bucketed.append({
                        "label": lbl,
                        "pace_sec": b_pace_sec,
                        "pace_str": fmt_pace_sec(b_pace_sec, with_unit=False),
                        "dist_km": round(tot_m / 1000.0, 2),
                        "avg_hr": b_hr,
                        "is_fastest": False,
                    })
                if bucketed:
                    min_b_sec = min(b["pace_sec"] for b in bucketed)
                    marked_b = False
                    for b in bucketed:
                        if b["pace_sec"] == min_b_sec and not marked_b:
                            b["is_fastest"] = True
                            marked_b = True
                    bars_out = bucketed

            main_ph = next((p for p in phases_tel if p.get("phase_type") not in ("warmup", "cooldown")), phases_tel[0] if phases_tel else None)
            if isinstance(main_ph, dict) and not is_bio_hidden:
                workout_telemetry["decoupling_pct"] = main_ph.get("decoupling_pct")
                if main_ph.get("steady_hr"):
                    workout_telemetry["steady_hr"] = main_ph.get("steady_hr")
            if selected_race:
                workout_telemetry["short_tag"] = f"🏅 {str(selected_race.get('name') or '完赛战报')[:12]}"
            elif isinstance(seg_tel, dict) and seg_tel.get("summary_title"):
                raw_st = re.sub(r"^[^\w\u4e00-\u9fff]+", "", str(seg_tel["summary_title"])).strip()
                raw_st = raw_st.replace("田径场 · ", "").strip()
                workout_telemetry["short_tag"] = f"🔥 {act_dist_km:g}km {raw_st[:10]}"
            else:
                workout_telemetry["short_tag"] = f"🏃 {act_dist_km:g}km 专项打卡"

        workout_telemetry["bars"] = bars_out
        workout_telemetry["has_splits"] = len(bars_out) >= 2

    interval_analysis_text = ""
    interval_analysis_tag = ""
    if not is_critique_hidden and selected_act and not selected_race and (workout_telemetry["is_interval"] or workout_telemetry["has_splits"]):
        act_km_num = float(actual_data.get("distance_km") or 0.0)
        if workout_telemetry["is_interval"]:
            tag_clean = re.sub(r"^[^\w\u4e00-\u9fff]+", "", str(workout_telemetry.get("short_tag") or "")).strip() or "间歇训练"
            wp_str = workout_telemetry.get("work_pace_str") or actual_data.get("avg_pace_str") or "—"
            p_delta = int(workout_telemetry.get("pace_delta_sec") or 0)
            tot_pause = int(workout_telemetry.get("total_pause_sec") or 0)
            p_cnt = int(workout_telemetry.get("pause_count") or 0)
            fade_s = int(workout_telemetry.get("fade_sec") or 0)
            hr_s = workout_telemetry.get("steady_hr")
            seg_parts = [f"{tag_clean}主课配速 {wp_str}/km"]
            if p_delta >= 8:
                seg_parts.append(f"（比整场均速快 {p_delta}秒）")
            if tot_pause >= 40:
                seg_parts.append(f"，精准还原 {p_cnt or 1} 次停表休息（{_fmt_pause_cn(tot_pause)}）")
            elif workout_telemetry.get("avg_rest_sec"):
                seg_parts.append(f"，组间休 {workout_telemetry['avg_rest_sec']}秒")
            if fade_s <= -2:
                seg_parts.append(f"，后程负劈 {fade_s}秒/km")
            elif abs(fade_s) <= 3:
                seg_parts.append("，配速稳如节拍器")
            if not is_bio_hidden and hr_s:
                seg_parts.append(f"，稳态心率 {hr_s}bpm")
            interval_analysis_text = "".join(seg_parts) + "，速耐刺激扎实到位！"
            interval_analysis_tag = "🚀 间歇负劈" if fade_s <= -3 else ("⏸️ 停表还原" if tot_pause >= 60 else "⚡ 间歇主课")
        else:
            fastest_b = next((b for b in workout_telemetry["bars"] if b.get("is_fastest")), None)
            f_pace = fastest_b.get("pace_str") if fastest_b else ""
            dec_v = workout_telemetry.get("decoupling_pct")
            hr_s = workout_telemetry.get("steady_hr")
            sp_parts = [f"全程 {act_km_num:g}km 均速 {workout_telemetry['overall_pace_str']}/km"]
            if f_pace:
                sp_parts.append(f"，最快分段 {f_pace}/km")
            if not is_bio_hidden and dec_v is not None:
                sp_parts.append(f"，心率解耦 {dec_v}%")
            elif not is_bio_hidden and hr_s:
                sp_parts.append(f"，稳态心率 {hr_s}bpm")
            interval_analysis_text = "".join(sp_parts) + "，分段输出平稳可控！"
            interval_analysis_tag = "📊 分段稳健"

        interval_analysis_text = _clean_ai_terms(interval_analysis_text)
        if is_bio_hidden:
            interval_analysis_text = LocalStore.sanitize_canova_critique_biometrics(interval_analysis_text)
        iv_opt = {
            "key": "interval",
            "label": "⚡ 间歇分析" if workout_telemetry["is_interval"] else "📊 分段分析",
            "text": interval_analysis_text,
        }
        ins_idx = 1 if len(commentary_options) >= 1 else 0
        commentary_options.insert(ins_idx, iv_opt)

    return {
        "success": True,
        "card_mode": card_mode,
        "selected_race_id": (selected_race.get("id") or selected_race.get("name")) if selected_race else "",
        "user": {
            "id": eff_uid,
            "display_name": profile.get("display_name") or profile.get("real_name") or "跑者",
            "avatar_url": profile.get("avatar_url"),
            "avatar_base64": avatar_b64,
            "club_id": "",
            "club_name": "",
            "club_invite_code": "",
        },
        "day_plan": day_plan,
        "actual_data": actual_data,
        "track_overlay": track_overlay,
        "canova_commentary": commentary_exec,
        "punchy_commentary": commentary_punchy,
        "highlight_tag": highlight_tag,
        "verdict_badge": highlight_tag,
        "commentary_options": commentary_options,
        "is_critique_hidden": is_critique_hidden,
        "is_biometrics_hidden": is_bio_hidden,
        "captain_cheer": captain_cheer,
        "captain_cheer_meta": captain_cheer_meta,
        "recent_runs": recent_selector,
        "completed_races": races_selector,
        "default_photo_base64": default_photo_b64,
        "default_photo_focus": default_photo_focus,
        "race_photos": race_photos_list,
        "qrcode_url": qrcode_url,
        "qrcode_base64": qrcode_b64,
        "qr_path": qr_path,
        "athlete_summary": athlete_summary,
        "workout_telemetry": workout_telemetry,
        "interval_analysis": interval_analysis_text,
        "interval_analysis_tag": interval_analysis_tag,
    }


class TelemetryEventItem(BaseModel):
    event_id: Optional[str] = None
    session_id: Optional[str] = None
    event_type: str = "button_click"
    event_name: str
    event_label: Optional[str] = None
    page_path: Optional[str] = None
    page_title: Optional[str] = None
    stay_ms: Optional[int] = 0
    scroll_pct: Optional[int] = None
    user_id: Optional[str] = None
    client_ts: Optional[int] = None
    props: Optional[Dict[str, Any]] = None


class TelemetryBatchRequest(BaseModel):
    session_id: str
    user_id: Optional[str] = None
    uid: Optional[str] = None
    client_uuid: Optional[str] = None
    scene: Optional[int] = None
    scene_label: Optional[str] = None
    entry_page: Optional[str] = None
    inviter_uid: Optional[str] = None
    device_model: Optional[str] = None
    platform: Optional[str] = None
    app_version: Optional[str] = None
    env_version: Optional[str] = None
    events: List[TelemetryEventItem] = Field(default_factory=list, max_length=120)


_TELEMETRY_RATE_BUCKETS: Dict[str, List[float]] = {}


def _is_trusted_reverse_proxy(peer_ip: str) -> bool:
    if peer_ip in ("127.0.0.1", "::1", "localhost", "testclient"):
        return True
    try:
        addr = ipaddress.ip_address(peer_ip)
        return bool(addr.is_loopback or addr.is_private)
    except ValueError:
        return False


def _resolve_rate_limit_ip(request: Request) -> str:
    peer_ip = (request.client.host if request.client else "") or "anon"
    # Trust X-Real-IP / X-Forwarded-For when direct peer is loopback or internal Docker reverse-proxy network
    if _is_trusted_reverse_proxy(peer_ip):
        real_ip = (request.headers.get("x-real-ip") or "").strip()
        if real_ip:
            return real_ip[:64]
        xff = (request.headers.get("x-forwarded-for") or "").strip()
        if xff:
            hops = [h.strip() for h in xff.split(",") if h.strip()]
            if hops:
                return hops[-1][:64]
    return peer_ip[:64]


def _check_single_rate_bucket(key: str, max_batches_per_min: int, now: float) -> bool:
    cutoff = now - 60.0
    if len(_TELEMETRY_RATE_BUCKETS) > 4000:
        stale_keys = [
            k for k, ts_list in _TELEMETRY_RATE_BUCKETS.items()
            if not ts_list or ts_list[-1] <= cutoff
        ]
        for k in stale_keys:
            _TELEMETRY_RATE_BUCKETS.pop(k, None)
        while len(_TELEMETRY_RATE_BUCKETS) > 4000:
            _TELEMETRY_RATE_BUCKETS.pop(next(iter(_TELEMETRY_RATE_BUCKETS)), None)
    bucket = [t for t in _TELEMETRY_RATE_BUCKETS.get(key, []) if t > cutoff]
    if len(bucket) >= max_batches_per_min:
        _TELEMETRY_RATE_BUCKETS[key] = bucket
        return False
    return True


def _check_telemetry_rate_limits(real_ip: str, client_uuid: Optional[str]) -> bool:
    """
    Two-tier rate limiter:
    - Per device (`dev:<ip>:<client_uuid>`): 45 batches/min
    - Per IP (`ip:<ip>`): 600 batches/min (carrier CGNAT / venue Wi-Fi safe while capping IP floods)
    """
    now = time.time()
    clean_cid = (client_uuid or "").strip()[:64]
    dev_key = f"dev:{real_ip}:{clean_cid}" if clean_cid else None
    ip_key = f"ip:{real_ip}"

    if dev_key and not _check_single_rate_bucket(dev_key, 45, now):
        return False
    if not _check_single_rate_bucket(ip_key, 600, now):
        return False

    if dev_key:
        _TELEMETRY_RATE_BUCKETS.setdefault(dev_key, []).append(now)
    _TELEMETRY_RATE_BUCKETS.setdefault(ip_key, []).append(now)
    return True


def _extract_verified_telemetry_uid(authorization: Optional[str]) -> Optional[str]:
    if not authorization or not authorization.startswith("Bearer "):
        return None
    token = authorization.replace("Bearer ", "", 1).strip()
    if not token:
        return None
    try:
        import jwt
        decoded = jwt.decode(
            token,
            settings.SUPABASE_JWT_SECRET,
            algorithms=["HS256"],
            options={"verify_aud": False},
        )
        uid = decoded.get("sub") or decoded.get("uid")
        return str(uid).strip()[:80] if uid else None
    except Exception:
        return None


@router.post("/telemetry/batch")
def ingest_miniapp_telemetry_batch(
    req: TelemetryBatchRequest,
    request: Request,
    authorization: Optional[str] = Header(None),
) -> Dict[str, Any]:
    """
    Lightweight batch ingestion endpoint for MiniApp full-chain user behavior analytics.
    Identity is verified strictly from the signed Bearer JWT (never from unverified body fields).
    """
    real_ip = _resolve_rate_limit_ip(request)
    if not _check_telemetry_rate_limits(real_ip, req.client_uuid):
        return JSONResponse(
            status_code=429,
            content={"success": False, "accepted": 0, "rate_limited": True},
        )

    try:
        verified_uid = _extract_verified_telemetry_uid(authorization)
        payload = req.model_dump() if hasattr(req, "model_dump") else req.dict()
        res = LocalStore.ingest_telemetry_batch(payload, verified_user_id=verified_uid)
        return {"success": True, **res}
    except Exception as e:
        logger.warning(f"[miniapp] Telemetry batch ingest warning: {e}")
        return {"success": False, "accepted": 0}



