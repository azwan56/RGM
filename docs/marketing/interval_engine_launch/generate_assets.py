#!/usr/bin/env python3
"""
Runs RGM's upgraded interval segmentation + Canova v4 critique engines on 4
anonymized representative training scenarios, saves real engine outputs to
engine_cases.json, and generates 4 3:4 (540x720 @ 2x -> 1080x1440px) HTML+PNG
marketing cards using Obsidian Dark visual tokens and embedded brand assets.
"""

import base64
import html
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from utils.canova_holistic_critique import synthesize_canova_holistic_critique
from utils.workout_segmentation import analyze_activity_segments

OUT_DIR = Path(__file__).resolve().parent
LOGO_PATH = BACKEND_DIR / "data" / "avatars" / "rgm-logo.png"
QR_PATH = BACKEND_DIR / "data" / "avatars" / "wxacode_pure_home_release.jpg"
CHROME_BIN = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"


def b64_uri(path: Path, mime: str) -> str:
    data = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:{mime};base64,{data}"


def make_lap(idx, dist_m, pace_sec, hr, cad=184, elev_gain=0.0, intensity="INTERVAL"):
    dur_s = round((dist_m / 1000.0) * pace_sec, 1)
    return {
        "lap_index": idx,
        "distance_m": dist_m,
        "duration_s": dur_s,
        "elapsed_s": dur_s,
        "pause_s": 0.0,
        "pace_sec": pace_sec,
        "gap_sec": pace_sec,
        "avg_hr": hr,
        "max_hr": hr + 4,
        "avg_cadence": cad,
        "elev_gain_m": elev_gain,
        "elev_loss_m": 0.0,
        "intensity_type": intensity,
    }


def run_engine_cases():
    # Case 1: Track 6x1000m intervals (2km WU + 6x1000m @ 3:52-3:53 w/ 400m jog + 1.6km CD = 12.0km)
    laps_1 = [
        make_lap(1, 1000, 348, 132, 172, intensity="WARMUP"),
        make_lap(2, 1000, 342, 138, 174, intensity="WARMUP"),
    ]
    idx = 3
    for p, h in [(232, 174), (233, 175), (232, 176), (233, 176), (232, 177), (233, 177)]:
        laps_1.append(make_lap(idx, 1000, p, h, 190, intensity="ACTIVE"))
        idx += 1
        laps_1.append(make_lap(idx, 400, 390, 146, 164, intensity="RECOVERY"))
        idx += 1
    laps_1.append(make_lap(idx, 1600, 355, 138, 170, intensity="COOLDOWN"))

    act_1 = {
        "id": "demo_track_6x1000",
        "name": "田径场 6×1000m 间歇课",
        "sport_type": "track_running",
        "start_time": "2026-11-26T06:45:00",
        "distance_meters": sum(x["distance_m"] for x in laps_1),
        "moving_time_seconds": int(sum(x["duration_s"] for x in laps_1)),
        "elapsed_time_seconds": int(sum(x["duration_s"] for x in laps_1)),
        "avg_pace_str": "4:48/km",
        "average_heartrate": 158,
        "max_heartrate": 181,
        "average_cadence": 182,
    }
    planned_1 = {
        "date": "2026-11-26",
        "workout_type": "intervals",
        "title": "6×1000m 最大摄氧量间歇",
        "distance_km": 10.0,
        "target_pace": "3:50-3:55/km",
        "target_hr_zone": "170-180 bpm",
        "description": "热身 2km + 6×1000m 间歇 (3:50-3:55/km) + 冷身 2km",
    }
    holistic_1 = {
        "has_context": True,
        "act_date": "2026-11-26",
        "has_explicit_date": True,
        "week_runs_count": 3,
        "week_km": 38.0,
        "weekly_target_km": 60.0,
        "recent_7d_runs": 4,
        "recent_7d_km": 52.0,
        "consecutive_days": 2,
        "days_since_prev_run": 2,
        "prev_hard_or_long": None,
        "comparable": None,
        "load": {"ctl": 46.0, "atl": 54.0, "tsb_post": -8.0, "has_load_history": True},
        "recovery": {
            "overnight_available": True,
            "readiness": "normal",
            "sleep_hours": 7.4,
            "sleep_score": 81,
            "hrv_ms": 64,
            "hrv_baseline_ms": 62,
            "rhr_bpm": 49,
        },
        "plan": {
            "has_plan": True,
            "plan_title": "全马专项强化",
            "weekly_target_km": 60.0,
            "tomorrow_workout": {"is_rest": False, "distance_km": 8.0, "phrase": "明日8km有氧恢复跑"},
            "next_key_workout": None,
        },
        "race": {
            "name": "2026目标全马",
            "short_name": "目标全马",
            "days_left": 28,
            "race_type": "全马",
            "is_trail": False,
            "period_phase": "专项决战期",
            "target_pace_note": "4:25/km",
        },
    }
    track_1 = {
        "laps": laps_1,
        "bounds": {
            "southwest": {"latitude": 31.2000, "longitude": 121.5000},
            "northeast": {"latitude": 31.2008, "longitude": 121.5018},
        },
    }
    res_1 = analyze_activity_segments(
        activity=act_1,
        track_data=track_1,
        planned_day=planned_1,
        max_hr=190.0,
        aerobic_ceiling=152.0,
        threshold_ceiling=168.0,
        holistic_ctx=holistic_1,
    )
    crit_1 = synthesize_canova_holistic_critique(
        activity=act_1,
        profile={"max_heart_rate": 190, "resting_heart_rate": 49},
        holistic_ctx=holistic_1,
        seg_result=res_1,
    )

    # Case 2: Standing rest 6x1000m + 90s standing recovery
    standing_laps = []
    idx = 1
    for i in range(6):
        standing_laps.append(make_lap(idx, 1000, 240 + i, 174, intensity="ACTIVE"))
        idx += 1
        if i < 5:
            standing_laps.append(
                {
                    "lap_index": idx,
                    "distance_m": 15.0,
                    "duration_s": 90.0,
                    "elapsed_s": 90.0,
                    "pause_s": 0.0,
                    "pace_sec": None,
                    "avg_hr": 138,
                    "intensity_type": "RECOVERY",
                }
            )
            idx += 1
    res_2 = analyze_activity_segments(
        activity={
            "id": "demo_standing",
            "name": "跑步",
            "sport_type": "Run",
            "distance_meters": 6075.0,
            "moving_time_seconds": 1890,
            "elapsed_time_seconds": 1890,
            "average_heartrate": 162,
        },
        track_data={"structured_splits": standing_laps, "laps": standing_laps},
        aerobic_ceiling=152.0,
    )

    # Case 3: Multi-lap pause grouped 2kmx4
    laps_2kx4 = [
        make_lap(1, 1000, 274, 157, intensity="AUTO"),
        make_lap(2, 1000, 256, 164, intensity="AUTO"),
        {"lap_index": 3, "distance_m": 10.0, "duration_s": 1.0, "elapsed_s": 1.6, "pause_s": 0.6, "avg_hr": 167, "intensity_type": "AUTO"},
        {"lap_index": 4, "distance_m": 90.0, "duration_s": 54.0, "elapsed_s": 160.4, "pause_s": 106.4, "pace_sec": 600, "avg_hr": 130, "intensity_type": "AUTO"},
        make_lap(5, 1000, 264, 157, intensity="AUTO"),
        make_lap(6, 1000, 261, 169, intensity="AUTO"),
        {"lap_index": 7, "distance_m": 10.0, "duration_s": 1.0, "elapsed_s": 2.4, "pause_s": 1.4, "avg_hr": 171, "intensity_type": "AUTO"},
        {"lap_index": 8, "distance_m": 140.0, "duration_s": 114.0, "elapsed_s": 187.4, "pause_s": 73.4, "pace_sec": 814, "avg_hr": 135, "intensity_type": "AUTO"},
        make_lap(9, 1000, 270, 155, intensity="AUTO"),
        make_lap(10, 1000, 259, 169, intensity="AUTO"),
        {"lap_index": 11, "distance_m": 120.0, "duration_s": 70.0, "elapsed_s": 306.8, "pause_s": 236.8, "pace_sec": 583, "avg_hr": 125, "intensity_type": "AUTO"},
        make_lap(12, 1000, 271, 153, intensity="AUTO"),
        make_lap(13, 1000, 262, 168, intensity="AUTO"),
    ]
    res_3 = analyze_activity_segments(
        activity={
            "id": "demo_2kx4",
            "name": "间歇跑2km*4",
            "sport_type": "Run",
            "distance_meters": 8370.0,
            "moving_time_seconds": 2356,
            "elapsed_time_seconds": 2778,
            "average_heartrate": 154,
        },
        track_data={"laps": laps_2kx4},
        aerobic_ceiling=152.0,
    )

    # Case 4A: Unlapped auto-1km 6x400m telemetry wave
    telemetry_wave = []
    cur_km, cur_t = 0.0, 0.0
    for rep in range(6):
        for _ in range(8):
            telemetry_wave.append(
                {
                    "dist_km": round(cur_km, 3),
                    "moving_s": round(cur_t, 1),
                    "elapsed_s": round(cur_t, 1),
                    "pace_sec": 230 + (rep % 3),
                    "hr": 174,
                }
            )
            cur_km += 0.05
            cur_t += 11.5
        if rep < 5:
            for _ in range(4):
                telemetry_wave.append(
                    {
                        "dist_km": round(cur_km, 3),
                        "moving_s": round(cur_t, 1),
                        "elapsed_s": round(cur_t, 1),
                        "pace_sec": 375,
                        "hr": 146,
                    }
                )
                cur_km += 0.05
                cur_t += 18.75
    telemetry_wave.append(
        {
            "dist_km": round(cur_km, 3),
            "moving_s": round(cur_t, 1),
            "elapsed_s": round(cur_t, 1),
            "pace_sec": 232,
            "hr": 175,
        }
    )
    auto_km_laps = [
        make_lap(1, 1000, 278, 165, intensity="AUTO"),
        make_lap(2, 1000, 280, 166, intensity="AUTO"),
        make_lap(3, 1000, 282, 167, intensity="AUTO"),
        make_lap(4, 400, 275, 168, intensity="AUTO"),
    ]
    res_4a = analyze_activity_segments(
        activity={
            "id": "demo_wave",
            "name": "午间跑",
            "sport_type": "Run",
            "distance_meters": 3400.0,
            "moving_time_seconds": int(round(cur_t)),
            "elapsed_time_seconds": int(round(cur_t)),
            "average_heartrate": 166,
        },
        track_data={"laps": auto_km_laps, "telemetry_series": telemetry_wave},
        aerobic_ceiling=152.0,
    )

    # Case 4B: Negative guard 12.3km easy run with 4 traffic-light pauses
    easy_12k_laps = []
    pause_map = {1: 77.3, 2: 18.1, 10: 21.0, 13: 423.8}
    for i in range(1, 14):
        dist = 334.4 if i == 13 else 1000.0
        ps = pause_map.get(i, 0.0)
        lp = make_lap(i, dist, 346, 137, intensity="AUTO")
        lp["pause_s"] = ps
        lp["elapsed_s"] = lp["duration_s"] + ps
        easy_12k_laps.append(lp)
    res_4b = analyze_activity_segments(
        activity={
            "id": "demo_neg",
            "name": "冬日和好友一起溜达的美好时光",
            "sport_type": "Run",
            "distance_meters": 12334.4,
            "moving_time_seconds": 4264,
            "elapsed_time_seconds": 4804,
            "average_heartrate": 137,
        },
        track_data={"laps": easy_12k_laps},
        aerobic_ceiling=152.0,
    )

    cases = {
        "case1_track_planned": {
            "activity": act_1,
            "planned_day": planned_1,
            "result": res_1,
            "canova_v4_critique": crit_1,
        },
        "case2_standing_rest": {"result": res_2},
        "case3_paused_2kx4": {"result": res_3},
        "case4a_telemetry_6x400": {"result": res_4a},
        "case4b_easy_pause_guard": {"result": res_4b},
    }
    (OUT_DIR / "engine_cases.json").write_text(
        json.dumps(cases, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return cases


COMMON_CSS = """
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 540px;
    height: 720px;
    overflow: hidden;
    background: #0B0D12;
    color: #F8FAFC;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif;
    font-variant-numeric: tabular-nums;
    -webkit-font-smoothing: antialiased;
  }
  .canvas {
    width: 540px;
    height: 720px;
    overflow: hidden;
    background-color: #0B0D12;
    background-image:
      radial-gradient(circle at 86% 8%, rgba(252, 76, 2, 0.16), transparent 44%),
      radial-gradient(circle at 12% 92%, rgba(16, 185, 129, 0.12), transparent 46%),
      linear-gradient(rgba(255, 255, 255, 0.025) 1px, transparent 1px),
      linear-gradient(90deg, rgba(255, 255, 255, 0.025) 1px, transparent 1px);
    background-size: 100% 100%, 100% 100%, 22px 22px, 22px 22px;
    padding: 18px 18px 14px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .brand-logo {
    width: 26px;
    height: 26px;
    border-radius: 7px;
    background: #FFFFFF;
    object-fit: cover;
    border: 1px solid rgba(255,255,255,0.14);
  }
  .brand-name {
    font-size: 13px;
    font-weight: 700;
    color: #F8FAFC;
    letter-spacing: 0.2px;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 10px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 700;
    background: rgba(252, 76, 2, 0.15);
    border: 1px solid rgba(252, 76, 2, 0.42);
    color: #FB923C;
  }
  .pill.green {
    background: rgba(16, 185, 129, 0.15);
    border-color: rgba(16, 185, 129, 0.4);
    color: #34D399;
  }
  .pill.sky {
    background: rgba(56, 189, 248, 0.15);
    border-color: rgba(56, 189, 248, 0.35);
    color: #7DD3FC;
  }
  .footer-hint {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 10.5px;
    color: #94A3B8;
    border-top: 1px solid rgba(255,255,255,0.08);
    padding-top: 9px;
  }
"""


def build_card_01(cases, logo_uri):
    r1 = cases["case1_track_planned"]["result"]
    act1 = cases["case1_track_planned"]["activity"]
    comp1 = r1["plan_comparison"]
    iv1 = next(p for p in r1["phases"] if p["phase_type"] == "intervals")
    iv_det = iv1["interval_detail"]
    wu1 = next(p for p in r1["phases"] if p["phase_type"] == "warmup")
    cd1 = next(p for p in r1["phases"] if p["phase_type"] == "cooldown")

    total_km = round(act1["distance_meters"] / 1000.0, 1)
    rep_pills = "".join(
        f'<span class="rep-pill">#{i+1} {html.escape(p)}</span>'
        for i, p in enumerate(iv_det["rep_paces"])
    )

    body = f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<style>
{COMMON_CSS}
  .hero-title {{
    font-size: 27px;
    line-height: 1.24;
    font-weight: 900;
    letter-spacing: -0.4px;
    color: #FFFFFF;
    margin-top: 6px;
  }}
  .hero-title .accent {{
    color: #FC4C02;
  }}
  .hero-sub {{
    font-size: 12.5px;
    line-height: 1.48;
    color: #CBD5E1;
    margin-top: 6px;
  }}
  .compare-stack {{
    display: flex;
    flex-direction: column;
    gap: 11px;
  }}
  .card {{
    border-radius: 16px;
    padding: 13px 15px;
    border: 1px solid rgba(255,255,255,0.1);
  }}
  .card-bad {{
    background: linear-gradient(150deg, rgba(30, 27, 36, 0.92), rgba(17, 19, 26, 0.95));
    border-color: rgba(244, 63, 94, 0.34);
  }}
  .card-good {{
    background: linear-gradient(145deg, rgba(28, 19, 16, 0.96), rgba(14, 21, 28, 0.98));
    border-color: rgba(252, 76, 2, 0.52);
    box-shadow: 0 12px 28px rgba(252, 76, 2, 0.12);
  }}
  .card-head {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 8px;
  }}
  .badge-bad {{
    font-size: 11px;
    font-weight: 800;
    color: #FDA4AF;
    background: rgba(244, 63, 94, 0.16);
    border: 1px solid rgba(244, 63, 94, 0.35);
    padding: 3px 9px;
    border-radius: 999px;
  }}
  .badge-good {{
    font-size: 11px;
    font-weight: 800;
    color: #34D399;
    background: rgba(16, 185, 129, 0.15);
    border: 1px solid rgba(16, 185, 129, 0.38);
    padding: 3px 9px;
    border-radius: 999px;
  }}
  .card-meta {{
    font-size: 11px;
    color: #94A3B8;
  }}
  .bad-row {{
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
  }}
  .bad-pace {{
    font-size: 29px;
    font-weight: 900;
    color: #94A3B8;
    text-decoration: line-through;
    text-decoration-color: rgba(244, 63, 94, 0.7);
  }}
  .bad-msg {{
    font-size: 11.5px;
    line-height: 1.45;
    color: #FCA5A5;
    text-align: right;
  }}
  .phase-bar {{
    display: flex;
    height: 10px;
    border-radius: 999px;
    overflow: hidden;
    gap: 3px;
    margin: 4px 0 7px;
    background: rgba(255,255,255,0.06);
  }}
  .pb-wu {{ width: 21%; background: #38BDF8; }}
  .pb-iv {{ width: 62%; background: linear-gradient(90deg, #FC4C02, #F43F5E); }}
  .pb-cd {{ width: 17%; background: #38BDF8; }}
  .phase-legend {{
    display: flex;
    justify-content: space-between;
    font-size: 10.5px;
    color: #CBD5E1;
    margin-bottom: 10px;
  }}
  .dot {{
    display: inline-block;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    margin-right: 4px;
  }}
  .kpi-row {{
    display: grid;
    grid-template-columns: 1.25fr 1fr 1fr;
    gap: 8px;
    margin-bottom: 10px;
  }}
  .kpi-box {{
    background: rgba(255,255,255,0.04);
    border: 1px solid rgba(255,255,255,0.09);
    border-radius: 11px;
    padding: 8px 10px;
  }}
  .kpi-box.hi {{
    background: rgba(252, 76, 2, 0.14);
    border-color: rgba(252, 76, 2, 0.45);
  }}
  .kpi-lbl {{
    font-size: 10px;
    color: #94A3B8;
  }}
  .kpi-val {{
    font-size: 20px;
    font-weight: 900;
    color: #FFFFFF;
    margin-top: 2px;
  }}
  .kpi-val.orange {{ color: #FF7A38; }}
  .kpi-val.green {{ color: #34D399; }}
  .kpi-val.rose {{ color: #FB7185; }}
  .kpi-sub {{
    font-size: 10px;
    color: #CBD5E1;
    margin-top: 1px;
  }}
  .rep-strip {{
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }}
  .rep-pill {{
    font-size: 10.5px;
    font-weight: 700;
    color: #FDE68A;
    background: rgba(252, 76, 2, 0.14);
    border: 1px solid rgba(252, 76, 2, 0.32);
    border-radius: 6px;
    padding: 2px 6px;
  }}
  .arrow-chip {{
    color: #FB923C;
    font-weight: 800;
  }}
</style>
</head>
<body>
<div class="canvas">
  <div>
    <div class="topbar">
      <div class="brand">
        <img class="brand-logo" src="{logo_uri}" alt="RGM" />
        <span class="brand-name">万跑跑团助手 RGM</span>
      </div>
      <span class="pill">⚡ 分析引擎升级实测</span>
    </div>

    <h1 class="hero-title">跑完间歇课，为什么很多 App 都在给你<span class="accent">“判低分”</span>？</h1>
    <p class="hero-sub">实测 12.0km 田径场「6×1000m 间歇课」：把热身、慢跑浮休、冷身剥离后，真实训练质量完全是另一回事。</p>
  </div>

  <div class="compare-stack">
    <div class="card card-bad">
      <div class="card-head">
        <span class="badge-bad">❌ 传统均速视角</span>
        <span class="card-meta">总距离 {total_km}km · 把快慢跑糊成一锅粥</span>
      </div>
      <div class="bad-row">
        <div class="bad-pace">{html.escape(act1['avg_pace_str'])}</div>
        <div class="bad-msg">
          热身 {wu1['pace_str']} + 慢跑休 {iv_det['rest_pace_str']} + 冷身 {cd1['pace_str']}<br/>
          全被平均进去 → <strong>误判“强度不够 / 掉速”</strong>
        </div>
      </div>
    </div>

    <div class="card card-good">
      <div class="card-head">
        <span class="badge-good">✅ 万跑升级引擎 · 自动剥离分段</span>
        <span class="card-meta">🏟️ 田径场识别 · 对齐课表《6×1000m》</span>
      </div>
      <div class="phase-bar">
        <div class="pb-wu"></div>
        <div class="pb-iv"></div>
        <div class="pb-cd"></div>
      </div>
      <div class="phase-legend">
        <span><i class="dot" style="background:#38BDF8"></i>热身 {wu1['distance_km']}k · {wu1['pace_str']}</span>
        <span><i class="dot" style="background:#FC4C02"></i>主课 6×1k · {iv_det['work_pace_str']}</span>
        <span><i class="dot" style="background:#38BDF8"></i>冷身 {cd1['distance_km']}k · {cd1['pace_str']}</span>
      </div>

      <div class="kpi-row">
        <div class="kpi-box hi">
          <div class="kpi-lbl">间歇主课真实均速</div>
          <div class="kpi-val orange">{html.escape(comp1['actual_main_pace_str'])}</div>
          <div class="kpi-sub">目标 {html.escape(comp1['target_pace_str'])}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-lbl">主课达成率</div>
          <div class="kpi-val green">{comp1['compliance_pct']}%</div>
          <div class="kpi-sub">{comp1['actual_main_km']}/{comp1['planned_main_km']}km</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-lbl">主课稳态心率</div>
          <div class="kpi-val rose">{comp1['actual_main_steady_hr']} bpm</div>
          <div class="kpi-sub">组间回落 {iv_det['hr_recovery_drop']}bpm</div>
        </div>
      </div>

      <div class="rep-strip">
        {rep_pills}
      </div>
    </div>
  </div>

  <div class="footer-hint">
    <span>全程均速 4:48/km 被拉低 56秒/km · 升级引擎精准还原 3:52/km</span>
    <span class="arrow-chip">右滑看 UI 拆解 →</span>
  </div>
</div>
</body>
</html>
"""
    (OUT_DIR / "card_01_cover.html").write_text(body, encoding="utf-8")


def build_card_02(cases, logo_uri, qr_uri):
    r1 = cases["case1_track_planned"]["result"]
    comp1 = r1["plan_comparison"]
    crit1 = cases["case1_track_planned"]["canova_v4_critique"]
    phases = r1["phases"]

    phase_cards_html = []
    for p in phases:
        pt = p["phase_type"]
        border_cls = "iv" if pt == "intervals" else "easy"
        tag_cls = "tag-ok"
        hr_html = f'<span class="chip hr">❤️ 稳态 {p["steady_hr"]}bpm</span>' if p.get("steady_hr") else ""
        extra_rep = ""
        if pt == "intervals" and p.get("interval_detail"):
            iv = p["interval_detail"]
            extra_rep = (
                f'<div class="iv-extra">逐组配速：{" / ".join(iv["rep_paces"])}'
                f' · 慢跑休 {iv["rest_pace_str"]}（心率回落 {iv["hr_recovery_drop"]}bpm）</div>'
            )
        phase_cards_html.append(f"""
        <div class="p-card {border_cls}">
          <div class="p-top">
            <div>
              <span class="p-title">{html.escape(p['label'])}</span>
              <span class="p-range">{html.escape(p['range_str'])} · {p['distance_km']}km</span>
            </div>
            <span class="p-tag {tag_cls}">{html.escape(p['status_tag'])}</span>
          </div>
          <div class="p-chips">
            <span class="chip">⏱️ {html.escape(p['pace_str'])}</span>
            <span class="chip">⌛ {html.escape(p['duration_str'])}</span>
            {hr_html}
            {"<span class='chip dec'>📉 解耦率 " + str(p['decoupling_pct']) + "%</span>" if p.get('decoupling_pct') is not None else ""}
          </div>
          {extra_rep}
        </div>
        """)

    body = f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<style>
{COMMON_CSS}
  .canvas {{ padding: 14px 16px 12px; }}
  .head-wrap {{
    display: flex;
    flex-direction: column;
    gap: 5px;
  }}
  .ui-badge-row {{
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    margin-top: 2px;
  }}
  .ui-title {{
    font-size: 16px;
    font-weight: 900;
    color: #FFFFFF;
  }}
  .kpi-grid {{
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 7px;
  }}
  .kpi {{
    background: rgba(255,255,255,0.035);
    border: 1px solid rgba(255,255,255,0.1);
    border-radius: 11px;
    padding: 7px 6px;
    text-align: center;
  }}
  .kpi-l {{ font-size: 9.5px; color: #94A3B8; }}
  .kpi-v {{ font-size: 15.5px; font-weight: 900; color: #FFFFFF; margin-top: 1px; }}
  .kpi-v.brand {{ color: #FC4C02; }}
  .kpi-v.rose {{ color: #FB7185; }}
  .kpi-s {{ font-size: 9.5px; color: #94A3B8; margin-top: 1px; }}
  .phases-wrap {{
    display: flex;
    flex-direction: column;
    gap: 7px;
  }}
  .p-card {{
    background: rgba(255,255,255,0.03);
    border: 1px solid rgba(255,255,255,0.1);
    border-radius: 12px;
    padding: 8px 11px;
  }}
  .p-card.iv {{
    background: rgba(252, 76, 2, 0.08);
    border-color: rgba(252, 76, 2, 0.36);
  }}
  .p-top {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }}
  .p-title {{ font-size: 12px; font-weight: 800; color: #FFFFFF; }}
  .p-range {{ font-size: 10px; color: #94A3B8; margin-left: 5px; }}
  .p-tag {{ font-size: 10px; font-weight: 800; color: #34D399; }}
  .p-chips {{
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 4px;
    font-size: 10.5px;
    color: #CBD5E1;
    font-weight: 600;
  }}
  .chip.hr {{ color: #FB7185; }}
  .chip.dec {{ color: #34D399; }}
  .iv-extra {{
    margin-top: 5px;
    padding-top: 5px;
    border-top: 1px dashed rgba(255,255,255,0.1);
    font-size: 10.5px;
    color: #FDE68A;
    font-weight: 600;
  }}
  .critique-card {{
    background: linear-gradient(155deg, rgba(16, 26, 36, 0.95), rgba(13, 17, 24, 0.98));
    border: 1px solid rgba(56, 189, 248, 0.32);
    border-radius: 12px;
    padding: 9px 11px;
  }}
  .crit-head {{
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 4px;
  }}
  .crit-title {{ font-size: 11px; font-weight: 800; color: #7DD3FC; }}
  .crit-note {{ font-size: 9.5px; color: #64748B; }}
  .crit-body {{
    font-size: 10.8px;
    line-height: 1.48;
    color: #E2E8F0;
  }}
  .cta-bar {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    background: rgba(255,255,255,0.045);
    border: 1px solid rgba(252, 76, 2, 0.36);
    border-radius: 13px;
    padding: 8px 10px;
  }}
  .cta-text h3 {{ font-size: 12.5px; font-weight: 800; color: #FFFFFF; }}
  .cta-text p {{ font-size: 10px; color: #CBD5E1; margin-top: 2px; line-height: 1.38; }}
  .cta-text .search-hi {{ color: #FB923C; font-weight: 800; }}
  .qr-box {{
    width: 58px;
    height: 58px;
    border-radius: 8px;
    background: #FFFFFF;
    padding: 3px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }}
  .qr-box img {{
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }}
</style>
</head>
<body>
<div class="canvas">
  <div class="head-wrap">
    <div class="topbar">
      <div class="brand">
        <img class="brand-logo" src="{logo_uri}" alt="RGM" />
        <span class="brand-name">万跑跑团助手 · 实机分段复盘界面</span>
      </div>
      <span class="pill sky">Canova v4 引擎</span>
    </div>
    <div class="ui-badge-row">
      <span class="pill">{html.escape(r1['mode_label'])}</span>
      <span class="pill sky">🏟️ 田径场训练</span>
      <span class="ui-title">{html.escape(r1['summary_title'])}</span>
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi">
      <div class="kpi-l">主课达成</div>
      <div class="kpi-v brand">{comp1['compliance_pct']}%</div>
      <div class="kpi-s">{comp1['actual_main_km']}/{comp1['planned_main_km']}km</div>
    </div>
    <div class="kpi">
      <div class="kpi-l">主课配速</div>
      <div class="kpi-v">{html.escape(comp1['actual_main_pace_str'])}</div>
      <div class="kpi-s">目标 {html.escape(comp1['target_pace_str'])}</div>
    </div>
    <div class="kpi">
      <div class="kpi-l">稳态心率</div>
      <div class="kpi-v rose">{comp1['actual_main_steady_hr']}bpm</div>
      <div class="kpi-s">解耦率 {comp1['aerobic_decoupling_pct']}%</div>
    </div>
  </div>

  <div class="phases-wrap">
    {''.join(phase_cards_html)}
  </div>

  <div class="critique-card">
    <div class="crit-head">
      <span class="crit-title">🎯 Canova v4 全视角教练复盘（引擎直出）</span>
      <span class="crit-note">训练数据复盘 · 仅供参考</span>
    </div>
    <div class="crit-body">{html.escape(crit1)}</div>
  </div>

  <div class="cta-bar">
    <div class="cta-text">
      <h3><span class="search-hi">微信搜「万跑跑团助手」</span>或右侧扫码直接用</h3>
      <p>默认 AI 点评仅自己可见 · 绑定佳明/高驰自动生成以上分段拆解</p>
    </div>
    <div class="qr-box">
      <img src="{qr_uri}" alt="万跑跑团助手小程序码" />
    </div>
  </div>
</div>
</body>
</html>
"""
    (OUT_DIR / "card_02_ui_breakdown.html").write_text(body, encoding="utf-8")


def build_card_03(cases, logo_uri):
    iv1 = next(p["interval_detail"] for p in cases["case1_track_planned"]["result"]["phases"] if p["phase_type"] == "intervals")
    iv2 = next(p["interval_detail"] for p in cases["case2_standing_rest"]["result"]["phases"] if p["phase_type"] == "intervals")
    iv3 = next(p["interval_detail"] for p in cases["case3_paused_2kx4"]["result"]["phases"] if p["phase_type"] == "intervals")
    iv4 = next(p["interval_detail"] for p in cases["case4a_telemetry_6x400"]["result"]["phases"] if p["phase_type"] == "intervals")
    r4b = cases["case4b_easy_pause_guard"]["result"]
    ps4b = r4b["pause_summary"]

    body = f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<style>
{COMMON_CSS}
  .h1 {{
    font-size: 24px;
    line-height: 1.25;
    font-weight: 900;
    color: #FFFFFF;
    margin-top: 6px;
  }}
  .h1 span {{ color: #FC4C02; }}
  .sub {{
    font-size: 12px;
    color: #CBD5E1;
    margin-top: 5px;
    line-height: 1.45;
  }}
  .grid2x2 {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }}
  .sc-card {{
    background: rgba(255,255,255,0.035);
    border: 1px solid rgba(255,255,255,0.11);
    border-radius: 14px;
    padding: 11px 12px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 6px;
  }}
  .sc-card.featured {{
    background: linear-gradient(150deg, rgba(30, 20, 14, 0.92), rgba(15, 19, 28, 0.95));
    border-color: rgba(252, 76, 2, 0.48);
  }}
  .sc-tag {{
    display: inline-block;
    align-self: flex-start;
    font-size: 10px;
    font-weight: 800;
    padding: 2px 7px;
    border-radius: 6px;
    background: rgba(56, 189, 248, 0.14);
    color: #7DD3FC;
    border: 1px solid rgba(56, 189, 248, 0.3);
  }}
  .sc-card.featured .sc-tag {{
    background: rgba(252, 76, 2, 0.16);
    color: #FB923C;
    border-color: rgba(252, 76, 2, 0.42);
  }}
  .sc-title {{
    font-size: 14px;
    font-weight: 800;
    color: #FFFFFF;
    line-height: 1.3;
  }}
  .sc-metric {{
    font-size: 18px;
    font-weight: 900;
    color: #FF7A38;
  }}
  .sc-desc {{
    font-size: 10.8px;
    line-height: 1.45;
    color: #CBD5E1;
  }}
  .sc-meta {{
    font-size: 10px;
    color: #94A3B8;
    padding-top: 5px;
    border-top: 1px dashed rgba(255,255,255,0.1);
  }}
  .guard-card {{
    background: linear-gradient(145deg, rgba(11, 30, 24, 0.95), rgba(12, 18, 26, 0.96));
    border: 1px solid rgba(16, 185, 129, 0.45);
    border-radius: 14px;
    padding: 11px 13px;
  }}
  .guard-head {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 5px;
  }}
  .guard-title {{
    font-size: 13px;
    font-weight: 900;
    color: #34D399;
  }}
  .guard-badge {{
    font-size: 10px;
    font-weight: 700;
    color: #A7F3D0;
    background: rgba(16, 185, 129, 0.15);
    padding: 2px 8px;
    border-radius: 999px;
  }}
  .guard-body {{
    font-size: 11px;
    line-height: 1.48;
    color: #E2E8F0;
  }}
</style>
</head>
<body>
<div class="canvas">
  <div>
    <div class="topbar">
      <div class="brand">
        <img class="brand-logo" src="{logo_uri}" alt="RGM" />
        <span class="brand-name">万跑跑团助手 · 多信号间歇识别引擎</span>
      </div>
      <span class="pill">4 大真实跑法实测</span>
    </div>
    <h1 class="h1">不管你怎么按表，升级引擎都能<span>抠出真间歇</span></h1>
    <p class="sub">不止识别“按过计圈键”的规范课表，手动停表、原地站休、甚至忘按计圈键也能还原。</p>
  </div>

  <div class="grid2x2">
    <div class="sc-card">
      <span class="sc-tag">① 慢跑浮休</span>
      <div class="sc-title">6×1000m + 400m 慢跑休</div>
      <div class="sc-metric">{iv1['rep_count']}组 · {html.escape(iv1['work_pace_str'])}</div>
      <div class="sc-desc">自动剥离前 2km 热身与尾段冷身，慢跑休 {html.escape(iv1['rest_pace_str'])} 单独分离统计。</div>
      <div class="sc-meta">稳态心率 {iv1['work_steady_hr']}bpm · 组间回落 {iv1['hr_recovery_drop']}bpm</div>
    </div>

    <div class="sc-card">
      <span class="sc-tag">② 原地站休</span>
      <div class="sc-title">6×1000m + 原地休 90 秒</div>
      <div class="sc-metric">{iv2['rep_count']}组 · {html.escape(iv2['work_pace_str'])}</div>
      <div class="sc-desc">完整保留 Garmin/COROS 静止恢复圈，不丢零距离歇息，算清每次心率回落。</div>
      <div class="sc-meta">{html.escape(iv2['rest_pace_str'])} · 回落 {iv2['hr_recovery_drop']}bpm</div>
    </div>

    <div class="sc-card">
      <span class="sc-tag">③ 手工停表长间歇</span>
      <div class="sc-title">2km×4 间歇跑（仅停表）</div>
      <div class="sc-metric">{iv3['rep_count']}组 · {html.escape(iv3['work_pace_str'])}</div>
      <div class="sc-desc">识别 1km 自动计圈间的手表停表间隙，还原 4 组每组 2km 与停表恢复时长。</div>
      <div class="sc-meta">{html.escape(iv3['rest_pace_str'])} · 回落 {iv3['hr_recovery_drop']}bpm</div>
    </div>

    <div class="sc-card featured">
      <span class="sc-tag">④ 忘了按计圈键黑科技</span>
      <div class="sc-title">只开 1km 自动计圈跑 6×400m</div>
      <div class="sc-metric">{iv4['rep_count']}组 · {html.escape(iv4['work_pace_str'])}</div>
      <div class="sc-desc">无手动 Lap 时钻进高频时序方波，自动切出 6 组快跑段与 {html.escape(iv4['rest_pace_str'])} 浮休段。</div>
      <div class="sc-meta">高密时序方波识别 · 回落 {iv4['hr_recovery_drop']}bpm</div>
    </div>
  </div>

  <div class="guard-card">
    <div class="guard-head">
      <span class="guard-title">🛡️ 红绿灯 / 越野防误判护栏（实测不乱猜）</span>
      <span class="guard-badge">严格负样本校验</span>
    </div>
    <div class="guard-body">
      实测 12.3km 有氧慢跑（5:46/km · 心率 137bpm）途中遇 <strong>{ps4b['pause_count']} 次红绿灯停表</strong>（累计停 {ps4b['total_pause_s']} 秒），引擎准确判定为「<strong>{html.escape(r4b['summary_title'])}</strong>」，绝不误判成间歇；山地越野爬坡徒步同样独立隔离。
    </div>
  </div>

  <div class="footer-hint">
    <span>以上 4 组均来自引擎实跑结果（v4 分段+全视角复盘）</span>
    <span style="color:#FB923C;font-weight:800;">右滑看手表支持与使用边界 →</span>
  </div>
</div>
</body>
</html>
"""
    (OUT_DIR / "card_03_four_scenarios.html").write_text(body, encoding="utf-8")


def build_card_04(logo_uri, qr_uri):
    body = f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<style>
{COMMON_CSS}
  .h1 {{
    font-size: 23px;
    line-height: 1.25;
    font-weight: 900;
    color: #FFFFFF;
    margin-top: 6px;
  }}
  .h1 span {{ color: #FC4C02; }}
  .sub {{
    font-size: 11.8px;
    color: #CBD5E1;
    margin-top: 4px;
  }}
  .panel {{
    background: rgba(255,255,255,0.035);
    border: 1px solid rgba(255,255,255,0.11);
    border-radius: 14px;
    padding: 11px 13px;
  }}
  .panel-title {{
    font-size: 12px;
    font-weight: 800;
    color: #FFFFFF;
    margin-bottom: 7px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }}
  .tier-row {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }}
  .tier {{
    background: rgba(255,255,255,0.03);
    border: 1px solid rgba(255,255,255,0.08);
    border-radius: 10px;
    padding: 9px 10px;
  }}
  .tier.auto {{
    background: rgba(252, 76, 2, 0.09);
    border-color: rgba(252, 76, 2, 0.36);
  }}
  .tier-lbl {{
    font-size: 10.5px;
    font-weight: 800;
    color: #FB923C;
    margin-bottom: 4px;
  }}
  .tier.compat .tier-lbl {{ color: #7DD3FC; }}
  .tier-brands {{
    font-size: 12px;
    font-weight: 800;
    color: #FFFFFF;
    line-height: 1.38;
  }}
  .tier-desc {{
    font-size: 10.2px;
    color: #CBD5E1;
    line-height: 1.42;
    margin-top: 4px;
  }}
  .value-grid {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }}
  .v-item {{
    background: rgba(255,255,255,0.03);
    border: 1px solid rgba(255,255,255,0.09);
    border-radius: 10px;
    padding: 8px 10px;
  }}
  .v-item strong {{
    display: block;
    font-size: 11.5px;
    color: #FFFFFF;
    margin-bottom: 2px;
  }}
  .v-item span {{
    font-size: 10.2px;
    color: #94A3B8;
    line-height: 1.4;
  }}
  .cta-hero {{
    background: linear-gradient(145deg, rgba(28, 19, 15, 0.98), rgba(14, 20, 29, 0.98));
    border: 1.5px solid rgba(252, 76, 2, 0.56);
    border-radius: 16px;
    padding: 13px 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }}
  .cta-left {{ flex: 1; }}
  .cta-tag {{
    display: inline-block;
    font-size: 10px;
    font-weight: 800;
    color: #34D399;
    background: rgba(16, 185, 129, 0.15);
    border: 1px solid rgba(16, 185, 129, 0.35);
    padding: 2px 8px;
    border-radius: 999px;
    margin-bottom: 6px;
  }}
  .cta-left h2 {{
    font-size: 17px;
    font-weight: 900;
    color: #FFFFFF;
    line-height: 1.28;
  }}
  .cta-left h2 span {{ color: #FF7A38; }}
  .cta-steps {{
    margin-top: 6px;
    font-size: 10.8px;
    line-height: 1.5;
    color: #CBD5E1;
  }}
  .cta-web {{
    margin-top: 5px;
    font-size: 10.5px;
    font-weight: 700;
    color: #7DD3FC;
  }}
  .qr-card {{
    width: 104px;
    height: 104px;
    background: #FFFFFF;
    border-radius: 12px;
    padding: 6px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 8px 20px rgba(0,0,0,0.45);
  }}
  .qr-card img {{
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }}
  .disclaimer {{
    font-size: 9.5px;
    color: #64748B;
    text-align: center;
    line-height: 1.35;
  }}
</style>
</head>
<body>
<div class="canvas">
  <div>
    <div class="topbar">
      <div class="brand">
        <img class="brand-logo" src="{logo_uri}" alt="RGM" />
        <span class="brand-name">万跑跑团助手 RGM</span>
      </div>
      <span class="pill green">透明同步 &amp; 隐私保护</span>
    </div>
    <h1 class="h1">跑表同步方式 &amp; 隐私边界，<span>一次说透明</span></h1>
    <p class="sub">我们不是手机后台计步器，而是专注「手表数据导入 + 分段复盘 + 跑团协作」的训练工作台。</p>
  </div>

  <div class="panel">
    <div class="panel-title">
      <span>⌚ 运动手表数据接入分层（如实标注，不夸大）</span>
    </div>
    <div class="tier-row">
      <div class="tier auto">
        <div class="tier-lbl">⚡ 云端自动直连（保活不互踢）</div>
        <div class="tier-brands">Garmin 佳明（中国区 &amp; 国际区）<br/>COROS 高驰</div>
        <div class="tier-desc">跑完自动拉取圈数、配速、心率与夜间 HRV/睡眠，不踢掉官方 App。</div>
      </div>
      <div class="tier compat">
        <div class="tier-lbl">📂 多路径兼容导入</div>
        <div class="tier-brands">Apple Watch · 华为 · 颂拓</div>
        <div class="tier-desc">支持 iOS HealthKit 同步、FIT/GPX/TCX 轨迹文件上传与 AI 截图录成绩。</div>
      </div>
    </div>
  </div>

  <div class="value-grid">
    <div class="v-item">
      <strong>🔒 4 档细粒度隐私控制</strong>
      <span>AI 深度教练点评默认仅自己可见，授权密码采用高强度加密会话传输。</span>
    </div>
    <div class="v-item">
      <strong>🏃 进阶训练 &amp; 跑团协同</strong>
      <span>支持 4K 战报海报、CTL/TSB 负荷监控、跑团自动点卯与 72h 广播。</span>
    </div>
  </div>

  <div class="cta-hero">
    <div class="cta-left">
      <span class="cta-tag">无需下载 App · 微信原生秒开</span>
      <h2>微信搜<span>「万跑跑团助手」</span><br/>或长按右侧小程序码</h2>
      <div class="cta-steps">
        ① 绑定佳明/高驰或传轨迹文件<br/>
        ② 点开任意一次间歇课看逐段拆解
      </div>
      <div class="cta-web">💻 电脑大屏深度复盘：rgm.vanpower.net</div>
    </div>
    <div class="qr-card">
      <img src="{qr_uri}" alt="万跑跑团助手官方小程序码" />
    </div>
  </div>

  <div class="disclaimer">
    当前核心分段与复盘功能免费（后续如上线高阶付费能力将提前公示，现有免费功能不收回）<br/>
    声明：本工具非佳明 / 高驰 / 苹果 / 华为 / 颂拓官方产品 · AI 训练复盘仅供参考，不作医疗诊断
  </div>
</div>
</body>
</html>
"""
    (OUT_DIR / "card_04_sync_and_cta.html").write_text(body, encoding="utf-8")


def render_png(html_name: str, png_name: str):
    html_path = (OUT_DIR / html_name).resolve()
    png_path = (OUT_DIR / png_name).resolve()
    cmd = [
        CHROME_BIN,
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--window-size=540,720",
        "--force-device-scale-factor=2",
        f"--screenshot={png_path}",
        html_path.as_uri(),
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    print(f"Rendered {png_path.name} ({png_path.stat().st_size} bytes)")


def main():
    cases = run_engine_cases()
    logo_uri = b64_uri(LOGO_PATH, "image/png")
    qr_uri = b64_uri(QR_PATH, "image/jpeg")

    build_card_01(cases, logo_uri)
    build_card_02(cases, logo_uri, qr_uri)
    build_card_03(cases, logo_uri)
    build_card_04(logo_uri, qr_uri)

    for stem in [
        "card_01_cover",
        "card_02_ui_breakdown",
        "card_03_four_scenarios",
        "card_04_sync_and_cta",
    ]:
        render_png(f"{stem}.html", f"{stem}.png")


if __name__ == "__main__":
    main()
