import re
from datetime import date, timedelta
from typing import Dict, Any, List

import pytest

from routers.coach import generate_fallback_training_plan
from utils.canova_template_progression import build_template_week_day
from utils.local_store import LocalStore


def _parse_segment_sum_km(desc: str) -> float | None:
    """
    Independently parse structured workout descriptions (warmup + main + recovery + cooldown)
    and return the implied distance sum in km, or None if not a multi-segment description.
    """
    wu_m = re.search(r"热身\s*(\d+(?:\.\d+)?)\s*km", desc)
    cd_m = re.search(r"冷身\s*(\d+(?:\.\d+)?)\s*km", desc)
    if not wu_m or not cd_m:
        return None
    wu = float(wu_m.group(1))
    cd = float(cd_m.group(1))

    # Case A: Pyramids e.g. "金字塔变速间歇 ...（共 8.4km ... 约 2.8km）" or "递减间歇 ...（共 6km）...（段间 400m 慢跑，约 1.6km）"
    pyr_m = re.search(r"(?:金字塔变速间歇|递减间歇)[^（]*（共\s*(\d+(?:\.\d+)?)\s*km", desc)
    if pyr_m:
        main = float(pyr_m.group(1))
        rec_m = re.search(r"慢跑[^）]*约\s*(\d+(?:\.\d+)?)\s*km", desc)
        rec = float(rec_m.group(1)) if rec_m else 0.0
        return round(wu + main + rec + cd, 2)

    # Case B: Alternations / compound groups e.g. "3 组 × (...) 共 6km" or "3 组 × (...) 约 3.5km"
    grp_tot_m = re.search(
        r"(\d+)\s*组\s*×\s*[（(][^）)]*(?:共|约)\s*(\d+(?:\.\d+)?)\s*km[）)]",
        desc,
    )
    if grp_tot_m:
        return round(wu + float(grp_tot_m.group(2)) + cd, 2)

    # Case C: Trail hill timed reps + stairs: "8 组 × 90秒...（...约 2.5km...）+ 2km 台阶"
    hill_m = re.search(r"推坡（[^）]*约\s*(\d+(?:\.\d+)?)\s*km[^）]*）\s*\+\s*(\d+(?:\.\d+)?)\s*km\s*台阶", desc)
    if hill_m:
        return round(wu + float(hill_m.group(1)) + float(hill_m.group(2)) + cd, 2)

    # Case C2: Steady run + strides block where parens give combined strides+recovery distance
    strides_m = re.search(
        r"\+\s*(\d+(?:\.\d+)?)\s*km[^+]*\+\s*\d+\s*组\s*×\s*\d+m\s*(?:轻快跨步跑|渐速冲刺)[^（]*（[^）]*(?:含慢跑恢复约|共约)\s*(\d+(?:\.\d+)?)\s*km）",
        desc,
    )
    if strides_m:
        return round(wu + float(strides_m.group(1)) + float(strides_m.group(2)) + cd, 2)

    # Case D: Distance reps e.g. "3 × 1600m", "3 组 × 2000m", "6×800m", "2×2km"
    rep_m = re.search(r"(\d+)\s*(?:组\s*)?[×x]\s*(\d+(?:\.\d+)?)\s*(km|m)\b", desc)
    if rep_m:
        reps = int(rep_m.group(1))
        unit_val = float(rep_m.group(2))
        rep_km = unit_val if rep_m.group(3) == "km" else unit_val / 1000.0
        main = reps * rep_km
        # Explicit total inside recovery parens right after the rep pattern
        after_rep = desc[rep_m.end():]
        rec = 0.0
        # Look for recovery distance in the immediately following parenthetical (before "+ 冷身")
        before_cd = after_rep.split("冷身")[0]
        rec_m = re.search(r"(?:约|共|共约)\s*(\d+(?:\.\d+)?)\s*km", before_cd)
        if rec_m:
            rec = float(rec_m.group(1))
        return round(wu + main + rec + cd, 2)

    # Case E: Continuous main block e.g. "热身 2km + 7km 连续渐速跑" or "热身 2km + 3km 计时测验" or "热身 2km + 3km 按目标"
    after_wu = desc[wu_m.end():]
    before_cd = after_wu.split("冷身")[0]
    cont_m = re.search(r"\+\s*(?:[A-Za-z0-9\u4e00-\u9fff/]+\s*\+\s*)?(?:连续[^0-9]*)?(\d+(?:\.\d+)?)\s*km", before_cd)
    if cont_m:
        # Handle optional middle "+ 1km ... + 冷身" if any (e.g. tue stage 4 has main + strides)
        all_mid_kms = re.findall(r"(?:约|共)?\s*(\d+(?:\.\d+)?)\s*km", before_cd)
        # Prefer sum if stage has an explicit recovery/strides km note
        if "渐速冲刺" in before_cd and len(all_mid_kms) >= 2:
            return round(wu + sum(float(x) for x in all_mid_kms[:2]) + cd, 2)
        return round(wu + float(cont_m.group(1)) + cd, 2)

    return None


def _assert_day_consistent(day: Dict[str, Any], ctx: str = ""):
    desc = str(day.get("description") or "")
    title = str(day.get("title") or "")
    dist = float(day.get("distance_km") or 0.0)

    # 1. Never emit a bare "+ 冷身" without cooldown distance
    assert not re.search(r"\+\s*冷身(?!\s*\d+(?:\.\d+)?\s*km)", desc), (
        f"[{ctx}] bare '+ 冷身' missing distance in title={title!r}, desc={desc!r}"
    )

    # 2. Explicit total in description ("总量 Xkm" / "总计 Xkm") must match distance_km
    for m in re.finditer(r"(?:总量|总计)\s*(?:约\s*)?(\d+(?:\.\d+)?)\s*km", desc):
        stated = float(m.group(1))
        assert abs(stated - dist) <= 0.1, (
            f"[{ctx}] desc stated total {stated}km != distance_km {dist}km in {title!r}: {desc!r}"
        )

    # 3. Title distance badge "(... · Xkm)" or "(... - Xkm)" must match distance_km
    m_title = re.search(r"[·\-]\s*(\d+(?:\.\d+)?)\s*km\)", title)
    if m_title and day.get("workout_type") != "race":
        t_km = float(m_title.group(1))
        assert abs(t_km - dist) <= 0.1, (
            f"[{ctx}] title badge {t_km}km != distance_km {dist}km in {title!r}"
        )

    # 4. Structured warmup + main + recovery + cooldown segments must sum to distance_km
    seg_sum = _parse_segment_sum_km(desc)
    if seg_sum is not None:
        assert abs(seg_sum - dist) <= 0.3, (
            f"[{ctx}] parsed segments {seg_sum}km != distance_km {dist}km in {title!r}: {desc!r}"
        )


def test_screenshot_taper_sharpening_3x1600_matches_total():
    """
    Regression test for the exact user screenshot scenario:
    high weekly target (90km) + taper week 3x1600m @ 4:00/km must NOT show 14.2km.
    """
    today = date.today()
    monday = today - timedelta(days=today.weekday())
    plan = generate_fallback_training_plan(
        athlete_name="回归跑者",
        goal_type="race_prep",
        target_race_name="上海马拉松",
        target_time_str="2:48:00",
        race_category="marathon",
        maintenance_focus=None,
        weeks_count=6,
        days_per_week=5,
        start_monday=monday,
        vdot=60.0,
        pb_marathon_sec=10080,
        max_long_run_18m_km=32.0,
        age=35,
        scheduled_races=None,
        user_weekly_target=90.0,
    )
    w5 = plan["weeks"][4]  # Stage 6 taper week (weeks_count=6 -> w_idx=5)
    thu = w5["days"][3]
    assert "赛前减量专项锐化跑" in thu["title"]
    assert "3 × 1600m @ MP · 9.5km" in thu["title"]
    assert thu["distance_km"] == 9.5
    assert "热身 2km" in thu["description"]
    assert "约 0.7km" in thu["description"]
    assert "冷身 2km" in thu["description"]
    assert "总计 9.5km" in thu["description"]
    _assert_day_consistent(thu, ctx="screenshot_regression")
    assert w5["weekly_mileage_km"] == round(sum(d["distance_km"] for d in w5["days"]), 1)


def test_personal_plan_full_matrix_distance_consistency():
    """
    Audit generate_fallback_training_plan across weekly targets, VDOTs, durations,
    frequencies, and road / trail / vo2max modes.
    """
    today = date.today()
    monday = today - timedelta(days=today.weekday())
    configs = [
        ("race_prep", "marathon", None, "上海马拉松"),
        ("race_prep", "trail", None, "崇礼50公里越野"),
        ("fitness_maintenance", "road", "vo2max_speed", "体能进阶"),
        ("fitness_maintenance", "road", "aerobic_base", "体能进阶"),
    ]
    for goal_type, race_cat, focus, race_name in configs:
        for weekly_tgt in (25.0, 42.0, 60.0, 90.0):
            for vdot in (38.0, 48.0, 60.0):
                for weeks_cnt in (4, 6, 8, 12):
                    for days_pw in (3, 4, 5, 6):
                        plan = generate_fallback_training_plan(
                            athlete_name="矩阵跑者",
                            goal_type=goal_type,
                            target_race_name=race_name,
                            target_time_str="3:30:00",
                            race_category=race_cat,
                            maintenance_focus=focus,
                            weeks_count=weeks_cnt,
                            days_per_week=days_pw,
                            start_monday=monday,
                            vdot=vdot,
                            pb_marathon_sec=12600,
                            max_long_run_18m_km=28.0,
                            age=38,
                            scheduled_races=None,
                            user_weekly_target=weekly_tgt,
                        )
                        for wk in plan["weeks"]:
                            sum_days = round(sum(d["distance_km"] for d in wk["days"]), 1)
                            assert wk["weekly_mileage_km"] == sum_days, (
                                f"Week mileage {wk['weekly_mileage_km']} != sum(days) {sum_days}"
                            )
                            for day in wk["days"]:
                                _assert_day_consistent(
                                    day,
                                    ctx=f"{race_cat}/{focus}/tgt={weekly_tgt}/vdot={vdot}/w{wk['week_index']}/{day['day_of_week']}",
                                )


def test_group_template_canova_progression_distance_consistency():
    """
    Audit build_template_week_day across road (standard + beginner), taper, and trail templates
    and verify LocalStore.assign_template_to_athletes reconciles weekly mileage cleanly.
    """
    templates = LocalStore.get_coach_training_templates()
    target_ids = {"group_b_sub330", "group_d_base", "group_e_taper", "group_trail_ultra"}
    selected = [t for t in templates if t.get("id") in target_ids]
    assert len(selected) == len(target_ids)

    for tpl in selected:
        base_days = tpl["days_template"]
        for st in range(8):
            for rnd in (0, 1):
                for dist_km in (7.0, 11.0, 16.0, 20.0):
                    for d_i, src_d in enumerate(base_days):
                        variant = build_template_week_day(
                            tpl=tpl,
                            src_d=src_d,
                            d_i=d_i,
                            base_days=base_days,
                            stage_idx=st,
                            rnd=rnd,
                            dist_km=dist_km,
                        )
                        if not variant:
                            continue
                        effective_dist = (
                            float(variant["distance_km"])
                            if variant.get("distance_km") is not None
                            else dist_km
                        )
                        merged_day = {
                            **src_d,
                            **variant,
                            "distance_km": effective_dist,
                        }
                        _assert_day_consistent(
                            merged_day,
                            ctx=f"{tpl['id']}/st={st}/rnd={rnd}/d={d_i}/km={dist_km}",
                        )

    # Verify preview_only assignment applies variant distance_km and sums weekly_mileage_km
    uid = "u_test_tpl_dist_consistency"
    LocalStore.upsert_profile(uid, {"display_name": "模版一致跑者", "vo2max": 54.0})
    for tpl_id in ("group_b_sub330", "group_e_taper", "group_trail_ultra"):
        res = LocalStore.assign_template_to_athletes(
            template_id=tpl_id,
            user_ids=[uid],
            operator_uid=uid,
            weeks_count=8,
            volume_scale=1.2,
            preview_only=True,
            canova_progression=True,
        )
        assert res["assigned_count"] == 1
        plan = res["assigned_plans"][0]["plan"]
        for wk in plan["schedule_data"]["weeks"]:
            sum_days = round(sum(float(d["distance_km"] or 0) for d in wk["days"]), 1)
            assert wk["weekly_mileage_km"] == sum_days
            for day in wk["days"]:
                _assert_day_consistent(day, ctx=f"assign:{tpl_id}/w{wk['week_index']}/{day['day_of_week']}")
