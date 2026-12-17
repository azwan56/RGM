"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import ComplianceFooter from "@/components/ComplianceFooter";
import { supabase } from "@/lib/supabase";
import apiClient from "@/lib/apiClient";
import { showToast } from "@/components/ui/UiFeedbackProvider";
import { AuroraBackground } from "@/components/ui/aurora-background";
import { BorderBeam } from "@/components/ui/border-beam";
import { CardSpotlight } from "@/components/ui/card-spotlight";
import GarminConnectModal from "@/components/GarminConnectModal";
import RouteMapPreview from "@/components/RouteMapPreview";
import OrgRequirementModal, { OrgReminderInfo } from "@/components/OrgRequirementModal";
import PersonalShareCardModal from "@/components/PersonalShareCardModal";
import PersonalReportModal from "@/components/PersonalReportModal";
import ClubPulsePanel from "@/components/community/ClubPulsePanel";
import { openAiOperationAssistant } from "@/components/web3/AiOperationAssistant";
import {
  Zap,
  Activity,
  Heart,
  Moon,
  BatteryCharging,
  RefreshCw,
  Trophy,
  ChevronRight,
  ChevronLeft,
  Clock,
  Loader2,
  Flame,
  Calendar,
  Target,
  Check,
  AlertTriangle,
  ShieldAlert,
  ArrowRight,
  Users,
  Sparkles,
  Mic,
  Maximize2,
  X,
} from "lucide-react";
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Bar,
  BarChart,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";

type DashboardModuleId =
  | "prescription"
  | "goals"
  | "readiness"
  | "week"
  | "club"
  | "activities";

const DASHBOARD_MODULES: ReadonlyArray<{
  id: DashboardModuleId;
  label: string;
  icon: string;
}> = [
  { id: "prescription", label: "今日处方", icon: "📅" },
  { id: "goals", label: "跑量目标", icon: "🎯" },
  { id: "readiness", label: "跑力生理", icon: "⚡" },
  { id: "week", label: "7日微周期", icon: "🗓️" },
  { id: "club", label: "跑团脉搏", icon: "🏆" },
  { id: "activities", label: "跑步记录", icon: "🏃" },
];

function computeCurrentWeekIndex(planData: any): number {
  if (!planData) return 1;
  if (planData.current_week_index) return planData.current_week_index;
  const weeks = planData.schedule_data?.weeks || [];
  if (!weeks.length) return 1;

  const now = new Date();
  const beijingTime = new Date(now.getTime() + (8 * 60 + now.getTimezoneOffset()) * 60000);
  const y = beijingTime.getFullYear();
  const m = String(beijingTime.getMonth() + 1).padStart(2, "0");
  const d = String(beijingTime.getDate()).padStart(2, "0");
  const todayStr = `${y}-${m}-${d}`;

  for (const w of weeks) {
    const days = w.days || [];
    if (days.some((day: any) => day.date === todayStr)) {
      return w.week_index || 1;
    }
    const dates = days.map((day: any) => day.date).filter(Boolean);
    if (dates.length && dates[0] <= todayStr && todayStr <= dates[dates.length - 1]) {
      return w.week_index || 1;
    }
  }
  return weeks[0]?.week_index || 1;
}

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [expandedTrackId, setExpandedTrackId] = useState<string | null>(null);
  const [dashboardData, setDashboardData] = useState<any>(null);
  const [scienceData, setScienceData] = useState<any>(null);
  const [garminModalOpen, setGarminModalOpen] = useState(false);
  const [modalBrand, setModalBrand] = useState<"garmin" | "coros">("garmin");
  const [shareCardModalOpen, setShareCardModalOpen] = useState(false);
  const [shareCardActivityId, setShareCardActivityId] = useState<string>("");

  // Training Plan & Coach Diagnosis states
  const [activePlan, setActivePlan] = useState<any>(null);
  const [hasHistoricalPlan, setHasHistoricalPlan] = useState(false);
  const [planWeekIdx, setPlanWeekIdx] = useState<number>(1);
  const [togglingDayKey, setTogglingDayKey] = useState<string | null>(null);
  const [coachReport, setCoachReport] = useState<any>(null);
  const [userRaces, setUserRaces] = useState<any[]>([]);

  // Running Club & Mentorship states
  const [myClubs, setMyClubs] = useState<any[]>([]);
  const [activeClub, setActiveClub] = useState<any>(null);
  const [clubMetrics, setClubMetrics] = useState<any>(null);
  const [clubLeaderboard, setClubLeaderboard] = useState<any[]>([]);
  const [clubFeed, setClubFeed] = useState<any[]>([]);
  const [mentorshipOverview, setMentorshipOverview] = useState<any>(null);
  const [clubTab, setClubTab] = useState<"leaderboard" | "feed">("leaderboard");

  // Month activities states
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(new Date().getMonth() + 1);
  const [monthActivities, setMonthActivities] = useState<any[]>([]);
  const [loadingMonthActs, setLoadingMonthActs] = useState<boolean>(false);
  const [showAllMonthActs, setShowAllMonthActs] = useState<boolean>(false);
  const [updatingExcludeId, setUpdatingExcludeId] = useState<string | null>(null);

  // Goal switcher ('week' | 'month' | 'year')
  const [activeGoalTab, setActiveGoalTab] = useState<"week" | "month" | "year">("week");

  // Grand Org field requirements reminder states
  const [userOrgs, setUserOrgs] = useState<any[]>([]);
  const [orgReminder, setOrgReminder] = useState<OrgReminderInfo | null>(null);
  const [showOrgReminderModal, setShowOrgReminderModal] = useState<boolean>(false);
  const [personalReportModalOpen, setPersonalReportModalOpen] = useState<boolean>(false);

  // Web 3.0 Onboarding Checklist & Hero Quick RPE states
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(false);
  const [quickRpeKey, setQuickRpeKey] = useState<string>("");
  const [pendingDashOpen, setPendingDashOpen] = useState<string | null>(null);
  const [activeModule, setActiveModule] = useState<DashboardModuleId | null>(null);

  useEffect(() => {
    if (!activeModule) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveModule(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [activeModule]);

  const handleModuleCardKeyDown = (
    e: React.KeyboardEvent<HTMLDivElement>,
    id: DashboardModuleId,
  ) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setActiveModule(id);
    }
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOnboardingDismissed(localStorage.getItem("rgm_onboarding_dismissed") === "1");
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncDashIntent = (hrefOverride?: string) => {
      const targetUrl = hrefOverride
        ? new URL(hrefOverride, window.location.origin)
        : new URL(window.location.href);
      if (targetUrl.pathname !== "/dashboard") return;
      const openParam = targetUrl.searchParams.get("open");
      if (openParam) {
        setPendingDashOpen(openParam);
      }
    };
    syncDashIntent();
    const onPop = () => syncDashIntent();
    const onNavIntent = (e: Event) => {
      const href = (e as CustomEvent)?.detail?.href;
      if (typeof href === "string") syncDashIntent(href);
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("rgm-nav-intent", onNavIntent);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("rgm-nav-intent", onNavIntent);
    };
  }, []);

  useEffect(() => {
    if (!pendingDashOpen || loading || !user?.id) return;
    const act = pendingDashOpen;
    setPendingDashOpen(null);
    if (act === "personal-report") {
      setPersonalReportModalOpen(true);
    } else if (act === "share-card") {
      setShareCardModalOpen(true);
    } else if (act === "bind-garmin") {
      setModalBrand("garmin");
      setGarminModalOpen(true);
    } else if (act === "bind-coros") {
      setModalBrand("coros");
      setGarminModalOpen(true);
    } else if (act === "sync-watch") {
      void handleSync();
    }
    if (typeof window !== "undefined" && window.location.search.includes("open=")) {
      window.history.replaceState(null, "", "/dashboard");
    }
  }, [pendingDashOpen, loading, user?.id]);

  function parseOrgReminder(orgs: any[]): OrgReminderInfo {
    if (!orgs || !orgs.length) return { hasReminder: false, type: "none" };

    const suspendedMemberships = orgs.filter(
      (o: any) => o.status === "expired" || o.status === "suspended" || o.is_suspended
    );
    if (suspendedMemberships.length > 0) {
      const firstOrg = suspendedMemberships[0];
      const missingLabels = (firstOrg.missing_fields || []).map((f: any) => f.label || f.field).join("、");
      return {
        hasReminder: true,
        type: "suspended",
        firstOrg,
        orgCount: suspendedMemberships.length,
        orgNames: suspendedMemberships.map((o: any) => o.name).join("、"),
        missingLabels,
        missingFields: firstOrg.missing_fields || [],
        remainingDays: 0,
        title: `⚠️ 【${firstOrg.name}】组织访问权限已被暂停`,
        confirmText: "立即前往补齐",
        cancelText: "稍后再说",
      };
    }

    const incompleteMemberships = orgs.filter(
      (o: any) => (o.missing_fields && o.missing_fields.length > 0) || o.status === "temporary"
    );
    if (incompleteMemberships.length > 0) {
      const firstOrg = incompleteMemberships[0];
      const missingLabels = (firstOrg.missing_fields || []).map((f: any) => f.label || f.field).join("、");
      const orgCount = incompleteMemberships.length;
      const orgNames = incompleteMemberships.map((o: any) => o.name).join("、");
      const remainingDays =
        firstOrg.days_remaining !== undefined && firstOrg.days_remaining !== null
          ? firstOrg.days_remaining
          : 14;

      return {
        hasReminder: true,
        type: "temporary",
        firstOrg,
        orgCount,
        orgNames,
        missingLabels,
        missingFields: firstOrg.missing_fields || [],
        remainingDays,
        title: `📋 【${firstOrg.name}】入队必填档案待完善`,
        confirmText: "立即前往补齐",
        cancelText: "稍后再说",
      };
    }

    return { hasReminder: false, type: "none" };
  }

  function handleGoToRequiredFields() {
    if (typeof window !== "undefined") {
      sessionStorage.setItem("auto_scroll_to_required_fields", "1");
    }
    router.push("/dashboard/profile?scroll_to_required=1");
  }

  function handlePreviewReminderModal() {
    const sampleReminder: OrgReminderInfo = {
      hasReminder: true,
      type: "temporary",
      firstOrg: userOrgs?.[0] || { name: "复旦戈" },
      missingLabels: "身份证号、紧急联系人及电话、班级/届别",
      missingFields: [
        { field: "class_name", label: "班级/届别" },
        { field: "id_card", label: "证件号码(身份证/护照)" },
        { field: "emergency_contact", label: "紧急联系人及电话" },
      ],
      remainingDays: 13,
      confirmText: "立即前往补齐",
      cancelText: "稍后再说",
    };
    setOrgReminder(sampleReminder);
    setShowOrgReminderModal(true);
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      const u = data?.session?.user;
      if (u) {
        setUser(u);
        loadDashboardData(u.id);
      } else {
        router.push("/login");
      }
    });
  }, [router]);

  async function loadClubHubData(club: any, uid: string) {
    if (!club?.id || !uid) return;
    setActiveClub(club);
    try {
      const [dashRes, lbRes, feedRes, mRes] = await Promise.all([
        apiClient.get(`/api/team/${club.id}/dashboard?user_id=${uid}`).catch(() => null),
        apiClient.get(`/api/team/${club.id}/leaderboard?user_id=${uid}`).catch(() => null),
        apiClient.get(`/api/team/${club.id}/feed?uid=${uid}&user_id=${uid}`).catch(() => null),
        apiClient.get(`/api/team/mentorship/overview?user_id=${uid}`).catch(() => null),
      ]);
      if (dashRes?.data?.metrics) setClubMetrics(dashRes.data.metrics);
      if (lbRes?.data?.leaderboard) setClubLeaderboard(lbRes.data.leaderboard);
      if (feedRes?.data?.feed) setClubFeed(feedRes.data.feed);
      if (mRes?.data) setMentorshipOverview(mRes.data);
    } catch (err) {
      console.warn("Load club hub error:", err);
    }
  }

  async function loadDashboardData(uid: string) {
    setLoading(true);
    try {
      const [dashRes, sciRes, planRes, coachRes, racesRes, clubsRes] = await Promise.all([
        apiClient.get(`/api/miniapp/dashboard/${uid}?viewer_uid=${encodeURIComponent(uid)}`),
        apiClient.get(`/api/science/metrics/${uid}`),
        apiClient.get(`/api/coach/plan/user/${uid}`).catch(() => null),
        apiClient.get(`/api/coach/latest/${uid}`).catch(() => null),
        apiClient.get(`/api/profile/${uid}/races`).catch(() => null),
        apiClient.get(`/api/team/my-clubs/${uid}`).catch(() => null),
      ]);
      setDashboardData(dashRes.data);
      setScienceData(sciRes.data);

      if (planRes?.data?.active_plan) {
        const ap = planRes.data.active_plan;
        setActivePlan(ap);
        setPlanWeekIdx(ap.current_week_index || computeCurrentWeekIndex(ap));
      } else {
        setActivePlan(null);
      }
      const pastPlansArr = Array.isArray(planRes?.data?.past_plans) ? planRes.data.past_plans : [];
      setHasHistoricalPlan(
        Boolean(
          planRes?.data?.active_plan ||
            planRes?.data?.ended_plan ||
            planRes?.data?.draft_plan ||
            pastPlansArr.length > 0
        )
      );
      if (coachRes?.data?.summary) {
        setCoachReport(coachRes.data);
      }
      if (racesRes?.data?.races) {
        setUserRaces(racesRes.data.races);
      }
      if (clubsRes?.data?.clubs && clubsRes.data.clubs.length > 0) {
        const clubs = clubsRes.data.clubs;
        setMyClubs(clubs);
        const savedClubId = typeof window !== "undefined" ? localStorage.getItem("rgm_active_club_id") : null;
        const chosen = clubs.find((c: any) => c.id === savedClubId) || clubs[0];
        loadClubHubData(chosen, uid);
      }

      const acts = dashRes.data?.current_month_activities || dashRes.data?.recent_activities || [];
      setMonthActivities(acts);
      if (dashRes.data?.current_month_info) {
        setSelectedYear(dashRes.data.current_month_info.year);
        setSelectedMonth(dashRes.data.current_month_info.month);
      }

      try {
        const orgRes = await apiClient.get(`/api/org/my-orgs/${uid}`);
        const orgs = orgRes.data?.organizations || [];
        setUserOrgs(orgs);
        const rem = parseOrgReminder(orgs);
        if (rem.hasReminder) {
          setOrgReminder(rem);
          const dismissed = typeof window !== "undefined" ? sessionStorage.getItem(`org_reminder_dismissed_${uid}`) : null;
          if (!dismissed) {
            setShowOrgReminderModal(true);
          }
        } else {
          setOrgReminder(null);
          setShowOrgReminderModal(false);
        }
      } catch (orgErr) {
        console.warn("Check org reminder error:", orgErr);
      }
    } catch (e) {
      console.error("Dashboard fetch error:", e);
    } finally {
      setLoading(false);
    }
  }

  async function handleSwitchMonth(offset: number) {
    let newMonth = selectedMonth + offset;
    let newYear = selectedYear;
    if (newMonth > 12) {
      newMonth = 1;
      newYear += 1;
    } else if (newMonth < 1) {
      newMonth = 12;
      newYear -= 1;
    }

    const now = new Date();
    const currentYear = dashboardData?.current_month_info?.year || now.getFullYear();
    const currentMonth = dashboardData?.current_month_info?.month || (now.getMonth() + 1);
    if (newYear > currentYear || (newYear === currentYear && newMonth > currentMonth)) {
      return;
    }

    setSelectedYear(newYear);
    setSelectedMonth(newMonth);
    setShowAllMonthActs(false);
    if (!user?.id) return;
    setLoadingMonthActs(true);
    try {
      const res = await apiClient.get(`/api/miniapp/activities/month/${user.id}?year=${newYear}&month=${newMonth}&viewer_uid=${encodeURIComponent(user.id)}`);
      setMonthActivities(res.data?.activities || []);
    } catch (e) {
      console.error("Fetch month activities error:", e);
    } finally {
      setLoadingMonthActs(false);
    }
  }

  async function handleResetToCurrentMonth() {
    const currentYear = dashboardData?.current_month_info?.year || new Date().getFullYear();
    const currentMonth = dashboardData?.current_month_info?.month || (new Date().getMonth() + 1);
    if (selectedYear === currentYear && selectedMonth === currentMonth) return;
    setSelectedYear(currentYear);
    setSelectedMonth(currentMonth);
    setMonthActivities(dashboardData?.current_month_activities || dashboardData?.recent_activities || []);
  }

  const syncAbortRef = useRef(false);
  useEffect(() => {
    return () => {
      syncAbortRef.current = true;
    };
  }, []);

  async function handleSync() {
    if (!user) return;
    const hasGarmin = Boolean(dashboardData?.user?.garmin_connected);
    const hasCoros = Boolean(dashboardData?.user?.coros_connected);
    if (!hasGarmin && !hasCoros) {
      setModalBrand("garmin");
      setGarminModalOpen(true);
      return;
    }

    syncAbortRef.current = false;
    setSyncing(true);
    try {
      const res = await apiClient.post("/api/sync/trigger", {
        uid: user.id,
        async_mode: true,
      });
      let finalData = res.data;
      if (finalData?.async_mode) {
        const startedAt = Date.now();
        while (!syncAbortRef.current && Date.now() - startedAt < 120000) {
          await new Promise((r) => setTimeout(r, 2000));
          if (syncAbortRef.current) break;
          const stRes = await apiClient.get(`/api/sync/status/${user.id}`);
          const st = stRes.data;
          if (!st || st.status === "idle" || st.status === "done" || st.status === "failed") {
            finalData = st?.detail || st;
            break;
          }
        }
      }
      if (!syncAbortRef.current) {
        if (finalData?.success === false) {
          showToast("同步提示: " + (finalData?.error || "设备连接中，请稍后再试"));
        } else {
          const cnt = Number(finalData?.synced_activities ?? finalData?.synced_count ?? 0);
          showToast(cnt > 0 ? `同步完成，新增 ${cnt} 条跑步记录` : "同步完成，数据已是最新");
        }
        await loadDashboardData(user.id);
      }
    } catch (e) {
      console.error("Sync error:", e);
    } finally {
      if (!syncAbortRef.current) {
        setSyncing(false);
      }
    }
  }

  const [togglingWorkout, setTogglingWorkout] = useState(false);

  const WEB_FEELING_TAGS = [
    "🤩 状态极佳",
    "😊 轻松舒适",
    "💪 正常发挥",
    "😮‍💨 略感吃力",
    "🥵 疲惫掉速",
    "🦵 肌肉酸紧",
  ];
  const [checkinLogModalOpen, setCheckinLogModalOpen] = useState(false);
  const [savingCheckinLog, setSavingCheckinLog] = useState(false);
  const [checkinFeelingTag, setCheckinFeelingTag] = useState("");
  const [checkinRpe, setCheckinRpe] = useState<number | null>(null);
  const [checkinNotes, setCheckinNotes] = useState("");
  const [checkinWorkoutPhotos, setCheckinWorkoutPhotos] = useState<string[]>([]);
  const [checkinNewPhotosBase64, setCheckinNewPhotosBase64] = useState<string[]>([]);

  function openCheckinLogModal(twData?: any) {
    const tw = twData || todayWorkout;
    if (!tw) return;
    setCheckinFeelingTag(tw.feeling_tag || "");
    setCheckinRpe(tw.rpe != null ? Number(tw.rpe) : null);
    setCheckinNotes(tw.athlete_notes || "");
    setCheckinWorkoutPhotos(
      Array.isArray(tw.workout_photos)
        ? [...tw.workout_photos]
        : tw.photo_url
        ? [tw.photo_url]
        : []
    );
    setCheckinNewPhotosBase64([]);
    setCheckinLogModalOpen(true);
  }

  function handleWebPhotoUploadChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const currentTotal = checkinWorkoutPhotos.length + checkinNewPhotosBase64.length;
    const remain = Math.max(0, 3 - currentTotal);
    files.slice(0, remain).forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 1280;
          let w = img.width;
          let h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w > h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(img, 0, 0, w, h);
            const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
            setCheckinNewPhotosBase64((prev) => [...prev, dataUrl]);
          }
        };
        if (typeof reader.result === "string") {
          img.src = reader.result;
        }
      };
      reader.readAsDataURL(file);
    });
    e.target.value = "";
  }

  async function handleSaveWebCheckinLog() {
    const tw = todayWorkout;
    if (!tw || !tw.plan_id || !user?.id) return;
    setSavingCheckinLog(true);
    try {
      const res = await apiClient.patch(`/api/coach/plan/${tw.plan_id}/workout`, {
        week_index: tw.week_index,
        day_index: tw.day_index,
        completed: true,
        feeling_tag: checkinFeelingTag,
        rpe: checkinRpe,
        athlete_notes: checkinNotes,
        workout_photos: checkinWorkoutPhotos,
        new_photos_base64: checkinNewPhotosBase64,
        operator_uid: user.id,
      });
      if (res.data?.success) {
        setCheckinLogModalOpen(false);
        await loadDashboardData(user.id);
      }
    } catch (err) {
      console.error("Failed to save checkin log:", err);
      showToast("保存感受与照片失败，请重试");
    } finally {
      setSavingCheckinLog(false);
    }
  }

  async function handleToggleTodayWorkout() {
    const tw = todayWorkout;
    if (!tw || !tw.plan_id || !user?.id) return;
    setTogglingWorkout(true);
    try {
      const newCompleted = !tw.completed;
      const res = await apiClient.patch(`/api/coach/plan/${tw.plan_id}/workout`, {
        week_index: tw.week_index,
        day_index: tw.day_index,
        completed: newCompleted,
        operator_uid: user.id,
      });
      if (res.data?.success) {
        await loadDashboardData(user.id);
        if (newCompleted) {
          openCheckinLogModal({ ...tw, completed: true });
        }
      }
    } catch (err) {
      console.error("Failed to toggle today workout:", err);
    } finally {
      setTogglingWorkout(false);
    }
  }

  async function handleTogglePlanDayWorkout(weekIndex: number, dayIndex: number, currentCompleted: boolean) {
    if (!activePlan?.id || !user?.id) return;
    const key = `${weekIndex}-${dayIndex}`;
    setTogglingDayKey(key);
    try {
      const res = await apiClient.patch(`/api/coach/plan/${activePlan.id}/workout`, {
        week_index: weekIndex,
        day_index: dayIndex,
        completed: !currentCompleted,
        operator_uid: user.id,
      });
      if (res.data?.success && res.data?.plan) {
        setActivePlan(res.data.plan);
        const dashRes = await apiClient.get(`/api/miniapp/dashboard/${user.id}?viewer_uid=${encodeURIComponent(user.id)}`).catch(() => null);
        if (dashRes?.data) setDashboardData(dashRes.data);
      }
    } catch (err) {
      console.error("Failed to toggle plan day workout:", err);
    } finally {
      setTogglingDayKey(null);
    }
  }

  async function handleToggleFeedLike(activityId: string) {
    if (!user?.id) return;
    try {
      const res = await apiClient.post(`/api/team/activities/${activityId}/like`, {
        user_id: user.id,
      });
      setClubFeed((prev) =>
        prev.map((item) =>
          item.id === activityId
            ? {
                ...item,
                has_liked: res.data.liked,
                likes_count: res.data.likes_count,
                likers: Array.isArray(res.data.likers) ? res.data.likers : item.likers || [],
              }
            : item
        )
      );
    } catch (e) {
      console.error("Feed like error:", e);
    }
  }

  async function handleUpdateExcludeMode(actId: string, mode: "normal" | "ignore_vdot" | "excluded") {
    if (!user?.id) return;
    setUpdatingExcludeId(actId);
    try {
      const res = await apiClient.post(`/api/science/activities/${actId}/exclude-mode`, {
        user_id: user.id,
        exclude_mode: mode,
      });
      if (res.data?.success) {
        setMonthActivities((prev) =>
          prev.map((a) => (a.id === actId ? { ...a, exclude_mode: mode } : a))
        );
        await loadDashboardData(user.id);
      }
    } catch (err) {
      console.error("Failed to update exclude_mode:", err);
    } finally {
      setUpdatingExcludeId(null);
    }
  }

  const ctlHistory = scienceData?.ctl_atl_tsb_history || [];
  const monthlyTrend = dashboardData?.monthly_trend?.trend || [];
  const yearlyStats = dashboardData?.yearly_stats || {};
  const todayHealth = dashboardData?.today_health || {};
  const weeklyProgress = dashboardData?.weekly_progress || {};
  const todayWorkout = dashboardData?.today_workout || weeklyProgress?.today_workout;
  const effectiveVdot = scienceData?.canova_matrix?.effective_vdot ?? scienceData?.vdot ?? "—";
  const statusLabel = dashboardData?.fitness_form?.status_label || scienceData?.current_tsb_badge?.label || "训练中";
  const statusColor = dashboardData?.fitness_form?.status_color || scienceData?.current_tsb_badge?.color || "#38bdf8";

  // Active week in training plan
  const planWeeks = activePlan?.schedule_data?.weeks || [];
  const currentActiveWeek =
    planWeeks.find((w: any) => w.week_index === planWeekIdx) || planWeeks[0] || null;
  const defaultPlanWeekIdx = activePlan ? computeCurrentWeekIndex(activePlan) : 1;

  // Upcoming race countdown
  const upcomingRace = userRaces.find(
    (r: any) => r.status !== "completed" && !r.is_completed && !r.is_past
  );
  const myClubRankItem = clubLeaderboard.find((r: any) => r.user_id === user?.id);

  const currentYearNow = dashboardData?.current_month_info?.year || new Date().getFullYear();
  const currentMonthNow = dashboardData?.current_month_info?.month || (new Date().getMonth() + 1);
  const isViewingCurrentMonth = selectedYear === currentYearNow && selectedMonth === currentMonthNow;
  const displayedMonthActivities = showAllMonthActs ? monthActivities : monthActivities.slice(0, 4);

  const totalMonthKm = Math.round(monthActivities.reduce((acc, a) => acc + (Number(a.distance_km) || 0), 0) * 10) / 10;
  const totalMonthTrimp = Math.round(monthActivities.reduce((acc, a) => acc + (Number(a.trimp) || 0), 0));
  const runsWithPace = monthActivities.filter((a) => (a.moving_time_seconds || 0) > 0 && (a.distance_km || 0) > 0);
  let avgMonthPaceStr = "—";
  if (runsWithPace.length > 0) {
    const totalSec = runsWithPace.reduce((acc, a) => acc + (a.moving_time_seconds || 0), 0);
    const totalKm = runsWithPace.reduce((acc, a) => acc + (a.distance_km || 0), 0);
    if (totalKm > 0) {
      const secPerKm = Math.round(totalSec / totalKm);
      const pm = Math.floor(secPerKm / 60);
      const ps = secPerKm % 60;
      avgMonthPaceStr = `${pm}:${ps < 10 ? "0" : ""}${ps} /km`;
    }
  }

  function formatActivityTime(timeStr?: string) {
    if (!timeStr) return "—";
    try {
      const clean = timeStr.replace(" ", "T");
      const d = new Date(clean);
      if (isNaN(d.getTime())) return timeStr.slice(0, 16).replace("T", " ");
      const days = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
      const m = d.getMonth() + 1;
      const date = d.getDate();
      const hours = String(d.getHours()).padStart(2, "0");
      const mins = String(d.getMinutes()).padStart(2, "0");
      const dayName = days[d.getDay()];
      return `${m}月${date}日 ${hours}:${mins} ${dayName}`;
    } catch {
      return timeStr.slice(0, 16).replace("T", " ");
    }
  }

  function formatDurationSeconds(seconds?: number) {
    if (!seconds || seconds <= 0) return "—";
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) {
      return `${h}h ${String(m).padStart(2, "0")}m`;
    }
    return `${m}m ${String(s).padStart(2, "0")}s`;
  }

  const activeModuleMeta = DASHBOARD_MODULES.find((m) => m.id === activeModule) || null;
  const activeTodayTitle = todayWorkout?.title || "今日暂无专属课表";
  const activeGoalCardClass =
    "h-[248px] max-md:h-auto max-md:min-h-[220px] rounded-[22px] bg-[var(--rgm-card)] border border-[var(--rgm-border)] cursor-pointer text-left transition motion-reduce:transition-none hover:border-[#FC4C02]/45 hover:shadow-lg min-w-0";
  const activeGoalCardContentClass =
    "flex flex-col justify-between p-4 sm:p-5 h-full min-w-0";

  return (
    <AuroraBackground variant="dashboard" className="min-h-screen">
      <Navbar />

      <div className="rgm-web3-page relative z-10">
      <main className="rgm-page-container py-4 space-y-4">
        {/* ── 顶部精简全息指挥栏（单屏高密紧凑布局） ── */}
        <section className="rgm-bento-card rounded-[20px] px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0 flex-1 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 flex-wrap">
            <h1 className="text-lg sm:text-xl font-black leading-tight tracking-normal break-words text-[var(--rgm-text)] shrink-0">
              {dashboardData?.user?.display_name ? `你好，${dashboardData.user.display_name}` : "跑步控制台"}
            </h1>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border shrink-0 bg-emerald-500/15 border-emerald-500/30 text-emerald-300">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                {statusLabel} · TSB{" "}
                {(scienceData?.current_tsb ?? dashboardData?.fitness_form?.tsb ?? 0) > 0
                  ? `+${scienceData?.current_tsb ?? dashboardData?.fitness_form?.tsb ?? 0}`
                  : scienceData?.current_tsb ?? dashboardData?.fitness_form?.tsb ?? 0}
              </span>
              {upcomingRace && (
                <Link
                  href="/dashboard/coach?tab=report"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-500/15 border border-purple-500/30 text-purple-300 hover:bg-purple-500/25 transition max-w-[260px] truncate"
                >
                  🏁 <span className="truncate">{upcomingRace.name}</span>
                  {upcomingRace.days_until != null && <span className="shrink-0">· {upcomingRace.days_until}天后</span>}
                </Link>
              )}
              {activeClub && (
                <Link
                  href="/dashboard/team"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 border border-amber-500/30 text-amber-300 hover:bg-amber-500/25 transition shrink-0"
                >
                  🏆 {activeClub.name}
                  {myClubRankItem && <span>· #{myClubRankItem.rank}</span>}
                </Link>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {dashboardData?.user?.garmin_connected &&
              (dashboardData?.user?.garmin_needs_reauth ? (
                <button
                  type="button"
                  onClick={() => {
                    setModalBrand("garmin");
                    setGarminModalOpen(true);
                  }}
                  className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/15 border border-amber-500/40 text-amber-400 hover:bg-amber-500/25 transition cursor-pointer"
                >
                  ⚠️ Garmin 需重新验证
                </button>
              ) : (
                <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/15 border border-emerald-500/25 text-emerald-300">
                  ⌚ Garmin 已同步
                </span>
              ))}
            {dashboardData?.user?.coros_connected &&
              (dashboardData?.user?.coros_needs_reauth ? (
                <button
                  type="button"
                  onClick={() => {
                    setModalBrand("coros");
                    setGarminModalOpen(true);
                  }}
                  className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/15 border border-amber-500/40 text-amber-400 hover:bg-amber-500/25 transition cursor-pointer"
                >
                  ⚠️ COROS 需重新验证
                </button>
              ) : (
                <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-500/15 border border-indigo-500/25 text-indigo-300">
                  ⌚ COROS 已同步
                </span>
              ))}
            {userOrgs?.some((o) => o.role === "owner" || o.role === "admin") && (
              <button
                onClick={handlePreviewReminderModal}
                title="管理员测试：预览未完善信息队员打开看板时所见的弹窗"
                className="p-1.5 rounded-xl text-xs font-semibold bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 text-amber-300 transition"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              onClick={() => setPersonalReportModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text)] hover:border-[#FC4C02]/40 transition cursor-pointer shadow-sm"
            >
              <span>📊 个人周报/月报</span>
            </button>
            {dashboardData?.user?.garmin_connected || dashboardData?.user?.coros_connected ? (
              <button
                onClick={handleSync}
                disabled={syncing}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-gradient-to-br from-[#FC4C02] to-[#EA580C] text-white hover:opacity-95 transition active:scale-95 shadow-lg shadow-[#FC4C02]/30"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
                {syncing ? "正在同步..." : "同步手表数据"}
              </button>
            ) : (
              <button
                onClick={() => {
                  setModalBrand("garmin");
                  setGarminModalOpen(true);
                }}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-gradient-to-br from-[#FC4C02] to-[#EA580C] text-white hover:opacity-95 transition active:scale-95 shadow-lg shadow-[#FC4C02]/30"
              >
                <Zap className="w-3.5 h-3.5" />
                绑定运动手表 ›
              </button>
            )}
          </div>
        </section>

        {/* ── 大组织必填资料待完善提醒 (若有) ── */}
        {orgReminder?.hasReminder && (
          <div
            onClick={handleGoToRequiredFields}
            className={`px-4 py-3 rounded-2xl border cursor-pointer transition flex items-center justify-between gap-3 ${
              orgReminder.type === "suspended"
                ? "bg-rose-500/10 border-rose-500/40 hover:border-rose-500/60"
                : "bg-amber-500/10 border-amber-500/40 hover:border-amber-500/60"
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              {orgReminder.type === "suspended" ? (
                <ShieldAlert className="w-4 h-4 text-rose-400 flex-shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0" />
              )}
              <div className="min-w-0 text-xs">
                <span className={`font-bold ${orgReminder.type === "suspended" ? "text-rose-300" : "text-amber-300"}`}>
                  {orgReminder.type === "suspended"
                    ? `【${orgReminder.firstOrg?.name}】访问已暂停`
                    : `【${orgReminder.firstOrg?.name}】入队档案待完善`}
                </span>
                {orgReminder.remainingDays !== undefined && orgReminder.remainingDays !== null && (
                  <span className="ml-2 text-amber-300/80">剩余 {orgReminder.remainingDays} 天</span>
                )}
                {orgReminder.missingLabels && (
                  <span className="ml-2 text-zinc-400 hidden sm:inline">缺：{orgReminder.missingLabels}</span>
                )}
              </div>
            </div>
            <span className="flex items-center gap-1 text-xs font-bold text-amber-400 flex-shrink-0">
              去补齐 <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </div>
        )}

        {/* ── Web 3.0 W10.1 新手 4 步激活清单（全完成或手动收起后隐藏） ── */}
        {!loading &&
          !onboardingDismissed &&
          (!(dashboardData?.user?.garmin_connected || dashboardData?.user?.coros_connected) ||
            !(activePlan || hasHistoricalPlan) ||
            myClubs.length === 0) && (() => {
            const watchDone = Boolean(
              dashboardData?.user?.garmin_connected || dashboardData?.user?.coros_connected
            );
            const planDone = Boolean(activePlan || hasHistoricalPlan);
            const clubDone = myClubs.length > 0;
            const nextStep = !watchDone
              ? {
                  label: "② 绑定运动手表",
                  onClick: () => {
                    setModalBrand("garmin");
                    setGarminModalOpen(true);
                  },
                }
              : !planDone
              ? { label: "③ 生成 Canova 课表", href: "/dashboard/coach" }
              : { label: "④ 加入或自建跑团", href: "/dashboard/team" };
            const steps = [
              { label: "登录账号", done: true },
              { label: "绑定手表", done: watchDone },
              { label: "生成周期课表", done: planDone },
              { label: "加入跑团", done: clubDone },
            ];
            return (
              <div className="rounded-2xl bg-[var(--rgm-brand-tint)] border border-[#FC4C02]/35 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-2 flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs sm:text-sm font-black text-[var(--rgm-text)]">
                      新手 4 步激活清单（完成后自动隐藏）
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[#FC4C02]/15 text-[#FC4C02] text-[10px] font-bold">
                      {[true, watchDone, planDone, clubDone].filter(Boolean).length} / 4 已就绪
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 sm:gap-5">
                    {steps.map((st, idx) => (
                      <div key={st.label} className="flex items-center gap-1.5 text-xs font-bold">
                        <span
                          className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black border ${
                            st.done
                              ? "bg-emerald-500 text-white border-emerald-500"
                              : "bg-[var(--rgm-card)] text-[#FC4C02] border-[#FC4C02]"
                          }`}
                        >
                          {st.done ? "✓" : idx + 1}
                        </span>
                        <span className={st.done ? "text-emerald-500" : "text-[var(--rgm-text)]"}>
                          {st.label}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={() => openAiOperationAssistant()}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[var(--rgm-card)] border border-[#FC4C02]/35 text-xs font-bold text-[#FC4C02] hover:bg-[#FC4C02] hover:text-white transition cursor-pointer"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    <span>语音问 AI 向导</span>
                  </button>
                  {"href" in nextStep && nextStep.href ? (
                    <Link
                      href={nextStep.href}
                      className="px-3.5 py-2 rounded-xl bg-[#FC4C02] hover:bg-orange-600 text-white text-xs font-bold transition shadow-md shadow-[#FC4C02]/20"
                    >
                      下一步：{nextStep.label} ›
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={nextStep.onClick}
                      className="px-3.5 py-2 rounded-xl bg-[#FC4C02] hover:bg-orange-600 text-white text-xs font-bold transition shadow-md shadow-[#FC4C02]/20 cursor-pointer"
                    >
                      下一步：{nextStep.label} ›
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setOnboardingDismissed(true);
                      if (typeof window !== "undefined") {
                        localStorage.setItem("rgm_onboarding_dismissed", "1");
                      }
                    }}
                    className="px-2.5 py-2 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-[11px] font-semibold text-[var(--rgm-text-muted)] hover:text-[var(--rgm-text)] transition cursor-pointer"
                  >
                    收起
                  </button>
                </div>
              </div>
            );
          })()}

        {/* ══════════════════════════════════════════════════════════════════════════
            Web 3.0 单屏定格 6 板块 Bento 总览（固定尺寸与坐标，点击任意板块展开详情弹层）
           ══════════════════════════════════════════════════════════════════════════ */}
        <section
          aria-label="首页工作台六大板块总览"
          className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4"
        >
          {/* 1. 今日核心处方 */}
          <CardSpotlight
            role="button"
            tabIndex={0}
            onClick={() => setActiveModule("prescription")}
            onKeyDown={(e) => handleModuleCardKeyDown(e, "prescription")}
            className={`${activeGoalCardClass} rgm-hero-prescription`}
            contentClassName={activeGoalCardContentClass}
            radius={360}
            color="rgba(252, 76, 2, 0.22)"
            lightColor="rgba(252, 76, 2, 0.17)"
            borderColor="rgba(252, 76, 2, 0.82)"
          >
            <BorderBeam
              size={220}
              duration={11}
              borderWidth={1.5}
              colorFrom="#FC4C02"
              colorTo="#fb923c"
            />
            <div className="relative z-10 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#FC4C02]/15 text-[#FC4C02] shrink-0">
                  📅 今日核心处方
                </span>
                {todayWorkout?.completed && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-500 shrink-0">
                    ✓ 已打卡
                  </span>
                )}
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                展开详情 <Maximize2 className="w-3.5 h-3.5" />
              </span>
            </div>

            <div className="relative z-10 flex items-end justify-between gap-3 min-w-0">
              <div className="min-w-0 flex-1 space-y-1.5">
                <h2 className="text-base sm:text-lg font-black text-[var(--rgm-text)] truncate">
                  {activeTodayTitle}
                </h2>
                <p className="text-xs text-[var(--rgm-text-2)] line-clamp-2 leading-relaxed">
                  {todayWorkout
                    ? todayWorkout.description ||
                      coachReport?.summary ||
                      `目标配速 ${todayWorkout.target_pace || "按体感有氧巡航"} · 心率 ${todayWorkout.target_hr_zone || "Zone 2-3"}`
                    : coachReport?.summary ||
                      "按目标赛事或体能维持一键生成 Canova 周期化训练计划"}
                </p>
              </div>
              {todayWorkout && todayWorkout.workout_type !== "rest" && (
                <div className="text-right shrink-0 tabular-nums">
                  <div className="text-3xl font-black text-[#FC4C02] leading-none">
                    {todayWorkout.distance_km || 0}
                  </div>
                  <div className="text-[10px] font-bold text-[var(--rgm-text-muted)] mt-1">
                    TARGET KM
                  </div>
                </div>
              )}
            </div>

            <div className="relative z-10 flex items-center justify-between gap-2 pt-2 border-t border-[var(--rgm-divider)] text-[11px]">
              <span className="text-[var(--rgm-text-muted)] truncate">
                {todayWorkout
                  ? "点击展开打卡、RPE 体感反馈与 AI 调课"
                  : "点击查看专项诊断或生成周期课表"}
              </span>
              <Link
                href="/dashboard/coach"
                onClick={(e) => e.stopPropagation()}
                className="font-bold text-[#FC4C02] hover:underline shrink-0"
              >
                {todayWorkout ? "调课 ›" : "去生成 ›"}
              </Link>
            </div>
          </CardSpotlight>

          {/* 2. 周期跑量与备赛目标 */}
          <CardSpotlight
            role="button"
            tabIndex={0}
            onClick={() => setActiveModule("goals")}
            onKeyDown={(e) => handleModuleCardKeyDown(e, "goals")}
            className={`${activeGoalCardClass} rgm-bento-card`}
            contentClassName={activeGoalCardContentClass}
            radius={340}
            color="rgba(252, 76, 2, 0.20)"
            lightColor="rgba(252, 76, 2, 0.16)"
            borderColor="rgba(252, 76, 2, 0.78)"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-black text-[var(--rgm-text)] truncate">
                🎯 周期跑量与备赛目标
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                展开详情 <Maximize2 className="w-3.5 h-3.5" />
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {[
                {
                  label: "本周目标",
                  cur: Number(weeklyProgress.current_week_km ?? 0),
                  tgt: Number(weeklyProgress.target_week_km ?? 0),
                  pct: Number(weeklyProgress.progress_pct ?? 0),
                  color: "#FC4C02",
                },
                {
                  label: `${currentMonthNow}月目标`,
                  cur: Number(dashboardData?.progress?.current_month_km ?? 0),
                  tgt: Number(dashboardData?.progress?.target_month_km ?? 0),
                  pct: Number(dashboardData?.progress?.progress_pct ?? 0),
                  color: "#10B981",
                },
                {
                  label: "全年目标",
                  cur: Math.round(Number(yearlyStats.total_km ?? 0)),
                  tgt: Math.round(Number(yearlyStats.target_year_km ?? 0)),
                  pct: Number(yearlyStats.progress_pct ?? 0),
                  color: "#38BDF8",
                },
              ].map((ring) => {
                const r = 21;
                const circ = 2 * Math.PI * r;
                const dash = circ * Math.min(1, Math.max(0, ring.pct / 100));
                return (
                  <div
                    key={ring.label}
                    className="flex flex-col items-center text-center p-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]"
                  >
                    <div className="relative w-[56px] h-[56px] flex items-center justify-center">
                      <svg width="56" height="56" viewBox="0 0 56 56" className="-rotate-90">
                        <circle
                          cx="28"
                          cy="28"
                          r={r}
                          fill="none"
                          stroke="var(--rgm-card-3)"
                          strokeWidth="5"
                        />
                        <circle
                          cx="28"
                          cy="28"
                          r={r}
                          fill="none"
                          stroke={ring.color}
                          strokeWidth="5"
                          strokeLinecap="round"
                          strokeDasharray={`${dash} ${circ}`}
                        />
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center tabular-nums">
                        <span className="text-[10px] font-black text-[var(--rgm-text)] leading-none">
                          {ring.cur}
                        </span>
                        <span className="text-[8px] text-[var(--rgm-text-muted)] mt-0.5">
                          /{ring.tgt}
                        </span>
                      </div>
                    </div>
                    <span className="text-[10px] font-bold text-[var(--rgm-text-2)] mt-1 truncate w-full">
                      {ring.label}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[11px] tabular-nums">
              <span className="text-[var(--rgm-text-2)] truncate">
                {upcomingRace
                  ? `🏁 ${upcomingRace.name}`
                  : `本周已跑 ${weeklyProgress.current_week_km ?? 0}km · 剩 ${weeklyProgress.remaining_km ?? 0}km`}
              </span>
              <span className="font-black text-[#FC4C02] shrink-0">
                {upcomingRace?.days_until != null
                  ? `D-${upcomingRace.days_until}`
                  : `日均 ${weeklyProgress.daily_required_km ?? 0}km`}
              </span>
            </div>
          </CardSpotlight>

          {/* 3. 跑力罗盘与生理恢复 */}
          <CardSpotlight
            role="button"
            tabIndex={0}
            onClick={() => setActiveModule("readiness")}
            onKeyDown={(e) => handleModuleCardKeyDown(e, "readiness")}
            className={`${activeGoalCardClass} rgm-bento-card`}
            contentClassName={activeGoalCardContentClass}
            radius={340}
            color="rgba(56, 189, 248, 0.22)"
            lightColor="rgba(14, 165, 233, 0.16)"
            borderColor="rgba(14, 165, 233, 0.78)"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-sm sm:text-base font-black text-[var(--rgm-text)] truncate">
                  ⚡ 跑力与生理恢复
                </h2>
                {scienceData?.canova_matrix?.runner_type_label && (
                  <span className="px-2 py-0.5 rounded-full bg-[var(--rgm-blue-tint)] text-sky-500 text-[10px] font-bold truncate max-w-[100px]">
                    {scienceData.canova_matrix.runner_type_label}
                  </span>
                )}
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                展开详情 <Maximize2 className="w-3.5 h-3.5" />
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
              <div className="min-w-0">
                <div className="text-[10px] font-extrabold text-[#FC4C02] tracking-wider">
                  EFFECTIVE VDOT
                </div>
                <div className="text-[11px] text-[var(--rgm-text-muted)] truncate mt-0.5">
                  全马预测 {scienceData?.race_predictions?.marathon || "—"} · 半马{" "}
                  {scienceData?.race_predictions?.half_marathon || "—"}
                </div>
              </div>
              <div className="text-3xl font-black tabular-nums text-[var(--rgm-text)] leading-none shrink-0">
                {effectiveVdot}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 tabular-nums">
              <div className="rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] px-2.5 py-2">
                <div className="text-[10px] text-[var(--rgm-text-muted)] truncate">🔋 电量</div>
                <div className="text-sm font-black text-amber-500 mt-0.5">
                  {todayHealth?.body_battery_max != null ? `${todayHealth.body_battery_max}%` : "—"}
                </div>
              </div>
              <div className="rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] px-2.5 py-2">
                <div className="text-[10px] text-[var(--rgm-text-muted)] truncate">💓 HRV</div>
                <div className="text-sm font-black text-sky-500 mt-0.5">
                  {todayHealth?.hrv_ms != null ? `${todayHealth.hrv_ms}ms` : "—"}
                </div>
              </div>
              <div className="rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] px-2.5 py-2">
                <div className="text-[10px] text-[var(--rgm-text-muted)] truncate">❤️ 静息</div>
                <div className="text-sm font-black text-rose-500 mt-0.5">
                  {todayHealth?.resting_heart_rate != null ? `${todayHealth.resting_heart_rate}` : "—"}
                </div>
              </div>
            </div>

            {(dashboardData?.user?.garmin_needs_reauth || dashboardData?.user?.coros_needs_reauth) && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setModalBrand(dashboardData?.user?.garmin_needs_reauth ? "garmin" : "coros");
                  setGarminModalOpen(true);
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-[11px] font-bold text-amber-400 hover:bg-amber-500/15 transition truncate"
              >
                ⚠️ {dashboardData?.user?.garmin_needs_reauth ? "佳明" : "高驰"}同步已中断，点击重新验证手表 ›
              </button>
            )}

            <div className="flex items-center justify-between text-[11px] font-bold text-[var(--rgm-text-2)] tabular-nums">
              <span>CTL {scienceData?.current_ctl ?? 0}</span>
              <span>ATL {scienceData?.current_atl ?? 0}</span>
              <span className="text-emerald-500">
                TSB{" "}
                {(scienceData?.current_tsb ?? 0) > 0
                  ? `+${scienceData?.current_tsb ?? 0}`
                  : scienceData?.current_tsb ?? 0}
              </span>
            </div>
          </CardSpotlight>

          {/* 4. 本周 7 日微周期 */}
          <CardSpotlight
            role="button"
            tabIndex={0}
            onClick={() => setActiveModule("week")}
            onKeyDown={(e) => handleModuleCardKeyDown(e, "week")}
            className={`${activeGoalCardClass} rgm-bento-card`}
            contentClassName={activeGoalCardContentClass}
            radius={340}
            color="rgba(252, 76, 2, 0.20)"
            lightColor="rgba(252, 76, 2, 0.16)"
            borderColor="rgba(252, 76, 2, 0.76)"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-sm sm:text-base font-black text-[var(--rgm-text)] truncate">
                  🗓️ 本周 7 日微周期
                </h2>
                {currentActiveWeek && (
                  <span className="px-2 py-0.5 rounded-full bg-[var(--rgm-brand-tint)] text-[#FC4C02] text-[10px] font-bold shrink-0">
                    W{planWeekIdx}/{planWeeks.length}
                  </span>
                )}
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                展开详情 <Maximize2 className="w-3.5 h-3.5" />
              </span>
            </div>

            {currentActiveWeek ? (
              <>
                <div className="grid grid-cols-7 gap-1.5">
                  {(currentActiveWeek.days || []).slice(0, 7).map((day: any, idx: number) => {
                    const isRest = day.workout_type === "rest" || Number(day.distance_km || 0) <= 0;
                    const isToday = Boolean(todayWorkout?.date && day.date === todayWorkout.date);
                    const isDone = Boolean(day.completed);
                    return (
                      <div
                        key={idx}
                        className={`rounded-xl py-2 px-1 flex flex-col items-center justify-between text-center border ${
                          isToday
                            ? "border-[#FC4C02] bg-[var(--rgm-brand-tint)]"
                            : isDone
                            ? "border-emerald-500/35 bg-[var(--rgm-green-tint)]"
                            : "border-[var(--rgm-border)] bg-[var(--rgm-card-2)]"
                        }`}
                      >
                        <span
                          className={`text-[10px] font-bold ${
                            isToday ? "text-[#FC4C02]" : "text-[var(--rgm-text-muted)]"
                          }`}
                        >
                          {String(day.day_of_week || "").replace("星期", "").replace("周", "") || `D${idx + 1}`}
                        </span>
                        <span className="text-xs font-black tabular-nums text-[var(--rgm-text)] my-1.5">
                          {isRest ? "休" : `${day.distance_km}k`}
                        </span>
                        <span
                          className={`w-2 h-2 rounded-full ${
                            isDone
                              ? "bg-emerald-500"
                              : isToday
                              ? "bg-[#FC4C02]"
                              : "bg-[var(--rgm-border)]"
                          }`}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between text-[11px] tabular-nums pt-2 border-t border-[var(--rgm-divider)]">
                  <span className="text-[var(--rgm-text-2)] truncate">
                    {currentActiveWeek.week_title || "本周训练计划"}
                  </span>
                  <span className="font-bold text-emerald-500 shrink-0">
                    {currentActiveWeek.actual_mileage_km || 0}/{currentActiveWeek.weekly_mileage_km || 0} km (
                    {currentActiveWeek.compliance_rate || 0}%)
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-black text-[var(--rgm-text)]">暂未生成周期课表</div>
                    <div className="text-xs text-[var(--rgm-text-muted)] mt-1 line-clamp-2">
                      生成 Canova 周期课表后，可在此一键查看 7 日训练负荷与逐日打卡状态
                    </div>
                  </div>
                  <span className="text-2xl shrink-0">🗓️</span>
                </div>
                <div className="flex items-center justify-between text-[11px] pt-2 border-t border-[var(--rgm-divider)]">
                  <span className="text-[var(--rgm-text-muted)]">点击展开配置周期计划</span>
                  <Link
                    href="/dashboard/coach"
                    onClick={(e) => e.stopPropagation()}
                    className="font-bold text-[#FC4C02] hover:underline"
                  >
                    去生成 ›
                  </Link>
                </div>
              </>
            )}
          </CardSpotlight>

          {/* 5. 跑团与社交脉搏 */}
          <CardSpotlight
            role="button"
            tabIndex={0}
            onClick={() => setActiveModule("club")}
            onKeyDown={(e) => handleModuleCardKeyDown(e, "club")}
            className={`${activeGoalCardClass} rgm-bento-card`}
            contentClassName={activeGoalCardContentClass}
            radius={340}
            color="rgba(245, 158, 11, 0.22)"
            lightColor="rgba(245, 158, 11, 0.17)"
            borderColor="rgba(245, 158, 11, 0.78)"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-black text-[var(--rgm-text)] truncate">
                🏆 {activeClub?.name || "跑团与社交脉搏"}
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                展开详情 <Maximize2 className="w-3.5 h-3.5" />
              </span>
            </div>

            {activeClub ? (
              <>
                <div className="grid grid-cols-3 gap-2">
                  {[0, 1, 2].map((idx) => {
                    const runner = clubLeaderboard[idx];
                    const medal = idx === 0 ? "🥇" : idx === 1 ? "🥈" : "🥉";
                    return (
                      <div
                        key={idx}
                        className="rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] p-2 text-center min-w-0"
                      >
                        <div className="text-sm leading-none">{medal}</div>
                        <div className="text-[11px] font-bold text-[var(--rgm-text)] truncate mt-1">
                          {runner ? runner.display_name : "虚位以待"}
                        </div>
                        <div className="text-xs font-black tabular-nums text-[#FC4C02] mt-0.5">
                          {runner ? `${runner.distance_km}k` : "—"}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between text-[11px] pt-2 border-t border-[var(--rgm-divider)] tabular-nums">
                  <span className="text-[var(--rgm-text-2)] truncate">
                    本月 {clubMetrics?.total_distance_km ?? 0} km · 达标{" "}
                    {clubMetrics?.avg_completion_rate ?? 0}%
                  </span>
                  <span className="font-bold text-[#FC4C02] shrink-0">
                    {myClubRankItem ? `我 #${myClubRankItem.rank}` : `动态 ${clubFeed.length}`}
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-black text-[var(--rgm-text)]">加入或创建跑团</div>
                    <div className="text-xs text-[var(--rgm-text-muted)] mt-1 line-clamp-2">
                      查看置顶广播、同频搭子周 PK、月度英雄榜与师徒传帮带
                    </div>
                  </div>
                  <Users className="w-7 h-7 text-[#FC4C02] shrink-0" />
                </div>
                <div className="flex items-center justify-between text-[11px] pt-2 border-t border-[var(--rgm-divider)]">
                  <span className="text-[var(--rgm-text-muted)]">点击展开社交脉搏与跑团入口</span>
                  <Link
                    href="/dashboard/team"
                    onClick={(e) => e.stopPropagation()}
                    className="font-bold text-[#FC4C02] hover:underline"
                  >
                    探索跑团 ›
                  </Link>
                </div>
              </>
            )}
          </CardSpotlight>

          {/* 6. 近期跑步记录 */}
          <CardSpotlight
            role="button"
            tabIndex={0}
            onClick={() => setActiveModule("activities")}
            onKeyDown={(e) => handleModuleCardKeyDown(e, "activities")}
            className={`${activeGoalCardClass} rgm-bento-card`}
            contentClassName={activeGoalCardContentClass}
            radius={340}
            color="rgba(16, 185, 129, 0.22)"
            lightColor="rgba(16, 185, 129, 0.16)"
            borderColor="rgba(16, 185, 129, 0.78)"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-sm sm:text-base font-black text-[var(--rgm-text)] truncate">
                  🏃 近期跑步记录
                </h2>
                <span className="px-2 py-0.5 rounded-full bg-[var(--rgm-green-tint)] text-emerald-500 text-[10px] font-bold shrink-0 tabular-nums">
                  {selectedMonth}月 {totalMonthKm}km
                </span>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                展开详情 <Maximize2 className="w-3.5 h-3.5" />
              </span>
            </div>

            {monthActivities.length > 0 ? (
              <div className="space-y-2">
                {monthActivities.slice(0, 2).map((act: any) => (
                  <div
                    key={act.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-[var(--rgm-text)] truncate">
                        {act.name}
                      </div>
                      <div className="text-[10px] text-[var(--rgm-text-muted)] truncate">
                        {formatActivityTime(act.start_time)}
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="text-xs font-black text-[#FC4C02]">{act.distance_km} km</div>
                      <div className="text-[10px] text-sky-500 font-bold">{act.avg_pace_str}</div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] p-4 text-center text-xs text-[var(--rgm-text-muted)]">
                {selectedYear}年{selectedMonth}月 暂无跑步记录 · 点击切换月份或同步手表
              </div>
            )}

            <div className="flex items-center justify-between text-[11px] pt-2 border-t border-[var(--rgm-divider)] tabular-nums">
              <span className="text-[var(--rgm-text-2)]">
                共 {monthActivities.length} 次 · 均速 {avgMonthPaceStr}
              </span>
              <span className="font-bold text-amber-500">TRIMP {totalMonthTrimp}</span>
            </div>
          </CardSpotlight>
        </section>

        {/* ══════════════════════════════════════════════════════════════════════════
            点击板块后的展开详情弹层（保留 100% 交互与图表，Esc / 点击遮罩 / 切换胶囊自由浏览）
           ══════════════════════════════════════════════════════════════════════════ */}
        {activeModule && activeModuleMeta && (
          <div
            className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
            onClick={() => setActiveModule(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={activeModuleMeta.label}
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-4xl max-h-[88vh] flex flex-col rounded-[28px] bg-[var(--rgm-card)] border border-[var(--rgm-border)] shadow-2xl overflow-hidden"
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[var(--rgm-divider)] bg-[var(--rgm-card-2)]">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-lg shrink-0">{activeModuleMeta.icon}</span>
                  <h2 className="text-base sm:text-lg font-black text-[var(--rgm-text)] truncate">
                    {activeModuleMeta.label} · 详情工作区
                  </h2>
                </div>
                <button
                  type="button"
                  aria-label="关闭详情"
                  onClick={() => setActiveModule(null)}
                  className="p-2 rounded-xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] transition shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Scrollable Detail Body */}
              <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
                {activeModule === "prescription" && (
                  <div className="rgm-hero-prescription relative overflow-hidden border rounded-[28px] p-6 sm:p-7 space-y-5">
                    <BorderBeam
                      size={240}
                      duration={9}
                      borderWidth={2}
                      colorFrom="#FC4C02"
                      colorTo="#fb923c"
                    />
                    {todayWorkout ? (
                      <>
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                          <div className="flex items-center gap-2.5 flex-wrap text-xs">
                            <span className="px-3 py-1 rounded-full font-bold bg-[#FC4C02]/15 text-[#FC4C02]">
                              📅 今日核心处方
                            </span>
                            <span className="font-semibold text-zinc-300">
                              {todayWorkout.date} {todayWorkout.day_of_week} ·{" "}
                              {currentActiveWeek?.phase ||
                                (todayWorkout.workout_type === "race"
                                  ? "🏁 比赛日"
                                  : todayWorkout.workout_type === "rest"
                                  ? "☕ 休息恢复日"
                                  : "科学专项期")}
                            </span>
                            {todayWorkout.completed && todayWorkout.actual_distance_km && (
                              <span className="px-2.5 py-0.5 rounded-full font-bold bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                                ✅ 实跑 {todayWorkout.actual_distance_km}km
                              </span>
                            )}
                          </div>
                          <Link
                            href="/dashboard/coach"
                            className="text-xs font-bold text-purple-300 hover:text-purple-200 flex-shrink-0"
                          >
                            调整课表 ›
                          </Link>
                        </div>

                        <div className="flex items-end justify-between gap-5">
                          <div className="min-w-0 flex-1">
                            <h3 className="text-xl sm:text-2xl font-black text-white leading-tight break-words">
                              {todayWorkout.title}
                            </h3>
                            {todayWorkout.description && (
                              <p className="text-xs sm:text-[13.5px] text-zinc-300 leading-relaxed mt-2 max-w-xl">
                                {todayWorkout.description}
                              </p>
                            )}
                          </div>
                          {todayWorkout.workout_type !== "rest" && (
                            <div className="text-right flex-shrink-0">
                              <div className="text-4xl sm:text-5xl font-black tabular-nums text-[#FC4C02] leading-none">
                                {todayWorkout.distance_km || 0}
                              </div>
                              <div className="text-[11px] font-extrabold text-zinc-400 mt-1.5 tracking-wider">TARGET KM</div>
                            </div>
                          )}
                        </div>

                        {todayWorkout.workout_type !== "rest" && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="bg-[#18181c] border border-white/[0.06] rounded-2xl px-4 py-3 flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-zinc-400">⏱️ 目标配速区间</span>
                              <span className="text-xs sm:text-sm font-black tabular-nums text-purple-300">
                                {todayWorkout.target_pace && todayWorkout.target_pace !== "—"
                                  ? todayWorkout.target_pace
                                  : "按体感有氧巡航"}
                              </span>
                            </div>
                            <div className="bg-[#18181c] border border-white/[0.06] rounded-2xl px-4 py-3 flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-zinc-400">❤️ 目标心率控制</span>
                              <span className="text-xs sm:text-sm font-black tabular-nums text-emerald-300">
                                {todayWorkout.target_hr_zone && todayWorkout.target_hr_zone !== "—"
                                  ? todayWorkout.target_hr_zone
                                  : "Zone 2-3 稳态区间"}
                              </span>
                            </div>
                          </div>
                        )}

                        {(todayWorkout.coach_notes || coachReport) && (
                          <div className="px-4 py-3.5 rounded-2xl bg-[#18181c] border border-white/[0.06] border-l-4 border-l-purple-500 space-y-1.5">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-2 text-xs">
                                <span className="font-extrabold text-purple-300">🧬 Canova 教练处方与体能诊断</span>
                                {coachReport?.periodization_phase && (
                                  <span className="text-[11px] text-zinc-400">· {coachReport.periodization_phase}</span>
                                )}
                              </div>
                              <Link
                                href="/dashboard/coach?tab=report"
                                className="text-[11px] font-bold text-zinc-400 hover:text-purple-300 transition"
                              >
                                CTL {scienceData?.current_ctl ?? 0} · 完整专项诊断 ›
                              </Link>
                            </div>
                            <div className="text-xs sm:text-[12.5px] text-zinc-300 leading-relaxed space-y-1">
                              {todayWorkout.coach_notes && <div>{todayWorkout.coach_notes}</div>}
                              {coachReport?.summary && (
                                <div className={todayWorkout.coach_notes ? "text-zinc-400 pt-0.5" : ""}>
                                  {coachReport.summary}
                                </div>
                              )}
                            </div>
                            {coachReport?.tsb_metrics?.risk_warning && (
                              <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3 py-1.5 mt-1">
                                ⚠️ {coachReport.tsb_metrics.risk_warning}
                              </div>
                            )}
                          </div>
                        )}

                        {todayWorkout.completed && (
                          <div className="rounded-2xl bg-emerald-950/20 border border-emerald-500/30 p-3.5 space-y-2.5">
                            {todayWorkout.feeling_tag ||
                            todayWorkout.rpe ||
                            todayWorkout.athlete_notes ||
                            (todayWorkout.workout_photos && todayWorkout.workout_photos.length > 0) ? (
                              <>
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    {todayWorkout.feeling_tag && (
                                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-500/20 border border-emerald-500/40 text-emerald-300">
                                        {todayWorkout.feeling_tag}
                                      </span>
                                    )}
                                    {todayWorkout.rpe && (
                                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-500/20 border border-amber-500/40 text-amber-300">
                                        RPE {todayWorkout.rpe}/10
                                      </span>
                                    )}
                                    {!todayWorkout.feeling_tag && !todayWorkout.rpe && (
                                      <span className="text-xs font-bold text-emerald-300">💬 今日打卡感受与备注</span>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => openCheckinLogModal(todayWorkout)}
                                    className="px-2.5 py-1 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/15 text-white border border-white/15 transition cursor-pointer"
                                  >
                                    ✏️ 编辑感受/备注/照片
                                  </button>
                                </div>
                                {todayWorkout.athlete_notes && (
                                  <div className="text-xs text-zinc-200 leading-relaxed">{todayWorkout.athlete_notes}</div>
                                )}
                                {todayWorkout.workout_photos && todayWorkout.workout_photos.length > 0 && (
                                  <div className="flex items-center gap-2.5 flex-wrap pt-1">
                                    {todayWorkout.workout_photos.map((pUrl: string, pIdx: number) => (
                                      <a
                                        key={pIdx}
                                        href={pUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="block w-16 h-16 rounded-xl overflow-hidden border border-white/15 hover:border-emerald-400 transition"
                                      >
                                        <img src={pUrl} alt="打卡照片" className="w-full h-full object-cover" />
                                      </a>
                                    ))}
                                  </div>
                                )}
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openCheckinLogModal(todayWorkout)}
                                className="w-full flex items-center justify-between text-left px-1 py-0.5 text-xs font-bold text-emerald-200 hover:text-white transition cursor-pointer"
                              >
                                <span>📝 今日已完成打卡，点击添加训练感受、备注与照片（小程序与网页同步）</span>
                                <span className="text-emerald-400 font-extrabold shrink-0 ml-2">+ 立即添加 ›</span>
                              </button>
                            )}
                          </div>
                        )}

                        <div className="pt-2 border-t border-white/[0.06] space-y-3">
                          <div className="rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                            <div className="space-y-1.5 min-w-0">
                              <div className="text-[11px] font-bold text-[var(--rgm-text-2)]">
                                跑后体感 RPE 快捷点选（免打字直连 AI 调课）
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {[
                                  { key: "1-4", label: "1-4 轻松", rpe: 3, tag: "体感轻松，状态稳定" },
                                  { key: "5-7", label: "5-7 适中", rpe: 6, tag: "强度适中，正常完成" },
                                  { key: "8-9", label: "8-9 吃力", rpe: 8, tag: "略感吃力，心率偏高" },
                                  { key: "10", label: "10 极限", rpe: 10, tag: "极度疲惫或有酸痛" },
                                ].map((opt) => {
                                  const active = quickRpeKey === opt.key;
                                  return (
                                    <button
                                      key={opt.key}
                                      type="button"
                                      onClick={() => setQuickRpeKey(active ? "" : opt.key)}
                                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                                        active
                                          ? "bg-[#FC4C02] text-white border-[#FC4C02]"
                                          : "bg-[var(--rgm-card)] text-[var(--rgm-text-2)] border-[var(--rgm-border)] hover:border-[#FC4C02]/45"
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const picked = [
                                  { key: "1-4", rpe: 3, tag: "体感轻松，状态稳定" },
                                  { key: "5-7", rpe: 6, tag: "强度适中，正常完成" },
                                  { key: "8-9", rpe: 8, tag: "略感吃力，心率偏高" },
                                  { key: "10", rpe: 10, tag: "极度疲惫或有酸痛" },
                                ].find((x) => x.key === quickRpeKey);
                                const prompt = picked
                                  ? `今天训练「${todayWorkout.title}」跑完后的体感是「${picked.tag}」（RPE ${picked.rpe}/10），请结合我的负荷与本周剩余课表给出调整建议。`
                                  : `今天课表是「${todayWorkout.title}」，请帮我评估今日配速执行与本周负荷控制建议。`;
                                window.dispatchEvent(
                                  new CustomEvent("rgm-open-coach-chat", {
                                    detail: {
                                      prompt,
                                      reactionTag: picked?.tag,
                                      rpe: picked?.rpe,
                                    },
                                  })
                                );
                              }}
                              className="px-3.5 py-2 rounded-xl bg-[var(--rgm-blue-tint)] border border-sky-500/35 text-sky-400 text-xs font-bold hover:opacity-90 transition shrink-0 cursor-pointer"
                            >
                              问 AI 教练 →
                            </button>
                          </div>

                          <div className="flex items-center justify-between flex-wrap gap-3">
                            <div className="flex items-center gap-2.5 flex-wrap">
                              <button
                                onClick={handleToggleTodayWorkout}
                                disabled={togglingWorkout}
                                className={`flex items-center gap-1.5 px-4 py-2 rounded-2xl text-xs sm:text-[13px] font-bold transition shadow-md ${
                                  todayWorkout.completed
                                    ? "bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 hover:bg-emerald-500/30"
                                    : "bg-gradient-to-br from-[#FC4C02] to-[#EA580C] text-white hover:opacity-95 shadow-[#FC4C02]/30"
                                }`}
                              >
                                <Check className="w-3.5 h-3.5" />
                                {todayWorkout.completed
                                  ? todayWorkout.actual_distance_km
                                    ? `已打卡 ${todayWorkout.actual_distance_km}km`
                                    : "今日已完成"
                                  : "打卡今日课表"}
                              </button>
                              {todayWorkout.completed && (
                                <button
                                  type="button"
                                  onClick={() => openCheckinLogModal(todayWorkout)}
                                  className="px-4 py-2 rounded-2xl text-xs sm:text-[13px] font-bold bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 transition cursor-pointer"
                                >
                                  📝 感受/备注/照片
                                </button>
                              )}
                              <button
                                onClick={() => {
                                  setShareCardActivityId("");
                                  setShareCardModalOpen(true);
                                }}
                                className="px-4 py-2 rounded-2xl text-xs sm:text-[13px] font-bold bg-[#18181c] border border-white/10 text-white hover:bg-white/10 transition"
                              >
                                📸 生成打卡海报
                              </button>
                            </div>
                            <span className="text-xs font-semibold text-zinc-400">
                              {todayWorkout.plan_title || activePlan?.title || "科学周期训练计划"}
                              {planWeeks.length > 0 ? ` · 第 ${planWeekIdx}/${planWeeks.length} 周` : ""}
                            </span>
                          </div>
                        </div>
                      </>
                    ) : (
                      <div className="space-y-4">
                        <div className="flex items-center justify-between flex-wrap gap-3">
                          <div className="flex items-center gap-3">
                            <span className="text-2xl">📅</span>
                            <div>
                              <div className="text-base font-black text-white">今日暂无专属课表</div>
                              <div className="text-xs text-zinc-400 mt-0.5">按目标赛事或体能维持一键生成 Canova 周期化训练计划</div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => {
                                setShareCardActivityId("");
                                setShareCardModalOpen(true);
                              }}
                              className="text-xs px-3.5 py-2 rounded-2xl bg-[#18181c] border border-white/10 text-white hover:bg-white/10 transition font-bold"
                            >
                              📸 生成打卡海报
                            </button>
                            <Link
                              href="/dashboard/coach"
                              className="text-xs px-4 py-2 rounded-2xl bg-gradient-to-br from-[#FC4C02] to-[#EA580C] text-white hover:opacity-95 transition font-bold shadow-md shadow-[#FC4C02]/30"
                            >
                              去生成周期课表 ›
                            </Link>
                          </div>
                        </div>
                        {coachReport && (
                          <div className="px-4 py-3.5 rounded-2xl bg-[#18181c] border border-white/[0.06] border-l-4 border-l-purple-500 space-y-1.5">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="text-xs font-extrabold text-purple-300">
                                🧬 {coachReport.periodization_phase || "Canova 专项诊断"}
                              </span>
                              <Link
                                href="/dashboard/coach?tab=report"
                                className="text-[11px] font-bold text-purple-400 hover:text-purple-300"
                              >
                                完整专项诊断 ›
                              </Link>
                            </div>
                            <div className="text-xs sm:text-[12.5px] text-zinc-300 leading-relaxed">{coachReport.summary}</div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {activeModule === "goals" && (
                  <div className="space-y-5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-base font-black text-[var(--rgm-text)]">🎯 周期跑量与备赛目标</h3>
                      <Link href="/dashboard/profile?tab=training" className="text-xs font-bold text-[#FC4C02] hover:opacity-85 shrink-0">
                        目标设置 ›
                      </Link>
                    </div>

                    <div className="grid grid-cols-3 gap-3">
                      {[
                        {
                          label: "本周目标",
                          cur: Number(weeklyProgress.current_week_km ?? 0),
                          tgt: Number(weeklyProgress.target_week_km ?? 0),
                          pct: Number(weeklyProgress.progress_pct ?? 0),
                          color: "#FC4C02",
                        },
                        {
                          label: `${currentMonthNow}月目标`,
                          cur: Number(dashboardData?.progress?.current_month_km ?? 0),
                          tgt: Number(dashboardData?.progress?.target_month_km ?? 0),
                          pct: Number(dashboardData?.progress?.progress_pct ?? 0),
                          color: "#10B981",
                        },
                        {
                          label: "全年目标",
                          cur: Math.round(Number(yearlyStats.total_km ?? 0)),
                          tgt: Math.round(Number(yearlyStats.target_year_km ?? 0)),
                          pct: Number(yearlyStats.progress_pct ?? 0),
                          color: "#38BDF8",
                        },
                      ].map((ring) => {
                        const r = 28;
                        const circ = 2 * Math.PI * r;
                        const dash = circ * Math.min(1, Math.max(0, ring.pct / 100));
                        return (
                          <div
                            key={ring.label}
                            className="flex flex-col items-center text-center p-3 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]"
                          >
                            <div className="relative w-[72px] h-[72px] flex items-center justify-center">
                              <svg width="72" height="72" viewBox="0 0 72 72" className="-rotate-90">
                                <circle cx="36" cy="36" r={r} fill="none" stroke="var(--rgm-card-3)" strokeWidth="6" />
                                <circle
                                  cx="36"
                                  cy="36"
                                  r={r}
                                  fill="none"
                                  stroke={ring.color}
                                  strokeWidth="6"
                                  strokeLinecap="round"
                                  strokeDasharray={`${dash} ${circ}`}
                                />
                              </svg>
                              <div className="absolute inset-0 flex flex-col items-center justify-center tabular-nums">
                                <span className="text-[11px] font-black text-[var(--rgm-text)] leading-none">{ring.cur}</span>
                                <span className="text-[9px] text-[var(--rgm-text-muted)] mt-0.5">/{ring.tgt}</span>
                              </div>
                            </div>
                            <span className="text-[11px] font-bold text-[var(--rgm-text-2)] mt-1">{ring.label}</span>
                          </div>
                        );
                      })}
                    </div>

                    {upcomingRace && (
                      <Link
                        href="/dashboard/profile?tab=training"
                        className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-[var(--rgm-brand-tint)] border border-[#FC4C02]/35 hover:border-[#FC4C02] transition"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded bg-[#FC4C02] text-white text-[10px] font-black shrink-0">
                              {upcomingRace.priority === 2 || upcomingRace.priority === "B" ? "B 级赛" : "A 级赛"}
                            </span>
                            <span className="text-xs font-extrabold text-[var(--rgm-text)] truncate">{upcomingRace.name}</span>
                          </div>
                          {upcomingRace.target_time && (
                            <div className="text-[10px] text-[var(--rgm-text-2)] mt-0.5">
                              目标 {upcomingRace.target_time} · {upcomingRace.race_date}
                            </div>
                          )}
                        </div>
                        <div className="text-lg font-black text-[#FC4C02] tabular-nums shrink-0">
                          {upcomingRace.days_until != null ? `D-${upcomingRace.days_until}` : "备赛中"}
                        </div>
                      </Link>
                    )}

                    <div className="space-y-4 pt-2 border-t border-[var(--rgm-divider)]">
                      <div className="flex items-center justify-between gap-2">
                        <div className="inline-flex p-1 rounded-xl bg-[#18181c] border border-white/[0.06]">
                          {(
                            [
                              { key: "week", label: "本周" },
                              { key: "month", label: `${currentMonthNow}月目标` },
                              { key: "year", label: "全年" },
                            ] as const
                          ).map((tab) => (
                            <button
                              key={tab.key}
                              onClick={() => setActiveGoalTab(tab.key)}
                              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                                activeGoalTab === tab.key ? "bg-[#121215] text-white shadow-sm" : "text-zinc-500 hover:text-zinc-300"
                              }`}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>
                        <div className="text-right tabular-nums">
                          <span className="text-2xl font-black text-[#FC4C02]">
                            {activeGoalTab === "week"
                              ? weeklyProgress.progress_pct ?? 0
                              : activeGoalTab === "month"
                              ? dashboardData?.progress?.progress_pct ?? 0
                              : yearlyStats.progress_pct ?? 0}
                            %
                          </span>
                        </div>
                      </div>

                      <div className="w-full h-2.5 bg-zinc-800/80 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-500 bg-gradient-to-r from-[#FC4C02] to-[#EA580C]"
                          style={{
                            width: `${Math.min(
                              100,
                              activeGoalTab === "week"
                                ? weeklyProgress.progress_pct ?? 0
                                : activeGoalTab === "month"
                                ? dashboardData?.progress?.progress_pct ?? 0
                                : yearlyStats.progress_pct ?? 0
                            )}%`,
                          }}
                        />
                      </div>

                      <div className="grid grid-cols-4 divide-x divide-white/[0.06] text-center tabular-nums">
                        {(activeGoalTab === "week"
                          ? [
                              { label: "本周已跑", value: `${weeklyProgress.current_week_km ?? 0} km`, cls: "text-emerald-400" },
                              { label: "周度目标", value: `${weeklyProgress.target_week_km ?? 0} km`, cls: "text-white" },
                              { label: "剩余里程", value: `${weeklyProgress.remaining_km ?? 0} km`, cls: "text-zinc-300" },
                              { label: "日均需跑", value: `${weeklyProgress.daily_required_km ?? 0} km`, cls: "text-amber-400" },
                            ]
                          : activeGoalTab === "month"
                          ? [
                              { label: "本月已跑", value: `${dashboardData?.progress?.current_month_km ?? 0} km`, cls: "text-white" },
                              { label: "月度目标", value: `${dashboardData?.progress?.target_month_km ?? 0} km`, cls: "text-white" },
                              { label: "剩余里程", value: `${dashboardData?.progress?.remaining_km ?? 0} km`, cls: "text-amber-400" },
                              { label: "日均需跑", value: `${dashboardData?.progress?.daily_required_km ?? 0} km`, cls: "text-[#FC4C02]" },
                            ]
                          : [
                              { label: "累计跑量", value: `${yearlyStats.total_km ?? 0} km`, cls: "text-rose-400" },
                              { label: "年度目标", value: `${yearlyStats.target_year_km ?? 0} km`, cls: "text-white" },
                              { label: "总跑次", value: `${yearlyStats.total_runs ?? 0} 次`, cls: "text-zinc-300" },
                              { label: "年终预测", value: `${yearlyStats.projected_year_km ?? 0} km`, cls: "text-emerald-400" },
                            ]
                        ).map((s) => (
                          <div key={s.label} className="px-1">
                            <div className="text-[11px] font-semibold text-zinc-500">{s.label}</div>
                            <div className={`text-sm sm:text-base font-black mt-1 ${s.cls}`}>{s.value}</div>
                          </div>
                        ))}
                      </div>

                      {activeGoalTab === "week" && (weeklyProgress.daily_breakdown || []).length > 0 && (
                        <div className="grid grid-cols-7 gap-1.5 pt-1">
                          {(weeklyProgress.daily_breakdown || []).map((day: any, idx: number) => (
                            <div
                              key={idx}
                              className={`py-2 rounded-xl border flex flex-col items-center text-center ${
                                day.is_today ? "bg-emerald-500/10 border-emerald-500/40" : "bg-[#18181c] border-white/[0.06]"
                              }`}
                            >
                              <span className={`text-[11px] ${day.is_today ? "text-emerald-400 font-black" : "text-zinc-400"}`}>
                                {day.day_name}
                              </span>
                              <span className="text-[9px] text-zinc-600">{day.date}</span>
                              <span className={`mt-1 text-[11px] font-black tabular-nums ${day.distance_km > 0 ? "text-emerald-300" : "text-zinc-600"}`}>
                                {day.distance_km > 0 ? day.distance_km : day.is_past ? "—" : "0"}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {activeGoalTab !== "week" && monthlyTrend.length > 0 && (
                        <div className="h-[180px] w-full pt-1">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={monthlyTrend} margin={{ top: 5, right: 5, left: -28, bottom: 0 }}>
                              <CartesianGrid stroke="#1f1f24" strokeDasharray="3 3" vertical={false} />
                              <XAxis dataKey="month_label" stroke="#555" fontSize={10} tickLine={false} />
                              <YAxis stroke="#555" fontSize={10} tickLine={false} />
                              <Tooltip
                                contentStyle={{
                                  backgroundColor: "#16161a",
                                  borderColor: "rgba(255,255,255,0.15)",
                                  borderRadius: "12px",
                                  fontSize: "12px",
                                }}
                                formatter={(val: any) => [`${val} km`, "月跑量"]}
                              />
                              <Bar dataKey="distance_km" radius={[4, 4, 0, 0]}>
                                {monthlyTrend.map((entry: any, index: number) => (
                                  <Cell key={`month-cell-${index}`} fill={entry.is_current ? "#fc4c02" : "#334155"} />
                                ))}
                              </Bar>
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {activeModule === "readiness" && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-black text-[var(--rgm-text)]">⚡ 跑力罗盘与生理恢复</h3>
                        {scienceData?.canova_matrix?.runner_type_label && (
                          <span className="px-2.5 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/25 text-sky-300 text-xs font-bold">
                            {scienceData.canova_matrix.runner_type_label}
                          </span>
                        )}
                      </div>
                      <Link href="/dashboard/analysis" className="text-xs font-bold text-sky-400 hover:text-sky-300 shrink-0">
                        五维分析 ›
                      </Link>
                    </div>

                    <div className="bg-[#18181c] border border-[#FC4C02]/25 rounded-[20px] p-4 space-y-3.5">
                      <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-white/[0.06]">
                        <div>
                          <div className="text-[11px] font-extrabold text-[#FC4C02] tracking-wider">
                            EFFECTIVE VDOT · 有效跑力
                          </div>
                          <div className="text-xs text-zinc-400 mt-0.5">
                            {scienceData?.canova_matrix?.endurance_retention_ratio
                              ? `耐力保持系数 ${scienceData.canova_matrix.endurance_retention_ratio} · `
                              : ""}
                            含全马衰减修正
                          </div>
                        </div>
                        <div className="text-3xl sm:text-4xl font-black tabular-nums text-white leading-none">
                          {effectiveVdot}
                        </div>
                      </div>

                      <div className="grid grid-cols-4 gap-2 text-center tabular-nums">
                        <div>
                          <div className="text-[10px] font-bold text-zinc-500">5K 预测</div>
                          <div className="text-xs sm:text-sm font-black text-white mt-1">
                            {scienceData?.race_predictions?.five_k || "—"}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-bold text-zinc-500">10K 预测</div>
                          <div className="text-xs sm:text-sm font-black text-white mt-1">
                            {scienceData?.race_predictions?.ten_k || "—"}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-bold text-zinc-500">半马预测</div>
                          <div className="text-xs sm:text-sm font-black text-[#FC4C02] mt-1">
                            {scienceData?.race_predictions?.half_marathon || "—"}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-bold text-zinc-500">全马预测</div>
                          <div className="text-xs sm:text-sm font-black text-rose-400 mt-1">
                            {scienceData?.race_predictions?.marathon || "—"}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5 tabular-nums">
                      <div className="bg-[#18181c] border border-white/[0.06] rounded-[20px] p-3">
                        <div className="text-[11px] font-bold text-zinc-400">🔋 身体电量</div>
                        <div className="text-lg sm:text-xl font-black text-amber-400 mt-1">
                          {todayHealth?.body_battery_max != null ? `${todayHealth.body_battery_max}%` : "—"}
                        </div>
                        <div className="text-[10px] text-zinc-500 mt-0.5">
                          {todayHealth?.sleep_score != null ? `睡眠 ${todayHealth.sleep_score} 分` : "晨起电量"}
                        </div>
                      </div>
                      <div className="bg-[#18181c] border border-white/[0.06] rounded-[20px] p-3">
                        <div className="text-[11px] font-bold text-zinc-400">💓 夜间 HRV</div>
                        <div className="text-lg sm:text-xl font-black text-sky-400 mt-1">
                          {todayHealth?.hrv_ms != null ? todayHealth.hrv_ms : "—"}
                          {todayHealth?.hrv_ms != null && <span className="text-[11px] font-semibold ml-0.5">ms</span>}
                        </div>
                        <div className="text-[10px] text-zinc-500 mt-0.5">
                          {todayHealth?.hrv_weekly_avg ? `周均 ${todayHealth.hrv_weekly_avg} ms` : "心率变异性"}
                        </div>
                      </div>
                      <div className="bg-[#18181c] border border-white/[0.06] rounded-[20px] p-3">
                        <div className="text-[11px] font-bold text-zinc-400">❤️ 静息心率</div>
                        <div className="text-lg sm:text-xl font-black text-rose-400 mt-1">
                          {todayHealth?.resting_heart_rate != null ? todayHealth.resting_heart_rate : "—"}
                          {todayHealth?.resting_heart_rate != null && (
                            <span className="text-[11px] font-semibold ml-0.5">bpm</span>
                          )}
                        </div>
                        <div className="text-[10px] text-zinc-500 mt-0.5">自主神经平稳</div>
                      </div>
                    </div>

                    {dashboardData?.user?.garmin_needs_reauth || dashboardData?.user?.coros_needs_reauth ? (
                      <div className="rounded-2xl bg-amber-500/10 border border-amber-500/35 p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                        <div className="space-y-0.5 min-w-0">
                          <div className="text-xs font-black text-amber-400">
                            ⚠️{" "}
                            {dashboardData?.user?.garmin_needs_reauth
                              ? `佳明同步${
                                  dashboardData?.user?.garmin_last_sync_at
                                    ? `已于 ${String(dashboardData.user.garmin_last_sync_at).slice(5, 10)} `
                                    : "已"
                                }中断，账号授权需重新验证`
                              : `高驰同步${
                                  dashboardData?.user?.coros_last_sync_at
                                    ? `已于 ${String(dashboardData.user.coros_last_sync_at).slice(5, 10)} `
                                    : "已"
                                }中断，账号需短信重新验证`}
                          </div>
                          {(dashboardData?.user?.garmin_auth_error || todayHealth?.recovery_data_warning) && (
                            <p className="text-[11px] text-[var(--rgm-text-muted)] leading-relaxed">
                              {dashboardData?.user?.garmin_needs_reauth
                                ? dashboardData?.user?.garmin_auth_error || todayHealth?.recovery_data_warning
                                : todayHealth?.recovery_data_warning}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const targetBrand = dashboardData?.user?.garmin_needs_reauth ? "garmin" : "coros";
                            setActiveModule(null);
                            setModalBrand(targetBrand);
                            setGarminModalOpen(true);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-black transition shrink-0 self-start sm:self-auto"
                        >
                          重新验证手表账号 ›
                        </button>
                      </div>
                    ) : todayHealth?.body_battery_max == null &&
                      todayHealth?.hrv_ms == null &&
                      todayHealth?.resting_heart_rate == null &&
                      todayHealth?.recovery_data_warning ? (
                      <div className="rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] px-3 py-2 text-[11px] text-[var(--rgm-text-muted)] leading-relaxed">
                        ℹ️ {todayHealth.recovery_data_warning}
                      </div>
                    ) : null}

                    <div className="pt-1 space-y-2.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-3 font-bold flex-wrap">
                          <span className="text-zinc-400">
                            体能 CTL <strong className="text-sky-400">{scienceData?.current_ctl ?? 0}</strong>
                          </span>
                          <span className="text-zinc-400">
                            疲劳 ATL <strong className="text-pink-400">{scienceData?.current_atl ?? 0}</strong>
                          </span>
                          <span className="text-zinc-400">
                            状态 TSB{" "}
                            <strong className="text-emerald-400">
                              {(scienceData?.current_tsb ?? 0) > 0
                                ? `+${scienceData?.current_tsb ?? 0}`
                                : scienceData?.current_tsb ?? 0}
                            </strong>
                          </span>
                        </div>
                        <span className="text-[11px] font-semibold text-zinc-400">30 天 Banister PMC 负荷趋势</span>
                      </div>

                      <div className="h-[190px] w-full">
                        {ctlHistory.length > 0 ? (
                          <ResponsiveContainer width="100%" height="100%">
                            <ComposedChart data={ctlHistory.slice(-30)} margin={{ top: 5, right: 5, left: -28, bottom: 0 }}>
                              <CartesianGrid stroke="#222" strokeDasharray="3 3" vertical={false} />
                              <XAxis dataKey="short_date" stroke="#555" fontSize={10} tickLine={false} />
                              <YAxis stroke="#555" fontSize={10} tickLine={false} />
                              <Tooltip
                                contentStyle={{
                                  backgroundColor: "#16161a",
                                  borderColor: "rgba(255,255,255,0.15)",
                                  borderRadius: "12px",
                                  fontSize: "12px",
                                  color: "#fff",
                                }}
                                formatter={(val: any, name: any) => {
                                  if (name === "ctl") return [`${val}`, "体能 (CTL)"];
                                  if (name === "atl") return [`${val}`, "疲劳 (ATL)"];
                                  if (name === "tsb") return [`${val}`, "状态 (TSB)"];
                                  return [val, name];
                                }}
                              />
                              <Bar dataKey="tsb" barSize={6} radius={[3, 3, 3, 3]}>
                                {ctlHistory.slice(-30).map((entry: any, index: number) => {
                                  const tsbVal = Number(entry.tsb || 0);
                                  let color = "#ef4444";
                                  if (tsbVal > 5) color = "#10b981";
                                  else if (tsbVal >= -30) color = "#0ea5e9";
                                  else if (tsbVal >= -50) color = "#f59e0b";
                                  return <Cell key={`cell-${index}`} fill={color} opacity={0.75} />;
                                })}
                              </Bar>
                              <Line type="monotone" dataKey="ctl" name="ctl" stroke="#0284c7" strokeWidth={2.5} dot={false} />
                              <Line
                                type="monotone"
                                dataKey="atl"
                                name="atl"
                                stroke="#ec4899"
                                strokeWidth={2}
                                strokeDasharray="4 3"
                                dot={false}
                              />
                            </ComposedChart>
                          </ResponsiveContainer>
                        ) : (
                          <div className="h-full flex flex-col items-center justify-center text-center bg-[#18181c] rounded-2xl">
                            <Activity className="w-5 h-5 text-zinc-600 mb-1" />
                            <p className="text-xs text-zinc-500">同步跑步记录后自动生成负荷趋势</p>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {activeModule === "week" && (
                  currentActiveWeek ? (
                    <div className="bg-[#121215] border border-white/[0.08] rounded-[24px] p-5 sm:p-6 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <h3 className="text-base sm:text-lg font-black text-white">
                            🗓️ {currentActiveWeek.week_title || "本周 7 日训练微周期"}
                          </h3>
                          <span className="px-3 py-1 rounded-full text-xs font-bold bg-purple-500/15 text-purple-300">
                            计划 {currentActiveWeek.weekly_mileage_km || 0} km
                          </span>
                          <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-300">
                            已跑 {currentActiveWeek.actual_mileage_km || 0} km ({currentActiveWeek.compliance_rate || 0}%)
                          </span>
                        </div>

                        <div className="flex items-center gap-2 flex-wrap">
                          {planWeekIdx !== defaultPlanWeekIdx && (
                            <button
                              onClick={() => setPlanWeekIdx(defaultPlanWeekIdx)}
                              className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-[#18181c] border border-white/10 text-zinc-300 hover:text-purple-300 transition"
                            >
                              回到本周
                            </button>
                          )}
                          <button
                            onClick={() => setPlanWeekIdx(Math.max(1, planWeekIdx - 1))}
                            disabled={planWeekIdx <= 1}
                            className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#18181c] border border-white/10 text-zinc-300 hover:text-white disabled:opacity-30 transition"
                          >
                            ‹ 上周
                          </button>
                          <span className="text-xs font-bold text-zinc-400 px-1">
                            W{planWeekIdx}/{planWeeks.length}
                          </span>
                          <button
                            onClick={() => setPlanWeekIdx(Math.min(planWeeks.length, planWeekIdx + 1))}
                            disabled={planWeekIdx >= planWeeks.length}
                            className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#18181c] border border-white/10 text-zinc-300 hover:text-white disabled:opacity-30 transition"
                          >
                            下周 ›
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2.5">
                        {(currentActiveWeek.days || []).map((day: any, dIdx: number) => {
                          const isRest = day.workout_type === "rest" || Number(day.distance_km || 0) <= 0;
                          const isRace = day.workout_type === "race";
                          const isToday = Boolean(todayWorkout?.date && day.date === todayWorkout.date);
                          const isDone = Boolean(day.completed) && !isToday;
                          const dayKey = `${currentActiveWeek.week_index}-${dIdx}`;
                          const shortTitle = (day.title || "").replace(/^Canova\s*/i, "");
                          return (
                            <div
                              key={dIdx}
                              className={`rgm-day-capsule rounded-[20px] p-3 min-h-[128px] flex flex-col items-center justify-between text-center transition ${
                                isToday
                                  ? "is-today bg-[#161822] border-2 border-[#FC4C02] shadow-[0_8px_22px_-4px_rgba(252,76,2,0.2)] -translate-y-0.5"
                                  : isDone
                                  ? "is-done bg-emerald-950/20 border border-emerald-500/30"
                                  : isRace
                                  ? "bg-rose-950/20 border border-rose-500/35"
                                  : "bg-[#18181c] border border-white/[0.06]"
                              }`}
                            >
                              <div className="w-full flex items-center justify-between text-[11px]">
                                <span className={`font-extrabold ${isToday ? "text-[#FC4C02]" : "text-zinc-400"}`}>
                                  {day.day_of_week}
                                </span>
                                <span className="text-[10px] text-zinc-500 font-mono">
                                  {day.date ? day.date.slice(5) : ""}
                                </span>
                              </div>

                              <div className="my-2 w-full">
                                {!isRest ? (
                                  <div
                                    className={`text-xl font-black tabular-nums leading-none ${
                                      isToday ? "text-[#FC4C02]" : "text-white"
                                    }`}
                                  >
                                    {day.distance_km}
                                    <span className="text-[11px] font-semibold text-zinc-400 ml-0.5">k</span>
                                  </div>
                                ) : (
                                  <div className="text-sm font-extrabold text-zinc-500">☕ 休</div>
                                )}
                                <div className="text-[11px] font-semibold text-zinc-300 mt-1.5 truncate px-0.5" title={day.title}>
                                  {shortTitle}
                                </div>
                                {!isRest && day.target_pace && day.target_pace !== "—" && (
                                  <div className="text-[10px] text-purple-300/90 truncate mt-0.5">{day.target_pace}</div>
                                )}
                              </div>

                              <button
                                onClick={() =>
                                  handleTogglePlanDayWorkout(currentActiveWeek.week_index, dIdx, Boolean(day.completed))
                                }
                                disabled={togglingDayKey === dayKey}
                                className="w-full pt-1.5 border-t border-white/[0.06] text-[10px] font-bold flex items-center justify-center gap-1 hover:opacity-80 transition cursor-pointer"
                              >
                                {day.completed ? (
                                  <span className="text-emerald-400">
                                    ✓ {day.actual_distance_km ? `${day.actual_distance_km}k` : "已完成"}
                                  </span>
                                ) : isToday ? (
                                  <span className="text-[#FC4C02]">● 今日主课</span>
                                ) : (
                                  <span className="text-zinc-500 hover:text-zinc-300">待执行</span>
                                )}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-[24px] bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] p-8 text-center space-y-3">
                      <Calendar className="w-9 h-9 text-[#FC4C02] mx-auto" />
                      <div className="text-base font-black text-[var(--rgm-text)]">暂未生成周期训练计划</div>
                      <p className="text-xs text-[var(--rgm-text-muted)] max-w-md mx-auto">
                        前往 Canova AI 教练根据目标赛事与当前跑力一键排课，生成后即可在这里逐日打勾复盘。
                      </p>
                      <Link
                        href="/dashboard/coach"
                        className="inline-block px-5 py-2.5 rounded-2xl text-xs font-bold bg-[#FC4C02] text-white hover:opacity-95 transition"
                      >
                        去生成周期课表 ›
                      </Link>
                    </div>
                  )
                )}

                {activeModule === "club" && (
                  <div className="space-y-5">
                    {user?.id && (
                      <ClubPulsePanel
                        uid={user.id}
                        clubId={activeClub?.id}
                        isLeader={Boolean(activeClub?.role === "owner" || activeClub?.role === "coach" || user?.is_admin)}
                        defaultCollapsed={false}
                        onClubJoined={() => loadDashboardData(user.id)}
                      />
                    )}

                    <div className="rounded-[24px] bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] p-5 sm:p-6 space-y-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-lg shrink-0">🏆</span>
                            {myClubs.length > 1 ? (
                              <select
                                value={activeClub?.id || ""}
                                onChange={(e) => {
                                  const found = myClubs.find((c: any) => c.id === e.target.value);
                                  if (found && user?.id) {
                                    localStorage.setItem("rgm_active_club_id", found.id);
                                    loadClubHubData(found, user.id);
                                  }
                                }}
                                className="bg-[#18181c] border border-white/10 rounded-xl px-2.5 py-1 text-base font-black text-white focus:outline-none"
                              >
                                {myClubs.map((c: any) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <h3 className="text-base sm:text-lg font-black text-[var(--rgm-text)] break-words pr-1.5">
                                {activeClub?.name || "跑团看板"}
                              </h3>
                            )}
                          </div>
                          {activeClub && (
                            <div className="text-xs text-zinc-400 mt-1">
                              全团本月 <b className="text-white">{clubMetrics?.total_distance_km ?? 0} km</b> · 达标率{" "}
                              <b className="text-emerald-400">{clubMetrics?.avg_completion_rate ?? 0}%</b>
                              {myClubRankItem && (
                                <span>
                                  {" "}
                                  · 我的排名 <b className="text-amber-400">#{myClubRankItem.rank}</b>
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                        <Link href="/dashboard/team" className="text-xs font-bold text-[#FC4C02] hover:text-orange-400 shrink-0 mt-1">
                          跑团主页 ›
                        </Link>
                      </div>

                      {activeClub ? (
                        <>
                          <div className="flex items-center justify-between">
                            <div className="inline-flex p-1 rounded-xl bg-[#18181c] border border-white/[0.06]">
                              <button
                                onClick={() => setClubTab("leaderboard")}
                                className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                                  clubTab === "leaderboard" ? "bg-[#121215] text-white shadow-sm" : "text-zinc-500 hover:text-zinc-300"
                                }`}
                              >
                                🥇 本月英雄榜 ({clubLeaderboard.length})
                              </button>
                              <button
                                onClick={() => setClubTab("feed")}
                                className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                                  clubTab === "feed" ? "bg-[#121215] text-white shadow-sm" : "text-zinc-500 hover:text-zinc-300"
                                }`}
                              >
                                🔥 跑团动态 ({clubFeed.length})
                              </button>
                            </div>
                            <Link href="/dashboard/team" className="text-[11px] font-bold text-zinc-500 hover:text-zinc-300">
                              全部 ›
                            </Link>
                          </div>

                          {clubTab === "leaderboard" ? (
                            <div className="space-y-3">
                              {clubLeaderboard.length > 0 && (
                                <div className="grid grid-cols-3 gap-2.5 items-end">
                                  {[clubLeaderboard[1], clubLeaderboard[0], clubLeaderboard[2]]
                                    .filter(Boolean)
                                    .map((runner: any) => {
                                      const isFirst = runner.rank === 1;
                                      const isMe = runner.user_id === user?.id;
                                      const medal = runner.rank === 1 ? "🥇" : runner.rank === 2 ? "🥈" : "🥉";
                                      return (
                                        <div
                                          key={runner.user_id}
                                          className={`rounded-[20px] text-center transition ${
                                            isFirst
                                              ? "py-4 px-2.5 bg-amber-500/10 border-[1.5px] border-amber-500/45"
                                              : isMe
                                              ? "py-3 px-2.5 bg-[#FC4C02]/10 border-[1.5px] border-[#FC4C02]/45"
                                              : "py-3 px-2.5 bg-[#18181c] border border-white/[0.06]"
                                          }`}
                                        >
                                          <div className={isFirst ? "text-2xl leading-none" : "text-lg leading-none"}>{medal}</div>
                                          <div className="text-xs font-extrabold text-white mt-1.5 break-words leading-snug px-1">
                                            {runner.display_name}
                                            {isMe && <span className="text-[#FC4C02] ml-0.5">(我)</span>}
                                          </div>
                                          <div className="text-base font-black tabular-nums text-[#FC4C02] mt-1">
                                            {runner.distance_km}
                                            <span className="text-[10px] font-semibold text-zinc-400 ml-0.5">km</span>
                                          </div>
                                          <div className="text-[10px] text-zinc-500 mt-0.5">完成 {runner.progress_pct ?? 0}%</div>
                                        </div>
                                      );
                                    })}
                                </div>
                              )}

                              {clubLeaderboard.length > 3 && (
                                <div className="space-y-2">
                                  {clubLeaderboard.slice(3, 5).map((runner: any) => {
                                    const isMe = runner.user_id === user?.id;
                                    return (
                                      <div
                                        key={runner.user_id}
                                        className={`flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl border ${
                                          isMe ? "bg-[#FC4C02]/10 border-[#FC4C02]/40" : "bg-[#18181c] border-white/[0.06]"
                                        }`}
                                      >
                                        <div className="flex items-center gap-2.5 min-w-0">
                                          <span className="w-6 text-xs font-extrabold tabular-nums text-zinc-500 shrink-0">#{runner.rank}</span>
                                          <span className="text-xs sm:text-[13px] font-bold text-white break-words leading-snug pr-1">
                                            {runner.display_name}
                                            {isMe && <span className="ml-1 text-[10px] text-[#FC4C02]">(我)</span>}
                                          </span>
                                          <span className="text-[11px] text-zinc-500 shrink-0">达标 {runner.progress_pct ?? 0}%</span>
                                        </div>
                                        <div className="text-right shrink-0 tabular-nums">
                                          <span className="text-sm font-extrabold text-white">
                                            {runner.distance_km} <small className="text-[10px] text-[#FC4C02] font-bold">km</small>
                                          </span>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-2.5">
                              {clubFeed.slice(0, 4).map((item: any) => (
                                <div key={item.id} className="bg-[#18181c] border border-white/[0.06] rounded-2xl p-3 space-y-1.5">
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                      <img
                                        src={item.avatar_url || "/defaults/default-avatar.svg"}
                                        alt={item.runner_name}
                                        className="w-6 h-6 rounded-full object-cover shrink-0"
                                      />
                                      <span className="text-xs font-bold text-white break-words pr-1">{item.runner_name}</span>
                                      <span className="text-[11px] font-black text-[#FC4C02] shrink-0">{item.distance_km} km</span>
                                      <span className="text-[10px] text-sky-400 shrink-0">{item.avg_pace}</span>
                                    </div>
                                    <button
                                      onClick={() => handleToggleFeedLike(item.id)}
                                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold border transition ${
                                        item.has_liked
                                          ? "bg-rose-500/20 border-rose-500/40 text-rose-300"
                                          : "bg-white/5 border-white/10 text-zinc-400 hover:text-white"
                                      }`}
                                    >
                                      ❤️ {item.likes_count || 0}
                                    </button>
                                  </div>
                                  {item.ai_comment && (
                                    <p className="text-[11px] text-zinc-400 line-clamp-2 leading-snug">👨‍🏫 {item.ai_comment}</p>
                                  )}
                                  {Array.isArray(item.likers) && item.likers.length > 0 && (
                                    <div className="flex items-center gap-1.5 pt-1 border-t border-white/[0.04]">
                                      <div className="flex items-center -space-x-1.5">
                                        {item.likers.slice(0, 6).map((lk: any) => (
                                          <img
                                            key={lk.user_id}
                                            src={lk.avatar_url || "/defaults/default-avatar.svg"}
                                            alt={lk.display_name || "跑友"}
                                            className="w-4 h-4 rounded-full object-cover border border-[#18181c]"
                                          />
                                        ))}
                                      </div>
                                      <span className="text-[10px] text-zinc-400 truncate">
                                        {item.likers.slice(0, 4).map((lk: any) => lk.display_name || "跑友").join("、")}
                                        {item.likers.length > 4 ? ` 等${item.likers.length}人赞了` : " 赞了"}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}

                          {(mentorshipOverview?.my_mentor || (mentorshipOverview?.my_mentees || []).length > 0) && (
                            <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-2xl px-4 py-3 space-y-2">
                              {mentorshipOverview?.my_mentor && (
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="text-sm shrink-0">🥋</span>
                                    <span className="font-extrabold text-emerald-300 break-words">
                                      师傅：{mentorshipOverview.my_mentor.display_name}
                                      {mentorshipOverview.my_mentor.marathon_pb_str
                                        ? ` (全马PB ${mentorshipOverview.my_mentor.marathon_pb_str})`
                                        : ""}
                                    </span>
                                  </div>
                                  <Link href="/dashboard/team" className="text-[11px] font-bold text-emerald-300 hover:underline shrink-0">
                                    传帮带 ›
                                  </Link>
                                </div>
                              )}
                              {(mentorshipOverview?.my_mentees || []).map((mt: any) => (
                                <Link
                                  key={mt.mentee_id}
                                  href={`/dashboard/analysis?student_user_id=${encodeURIComponent(mt.mentee_id)}`}
                                  className="flex items-center justify-between text-xs bg-[#121215]/70 hover:bg-[#18181c] rounded-xl px-3 py-2 transition"
                                >
                                  <div className="min-w-0">
                                    <span className="font-bold text-white">徒弟：{mt.display_name}</span>
                                    <span className="text-[11px] text-zinc-400 ml-2">
                                      7天 {mt.training_summary?.week_km || 0}k · 本月 {mt.training_summary?.month_km || 0}k
                                    </span>
                                  </div>
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 shrink-0">
                                    TSB {mt.training_summary?.tsb ?? 0} ›
                                  </span>
                                </Link>
                              ))}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="py-8 text-center space-y-3">
                          <Users className="w-8 h-8 text-zinc-600 mx-auto" />
                          <div className="text-xs text-zinc-400">加入或创建跑团，与队友比拼月度跑量、结对师徒传帮带</div>
                          <Link href="/dashboard/team" className="inline-block px-4 py-2 rounded-xl text-xs font-bold bg-[#FC4C02] text-white">
                            探索跑团 ›
                          </Link>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {activeModule === "activities" && (
                  <div className="space-y-4">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3.5 border-b border-[var(--rgm-divider)]">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <h3 className="text-base sm:text-lg font-black text-[var(--rgm-text)]">🏃 近期跑步记录</h3>
                        <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-300">
                          {selectedMonth}月累计 {totalMonthKm} km
                        </span>
                        <span className="text-xs text-zinc-400">
                          {monthActivities.length} 次 · 均速 <b className="text-sky-400">{avgMonthPaceStr}</b> · TRIMP{" "}
                          <b className="text-amber-400">{totalMonthTrimp}</b>
                        </span>
                      </div>
                      <div className="flex items-center gap-2 self-start md:self-auto">
                        {!isViewingCurrentMonth && (
                          <button
                            onClick={handleResetToCurrentMonth}
                            className="px-2.5 py-1 rounded-lg text-[11px] bg-white/5 hover:bg-[#FC4C02]/20 text-zinc-300 hover:text-[#FC4C02] transition"
                          >
                            回到当月
                          </button>
                        )}
                        <div className="flex items-center bg-[#18181c] border border-white/10 rounded-xl p-1">
                          <button
                            onClick={() => handleSwitchMonth(-1)}
                            disabled={loadingMonthActs}
                            className="p-1 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white transition disabled:opacity-30"
                            title="上一个月"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                          <span className="px-2 text-xs font-bold text-white min-w-[84px] text-center">
                            {selectedYear}年{selectedMonth}月
                          </span>
                          <button
                            onClick={() => handleSwitchMonth(1)}
                            disabled={isViewingCurrentMonth || loadingMonthActs}
                            className="p-1 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white transition disabled:opacity-30 disabled:cursor-not-allowed"
                            title="下一个月"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="divide-y divide-white/[0.06]">
                      {loadingMonthActs ? (
                        <div className="py-10 flex items-center justify-center gap-2 text-zinc-400 text-xs">
                          <Loader2 className="w-4 h-4 text-[#FC4C02] animate-spin" />
                          正在加载...
                        </div>
                      ) : monthActivities.length === 0 ? (
                        <div className="py-10 text-center text-zinc-500 text-xs space-y-1.5">
                          <div className="text-2xl">👟</div>
                          <div>
                            {selectedYear}年{selectedMonth}月 暂无跑步记录
                          </div>
                          {isViewingCurrentMonth && <p className="text-[11px] text-zinc-600">跑完后点击右上角「同步手表数据」</p>}
                        </div>
                      ) : (
                        displayedMonthActivities.map((act: any) => {
                          const mode = act.exclude_mode || "normal";
                          const rawJournal = act.ai_journal || act.ai_comment;
                          let reviewText = "";
                          if (typeof rawJournal === "string") {
                            const trimmed = rawJournal.trim();
                            if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
                              try {
                                const parsed = JSON.parse(trimmed);
                                reviewText = String(
                                  parsed?.evaluation || parsed?.summary || parsed?.critique || parsed?.content || ""
                                );
                              } catch {
                                reviewText = trimmed;
                              }
                            } else {
                              reviewText = trimmed;
                            }
                          } else if (rawJournal && typeof rawJournal === "object") {
                            reviewText = String(
                              rawJournal.evaluation || rawJournal.summary || rawJournal.critique || rawJournal.content || ""
                            );
                          }
                          return (
                            <div key={act.id} className={`py-4 space-y-2.5 ${mode === "excluded" ? "opacity-50" : ""}`}>
                              <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                                <div className="min-w-0 flex-1">
                                  <div className="font-extrabold text-[15px] text-white flex items-center gap-2 flex-wrap">
                                    <span className="break-words pr-1">{act.name}</span>
                                    {mode === "normal" && act.workout_effective_vdot && (
                                      <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#FC4C02]/15 text-[#FC4C02]">
                                        ⚡ VDOT {act.workout_effective_vdot}
                                      </span>
                                    )}
                                    {mode === "ignore_vdot" && (
                                      <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-sky-500/15 text-sky-300">
                                        🤝 陪跑不计 VDOT
                                      </span>
                                    )}
                                    {mode === "excluded" && (
                                      <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-zinc-500/20 text-zinc-300">
                                        🚫 已忽略
                                      </span>
                                    )}
                                    {act.elevation_gain_meters > 0 && (
                                      <span className="text-[11px] font-semibold text-zinc-400">
                                        ⛰️ +{Math.round(act.elevation_gain_meters)}m
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-xs text-zinc-500 mt-1 flex items-center gap-1 flex-wrap">
                                    <Clock className="w-3 h-3" />
                                    {formatActivityTime(act.start_time)}
                                    {(() => {
                                      const movSec = Number(act.moving_time_seconds || 0);
                                      const elapSec = Math.max(movSec, Number(act.elapsed_time_seconds || 0));
                                      const restSec = Math.max(0, Number(act.rest_time_seconds ?? (elapSec - movSec)));
                                      if (movSec <= 0 && elapSec <= 0) return null;
                                      if (restSec >= 60) {
                                        return (
                                          <>
                                            <span className="ml-2 text-zinc-400">
                                              · 总耗时 {formatDurationSeconds(elapSec)} · 总奔跑{" "}
                                              <span className="text-emerald-400 font-semibold">{formatDurationSeconds(movSec)}</span>
                                            </span>
                                            <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/25 text-[10px] font-semibold">
                                              ⏸️ 打卡/休息 {formatDurationSeconds(restSec)}
                                            </span>
                                          </>
                                        );
                                      }
                                      return <span className="ml-2">· 用时 {formatDurationSeconds(movSec)}</span>;
                                    })()}
                                  </div>
                                </div>

                                <div className="flex items-center justify-between xl:justify-end gap-4 text-xs flex-wrap">
                                  <div className="flex items-center gap-5 tabular-nums">
                                    <div>
                                      <span className="text-zinc-500 font-semibold block text-[10px]">里程</span>
                                      <span className="font-black text-base text-white">
                                        {act.distance_km} <small className="text-[11px] font-semibold text-zinc-400">km</small>
                                      </span>
                                    </div>
                                    <div>
                                      <span className="text-zinc-500 font-semibold block text-[10px]">配速</span>
                                      <span className="font-extrabold text-sm text-sky-400">{act.avg_pace_str}</span>
                                    </div>
                                    <div>
                                      <span className="text-zinc-500 font-semibold block text-[10px]">心率</span>
                                      <span className="font-extrabold text-sm text-rose-400">
                                        {act.average_heartrate || "—"}{" "}
                                        {act.average_heartrate && <small className="text-[10px] font-semibold text-zinc-500">bpm</small>}
                                      </span>
                                    </div>
                                    <div>
                                      <span className="text-zinc-500 font-semibold block text-[10px]">负荷</span>
                                      <span className="font-extrabold text-sm text-amber-400">{act.trimp || "—"}</span>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-1.5">
                                    <button
                                      onClick={() => setExpandedTrackId(expandedTrackId === act.id ? null : act.id)}
                                      className={`p-1.5 rounded-lg text-xs border transition ${
                                        expandedTrackId === act.id
                                          ? "bg-[#FC4C02] text-white border-[#FC4C02]"
                                          : "bg-white/5 hover:bg-white/10 text-zinc-300 border-white/5"
                                      }`}
                                      title="轨迹地图"
                                    >
                                      🗺️
                                    </button>
                                    <button
                                      onClick={() => {
                                        setShareCardActivityId(act.id);
                                        setShareCardModalOpen(true);
                                      }}
                                      className="p-1.5 rounded-lg text-xs border bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 border-sky-400/30 transition"
                                      title="朋友圈分享卡"
                                    >
                                      📸
                                    </button>
                                    <select
                                      value={mode}
                                      disabled={updatingExcludeId === act.id}
                                      onChange={(e) =>
                                        handleUpdateExcludeMode(
                                          act.id,
                                          e.target.value as "normal" | "ignore_vdot" | "excluded"
                                        )
                                      }
                                      title="统计设定：是否计入跑量 / VDOT"
                                      className="bg-[#18181c] border border-white/10 rounded-lg text-[11px] text-zinc-300 px-1.5 py-1.5 focus:outline-none focus:border-[#FC4C02]/50 disabled:opacity-50"
                                    >
                                      <option value="normal">⚙️ 正常计入</option>
                                      <option value="ignore_vdot">🤝 陪跑不计 VDOT</option>
                                      <option value="excluded">🚫 忽略此记录</option>
                                    </select>
                                  </div>
                                </div>
                              </div>

                              {reviewText && (
                                <div
                                  onClick={() => setExpandedTrackId(expandedTrackId === act.id ? null : act.id)}
                                  title="点击展开完整复盘与轨迹"
                                  className={`bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] border-l-[3px] border-l-purple-500 rounded-r-xl px-3.5 py-2.5 text-xs text-[var(--rgm-text-2)] leading-relaxed cursor-pointer transition ${
                                    expandedTrackId === act.id ? "" : "line-clamp-2"
                                  }`}
                                >
                                  <strong className="font-bold text-purple-300">Canova 复盘：</strong>
                                  {reviewText}
                                </div>
                              )}

                              {expandedTrackId === act.id && (
                                <div className="pt-2 animate-in fade-in duration-200">
                                  <RouteMapPreview
                                    activityId={act.id}
                                    trackData={act.gps_track_data}
                                    mapImageUrl={act.map_image_url}
                                    activityName={act.name}
                                    distanceMeters={act.distance_meters || (act.distance_km ? act.distance_km * 1000 : 0)}
                                    elevationGain={act.elevation_gain_meters}
                                    avgPace={act.avg_pace_str}
                                    movingTimeSeconds={act.moving_time_seconds}
                                    elapsedTimeSeconds={act.elapsed_time_seconds}
                                    eagerFetch={true}
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>

                    {!loadingMonthActs && monthActivities.length > 4 && (
                      <button
                        onClick={() => setShowAllMonthActs(!showAllMonthActs)}
                        className="w-full py-2.5 rounded-2xl text-xs font-bold text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] transition cursor-pointer"
                      >
                        {showAllMonthActs ? "收起记录 ▴" : `查看当月全部 ${monthActivities.length} 条跑步记录 ▾`}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      <GarminConnectModal
        open={garminModalOpen}
        onClose={() => setGarminModalOpen(false)}
        uid={user?.id}
        initialBrand={modalBrand}
        onSuccess={() => user && loadDashboardData(user.id)}
      />

      <OrgRequirementModal
        isOpen={showOrgReminderModal}
        onClose={() => {
          setShowOrgReminderModal(false);
          if (user?.id) {
            sessionStorage.setItem(`org_reminder_dismissed_${user.id}`, "1");
          }
        }}
        reminder={orgReminder}
        onNavigateToProfile={handleGoToRequiredFields}
      />

      {checkinLogModalOpen && todayWorkout && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[#18181c] border border-white/10 rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h3 className="text-base font-black text-white">📝 今日训练打卡 · 感受 · 备注 · 照片</h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {todayWorkout.date || "今日"} · {todayWorkout.title}（小程序与网页实时同步）
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCheckinLogModalOpen(false)}
                className="px-2.5 py-1 rounded-xl bg-white/5 text-zinc-400 hover:text-white text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div>
                <label className="text-zinc-200 font-bold block mb-2">😊 今日训练感受标签</label>
                <div className="grid grid-cols-3 gap-2">
                  {WEB_FEELING_TAGS.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setCheckinFeelingTag(checkinFeelingTag === tag ? "" : tag)}
                      className={`py-2 px-2 rounded-xl font-bold border transition cursor-pointer ${
                        checkinFeelingTag === tag
                          ? "bg-emerald-500/20 border-emerald-500 text-emerald-300"
                          : "bg-[#121215] border-white/10 text-zinc-300 hover:text-white"
                      }`}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-zinc-200 font-bold">🔥 主观体感强度 (RPE 1-10)</label>
                  <span className="text-[11px] text-zinc-400">1-3轻松 · 4-6适中 · 7-8吃力 · 9-10极限</span>
                </div>
                <div className="grid grid-cols-10 gap-1.5">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setCheckinRpe(checkinRpe === n ? null : n)}
                      className={`py-2 rounded-xl font-mono font-black border transition cursor-pointer ${
                        checkinRpe === n
                          ? n >= 8
                            ? "bg-rose-500 text-white border-rose-400"
                            : n >= 5
                            ? "bg-amber-500 text-black border-amber-400"
                            : "bg-emerald-500 text-black border-emerald-400"
                          : "bg-[#121215] border-white/10 text-zinc-400 hover:text-white"
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-zinc-200 font-bold block mb-1.5">💬 训练备注与心得</label>
                <textarea
                  rows={3}
                  value={checkinNotes}
                  onChange={(e) => setCheckinNotes(e.target.value)}
                  placeholder="记录今日配速体感、心率表现、天气路况或身体反应..."
                  className="w-full bg-[#121215] border border-white/10 rounded-2xl px-3.5 py-2.5 text-white placeholder-zinc-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-zinc-200 font-bold">📸 打卡照片（最多 3 张，可同步生成分享卡）</label>
                  <span className="text-zinc-400">
                    {checkinWorkoutPhotos.length + checkinNewPhotosBase64.length}/3
                  </span>
                </div>
                <div className="flex items-center gap-3 flex-wrap">
                  {checkinWorkoutPhotos.map((url, idx) => (
                    <div
                      key={`saved-${idx}`}
                      className="relative w-20 h-20 rounded-2xl overflow-hidden border border-white/15"
                    >
                      <img src={url} alt="已上传" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() =>
                          setCheckinWorkoutPhotos((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/75 text-white text-[10px] flex items-center justify-center cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                  {checkinNewPhotosBase64.map((b64, nIdx) => (
                    <div
                      key={`new-${nIdx}`}
                      className="relative w-20 h-20 rounded-2xl overflow-hidden border border-emerald-500/40"
                    >
                      <img src={b64} alt="待上传" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() =>
                          setCheckinNewPhotosBase64((prev) => prev.filter((_, i) => i !== nIdx))
                        }
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/75 text-white text-[10px] flex items-center justify-center cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                  {checkinWorkoutPhotos.length + checkinNewPhotosBase64.length < 3 && (
                    <label className="w-20 h-20 rounded-2xl bg-[#121215] border-2 border-dashed border-white/20 hover:border-emerald-400 flex flex-col items-center justify-center gap-1 cursor-pointer transition">
                      <span className="text-lg">📷</span>
                      <span className="text-[10px] text-zinc-400 font-bold">添加照片</span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={handleWebPhotoUploadChange}
                        className="hidden"
                      />
                    </label>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-white/10">
              <button
                type="button"
                onClick={() => setCheckinLogModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-white/10 text-xs font-bold text-zinc-400 hover:text-white cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSaveWebCheckinLog}
                disabled={savingCheckinLog}
                className="px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:opacity-95 text-white text-xs font-black shadow-lg transition cursor-pointer disabled:opacity-50"
              >
                {savingCheckinLog ? "保存同步中..." : "💾 保存打卡记录"}
              </button>
            </div>
          </div>
        </div>
      )}

      <PersonalShareCardModal
        open={shareCardModalOpen}
        onClose={() => setShareCardModalOpen(false)}
        uid={user?.id}
        activityId={shareCardActivityId}
      />

      {user?.id && (
        <PersonalReportModal
          isOpen={personalReportModalOpen}
          onClose={() => setPersonalReportModalOpen(false)}
          userId={user.id}
        />
      )}
      </div>
      <div className="relative z-10">
        <ComplianceFooter />
      </div>
    </AuroraBackground>
  );
}
