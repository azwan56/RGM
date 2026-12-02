"""
Smart Weekly Training Schedule Importer (OCR / Vision + Dual-System Rule Parser)
Supports both major Chinese running coach scheduling paradigms and seamlessly bridges them:
1. System A (Quantitative Group Pace Tables): Excel tables / text with explicit A~E or Male/Female
   shorthand paces (e.g., 420-415), strength footnotes (a/b/c), and group-run venue precautions.
2. System B (Intensity-Tiered + Relative Target Pace Calendars): 7-column calendar cards (e.g. COROS/RQ)
   with 大/中/小 intensity tags, dual tracks (训练组/比赛组), relative marathon-pace rules
   (马配 / 低于目标马配15-30s / 渐快跑 60%+40% / 低配速慢跑 / jog@55min), time/distance bounds,
   week-level descriptions expanded into daily prescriptions, and a built-in coaching glossary.
"""

import re
import copy
import json
import math
import hashlib
import base64
import logging
from datetime import date, datetime, timedelta
from typing import Dict, Any, List, Optional, Tuple

from utils.llm import llm_client
from utils.running_metrics import calculate_vdot, vdot_to_race_time

logger = logging.getLogger("schedule_importer")


# Structured Coaching Terminology & Shorthand Glossary (for Coach & Athlete Reference)
COACH_SCHEDULE_GLOSSARY: List[Dict[str, Any]] = [
    # 1. 强度分级与课型
    {
        "id": "intensity_high",
        "category": "intensity_and_day_type",
        "category_label": "强度分级与课型",
        "term": "（大）/ 大强度",
        "aliases": ["(大)", "（大）", "大强度", "强度大"],
        "short_meaning": "高强度核心刺激课（间歇/极限门槛/长距离专项拉练）",
        "detail": "代表本周负荷最高的核心质量课，通常对应 VO2max 间歇（I配）、高强度乳酸门槛（T配）或赛前 30km+ 专项配速测试。前后需安排低强度恢复日或跑休，防止叠加疲劳。",
        "example": "训练组强度日（大）：1000m×6 或 32k 渐快测试",
    },
    {
        "id": "intensity_medium",
        "category": "intensity_and_day_type",
        "category_label": "强度分级与课型",
        "term": "（中）/ 中等强度",
        "aliases": ["(中)", "（中）", "中强度", "强度中"],
        "short_meaning": "中高强度专项课（控制间歇、渐快长距离或长距离配速跑）",
        "detail": "具有明确配速压力但留有余量的专项课，重点培养糖原节约与专项肌耐力。完成标准是按目标配速稳态完赛而不透支。",
        "example": "训练组强度日（中）：800m*8+6k；训练组配速日（中）：22-26k",
    },
    {
        "id": "intensity_low",
        "category": "intensity_and_day_type",
        "category_label": "强度分级与课型",
        "term": "（小）/ 小强度",
        "aliases": ["(小)", "（小）", "小强度", "强度小"],
        "short_meaning": "低压力有氧积累或轻度配速感知（轻松日/小配速日/弹性跑）",
        "detail": "以有氧毛细血管刺激和恢复为主，虽部分“小配速日”带有轻微配速要求（如低于马配15-30s），但总负荷温和，旨在衔接高强度日并安全堆叠跑量。",
        "example": "训练组配速日（小）：不低于10k；轻松日（小）：不低于75min",
    },
    {
        "id": "training_vs_race_group",
        "category": "intensity_and_day_type",
        "category_label": "强度分级与课型",
        "term": "训练组 / 比赛组",
        "aliases": ["训练组", "比赛组", "全程组", "半程组"],
        "short_meaning": "同一周内按“常规备战”与“本周参赛减量”拆分的双轨分组",
        "detail": "当跑团部分队员本周有比赛（比赛组），其余队员正常备战后续赛事（训练组）时，主教练会在同一周历中并行排课：比赛组减量、增加跑休并采用弹性时长；训练组维持正常强度与长距离拉练。",
        "example": "周二训练组配速日不低于10k，比赛组（小）弹性时长不超过45min",
    },
    {
        "id": "pace_day",
        "category": "intensity_and_day_type",
        "category_label": "强度分级与课型",
        "term": "配速日",
        "aliases": ["配速日"],
        "short_meaning": "以目标马拉松配速（MP）为锚点的配速感知与稳态耐力课",
        "detail": "不同于轻松慢跑，配速日要求“非低配速慢跑、有一定配速压力”，让神经肌肉熟悉接近比赛配速的经济性与步频刚性。",
        "example": "配速日（小）：10k（低于目标马配15-30s）；配速日（中）：22-26k 渐快",
    },
    {
        "id": "intensity_day",
        "category": "intensity_and_day_type",
        "category_label": "强度分级与课型",
        "term": "强度日",
        "aliases": ["强度日"],
        "short_meaning": "提升最大摄氧量（VO2max）或乳酸清除能力的间歇/混合专项课",
        "detail": "优先在田径场或平坦无红绿灯路线完成，严格执行快跑配速与组间慢跑/休息时长，注意跑前充分热身与跑后保暖。",
        "example": "训练组强度日（中）：800m*8+6k（建议总距离≥16k）",
    },
    {
        "id": "easy_day",
        "category": "intensity_and_day_type",
        "category_label": "强度分级与课型",
        "term": "轻松日",
        "aliases": ["轻松日", "有氧日"],
        "short_meaning": "完全轻松的低配速有氧慢跑日（累计时间与基础跑量）",
        "detail": "不追求配速快慢，保持呼吸顺畅可轻松交谈（Zone 2），主要通过持续时间（如不低于75min）安全累计有氧底座。",
        "example": "轻松日（小）：不低于75min（低配速慢跑累计更多距离）",
    },
    {
        "id": "dynamic_recovery_day",
        "category": "intensity_and_day_type",
        "category_label": "强度分级与课型",
        "term": "动态调整日",
        "aliases": ["动态调整日", "动态调整", "恢复训练", "可替换跑休"],
        "short_meaning": "视个人疲劳与 HRV/体感决定的弹性恢复日（慢摇或直接跑休）",
        "detail": "状态良好、肌肉无明显酸痛时可执行极低强度恢复慢跑（如 jog@55min）；若疲惫、睡眠差或处于赛前最后调整期，可直接替换为完全跑休。",
        "example": "动态调整日：恢复训练，可替换跑休或 jog@55min",
    },
    {
        "id": "progression_run",
        "category": "intensity_and_day_type",
        "category_label": "强度分级与课型",
        "term": "渐快跑 (Progression)",
        "aliases": ["渐快跑", "渐进加速", "渐快"],
        "short_meaning": "前半程偏慢稳态热身，后半程逐段提速逼近目标马配的长距离",
        "detail": "常见结构如“前60%低于目标配速8-15s，后40%低于目标配速5-8s或靠近马配”，模拟马拉松后程在糖原消耗下稳住甚至加速的能力。",
        "example": "22-26k 渐快跑：前60% 4:08-4:15/km，后40% 4:00-4:08/km",
    },
    {
        "id": "flexible_duration",
        "category": "intensity_and_day_type",
        "category_label": "强度分级与课型",
        "term": "弹性时长",
        "aliases": ["弹性时长", "建议不超过"],
        "short_meaning": "不设硬性跑量下限，仅限定时间上限的自主调节课",
        "detail": "常见于比赛周（如“建议不超过45min”），核心目的是激活微循环而不堆积额外乳酸与肌纤维损伤，跑 30-45min 即可收工。",
        "example": "比赛组（小）：弹性时长（建议不超过45min，低配速慢跑）",
    },
    {
        "id": "week_description",
        "category": "intensity_and_day_type",
        "category_label": "强度分级与课型",
        "term": "周描述 / 比赛周建议",
        "aliases": ["周描述", "比赛周建议", "周说明"],
        "short_meaning": "主教练对本周整体训练原则、作息、营养及加减休的全局说明",
        "detail": "通常放在周历周一卡片中，包含休息日增减原则、日常轻松跑控时、作息及电解质/泡腾片补给要求。系统会自动保留并展开到每天的训练提示里。",
        "example": "比赛周+训练周（周描述）：规律频次上至少增加1-2天休息日，日常轻松跑控在45min左右",
    },
    # 2. 配速体系与相对指令
    {
        "id": "mp",
        "category": "pace_and_zones",
        "category_label": "配速代号与相对偏移",
        "term": "马配 / MP (目标马拉松配速)",
        "aliases": ["马配", "目标马配", "目标配速", "MP"],
        "short_meaning": "跑者当前赛季目标全马完赛成绩对应的平均每公里配速",
        "detail": "例如目标全马 3:00:00 对应马配 4:16/km；目标 2:48:47（400）对应马配 4:00/km。所有“低于/高于/靠近目标马配”的相对指令都以此配速为基准换算。",
        "example": "目标全马 3:00:00 -> MP = 4:16/km；目标 400 -> MP = 4:00/km",
    },
    {
        "id": "slower_than_mp",
        "category": "pace_and_zones",
        "category_label": "配速代号与相对偏移",
        "term": "低于目标马配 X-Ys",
        "aliases": ["低于目标马配", "低于目标配速", "慢于目标马配"],
        "short_meaning": "【注意方向】强度低于目标马配，即每公里比马配慢 X~Y 秒",
        "detail": "中文跑步教练习惯用“高于/低于目标配速”描述配速强度高低：“低于目标配速 15-30s”表示配速更慢（MP + 15s ~ MP + 30s），而非跑得更快！例如目标 4:00/km 时，低于目标配速 8-15s 即 4:08-4:15/km（教练例中的 40x-415）。",
        "example": "目标 4:00/km，低于目标马配 15-30s = 4:15-4:30/km",
    },
    {
        "id": "faster_than_mp",
        "category": "pace_and_zones",
        "category_label": "配速代号与相对偏移",
        "term": "高于/快于目标马配 X-Ys",
        "aliases": ["高于目标马配", "高于目标配速", "快于目标马配", "快于目标配速"],
        "short_meaning": "配速强度高于目标马配，即每公里比马配快 X~Y 秒",
        "detail": "表示比目标全马配速更快（MP - Ys ~ MP - Xs），常用于乳酸门槛巡航、半马专项跑或末段加速。",
        "example": "目标 4:20/km，高于目标马配 10-15s = 4:05-4:10/km",
    },
    {
        "id": "near_mp",
        "category": "pace_and_zones",
        "category_label": "配速代号与相对偏移",
        "term": "靠近马配 / 贴近马配",
        "aliases": ["靠近马配", "接近马配", "贴近马配"],
        "short_meaning": "逐步加速到接近或等于目标全马配速（约 MP ~ MP+5s）",
        "detail": "常出现在长距离渐快跑的后段（如“40%低于目标配速5-8s或靠近马配”），状态好时可直接巡航到 100% 目标马配。",
        "example": "目标 4:00/km 时，靠近马配 = 4:00-4:05/km",
    },
    {
        "id": "easy_slow_pace",
        "category": "pace_and_zones",
        "category_label": "配速代号与相对偏移",
        "term": "低配速慢跑 / E配",
        "aliases": ["低配速慢跑", "轻松的配速", "配速自控", "E配"],
        "short_meaning": "比马配慢约 40~65 秒/km（约马配 +17%~26%）的有氧轻松跑配速",
        "detail": "旨在发展毛细血管与线粒体密度、避免中枢疲劳。心率一般控制在最大心率 65%~75%（Zone 2），严禁把轻松跑跑成混氧垃圾强度。",
        "example": "目标马配 4:00/km -> E配约 4:41-5:05/km；马配 5:00/km -> E配约 5:51-6:18/km",
    },
    {
        "id": "jog_pace",
        "category": "pace_and_zones",
        "category_label": "配速代号与相对偏移",
        "term": "jog / 恢复慢跑",
        "aliases": ["jog", "恢复训练", "慢摇", "排酸跑"],
        "short_meaning": "极低强度的恢复性慢跑，通常比马配慢 55~85 秒/km（比 E 配更慢）",
        "detail": "英文 jog 即慢摇排酸，重点是放松肌肉与促进血液循环，心率保持 Zone 1-2。遇“可替换跑休”时，疲劳高可直接休息。",
        "example": "目标马配 4:00/km -> jog 约 4:55-5:25/km",
    },
    {
        "id": "hmp",
        "category": "pace_and_zones",
        "category_label": "配速代号与相对偏移",
        "term": "半马配 / HMP",
        "aliases": ["半马配", "HMP"],
        "short_meaning": "半程马拉松比赛配速（约为全马配速快 4%~5%，即约 95%~96% MP用时）",
        "detail": "接近或略慢于乳酸阈值（LT2），常用于 10~16km 节奏巡航或长距离末段加速刺激。",
        "example": "目标全马 4:00/km -> 半马配约 3:48-3:51/km",
    },
    {
        "id": "t_pace",
        "category": "pace_and_zones",
        "category_label": "配速代号与相对偏移",
        "term": "T配 / 乳酸阈节奏跑",
        "aliases": ["节奏跑", "T配", "乳酸阈", "门槛跑"],
        "short_meaning": "舒适而费力的门槛巡航配速（约全马配速用时的 93.5%~95.5%）",
        "detail": "生理上对应约 60 分钟全力跑配速（LT2 稳态边界），可显著提升乳酸清除与耐酸能力。",
        "example": "目标全马 4:00/km -> T配约 3:44-3:49/km",
    },
    {
        "id": "i_pace",
        "category": "pace_and_zones",
        "category_label": "配速代号与相对偏移",
        "term": "I配 / 最大摄氧量间歇跑",
        "aliases": ["间歇跑", "快跑", "I配"],
        "short_meaning": "3~5 分钟高强度间歇配速（约全马配速用时的 87.5%~90.5%）",
        "detail": "常用于 400m / 800m / 1000m / 1200m 间歇课（如 800m快跑+2min慢跑），目标是把心肺摄氧推进到 95%~100% VO2max。",
        "example": "目标全马 4:00/km -> I配约 3:30-3:37/km（800m 约 2'48\"-2'54\"/组）",
    },
    {
        "id": "r_pace",
        "category": "pace_and_zones",
        "category_label": "配速代号与相对偏移",
        "term": "R配 / 重复冲刺跑",
        "aliases": ["R配", "冲刺跑", "重复跑"],
        "short_meaning": "200m~400m 高速度短重复跑（约全马配速用时的 82%~86%）",
        "detail": "用于改善跑步经济性、步幅弹性与神经肌肉募集能力，组间需充分休息至呼吸平稳。",
        "example": "目标全马 4:00/km -> R配约 3:17-3:26/km",
    },
    # 3. 符号缩写与核心指标
    {
        "id": "shorthand_pace",
        "category": "symbols_and_metrics",
        "category_label": "符号缩写与生理指标",
        "term": "三位配速简写与 40x",
        "aliases": ["40x", "41x", "420-415", "400", "目标400"],
        "short_meaning": "三位数字代表“分秒/km”，x 表示个位区间（如 40x = 4:00-4:09/km）",
        "detail": "400 即 4:00/km，420-415 即 4:20-4:15/km；40x 表示 4:0x/km（4分0几秒），例如“目标400：40x-415 / 40x-40x”指前段跑 4:08-4:15，后段逼近 4:00-4:08。",
        "example": "400 = 4:00/km；40x-415 ≈ 4:08-4:15/km",
    },
    {
        "id": "interval_notation",
        "category": "symbols_and_metrics",
        "category_label": "符号缩写与生理指标",
        "term": "800m*8+6k / *N 间歇记号",
        "aliases": ["*8", "*6", "+6k", "800m*"],
        "short_meaning": "“单组距离*组数+附加跑量”，括号内为快跑与间歇慢跑规则",
        "detail": "例如“800m*8+6k”指 8 组 800m 快跑（每组后接 2min 慢跑）再加 6km 稳态跑，主课净距离为 8×0.8+6=12.4km；加上热身、组间调整（5min）及冷身，当天总距离建议≥16km。",
        "example": "（800m快跑+2min慢跑）*8 + 6k -> 主课 12.4km，当天总距离 ≥16km",
    },
    {
        "id": "at_duration",
        "category": "symbols_and_metrics",
        "category_label": "符号缩写与生理指标",
        "term": "jog@55min / @ 时长标记",
        "aliases": ["@", "min", "不低于"],
        "short_meaning": "“配速类型 @ 持续时间”，按时长控练并由系统自动换算距离范围",
        "detail": "例如“jog@55min”表示以恢复慢跑配速连续跑 55 分钟；“不低于75min”表示跑满 75 分钟以上。系统会依据队员个人配速区间自动算出对应的公里数范围。",
        "example": "jog@55min（恢复配速 5:00-5:30/km）-> 约 10.0-11.0 km",
    },
    {
        "id": "lsd",
        "category": "intensity_and_day_type",
        "category_label": "强度分级与课型",
        "term": "LSD (长距离轻松跑)",
        "aliases": ["LSD", "长距离轻松跑"],
        "short_meaning": "Long Slow Distance，慢速长距离有氧耐力跑（通常 90~150 分钟）",
        "detail": "训练脂肪代谢供能、毛细血管床与肌腱关节长时间承重耐受，配速应明显慢于马配。",
        "example": "LSD 120分钟 或 LSD 18km",
    },
    {
        "id": "rest_day",
        "category": "symbols_and_metrics",
        "category_label": "符号缩写与生理指标",
        "term": "跑休 / 主动恢复",
        "aliases": ["跑休", "休息", "按摩", "泡澡"],
        "short_meaning": "当日不安排跑步负荷，通过睡眠、拉伸、按摩或泡沫轴促进超量恢复",
        "detail": "体能增长发生在休息而非训练当下，比赛周增加 1-2 天跑休有助于清除累积疲劳（推高 TSB）。",
        "example": "动态调整日：恢复训练，可替换跑休",
    },
    {
        "id": "strength_footnote",
        "category": "symbols_and_metrics",
        "category_label": "符号缩写与生理指标",
        "term": "体能训练(a/b/c)",
        "aliases": ["体能训练", "体能练习"],
        "short_meaning": "对应课表底部的专项跑后体能/下肢力量练习序列",
        "detail": "系统会自动把底部 a/b/c 动作明细及组间歇规则直接合并挂载到对应日期的训练说明中，建议跑后立即执行。",
        "example": "体能训练(a)：垫步单腿提拉20次+高抬腿30次×4组",
    },
    {
        "id": "vdot_ctl_atl_tsb",
        "category": "symbols_and_metrics",
        "category_label": "符号缩写与生理指标",
        "term": "VDOT / CTL / ATL / TSB",
        "aliases": ["VDOT", "CTL", "ATL", "TSB"],
        "short_meaning": "跑力值（VDOT）与体能（CTL）/疲劳（ATL）/竞技状态（TSB）负荷模型",
        "detail": "VDOT 综合 PB 与心率效率用于推算各区间配速；CTL 为42天体能积累，ATL 为7天疲劳，TSB=CTL-ATL（赛前宜保持正值，训练期一般在 -10 ~ -30）。",
        "example": "比赛周减量后 TSB 回升至 +5 ~ +15 为理想参赛状态",
    },
]


def detect_glossary_terms(raw_text: str) -> List[Dict[str, Any]]:
    """
    Returns matched glossary items present in `raw_text`, preserving glossary order
    so coaches can immediately see explanations of terms used in the imported schedule.
    """
    txt = (raw_text or "").lower()
    if not txt:
        return []
    matched: List[Dict[str, Any]] = []
    for item in COACH_SCHEDULE_GLOSSARY:
        aliases = item.get("aliases") or []
        if any(a.lower() in txt for a in aliases):
            matched.append(item)
    return matched


# Built-in verbatim presets matching real Fudan EMBA Gobi 22 Pre-A, Shangma, and Dual-Track Intensity schedules
PRESET_SCHEDULES: Dict[str, Dict[str, Any]] = {
    "gobi22_pre_a_w2": {
        "id": "gobi22_pre_a_w2",
        "label": "🏜️ 复旦EMBA戈22预备A队 · 第2周 (A/B/C/D/E五组)",
        "category": "gobi_pre_a",
        "raw_text": """复旦大学管理学院EMBA戈22预备A队周训练计划(第2周)
10月19日
星期一
休息
10月20日
星期二
节奏跑18km A:420-415 B:440-435
C:520-515 D:545-540
E:600-550(乐跑14km)
10月21日
星期三
轻松跑12km(配速自控)
体能训练(a)
10月22日
星期四
轻松跑16km(配速自控)
体能训练(b)
10月23日
星期五
休息（按摩、游泳、泡澡）
10月24日
星期六
耐力跑22km A:425-420 B:445-440
C:525-520 D:550-545
E:620-610(乐跑16km)
10月25日
星期日
LSD(长距离轻松跑)18km
体能训练(c)
1.体能练习:
a.垫步单腿提拉20次+原地高抬腿30次+原地踢臀跑30次×4组
b.徒手深蹲30次+徒手反向弓步20次+直膝跳30次x4组
c.开合蹲跳25次+斜撑高抬腿(单侧)20次×3组
(每个练习间歇30秒，再做下一个练习，每组间歇1分钟)
注意事项:
1.根据训练计划选择适合自己的分组与配速,不可激进。
2.要养成训练前热身，训练后拉伸韧带的好习惯。
3.体能的各项练习在跑后马上做，效果最佳。
4.每周坚持按摩一次，促进疲劳的恢复。
5.要保证充足的睡眠时间，做好身体健康的细节管理。
6.周二晚在卢湾体育场合练，周六早在文化公园合练。""",
    },
    "shangma_w2": {
        "id": "shangma_w2",
        "label": "🏃 复旦EMBA上马赛中赛 · 第2周 (男女分组+壶铃体能)",
        "category": "marathon_race",
        "raw_text": """复旦管理学院EMBA上马赛中赛周训练计划（第2周）
10月19日
休息
星期一
10月20日
节奏跑20k男:410-405~
女:440-435~
星期二
10月21日
轻松跑12km (配速自控)
星期三
体能训练(a)
10月22日
耐力跑20km 男:450-445 女:540-535
星期四
体能训练(b)
10月23日
休息(按摩、泡澡、泡脚)
星期五
10月24日
耐力跑28k男:410-405~
星期六
女:445-440~
10月25日
LSD(长距离轻松跑)130分钟
星期日
体能训练(c)
1.体能训练：
a.壶铃托杯式深蹲20次+壶铃单手反向弓步20次×4组
b.壶铃硬拉20次+半蹲跳20次×4组
c.开合蹲跳30次+直膝跳30次×4组
(每个练习之间间歇30秒，组间歇1分钟)
2.注意事项:
1.根据训练计划内容，选择适合自己的强度，坚持体能训练！
2.养成训练前充分热身，训练后拉伸韧带的习惯。
3.每周坚持至少按摩一次，促进身体疲劳的恢复。
4.保持良好的睡眠习惯，不熬夜、不喝大酒。
5.周二晚在卢湾体育场，周六在闵行文化公园合练。""",
    },
    "shangma_w3": {
        "id": "shangma_w3",
        "label": "🔥 复旦EMBA上马赛中赛 · 第3周 (16k节奏+1200m间歇+32k大课)",
        "category": "marathon_race",
        "raw_text": """复旦管理学院EMBA上马赛中赛周训练计划(第3周)
10月26日
休息
星期一
10月27日
节奏跑16km 男:400-355-350 女:435-430-425
星期二
间歇跑1200米×5 男335/km 女415/km
10月28日
轻松跑10km (配速自控)
星期三
体能训练(a)
10月29日
耐力跑18km 男:450-445 女:540-535
星期四
体能训练(b)
10月30日
休息(按摩、泡澡、泡脚)
星期五
10月31日
耐力跑32km 男:405-400-355
星期六
女:440-435-430
11月1日
LSD(长距离轻松跑)120分钟
星期日
体能训练(c)
1.体能训练:
a.壶铃托杯式深蹲20次+壶铃单手反向弓步20次×4组
b.壶铃硬拉20次+开合蹲跳30次×4组
c.半蹲跳25次+直膝跳30次×4组
(每个练习之间间歇30秒，组间歇1分钟)
2.注意事项:
1.根据训练计划内容，选择适合自己的强度，坚持体能训练!
2.养成训练前充分热身，训练后拉伸韧带的习惯。
3.每周坚持至少按摩一次，促进身体疲劳的恢复。
4.保持良好的睡眠习惯，不熬夜、不喝大酒。
5.周二晚在卢湾体育场，周六在闵行文化公园合练。""",
    },
    "intensity_dual_track_w1": {
        "id": "intensity_dual_track_w1",
        "label": "🎯 强度分级+相对马配双轨课表 · 第1周 (训练组/比赛组)",
        "category": "intensity_relative",
        "raw_text": """1周
周一
比赛周+训练周（周描述）
比赛周建议：
在规律训练日频次上，至少增加1-2天休息日
日常轻松跑控制在45min左右（不建议太慢且不产生增加额外压力）
首要保证身体健康，规律作息（早睡和早起）
日常补充泡腾片（避免焦虑引起的代谢加速体能流失...）
周二
训练组配速日（小）：不低于10k
非低配速慢跑，有一定配速压力
强度：低于目标马配15-30s
[卡片]
比赛组（小）：弹性时长
建议不超过45min
轻松的配速，低配速慢跑
周三
训练组强度日（中）：800m*8+6k
00:19:00
12.40 km
建议当天总距离不低于16k，注意跑前准备和跑后保暖
优先田径场训练
计划：
（800m快跑+2min慢跑）*8
5min 调整可进行慢跑或休息...
周四
轻松日（小）：不低于75min
轻松的配速。低配速慢跑
累计更多距离和跑量
[卡片]
比赛组：动态调整日
恢复训练，可替换跑休
或jog@55min
周五
动态调整日
恢复训练，可替换跑休
或jog@55min
周六
比赛组：动态调整日
恢复训练，可替换跑休
或jog@55min
[卡片]
训练组配速日（小）：不低于10k
非低配速慢跑，有一定配速压力
强度：低于目标马配15-30s
周日
训练组配速日（中）：22-26k
当天距离较长，渐快跑练习最佳，注意跑动能量补给
希望当天跑前跑后总距离不低于24k
配速：
60%低于目标配速8-15s
40%低于目标配速5-8s或靠近马配
例：目标400：40x-415 / 40x-40x/40x-40x...""",
    },
}


WEEKDAY_NAMES = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
WEEKDAY_MAP = {
    "星期一": 0, "周一": 0,
    "星期二": 1, "周二": 1,
    "星期三": 2, "周三": 2,
    "星期四": 3, "周四": 3,
    "星期五": 4, "周五": 4,
    "星期六": 5, "周六": 5,
    "星期日": 6, "星期天": 6, "周日": 6,
}

TRACK_GROUP_ORDER = [
    "训练组",
    "比赛组",
    "全程组",
    "半程组",
    "精英组",
    "进阶组",
    "大众组",
    "基础组",
    "健康组",
    "百公里组",
    "50K组",
]
TRACK_GROUP_DISPLAY = {
    "训练组": {"group_name": "训练组（常规/专项进阶）", "badge_color": "amber"},
    "比赛组": {"group_name": "比赛组（赛前减量/弹性调整）", "badge_color": "emerald"},
    "全程组": {"group_name": "全程马拉松组", "badge_color": "amber"},
    "半程组": {"group_name": "半程马拉松组", "badge_color": "sky"},
    "精英组": {"group_name": "精英进阶组", "badge_color": "rose"},
    "进阶组": {"group_name": "专项进阶组", "badge_color": "amber"},
    "大众组": {"group_name": "大众完赛组", "badge_color": "emerald"},
    "基础组": {"group_name": "有氧基础组", "badge_color": "sky"},
    "健康组": {"group_name": "健康乐跑组", "badge_color": "emerald"},
}
TRACK_GROUP_PATTERN = r"(训练组|比赛组|全程组|半程组|精英组|进阶组|大众组|基础组|健康组|百公里组|50K组)"

INTENSITY_META = {
    "high": {"code": "大", "label": "强度：大"},
    "medium": {"code": "中", "label": "强度：中"},
    "low": {"code": "小", "label": "强度：小"},
    "recovery": {"code": "调", "label": "动态恢复"},
    "rest": {"code": "休", "label": "休息"},
}


def format_pace_sec(sec: float) -> str:
    s = max(120, int(round(sec)))
    return f"{s // 60}:{s % 60:02d}"


def format_pace_range(fast_sec: float, slow_sec: float) -> str:
    f_i = max(120, int(round(min(fast_sec, slow_sec))))
    s_i = max(120, int(round(max(fast_sec, slow_sec))))
    if abs(s_i - f_i) <= 1:
        return f"{format_pace_sec(f_i)}/km"
    return f"{format_pace_sec(f_i)}-{format_pace_sec(s_i)}/km"


def format_shorthand_pace(raw_pace: str) -> str:
    """
    Converts Chinese coach shorthand pace like '420-415', '410-405~', '400-355-350', '335/km'
    into readable '4:20-4:15/km', '4:10-4:05/km', '4:00-3:55-3:50/km', '3:35/km'.
    """
    if not raw_pace:
        return "配速自控"
    s = raw_pace.strip().rstrip("~～")
    has_km_suffix = "/km" in s.lower()
    s_clean = re.sub(r"/km", "", s, flags=re.IGNORECASE).strip()

    # Replace any 3-digit token like 420 -> 4:20, 355 -> 3:55, 600 -> 6:00
    def _conv_3digit(m: re.Match) -> str:
        val = m.group(0)
        mins = int(val[0])
        secs = int(val[1:])
        if 2 <= mins <= 9 and 0 <= secs <= 59:
            return f"{mins}:{secs:02d}"
        return val

    converted = re.sub(r"\b[2-9]\d{2}\b", _conv_3digit, s_clean)
    if ":" in converted and not converted.endswith("/km"):
        converted = f"{converted}/km"
    elif has_km_suffix and not converted.endswith("/km"):
        converted = f"{converted}/km"
    return converted


def parse_pace_or_finish_time_to_mp_sec(
    raw_val: Any,
    race_type: str = "marathon",
    input_kind: str = "auto",
) -> Optional[float]:
    """
    Parses a marathon pace (e.g. '4:00', '4:15/km', '400', 240) OR a race finish time
    (e.g. marathon '2:48:47'/'3:00:00', half '1:28:00', 10k '40:00') into equivalent
    Marathon Pace (seconds per km).
    """
    if raw_val is None:
        return None
    r_type = str(race_type or "marathon").lower()

    def _finish_sec_to_mp(total_sec: float) -> Optional[float]:
        if total_sec <= 0:
            return None
        if "half" in r_type or "半" in r_type:
            if total_sec >= 9000:  # sanity guard if marathon finish time passed with half flag
                return total_sec / 42.195
            if 3200 <= total_sec <= 16000:
                v = calculate_vdot(21097.5, float(total_sec))
                if v > 0:
                    fm_s = vdot_to_race_time(v, 42195.0)
                    if fm_s > 0:
                        return fm_s / 42.195
            return None
        if "10" in r_type:
            if 1400 <= total_sec <= 7200:
                v = calculate_vdot(10000.0, float(total_sec))
                if v > 0:
                    fm_s = vdot_to_race_time(v, 42195.0)
                    if fm_s > 0:
                        return fm_s / 42.195
            return None
        if "5" in r_type:
            if 650 <= total_sec <= 3600:
                v = calculate_vdot(5000.0, float(total_sec))
                if v > 0:
                    fm_s = vdot_to_race_time(v, 42195.0)
                    if fm_s > 0:
                        return fm_s / 42.195
            return None
        if 6500 <= total_sec <= 30000:
            return total_sec / 42.195
        return None

    if isinstance(raw_val, (int, float)):
        val = float(raw_val)
        if val <= 0:
            return None
        if 150.0 <= val <= 540.0 and input_kind != "finish_time":
            return val
        return _finish_sec_to_mp(val)

    s = str(raw_val).strip()
    if not s or s in ("—", "-", "未知"):
        return None

    has_pace_unit = bool(re.search(r"(/km|/公里|'|′|″|\")", s, flags=re.IGNORECASE))
    s_clean = re.sub(r"\s*(?:/km|/公里)\s*$", "", s, flags=re.IGNORECASE).strip()

    # Handle Chinese hour/min/sec format like '3小时10分'
    if "小时" in s_clean:
        m_hr = re.search(r"(\d+)\s*小时", s_clean)
        m_mn = re.search(r"(\d+)\s*分", s_clean)
        m_sc = re.search(r"(\d+)\s*秒", s_clean)
        tot = (
            (int(m_hr.group(1)) if m_hr else 0) * 3600
            + (int(m_mn.group(1)) if m_mn else 0) * 60
            + (int(m_sc.group(1)) if m_sc else 0)
        )
        return _finish_sec_to_mp(float(tot))

    # 3-digit shorthand pace: e.g. '400' -> 240s, '415' -> 255s
    if re.match(r"^[2-9]\d{2}$", s_clean):
        mins = int(s_clean[0])
        secs = int(s_clean[1:])
        if 0 <= secs <= 59:
            return float(mins * 60 + secs)

    # Pace format with prime quotes e.g. 4'15"
    m_prime = re.match(r"^(\d{1,2})\s*['′分]\s*(\d{1,2})\s*(?:[\"″秒]?)$", s_clean)
    if m_prime:
        m_i, s_i = int(m_prime.group(1)), int(m_prime.group(2))
        if 2 <= m_i <= 9 and 0 <= s_i <= 59:
            return float(m_i * 60 + s_i)

    # Colon format
    if ":" in s_clean:
        parts = [p.strip() for p in s_clean.split(":")]
        try:
            if len(parts) == 3:
                h = int(parts[0])
                m = int(parts[1])
                sec = float(parts[2])
                return _finish_sec_to_mp(h * 3600.0 + m * 60.0 + sec)
            if len(parts) == 2:
                a = int(parts[0])
                b = float(parts[1])
                if not (0 <= b < 60):
                    return None
                if has_pace_unit or input_kind == "pace":
                    if 2 <= a <= 9:
                        return float(a * 60.0 + b)
                    return None
                if input_kind == "finish_time":
                    if "10" in r_type or "5" in r_type:
                        return _finish_sec_to_mp(a * 60.0 + b)
                    if ("half" in r_type or "半" in r_type) and 1 <= a <= 4:
                        return _finish_sec_to_mp(a * 3600.0 + b * 60.0)
                    if 2 <= a <= 7:
                        return _finish_sec_to_mp(a * 3600.0 + b * 60.0)
                    return _finish_sec_to_mp(a * 60.0 + b)
                # auto: e.g. override box '4:15' vs '2:58'
                if a == 2 and b >= 30 and not has_pace_unit:
                    return _finish_sec_to_mp(a * 3600.0 + b * 60.0)
                if 2 <= a <= 9:
                    return float(a * 60.0 + b)
        except Exception:
            return None

    # Pure integer seconds
    try:
        num = float(s_clean)
        if 150.0 <= num <= 540.0 and input_kind != "finish_time":
            return num
        return _finish_sec_to_mp(num)
    except Exception:
        return None


def build_pace_profile_from_mp(mp_sec: float, source_label: str = "目标马配") -> Dict[str, Any]:
    """
    Constructs a runner's full 7-zone personal pace table anchored to Marathon Pace (MP).
    """
    eff_mp = max(160.0, min(540.0, float(mp_sec)))
    mp_i = int(round(eff_mp))
    zones = {
        "M": [mp_i, mp_i],
        "HMP": [int(round(eff_mp * 0.95)), int(round(eff_mp * 0.962))],
        "T": [int(round(eff_mp * 0.935)), int(round(eff_mp * 0.955))],
        "I": [int(round(eff_mp * 0.875)), int(round(eff_mp * 0.905))],
        "R": [int(round(eff_mp * 0.82)), int(round(eff_mp * 0.86))],
        "E": [
            int(round(eff_mp + max(40.0, eff_mp * 0.17))),
            int(round(eff_mp + max(65.0, eff_mp * 0.26))),
        ],
        "JOG": [
            int(round(eff_mp + max(55.0, eff_mp * 0.23))),
            int(round(eff_mp + max(85.0, eff_mp * 0.33))),
        ],
    }
    zones_display = {k: format_pace_range(v[0], v[1]) for k, v in zones.items()}
    return {
        "mp_sec": round(eff_mp, 1),
        "mp_str": format_pace_range(eff_mp, eff_mp),
        "mp_pace": format_pace_sec(eff_mp),
        "source_label": source_label,
        "zones": zones,
        "zones_display": zones_display,
    }


def resolve_athlete_pace_profile(
    student_or_profile: Dict[str, Any],
    mp_override: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Resolves an athlete's personal pace profile from current dynamic training fitness
    (never from outdated historical race PBs), in strict priority order:
    1. Explicit coach override (`mp_override`),
    2. Current dynamic training level (`dynamic_mp_sec` or `dynamic_training_vdot` / `effective_vdot`),
    3. Watch VO2max conservative estimation,
    4. Active plan / upcoming goal race target fallback (when no recent watch data exists),
    5. Training group / default aerobic baseline fallback.
    """
    data = student_or_profile or {}

    # 1. Explicit coach override
    if mp_override and str(mp_override).strip():
        ov_mp = parse_pace_or_finish_time_to_mp_sec(mp_override, race_type="marathon", input_kind="auto")
        if ov_mp:
            return build_pace_profile_from_mp(ov_mp, source_label=f"教练指定 ({str(mp_override).strip()})")

    # 2. Current dynamic training fitness (computed from recent runs, load & watch efficiency; NO historical PBs)
    dyn_mp = data.get("dynamic_mp_sec")
    dyn_src = str(data.get("dynamic_pace_source") or "").strip()
    if dyn_mp is not None and 160.0 <= float(dyn_mp or 0) <= 540.0:
        dyn_v = data.get("dynamic_training_vdot")
        lbl = dyn_src or (f"当前训练水平 (VDOT {float(dyn_v):.1f})" if dyn_v else "当前动态训练水平")
        return build_pace_profile_from_mp(float(dyn_mp), source_label=lbl)

    eff_vdot = data.get("dynamic_training_vdot") or data.get("effective_vdot") or data.get("vdot")
    if eff_vdot and float(eff_vdot or 0) >= 18.0:
        fm_s = vdot_to_race_time(float(eff_vdot), 42195.0)
        if fm_s > 0:
            lbl = dyn_src or f"当前训练水平 (VDOT {float(eff_vdot):.1f})"
            return build_pace_profile_from_mp(fm_s / 42.195, source_label=lbl)

    # 3. Watch VO2max conservative estimation (adjusted for typical marathon running economy)
    vo2 = data.get("vo2max")
    if vo2 and 28.0 <= float(vo2 or 0) <= 85.0:
        adj_v = float(vo2) * 0.85
        fm_s = vdot_to_race_time(adj_v, 42195.0)
        if fm_s > 0:
            return build_pace_profile_from_mp(
                fm_s / 42.195,
                source_label=f"当前跑力估算 (VO2max {int(round(float(vo2)))})",
            )

    # 4. Upcoming goal race / active plan target fallback (only when recent training data & VO2max are unavailable)
    goal_race = data.get("goal_race")
    if not goal_race and data.get("upcoming_races"):
        races = data.get("upcoming_races") or []
        a_races = [r for r in races if str(r.get("priority") or "").upper() in ("1", "A")]
        goal_race = a_races[0] if a_races else races[0]

    if isinstance(goal_race, dict) and goal_race.get("target_time"):
        r_name = str(goal_race.get("name") or "目标赛事").strip()
        r_type = str(goal_race.get("race_type") or "")
        if not r_type:
            if "半" in r_name or "half" in r_name.lower():
                r_type = "half"
            elif "10k" in r_name.lower() or "10公里" in r_name:
                r_type = "10k"
            elif "5k" in r_name.lower() or "5公里" in r_name:
                r_type = "5k"
            else:
                r_type = "marathon"
        if "trail" not in r_type.lower() and "越野" not in r_name:
            mp_val = parse_pace_or_finish_time_to_mp_sec(
                goal_race["target_time"], race_type=r_type, input_kind="finish_time"
            )
            if mp_val:
                return build_pace_profile_from_mp(
                    mp_val,
                    source_label=f"目标配速兜底 · {r_name} ({goal_race['target_time']})",
                )

    plan_info = data.get("plan_info") or {}
    plan_tt = data.get("plan_target_time") or plan_info.get("target_time")
    if plan_tt:
        p_race = str(plan_info.get("target_race_name") or data.get("target_race_name") or "")
        p_type = "half" if ("半" in p_race or "half" in p_race.lower()) else "marathon"
        mp_val = parse_pace_or_finish_time_to_mp_sec(plan_tt, race_type=p_type, input_kind="finish_time")
        if mp_val:
            return build_pace_profile_from_mp(mp_val, source_label=f"当前计划目标兜底 ({plan_tt})")

    # 5. Group baseline / default safe aerobic fallback (NEVER read historical PBs)
    grp_code = (
        data.get("training_group")
        or (data.get("recommended_group") or {}).get("group_code")
        or plan_info.get("template_group_code")
        or ""
    ).strip()
    grp_defaults = {
        "240组": 228.0,
        "A组": 255.0,
        "B组": 290.0,
        "C组": 330.0,
        "D组": 360.0,
        "E组": 390.0,
    }
    if grp_code in grp_defaults:
        return build_pace_profile_from_mp(grp_defaults[grp_code], source_label=f"{grp_code}基准估算")

    return build_pace_profile_from_mp(320.0, source_label="默认有氧基准 (待同步近期训练数据)")


def _compute_distance_range_from_duration(
    volume_rule: Dict[str, Any],
    pace_fast_sec: float,
    pace_slow_sec: float,
) -> Tuple[float, float, float, str, int]:
    """
    Converts a duration-based volume_rule and pace bounds [pace_fast_sec, pace_slow_sec]
    into (dist_km, dist_min_km, dist_max_km, distance_display, duration_minutes).
    """
    p_fast = max(150.0, min(pace_fast_sec, pace_slow_sec))
    p_slow = max(p_fast, max(pace_fast_sec, pace_slow_sec))
    mode = volume_rule.get("mode")

    if mode == "duration_min":
        min_m = int(volume_rule.get("min_minutes") or 60)
        d_min = round((min_m * 60.0) / p_slow, 1)
        # If single-point pace, allow +10min headroom for upper range
        eff_upper_min = min_m + 10 if abs(p_slow - p_fast) <= 3.0 else min_m
        d_max = round((eff_upper_min * 60.0) / p_fast, 1)
        if d_max < d_min:
            d_max = d_min
        d_mid = round((d_min + d_max) / 2.0, 1)
        disp = f"{d_min:g}-{d_max:g}+ km (≥{min_m}min)"
        return d_mid, d_min, d_max, disp, min_m

    if mode == "duration_max":
        max_m = int(volume_rule.get("max_minutes") or 45)
        min_m = int(volume_rule.get("min_minutes") or max(20, int(round(max_m * 0.67))))
        d_min = round((min_m * 60.0) / p_slow, 1)
        d_max = round((max_m * 60.0) / p_fast, 1)
        d_mid = round((d_min + d_max) / 2.0, 1)
        tag = "≤{}min弹性".format(max_m)
        disp = f"{d_min:g}-{d_max:g} km ({tag})"
        return d_mid, d_min, d_max, disp, max_m

    if mode == "duration_range":
        min_m = int(volume_rule.get("min_minutes") or 40)
        max_m = int(volume_rule.get("max_minutes") or min_m + 15)
        d_min = round((min_m * 60.0) / p_slow, 1)
        d_max = round((max_m * 60.0) / p_fast, 1)
        d_mid = round((d_min + d_max) / 2.0, 1)
        disp = f"{d_min:g}-{d_max:g} km ({min_m}-{max_m}min)"
        return d_mid, d_min, d_max, disp, max_m

    # duration_exact
    exact_m = int(volume_rule.get("minutes") or 50)
    d_min = round((exact_m * 60.0) / p_slow, 1)
    d_max = round((exact_m * 60.0) / p_fast, 1)
    d_mid = round((d_min + d_max) / 2.0, 1)
    suffix = "，可替跑休" if volume_rule.get("optional_rest") else ""
    if abs(d_max - d_min) <= 0.2:
        disp = f"{d_mid:g} km ({exact_m}min{suffix})"
    else:
        disp = f"{d_min:g}-{d_max:g} km ({exact_m}min{suffix})"
    return d_mid, d_min, d_max, disp, exact_m


def _append_week_desc_to_text(desc: str, week_description: str, expand_week_description: bool) -> str:
    clean_desc = (desc or "").strip()
    clean_wk = (week_description or "").strip()
    if not expand_week_description or not clean_wk:
        return clean_desc
    if "【本周周描述】" in clean_desc or clean_wk[:24] in clean_desc:
        return clean_desc
    block = f"📌 【本周周描述】\n{clean_wk}"
    return f"{clean_desc}\n{block}" if clean_desc else block


def personalize_day_workout_for_athlete(
    day_template: Dict[str, Any],
    pace_profile: Dict[str, Any],
    week_description: str = "",
    expand_week_description: bool = False,
    respect_manual_overrides: bool = True,
) -> Dict[str, Any]:
    """
    Resolves a single day's template workout against an athlete's personal pace table
    (producing concrete target_pace, distance_km / distance_display range, and
    expanded description including week_description when enabled).
    Fixed-pace System A schedules preserve their exact target_pace and distance_km.
    """
    day = copy.deepcopy(day_template)
    w_type = day.get("workout_type") or "easy_run"
    wk_desc = (week_description or "").strip()

    if w_type in ("rest", "travel"):
        day["distance_km"] = 0.0
        day["distance_display"] = day.get("distance_display") or "休息"
        day["target_pace"] = "—"
        day["description"] = _append_week_desc_to_text(
            day.get("description") or "完全跑休，主动恢复。",
            wk_desc,
            expand_week_description,
        )
        return day

    pace_rule = day.get("pace_rule") or {"mode": "fixed"}
    volume_rule = day.get("volume_rule") or {"mode": "fixed"}
    manual_pace = bool(day.get("manual_pace_override")) if respect_manual_overrides else False
    manual_dist = bool(day.get("manual_distance_override")) if respect_manual_overrides else False

    # Fixed System A schedule: keep exact distance and pace unchanged
    if pace_rule.get("mode") == "fixed" and volume_rule.get("mode") == "fixed":
        day["description"] = _append_week_desc_to_text(
            day.get("description") or "",
            wk_desc,
            expand_week_description,
        )
        return day

    mp_sec = float(pace_profile.get("mp_sec") or 270.0)
    mp_str = pace_profile.get("mp_str") or format_pace_range(mp_sec, mp_sec)
    src_label = pace_profile.get("source_label") or "个人目标配速"
    zones = pace_profile.get("zones") or {}

    # 1. Resolve target_pace bounds & formatted string from pace_rule
    p_fast = float(zones.get("E", [280, 310])[0])
    p_slow = float(zones.get("E", [280, 310])[1])
    computed_pace_str = day.get("target_pace") or "配速自控"
    pace_explain_lines: List[str] = []

    pr_mode = pace_rule.get("mode")
    if pr_mode == "relative_mp_offset":
        direction = pace_rule.get("direction", "slower")
        o_min = int(pace_rule.get("offset_min_s") or 10)
        o_max = int(pace_rule.get("offset_max_s") or o_min)
        if direction == "faster":
            p_fast = max(140.0, mp_sec - o_max)
            p_slow = max(p_fast, mp_sec - o_min)
            rule_txt = f"高于/快于目标马配{o_min}-{o_max}s" if o_min != o_max else f"高于目标马配{o_min}s"
        else:
            p_fast = mp_sec + o_min
            p_slow = mp_sec + o_max
            rule_txt = f"低于目标马配{o_min}-{o_max}s" if o_min != o_max else f"低于目标马配{o_min}s"
        computed_pace_str = format_pace_range(p_fast, p_slow)
        pace_explain_lines.append(f"• 目标配速：{computed_pace_str}（{rule_txt}）")

    elif pr_mode == "progression_relative_mp":
        segs = pace_rule.get("segments") or []
        seg_strs: List[str] = []
        all_bounds: List[float] = []
        v_min = float(volume_rule.get("min_km") or day.get("distance_km") or 22.0)
        v_max = float(volume_rule.get("max_km") or v_min)
        for seg in segs:
            pct = int(seg.get("pct") or 50)
            s_min = int(seg.get("slow_min_s") or 5)
            s_max = int(seg.get("slow_max_s") or s_min)
            near_mp = bool(seg.get("allow_near_mp"))
            direction = seg.get("direction", "slower")
            if direction == "faster":
                sf = max(140.0, mp_sec - s_max)
                ss = max(sf, mp_sec - s_min)
            else:
                sf = mp_sec if near_mp else (mp_sec + s_min)
                ss = mp_sec + s_max
            all_bounds.extend([sf, ss])
            seg_p = format_pace_range(sf, ss)
            seg_km_min = round(v_min * pct / 100.0, 1)
            seg_km_max = round(v_max * pct / 100.0, 1)
            km_rng = f"{seg_km_min:g}-{seg_km_max:g}km" if abs(seg_km_max - seg_km_min) >= 0.2 else f"{seg_km_min:g}km"
            seg_strs.append(f"{pct}%({km_rng}) {seg_p}")
            pace_explain_lines.append(f"• 渐快第{len(seg_strs)}段 {pct}%（约 {km_rng}）：{seg_p}")
        if all_bounds:
            p_fast = min(all_bounds)
            p_slow = max(all_bounds)
        computed_pace_str = " · ".join(
            f"{'前' if i == 0 else ('后' if i == len(segs) - 1 else '中')}{int(segs[i].get('pct') or 50)}% {format_pace_range(mp_sec if segs[i].get('allow_near_mp') else mp_sec + int(segs[i].get('slow_min_s') or 5), mp_sec + int(segs[i].get('slow_max_s') or 10))}"
            if segs[i].get("direction", "slower") != "faster"
            else f"{int(segs[i].get('pct') or 50)}% {format_pace_range(mp_sec - int(segs[i].get('slow_max_s') or 10), mp_sec - int(segs[i].get('slow_min_s') or 5))}"
            for i in range(len(segs))
        )

    elif pr_mode == "compound_interval":
        rep_m = int(pace_rule.get("rep_distance_m") or 800)
        reps = int(pace_rule.get("reps") or 8)
        rep_z = pace_rule.get("rep_zone") or "I"
        iz = zones.get(rep_z, zones.get("I", [mp_sec * 0.88, mp_sec * 0.91]))
        p_fast, p_slow = float(iz[0]), float(iz[1])
        iv_pace_str = format_pace_range(p_fast, p_slow)
        lap_f = int(round(p_fast * (rep_m / 1000.0)))
        lap_s = int(round(p_slow * (rep_m / 1000.0)))
        lap_str = (
            f"{lap_f // 60}'{lap_f % 60:02d}\"~{lap_s // 60}'{lap_s % 60:02d}\"/组"
            if abs(lap_s - lap_f) > 1
            else f"{lap_f // 60}'{lap_f % 60:02d}\"/组"
        )
        addon_km = float(pace_rule.get("addon_km") or 0.0)
        if addon_km > 0:
            a_min_s = int(pace_rule.get("addon_slow_min_s") or 15)
            a_max_s = int(pace_rule.get("addon_slow_max_s") or 30)
            ap_str = format_pace_range(mp_sec + a_min_s, mp_sec + a_max_s)
            computed_pace_str = f"{rep_m}m {iv_pace_str} ({lap_str}) · +{addon_km:g}k {ap_str}"
            pace_explain_lines.append(f"• {rep_m}m×{reps} 间歇段（I配）：{iv_pace_str}（单组约 {lap_str}）")
            pace_explain_lines.append(f"• +{addon_km:g}k 有氧/稳态段：{ap_str}（低于马配{a_min_s}-{a_max_s}s）")
        else:
            computed_pace_str = f"{rep_m}m {iv_pace_str} ({lap_str})"
            pace_explain_lines.append(f"• {rep_m}m×{reps} 间歇段（{rep_z}配）：{iv_pace_str}（单组约 {lap_str}）")
        if pace_rule.get("recovery_text"):
            pace_explain_lines.append(f"• 间歇调整：{pace_rule['recovery_text']}")

    elif pr_mode == "zone":
        z_key = str(pace_rule.get("zone") or "E").upper()
        z_bounds = zones.get(z_key, zones.get("E", [mp_sec + 45, mp_sec + 70]))
        p_fast, p_slow = float(z_bounds[0]), float(z_bounds[1])
        base_z_str = format_pace_range(p_fast, p_slow)
        if z_key == "JOG":
            opt_txt = "，可替跑休" if pace_rule.get("optional_rest") else ""
            computed_pace_str = f"{base_z_str} (JOG{opt_txt})"
            pace_explain_lines.append(f"• 恢复慢跑 (JOG)：{base_z_str}{'（疲劳高时可替换跑休）' if pace_rule.get('optional_rest') else ''}")
        elif z_key == "E":
            computed_pace_str = f"{base_z_str} (E配)"
            pace_explain_lines.append(f"• 低配速慢跑 (E配)：{base_z_str}")
        else:
            computed_pace_str = f"{base_z_str} ({z_key}配)"
            pace_explain_lines.append(f"• 目标配速 ({z_key}配)：{base_z_str}")

    if not manual_pace and pr_mode != "fixed":
        day["target_pace"] = computed_pace_str

    # 2. Resolve distance_km, distance_min_km, distance_max_km, distance_display
    vr_mode = volume_rule.get("mode")
    if not manual_dist and vr_mode != "fixed":
        if vr_mode in ("duration_min", "duration_max", "duration_range", "duration_exact"):
            d_mid, d_min, d_max, disp, dur_m = _compute_distance_range_from_duration(volume_rule, p_fast, p_slow)
            day["distance_km"] = d_mid
            day["distance_min_km"] = d_min
            day["distance_max_km"] = d_max
            day["distance_display"] = disp
            day["duration_minutes"] = dur_m
            pace_explain_lines.append(f"• 时长转距离范围：{disp}")
        elif vr_mode == "distance_range":
            d_min = float(volume_rule.get("min_km") or 10.0)
            d_max = float(volume_rule.get("max_km") or d_min)
            tot_min = volume_rule.get("total_min_km")
            d_mid = float(tot_min) if tot_min else round((d_min + d_max) / 2.0, 1)
            disp = f"{d_min:g}-{d_max:g} km (建议总距离≥{tot_min:g}km)" if tot_min else f"{d_min:g}-{d_max:g} km"
            day["distance_km"] = d_mid
            day["distance_min_km"] = d_min
            day["distance_max_km"] = d_max
            day["distance_display"] = disp
            day["duration_minutes"] = int(round((d_mid * ((p_fast + p_slow) / 2.0)) / 60.0))
            pace_explain_lines.append(f"• 目标距离范围：{disp}")
        elif vr_mode == "distance_min":
            d_min = float(volume_rule.get("min_km") or 10.0)
            d_max = float(volume_rule.get("max_km") or round(d_min + 2.0, 1))
            disp = f"{d_min:g}-{d_max:g} km (≥{d_min:g}km)"
            day["distance_km"] = d_min
            day["distance_min_km"] = d_min
            day["distance_max_km"] = d_max
            day["distance_display"] = disp
            day["duration_minutes"] = int(round((d_min * ((p_fast + p_slow) / 2.0)) / 60.0))
            pace_explain_lines.append(f"• 建议距离：{disp}")
        elif vr_mode == "compound_total_min":
            core_km = float(volume_rule.get("core_km") or 12.4)
            t_min = float(volume_rule.get("total_min_km") or core_km)
            t_max = float(volume_rule.get("total_max_km") or round(t_min + 2.0, 1))
            disp = f"{t_min:g}-{t_max:g} km (主课{core_km:g}km)"
            day["distance_km"] = t_min
            day["distance_min_km"] = t_min
            day["distance_max_km"] = t_max
            day["distance_display"] = disp
            day["duration_minutes"] = int(round((t_min * ((p_fast + p_slow) / 2.0)) / 60.0))
            pace_explain_lines.append(f"• 跑量要求：{disp}（含热身、间歇慢跑与冷身）")

    # 3. Rebuild clean personalized description preserving raw coach coaching cues + expanded week description
    raw_base_desc = (day.get("raw_coach_summary") or day.get("description") or "").strip()
    # Strip previous personalization block if re-personalizing a template
    if "🎯 个人配速与距离换算" in raw_base_desc:
        raw_base_desc = raw_base_desc.split("🎯 个人配速与距离换算", 1)[0].strip()
    if "📌 【本周周描述】" in raw_base_desc:
        raw_base_desc = raw_base_desc.split("📌 【本周周描述】", 1)[0].strip()

    desc_blocks: List[str] = []
    if raw_base_desc:
        desc_blocks.append(raw_base_desc)
    if pace_explain_lines:
        desc_blocks.append(f"🎯 个人配速与距离换算（依据当前马配基准 {mp_str} · {src_label}）：\n" + "\n".join(pace_explain_lines))
    if day.get("strength_detail_line") and day["strength_detail_line"] not in raw_base_desc:
        desc_blocks.append(day["strength_detail_line"])
    if day.get("coach_notes") and f"合练" not in raw_base_desc:
        desc_blocks.append(f"📍 合练提示：{day['coach_notes']}")

    merged_desc = "\n".join([b for b in desc_blocks if b])
    day["description"] = _append_week_desc_to_text(merged_desc, wk_desc, expand_week_description)
    day["personalized_mp_str"] = mp_str
    day["personalized_source"] = src_label
    return day


def extract_text_from_schedule_image(image_base64: str) -> str:
    """
    Uses dedicated OCR vision model (qwen3.5-ocr) via LLMClient to extract text verbatim from a schedule screenshot.
    Supports both longitudinal Excel schedules and 7-column multi-card calendar grids (COROS/RQ style).
    """
    if not image_base64:
        return ""
    mime_type = "image/jpeg"
    b64_clean = image_base64.strip()
    if "," in b64_clean:
        header, b64_clean = b64_clean.split(",", 1)
        if "image/png" in header.lower():
            mime_type = "image/png"
        elif "image/webp" in header.lower():
            mime_type = "image/webp"

    if llm_client._get_client() is None:
        raise ValueError("AI 视觉服务未配置 API Key，请使用文本粘贴或示例课表导入")

    try:
        raw_bytes = base64.b64decode(b64_clean, validate=True)
    except Exception:
        raise ValueError("课表图片编码无法解析")

    prompt = (
        "请完整、原样提取这张跑步周训练计划表图片中的所有文字。请先判断图片排版类型：\n"
        "1. 若为「横向多列周历卡片表」（顶部或各列标有 周一、周二、周三、周四、周五、周六、周日，每列内上下排列1张或多张训练卡片）：\n"
        "   - 先输出顶栏的周次标题（例如 `1周` 或 `第2周`）；\n"
        "   - 必须严格按照【周一】到【周日】逐列从上到下提取，严禁跨列横向混拼！\n"
        "   - 每列先单独输出一行 `周一` / `周二` ... `周日`；\n"
        "   - 如果同一天内有多张独立训练卡片（例如既有训练组卡片又有比赛组卡片），请在第二张及后续卡片前单独输出一行 `[卡片]`；\n"
        "   - 完整保留卡片内所有文字：包括 `（周描述）`、`（大）/（中）/（小）` 强度标记、时长/距离数字（如 `00:19:00`、`12.40 km`）、`高于/低于目标马配...`、`60%... 40%...`、`jog@55min`、`例：目标400...` 等。\n"
        "2. 若为「纵向日期列表 / Excel 表格」：\n"
        "   - 按原样保留标题、每日日期、星期、训练内容、各组配速（A/B/C/D/E 或 男/女）、底部体能练习(a/b/c)及注意事项，不要遗漏任何一行。"
    )
    content = llm_client.call_vision_ocr(
        image_bytes=raw_bytes,
        mime_type=mime_type,
        prompt=prompt,
        max_tokens=1800,
        max_pixels=1120 * 1120,
        scene="schedule_image_ocr",
    ).strip()
    if content and len(content) > 20:
        logger.info("[schedule_importer] Vision OCR succeeded via LLMClient")
        return content
    raise ValueError("未能从课表图片中提取出有效训练内容，请确保图片清晰完整")


def _is_card_header_line(ln: str) -> bool:
    s = ln.strip()
    if not s:
        return False
    if re.search(r"[\(（]周描述[\)）]", s):
        return True
    if re.match(rf"^{TRACK_GROUP_PATTERN}(?:\s*(?:配速日|强度日|轻松日|恢复日|长距离日?|动态调整日|休息日))?\s*(?:[\(（][大中小][\)）]|\s*[:：])", s):
        return True
    if re.match(r"^(?:配速日|强度日|轻松日|恢复日|长距离日?|动态调整日|休息日)(?:\s*[\(（][大中小][\)）]|\s*[:：]|$)", s):
        return True
    return False


def _split_day_into_cards(raw_lines: List[str]) -> List[List[str]]:
    """
    Splits a single day's raw lines into 1 or more distinct workout cards,
    handling explicit `[卡片]` / `---` markers as well as implicit card headers
    like `比赛组（小）：弹性时长` or `训练组配速日（小）：不低于10k`.
    """
    cards: List[List[str]] = []
    cur: List[str] = []
    for raw_ln in raw_lines:
        ln = raw_ln.strip()
        if not ln:
            continue
        if ln in ("[卡片]", "---", "==="):
            if cur:
                cards.append(cur)
                cur = []
            continue
        if cur and _is_card_header_line(ln):
            cards.append(cur)
            cur = [ln]
            continue
        cur.append(ln)
    if cur:
        cards.append(cur)
    return cards


def _extract_card_track_group(card_lines: List[str]) -> Optional[str]:
    if not card_lines:
        return None
    head = card_lines[0].strip()
    m = re.match(rf"^{TRACK_GROUP_PATTERN}", head)
    if m:
        return m.group(1)
    return None


def _is_week_description_card(card_lines: List[str]) -> bool:
    if not card_lines:
        return False
    head = card_lines[0].strip()
    if any(k in head for k in ("周描述", "周说明", "本周说明", "本周重点")):
        return True
    joined = " ".join(card_lines[:2])
    if "（周描述）" in joined or "(周描述)" in joined:
        return True
    return False


def _extract_intensity_meta(text: str) -> Tuple[str, str, str]:
    """Returns (intensity_level, intensity_label, intensity_code)."""
    m = re.search(r"[\(（]\s*([大中小])\s*[\)）]", text)
    if m:
        ch = m.group(1)
        if ch == "大":
            return "high", "强度：大", "大"
        if ch == "中":
            return "medium", "强度：中", "中"
        return "low", "强度：小", "小"
    if any(k in text for k in ("动态调整", "恢复训练", "可替换跑休", "jog")):
        return "recovery", "动态恢复", "调"
    if "强度日" in text or "间歇" in text:
        return "medium", "强度：中", "中"
    if "轻松" in text or "弹性时长" in text or "低配速慢跑" in text:
        return "low", "强度：小", "小"
    return "medium", "强度：中", "中"


def _parse_intensity_card(
    card_lines: List[str],
    w_i: int,
    grp: Dict[str, Any],
    day_date_iso: str,
    strength_dict: Dict[str, str],
    strength_rest_note: str,
    weekday_group_run_notes: Dict[int, str],
) -> Dict[str, Any]:
    """
    Parses a single System B (Intensity + Relative Pace + Time/Distance bound) workout card
    into structured `pace_rule`, `volume_rule`, intensity metadata, and default personalized fields.
    """
    g_code = grp["group_code"]
    header_line = card_lines[0].strip() if card_lines else "训练课"
    full_text = "\n".join(card_lines).strip()
    flat_text = " ".join(card_lines).strip()

    # Check strength footnote tag (a/b/c) if any
    strength_tag = None
    strength_detail = ""
    m_str = re.search(r"体能(?:训练|练习)\s*[\(（]?([a-dA-D])[\)）]?", flat_text)
    if m_str:
        strength_tag = m_str.group(1).lower()
        raw_ex = strength_dict.get(strength_tag, "")
        if raw_ex:
            rest_suffix = f"（{strength_rest_note}）" if strength_rest_note else ""
            strength_detail = f"💪 跑后体能训练({strength_tag})：{raw_ex}{rest_suffix}"
        else:
            strength_detail = f"💪 跑后完成体能训练({strength_tag})"

    # Clean card header to build concise title
    clean_title = re.sub(rf"^{TRACK_GROUP_PATTERN}\s*", "", header_line).strip()
    clean_title = re.sub(r"^[：:]\s*", "", clean_title).strip()
    if re.match(r"^[\(（][大中小][\)）]\s*[:：]", clean_title):
        clean_title = f"轻松跑{clean_title}"
    if not clean_title:
        clean_title = header_line

    # Rest card check
    if clean_title.startswith("休息") or clean_title == "跑休":
        return {
            "day_index": w_i + 1,
            "day_of_week": WEEKDAY_NAMES[w_i],
            "date": day_date_iso,
            "workout_type": "rest",
            "title": clean_title or "休息日",
            "distance_km": 0.0,
            "distance_display": "休息",
            "duration_minutes": 0,
            "target_pace": "—",
            "target_hr_zone": "Zone 1",
            "intensity_level": "rest",
            "intensity_label": "休息",
            "intensity_code": "休",
            "pace_rule": {"mode": "fixed"},
            "volume_rule": {"mode": "fixed"},
            "description": full_text or "完全跑休，主动恢复。",
            "has_strength": False,
            "strength_tag": None,
            "completed": False,
            "coach_notes": weekday_group_run_notes.get(w_i, ""),
        }

    intensity_level, intensity_label, intensity_code = _extract_intensity_meta(flat_text)

    # 1. Extract Pace Rule
    pace_rule: Dict[str, Any] = {"mode": "zone", "zone": "E"}

    # Check progression split percentages (e.g., 60%低于目标配速8-15s + 40%低于目标配速5-8s或靠近马配)
    prog_matches = re.findall(
        r"(\d{1,2})\s*%\s*(低于|慢于|高于|快于)?(?:目标)?(?:马配|配速)\s*(\d+)(?:\s*[-~～至]\s*(\d+))?\s*(?:s|秒)?([^\n]*)",
        full_text,
    )
    # Also check compound interval pattern: 800m*8+6k
    m_iv_card = re.search(
        r"(\d{3,4})\s*(?:m|米)\s*[*×xX]\s*(\d+)(?:\s*\+\s*(\d+(?:\.\d+)?)\s*(?:km|k|公里))?",
        flat_text,
        flags=re.IGNORECASE,
    )

    if len(prog_matches) >= 2:
        segments = []
        for pm in prog_matches:
            pct = int(pm[0])
            dir_kw = pm[1] or "低于"
            s1 = int(pm[2])
            s2 = int(pm[3]) if pm[3] else s1
            tail = pm[4] or ""
            direction = "faster" if dir_kw in ("高于", "快于") else "slower"
            allow_near_mp = "靠近马配" in tail or "接近马配" in tail or "贴近马配" in tail
            segments.append({
                "pct": pct,
                "direction": direction,
                "slow_min_s": min(s1, s2),
                "slow_max_s": max(s1, s2),
                "allow_near_mp": allow_near_mp,
            })
        pace_rule = {
            "mode": "progression_relative_mp",
            "segments": segments,
            "label": "渐快跑相对目标马配",
        }
    elif m_iv_card:
        rep_m = int(m_iv_card.group(1))
        reps = int(m_iv_card.group(2))
        addon_km = float(m_iv_card.group(3)) if m_iv_card.group(3) else 0.0
        rec_parts = []
        m_rec1 = re.search(r"快跑\s*\+\s*([^\n\)）]+)", flat_text)
        if m_rec1:
            rec_parts.append(f"组间{m_rec1.group(1).strip()}")
        m_rec2 = re.search(r"(\d+\s*(?:min|分钟)\s*调整[^\n]*)", full_text)
        if m_rec2:
            rec_parts.append(m_rec2.group(1).strip())
        pace_rule = {
            "mode": "compound_interval",
            "rep_distance_m": rep_m,
            "reps": reps,
            "rep_zone": "I",
            "recovery_text": "；".join(rec_parts) if rec_parts else "组间慢跑恢复",
            "addon_km": addon_km,
            "addon_zone": "MP_SLOWER",
            "addon_slow_min_s": 15,
            "addon_slow_max_s": 30,
        }
    else:
        m_rel = re.search(
            r"(低于|慢于|高于|快于)(?:目标)?(?:马配|配速)\s*(\d+)(?:\s*[-~～至]\s*(\d+))?\s*(?:s|秒)?",
            flat_text,
        )
        if m_rel:
            dir_kw = m_rel.group(1)
            o1 = int(m_rel.group(2))
            o2 = int(m_rel.group(3)) if m_rel.group(3) else o1
            direction = "faster" if dir_kw in ("高于", "快于") else "slower"
            pace_rule = {
                "mode": "relative_mp_offset",
                "direction": direction,
                "offset_min_s": min(o1, o2),
                "offset_max_s": max(o1, o2),
                "label": m_rel.group(0).strip(),
            }
        elif any(k in flat_text.lower() for k in ("jog", "动态调整", "恢复训练", "可替换跑休")):
            pace_rule = {
                "mode": "zone",
                "zone": "JOG",
                "optional_rest": "可替换跑休" in flat_text or "替换跑休" in flat_text,
                "label": "恢复慢跑 jog",
            }
        elif "半马配" in flat_text or "HMP" in flat_text.upper():
            pace_rule = {"mode": "zone", "zone": "HMP", "label": "半马配"}
        elif any(k in flat_text for k in ("乳酸阈", "门槛", "T配")):
            pace_rule = {"mode": "zone", "zone": "T", "label": "T配节奏"}
        elif "低配速慢跑" in flat_text or "轻松的配速" in flat_text or "轻松日" in flat_text or "弹性时长" in flat_text:
            pace_rule = {"mode": "zone", "zone": "E", "label": "低配速慢跑 (E配)"}
        elif "马配" in flat_text or "目标配速" in flat_text:
            pace_rule = {"mode": "zone", "zone": "M", "label": "目标马配"}

    # 2. Extract Volume Rule (Duration bounds, Distance bounds, Compound totals)
    volume_rule: Dict[str, Any] = {"mode": "distance_min", "min_km": 10.0, "max_km": 12.0}

    m_total_min = re.search(
        r"总距离\s*(?:建议)?(?:不低于|不少于|至少|>=|≥)\s*(\d+(?:\.\d+)?)\s*(?:km|k|公里)",
        flat_text,
        flags=re.IGNORECASE,
    )
    m_hub_km = re.search(r"(?:^|\n)\s*(\d+\.\d{1,2})\s*km\s*(?:\n|$)", full_text, flags=re.IGNORECASE)
    m_dist_rng = re.search(r"(\d+(?:\.\d+)?)\s*[-~～至]\s*(\d+(?:\.\d+)?)\s*(?:km|k|公里)", flat_text, flags=re.IGNORECASE)
    m_dist_min = re.search(
        r"(?:不低于|不少于|至少|>=|≥)\s*(\d+(?:\.\d+)?)\s*(?:km|k|公里)",
        flat_text,
        flags=re.IGNORECASE,
    )
    m_dur_min = re.search(r"(?:不低于|不少于|至少|>=|≥)\s*(\d+)\s*(?:min|分钟)", flat_text, flags=re.IGNORECASE)
    m_dur_max = re.search(r"(?:建议)?不超过\s*(\d+)\s*(?:min|分钟)", flat_text, flags=re.IGNORECASE)
    m_dur_rng = re.search(r"(\d+)\s*[-~～至]\s*(\d+)\s*(?:min|分钟)", flat_text, flags=re.IGNORECASE)
    m_dur_at = re.search(r"(?:jog\s*@\s*|@\s*|控制在\s*)(\d+)\s*(?:min|分钟)", flat_text, flags=re.IGNORECASE)
    m_dur_any = re.search(r"(\d+)\s*(?:min|分钟)", flat_text, flags=re.IGNORECASE)

    if m_iv_card:
        rep_m = int(m_iv_card.group(1))
        reps = int(m_iv_card.group(2))
        addon_km = float(m_iv_card.group(3)) if m_iv_card.group(3) else 0.0
        calc_core = round((rep_m * reps) / 1000.0 + addon_km, 2)
        core_km = float(m_hub_km.group(1)) if m_hub_km else calc_core
        tot_min_km = float(m_total_min.group(1)) if m_total_min else round(core_km + 3.0, 1)
        volume_rule = {
            "mode": "compound_total_min",
            "core_km": round(core_km, 1),
            "total_min_km": tot_min_km,
            "total_max_km": round(tot_min_km + 2.0, 1),
            "raw_label": f"主课{round(core_km, 1):g}km · 总距离≥{tot_min_km:g}k",
        }
    elif m_dist_rng:
        d1 = float(m_dist_rng.group(1))
        d2 = float(m_dist_rng.group(2))
        tot_min = float(m_total_min.group(1)) if m_total_min else None
        volume_rule = {
            "mode": "distance_range",
            "min_km": min(d1, d2),
            "max_km": max(d1, d2),
            "total_min_km": tot_min,
            "raw_label": m_dist_rng.group(0).strip(),
        }
    elif m_dist_min:
        d1 = float(m_dist_min.group(1))
        volume_rule = {
            "mode": "distance_min",
            "min_km": d1,
            "max_km": round(d1 + 2.0, 1),
            "raw_label": m_dist_min.group(0).strip(),
        }
    elif m_dur_min:
        mm = int(m_dur_min.group(1))
        volume_rule = {"mode": "duration_min", "min_minutes": mm, "raw_label": f"不低于{mm}min"}
    elif m_dur_max:
        mx = int(m_dur_max.group(1))
        volume_rule = {
            "mode": "duration_max",
            "min_minutes": max(20, int(round(mx * 0.67))),
            "max_minutes": mx,
            "raw_label": f"建议不超过{mx}min",
        }
    elif m_dur_rng:
        m1, m2 = int(m_dur_rng.group(1)), int(m_dur_rng.group(2))
        volume_rule = {
            "mode": "duration_range",
            "min_minutes": min(m1, m2),
            "max_minutes": max(m1, m2),
            "raw_label": m_dur_rng.group(0).strip(),
        }
    elif m_dur_at:
        m_ex = int(m_dur_at.group(1))
        volume_rule = {
            "mode": "duration_exact",
            "minutes": m_ex,
            "optional_rest": "可替换跑休" in flat_text or "替换跑休" in flat_text,
            "raw_label": m_dur_at.group(0).strip(),
        }
    elif m_dur_any and "2min慢跑" not in flat_text:
        m_ex = int(m_dur_any.group(1))
        volume_rule = {
            "mode": "duration_exact",
            "minutes": m_ex,
            "optional_rest": "可替换跑休" in flat_text or "替换跑休" in flat_text,
            "raw_label": m_dur_any.group(0).strip(),
        }
    else:
        m_single_km = re.search(r"(\d+(?:\.\d+)?)\s*(?:km|k|公里)", flat_text, flags=re.IGNORECASE)
        if m_single_km:
            dk = float(m_single_km.group(1))
            volume_rule = {
                "mode": "distance_min",
                "min_km": dk,
                "max_km": dk,
                "raw_label": m_single_km.group(0).strip(),
            }

    # 3. Determine workout_type & HR zone
    approx_km = float(
        volume_rule.get("total_min_km")
        or volume_rule.get("max_km")
        or volume_rule.get("min_km")
        or 10.0
    )
    if m_iv_card or "强度日" in header_line or "间歇" in flat_text:
        w_type = "interval"
        hr_zone = "Zone 4-5"
    elif "配速日" in header_line or "节奏" in header_line:
        if approx_km >= 18.0 or "渐快" in flat_text or "较长" in flat_text:
            w_type = "long_run"
            hr_zone = "Zone 3"
        else:
            w_type = "tempo_run"
            hr_zone = "Zone 3-4"
    elif "LSD" in flat_text.upper() or "长距离" in header_line or "耐力" in header_line:
        w_type = "long_run"
        hr_zone = "Zone 2-3"
    else:
        w_type = "easy_run"
        hr_zone = "Zone 1-2" if intensity_level == "recovery" else "Zone 2"

    # Build clean coach coaching summary lines (strip raw watch timestamps & redundant lines)
    body_lines = []
    for ln in card_lines[1:]:
        s = ln.strip()
        if not s:
            continue
        if re.match(r"^\d{2}:\d{2}:\d{2}$", s) or re.match(r"^\d+\.\d{1,2}\s*km$", s, flags=re.IGNORECASE):
            continue
        if re.match(r"^体能(?:训练|练习)\s*[\(（]?[a-dA-D][\)）]?$", s):
            continue
        body_lines.append(s)

    body_summary = "；".join(body_lines) if body_lines else ""
    raw_coach_summary = (
        f"【{g_code} · {intensity_label}】{clean_title}"
        + (f"：{body_summary}" if body_summary else "")
    )

    if strength_tag:
        clean_title += f" + 体能({strength_tag})"

    return {
        "day_index": w_i + 1,
        "day_of_week": WEEKDAY_NAMES[w_i],
        "date": day_date_iso,
        "workout_type": w_type,
        "title": clean_title,
        "distance_km": round(approx_km, 1),
        "distance_min_km": round(float(volume_rule.get("min_km") or approx_km), 1),
        "distance_max_km": round(float(volume_rule.get("max_km") or approx_km), 1),
        "distance_display": f"{approx_km:g} km",
        "duration_minutes": int(volume_rule.get("minutes") or volume_rule.get("max_minutes") or volume_rule.get("min_minutes") or round(approx_km * 5.0)),
        "target_pace": "待按个人马配换算",
        "target_hr_zone": hr_zone,
        "intensity_level": intensity_level,
        "intensity_label": intensity_label,
        "intensity_code": intensity_code,
        "pace_rule": pace_rule,
        "volume_rule": volume_rule,
        "raw_coach_summary": raw_coach_summary,
        "strength_detail_line": strength_detail,
        "description": raw_coach_summary,
        "has_strength": bool(strength_tag),
        "strength_tag": strength_tag,
        "completed": False,
        "coach_notes": weekday_group_run_notes.get(w_i, ""),
    }


def parse_weekly_schedule_text(
    raw_text: str,
    reference_year: Optional[int] = None,
    reference_mp: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Deterministically parses Chinese weekly running schedules under BOTH coaching systems:
    - System A: Quantitative group-pace schedules (A~E / Male~Female / fixed shorthand paces)
    - System B: Intensity-tiered (大/中/小) + Relative target-pace calendars (训练组/比赛组,
      马配 offsets, 渐快跑 splits, time-to-distance conversion, week_description cards)
    """
    year = reference_year or date.today().year
    lines = [ln.strip() for ln in (raw_text or "").splitlines() if ln.strip()]
    if not lines:
        raise ValueError("课表内容为空，请上传清晰的课表截图或粘贴课表文字")

    # 1. Extract Plan Title & Week Number
    plan_title = "周训练计划"
    source_week_index = 1
    body_start_idx = 0

    for idx, ln in enumerate(lines[:5]):
        m_only_wk = re.match(r"^(?:第\s*)?(\d{1,2})\s*周$", ln)
        if m_only_wk:
            source_week_index = int(m_only_wk.group(1))
            body_start_idx = idx + 1
            break
        if any(k in ln for k in ("训练计划", "课表", "预备", "戈", "马拉松", "赛中赛")) or re.search(r"第\s*\d+\s*周", ln):
            plan_title = ln
            m_wk = re.search(r"第\s*(\d+)\s*周", ln)
            if m_wk:
                source_week_index = int(m_wk.group(1))
            body_start_idx = idx + 1
            break

    # 2. Split into Daily Area, Strength Footnotes Area, and Precautions Area
    daily_lines: List[str] = []
    strength_lines: List[str] = []
    precaution_lines: List[str] = []

    current_section = "daily"
    for ln in lines[body_start_idx:]:
        # Skip standalone week header lines like "1周" or weekday column header lines like "周一 周二 周三 ..."
        m_stray_wk = re.match(r"^(?:第\s*)?(\d{1,2})\s*周$", ln)
        if m_stray_wk and current_section == "daily":
            source_week_index = int(m_stray_wk.group(1))
            continue
        wd_tokens_in_line = re.findall(r"(?:星期[一二三四五六日天]|周[一二三四五六日])", ln)
        if len(wd_tokens_in_line) >= 3 and len(re.sub(r"(?:星期[一二三四五六日天]|周[一二三四五六日]|[\s\|/，,])", "", ln)) == 0:
            continue

        if re.match(r"^(?:[1一][\.\、\s]*)?体能(?:练习|训练)\s*[:：]?$", ln) or re.match(r"^(?:[1一][\.\、\s]*)?体能(?:练习|训练)\s*[:：]", ln):
            current_section = "strength"
            after = re.sub(r"^(?:[1一][\.\、\s]*)?体能(?:练习|训练)\s*[:：]?", "", ln).strip()
            if after:
                strength_lines.append(after)
            continue
        if re.match(r"^(?:[2二][\.\、\s]*)?注意事项\s*[:：]?", ln):
            current_section = "precautions"
            after = re.sub(r"^(?:[2二][\.\、\s]*)?注意事项\s*[:：]?", "", ln).strip()
            if after:
                precaution_lines.append(after)
            continue

        if current_section == "daily":
            if re.match(r"^[a-cA-C][\.\、]", ln) and len(daily_lines) >= 7:
                current_section = "strength"
                strength_lines.append(ln)
            else:
                daily_lines.append(ln)
        elif current_section == "strength":
            strength_lines.append(ln)
        elif current_section == "precautions":
            precaution_lines.append(ln)

    # 3. Parse Strength Footnotes (a, b, c) & Interval rest rule
    strength_dict: Dict[str, str] = {}
    strength_rest_note = ""
    for sln in strength_lines:
        m_item = re.match(r"^([a-dA-D])[\.\、\s]+(.+)$", sln)
        if m_item:
            key = m_item.group(1).lower()
            strength_dict[key] = m_item.group(2).strip()
        elif sln.startswith("(") or sln.startswith("（") or "间歇" in sln:
            strength_rest_note = sln.strip("()（） ")
        elif strength_dict:
            last_k = list(strength_dict.keys())[-1]
            strength_dict[last_k] += " " + sln

    # 4. Parse Precautions & Group Run Hints (合练地点)
    precautions: List[str] = []
    weekday_group_run_notes: Dict[int, str] = {}
    for pln in precaution_lines:
        clean_p = re.sub(r"^\d+[\.\、\s]+", "", pln).strip()
        if clean_p:
            precautions.append(clean_p)
            if "合练" in clean_p or "体育场" in clean_p or "公园" in clean_p:
                clauses = re.split(r"[，,；;。]", clean_p)
                for cl in clauses:
                    for wd_str, wd_idx in WEEKDAY_MAP.items():
                        if wd_str in cl:
                            weekday_group_run_notes[wd_idx] = cl.strip()

    # 5. Segment Daily Lines into 7 Day Blocks (Mon..Sun)
    has_explicit_dates = any(re.search(r"\d{1,2}\s*月\s*\d{1,2}\s*日", ln) for ln in daily_lines)
    day_blocks: List[Dict[str, Any]] = []

    if has_explicit_dates:
        cur_block: Optional[Dict[str, Any]] = None
        for ln in daily_lines:
            m_date = re.match(r"^(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*(.*)$", ln)
            if m_date:
                if cur_block is not None:
                    day_blocks.append(cur_block)
                m_num = int(m_date.group(1))
                d_num = int(m_date.group(2))
                rem = m_date.group(3).strip()
                try:
                    dt_iso = date(year, m_num, d_num).isoformat()
                except Exception:
                    dt_iso = None
                cur_block = {
                    "month": m_num,
                    "day": d_num,
                    "date_iso": dt_iso,
                    "weekday_idx": len(day_blocks),
                    "raw_lines": [rem] if rem else [],
                }
            else:
                if cur_block is None:
                    cur_block = {
                        "month": None,
                        "day": None,
                        "date_iso": None,
                        "weekday_idx": 0,
                        "raw_lines": [],
                    }
                m_wd = re.match(r"^(星期[一二三四五六日天]|周[一二三四五六日])\s*(.*)$", ln)
                if m_wd:
                    wd_token = m_wd.group(1)
                    if wd_token in WEEKDAY_MAP:
                        cur_block["weekday_idx"] = WEEKDAY_MAP[wd_token]
                    rem_wd = m_wd.group(2).strip()
                    if rem_wd:
                        cur_block["raw_lines"].append(rem_wd)
                else:
                    cur_block["raw_lines"].append(ln)
        if cur_block is not None:
            day_blocks.append(cur_block)
    else:
        cur_block = None
        for ln in daily_lines:
            m_wd = re.match(r"^(?:【)?(星期[一二三四五六日天]|周[一二三四五六日])(?:】)?\s*[:：]?\s*(.*)$", ln)
            if m_wd:
                if cur_block is not None:
                    day_blocks.append(cur_block)
                wd_token = m_wd.group(1)
                rem_wd = m_wd.group(2).strip()
                cur_block = {
                    "month": None,
                    "day": None,
                    "date_iso": None,
                    "weekday_idx": WEEKDAY_MAP.get(wd_token, len(day_blocks)),
                    "raw_lines": [rem_wd] if rem_wd else [],
                }
            elif cur_block is not None:
                cur_block["raw_lines"].append(ln)
        if cur_block is not None:
            day_blocks.append(cur_block)

    # Ensure 7 day blocks ordered 0..6
    by_wd: Dict[int, Dict[str, Any]] = {}
    for idx, blk in enumerate(day_blocks):
        w_i = blk.get("weekday_idx")
        if w_i is None or w_i in by_wd or not (0 <= w_i <= 6):
            w_i = idx
        if 0 <= w_i <= 6:
            by_wd[w_i] = blk

    # Infer Monday date if any date_iso was parsed
    parsed_monday: Optional[date] = None
    for w_i, blk in by_wd.items():
        if blk.get("date_iso"):
            try:
                dt_obj = datetime.strptime(blk["date_iso"], "%Y-%m-%d").date()
                parsed_monday = dt_obj - timedelta(days=w_i)
                break
            except Exception:
                pass

    today = date.today()
    current_monday = today - timedelta(days=today.weekday())
    next_monday = current_monday + timedelta(days=7)
    default_monday = parsed_monday or next_monday

    # 5b. Split each day into cards & extract any Week Description card (`周描述`)
    week_description_parts: List[str] = []
    day_cards_by_wd: Dict[int, List[List[str]]] = {}
    for w_i in range(7):
        blk = by_wd.get(w_i)
        if not blk:
            day_cards_by_wd[w_i] = []
            continue
        cards = _split_day_into_cards(blk.get("raw_lines") or [])
        workout_cards: List[List[str]] = []
        for card in cards:
            if _is_week_description_card(card):
                card_title_clean = re.sub(r"[\(（]周描述[\)）]", "", card[0]).strip()
                if plan_title == "周训练计划" and card_title_clean:
                    plan_title = f"{card_title_clean} · 第{source_week_index}周"
                body = "\n".join(card[1:]).strip()
                if body:
                    week_description_parts.append(body)
                elif card_title_clean:
                    week_description_parts.append(card_title_clean)
            else:
                workout_cards.append(card)
        day_cards_by_wd[w_i] = workout_cards

    week_description = "\n".join(week_description_parts).strip()

    # 6. Detect Schedule System Style & Grouping Mode
    full_daily_text = "\n".join(
        " ".join(card) for w_i in range(7) for card in (day_cards_by_wd.get(w_i) or [])
    )
    all_raw_text = full_daily_text + "\n" + week_description

    pace_group_letters = sorted(
        list(set(re.findall(r"(?<![A-Za-z])([A-F])\s*[:：]\s*\d{3}", full_daily_text)))
    )
    has_gender_split = bool(
        re.search(r"男\s*[:：]?\s*\d{3}", full_daily_text)
        and re.search(r"女\s*[:：]?\s*\d{3}", full_daily_text)
    )

    detected_track_groups: List[str] = []
    for w_i in range(7):
        for card in day_cards_by_wd.get(w_i) or []:
            tg = _extract_card_track_group(card)
            if tg and tg not in detected_track_groups:
                detected_track_groups.append(tg)
    # Sort track groups in canonical order (训练组 first, 比赛组 second, etc.)
    detected_track_groups.sort(
        key=lambda g: TRACK_GROUP_ORDER.index(g) if g in TRACK_GROUP_ORDER else 999
    )

    has_intensity_markers = bool(
        re.search(r"[\(（][大中小][\)）]", full_daily_text)
        or re.search(r"(?:低于|高于|快于|慢于)(?:目标)?(?:马配|配速)", full_daily_text)
        or re.search(r"(?:配速日|强度日|轻松日|动态调整日|弹性时长|jog\s*@|低配速慢跑)", full_daily_text, flags=re.IGNORECASE)
        or bool(week_description)
    )
    has_fixed_shorthand = len(pace_group_letters) >= 2 or has_gender_split

    if has_fixed_shorthand and has_intensity_markers:
        schedule_style = "hybrid"
    elif has_intensity_markers and not has_fixed_shorthand:
        schedule_style = "intensity_relative"
    else:
        schedule_style = "fixed_group_pace"

    if len(pace_group_letters) >= 2:
        grouping_mode = "pace_groups"
        group_defs = [
            {
                "group_code": f"{letter}组",
                "short_key": letter,
                "group_name": f"预备队 {letter}组" if "预备" in plan_title or "戈" in plan_title else f"{letter}组",
                "badge_color": {"A": "rose", "B": "amber", "C": "emerald", "D": "sky", "E": "purple"}.get(letter, "amber"),
            }
            for letter in pace_group_letters
        ]
    elif has_gender_split:
        grouping_mode = "gender"
        group_defs = [
            {"group_code": "男组", "short_key": "男", "group_name": "男子组 (男)", "badge_color": "sky"},
            {"group_code": "女组", "short_key": "女", "group_name": "女子组 (女)", "badge_color": "rose"},
        ]
    elif len(detected_track_groups) >= 2:
        grouping_mode = "track_groups"
        group_defs = [
            {
                "group_code": tg,
                "short_key": tg,
                "group_name": (TRACK_GROUP_DISPLAY.get(tg) or {}).get("group_name", tg),
                "badge_color": (TRACK_GROUP_DISPLAY.get(tg) or {}).get("badge_color", "amber"),
            }
            for tg in detected_track_groups
        ]
    else:
        grouping_mode = "single"
        single_label = detected_track_groups[0] if len(detected_track_groups) == 1 else "全员组"
        group_defs = [
            {"group_code": single_label, "short_key": "ALL", "group_name": "全员标准组", "badge_color": "amber"},
        ]

    # Reference MP for default preview of System B schedules
    if reference_mp:
        ref_mp_sec = parse_pace_or_finish_time_to_mp_sec(reference_mp, input_kind="pace") or 270.0
    elif re.search(r"目标\s*400", full_daily_text):
        ref_mp_sec = 240.0
    else:
        ref_mp_sec = 270.0
    reference_pace_profile = build_pace_profile_from_mp(ref_mp_sec, source_label="参考示例马配")

    # 7. Helper to build a single day workout for System A (Quantitative Group Pace)
    def _build_system_a_day(w_i: int, raw_lines: List[str], grp: Dict[str, Any], day_date_iso: str) -> Dict[str, Any]:
        s_key = grp["short_key"]
        g_code = grp["group_code"]
        combined_text = " ".join(raw_lines).strip()

        strength_tag = None
        strength_detail = ""
        m_str = re.search(r"体能(?:训练|练习)\s*[\(（]?([a-dA-D])[\)）]?", combined_text)
        if m_str:
            strength_tag = m_str.group(1).lower()
            raw_ex = strength_dict.get(strength_tag, "")
            if raw_ex:
                rest_suffix = f"（{strength_rest_note}）" if strength_rest_note else ""
                strength_detail = f"💪 跑后体能训练({strength_tag})：{raw_ex}{rest_suffix}"
            else:
                strength_detail = f"💪 跑后完成体能训练({strength_tag})"

        run_lines = []
        for rl in raw_lines:
            cleaned = re.sub(r"体能(?:训练|练习)\s*[\(（]?[a-dA-D][\)）]?", "", rl).strip()
            if cleaned:
                run_lines.append(cleaned)
        run_text = " ".join(run_lines).strip()

        if not run_text or run_text.startswith("休息") or run_text == "跑休":
            rec_match = re.search(r"[\(（]([^\)）]+)[\)）]", run_text)
            rec_hint = rec_match.group(1).strip() if rec_match else ""
            title = f"休息恢复 ({rec_hint})" if rec_hint else "休息日"
            desc = f"完全跑休，主动恢复（{rec_hint}），保证充足睡眠与肌肉排酸。" if rec_hint else "完全跑休，保证充足睡眠，促进超量恢复。"
            return {
                "day_index": w_i + 1,
                "day_of_week": WEEKDAY_NAMES[w_i],
                "date": day_date_iso,
                "workout_type": "rest",
                "title": title,
                "distance_km": 0.0,
                "distance_display": "休息",
                "duration_minutes": 0,
                "target_pace": "—",
                "target_hr_zone": "Zone 1",
                "intensity_level": "rest",
                "intensity_label": "休息",
                "intensity_code": "休",
                "pace_rule": {"mode": "fixed"},
                "volume_rule": {"mode": "fixed"},
                "description": _append_week_desc_to_text(desc, week_description, False),
                "has_strength": False,
                "strength_tag": None,
                "completed": False,
                "coach_notes": weekday_group_run_notes.get(w_i, ""),
            }

        has_tempo = "节奏跑" in run_text
        has_interval = "间歇跑" in run_text or re.search(r"\d{3,4}\s*(?:米|m)\s*[×xX*]\s*\d+", run_text)

        if has_tempo and has_interval:
            tempo_dist = 16.0
            m_td = re.search(r"节奏跑\s*(\d+(?:\.\d+)?)\s*(?:km|k|公里)?", run_text, flags=re.IGNORECASE)
            if m_td:
                tempo_dist = float(m_td.group(1))

            iv_spec = "间歇跑"
            m_iv = re.search(r"(间歇跑\s*\d+\s*(?:米|m)\s*[×xX*]\s*\d+(?:组)?)", run_text, flags=re.IGNORECASE)
            if m_iv:
                iv_spec = m_iv.group(1).replace(" ", "")

            if grouping_mode == "gender":
                p_matches = re.findall(rf"{s_key}\s*[:：]?\s*([0-9\-~～]+(?:/km)?)", run_text, flags=re.IGNORECASE)
                p1 = format_shorthand_pace(p_matches[0]) if len(p_matches) >= 1 else "按目标配速"
                p2 = format_shorthand_pace(p_matches[1]) if len(p_matches) >= 2 else ""
                pace_str = f"节奏 {p1}" + (f" · 间歇 {p2}" if p2 else "")
            else:
                pace_str = "按分组配速执行"

            title = f"节奏跑{int(tempo_dist) if tempo_dist.is_integer() else tempo_dist}km + {iv_spec}"
            if strength_tag:
                title += f" + 体能({strength_tag})"

            desc_parts = [f"【复合专项课】{title}（{g_code}配速：{pace_str}）。"]
            if strength_detail:
                desc_parts.append(strength_detail)
            if w_i in weekday_group_run_notes:
                desc_parts.append(f"📍 合练提示：{weekday_group_run_notes[w_i]}")

            return {
                "day_index": w_i + 1,
                "day_of_week": WEEKDAY_NAMES[w_i],
                "date": day_date_iso,
                "workout_type": "interval",
                "title": title,
                "distance_km": tempo_dist,
                "distance_display": f"{tempo_dist:g} km",
                "duration_minutes": int(round(tempo_dist * 4.5)),
                "target_pace": pace_str,
                "target_hr_zone": "Zone 3-5",
                "intensity_level": "high",
                "intensity_label": "强度：大",
                "intensity_code": "大",
                "pace_rule": {"mode": "fixed"},
                "volume_rule": {"mode": "fixed"},
                "description": _append_week_desc_to_text("\n".join(desc_parts), week_description, False),
                "has_strength": bool(strength_tag),
                "strength_tag": strength_tag,
                "completed": False,
                "coach_notes": weekday_group_run_notes.get(w_i, ""),
            }

        if "间歇" in run_text:
            w_type = "interval"
            base_type_label = "间歇跑"
            hr_zone = "Zone 4-5"
            int_lv, int_lb, int_cd = "high", "强度：大", "大"
        elif "节奏" in run_text:
            w_type = "tempo_run"
            base_type_label = "节奏跑"
            hr_zone = "Zone 3-4"
            int_lv, int_lb, int_cd = "medium", "强度：中", "中"
        elif "LSD" in run_text.upper() or "长距离" in run_text:
            w_type = "long_run"
            base_type_label = "LSD(长距离轻松跑)" if "LSD" in run_text.upper() else "长距离跑"
            hr_zone = "Zone 2"
            int_lv, int_lb, int_cd = "low", "强度：小", "小"
        elif "耐力" in run_text:
            w_type = "long_run"
            base_type_label = "耐力跑"
            hr_zone = "Zone 2-3"
            int_lv, int_lb, int_cd = "medium", "强度：中", "中"
        else:
            w_type = "easy_run"
            base_type_label = "轻松跑"
            hr_zone = "Zone 2"
            int_lv, int_lb, int_cd = "low", "强度：小", "小"

        base_dist_km = 0.0
        duration_min = 0

        m_km = re.search(r"(\d+(?:\.\d+)?)\s*(?:km|k|公里)", run_text, flags=re.IGNORECASE)
        m_min = re.search(r"(\d+)\s*分钟", run_text)

        if m_km:
            base_dist_km = float(m_km.group(1))
        elif m_min:
            duration_min = int(m_min.group(1))
            pace_min_per_km = {
                "A": 5.0, "B": 5.3, "C": 5.7, "D": 6.0, "E": 6.4,
                "男": 5.4, "女": 6.0, "ALL": 5.6
            }.get(s_key, 5.6)
            base_dist_km = round((duration_min / pace_min_per_km) * 2.0) / 2.0

        eff_dist_km = base_dist_km
        group_custom_label = ""
        target_pace = "配速自控"

        if grouping_mode == "pace_groups":
            m_grp = re.search(
                rf"(?<![A-Za-z]){s_key}\s*[:：]\s*([0-9\-~～/]+)\s*(?:[\(（]([^\)）]+)[\)）])?",
                run_text,
            )
            if m_grp:
                raw_p = m_grp.group(1).strip()
                target_pace = format_shorthand_pace(raw_p)
                paren_note = (m_grp.group(2) or "").strip()
                if paren_note:
                    group_custom_label = paren_note
                    m_override_km = re.search(r"(\d+(?:\.\d+)?)\s*(?:km|k|公里)", paren_note, flags=re.IGNORECASE)
                    if m_override_km:
                        eff_dist_km = float(m_override_km.group(1))
        elif grouping_mode == "gender":
            m_gen = re.search(
                rf"{s_key}\s*[:：]?\s*([0-9\-~～/]+(?:/km)?)",
                run_text,
                flags=re.IGNORECASE,
            )
            if m_gen:
                target_pace = format_shorthand_pace(m_gen.group(1).strip())

        if target_pace == "配速自控" and duration_min > 0:
            target_pace = f"配速自控 ({duration_min}分钟)"

        if duration_min <= 0 and eff_dist_km > 0:
            duration_min = int(round(eff_dist_km * 5.5))

        dist_str = f"{int(eff_dist_km) if eff_dist_km.is_integer() else eff_dist_km}km"
        if m_min and not m_km:
            core_title = f"{base_type_label} {duration_min}分钟 (约{dist_str})"
        elif group_custom_label:
            core_title = f"{base_type_label} · {group_custom_label}"
        else:
            core_title = f"{base_type_label} {dist_str}"

        if strength_tag:
            core_title += f" + 体能({strength_tag})"

        desc_lines = []
        if target_pace and target_pace != "配速自控":
            desc_lines.append(f"【{g_code}课表】{core_title}，目标配速 {target_pace}。")
        else:
            desc_lines.append(f"【{g_code}课表】{core_title}（配速自控，保持有氧舒适节奏）。")

        if strength_detail:
            desc_lines.append(strength_detail)
        if w_i in weekday_group_run_notes:
            desc_lines.append(f"📍 合练安排：{weekday_group_run_notes[w_i]}")

        return {
            "day_index": w_i + 1,
            "day_of_week": WEEKDAY_NAMES[w_i],
            "date": day_date_iso,
            "workout_type": w_type,
            "title": core_title,
            "distance_km": eff_dist_km,
            "distance_display": f"{dist_str} ({duration_min}分钟)" if (m_min and not m_km) else dist_str,
            "duration_minutes": duration_min,
            "target_pace": target_pace,
            "target_hr_zone": hr_zone,
            "intensity_level": int_lv,
            "intensity_label": int_lb,
            "intensity_code": int_cd,
            "pace_rule": {"mode": "fixed"},
            "volume_rule": {"mode": "fixed"},
            "description": _append_week_desc_to_text("\n".join(desc_lines), week_description, False),
            "has_strength": bool(strength_tag),
            "strength_tag": strength_tag,
            "completed": False,
            "coach_notes": weekday_group_run_notes.get(w_i, ""),
        }

    # 8. Build the complete 7-day schedule for every detected group
    parsed_groups: List[Dict[str, Any]] = []
    is_race_week = "比赛周" in (plan_title + week_description)

    for grp in group_defs:
        g_days = []
        for w_i in range(7):
            d_iso = (default_monday + timedelta(days=w_i)).isoformat()
            cards = day_cards_by_wd.get(w_i) or []

            if schedule_style in ("intensity_relative", "hybrid") and grouping_mode in ("track_groups", "single"):
                g_key = grp["short_key"]
                if grouping_mode == "track_groups":
                    tagged_cards = [c for c in cards if _extract_card_track_group(c) == g_key]
                    untagged_cards = [c for c in cards if _extract_card_track_group(c) is None]
                    chosen_cards = tagged_cards if tagged_cards else untagged_cards
                else:
                    chosen_cards = cards

                if not chosen_cards:
                    if w_i == 6 and grp["group_code"] == "比赛组" and is_race_week:
                        rest_title = "比赛日 / 赛后休整"
                        rest_desc = "本周为比赛周，周日按各自参赛计划执行或赛后主动恢复（未参赛可与教练确认补排跑量）。"
                    elif grp["group_code"] == "比赛组" and is_race_week and w_i in (0, 2):
                        rest_title = "休息日（比赛周减量调整）"
                        rest_desc = "比赛周按教练建议增加休息日，充分储备糖原与神经兴奋性。"
                    else:
                        rest_title = "休息日"
                        rest_desc = "完全跑休，主动恢复，保证充足睡眠与规律作息。"
                    day_tpl = {
                        "day_index": w_i + 1,
                        "day_of_week": WEEKDAY_NAMES[w_i],
                        "date": d_iso,
                        "workout_type": "rest",
                        "title": rest_title,
                        "distance_km": 0.0,
                        "distance_display": "休息",
                        "duration_minutes": 0,
                        "target_pace": "—",
                        "target_hr_zone": "Zone 1",
                        "intensity_level": "rest",
                        "intensity_label": "休息",
                        "intensity_code": "休",
                        "pace_rule": {"mode": "fixed"},
                        "volume_rule": {"mode": "fixed"},
                        "description": rest_desc,
                        "has_strength": False,
                        "strength_tag": None,
                        "completed": False,
                        "coach_notes": weekday_group_run_notes.get(w_i, ""),
                    }
                    day_obj = personalize_day_workout_for_athlete(
                        day_tpl, reference_pace_profile, week_description, expand_week_description=False
                    )
                else:
                    # Parse primary card (and append secondary card info if multiple cards matched the same track)
                    day_tpl = _parse_intensity_card(
                        chosen_cards[0],
                        w_i,
                        grp,
                        d_iso,
                        strength_dict,
                        strength_rest_note,
                        weekday_group_run_notes,
                    )
                    day_obj = personalize_day_workout_for_athlete(
                        day_tpl, reference_pace_profile, week_description, expand_week_description=False
                    )
            else:
                blk = by_wd.get(w_i, {"raw_lines": ["休息"]})
                day_obj = _build_system_a_day(w_i, blk.get("raw_lines") or ["休息"], grp, d_iso)

            g_days.append(day_obj)

        weekly_km = round(sum(float(d["distance_km"] or 0.0) for d in g_days if d["workout_type"] != "rest"), 1)
        run_days_cnt = sum(1 for d in g_days if d["workout_type"] != "rest" and float(d["distance_km"] or 0.0) > 0)
        strength_days_cnt = sum(1 for d in g_days if d.get("has_strength"))

        sample_paces = [
            f"{d['day_of_week']} {d['target_pace']}"
            for d in g_days
            if d["workout_type"] in ("tempo_run", "interval", "long_run")
            and d["target_pace"] not in ("—", "配速自控")
            and not str(d["target_pace"]).startswith("配速自控")
        ]

        if schedule_style == "intensity_relative":
            pace_sum_str = (
                f"按个人目标马配自适应（示例 {reference_pace_profile['mp_str']}）"
                if grp["group_code"] == "训练组" or grouping_mode == "single"
                else "赛前弹性减量 / E与JOG低强度自适应"
            )
        else:
            pace_sum_str = " · ".join(sample_paces[:2]) if sample_paces else "按组别有氧配速控制"

        parsed_groups.append({
            "group_code": grp["group_code"],
            "short_key": grp["short_key"],
            "group_name": grp["group_name"],
            "badge_color": grp["badge_color"],
            "weekly_km": weekly_km,
            "days_per_week": run_days_cnt,
            "strength_days_count": strength_days_cnt,
            "pace_summary": pace_sum_str,
            "days": g_days,
        })

    if week_description and precautions:
        coach_review_note = f"{week_description}\n" + "；".join(precautions)
    elif week_description:
        coach_review_note = week_description
    elif precautions:
        coach_review_note = "；".join(precautions)
    else:
        coach_review_note = "请严格按所属分组配速执行，跑后及时完成体能训练与拉伸。"

    detected_terms = detect_glossary_terms(raw_text)

    return {
        "plan_title": plan_title,
        "source_week_index": source_week_index,
        "schedule_style": schedule_style,
        "grouping_mode": grouping_mode,
        "week_description": week_description,
        "expand_week_description": False,
        "reference_mp_str": reference_pace_profile["mp_str"],
        "reference_pace_profile": reference_pace_profile,
        "detected_terms": detected_terms,
        "parsed_monday": parsed_monday.isoformat() if parsed_monday else None,
        "default_monday": default_monday.isoformat(),
        "current_monday": current_monday.isoformat(),
        "next_monday": next_monday.isoformat(),
        "strength_footnotes": strength_dict,
        "strength_rest_note": strength_rest_note,
        "precautions": precautions,
        "weekday_group_run_notes": {WEEKDAY_NAMES[k]: v for k, v in weekday_group_run_notes.items()},
        "coach_review_note": coach_review_note,
        "groups": parsed_groups,
        "raw_text": raw_text,
    }
