"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import { showToast } from "@/components/ui/UiFeedbackProvider";
import {
  RefreshCw,
  Copy,
  Check,
  Download,
  Send,
  Cpu,
  TrendingDown,
  TrendingUp,
  Layers,
  Zap,
  Calendar,
  Coins,
  Shield,
} from "lucide-react";

interface DayMetrics {
  date: string;
  call_count: number;
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  total_tokens: number;
  cache_hit_rate_pct: number;
  estimated_cost_cny: number;
  vs_yesterday_tokens_pct?: number | null;
  vs_prev_day_tokens_pct?: number | null;
  by_scene?: SceneRow[];
  by_model?: ModelRow[];
}

interface SceneRow {
  scene: string;
  scene_label: string;
  call_count: number;
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  total_tokens: number;
  share_pct: number;
  estimated_cost_cny: number;
}

interface ModelRow {
  model: string;
  call_count: number;
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  total_tokens: number;
  share_pct: number;
  estimated_cost_cny: number;
}

interface DailyRawRow {
  usage_date: string;
  scene: string;
  scene_label: string;
  model: string;
  call_count: number;
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  total_tokens: number;
  estimated_cost_cny: number;
}

interface TokenReportResponse {
  days: number;
  since: string;
  today_date: string;
  yesterday_date: string;
  selected_date: string;
  pricing_note: string;
  active_models: {
    default: string;
    reasoning: string;
    workhorse: string;
    fast: string;
    ocr: string;
  };
  totals: {
    call_count: number;
    prompt_tokens: number;
    completion_tokens: number;
    cached_tokens: number;
    total_tokens: number;
    cache_hit_rate_pct: number;
    estimated_cost_cny: number;
  };
  today: DayMetrics;
  yesterday: DayMetrics;
  selected_day: DayMetrics;
  daily_trend: DayMetrics[];
  by_scene: SceneRow[];
  by_model: ModelRow[];
  daily: DailyRawRow[];
  text_summary: string;
}

function fmtNum(n?: number | null): string {
  return Number(n || 0).toLocaleString("zh-CN");
}

function fmtCompactTokens(n?: number | null): string {
  const v = Number(n || 0);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 10_000) return `${(v / 10_000).toFixed(2)}万`;
  return v.toLocaleString("zh-CN");
}

function fmtCny(n?: number | null): string {
  const v = Number(n || 0);
  if (v === 0) return "¥0.00";
  if (v < 0.01) return `¥${v.toFixed(4)}`;
  return `¥${v.toFixed(2)}`;
}

export default function AdminTokenDailyReport({ adminToken }: { adminToken: string }) {
  const [days, setDays] = useState<number>(14);
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [breakdownScope, setBreakdownScope] = useState<"day" | "period">("day");
  const [data, setData] = useState<TokenReportResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [copiedDigest, setCopiedDigest] = useState<boolean>(false);
  const [sendingDigest, setSendingDigest] = useState<boolean>(false);
  const [exportingCsv, setExportingCsv] = useState<boolean>(false);

  const loadReport = useCallback(
    async (nextDays = days, nextDate = selectedDate) => {
      if (!adminToken) return;
      setLoading(true);
      try {
        const params = new URLSearchParams();
        params.set("days", String(nextDays));
        if (nextDate) params.set("date", nextDate);
        const res = await axios.get(`/api/admin/llm-usage?${params.toString()}`, {
          headers: { Authorization: `Bearer ${adminToken}` },
        });
        if (res.data?.success) {
          setData(res.data);
          if (!nextDate && res.data.selected_date) {
            setSelectedDate(res.data.selected_date);
          }
        }
      } catch (err: any) {
        showToast(err?.response?.data?.detail || "加载 Token 日报失败");
      } finally {
        setLoading(false);
      }
    },
    [adminToken, days, selectedDate]
  );

  useEffect(() => {
    loadReport(days, selectedDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminToken, days]);

  const handleSelectDate = (dateStr: string) => {
    setSelectedDate(dateStr);
    setBreakdownScope("day");
    loadReport(days, dateStr);
  };

  const handleCopyDigest = async () => {
    const text = data?.text_summary || "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedDigest(true);
      showToast("已复制 Token 日报摘要");
      setTimeout(() => setCopiedDigest(false), 2000);
    } catch {
      showToast("复制失败，请手动选中复制");
    }
  };

  const handleSendDigest = async () => {
    if (!adminToken || sendingDigest) return;
    setSendingDigest(true);
    try {
      const target = selectedDate || data?.yesterday_date || "";
      const qs = target ? `?date=${encodeURIComponent(target)}` : "";
      const res = await axios.post(
        `/api/admin/llm-usage/send-digest${qs}`,
        {},
        { headers: { Authorization: `Bearer ${adminToken}` } }
      );
      showToast(
        `已向 ${res.data?.notified_admin_count || 1} 位超管发送 ${res.data?.date || target} Token 日报通知`
      );
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "推送日报失败");
    } finally {
      setSendingDigest(false);
    }
  };

  const handleExportCsv = async () => {
    if (!adminToken || exportingCsv) return;
    setExportingCsv(true);
    try {
      const res = await axios.get(`/api/admin/llm-usage/export?days=${days}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        responseType: "blob",
      });
      const url = window.URL.createObjectURL(new Blob([res.data], { type: "text/csv;charset=utf-8;" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `token_daily_report_${data?.today_date || "latest"}_${days}d.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      showToast("已导出 Token 日报 CSV");
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "导出 CSV 失败");
    } finally {
      setExportingCsv(false);
    }
  };

  const dayObj = data?.selected_day;
  const deltaPct = dayObj?.vs_prev_day_tokens_pct ?? data?.today?.vs_yesterday_tokens_pct ?? null;

  const maxTrendTokens = useMemo(() => {
    const arr = data?.daily_trend || [];
    return Math.max(1, ...arr.map((d) => d.total_tokens || 0));
  }, [data?.daily_trend]);

  const activeScenes: SceneRow[] =
    breakdownScope === "day" ? dayObj?.by_scene || [] : data?.by_scene || [];
  const activeModelsList: ModelRow[] =
    breakdownScope === "day" ? dayObj?.by_model || [] : data?.by_model || [];

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-[#141416] p-5 rounded-3xl border border-white/10">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5 flex-wrap">
            <Cpu className="w-5 h-5 text-[#FC4C02]" />
            <h2 className="text-lg font-black text-white">AI Token 使用日报</h2>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-red-500/15 text-red-300 border border-red-500/30">
              <Shield className="w-3 h-3" /> 仅平台超级管理员可见
            </span>
            <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
              每日 09:00 自动推送昨日日报
            </span>
          </div>
          {data?.active_models && (
            <div className="flex items-center gap-2 flex-wrap text-[11px] text-zinc-400 pt-1">
              <span className="text-zinc-500">当前生效路由：</span>
              <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 font-mono text-zinc-200">
                深度:{data.active_models.reasoning}
              </span>
              <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 font-mono text-zinc-200">
                主力:{data.active_models.workhorse}
              </span>
              <span className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 font-mono text-emerald-300">
                极速:{data.active_models.fast}
              </span>
              <span className="px-2 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/25 font-mono text-cyan-300">
                OCR:{data.active_models.ocr}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center bg-black/40 p-1 rounded-xl border border-white/10">
            {[7, 14, 30].map((d) => (
              <button
                key={d}
                onClick={() => setDays(d)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                  days === d
                    ? "bg-[#FC4C02] text-white"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                近{d}天
              </button>
            ))}
          </div>

          {data && (
            <div className="flex items-center gap-1 bg-black/40 p-1 rounded-xl border border-white/10">
              <button
                onClick={() => handleSelectDate(data.today_date)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition ${
                  selectedDate === data.today_date
                    ? "bg-white/15 text-white"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                今日
              </button>
              <button
                onClick={() => handleSelectDate(data.yesterday_date)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition ${
                  selectedDate === data.yesterday_date
                    ? "bg-white/15 text-white"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                昨日
              </button>
            </div>
          )}

          <button
            onClick={() => loadReport(days, selectedDate)}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-zinc-200 transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            刷新
          </button>

          <button
            onClick={handleCopyDigest}
            disabled={!data?.text_summary}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-zinc-200 transition disabled:opacity-50"
          >
            {copiedDigest ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            复制日报
          </button>

          <button
            onClick={handleSendDigest}
            disabled={sendingDigest || !data}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-bold text-amber-300 transition disabled:opacity-50"
            title="将所选日期日报推送至超级管理员站内通知"
          >
            <Send className="w-3.5 h-3.5" />
            {sendingDigest ? "推送中..." : "推站内日报"}
          </button>

          <button
            onClick={handleExportCsv}
            disabled={exportingCsv || !data}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-xs font-bold text-emerald-300 transition disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            导出 CSV
          </button>
        </div>
      </div>

      {/* 4 KPI Cards for Selected Date */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#141416] border border-white/10 rounded-3xl p-5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span className="flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-[#FC4C02]" />
              {dayObj?.date || "当日"} 总消耗
            </span>
            {deltaPct !== null && (
              <span
                className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  deltaPct <= 0
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "bg-red-500/15 text-red-300"
                }`}
              >
                {deltaPct <= 0 ? <TrendingDown className="w-3 h-3" /> : <TrendingUp className="w-3 h-3" />}
                较前日 {deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`}
              </span>
            )}
          </div>
          <div className="text-3xl font-black text-white mt-2 font-mono">
            {fmtCompactTokens(dayObj?.total_tokens)}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1.5">
            精确 {fmtNum(dayObj?.total_tokens)} tok · 近{days}天累计 {fmtCompactTokens(data?.totals.total_tokens)}
          </div>
        </div>

        <div className="bg-[#141416] border border-white/10 rounded-3xl p-5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span className="flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-indigo-400" />
              输入 / 输出 / 缓存
            </span>
            <span className="text-[11px] font-bold text-emerald-300">
              缓存命中 {dayObj?.cache_hit_rate_pct ?? 0}%
            </span>
          </div>
          <div className="text-xl font-black text-white mt-2.5 font-mono flex items-baseline gap-2">
            <span className="text-indigo-300">{fmtCompactTokens(dayObj?.prompt_tokens)}</span>
            <span className="text-zinc-600 text-sm">/</span>
            <span className="text-orange-300">{fmtCompactTokens(dayObj?.completion_tokens)}</span>
          </div>
          <div className="text-[11px] text-zinc-500 mt-2">
            缓存命中 {fmtNum(dayObj?.cached_tokens)} tok（按1折计费）
          </div>
        </div>

        <div className="bg-[#141416] border border-white/10 rounded-3xl p-5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-cyan-400" />
              当日调用次数
            </span>
            <span className="text-[11px] text-zinc-500">单次均耗</span>
          </div>
          <div className="text-3xl font-black text-white mt-2 font-mono">
            {fmtNum(dayObj?.call_count)}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1.5">
            平均{" "}
            {dayObj && dayObj.call_count > 0
              ? fmtNum(Math.round(dayObj.total_tokens / dayObj.call_count))
              : 0}{" "}
            tok/次 · 近{days}天共 {fmtNum(data?.totals.call_count)} 次
          </div>
        </div>

        <div className="bg-[#141416] border border-white/10 rounded-3xl p-5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span className="flex items-center gap-1.5">
              <Coins className="w-3.5 h-3.5 text-amber-400" />
              当日预估费用
            </span>
            <span className="text-[11px] text-zinc-500">近{days}天累计</span>
          </div>
          <div className="text-3xl font-black text-amber-300 mt-2 font-mono">
            {fmtCny(dayObj?.estimated_cost_cny)}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1.5">
            近{days}天预估 {fmtCny(data?.totals.estimated_cost_cny)} · 昨日 {fmtCny(data?.yesterday.estimated_cost_cny)}
          </div>
        </div>
      </div>

      {/* Daily Trend Bar Chart */}
      <div className="bg-[#141416] border border-white/10 rounded-3xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-white">近 {days} 日 Token 消耗趋势（点击柱条切换该日日报）</h3>
            <p className="text-[11px] text-zinc-500 mt-0.5">{data?.pricing_note}</p>
          </div>
          <div className="flex items-center gap-4 text-[11px] text-zinc-400">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-indigo-500 inline-block" /> 输入 Token
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#FC4C02] inline-block" /> 输出 Token
            </span>
          </div>
        </div>

        <div className="overflow-x-auto pb-2">
          <div className="flex items-end gap-2 h-48 min-w-[540px] pt-6 px-2">
            {(data?.daily_trend || []).map((item) => {
              const isSelected = item.date === (selectedDate || data?.selected_date);
              const totalH = item.total_tokens > 0 ? Math.max(8, Math.round((item.total_tokens / maxTrendTokens) * 100)) : 2;
              const promptRatio = item.total_tokens > 0 ? (item.prompt_tokens / item.total_tokens) * 100 : 100;
              return (
                <button
                  key={item.date}
                  onClick={() => handleSelectDate(item.date)}
                  className={`group flex-1 flex flex-col items-center gap-1.5 h-full justify-end rounded-xl p-1 transition ${
                    isSelected ? "bg-white/10 ring-1 ring-[#FC4C02]/70" : "hover:bg-white/5"
                  }`}
                  title={`${item.date}\n总计: ${fmtNum(item.total_tokens)} tok (输入 ${fmtNum(item.prompt_tokens)} / 输出 ${fmtNum(item.completion_tokens)})\n调用: ${item.call_count} 次 · 预估: ${fmtCny(item.estimated_cost_cny)}`}
                >
                  <span className="text-[10px] font-mono text-zinc-400 group-hover:text-white truncate max-w-full">
                    {item.total_tokens > 0 ? fmtCompactTokens(item.total_tokens) : "0"}
                  </span>
                  <div className="w-full max-w-[28px] flex-1 flex items-end">
                    <div
                      className="w-full rounded-t-lg overflow-hidden flex flex-col justify-end transition-all"
                      style={{ height: `${totalH}%` }}
                    >
                      {item.total_tokens > 0 ? (
                        <>
                          <div
                            className="w-full bg-[#FC4C02]"
                            style={{ height: `${Math.max(0, 100 - promptRatio)}%` }}
                          />
                          <div
                            className="w-full bg-indigo-500"
                            style={{ height: `${promptRatio}%` }}
                          />
                        </>
                      ) : (
                        <div className="w-full h-full bg-white/10" />
                      )}
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-mono ${
                      isSelected ? "text-[#FC4C02] font-bold" : "text-zinc-500"
                    }`}
                  >
                    {item.date.slice(5)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Scene Breakdown + Model Breakdown + Copyable Digest */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-7 bg-[#141416] border border-white/10 rounded-3xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-black text-white">
              业务场景消耗排行（{breakdownScope === "day" ? dayObj?.date || "当日" : `近${days}天累计`}）
            </h3>
            <div className="flex items-center bg-black/40 p-1 rounded-xl border border-white/10 text-xs">
              <button
                onClick={() => setBreakdownScope("day")}
                className={`px-2.5 py-1 rounded-lg font-bold ${
                  breakdownScope === "day" ? "bg-[#FC4C02] text-white" : "text-zinc-400 hover:text-white"
                }`}
              >
                选定日
              </button>
              <button
                onClick={() => setBreakdownScope("period")}
                className={`px-2.5 py-1 rounded-lg font-bold ${
                  breakdownScope === "period" ? "bg-[#FC4C02] text-white" : "text-zinc-400 hover:text-white"
                }`}
              >
                近{days}天
              </button>
            </div>
          </div>

          {activeScenes.length === 0 ? (
            <div className="py-12 text-center text-xs text-zinc-500">
              所选范围内暂无 Token 消耗记录（发生 LLM/OCR 调用后将自动入库统计）
            </div>
          ) : (
            <div className="space-y-3">
              {activeScenes.map((sc) => (
                <div key={sc.scene} className="p-3.5 rounded-2xl bg-black/30 border border-white/5 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-white">{sc.scene_label}</span>
                      <span className="text-[10px] font-mono text-zinc-500">{sc.scene}</span>
                    </div>
                    <div className="flex items-center gap-3 text-xs font-mono">
                      <span className="text-zinc-400">{sc.call_count} 次</span>
                      <span className="text-white font-bold">{fmtNum(sc.total_tokens)} tok</span>
                      <span className="text-amber-300 font-bold">{fmtCny(sc.estimated_cost_cny)}</span>
                    </div>
                  </div>
                  <div className="w-full h-2 rounded-full bg-white/5 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-[#FC4C02]"
                      style={{ width: `${Math.max(2, sc.share_pct)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-zinc-500 font-mono">
                    <span>
                      输入 {fmtNum(sc.prompt_tokens)} · 输出 {fmtNum(sc.completion_tokens)} · 缓存 {fmtNum(sc.cached_tokens)}
                    </span>
                    <span>占比 {sc.share_pct}%</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="xl:col-span-5 space-y-6">
          {/* Model Share */}
          <div className="bg-[#141416] border border-white/10 rounded-3xl p-5 space-y-3">
            <h3 className="text-sm font-black text-white">
              模型维度占比（{breakdownScope === "day" ? dayObj?.date || "当日" : `近${days}天`}）
            </h3>
            {activeModelsList.length === 0 ? (
              <div className="py-6 text-center text-xs text-zinc-500">暂无模型消耗数据</div>
            ) : (
              <div className="space-y-2.5">
                {activeModelsList.map((m) => (
                  <div
                    key={m.model}
                    className="flex items-center justify-between p-3 rounded-2xl bg-black/30 border border-white/5"
                  >
                    <div>
                      <div className="text-xs font-mono font-bold text-white">{m.model}</div>
                      <div className="text-[11px] text-zinc-500 mt-0.5">
                        {m.call_count} 次 · 占比 {m.share_pct}%
                      </div>
                    </div>
                    <div className="text-right font-mono">
                      <div className="text-xs font-bold text-white">{fmtNum(m.total_tokens)} tok</div>
                      <div className="text-[11px] text-amber-300">{fmtCny(m.estimated_cost_cny)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Text Digest Preview */}
          <div className="bg-[#141416] border border-white/10 rounded-3xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-white">每日文本日报摘要</h3>
              <button
                onClick={handleCopyDigest}
                disabled={!data?.text_summary}
                className="text-xs text-[#FC4C02] hover:underline font-bold disabled:opacity-40"
              >
                {copiedDigest ? "已复制 ✓" : "一键复制"}
              </button>
            </div>
            <pre className="whitespace-pre-wrap text-xs leading-relaxed text-zinc-300 bg-black/40 border border-white/10 rounded-2xl p-4 font-sans">
              {data?.text_summary || "正在生成日报..."}
            </pre>
          </div>
        </div>
      </div>

      {/* Full Daily Raw Table */}
      <div className="bg-[#141416] border border-white/10 rounded-3xl p-5 space-y-4">
        <h3 className="text-sm font-black text-white">逐日明细台账（近 {days} 天）</h3>
        {(data?.daily || []).length === 0 ? (
          <div className="py-8 text-center text-xs text-zinc-500">暂无逐日台账记录</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-white/10 text-zinc-400">
                  <th className="py-2.5 pr-4 font-bold">日期</th>
                  <th className="py-2.5 pr-4 font-bold">场景</th>
                  <th className="py-2.5 pr-4 font-bold">模型</th>
                  <th className="py-2.5 pr-4 font-bold text-right">调用</th>
                  <th className="py-2.5 pr-4 font-bold text-right">输入</th>
                  <th className="py-2.5 pr-4 font-bold text-right">输出</th>
                  <th className="py-2.5 pr-4 font-bold text-right">缓存命中</th>
                  <th className="py-2.5 pr-4 font-bold text-right">总 Token</th>
                  <th className="py-2.5 font-bold text-right">预估费用</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 font-mono">
                {(data?.daily || []).map((row, idx) => (
                  <tr
                    key={`${row.usage_date}-${row.scene}-${row.model}-${idx}`}
                    onClick={() => handleSelectDate(row.usage_date)}
                    className="hover:bg-white/5 cursor-pointer transition"
                  >
                    <td className="py-2.5 pr-4 text-zinc-300">{row.usage_date}</td>
                    <td className="py-2.5 pr-4 font-sans text-white">{row.scene_label}</td>
                    <td className="py-2.5 pr-4 text-cyan-300">{row.model}</td>
                    <td className="py-2.5 pr-4 text-right text-zinc-300">{fmtNum(row.call_count)}</td>
                    <td className="py-2.5 pr-4 text-right text-indigo-300">{fmtNum(row.prompt_tokens)}</td>
                    <td className="py-2.5 pr-4 text-right text-orange-300">{fmtNum(row.completion_tokens)}</td>
                    <td className="py-2.5 pr-4 text-right text-emerald-300">{fmtNum(row.cached_tokens)}</td>
                    <td className="py-2.5 pr-4 text-right text-white font-bold">{fmtNum(row.total_tokens)}</td>
                    <td className="py-2.5 text-right text-amber-300 font-bold">{fmtCny(row.estimated_cost_cny)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
