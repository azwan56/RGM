"use client";

import React, { useEffect, useState, useCallback } from "react";
import apiClient from "@/lib/apiClient";
import { showToast } from "@/components/ui/UiFeedbackProvider";
import { X, Upload, CheckCircle2, XCircle, Download, Bell, ShieldCheck, Wallet, UserCheck, FileText, RotateCcw, ChevronDown, ChevronUp } from "lucide-react";

const CLOTHING_SIZE_OPTIONS = ["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL"];
const SHOE_SIZE_OPTIONS = [
  "35", "35.5", "36", "36.5", "37", "37.5", "38", "38.5",
  "39", "39.5", "40", "40.5", "41", "41.5", "42", "42.5",
  "43", "43.5", "44", "44.5", "45", "45.5", "46", "47", "48",
];

interface ClubArchiveDuesModalProps {
  open: boolean;
  onClose: () => void;
  clubId: string;
  clubName: string;
  userId: string;
  isOwnerOrAdmin: boolean;
  isCoach?: boolean;
  scope?: "club" | "org";
  orgId?: string;
  orgName?: string;
}

export default function ClubArchiveDuesModal({
  open,
  onClose,
  clubId,
  clubName,
  userId,
  isOwnerOrAdmin,
  isCoach = false,
  scope = "club",
  orgId,
  orgName,
}: ClubArchiveDuesModalProps) {
  const isOrgScope = scope === "org";
  const entityId = isOrgScope ? orgId || clubId : clubId;
  const entityName = isOrgScope ? orgName || clubName : clubName;
  const archiveBase = isOrgScope
    ? `/api/org/${encodeURIComponent(entityId)}/archive-dues`
    : `/api/team/${encodeURIComponent(entityId)}/member-archive`;
  const duesBase = isOrgScope
    ? `/api/org/${encodeURIComponent(entityId)}/dues`
    : `/api/team/${encodeURIComponent(entityId)}/dues`;

  const [tab, setTab] = useState<"my_archive" | "roster" | "config">(isOwnerOrAdmin ? "roster" : "my_archive");
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<any>(null);
  const [statusFilter, setStatusFilter] = useState<string>("");

  // Org unified switches (when scope === 'org')
  const [unifiedArchiveEnabled, setUnifiedArchiveEnabled] = useState(false);
  const [unifiedDuesEnabled, setUnifiedDuesEnabled] = useState(false);

  // My profile form
  const [form, setForm] = useState<Record<string, any>>({
    real_name: "",
    gender: "male",
    date_of_birth: "",
    phone: "",
    id_card: "",
    passport_number: "",
    emergency_contact_name: "",
    emergency_contact_phone: "",
    clothing_size: "",
    shoe_size: "",
    marathon_pb: "",
    health_declaration: false,
  });
  const [savingProfile, setSavingProfile] = useState(false);

  // Health declaration doc (editable from standard template)
  const [healthDoc, setHealthDoc] = useState<any>({
    title: "跑团训练健康安全与自愿参跑免责承诺书",
    content: "",
    updated_at: "",
    is_custom: false,
  });
  const [defaultHealthDoc, setDefaultHealthDoc] = useState<any>(null);
  const [showDeclarationDoc, setShowDeclarationDoc] = useState(false);

  // Proof upload (current scope) & Org unified dues proof (when viewing sub-club)
  const [proofUrl, setProofUrl] = useState("");
  const [payerNote, setPayerNote] = useState("");
  const [uploadingProof, setUploadingProof] = useState(false);
  const [submittingProof, setSubmittingProof] = useState(false);
  const [orgProofUrl, setOrgProofUrl] = useState("");
  const [orgPayerNote, setOrgPayerNote] = useState("");
  const [uploadingOrgProof, setUploadingOrgProof] = useState(false);
  const [submittingOrgProof, setSubmittingOrgProof] = useState(false);

  // Config editing (owner / org admin)
  const [fieldRules, setFieldRules] = useState<any[]>([]);
  const [duesCfg, setDuesCfg] = useState<any>({
    enabled: false,
    title: isOrgScope ? "大群年度统一会费" : "跑团年度会费",
    amount_yuan: 0,
    period_label: "2026年度",
    validity_mode: "rolling_days",
    valid_days: 365,
    valid_until_ym: "",
    valid_until_preview: "",
    description: "",
    pay_qr_url: "",
    alipay_qr_url: "",
    bank_account_info: "",
    contact_wechat: "",
  });
  const [savingCfg, setSavingCfg] = useState(false);
  const [uploadingQr, setUploadingQr] = useState(false);

  const loadRoster = useCallback(async () => {
    if (!entityId || !userId) return;
    setLoading(true);
    try {
      const res = await apiClient.get(`${archiveBase}/roster`, {
        params: { operator_uid: userId, status_filter: statusFilter || undefined },
      });
      const d = res.data;
      setData(d);
      setFieldRules(d?.field_rules || []);
      if (d?.dues_config) setDuesCfg(d.dues_config);
      if (d?.health_declaration_doc) setHealthDoc(d.health_declaration_doc);
      if (d?.default_health_declaration_doc) setDefaultHealthDoc(d.default_health_declaration_doc);
      if (isOrgScope) {
        setUnifiedArchiveEnabled(Boolean(d?.unified_archive_enabled));
        setUnifiedDuesEnabled(Boolean(d?.unified_dues_enabled));
      }

      const myRow = (d?.roster || []).find((r: any) => r.user_id === userId);
      if (myRow?.archive) {
        setForm((prev) => ({
          ...prev,
          real_name: myRow.archive.real_name || "",
          gender: myRow.archive.gender || "male",
          date_of_birth: myRow.archive.date_of_birth || "",
          phone: myRow.archive.phone || "",
          id_card: myRow.archive.id_card || "",
          passport_number: myRow.archive.passport_number || "",
          emergency_contact_name: myRow.archive.emergency_contact_name || "",
          emergency_contact_phone: myRow.archive.emergency_contact_phone || "",
          clothing_size: myRow.archive.clothing_size || "",
          shoe_size: myRow.archive.shoe_size || "",
          marathon_pb: myRow.archive.marathon_pb || "",
          health_declaration: Boolean(myRow.archive.health_declaration),
        }));
      }
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "加载档案与会费失败", "error");
    } finally {
      setLoading(false);
    }
  }, [entityId, userId, statusFilter, archiveBase, isOrgScope]);

  useEffect(() => {
    if (open) {
      setTab(isOwnerOrAdmin ? "roster" : "my_archive");
      loadRoster();
    }
  }, [open, isOwnerOrAdmin, loadRoster]);

  if (!open) return null;

  async function handleSaveMyProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await apiClient.post(`${archiveBase}/my-profile`, {
        user_id: userId,
        ...form,
      });
      showToast(res.data?.message || "✅ 档案已保存！");
      await loadRoster();
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "保存档案失败", "error");
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleUploadProofFile(file: File, targetDuesBase = duesBase, isOrgCard = false) {
    const setBusy = isOrgCard ? setUploadingOrgProof : setUploadingProof;
    const setUrl = isOrgCard ? setOrgProofUrl : setProofUrl;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await apiClient.post(
        `${targetDuesBase}/upload-proof?user_id=${encodeURIComponent(userId)}`,
        fd,
        { headers: { "Content-Type": "multipart/form-data" } }
      );
      if (res.data?.url) {
        setUrl(res.data.url);
        showToast("✅ 付款凭证已上传，请点击「提交核销」");
      }
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "上传凭证失败", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitDuesProof(targetDuesBase = duesBase, isOrgCard = false) {
    const curUrl = isOrgCard ? orgProofUrl : proofUrl;
    const curNote = isOrgCard ? orgPayerNote : payerNote;
    const setBusy = isOrgCard ? setSubmittingOrgProof : setSubmittingProof;
    if (!curUrl.trim()) {
      showToast("请先上传付款凭证截图", "error");
      return;
    }
    setBusy(true);
    try {
      const res = await apiClient.post(`${targetDuesBase}/submit`, {
        user_id: userId,
        proof_image_url: curUrl.trim(),
        payer_note: curNote.trim() || undefined,
      });
      showToast(res.data?.message || "✅ 已提交会费凭证，等待管理员核销！");
      if (isOrgCard) {
        setOrgProofUrl("");
        setOrgPayerNote("");
      } else {
        setProofUrl("");
        setPayerNote("");
      }
      await loadRoster();
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "提交失败", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyRecord(recordId: string, action: "approve" | "reject") {
    let note = "";
    if (action === "reject" && typeof window !== "undefined") {
      note = window.prompt("请输入驳回原因（选填）：", "凭证模糊或金额不符") || "";
    }
    try {
      const res = await apiClient.post(`${duesBase}/${encodeURIComponent(recordId)}/verify`, {
        operator_uid: userId,
        action,
        verify_note: note,
      });
      showToast(res.data?.message || "操作成功");
      await loadRoster();
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "核销操作失败", "error");
    }
  }

  async function handleManualMark(targetUid: string, displayName: string) {
    if (typeof window !== "undefined" && !window.confirm(`确认将【${displayName}】手动标记为「已缴费」吗？`)) {
      return;
    }
    try {
      const res = await apiClient.post(`${duesBase}/manual-mark`, {
        operator_uid: userId,
        target_user_id: targetUid,
      });
      showToast(res.data?.message || "已标记为已缴费");
      await loadRoster();
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "标记失败", "error");
    }
  }

  async function handleRemindUnpaid() {
    try {
      const res = await apiClient.post(`${duesBase}/remind-unpaid`, {
        operator_uid: userId,
      });
      showToast(res.data?.message || "已发送会费提醒");
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "发送提醒失败", "error");
    }
  }

  async function handleUploadQr(file: File, targetField: "pay_qr_url" | "alipay_qr_url") {
    setUploadingQr(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await apiClient.post(
        `${archiveBase}/upload-qr?operator_uid=${encodeURIComponent(userId)}`,
        fd,
        { headers: { "Content-Type": "multipart/form-data" } }
      );
      if (res.data?.url) {
        setDuesCfg((prev: any) => ({ ...prev, [targetField]: res.data.url }));
        showToast("✅ 收款码已上传，请点击「保存设置」");
      }
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "上传收款码失败", "error");
    } finally {
      setUploadingQr(false);
    }
  }

  async function handleSaveConfig() {
    const activeDuesEnabled = isOrgScope ? unifiedDuesEnabled : duesCfg.enabled;
    if (activeDuesEnabled && duesCfg.validity_mode === "fixed_end_ym" && !duesCfg.valid_until_ym) {
      showToast("请选择会费期终年月", "error");
      return;
    }
    setSavingCfg(true);
    try {
      const payload: Record<string, any> = {
        operator_uid: userId,
        dues_config: isOrgScope ? { ...duesCfg, enabled: unifiedDuesEnabled } : duesCfg,
      };
      if (isOrgScope) {
        payload.unified_archive_enabled = unifiedArchiveEnabled;
        payload.unified_dues_enabled = unifiedDuesEnabled;
        payload.field_rules = fieldRules;
        payload.health_declaration_doc = healthDoc;
      } else if (!data?.org_unified_archive?.enabled) {
        payload.field_rules = fieldRules;
        payload.health_declaration_doc = healthDoc;
      }
      const res = await apiClient.put(`${archiveBase}/config`, payload);
      showToast(res.data?.message || "✅ 设置已保存！");
      await loadRoster();
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "保存设置失败", "error");
    } finally {
      setSavingCfg(false);
    }
  }

  const orgUnifiedArchive = !isOrgScope && data?.org_unified_archive?.enabled ? data.org_unified_archive : null;
  const orgUnifiedDues = !isOrgScope && data?.org_unified_dues?.enabled ? data.org_unified_dues : null;
  const orgUnifiedDuesBase = orgUnifiedDues?.org_id
    ? `/api/org/${encodeURIComponent(orgUnifiedDues.org_id)}/dues`
    : "";

  const myRecord = (data?.roster || []).find((r: any) => r.user_id === userId);
  const summary = data?.summary || {};
  const inputCls =
    "w-full bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-xl px-3.5 py-2.5 text-sm text-[var(--rgm-text)] placeholder:text-[var(--rgm-text-muted)] focus:outline-none focus:border-[#FC4C02] focus:ring-2 focus:ring-[#FC4C02]/15 transition";
  const statusMap: Record<string, { label: string; cls: string }> = {
    paid: { label: "已缴费", cls: "bg-[var(--rgm-green-tint)] text-[var(--rgm-green-text)] border-[var(--rgm-green-border)]" },
    pending_review: { label: isOrgScope ? "待大群核销" : "待团长核销", cls: "bg-[var(--rgm-amber-tint)] text-[var(--rgm-amber-text)] border-[var(--rgm-amber-border)]" },
    unpaid: { label: "未缴费", cls: "bg-[var(--rgm-card-3)] text-[var(--rgm-text-2)] border-[var(--rgm-border)]" },
    expired: { label: "已到期", cls: "bg-[var(--rgm-red-tint)] text-[var(--rgm-red-text)] border-[var(--rgm-red-border)]" },
    rejected: { label: "凭证已驳回", cls: "bg-[var(--rgm-red-tint)] text-[var(--rgm-red-text)] border-[var(--rgm-red-border)]" },
  };

  function renderDuesPaymentCard({
    cfgObj,
    duesStatus,
    duesRec,
    heading,
    targetDuesBase,
    isOrgCard,
    curProofUrl,
    curNote,
    onNoteChange,
    isUploading,
    isSubmitting,
    emptyHint,
  }: {
    cfgObj: any;
    duesStatus?: string;
    duesRec?: any;
    heading: string;
    targetDuesBase: string;
    isOrgCard: boolean;
    curProofUrl: string;
    curNote: string;
    onNoteChange: (val: string) => void;
    isUploading: boolean;
    isSubmitting: boolean;
    emptyHint: string;
  }) {
    const st = statusMap[duesStatus || "unpaid"] || statusMap.unpaid;
    return (
      <div className="bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="font-black text-base flex items-center gap-2 text-[var(--rgm-text)]">
            <Wallet className="w-4 h-4 text-[#FC4C02]" />
            {heading}
          </div>
          {myRecord && (
            <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${st.cls}`}>
              {st.label}
            </span>
          )}
        </div>

        {!cfgObj?.enabled ? (
          <div className="p-4 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] text-xs leading-relaxed">
            {emptyHint}
          </div>
        ) : (
          <div className="space-y-3.5">
            <div className="p-3.5 rounded-xl bg-[var(--rgm-brand-tint)] border border-[var(--rgm-brand-border)] space-y-1">
              <div className="font-bold text-sm text-[var(--rgm-brand-text)]">
                {cfgObj.title} · ¥{cfgObj.amount_yuan} 元 ({cfgObj.period_label})
              </div>
              <div className="text-xs text-[var(--rgm-text-2)]">
                {cfgObj.validity_mode === "fixed_end_ym" && cfgObj.valid_until_ym
                  ? `本周期统一有效期至：${cfgObj.valid_until_ym} 月底（${cfgObj.valid_until_preview || ""}）`
                  : `有效期：确认缴费日起 ${cfgObj.valid_days || 365} 天`}
              </div>
              {cfgObj.description && <div className="text-xs text-[var(--rgm-text-2)]">{cfgObj.description}</div>}
              {duesRec?.valid_until && (
                <div className="text-xs text-[var(--rgm-green-text)] font-semibold">当前个人有效期至：{duesRec.valid_until}</div>
              )}
              {duesStatus === "rejected" && duesRec?.verify_note && (
                <div className="text-xs text-[var(--rgm-red-text)] font-semibold">⚠️ 驳回原因：{duesRec.verify_note}</div>
              )}
            </div>

            {(cfgObj.pay_qr_url || cfgObj.alipay_qr_url || cfgObj.bank_account_info) && (
              <div className="p-4 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] space-y-3">
                <div className="text-xs font-bold text-[var(--rgm-text)]">
                  扫码/转账直付给{isOrgCard || isOrgScope ? "大群" : "跑团"}（平台不经手资金、0手续费）：
                </div>
                <div className="flex gap-4 flex-wrap">
                  {cfgObj.pay_qr_url && (
                    <div className="text-center space-y-1.5">
                      <img src={cfgObj.pay_qr_url} alt="微信收款码" className="w-28 h-28 rounded-xl bg-white border border-[var(--rgm-border)] p-1 object-contain" />
                      <div className="text-xs text-[var(--rgm-text-2)]">微信收款码</div>
                    </div>
                  )}
                  {cfgObj.alipay_qr_url && (
                    <div className="text-center space-y-1.5">
                      <img src={cfgObj.alipay_qr_url} alt="支付宝收款码" className="w-28 h-28 rounded-xl bg-white border border-[var(--rgm-border)] p-1 object-contain" />
                      <div className="text-xs text-[var(--rgm-text-2)]">支付宝收款码</div>
                    </div>
                  )}
                </div>
                {cfgObj.bank_account_info && (
                  <div className="text-xs text-[var(--rgm-text)] bg-[var(--rgm-card-2)] p-2.5 rounded-lg border border-[var(--rgm-border)] whitespace-pre-wrap">
                    🏦 银行转账信息：{cfgObj.bank_account_info}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2.5 pt-1">
              <div className="text-xs font-semibold text-[var(--rgm-text-2)]">
                付款后请上传付款截图凭证供{isOrgCard || isOrgScope ? "大群管理员" : "团长"}核销：
              </div>
              <div className="flex items-center gap-3">
                <label className="cursor-pointer px-4 py-2.5 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] hover:border-[#FC4C02]/50 text-[var(--rgm-text)] text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 transition">
                  <Upload className="w-4 h-4 text-[#FC4C02]" />
                  <span>{isUploading ? "上传中..." : "上传付款凭证"}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={isUploading}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadProofFile(f, targetDuesBase, isOrgCard);
                    }}
                  />
                </label>
                {curProofUrl && <span className="text-[var(--rgm-green-text)] text-xs font-bold">✓ 已上传凭证</span>}
              </div>
              <input
                type="text"
                value={curNote}
                onChange={(e) => onNoteChange(e.target.value)}
                placeholder="备注（如：微信转账尾号 / 队服尺码补充）"
                className={inputCls}
              />
              <button
                type="button"
                disabled={isSubmitting || !curProofUrl}
                onClick={() => handleSubmitDuesProof(targetDuesBase, isOrgCard)}
                className="w-full py-3 rounded-xl bg-[#FC4C02] hover:bg-[#ea580c] text-white text-sm font-bold shadow-sm cursor-pointer disabled:opacity-50 transition"
              >
                {isSubmitting ? "提交中..." : `提交凭证给${isOrgCard || isOrgScope ? "大群管理员" : "团长"}核销`}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-[var(--rgm-card)] border border-[var(--rgm-border)] border-t-[3px] border-t-[#FC4C02] rounded-3xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl text-[var(--rgm-text)]">
        {/* Header */}
        <div className="px-6 py-5 border-b border-[var(--rgm-border)] flex items-center justify-between gap-4">
          <div>
            <h3 className="text-lg sm:text-xl font-black text-[var(--rgm-text)] flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#FC4C02]" />
              {isOrgScope ? `🏛️ ${entityName} · 大群统一档案与会费台账` : `${clubName} · 成员档案与自主会费台账`}
            </h3>
            <p className="text-xs text-[var(--rgm-text-muted)] mt-1">
              {isOrgScope
                ? "大群统一管理全体跑友档案与会费 · 下属分跑团仍可独立另收本团专项费用"
                : "零手续费直付自有账户 · 敏感字段加密脱敏保护"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] flex items-center justify-center transition cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Subtabs */}
        <div className="px-6 py-3.5 border-b border-[var(--rgm-border)] bg-[var(--rgm-card-2)]/60 flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() => setTab("my_archive")}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition ${
              tab === "my_archive"
                ? "bg-[#FC4C02] text-white shadow-sm"
                : "bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] hover:border-[#FC4C02]/40"
            }`}
          >
            👤 {isOrgScope ? "我的大群档案与会费" : "我的档案与缴费"}
          </button>
          {(isOwnerOrAdmin || isCoach) && (
            <button
              type="button"
              onClick={() => setTab("roster")}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition ${
                tab === "roster"
                  ? "bg-[#FC4C02] text-white shadow-sm"
                  : "bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] hover:border-[#FC4C02]/40"
              }`}
            >
              📋 {isOrgScope ? `全大群档案与会费台账 (${summary.total_members || 0})` : `全团档案与会费台账 (${summary.total_members || 0})`}
            </button>
          )}
          {isOwnerOrAdmin && (
            <button
              type="button"
              onClick={() => setTab("config")}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition ${
                tab === "config"
                  ? "bg-[#FC4C02] text-white shadow-sm"
                  : "bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] hover:border-[#FC4C02]/40"
              }`}
            >
              ⚙️ {isOrgScope ? "统一档案与会费配置" : "档案字段与收款配置"}
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-5 text-sm text-[var(--rgm-text)]">
          {loading && !data ? (
            <div className="py-12 text-center text-[var(--rgm-text-muted)]">正在加载档案与会费数据...</div>
          ) : tab === "my_archive" ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Left: Member Archive Form */}
              <form onSubmit={handleSaveMyProfile} className="bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl p-5 space-y-4">
                <div className="font-black text-base flex items-center gap-2 text-[var(--rgm-text)]">
                  <UserCheck className="w-4 h-4 text-[#FC4C02]" />
                  {isOrgScope ? "个人大群统一档案资料" : "个人入团档案资料"}
                </div>
                {orgUnifiedArchive ? (
                  <div className="p-3 rounded-xl bg-[var(--rgm-brand-tint)] border border-[var(--rgm-brand-border)] text-xs text-[var(--rgm-brand-text)] font-semibold leading-relaxed">
                    🏛️ 已启用【{orgUnifiedArchive.org_name}】大群统一档案：全大群通用，一次填报自动同步至您所在的所有分跑团。
                  </div>
                ) : (
                  !isOrgScope &&
                  myRecord?.inherited_from_org && (
                    <div className="p-3 rounded-xl bg-[var(--rgm-brand-tint)] border border-[var(--rgm-brand-border)] text-xs text-[var(--rgm-brand-text)] font-semibold leading-relaxed">
                      🏛️ 已自动继承您在【{myRecord.inherited_org_name}】维护的个人资料（无需重复填写），如需本团单独补充可直接编辑保存。
                    </div>
                  )
                )}
                {(data?.field_rules || []).map((rule: any) => {
                  const mode = rule.mode || (rule.hidden ? "hidden" : rule.required ? "required" : "optional");
                  if (mode === "hidden") return null;
                  const f = rule.field;
                  const selectOpts: string[] =
                    Array.isArray(rule.options) && rule.options.length > 0
                      ? rule.options
                      : f === "clothing_size"
                      ? CLOTHING_SIZE_OPTIONS
                      : f === "shoe_size"
                      ? SHOE_SIZE_OPTIONS
                      : f === "gender"
                      ? ["male", "female"]
                      : [];
                  const isSelect = rule.type === "select" || f === "clothing_size" || f === "shoe_size";
                  const curVal = String(form[f] || "");
                  const mergedOpts =
                    curVal && selectOpts.length > 0 && !selectOpts.includes(curVal)
                      ? [curVal, ...selectOpts]
                      : selectOpts;
                  return (
                    <div key={f}>
                      <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">
                        {rule.label} {mode === "required" && <span className="text-[#FC4C02]">*</span>}
                      </label>
                      {f === "gender" ? (
                        <select
                          value={form.gender || "male"}
                          onChange={(e) => setForm({ ...form, gender: e.target.value })}
                          className={inputCls}
                        >
                          <option value="male">男</option>
                          <option value="female">女</option>
                        </select>
                      ) : isSelect && mergedOpts.length > 0 ? (
                        <select
                          required={mode === "required"}
                          value={curVal}
                          onChange={(e) => setForm({ ...form, [f]: e.target.value })}
                          className={inputCls}
                        >
                          <option value="">请选择{rule.label}</option>
                          {mergedOpts.map((opt) => (
                            <option key={opt} value={opt}>
                              {f === "shoe_size" ? `${opt} 码` : opt}
                            </option>
                          ))}
                        </select>
                      ) : rule.type === "boolean" ? (
                        <div className="p-3.5 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[var(--rgm-text)] flex items-center gap-1.5">
                              <FileText className="w-3.5 h-3.5 text-[#FC4C02]" />
                              《{healthDoc?.title || "跑团训练健康安全与自愿参跑免责承诺书"}》
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowDeclarationDoc((prev) => !prev)}
                              className="text-xs font-bold text-[#FC4C02] hover:underline flex items-center gap-0.5 cursor-pointer shrink-0"
                            >
                              {showDeclarationDoc ? (
                                <>收起全文 <ChevronUp className="w-3.5 h-3.5" /></>
                              ) : (
                                <>阅读全文 <ChevronDown className="w-3.5 h-3.5" /></>
                              )}
                            </button>
                          </div>
                          {showDeclarationDoc && (
                            <div className="max-h-60 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-[var(--rgm-text-2)] bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-xl p-3.5">
                              {healthDoc?.content || defaultHealthDoc?.content || "暂未配置声明文本"}
                            </div>
                          )}
                          <label className="flex items-start gap-2.5 text-sm text-[var(--rgm-text)] cursor-pointer pt-1">
                            <input
                              type="checkbox"
                              className="w-4 h-4 mt-0.5 accent-[#FC4C02]"
                              checked={Boolean(form[f])}
                              onChange={(e) => setForm({ ...form, [f]: e.target.checked })}
                            />
                            <span>
                              我已完整阅读并同意签署《{healthDoc?.title || "健康安全承诺书"}》
                              {myRecord?.archive?.health_declaration_signed_at && (
                                <span className="block text-[11px] text-emerald-600 font-semibold mt-0.5">
                                  ✓ 签署时间：{String(myRecord.archive.health_declaration_signed_at).slice(0, 16).replace("T", " ")}
                                </span>
                              )}
                            </span>
                          </label>
                        </div>
                      ) : (
                        <input
                          type={rule.type === "date" ? "date" : rule.type === "phone" ? "tel" : "text"}
                          required={mode === "required"}
                          value={form[f] || ""}
                          onChange={(e) => setForm({ ...form, [f]: e.target.value })}
                          placeholder={
                            f === "passport_number"
                              ? "请输入护照号码（如 E12345678）"
                              : f === "id_card"
                              ? "请输入18位身份证号码"
                              : `请输入${rule.label}`
                          }
                          className={inputCls}
                        />
                      )}
                    </div>
                  );
                })}
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="w-full py-3 rounded-xl bg-[#FC4C02] hover:bg-[#ea580c] text-white text-sm font-bold shadow-sm cursor-pointer disabled:opacity-50 transition"
                >
                  {savingProfile ? "保存中..." : isOrgScope ? "保存大群统一档案" : "保存我的跑团档案"}
                </button>
              </form>

              {/* Right: Self-managed Dues Submission (Dual-Layer when parent Org enables unified dues) */}
              <div className="space-y-4">
                {orgUnifiedDues && orgUnifiedDuesBase &&
                  renderDuesPaymentCard({
                    cfgObj: orgUnifiedDues.dues_config,
                    duesStatus: myRecord?.org_dues_status,
                    duesRec: myRecord?.org_dues_record,
                    heading: `🏛️ 【${orgUnifiedDues.org_name}】大群统一会费`,
                    targetDuesBase: orgUnifiedDuesBase,
                    isOrgCard: true,
                    curProofUrl: orgProofUrl,
                    curNote: orgPayerNote,
                    onNoteChange: setOrgPayerNote,
                    isUploading: uploadingOrgProof,
                    isSubmitting: submittingOrgProof,
                    emptyHint: "大群已启用统一会费模式，等待大群管理员完善收款方式。",
                  })}

                {(!orgUnifiedDues || data?.dues_config?.enabled) ? (
                  renderDuesPaymentCard({
                    cfgObj: data?.dues_config,
                    duesStatus: myRecord?.dues_status,
                    duesRec: myRecord?.dues_record,
                    heading: isOrgScope
                      ? "🏛️ 大群统一会费缴纳（直转大群）"
                      : orgUnifiedDues
                      ? `🏃 【${clubName}】本团另收费用`
                      : "跑团会费缴纳（直转跑团）",
                    targetDuesBase: duesBase,
                    isOrgCard: isOrgScope,
                    curProofUrl: proofUrl,
                    curNote: payerNote,
                    onNoteChange: setPayerNote,
                    isUploading: uploadingProof,
                    isSubmitting: submittingProof,
                    emptyHint: isOrgScope
                      ? "当前大群暂未开启大群统一会费登记（可在「统一档案与会费配置」中开启）。"
                      : "当前跑团暂未开启线上会费登记（如有需要，可联系团长在「档案字段与收款配置」中启用）。",
                  })
                ) : (
                  <div className="bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl p-4 text-xs text-[var(--rgm-text-muted)]">
                    🏃 【{clubName}】暂未另收本团专项费用（仅按上方大群统一会费缴纳即可）。
                  </div>
                )}
              </div>
            </div>
          ) : tab === "roster" ? (
            <div className="space-y-4">
              {/* Summary Bar */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div className="p-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <div className="text-xs text-[var(--rgm-text-muted)]">档案完成</div>
                  <div className="text-xl font-black text-[var(--rgm-text)] mt-1">{summary.archive_completed_count || 0}/{summary.total_members || 0}</div>
                </div>
                <div className="p-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <div className="text-xs text-[var(--rgm-text-muted)] font-semibold">{orgUnifiedDues ? "本团另收费已缴" : "已缴费"}</div>
                  <div className="text-xl font-black text-[var(--rgm-green-text)] mt-1">{summary.paid_count || 0}</div>
                  {orgUnifiedDues && (
                    <div className="text-[11px] text-[var(--rgm-text-muted)] mt-0.5">大群会费已缴 {summary.org_paid_count || 0}</div>
                  )}
                </div>
                <div className="p-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <div className="text-xs text-[var(--rgm-text-muted)] font-semibold">待核销</div>
                  <div className="text-xl font-black text-[var(--rgm-amber-text)] mt-1">{summary.pending_review_count || 0}</div>
                </div>
                <div className="p-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <div className="text-xs text-[var(--rgm-text-muted)] font-semibold">未缴 / 到期</div>
                  <div className="text-xl font-black text-[var(--rgm-red-text)] mt-1">{(summary.unpaid_count || 0) + (summary.expired_count || 0)}</div>
                </div>
                <div className="p-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <div className="text-xs text-[var(--rgm-text-muted)]">已核销汇总</div>
                  <div className="text-xl font-black text-[var(--rgm-text)] mt-1">¥{summary.total_collected_yuan || 0}</div>
                </div>
              </div>

              {/* Filter & Manager Actions */}
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  {[
                    { k: "", l: "全部" },
                    { k: "pending_review", l: "待核销" },
                    { k: "paid", l: "已缴费" },
                    { k: "unpaid", l: "未缴费" },
                    { k: "expiring_soon", l: "30天内到期" },
                  ].map((f) => (
                    <button
                      key={f.k || "all"}
                      type="button"
                      onClick={() => setStatusFilter(f.k)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition ${
                        statusFilter === f.k
                          ? "bg-[#FC4C02] text-white shadow-sm"
                          : "bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                      }`}
                    >
                      {f.l}
                    </button>
                  ))}
                </div>
                {isOwnerOrAdmin && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleRemindUnpaid}
                      className="px-3.5 py-2 rounded-xl bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] hover:border-[#FC4C02]/45 text-[var(--rgm-text)] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <Bell className="w-3.5 h-3.5 text-[#FC4C02]" /> 一键催缴提醒
                    </button>
                    <button
                      type="button"
                      onClick={() => window.open(`${archiveBase}/export?operator_uid=${encodeURIComponent(userId)}`, "_blank")}
                      className="px-3.5 py-2 rounded-xl bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] hover:border-[#FC4C02]/45 text-[var(--rgm-text)] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <Download className="w-3.5 h-3.5 text-[var(--rgm-text-2)]" /> 导出台账 CSV
                    </button>
                  </div>
                )}
              </div>

              {/* Roster List */}
              <div className="space-y-3">
                {(data?.roster || []).map((item: any) => {
                  const stInfo = statusMap[item.dues_status] || statusMap.unpaid;
                  const orgStInfo = item.org_dues_status ? statusMap[item.org_dues_status] || statusMap.unpaid : null;
                  const arch = item.archive || {};
                  const dr = item.dues_record;
                  return (
                    <div key={item.user_id} className="p-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-extrabold text-[var(--rgm-text)]">{item.display_name}</span>
                          {arch.real_name && <span className="text-xs text-[var(--rgm-text-2)]">({arch.real_name})</span>}
                          {item.class_name && (
                            <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)]">
                              {item.class_name}
                            </span>
                          )}
                          {(item.sub_clubs || []).map((sc: string) => (
                            <span key={sc} className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--rgm-brand-tint)] text-[var(--rgm-brand-text)] border border-[var(--rgm-brand-border)]">
                              🏃 {sc}
                            </span>
                          ))}
                          {orgStInfo && (
                            <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${orgStInfo.cls}`}>
                              大群会费：{orgStInfo.label}
                            </span>
                          )}
                          {(!orgUnifiedDues || data?.dues_config?.enabled || item.dues_status !== "unpaid") && (
                            <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${stInfo.cls}`}>
                              {orgUnifiedDues ? `本团另收费：${stInfo.label}` : stInfo.label}
                            </span>
                          )}
                          {item.is_primary_member && (
                            <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-[var(--rgm-brand-tint)] text-[var(--rgm-brand-text)] border border-[var(--rgm-brand-border)]">⭐ 主跑团</span>
                          )}
                        </div>
                        <div className="text-xs text-[var(--rgm-text-2)] flex flex-wrap gap-x-4 gap-y-1">
                          <span>📱 {arch.phone || "未填手机"}</span>
                          {arch.id_card && <span>🪪 身份证 {arch.id_card}</span>}
                          {arch.passport_number && <span>🛂 护照 {arch.passport_number}</span>}
                          <span>🆘 紧急联络 {arch.emergency_contact_name || "未填"} {arch.emergency_contact_phone || ""}</span>
                          <span>👕 队服 {arch.clothing_size || "—"}</span>
                          <span>👟 鞋码 {arch.shoe_size || "—"}</span>
                          <span>🏅 PB {arch.marathon_pb || "—"}</span>
                          {arch.health_declaration && <span className="text-[var(--rgm-green-text)] font-semibold">📄 承诺书已签</span>}
                          {dr?.valid_until && <span className="text-[var(--rgm-green-text)] font-semibold">有效期至 {dr.valid_until}</span>}
                        </div>
                        {dr?.proof_image_url && (
                          <a href={dr.proof_image_url} target="_blank" rel="noreferrer" className="text-xs text-[#FC4C02] font-semibold underline inline-block">
                            查看付款凭证截图 ↗
                          </a>
                        )}
                      </div>
                      {isOwnerOrAdmin && (
                        <div className="flex items-center gap-2 shrink-0">
                          {item.dues_status === "pending_review" && dr?.id ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleVerifyRecord(dr.id, "approve")}
                                className="px-3 py-1.5 rounded-xl bg-[var(--rgm-green-tint)] hover:bg-emerald-600 text-[var(--rgm-green-text)] hover:text-white border border-[var(--rgm-green-border)] text-xs font-bold flex items-center gap-1 cursor-pointer transition"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" /> 核销通过
                              </button>
                              <button
                                type="button"
                                onClick={() => handleVerifyRecord(dr.id, "reject")}
                                className="px-3 py-1.5 rounded-xl bg-[var(--rgm-red-tint)] hover:bg-rose-600 text-[var(--rgm-red-text)] hover:text-white border border-[var(--rgm-red-border)] text-xs font-bold flex items-center gap-1 cursor-pointer transition"
                              >
                                <XCircle className="w-3.5 h-3.5" /> 驳回
                              </button>
                            </>
                          ) : item.dues_status !== "paid" ? (
                            <button
                              type="button"
                              onClick={() => handleManualMark(item.user_id, item.display_name)}
                              className="px-3 py-1.5 rounded-xl bg-[var(--rgm-card)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] text-[var(--rgm-text)] text-xs font-bold cursor-pointer transition"
                            >
                              手动标为已缴
                            </button>
                          ) : null}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            /* Tab 3: Config (Owner / Org Admin only) */
            <div className="space-y-5">
              {isOrgScope && (
                <div className="bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl p-5 space-y-3">
                  <div className="font-black text-base text-[var(--rgm-text)]">0. 大群统一治理模式开关</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="p-4 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] flex items-start justify-between gap-3 cursor-pointer">
                      <div>
                        <div className="font-bold text-sm text-[var(--rgm-text)]">启用大群统一档案管理</div>
                        <div className="text-xs text-[var(--rgm-text-muted)] mt-1 leading-relaxed">
                          开启后，下属各分跑团共用下方字段规则与承诺书，跑友一次填报全大群分团同步。
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        className="w-4 h-4 mt-1 accent-[#FC4C02] shrink-0"
                        checked={unifiedArchiveEnabled}
                        onChange={(e) => setUnifiedArchiveEnabled(e.target.checked)}
                      />
                    </label>
                    <label className="p-4 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] flex items-start justify-between gap-3 cursor-pointer">
                      <div>
                        <div className="font-bold text-sm text-[var(--rgm-text)]">启用大群统一会费管理</div>
                        <div className="text-xs text-[var(--rgm-text-muted)] mt-1 leading-relaxed">
                          开启后，全大群跑友统一向大群缴纳会费；各下属分跑团仍可独立另收本团专项费用。
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        className="w-4 h-4 mt-1 accent-[#FC4C02] shrink-0"
                        checked={unifiedDuesEnabled}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setUnifiedDuesEnabled(next);
                          setDuesCfg((prev: any) => ({ ...prev, enabled: next }));
                        }}
                      />
                    </label>
                  </div>
                </div>
              )}

              {orgUnifiedArchive ? (
                <div className="p-4 rounded-2xl bg-[var(--rgm-brand-tint)] border border-[var(--rgm-brand-border)] text-xs text-[var(--rgm-brand-text)] font-semibold leading-relaxed">
                  🏛️ 【{orgUnifiedArchive.org_name}】已启用大群统一档案管理：档案字段规则与健康安全承诺书由大群管理员统一配置，本分团自动继承使用（下方仍可独立配置本团另收费用）。
                </div>
              ) : (
                <>
                  <div className="bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl p-5 space-y-4">
                    <div className="font-black text-base text-[var(--rgm-text)]">
                      {isOrgScope ? "1. 大群统一档案字段规则" : "1. 自定义成员档案字段"}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {fieldRules.map((rule: any, idx: number) => {
                        const mode = rule.mode || (rule.hidden ? "hidden" : rule.required ? "required" : "optional");
                        return (
                          <div key={rule.field} className="p-3 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] flex items-center justify-between gap-3">
                            <span className="font-bold text-xs sm:text-sm text-[var(--rgm-text)]">{rule.label}</span>
                            <select
                              value={mode}
                              onChange={(e) => {
                                const nextMode = e.target.value;
                                setFieldRules((prev) =>
                                  prev.map((r, i) =>
                                    i === idx
                                      ? { ...r, mode: nextMode, required: nextMode === "required", hidden: nextMode === "hidden" }
                                      : r
                                  )
                                );
                              }}
                              className="bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-lg px-3 py-1.5 text-xs font-semibold text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                            >
                              <option value="required">必填</option>
                              <option value="optional">选填</option>
                              <option value="hidden">不显示</option>
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl p-5 space-y-4">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <div className="font-black text-base text-[var(--rgm-text)]">2. 健康安全与免责承诺书文档</div>
                        <p className="text-xs text-[var(--rgm-text-muted)] mt-0.5">
                          可基于平台标准安全模版编辑条款，跑友填报档案时可展开阅读全文后勾选签署
                        </p>
                      </div>
                      {defaultHealthDoc && (
                        <button
                          type="button"
                          onClick={() => setHealthDoc({ ...defaultHealthDoc })}
                          className="px-3 py-1.5 rounded-xl bg-[var(--rgm-card)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] text-xs font-bold text-[var(--rgm-text-2)] hover:text-[#FC4C02] flex items-center gap-1 cursor-pointer transition"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> 恢复标准模版
                        </button>
                      )}
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">承诺书标题</label>
                      <input
                        type="text"
                        value={healthDoc?.title || ""}
                        onChange={(e) => setHealthDoc({ ...healthDoc, title: e.target.value })}
                        placeholder="跑团训练健康安全与自愿参跑免责承诺书"
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">承诺书正文条款</label>
                      <textarea
                        rows={8}
                        value={healthDoc?.content || ""}
                        onChange={(e) => setHealthDoc({ ...healthDoc, content: e.target.value })}
                        placeholder="请输入健康安全与参跑免责声明正文..."
                        className={`${inputCls} leading-relaxed`}
                      />
                    </div>
                  </div>
                </>
              )}

              <div className="bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <div className="font-black text-base text-[var(--rgm-text)]">
                      {isOrgScope
                        ? "3. 大群统一会费自主收款设置（直转大群，0手续费）"
                        : orgUnifiedDues
                        ? "本团另收费用设置（大群统一会费之外的本团专项收费，0手续费）"
                        : "3. 跑团会费自主收款设置（直转跑团，0手续费）"}
                    </div>
                    {orgUnifiedDues && (
                      <p className="text-xs text-[var(--rgm-text-muted)] mt-0.5">
                        大群已开启统一会费；本分团仍可按需另设团服、补给、拉练活动等专项费用并独立核销。
                      </p>
                    )}
                  </div>
                  {!isOrgScope && (
                    <label className="flex items-center gap-2 cursor-pointer px-3 py-1.5 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)]">
                      <input
                        type="checkbox"
                        className="w-4 h-4 accent-[#FC4C02]"
                        checked={Boolean(duesCfg.enabled)}
                        onChange={(e) => setDuesCfg({ ...duesCfg, enabled: e.target.checked })}
                      />
                      <span className={`font-bold text-xs sm:text-sm ${duesCfg.enabled ? "text-[var(--rgm-green-text)]" : "text-[var(--rgm-text)]"}`}>
                        {orgUnifiedDues ? "开启本团另收费用" : "开启会费登记"}
                      </span>
                    </label>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">会费名称</label>
                    <input
                      type="text"
                      value={duesCfg.title || ""}
                      onChange={(e) => setDuesCfg({ ...duesCfg, title: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">会费金额 (元)</label>
                    <input
                      type="number"
                      value={duesCfg.amount_yuan ?? 0}
                      onChange={(e) => setDuesCfg({ ...duesCfg, amount_yuan: Number(e.target.value) || 0 })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">周期名称</label>
                    <input
                      type="text"
                      value={duesCfg.period_label || ""}
                      onChange={(e) => setDuesCfg({ ...duesCfg, period_label: e.target.value })}
                      placeholder="如：2026年度"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">有效期计算方式</label>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setDuesCfg({
                            ...duesCfg,
                            validity_mode: "fixed_end_ym",
                            valid_until_ym: duesCfg.valid_until_ym || `${new Date().getFullYear()}-12`,
                          })
                        }
                        className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-bold border cursor-pointer transition ${
                          duesCfg.validity_mode === "fixed_end_ym"
                            ? "bg-[#FC4C02] text-white border-[#FC4C02]"
                            : "bg-[var(--rgm-card)] text-[var(--rgm-text-2)] border-[var(--rgm-border)]"
                        }`}
                      >
                        指定期终年月
                      </button>
                      <button
                        type="button"
                        onClick={() => setDuesCfg({ ...duesCfg, validity_mode: "rolling_days" })}
                        className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-bold border cursor-pointer transition ${
                          duesCfg.validity_mode !== "fixed_end_ym"
                            ? "bg-[#FC4C02] text-white border-[#FC4C02]"
                            : "bg-[var(--rgm-card)] text-[var(--rgm-text-2)] border-[var(--rgm-border)]"
                        }`}
                      >
                        按缴费起算天数
                      </button>
                    </div>
                  </div>
                </div>
                {duesCfg.validity_mode === "fixed_end_ym" ? (
                  <div className="p-3.5 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <label className="text-xs font-semibold text-[var(--rgm-text)] block">会费期终年月（统一截止至该月最后一天）</label>
                      <span className="text-[11px] text-[var(--rgm-text-muted)]">
                        例如设定 2026-12，则本周期所有缴费成员统一有效期至 2026-12-31
                      </span>
                    </div>
                    <input
                      type="month"
                      value={duesCfg.valid_until_ym || `${new Date().getFullYear()}-12`}
                      onChange={(e) => setDuesCfg({ ...duesCfg, valid_until_ym: e.target.value })}
                      className="sm:w-48 bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-xl px-3.5 py-2 text-sm font-semibold text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">自确认缴费起有效天数</label>
                    <input
                      type="number"
                      value={duesCfg.valid_days ?? 365}
                      onChange={(e) => setDuesCfg({ ...duesCfg, valid_days: Number(e.target.value) || 365 })}
                      className={inputCls}
                    />
                  </div>
                )}
                <div>
                  <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">会费说明 / 权益</label>
                  <textarea
                    rows={2}
                    value={duesCfg.description || ""}
                    onChange={(e) => setDuesCfg({ ...duesCfg, description: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="p-4 rounded-2xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] space-y-2.5">
                    <div className="text-xs font-bold text-[var(--rgm-text)]">微信收款码</div>
                    {duesCfg.pay_qr_url && <img src={duesCfg.pay_qr_url} alt="" className="w-24 h-24 rounded-lg bg-white border border-[var(--rgm-border)] p-1 object-contain" />}
                    <label className="cursor-pointer inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] hover:border-[#FC4C02]/45 text-[var(--rgm-text)] text-xs font-bold transition">
                      <Upload className="w-3.5 h-3.5 text-[#FC4C02]" /> {uploadingQr ? "上传中..." : "上传微信收款码"}
                      <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUploadQr(f, "pay_qr_url"); }} />
                    </label>
                  </div>
                  <div className="p-4 rounded-2xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] space-y-2.5">
                    <div className="text-xs font-bold text-[var(--rgm-text)]">支付宝收款码</div>
                    {duesCfg.alipay_qr_url && <img src={duesCfg.alipay_qr_url} alt="" className="w-24 h-24 rounded-lg bg-white border border-[var(--rgm-border)] p-1 object-contain" />}
                    <label className="cursor-pointer inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] hover:border-[#FC4C02]/45 text-[var(--rgm-text)] text-xs font-bold transition">
                      <Upload className="w-3.5 h-3.5 text-[#FC4C02]" /> {uploadingQr ? "上传中..." : "上传支付宝收款码"}
                      <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUploadQr(f, "alipay_qr_url"); }} />
                    </label>
                  </div>
                </div>
                <div>
                  <label className="text-xs font-semibold text-[var(--rgm-text-2)] block mb-1.5">跑团银行账号 / 对公转账说明（选填）</label>
                  <input
                    type="text"
                    value={duesCfg.bank_account_info || ""}
                    onChange={(e) => setDuesCfg({ ...duesCfg, bank_account_info: e.target.value })}
                    placeholder="户名 / 开户行 / 卡号"
                    className={inputCls}
                  />
                </div>
              </div>

              <button
                type="button"
                disabled={savingCfg}
                onClick={handleSaveConfig}
                className="w-full py-3.5 rounded-2xl bg-[#FC4C02] hover:bg-[#ea580c] text-white font-black text-sm shadow-sm cursor-pointer disabled:opacity-50 transition"
              >
                {savingCfg ? "保存中..." : "保存档案字段与会费配置"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
