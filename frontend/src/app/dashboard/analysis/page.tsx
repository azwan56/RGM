"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Navbar from "@/components/Navbar";
import TrainingTabSwitcher from "@/components/TrainingTabSwitcher";
import PacerEvaluationCard from "@/components/PacerEvaluationCard";
import PersonalShareCardModal from "@/components/PersonalShareCardModal";
import { supabase } from "@/lib/supabase";
import apiClient from "@/lib/apiClient";
import { Trophy, Zap, Heart, BatteryCharging, ArrowLeft, Compass, ShieldAlert, Flame, Maximize2, X } from "lucide-react";
import {
  TextureCard,
  TextureCardHeader,
  TextureCardMeta,
  TextureCardContent,
  TextureCardFooter,
  TextureSeparator,
} from "@/components/ui/texture-card";

type AnalysisModuleId = "vdot" | "matrix" | "pacer" | "taper" | "health" | "zones";

const ANALYSIS_MODULES: Array<{ id: AnalysisModuleId; label: string }> = [
  { id: "vdot", label: "有效 VDOT (心率配速效率)" },
  { id: "matrix", label: "Canova 专项五维能力矩阵" },
  { id: "pacer", label: "官方兔子潜能评估" },
  { id: "taper", label: "赛前 7 天减量 (Taper) 状态推演模拟器" },
  { id: "health", label: "生理恢复与健康历史趋势 (30天)" },
  { id: "zones", label: "Renato Canova 马拉松专项配速矩阵 (Pace Zones)" },
];
import {
  ResponsiveContainer,
  LineChart as RechartsLine,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";

export default function AnalysisPage() {
  const router = useRouter();
  const [user, setUser] = useState<any>(null);
  const [targetUid, setTargetUid] = useState<string>("");
  const [activeRunnerUid, setActiveRunnerUid] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [scienceData, setScienceData] = useState<any>(null);
  const [healthTrend, setHealthTrend] = useState<any[]>([]);
  const [activeTaperKey, setActiveTaperKey] = useState<string>("taper_50");
  const [showCanovaZones, setShowCanovaZones] = useState<boolean>(true);
  const [shareCardModalOpen, setShareCardModalOpen] = useState<boolean>(false);
  const [activeAnalysisModule, setActiveAnalysisModule] = useState<AnalysisModuleId | null>(null);
  const [pendingAnalysisIntent, setPendingAnalysisIntent] = useState<{
    open?: string | null;
    scrollTo?: string | null;
  } | null>(null);

  const openAnalysisModule = (mod: AnalysisModuleId) => {
    setActiveAnalysisModule(mod);
    if (mod === "zones") {
      setShowCanovaZones(true);
    }
  };

  const closeAnalysisModule = () => {
    setActiveAnalysisModule(null);
  };

  const handleAnalysisCardKeyDown = (e: React.KeyboardEvent, mod: AnalysisModuleId) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openAnalysisModule(mod);
    }
  };

  useEffect(() => {
    if (!activeAnalysisModule) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !shareCardModalOpen) {
        closeAnalysisModule();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [activeAnalysisModule, shareCardModalOpen]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncAnalysisIntent = (hrefOverride?: string) => {
      const searchStr = hrefOverride
        ? new URL(hrefOverride, window.location.origin).search
        : window.location.search;
      const sp = new URLSearchParams(searchStr);
      const qOpen = sp.get("open");
      const qScroll = sp.get("scroll_to");
      if (qOpen || qScroll) {
        setPendingAnalysisIntent({ open: qOpen, scrollTo: qScroll });
      }
    };
    syncAnalysisIntent();
    const onPop = () => syncAnalysisIntent();
    const onNav = (e: Event) => {
      const href = String((e as CustomEvent)?.detail?.href || "");
      if (href.startsWith("/dashboard/analysis")) {
        syncAnalysisIntent(href);
      }
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("rgm-nav-intent", onNav);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("rgm-nav-intent", onNav);
    };
  }, []);

  useEffect(() => {
    if (loading || !pendingAnalysisIntent) return;
    const { open, scrollTo } = pendingAnalysisIntent;
    setPendingAnalysisIntent(null);
    if (open === "share-card" && !isInspectingOther) {
      setShareCardModalOpen(true);
    } else if (open === "pace-zones") {
      openAnalysisModule("zones");
    }
    if (scrollTo === "pacer") {
      openAnalysisModule("pacer");
    } else if (scrollTo === "taper") {
      openAnalysisModule("taper");
    }
  }, [loading, pendingAnalysisIntent]);

  useEffect(() => {
    let queryTarget = "";
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      queryTarget = (sp.get("student_user_id") || sp.get("target_uid") || "").trim();
      if (queryTarget) {
        setTargetUid(queryTarget);
      }
    }

    supabase.auth.getSession().then(({ data }) => {
      const u = data?.session?.user;
      let currentUid = u?.id || "";
      if (!currentUid && typeof window !== "undefined") {
        try {
          const cached = localStorage.getItem("rgm_cached_user");
          if (cached) currentUid = JSON.parse(cached)?.id || "";
        } catch {}
      }
      if (u) setUser(u);
      const effectiveTarget = queryTarget || currentUid;
      if (!effectiveTarget) {
        setLoading(false);
        router.push("/login");
        return;
      }
      setActiveRunnerUid(effectiveTarget);
      loadScienceAndHealth(effectiveTarget, currentUid || effectiveTarget);
    });
  }, [router]);

  async function loadScienceAndHealth(uid: string, viewerUid: string) {
    setLoading(true);
    try {
      const viewerQuery = viewerUid && viewerUid !== uid ? `?viewer_uid=${encodeURIComponent(viewerUid)}` : "";
      const [sciRes, healthRes] = await Promise.all([
        apiClient.get(`/api/science/metrics/${uid}${viewerQuery}`),
        apiClient.get(`/api/science/health-trend/${uid}${viewerQuery}`),
      ]);
      const sData = sciRes.data;
      setScienceData(sData);
      if (sData?.taper_simulation?.recommended_strategy) {
        setActiveTaperKey(sData.taper_simulation.recommended_strategy);
      }
      setHealthTrend(healthRes.data?.trend || []);
    } catch (e) {
      console.error("Load science & health error:", e);
    } finally {
      setLoading(false);
    }
  }

  const isInspectingOther = Boolean(targetUid && user?.id && targetUid !== user.id) || Boolean(targetUid);
  const activeTaperScenario =
    scienceData?.taper_simulation?.scenarios?.find((s: any) => s.key === activeTaperKey) ||
    scienceData?.taper_simulation?.scenarios?.[0] ||
    null;
  const canovaDimensions: any[] = scienceData?.canova_matrix?.dimensions || [];
  const canovaZoneEntries: [string, any][] = scienceData?.canova_zones
    ? Object.entries(scienceData.canova_zones)
    : [];
  const taperScenarios: any[] = scienceData?.taper_simulation?.scenarios || [];
  const pickLatestMetric = (key: string) => {
    for (let i = healthTrend.length - 1; i >= 0; i--) {
      const val = healthTrend[i]?.[key];
      if (val !== null && val !== undefined) return val;
    }
    return null;
  };
  const latestHrv = pickLatestMetric("hrv");
  const latestRhr = pickLatestMetric("resting_heart_rate");
  const latestSleep = pickLatestMetric("sleep_score");
  const latestBattery = pickLatestMetric("body_battery");
  const activeModuleMeta = ANALYSIS_MODULES.find((m) => m.id === activeAnalysisModule) || null;
  const bentoCardClass =
    "h-[240px] max-md:h-auto max-md:min-h-[216px] cursor-pointer text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg motion-reduce:transition-none motion-reduce:hover:translate-y-0 min-w-0";
  const bentoCardInnerClass = "h-full flex flex-col";
  const kpiCardClass =
    "lg:h-[94px] cursor-pointer text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0 min-w-0";

  return (
    <div className="min-h-screen bg-[var(--rgm-bg)] text-[var(--rgm-text)]">
      <Navbar />

      <div className="rgm-web3-page">
      <main className="rgm-page-container py-3 space-y-3">
        {/* Coach / Mentor Inspection Banner */}
        {isInspectingOther && (
          <TextureCard className="min-w-0">
            <TextureCardContent className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-emerald-500/15 via-cyan-500/10 to-transparent">
              <div className="flex items-center gap-3 min-w-0">
                <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 [.theme-light_&]:text-emerald-700 text-xs font-extrabold shrink-0">
                  🔍 教练 / 师傅跨视角调阅
                </span>
                <div className="min-w-0">
                  <div className="text-sm sm:text-base font-bold text-[var(--rgm-text)] truncate">
                    正在查看：{scienceData?.student_profile?.display_name || "跑团成员"}
                    {scienceData?.student_profile?.class_name && (
                      <span className="text-xs text-[var(--rgm-text-muted)] font-normal ml-2">
                        ({scienceData.student_profile.class_name})
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--rgm-text-2)] truncate">
                    展示该队员的有效 VDOT、耐力保持系数、Canova 五维矩阵、30 天生理恢复与赛前减量推演
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== "undefined" && window.history.length > 1) {
                    window.history.back();
                  } else {
                    window.location.href = "/dashboard/team";
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] text-xs font-bold text-[var(--rgm-text)] transition shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                返回跑团与教练工作台
              </button>
            </TextureCardContent>
          </TextureCard>
        )}

        {isInspectingOther ? (
          <h1 className="text-xl sm:text-2xl font-black tracking-tight">
            {scienceData?.basic_status_only ? "跑友基本状态名片" : "身体数据与跑力"}
          </h1>
        ) : (
          /* 与小程序「训练」页一致的三段切换：课表 / 诊断 / 身体数据与跑力 + 战报工坊直达 */
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-black">训练</h1>
              <TrainingTabSwitcher active="analysis" />
            </div>
            {!scienceData?.basic_status_only && (
              <button
                type="button"
                onClick={() => setShareCardModalOpen(true)}
                className="px-3.5 py-2 rounded-xl bg-[#FC4C02] hover:bg-orange-600 text-white text-xs font-bold transition shadow-md shadow-[#FC4C02]/25 cursor-pointer"
              >
                📸 生成 4K 炫跑战报海报
              </button>
            )}
          </div>
        )}

        {/* Web 3.0 W1.4 4-KPI 生理与完赛预测总览条（固定高度，点击直达对应模块） */}
        {!scienceData?.basic_status_only && (
          <section aria-label="核心生理与完赛指标总览" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <TextureCard
              role="button"
              tabIndex={0}
              aria-label="有效跑力 VDOT"
              onClick={() => openAnalysisModule("vdot")}
              onKeyDown={(e) => handleAnalysisCardKeyDown(e, "vdot")}
              className={kpiCardClass}
              innerClassName="h-full flex flex-col justify-between"
            >
              <TextureCardHeader className="px-3.5 pt-2 pb-1">
                <div className="text-[11px] font-bold text-[var(--rgm-text-muted)] truncate">有效跑力 VDOT</div>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardContent className="px-3.5 py-1 flex-1 min-h-0 flex items-center">
                <div className="text-xl sm:text-2xl font-black text-[#FC4C02] font-mono leading-none tabular-nums">
                  {scienceData?.vdot ?? "—"}
                </div>
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter className="px-3.5 py-1.5">
                <div className="text-[11px] text-[var(--rgm-text-2)] truncate">
                  {scienceData?.canova_matrix?.runner_type_label || "心率配速效率"}
                </div>
              </TextureCardFooter>
            </TextureCard>
            <TextureCard
              role="button"
              tabIndex={0}
              aria-label="耐力保持系数"
              onClick={() => openAnalysisModule("vdot")}
              onKeyDown={(e) => handleAnalysisCardKeyDown(e, "vdot")}
              className={kpiCardClass}
              innerClassName="h-full flex flex-col justify-between"
            >
              <TextureCardHeader className="px-3.5 pt-2 pb-1">
                <div className="text-[11px] font-bold text-[var(--rgm-text-muted)] truncate">耐力保持系数</div>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardContent className="px-3.5 py-1 flex-1 min-h-0 flex items-center">
                <div className="text-xl sm:text-2xl font-black text-emerald-500 font-mono leading-none tabular-nums">
                  {scienceData?.canova_matrix?.endurance_retention_ratio ?? "—"}
                </div>
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter className="px-3.5 py-1.5">
                <div className="text-[11px] text-[var(--rgm-text-2)] truncate">专项有氧耐力评估</div>
              </TextureCardFooter>
            </TextureCard>
            <TextureCard
              role="button"
              tabIndex={0}
              aria-label="全马完赛预测"
              onClick={() => openAnalysisModule("vdot")}
              onKeyDown={(e) => handleAnalysisCardKeyDown(e, "vdot")}
              className={kpiCardClass}
              innerClassName="h-full flex flex-col justify-between"
            >
              <TextureCardHeader className="px-3.5 pt-2 pb-1">
                <div className="text-[11px] font-bold text-[var(--rgm-text-muted)] truncate">全马完赛预测</div>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardContent className="px-3.5 py-1 flex-1 min-h-0 flex items-center">
                <div className="text-xl sm:text-2xl font-black text-sky-500 font-mono leading-none tabular-nums">
                  {scienceData?.race_predictions?.marathon || "—"}
                </div>
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter className="px-3.5 py-1.5">
                <div className="text-[11px] text-[var(--rgm-text-2)] truncate">
                  半马预测 {scienceData?.race_predictions?.half_marathon || "—"}
                </div>
              </TextureCardFooter>
            </TextureCard>
            <TextureCard
              role="button"
              tabIndex={0}
              aria-label="官方兔子潜能评估"
              onClick={() => openAnalysisModule("pacer")}
              onKeyDown={(e) => handleAnalysisCardKeyDown(e, "pacer")}
              className={kpiCardClass}
              innerClassName="h-full flex flex-col justify-between"
            >
              <TextureCardHeader className="px-3.5 pt-2 pb-1">
                <div className="text-[11px] font-bold text-[var(--rgm-text-muted)] truncate">官方兔子潜能评估</div>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardContent className="px-3.5 py-1 flex-1 min-h-0 flex items-center">
                <div
                  title={scienceData?.canova_matrix?.recovery_phase_label || "6 维配速稳健度模型"}
                  className="text-[11px] font-black text-[var(--rgm-text)] leading-[1.25] line-clamp-2"
                >
                  {scienceData?.canova_matrix?.recovery_phase_label || "6 维配速稳健度模型"}
                </div>
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter className="px-3.5 py-1.5">
                <span className="text-[11px] font-bold text-[#FC4C02] hover:underline inline-block truncate">
                  直达官兔评估卡 ↓
                </span>
              </TextureCardFooter>
            </TextureCard>
          </section>
        )}

        {scienceData?.basic_status_only ? (
          <TextureCard accentTop>
            <TextureCardHeader className="p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <img
                  src={
                    scienceData?.basic_status?.avatar_url ||
                    scienceData?.student_profile?.avatar_url ||
                    "/defaults/default-avatar.svg"
                  }
                  alt={scienceData?.basic_status?.display_name || "跑友"}
                  className="w-16 h-16 rounded-full object-cover border-2 border-cyan-500/40"
                />
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-xl font-black text-[var(--rgm-text)]">
                      {scienceData?.basic_status?.display_name || scienceData?.student_profile?.display_name || "跑友"}
                    </h2>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-cyan-500/15 text-cyan-300 [.theme-light_&]:text-cyan-700 border border-cyan-500/30">
                      {(scienceData?.basic_status?.club_names || []).length > 0
                        ? `所属跑团：${scienceData.basic_status.club_names.join(" / ")}`
                        : "🌍 自由跑友（暂未入团）"}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--rgm-text-muted)] mt-1">
                    ⏰ 注册时间：{scienceData?.basic_status?.joined_at_display || "近期"}
                  </p>
                </div>
              </div>
              <span className="px-3 py-1 rounded-full bg-amber-500/15 text-amber-300 [.theme-light_&]:text-amber-700 border border-amber-500/30 text-xs font-bold">
                🔒 跨跑团 / 未入团隐私保护模式
              </span>
            </TextureCardHeader>
            <TextureSeparator />
            <TextureCardContent className="p-5 sm:p-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div
                  className={`p-4 rounded-2xl border ${
                    scienceData?.basic_status?.watch_bound
                      ? "bg-emerald-500/10 border-emerald-500/30"
                      : "bg-amber-500/10 border-amber-500/30"
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--rgm-text-muted)] font-bold">⌚ 手表绑定</span>
                    <span
                      className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                        scienceData?.basic_status?.watch_bound
                          ? "bg-emerald-500/20 text-emerald-300 [.theme-light_&]:text-emerald-700"
                          : "bg-amber-500/20 text-amber-300 [.theme-light_&]:text-amber-700"
                      }`}
                    >
                      {scienceData?.basic_status?.watch_bound ? "已绑定" : "未绑定"}
                    </span>
                  </div>
                  <div className="text-sm font-black text-[var(--rgm-text)] mt-2">
                    {scienceData?.basic_status?.watch_bound_label || "未绑定"}
                  </div>
                  <div className="text-[11px] text-[var(--rgm-text-muted)] mt-1">
                    {scienceData?.basic_status?.watch_status_detail || "尚未绑定运动手表"}
                  </div>
                </div>

                <div
                  className={`p-4 rounded-2xl border ${
                    scienceData?.basic_status?.goal_configured
                      ? "bg-emerald-500/10 border-emerald-500/30"
                      : "bg-amber-500/10 border-amber-500/30"
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--rgm-text-muted)] font-bold">🎯 目标设定</span>
                    <span
                      className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                        scienceData?.basic_status?.goal_configured
                          ? "bg-emerald-500/20 text-emerald-300 [.theme-light_&]:text-emerald-700"
                          : "bg-amber-500/20 text-amber-300 [.theme-light_&]:text-amber-700"
                      }`}
                    >
                      {scienceData?.basic_status?.goal_configured_label || "默认目标"}
                    </span>
                  </div>
                  <div className="text-sm font-black text-[var(--rgm-text)] mt-2">
                    月目标 {scienceData?.basic_status?.target_km ?? 100} km
                  </div>
                  <div className="text-[11px] text-[var(--rgm-text-muted)] mt-1">
                    {scienceData?.basic_status?.goal_status_detail || "周 50km · 月 100km"}
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <span className="text-xs text-[var(--rgm-text-muted)] font-bold block">📊 本月跑量进度</span>
                  <div className="text-xl font-black text-[var(--rgm-text)] font-mono mt-2">
                    {scienceData?.basic_status?.month_km ?? 0} / {scienceData?.basic_status?.target_km ?? 100} km
                  </div>
                  <div className="text-[11px] text-[var(--rgm-text-muted)] mt-1">
                    完成度 {scienceData?.basic_status?.completion_rate ?? 0}% · 累计打卡{" "}
                    {scienceData?.basic_status?.month_run_count ?? 0} 次
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <span className="text-xs text-[var(--rgm-text-muted)] font-bold block">⚡ 有效跑力 (VDOT)</span>
                  <div className="text-xl font-black text-[#FC4C02] font-mono mt-2">
                    {scienceData?.vdot ?? "—"}
                  </div>
                  <div className="text-[11px] text-[var(--rgm-text-muted)] mt-1">
                    手表 VO2Max: {scienceData?.vo2max ?? "—"}
                  </div>
                </div>
              </div>
            </TextureCardContent>
            <TextureSeparator />
            <TextureCardFooter className="px-5 sm:px-6 py-3.5 text-xs text-cyan-200 [.theme-light_&]:text-cyan-800 leading-relaxed block">
              🔒 <strong>跨跑团 / 自由跑友隐私说明：</strong>
              {scienceData?.privacy_notice ||
                "不在同一个跑团的用户之间仅可互相查看基本状态（手表绑定、目标设定、月跑量进度与跑力等级），不能相互查看具体单次运动记录、配速分段、GPS轨迹与详细生理恢复曲线。"}
            </TextureCardFooter>
          </TextureCard>
        ) : (
          /* ══════════════════════════════════════════════════════════════════════════
             单屏定格 6 板块 Bento 总览（固定尺寸与坐标，点击任意板块展开详情弹层）
             ══════════════════════════════════════════════════════════════════════════ */
          <section
            aria-label="身体数据与跑力六大板块总览"
            className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5"
          >
            {/* 板块 1: 有效 VDOT (心率配速效率) & 各距离专项成绩预测 */}
            <TextureCard
              accentTop
              role="button"
              tabIndex={0}
              aria-label="有效 VDOT (心率配速效率)"
              onClick={() => openAnalysisModule("vdot")}
              onKeyDown={(e) => handleAnalysisCardKeyDown(e, "vdot")}
              className={bentoCardClass}
              innerClassName={bentoCardInnerClass}
            >
              <TextureCardHeader className="px-3.5 py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0 text-[#FC4C02]">
                  <Zap className="w-4 h-4 shrink-0" />
                  <h2
                    title="有效 VDOT (心率配速效率)"
                    className="text-[13px] font-black uppercase tracking-wider truncate"
                  >
                    有效 VDOT (心率配速效率)
                  </h2>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                  <span className="hidden 2xl:inline">展开详情</span>
                  <Maximize2 className="w-3.5 h-3.5" />
                </span>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardMeta className="px-3.5 py-1 flex items-center justify-between gap-2 text-[10px]">
                <span className="font-bold text-cyan-400 [.theme-light_&]:text-cyan-700 truncate">
                  {scienceData?.canova_matrix?.runner_type_label
                    ? `🧬 ${scienceData.canova_matrix.runner_type_label}`
                    : "心率配速效率"}
                </span>
                <span className="text-[var(--rgm-text-muted)] font-mono truncate shrink-0">
                  {(scienceData?.canova_matrix?.watch_vo2max || scienceData?.vo2max)
                    ? `手表 VO2Max: ${scienceData?.canova_matrix?.watch_vo2max ?? scienceData?.vo2max}`
                    : "手表 VO2Max: —"}
                </span>
              </TextureCardMeta>
              <TextureSeparator />
              <TextureCardContent className="px-3.5 py-2 flex-1 min-h-0 flex flex-col justify-between gap-1.5 overflow-hidden">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="text-3xl font-black text-[var(--rgm-text)] font-mono leading-none tabular-nums shrink-0">
                    {scienceData?.vdot ?? "—"}
                  </div>
                  <div className="min-w-0 flex-1 text-right">
                    {scienceData?.canova_matrix?.recovery_phase_label ? (
                      <span
                        title={scienceData.canova_matrix.recovery_phase_label}
                        className="inline-block max-w-full px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/35 text-amber-300 [.theme-light_&]:text-amber-700 text-[10px] font-bold truncate"
                      >
                        {scienceData.canova_matrix.recovery_phase_label}
                      </span>
                    ) : (
                      <span className="text-[10px] text-[var(--rgm-text-muted)] line-clamp-1">
                        耐力保持系数: {scienceData?.canova_matrix?.endurance_retention_ratio ?? "—"}
                      </span>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  <div className="bg-[var(--rgm-card-2)] px-1.5 py-1.5 rounded-xl border border-[var(--rgm-border)] min-w-0">
                    <span className="text-[10px] text-[var(--rgm-text-muted)] block truncate">5 公里</span>
                    <span className="text-[11px] font-black text-[var(--rgm-text)] font-mono mt-0.5 block truncate tabular-nums">
                      {scienceData?.race_predictions?.five_k || "—"}
                    </span>
                  </div>
                  <div className="bg-[var(--rgm-card-2)] px-1.5 py-1.5 rounded-xl border border-[var(--rgm-border)] min-w-0">
                    <span className="text-[10px] text-[var(--rgm-text-muted)] block truncate">10 公里</span>
                    <span className="text-[11px] font-black text-[var(--rgm-text)] font-mono mt-0.5 block truncate tabular-nums">
                      {scienceData?.race_predictions?.ten_k || "—"}
                    </span>
                  </div>
                  <div className="bg-[var(--rgm-card-2)] px-1.5 py-1.5 rounded-xl border border-[var(--rgm-border)] min-w-0">
                    <span className="text-[10px] text-[var(--rgm-text-muted)] block truncate">半程马拉松</span>
                    <span className="text-[11px] font-black text-[#FC4C02] font-mono mt-0.5 block truncate tabular-nums">
                      {scienceData?.race_predictions?.half_marathon || "—"}
                    </span>
                  </div>
                  <div className="bg-[var(--rgm-card-2)] px-1.5 py-1.5 rounded-xl border border-[var(--rgm-border)] min-w-0">
                    <span className="text-[10px] text-[var(--rgm-text-muted)] block truncate">全程马拉松</span>
                    <span className="text-[11px] font-black text-rose-400 [.theme-light_&]:text-rose-600 font-mono mt-0.5 block truncate tabular-nums">
                      {scienceData?.race_predictions?.marathon || "—"}
                    </span>
                  </div>
                </div>
                <p className="text-[10px] text-[var(--rgm-text-2)] truncate">
                  {scienceData?.canova_matrix?.canova_one_line_summary
                    ? `💡 ${scienceData.canova_matrix.canova_one_line_summary}`
                    : "结合坡度修正距离 (Grade-Adjusted Distance) 与储备心率百分比 (%HRR) 推算的真实有氧跑力。"}
                </p>
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter className="px-3.5 py-1.5 text-[11px]">
                <span className="inline-flex items-center gap-1 text-[var(--rgm-text-muted)] min-w-0 truncate">
                  <Trophy className="w-3 h-3 text-amber-400 shrink-0" />
                  <span className="truncate">各距离专项成绩预测 (含耐力衰减修正)</span>
                </span>
                <span className="font-bold text-[#FC4C02] shrink-0">展开详情 ›</span>
              </TextureCardFooter>
            </TextureCard>

            {/* 板块 2: Canova 专项五维能力矩阵 */}
            <TextureCard
              role="button"
              tabIndex={0}
              aria-label="Canova 专项五维能力矩阵"
              onClick={() => openAnalysisModule("matrix")}
              onKeyDown={(e) => handleAnalysisCardKeyDown(e, "matrix")}
              className={bentoCardClass}
              innerClassName={bentoCardInnerClass}
            >
              <TextureCardHeader className="px-3.5 py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Compass className="w-4 h-4 text-amber-400 shrink-0" />
                  <h2
                    title="Canova 专项五维能力矩阵"
                    className="text-[13px] font-black text-[var(--rgm-text)] truncate"
                  >
                    Canova 专项五维能力矩阵
                  </h2>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                  <span className="hidden 2xl:inline">展开详情</span>
                  <Maximize2 className="w-3.5 h-3.5" />
                </span>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardMeta className="px-3.5 py-1 flex items-center justify-between gap-2 text-[10px]">
                <span className="text-[var(--rgm-text-muted)] truncate">
                  {scienceData?.canova_matrix?.runner_type_label
                    ? `🧬 ${scienceData.canova_matrix.runner_type_label}`
                    : "专项有氧耐力评估"}
                </span>
                <span className="font-extrabold text-amber-400 [.theme-light_&]:text-amber-700 shrink-0 tabular-nums">
                  综合评分 {scienceData?.canova_matrix?.overall_score ?? "—"} / 100
                </span>
              </TextureCardMeta>
              <TextureSeparator />
              <TextureCardContent className="px-3.5 py-2 flex-1 min-h-0 flex flex-col justify-center gap-1.5 overflow-hidden">
                {canovaDimensions.length > 0 ? (
                  canovaDimensions.map((dim: any) => (
                    <div key={dim.key} className="flex items-center gap-2 text-[11px] leading-none">
                      <span className="font-bold text-[var(--rgm-text)] w-[78px] truncate shrink-0">
                        {dim.label}
                      </span>
                      <div className="flex-1 h-1.5 bg-white/10 [.theme-light_&]:bg-slate-200 rounded-full overflow-hidden min-w-0">
                        <div
                          className="h-full bg-gradient-to-r from-[#FC4C02] to-amber-400 rounded-full transition-all"
                          style={{ width: `${Math.min(100, Math.max(8, dim.score || 0))}%` }}
                        />
                      </div>
                      <span className="font-mono font-bold text-amber-400 [.theme-light_&]:text-amber-600 w-9 text-right shrink-0 tabular-nums">
                        {dim.score}分
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="text-center text-xs text-[var(--rgm-text-muted)] font-mono">—</div>
                )}
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter className="px-3.5 py-1.5 text-[11px]">
                <span className="text-[var(--rgm-text-muted)] truncate">
                  {scienceData?.canova_matrix?.endurance_retention_ratio
                    ? `耐力保持系数: ${scienceData.canova_matrix.endurance_retention_ratio}`
                    : "专项有氧耐力评估"}
                </span>
                <span className="font-bold text-[#FC4C02] shrink-0">展开详情 ›</span>
              </TextureCardFooter>
            </TextureCard>

            {/* 板块 3: 马拉松官方配速员（官兔）胜任度评估 */}
            <TextureCard
              id="pacer"
              role="button"
              tabIndex={0}
              aria-label="马拉松官方配速员（官兔）胜任度评估"
              onClick={() => openAnalysisModule("pacer")}
              onKeyDown={(e) => handleAnalysisCardKeyDown(e, "pacer")}
              className={`${bentoCardClass} scroll-mt-24`}
              innerClassName={bentoCardInnerClass}
            >
              <TextureCardHeader className="px-3.5 py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-sm shrink-0">🐰</span>
                  <h2
                    title="马拉松官方配速员（官兔）胜任度评估"
                    className="text-[13px] font-black text-[var(--rgm-text)] truncate"
                  >
                    马拉松官方配速员（官兔）胜任度评估
                  </h2>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                  <span className="hidden 2xl:inline">展开详情</span>
                  <Maximize2 className="w-3.5 h-3.5" />
                </span>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardMeta className="px-3.5 py-1 flex items-center justify-between gap-2 text-[10px]">
                <span className="font-extrabold text-[#FC4C02] truncate">六维量化 · 赛事动态校准</span>
                <span className="text-[var(--rgm-text-muted)] truncate shrink-0">6 维配速稳健度模型</span>
              </TextureCardMeta>
              <TextureSeparator />
              <TextureCardContent className="px-3.5 py-2 flex-1 min-h-0 flex flex-col justify-between gap-1.5 overflow-hidden">
                <p className="text-[11px] text-[var(--rgm-text-2)] leading-snug line-clamp-2">
                  结合赛道标牌与爬升温湿参数、当期耐力跑力与官方完赛证书双闸门、近 90 天稳态巡航代表作控速波动综合评级
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {["全程马拉松", "半程马拉松", "10公里路跑", "跑团拉练自定义"].map((label) => (
                    <div
                      key={label}
                      className="px-2.5 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[11px] font-bold text-[var(--rgm-text)] truncate"
                    >
                      {label}
                    </div>
                  ))}
                </div>
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter className="px-3.5 py-1.5 text-[11px]">
                <span className="text-[var(--rgm-text-muted)] truncate">官方兔子潜能评估</span>
                <span className="font-bold text-[#FC4C02] shrink-0">生成竞选履历 / 分享卡 ›</span>
              </TextureCardFooter>
            </TextureCard>

            {/* 板块 4: 赛前 7 天减量 (Taper) 状态推演模拟器 */}
            <TextureCard
              id="section-taper"
              role="button"
              tabIndex={0}
              aria-label="赛前 7 天减量 (Taper) 状态推演模拟器"
              onClick={() => openAnalysisModule("taper")}
              onKeyDown={(e) => handleAnalysisCardKeyDown(e, "taper")}
              className={`${bentoCardClass} scroll-mt-24`}
              innerClassName={bentoCardInnerClass}
            >
              <TextureCardHeader className="px-3.5 py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Flame className="w-4 h-4 text-emerald-400 shrink-0" />
                  <h2
                    title="赛前 7 天减量 (Taper) 状态推演模拟器"
                    className="text-[13px] font-black text-[var(--rgm-text)] truncate"
                  >
                    赛前 7 天减量 (Taper) 状态推演模拟器
                  </h2>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                  <span className="hidden 2xl:inline">展开详情</span>
                  <Maximize2 className="w-3.5 h-3.5" />
                </span>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardMeta className="px-3.5 py-1 flex items-center justify-between gap-2 text-[10px]">
                <span className="font-bold text-emerald-400 [.theme-light_&]:text-emerald-700 truncate">
                  推荐：{scienceData?.taper_simulation?.recommended_strategy_label || "—"}
                </span>
                <span className="text-[var(--rgm-text-muted)] font-mono truncate shrink-0 tabular-nums">
                  {scienceData?.taper_simulation
                    ? `CTL ${scienceData.taper_simulation.current_ctl} · ATL ${scienceData.taper_simulation.current_atl} · TSB ${
                        scienceData.taper_simulation.current_tsb > 0
                          ? `+${scienceData.taper_simulation.current_tsb}`
                          : scienceData.taper_simulation.current_tsb
                      }`
                    : "当前基线：—"}
                </span>
              </TextureCardMeta>
              <TextureSeparator />
              <TextureCardContent className="px-3.5 py-2 flex-1 min-h-0 flex flex-col justify-between gap-1.5 overflow-hidden">
                {taperScenarios.length > 0 ? (
                  <>
                    <p
                      title={scienceData?.taper_simulation?.recommendation_summary || ""}
                      className="text-[11px] text-[var(--rgm-text-2)] truncate"
                    >
                      {scienceData?.taper_simulation?.recommendation_summary || "—"}
                    </p>
                    <div className="grid grid-cols-3 gap-1.5">
                      {taperScenarios.slice(0, 3).map((sc: any) => {
                        const isRec = sc.key === scienceData?.taper_simulation?.recommended_strategy;
                        return (
                          <div
                            key={sc.key}
                            className={`px-2 py-2 rounded-xl border min-w-0 flex flex-col justify-between ${
                              isRec
                                ? "bg-emerald-500/10 border-emerald-500/40"
                                : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1 min-w-0">
                              <span className="text-[10px] font-bold text-[var(--rgm-text)] truncate">
                                {sc.label}
                              </span>
                            </div>
                            <div
                              className={`text-sm font-black font-mono mt-1 tabular-nums truncate ${
                                sc.projected_day7_tsb >= 5
                                  ? "text-emerald-400 [.theme-light_&]:text-emerald-600"
                                  : "text-cyan-400 [.theme-light_&]:text-cyan-600"
                              }`}
                            >
                              {sc.projected_day7_tsb > 0 ? `+${sc.projected_day7_tsb}` : sc.projected_day7_tsb}
                            </div>
                            <div className="text-[9px] text-[var(--rgm-text-muted)] truncate mt-0.5">
                              {isRec ? "最佳匹配" : sc.readiness_label}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex items-center justify-center text-xs text-[var(--rgm-text-muted)] font-mono">
                    —
                  </div>
                )}
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter className="px-3.5 py-1.5 text-[11px]">
                <span className="text-[var(--rgm-text-muted)] font-mono truncate tabular-nums">
                  7天后比赛日 TSB:{" "}
                  <strong className="text-[var(--rgm-text)]">
                    {activeTaperScenario
                      ? `${
                          activeTaperScenario.projected_day7_tsb > 0
                            ? `+${activeTaperScenario.projected_day7_tsb}`
                            : activeTaperScenario.projected_day7_tsb
                        } (${activeTaperScenario.readiness_label})`
                      : "—"}
                  </strong>
                </span>
                <span className="font-bold text-[#FC4C02] shrink-0">展开详情 ›</span>
              </TextureCardFooter>
            </TextureCard>

            {/* 板块 5: 生理恢复与健康历史趋势 (30天) */}
            <TextureCard
              role="button"
              tabIndex={0}
              aria-label="生理恢复与健康历史趋势 (30天)"
              onClick={() => openAnalysisModule("health")}
              onKeyDown={(e) => handleAnalysisCardKeyDown(e, "health")}
              className={bentoCardClass}
              innerClassName={bentoCardInnerClass}
            >
              <TextureCardHeader className="px-3.5 py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-sm shrink-0">📊</span>
                  <h2
                    title="生理恢复与健康历史趋势 (30天)"
                    className="text-[13px] font-black text-[var(--rgm-text)] truncate"
                  >
                    生理恢复与健康历史趋势 (30天)
                  </h2>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                  <span className="hidden 2xl:inline">展开详情</span>
                  <Maximize2 className="w-3.5 h-3.5" />
                </span>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardMeta className="px-3.5 py-1 flex items-center justify-between gap-2 text-[10px]">
                <span className="text-[var(--rgm-text-muted)] truncate">
                  对比夜间 HRV、静息心率 (RHR) 与睡眠质量波动
                </span>
              </TextureCardMeta>
              <TextureSeparator />
              <TextureCardContent className="px-3.5 py-2 flex-1 min-h-0 flex flex-col justify-center overflow-hidden">
                {scienceData?.biometrics_confidential ? (
                  <div className="text-center space-y-1 bg-[var(--rgm-card-2)] rounded-2xl border border-[var(--rgm-border)] p-3">
                    <ShieldAlert className="w-5 h-5 text-amber-400 mx-auto" />
                    <div className="text-xs font-bold text-[var(--rgm-text)]">该队员已将生理恢复数据设为保密</div>
                    <p className="text-[10px] text-[var(--rgm-text-muted)] line-clamp-2">
                      HRV、静息心率与睡眠恢复详情仅对跑者本人、跑团认证教练及结对师傅开放。
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-1.5">
                    <div className="px-2.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] min-w-0">
                      <div className="flex items-center gap-1.5 text-[10px] text-cyan-400 [.theme-light_&]:text-cyan-700 font-bold truncate">
                        <span className="w-2 h-2 rounded-full bg-[#06b6d4] shrink-0" />
                        <span className="truncate">夜间 HRV (ms)</span>
                      </div>
                      <div className="text-sm font-black text-[var(--rgm-text)] font-mono mt-0.5 tabular-nums truncate">
                        {latestHrv != null ? `${latestHrv} ms` : "—"}
                      </div>
                    </div>
                    <div className="px-2.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] min-w-0">
                      <div className="flex items-center gap-1.5 text-[10px] text-rose-400 [.theme-light_&]:text-rose-700 font-bold truncate">
                        <span className="w-2 h-2 rounded-full bg-[#ef4444] shrink-0" />
                        <span className="truncate">静息心率 (RHR)</span>
                      </div>
                      <div className="text-sm font-black text-[var(--rgm-text)] font-mono mt-0.5 tabular-nums truncate">
                        {latestRhr != null ? `${latestRhr} bpm` : "—"}
                      </div>
                    </div>
                    <div className="px-2.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] min-w-0">
                      <div className="flex items-center gap-1.5 text-[10px] text-indigo-300 [.theme-light_&]:text-indigo-700 font-bold truncate">
                        <span className="w-2 h-2 rounded-full bg-[#818cf8] shrink-0" />
                        <span className="truncate">睡眠得分</span>
                      </div>
                      <div className="text-sm font-black text-[var(--rgm-text)] font-mono mt-0.5 tabular-nums truncate">
                        {latestSleep != null ? `${latestSleep} 分` : "—"}
                      </div>
                    </div>
                    <div className="px-2.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] min-w-0">
                      <div className="flex items-center gap-1.5 text-[10px] text-amber-300 [.theme-light_&]:text-amber-700 font-bold truncate">
                        <span className="w-2 h-2 rounded-full bg-[#eab308] shrink-0" />
                        <span className="truncate">身体电量 Max</span>
                      </div>
                      <div className="text-sm font-black text-[var(--rgm-text)] font-mono mt-0.5 tabular-nums truncate">
                        {latestBattery != null ? `${latestBattery} %` : "—"}
                      </div>
                    </div>
                  </div>
                )}
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter className="px-3.5 py-1.5 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-[var(--rgm-text-muted)] truncate">
                  <Heart className="w-3 h-3 text-rose-500 shrink-0" />
                  <BatteryCharging className="w-3 h-3 text-amber-400 shrink-0" />
                  <span className="truncate">夜间 HRV (ms) 与 静息心率 RHR (bpm) 趋势图</span>
                </span>
                <span className="font-bold text-[#FC4C02] shrink-0">展开详情 ›</span>
              </TextureCardFooter>
            </TextureCard>

            {/* 板块 6: Renato Canova 马拉松专项配速矩阵 (Pace Zones) */}
            <TextureCard
              id="section-pace-zones"
              role="button"
              tabIndex={0}
              aria-label="Renato Canova 马拉松专项配速矩阵 (Pace Zones)"
              onClick={() => openAnalysisModule("zones")}
              onKeyDown={(e) => handleAnalysisCardKeyDown(e, "zones")}
              className={`${bentoCardClass} scroll-mt-24`}
              innerClassName={bentoCardInnerClass}
            >
              <TextureCardHeader className="px-3.5 py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Zap className="w-4 h-4 text-amber-400 shrink-0" />
                  <h2
                    title="Renato Canova 马拉松专项配速矩阵 (Pace Zones)"
                    className="text-[13px] font-black text-[var(--rgm-text)] truncate"
                  >
                    Renato Canova 马拉松专项配速矩阵 (Pace Zones)
                  </h2>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                  <span className="hidden 2xl:inline">展开详情</span>
                  <Maximize2 className="w-3.5 h-3.5" />
                </span>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardMeta className="px-3.5 py-1 flex items-center justify-between gap-2 text-[10px]">
                <span className="text-[var(--rgm-text-muted)] truncate">
                  基于当前有效 VDOT 动态推算的个性化训练配速区间
                </span>
              </TextureCardMeta>
              <TextureSeparator />
              <TextureCardContent className="px-3.5 py-2 flex-1 min-h-0 flex flex-col justify-center overflow-hidden">
                {canovaZoneEntries.length > 0 ? (
                  <div className="grid grid-cols-2 gap-1.5">
                    {canovaZoneEntries.slice(0, 4).map(([key, zone]: [string, any]) => (
                      <div
                        key={key}
                        className="px-2.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] min-w-0"
                      >
                        <span className="text-[10px] font-bold text-amber-400 [.theme-light_&]:text-amber-700 block truncate">
                          {zone.name}
                        </span>
                        <span className="text-xs font-black text-[var(--rgm-text)] block mt-0.5 font-mono truncate tabular-nums">
                          {zone.range}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center text-xs text-[var(--rgm-text-muted)] font-mono">—</div>
                )}
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter className="px-3.5 py-1.5 text-[11px]">
                <span className="text-[var(--rgm-text-muted)] truncate font-mono tabular-nums">
                  有效跑力 VDOT {scienceData?.vdot ?? "—"}
                </span>
                <span className="font-bold text-[#FC4C02] shrink-0">
                  {activeAnalysisModule === "zones" ? "收起配速表 ▴" : "展开配速表 ▾"}
                </span>
              </TextureCardFooter>
            </TextureCard>
          </section>
        )}
      </main>
      </div>

      {/* ══════════════════════════════════════════════════════════════════════════
          点击板块后的展开详情弹层（Cult UI TextureCard 质感，保留 100% 原文与交互）
         ══════════════════════════════════════════════════════════════════════════ */}
      {activeAnalysisModule && activeModuleMeta && !scienceData?.basic_status_only && (
        <div
          className="fixed inset-0 z-[45] bg-black/75 [.theme-light_&]:bg-slate-900/45 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
          onClick={closeAnalysisModule}
        >
          <TextureCard
            accentTop
            role="dialog"
            aria-modal="true"
            aria-label={activeModuleMeta.label}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-6xl max-h-[90vh] flex flex-col"
            innerClassName="flex flex-col max-h-[calc(90vh-10px)]"
          >
            {/* Modal Header + Module Switcher */}
            <TextureCardHeader className="px-4 sm:px-6 py-3 flex items-center justify-between gap-3 shrink-0">
              <h2 className="text-sm sm:text-base font-black text-[var(--rgm-text)] truncate">
                {activeModuleMeta.label}
              </h2>
              <button
                type="button"
                aria-label="关闭详情弹窗"
                onClick={closeAnalysisModule}
                className="p-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] transition shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </TextureCardHeader>
            <TextureSeparator />
            <TextureCardMeta className="px-4 sm:px-6 py-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
              {ANALYSIS_MODULES.map((mod) => {
                const isSel = mod.id === activeAnalysisModule;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => openAnalysisModule(mod.id)}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-bold whitespace-nowrap transition cursor-pointer ${
                      isSel
                        ? "bg-[#FC4C02] text-white shadow-sm"
                        : "bg-[var(--rgm-card)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)] hover:text-[var(--rgm-text)]"
                    }`}
                  >
                    {mod.label}
                  </button>
                );
              })}
            </TextureCardMeta>
            <TextureSeparator />

            {/* Scrollable Detail Body */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-6">
              {activeAnalysisModule === "vdot" && (
          <TextureCard accentTop className="max-w-4xl mx-auto">
            <TextureCardHeader className="p-5 sm:p-6 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-[#FC4C02] text-xs font-bold uppercase tracking-wider">
                <Zap className="w-4 h-4" />
                有效 VDOT (心率配速效率)
              </div>
              {scienceData?.canova_matrix?.runner_type_label && (
                <span className="px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 text-xs font-bold">
                  🧬 {scienceData.canova_matrix.runner_type_label}
                </span>
              )}
            </TextureCardHeader>
            <TextureSeparator />
            <TextureCardContent className="p-5 sm:p-6 space-y-6">
              <div>
                <div className="flex flex-wrap items-baseline gap-4">
                  <div className="text-5xl font-black text-white font-mono">
                    {scienceData?.vdot ?? "—"}
                  </div>
                  {(scienceData?.canova_matrix?.watch_vo2max || scienceData?.vo2max) && (
                    <div className="text-xs text-zinc-400">
                      手表 VO2Max:{" "}
                      <span className="text-sky-400 font-bold font-mono">
                        {scienceData?.canova_matrix?.watch_vo2max ?? scienceData?.vo2max}
                      </span>
                    </div>
                  )}
                  {scienceData?.canova_matrix?.endurance_retention_ratio && (
                    <div className="text-xs text-zinc-400">
                      耐力保持系数:{" "}
                      <span className="text-amber-400 font-bold font-mono">
                        {scienceData.canova_matrix.endurance_retention_ratio}
                      </span>
                    </div>
                  )}
                </div>

                {scienceData?.canova_matrix?.recovery_phase_label && (
                  <div className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-300 text-xs font-bold">
                    {scienceData.canova_matrix.recovery_phase_label}
                  </div>
                )}

                {scienceData?.canova_matrix?.canova_one_line_summary ? (
                  <div className="mt-4 p-3.5 rounded-2xl bg-white/[0.03] border-l-4 border-[#FC4C02] text-xs text-zinc-200 leading-relaxed">
                    💡 {scienceData.canova_matrix.canova_one_line_summary}
                  </div>
                ) : (
                  <p className="text-xs text-zinc-400 mt-2">
                    结合坡度修正距离 (Grade-Adjusted Distance) 与储备心率百分比 (%HRR) 推算的真实有氧跑力。
                  </p>
                )}
              </div>

              {/* Race Predictions Grid */}
              <div className="pt-4 border-t border-white/10">
                <div className="flex items-center gap-2 text-xs font-bold text-zinc-300 mb-3">
                  <Trophy className="w-4 h-4 text-amber-400" />
                  各距离专项成绩预测 (含耐力衰减修正)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="bg-[#18181c] p-3 rounded-2xl border border-white/5">
                    <span className="text-[11px] text-zinc-500 block">5 公里</span>
                    <span className="text-base font-black text-white font-mono mt-0.5 block">
                      {scienceData?.race_predictions?.five_k || "—"}
                    </span>
                  </div>
                  <div className="bg-[#18181c] p-3 rounded-2xl border border-white/5">
                    <span className="text-[11px] text-zinc-500 block">10 公里</span>
                    <span className="text-base font-black text-white font-mono mt-0.5 block">
                      {scienceData?.race_predictions?.ten_k || "—"}
                    </span>
                  </div>
                  <div className="bg-[#18181c] p-3 rounded-2xl border border-white/5">
                    <span className="text-[11px] text-zinc-500 block">半程马拉松</span>
                    <span className="text-base font-black text-[#FC4C02] font-mono mt-0.5 block">
                      {scienceData?.race_predictions?.half_marathon || "—"}
                    </span>
                  </div>
                  <div className="bg-[#18181c] p-3 rounded-2xl border border-white/5">
                    <span className="text-[11px] text-zinc-500 block">全程马拉松</span>
                    <span className="text-base font-black text-rose-400 font-mono mt-0.5 block">
                      {scienceData?.race_predictions?.marathon || "—"}
                    </span>
                  </div>
                </div>
                {scienceData?.race_predictions?.endurance_note && (
                  <p className="text-[11px] text-zinc-400 mt-2.5 leading-relaxed">
                    {scienceData.race_predictions.endurance_note}
                  </p>
                )}
              </div>
            </TextureCardContent>
          </TextureCard>
              )}

              {activeAnalysisModule === "matrix" && (
          <TextureCard className="max-w-4xl mx-auto">
            <TextureCardHeader className="p-5 sm:p-6 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Compass className="w-5 h-5 text-amber-400" />
                <h2 className="text-base sm:text-lg font-bold text-white">
                  Canova 专项五维能力矩阵
                </h2>
              </div>
              <span className="px-3 py-1 rounded-full bg-amber-500/15 text-amber-300 text-xs font-extrabold">
                综合评分 {scienceData?.canova_matrix?.overall_score ?? "—"} / 100
              </span>
            </TextureCardHeader>
            <TextureSeparator />
            <TextureCardContent className="p-5 sm:p-6">
              <div className="space-y-4">
                {canovaDimensions.map((dim: any) => (
                  <div key={dim.key} className="bg-[#18181c] border border-white/5 rounded-2xl p-3.5">
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-bold text-white">{dim.label}</span>
                      <span className="font-mono text-zinc-300">
                        {dim.display_value} · <strong className="text-amber-400">{dim.score}分</strong>
                      </span>
                    </div>
                    <div className="w-full h-2 bg-white/10 rounded-full overflow-hidden mb-1.5">
                      <div
                        className="h-full bg-gradient-to-r from-[#FC4C02] to-amber-400 rounded-full transition-all"
                        style={{ width: `${Math.min(100, Math.max(8, dim.score || 0))}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-zinc-400">{dim.desc}</p>
                  </div>
                ))}
              </div>
            </TextureCardContent>
          </TextureCard>
              )}

              {activeAnalysisModule === "pacer" && activeRunnerUid && (
                <PacerEvaluationCard uid={activeRunnerUid} viewerUid={user?.id} />
              )}

              {activeAnalysisModule === "taper" && (
                scienceData?.taper_simulation?.scenarios?.length > 0 ? (
          <TextureCard>
            <TextureCardHeader className="p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <Flame className="w-5 h-5 text-emerald-400" />
                  <h2 className="text-lg sm:text-xl font-bold text-white">
                    赛前 7 天减量 (Taper) 状态推演模拟器
                  </h2>
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-xs font-bold">
                    推荐：{scienceData.taper_simulation.recommended_strategy_label}
                  </span>
                </div>
                <p className="text-xs text-zinc-400 mt-1">
                  {scienceData.taper_simulation.recommendation_summary}
                </p>
              </div>
              <div className="text-xs text-zinc-400 font-mono">
                当前基线：CTL {scienceData.taper_simulation.current_ctl} · ATL {scienceData.taper_simulation.current_atl} · TSB{" "}
                <strong className="text-white">
                  {scienceData.taper_simulation.current_tsb > 0
                    ? `+${scienceData.taper_simulation.current_tsb}`
                    : scienceData.taper_simulation.current_tsb}
                </strong>
              </div>
            </TextureCardHeader>
            <TextureSeparator />
            <TextureCardContent className="p-5 sm:p-6 space-y-6">
              {/* 3 Scenario Selector Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {scienceData.taper_simulation.scenarios.map((sc: any) => {
                  const isSelected = sc.key === activeTaperScenario?.key;
                  const isRec = sc.key === scienceData.taper_simulation.recommended_strategy;
                  return (
                    <button
                      key={sc.key}
                      type="button"
                      onClick={() => setActiveTaperKey(sc.key)}
                      className={`text-left p-4 rounded-2xl border transition ${
                        isSelected
                          ? "bg-emerald-500/10 border-emerald-500/50 shadow-lg"
                          : "bg-[#18181c] border-white/5 hover:border-white/15"
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-sm font-bold text-white">{sc.label}</span>
                        {isRec && (
                          <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                            最佳匹配
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-400 mb-3">
                        {sc.subtitle} · 预计日均 TRIMP {sc.daily_trimp}
                      </p>
                      <div className="flex items-center justify-between pt-2 border-t border-white/5 text-xs font-mono">
                        <span className="text-zinc-400">7天后比赛日 TSB:</span>
                        <span className={sc.projected_day7_tsb >= 5 ? "text-emerald-400 font-bold" : "text-cyan-400 font-bold"}>
                          {sc.projected_day7_tsb > 0 ? `+${sc.projected_day7_tsb}` : sc.projected_day7_tsb} ({sc.readiness_label})
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* 7-Day Projected TSB & CTL/ATL Curve */}
              {activeTaperScenario?.days?.length > 0 && (
                <div className="h-[220px] w-full pt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <RechartsLine data={activeTaperScenario.days} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke="#1f1f24" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="date_label" stroke="#71717a" fontSize={11} tickLine={false} />
                      <YAxis stroke="#71717a" width={40} fontSize={11} tickLine={false} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#16161a",
                          borderColor: "rgba(255,255,255,0.15)",
                          borderRadius: "14px",
                          fontSize: "12px",
                        }}
                      />
                      <Line type="monotone" dataKey="tsb" name="预测状态 TSB" stroke="#10b981" strokeWidth={2.5} dot={{ r: 4 }} />
                      <Line type="monotone" dataKey="ctl" name="预测体能 CTL" stroke="#3b82f6" strokeWidth={2} dot={{ r: 3 }} />
                      <Line type="monotone" dataKey="atl" name="预测疲劳 ATL" stroke="#f43f5e" strokeWidth={2} dot={{ r: 3 }} />
                    </RechartsLine>
                  </ResponsiveContainer>
                </div>
              )}
            </TextureCardContent>
          </TextureCard>
                ) : (
                  <div className="py-12 text-center text-xs text-[var(--rgm-text-muted)] font-mono">—</div>
                )
              )}

              {activeAnalysisModule === "health" && (
          <TextureCard>
            <TextureCardHeader className="p-5 sm:p-6">
              <div className="flex items-center gap-2.5">
                <span className="text-xl">📊</span>
                <h2 className="text-lg sm:text-xl font-bold text-white tracking-wide">
                  生理恢复与健康历史趋势 (30天)
                </h2>
              </div>
              <p className="text-xs text-zinc-400 mt-1">
                对比夜间 HRV、静息心率 (RHR) 与睡眠质量波动
              </p>
            </TextureCardHeader>
            <TextureSeparator />
            <TextureCardContent className="p-5 sm:p-6 space-y-8">
              {scienceData?.biometrics_confidential ? (
                <div className="py-12 text-center space-y-2 bg-[#18181c] rounded-2xl border border-white/5">
                  <ShieldAlert className="w-8 h-8 text-amber-400 mx-auto" />
                  <div className="text-sm font-bold text-white">该队员已将生理恢复数据设为保密</div>
                  <p className="text-xs text-zinc-400">
                    HRV、静息心率与睡眠恢复详情仅对跑者本人、跑团认证教练及结对师傅开放。
                  </p>
                </div>
              ) : (
                <>
                  {/* Sub-Chart 1: HRV vs RHR (Dual Y-Axis) */}
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-zinc-300">
                      <Heart className="w-4 h-4 text-rose-500" />
                      <span>夜间 HRV (ms) 与 静息心率 RHR (bpm) 趋势图</span>
                    </div>

                    <div className="h-[240px] sm:h-[280px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <RechartsLine data={healthTrend} syncId="healthTrendSync" margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                          <CartesianGrid stroke="#1f1f24" strokeDasharray="3 3" vertical={false} />
                          <XAxis dataKey="date_label" stroke="#666" fontSize={11} tickLine={false} />
                          <YAxis
                            yAxisId="left"
                            stroke="#ef4444"
                            width={42}
                            fontSize={11}
                            tickLine={false}
                            domain={["dataMin - 3", "dataMax + 3"]}
                          />
                          <YAxis
                            yAxisId="right"
                            orientation="right"
                            stroke="#06b6d4"
                            width={42}
                            fontSize={11}
                            tickLine={false}
                            domain={["dataMin - 5", "dataMax + 5"]}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: "#16161a",
                              borderColor: "rgba(255,255,255,0.15)",
                              borderRadius: "14px",
                              fontSize: "12px",
                            }}
                            formatter={(val: any, name: any) => {
                              if (name === "resting_heart_rate") return [val != null ? `${val} bpm` : "—", "静息心率 (RHR)"];
                              if (name === "hrv") return [val != null ? `${val} ms` : "—", "夜间 HRV"];
                              return [val, name];
                            }}
                          />
                          <Line
                            yAxisId="left"
                            type="monotone"
                            dataKey="resting_heart_rate"
                            name="resting_heart_rate"
                            stroke="#ef4444"
                            strokeWidth={2}
                            dot={{ r: 3, fill: "#ef4444" }}
                            activeDot={{ r: 5 }}
                            connectNulls={true}
                          />
                          <Line
                            yAxisId="right"
                            type="monotone"
                            dataKey="hrv"
                            name="hrv"
                            stroke="#06b6d4"
                            strokeWidth={2}
                            dot={{ r: 3, fill: "#06b6d4" }}
                            activeDot={{ r: 5 }}
                            connectNulls={true}
                          />
                        </RechartsLine>
                      </ResponsiveContainer>
                    </div>

                    <div className="flex items-center justify-center gap-6 text-xs text-zinc-400">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#06b6d4]" />
                        <span className="text-cyan-400">夜间 HRV (ms)</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#ef4444]" />
                        <span className="text-rose-400">静息心率 (RHR bpm)</span>
                      </div>
                    </div>
                  </div>

                  {/* Sub-Chart 2: Body Battery vs Sleep Score (0-100 Dual Line) */}
                  <div className="space-y-3 pt-6 border-t border-white/5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-zinc-300">
                      <BatteryCharging className="w-4 h-4 text-amber-400" />
                      <span>身体电量 (%) 与 睡眠质量得分</span>
                    </div>

                    <div className="h-[240px] sm:h-[280px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <RechartsLine data={healthTrend} syncId="healthTrendSync" margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                          <CartesianGrid stroke="#1f1f24" strokeDasharray="3 3" vertical={false} />
                          <XAxis dataKey="date_label" stroke="#666" fontSize={11} tickLine={false} />
                          <YAxis
                            yAxisId="left"
                            stroke="#818cf8"
                            width={42}
                            fontSize={11}
                            tickLine={false}
                            domain={[0, 100]}
                          />
                          <YAxis
                            yAxisId="right"
                            orientation="right"
                            stroke="#eab308"
                            width={42}
                            fontSize={11}
                            tickLine={false}
                            domain={[0, 100]}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: "#16161a",
                              borderColor: "rgba(255,255,255,0.15)",
                              borderRadius: "14px",
                              fontSize: "12px",
                            }}
                            formatter={(val: any, name: any) => {
                              if (name === "sleep_score") return [val != null ? `${val} 分` : "—", "睡眠得分"];
                              if (name === "body_battery") return [val != null ? `${val} %` : "—", "身体电量 Max"];
                              return [val, name];
                            }}
                          />
                          <Line
                            yAxisId="left"
                            type="monotone"
                            dataKey="sleep_score"
                            name="sleep_score"
                            stroke="#818cf8"
                            strokeWidth={2}
                            dot={{ r: 3, fill: "#818cf8" }}
                            activeDot={{ r: 5 }}
                            connectNulls={true}
                          />
                          <Line
                            yAxisId="right"
                            type="monotone"
                            dataKey="body_battery"
                            name="body_battery"
                            stroke="#eab308"
                            strokeWidth={2}
                            dot={{ r: 3, fill: "#eab308" }}
                            activeDot={{ r: 5 }}
                            connectNulls={true}
                          />
                        </RechartsLine>
                      </ResponsiveContainer>
                    </div>

                    <div className="flex items-center justify-center gap-6 text-xs text-zinc-400">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#818cf8]" />
                        <span className="text-indigo-300">睡眠得分</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#eab308]" />
                        <span className="text-amber-300">身体电量 Max (%)</span>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </TextureCardContent>
          </TextureCard>
              )}

              {activeAnalysisModule === "zones" && (
          <TextureCard>
            <TextureCardHeader
              className="p-5 sm:p-6 flex items-center justify-between gap-3 cursor-pointer flex-wrap"
              onClick={() => setShowCanovaZones(!showCanovaZones)}
            >
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-white tracking-wide">
                  Renato Canova 马拉松专项配速矩阵 (Pace Zones)
                </h2>
                <p className="text-xs text-zinc-400 mt-1">
                  基于当前有效 VDOT 动态推算的个性化训练配速区间
                </p>
              </div>
              <span className="px-3.5 py-1.5 rounded-full bg-[#FC4C02]/15 text-[#FC4C02] text-xs font-bold shrink-0">
                {showCanovaZones ? "收起配速表 ▴" : "展开配速表 ▾"}
              </span>
            </TextureCardHeader>
            {showCanovaZones && (
              <>
                <TextureSeparator />
                <TextureCardContent className="p-5 sm:p-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {canovaZoneEntries.map(([key, zone]: [string, any]) => (
                      <div key={key} className="bg-[#18181c] border border-white/5 rounded-2xl p-5 flex flex-col justify-between">
                        <div>
                          <span className="text-xs font-bold text-amber-400 block mb-1">
                            {zone.name}
                          </span>
                          <span className="text-xl font-black text-white block my-2 font-mono">
                            {zone.range}
                          </span>
                          <p className="text-xs text-zinc-400 leading-relaxed">{zone.desc}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </TextureCardContent>
              </>
            )}
          </TextureCard>
              )}
            </div>
          </TextureCard>
        </div>
      )}

      <PersonalShareCardModal
        open={shareCardModalOpen && !isInspectingOther}
        onClose={() => setShareCardModalOpen(false)}
        uid={user?.id}
      />
    </div>
  );
}
