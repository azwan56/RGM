"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import Navbar from "@/components/Navbar";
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
  Coins,
  Trophy,
  RefreshCw,
  Sparkles,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Award,
  Flame,
  Watch,
  MessageCircle,
} from "lucide-react";

type PointsTab = "ledger" | "leaderboard";
type TimeRange = "month" | "year" | "all";

const SOURCE_TYPE_OPTIONS = [
  { key: "", label: "全部明细" },
  { key: "run_activity", label: "跑量 + 爬升" },
  { key: "race_finish_bonus", label: "完赛双倍奖励" },
  { key: "watch_bind_welcome", label: "绑表起始 100 分" },
  { key: "coach_critique", label: "导师教练点评" },
  { key: "club_create_spend", label: "自建跑团消耗" },
  { key: "ai_plan_spend", label: "AI计划消耗" },
  { key: "club_plan_spend", label: "跑团批量计划" },
  { key: "redeem", label: "积分兑换" },
  { key: "admin_adjust", label: "平台调整" },
];

const SOURCE_META: Record<string, { label: string; badgeClass: string }> = {
  run_activity: {
    label: "跑量+爬升",
    badgeClass: "bg-[var(--rgm-brand-tint)] text-[#FC4C02] border-[#FC4C02]/30",
  },
  race_finish_bonus: {
    label: "完赛双倍奖励",
    badgeClass: "bg-[var(--rgm-amber-tint)] text-amber-500 border-amber-500/30",
  },
  watch_bind_welcome: {
    label: "绑表起始100分",
    badgeClass: "bg-[var(--rgm-green-tint)] text-emerald-500 border-emerald-500/30",
  },
  coach_critique: {
    label: "导师教练点评",
    badgeClass: "bg-[var(--rgm-blue-tint)] text-sky-400 border-sky-500/30",
  },
  club_create_spend: {
    label: "自建跑团",
    badgeClass: "bg-[var(--rgm-red-tint)] text-rose-500 border-rose-500/30",
  },
  ai_plan_spend: {
    label: "AI训练计划",
    badgeClass: "bg-[var(--rgm-red-tint)] text-rose-500 border-rose-500/30",
  },
  club_plan_spend: {
    label: "跑团批量计划(2×)",
    badgeClass: "bg-[var(--rgm-red-tint)] text-rose-500 border-rose-500/30",
  },
  points_refund: {
    label: "积分退还",
    badgeClass: "bg-[var(--rgm-green-tint)] text-emerald-500 border-emerald-500/30",
  },
  redeem: {
    label: "积分兑换",
    badgeClass: "bg-[var(--rgm-red-tint)] text-rose-500 border-rose-500/30",
  },
  admin_adjust: {
    label: "平台调整",
    badgeClass: "bg-[var(--rgm-purple-tint)] text-purple-400 border-purple-500/30",
  },
};

const PAGE_SIZE = 20;

export default function PointsPage() {
  const router = useRouter();
  const [user, setUser] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<PointsTab>("ledger");

  // Summary & Ledger states
  const [summary, setSummary] = useState<any>(null);
  const [loadingSummary, setLoadingSummary] = useState(true);
  const [sourceFilter, setSourceFilter] = useState("");
  const [pageOffset, setPageOffset] = useState(0);
  const [recalculating, setRecalculating] = useState(false);

  // 6 Rules spec
  const [rulesSpec, setRulesSpec] = useState<any>(null);
  const [loadingRules, setLoadingRules] = useState(true);

  // Platform Leaderboard states
  const [lbRange, setLbRange] = useState<TimeRange>("month");
  const [lbData, setLbData] = useState<any>(null);
  const [loadingLb, setLoadingLb] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("tab") === "leaderboard") setActiveTab("leaderboard");
    }
    supabase.auth.getSession().then(({ data }) => {
      const u = data?.session?.user || null;
      if (!u) {
        router.replace("/login");
        return;
      }
      setUser(u);
    });
  }, [router]);

  const loadRules = useCallback(async () => {
    setLoadingRules(true);
    try {
      const res = await apiClient.get("/api/points/rules");
      setRulesSpec(res.data || null);
    } catch {
      // Non-blocking
    } finally {
      setLoadingRules(false);
    }
  }, []);

  const loadMyPoints = useCallback(
    async (uid: string, offsetVal = pageOffset, sourceType = sourceFilter) => {
      setLoadingSummary(true);
      try {
        const params: Record<string, any> = {
          uid,
          limit: PAGE_SIZE,
          offset: offsetVal,
        };
        if (sourceType) params.source_type = sourceType;
        const res = await apiClient.get("/api/points/me", { params });
        setSummary(res.data || null);
      } catch (err: any) {
        showToast(err?.response?.data?.detail || "加载我的积分失败", "error");
      } finally {
        setLoadingSummary(false);
      }
    },
    [pageOffset, sourceFilter]
  );

  const loadLeaderboard = useCallback(
    async (range: TimeRange, uid?: string) => {
      setLoadingLb(true);
      try {
        const params: Record<string, any> = {
          scope: "platform",
          time_range: range,
          limit: 50,
        };
        if (uid) params.uid = uid;
        const res = await apiClient.get("/api/points/leaderboard", { params });
        setLbData(res.data || null);
      } catch (err: any) {
        showToast(err?.response?.data?.detail || "加载全站积分榜失败", "error");
      } finally {
        setLoadingLb(false);
      }
    },
    []
  );

  useEffect(() => {
    loadRules();
  }, [loadRules]);

  useEffect(() => {
    if (user?.id) {
      loadMyPoints(user.id, pageOffset, sourceFilter);
    }
  }, [user?.id, pageOffset, sourceFilter, loadMyPoints]);

  useEffect(() => {
    if (activeTab === "leaderboard" && user?.id) {
      loadLeaderboard(lbRange, user.id);
    }
  }, [activeTab, lbRange, user?.id, loadLeaderboard]);

  async function handleRecalculate() {
    if (!user?.id || recalculating) return;
    setRecalculating(true);
    try {
      const res = await apiClient.post(`/api/points/recalculate/${encodeURIComponent(user.id)}`);
      const d = res.data || {};
      showToast(
        `✅ 重算同步完成！当前累计 ${d.lifetime_points ?? 0} 分（已同步 ${d.run_activities_synced ?? 0} 次跑步 · ${d.race_bonuses_synced ?? 0} 场完赛奖励）`
      );
      await loadMyPoints(user.id, pageOffset, sourceFilter);
      if (activeTab === "leaderboard") {
        await loadLeaderboard(lbRange, user.id);
      }
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "重算同步积分失败", "error");
    } finally {
      setRecalculating(false);
    }
  }

  const breakdown = summary?.breakdown_by_source || {};
  const entries = summary?.entries || [];
  const totalCount = Number(summary?.total_count || 0);
  const currentPage = Math.floor(pageOffset / PAGE_SIZE) + 1;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <div className="min-h-screen rgm-web3-page bg-[var(--rgm-bg)] text-[var(--rgm-text)]">
      <Navbar />

      <main className="rgm-page-container py-4 space-y-4">
        {/* Top Hero Header */}
        <TextureCard accentTop>
          <TextureCardHeader className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-[var(--rgm-brand-tint)] text-[#FC4C02] border border-[#FC4C02]/30">
                  <Coins className="w-3.5 h-3.5" />
                  万跑积分制 (Wanpao Points)
                </span>
                {summary?.points_start_date && (
                  <span className="text-[11px] font-semibold text-[var(--rgm-text-muted)]">
                    自 {summary.points_start_date} 起计算
                  </span>
                )}
              </div>
              <h1 className="lg:hidden text-xl font-black text-[var(--rgm-text)]">
                我的积分账本与全站积分榜
              </h1>
              <p className="lg:hidden text-xs text-[var(--rgm-text-2)]">
                手表跑步打卡、越野爬升加成、完赛双倍激励、首次绑表与教练点评自动入账，精确记录每一滴汗水。
              </p>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={handleRecalculate}
                disabled={recalculating || !user?.id}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FC4C02] hover:bg-orange-600 text-white text-xs font-bold transition shadow-md shadow-[#FC4C02]/20 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${recalculating ? "animate-spin" : ""}`} />
                {recalculating ? "重算同步中..." : "重算同步"}
              </button>
              <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                <button
                  type="button"
                  onClick={() => setActiveTab("ledger")}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    activeTab === "ledger"
                      ? "bg-[#FC4C02] text-white"
                      : "text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                  }`}
                >
                  📒 积分明细 & 规则
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("leaderboard")}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    activeTab === "leaderboard"
                      ? "bg-[#FC4C02] text-white"
                      : "text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                  }`}
                >
                  🏆 全站积分榜
                </button>
              </div>
            </div>
          </TextureCardHeader>
        </TextureCard>

        {/* Summary Balance Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <TextureCard innerClassName="flex flex-col justify-between">
            <TextureCardHeader className="px-4 pt-3.5 pb-2">
              <div className="text-xs font-bold text-[var(--rgm-text-muted)]">累计总积分 (Lifetime)</div>
            </TextureCardHeader>
            <TextureSeparator />
            <TextureCardContent className="px-4 py-3">
              <div className="text-2xl sm:text-3xl font-black text-[#FC4C02]">
                {loadingSummary && !summary ? "--" : summary?.lifetime_points ?? 0}
                <span className="text-xs font-bold ml-1 text-[var(--rgm-text-muted)]">分</span>
              </div>
            </TextureCardContent>
            <TextureSeparator />
            <TextureCardFooter className="px-4 py-2">
              <div className="text-[11px] text-[var(--rgm-text-2)]">历史累计获得总积分</div>
            </TextureCardFooter>
          </TextureCard>

          <TextureCard innerClassName="flex flex-col justify-between">
            <TextureCardHeader className="px-4 pt-3.5 pb-2">
              <div className="text-xs font-bold text-[var(--rgm-text-muted)]">可用积分 (Available)</div>
            </TextureCardHeader>
            <TextureSeparator />
            <TextureCardContent className="px-4 py-3">
              <div className="text-2xl sm:text-3xl font-black text-emerald-500">
                {loadingSummary && !summary ? "--" : summary?.available_points ?? 0}
                <span className="text-xs font-bold ml-1 text-[var(--rgm-text-muted)]">分</span>
              </div>
            </TextureCardContent>
            <TextureSeparator />
            <TextureCardFooter className="px-4 py-2">
              <div className="text-[11px] text-[var(--rgm-text-2)]">可用于荣誉勋章与权益兑换</div>
            </TextureCardFooter>
          </TextureCard>

          <TextureCard innerClassName="flex flex-col justify-between">
            <TextureCardHeader className="px-4 pt-3.5 pb-2">
              <div className="text-xs font-bold text-[var(--rgm-text-muted)]">本月新增积分</div>
            </TextureCardHeader>
            <TextureSeparator />
            <TextureCardContent className="px-4 py-3">
              <div className="text-2xl sm:text-3xl font-black text-[var(--rgm-text)]">
                {loadingSummary && !summary ? "--" : summary?.month_points ?? 0}
                <span className="text-xs font-bold ml-1 text-[var(--rgm-text-muted)]">分</span>
              </div>
            </TextureCardContent>
            <TextureSeparator />
            <TextureCardFooter className="px-4 py-2">
              <div className="text-[11px] text-[var(--rgm-text-2)]">当月跑步与奖励累计</div>
            </TextureCardFooter>
          </TextureCard>

          <TextureCard innerClassName="flex flex-col justify-between">
            <TextureCardHeader className="px-4 pt-3.5 pb-2">
              <div className="text-xs font-bold text-[var(--rgm-text-muted)]">今年累计积分</div>
            </TextureCardHeader>
            <TextureSeparator />
            <TextureCardContent className="px-4 py-3">
              <div className="text-2xl sm:text-3xl font-black text-[var(--rgm-text)]">
                {loadingSummary && !summary ? "--" : summary?.year_points ?? 0}
                <span className="text-xs font-bold ml-1 text-[var(--rgm-text-muted)]">分</span>
              </div>
            </TextureCardContent>
            <TextureSeparator />
            <TextureCardFooter className="px-4 py-2">
              <div className="text-[11px] text-[var(--rgm-text-2)]">本年度全部正向积分</div>
            </TextureCardFooter>
          </TextureCard>
        </div>

        {/* Breakdown by Source Type */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[
            {
              key: "run_activity",
              label: "跑量 + 爬升",
              icon: Flame,
              hint: "路跑1km≈1分 · 越野含爬升",
            },
            {
              key: "race_finish_bonus",
              label: "完赛双倍奖励",
              icon: Award,
              hint: "10K/半马/全马/越野完赛激励",
            },
            {
              key: "watch_bind_welcome",
              label: "绑表起始 100 分",
              icon: Watch,
              hint: "正式用户首次绑表礼",
            },
            {
              key: "coach_critique",
              label: "导师教练点评",
              icon: MessageCircle,
              hint: "点评与周复盘 +1分/次",
            },
          ].map((item) => {
            const Icon = item.icon;
            const stat = breakdown[item.key] || { count: 0, points: 0 };
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setActiveTab("ledger");
                  setPageOffset(0);
                  setSourceFilter((prev) => (prev === item.key ? "" : item.key));
                }}
                className={`rgm-bento-card p-4 text-left transition cursor-pointer ${
                  sourceFilter === item.key
                    ? "border-[#FC4C02] ring-1 ring-[#FC4C02]/40"
                    : "hover:border-[#FC4C02]/45"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[var(--rgm-text-2)]">{item.label}</span>
                  <Icon className="w-4 h-4 text-[#FC4C02]" />
                </div>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <span className="text-lg font-black text-[var(--rgm-text)]">{stat.points} 分</span>
                  <span className="text-[11px] text-[var(--rgm-text-muted)]">{stat.count} 笔</span>
                </div>
                <div className="text-[10px] text-[var(--rgm-text-muted)] mt-1 truncate">{item.hint}</div>
              </button>
            );
          })}
        </div>

        {/* ── TAB 1: Ledger + 6-Rule Explanation ── */}
        {activeTab === "ledger" && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Left/Main: Ledger Table */}
            <div className="xl:col-span-7 rgm-bento-card p-5 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-black text-[var(--rgm-text)]">📒 积分流水账本</h2>
                  <p className="text-xs text-[var(--rgm-text-muted)] mt-0.5">
                    共 {totalCount} 条明细记录，每笔均可追溯具体公式说明
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {SOURCE_TYPE_OPTIONS.map((opt) => (
                    <button
                      key={opt.key || "all"}
                      type="button"
                      onClick={() => {
                        setPageOffset(0);
                        setSourceFilter(opt.key);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer border ${
                        sourceFilter === opt.key
                          ? "bg-[#FC4C02] text-white border-[#FC4C02]"
                          : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {loadingSummary ? (
                <div className="py-12 text-center text-xs text-[var(--rgm-text-muted)]">正在加载积分明细...</div>
              ) : entries.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <div className="text-sm font-bold text-[var(--rgm-text)]">暂无该分类的积分记录</div>
                  <p className="text-xs text-[var(--rgm-text-muted)]">
                    绑定手表同步跑步记录或点击右上角「重算同步」即可刷新积分账本
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {entries.map((entry: any) => {
                    const meta = SOURCE_META[entry.source_type] || {
                      label: entry.source_type,
                      badgeClass: "bg-[var(--rgm-card-2)] text-[var(--rgm-text-2)] border-[var(--rgm-border)]",
                    };
                    const pts = Number(entry.points || 0);
                    return (
                      <div
                        key={entry.id}
                        className="p-3.5 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${meta.badgeClass}`}>
                              {meta.label}
                            </span>
                            <span className="text-xs font-bold text-[var(--rgm-text)] truncate">
                              {entry.title || meta.label}
                            </span>
                            {entry.event_date && (
                              <span className="text-[11px] font-mono text-[var(--rgm-text-muted)]">
                                {entry.event_date}
                              </span>
                            )}
                          </div>
                          {entry.formula_desc && (
                            <p className="text-[11px] text-[var(--rgm-text-2)] leading-relaxed">
                              {entry.formula_desc}
                            </p>
                          )}
                        </div>
                        <div
                          className={`text-base font-black shrink-0 ${
                            pts >= 0 ? "text-emerald-500" : "text-rose-500"
                          }`}
                        >
                          {pts >= 0 ? `+${pts}` : pts}
                          <span className="text-[11px] font-bold ml-0.5">分</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Pagination */}
              {totalCount > PAGE_SIZE && (
                <div className="pt-3 border-t border-[var(--rgm-border)] flex items-center justify-between text-xs">
                  <span className="text-[var(--rgm-text-muted)]">
                    第 {currentPage} / {totalPages} 页 · 共 {totalCount} 条
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={pageOffset === 0}
                      onClick={() => setPageOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text)] font-bold disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      上一页
                    </button>
                    <button
                      type="button"
                      disabled={pageOffset + PAGE_SIZE >= totalCount}
                      onClick={() => setPageOffset((prev) => prev + PAGE_SIZE)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text)] font-bold disabled:opacity-40 cursor-pointer"
                    >
                      下一页
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Right: 6 Official Rules Explanation Card */}
            <div className="xl:col-span-5 rgm-bento-card p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-black text-[var(--rgm-text)] flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-[#FC4C02]" />
                    万跑积分 6 大计算规则
                  </h2>
                  <p className="text-[11px] text-[var(--rgm-text-muted)] mt-0.5">
                    {rulesSpec?.rounding_desc || "小数部分采用四舍五入取整（0.5 进 1）；越野跑先相加总分后再取整。"}
                  </p>
                </div>
              </div>

              {/* Concrete Examples Strip */}
              <div className="p-3.5 rounded-2xl bg-[var(--rgm-brand-tint)] border border-[#FC4C02]/30 space-y-1.5 text-xs">
                <div className="font-black text-[#FC4C02] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  速览示例（严格四舍五入取整）
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-[var(--rgm-text)]">
                  <div>• 路跑 14.8km → <strong>15 分</strong></div>
                  <div>• 越野 14.8km + 1230m → <strong>27 分</strong></div>
                  <div>• 已报名赛事完赛 → <strong>完赛双倍积分</strong></div>
                  <div>• 首次绑表 <strong>+100 分</strong> · 点评 <strong>+1 分</strong></div>
                </div>
              </div>

              {loadingRules ? (
                <div className="py-8 text-center text-xs text-[var(--rgm-text-muted)]">加载规则说明中...</div>
              ) : (
                <div className="space-y-2.5">
                  {(rulesSpec?.rules || []).map((rule: any, idx: number) => (
                    <div
                      key={rule.id || idx}
                      className="p-3.5 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black text-[var(--rgm-text)]">
                          {idx + 1}. {rule.title}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-[var(--rgm-brand-tint)] text-[#FC4C02] border border-[#FC4C02]/30 shrink-0">
                          {rule.points_label}
                        </span>
                      </div>
                      {rule.formula && (
                        <div className="text-[11px] font-mono text-emerald-500 font-semibold">
                          公式：{rule.formula}
                        </div>
                      )}
                      <p className="text-[11px] text-[var(--rgm-text-2)] leading-relaxed">{rule.description}</p>
                    </div>
                  ))}
                </div>
              )}

              {(rulesSpec?.spend_rules || []).length > 0 && (
                <div className="pt-4 border-t border-[var(--rgm-border)] space-y-2.5">
                  <div className="text-xs font-black text-[var(--rgm-text)] flex items-center justify-between">
                    <span>🔥 积分消费与权益规则</span>
                    <span className="text-[10px] text-[var(--rgm-text-muted)]">仅扣可用积分 · 不降榜</span>
                  </div>
                  {(rulesSpec?.spend_rules || []).map((sr: any, sIdx: number) => (
                    <div
                      key={sr.id || sIdx}
                      className="p-3 rounded-2xl bg-[var(--rgm-card-2)] border border-rose-500/20 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black text-[var(--rgm-text)]">{sr.title}</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-[var(--rgm-red-tint)] text-rose-500 border border-rose-500/30 shrink-0">
                          {sr.points_label}
                        </span>
                      </div>
                      {sr.formula && (
                        <div className="text-[11px] font-mono text-amber-500 font-semibold">
                          规则：{sr.formula}
                        </div>
                      )}
                      <p className="text-[11px] text-[var(--rgm-text-2)] leading-relaxed">{sr.description}</p>
                    </div>
                  ))}
                  <div className="text-[10px] text-[var(--rgm-text-muted)]">
                    💡 套用预置/自定义课表模版、拍照/文本导入周课表与查看已有计划保持免费。
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── TAB 2: Platform Leaderboard ── */}
        {activeTab === "leaderboard" && (
          <div className="rgm-bento-card p-5 sm:p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base sm:text-lg font-black text-[var(--rgm-text)] flex items-center gap-2">
                  <Trophy className="w-5 h-5 text-amber-400" />
                  全站万跑积分总榜
                </h2>
                <p className="text-xs text-[var(--rgm-text-muted)] mt-0.5">
                  {lbData?.date_floor ? `统计区间：${lbData.date_floor} 至今` : "全平台历史累计总榜"} · 共{" "}
                  {lbData?.total_participants ?? 0} 位正式跑者上榜
                </p>
              </div>

              <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] self-start">
                {(
                  [
                    { key: "month" as const, label: "本月榜" },
                    { key: "year" as const, label: "年度榜" },
                    { key: "all" as const, label: "总积分榜" },
                  ] as const
                ).map((r) => (
                  <button
                    key={r.key}
                    type="button"
                    onClick={() => setLbRange(r.key)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      lbRange === r.key
                        ? "bg-[#FC4C02] text-white"
                        : "text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>

            {/* My Rank Highlight Strip */}
            {lbData?.my_entry && (
              <div className="p-4 rounded-2xl bg-[var(--rgm-brand-tint)] border border-[#FC4C02]/35 flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-3">
                  <span className="px-3 py-1 rounded-xl bg-[#FC4C02] text-white text-xs font-black">
                    我的排名 #{lbData.my_entry.rank}
                  </span>
                  <span className="text-xs font-bold text-[var(--rgm-text)]">
                    {lbData.my_entry.display_name}
                  </span>
                </div>
                <div className="text-sm font-black text-[#FC4C02]">
                  区间 {lbData.my_entry.points} 分 · 累计 {lbData.my_entry.lifetime_points} 分
                </div>
              </div>
            )}

            {loadingLb ? (
              <div className="py-12 text-center text-xs text-[var(--rgm-text-muted)]">正在加载全站积分榜...</div>
            ) : (lbData?.leaderboard || []).length === 0 ? (
              <div className="py-12 text-center text-xs text-[var(--rgm-text-muted)]">当前时间窗口暂无积分上榜记录</div>
            ) : (
              <div className="space-y-2">
                {(lbData?.leaderboard || []).map((row: any) => {
                  const isMe = user?.id && row.user_id === user.id;
                  return (
                    <div
                      key={row.user_id}
                      className={`flex items-center justify-between gap-3 p-3.5 rounded-2xl border transition ${
                        isMe
                          ? "bg-[var(--rgm-brand-tint)] border-[#FC4C02]/40"
                          : row.rank === 1
                          ? "bg-[var(--rgm-amber-tint)] border-amber-500/30"
                          : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)]"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 text-center font-black text-base shrink-0">
                          {row.rank === 1 ? "🥇" : row.rank === 2 ? "🥈" : row.rank === 3 ? "🥉" : `#${row.rank}`}
                        </div>
                        <img
                          src={row.avatar_url || "/defaults/default-avatar.svg"}
                          alt={row.display_name}
                          className="w-9 h-9 rounded-full object-cover border border-[var(--rgm-border)] shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-[var(--rgm-text)] truncate">
                              {row.display_name}
                            </span>
                            {isMe && (
                              <span className="px-1.5 py-0.5 rounded bg-[#FC4C02] text-white text-[10px] font-bold">
                                我
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[var(--rgm-text-muted)]">
                            历史总积分：{row.lifetime_points} 分
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-base font-black text-[#FC4C02]">
                          {row.points} <span className="text-xs font-bold text-[var(--rgm-text-muted)]">分</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
