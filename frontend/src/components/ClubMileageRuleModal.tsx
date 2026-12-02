"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import apiClient from "@/lib/apiClient";
import { showToast } from "@/components/ui/UiFeedbackProvider";
import {
  CheckCircle2,
  Download,
  Lock,
  Settings,
  Target,
  TrendingUp,
  Users,
  X,
  Zap,
} from "lucide-react";

interface ClubMileageRuleModalProps {
  open: boolean;
  onClose: () => void;
  clubId: string;
  clubName: string;
  userId: string;
  isOwner: boolean;
}

function currentBeijingYm(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export default function ClubMileageRuleModal({
  open,
  onClose,
  clubId,
  clubName,
  userId,
  isOwner,
}: ClubMileageRuleModalProps) {
  const [tab, setTab] = useState<"my_target" | "settlement" | "config">("my_target");
  const [ym, setYm] = useState<string>(currentBeijingYm);
  const [loading, setLoading] = useState(false);
  const [overview, setOverview] = useState<any>(null);
  const [resultFilter, setResultFilter] = useState<string>("");

  // Member target form
  const [myTargetInput, setMyTargetInput] = useState<string>("100");
  const [myTargetNote, setMyTargetNote] = useState<string>("");
  const [savingTarget, setSavingTarget] = useState(false);

  // Execution & Config (Captain ONLY)
  const [executing, setExecuting] = useState(false);
  const [savingRule, setSavingRule] = useState(false);
  const [ruleForm, setRuleForm] = useState<any>({
    enabled: false,
    target_mode: "member_self",
    fixed_target_km: 100,
    default_target_km: 0,
    shortfall_rate_x: 2,
    excess_rate_y: 0,
    shortfall_cap_yuan: 0,
    excess_cap_yuan: 0,
    member_scope: "all",
    trail_mode: "include",
    compensation_note: "",
  });

  const loadOverview = useCallback(async () => {
    if (!clubId || !userId) return;
    setLoading(true);
    try {
      const res = await apiClient.get(`/api/team/${encodeURIComponent(clubId)}/mileage-rule/overview`, {
        params: { operator_uid: userId, ym },
      });
      const d = res.data;
      setOverview(d);
      if (d?.rule) {
        setRuleForm(d.rule);
      }
      const mt = d?.my_target;
      if (mt) {
        const initKm = mt.explicit_target_km ?? mt.effective_target_km ?? 100;
        setMyTargetInput(String(initKm > 0 ? initKm : 100));
        setMyTargetNote(mt.note || "");
      }
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "加载跑团跑量规则失败", "error");
    } finally {
      setLoading(false);
    }
  }, [clubId, userId, ym]);

  useEffect(() => {
    if (open) {
      setTab("my_target");
      loadOverview();
    }
  }, [open, loadOverview]);

  const viewerIsOwner = Boolean(overview?.viewer_is_owner ?? isOwner);
  const rule = overview?.rule || ruleForm;
  const executedRun = overview?.executed_run || null;
  const activeLedger = executedRun || overview?.live_preview || { items: [] };
  const summary = executedRun || overview?.live_preview?.summary || {};
  const mySettlement = overview?.my_settlement || null;
  const myTargetInfo = overview?.my_target || {};

  const filteredItems = useMemo(() => {
    const list = activeLedger?.items || [];
    if (!resultFilter) return list;
    return list.filter((it: any) => it.result_type === resultFilter);
  }, [activeLedger, resultFilter]);

  if (!open) return null;

  async function handleSaveMyTarget(e: React.FormEvent) {
    e.preventDefault();
    const num = Number(myTargetInput);
    if (Number.isNaN(num) || num < 0) {
      showToast("请输入有效跑量目标（≥ 0）", "error");
      return;
    }
    setSavingTarget(true);
    try {
      const res = await apiClient.post(`/api/team/${encodeURIComponent(clubId)}/mileage-rule/my-target`, {
        user_id: userId,
        ym,
        target_km: num,
        note: myTargetNote.trim(),
      });
      showToast(res.data?.message || "✅ 本月跑量目标已保存！");
      await loadOverview();
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "保存月跑量目标失败", "error");
    } finally {
      setSavingTarget(false);
    }
  }

  async function handleSaveRuleConfig(e: React.FormEvent) {
    e.preventDefault();
    setSavingRule(true);
    try {
      const res = await apiClient.put(`/api/team/${encodeURIComponent(clubId)}/mileage-rule/config`, {
        operator_uid: userId,
        ...ruleForm,
      });
      showToast(res.data?.message || "✅ 跑团规则已保存！");
      await loadOverview();
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "仅跑团团长可设定规则", "error");
    } finally {
      setSavingRule(false);
    }
  }

  async function handleExecuteRule() {
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `确认由团长执行 ${ym} 月度跑量规则结算并发送站内通知给队员吗？\n执行后队员本月的自设目标将被锁定，实际跑量与补偿金额均按四舍五入取整存档。`
      )
    ) {
      return;
    }
    setExecuting(true);
    try {
      const res = await apiClient.post(`/api/team/${encodeURIComponent(clubId)}/mileage-rule/execute`, {
        operator_uid: userId,
        ym,
        notify_members: true,
      });
      showToast(res.data?.message || `✅ 已完成 ${ym} 规则结算！`);
      await loadOverview();
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "执行规则结算失败", "error");
    } finally {
      setExecuting(false);
    }
  }

  async function handleMarkItem(itemId: string, status: "settled" | "waived" | "pending") {
    let note = "";
    if (status === "waived" && typeof window !== "undefined") {
      note = window.prompt("请输入免除说明（选填）：", "团长核准免除") || "";
    }
    try {
      const res = await apiClient.post(
        `/api/team/${encodeURIComponent(clubId)}/mileage-rule/settlements/${encodeURIComponent(itemId)}/mark`,
        { operator_uid: userId, status, note }
      );
      showToast(res.data?.message || "状态已更新");
      await loadOverview();
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "更新结算状态失败", "error");
    }
  }

  const inputCls =
    "w-full bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-xl px-3.5 py-2.5 text-sm text-[var(--rgm-text)] placeholder:text-[var(--rgm-text-muted)] focus:outline-none focus:border-[#FC4C02] focus:ring-2 focus:ring-[#FC4C02]/15 transition";

  const resultBadge = (rt: string) => {
    if (rt === "excess")
      return { label: "超额完成", cls: "bg-[var(--rgm-green-tint)] text-[var(--rgm-green-text)] border-[var(--rgm-green-border)]" };
    if (rt === "exact")
      return { label: "刚好达标", cls: "bg-[var(--rgm-green-tint)] text-[var(--rgm-green-text)] border-[var(--rgm-green-border)]" };
    if (rt === "shortfall")
      return { label: "未完成目标", cls: "bg-[var(--rgm-red-tint)] text-[var(--rgm-red-text)] border-[var(--rgm-red-border)]" };
    return { label: "未设目标", cls: "bg-[var(--rgm-card-3)] text-[var(--rgm-text-2)] border-[var(--rgm-border)]" };
  };

  const settleBadge = (st: string) => {
    if (st === "settled") return { label: "已结清", cls: "bg-[var(--rgm-green-tint)] text-[var(--rgm-green-text)] border-[var(--rgm-green-border)]" };
    if (st === "waived") return { label: "已免除", cls: "bg-[var(--rgm-card-3)] text-[var(--rgm-text-2)] border-[var(--rgm-border)]" };
    if (st === "pending") return { label: "待结算", cls: "bg-[var(--rgm-amber-tint)] text-[var(--rgm-amber-text)] border-[var(--rgm-amber-border)]" };
    return { label: "无需结算", cls: "bg-[var(--rgm-card-3)] text-[var(--rgm-text-muted)] border-[var(--rgm-border)]" };
  };

  const rawPreviewShortfall = Math.round(15 * Number(ruleForm.shortfall_rate_x || 0));
  const rawPreviewExcess = Math.round(15 * Number(ruleForm.excess_rate_y || 0));
  const shortfallCap = Math.max(0, Math.round(Number(ruleForm.shortfall_cap_yuan || 0)));
  const excessCap = Math.max(0, Math.round(Number(ruleForm.excess_cap_yuan || 0)));
  const previewShortfall = shortfallCap > 0 ? Math.min(rawPreviewShortfall, shortfallCap) : rawPreviewShortfall;
  const previewExcess = excessCap > 0 ? Math.min(rawPreviewExcess, excessCap) : rawPreviewExcess;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-[var(--rgm-card)] border border-[var(--rgm-border)] border-t-[3px] border-t-[#FC4C02] rounded-3xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl text-[var(--rgm-text)]">
        {/* Header */}
        <div className="px-6 py-5 border-b border-[var(--rgm-border)] flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h3 className="text-lg sm:text-xl font-black text-[var(--rgm-text)] flex items-center gap-2">
              <Target className="w-5 h-5 text-[#FC4C02]" />
              {clubName} · 月度跑量目标与补偿规则
            </h3>
            <p className="text-xs text-[var(--rgm-text-muted)] mt-1">
              未完成每公里 {rule.shortfall_rate_x ?? 0} 元（{Number(rule.shortfall_cap_yuan || 0) > 0 ? `封顶 ¥${rule.shortfall_cap_yuan}` : "不封顶"}）· 超额每公里 {rule.excess_rate_y ?? 0} 元（{Number(rule.excess_cap_yuan || 0) > 0 ? `封顶 ¥${rule.excess_cap_yuan}` : "不封顶"}）· 里程与金额均四舍五入 · 仅团长可设定与执行
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <input
              type="month"
              value={ym}
              onChange={(e) => e.target.value && setYm(e.target.value)}
              className="bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-xl px-3 py-1.5 text-xs sm:text-sm font-bold text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
            />
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] flex items-center justify-center transition cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Subtabs */}
        <div className="px-6 py-3.5 border-b border-[var(--rgm-border)] bg-[var(--rgm-card-2)]/60 flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() => setTab("my_target")}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition ${
              tab === "my_target"
                ? "bg-[#FC4C02] text-white shadow-sm"
                : "bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] hover:border-[#FC4C02]/40"
            }`}
          >
            🎯 我的月度目标 ({ym})
          </button>
          <button
            type="button"
            onClick={() => setTab("settlement")}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition ${
              tab === "settlement"
                ? "bg-[#FC4C02] text-white shadow-sm"
                : "bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] hover:border-[#FC4C02]/40"
            }`}
          >
            📊 全团统计与结算 ({summary.total_members || 0})
          </button>
          {viewerIsOwner && (
            <button
              type="button"
              onClick={() => setTab("config")}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition ${
                tab === "config"
                  ? "bg-[#FC4C02] text-white shadow-sm"
                  : "bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] hover:border-[#FC4C02]/40"
              }`}
            >
              ⚙️ 规则设定 (仅团长)
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-5 text-sm text-[var(--rgm-text)]">
          {loading && !overview ? (
            <div className="py-12 text-center text-[var(--rgm-text-muted)]">正在加载月度跑量规则数据...</div>
          ) : tab === "my_target" ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Left: Target Config & Member Setting */}
              <div className="bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-black text-base flex items-center gap-2">
                    <Target className="w-4 h-4 text-[#FC4C02]" />
                    {ym} 月度跑量目标设定
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                      rule.enabled
                        ? "bg-[var(--rgm-green-tint)] text-[var(--rgm-green-text)] border-[var(--rgm-green-border)]"
                        : "bg-[var(--rgm-card)] text-[var(--rgm-text-muted)] border-[var(--rgm-border)]"
                    }`}
                  >
                    {rule.enabled ? (rule.target_mode === "club_fixed" ? "团统一固定目标" : "队员自设目标") : "规则未开启"}
                  </span>
                </div>

                <div className="p-3.5 rounded-xl bg-[var(--rgm-brand-tint)] border border-[var(--rgm-brand-border)] space-y-1.5 text-xs">
                  <div className="font-bold text-[var(--rgm-brand-text)]">
                    补偿标准：未完成每公里 {rule.shortfall_rate_x ?? 0} 元（{Number(rule.shortfall_cap_yuan || 0) > 0 ? `封顶 ¥${rule.shortfall_cap_yuan}` : "不封顶"}）· 超额每公里 {rule.excess_rate_y ?? 0} 元（{Number(rule.excess_cap_yuan || 0) > 0 ? `封顶 ¥${rule.excess_cap_yuan}` : "不封顶"}）
                  </div>
                  <div className="text-[var(--rgm-text-2)] leading-relaxed">
                    {rule.compensation_note || "未完成与超额均按设定费率折算，里程与金额四舍五入取整。"}
                  </div>
                </div>

                {!rule.enabled ? (
                  <div className="p-4 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text-2)] leading-relaxed">
                    当前跑团暂未启用月度跑量目标与补偿规则。{viewerIsOwner ? "您可前往「规则设定」页签开启并配置方案。" : "如需启用请联系跑团团长设定。"}
                  </div>
                ) : rule.target_mode === "club_fixed" ? (
                  <div className="p-4 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] space-y-2">
                    <div className="text-xs text-[var(--rgm-text-muted)]">全团本月统一固定目标</div>
                    <div className="text-3xl font-black text-[#FC4C02]">{rule.fixed_target_km} km</div>
                    <div className="text-xs text-[var(--rgm-text-2)]">由团长统一设定，全员本月目标一致。</div>
                  </div>
                ) : myTargetInfo.locked ? (
                  <div className="p-4 rounded-xl bg-[var(--rgm-amber-tint)] border border-[var(--rgm-amber-border)] space-y-2 text-xs">
                    <div className="font-bold text-[var(--rgm-amber-text)] flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5" />
                      {ym} 已由团长执行规则结算，本月目标已锁定
                    </div>
                    <div className="text-[var(--rgm-text)]">
                      您本月生效目标为：<span className="font-black text-base">{myTargetInfo.effective_target_km || 0} km</span>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSaveMyTarget} className="space-y-3.5">
                    <div>
                      <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">
                        设定 {ym} 个人月跑量目标 (km，四舍五入取整)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        required
                        value={myTargetInput}
                        onChange={(e) => setMyTargetInput(e.target.value)}
                        className={inputCls}
                      />
                      <div className="flex flex-wrap gap-2 mt-2">
                        {[50, 100, 150, 200, 300].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setMyTargetInput(String(preset))}
                            className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer transition ${
                              Number(myTargetInput) === preset
                                ? "bg-[#FC4C02] text-white border-[#FC4C02]"
                                : "bg-[var(--rgm-card)] border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:border-[#FC4C02]/50"
                            }`}
                          >
                            {preset} km
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">目标备注（选填）</label>
                      <input
                        type="text"
                        value={myTargetNote}
                        onChange={(e) => setMyTargetNote(e.target.value)}
                        placeholder="如：备战上马月跑量挑战"
                        className={inputCls}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={savingTarget}
                      className="w-full py-3 rounded-xl bg-[#FC4C02] hover:bg-[#ea580c] text-white text-sm font-bold shadow-sm cursor-pointer disabled:opacity-50 transition"
                    >
                      {savingTarget ? "保存中..." : `保存 ${ym} 我的跑量目标`}
                    </button>
                  </form>
                )}
              </div>

              {/* Right: Personal Progress & Projected Settlement */}
              <div className="bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-black text-base flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-[#FC4C02]" />
                    我的本月完成与折算结果
                  </div>
                  {mySettlement && (
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${resultBadge(mySettlement.result_type).cls}`}>
                      {resultBadge(mySettlement.result_type).label}
                    </span>
                  )}
                </div>

                {mySettlement ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-3.5 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)]">
                        <div className="text-xs text-[var(--rgm-text-muted)]">四舍五入实跑 / 设定目标</div>
                        <div className="text-xl font-black text-[var(--rgm-text)] mt-1">
                          {mySettlement.actual_km} <span className="text-xs font-semibold text-[var(--rgm-text-muted)]">/ {mySettlement.target_km} km</span>
                        </div>
                        <div className="text-[11px] text-[var(--rgm-text-muted)] mt-0.5">原始累计 {mySettlement.raw_actual_km} km</div>
                      </div>
                      <div className="p-3.5 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)]">
                        <div className="text-xs text-[var(--rgm-text-muted)]">
                          {mySettlement.result_type === "excess" ? "超额折算补偿" : "未完成折算补偿"}
                        </div>
                        <div
                          className={`text-xl font-black mt-1 ${
                            mySettlement.shortfall_yuan > 0
                              ? "text-[var(--rgm-red-text)]"
                              : mySettlement.excess_yuan > 0
                              ? "text-[var(--rgm-green-text)]"
                              : "text-[var(--rgm-text)]"
                          }`}
                        >
                          {mySettlement.shortfall_yuan > 0
                            ? `¥${mySettlement.shortfall_yuan} (缺 ${mySettlement.shortfall_km} km)`
                            : mySettlement.excess_yuan > 0
                            ? `¥${mySettlement.excess_yuan} (超 ${mySettlement.excess_km} km)`
                            : "¥0"}
                        </div>
                        <div className="text-[11px] text-[var(--rgm-text-muted)] mt-0.5">
                          {executedRun ? "团长已执行结算存档" : "实时预估（待团长执行）"}
                        </div>
                      </div>
                    </div>

                    {executedRun && (
                      <div className="p-3.5 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] flex items-center justify-between text-xs">
                        <span className="text-[var(--rgm-text-2)]">团长结算执行时间：{String(executedRun.executed_at || "").slice(0, 16).replace("T", " ")}</span>
                        <span className={`px-2.5 py-0.5 rounded-full font-bold border ${settleBadge(mySettlement.settlement_status).cls}`}>
                          {settleBadge(mySettlement.settlement_status).label}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text-muted)]">
                    暂无您本月的跑量统计数据（若刚加入跑团或仅统计主跑团成员，将在同步运动记录后自动计算）。
                  </div>
                )}

                {(overview?.history_runs || []).length > 0 && (
                  <div className="pt-2 space-y-2">
                    <div className="text-xs font-bold text-[var(--rgm-text-2)]">历史已结算月份（点击切换查看）：</div>
                    <div className="flex flex-wrap gap-2">
                      {overview.history_runs.map((hr: any) => (
                        <button
                          key={hr.ym}
                          type="button"
                          onClick={() => setYm(hr.ym)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer transition ${
                            ym === hr.ym
                              ? "bg-[#FC4C02] text-white border-[#FC4C02]"
                              : "bg-[var(--rgm-card)] border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:border-[#FC4C02]/45"
                          }`}
                        >
                          {hr.ym} · 缺补 ¥{hr.total_shortfall_yuan} / 超奖 ¥{hr.total_excess_yuan}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : tab === "settlement" ? (
            <div className="space-y-4">
              {/* Summary Bar */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <div className="text-xs text-[var(--rgm-text-muted)]">达标人数 / 参与人数</div>
                  <div className="text-xl font-black text-[var(--rgm-green-text)] mt-1">
                    {summary.completed_count || 0}/{summary.total_members || 0}
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <div className="text-xs text-[var(--rgm-text-muted)]">未完成折算总补偿</div>
                  <div className="text-xl font-black text-[var(--rgm-red-text)] mt-1">¥{summary.total_shortfall_yuan || 0}</div>
                  <div className="text-[11px] text-[var(--rgm-text-muted)] mt-0.5">累计缺 {summary.total_shortfall_km || 0} km ({summary.shortfall_count || 0}人)</div>
                </div>
                <div className="p-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <div className="text-xs text-[var(--rgm-text-muted)]">超额折算总补偿</div>
                  <div className="text-xl font-black text-[var(--rgm-brand-text)] mt-1">¥{summary.total_excess_yuan || 0}</div>
                  <div className="text-[11px] text-[var(--rgm-text-muted)] mt-0.5">累计超 {summary.total_excess_km || 0} km ({summary.excess_count || 0}人)</div>
                </div>
                <div className="p-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <div className="text-xs text-[var(--rgm-text-muted)]">本月结算状态</div>
                  <div className="text-sm font-black mt-1.5 text-[var(--rgm-text)]">
                    {executedRun ? "✅ 团长已执行" : "⏳ 实时预估中"}
                  </div>
                  {executedRun && (
                    <div className="text-[11px] text-[var(--rgm-text-muted)] mt-0.5">{String(executedRun.executed_at || "").slice(0, 10)}</div>
                  )}
                </div>
              </div>

              {/* Filter & Owner Execution Controls */}
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  {[
                    { k: "", l: "全部" },
                    { k: "shortfall", l: "未完成目标" },
                    { k: "excess", l: "超额完成" },
                    { k: "exact", l: "刚好达标" },
                    { k: "no_target", l: "未设目标" },
                  ].map((f) => (
                    <button
                      key={f.k || "all"}
                      type="button"
                      onClick={() => setResultFilter(f.k)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition ${
                        resultFilter === f.k
                          ? "bg-[#FC4C02] text-white shadow-sm"
                          : "bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                      }`}
                    >
                      {f.l}
                    </button>
                  ))}
                </div>

                {viewerIsOwner && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={executing || !rule.enabled}
                      onClick={handleExecuteRule}
                      className="px-4 py-2 rounded-xl bg-[#FC4C02] hover:bg-[#ea580c] text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50 transition"
                    >
                      <Zap className="w-3.5 h-3.5" />
                      {executing ? "结算中..." : executedRun ? "重新核算并更新结算" : "团长执行本月结算"}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        window.open(
                          `/api/team/${encodeURIComponent(clubId)}/mileage-rule/export?operator_uid=${encodeURIComponent(userId)}&ym=${encodeURIComponent(ym)}`,
                          "_blank"
                        )
                      }
                      className="px-3.5 py-2 rounded-xl bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] hover:border-[#FC4C02]/45 text-[var(--rgm-text)] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <Download className="w-3.5 h-3.5 text-[var(--rgm-text-2)]" /> 导出结算 CSV
                    </button>
                  </div>
                )}
              </div>

              {/* Member List */}
              <div className="space-y-3">
                {filteredItems.map((it: any) => {
                  const rb = resultBadge(it.result_type);
                  const sb = settleBadge(it.settlement_status);
                  return (
                    <div
                      key={it.user_id}
                      className="p-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-extrabold text-[var(--rgm-text)]">{it.display_name}</span>
                          <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${rb.cls}`}>{rb.label}</span>
                          {executedRun && it.settlement_status !== "none" && (
                            <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${sb.cls}`}>{sb.label}</span>
                          )}
                        </div>
                        <div className="text-xs text-[var(--rgm-text-2)] flex flex-wrap gap-x-4 gap-y-1">
                          <span>🎯 目标 {it.target_km} km</span>
                          <span>🏃 四舍五入 {it.actual_km} km (原 {it.raw_actual_km} km)</span>
                          {it.shortfall_km > 0 && (
                            <span className="font-bold text-[var(--rgm-red-text)]">
                              未完成 {it.shortfall_km} km → 应补 ¥{it.shortfall_yuan}
                            </span>
                          )}
                          {it.excess_km > 0 && (
                            <span className="font-bold text-[var(--rgm-green-text)]">
                              超额 {it.excess_km} km → 折算 ¥{it.excess_yuan}
                            </span>
                          )}
                        </div>
                      </div>

                      {viewerIsOwner && executedRun && it.id && it.settlement_status !== "none" && (
                        <div className="flex items-center gap-2 shrink-0">
                          {it.settlement_status === "pending" ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleMarkItem(it.id, "settled")}
                                className="px-3 py-1.5 rounded-xl bg-[var(--rgm-green-tint)] hover:bg-emerald-600 text-[var(--rgm-green-text)] hover:text-white border border-[var(--rgm-green-border)] text-xs font-bold flex items-center gap-1 cursor-pointer transition"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" /> 标记已结清
                              </button>
                              <button
                                type="button"
                                onClick={() => handleMarkItem(it.id, "waived")}
                                className="px-3 py-1.5 rounded-xl bg-[var(--rgm-card)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] text-xs font-bold cursor-pointer transition"
                              >
                                免除
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleMarkItem(it.id, "pending")}
                              className="px-3 py-1.5 rounded-xl bg-[var(--rgm-card)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] text-xs font-bold cursor-pointer transition"
                            >
                              重置待结
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            /* Tab 3: Owner Only Rule Config */
            <form onSubmit={handleSaveRuleConfig} className="space-y-5">
              <div className="bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <div className="font-black text-base flex items-center gap-2">
                      <Settings className="w-4 h-4 text-[#FC4C02]" />
                      1. 跑团月度跑量与补偿机制开关
                    </div>
                    <p className="text-xs text-[var(--rgm-text-muted)] mt-0.5">仅跑团团长有权修改规则并执行月度结算</p>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer px-3.5 py-2 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)]">
                    <input
                      type="checkbox"
                      className="w-4 h-4 accent-[#FC4C02]"
                      checked={Boolean(ruleForm.enabled)}
                      onChange={(e) => setRuleForm({ ...ruleForm, enabled: e.target.checked })}
                    />
                    <span className={`font-bold text-xs sm:text-sm ${ruleForm.enabled ? "text-[var(--rgm-green-text)]" : "text-[var(--rgm-text)]"}`}>
                      开启跑量目标与补偿规则
                    </span>
                  </label>
                </div>

                <div>
                  <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-2">月度目标来源模式</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setRuleForm({ ...ruleForm, target_mode: "member_self" })}
                      className={`p-3.5 rounded-xl border text-left cursor-pointer transition ${
                        ruleForm.target_mode !== "club_fixed"
                          ? "bg-[var(--rgm-brand-tint)] border-[#FC4C02] text-[var(--rgm-text)]"
                          : "bg-[var(--rgm-card)] border-[var(--rgm-border)] text-[var(--rgm-text-2)]"
                      }`}
                    >
                      <div className="font-bold text-sm">🙋 队员每月自行设定目标</div>
                      <div className="text-xs text-[var(--rgm-text-muted)] mt-1">每位队员每月自定目标跑量，结算前可随时调整。</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRuleForm({ ...ruleForm, target_mode: "club_fixed" })}
                      className={`p-3.5 rounded-xl border text-left cursor-pointer transition ${
                        ruleForm.target_mode === "club_fixed"
                          ? "bg-[var(--rgm-brand-tint)] border-[#FC4C02] text-[var(--rgm-text)]"
                          : "bg-[var(--rgm-card)] border-[var(--rgm-border)] text-[var(--rgm-text-2)]"
                      }`}
                    >
                      <div className="font-bold text-sm">🏛️ 跑团统一固定目标</div>
                      <div className="text-xs text-[var(--rgm-text-muted)] mt-1">跑团设定统一月度达标公里数，全员共同执行。</div>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {ruleForm.target_mode === "club_fixed" ? (
                    <div>
                      <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">跑团固定月跑量目标 (km)</label>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={ruleForm.fixed_target_km ?? 100}
                        onChange={(e) => setRuleForm({ ...ruleForm, fixed_target_km: Number(e.target.value) || 0 })}
                        className={inputCls}
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">未自设时默认兜底目标 (km，0表示按无目标)</label>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={ruleForm.default_target_km ?? 0}
                        onChange={(e) => setRuleForm({ ...ruleForm, default_target_km: Number(e.target.value) || 0 })}
                        className={inputCls}
                      />
                    </div>
                  )}

                  <div>
                    <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">适用成员范围</label>
                    <select
                      value={ruleForm.member_scope || "all"}
                      onChange={(e) => setRuleForm({ ...ruleForm, member_scope: e.target.value })}
                      className={inputCls}
                    >
                      <option value="all">全部活跃成员</option>
                      <option value="primary_only">仅主跑团成员</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">
                      未完成目标折算 x (元/公里，可设为 0)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.1"
                      value={ruleForm.shortfall_rate_x ?? 0}
                      onChange={(e) => setRuleForm({ ...ruleForm, shortfall_rate_x: Math.max(0, Number(e.target.value) || 0) })}
                      className={inputCls}
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">
                      超过设定目标折算 y (元/公里，可设为 0)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.1"
                      value={ruleForm.excess_rate_y ?? 0}
                      onChange={(e) => setRuleForm({ ...ruleForm, excess_rate_y: Math.max(0, Number(e.target.value) || 0) })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">
                      未完成封顶金额 (元，0 表示不封顶)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={ruleForm.shortfall_cap_yuan ?? 0}
                      onChange={(e) => setRuleForm({ ...ruleForm, shortfall_cap_yuan: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">
                      超额完成封顶金额 (元，0 表示不封顶)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={ruleForm.excess_cap_yuan ?? 0}
                      onChange={(e) => setRuleForm({ ...ruleForm, excess_cap_yuan: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
                      className={inputCls}
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">跑团补偿方案说明</label>
                  <textarea
                    rows={3}
                    value={ruleForm.compensation_note || ""}
                    onChange={(e) => setRuleForm({ ...ruleForm, compensation_note: e.target.value })}
                    placeholder="写明未完成与超额折算款项用途或激励方式，如纳入团建基金/团服补贴..."
                    className={inputCls}
                  />
                </div>

                <div className="p-3.5 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text-2)] leading-relaxed">
                  📐 <strong className="text-[var(--rgm-text)]">四舍五入试算示例：</strong>
                  若月目标为 100 km：① 实跑 84.5 km → 四舍五入记为 85 km → 未完成 15 km × {ruleForm.shortfall_rate_x ?? 0} 元 = <strong className="text-[var(--rgm-red-text)]">¥{previewShortfall}</strong>；
                  ② 实跑 115.4 km → 四舍五入记为 115 km → 超额 15 km × {ruleForm.excess_rate_y ?? 0} 元 = <strong className="text-[var(--rgm-green-text)]">¥{previewExcess}</strong>。
                </div>
              </div>

              <button
                type="submit"
                disabled={savingRule}
                className="w-full py-3.5 rounded-2xl bg-[#FC4C02] hover:bg-[#ea580c] text-white font-black text-sm shadow-sm cursor-pointer disabled:opacity-50 transition"
              >
                {savingRule ? "保存中..." : "保存跑团跑量与补偿规则"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
