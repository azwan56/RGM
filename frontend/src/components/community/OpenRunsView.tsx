"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import apiClient from "@/lib/apiClient";
import { showToast } from "@/components/ui/UiFeedbackProvider";
import {
  Clock,
  Globe,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Users,
  X,
} from "lucide-react";

const OPEN_RUN_CITY_CHIPS = [
  "全部",
  "上海",
  "北京",
  "深圳",
  "广州",
  "杭州",
  "苏州",
  "南京",
  "成都",
  "厦门",
];

function getDefaultTomorrowDate(): string {
  const d = new Date(Date.now() + 24 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function OpenRunsView({ viewerUid }: { viewerUid?: string }) {
  const router = useRouter();
  const [openRuns, setOpenRuns] = useState<any[]>([]);
  const [loadingOpenRuns, setLoadingOpenRuns] = useState(true);
  const [openCity, setOpenCity] = useState("");
  const [openSearch, setOpenSearch] = useState("");
  const [joiningOpenRunId, setJoiningOpenRunId] = useState<string | null>(null);
  const [detailOpenRun, setDetailOpenRun] = useState<any | null>(null);
  const [loadingOpenDetail, setLoadingOpenDetail] = useState(false);
  const [myClubs, setMyClubs] = useState<any[]>([]);

  const [showCreateOpenModal, setShowCreateOpenModal] = useState(false);
  const [openTitle, setOpenTitle] = useState("");
  const [openDate, setOpenDate] = useState(getDefaultTomorrowDate);
  const [openTime, setOpenTime] = useState("07:00");
  const [openLocation, setOpenLocation] = useState("");
  const [openLocationDetail, setOpenLocationDetail] = useState("");
  const [openLatitude, setOpenLatitude] = useState<number | null>(null);
  const [openLongitude, setOpenLongitude] = useState<number | null>(null);
  const [poiQueryCity, setPoiQueryCity] = useState("上海");
  const [poiResults, setPoiResults] = useState<any[]>([]);
  const [searchingPoi, setSearchingPoi] = useState(false);
  const [openTargetKm, setOpenTargetKm] = useState("10");
  const [openPaceReq, setOpenPaceReq] = useState("全配速欢迎 (5:00-6:30)");
  const [openMaxParticipants, setOpenMaxParticipants] = useState("0");
  const [openRules, setOpenRules] = useState("");
  const [openHostClubId, setOpenHostClubId] = useState("");
  const [openPublishToPlaza, setOpenPublishToPlaza] = useState(false);
  const [creatingOpenRun, setCreatingOpenRun] = useState(false);

  const loadOpenRuns = useCallback(async () => {
    setLoadingOpenRuns(true);
    try {
      const params: Record<string, any> = {};
      if (viewerUid) params.user_id = viewerUid;
      if (openCity && openCity !== "全部") params.city = openCity;
      if (openSearch.trim()) params.search = openSearch.trim();
      const res = await apiClient.get("/api/races/open-runs", { params });
      setOpenRuns(res.data?.open_runs || []);
    } catch (e: any) {
      showToast(e?.response?.data?.detail || "加载同城开放约跑失败", "error");
    } finally {
      setLoadingOpenRuns(false);
    }
  }, [viewerUid, openCity, openSearch]);

  useEffect(() => {
    loadOpenRuns();
  }, [loadOpenRuns]);

  useEffect(() => {
    if (!viewerUid) {
      setMyClubs([]);
      return;
    }
    apiClient
      .get(`/api/team/my-clubs/${encodeURIComponent(viewerUid)}`)
      .then((res) => {
        setMyClubs((res.data?.clubs || []).filter((c: any) => !c.is_virtual_unaffiliated));
      })
      .catch(() => {});
  }, [viewerUid]);

  function requireLogin(): boolean {
    if (viewerUid) return true;
    showToast("请先登录后再操作", "warning");
    router.push("/login");
    return false;
  }

  async function handleJoinOrLeaveOpenRun(run: any) {
    if (!requireLogin() || joiningOpenRunId || !viewerUid) return;
    setJoiningOpenRunId(run.id);
    try {
      if (run.is_joined) {
        await apiClient.post(`/api/races/open-runs/${encodeURIComponent(run.id)}/leave`, {
          user_id: viewerUid,
        });
        showToast("已取消该开放约跑报名");
      } else {
        await apiClient.post(`/api/races/open-runs/${encodeURIComponent(run.id)}/join`, {
          user_id: viewerUid,
          pace_group: "🏃 有氧组",
        });
        showToast(`🚀 已一键报名【${run.title}】（无需加入任何跑团）`);
      }
      await loadOpenRuns();
      if (detailOpenRun?.id === run.id) {
        await handleOpenRunDetail(run.id);
      }
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "操作失败", "error");
    } finally {
      setJoiningOpenRunId(null);
    }
  }

  async function handleOpenRunDetail(eventId: string) {
    setLoadingOpenDetail(true);
    try {
      const res = await apiClient.get(`/api/races/open-runs/${encodeURIComponent(eventId)}`, {
        params: viewerUid ? { user_id: viewerUid } : undefined,
      });
      setDetailOpenRun(res.data?.open_run || null);
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "加载约跑详情失败", "error");
    } finally {
      setLoadingOpenDetail(false);
    }
  }

  async function handleGeocodePoi() {
    const q = openLocation.trim();
    if (!q) {
      showToast("请先输入集合地点关键词再查询坐标", "warning");
      return;
    }
    setSearchingPoi(true);
    try {
      const res = await apiClient.get("/api/team/geocode", {
        params: { q, city: poiQueryCity.trim() || "上海" },
      });
      const list = res.data?.results || [];
      setPoiResults(list);
      if (list.length === 0) {
        showToast("未找到匹配地标，您仍可直接发布约跑", "info");
      }
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "地点坐标查询失败", "error");
    } finally {
      setSearchingPoi(false);
    }
  }

  async function handleCreateOpenRun(e: React.FormEvent) {
    e.preventDefault();
    if (!requireLogin() || creatingOpenRun || !viewerUid) return;
    if (!openTitle.trim()) {
      showToast("请输入约跑标题", "warning");
      return;
    }
    setCreatingOpenRun(true);
    try {
      const meetCombined = `${openDate} ${openTime || "07:00"}`;
      await apiClient.post("/api/races/open-runs", {
        creator_uid: viewerUid,
        user_id: viewerUid,
        club_id: openHostClubId || undefined,
        title: openTitle.trim(),
        start_date: openDate,
        start_time: openTime || "07:00",
        meet_time: meetCombined,
        location: openLocation.trim() || "城市集合点",
        location_detail: openLocationDetail.trim() || undefined,
        latitude: openLatitude ?? undefined,
        longitude: openLongitude ?? undefined,
        target_km: Number(openTargetKm) || 10,
        pace_requirement: openPaceReq.trim() || "全配速欢迎",
        max_participants: Number(openMaxParticipants) || 0,
        rules: openRules.trim() || undefined,
        visibility_mode: openPublishToPlaza ? "public" : "registered_only",
        publish_to_plaza: openPublishToPlaza,
      });
      showToast("🌐 开放约跑发布成功！活动结束后1周将自动归档关闭");
      setShowCreateOpenModal(false);
      setOpenTitle("");
      setOpenLocation("");
      setOpenLocationDetail("");
      setOpenLatitude(null);
      setOpenLongitude(null);
      setPoiResults([]);
      setOpenRules("");
      setOpenPublishToPlaza(false);
      await loadOpenRuns();
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "发起开放约跑失败", "error");
    } finally {
      setCreatingOpenRun(false);
    }
  }

  return (
    <>
      <div className="space-y-5">
        <div className="rgm-bento-card p-4 sm:p-5 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-[var(--rgm-blue-tint)] text-sky-400 border border-sky-500/30">
                  <Globe className="w-3 h-3 inline mr-1" />
                  不限跑团 · 无需入会即可 1 键报名 · 活动后 1 周自动关闭
                </span>
              </div>
              <p className="text-[11px] text-[var(--rgm-text-muted)]">
                任意跑友或跑团发起的公开合练与约跑，无需加入跑团即可报名同行、记录配速分组。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--rgm-text-muted)] absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={openSearch}
                  onChange={(e) => setOpenSearch(e.target.value)}
                  placeholder="搜索约跑主题、地点..."
                  className="pl-8 pr-3 py-1.5 w-48 sm:w-56 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!requireLogin()) return;
                  setShowCreateOpenModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FC4C02] hover:bg-orange-600 text-white text-xs font-bold transition shadow-md shadow-[#FC4C02]/20 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                发起开放约跑
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {OPEN_RUN_CITY_CHIPS.map((c) => {
              const selected = (openCity || "全部") === c;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setOpenCity(c === "全部" ? "" : c)}
                  className={`px-3 py-1 rounded-xl text-xs font-bold transition cursor-pointer border ${
                    selected
                      ? "bg-[#FC4C02] text-white border-[#FC4C02]"
                      : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                  }`}
                >
                  {c}
                </button>
              );
            })}
          </div>
        </div>

        {loadingOpenRuns ? (
          <div className="rgm-bento-card p-12 text-center text-xs text-[var(--rgm-text-muted)]">
            正在加载同城开放约跑广场...
          </div>
        ) : openRuns.length === 0 ? (
          <div className="rgm-bento-card p-12 text-center space-y-3">
            <p className="text-sm font-bold text-[var(--rgm-text)]">当前暂无公开约跑活动</p>
            <button
              type="button"
              onClick={() => {
                if (requireLogin()) setShowCreateOpenModal(true);
              }}
              className="px-4 py-2 rounded-xl bg-[#FC4C02] text-white text-xs font-bold cursor-pointer"
            >
              + 发起第一场同城开放约跑
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {openRuns.map((run) => (
              <div
                key={run.id}
                className="rgm-bento-card p-5 sm:p-6 flex flex-col justify-between gap-4 hover:border-[#FC4C02]/45 transition"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap mb-1">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--rgm-blue-tint)] text-sky-400 border border-sky-500/30">
                          🌐 开放约跑 · {run.is_standalone ? "广场独立发起" : run.club_name}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)]">
                          无需入团
                        </span>
                      </div>
                      <h3 className="text-base font-black text-[var(--rgm-text)]">{run.title}</h3>
                    </div>
                    <span className="px-2.5 py-1 rounded-xl text-xs font-black bg-[var(--rgm-brand-tint)] text-[#FC4C02] border border-[#FC4C02]/30 shrink-0">
                      {run.target_km || 10} km
                    </span>
                  </div>

                  <div className="space-y-1.5 text-xs text-[var(--rgm-text-2)]">
                    <div className="flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-[#FC4C02] shrink-0" />
                      <span>集合时间：{run.meet_time || run.start_date}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>
                        集合地点：{run.location}
                        {run.location_detail ? `（${run.location_detail}）` : ""}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className="inline-flex items-center gap-1">
                        <Users className="w-3.5 h-3.5 text-sky-400" />
                        已报名 <strong className="text-[var(--rgm-text)]">{run.participant_count || 0}</strong>
                        {run.max_participants > 0 ? ` / ${run.max_participants} 人` : " 人"}
                      </span>
                      {run.pace_requirement && <span>⚡ 配速：{run.pace_requirement}</span>}
                    </div>
                  </div>

                  {run.rules && (
                    <p className="text-xs text-[var(--rgm-text-muted)] leading-relaxed line-clamp-2">
                      {run.rules}
                    </p>
                  )}
                </div>

                <div className="pt-3 border-t border-[var(--rgm-border)] flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 text-[11px] text-[var(--rgm-text-muted)]">
                    <span>发起人：{run.creator_name || "跑友"}</span>
                    {run.auto_close_at && (
                      <span>· {(run.auto_close_at || "").slice(0, 10)} 自动关闭</span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenRunDetail(run.id)}
                      className="px-3 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs font-bold text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] cursor-pointer"
                    >
                      详情 ({run.participant_count || 0})
                    </button>
                    <button
                      type="button"
                      disabled={joiningOpenRunId === run.id}
                      onClick={() => handleJoinOrLeaveOpenRun(run)}
                      className={`px-4 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-50 ${
                        run.is_joined
                          ? "bg-[var(--rgm-green-tint)] border border-emerald-500/30 text-emerald-500 hover:bg-[var(--rgm-red-tint)] hover:text-rose-500"
                          : "bg-[#FC4C02] hover:bg-orange-600 text-white shadow-md shadow-[#FC4C02]/20"
                      }`}
                    >
                      {joiningOpenRunId === run.id
                        ? "处理中..."
                        : run.is_joined
                        ? "✅ 已报名 · 取消"
                        : "🚀 一键报名"}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal: Create Open Group Run */}
      {showCreateOpenModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={() => setShowCreateOpenModal(false)}
        >
          <div
            className="bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4 my-8 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[var(--rgm-text)]">🌐 发起同城开放约跑</h3>
              <button
                type="button"
                onClick={() => setShowCreateOpenModal(false)}
                className="p-1.5 rounded-xl text-[var(--rgm-text-muted)] hover:text-[var(--rgm-text)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateOpenRun} className="space-y-3">
              <div>
                <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">约跑标题 *</label>
                <input
                  type="text"
                  required
                  value={openTitle}
                  onChange={(e) => setOpenTitle(e.target.value)}
                  placeholder="例如：周六徐汇滨江 15km 晨跑合练"
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">集合日期 *</label>
                  <input
                    type="date"
                    required
                    value={openDate}
                    onChange={(e) => setOpenDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs font-mono text-[var(--rgm-text)]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">集合时间 *</label>
                  <input
                    type="time"
                    required
                    value={openTime}
                    onChange={(e) => setOpenTime(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs font-mono text-[var(--rgm-text)]"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-xs font-bold text-[var(--rgm-text-2)] block">集合地点与坐标查询</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={poiQueryCity}
                    onChange={(e) => setPoiQueryCity(e.target.value)}
                    placeholder="城市"
                    className="w-20 px-2.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text)]"
                  />
                  <input
                    type="text"
                    required
                    value={openLocation}
                    onChange={(e) => setOpenLocation(e.target.value)}
                    placeholder="如：世纪公园7号门 / 徐汇滨江"
                    className="flex-1 px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                  />
                  <button
                    type="button"
                    disabled={searchingPoi}
                    onClick={handleGeocodePoi}
                    className="px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] hover:border-[#FC4C02] text-xs font-bold text-[var(--rgm-text)] cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    {searchingPoi ? "查询中..." : "📍 查坐标"}
                  </button>
                </div>

                {poiResults.length > 0 && (
                  <div className="p-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] space-y-1 max-h-36 overflow-y-auto">
                    {poiResults.map((poi, idx) => (
                      <button
                        key={`${poi.name}-${idx}`}
                        type="button"
                        onClick={() => {
                          setOpenLocation(poi.name);
                          setOpenLocationDetail(poi.address || "");
                          setOpenLatitude(poi.latitude);
                          setOpenLongitude(poi.longitude);
                          setPoiResults([]);
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--rgm-card-3)] text-xs transition cursor-pointer"
                      >
                        <div className="font-bold text-[var(--rgm-text)]">{poi.name}</div>
                        <div className="text-[10px] text-[var(--rgm-text-muted)]">
                          {poi.address} ({poi.latitude?.toFixed(4)}, {poi.longitude?.toFixed(4)})
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {openLatitude !== null && openLongitude !== null && (
                  <div className="text-[11px] text-emerald-500 font-semibold">
                    ✓ 已锁定坐标：{openLatitude.toFixed(4)}, {openLongitude.toFixed(4)}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">距离 (km)</label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    step="0.5"
                    value={openTargetKm}
                    onChange={(e) => setOpenTargetKm(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs font-mono text-[var(--rgm-text)]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">人数上限 (0不限)</label>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    value={openMaxParticipants}
                    onChange={(e) => setOpenMaxParticipants(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs font-mono text-[var(--rgm-text)]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">归属载体</label>
                  <select
                    value={openHostClubId}
                    onChange={(e) => setOpenHostClubId(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text)]"
                  >
                    <option value="">独立公开约跑</option>
                    {myClubs.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">配速要求与分组</label>
                <input
                  type="text"
                  value={openPaceReq}
                  onChange={(e) => setOpenPaceReq(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text)]"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">路线与补给说明</label>
                <textarea
                  rows={2}
                  value={openRules}
                  onChange={(e) => setOpenRules(e.target.value)}
                  placeholder="集合标识、存包与补给安排..."
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text)]"
                />
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={openPublishToPlaza}
                  onChange={(e) => setOpenPublishToPlaza(e.target.checked)}
                  className="mt-0.5 accent-[#FC4C02]"
                />
                <div className="text-xs">
                  <div className="font-bold text-[var(--rgm-text)]">同时公开到同城约跑广场</div>
                  <div className="text-[11px] text-[var(--rgm-text-muted)]">
                    勾选后将优先推荐至同城约跑广场，活动结束后 1 周自动归档关闭
                  </div>
                </div>
              </label>

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreateOpenModal(false)}
                  className="flex-1 py-2.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs font-bold text-[var(--rgm-text-2)] cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={creatingOpenRun}
                  className="flex-1 py-2.5 rounded-xl bg-[#FC4C02] hover:bg-orange-600 text-white text-xs font-black transition cursor-pointer disabled:opacity-50"
                >
                  {creatingOpenRun ? "发布中..." : "立即发布开放约跑"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Open Run Detail */}
      {(detailOpenRun || loadingOpenDetail) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setDetailOpenRun(null)}
        >
          <div
            className="bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {loadingOpenDetail ? (
              <div className="py-10 text-center text-xs text-[var(--rgm-text-muted)] flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-[#FC4C02]" />
                加载详情中...
              </div>
            ) : detailOpenRun ? (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-bold text-sky-400">
                      {detailOpenRun.is_standalone ? "🌐 公开约跑广场" : `🏃 ${detailOpenRun.club_name}`}
                    </span>
                    <h3 className="text-lg font-black text-[var(--rgm-text)] mt-0.5">{detailOpenRun.title}</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailOpenRun(null)}
                    className="p-1.5 rounded-xl text-[var(--rgm-text-muted)] hover:text-[var(--rgm-text)] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="p-3.5 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] space-y-1.5 text-xs text-[var(--rgm-text-2)]">
                  <div>⏰ 时间：{detailOpenRun.meet_time || detailOpenRun.start_date}</div>
                  <div>📍 地点：{detailOpenRun.location} {detailOpenRun.location_detail || ""}</div>
                  <div>📏 目标：{detailOpenRun.target_km} km · 配速：{detailOpenRun.pace_requirement || "全配速"}</div>
                  {detailOpenRun.auto_close_at && (
                    <div>🗓️ 自动关闭：{detailOpenRun.auto_close_at}</div>
                  )}
                </div>

                {detailOpenRun.rules && (
                  <p className="text-xs text-[var(--rgm-text-2)] leading-relaxed">{detailOpenRun.rules}</p>
                )}

                <div className="space-y-2">
                  <div className="text-xs font-black text-[var(--rgm-text)]">
                    已报名跑友 ({detailOpenRun.participant_count || 0} 人)
                  </div>
                  {(detailOpenRun.participants || []).length === 0 ? (
                    <div className="text-xs text-[var(--rgm-text-muted)] py-3">暂无人报名，抢先成为第一位同行跑友！</div>
                  ) : (
                    <div className="space-y-1.5 max-h-56 overflow-y-auto">
                      {(detailOpenRun.participants || []).map((p: any, idx: number) => (
                        <div
                          key={p.participant_id || p.user_id || idx}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <img
                              src={p.avatar_url || "/defaults/default-avatar.svg"}
                              alt={p.display_name}
                              className="w-7 h-7 rounded-full object-cover shrink-0"
                            />
                            <span className="font-bold text-[var(--rgm-text)] truncate">{p.display_name}</span>
                          </div>
                          <span className="text-[11px] text-[var(--rgm-text-2)] shrink-0">
                            {p.pace_group} · {p.runner_role}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-[var(--rgm-border)]">
                  <button
                    type="button"
                    onClick={() => handleJoinOrLeaveOpenRun(detailOpenRun)}
                    disabled={joiningOpenRunId === detailOpenRun.id || detailOpenRun.is_closed}
                    className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-50 ${
                      detailOpenRun.is_joined
                        ? "bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-rose-500"
                        : "bg-[#FC4C02] text-white"
                    }`}
                  >
                    {detailOpenRun.is_closed
                      ? "活动已结束关闭"
                      : detailOpenRun.is_joined
                      ? "取消报名"
                      : "🚀 一键报名"}
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}
