"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Navbar from "@/components/Navbar";
import { supabase } from "@/lib/supabase";
import apiClient from "@/lib/apiClient";
import {
  getSquadGroupOptions,
  getSquadGroupOptionItems,
  hasScheduledGroupOptions,
  groupOptionItemsByStage,
  formatShortScheduleBadge,
  getSquadGroupLabel,
  getSquadGroupPlaceholder,
  getSquadTargetTimePlaceholder,
} from "@/lib/raceGroupOptions";
import { showToast, askConfirm } from "@/components/ui/UiFeedbackProvider";
import {
  TextureCard,
  TextureCardHeader,
  TextureCardMeta,
  TextureCardFooter,
  TextureSeparator,
} from "@/components/ui/texture-card";
import {
  Flag,
  Calendar,
  Globe,
  Search,
  MapPin,
  Clock,
  Users,
  Plus,
  X,
  CheckCircle2,
  ExternalLink,
  ChevronRight,
  Sparkles,
  RefreshCw,
} from "lucide-react";

type RacesTab = "squads" | "calendar" | "open-runs";

const CATEGORY_OPTIONS = [
  { key: "", label: "全部" },
  { key: "marathon", label: "全马" },
  { key: "half_marathon", label: "半马" },
  { key: "10k", label: "10K" },
  { key: "trail", label: "越野赛" },
  { key: "relay", label: "接力赛" },
];

const REGION_OPTIONS = [
  { key: "", label: "全部" },
  { key: "china", label: "中国大陆" },
  { key: "overseas", label: "海外" },
];

const PACE_GROUP_PRESETS = [
  "🏃 完赛集结组",
  "⚡ 破3精英组 (4:15)",
  "🔥 330配速列车 (4:58)",
  "🚀 400配速列车 (5:41)",
  "💪 430配速列车 (6:24)",
  "🌈 500+欢乐完赛组",
];

const OPEN_RUN_CITY_CHIPS = ["全部", "上海", "北京", "深圳", "广州", "杭州", "苏州", "南京", "成都", "厦门"];

function categoryLabel(cat?: string): string {
  switch ((cat || "").toLowerCase()) {
    case "marathon":
      return "全程马拉松";
    case "half_marathon":
      return "半程马拉松";
    case "10k":
      return "10K路跑";
    case "trail":
      return "越野赛";
    case "relay":
      return "接力赛";
    default:
      return "路跑赛事";
  }
}

function categoryToRacePlanType(cat?: string): string {
  switch ((cat || "").toLowerCase()) {
    case "half_marathon":
      return "半马";
    case "10k":
      return "10公里";
    case "trail":
      return "越野跑";
    case "relay":
      return "人车接力赛";
    default:
      return "全马";
  }
}

function defaultTargetTimeByCategory(cat?: string): string {
  switch ((cat || "").toLowerCase()) {
    case "half_marathon":
      return "2:00:00";
    case "10k":
      return "0:55:00";
    case "trail":
      return "8:00:00";
    case "relay":
      return "6:00:00";
    default:
      return "4:00:00";
  }
}

function formatMonthHeading(yyyyMm: string): string {
  const parts = yyyyMm.split("-");
  if (parts.length !== 2) return yyyyMm;
  return `${parts[0]}年${Number(parts[1])}月`;
}

function formatShortRaceDate(dateStr?: string, startTime?: string): string {
  if (!dateStr) return "";
  const clean = dateStr.slice(0, 10);
  const parts = clean.split("-");
  const md = parts.length === 3 ? `${Number(parts[1])}/${Number(parts[2])}` : clean;
  return startTime ? `${md} ${startTime}` : md;
}

function normalizeRaceToken(name?: string): string {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[\s·•\-_—()（）【】[\]]+/g, "");
}

function getDefaultTomorrowDate(): string {
  const d = new Date(Date.now() + 24 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function RacesHubPage() {
  const router = useRouter();
  const [user, setUser] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<RacesTab>("squads");

  // Tab 1: Squads
  const [squads, setSquads] = useState<any[]>([]);
  const [loadingSquads, setLoadingSquads] = useState(true);
  const [squadSearch, setSquadSearch] = useState("");
  const [squadCategory, setSquadCategory] = useState("");
  const [joinTargetSquad, setJoinTargetSquad] = useState<any | null>(null);
  const [joinPaceGroup, setJoinPaceGroup] = useState("🏃 完赛集结组");
  const [joinTargetTime, setJoinTargetTime] = useState("4:00:00");
  const [joinSyncRacePlan, setJoinSyncRacePlan] = useState(true);
  const [joiningSquad, setJoiningSquad] = useState(false);
  const [regInfoModal, setRegInfoModal] = useState<{ race: any; isPostJoin?: boolean } | null>(null);

  // Tab 2: Global Calendar & User Requests
  const [calendarRaces, setCalendarRaces] = useState<any[]>([]);
  const [loadingCalendar, setLoadingCalendar] = useState(false);
  const [calCategory, setCalCategory] = useState("");
  const [calRegion, setCalRegion] = useState("");
  const [calSearch, setCalSearch] = useState("");
  const [userRacePlans, setUserRacePlans] = useState<any[]>([]);
  const [addingPlanRaceId, setAddingPlanRaceId] = useState<string | null>(null);
  const [myRequests, setMyRequests] = useState<any[]>([]);
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [reqRaceName, setReqRaceName] = useState("");
  const [reqRaceDate, setReqRaceDate] = useState("");
  const [reqStartTime, setReqStartTime] = useState("07:00");
  const [reqCity, setReqCity] = useState("");
  const [reqCategory, setReqCategory] = useState("marathon");
  const [reqDistanceKm, setReqDistanceKm] = useState("42.195");
  const [reqDesc, setReqDesc] = useState("");
  const [submittingReq, setSubmittingReq] = useState(false);

  // Tab 3: Open Runs Plaza
  const [openRuns, setOpenRuns] = useState<any[]>([]);
  const [loadingOpenRuns, setLoadingOpenRuns] = useState(false);
  const [openCity, setOpenCity] = useState("");
  const [openSearch, setOpenSearch] = useState("");
  const [joiningOpenRunId, setJoiningOpenRunId] = useState<string | null>(null);
  const [detailOpenRun, setDetailOpenRun] = useState<any | null>(null);
  const [loadingOpenDetail, setLoadingOpenDetail] = useState(false);
  const [myClubs, setMyClubs] = useState<any[]>([]);

  // Create Open Run Modal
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

  useEffect(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      const qTab = sp.get("tab");
      if (qTab === "calendar") setActiveTab("calendar");
      else if (qTab === "open-runs" || qTab === "open_runs") setActiveTab("open-runs");
    }
    supabase.auth.getSession().then(({ data }) => {
      const u = data?.session?.user || null;
      setUser(u);
    });
  }, []);

  const loadSquads = useCallback(async () => {
    setLoadingSquads(true);
    try {
      const params: Record<string, any> = {};
      if (user?.id) params.user_id = user.id;
      if (squadCategory) params.category = squadCategory;
      if (squadSearch.trim()) params.search = squadSearch.trim();
      const res = await apiClient.get("/api/races/squads", { params });
      setSquads(res.data?.squads || []);
    } catch (e: any) {
      showToast(e?.response?.data?.detail || "加载赛事参加者团失败", "error");
    } finally {
      setLoadingSquads(false);
    }
  }, [user?.id, squadCategory, squadSearch]);

  const loadCalendar = useCallback(async () => {
    setLoadingCalendar(true);
    try {
      const params: Record<string, any> = { limit: 200 };
      if (calCategory) params.category = calCategory;
      if (calRegion) params.region = calRegion;
      if (calSearch.trim()) params.search = calSearch.trim();
      const res = await apiClient.get("/api/races/calendar", { params });
      setCalendarRaces(res.data?.races || []);
    } catch (e: any) {
      showToast(e?.response?.data?.detail || "加载全球赛事日历失败", "error");
    } finally {
      setLoadingCalendar(false);
    }
  }, [calCategory, calRegion, calSearch]);

  const loadOpenRuns = useCallback(async () => {
    setLoadingOpenRuns(true);
    try {
      const params: Record<string, any> = {};
      if (user?.id) params.user_id = user.id;
      if (openCity && openCity !== "全部") params.city = openCity;
      if (openSearch.trim()) params.search = openSearch.trim();
      const res = await apiClient.get("/api/races/open-runs", { params });
      setOpenRuns(res.data?.open_runs || []);
    } catch (e: any) {
      showToast(e?.response?.data?.detail || "加载同城开放约跑失败", "error");
    } finally {
      setLoadingOpenRuns(false);
    }
  }, [user?.id, openCity, openSearch]);

  const loadUserExtras = useCallback(async (uid: string) => {
    try {
      const [plansRes, reqsRes, clubsRes] = await Promise.all([
        apiClient.get(`/api/profile/${encodeURIComponent(uid)}/races`).catch(() => ({ data: { races: [] } })),
        apiClient.get("/api/races/requests/mine", { params: { user_id: uid } }).catch(() => ({ data: { requests: [] } })),
        apiClient.get(`/api/team/my-clubs/${encodeURIComponent(uid)}`).catch(() => ({ data: { clubs: [] } })),
      ]);
      setUserRacePlans(plansRes.data?.races || []);
      setMyRequests(reqsRes.data?.requests || []);
      setMyClubs((clubsRes.data?.clubs || []).filter((c: any) => !c.is_virtual_unaffiliated));
    } catch {
      // Non-blocking
    }
  }, []);

  useEffect(() => {
    loadSquads();
  }, [loadSquads]);

  useEffect(() => {
    if (activeTab === "calendar") {
      loadCalendar();
    } else if (activeTab === "open-runs") {
      loadOpenRuns();
    }
  }, [activeTab, loadCalendar, loadOpenRuns]);

  useEffect(() => {
    if (user?.id) {
      loadUserExtras(user.id);
    }
  }, [user?.id, loadUserExtras]);

  function requireLogin(): boolean {
    if (user?.id) return true;
    showToast("请先登录后再操作", "warning");
    router.push("/login");
    return false;
  }

  function openJoinSquadModal(squad: any) {
    if (!requireLogin()) return;
    const opts = getSquadGroupOptions(squad);
    setJoinTargetSquad(squad);
    setJoinPaceGroup(opts[0] || "🏃 完赛集结组");
    setJoinTargetTime(defaultTargetTimeByCategory(squad.race_category));
    setJoinSyncRacePlan(true);
  }

  async function handleConfirmJoinSquad(e: React.FormEvent) {
    e.preventDefault();
    if (!user?.id || !joinTargetSquad || joiningSquad) return;
    setJoiningSquad(true);
    try {
      const opts = getSquadGroupOptions(joinTargetSquad);
      const res = await apiClient.post(`/api/races/squads/${encodeURIComponent(joinTargetSquad.id)}/join`, {
        user_id: user.id,
        pace_group: joinPaceGroup.trim() || opts[0] || "🏃 完赛集结组",
        target_time: joinTargetTime.trim() || undefined,
        sync_race_plan: joinSyncRacePlan,
      });
      if (typeof window !== "undefined") {
        localStorage.setItem("rgm_active_club_id", joinTargetSquad.id);
      }
      showToast(
        res.data?.synced_race_plan
          ? `🎉 已加入【${joinTargetSquad.race_name || joinTargetSquad.name}】！提醒：加入约跑团不等同于官方报名，请前往官方渠道完成报名`
          : `🎉 已加入【${joinTargetSquad.race_name || joinTargetSquad.name}】！请务必前往官方报名链接完成正式报名`
      );
      const joinedSnapshot = { ...joinTargetSquad, ...(res.data || {}) };
      setJoinTargetSquad(null);
      setRegInfoModal({ race: joinedSnapshot, isPostJoin: true });
      await loadSquads();
      await loadUserExtras(user.id);
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "加入赛事跑团失败", "error");
    } finally {
      setJoiningSquad(false);
    }
  }

  async function handleLeaveSquad(squad: any) {
    if (!requireLogin()) return;
    const confirmed = await askConfirm(
      `确定退出【${squad.race_name || squad.name}】赛事参加者团吗？您的个人运动记录、完赛成绩与参赛计划仍会100%保留。`
    );
    if (!confirmed) return;
    try {
      await apiClient.post(`/api/races/squads/${encodeURIComponent(squad.id)}/leave`, {
        user_id: user.id,
      });
      showToast("已退出该赛事跑团");
      await loadSquads();
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "退出失败", "error");
    }
  }

  async function handleAddCalendarRaceToPlan(race: any) {
    if (!requireLogin()) return;
    setAddingPlanRaceId(race.id);
    try {
      await apiClient.post(`/api/profile/${encodeURIComponent(user.id)}/races`, {
        name: race.race_name,
        race_type: categoryToRacePlanType(race.race_category),
        race_date: race.race_date,
        target_time: defaultTargetTimeByCategory(race.race_category),
        priority: 1,
        status: "upcoming",
        race_info: {
          race_distance_km: race.distance_km || undefined,
          elevation_gain_m: race.elevation_gain_m || 0,
          location: race.location || race.city || "",
          race_level: race.race_level || "",
          calendar_race_id: race.id,
        },
      });
      showToast(`✅ 已将【${race.race_name}】加入「我的参赛日历」`);
      await loadUserExtras(user.id);
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "添加到参赛日历失败", "error");
    } finally {
      setAddingPlanRaceId(null);
    }
  }

  async function handleSubmitRaceRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!requireLogin() || submittingReq) return;
    if (!reqRaceName.trim() || !reqRaceDate) {
      showToast("请填写赛事名称与比赛日期", "warning");
      return;
    }
    setSubmittingReq(true);
    try {
      await apiClient.post("/api/races/requests", {
        requester_uid: user.id,
        user_id: user.id,
        race_name: reqRaceName.trim(),
        race_date: reqRaceDate,
        race_start_time: reqStartTime || "07:00",
        race_city: reqCity.trim() || undefined,
        race_category: reqCategory,
        race_distance_km: reqDistanceKm ? Number(reqDistanceKm) : undefined,
        description: reqDesc.trim() || undefined,
      });
      showToast("🎉 建团提报已提交，审核上线后将第一时间通知您！");
      setShowRequestModal(false);
      setReqRaceName("");
      setReqRaceDate("");
      setReqCity("");
      setReqDesc("");
      await loadUserExtras(user.id);
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "提交提报失败", "error");
    } finally {
      setSubmittingReq(false);
    }
  }

  async function handleJoinOrLeaveOpenRun(run: any) {
    if (!requireLogin() || joiningOpenRunId) return;
    setJoiningOpenRunId(run.id);
    try {
      if (run.is_joined) {
        await apiClient.post(`/api/races/open-runs/${encodeURIComponent(run.id)}/leave`, {
          user_id: user.id,
        });
        showToast("已取消该开放约跑报名");
      } else {
        await apiClient.post(`/api/races/open-runs/${encodeURIComponent(run.id)}/join`, {
          user_id: user.id,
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
        params: user?.id ? { user_id: user.id } : undefined,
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
    if (!requireLogin() || creatingOpenRun) return;
    if (!openTitle.trim()) {
      showToast("请输入约跑标题", "warning");
      return;
    }
    setCreatingOpenRun(true);
    try {
      const meetCombined = `${openDate} ${openTime || "07:00"}`;
      await apiClient.post("/api/races/open-runs", {
        creator_uid: user.id,
        user_id: user.id,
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

  const calendarByMonth = useMemo(() => {
    const groups: { monthKey: string; races: any[] }[] = [];
    const map = new Map<string, any[]>();
    for (const r of calendarRaces) {
      const mKey = String(r.race_date || "").slice(0, 7) || "待定";
      const list = map.get(mKey);
      if (list) list.push(r);
      else map.set(mKey, [r]);
    }
    for (const [monthKey, races] of map.entries()) {
      groups.push({ monthKey, races });
    }
    return groups;
  }, [calendarRaces]);

  const userPlanMatchSet = useMemo(() => {
    const set = new Set<string>();
    for (const p of userRacePlans) {
      const d = String(p.race_date || "").slice(0, 10);
      const n = normalizeRaceToken(p.name);
      if (d && n) set.add(`${d}::${n}`);
    }
    return set;
  }, [userRacePlans]);

  const squadById = useMemo(() => {
    const map = new Map<string, any>();
    for (const s of squads) {
      map.set(s.id, s);
    }
    return map;
  }, [squads]);

  return (
    <div className="min-h-screen rgm-web3-page bg-[var(--rgm-bg)] text-[var(--rgm-text)]">
      <Navbar />

      <main className="rgm-page-container py-4 space-y-4">
        {/* Hero Header */}
        <TextureCard accentTop>
          <TextureCardHeader className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-[var(--rgm-brand-tint)] text-[#FC4C02] border border-[#FC4C02]/30">
                  <Flag className="w-3.5 h-3.5" />
                  万跑赛事与约跑中枢
                </span>
                <span className="text-[11px] font-semibold text-[var(--rgm-text-muted)]">
                  全球赛历 · 限时赛事参加者团 · 跨团开放约跑
                </span>
              </div>
              <h1 className="text-xl sm:text-2xl font-black text-[var(--rgm-text)]">
                赛事日历、参赛团与同城开放约跑
              </h1>
              <p className="text-xs text-[var(--rgm-text-2)]">
                加入限时赛事参加者团（不限所在地 · 独立无大群 · 赛后1周关闭），或无门槛参加同城开放约跑。
              </p>
            </div>
          </TextureCardHeader>
          <TextureSeparator />

          {/* 3-Tab Switcher */}
          <TextureCardFooter className="px-4 sm:px-5 py-3 flex items-center gap-2 flex-wrap justify-start">
            {(
              [
                { key: "squads" as const, label: "🏁 热门赛事参加者团" },
                { key: "calendar" as const, label: "🗓️ 全球赛事日历" },
                { key: "open-runs" as const, label: "🌐 同城开放约跑" },
              ] as const
            ).map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setActiveTab(t.key)}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer border ${
                  activeTab === t.key
                    ? "bg-[#FC4C02] text-white border-[#FC4C02] shadow-md shadow-[#FC4C02]/20"
                    : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </TextureCardFooter>
        </TextureCard>

        {/* ── TAB 1: 热门赛事参加者团 ── */}
        {activeTab === "squads" && (
          <div className="space-y-4">
            {/* Highlight Banner + Filters */}
            <TextureCard>
              <TextureCardMeta className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-[var(--rgm-brand-tint)] text-[#FC4C02] border border-[#FC4C02]/30">
                      不限所在地 · 独立无大群 · 赛后1周关闭
                    </span>
                    <span className="text-xs text-[var(--rgm-text-2)]">
                      当前开放 {squads.length} 个赛事参加者团
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--rgm-text-muted)]">
                    同场赛事跑友全国集结备赛、赛日领跑与战报互动；赛后满7天自动归档关闭，个人跑量/PB/积分永久保留。
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[var(--rgm-text-muted)] absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={squadSearch}
                      onChange={(e) => setSquadSearch(e.target.value)}
                      placeholder="搜索赛事名称或城市..."
                      className="pl-8 pr-3 py-1.5 w-48 sm:w-56 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("calendar")}
                    className="px-3 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] hover:border-[#FC4C02]/40 text-xs font-bold text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] transition cursor-pointer"
                  >
                    未找到赛事？去提报 ›
                  </button>
                </div>
              </TextureCardMeta>
            </TextureCard>

            {/* Category Pills */}
            <div className="flex items-center gap-2 flex-wrap">
              {CATEGORY_OPTIONS.map((c) => (
                <button
                  key={c.key || "all"}
                  type="button"
                  onClick={() => setSquadCategory(c.key)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                    squadCategory === c.key
                      ? "bg-[#FC4C02] text-white border-[#FC4C02]"
                      : "bg-[var(--rgm-card)] border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            {loadingSquads ? (
              <div className="rgm-bento-card p-12 text-center text-xs text-[var(--rgm-text-muted)]">
                正在加载热门赛事参加者团...
              </div>
            ) : squads.length === 0 ? (
              <div className="rgm-bento-card p-12 text-center space-y-3">
                <p className="text-sm font-bold text-[var(--rgm-text)]">暂无匹配的开放赛事参加者团</p>
                <p className="text-xs text-[var(--rgm-text-muted)]">
                  您可以前往「全球赛事日历」浏览全年赛事或直接提报新赛事建团
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {squads.map((squad) => {
                  const isPostRace = squad.phase === "post_race";
                  const startDays = squad.days_until_start;
                  const closeDays = squad.days_until_close;
                  const countdownLabel = isPostRace
                    ? `赛后集结中 · ${Math.max(0, Number(closeDays ?? 0))} 天后自动关闭`
                    : startDays === 0
                    ? "🏁 今日开跑！"
                    : typeof startDays === "number" && startDays > 0
                    ? `距开赛还有 ${startDays} 天`
                    : "备赛集结中";

                  return (
                    <div
                      key={squad.id}
                      className="rgm-bento-card p-5 sm:p-6 flex flex-col justify-between gap-4 hover:border-[#FC4C02]/45 transition"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3.5 min-w-0">
                            <img
                              src={squad.logo_url || "/logo.png"}
                              alt={squad.race_name || squad.name}
                              className="w-14 h-14 rounded-2xl object-contain border border-[var(--rgm-border)] shrink-0 bg-[#0e1528]/10 p-0.5"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <h2 className="text-base sm:text-lg font-black text-[var(--rgm-text)] truncate">
                                  {squad.race_name || squad.name}
                                </h2>
                                {squad.race_level && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--rgm-amber-tint)] text-amber-500 border border-amber-500/30">
                                    {squad.race_level}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 flex-wrap mt-1">
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--rgm-brand-tint)] text-[#FC4C02] border border-[#FC4C02]/30">
                                  {categoryLabel(squad.race_category)}
                                  {squad.race_distance_km ? ` · ${squad.race_distance_km}km` : ""}
                                </span>
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)]">
                                  不限所在地 · 独立无大群
                                </span>
                              </div>
                            </div>
                          </div>

                          <span
                            className={`px-2.5 py-1 rounded-xl text-[11px] font-black shrink-0 border ${
                              isPostRace
                                ? "bg-[var(--rgm-amber-tint)] text-amber-500 border-amber-500/30"
                                : "bg-[var(--rgm-green-tint)] text-emerald-500 border-emerald-500/30"
                            }`}
                          >
                            {countdownLabel}
                          </span>
                        </div>

                        <p className="text-xs text-[var(--rgm-text-2)] leading-relaxed line-clamp-2">
                          {squad.description || "同场参赛跑友集结备赛、配速分队与赛后战报互动。"}
                        </p>

                        <div className="px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-2 text-[11px] text-amber-400">
                          <span className="font-semibold">
                            ⚠️ 加入本约跑团不等同于官方报名，请务必通过官方渠道完成正式报名
                          </span>
                          {(squad.official_url || squad.registration_guide || squad.registration_qr_url) && (
                            <button
                              type="button"
                              onClick={() => setRegInfoModal({ race: squad })}
                              className="shrink-0 px-2 py-0.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-bold cursor-pointer"
                            >
                              官方报名入口 ›
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 p-3 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs">
                          <div>
                            <div className="text-[10px] text-[var(--rgm-text-muted)]">比赛时间</div>
                            <div className="font-bold text-[var(--rgm-text)] mt-0.5">
                              {squad.race_date} {squad.race_start_time || "07:00"}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-[var(--rgm-text-muted)]">举办城市 / 起点</div>
                            <div className="font-bold text-[var(--rgm-text)] mt-0.5 truncate">
                              📍 {squad.city || "全国"} {squad.race_location ? `· ${squad.race_location}` : ""}
                            </div>
                          </div>
                          <div className="col-span-2 sm:col-span-1">
                            <div className="text-[10px] text-[var(--rgm-text-muted)]">入团成员 & 关闭时间</div>
                            <div className="font-bold text-[var(--rgm-text)] mt-0.5">
                              👥 {squad.member_count || 0} 人 · {(squad.auto_close_at || "").slice(0, 10)} 闭团
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--rgm-border)]">
                        {squad.is_member ? (
                          <>
                            <div className="flex items-center gap-2">
                              <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-500">
                                <CheckCircle2 className="w-4 h-4" />
                                已加入本赛事团
                              </span>
                              <button
                                type="button"
                                onClick={() => handleLeaveSquad(squad)}
                                className="text-[11px] text-[var(--rgm-text-muted)] hover:text-rose-500 transition cursor-pointer"
                              >
                                退出
                              </button>
                            </div>
                            <Link
                              href={`/dashboard/team?club_id=${encodeURIComponent(squad.id)}`}
                              onClick={() => {
                                if (typeof window !== "undefined") {
                                  localStorage.setItem("rgm_active_club_id", squad.id);
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FC4C02] hover:bg-orange-600 text-white text-xs font-bold transition shadow-md shadow-[#FC4C02]/20"
                            >
                              进入赛事跑团
                              <ChevronRight className="w-3.5 h-3.5" />
                            </Link>
                          </>
                        ) : (
                          <>
                            <span className="text-[11px] text-[var(--rgm-text-muted)]">
                              赛后1周关闭 · 可同步到「我的参赛日历」
                            </span>
                            <button
                              type="button"
                              onClick={() => openJoinSquadModal(squad)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FC4C02] hover:bg-orange-600 text-white text-xs font-bold transition shadow-md shadow-[#FC4C02]/20 cursor-pointer shrink-0"
                            >
                              🚀 一键加入
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ── TAB 2: 全球赛事日历 ── */}
        {activeTab === "calendar" && (
          <div className="space-y-5">
            {/* Filters & Request Action */}
            <div className="rgm-bento-card p-4 sm:p-5 space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {CATEGORY_OPTIONS.map((c) => (
                    <button
                      key={c.key || "all"}
                      type="button"
                      onClick={() => setCalCategory(c.key)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                        calCategory === c.key
                          ? "bg-[#FC4C02] text-white border-[#FC4C02]"
                          : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                  <span className="w-px h-4 bg-[var(--rgm-border)] mx-1" />
                  {REGION_OPTIONS.map((r) => (
                    <button
                      key={r.key || "all-reg"}
                      type="button"
                      onClick={() => setCalRegion(r.key)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                        calRegion === r.key
                          ? "bg-blue-600 text-white border-blue-600"
                          : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[var(--rgm-text-muted)] absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={calSearch}
                      onChange={(e) => setCalSearch(e.target.value)}
                      placeholder="搜索赛事、城市或国家..."
                      className="pl-8 pr-3 py-1.5 w-48 sm:w-56 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (!requireLogin()) return;
                      setShowRequestModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FC4C02] hover:bg-orange-600 text-white text-xs font-bold transition shadow-md shadow-[#FC4C02]/20 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    提报新赛事
                  </button>
                </div>
              </div>
              <div className="text-[11px] text-[var(--rgm-text-muted)]">
                共收录 {calendarRaces.length} 场认证赛事 · 赛前 3 个月自动触发待审建团，也可直接 1 键加入个人参赛日历（同步计算完赛双倍积分）
              </div>
            </div>

            {loadingCalendar ? (
              <div className="rgm-bento-card p-12 text-center text-xs text-[var(--rgm-text-muted)]">
                正在加载全球赛事日历...
              </div>
            ) : calendarByMonth.length === 0 ? (
              <div className="rgm-bento-card p-12 text-center space-y-3">
                <p className="text-sm font-bold text-[var(--rgm-text)]">未找到符合条件的赛事</p>
                <button
                  type="button"
                  onClick={() => {
                    if (requireLogin()) setShowRequestModal(true);
                  }}
                  className="px-4 py-2 rounded-xl bg-[#FC4C02] text-white text-xs font-bold cursor-pointer"
                >
                  + 提报该赛事并申请建团
                </button>
              </div>
            ) : (
              <div className="space-y-6">
                {calendarByMonth.map((grp) => (
                  <section key={grp.monthKey} className="space-y-3">
                    <div className="flex items-center gap-2 px-1">
                      <Calendar className="w-4 h-4 text-[#FC4C02]" />
                      <h2 className="text-base font-black text-[var(--rgm-text)]">
                        {formatMonthHeading(grp.monthKey)}
                      </h2>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)]">
                        {grp.races.length} 场
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {grp.races.map((race) => {
                        const planKey = `${String(race.race_date || "").slice(0, 10)}::${normalizeRaceToken(race.race_name)}`;
                        const alreadyInPlan = userPlanMatchSet.has(planKey);
                        const linkedSquad = race.linked_club_id ? squadById.get(race.linked_club_id) : null;

                        return (
                          <div
                            key={race.id}
                            className="rgm-bento-card p-5 flex flex-col justify-between gap-3.5 hover:border-[#FC4C02]/40 transition"
                          >
                            <div className="space-y-2">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <h3 className="text-base font-black text-[var(--rgm-text)]">
                                      {race.race_name}
                                    </h3>
                                    {race.race_level && (
                                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--rgm-amber-tint)] text-amber-500 border border-amber-500/30">
                                        {race.race_level}
                                      </span>
                                    )}
                                  </div>
                                  {race.race_name_en && (
                                    <div className="text-[11px] text-[var(--rgm-text-muted)] truncate">
                                      {race.race_name_en}
                                    </div>
                                  )}
                                </div>

                                <span className="px-2.5 py-1 rounded-xl text-xs font-black bg-[var(--rgm-brand-tint)] text-[#FC4C02] border border-[#FC4C02]/30 shrink-0">
                                  {formatShortRaceDate(race.race_date, race.race_start_time)}
                                </span>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--rgm-text-2)]">
                                <span className="px-2 py-0.5 rounded-md bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] font-semibold">
                                  {categoryLabel(race.race_category)}
                                  {race.distance_km ? ` ${race.distance_km}km` : ""}
                                </span>
                                {race.elevation_gain_m ? (
                                  <span className="px-2 py-0.5 rounded-md bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                                    ⛰️ 爬升 {Math.round(Number(race.elevation_gain_m))}m
                                  </span>
                                ) : null}
                                <span>
                                  📍 {race.country ? `${race.country} · ` : ""}
                                  {race.city || ""}
                                  {race.location ? ` (${race.location})` : ""}
                                </span>
                                {race.registration_status && (
                                  <span className="px-2 py-0.5 rounded-md bg-[var(--rgm-blue-tint)] text-sky-400 text-[10px] font-bold">
                                    {race.registration_status}
                                  </span>
                                )}
                              </div>

                              {race.description && (
                                <p className="text-xs text-[var(--rgm-text-2)] leading-relaxed line-clamp-2">
                                  {race.description}
                                </p>
                              )}
                            </div>

                            <div className="pt-3 border-t border-[var(--rgm-border)] flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-2 flex-wrap">
                                {race.has_active_squad && race.linked_club_id ? (
                                  linkedSquad?.is_member ? (
                                    <Link
                                      href={`/dashboard/team?club_id=${encodeURIComponent(race.linked_club_id)}`}
                                      onClick={() => {
                                        if (typeof window !== "undefined") {
                                          localStorage.setItem("rgm_active_club_id", race.linked_club_id);
                                        }
                                      }}
                                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition"
                                    >
                                      🏁 进入参赛团 ›
                                    </Link>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (linkedSquad) openJoinSquadModal(linkedSquad);
                                        else setActiveTab("squads");
                                      }}
                                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#FC4C02] hover:bg-orange-600 text-white text-xs font-bold transition cursor-pointer"
                                    >
                                      🏁 加入赛事参加者团
                                    </button>
                                  )
                                ) : (
                                  <span className="px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text-muted)]">
                                    🗓️ 开赛前3个月自动建团
                                  </span>
                                )}

                                {(race.registration_guide || race.registration_qr_url || race.registration_pay_qr_url || race.official_url) && (
                                  <button
                                    type="button"
                                    onClick={() => setRegInfoModal({ race })}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-400 text-[11px] font-bold transition cursor-pointer"
                                  >
                                    📋 官方报名指引
                                  </button>
                                )}
                                {race.official_url && (
                                  <a
                                    href={race.official_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--rgm-text-muted)] hover:text-[#FC4C02]"
                                  >
                                    官网/简章 <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                              </div>

                              <button
                                type="button"
                                disabled={alreadyInPlan || addingPlanRaceId === race.id}
                                onClick={() => handleAddCalendarRaceToPlan(race)}
                                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition border ${
                                  alreadyInPlan
                                    ? "bg-[var(--rgm-green-tint)] border-emerald-500/30 text-emerald-500 cursor-default"
                                    : "bg-[var(--rgm-card-2)] hover:border-[#FC4C02] border-[var(--rgm-border)] text-[var(--rgm-text)] cursor-pointer disabled:opacity-50"
                                }`}
                              >
                                {alreadyInPlan
                                  ? "✓ 已在参赛日历"
                                  : addingPlanRaceId === race.id
                                  ? "添加中..."
                                  : "+ 加入个人参赛日历"}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            )}

            {/* User's Submitted Race Squad Requests */}
            {user?.id && myRequests.length > 0 && (
              <div className="rgm-bento-card p-5 space-y-3">
                <h3 className="text-sm font-black text-[var(--rgm-text)]">📋 我的赛事建团提报记录</h3>
                <div className="space-y-2">
                  {myRequests.map((r) => (
                    <div
                      key={r.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs"
                    >
                      <div>
                        <span className="font-bold text-[var(--rgm-text)]">{r.race_name}</span>
                        <span className="text-[var(--rgm-text-muted)] ml-2">
                          {r.race_date} {r.race_start_time || ""} · {r.race_city || "城市待定"}
                        </span>
                        {r.admin_note && (
                          <div className="text-[11px] text-[var(--rgm-text-2)] mt-0.5">审核备注：{r.admin_note}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            r.status === "approved"
                              ? "bg-[var(--rgm-green-tint)] text-emerald-500"
                              : r.status === "rejected"
                              ? "bg-[var(--rgm-red-tint)] text-rose-500"
                              : "bg-[var(--rgm-amber-tint)] text-amber-500"
                          }`}
                        >
                          {r.status === "approved" ? "已上线建团" : r.status === "rejected" ? "未通过" : "待审核"}
                        </span>
                        {r.status === "approved" && r.approved_club_id && (
                          <Link
                            href={`/dashboard/team?club_id=${encodeURIComponent(r.approved_club_id)}`}
                            className="px-2.5 py-1 rounded-lg bg-[#FC4C02] text-white text-[11px] font-bold"
                          >
                            去加入 ›
                          </Link>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── TAB 3: 同城开放约跑 ── */}
        {activeTab === "open-runs" && (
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

              {/* City Filter Chips */}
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
                          {run.pace_requirement && (
                            <span>⚡ 配速：{run.pace_requirement}</span>
                          )}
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
        )}
      </main>

      {/* ── Modal: Join Race Squad ── */}
      {joinTargetSquad && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setJoinTargetSquad(null)}
        >
          <div
            className="bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[11px] font-black text-[#FC4C02]">🏁 加入限时赛事参加者团</span>
                <h3 className="text-lg font-black text-[var(--rgm-text)] mt-0.5">
                  {joinTargetSquad.race_name || joinTargetSquad.name}
                </h3>
                <p className="text-[11px] text-[var(--rgm-text-muted)] mt-0.5">
                  {joinTargetSquad.race_end_date && joinTargetSquad.race_end_date !== joinTargetSquad.race_date
                    ? `${joinTargetSquad.race_date} ~ ${joinTargetSquad.race_end_date}`
                    : `${joinTargetSquad.race_date} ${joinTargetSquad.race_start_time || "07:00"}`}{" "}
                  · 不限所在地 · 赛后1周关闭
                </p>
              </div>
              <button
                type="button"
                onClick={() => setJoinTargetSquad(null)}
                className="p-1.5 rounded-xl text-[var(--rgm-text-muted)] hover:text-[var(--rgm-text)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmJoinSquad} className="space-y-4">
              <div className="space-y-2">
                <label className="text-xs font-bold text-[var(--rgm-text-2)] block">
                  {getSquadGroupLabel(joinTargetSquad)}
                </label>
                {(() => {
                  const items = getSquadGroupOptionItems(joinTargetSquad);
                  if (hasScheduledGroupOptions(items)) {
                    const groups = groupOptionItemsByStage(items);
                    return (
                      <div className="max-h-64 overflow-y-auto space-y-2.5 pr-1">
                        {groups.map((grp) => (
                          <div key={grp.stage} className="space-y-1.5">
                            <div className="text-[11px] font-black text-[#FC4C02]">📅 {grp.stage}</div>
                            <div className="grid grid-cols-1 gap-1.5">
                              {grp.items.map((item) => {
                                const selected = joinPaceGroup === item.value;
                                return (
                                  <button
                                    key={item.value}
                                    type="button"
                                    onClick={() => setJoinPaceGroup(item.value)}
                                    className={`px-3 py-2 rounded-xl border text-left transition cursor-pointer ${
                                      selected
                                        ? "bg-[#FC4C02]/15 border-[#FC4C02] text-[var(--rgm-text)]"
                                        : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2 text-xs font-bold">
                                      <span>
                                        {item.is_night ? "🌙" : item.category_tag === "100M" ? "🏔️" : "☀️"}{" "}
                                        {item.category_tag ? `${item.category_tag} · ` : ""}
                                        {item.label}
                                      </span>
                                      {selected && <span className="text-[10px] font-black text-[#FC4C02]">✓ 已选</span>}
                                    </div>
                                    <div className="text-[10px] font-mono text-[var(--rgm-text-muted)] mt-0.5">
                                      {formatShortScheduleBadge(item)}
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  }
                  return (
                    <div className="flex flex-wrap gap-1.5">
                      {items.map((item) => (
                        <button
                          key={item.value}
                          type="button"
                          onClick={() => setJoinPaceGroup(item.value)}
                          className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                            joinPaceGroup === item.value
                              ? "bg-[#FC4C02] text-white border-[#FC4C02]"
                              : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)] text-[var(--rgm-text-2)]"
                          }`}
                        >
                          {item.value}
                        </button>
                      ))}
                    </div>
                  );
                })()}
                <input
                  type="text"
                  value={joinPaceGroup}
                  onChange={(e) => setJoinPaceGroup(e.target.value)}
                  placeholder={getSquadGroupPlaceholder(joinTargetSquad)}
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">
                  目标完赛时间（选填，用于同步到个人赛事计划）
                </label>
                <input
                  type="text"
                  value={joinTargetTime}
                  onChange={(e) => setJoinTargetTime(e.target.value)}
                  placeholder={getSquadTargetTimePlaceholder(joinTargetSquad)}
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs font-mono text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                />
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={joinSyncRacePlan}
                  onChange={(e) => setJoinSyncRacePlan(e.target.checked)}
                  className="mt-0.5 accent-[#FC4C02]"
                />
                <div className="text-xs">
                  <div className="font-bold text-[var(--rgm-text)]">同时添加到「我的参赛日历」</div>
                  <div className="text-[11px] text-[var(--rgm-text-muted)]">
                    加入后将在赛日自动关联比赛日历并支持完赛双倍积分认定
                  </div>
                </div>
              </label>

              <div className="p-3.5 rounded-2xl bg-amber-500/12 border border-amber-500/35 space-y-1.5 text-xs">
                <div className="font-black text-amber-400">⚠️ 重要报名提醒：入团/约跑 ≠ 官方报名</div>
                <p className="text-[11px] text-[var(--rgm-text-2)] leading-relaxed">
                  加入赛事参加者团或约跑仅用于跑友集结、配速分组与训练交流，并不等同于正式完成赛事官方报名！加入后请务必通过官方报名链接或官方小程序完成正式报名与缴费。
                </p>
                {(joinTargetSquad.official_url || joinTargetSquad.registration_guide || joinTargetSquad.registration_qr_url) && (
                  <button
                    type="button"
                    onClick={() => setRegInfoModal({ race: joinTargetSquad })}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-[11px] font-bold cursor-pointer"
                  >
                    📋 先看官方报名入口 / 流程 ›
                  </button>
                )}
              </div>

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setJoinTargetSquad(null)}
                  className="flex-1 py-2.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs font-bold text-[var(--rgm-text-2)] cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={joiningSquad}
                  className="flex-1 py-2.5 rounded-xl bg-[#FC4C02] hover:bg-orange-600 text-white text-xs font-black transition cursor-pointer disabled:opacity-50"
                >
                  {joiningSquad ? "加入中..." : "确认一键加入"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Modal: Submit New Race Squad Request ── */}
      {showRequestModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={() => setShowRequestModal(false)}
        >
          <div
            className="bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 my-8"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-[var(--rgm-text)]">+ 提报新赛事（申请建团）</h3>
              <button
                type="button"
                onClick={() => setShowRequestModal(false)}
                className="p-1.5 rounded-xl text-[var(--rgm-text-muted)] hover:text-[var(--rgm-text)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--rgm-text-2)]">
              提交未收录的赛事，超管审核通过后将立即上线该赛事参加者团并发送站内通知。
            </p>

            <form onSubmit={handleSubmitRaceRequest} className="space-y-3">
              <div>
                <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">赛事名称 *</label>
                <input
                  type="text"
                  required
                  value={reqRaceName}
                  onChange={(e) => setReqRaceName(e.target.value)}
                  placeholder="例如：2027 杭州马拉松"
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">比赛日期 *</label>
                  <input
                    type="date"
                    required
                    value={reqRaceDate}
                    onChange={(e) => setReqRaceDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs font-mono text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">起跑时间</label>
                  <input
                    type="time"
                    value={reqStartTime}
                    onChange={(e) => setReqStartTime(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs font-mono text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">类别</label>
                  <select
                    value={reqCategory}
                    onChange={(e) => {
                      const val = e.target.value;
                      setReqCategory(val);
                      if (val === "marathon") setReqDistanceKm("42.195");
                      else if (val === "half_marathon") setReqDistanceKm("21.0975");
                      else if (val === "10k") setReqDistanceKm("10");
                      else if (val === "trail") setReqDistanceKm("50");
                      else if (val === "relay") setReqDistanceKm("86");
                    }}
                    className="w-full px-2.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text)]"
                  >
                    <option value="marathon">全马</option>
                    <option value="half_marathon">半马</option>
                    <option value="10k">10K</option>
                    <option value="trail">越野赛</option>
                    <option value="relay">接力赛（如人车接力）</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">主距离(km)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={reqDistanceKm}
                    onChange={(e) => setReqDistanceKm(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs font-mono text-[var(--rgm-text)]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">举办城市</label>
                  <input
                    type="text"
                    value={reqCity}
                    onChange={(e) => setReqCity(e.target.value)}
                    placeholder="杭州"
                    className="w-full px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text)]"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">赛事补充说明</label>
                <textarea
                  rows={3}
                  value={reqDesc}
                  onChange={(e) => setReqDesc(e.target.value)}
                  placeholder="起终点、官网链接或赛道亮点..."
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text)]"
                />
              </div>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowRequestModal(false)}
                  className="flex-1 py-2.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs font-bold text-[var(--rgm-text-2)] cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submittingReq}
                  className="flex-1 py-2.5 rounded-xl bg-[#FC4C02] hover:bg-orange-600 text-white text-xs font-black transition cursor-pointer disabled:opacity-50"
                >
                  {submittingReq ? "提交中..." : "提交建团申请"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Modal: Create Open Group Run ── */}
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

              {/* Location + POI Geocode Lookup */}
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

      {/* ── Modal: Open Run Detail ── */}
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

      {/* ── Modal: Official Race Registration Guide & Links ── */}
      {regInfoModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={() => setRegInfoModal(null)}
        >
          <div
            className="bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-3xl max-w-2xl w-full p-6 shadow-2xl space-y-4 my-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-[11px] font-black text-[#FC4C02]">📋 官方报名信息与参赛通道</span>
                <h3 className="text-lg font-black text-[var(--rgm-text)] mt-0.5">
                  {regInfoModal.race.race_name || regInfoModal.race.name}
                </h3>
                <p className="text-[11px] text-[var(--rgm-text-muted)] mt-0.5">
                  📅 {regInfoModal.race.race_date || "待定"}{" "}
                  {regInfoModal.race.race_start_time ? ` ${regInfoModal.race.race_start_time}` : ""}
                  {regInfoModal.race.city ? ` · 📍 ${regInfoModal.race.city}` : ""}
                  {regInfoModal.race.registration_status ? ` · ${regInfoModal.race.registration_status}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRegInfoModal(null)}
                className="p-1.5 rounded-xl text-[var(--rgm-text-muted)] hover:text-[var(--rgm-text)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {regInfoModal.isPostJoin && (
              <div className="p-3 rounded-2xl bg-[var(--rgm-green-tint)] border border-emerald-500/35 text-xs font-bold text-emerald-500">
                🎉 您已成功加入本赛事参加者团！可以随时在「我的跑团」中与同场跑友组队集结。
              </div>
            )}

            <div className="p-4 rounded-2xl bg-amber-500/15 border border-amber-500/40 space-y-1 text-xs">
              <div className="font-black text-amber-400">
                ⚠️ 重要提醒：加入赛事参加者团 / 约跑并不等同于正式报名！
              </div>
              <p className="text-[var(--rgm-text-2)] leading-relaxed">
                {regInfoModal.race.registration_notice ||
                  "加入本赛事约跑团仅用于跑友集结、配速分组与训练互动，不会替您向赛事组委会提交名额或缴纳报名费。请务必通过下方官方报名链接 / 官方小程序完成正式报名！"}
              </p>
            </div>

            {regInfoModal.race.registration_guide && (
              <div className="p-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] space-y-2">
                <div className="text-xs font-black text-[var(--rgm-text)]">官方报名流程指引</div>
                <div className="text-xs text-[var(--rgm-text-2)] leading-relaxed whitespace-pre-line max-h-60 overflow-y-auto">
                  {regInfoModal.race.registration_guide}
                </div>
              </div>
            )}

            {(regInfoModal.race.registration_qr_url || regInfoModal.race.registration_pay_qr_url) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {regInfoModal.race.registration_qr_url && (
                  <div className="p-3.5 rounded-2xl bg-white text-zinc-900 flex flex-col items-center text-center gap-2 border border-[var(--rgm-border)]">
                    <img
                      src={regInfoModal.race.registration_qr_url}
                      alt="官方报名小程序码"
                      className="w-44 h-44 object-contain rounded-xl"
                    />
                    <div className="text-xs font-black">📱 微信扫码进入官方报名小程序</div>
                    <div className="text-[11px] text-zinc-600">
                      队长建队获取邀请码 · 队员输码报名并电子签《参赛声明》
                    </div>
                  </div>
                )}
                {regInfoModal.race.registration_pay_qr_url && (
                  <div className="p-3.5 rounded-2xl bg-white text-zinc-900 flex flex-col items-center text-center gap-2 border border-[var(--rgm-border)]">
                    <img
                      src={regInfoModal.race.registration_pay_qr_url}
                      alt="官方报名费收款码"
                      className="w-44 h-44 object-contain rounded-xl"
                    />
                    <div className="text-xs font-black">💳 微信扫码支付报名费</div>
                    <div className="text-[11px] text-zinc-600">
                      支付时请备注：队伍名称 + 姓名 + 手机号
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-[var(--rgm-border)]">
              {regInfoModal.race.official_url && (
                <a
                  href={regInfoModal.race.official_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#FC4C02] hover:bg-orange-600 text-white text-xs font-black transition shadow-md shadow-[#FC4C02]/20"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  {String(regInfoModal.race.official_url).toLowerCase().endsWith(".pdf")
                    ? "查看 / 下载官方报名流程 PDF"
                    : "前往官方报名链接"}
                </a>
              )}
              <button
                type="button"
                onClick={() => setRegInfoModal(null)}
                className="px-4 py-2.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs font-bold text-[var(--rgm-text)] cursor-pointer"
              >
                我已知晓
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
