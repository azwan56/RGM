"""
Background Task Scheduler (APScheduler)
Executes:
1. Periodic Garmin activity & health sync for all active users (e.g. every 30 minutes)
2. Weekly review report generation (every Sunday midnight)
3. Leaderboard rank caching
"""

import logging
import random
import threading
import time
from datetime import datetime, timezone
from typing import Dict, Set, Tuple
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.combining import OrTrigger
from apscheduler.triggers.cron import CronTrigger
from config import settings
from db import supabase_admin
from utils.local_store import LocalStore, parse_iso_datetime

logger = logging.getLogger("rgm_scheduler")
scheduler = BackgroundScheduler(
    job_defaults={
        "coalesce": True,
        "max_instances": 1,
        "misfire_grace_time": 300,
    }
)
_sync_batch_lock = threading.Lock()
_user_backoff_until: Dict[str, float] = {}
_user_fail_counts: Dict[str, int] = {}
_user_last_error: Dict[str, str] = {}


def _user_provider_buckets(u_row: dict) -> Set[str]:
    """Return isolated upstream rate-limit buckets for a user's connected devices."""
    buckets: Set[str] = set()
    if u_row.get("garmin_connected"):
        dom = str(u_row.get("garmin_domain") or "").strip().lower()
        if "garmin.com" in dom and "garmin.cn" not in dom:
            buckets.add("garmin_global")
        else:
            buckets.add("garmin_cn")
    if u_row.get("coros_connected"):
        buckets.add("coros")
    return buckets or {"other"}


def _oldest_connected_sync_ts(u_row: dict) -> str:
    """Return the oldest last_sync_at among actually connected providers ('' if any never synced)."""
    timestamps = []
    if u_row.get("garmin_connected"):
        timestamps.append(str(u_row.get("garmin_last_sync_at") or ""))
    if u_row.get("coros_connected"):
        timestamps.append(str(u_row.get("coros_last_sync_at") or ""))
    return min(timestamps) if timestamps else ""


def _classify_backoff_seconds(err_text: str, fail_count: int) -> Tuple[int, bool]:
    """Classify sync error and return (backoff_seconds, is_429) with progressive cooldown."""
    low = err_text.lower()
    is_429 = (
        ("429" in err_text)
        or ("限流" in err_text)
        or ("风控" in err_text)
        or ("过于频繁" in err_text)
        or ("频繁" in err_text)
        or ("多次登录" in err_text)
        or ("短时间" in err_text)
        or ("too many" in low)
        or ("rate limit" in low)
    )
    is_auth = any(
        k in low
        for k in (
            "密码",
            "账号",
            "credential",
            "unauthorized",
            "401",
            "403",
            "mfa",
            "验证码",
            "login failed",
            "登录失败",
        )
    )
    idx = min(max(fail_count - 1, 0), 2)
    if is_429:
        return ([7200, 14400, 21600][idx], True)
    if is_auth:
        return ([7200, 21600, 43200][idx], False)
    return ([1800, 3600, 7200][idx], False)


def _is_recently_synced(u_row: dict, min_interval_sec: int = 600) -> bool:
    """Return True if all connected Garmin/COROS devices for this user synced within `min_interval_sec`."""
    now_utc = datetime.now(timezone.utc)
    has_provider = False
    for flag_key, ts_key in (
        ("garmin_connected", "garmin_last_sync_at"),
        ("coros_connected", "coros_last_sync_at"),
    ):
        if u_row.get(flag_key):
            has_provider = True
            ts_val = u_row.get(ts_key)
            if not ts_val:
                return False
            dt = parse_iso_datetime(str(ts_val))
            if dt is None:
                return False
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            if (now_utc - dt).total_seconds() >= min_interval_sec:
                return False
    return has_provider


def sync_all_connected_users():
    """Iterates through all users with garmin_connected=True or coros_connected=True and triggers sync."""
    if not _sync_batch_lock.acquire(blocking=False):
        logger.info("[scheduler] Previous automatic sync batch still running; skipping overlapping trigger.")
        return
    try:
        # 1. Fetch from LocalStore
        users = LocalStore.get_all_syncable_users()
        user_map = {u["id"]: u for u in users}

        # 2. Also check Supabase if available
        if supabase_admin:
            try:
                res_g = supabase_admin.table("profiles").select("id, display_name").eq("garmin_connected", True).execute()
                for su in (res_g.data or []):
                    if su["id"] not in user_map:
                        user_map[su["id"]] = su
                res_c = supabase_admin.table("profiles").select("id, display_name").eq("coros_connected", True).execute()
                for su in (res_c.data or []):
                    if su["id"] not in user_map:
                        user_map[su["id"]] = su
            except Exception:
                pass

        all_users = list(user_map.values())
        if not all_users:
            logger.info("[scheduler] No connected Garmin/COROS users to sync.")
            return

        now_ts = time.time()
        need_sync_users = [u for u in all_users if not _is_recently_synced(u)]
        backoff_skipped = sum(
            1 for u in need_sync_users if _user_backoff_until.get(u["id"], 0.0) > now_ts
        )
        if backoff_skipped > 0:
            logger.info(f"[scheduler] ⏸️ Skipping {backoff_skipped} user(s) in failure backoff cooldown.")

        pending_users = [
            u for u in need_sync_users if _user_backoff_until.get(u["id"], 0.0) <= now_ts
        ]
        if not pending_users:
            logger.info(
                f"[scheduler] All {len(all_users)} connected user(s) synced within last 10m or in cooldown; skipping cycle."
            )
            return

        # Prioritize healthy users first, then oldest-synced among connected providers
        pending_users.sort(
            key=lambda u: (_user_fail_counts.get(u["id"], 0), _oldest_connected_sync_ts(u))
        )

        logger.info(
            f"[scheduler] ⏳ Starting automatic polling sync for {len(pending_users)}/{len(all_users)} device user(s)..."
        )

        from routers.sync import sync_single_user
        bucket_429_counts: Dict[str, int] = {}
        tripped_buckets: Set[str] = set()
        synced_ok = 0
        failed = 0
        skipped_circuit_breaker = 0

        for idx, u in enumerate(pending_users):
            uid = u["id"]
            buckets = _user_provider_buckets(u)
            if buckets and buckets.issubset(tripped_buckets):
                skipped_circuit_breaker += 1
                logger.info(
                    f"[scheduler] 🛡️ [{idx+1}/{len(pending_users)}] Skipping user {uid} ({u.get('display_name')}): "
                    f"bucket(s) {sorted(buckets)} circuit-broken for this batch."
                )
                continue

            try:
                logger.info(f"[scheduler] [{idx+1}/{len(pending_users)}] Auto-syncing devices for user {uid} ({u.get('display_name')})...")
                res = sync_single_user(uid)
                if res.get("success"):
                    _user_fail_counts.pop(uid, None)
                    _user_backoff_until.pop(uid, None)
                    _user_last_error.pop(uid, None)
                    synced_ok += 1
                    logger.info(f"[scheduler] ✅ User {uid} auto-sync success: {res.get('synced_activities', 0)} activities synced.")
                else:
                    failed += 1
                    err_text = str(res.get("error") or "Unknown sync error")
                    fail_count = _user_fail_counts.get(uid, 0) + 1
                    _user_fail_counts[uid] = fail_count
                    backoff_sec, is_429 = _classify_backoff_seconds(err_text, fail_count)
                    _user_backoff_until[uid] = time.time() + backoff_sec
                    _user_last_error[uid] = err_text[:160]
                    logger.warning(
                        f"[scheduler] ⚠️ User {uid} ({u.get('display_name')}) auto-sync notice "
                        f"(fail #{fail_count}, cooling down {backoff_sec // 60}m): {err_text}"
                    )
                    if is_429:
                        err_low = err_text.lower()
                        if "coros" in err_low or "高驰" in err_text:
                            target_buckets = {"coros"}
                        elif "garmin_global" in buckets:
                            target_buckets = {"garmin_global"}
                        elif "garmin_cn" in buckets:
                            target_buckets = {"garmin_cn"}
                        else:
                            target_buckets = set(buckets)
                        for b in target_buckets:
                            bucket_429_counts[b] = bucket_429_counts.get(b, 0) + 1
                            if bucket_429_counts[b] >= 2 and b not in tripped_buckets:
                                tripped_buckets.add(b)
                                logger.warning(
                                    f"[scheduler] 🛑 Upstream HTTP 429 rate-limit detected on bucket '{b}' "
                                    f"({bucket_429_counts[b]}x); skipping remaining '{b}' users for this batch."
                                )
            except Exception as e:
                failed += 1
                err_text = str(e)
                fail_count = _user_fail_counts.get(uid, 0) + 1
                _user_fail_counts[uid] = fail_count
                backoff_sec, _ = _classify_backoff_seconds(err_text, fail_count)
                _user_backoff_until[uid] = time.time() + backoff_sec
                _user_last_error[uid] = err_text[:160]
                logger.error(
                    f"[scheduler] ❌ Failed to auto-sync user {uid} ({u.get('display_name')}) "
                    f"(fail #{fail_count}, cooling down {backoff_sec // 60}m): {e}"
                )

            # Randomized stagger jitter between users to avoid robotic cadence fingerprints
            if idx < len(pending_users) - 1:
                time.sleep(random.uniform(1.8, 4.2))

        logger.info(
            f"[scheduler] 🎉 Automatic polling sync cycle completed "
            f"(synced_ok={synced_ok}, failed={failed}, skipped_circuit_breaker={skipped_circuit_breaker})."
        )
    except Exception as e:
        logger.error(f"[scheduler] Batch auto-sync exception: {e}")
    finally:
        _sync_batch_lock.release()

def enforce_org_profile_deadlines_job():
    """Daily: remind members to complete 大群资料 (7/3/1 days left) and remove expired members from all sub-clubs."""
    try:
        res = LocalStore.enforce_org_profile_deadlines()
        logger.info(f"[scheduler] 🏛️ Org profile deadline sweep done: {res}")
    except Exception as e:
        logger.error(f"[scheduler] Org profile deadline sweep failed: {e}")


def close_expired_race_squads_job():
    """Hourly / midnight sweep closing expired race squads and open plaza runs."""
    try:
        from utils.race_squad_store import close_expired_race_squads_and_open_runs
        res = close_expired_race_squads_and_open_runs(force=True)
        logger.info(f"[scheduler] 🏁 Expired race squads/open runs sweep done: {res}")
    except Exception as e:
        logger.error(f"[scheduler] Expired race squads/open runs sweep failed: {e}")


def send_closing_soon_reminders_job():
    """Daily 10:00 BJ job sending 24h closing reminders for race squads and open runs."""
    try:
        from utils.race_squad_store import send_closing_soon_reminders
        res = send_closing_soon_reminders()
        logger.info(f"[scheduler] ⏰ Race squad 24h closing reminders done: {res}")
    except Exception as e:
        logger.error(f"[scheduler] Race squad 24h closing reminders failed: {e}")


def weekly_global_race_crawl_job():
    """Biweekly full 5-batch crawl (odd ISO weeks) + alternate-week lightweight 90-day recheck (even ISO weeks) + official-site verification."""
    try:
        from utils.race_calendar_crawler import (
            recheck_upcoming_races_against_official_sites,
            run_weekly_global_race_crawl,
        )
        from utils.race_squad_store import get_bj_now

        now_bj = get_bj_now()
        iso_week = now_bj.isocalendar()[1]
        recheck_only = (iso_week % 2 == 0)
        crawl_res = run_weekly_global_race_crawl(
            trigger_source="scheduler_recheck" if recheck_only else "scheduler",
            recheck_only=recheck_only,
            now_bj=now_bj,
        )
        official_res = recheck_upcoming_races_against_official_sites(
            days=180,
            limit=15,
            auto_apply=True,
            now_bj=now_bj,
        )
        logger.info(
            f"[scheduler] 🌍 Global race crawl done (week={iso_week}, recheck_only={recheck_only}): "
            f"crawl={crawl_res} | official_recheck={official_res}"
        )
    except Exception as e:
        logger.error(f"[scheduler] Weekly global race crawl failed: {e}")


def daily_90day_race_draft_job():
    """Daily 08:30 BJ sweep generating pending_publish race squad drafts for races <= 90 days away."""
    try:
        from utils.race_calendar_crawler import generate_90day_pending_race_squads
        res = generate_90day_pending_race_squads()
        logger.info(f"[scheduler] 📋 Daily 90-day race draft sweep done: {res}")
    except Exception as e:
        logger.error(f"[scheduler] Daily 90-day race draft sweep failed: {e}")


def daily_admin_token_report_job():
    """Daily 09:00 BJ job pushing yesterday's AI Token Usage Daily Report strictly to super admins."""
    try:
        from utils.llm import send_admin_token_daily_digest
        res = send_admin_token_daily_digest()
        logger.info(f"[scheduler] 📊 Daily admin token report pushed: {res.get('date')} ({res.get('total_tokens')} tokens)")
    except Exception as e:
        logger.error(f"[scheduler] Daily admin token report job failed: {e}")


def start_scheduler():
    if not settings.ENABLE_SCHEDULER:
        logger.info("[scheduler] Scheduler disabled by configuration.")
        return

    # 0. 大群资料补填期限：每天 09:05 / 21:05 (北京时间) 提醒并清理逾期队员
    scheduler.add_job(
        enforce_org_profile_deadlines_job,
        trigger=CronTrigger(hour="9,21", minute=5),
        id="org_profile_deadline_sweep",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )

    # 1. Unified non-overlapping active-hours watch sync (05:00 - 22:59 every 15 min)
    scheduler.add_job(
        sync_all_connected_users,
        trigger=CronTrigger(hour="5-22", minute="0,15,30,45"),
        id="periodic_watch_sync",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )

    # 2. Low-frequency overnight watch sync (01:00 & 03:00 at minute 0)
    scheduler.add_job(
        sync_all_connected_users,
        trigger=CronTrigger(hour="1,3", minute=0),
        id="overnight_watch_sync",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )

    # 3. Race squads & open group runs auto-close sweep (hourly at :02 + daily 00:05 BJ) & 10:00 BJ reminders
    scheduler.add_job(
        close_expired_race_squads_job,
        trigger=OrTrigger([
            CronTrigger(minute=2, timezone="Asia/Shanghai"),
            CronTrigger(hour=0, minute=5, timezone="Asia/Shanghai"),
        ]),
        id="close_expired_race_squads_job",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    scheduler.add_job(
        send_closing_soon_reminders_job,
        trigger=CronTrigger(hour=10, minute=0, timezone="Asia/Shanghai"),
        id="closing_soon_reminders_job",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )

    # 4. Weekly global race calendar crawl (Monday 03:30 BJ)
    scheduler.add_job(
        weekly_global_race_crawl_job,
        trigger=CronTrigger(day_of_week="mon", hour=3, minute=30, timezone="Asia/Shanghai"),
        id="weekly_global_race_crawl_job",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )

    # 5. Daily 90-day race squad draft generator (daily 08:30 BJ)
    scheduler.add_job(
        daily_90day_race_draft_job,
        trigger=CronTrigger(hour=8, minute=30, timezone="Asia/Shanghai"),
        id="daily_90day_race_draft_job",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )

    # 6. Daily super-admin-only AI Token Usage Daily Report digest (daily 09:00 BJ)
    scheduler.add_job(
        daily_admin_token_report_job,
        trigger=CronTrigger(hour=9, minute=0, timezone="Asia/Shanghai"),
        id="daily_admin_token_report_job",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )

    if not scheduler.running:
        scheduler.start()
    logger.info("[scheduler] Background scheduler started: Unified watch sync + Race Hub lifecycle & crawl jobs active.")


def stop_scheduler():
    """Gracefully shuts down APScheduler during FastAPI lifespan teardown."""
    try:
        if scheduler.running:
            scheduler.shutdown(wait=False)
            logger.info("[scheduler] Background scheduler stopped cleanly.")
    except Exception as e:
        logger.warning(f"[scheduler] Error during scheduler shutdown: {e}")
