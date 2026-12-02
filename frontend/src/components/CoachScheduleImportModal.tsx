"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import apiClient, { formatBeijingTime } from "@/lib/apiClient";
import { showToast, askConfirm } from "@/components/ui/UiFeedbackProvider";
import {
  Upload,
  Sparkles,
  Calendar,
  Users,
  CheckCircle2,
  Edit3,
  FileText,
  Image as ImageIcon,
  Loader2,
  X,
  Check,
  Dumbbell,
  MapPin,
  AlertCircle,
  Send,
  BookmarkPlus,
  BookOpen,
  Eye,
  Search,
} from "lucide-react";

interface CoachScheduleImportModalProps {
  isOpen: boolean;
  clubId: string;
  coachUid: string;
  students: any[];
  onClose: () => void;
  onAssignedSuccess: (result?: any) => void;
  onNavigateToDrafts?: () => void;
}

const FALLBACK_GLOSSARY = [
  {
    id: "intensity_high",
    category: "intensity_and_day_type",
    category_label: "强度分级与课型",
    term: "（大）/ 高强度课",
    aliases: ["（大）", "(大)"],
    short_meaning: "本周核心高负荷日，通常为长距离耐力极限、大强度间歇或比赛日",
    detail: "生理负荷高（Zone 4-5 / 高累计冲击），前后两天通常需穿插轻松跑、动态调整日或跑休。",
    example: "强度日（大）：5km×3 间歇",
  },
  {
    id: "intensity_medium",
    category: "intensity_and_day_type",
    category_label: "强度分级与课型",
    term: "（中）/ 中等强度课",
    aliases: ["（中）", "(中)"],
    short_meaning: "核心质量课（如间歇、长距离渐快跑、门槛巡航）",
    detail: "对有氧耐力或最大摄氧量形成有效刺激但可控恢复，约占周总负荷主体。",
    example: "训练组强度日（中）：800m*8+6k；训练组配速日（中）：22-26k 渐快跑",
  },
  {
    id: "intensity_low",
    category: "intensity_and_day_type",
    category_label: "强度分级与课型",
    term: "（小）/ 低强度课",
    aliases: ["（小）", "(小)"],
    short_meaning: "中小压力有氧跑或比赛周减量维持跑",
    detail: "用于积累基础跑量或维持赛前跑感、促进毛细血管与线粒体恢复，忌冲刺拼速度。",
    example: "训练组配速日（小）：不低于10k；轻松日（小）：不低于75min",
  },
  {
    id: "intensity_recovery",
    category: "intensity_and_day_type",
    category_label: "强度分级与课型",
    term: "动态调整日 / 调",
    aliases: ["动态调整日", "恢复训练", "可替换跑休"],
    short_meaning: "可依据当天 HRV、睡眠和双腿疲劳度在恢复慢跑（JOG）与跑休间弹性切换",
    detail: "若晨起静息心率升高或下肢酸痛，可直接替换为完全跑休、拉伸或泡沫轴。",
    example: "动态调整日：恢复训练，可替换跑休 或 jog@55min",
  },
  {
    id: "track_training_vs_race",
    category: "intensity_and_day_type",
    category_label: "强度分级与课型",
    term: "训练组 vs 比赛组",
    aliases: ["训练组", "比赛组"],
    short_meaning: "同周双轨并行：本周无大赛队员走「训练组」，本周参赛队员走「比赛组」",
    detail: "比赛组在大赛前主动减少单次时长（如≤45min 弹性跑）与周中大强度课，保证比赛日 TSB 为正值。",
    example: "本周有全马/半马参赛计划的队员自动归入「比赛组」",
  },
  {
    id: "week_description",
    category: "intensity_and_day_type",
    category_label: "强度分级与课型",
    term: "周描述 / 周重点说明",
    aliases: ["周描述", "比赛周建议"],
    short_meaning: "整周的训练周期定位、休跑天数调整、日常轻松跑时长及作息补给要求",
    detail: "保留在周课表顶部作为全周总指导原则展示，不重复写入每天执行说明。",
    example: "比赛周建议：增加1-2天休息日，日常轻松跑控制在45min左右",
  },
  {
    id: "mp_pace",
    category: "pace_and_zones",
    category_label: "配速代号与相对偏移",
    term: "马配 / 目标马配 (MP)",
    aliases: ["马配", "MP"],
    short_meaning: "依据队员近期实际训练水平动态计算出的当前马拉松配速基准",
    detail: "系统优先依据近 6-8 周实跑表现、CTL/TSB 与手表效率动态换算当前马配，再按教练相对偏离规则推算本堂课配速。",
    example: "当前动态马配基准 4:30/km -> 低于马配15-30s 即 4:45-5:00/km",
  },
  {
    id: "slower_than_mp",
    category: "pace_and_zones",
    category_label: "配速代号与相对偏移",
    term: "低于目标马配 N 秒",
    aliases: ["低于目标马配", "低于目标配速", "非低配速慢跑"],
    short_meaning: "注意教练习惯：这里的「低于」指速度更慢（配速数字更大：MP + N秒）",
    detail: "在跑步语境中「配速低于马配 15-30s」意为速度比马配慢 15-30 秒（保持一定配速压力的有氧稳态跑），并非纯 JOG。",
    example: "当前马配 4:30/km，低于15-30s = 4:45-5:00/km",
  },
  {
    id: "progression_pace",
    category: "pace_and_zones",
    category_label: "配速代号与相对偏移",
    term: "渐快跑 (Progression)",
    aliases: ["渐快跑", "60%", "40%"],
    short_meaning: "分段提速跑（如前 60% 稍慢控制，后 40% 逐渐逼近马配）",
    detail: "锻炼疲劳状态下的肌糖原节约能力与后程配速控制能力，系统会按占比拆算每段配速与公里数。",
    example: "22-26k 渐快跑：60% 低于马配8-15s · 40% 低于5-8s或靠近马配",
  },
  {
    id: "i_pace",
    category: "pace_and_zones",
    category_label: "配速代号与相对偏移",
    term: "I配 / 间歇跑（800m*8+6k）",
    aliases: ["I配", "800m*8", "间歇"],
    short_meaning: "95%~100% VO2max 高强度间歇配速 + 附加有氧里程",
    detail: "例如「800m*8+6k」指 8 组 800m I配快跑（组间 2min 慢跑）后再接 6km 有氧稳态，主课 12.4km，含热身冷身总距离建议≥16km。",
    example: "动态马配 4:30/km -> 800m I配约 3:57-4:05/km（单组约 3'10\"-3'16\"）",
  },
  {
    id: "e_and_jog_pace",
    category: "pace_and_zones",
    category_label: "配速代号与相对偏移",
    term: "低配速慢跑 (E配) / jog",
    aliases: ["低配速慢跑", "E配", "jog", "慢跑"],
    short_meaning: "轻松有氧慢跑（E配）与最轻恢复慢跑（JOG，可呼吸交谈）",
    detail: "用于累计有氧跑量与排酸恢复；结合时间标记如 jog@55min 时系统自动换算为对应公里数范围。",
    example: "不低于75min（E配）/ jog@55min（JOG恢复）",
  },
  {
    id: "shorthand_pace",
    category: "symbols_and_metrics",
    category_label: "符号缩写与生理指标",
    term: "40x / 415 / 三位数字简写",
    aliases: ["40x", "415", "400"],
    short_meaning: "三位数字代表「分秒/km」，x 表示个位区间（如 40x = 4:00-4:09/km）",
    detail: "例如 420-415 即 4:20-4:15/km；40x-415 表示约 4:08-4:15/km。",
    example: "400 = 4:00/km；40x = 4分0几秒配速",
  },
];

const WORKOUT_TYPE_OPTIONS = [
  { value: "easy_run", label: "轻松跑" },
  { value: "tempo_run", label: "节奏跑" },
  { value: "interval", label: "间歇跑" },
  { value: "long_run", label: "耐力/LSD" },
  { value: "cross_training", label: "体能/交叉" },
  { value: "rest", label: "休息" },
];

const REFERENCE_MP_OPTIONS = [
  { key: "ref:240", mpSec: 240, label: "参考示例 · 马配 4:00/km (全马约 2:48:47)" },
  { key: "ref:270", mpSec: 270, label: "参考示例 · 马配 4:30/km (全马约 3:09:53)" },
  { key: "ref:300", mpSec: 300, label: "参考示例 · 马配 5:00/km (全马约 3:31:00)" },
  { key: "ref:330", mpSec: 330, label: "参考示例 · 马配 5:30/km (全马约 3:52:05)" },
];

function fmtPaceSec(sec: number): string {
  const s = Math.max(120, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function fmtPaceRange(fastSec: number, slowSec: number): string {
  const f = Math.max(120, Math.round(Math.min(fastSec, slowSec)));
  const s = Math.max(120, Math.round(Math.max(fastSec, slowSec)));
  if (Math.abs(s - f) <= 1) return `${fmtPaceSec(f)}/km`;
  return `${fmtPaceSec(f)}-${fmtPaceSec(s)}/km`;
}

function parseMpInputToSec(raw: string): number | null {
  const s = String(raw || "").trim().replace(/\/(km|公里)\s*$/i, "").trim();
  if (!s) return null;
  if (/^[2-9]\d{2}$/.test(s)) {
    const mins = Number(s[0]);
    const secs = Number(s.slice(1));
    if (secs >= 0 && secs <= 59) return mins * 60 + secs;
  }
  const parts = s.split(":").map((p) => Number(p.trim()));
  if (parts.some((n) => Number.isNaN(n))) return null;
  if (parts.length === 3) {
    const tot = parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (tot >= 6500 && tot <= 30000) return tot / 42.195;
  } else if (parts.length === 2) {
    const [a, b] = parts;
    if (b < 0 || b >= 60) return null;
    if (a === 2 && b >= 30) {
      return (a * 3600 + b * 60) / 42.195;
    }
    if (a >= 2 && a <= 9) return a * 60 + b;
  }
  return null;
}

function buildPaceProfileFromMpSec(mpSec: number, sourceLabel: string) {
  const eff = Math.max(160, Math.min(540, mpSec));
  const mpI = Math.round(eff);
  const zones: Record<string, [number, number]> = {
    M: [mpI, mpI],
    HMP: [Math.round(eff * 0.95), Math.round(eff * 0.962)],
    T: [Math.round(eff * 0.935), Math.round(eff * 0.955)],
    I: [Math.round(eff * 0.875), Math.round(eff * 0.905)],
    R: [Math.round(eff * 0.82), Math.round(eff * 0.86)],
    E: [Math.round(eff + Math.max(40, eff * 0.17)), Math.round(eff + Math.max(65, eff * 0.26))],
    JOG: [Math.round(eff + Math.max(55, eff * 0.23)), Math.round(eff + Math.max(85, eff * 0.33))],
  };
  const zones_display: Record<string, string> = {};
  Object.entries(zones).forEach(([k, [f, s]]) => {
    zones_display[k] = fmtPaceRange(f, s);
  });
  return {
    mp_sec: Math.round(eff * 10) / 10,
    mp_str: fmtPaceRange(eff, eff),
    source_label: sourceLabel,
    zones,
    zones_display,
  };
}

function stripWeekDescFromText(desc: string): string {
  const s = (desc || "").trim();
  if (s.includes("📌 【本周周描述】")) {
    return s.split("📌 【本周周描述】")[0].trim();
  }
  return s;
}

function appendWeekDescPreview(desc: string, weekDesc: string, expand: boolean): string {
  const cleanDesc = stripWeekDescFromText(desc);
  const cleanWk = (weekDesc || "").trim();
  if (!expand || !cleanWk) return cleanDesc;
  if (cleanDesc.includes("【本周周描述】") || (cleanWk.length >= 16 && cleanDesc.includes(cleanWk.slice(0, 16)))) {
    return cleanDesc;
  }
  const block = `📌 【本周周描述】\n${cleanWk}`;
  return cleanDesc ? `${cleanDesc}\n${block}` : block;
}

function personalizeDayPreview(day: any, profile: any, weekDesc: string, expandWeekDesc: boolean) {
  if (!day) return day;
  if (day.workout_type === "rest" || day.workout_type === "travel") {
    return {
      ...day,
      description: day.manual_description_override
        ? day.description
        : appendWeekDescPreview(day.description || "完全跑休，主动恢复。", weekDesc, expandWeekDesc),
    };
  }
  const paceRule = day.pace_rule || { mode: "fixed" };
  const volumeRule = day.volume_rule || { mode: "fixed" };
  if (paceRule.mode === "fixed" && volumeRule.mode === "fixed") {
    return {
      ...day,
      description: day.manual_description_override
        ? day.description
        : appendWeekDescPreview(day.description || "", weekDesc, expandWeekDesc),
    };
  }
  if (!profile) return day;

  const mpSec = Number(profile.mp_sec || 270);
  const mpStr = profile.mp_str || fmtPaceRange(mpSec, mpSec);
  const srcLabel = profile.source_label || "目标马配";
  const zones = profile.zones || {};

  let pFast = Number((zones.E && zones.E[0]) || mpSec + 45);
  let pSlow = Number((zones.E && zones.E[1]) || mpSec + 70);
  let computedPace = day.target_pace || "配速自控";
  const explainLines: string[] = [];

  if (paceRule.mode === "relative_mp_offset") {
    const oMin = Number(paceRule.offset_min_s || 10);
    const oMax = Number(paceRule.offset_max_s || oMin);
    if (paceRule.direction === "faster") {
      pFast = Math.max(140, mpSec - oMax);
      pSlow = Math.max(pFast, mpSec - oMin);
      computedPace = fmtPaceRange(pFast, pSlow);
      explainLines.push(`• 目标配速：${computedPace}（高于/快于目标马配${oMin === oMax ? oMin : `${oMin}-${oMax}`}s）`);
    } else {
      pFast = mpSec + oMin;
      pSlow = mpSec + oMax;
      computedPace = fmtPaceRange(pFast, pSlow);
      explainLines.push(`• 目标配速：${computedPace}（低于目标马配${oMin === oMax ? oMin : `${oMin}-${oMax}`}s）`);
    }
  } else if (paceRule.mode === "progression_relative_mp") {
    const segs = paceRule.segments || [];
    const bounds: number[] = [];
    const vMin = Number(volumeRule.min_km || day.distance_km || 22);
    const vMax = Number(volumeRule.max_km || vMin);
    const parts: string[] = [];
    segs.forEach((seg: any, idx: number) => {
      const pct = Number(seg.pct || 50);
      const sMin = Number(seg.slow_min_s || 5);
      const sMax = Number(seg.slow_max_s || sMin);
      const sf = seg.direction === "faster" ? Math.max(140, mpSec - sMax) : seg.allow_near_mp ? mpSec : mpSec + sMin;
      const ss = seg.direction === "faster" ? Math.max(sf, mpSec - sMin) : mpSec + sMax;
      bounds.push(sf, ss);
      const segP = fmtPaceRange(sf, ss);
      const prefix = idx === 0 ? "前" : idx === segs.length - 1 ? "后" : "中";
      parts.push(`${prefix}${pct}% ${segP}`);
      const km1 = Math.round((vMin * pct) / 10) / 10;
      const km2 = Math.round((vMax * pct) / 10) / 10;
      const kmTxt = Math.abs(km2 - km1) >= 0.2 ? `${km1}-${km2}km` : `${km1}km`;
      explainLines.push(`• 渐快第${idx + 1}段 ${pct}%（约 ${kmTxt}）：${segP}`);
    });
    if (bounds.length > 0) {
      pFast = Math.min(...bounds);
      pSlow = Math.max(...bounds);
    }
    computedPace = parts.join(" · ");
  } else if (paceRule.mode === "compound_interval") {
    const repM = Number(paceRule.rep_distance_m || 800);
    const reps = Number(paceRule.reps || 8);
    const iz = zones[paceRule.rep_zone || "I"] || zones.I || [mpSec * 0.88, mpSec * 0.91];
    pFast = Number(iz[0]);
    pSlow = Number(iz[1]);
    const ivPace = fmtPaceRange(pFast, pSlow);
    const lapF = Math.round(pFast * (repM / 1000));
    const lapS = Math.round(pSlow * (repM / 1000));
    const lapTxt = `${Math.floor(lapF / 60)}'${String(lapF % 60).padStart(2, "0")}"~${Math.floor(lapS / 60)}'${String(lapS % 60).padStart(2, "0")}"/组`;
    const addonKm = Number(paceRule.addon_km || 0);
    if (addonKm > 0) {
      const aMin = Number(paceRule.addon_slow_min_s || 15);
      const aMax = Number(paceRule.addon_slow_max_s || 30);
      const apStr = fmtPaceRange(mpSec + aMin, mpSec + aMax);
      computedPace = `${repM}m ${ivPace} (${lapTxt}) · +${addonKm}k ${apStr}`;
      explainLines.push(`• ${repM}m×${reps} 间歇段（I配）：${ivPace}（单组约 ${lapTxt}）`);
      explainLines.push(`• +${addonKm}k 有氧/稳态段：${apStr}（低于马配${aMin}-${aMax}s）`);
    } else {
      computedPace = `${repM}m ${ivPace} (${lapTxt})`;
      explainLines.push(`• ${repM}m×${reps} 间歇段：${ivPace}（单组约 ${lapTxt}）`);
    }
    if (paceRule.recovery_text) explainLines.push(`• 间歇调整：${paceRule.recovery_text}`);
  } else if (paceRule.mode === "zone") {
    const zKey = String(paceRule.zone || "E").toUpperCase();
    const zb = zones[zKey] || zones.E || [mpSec + 45, mpSec + 70];
    pFast = Number(zb[0]);
    pSlow = Number(zb[1]);
    const baseStr = fmtPaceRange(pFast, pSlow);
    if (zKey === "JOG") {
      computedPace = `${baseStr} (JOG${paceRule.optional_rest ? "，可替跑休" : ""})`;
      explainLines.push(`• 恢复慢跑 (JOG)：${baseStr}${paceRule.optional_rest ? "（疲劳高时可替换跑休）" : ""}`);
    } else if (zKey === "E") {
      computedPace = `${baseStr} (E配)`;
      explainLines.push(`• 低配速慢跑 (E配)：${baseStr}`);
    } else {
      computedPace = `${baseStr} (${zKey}配)`;
      explainLines.push(`• 目标配速 (${zKey}配)：${baseStr}`);
    }
  }

  let nextDist = day.distance_km;
  let nextDisp = day.distance_display || `${day.distance_km || 0} km`;
  if (!day.manual_distance_override && volumeRule.mode !== "fixed") {
    const pf = Math.max(150, Math.min(pFast, pSlow));
    const ps = Math.max(pf, Math.max(pFast, pSlow));
    if (volumeRule.mode === "duration_min") {
      const mMin = Number(volumeRule.min_minutes || 60);
      const d1 = Math.round(((mMin * 60) / ps) * 10) / 10;
      const upperM = Math.abs(ps - pf) <= 3 ? mMin + 10 : mMin;
      const d2 = Math.max(d1, Math.round(((upperM * 60) / pf) * 10) / 10);
      nextDist = Math.round(((d1 + d2) / 2) * 10) / 10;
      nextDisp = `${d1}-${d2}+ km (≥${mMin}min)`;
      explainLines.push(`• 时长转距离范围：${nextDisp}`);
    } else if (volumeRule.mode === "duration_max") {
      const mMax = Number(volumeRule.max_minutes || 45);
      const mMin = Number(volumeRule.min_minutes || Math.max(20, Math.round(mMax * 0.67)));
      const d1 = Math.round(((mMin * 60) / ps) * 10) / 10;
      const d2 = Math.round(((mMax * 60) / pf) * 10) / 10;
      nextDist = Math.round(((d1 + d2) / 2) * 10) / 10;
      nextDisp = `${d1}-${d2} km (≤${mMax}min弹性)`;
      explainLines.push(`• 时长转距离范围：${nextDisp}`);
    } else if (volumeRule.mode === "duration_range") {
      const mMin = Number(volumeRule.min_minutes || 40);
      const mMax = Number(volumeRule.max_minutes || mMin + 15);
      const d1 = Math.round(((mMin * 60) / ps) * 10) / 10;
      const d2 = Math.round(((mMax * 60) / pf) * 10) / 10;
      nextDist = Math.round(((d1 + d2) / 2) * 10) / 10;
      nextDisp = `${d1}-${d2} km (${mMin}-${mMax}min)`;
      explainLines.push(`• 时长转距离范围：${nextDisp}`);
    } else if (volumeRule.mode === "duration_exact") {
      const exM = Number(volumeRule.minutes || 50);
      const d1 = Math.round(((exM * 60) / ps) * 10) / 10;
      const d2 = Math.round(((exM * 60) / pf) * 10) / 10;
      nextDist = Math.round(((d1 + d2) / 2) * 10) / 10;
      const suf = volumeRule.optional_rest ? "，可替跑休" : "";
      nextDisp = Math.abs(d2 - d1) <= 0.2 ? `${nextDist} km (${exM}min${suf})` : `${d1}-${d2} km (${exM}min${suf})`;
      explainLines.push(`• 时长转距离范围：${nextDisp}`);
    } else if (volumeRule.mode === "distance_range") {
      const d1 = Number(volumeRule.min_km || 10);
      const d2 = Number(volumeRule.max_km || d1);
      const totMin = volumeRule.total_min_km ? Number(volumeRule.total_min_km) : null;
      nextDist = totMin || Math.round(((d1 + d2) / 2) * 10) / 10;
      nextDisp = totMin ? `${d1}-${d2} km (建议总距离≥${totMin}km)` : `${d1}-${d2} km`;
      explainLines.push(`• 目标距离范围：${nextDisp}`);
    } else if (volumeRule.mode === "distance_min") {
      const d1 = Number(volumeRule.min_km || 10);
      const d2 = Number(volumeRule.max_km || d1 + 2);
      nextDist = d1;
      nextDisp = `${d1}-${d2} km (≥${d1}km)`;
      explainLines.push(`• 建议距离：${nextDisp}`);
    } else if (volumeRule.mode === "compound_total_min") {
      const cKm = Number(volumeRule.core_km || 12.4);
      const tMin = Number(volumeRule.total_min_km || cKm);
      const tMax = Number(volumeRule.total_max_km || tMin + 2);
      nextDist = tMin;
      nextDisp = `${tMin}-${tMax} km (主课${cKm}km)`;
      explainLines.push(`• 跑量要求：${nextDisp}（含热身、间歇慢跑与冷身）`);
    }
  }

  let nextDesc = day.description || "";
  if (!day.manual_description_override) {
    let rawBase = (day.raw_coach_summary || day.description || "").trim();
    if (rawBase.includes("🎯 个人配速与距离换算")) {
      rawBase = rawBase.split("🎯 个人配速与距离换算")[0].trim();
    }
    if (rawBase.includes("📌 【本周周描述】")) {
      rawBase = rawBase.split("📌 【本周周描述】")[0].trim();
    }
    const blocks: string[] = [];
    if (rawBase) blocks.push(rawBase);
    if (explainLines.length > 0) {
      blocks.push(`🎯 个人配速与距离换算（依据当前马配基准 ${mpStr} · ${srcLabel}）：\n${explainLines.join("\n")}`);
    }
    if (day.strength_detail_line && !rawBase.includes(day.strength_detail_line)) {
      blocks.push(day.strength_detail_line);
    }
    if (day.coach_notes && !rawBase.includes("合练")) {
      blocks.push(`📍 合练提示：${day.coach_notes}`);
    }
    nextDesc = appendWeekDescPreview(blocks.join("\n"), weekDesc, expandWeekDesc);
  }

  return {
    ...day,
    distance_km: nextDist,
    distance_display: nextDisp,
    target_pace: day.manual_pace_override ? day.target_pace : computedPace,
    description: nextDesc,
  };
}

export default function CoachScheduleImportModal({
  isOpen,
  clubId,
  coachUid,
  students = [],
  onClose,
  onAssignedSuccess,
  onNavigateToDrafts,
}: CoachScheduleImportModalProps) {
  const [inputMode, setInputMode] = useState<"image" | "text">("image");
  const [imagePreview, setImagePreview] = useState<string>("");
  const [rawText, setRawText] = useState<string>("");
  const [presets, setPresets] = useState<any[]>([]);
  const [glossary, setGlossary] = useState<any[]>([]);
  const [showGlossary, setShowGlossary] = useState<boolean>(false);
  const [glossaryQuery, setGlossaryQuery] = useState<string>("");
  const [glossaryCategory, setGlossaryCategory] = useState<string>("all");
  const [activePresetId, setActivePresetId] = useState<string>("");
  const [parsing, setParsing] = useState<boolean>(false);
  const [parseError, setParseError] = useState<string>("");

  // Parsed state
  const [parsedData, setParsedData] = useState<any | null>(null);
  const [planTitle, setPlanTitle] = useState<string>("");
  const [sourceWeekIndex, setSourceWeekIndex] = useState<number>(2);
  const [coachReviewNote, setCoachReviewNote] = useState<string>("");
  const [weekDescription, setWeekDescription] = useState<string>("");
  const [expandWeekDescription, setExpandWeekDescription] = useState<boolean>(false);
  const [dateAnchorMode, setDateAnchorMode] = useState<"next_week" | "parsed_date" | "current_week" | "custom">("next_week");
  const [customMonday, setCustomMonday] = useState<string>("");
  const [groups, setGroups] = useState<any[]>([]);
  const [selectedGroupCode, setSelectedGroupCode] = useState<string>("");
  const [memberPaceProfiles, setMemberPaceProfiles] = useState<Record<string, any>>({});
  const [memberPaceOverrides, setMemberPaceOverrides] = useState<Record<string, string>>({});
  const [previewAthleteId, setPreviewAthleteId] = useState<string>("ref:240");

  // Member -> group_code mapping (or "" for skip)
  const [memberGroupMap, setMemberGroupMap] = useState<Record<string, string>>({});
  const [memberFilterGroup, setMemberFilterGroup] = useState<string>("all");
  const [memberSearch, setMemberSearch] = useState<string>("");
  const [saveAsTemplates, setSaveAsTemplates] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submittingMode, setSubmittingMode] = useState<"draft" | "publish" | null>(null);
  const [lastDispatchResult, setLastDispatchResult] = useState<any | null>(null);
  const [rollingBackBatchId, setRollingBackBatchId] = useState<string | null>(null);
  const [showBatchHistory, setShowBatchHistory] = useState<boolean>(false);
  const [recentBatches, setRecentBatches] = useState<any[]>([]);
  const [loadingBatches, setLoadingBatches] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      fetchPresets();
      fetchRecentBatches();
      setLastDispatchResult(null);
      setSaveAsTemplates(false);
    }
  }, [isOpen]);

  async function fetchRecentBatches() {
    if (!clubId) return;
    setLoadingBatches(true);
    try {
      const res = await apiClient.get(`/api/coach/plan/club-batches?club_id=${clubId}&limit=10`);
      if (res.data?.batches) {
        setRecentBatches(res.data.batches);
      }
    } catch (err) {
      console.error("Failed to load recent batches:", err);
    } finally {
      setLoadingBatches(false);
    }
  }

  async function handleRollbackBatch(batchId: string) {
    if (!batchId || rollingBackBatchId) return;
    setRollingBackBatchId(batchId);
    try {
      const res = await apiClient.post(`/api/coach/plan/club-batches/${batchId}/rollback`, {
        operator_uid: coachUid,
      });
      showToast(res.data?.message || "✅ 已成功撤回该批次派发，队员原课表已完整恢复！");
      if (lastDispatchResult?.batch_id === batchId) {
        setLastDispatchResult(null);
      }
      await fetchRecentBatches();
      onAssignedSuccess();
    } catch (err: any) {
      showToast(err.response?.data?.detail || "撤回派发失败，请稍后重试");
    } finally {
      setRollingBackBatchId(null);
    }
  }

  async function fetchPresets() {
    try {
      const res = await apiClient.get("/api/coach/plan/import-presets");
      if (res.data?.presets) {
        setPresets(res.data.presets);
      }
      if (res.data?.glossary) {
        setGlossary(res.data.glossary);
      }
    } catch (err) {
      console.error("Failed to load schedule presets:", err);
    }
  }

  function applyParsedResult(resData: any) {
    const p = resData.parsed_schedule;
    if (!p) return;
    setParsedData(p);
    setPlanTitle(p.plan_title || "周训练计划");
    setSourceWeekIndex(p.source_week_index || 1);
    setCoachReviewNote(p.coach_review_note || "");
    setWeekDescription(p.week_description || "");
    setExpandWeekDescription(false);
    setSaveAsTemplates(false);
    setGroups(p.groups || []);
    if (resData.glossary) {
      setGlossary(resData.glossary);
    }
    if (resData.member_pace_profiles) {
      setMemberPaceProfiles(resData.member_pace_profiles);
    }
    if (p.groups && p.groups.length > 0) {
      setSelectedGroupCode(p.groups[0].group_code);
    }
    if (p.raw_text) {
      setRawText(p.raw_text);
    }
    if (p.parsed_monday) {
      setDateAnchorMode("parsed_date");
      setCustomMonday(p.parsed_monday);
    } else {
      setDateAnchorMode("next_week");
      setCustomMonday(p.next_monday || "");
    }

    const recMap = resData.recommended_member_mapping || {};
    const initialMap: Record<string, string> = {};
    const validCodes = (p.groups || []).map((g: any) => g.group_code);
    students.forEach((s: any) => {
      const uid = s.user_id;
      if (recMap[uid] && validCodes.includes(recMap[uid])) {
        initialMap[uid] = recMap[uid];
      } else if (s.training_group && validCodes.includes(s.training_group)) {
        initialMap[uid] = s.training_group;
      } else if (validCodes.length > 0) {
        initialMap[uid] = validCodes[0];
      }
    });
    setMemberGroupMap(initialMap);

    // Default preview athlete: first assigned member with pace profile, else reference 4:00 or 4:30
    const firstStu = students.find((s: any) => initialMap[s.user_id] && resData.member_pace_profiles?.[s.user_id]);
    if (firstStu) {
      setPreviewAthleteId(firstStu.user_id);
    } else if (p.reference_mp_str?.startsWith("4:00")) {
      setPreviewAthleteId("ref:240");
    } else {
      setPreviewAthleteId("ref:270");
    }
  }

  async function handleParseSchedule(opts?: { presetId?: string; imgB64?: string; textOverride?: string }) {
    setParsing(true);
    setParseError("");
    try {
      const payload: any = {
        club_id: clubId,
        operator_uid: coachUid,
      };
      if (opts?.presetId) {
        payload.preset_id = opts.presetId;
      } else if (opts?.imgB64) {
        payload.image_base64 = opts.imgB64;
      } else if (opts?.textOverride !== undefined) {
        payload.raw_text = opts.textOverride;
      } else if (inputMode === "image" && imagePreview) {
        payload.image_base64 = imagePreview;
      } else if (rawText.trim()) {
        payload.raw_text = rawText.trim();
      } else {
        setParseError("请先上传课表截图、粘贴课表文字，或点击上方示例课表");
        setParsing(false);
        return;
      }

      const res = await apiClient.post("/api/coach/plan/import-weekly-schedule", payload);
      applyParsedResult(res.data);
    } catch (err: any) {
      setParseError(err.response?.data?.detail || "识别课表失败，请检查图片清晰度或改用文字粘贴");
    } finally {
      setParsing(false);
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    readImageFile(file);
  }

  function readImageFile(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      const b64 = String(reader.result || "");
      setImagePreview(b64);
      setInputMode("image");
      setActivePresetId("");
      handleParseSchedule({ imgB64: b64 });
    };
    reader.readAsDataURL(file);
  }

  function handlePasteClipboard(e: React.ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.indexOf("image") !== -1) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          readImageFile(file);
          return;
        }
      }
    }
  }

  const effectiveMonday = useMemo(() => {
    if (!parsedData) return customMonday;
    if (dateAnchorMode === "next_week") return parsedData.next_monday;
    if (dateAnchorMode === "current_week") return parsedData.current_monday;
    if (dateAnchorMode === "parsed_date") return parsedData.parsed_monday || parsedData.default_monday;
    return customMonday || parsedData.default_monday;
  }, [parsedData, dateAnchorMode, customMonday]);

  function addDaysIso(mondayIso: string, offset: number): string {
    if (!mondayIso) return "";
    const parts = mondayIso.split("-").map(Number);
    if (parts.length !== 3) return mondayIso;
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + offset));
    return dt.toISOString().slice(0, 10);
  }

  const effectiveSunday = useMemo(() => addDaysIso(effectiveMonday, 6), [effectiveMonday]);

  const activeGroupObj = useMemo(
    () => groups.find((g) => g.group_code === selectedGroupCode) || groups[0] || null,
    [groups, selectedGroupCode]
  );

  const effectiveMemberPaceProfiles = useMemo(() => {
    const map: Record<string, any> = { ...(memberPaceProfiles || {}) };
    Object.entries(memberPaceOverrides || {}).forEach(([uid, ov]) => {
      const trimmed = String(ov || "").trim();
      if (!trimmed) return;
      const parsedMp = parseMpInputToSec(trimmed);
      if (parsedMp) {
        map[uid] = buildPaceProfileFromMpSec(parsedMp, `教练指定 (${trimmed})`);
      }
    });
    return map;
  }, [memberPaceProfiles, memberPaceOverrides]);

  const activePreviewProfile = useMemo(() => {
    if (previewAthleteId.startsWith("ref:")) {
      const sec = Number(previewAthleteId.slice(4)) || 240;
      const opt = REFERENCE_MP_OPTIONS.find((o) => o.key === previewAthleteId);
      return buildPaceProfileFromMpSec(sec, opt ? opt.label.replace(/^参考示例 · /, "") : "参考马配");
    }
    if (effectiveMemberPaceProfiles[previewAthleteId]) {
      return effectiveMemberPaceProfiles[previewAthleteId];
    }
    return parsedData?.reference_pace_profile || buildPaceProfileFromMpSec(270, "参考马配 4:30/km");
  }, [previewAthleteId, effectiveMemberPaceProfiles, parsedData]);

  const hasDynamicScheduleRules = useMemo(() => {
    if (!parsedData) return false;
    if (parsedData.schedule_style && parsedData.schedule_style !== "fixed_group_pace") return true;
    return groups.some((g) =>
      (g.days || []).some(
        (d: any) =>
          (d.pace_rule && d.pace_rule.mode && d.pace_rule.mode !== "fixed") ||
          (d.volume_rule && d.volume_rule.mode && d.volume_rule.mode !== "fixed")
      )
    );
  }, [parsedData, groups]);

  const previewDays = useMemo(() => {
    if (!activeGroupObj) return [];
    return (activeGroupObj.days || []).map((d: any) =>
      personalizeDayPreview(d, activePreviewProfile, weekDescription, expandWeekDescription)
    );
  }, [activeGroupObj, activePreviewProfile, weekDescription, expandWeekDescription]);

  const detectedTermIds = useMemo(() => {
    return new Set<string>((parsedData?.detected_terms || []).map((t: any) => t.id));
  }, [parsedData]);

  const effectiveGlossary = useMemo(() => {
    return glossary && glossary.length > 0 ? glossary : FALLBACK_GLOSSARY;
  }, [glossary]);

  const filteredGlossary = useMemo(() => {
    const q = glossaryQuery.trim().toLowerCase();
    return effectiveGlossary.filter((item: any) => {
      if (glossaryCategory !== "all" && item.category !== glossaryCategory) return false;
      if (!q) return true;
      const hay = [item.term, item.short_meaning, item.detail, item.example, ...(item.aliases || [])]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [effectiveGlossary, glossaryCategory, glossaryQuery]);

  function handleUpdateDayField(groupCode: string, dayIdx: number, field: string, value: any) {
    setGroups((prev) =>
      prev.map((g) => {
        if (g.group_code !== groupCode) return g;
        const nextDays = (g.days || []).map((d: any, idx: number) => {
          if (idx !== dayIdx) return d;
          const updated = { ...d, [field]: value };
          if (field === "target_pace") {
            updated.manual_pace_override = true;
          } else if (field === "distance_km") {
            updated.manual_distance_override = true;
            updated.distance_display = `${value} km`;
          } else if (field === "description") {
            updated.manual_description_override = true;
          }
          if (field === "workout_type" && value === "rest") {
            updated.distance_km = 0;
            updated.distance_display = "休息";
            updated.target_pace = "—";
          }
          return updated;
        });
        const totKm =
          Math.round(
            nextDays.reduce(
              (acc: number, d: any) => acc + (d.workout_type === "rest" ? 0 : Number(d.distance_km) || 0),
              0
            ) * 10
          ) / 10;
        const runDays = nextDays.filter(
          (d: any) => d.workout_type !== "rest" && (Number(d.distance_km) || 0) > 0
        ).length;
        return {
          ...g,
          days: nextDays,
          weekly_km: totKm,
          days_per_week: runDays,
        };
      })
    );
  }

  async function handleSetMemberGroup(uid: string, groupCode: string) {
    setMemberGroupMap((prev) => ({
      ...prev,
      [uid]: groupCode,
    }));
    // Also persist to club_memberships in background if a real group is chosen
    if (clubId && groupCode) {
      try {
        await apiClient.post(`/api/team/${clubId}/member-group`, {
          operator_uid: coachUid,
          target_uid: uid,
          training_group: groupCode,
        });
      } catch (err) {
        // non-blocking
      }
    }
  }

  const groupMemberCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    groups.forEach((g) => {
      counts[g.group_code] = 0;
    });
    Object.values(memberGroupMap).forEach((code) => {
      if (code && counts[code] !== undefined) {
        counts[code] += 1;
      }
    });
    return counts;
  }, [groups, memberGroupMap]);

  const totalSelectedMembers = useMemo(
    () => Object.values(memberGroupMap).filter((code) => Boolean(code)).length,
    [memberGroupMap]
  );

  const filteredStudents = useMemo(() => {
    return students.filter((s: any) => {
      const assigned = memberGroupMap[s.user_id] || "";
      if (memberFilterGroup === "unassigned" && assigned !== "") return false;
      if (memberFilterGroup !== "all" && memberFilterGroup !== "unassigned" && assigned !== memberFilterGroup) {
        return false;
      }
      if (memberSearch.trim()) {
        const q = memberSearch.trim().toLowerCase();
        const nameMatch = String(s.display_name || "").toLowerCase().includes(q);
        const grpMatch = assigned.toLowerCase().includes(q);
        return nameMatch || grpMatch;
      }
      return true;
    });
  }, [students, memberGroupMap, memberFilterGroup, memberSearch]);

  const activePlanSelectedCount = useMemo(() => {
    return students.filter((s: any) => memberGroupMap[s.user_id] && s.plan_info?.has_active_plan).length;
  }, [students, memberGroupMap]);

  async function handleSubmitBatchAssign(asDraft: boolean) {
    if (!parsedData || groups.length === 0 || totalSelectedMembers === 0 || submitting) return;

    if (!asDraft && activePlanSelectedCount > 0) {
      const ok = await askConfirm(
        `⚠️ 正式生效确认：\n\n您选择了【直接正式发布并生效】（共 ${totalSelectedMembers} 人，其中 ${activePlanSelectedCount} 人当前已有正在执行的 AI/教练周期计划）。\n\n• 正式发布将立即更新这 ${totalSelectedMembers} 位队员 ${effectiveMonday} ~ ${effectiveSunday} 当周的正式课表（历史打卡 100% 保留，原课表自动生成备份快照，可随时一键回退）。\n• 如果您希望先让教练逐人核对、不立即改动队员当前课表，请点击取消并选择【📝 存入待审草案】。\n\n确认立即正式发布并生效吗？`
      );
      if (!ok) return;
    }

    setSubmitting(true);
    setSubmittingMode(asDraft ? "draft" : "publish");
    try {
      const groupAssignments = groups.map((g) => {
        const uids = students
          .map((s: any) => s.user_id)
          .filter((uid: string) => memberGroupMap[uid] === g.group_code);
        return {
          group_code: g.group_code,
          group_name: g.group_name,
          badge_color: g.badge_color,
          pace_summary: g.pace_summary,
          days: g.days,
          user_ids: uids,
        };
      });

      const cleanedOverrides: Record<string, string> = {};
      Object.entries(memberPaceOverrides || {}).forEach(([uid, val]) => {
        if (String(val || "").trim()) {
          cleanedOverrides[uid] = String(val).trim();
        }
      });

      const res = await apiClient.post("/api/coach/plan/batch-assign-imported-week", {
        club_id: clubId,
        operator_uid: coachUid,
        plan_title: planTitle,
        source_week_index: sourceWeekIndex,
        target_monday: effectiveMonday,
        coach_review_note: coachReviewNote,
        week_description: weekDescription,
        expand_week_description: false,
        member_pace_overrides: cleanedOverrides,
        as_draft: asDraft,
        save_as_templates: saveAsTemplates,
        group_assignments: groupAssignments,
      });

      const resultObj = {
        ...res.data,
        as_draft: asDraft,
        plan_title: planTitle,
        target_monday: effectiveMonday,
      };
      setLastDispatchResult(resultObj);
      showToast(
        res.data?.message ||
          (asDraft
            ? `✅ 已为 ${totalSelectedMembers} 位队员存入待审草案，可前往工作台审阅转正！`
            : `✅ 已正式发布 ${effectiveMonday.slice(5)}~${effectiveSunday.slice(5)} 周课表并生效！`)
      );
      await fetchRecentBatches();
      onAssignedSuccess(resultObj);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "派发周课表失败");
    } finally {
      setSubmitting(false);
      setSubmittingMode(null);
    }
  }

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
      onPaste={handlePasteClipboard}
    >
      <div className="bg-[#121215] border border-white/15 rounded-3xl w-full max-w-6xl max-h-[94vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Top Header */}
        <div className="px-6 py-4 bg-[#18181c] border-b border-white/10 flex items-center justify-between gap-4 shrink-0">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-white/5 text-zinc-300 border border-white/10">
                周课表双体系智能导入与按人换算
              </span>
              <h2 className="text-base sm:text-lg font-bold text-white">
                导入主教练周课表（兼容 A~E/男女固定配速 &amp; 大/中/小强度+目标马配自适应课表）
              </h2>
            </div>
            <p className="text-xs text-zinc-400 mt-1">
              支持 Excel 截图与高驰/RQ 周历卡片截图（Ctrl+V 直接粘贴），自动识别强度等级、保留周描述并在顶部展示，按队员当前动态训练水平自动换算配速与距离范围
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setShowGlossary((prev) => {
                  const next = !prev;
                  if (next) setShowBatchHistory(false);
                  return next;
                });
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition flex items-center gap-1.5 cursor-pointer ${
                showGlossary
                  ? "bg-[#FC4C02] text-white border-[#FC4C02] shadow-sm"
                  : "bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] text-[var(--rgm-text)] border-[var(--rgm-border)]"
              }`}
              title="查看教练排课常用术语、强度分级、相对马配换算与缩略语对照"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#FC4C02]" style={showGlossary ? { color: "#ffffff" } : undefined} />
              <span>常用术语与缩略语对照</span>
              {detectedTermIds.size > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                    showGlossary ? "bg-black/20 text-white" : "bg-[#FC4C02]/15 text-[#FC4C02]"
                  }`}
                >
                  {detectedTermIds.size}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowBatchHistory((prev) => {
                  const next = !prev;
                  if (next) {
                    setShowGlossary(false);
                    fetchRecentBatches();
                  }
                  return next;
                });
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition flex items-center gap-1.5 cursor-pointer ${
                showBatchHistory
                  ? "bg-[#FC4C02] text-white border-[#FC4C02] font-bold"
                  : "bg-white/5 hover:bg-white/10 text-zinc-300 border-white/10"
              }`}
              title="查看历史派发批次并支持一键撤回恢复原课表"
            >
              派发记录与回退 {recentBatches.length > 0 ? `(${recentBatches.length})` : ""}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-full bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Fixed Top Drawer: Coaching Terminology & Shorthand Reference (always visible regardless of body scroll) */}
        {showGlossary && (
          <div className="shrink-0 border-b border-[var(--rgm-border)] bg-[var(--rgm-card-2)] px-5 py-4 space-y-3 z-20 shadow-lg">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-[var(--rgm-text)] flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-[#FC4C02]" />
                  <span>教练排课常用术语与缩略语对照手册</span>
                </h3>
                <p className="text-[11px] text-[var(--rgm-text-2)] mt-0.5">
                  涵盖大/中/小强度分级、相对马配换算规则（注意「低于目标马配」即速度慢于马配）、时间/距离符号缩写，方便排课核对与给队员答疑
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGlossary(false)}
                className="px-2.5 py-1 rounded-lg text-xs font-bold bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] cursor-pointer self-start sm:self-center"
              >
                收起 ✕
              </button>
            </div>

            {parsedData?.detected_terms && parsedData.detected_terms.length > 0 && (
              <div className="p-2.5 rounded-xl bg-[#FC4C02]/10 border border-[#FC4C02]/25 space-y-1.5">
                <div className="text-[11px] font-bold text-[#FC4C02]">
                  🔍 本张课表已识别到以下术语（共 {parsedData.detected_terms.length} 项，点击可快速定位解释）：
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {parsedData.detected_terms.map((t: any) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setGlossaryCategory("all");
                        setGlossaryQuery(t.term.split(/[（( /]/)[0]);
                      }}
                      className="px-2 py-0.5 rounded-lg text-[11px] font-bold bg-[var(--rgm-card)] hover:border-[#FC4C02] text-[var(--rgm-text)] border border-[var(--rgm-border)] cursor-pointer transition"
                    >
                      {t.term}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap">
                {[
                  { key: "all", label: `全部 (${effectiveGlossary.length})` },
                  { key: "intensity_and_day_type", label: "强度分级与课型" },
                  { key: "pace_and_zones", label: "配速代号与相对偏移" },
                  { key: "symbols_and_metrics", label: "符号缩写与生理指标" },
                ].map((cat) => (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => setGlossaryCategory(cat.key)}
                    className={`px-2.5 py-1 rounded-xl text-xs font-bold cursor-pointer border transition ${
                      glossaryCategory === cat.key
                        ? "bg-[#FC4C02] text-white border-[#FC4C02]"
                        : "bg-[var(--rgm-card)] text-[var(--rgm-text-2)] border-[var(--rgm-border)] hover:text-[var(--rgm-text)]"
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--rgm-text-muted)] absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={glossaryQuery}
                    onChange={(e) => setGlossaryQuery(e.target.value)}
                    placeholder="搜索术语如 低于马配 / jog / 40x..."
                    className="bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-xl pl-8 pr-3 py-1 text-xs text-[var(--rgm-text)] outline-none focus:border-[#FC4C02] w-60"
                  />
                </div>
                {(glossaryQuery || glossaryCategory !== "all") && (
                  <button
                    type="button"
                    onClick={() => {
                      setGlossaryQuery("");
                      setGlossaryCategory("all");
                    }}
                    className="px-2 py-1 rounded-lg text-[11px] bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] cursor-pointer"
                  >
                    重置
                  </button>
                )}
              </div>
            </div>

            {filteredGlossary.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--rgm-text-muted)] bg-[var(--rgm-card)] rounded-xl border border-[var(--rgm-border)]">
                未找到匹配「{glossaryQuery}」的术语，可点击右上角「重置」查看全部对照词条
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-[42vh] overflow-y-auto pr-1">
                {filteredGlossary.map((item: any) => {
                  const isMatched = detectedTermIds.has(item.id);
                  return (
                    <div
                      key={item.id}
                      className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                        isMatched
                          ? "bg-[var(--rgm-card)] border-[#FC4C02]/60 ring-1 ring-[#FC4C02]/20"
                          : "bg-[var(--rgm-card)] border-[var(--rgm-border)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-black text-[var(--rgm-text)]">{item.term}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                            isMatched
                              ? "bg-[#FC4C02] text-white"
                              : "bg-[var(--rgm-card-2)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)]"
                          }`}
                        >
                          {isMatched ? "本课表已用" : item.category_label}
                        </span>
                      </div>
                      <div className="text-[11px] font-bold text-[#FC4C02]">{item.short_meaning}</div>
                      <p className="text-[11px] text-[var(--rgm-text-2)] leading-relaxed">{item.detail}</p>
                      {item.example && (
                        <div className="text-[10px] font-mono text-[var(--rgm-text)] bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] px-2 py-1 rounded-lg">
                          例：{item.example}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Fixed Top Drawer: Collapsible Batch Dispatch History & Rollback Panel */}
        {showBatchHistory && (
          <div className="shrink-0 border-b border-[var(--rgm-border)] bg-[var(--rgm-card-2)] px-5 py-4 space-y-3 z-20 shadow-lg">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-[var(--rgm-text)] flex items-center gap-2">
                  最近课表派发批次与一键回退
                </h3>
                <p className="text-[11px] text-[var(--rgm-text-2)] mt-0.5">
                  无论是「待审草案」还是「正式派发」，均可按批次一键撤回，系统会自动将队员课表恢复至派发前的版本
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBatchHistory(false)}
                className="px-2.5 py-1 rounded-lg text-xs font-bold bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] cursor-pointer"
              >
                收起 ✕
              </button>
            </div>

            {loadingBatches ? (
              <div className="py-4 text-center text-xs text-[var(--rgm-text-2)]">正在加载派发历史记录...</div>
            ) : recentBatches.length === 0 ? (
              <div className="py-4 text-center text-xs text-[var(--rgm-text-muted)]">暂无近期批量派发记录</div>
            ) : (
              <div className="space-y-2 max-h-[36vh] overflow-y-auto pr-1">
                {recentBatches.map((b: any) => (
                  <div
                    key={b.batch_id}
                    className="p-3 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-[var(--rgm-text)]">{b.action_label || "批量派发周课表"}</span>
                        <span className="px-2 py-0.5 rounded bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] text-[10px] font-medium">
                          涉及 {b.affected_users_count} 名队员
                        </span>
                        <span className="text-[10px] text-[var(--rgm-text-muted)] font-mono">
                          {formatBeijingTime(b.created_at, true)}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--rgm-text-2)]">
                        包含队员：{(b.affected_users || []).map((u: any) => `${u.display_name}(${u.new_plan_title || "课表"})`).join("、")}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        if (
                          await askConfirm(
                            `确认撤回该批次（${b.action_label}，共 ${b.affected_users_count} 人）吗？\n撤回后将自动清理本次派发的草案或恢复队员派发前的原课表。`
                          )
                        ) {
                          handleRollbackBatch(b.batch_id);
                        }
                      }}
                      disabled={rollingBackBatchId === b.batch_id}
                      className="px-3 py-1.5 rounded-lg bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] text-[var(--rgm-text)] border border-[var(--rgm-border)] text-xs font-medium transition shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {rollingBackBatchId === b.batch_id ? "撤回中..." : "整批撤回恢复"}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
          {/* STEP 1: Input Source & Quick Presets */}
          <div className="bg-[#18181f] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-amber-500 text-black font-black text-xs flex items-center justify-center">
                  1
                </span>
                <span className="text-sm font-black text-white">上传课表图片 / 粘贴文本</span>
                <span className="text-[11px] text-zinc-400">（或点击右侧真实课表示例立即体验）</span>
              </div>

              {/* Preset Buttons */}
              <div className="flex items-center gap-1.5 flex-wrap">
                {presets.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => {
                      setActivePresetId(p.id);
                      setRawText(p.raw_text || "");
                      handleParseSchedule({ presetId: p.id });
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                      activePresetId === p.id
                        ? "bg-amber-500 text-black border-amber-400 font-black shadow"
                        : "bg-white/5 hover:bg-white/10 text-amber-200 border-amber-500/30"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Mode Switcher + Input Area */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              {/* Left: Image Dropzone */}
              <div className="lg:col-span-5 flex flex-col">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-1 min-h-[150px] border-2 border-dashed border-amber-500/35 hover:border-amber-400 bg-black/30 hover:bg-amber-500/5 rounded-2xl p-4 flex flex-col items-center justify-center text-center cursor-pointer transition relative overflow-hidden"
                >
                  {imagePreview ? (
                    <div className="w-full flex flex-col items-center gap-2">
                      <img
                        src={imagePreview}
                        alt="课表预览"
                        className="max-h-36 object-contain rounded-lg border border-white/15"
                      />
                      <span className="text-[11px] text-amber-300 font-bold">
                        点击更换课表图片（或直接按 Ctrl+V / ⌘+V 粘贴新截图）
                      </span>
                    </div>
                  ) : (
                    <>
                      <Upload className="w-8 h-8 text-amber-400 mb-2" />
                      <div className="text-xs font-black text-white">
                        点击上传教练发布的课表图片，或直接按 <kbd className="px-1.5 py-0.5 bg-white/10 rounded text-amber-300">Ctrl+V</kbd> 粘贴截图
                      </div>
                      <p className="text-[11px] text-zinc-500 mt-1">
                        兼容微信群 Excel 截图（A~E/男女固定配速 + 体能 a/b/c）及高驰/RQ 周历卡片截图（大/中/小强度 + 训练组/比赛组 + 目标马配/时长换算）
                      </p>
                    </>
                  )}
                </div>
              </div>

              {/* Right: Raw Text / OCR Output Box + Parse Button */}
              <div className="lg:col-span-7 flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-400 font-bold flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-amber-400" />
                    课表原文 / 识图提取文本（可直接粘贴或修改后重新解析）：
                  </span>
                  <button
                    onClick={() => handleParseSchedule({ textOverride: rawText })}
                    disabled={parsing || (!rawText.trim() && !imagePreview)}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-black bg-gradient-to-r from-amber-400 to-orange-500 hover:from-amber-300 hover:to-orange-400 text-black shadow transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {parsing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    {parsing ? "AI 正在识图拆解..." : "✨ 解析并生成各组课表"}
                  </button>
                </div>
                <textarea
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder="可直接在此粘贴 Excel 课表文字，或上传左侧截图由 AI 自动提取文字..."
                  rows={5}
                  className="w-full flex-1 bg-black/50 border border-white/10 rounded-xl p-3 text-xs text-zinc-200 font-mono leading-relaxed focus:border-amber-400 outline-none resize-none"
                />
              </div>
            </div>

            {parseError && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{parseError}</span>
              </div>
            )}
          </div>

          {/* STEP 2: Multi-Group Schedule Preview & Editor */}
          {parsedData && groups.length > 0 && (
            <div className="bg-[#18181f] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-5">
              {/* Header & Date Anchor Selector */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-white/10">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="w-6 h-6 rounded-full bg-amber-500 text-black font-black text-xs flex items-center justify-center">
                    2
                  </span>
                  <span className="text-sm font-black text-white">核对各组课表与派发周期</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      parsedData.schedule_style === "intensity_relative"
                        ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                        : parsedData.schedule_style === "hybrid"
                        ? "bg-purple-500/15 text-purple-300 border-purple-500/30"
                        : "bg-sky-500/15 text-sky-300 border-sky-500/30"
                    }`}
                  >
                    {parsedData.schedule_style === "intensity_relative"
                      ? "🎯 体系二：强度分级 + 目标马配自适应"
                      : parsedData.schedule_style === "hybrid"
                      ? "⚡ 混合课表（固定配速 + 相对规则）"
                      : "📊 体系一：定量分组配速表"}
                  </span>
                  <input
                    type="text"
                    value={planTitle}
                    onChange={(e) => setPlanTitle(e.target.value)}
                    className="bg-black/40 border border-white/15 rounded-xl px-3 py-1.5 text-xs font-bold text-amber-300 focus:border-amber-400 outline-none min-w-[240px]"
                  />
                  <div className="flex items-center gap-1 text-xs text-zinc-400">
                    <span>第</span>
                    <input
                      type="number"
                      min={1}
                      max={24}
                      value={sourceWeekIndex}
                      onChange={(e) => setSourceWeekIndex(Math.max(1, Number(e.target.value) || 1))}
                      className="w-12 bg-black/40 border border-white/15 rounded-lg px-2 py-1 text-center text-white font-mono"
                    />
                    <span>周</span>
                  </div>
                </div>

                {/* Date Anchor Options */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-xs text-zinc-400 font-bold flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-amber-400" />
                    派发周日期：
                  </span>
                  {parsedData.parsed_monday && (
                    <button
                      onClick={() => setDateAnchorMode("parsed_date")}
                      className={`px-2.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                        dateAnchorMode === "parsed_date"
                          ? "bg-amber-500 text-black border-amber-400 font-black"
                          : "bg-white/5 text-zinc-300 border-white/10 hover:text-white"
                      }`}
                    >
                      📅 课表原日期 ({parsedData.parsed_monday.slice(5)}起)
                    </button>
                  )}
                  <button
                    onClick={() => setDateAnchorMode("next_week")}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                      dateAnchorMode === "next_week"
                        ? "bg-emerald-500 text-black border-emerald-400 font-black"
                        : "bg-white/5 text-zinc-300 border-white/10 hover:text-white"
                    }`}
                  >
                    ⏭️ 下周一至周日 ({parsedData.next_monday?.slice(5)}起)
                  </button>
                  <button
                    onClick={() => setDateAnchorMode("current_week")}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                      dateAnchorMode === "current_week"
                        ? "bg-sky-500 text-black border-sky-400 font-black"
                        : "bg-white/5 text-zinc-300 border-white/10 hover:text-white"
                    }`}
                  >
                    📍 本周一至周日 ({parsedData.current_monday?.slice(5)}起)
                  </button>
                  <input
                    type="date"
                    value={effectiveMonday}
                    onChange={(e) => {
                      setDateAnchorMode("custom");
                      setCustomMonday(e.target.value);
                    }}
                    className="bg-black/40 border border-white/15 rounded-xl px-2.5 py-1 text-xs text-white font-mono outline-none focus:border-amber-400"
                  />
                </div>
              </div>

              {/* Week Description Editor (Displayed at Week Top Only — Not Repeated Daily) */}
              {(weekDescription || hasDynamicScheduleRules) && (
                <div className="p-3.5 rounded-2xl bg-sky-500/10 border border-sky-500/25 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="text-xs font-black text-sky-300 flex items-center gap-1.5">
                      <span>📌 本周周描述（仅在周课表顶部展示，不重复写入每日说明）</span>
                    </div>
                  </div>
                  <textarea
                    value={weekDescription}
                    onChange={(e) => setWeekDescription(e.target.value)}
                    rows={3}
                    placeholder="填写本周总体说明（如休息日加减、日常轻松跑控时、作息与补给建议）..."
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-zinc-200 leading-relaxed outline-none focus:border-sky-400 resize-y"
                  />
                </div>
              )}

              {/* Extracted Strength Footnotes & Group Run Venue Banner */}
              {(Object.keys(parsedData.strength_footnotes || {}).length > 0 ||
                Object.keys(parsedData.weekday_group_run_notes || {}).length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {Object.keys(parsedData.strength_footnotes || {}).length > 0 && (
                    <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs space-y-1">
                      <div className="font-black text-amber-300 flex items-center gap-1.5">
                        <Dumbbell className="w-3.5 h-3.5" />
                        已自动识别并挂载至对应日期的体能训练 (a/b/c)：
                      </div>
                      {Object.entries(parsedData.strength_footnotes).map(([k, v]: any) => (
                        <div key={k} className="text-zinc-200 leading-relaxed">
                          <strong className="text-amber-400 uppercase">{k}.</strong> {v}
                        </div>
                      ))}
                      {parsedData.strength_rest_note && (
                        <div className="text-[11px] text-amber-200/80">⏱️ {parsedData.strength_rest_note}</div>
                      )}
                    </div>
                  )}

                  {Object.keys(parsedData.weekday_group_run_notes || {}).length > 0 && (
                    <div className="p-3 rounded-xl bg-purple-500/10 border border-purple-500/25 text-xs space-y-1">
                      <div className="font-black text-purple-300 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5" />
                        已自动识别集中合练安排与注意事项：
                      </div>
                      {Object.entries(parsedData.weekday_group_run_notes).map(([wd, note]: any) => (
                        <div key={wd} className="text-zinc-200">
                          <span className="px-1.5 py-0.5 rounded bg-purple-500/25 text-purple-200 font-bold mr-1.5">
                            {wd}
                          </span>
                          {note}
                        </div>
                      ))}
                      <div className="pt-1">
                        <input
                          type="text"
                          value={coachReviewNote}
                          onChange={(e) => setCoachReviewNote(e.target.value)}
                          placeholder="全周注意事项..."
                          className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1 text-[11px] text-zinc-300 outline-none focus:border-purple-400"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Group Tabs + Personal Pace/Distance Preview Selector */}
              <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {groups.map((g) => {
                    const isSel = g.group_code === (activeGroupObj?.group_code || "");
                    const mCount = groupMemberCounts[g.group_code] || 0;
                    const dispTotKm =
                      isSel && hasDynamicScheduleRules
                        ? Math.round(
                            previewDays.reduce(
                              (acc: number, d: any) => acc + (d.workout_type === "rest" ? 0 : Number(d.distance_km) || 0),
                              0
                            ) * 10
                          ) / 10
                        : g.weekly_km;
                    return (
                      <button
                        key={g.group_code}
                        onClick={() => setSelectedGroupCode(g.group_code)}
                        className={`px-4 py-2.5 rounded-2xl text-left transition cursor-pointer border shrink-0 flex items-center gap-3 ${
                          isSel
                            ? "bg-amber-500/20 border-amber-400 shadow-lg shadow-amber-500/10"
                            : "bg-black/40 border-white/10 hover:border-white/25"
                        }`}
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-black text-white">{g.group_code}</span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                              已配 {mCount} 人
                            </span>
                          </div>
                          <div className="text-[11px] text-zinc-400 mt-0.5 font-mono">
                            周跑量 <strong className="text-amber-300">{dispTotKm}km</strong> · {g.days_per_week}练 · {g.pace_summary}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {hasDynamicScheduleRules && (
                  <div className="p-2.5 rounded-2xl bg-black/40 border border-emerald-500/30 flex flex-col gap-1.5 shrink-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] font-bold text-emerald-300 flex items-center gap-1">
                        <Eye className="w-3.5 h-3.5" />
                        预览队员个人配速与距离换算：
                      </span>
                      <select
                        value={previewAthleteId}
                        onChange={(e) => setPreviewAthleteId(e.target.value)}
                        className="bg-[#121215] border border-white/15 rounded-xl px-2.5 py-1 text-xs text-white outline-none focus:border-emerald-400"
                      >
                        <optgroup label="参考马配档位 (即时试算)">
                          {REFERENCE_MP_OPTIONS.map((opt) => (
                            <option key={opt.key} value={opt.key}>
                              {opt.label}
                            </option>
                          ))}
                        </optgroup>
                        {students.length > 0 && (
                          <optgroup label="本团队员当前动态训练配速">
                            {students.map((stu: any) => {
                              const prof = effectiveMemberPaceProfiles[stu.user_id];
                              return (
                                <option key={stu.user_id} value={stu.user_id}>
                                  {stu.display_name} · 马配 {prof?.mp_str || "待定"} ({prof?.source_label || "默认"})
                                </option>
                              );
                            })}
                          </optgroup>
                        )}
                      </select>
                    </div>
                    {activePreviewProfile?.zones_display && (
                      <div className="flex items-center gap-1.5 flex-wrap text-[10px] font-mono text-zinc-300">
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">
                          M马配 {activePreviewProfile.zones_display.M}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-orange-500/15 text-orange-300">
                          T节奏 {activePreviewProfile.zones_display.T}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300">
                          I间歇 {activePreviewProfile.zones_display.I}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                          E慢跑 {activePreviewProfile.zones_display.E}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300">
                          JOG恢复 {activePreviewProfile.zones_display.JOG}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Active Group 7-Day Editable Table */}
              {activeGroupObj && (
                <div className="overflow-x-auto border border-white/10 rounded-2xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-black/60 text-zinc-400 border-b border-white/10">
                        <th className="py-2.5 px-3 w-24">星期 / 日期</th>
                        <th className="py-2.5 px-3 w-24">课表类型</th>
                        <th className="py-2.5 px-3 w-56">强度与训练课目</th>
                        <th className="py-2.5 px-3 w-36">距离 / 时间范围</th>
                        <th className="py-2.5 px-3 w-52">
                          【{activeGroupObj.group_code}】{hasDynamicScheduleRules ? "换算配速预览" : "目标配速"}
                        </th>
                        <th className="py-2.5 px-3 min-w-[260px]">执行说明（教练要点与个体化换算）</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {previewDays.map((d: any, dIdx: number) => {
                        const rawDay = (activeGroupObj.days || [])[dIdx] || d;
                        const rowDate = addDaysIso(effectiveMonday, dIdx);
                        const isRest = d.workout_type === "rest";
                        const intCode = d.intensity_code || (isRest ? "休" : "");
                        const intBadgeCls =
                          intCode === "大"
                            ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                            : intCode === "中"
                            ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                            : intCode === "小"
                            ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                            : intCode === "调"
                            ? "bg-sky-500/20 text-sky-300 border-sky-500/40"
                            : "bg-zinc-700/40 text-zinc-300 border-white/10";
                        const isAutoPace =
                          hasDynamicScheduleRules && !isRest && !rawDay.manual_pace_override && rawDay.pace_rule?.mode !== "fixed";

                        return (
                          <tr
                            key={dIdx}
                            className={isRest ? "bg-zinc-900/40 text-zinc-500" : "bg-[#14141a] hover:bg-[#191922]"}
                          >
                            <td className="py-2.5 px-3 font-mono align-top">
                              <div className="font-black text-white">{d.day_of_week}</div>
                              <div className="text-[10px] text-zinc-500">{rowDate}</div>
                            </td>
                            <td className="py-2.5 px-3 align-top">
                              <select
                                value={rawDay.workout_type}
                                onChange={(e) =>
                                  handleUpdateDayField(activeGroupObj.group_code, dIdx, "workout_type", e.target.value)
                                }
                                className="bg-black/50 border border-white/10 rounded-lg px-2 py-1 text-xs text-white outline-none focus:border-amber-400"
                              >
                                {WORKOUT_TYPE_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2.5 px-3 align-top space-y-1">
                              <div className="flex items-center gap-1.5">
                                {intCode && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-black border shrink-0 ${intBadgeCls}`}
                                    title={d.intensity_label || intCode}
                                  >
                                    {intCode}
                                  </span>
                                )}
                                <input
                                  type="text"
                                  value={rawDay.title || ""}
                                  onChange={(e) =>
                                    handleUpdateDayField(activeGroupObj.group_code, dIdx, "title", e.target.value)
                                  }
                                  className="w-full bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs font-bold text-white outline-none focus:border-amber-400"
                                />
                              </div>
                            </td>
                            <td className="py-2.5 px-3 align-top space-y-1">
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  step="0.5"
                                  min={0}
                                  disabled={isRest}
                                  value={d.distance_km ?? 0}
                                  onChange={(e) =>
                                    handleUpdateDayField(
                                      activeGroupObj.group_code,
                                      dIdx,
                                      "distance_km",
                                      Number(e.target.value) || 0
                                    )
                                  }
                                  className="w-20 bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs font-mono font-bold text-emerald-300 outline-none focus:border-amber-400 disabled:opacity-40"
                                />
                                <span className="text-[10px] text-zinc-500">km</span>
                              </div>
                              {!isRest && d.distance_display && d.distance_display !== `${d.distance_km} km` && (
                                <div className="text-[10px] font-mono text-emerald-300/90 leading-tight">
                                  {d.distance_display}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 align-top space-y-1">
                              <input
                                type="text"
                                disabled={isRest}
                                value={rawDay.manual_pace_override ? rawDay.target_pace || "" : d.target_pace || ""}
                                onChange={(e) =>
                                  handleUpdateDayField(activeGroupObj.group_code, dIdx, "target_pace", e.target.value)
                                }
                                className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1 text-xs font-mono text-amber-300 outline-none focus:border-amber-400 disabled:opacity-40"
                              />
                              {isAutoPace && (
                                <div className="text-[10px] text-emerald-300/80">
                                  ✨ 已按 {activePreviewProfile?.mp_str} 换算（派发时按各队员自动算）
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 align-top">
                              <textarea
                                rows={3}
                                value={rawDay.manual_description_override ? rawDay.description || "" : d.description || ""}
                                onChange={(e) =>
                                  handleUpdateDayField(activeGroupObj.group_code, dIdx, "description", e.target.value)
                                }
                                className="w-full bg-black/40 border border-white/10 rounded-lg px-2.5 py-1.5 text-[11px] text-zinc-300 leading-relaxed outline-none focus:border-amber-400 resize-y"
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* STEP 3: Member Group Assignment Matrix */}
          {parsedData && groups.length > 0 && (
            <div className="bg-[#18181f] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-amber-500 text-black font-black text-xs flex items-center justify-center">
                    3
                  </span>
                  <span className="text-sm font-black text-white">
                    确认各组队员名单与当前马配基准（点击组别可调组，派发时按近期训练水平动态换算）
                  </span>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    onClick={() => setMemberFilterGroup("all")}
                    className={`px-2.5 py-1 rounded-xl text-xs font-bold cursor-pointer ${
                      memberFilterGroup === "all"
                        ? "bg-white text-black font-black"
                        : "bg-white/5 text-zinc-400 hover:text-white"
                    }`}
                  >
                    全部 ({students.length})
                  </button>
                  {groups.map((g) => (
                    <button
                      key={g.group_code}
                      onClick={() =>
                        setMemberFilterGroup(memberFilterGroup === g.group_code ? "all" : g.group_code)
                      }
                      className={`px-2.5 py-1 rounded-xl text-xs font-bold cursor-pointer ${
                        memberFilterGroup === g.group_code
                          ? "bg-amber-500 text-black font-black"
                          : "bg-amber-500/10 text-amber-300 border border-amber-500/30"
                      }`}
                    >
                      {g.group_code} ({groupMemberCounts[g.group_code] || 0})
                    </button>
                  ))}
                  <button
                    onClick={() => setMemberFilterGroup("unassigned")}
                    className={`px-2.5 py-1 rounded-xl text-xs font-bold cursor-pointer ${
                      memberFilterGroup === "unassigned"
                        ? "bg-zinc-300 text-black font-black"
                        : "bg-white/5 text-zinc-400 hover:text-white"
                    }`}
                  >
                    不派发 ({students.length - totalSelectedMembers})
                  </button>
                  <input
                    type="text"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="🔍 搜索队员姓名..."
                    className="bg-black/40 border border-white/10 rounded-xl px-3 py-1 text-xs text-white outline-none focus:border-amber-400 w-36"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-80 overflow-y-auto pr-1">
                {filteredStudents.map((stu: any) => {
                  const curGrp = memberGroupMap[stu.user_id] || "";
                  const pInfo = stu.plan_info || {};
                  const stuPace = effectiveMemberPaceProfiles[stu.user_id];
                  return (
                    <div
                      key={stu.user_id}
                      className={`p-3 rounded-xl border flex flex-col gap-2 transition ${
                        curGrp
                          ? "bg-[#121217] border-amber-500/30"
                          : "bg-black/30 border-white/5 opacity-60"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-bold text-white truncate">{stu.display_name}</span>
                            {stu.gender_label && (
                              <span className="text-[10px] text-zinc-400">({stu.gender_label})</span>
                            )}
                            {pInfo.has_active_plan ? (
                              <span
                                className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-blue-500/15 text-blue-300 border border-blue-500/30"
                                title={`当前执行中：${pInfo.active_plan_title || pInfo.title}`}
                              >
                                {pInfo.active_source_label || "🤖 已有课表"}
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.2 rounded text-[9px] text-zinc-500 bg-white/5">
                                ⚪ 未排课
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-zinc-500 truncate mt-0.5">
                            当前跑力: {stu.dynamic_training_vdot ? `VDOT ${stu.dynamic_training_vdot}` : "待同步"} · 周均 {stu.weekly_km_42d ?? 0}km · CTL {stu.ctl ?? 0} · 推荐: {stu.recommended_group?.group_code || "—"}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                          {groups.map((g) => {
                            const active = curGrp === g.group_code;
                            return (
                              <button
                                key={g.group_code}
                                onClick={() => handleSetMemberGroup(stu.user_id, g.group_code)}
                                className={`px-2 py-1 rounded-lg text-[10px] font-black transition cursor-pointer ${
                                  active
                                    ? "bg-amber-500 text-black shadow"
                                    : "bg-white/5 text-zinc-400 hover:bg-white/15 hover:text-white"
                                }`}
                              >
                                {g.short_key || g.group_code}
                              </button>
                            );
                          })}
                          <button
                            onClick={() => handleSetMemberGroup(stu.user_id, "")}
                            className={`px-2 py-1 rounded-lg text-[10px] font-bold transition cursor-pointer ${
                              !curGrp
                                ? "bg-zinc-700 text-white"
                                : "bg-white/5 text-zinc-500 hover:text-zinc-300"
                            }`}
                            title="本周暂不派发给该队员"
                          >
                            跳过
                          </button>
                        </div>
                      </div>

                      {hasDynamicScheduleRules && (
                        <div className="pt-1.5 border-t border-white/5 flex items-center justify-between gap-2 text-[10px]">
                          <div className="min-w-0 truncate text-emerald-300/90 font-mono">
                            {stuPace
                              ? `马配 ${stuPace.mp_str} · E ${stuPace.zones_display?.E || "—"}`
                              : "待匹配目标马配"}
                            {stuPace?.source_label && (
                              <span className="text-zinc-500 font-sans ml-1">({stuPace.source_label})</span>
                            )}
                          </div>
                          <input
                            type="text"
                            value={memberPaceOverrides[stu.user_id] || ""}
                            onChange={(e) =>
                              setMemberPaceOverrides((prev) => ({
                                ...prev,
                                [stu.user_id]: e.target.value,
                              }))
                            }
                            placeholder="改马配如4:15"
                            title="可选：临时覆盖该队员本次派发使用的目标马配（如 4:00 或 3:00:00）"
                            className="w-24 bg-black/50 border border-white/10 rounded-lg px-2 py-0.5 text-[10px] font-mono text-amber-300 outline-none focus:border-amber-400 shrink-0"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Post-Dispatch Fixed Feedback Banner Above Footer (always visible without scrolling) */}
        {lastDispatchResult && (
          <div className="shrink-0 px-6 py-3.5 bg-[var(--rgm-brand-tint)] border-t border-[#FC4C02]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#FC4C02] text-white">
                  {lastDispatchResult.as_draft ? "已存入待审草案" : "已正式发布生效"}
                </span>
                <strong className="text-xs sm:text-sm font-bold text-[var(--rgm-text)]">
                  {lastDispatchResult.message}
                </strong>
              </div>
              <p className="text-[11px] text-[var(--rgm-text-2)] leading-relaxed">
                {lastDispatchResult.as_draft
                  ? "队员当前正在执行的正式课表不受影响！可立即点击右侧【前往工作台审阅草案】，在每位队员卡片「对比 / 微调草案」中审阅并确认转正。"
                  : "已自动备份每位队员原课表并保留打卡记录，如有需要可随时一键撤回。"}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {lastDispatchResult.batch_id && (
                <button
                  type="button"
                  onClick={() => handleRollbackBatch(lastDispatchResult.batch_id)}
                  disabled={rollingBackBatchId === lastDispatchResult.batch_id}
                  className="px-3 py-1.5 rounded-xl text-xs font-medium bg-[var(--rgm-card)] hover:bg-[var(--rgm-card-2)] text-[var(--rgm-text)] border border-[var(--rgm-border)] transition cursor-pointer disabled:opacity-50"
                >
                  {rollingBackBatchId === lastDispatchResult.batch_id ? "正在撤回..." : "一键撤回本次派发"}
                </button>
              )}
              {lastDispatchResult.as_draft && onNavigateToDrafts ? (
                <button
                  type="button"
                  onClick={onNavigateToDrafts}
                  className="px-4 py-1.5 rounded-xl text-xs font-bold bg-[#FC4C02] hover:bg-[#ff5a14] text-white transition cursor-pointer"
                >
                  前往工作台审阅草案 →
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-1.5 rounded-xl text-xs font-bold bg-[#FC4C02] hover:bg-[#ff5a14] text-white transition cursor-pointer"
                >
                  完成并返回工作台
                </button>
              )}
            </div>
          </div>
        )}

        {/* Bottom Footer Actions */}
        <div className="px-6 py-4 bg-[#18181c] border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shrink-0">
          <div className="space-y-1">
            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={saveAsTemplates}
                onChange={(e) => setSaveAsTemplates(e.target.checked)}
                className="rounded border-white/20 accent-[#FC4C02]"
              />
              <BookmarkPlus className="w-4 h-4 text-zinc-400" />
              <span>将该周课表另存至「我的教练模版库」（默认不勾选，扫描/文件导入课表仅作本次一次性使用）</span>
            </label>
            <div className="text-[11px] text-zinc-400">
              「存入待审草案」不会改动队员当前正在执行的 AI/个人计划；「直接正式发布」前会自动备份原计划，支持随时一键撤回。
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-zinc-300 border border-white/10 transition cursor-pointer"
            >
              关闭
            </button>
            <button
              type="button"
              onClick={() => handleSubmitBatchAssign(true)}
              disabled={!parsedData || totalSelectedMembers === 0 || submitting}
              title="仅保存为教练工作台中的待审草案，队员端正在执行的 AI 计划或个人课表完全不受影响，待审核确认后才生效"
              className="px-4 py-2 rounded-xl text-xs font-bold bg-white/5 hover:bg-white/10 text-zinc-200 border border-white/10 transition flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              {submittingMode === "draft" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{submittingMode === "draft" ? "正在存入草案..." : `存入待审草案 (${totalSelectedMembers}人)`}</span>
            </button>
            <button
              type="button"
              onClick={() => handleSubmitBatchAssign(false)}
              disabled={!parsedData || totalSelectedMembers === 0 || submitting}
              title="立即更新所选队员当周正式课表（系统自动生成原课表快照备份，支持一键撤回）"
              className="px-5 py-2 rounded-xl text-xs font-bold bg-[#FC4C02] hover:bg-[#ff5a14] text-white transition flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              {submittingMode === "publish" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span>
                {submittingMode === "publish"
                  ? "正在正式发布..."
                  : `直接正式发布并生效 (${totalSelectedMembers}人 · ${effectiveMonday.slice(5)}~${effectiveSunday.slice(5)})`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
