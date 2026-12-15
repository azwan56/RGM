"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Navbar from "@/components/Navbar";
import TrainingPlanView from "@/components/TrainingPlanView";
import TrainingTabSwitcher from "@/components/TrainingTabSwitcher";
import CoachChatBox from "@/components/CoachChatBox";
import { supabase } from "@/lib/supabase";
import apiClient from "@/lib/apiClient";
import { showToast } from "@/components/ui/UiFeedbackProvider";
import {
  TextureCard,
  TextureCardHeader,
  TextureCardContent,
  TextureCardFooter,
  TextureSeparator,
} from "@/components/ui/texture-card";
import {
  Zap,
  Sparkles,
  Target,
  RefreshCw,
  CheckCircle2,
  ShieldAlert,
  Trophy,
  Flame,
  Mountain,
  Timer,
  Activity,
  User,
  Heart,
  Calendar,
  AlertTriangle,
  Maximize2,
  X,
  Compass,
  MessageSquare,
} from "lucide-react";

type CoachModuleId = "plan" | "chat" | "macrocycle" | "diagnosis" | "zones" | "focus";

const COACH_MODULES: Array<{ id: CoachModuleId; label: string }> = [
  { id: "plan", label: "周期训练课表" },
  { id: "chat", label: "AI 教练对话舱" },
  { id: "macrocycle", label: "多赛事与备赛配置" },
  { id: "diagnosis", label: "专项推理与诊断" },
  { id: "zones", label: "五区专项刺激" },
  { id: "focus", label: "关键课与恢复" },
];

export default function CoachPage() {
  const router = useRouter();
  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<"plan" | "report">("plan");
  const [analysis, setAnalysis] = useState<any>(null);
  const [targetRace, setTargetRace] = useState("武功山 50K");
  const [targetTime, setTargetTime] = useState("8:00:00");
  const [raceType, setRaceType] = useState("trail");
  const [userRaces, setUserRaces] = useState<any[]>([]);
  const [updatingPriority, setUpdatingPriority] = useState<string | null>(null);
  const [isCoachOrOwner, setIsCoachOrOwner] = useState(false);
  const [showRaceSetup, setShowRaceSetup] = useState(false);
  const [activeCoachModule, setActiveCoachModule] = useState<CoachModuleId | null>(null);

  const openCoachModule = (mod: CoachModuleId) => {
    setActiveCoachModule(mod);
    if (mod === "diagnosis" || mod === "zones" || mod === "focus" || mod === "macrocycle") {
      setActiveTab("report");
    } else {
      setActiveTab("plan");
    }
    if (typeof window !== "undefined") {
      const nextTab = mod === "plan" || mod === "chat" ? "plan" : "report";
      window.history.replaceState(null, "", `/dashboard/coach?tab=${nextTab}`);
    }
  };

  const closeCoachModule = () => {
    setActiveCoachModule(null);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", `/dashboard/coach`);
    }
  };

  const handleCoachCardKeyDown = (e: React.KeyboardEvent, mod: CoachModuleId) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openCoachModule(mod);
    }
  };

  useEffect(() => {
    if (!activeCoachModule) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeCoachModule();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeCoachModule]);

  // 支持 ?tab=report 深链（与「训练」三段切换器 & Sidebar rgm-nav-intent 联动）
  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncTab = (customHref?: string) => {
      const q = customHref && customHref.includes("?")
        ? `?${customHref.split("?")[1]}`
        : window.location.search;
      const t = new URLSearchParams(q).get("tab");
      if (t === "report") {
        setActiveTab("report");
        setActiveCoachModule("diagnosis");
      } else if (t === "plan") {
        setActiveTab("plan");
        setActiveCoachModule("plan");
      } else {
        setActiveCoachModule(null);
      }
    };
    syncTab();
    const onPop = () => syncTab();
    const onNav = (e: Event) => syncTab((e as CustomEvent)?.detail?.href);
    window.addEventListener("popstate", onPop);
    window.addEventListener("rgm-nav-intent", onNav);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("rgm-nav-intent", onNav);
    };
  }, []);

  function switchTab(k: "plan" | "report") {
    if (k === "report") {
      openCoachModule("diagnosis");
    } else {
      openCoachModule("plan");
    }
  }

  const racePresets = [
    { label: "🏜️ 戈壁挑战赛 (4天121K)", race: "玄奘之路商学院戈壁挑战赛", time: "14:00:00", type: "gobi" },
    { label: "🤝 戈壁友谊赛 (3天88K)", race: "商学院戈壁友谊赛", time: "11:00:00", type: "gobi" },
    { label: "🚐 环淀山湖人车接力", race: "2026第六届商学院环淀山湖人车接力赛", time: "6:00:00", type: "relay" },
    { label: "🏔️ 武功山 50K (越野)", race: "武功山 50K", time: "8:00:00", type: "trail" },
    { label: "🏅 无锡马拉松 (全马)", race: "无锡马拉松", time: "3:15:00", type: "marathon" },
    { label: "⚡ 上海半马 (半马)", race: "上海半程马拉松", time: "1:35:00", type: "half" },
    { label: "🏃 10K 速度突破", race: "日常 10公里 突破", time: "42:00", type: "10k" },
  ];

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      const u = data?.session?.user;
      if (u) {
        setUser(u);
        loadLatestAnalysis(u.id);
        if (u.is_coach_or_owner || u.is_admin || u.id === "admin" || u.id === "super_admin") {
          setIsCoachOrOwner(true);
        } else {
          apiClient.get(`/api/team/my-clubs/${encodeURIComponent(u.id)}`).then((res) => {
            const clubs = res.data?.clubs || [];
            setIsCoachOrOwner(
              clubs.some((c: any) => c.role === "owner" || c.role === "coach" || c.role === "admin")
            );
          }).catch(() => {});
        }
      } else {
        router.push("/login");
      }
    });
  }, [router]);

  function getRecommendedTargetRace(races: any[]): any | null {
    if (!races || races.length === 0) return null;
    const upcomingRaces = races.filter(
      (r) => r.status !== "completed" && !r.is_completed && !r.is_past
    );
    const candidates = upcomingRaces.length > 0 ? upcomingRaces : races;
    const aRace = candidates.find(
      (r) => r.priority === 1 || r.priority === "A" || r.priority === "1"
    );
    if (aRace) return aRace;
    const bRace = candidates.find(
      (r) => r.priority === 2 || r.priority === "B" || r.priority === "2"
    );
    if (bRace) return bRace;
    return candidates[0] || races[0];
  }

  async function loadLatestAnalysis(uid: string) {
    try {
      // 1. Fetch user registered race plans
      let realRaces: any[] = [];
      try {
        const rRes = await apiClient.get(`/api/profile/${uid}/races`);
        if (rRes.data?.races) {
          realRaces = rRes.data.races;
          setUserRaces(realRaces);
        }
      } catch (err) {
        console.warn("User races fetch error:", err);
      }

      const recRace = getRecommendedTargetRace(realRaces);

      // 2. Fetch coach report
      const res = await apiClient.get(`/api/coach/latest/${uid}`);
      if (res.data && res.data.summary) {
        setAnalysis(res.data);
        const savedTarget = res.data.athlete_snapshot?.target_race;
        const savedRaceObj = realRaces.find((r) => r.name === savedTarget);
        const isSavedTargetCompleted =
          savedRaceObj &&
          (savedRaceObj.status === "completed" ||
            savedRaceObj.is_completed ||
            savedRaceObj.is_past);

        // If saved target is already finished, automatically advance to upcoming A-race!
        if (savedTarget && !isSavedTargetCompleted) {
          setTargetRace(savedTarget);
        } else if (recRace) {
          setTargetRace(recRace.name);
          if (recRace.target_time) setTargetTime(recRace.target_time);
          if (recRace.race_type) setRaceType(recRace.race_type);
        }

        if (res.data.athlete_snapshot?.target_time && !isSavedTargetCompleted) {
          setTargetTime(res.data.athlete_snapshot.target_time);
        }
        if (res.data.athlete_snapshot?.race_category && !isSavedTargetCompleted) {
          setRaceType(res.data.athlete_snapshot.race_category);
        }
      } else if (recRace) {
        setTargetRace(recRace.name);
        if (recRace.target_time) setTargetTime(recRace.target_time);
        if (recRace.race_type) setRaceType(recRace.race_type);
      }
    } catch (e) {
      console.error("Latest coach report fetch error:", e);
    }
  }

  async function handleUpdateRacePriority(raceIdOrName: string, priority: "A" | "B" | "C") {
    if (!user?.id) return;
    setUpdatingPriority(raceIdOrName);
    try {
      const res = await apiClient.post("/api/coach/race-priority", {
        uid: user.id,
        race_id: raceIdOrName,
        priority,
      });
      if (res.data?.success) {
        setAnalysis((prev: any) => ({
          ...prev,
          multi_race_analysis: res.data.multi_race_analysis,
          multi_race_strategy: res.data.multi_race_strategy,
        }));
        if (res.data.races) {
          setUserRaces(res.data.races);
        }
      }
    } catch (e: any) {
      console.error("Failed to update race priority:", e);
      showToast("调整赛事定位失败: " + (e.response?.data?.detail || e.message));
    } finally {
      setUpdatingPriority(null);
    }
  }

  async function handleGenerateAnalysis() {
    if (!user?.id) return;
    setLoading(true);
    try {
      const res = await apiClient.post("/api/coach/analysis", {
        uid: user.id,
        target_race: targetRace,
        target_time: targetTime,
        race_type: raceType,
      });
      if (res.data) {
        setAnalysis(res.data);
      }
    } catch (e) {
      console.error("Coach generation failed:", e);
      showToast("AI 分析生成提示: 正在使用最近一次训练诊断缓存");
    } finally {
      setLoading(false);
    }
  }

  const tsb = analysis?.tsb_metrics?.tsb ?? 0;
  const ctl = analysis?.tsb_metrics?.ctl ?? 0;
  const atl = analysis?.tsb_metrics?.atl ?? 0;
  const statusLabel = analysis?.tsb_metrics?.status ?? "平衡稳健";
  const riskWarning = analysis?.tsb_metrics?.risk_warning;
  const athlete = analysis?.athlete_snapshot;
  const zones = analysis?.race_zones;

  const getTsbColor = (val: number) => {
    if (val > 15) return "text-emerald-400 border-emerald-500/30 bg-emerald-500/10";
    if (val >= -10) return "text-cyan-400 border-cyan-500/30 bg-cyan-500/10";
    if (val >= -30) return "text-purple-400 border-purple-500/30 bg-purple-500/10";
    if (val >= -45) return "text-amber-400 border-amber-500/30 bg-amber-500/10";
    return "text-red-400 border-red-500/30 bg-red-500/10";
  };

  const formatAdviceContent = (content: any): string => {
    if (!content) return "";
    if (typeof content === "string") return content;
    if (typeof content === "object") {
      return Object.entries(content)
        .map(([k, v]) => `【${k}】${typeof v === "object" ? JSON.stringify(v) : v}`)
        .join("\n");
    }
    return String(content);
  };

  const sortedUpcoming = [...userRaces]
    .filter((r) => r.status !== "completed" && !r.is_completed && !r.is_past)
    .sort((a, b) => String(a.race_date || "").localeCompare(String(b.race_date || "")));
  let conflictMsg = "";
  if (sortedUpcoming.length >= 2) {
    for (let i = 0; i < sortedUpcoming.length - 1; i++) {
      const d1 = new Date(sortedUpcoming[i].race_date).getTime();
      const d2 = new Date(sortedUpcoming[i + 1].race_date).getTime();
      if (!isNaN(d1) && !isNaN(d2)) {
        const diffDays = Math.round((d2 - d1) / 86400000);
        if (diffDays >= 0 && diffDays <= 45) {
          conflictMsg = `赛程冲突诊断：${sortedUpcoming[i].name} 与 ${sortedUpcoming[i + 1].name} 间隔仅 ${diffDays} 天，建议将前者设为 B 级「以赛代练」并在赛后安排 7–10 天主动恢复期。`;
          break;
        }
      }
    }
  }
  const zoneEntries = zones ? Object.entries(zones) : [];

  return (
    <div className="min-h-screen bg-[var(--rgm-bg)] text-[var(--rgm-text)]">
      <Navbar />

      <div className="rgm-web3-page">
      <main className="rgm-page-container py-3 space-y-3">
        {/* Compact Header Bar — 一屏总览顶部控制条 */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-black">训练</h1>
            <TrainingTabSwitcher active={activeTab} onChange={(k) => k !== "analysis" && switchTab(k)} />
            <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${getTsbColor(tsb)}`}>
              {statusLabel} · TSB {tsb > 0 ? `+${tsb}` : tsb}
            </span>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleGenerateAnalysis}
              disabled={loading || !user?.id}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold transition active:scale-95 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>{loading ? "推理中..." : analysis ? "重新诊断" : "启动诊断"}</span>
            </button>
            {isCoachOrOwner && (
              <button
                type="button"
                onClick={() => router.push("/dashboard/team?tab=coach")}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 text-amber-400 text-xs font-bold transition"
              >
                跑团教练工作台 ›
              </button>
            )}
          </div>
        </div>

        {/* Fixed-Geometry Single-Screen 6-Module Bento Grid (Click Card to Expand Detail Modal) */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {/* Card 1: 周期训练课表 */}
          <TextureCard
            accentTop
            role="button"
            tabIndex={0}
            aria-label="展开周期训练课表详情"
            onClick={() => openCoachModule("plan")}
            onKeyDown={(e) => handleCoachCardKeyDown(e, "plan")}
            className="h-[238px] max-md:h-auto max-md:min-h-[210px] cursor-pointer transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:hover:translate-y-0"
            innerClassName="h-full flex flex-col"
          >
            <TextureCardHeader className="px-4 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-xl bg-[#FC4C02]/15 text-[#FC4C02] flex items-center justify-center shrink-0">
                  <Calendar className="w-4 h-4" />
                </div>
                <span className="text-sm font-black text-[var(--rgm-text)] truncate">周期训练课表</span>
                <span className="px-2 py-0.5 rounded-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[10px] font-bold text-[var(--rgm-text-2)] truncate max-w-[110px]">
                  {analysis?.periodization_phase || "Canova 周期"}
                </span>
              </div>
              <span className="text-[11px] font-semibold text-[var(--rgm-text-muted)] inline-flex items-center gap-1 shrink-0">
                展开详情 <Maximize2 className="w-3 h-3" />
              </span>
            </TextureCardHeader>
            <TextureSeparator />
            <TextureCardContent className="px-4 py-3 flex-1 min-h-0 flex flex-col justify-between gap-2 overflow-hidden">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[var(--rgm-text)] truncate">🎯 {targetRace || "暂未设定主赛事"}</span>
                  <span className="font-mono font-bold text-[#FC4C02] shrink-0">{targetTime || "—"}</span>
                </div>
                <p className="text-[11px] text-[var(--rgm-text-muted)] leading-snug line-clamp-2">
                  点击展开完整 Canova 周课表生成器、历史方案切换（{userRaces.length} 场已登记备赛）与逐日执行打卡。
                </p>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="px-2.5 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <div className="text-[10px] text-[var(--rgm-text-muted)]">体能 CTL</div>
                  <div className="text-xs font-black text-cyan-400 font-mono">{ctl}</div>
                </div>
                <div className="px-2.5 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <div className="text-[10px] text-[var(--rgm-text-muted)]">疲劳 ATL</div>
                  <div className="text-xs font-black text-amber-400 font-mono">{atl}</div>
                </div>
                <div className="px-2.5 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <div className="text-[10px] text-[var(--rgm-text-muted)]">状态 TSB</div>
                  <div className={`text-xs font-black font-mono ${tsb >= 0 ? "text-emerald-400" : "text-purple-400"}`}>
                    {tsb > 0 ? `+${tsb}` : tsb}
                  </div>
                </div>
              </div>
            </TextureCardContent>
            <TextureSeparator />
            <TextureCardFooter className="px-4 py-2.5 text-[11px] text-[var(--rgm-text-muted)]">
              <span className="truncate">{athlete?.recent_weekly_km ? `近周均跑量 ${athlete.recent_weekly_km} km` : "18 个月实战动态适配"}</span>
              <span className="text-[#FC4C02] font-bold shrink-0">查看周期课表 ›</span>
            </TextureCardFooter>
          </TextureCard>

          {/* Card 2: Canova AI 教练舱 */}
          <TextureCard
            role="button"
            tabIndex={0}
            aria-label="展开 Canova AI 教练对话舱"
            onClick={() => openCoachModule("chat")}
            onKeyDown={(e) => handleCoachCardKeyDown(e, "chat")}
            className="h-[238px] max-md:h-auto max-md:min-h-[210px] cursor-pointer transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:hover:translate-y-0"
            innerClassName="h-full flex flex-col"
          >
            <TextureCardHeader className="px-4 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-xl bg-orange-500/15 text-[#FC4C02] flex items-center justify-center shrink-0">
                  <MessageSquare className="w-4 h-4" />
                </div>
                <span className="text-sm font-black text-[var(--rgm-text)] truncate">Canova AI 教练舱</span>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-400 shrink-0">
                  在线诊断
                </span>
              </div>
              <span className="text-[11px] font-semibold text-[var(--rgm-text-muted)] inline-flex items-center gap-1 shrink-0">
                展开详情 <Maximize2 className="w-3 h-3" />
              </span>
            </TextureCardHeader>
            <TextureSeparator />
            <TextureCardContent className="px-4 py-3 flex-1 min-h-0 flex flex-col justify-between gap-2 overflow-hidden">
              <div className="grid grid-cols-3 gap-1.5">
                <div className="px-2 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <div className="text-[10px] text-[var(--rgm-text-muted)]">训练情况</div>
                  <div className="text-[11px] font-bold text-[var(--rgm-text)] truncate">CTL {ctl}</div>
                </div>
                <div className="px-2 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <div className="text-[10px] text-[var(--rgm-text-muted)]">周期进度</div>
                  <div className="text-[11px] font-bold text-[var(--rgm-text)] truncate">{analysis ? "已诊断" : "就绪"}</div>
                </div>
                <div className="px-2 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <div className="text-[10px] text-[var(--rgm-text-muted)]">身体反应</div>
                  <div className="text-[11px] font-bold text-emerald-400 truncate">{riskWarning ? "需关注" : "良好"}</div>
                </div>
              </div>
              <p className="text-[11px] text-[var(--rgm-text-2)] leading-snug line-clamp-2">
                {analysis?.fitness_status || "基于近期训练情况、周期课表与身体反应三支柱实时协同调课，支持体感疲劳反馈与临时换课。"}
              </p>
            </TextureCardContent>
            <TextureSeparator />
            <TextureCardFooter className="px-4 py-2.5 text-[11px] text-[var(--rgm-text-muted)]">
              <span className="truncate">点选今日体感或直接对话微调</span>
              <span className="text-[#FC4C02] font-bold shrink-0">开启对话 ›</span>
            </TextureCardFooter>
          </TextureCard>

          {/* Card 3: 多赛事战略路线与目标配置 */}
          <TextureCard
            role="button"
            tabIndex={0}
            aria-label="展开多赛事路线图与备赛配置"
            onClick={() => openCoachModule("macrocycle")}
            onKeyDown={(e) => handleCoachCardKeyDown(e, "macrocycle")}
            className="h-[238px] max-md:h-auto max-md:min-h-[210px] cursor-pointer transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:hover:translate-y-0"
            innerClassName="h-full flex flex-col"
          >
            <TextureCardHeader className="px-4 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-xl bg-sky-500/15 text-sky-400 flex items-center justify-center shrink-0">
                  <Compass className="w-4 h-4" />
                </div>
                <span className="text-sm font-black text-[var(--rgm-text)] truncate">多赛事路线与配置</span>
                <span className="px-2 py-0.5 rounded-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[10px] font-bold text-[var(--rgm-text-2)] shrink-0">
                  {sortedUpcoming.length} 场待赛
                </span>
              </div>
              <span className="text-[11px] font-semibold text-[var(--rgm-text-muted)] inline-flex items-center gap-1 shrink-0">
                展开详情 <Maximize2 className="w-3 h-3" />
              </span>
            </TextureCardHeader>
            <TextureSeparator />
            <TextureCardContent className="px-4 py-3 flex-1 min-h-0 flex flex-col justify-between gap-2 overflow-hidden">
              {sortedUpcoming.length > 0 ? (
                <div className="space-y-1.5">
                  {sortedUpcoming.slice(0, 2).map((rc) => {
                    const lv = rc.priority === 2 || rc.priority === "B" ? "B" : rc.priority === 3 || rc.priority === "C" ? "C" : "A";
                    return (
                      <div key={rc.id || rc.name} className="px-2.5 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className={`w-4 h-4 rounded flex items-center justify-center text-[10px] font-black text-white shrink-0 ${lv === "A" ? "bg-[#FC4C02]" : lv === "B" ? "bg-blue-600" : "bg-zinc-600"}`}>
                            {lv}
                          </span>
                          <span className="font-bold text-[var(--rgm-text)] truncate">{rc.name}</span>
                        </div>
                        <span className="text-[10px] text-[var(--rgm-text-muted)] font-mono shrink-0">{rc.race_date}</span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-[var(--rgm-text-muted)] leading-relaxed">
                  支持从已登记赛历快速套用或预设经典赛道模板（戈壁 / 武功山 / 马拉松），点击展开切换主备赛。
                </p>
              )}
              <div className="grid grid-cols-4 gap-1">
                {[
                  { label: "基础", cls: "bg-emerald-500" },
                  { label: "特异", cls: "bg-sky-500" },
                  { label: "巅峰", cls: "bg-[#FC4C02]" },
                  { label: "减量", cls: "bg-purple-500" },
                ].map((ph) => (
                  <div key={ph.label} className="space-y-1">
                    <div className="text-[9px] text-[var(--rgm-text-muted)] truncate">{ph.label}</div>
                    <div className={`h-1.5 rounded-full ${ph.cls} opacity-85`} />
                  </div>
                ))}
              </div>
            </TextureCardContent>
            <TextureSeparator />
            <TextureCardFooter className="px-4 py-2.5 text-[11px] text-[var(--rgm-text-muted)]">
              <span className={conflictMsg ? "text-amber-500 font-bold truncate" : "truncate"}>
                {conflictMsg ? "⚠️ 已识别赛程冲突预警" : "A/B/C 优先级统筹与冲突诊断"}
              </span>
              <span className="text-[#FC4C02] font-bold shrink-0">统筹与切换 ›</span>
            </TextureCardFooter>
          </TextureCard>

          {/* Card 4: Canova 专项推理与诊断 */}
          <TextureCard
            role="button"
            tabIndex={0}
            aria-label="展开 Canova 专项推理与诊断报告"
            onClick={() => openCoachModule("diagnosis")}
            onKeyDown={(e) => handleCoachCardKeyDown(e, "diagnosis")}
            className="h-[238px] max-md:h-auto max-md:min-h-[210px] cursor-pointer transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:hover:translate-y-0"
            innerClassName="h-full flex flex-col"
          >
            <TextureCardHeader className="px-4 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-xl bg-purple-500/15 text-purple-400 flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4" />
                </div>
                <span className="text-sm font-black text-[var(--rgm-text)] truncate">专项推理与诊断</span>
                <span className="px-2 py-0.5 rounded-full bg-purple-500/15 border border-purple-500/30 text-[10px] font-bold text-purple-300 shrink-0">
                  {analysis ? "已生成" : "待生成"}
                </span>
              </div>
              <span className="text-[11px] font-semibold text-[var(--rgm-text-muted)] inline-flex items-center gap-1 shrink-0">
                展开详情 <Maximize2 className="w-3 h-3" />
              </span>
            </TextureCardHeader>
            <TextureSeparator />
            <TextureCardContent className="px-4 py-3 flex-1 min-h-0 flex flex-col justify-between gap-2 overflow-hidden">
              {analysis ? (
                <>
                  <div className="text-xs font-black text-[var(--rgm-text)] line-clamp-2 leading-snug">
                    {analysis.summary}
                  </div>
                  <div className="text-[11px] text-[var(--rgm-text-muted)] leading-snug line-clamp-2">
                    {analysis.multi_race_strategy
                      ? `已统筹 ${(analysis.multi_race_strategy.race_timeline_advice || []).length} 场赛事战术配速与减量规程`
                      : analysis.fitness_status}
                  </div>
                </>
              ) : (
                <div className="space-y-2">
                  <p className="text-xs text-[var(--rgm-text-2)] leading-snug">
                    结合您的近期 Garmin / COROS 训练负荷，生成 Canova 专项期生理评估与多赛事战略报告。
                  </p>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleGenerateAnalysis();
                    }}
                    disabled={loading || !user?.id}
                    className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-bold transition disabled:opacity-50"
                  >
                    {loading ? "推理中..." : "立即生成诊断"}
                  </button>
                </div>
              )}
            </TextureCardContent>
            <TextureSeparator />
            <TextureCardFooter className="px-4 py-2.5 text-[11px] text-[var(--rgm-text-muted)]">
              <span className="truncate">{riskWarning ? "含疲劳预警提示" : "AI 周期化结论与赛前策略"}</span>
              <span className="text-[#FC4C02] font-bold shrink-0">查看报告 ›</span>
            </TextureCardFooter>
          </TextureCard>

          {/* Card 5: Canova 五区专项刺激 */}
          <TextureCard
            role="button"
            tabIndex={0}
            aria-label="展开 Canova 五区专项刺激区间"
            onClick={() => openCoachModule("zones")}
            onKeyDown={(e) => handleCoachCardKeyDown(e, "zones")}
            className="h-[238px] max-md:h-auto max-md:min-h-[210px] cursor-pointer transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:hover:translate-y-0"
            innerClassName="h-full flex flex-col"
          >
            <TextureCardHeader className="px-4 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-xl bg-cyan-500/15 text-cyan-400 flex items-center justify-center shrink-0">
                  <Activity className="w-4 h-4" />
                </div>
                <span className="text-sm font-black text-[var(--rgm-text)] truncate">Canova 五区刺激</span>
                <span className="px-2 py-0.5 rounded-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[10px] font-bold text-[var(--rgm-text-2)] uppercase shrink-0">
                  {raceType}
                </span>
              </div>
              <span className="text-[11px] font-semibold text-[var(--rgm-text-muted)] inline-flex items-center gap-1 shrink-0">
                展开详情 <Maximize2 className="w-3 h-3" />
              </span>
            </TextureCardHeader>
            <TextureSeparator />
            <TextureCardContent className="px-4 py-3 flex-1 min-h-0 flex flex-col justify-between gap-2 overflow-hidden">
              {zoneEntries.length > 0 ? (
                <div className="grid grid-cols-2 gap-1.5">
                  {zoneEntries.slice(0, 4).map(([k, z]: [string, any]) => (
                    <div key={k} className="px-2.5 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] min-w-0">
                      <div className="text-[10px] text-[var(--rgm-text-muted)] truncate">{z.name}</div>
                      <div className="text-[11px] font-black text-purple-400 truncate">{z.range}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { name: "基础有氧区间", range: "75–85% 比赛配速" },
                    { name: "混合阈值区间", range: "90–95% 比赛配速" },
                    { name: "专项耐力区间", range: "98–102% 比赛配速" },
                    { name: "超专项刺激", range: "105–110% 比赛配速" },
                  ].map((z) => (
                    <div key={z.name} className="px-2.5 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] min-w-0">
                      <div className="text-[10px] text-[var(--rgm-text-muted)] truncate">{z.name}</div>
                      <div className="text-[11px] font-bold text-[var(--rgm-text-2)] truncate">{z.range}</div>
                    </div>
                  ))}
                </div>
              )}
            </TextureCardContent>
            <TextureSeparator />
            <TextureCardFooter className="px-4 py-2.5 text-[11px] text-[var(--rgm-text-muted)]">
              <span className="truncate">围绕 {targetRace || "目标赛事"} 动态锚定区间</span>
              <span className="text-[#FC4C02] font-bold shrink-0">五区矩阵 ›</span>
            </TextureCardFooter>
          </TextureCard>

          {/* Card 6: 本周关键课与恢复要点 */}
          <TextureCard
            role="button"
            tabIndex={0}
            aria-label="展开本周核心关键课与恢复指导"
            onClick={() => openCoachModule("focus")}
            onKeyDown={(e) => handleCoachCardKeyDown(e, "focus")}
            className="h-[238px] max-md:h-auto max-md:min-h-[210px] cursor-pointer transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:hover:translate-y-0"
            innerClassName="h-full flex flex-col"
          >
            <TextureCardHeader className="px-4 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                  <Target className="w-4 h-4" />
                </div>
                <span className="text-sm font-black text-[var(--rgm-text)] truncate">关键课与恢复要点</span>
                <span className="px-2 py-0.5 rounded-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[10px] font-bold text-[var(--rgm-text-2)] shrink-0">
                  {(analysis?.key_suggestions || []).length || 3} 条要点
                </span>
              </div>
              <span className="text-[11px] font-semibold text-[var(--rgm-text-muted)] inline-flex items-center gap-1 shrink-0">
                展开详情 <Maximize2 className="w-3 h-3" />
              </span>
            </TextureCardHeader>
            <TextureSeparator />
            <TextureCardContent className="px-4 py-3 flex-1 min-h-0 flex flex-col justify-between gap-2 overflow-hidden">
              <div className="px-2.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                <div className="text-[10px] font-bold text-purple-400 mb-0.5">本周核心专项关键课</div>
                <div className="text-[11px] text-[var(--rgm-text)] line-clamp-1">
                  {formatAdviceContent(analysis?.focus_workout_of_the_week) || "热身 3km + 3 × 4000m @ 专项配速 + 2km 冷身"}
                </div>
              </div>
              <div className="px-2.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                <div className="text-[10px] font-bold text-emerald-400 mb-0.5">生理恢复与超量恢复指导</div>
                <div className="text-[11px] text-[var(--rgm-text-2)] line-clamp-1">
                  {formatAdviceContent(analysis?.recovery_advice) || "大课后 30 分钟内补充碳水与蛋白，监控晨起 HRV 基准"}
                </div>
              </div>
            </TextureCardContent>
            <TextureSeparator />
            <TextureCardFooter className="px-4 py-2.5 text-[11px] text-[var(--rgm-text-muted)]">
              <span className="truncate">含执行重点拆解与 HRV 恢复建议</span>
              <span className="text-[#FC4C02] font-bold shrink-0">完整指导 ›</span>
            </TextureCardFooter>
          </TextureCard>
        </div>

        {/* Click-to-Expand Detail Modal */}
        {activeCoachModule && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-6 [.theme-light_&]:bg-slate-900/45"
            onClick={closeCoachModule}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="训练与 AI 教练模块详情"
              onClick={(e) => e.stopPropagation()}
              className="bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-3xl shadow-2xl w-full max-w-6xl max-h-[90vh] flex flex-col overflow-hidden"
            >
              {/* Modal Header */}
              <div className="px-4 sm:px-6 py-3.5 border-b border-[var(--rgm-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
                <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0">
                  {COACH_MODULES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => openCoachModule(m.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                        activeCoachModule === m.id
                          ? "bg-[#FC4C02] text-white shadow-sm"
                          : "bg-[var(--rgm-card-2)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)] hover:text-[var(--rgm-text)]"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={closeCoachModule}
                  aria-label="关闭详情弹窗"
                  className="self-end sm:self-auto p-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] transition shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="overflow-y-auto p-4 sm:p-6 space-y-5 flex-1">
                {activeCoachModule === "plan" && (
                  <TrainingPlanView
                    user={user}
                    userRaces={userRaces}
                    initialTargetRace={targetRace}
                    initialTargetTime={targetTime}
                  />
                )}

                {activeCoachModule === "chat" && (
                  user?.id ? (
                    <div className="max-w-3xl mx-auto">
                      <CoachChatBox
                        uid={user.id}
                        mode="docked"
                        onPlanUpdated={() => loadLatestAnalysis(user.id)}
                      />
                    </div>
                  ) : (
                    <div className="text-center py-12 text-xs text-[var(--rgm-text-muted)]">
                      请先登录后使用 Canova AI 教练实时对话舱。
                    </div>
                  )
                )}

                {activeCoachModule === "macrocycle" && (
                  <>
            {/* Web 3.0 W6.1 多赛事战略周期路线图 + 冲突诊断 */}
            {userRaces.length > 0 && (
              <TextureCard accentTop>
                <TextureCardHeader className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-black text-[var(--rgm-text)]">
                      多赛事战略周期路线图 (Macrocycle Roadmap)
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[10px] font-bold text-[var(--rgm-text-2)]">
                      {sortedUpcoming.length} 场待赛 · A/B/C 优先级联动
                    </span>
                  </div>
                  {conflictMsg && (
                    <span className="px-2.5 py-1 rounded-full bg-[var(--rgm-amber-tint)] border border-amber-500/40 text-amber-500 text-[11px] font-bold">
                      已识别赛程冲突
                    </span>
                  )}
                </TextureCardHeader>
                <TextureSeparator />

                <TextureCardContent className="p-4 sm:p-5 space-y-4">
                {/* 4 Canova Phases Bar */}
                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    { label: "基础期 Base", pct: "w-full", cls: "bg-emerald-500" },
                    { label: "特异期 Specific", pct: "w-full", cls: "bg-sky-500" },
                    { label: "巅峰期 Peak", pct: "w-full", cls: "bg-[#FC4C02]" },
                    { label: "赛前减量 Taper", pct: "w-full", cls: "bg-purple-500" },
                  ].map((ph) => (
                    <div key={ph.label} className="space-y-1.5">
                      <div className="text-[11px] font-bold text-[var(--rgm-text-2)] truncate">{ph.label}</div>
                      <div className={`h-2 rounded-full ${ph.cls} opacity-85`} />
                    </div>
                  ))}
                </div>
                </TextureCardContent>

                {(sortedUpcoming.length > 0 || conflictMsg) && (
                  <>
                    <TextureSeparator />
                    <TextureCardFooter className="flex-col items-stretch gap-3 px-4 sm:px-5 py-3.5">
                      {sortedUpcoming.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {sortedUpcoming.slice(0, 4).map((rc) => {
                            const lv =
                              rc.priority === 2 || rc.priority === "B"
                                ? "B"
                                : rc.priority === 3 || rc.priority === "C"
                                ? "C"
                                : "A";
                            return (
                              <div
                                key={rc.id || rc.name}
                                className="px-3 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] flex items-center gap-2 text-xs"
                              >
                                <span
                                  className={`w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-black text-white ${
                                    lv === "A" ? "bg-[#FC4C02]" : lv === "B" ? "bg-blue-600" : "bg-zinc-600"
                                  }`}
                                >
                                  {lv}
                                </span>
                                <span className="font-bold text-[var(--rgm-text)]">{rc.name}</span>
                                <span className="text-[11px] text-[var(--rgm-text-muted)] font-mono">{rc.race_date}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {conflictMsg && (
                        <div className="p-3 rounded-xl bg-[var(--rgm-amber-tint)] border border-amber-500/40 text-xs font-semibold text-amber-500 flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{conflictMsg}</span>
                        </div>
                      )}
                    </TextureCardFooter>
                  </>
                )}
              </TextureCard>
            )}
            {/* 紧凑备赛摘要条（原「跑者档案 + 目标赛事」双大卡收纳为一行 + 可展开抽屉） */}
            <TextureCard>
              <TextureCardContent className="p-4 sm:p-5 space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap text-xs">
                  <span className="text-sm font-bold text-white">🎯 {targetRace || "未设定目标赛事"}</span>
                  {targetTime && <span className="text-zinc-400">目标 {targetTime}</span>}
                  <span className={`font-bold px-2 py-0.5 rounded-full border ${getTsbColor(tsb)}`}>{statusLabel}</span>
                  <span className="text-zinc-500">
                    体能 <b className="text-cyan-400">{ctl}</b> · 疲劳 <b className="text-amber-400">{atl}</b> · 状态{" "}
                    <b className={tsb >= 0 ? "text-emerald-400" : "text-purple-400"}>{tsb > 0 ? `+${tsb}` : tsb}</b>
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <button
                    onClick={() => setShowRaceSetup(!showRaceSetup)}
                    className="px-3 py-2 rounded-xl text-xs font-semibold bg-[#18181c] border border-white/10 hover:border-white/20 text-zinc-300 transition"
                  >
                    ⚙️ 切换目标赛事 {showRaceSetup ? "▴" : "▾"}
                  </button>
                  <button
                    onClick={handleGenerateAnalysis}
                    disabled={loading}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold transition active:scale-95 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                    {loading ? "推理中..." : analysis ? "重新诊断" : "启动诊断"}
                  </button>
                </div>
              </div>

              {riskWarning && (
                <div className="p-2.5 bg-red-950/40 border border-red-500/30 rounded-xl flex items-start gap-2 text-xs text-red-200">
                  <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span className="leading-snug">{riskWarning}</span>
                </div>
              )}

              {showRaceSetup && (
                <div className="pt-3 border-t border-white/5 space-y-3">
            {/* User Registered Races Quick Selector */}
            {userRaces.length > 0 && (
              <div className="space-y-1.5 pb-3 border-b border-white/5">
                <div className="text-[11px] text-zinc-400 font-bold flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-purple-300">
                    <span>🚩</span> 您已登记的备赛日程（点击切换当前分析主目标）：
                  </span>
                  <span className="text-[10px] text-zinc-500 font-normal">
                    共 {userRaces.length} 场
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {userRaces.map((r: any) => {
                    const isSelected = targetRace === r.name;
                    const rawPri = String(r.priority || 1).toUpperCase();
                    const tier = (rawPri === "2" || rawPri === "B") ? "B" : ((rawPri === "3" || rawPri === "C") ? "C" : "A");
                    const tierBadgeClass = tier === "A"
                      ? "bg-rose-500/20 text-rose-300 border-rose-500/30"
                      : tier === "B"
                      ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/30"
                      : "bg-zinc-800 text-zinc-300 border-zinc-700";

                    return (
                      <button
                        key={r.id || r.name}
                        onClick={() => {
                          setTargetRace(r.name);
                          if (r.target_time) setTargetTime(r.target_time);
                          if (r.race_type) {
                            const rt = String(r.race_type).toLowerCase();
                            const rn = String(r.name || "").toLowerCase();
                            if (rt.includes("接力") || rt.includes("relay") || rn.includes("接力") || rn.includes("relay")) {
                              setRaceType("relay");
                            } else if (rt.includes("戈壁") || rt.includes("gobi") || rn.includes("戈壁") || rn.includes("玄奘") || rn.includes("gobi")) {
                              setRaceType("gobi");
                            } else if (rt.includes("越野") || rt.includes("trail") || rt.includes("50k") || rt.includes("100k") || rt.includes("160")) {
                              setRaceType("trail");
                            } else if (rt.includes("半")) {
                              setRaceType("half");
                            } else if (rt.includes("10")) {
                              setRaceType("10k");
                            } else if (rt.includes("5")) {
                              setRaceType("5k");
                            } else {
                              setRaceType("marathon");
                            }
                          }
                        }}
                        className={`text-xs px-3 py-1.5 rounded-xl border transition-all flex items-center gap-2 ${
                          isSelected
                            ? "bg-purple-600 border-purple-500 text-white font-bold shadow-lg shadow-purple-600/30 ring-2 ring-purple-400"
                            : "bg-[#18181c] border-white/10 text-zinc-300 hover:border-purple-500/50 hover:text-white"
                        }`}
                      >
                        <span>{r.race_type?.includes("越野") ? "🏔️" : r.race_type?.includes("戈壁") ? "🏜️" : r.race_type?.includes("接力") ? "🚐" : "🏅"}</span>
                        <span>{r.name}</span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold ${tierBadgeClass}`}>
                          {tier} 标
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div>
                <label className="text-[11px] text-zinc-400 block mb-1">目标赛事名称</label>
                <input
                  type="text"
                  value={targetRace}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTargetRace(val);
                    const lower = val.toLowerCase();
                    if (lower.includes("接力") || lower.includes("relay") || lower.includes("淀山湖") || lower.includes("越山向海")) {
                      setRaceType("relay");
                    } else if (lower.includes("戈壁") || lower.includes("玄奘") || lower.includes("gobi")) {
                      setRaceType("gobi");
                    } else if (lower.includes("越野") || lower.includes("trail") || lower.includes("ultra") || lower.includes("50k") || lower.includes("100k") || lower.includes("武功山") || lower.includes("崇礼") || lower.includes("柴古") || lower.includes("utmb") || lower.includes("160")) {
                      setRaceType("trail");
                    } else if (lower.includes("半马") || lower.includes("半程") || lower.includes("half")) {
                      setRaceType("half");
                    } else if (lower.includes("10k") || lower.includes("10公里")) {
                      setRaceType("10k");
                    } else if (lower.includes("5k") || lower.includes("5公里")) {
                      setRaceType("5k");
                    } else if (lower.includes("马拉松") || lower.includes("全马") || lower.includes("全程") || lower.includes("marathon")) {
                      setRaceType("marathon");
                    }
                  }}
                  placeholder="例如: 武功山 50K / 戈壁挑战赛 / 环淀山湖人车接力"
                  className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500"
                />
              </div>

              <div>
                <label className="text-[11px] text-zinc-400 block mb-1">专项赛事类型</label>
                <select
                  value={raceType}
                  onChange={(e) => setRaceType(e.target.value)}
                  className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500"
                >
                  <option value="trail">越野超马 (山地爬升 D+ / 时间负荷)</option>
                  <option value="gobi">戈壁挑战/友谊赛 (多日背靠背戈壁耐力)</option>
                  <option value="relay">人车/团队接力赛 (分段巡航与快速恢复)</option>
                  <option value="marathon">全程马拉松 (100% MP 配速收敛)</option>
                  <option value="half">半程马拉松 (LT2 乳酸门槛巡航)</option>
                  <option value="10k">10公里场地/路跑 (VO2max 峰值刺激)</option>
                  <option value="5k">5公里竞速 (乳酸耐受极限)</option>
                </select>
              </div>

              <div>
                <label className="text-[11px] text-zinc-400 block mb-1">目标完赛成绩 (HH:MM:SS)</label>
                <input
                  type="text"
                  value={targetTime}
                  onChange={(e) => setTargetTime(e.target.value)}
                  placeholder="例如: 8:00:00 或 3:15:00"
                  className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500"
                />
              </div>
            </div>
                </div>
              )}
              </TextureCardContent>
            </TextureCard>
                  </>
                )}

                {(activeCoachModule === "diagnosis" || activeCoachModule === "zones" || activeCoachModule === "focus") && (
                  <>
        {/* Coach Analysis Result Display */}
        {analysis ? (
          <div className="space-y-6">
            {activeCoachModule === "diagnosis" && (
              <>
            {/* Summary Hero Card */}
            <div className="bg-gradient-to-br from-purple-900/30 via-[#121215] to-[#16161a] border border-purple-500/30 rounded-3xl p-6 sm:p-8 shadow-2xl">
              <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-purple-500/20 text-purple-300 text-xs font-bold mb-4 border border-purple-500/30">
                <Sparkles className="w-3.5 h-3.5" />
                当前训练阶段：{analysis.periodization_phase || "专项准备期"}
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-white mb-3">
                {analysis.summary}
              </h2>
              <p className="text-sm text-zinc-300 leading-relaxed font-light">
                {analysis.fitness_status}
              </p>
            </div>

            {/* Canova Multi-Race Strategic Periodization Roadmap */}
            {analysis.multi_race_strategy && (
              <div className="bg-[#121215] border border-white/[0.08] rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/5 pb-4">
                  <div>
                    <h3 className="text-base font-black text-white flex items-center gap-2">
                      <Calendar className="w-5 h-5 text-purple-400" />
                      Canova 多赛事宏观统筹与战术推演 (Multi-Race Strategy)
                    </h3>
                    <p className="text-xs text-zinc-400 mt-1">
                      A/B/C 梯队科学分级 · 规避过密疲劳冲突 · 黄金以赛代练配对 · 跨赛道专项切换
                    </p>
                  </div>
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-purple-500/10 border border-purple-500/20 text-purple-300 text-xs font-semibold">
                    <Sparkles className="w-3.5 h-3.5 text-purple-400" />
                    共统筹 {(analysis.multi_race_strategy.race_timeline_advice || []).length} 场目标赛事
                  </div>
                </div>

                {/* Macrocycle Overview */}
                <div className="p-4 rounded-2xl bg-gradient-to-r from-purple-950/40 via-[#18181c] to-indigo-950/30 border border-purple-500/20">
                  <div className="text-xs font-bold text-purple-300 mb-1 flex items-center gap-1.5">
                    <span>🏆</span> 赛季宏观周期统筹：
                  </div>
                  <div className="text-xs sm:text-sm text-zinc-200 leading-relaxed font-normal">
                    {analysis.multi_race_strategy.macro_cycle_overview}
                  </div>
                </div>

                {/* Race Timeline Cards */}
                <div className="space-y-3">
                  <div className="text-xs font-bold text-zinc-400 tracking-wider uppercase">
                    赛事日历与专项执行规程
                  </div>
                  <div className="grid grid-cols-1 gap-3">
                    {(analysis.multi_race_strategy.race_timeline_advice || []).map((r: any, idx: number) => {
                      const isA = r.tier === "A";
                      const isB = r.tier === "B";
                      const tierBadgeClass = isA
                        ? "bg-rose-500/20 border-rose-500/40 text-rose-300"
                        : isB
                        ? "bg-cyan-500/20 border-cyan-500/40 text-cyan-300"
                        : "bg-zinc-800 border-zinc-700 text-zinc-300";

                      return (
                        <div
                          key={idx}
                          className={`p-4 sm:p-5 rounded-2xl border transition-all ${
                            isA
                              ? "bg-[#18181f] border-rose-500/30 shadow-lg shadow-rose-950/10"
                              : isB
                              ? "bg-[#16181d] border-cyan-500/20"
                              : "bg-[#18181c] border-white/5"
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3 pb-3 border-b border-white/5">
                            <div className="flex items-center gap-2.5 flex-wrap">
                              <span className={`text-[11px] font-black px-2.5 py-0.5 rounded-full border ${tierBadgeClass}`}>
                                {r.tactical_role || `${r.tier} 标`}
                              </span>
                              <span className="text-sm sm:text-base font-black text-white">
                                {r.race_name}
                              </span>
                              {r.days_left !== undefined && (
                                <span className="text-xs text-zinc-400 font-medium">
                                  倒计时 <strong className="text-purple-300 font-bold">{r.days_left}</strong> 天
                                </span>
                              )}
                            </div>

                            {/* Interactive A/B/C Priority Switcher */}
                            <div className="flex items-center gap-2 flex-wrap">
                              <div className="flex items-center gap-1 bg-[#121215] p-1 rounded-xl border border-white/5">
                                <span className="text-[10px] text-zinc-500 font-bold px-1">调整级别:</span>
                                <button
                                  type="button"
                                  disabled={updatingPriority === (r.id || r.race_name)}
                                  onClick={() => handleUpdateRacePriority(r.id || r.race_name, "A")}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                                    r.tier === "A"
                                      ? "bg-rose-500 text-white shadow-sm shadow-rose-500/50 ring-1 ring-rose-300"
                                      : "text-zinc-400 hover:text-white hover:bg-white/5"
                                  }`}
                                  title="A 标：核心目标之战，安排最高优先级与深度赛前减量"
                                >
                                  A 标 (核心)
                                </button>
                                <button
                                  type="button"
                                  disabled={updatingPriority === (r.id || r.race_name)}
                                  onClick={() => handleUpdateRacePriority(r.id || r.race_name, "B")}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                                    r.tier === "B"
                                      ? "bg-cyan-500 text-white shadow-sm shadow-cyan-500/50 ring-1 ring-cyan-300"
                                      : "text-zinc-400 hover:text-white hover:bg-white/5"
                                  }`}
                                  title="B 标：以赛代练，门槛巡航检验补给，无需深度减量"
                                >
                                  B 标 (代练)
                                </button>
                                <button
                                  type="button"
                                  disabled={updatingPriority === (r.id || r.race_name)}
                                  onClick={() => handleUpdateRacePriority(r.id || r.race_name, "C")}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                                    r.tier === "C"
                                      ? "bg-zinc-600 text-white shadow-sm shadow-zinc-600/50 ring-1 ring-zinc-400"
                                      : "text-zinc-400 hover:text-white hover:bg-white/5"
                                  }`}
                                  title="C 标：模拟拉练，作为长距离基础跑，低负荷安全完赛"
                                >
                                  C 标 (拉练)
                                </button>
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  setTargetRace(r.race_name);
                                  // Update zones & auto-fill
                                  const matchingUserRace = userRaces.find((ur: any) => ur.name === r.race_name);
                                  if (matchingUserRace) {
                                    if (matchingUserRace.target_time) setTargetTime(matchingUserRace.target_time);
                                    if (matchingUserRace.race_type) {
                                      const rt = String(matchingUserRace.race_type).toLowerCase();
                                      if (rt.includes("越野") || rt.includes("trail") || rt.includes("50k") || rt.includes("100k") || rt.includes("160")) {
                                        setRaceType("trail");
                                      } else if (rt.includes("半")) {
                                        setRaceType("half");
                                      } else if (rt.includes("10")) {
                                        setRaceType("10k");
                                      } else if (rt.includes("5")) {
                                        setRaceType("5k");
                                      } else {
                                        setRaceType("marathon");
                                      }
                                    }
                                  }
                                }}
                                className={`px-2.5 py-1 text-[11px] font-bold rounded-xl border transition-all ${
                                  targetRace === r.race_name
                                    ? "bg-purple-600/30 border-purple-500 text-purple-200"
                                    : "bg-[#18181c] border-white/10 text-zinc-400 hover:text-white hover:border-purple-500/50"
                                }`}
                                title="设为当前专项深度分析的单一聚焦点"
                              >
                                {targetRace === r.race_name ? "当前主备赛" : "设为主目标"}
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                            <div className="bg-[#121215] p-3 rounded-xl border border-white/5">
                              <div className="text-zinc-400 font-bold mb-1 flex items-center gap-1">
                                <span>🎯</span> 目标配速与心率战术
                              </div>
                              <p className="text-zinc-300 leading-relaxed font-light">
                                {r.pacing_strategy}
                              </p>
                            </div>

                            <div className="bg-[#121215] p-3 rounded-xl border border-white/5">
                              <div className="text-zinc-400 font-bold mb-1 flex items-center gap-1">
                                <span>⏳</span> 减量规程与超量恢复
                              </div>
                              <p className="text-zinc-300 leading-relaxed font-light">
                                {r.taper_recovery_rule}
                              </p>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Conflict & Strategic Diagnostics Banner */}
                {analysis.multi_race_strategy.conflict_resolution && (
                  <div className="p-4 rounded-2xl bg-[#18181c] border border-amber-500/30 text-xs space-y-2">
                    <div className="font-bold text-amber-300 flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                      战术规避与周期协同要点：
                    </div>
                    <div className="text-zinc-300 leading-relaxed whitespace-pre-line font-light">
                      {analysis.multi_race_strategy.conflict_resolution}
                    </div>
                  </div>
                )}
              </div>
            )}
              </>
            )}

            {activeCoachModule === "zones" && (
              <>
            {/* Specificity Training Zones (Canova Zones for Target Race) */}
            {zones ? (
              <div className="bg-[#121215] border border-white/[0.08] rounded-3xl p-6 sm:p-8 shadow-2xl">
                <h3 className="text-sm font-bold uppercase tracking-wider text-purple-400 mb-4 flex items-center gap-2">
                  <Activity className="w-4 h-4" /> Canova 比赛专项刺激区间参考 ({targetRace})
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  {Object.entries(zones).map(([k, z]: [string, any]) => (
                    <div key={k} className="bg-[#18181c] border border-white/5 p-3.5 rounded-2xl flex flex-col justify-between">
                      <div>
                        <div className="text-[11px] font-bold text-zinc-400 mb-1">{z.name}</div>
                        <div className="text-sm font-black text-purple-300 tracking-tight">{z.range}</div>
                      </div>
                      <div className="text-[10px] text-zinc-500 mt-2 leading-tight">{z.desc}</div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-center py-12 bg-[#121215] border border-white/[0.08] rounded-3xl p-6 text-xs text-zinc-400">
                当前诊断暂未返回专项区间矩阵，请点击右上角「重新诊断」刷新区间数据。
              </div>
            )}
              </>
            )}

            {activeCoachModule === "focus" && (
              <>
            {/* Key Suggestions & Focus Workout */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Focus Workout */}
              <div className="bg-[#121215] border border-white/[0.08] rounded-3xl p-6 sm:p-8 shadow-2xl flex flex-col justify-between">
                <div>
                  <h3 className="text-sm font-bold uppercase tracking-wider text-purple-400 mb-4 flex items-center gap-2">
                    <Target className="w-4 h-4" /> 本周核心专项关键课
                  </h3>
                  <div className="p-4 bg-purple-950/20 border border-purple-500/20 rounded-2xl text-sm font-medium text-purple-100 leading-relaxed whitespace-pre-line">
                    {formatAdviceContent(analysis.focus_workout_of_the_week) || "热身 3km + 3 × 4000m @ 专项配速 + 2km 冷身"}
                  </div>
                </div>
                <p className="text-xs text-zinc-500 mt-4">
                  * 建议在充分热身与休息充沛状态下执行此课表。
                </p>
              </div>

              {/* Recovery Advice */}
              <div className="bg-[#121215] border border-white/[0.08] rounded-3xl p-6 sm:p-8 shadow-2xl flex flex-col justify-between">
                <div>
                  <h3 className="text-sm font-bold uppercase tracking-wider text-emerald-400 mb-4 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4" /> 生理恢复与超量恢复指导
                  </h3>
                  <div className="p-4 bg-emerald-950/20 border border-emerald-500/20 rounded-2xl text-sm font-medium text-emerald-100 leading-relaxed whitespace-pre-line">
                    {formatAdviceContent(analysis.recovery_advice) || "大课后 30 分钟内补充高碳水与适量蛋白质，夜间保证 8 小时深度睡眠，监控晨起 HRV 恢复基准。"}
                  </div>
                </div>
                <p className="text-xs text-zinc-500 mt-4">
                  * 密切关注晨起静息心率与睡眠质量得分。
                </p>
              </div>
            </div>

            {/* Detailed Key Suggestions List */}
            <div className="bg-[#121215] border border-white/[0.08] rounded-3xl p-6 sm:p-8 shadow-2xl">
              <h3 className="text-base font-bold text-white mb-4 flex items-center gap-2">
                <span>🎯</span> Canova 专项训练执行要点
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {(analysis.key_suggestions || []).map((sugg: string, idx: number) => (
                  <div key={idx} className="bg-[#18181c] border border-white/5 p-4 rounded-2xl">
                    <span className="text-xs font-bold text-purple-400 block mb-1.5">
                      重点 0{idx + 1}
                    </span>
                    <p className="text-xs text-zinc-300 leading-relaxed">{sugg}</p>
                  </div>
                ))}
              </div>
            </div>
              </>
            )}
          </div>
        ) : (
          <div className="text-center py-20 bg-[#121215] border border-white/[0.08] rounded-3xl p-8 shadow-2xl">
            <div className="w-16 h-16 rounded-3xl bg-purple-500/10 text-purple-400 flex items-center justify-center mx-auto mb-4">
              <Zap className="w-8 h-8" />
            </div>
            <h3 className="text-lg font-bold text-white mb-2">Canova教练就绪</h3>
            <p className="text-xs text-zinc-400 max-w-sm mx-auto mb-6">
              配置您的目标赛事，点击上方“启动 Canova 专项推理”，Canova教练将基于您的近期 Garmin / 高驰训练与生理负荷生成专属报告。
            </p>
            <button
              onClick={handleGenerateAnalysis}
              disabled={loading}
              className="px-6 py-3 rounded-2xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold transition shadow-lg shadow-purple-600/30"
            >
              生成最新训练诊断
            </button>
          </div>
        )}
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </main>
      </div>
    </div>
  );
}

