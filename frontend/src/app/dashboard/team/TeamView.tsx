"use client";

import { useEffect, useState, useMemo, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Navbar from "@/components/Navbar";
import RouteMapPreview from "@/components/RouteMapPreview";
import CoachPlanReviewModal from "@/components/CoachPlanReviewModal";
import CoachScheduleImportModal from "@/components/CoachScheduleImportModal";
import PersonalReportModal from "@/components/PersonalReportModal";
import ClubArchiveDuesModal from "@/components/ClubArchiveDuesModal";
import ClubMileageRuleModal from "@/components/ClubMileageRuleModal";
import PacerClubRadarPanel from "@/components/PacerClubRadarPanel";
import OrgManagementHub from "@/components/OrgManagementHub";
import CaptainExecutiveCockpit from "@/components/web3/CaptainExecutiveCockpit";
import BatchCritiqueCockpit from "@/components/web3/BatchCritiqueCockpit";
import TargetedRecruitPanel from "@/components/community/TargetedRecruitPanel";
import ShowcaseStudioModal from "@/components/community/ShowcaseStudioModal";
import { dispatchRgmNavIntent } from "@/components/web3/CommandPaletteModal";
import { supabase } from "@/lib/supabase";
import apiClient, { formatBeijingTime } from "@/lib/apiClient";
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
  TextureCardContent,
  TextureCardMeta,
  TextureCardFooter,
  TextureSeparator,
} from "@/components/ui/texture-card";
import {
  downloadCanvasAsPng,
  filterAndSortCoachStudents,
  renderClubInvitePosterCanvas,
  renderClubReportPosterCanvas,
  toPosterImageDataUrl,
} from "@/lib/teamPosterCanvas";
import {
  Users,
  Trophy,
  Plus,
  UserPlus,
  Shield,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  Flame,
  Activity,
  Heart,
  Moon,
  AlertTriangle,
  Calendar,
  Award,
  Crown,
  Edit2,
  Trash2,
  MessageCircle,
  Send,
  Bot,
  FileText,
  X,
  Target,
  TrendingUp,
  UserMinus,
  ArrowRightLeft,
  Eye,
  EyeOff,
  Lock,
  Loader2,
  Clock,
  Download,
  BarChart3,
  Image as ImageIcon,
  Upload,
  Pause,
  Play,
  ClipboardCheck,
  Flag,
  Globe,
  Coins,
  Search,
  MoreHorizontal,
  Maximize2
} from "lucide-react";

type TeamModuleId =
  | "org"
  | "leaderboard"
  | "feed"
  | "mentorship"
  | "events"
  | "coach"
  | "president"
  | "club-info";

const ORG_PROGRAM_OPTIONS = ["中文EMBA", "台大班", "复旦-BI（挪威）", "奥林班", "港大班"];
const GOBI_EDITIONS = Array.from({ length: 21 }, (_, i) => `戈${21 - i}`);
const GOBI_GROUPS = ["A组", "B组", "C组"];

export default function TeamView({ coachWorkbenchMode = false }: { coachWorkbenchMode?: boolean }) {
  const [user, setUser] = useState<any>(null);
  const [userProfile, setUserProfile] = useState<any>(null);
  const [clubs, setClubs] = useState<any[]>([]);
  const [currentClub, setCurrentClub] = useState<any>(null);
  const [currentRole, setCurrentRole] = useState<string>("member");
  const [clubSuspended, setClubSuspended] = useState(false);
  const [clubSuspensionReason, setClubSuspensionReason] = useState("");

  // Tab: 'leaderboard', 'president', 'coach', 'events'
  const [activeTab, setActiveTab] = useState<"leaderboard" | "president" | "coach" | "events">(
    coachWorkbenchMode ? "coach" : "leaderboard"
  );
  const [activeTeamModule, setActiveTeamModule] = useState<TeamModuleId | null>(
    coachWorkbenchMode ? "coach" : null
  );
  const [coachViewMode, setCoachViewMode] = useState<"compass" | "critique">("compass");
  const [pendingWeb3Intent, setPendingWeb3Intent] = useState<{
    open?: string | null;
    orgAction?: string | null;
  } | null>(null);

  // Data states
  const [loading, setLoading] = useState(true);
  const [dashboardMetrics, setDashboardMetrics] = useState<any>(null);
  const [leaderboard, setLeaderboard] = useState<any[]>([]);
  const [leaderboardTab, setLeaderboardTab] = useState<"distance" | "points">("distance");
  const [pointsLbRange, setPointsLbRange] = useState<"month" | "year" | "all">("month");
  const [pointsLbData, setPointsLbData] = useState<any>(null);
  const [loadingPointsLb, setLoadingPointsLb] = useState<boolean>(false);
  const [autoClosedClubNotice, setAutoClosedClubNotice] = useState<string | null>(null);
  const [members, setMembers] = useState<any[]>([]);
  const [coachCockpit, setCoachCockpit] = useState<any>(null);
  const [coachSortOrder, setCoachSortOrder] = useState<"danger_first" | "peak_first">("danger_first");
  const [coachStatusFilter, setCoachStatusFilter] = useState<string>("all");
  const [coachPlanFilter, setCoachPlanFilter] = useState<"all" | "draft_pending" | "published" | "none" | "alert">("all");
  const [coachGroupFilter, setCoachGroupFilter] = useState<string>("all");
  const [coachSearchQuery, setCoachSearchQuery] = useState<string>("");
  const [selectedStudentForPlan, setSelectedStudentForPlan] = useState<any | null>(null);
  const [batchGeneratingDrafts, setBatchGeneratingDrafts] = useState<boolean>(false);

  const sortedCoachStudents = useMemo(
    () =>
      filterAndSortCoachStudents(coachCockpit?.students || [], {
        statusFilter: coachStatusFilter,
        groupFilter: coachGroupFilter,
        planFilter: coachPlanFilter,
        searchQuery: coachSearchQuery,
        sortOrder: coachSortOrder,
      }),
    [coachCockpit?.students, coachStatusFilter, coachGroupFilter, coachPlanFilter, coachSearchQuery, coachSortOrder]
  );
  const [events, setEvents] = useState<any[]>([]);
  const [feed, setFeed] = useState<any[]>([]);
  const [feedTotal, setFeedTotal] = useState<number>(0);
  const [hasMoreFeed, setHasMoreFeed] = useState<boolean>(false);
  const [loadingMoreFeed, setLoadingMoreFeed] = useState<boolean>(false);
  const [isFeedExpanded, setIsFeedExpanded] = useState<boolean>(false);
  const [feedMonthInfo, setFeedMonthInfo] = useState<any>(null);

  // Social interaction state
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>({});
  const [submittingComment, setSubmittingComment] = useState<Record<string, boolean>>({});

  // Modals & form states
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [showOrgJoinModal, setShowOrgJoinModal] = useState(false);
  const [showAllClubsModal, setShowAllClubsModal] = useState(false);
  const [showCreateEventModal, setShowCreateEventModal] = useState(false);
  const [editingEvent, setEditingEvent] = useState<any>(null);
  const [selectedStudentForReport, setSelectedStudentForReport] = useState<any | null>(null);

  // Org Join Form States with Privacy Toggles
  const [orgJoining, setOrgJoining] = useState(false);
  const [orgInviteCode, setOrgInviteCode] = useState("");
  const [orgRealName, setOrgRealName] = useState("");
  const [orgGender, setOrgGender] = useState<"male" | "female">("male");
  const [orgDob, setOrgDob] = useState("");
  const [orgProgram, setOrgProgram] = useState("中文EMBA");
  const [orgClassDetail, setOrgClassDetail] = useState("");
  const [orgClassName, setOrgClassName] = useState("");
  const [orgGobiType, setOrgGobiType] = useState<"new" | "vet">("new");
  const [orgGobiEdition, setOrgGobiEdition] = useState("戈20");
  const [orgGobiGroup, setOrgGobiGroup] = useState("A组");
  const [orgPhone, setOrgPhone] = useState("");
  const [orgIdCard, setOrgIdCard] = useState("");
  const [orgPassport, setOrgPassport] = useState("");
  const [orgEmergencyContact, setOrgEmergencyContact] = useState("");
  const [orgClothingSize, setOrgClothingSize] = useState("");
  const [orgShoeSize, setOrgShoeSize] = useState("");
  const [orgMarathonPb, setOrgMarathonPb] = useState("");
  const [orgHealthChecked, setOrgHealthChecked] = useState(true);
  const [joinOrgFieldRules, setJoinOrgFieldRules] = useState<any[]>([]);

  const [showOrgRealName, setShowOrgRealName] = useState(false);
  const [showOrgDob, setShowOrgDob] = useState(false);
  const [showOrgIdCard, setShowOrgIdCard] = useState(false);
  const [showOrgPassport, setShowOrgPassport] = useState(false);
  const [showOrgPhone, setShowOrgPhone] = useState(false);

  // Organization Organizer (大群主理人 / 管理员 — 无需超级管理员密码即可管理本大群) states
  const [userOrgs, setUserOrgs] = useState<any[]>([]);
  const [activeManagedOrg, setActiveManagedOrg] = useState<any | null>(null);
  const [showOrgSettingsModal, setShowOrgSettingsModal] = useState(false);
  const [editOrgName, setEditOrgName] = useState("");
  const [editOrgCity, setEditOrgCity] = useState("上海");
  const [editOrgDesc, setEditOrgDesc] = useState("");
  const [editOrgJoinMode, setEditOrgJoinMode] = useState<"free" | "invite">("invite");
  const [editOrgInviteCode, setEditOrgInviteCode] = useState("");
  const [savingOrgSettings, setSavingOrgSettings] = useState(false);
  const [orgSettingsSubClubs, setOrgSettingsSubClubs] = useState<any[]>([]);
  const [togglingOfficialClubId, setTogglingOfficialClubId] = useState<string | null>(null);

  const [showOrgFieldRulesModal, setShowOrgFieldRulesModal] = useState(false);
  const [orgFieldRules, setOrgFieldRules] = useState<any[]>([]);
  const [loadingOrgFieldRules, setLoadingOrgFieldRules] = useState(false);
  const [savingOrgFieldRules, setSavingOrgFieldRules] = useState(false);

  const [showOrgRosterModal, setShowOrgRosterModal] = useState(false);
  const [orgRosterMembers, setOrgRosterMembers] = useState<any[]>([]);
  const [orgRosterSearch, setOrgRosterSearch] = useState("");
  const [orgRosterStatusFilter, setOrgRosterStatusFilter] = useState<"all" | "pending" | "confirmed">("all");
  const [loadingOrgRoster, setLoadingOrgRoster] = useState(false);
  const [orgConfirmingUid, setOrgConfirmingUid] = useState<string | null>(null);
  const [orgUpdatingRoleUid, setOrgUpdatingRoleUid] = useState<string | null>(null);
  const [adminTokenForSquad, setAdminTokenForSquad] = useState<string | null>(null);
  const [updatingSquadLogo, setUpdatingSquadLogo] = useState(false);
  const [updatingClubLogo, setUpdatingClubLogo] = useState(false);
  const [editClubName, setEditClubName] = useState("");
  const [editClubCity, setEditClubCity] = useState("上海");
  const [editClubDesc, setEditClubDesc] = useState("");
  const [editClubLogo, setEditClubLogo] = useState("");
  const [savingClubInfo, setSavingClubInfo] = useState(false);

  const isCurrentClubOwner = Boolean(
    currentClub &&
      !currentClub.is_virtual_unaffiliated &&
      (currentRole === "owner" || (Boolean(user?.id) && currentClub.owner_id === user?.id))
  );
  const isRegularClubManager = Boolean(
    currentClub &&
      !currentClub.is_virtual_unaffiliated &&
      currentClub.club_type !== "race_squad" &&
      (isCurrentClubOwner || currentRole === "coach" || Boolean(user?.is_admin))
  );

  useEffect(() => {
    if (!currentClub) return;
    setEditClubName(currentClub.name || "");
    setEditClubCity(currentClub.city || "上海");
    setEditClubDesc(currentClub.description || "");
    setEditClubLogo(currentClub.logo_url || "");
  }, [currentClub?.id, currentClub?.logo_url, currentClub?.name, currentClub?.city, currentClub?.description]);

  async function handleQuickUpdateRegularClubLogo(file: File) {
    if (!currentClub?.id || !user?.id || !file) return;
    if (!file.type.startsWith("image/")) {
      showToast("请选择有效的图片文件（JPG, PNG, WebP 等）");
      return;
    }
    setUpdatingClubLogo(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const upRes = await apiClient.post("/api/team/upload-logo", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const newUrl = upRes.data?.logo_url || upRes.data?.url;
      if (!newUrl) throw new Error("未返回图片地址");
      const updRes = await apiClient.put(`/api/team/${encodeURIComponent(currentClub.id)}/info`, {
        operator_uid: user.id,
        logo_url: newUrl,
      });
      const savedLogo = updRes.data?.club?.logo_url || newUrl;
      setEditClubLogo(savedLogo);
      setCurrentClub((prev: any) => (prev ? { ...prev, logo_url: savedLogo } : prev));
      setClubs((prev) => prev.map((c) => (c.id === currentClub.id ? { ...c, logo_url: savedLogo } : c)));
      showToast("跑团 Logo 已更新！");
    } catch (e: any) {
      showToast(e?.response?.data?.detail || e?.message || "更新跑团 Logo 失败");
    } finally {
      setUpdatingClubLogo(false);
    }
  }

  async function handleSaveRegularClubInfo(e: React.FormEvent) {
    e.preventDefault();
    if (!currentClub?.id || !user?.id || savingClubInfo) return;
    const cleanName = editClubName.trim();
    if (!cleanName) {
      showToast("跑团名称不能为空");
      return;
    }
    setSavingClubInfo(true);
    try {
      const res = await apiClient.put(`/api/team/${encodeURIComponent(currentClub.id)}/info`, {
        operator_uid: user.id,
        name: cleanName,
        city: editClubCity.trim() || "上海",
        description: editClubDesc.trim(),
        logo_url: editClubLogo.trim() || undefined,
      });
      const updated = res.data?.club;
      if (updated) {
        setCurrentClub((prev: any) => (prev ? { ...prev, ...updated } : prev));
        setClubs((prev) => prev.map((c) => (c.id === currentClub.id ? { ...c, ...updated } : c)));
      }
      showToast(res.data?.message || "跑团资料已保存！");
    } catch (err: any) {
      showToast(err?.response?.data?.detail || err?.message || "保存跑团资料失败");
    } finally {
      setSavingClubInfo(false);
    }
  }

  useEffect(() => {
    try {
      const tk = localStorage.getItem("rgm_admin_token");
      if (tk) setAdminTokenForSquad(tk);
    } catch {}
  }, []);

  async function handleQuickUpdateRaceSquadLogo(file: File) {
    if (!currentClub?.id || !adminTokenForSquad || !file) return;
    if (!file.type.startsWith("image/")) {
      showToast("请选择有效的图片文件（JPG, PNG, WebP 等）");
      return;
    }
    setUpdatingSquadLogo(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const headers = { Authorization: `Bearer ${adminTokenForSquad}` };
      const upRes = await apiClient.post("/api/admin/upload-club-logo", formData, {
        headers: { ...headers, "Content-Type": "multipart/form-data" },
      });
      const newUrl = upRes.data?.logo_url || upRes.data?.url;
      if (!newUrl) throw new Error("未返回图片地址");
      const updRes = await apiClient.put(
        `/api/races/admin/squads/${encodeURIComponent(currentClub.id)}`,
        { logo_url: newUrl },
        { headers }
      );
      const savedLogo = updRes.data?.squad?.logo_url || newUrl;
      setCurrentClub((prev: any) => (prev ? { ...prev, logo_url: savedLogo } : prev));
      setClubs((prev) => prev.map((c) => (c.id === currentClub.id ? { ...c, logo_url: savedLogo } : c)));
      showToast("赛事跑团 Logo 已更新！");
    } catch (e: any) {
      showToast(e?.response?.data?.detail || e?.message || "更新赛事团 Logo 失败（需超级管理员登录态）");
    } finally {
      setUpdatingSquadLogo(false);
    }
  }

  const managedOrgs = useMemo(
    () =>
      userOrgs.filter(
        (o: any) =>
          o.is_organizer ||
          o.role === "owner" ||
          o.role === "admin" ||
          (Boolean(user?.id) && o.owner_id === user.id)
      ),
    [userOrgs, user?.id]
  );

  const lastSyncedClubIdRef = useRef<string>("");
  useEffect(() => {
    if (!currentClub?.id || managedOrgs.length === 0) return;
    if (lastSyncedClubIdRef.current === currentClub.id) return;
    lastSyncedClubIdRef.current = currentClub.id;
    if (currentClub.org_id) {
      const matched = managedOrgs.find((o: any) => o.id === currentClub.org_id);
      if (matched) {
        setActiveManagedOrg(matched);
      }
    }
  }, [currentClub?.id, currentClub?.org_id, managedOrgs]);

  // Organization Cross-Club Report & Sub-Club PK (📊 大群全域报表与分跑团PK) states
  const [showOrgReportModal, setShowOrgReportModal] = useState(false);
  const [orgReportData, setOrgReportData] = useState<any | null>(null);
  const [loadingOrgReport, setLoadingOrgReport] = useState(false);
  const [orgReportPeriodType, setOrgReportPeriodType] = useState<"week" | "month">("week");
  const [orgReportPeriodOffset, setOrgReportPeriodOffset] = useState<number>(0); // 0 = current, -1 = previous
  const [orgReportTrailMode, setOrgReportTrailMode] = useState<"include" | "exclude_pace" | "exclude_all">("include");
  const [orgReportTab, setOrgReportTab] = useState<"clubs_pk" | "members" | "unaffiliated">("clubs_pk");
  const [orgClubPkSortBy, setOrgClubPkSortBy] = useState<"avg_km" | "total_km" | "attendance" | "achievement">("avg_km");
  const [orgReportClubFilter, setOrgReportClubFilter] = useState<string>("all");
  const [orgReportMemberSearch, setOrgReportMemberSearch] = useState<string>("");
  const [copiedOrgReportText, setCopiedOrgReportText] = useState(false);
  const [assigningMemberClubMap, setAssigningMemberClubMap] = useState<Record<string, string>>({});
  const [assigningMemberLoadingUid, setAssigningMemberLoadingUid] = useState<string | null>(null);

  // Organization Cross-Club Events (🚩 跨跑团联合活动：大合练 & 分跑团对抗赛) states
  const [showOrgEventsModal, setShowOrgEventsModal] = useState(false);
  const [orgEventsData, setOrgEventsData] = useState<any | null>(null);
  const [loadingOrgEvents, setLoadingOrgEvents] = useState(false);
  const [creatingOrgEvent, setCreatingOrgEvent] = useState(false);
  const [orgEvtType, setOrgEvtType] = useState<"group_run" | "distance_challenge">("group_run");
  const [orgEvtTitle, setOrgEvtTitle] = useState("");
  const [orgEvtMeetTime, setOrgEvtMeetTime] = useState("");
  const [orgEvtEndDate, setOrgEvtEndDate] = useState("");
  const [orgEvtLocation, setOrgEvtLocation] = useState("世纪公园音乐广场");
  const [orgEvtTargetKm, setOrgEvtTargetKm] = useState<number>(20);
  const [orgEvtPaceReq, setOrgEvtPaceReq] = useState("A组(430) / B组(500) / C组(530) / 健康组(600)");
  const [orgEvtRules, setOrgEvtRules] = useState("");
  const [orgEvtScopeMode, setOrgEvtScopeMode] = useState<"all" | "selected">("all");
  const [orgEvtSelectedClubs, setOrgEvtSelectedClubs] = useState<string[]>([]);

  const [allClubs, setAllClubs] = useState<any[]>([]);
  const [raceSquads, setRaceSquads] = useState<any[]>([]);
  const [squadRegModalData, setSquadRegModalData] = useState<any | null>(null);
  const [clubDiscoverCity, setClubDiscoverCity] = useState<string>("全部");
  const [clubDiscoverCities, setClubDiscoverCities] = useState<string[]>(["全部"]);
  const [clubDiscoverSearch, setClubDiscoverSearch] = useState<string>("");

  const filteredDiscoverSquads = useMemo(() => {
    const q = clubDiscoverSearch.trim().toLowerCase();
    // 赛事参加者团严格不限所在地：仅支持关键词检索，绝不受城市筛选隐藏
    if (!q) return raceSquads;
    return raceSquads.filter((sq: any) => {
      const hay = `${sq.name || ""} ${sq.race_name || ""} ${sq.race_location || ""} ${sq.city || ""} ${sq.description || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [raceSquads, clubDiscoverSearch]);

  const filteredDiscoverRegularClubs = useMemo(() => {
    const q = clubDiscoverSearch.trim().toLowerCase();
    return allClubs.filter((club: any) => {
      if (club.club_type === "race_squad") return false;
      if (
        clubDiscoverCity !== "全部" &&
        !club.location_unrestricted &&
        (club.city || "上海") !== clubDiscoverCity
      ) {
        return false;
      }
      if (!q) return true;
      const hay = `${club.name || ""} ${club.city || ""} ${club.org_name || ""} ${club.owner_name || ""} ${club.description || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [allClubs, clubDiscoverCity, clubDiscoverSearch]);
  const [joiningRaceSquad, setJoiningRaceSquad] = useState<any | null>(null);
  const [joinSquadPace, setJoinSquadPace] = useState<string>("🏃 完赛集结组");
  const [joinSquadTargetTime, setJoinSquadTargetTime] = useState<string>("4:00:00");
  const [joinSquadSyncPlan, setJoinSquadSyncPlan] = useState<boolean>(true);
  const [joiningRaceSquadSubmitting, setJoiningRaceSquadSubmitting] = useState<boolean>(false);
  const [loadingAllClubs, setLoadingAllClubs] = useState(false);
  const [joiningClubId, setJoiningClubId] = useState<string | null>(null);
  const [showcaseStudioMode, setShowcaseStudioMode] = useState<"club" | "coach" | null>(null);
  const [inlineInviteClubId, setInlineInviteClubId] = useState<string | null>(null);
  const [inlineInviteCode, setInlineInviteCode] = useState("");

  // Club Report states (Owner only)
  const [showReportModal, setShowReportModal] = useState(false);
  const [showPersonalReportModal, setShowPersonalReportModal] = useState(false);
  const [reportPeriodType, setReportPeriodType] = useState<"week" | "month">("week");
  const [reportPeriodOffset, setReportPeriodOffset] = useState<number>(0);
  const [reportTrailMode, setReportTrailMode] = useState<"include" | "exclude_pace" | "exclude_all">("include");
  const [reportMemberScope, setReportMemberScope] = useState<"primary_only" | "all">("primary_only");
  const [showSlowPaceRuleBanner, setShowSlowPaceRuleBanner] = useState(false);
  const [reportViewMode, setReportViewMode] = useState<"poster" | "text">("poster");
  const [showArchiveDuesModal, setShowArchiveDuesModal] = useState(false);
  const [showMileageRuleModal, setShowMileageRuleModal] = useState(false);
  const [orgArchiveDuesTarget, setOrgArchiveDuesTarget] = useState<any | null>(null);
  const [showAllClubSwitcher, setShowAllClubSwitcher] = useState(false);
  const [showMoreClubActions, setShowMoreClubActions] = useState(false);
  const moreActionsMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showMoreClubActions) return;
    const handleOutside = (e: MouseEvent) => {
      if (moreActionsMenuRef.current && !moreActionsMenuRef.current.contains(e.target as Node)) {
        setShowMoreClubActions(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowMoreClubActions(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [showMoreClubActions]);
  const [primaryClubStatus, setPrimaryClubStatus] = useState<any>(null);
  const [settingPrimaryClub, setSettingPrimaryClub] = useState(false);
  const [creationEligibility, setCreationEligibility] = useState<any>(null);
  const [batchPlanWeeks, setBatchPlanWeeks] = useState<number>(4);
  const [reportData, setReportData] = useState<any>(null);
  const [loadingReport, setLoadingReport] = useState<boolean>(false);
  const [copiedReportText, setCopiedReportText] = useState<boolean>(false);

  const [inviteCodeInput, setInviteCodeInput] = useState("");

  // Club WeChat Invitation & Forwarding (网页版发出跑团邀请 · 转发微信联系人) states
  const [showClubInviteModal, setShowClubInviteModal] = useState(false);
  const [clubInviteShareData, setClubInviteShareData] = useState<any | null>(null);
  const [loadingClubInviteShare, setLoadingClubInviteShare] = useState(false);
  const [clubInviteQrMode, setClubInviteQrMode] = useState<"direct" | "require_code">("direct");
  const [inviteCoverFailedUrls, setInviteCoverFailedUrls] = useState<string[]>([]);
  const [copiedInviteFlag, setCopiedInviteFlag] = useState<"" | "text" | "link" | "code" | "poster">("");
  const [generatingInvitePoster, setGeneratingInvitePoster] = useState(false);

  // Incoming Web Club Invitation Landing Modal (?invite_club_id=...&invite_code=...&inviter_uid=...)
  const [showReceivedInviteModal, setShowReceivedInviteModal] = useState(false);
  const [receivedInviteData, setReceivedInviteData] = useState<any | null>(null);
  const [receivedInviteCodeInput, setReceivedInviteCodeInput] = useState("");
  const [loadingReceivedInvite, setLoadingReceivedInvite] = useState(false);
  const [acceptingReceivedInvite, setAcceptingReceivedInvite] = useState(false);

  // Mentorship (师傅 · 1对1传帮带 · 最多带3位队员 · 同大群可跨跑团) states
  const [mentorshipOverview, setMentorshipOverview] = useState<any>(null);
  const [showMentorshipBindModal, setShowMentorshipBindModal] = useState(false);
  const [mentorshipTargetUid, setMentorshipTargetUid] = useState("");
  const [mentorshipBindRole, setMentorshipBindRole] = useState<"as_mentee" | "as_mentor">("as_mentee");
  const [bindingMentorship, setBindingMentorship] = useState(false);
  const [selectedMenteeDetail, setSelectedMenteeDetail] = useState<any | null>(null);
  const [loadingMenteeDetail, setLoadingMenteeDetail] = useState(false);

  // Club Lifecycle Management states
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [showDissolveModal, setShowDissolveModal] = useState(false);
  const [dissolveConfirmName, setDissolveConfirmName] = useState("");
  const [dissolving, setDissolving] = useState(false);

  // New Members & Unaffiliated Peers Setup Status states
  const [newMembersStatus, setNewMembersStatus] = useState<any[]>([]);
  const [newMembersSummary, setNewMembersSummary] = useState<any>(null);
  const [newMembersFilter, setNewMembersFilter] = useState<"all" | "new_30d" | "needs_setup" | "ready">("all");
  const [remindingMemberUid, setRemindingMemberUid] = useState<string | null>(null);
  const [unaffiliatedPeers, setUnaffiliatedPeers] = useState<any[]>([]);
  const [unaffiliatedPeersSummary, setUnaffiliatedPeersSummary] = useState<any>(null);
  const [unaffiliatedPeerSearch, setUnaffiliatedPeerSearch] = useState<string>("");

  // Anti-Misoperation Modals: Remove Member (Owner) & Leave Club (Member)
  const [removeMemberTarget, setRemoveMemberTarget] = useState<any | null>(null);
  const [removeMemberChecked, setRemoveMemberChecked] = useState<boolean>(false);
  const [removeMemberCountdown, setRemoveMemberCountdown] = useState<number>(0);
  const [removingMemberLoading, setRemovingMemberLoading] = useState<boolean>(false);

  const [showLeaveClubModal, setShowLeaveClubModal] = useState<boolean>(false);
  const [leaveClubChecked, setLeaveClubChecked] = useState<boolean>(false);
  const [leaveClubCountdown, setLeaveClubCountdown] = useState<number>(0);
  const [leavingClubLoading, setLeavingClubLoading] = useState<boolean>(false);

  useEffect(() => {
    if (!removeMemberTarget || removeMemberCountdown <= 0) return;
    const t = setTimeout(() => setRemoveMemberCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [removeMemberTarget, removeMemberCountdown]);

  useEffect(() => {
    if (!showLeaveClubModal || leaveClubCountdown <= 0) return;
    const t = setTimeout(() => setLeaveClubCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [showLeaveClubModal, leaveClubCountdown]);

  const [eventType, setEventType] = useState<"group_run" | "distance_challenge">("group_run");
  const [eventTitle, setEventTitle] = useState("");
  const [eventTargetKm, setEventTargetKm] = useState(15);
  const [eventMeetDate, setEventMeetDate] = useState("");
  const [eventMeetTime, setEventMeetTime] = useState("06:30");
  const [eventLocation, setEventLocation] = useState("");
  const [eventPaceRequirement, setEventPaceRequirement] = useState("");
  const [eventMaxParticipants, setEventMaxParticipants] = useState(0);
  const [eventRepeatRule, setEventRepeatRule] = useState<"none" | "weekly">("none");
  const [eventRepeatWeeks, setEventRepeatWeeks] = useState(4);
  const [eventStartDate, setEventStartDate] = useState("");
  const [eventEndDate, setEventEndDate] = useState("");
  const [eventRules, setEventRules] = useState("");
  const [eventOpenScope, setEventOpenScope] = useState<"club_only" | "open_public">("club_only");
  const [eventPublishToPlaza, setEventPublishToPlaza] = useState<boolean>(false);
  const [savingClubEvent, setSavingClubEvent] = useState(false);

  function getDefaultEventDates() {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const fmt = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const todayStr = fmt(now);
    // Default group run date: upcoming Saturday (or tomorrow if today is Sat)
    const day = now.getDay();
    const diffToSat = day === 6 ? 1 : (6 - day + 7) % 7 || 7;
    const nextRun = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToSat);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { todayStr, nextRunStr: fmt(nextRun), monthEndStr: fmt(monthEnd) };
  }

  function openCreateEventModal(defaultType: "group_run" | "distance_challenge" = "group_run") {
    const { todayStr, nextRunStr, monthEndStr } = getDefaultEventDates();
    setEditingEvent(null);
    setEventType(defaultType);
    setEventTitle("");
    setEventTargetKm(defaultType === "group_run" ? 15 : 200);
    setEventMeetDate(nextRunStr);
    setEventMeetTime("06:30");
    setEventLocation("");
    setEventPaceRequirement("");
    setEventMaxParticipants(0);
    setEventRepeatRule("none");
    setEventRepeatWeeks(4);
    setEventStartDate(todayStr);
    setEventEndDate(monthEndStr);
    setEventRules("");
    setEventOpenScope("club_only");
    setEventPublishToPlaza(false);
    setShowCreateEventModal(true);
  }


  const router = useRouter();

  useEffect(() => {
    let urlInvite: { club_id: string; invite_code?: string; inviter_uid?: string } | null = null;
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      const qClubId = sp.get("invite_club_id") || (sp.get("action") === "join_club" ? sp.get("club_id") : null);
      const qCode = sp.get("invite_code") || "";
      const qInviter = sp.get("inviter_uid") || "";
      if (qClubId) {
        urlInvite = { club_id: qClubId, invite_code: qCode, inviter_uid: qInviter };
        localStorage.setItem("rgm_pending_club_invite", JSON.stringify(urlInvite));
      } else {
        try {
          const cached = localStorage.getItem("rgm_pending_club_invite");
          if (cached) {
            const parsed = JSON.parse(cached);
            if (parsed?.club_id) urlInvite = parsed;
          }
        } catch {
          // ignore
        }
      }
    }

    supabase.auth.getSession().then(({ data }) => {
      const u = data?.session?.user;
      if (u) {
        setUser(u);
        loadUserProfile(u.id);
        loadUserClubs(u.id);
        loadAllClubs(u.id);
        loadUserOrgs(u.id);
        loadDefaultOrgFieldRules();
        if (urlInvite?.club_id) {
          loadIncomingClubInvite(urlInvite.club_id, urlInvite.invite_code, urlInvite.inviter_uid, u.id);
        }
      } else if (urlInvite?.club_id) {
        // 未登录微信访客点击邀请链接时，先展示跑团邀请函与小程序码，不强制立刻跳走
        setLoading(false);
        loadIncomingClubInvite(urlInvite.club_id, urlInvite.invite_code, urlInvite.inviter_uid, undefined);
      } else {
        router.push("/login");
      }
    });
  }, [router]);

  useEffect(() => {
    const syncTeamQuery = (hrefOverride?: string) => {
      if (typeof window === "undefined") return;
      const searchStr = hrefOverride
        ? new URL(hrefOverride, window.location.origin).search
        : window.location.search;
      const sp = new URLSearchParams(searchStr);
      const qClubId = sp.get("club_id");
      const qTab = sp.get("tab");
      const qMode = sp.get("mode");
      const qOpen = sp.get("open");
      const qOrgAction = sp.get("org_action");

      if (qClubId) {
        localStorage.setItem("rgm_active_club_id", qClubId);
      }
      if (qTab === "leaderboard" || qTab === "president" || qTab === "coach" || qTab === "events") {
        setActiveTab(qTab);
        setActiveTeamModule(qTab);
      } else if (!qTab && !qMode && !coachWorkbenchMode) {
        setActiveTab("leaderboard");
        setActiveTeamModule(null);
      }
      if (qMode === "batch-critique") {
        setActiveTab("coach");
        setActiveTeamModule("coach");
        setCoachViewMode("critique");
      } else if (qMode === "compass") {
        setCoachViewMode("compass");
      }
      if (qOpen || qOrgAction) {
        setPendingWeb3Intent({ open: qOpen, orgAction: qOrgAction });
      }
    };

    syncTeamQuery();
    const onPopState = () => syncTeamQuery();
    const onNavIntent = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      const href = String(detail?.href || "");
      if (href.startsWith("/dashboard/team")) {
        syncTeamQuery(href);
      }
    };
    window.addEventListener("popstate", onPopState);
    window.addEventListener("rgm-nav-intent", onNavIntent as EventListener);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("rgm-nav-intent", onNavIntent as EventListener);
    };
  }, []);

  const switchTeamTab = (nextTab: "leaderboard" | "president" | "coach" | "events") => {
    setActiveTab(nextTab);
    setActiveTeamModule(nextTab);
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      if (nextTab === "leaderboard") {
        sp.delete("tab");
      } else {
        sp.set("tab", nextTab);
      }
      if (nextTab !== "coach") {
        sp.delete("mode");
      }
      const q = sp.toString();
      const targetHref = q ? `/dashboard/team?${q}` : "/dashboard/team";
      window.history.replaceState(null, "", targetHref);
      dispatchRgmNavIntent(targetHref);
    }
  };

  const openTeamModule = (mod: TeamModuleId) => {
    setActiveTeamModule(mod);
    if (mod === "events" || mod === "coach" || mod === "president") {
      switchTeamTab(mod);
    } else if (mod === "leaderboard") {
      setActiveTab("leaderboard");
    }
  };

  const closeTeamModule = () => {
    setActiveTeamModule(null);
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      if (sp.has("tab") || sp.has("mode")) {
        sp.delete("tab");
        sp.delete("mode");
        const q = sp.toString();
        const targetHref = q ? `/dashboard/team?${q}` : "/dashboard/team";
        window.history.replaceState(null, "", targetHref);
        dispatchRgmNavIntent(targetHref);
      }
    }
  };

  const handleTeamCardKeyDown = (
    e: React.KeyboardEvent<HTMLElement>,
    mod: TeamModuleId,
  ) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openTeamModule(mod);
    }
  };

  useEffect(() => {
    if (!activeTeamModule) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !selectedStudentForPlan &&
        !selectedStudentForReport &&
        !selectedMenteeDetail &&
        !showAllClubsModal &&
        !showJoinModal &&
        !showOrgJoinModal &&
        !showCreateEventModal &&
        !showMentorshipBindModal &&
        !showOrgRosterModal &&
        !showOrgSettingsModal &&
        !showOrgFieldRulesModal
      ) {
        closeTeamModule();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeTeamModule,
    selectedStudentForPlan,
    selectedStudentForReport,
    selectedMenteeDetail,
    showAllClubsModal,
    showJoinModal,
    showOrgJoinModal,
    showCreateEventModal,
    showMentorshipBindModal,
    showOrgRosterModal,
    showOrgSettingsModal,
    showOrgFieldRulesModal,
  ]);

  useEffect(() => {
    if (!pendingWeb3Intent) return;
    if (pendingWeb3Intent.open && !loading) {
      const openAct = pendingWeb3Intent.open;
      const globalHandled = new Set([
        "join-club",
        "browse-clubs",
        "create-club",
        "join-org",
        "coach-showcase",
      ]);

      if (openAct === "join-club") {
        setShowJoinModal(true);
        setPendingWeb3Intent((prev) => (prev ? { ...prev, open: null } : null));
      } else if (openAct === "browse-clubs") {
        if (currentClub) setShowAllClubsModal(true);
        setPendingWeb3Intent((prev) => (prev ? { ...prev, open: null } : null));
      } else if (openAct === "create-club") {
        setShowCreateClubModal(true);
        setPendingWeb3Intent((prev) => (prev ? { ...prev, open: null } : null));
      } else if (openAct === "join-org") {
        setShowOrgJoinModal(true);
        setPendingWeb3Intent((prev) => (prev ? { ...prev, open: null } : null));
      } else if (openAct === "coach-showcase") {
        setShowcaseStudioMode("coach");
        setPendingWeb3Intent((prev) => (prev ? { ...prev, open: null } : null));
      } else if (!globalHandled.has(openAct)) {
        if (currentClub?.id) {
          if (openAct === "club-report") {
            openClubReportModal();
          } else if (openAct === "club-invite") {
            void openClubInviteModal(currentClub);
          } else if (openAct === "create-event") {
            setActiveTab("events");
            setActiveTeamModule("events");
            openCreateEventModal("group_run");
          } else if (openAct === "mentorship") {
            setActiveTab("leaderboard");
            setShowMentorshipBindModal(true);
          } else if (openAct === "broadcast") {
            setShowBroadcastModal(true);
          } else if (openAct === "import-schedule") {
            setActiveTab("coach");
            setActiveTeamModule("coach");
            setShowScheduleImportModal(true);
          } else if (openAct === "assign-template") {
            setActiveTab("coach");
            setActiveTeamModule("coach");
            void openTemplateAssignModal();
          } else if (openAct === "club-showcase") {
            setShowcaseStudioMode("club");
          } else if (openAct === "targeted-recruit") {
            setActiveTab("president");
            setActiveTeamModule("president");
            window.setTimeout(() => {
              document
                .getElementById("section-targeted-recruit")
                ?.scrollIntoView({ behavior: "smooth", block: "start" });
            }, 180);
          } else if (openAct === "leave-club") {
            openLeaveClubModal();
          }
          setPendingWeb3Intent((prev) => (prev ? { ...prev, open: null } : null));
        } else {
          setPendingWeb3Intent((prev) => (prev ? { ...prev, open: null } : null));
        }
      }
    }

    const targetOrg = activeManagedOrg || managedOrgs[0];
    if (pendingWeb3Intent.orgAction && targetOrg) {
      const act = pendingWeb3Intent.orgAction;
      if (act === "roster" || act === "audit") openOrgRosterModalFor(targetOrg);
      else if (act === "report") openOrgReportModalFor(targetOrg);
      else if (act === "fields") openOrgFieldRulesModalFor(targetOrg);
      else if (act === "settings") openOrgSettingsModalFor(targetOrg);
      else if (act === "events") openOrgEventsModalFor(targetOrg);
      setPendingWeb3Intent((prev) => (prev ? { ...prev, orgAction: null } : null));
    }
  }, [pendingWeb3Intent, loading, currentClub?.id, activeManagedOrg?.id, managedOrgs.length]);

  async function loadIncomingClubInvite(
    clubId: string,
    inviteCode?: string,
    inviterUid?: string,
    uid?: string
  ) {
    setLoadingReceivedInvite(true);
    setShowReceivedInviteModal(true);
    setReceivedInviteCodeInput("");
    try {
      const q = new URLSearchParams();
      if (inviteCode) q.set("invite_code", inviteCode);
      if (inviterUid) q.set("inviter_uid", inviterUid);
      if (uid) q.set("user_id", uid);
      const res = await apiClient.get(`/api/team/${clubId}/invite-info?${q.toString()}`);
      const inviteData: any = {
        ...(res.data || {}),
        raw_invite_code: inviteCode || "",
        raw_inviter_uid: inviterUid || "",
      };

      // If logged-in user clicked a valid club invite card/link, auto-join & enter the club directly
      if (uid && inviteData?.club?.id) {
        if (inviteData.is_club_member) {
          if (typeof window !== "undefined") {
            localStorage.removeItem("rgm_pending_club_invite");
            localStorage.setItem("rgm_active_club_id", inviteData.club.id);
          }
          await loadUserClubs(uid);
        } else if (inviteData.one_click_join || inviteData.is_code_valid) {
          try {
            const payload: any = {
              user_id: uid,
              club_id: inviteData.club.id,
              privacy_consent: true,
              via_invite: true,
            };
            if (inviteCode) payload.invite_code = inviteCode;
            if (inviterUid) payload.inviter_uid = inviterUid;
            const joinRes = await apiClient.post("/api/team/join-club", payload);
            inviteData.is_club_member = true;
            if (typeof window !== "undefined") {
              localStorage.removeItem("rgm_pending_club_invite");
              localStorage.setItem("rgm_active_club_id", inviteData.club.id);
            }
            showToast(joinRes.data?.message || `🎉 已直接加入【${inviteData.club.name || "跑团"}】！`);
            await loadUserClubs(uid);
            await loadAllClubs(uid);
          } catch {
            // Keep interactive modal open if auto-join needs manual confirmation
          }
        }
      }

      setReceivedInviteData(inviteData);
    } catch (e: any) {
      console.error("Load incoming club invite error:", e);
      setReceivedInviteData(null);
      setShowReceivedInviteModal(false);
    } finally {
      setLoadingReceivedInvite(false);
    }
  }

  async function handleAcceptReceivedClubInvite() {
    const clubId = receivedInviteData?.club?.id;
    if (!clubId) return;
    if (!user?.id) {
      router.push("/login");
      return;
    }
    const needsCode = Boolean(
      receivedInviteData &&
        !receivedInviteData.is_club_member &&
        (receivedInviteData.require_code ||
          (receivedInviteData.club?.join_mode === "invite" && !receivedInviteData.one_click_join))
    );
    const enteredCode = (receivedInviteCodeInput || receivedInviteData?.raw_invite_code || "")
      .trim()
      .toUpperCase();
    if (needsCode && !enteredCode) {
      showToast("请输入跑团邀请码");
      return;
    }
    setAcceptingReceivedInvite(true);
    try {
      const payload: any = {
        user_id: user.id,
        club_id: clubId,
        privacy_consent: true,
        via_invite: !needsCode,
      };
      if (enteredCode) {
        payload.invite_code = enteredCode;
      }
      if (receivedInviteData?.raw_inviter_uid) {
        payload.inviter_uid = receivedInviteData.raw_inviter_uid;
      }
      const res = await apiClient.post("/api/team/join-club", payload);
      if (typeof window !== "undefined") {
        localStorage.removeItem("rgm_pending_club_invite");
        localStorage.setItem("rgm_active_club_id", clubId);
      }
      setShowReceivedInviteModal(false);
      showToast(res.data?.message || `🎉 成功加入【${receivedInviteData?.club?.name || "跑团"}】！`);
      await loadUserClubs(user.id);
      await loadAllClubs(user.id);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "加入跑团失败，请稍后重试");
    } finally {
      setAcceptingReceivedInvite(false);
    }
  }

  async function openClubInviteModal(targetClub?: any) {
    const club = targetClub || currentClub;
    if (!club?.id) return;
    setCopiedInviteFlag("");
    setClubInviteQrMode("direct");
    setInviteCoverFailedUrls([]);
    const inviterName =
      userProfile?.real_name ||
      (userProfile?.display_name && userProfile.display_name !== "跑者" ? userProfile.display_name : "");
    const inviterIsOwner = Boolean(
      (!targetClub && isCurrentClubOwner) ||
        (Boolean(user?.id) && club.owner_id === user.id) ||
        club.my_role === "owner"
    );
    const inviterPrefix = inviterIsOwner
      ? inviterName
        ? `团长【${inviterName}】`
        : "跑团团长"
      : inviterName
      ? `【${inviterName}】`
      : "跑友";
    const fallbackUrl = `https://rgm.vanpower.net/dashboard/team?invite_club_id=${encodeURIComponent(club.id)}${
      user?.id ? `&inviter_uid=${encodeURIComponent(user.id)}` : ""
    }`;
    const fallbackText =
      `🏃‍♂️ ${inviterPrefix}诚邀你加入【${club.name}】跑团！\n` +
      (club.org_name ? `🏛️ 所属大群：${club.org_name}\n` : "") +
      `📍 所在城市：${club.city || "上海"}（已有 ${club.member_count || members.length || 1} 位跑友同行）\n` +
      `👉 点击下方链接，或长按识别邀请海报小程序码，一键加入跑团：\n${fallbackUrl}`;

    setClubInviteShareData({
      club_id: club.id,
      name: club.name,
      logo_url: club.logo_url,
      city: club.city || "上海",
      description: club.description || "精英跑者联盟，追求 PB 突破与健康长久奔跑。",
      member_count: club.member_count || members.length || 1,
      join_mode: club.join_mode || "free",
      org_id: club.org_id,
      org_name: club.org_name,
      inviter_name: inviterName,
      inviter_avatar: userProfile?.avatar_url || "",
      inviter_avatar_base64: "",
      inviter_is_owner: inviterIsOwner,
      inviter_role: inviterIsOwner ? "owner" : currentRole,
      qr_mode: "direct",
      qrcode_url: "",
      qrcode_base64: "",
      web_invite_url: fallbackUrl,
      share_text: fallbackText,
    });
    setShowClubInviteModal(true);
    setLoadingClubInviteShare(true);
    try {
      const res = await apiClient.get(
        `/api/team/${club.id}/share-info${user?.id ? `?user_id=${encodeURIComponent(user.id)}` : ""}`
      );
      if (res.data) {
        setClubInviteShareData((prev: any) => ({
          ...(prev || {}),
          ...res.data,
        }));
      }
    } catch (e) {
      console.error("Load club share info error:", e);
    } finally {
      setLoadingClubInviteShare(false);
    }
  }

  function getActiveInviteQr(data: any, mode: "direct" | "require_code" = clubInviteQrMode) {
    if (!data) return { url: "", base64: "" };
    if (mode === "require_code") {
      return {
        url: data.public_qrcode_url || data.qrcode_url || "",
        base64: data.public_qrcode_base64 || data.qrcode_base64 || "",
      };
    }
    return {
      url: data.direct_qrcode_url || data.qrcode_url || "",
      base64: data.direct_qrcode_base64 || data.qrcode_base64 || "",
    };
  }

  function buildActiveInvitePosterPayload() {
    if (!clubInviteShareData) return null;
    const activeQr = getActiveInviteQr(clubInviteShareData, clubInviteQrMode);
    return {
      ...clubInviteShareData,
      qr_mode: clubInviteQrMode,
      qrcode_url: activeQr.url,
      qrcode_base64: activeQr.base64,
    };
  }

  async function handleCopyClubInvitePosterImage() {
    setGeneratingInvitePoster(true);
    try {
      const posterPayload = buildActiveInvitePosterPayload();
      const canvas = await renderClubInvitePosterCanvas(posterPayload);
      if (!canvas) return;
      const blob: Blob | null = await new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/png"));
      if (blob && typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        setCopiedInviteFlag("poster");
        setTimeout(() => setCopiedInviteFlag(""), 4000);
        return;
      }
      downloadCanvasAsPng(canvas, `${clubInviteShareData?.name || "跑团"}_微信入团邀请函.png`);
      setCopiedInviteFlag("poster");
      setTimeout(() => setCopiedInviteFlag(""), 4000);
    } catch (e) {
      console.error("Copy poster image error:", e);
      await handleDownloadClubInvitePoster();
    } finally {
      setGeneratingInvitePoster(false);
    }
  }

  async function handleDownloadClubInvitePoster() {
    setGeneratingInvitePoster(true);
    try {
      const posterPayload = buildActiveInvitePosterPayload();
      const canvas = await renderClubInvitePosterCanvas(posterPayload);
      if (!canvas) return;
      downloadCanvasAsPng(canvas, `${clubInviteShareData?.name || "跑团"}_微信入团邀请函.png`);
    } finally {
      setGeneratingInvitePoster(false);
    }
  }

  async function loadUserProfile(uid: string) {
    try {
      const res = await apiClient.get(`/api/profile/${uid}`);
      if (res.data?.profile) {
        const p = res.data.profile;
        setUserProfile(p);
        if (p.real_name) setOrgRealName(p.real_name);
        if (p.gender === "female") setOrgGender("female");
        if (p.date_of_birth) setOrgDob(p.date_of_birth);
        if (p.phone) setOrgPhone(p.phone);
        if (p.id_card) setOrgIdCard(p.id_card);
      }
    } catch (e) {
      console.error("Load user profile error:", e);
    }
  }

  async function loadAllClubs(uid?: string) {
    const effUid = uid || user?.id;
    setLoadingAllClubs(true);
    try {
      const [allRes, sqRes] = await Promise.all([
        apiClient.get(`/api/team/all-clubs${effUid ? `?user_id=${effUid}` : ""}`),
        apiClient.get(`/api/races/squads${effUid ? `?user_id=${encodeURIComponent(effUid)}` : ""}`).catch(() => ({ data: { squads: [] } })),
      ]);
      setAllClubs(allRes.data?.clubs || []);
      const rawCities = Array.isArray(allRes.data?.cities) ? allRes.data.cities : ["全部"];
      setClubDiscoverCities(rawCities.length > 0 ? rawCities : ["全部"]);
      setRaceSquads(sqRes.data?.squads || []);
    } catch (e) {
      console.error("Fetch all clubs error:", e);
    } finally {
      setLoadingAllClubs(false);
    }
  }

  function openRaceSquadJoinModal(squad: any) {
    const opts = getSquadGroupOptions(squad);
    setJoiningRaceSquad(squad);
    setJoinSquadPace(opts[0] || "🏃 完赛集结组");
    const cat = String(squad.race_category || "").toLowerCase();
    setJoinSquadTargetTime(
      cat === "half_marathon" ? "2:00:00" : cat === "10k" ? "0:55:00" : cat === "trail" ? "8:00:00" : "4:00:00"
    );
    setJoinSquadSyncPlan(true);
  }

  async function handleJoinRaceSquad(e: React.FormEvent) {
    e.preventDefault();
    if (!user?.id || !joiningRaceSquad || joiningRaceSquadSubmitting) return;
    setJoiningRaceSquadSubmitting(true);
    try {
      const opts = getSquadGroupOptions(joiningRaceSquad);
      const res = await apiClient.post(`/api/races/squads/${encodeURIComponent(joiningRaceSquad.id)}/join`, {
        user_id: user.id,
        pace_group: joinSquadPace.trim() || opts[0] || "🏃 完赛集结组",
        target_time: joinSquadTargetTime.trim() || undefined,
        sync_race_plan: joinSquadSyncPlan,
      });
      if (typeof window !== "undefined") {
        localStorage.setItem("rgm_active_club_id", joiningRaceSquad.id);
      }
      showToast(
        res.data?.synced_race_plan
          ? `🎉 已加入【${joiningRaceSquad.race_name || joiningRaceSquad.name}】！提醒：加入约跑团不等同于官方报名，请前往官方渠道完成报名`
          : `🎉 已加入【${joiningRaceSquad.race_name || joiningRaceSquad.name}】！请务必前往官方报名链接完成正式报名`
      );
      const joinedSnapshot = { ...joiningRaceSquad, ...(res.data || {}), isPostJoin: true };
      setJoiningRaceSquad(null);
      setShowAllClubsModal(false);
      setSquadRegModalData(joinedSnapshot);
      await loadUserClubs(user.id);
      await loadAllClubs(user.id);
    } catch (err: any) {
      showToast(err?.response?.data?.detail || "加入赛事跑团失败");
    } finally {
      setJoiningRaceSquadSubmitting(false);
    }
  }

  async function handleJoinClubDirect(clubId: string, inviteCode?: string) {
    if (!user?.id) return;
    setJoiningClubId(clubId);
    try {
      const payload: any = {
        user_id: user.id,
        club_id: clubId,
        privacy_consent: true,
      };
      if (inviteCode) {
        payload.invite_code = inviteCode;
      }
      const res = await apiClient.post("/api/team/join-club", payload);
      showToast(res.data?.message || "成功加入跑团！");
      if (typeof window !== "undefined") {
        localStorage.setItem("rgm_active_club_id", clubId);
      }
      setShowAllClubsModal(false);
      setShowJoinModal(false);
      await loadUserClubs(user.id);
      await loadAllClubs(user.id);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "加入跑团失败，请重试！");
    } finally {
      setJoiningClubId(null);
    }
  }

  async function loadUserOrgs(uid?: string) {
    const effUid = uid || user?.id;
    if (!effUid) return;
    try {
      const res = await apiClient.get(`/api/org/my-orgs/${effUid}`);
      const orgs = res.data?.organizations || [];
      setUserOrgs(orgs);
      const managed = orgs.find(
        (o: any) => o.is_organizer || o.role === "owner" || o.role === "admin" || o.owner_id === effUid
      );
      if (managed) {
        setActiveManagedOrg((prev: any) => {
          if (prev) {
            const updated = orgs.find((o: any) => o.id === prev.id);
            if (updated) return updated;
          }
          return managed;
        });
      }
      if (orgs.length > 0 && orgs[0]?.field_rules) {
        setJoinOrgFieldRules(orgs[0].field_rules);
      }
    } catch (e) {
      console.error("Load user orgs error:", e);
    }
  }

  async function loadDefaultOrgFieldRules() {
    try {
      const res = await apiClient.get("/api/org/all/list");
      const orgs = res.data?.organizations || [];
      if (orgs.length > 0 && orgs[0]?.field_rules) {
        setJoinOrgFieldRules((prev) => (prev.length > 0 ? prev : orgs[0].field_rules));
      }
    } catch (e) {
      // ignore
    }
  }

  async function verifyOrgCodeAndLoadRules(codeStr: string) {
    const clean = (codeStr || "").trim().toUpperCase();
    if (clean.length < 3) return;
    try {
      const res = await apiClient.post("/api/org/verify-code", { invite_code: clean });
      if (res.data?.field_rules) {
        setJoinOrgFieldRules(res.data.field_rules);
      }
    } catch (e) {
      // ignore invalid code while typing
    }
  }

  function isJoinFieldVisible(fieldKey: string): boolean {
    if (!joinOrgFieldRules || joinOrgFieldRules.length === 0) return true;
    const rule = joinOrgFieldRules.find((r: any) => (r.field || r.field_key) === fieldKey);
    if (!rule) return true;
    return !(rule.mode === "hidden" || rule.hidden === true || rule.visible === false);
  }

  function isJoinFieldRequired(fieldKey: string): boolean {
    if (!isJoinFieldVisible(fieldKey)) return false;
    if (!joinOrgFieldRules || joinOrgFieldRules.length === 0) {
      return ["real_name", "gender", "date_of_birth", "class_name"].includes(fieldKey);
    }
    const rule = joinOrgFieldRules.find((r: any) => (r.field || r.field_key) === fieldKey);
    if (!rule) return false;
    return rule.mode === "required" || (rule.mode !== "optional" && Boolean(rule.required));
  }

  async function openOrgSettingsModalFor(org: any) {
    setActiveManagedOrg(org);
    setEditOrgName(org.name || "");
    setEditOrgCity(org.city || "上海");
    setEditOrgDesc(org.description || "");
    setEditOrgJoinMode(org.join_mode === "free" ? "free" : "invite");
    setEditOrgInviteCode(org.invite_code || "");
    setShowOrgSettingsModal(true);
    try {
      const res = await apiClient.get(`/api/org/${org.id}/sub-clubs?user_id=${encodeURIComponent(user?.id || "")}`);
      setOrgSettingsSubClubs(res.data?.sub_clubs || []);
    } catch {
      setOrgSettingsSubClubs([]);
    }
  }

  async function handleToggleOrgOfficialClub(orgId: string, clubId: string, nextOfficial: boolean) {
    if (!orgId || !clubId || !user?.id || togglingOfficialClubId) return;
    setTogglingOfficialClubId(clubId);
    try {
      const res = await apiClient.put(`/api/org/${orgId}/sub-clubs/${encodeURIComponent(clubId)}/official`, {
        operator_uid: user.id,
        is_official: nextOfficial,
      });
      showToast(res.data?.message || (nextOfficial ? "已设为大群官方跑团" : "已取消官方跑团标识"));
      try {
        const subRes = await apiClient.get(`/api/org/${orgId}/sub-clubs?user_id=${encodeURIComponent(user.id)}`);
        setOrgSettingsSubClubs(subRes.data?.sub_clubs || []);
      } catch {}
      if (showOrgReportModal && activeManagedOrg?.id === orgId) {
        await fetchOrgReport(orgId, orgReportPeriodType, orgReportPeriodOffset, orgReportTrailMode);
      }
      await loadUserClubs(user.id);
      await loadPrimaryClubStatus(user.id);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "更新官方跑团设置失败");
    } finally {
      setTogglingOfficialClubId(null);
    }
  }

  async function handleSaveOrgSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!activeManagedOrg || !user?.id) return;
    if (!editOrgName.trim()) {
      showToast("大群名称不能为空");
      return;
    }
    setSavingOrgSettings(true);
    try {
      const res = await apiClient.put(`/api/org/${activeManagedOrg.id}`, {
        name: editOrgName.trim(),
        city: editOrgCity.trim() || "上海",
        description: editOrgDesc.trim(),
        join_mode: editOrgJoinMode,
        invite_code: editOrgInviteCode.trim().toUpperCase() || undefined,
        operator_uid: user.id,
      });
      showToast(res.data?.message || "大群设定保存成功！");
      setShowOrgSettingsModal(false);
      await loadUserOrgs(user.id);
      await loadUserClubs(user.id);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "保存大群设定失败");
    } finally {
      setSavingOrgSettings(false);
    }
  }

  async function openOrgFieldRulesModalFor(org: any) {
    setActiveManagedOrg(org);
    setShowOrgFieldRulesModal(true);
    setLoadingOrgFieldRules(true);
    try {
      const res = await apiClient.get(`/api/org/${org.id}/field-rules`);
      setOrgFieldRules(res.data?.field_rules || []);
    } catch (err: any) {
      showToast("加载准入字段规则失败");
    } finally {
      setLoadingOrgFieldRules(false);
    }
  }

  async function handleSaveOrgFieldRules() {
    if (!activeManagedOrg || !user?.id) return;
    setSavingOrgFieldRules(true);
    try {
      const res = await apiClient.put(`/api/org/${activeManagedOrg.id}/field-rules`, {
        field_rules: orgFieldRules,
        operator_uid: user.id,
      });
      if (res.data?.field_rules) {
        setOrgFieldRules(res.data.field_rules);
        setJoinOrgFieldRules(res.data.field_rules);
      }
      showToast(res.data?.message || "大群准入信息规则（必填/选填/不显示）已保存！");
      setShowOrgFieldRulesModal(false);
      await loadUserOrgs(user.id);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "保存大群准入规则失败");
    } finally {
      setSavingOrgFieldRules(false);
    }
  }

  async function openOrgRosterModalFor(org: any) {
    setActiveManagedOrg(org);
    setOrgRosterSearch("");
    setOrgRosterStatusFilter("all");
    setShowOrgRosterModal(true);
    setLoadingOrgRoster(true);
    try {
      const res = await apiClient.get(`/api/org/${org.id}/members?operator_uid=${encodeURIComponent(user?.id || "")}`);
      setOrgRosterMembers(res.data?.members || []);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "加载大群花名册失败");
    } finally {
      setLoadingOrgRoster(false);
    }
  }

  async function handleOrgConfirmMember(targetUid: string) {
    if (!activeManagedOrg || !user?.id) return;
    setOrgConfirmingUid(targetUid);
    try {
      await apiClient.post(`/api/org/${activeManagedOrg.id}/members/${targetUid}/confirm`, {
        operator_uid: user.id,
      });
      setOrgRosterMembers((prev) =>
        prev.map((m) => (m.user_id === targetUid ? { ...m, status: "confirmed" } : m))
      );
      showToast("✓ 已核对通过该成员实名资料");
      loadUserOrgs(user.id);
    } catch (err: any) {
      const errorMsg = err.response?.data?.detail || "确认成员失败";
      const targetMember = orgRosterMembers.find((m) => m.user_id === targetUid);
      if (targetMember?.status === "expired" && errorMsg.includes("必填资料尚未补齐")) {
        if (await askConfirm(`${errorMsg}\n\n是否为该队员重置 14 天临时访问宽限期？`)) {
          await apiClient.post(`/api/org/${activeManagedOrg.id}/members/${targetUid}/grace-period`);
          setOrgRosterMembers((prev) =>
            prev.map((m) => (m.user_id === targetUid ? { ...m, status: "temporary", days_remaining: 14 } : m))
          );
        }
      } else {
        showToast(errorMsg);
      }
    } finally {
      setOrgConfirmingUid(null);
    }
  }

  async function handleOrgToggleMemberRole(targetUid: string, newRole: "admin" | "member") {
    if (!activeManagedOrg || !user?.id) return;
    setOrgUpdatingRoleUid(targetUid);
    try {
      await apiClient.post(`/api/org/${activeManagedOrg.id}/members/${targetUid}/role`, {
        role: newRole,
        operator_uid: user.id,
      });
      setOrgRosterMembers((prev) =>
        prev.map((m) => (m.user_id === targetUid ? { ...m, role: newRole } : m))
      );
    } catch (err: any) {
      showToast(err.response?.data?.detail || "调整大群管理员角色失败");
    } finally {
      setOrgUpdatingRoleUid(null);
    }
  }

  async function fetchOrgReport(
    orgId: string,
    pType: "week" | "month" = orgReportPeriodType,
    pOffset: number = orgReportPeriodOffset,
    tMode: "include" | "exclude_pace" | "exclude_all" = orgReportTrailMode
  ) {
    if (!orgId || !user?.id) return;
    setLoadingOrgReport(true);
    try {
      const q = new URLSearchParams({
        operator_uid: user.id,
        period_type: pType,
        trail_mode: tMode,
      });
      if (pOffset === -1) {
        const now = new Date();
        if (pType === "month") {
          let y = now.getFullYear();
          let m = now.getMonth(); // 0-indexed, so current month - 1
          if (m === 0) {
            m = 12;
            y -= 1;
          }
          q.set("year", String(y));
          q.set("period_index", String(m));
        } else {
          const prev = new Date(now.getTime() - 7 * 24 * 3600 * 1000);
          const d = new Date(Date.UTC(prev.getFullYear(), prev.getMonth(), prev.getDate()));
          const dayNum = d.getUTCDay() || 7;
          d.setUTCDate(d.getUTCDate() + 4 - dayNum);
          const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
          const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
          q.set("year", String(d.getUTCFullYear()));
          q.set("period_index", String(weekNo));
        }
      }
      const res = await apiClient.get(`/api/org/${orgId}/reports?${q.toString()}`);
      setOrgReportData(res.data || null);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "加载大群全域报表失败");
    } finally {
      setLoadingOrgReport(false);
    }
  }

  function openOrgReportModalFor(org: any) {
    setActiveManagedOrg(org);
    setOrgReportTab("clubs_pk");
    setOrgReportClubFilter("all");
    setOrgReportMemberSearch("");
    setShowOrgReportModal(true);
    fetchOrgReport(org.id, orgReportPeriodType, orgReportPeriodOffset, orgReportTrailMode);
  }

  function handleExportOrgReportCsv() {
    if (!orgReportData) return;
    const rows: string[][] = [
      ["排名", "姓名", "所属分跑团", "商学院班级", "戈壁经历", "本期跑量(km)", "跑次", "平均配速", "单次最长(km)", "目标(km)", "完成率(%)", "全马PB", "手表绑定"],
    ];
    for (const m of orgReportData.member_rankings || []) {
      rows.push([
        String(m.rank || ""),
        m.display_name || "",
        (m.sub_club_names || []).join(" / ") || "未入分跑团",
        m.class_name || "",
        m.gobi_experience || "",
        String(m.distance_km ?? 0),
        String(m.runs_count ?? 0),
        m.avg_pace_str || "—",
        String(m.longest_run_km ?? 0),
        String(m.target_km ?? 0),
        String(m.completion_rate ?? 0),
        m.marathon_pb || "",
        m.watch_connected ? "已绑定" : "未绑定",
      ]);
    }
    const csvContent =
      "\uFEFF" +
      rows
        .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
        .join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${orgReportData.org_name || "大群"}_${orgReportData.period_label || "报表"}_跨跑团全员明细.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function handleAssignOrgMemberToClub(targetUid: string, clubId?: string) {
    if (!activeManagedOrg || !user?.id) return;
    const effClubId =
      clubId ||
      assigningMemberClubMap[targetUid] ||
      (orgReportData?.all_sub_clubs || orgReportData?.sub_club_rankings)?.[0]?.club_id;
    if (!effClubId) {
      showToast("请先选择要划入的下属分跑团");
      return;
    }
    setAssigningMemberLoadingUid(targetUid);
    try {
      const res = await apiClient.post(
        `/api/org/${activeManagedOrg.id}/members/${encodeURIComponent(targetUid)}/assign-club`,
        {
          operator_uid: user.id,
          club_id: effClubId,
        }
      );
      showToast(res.data?.message || "已成功分配至下属跑团！");
      await fetchOrgReport(activeManagedOrg.id);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "分配跑团失败");
    } finally {
      setAssigningMemberLoadingUid(null);
    }
  }

  async function fetchOrgEvents(orgId: string) {
    if (!orgId) return;
    setLoadingOrgEvents(true);
    try {
      const res = await apiClient.get(
        `/api/org/${orgId}/events${user?.id ? `?user_id=${encodeURIComponent(user.id)}` : ""}`
      );
      setOrgEventsData(res.data || null);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "加载跨跑团联合活动失败");
    } finally {
      setLoadingOrgEvents(false);
    }
  }

  function openOrgEventsModalFor(org: any) {
    setActiveManagedOrg(org);
    const tomorrow = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10);
    const nextMonth = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    setOrgEvtType("group_run");
    setOrgEvtTitle(`【${org.name}】周末跨跑团联合 LSD 大合练`);
    setOrgEvtMeetTime(`${tomorrow} 06:30`);
    setOrgEvtEndDate(nextMonth);
    setOrgEvtLocation("世纪公园 1号门音乐广场");
    setOrgEvtTargetKm(20);
    setOrgEvtPaceReq("A组(430) / B组(500) / C组(530) / 健康组(600)");
    setOrgEvtRules("大群跨跑团联合拉练，各分跑团成员均可一键报名，系统将自动按分跑团统计出勤人数与完赛总跑量！");
    setOrgEvtScopeMode("all");
    setOrgEvtSelectedClubs([]);
    setShowOrgEventsModal(true);
    fetchOrgEvents(org.id);
  }

  async function handleCreateOrgCrossClubEvent(e: React.FormEvent) {
    e.preventDefault();
    if (!activeManagedOrg || !user?.id) return;
    if (!orgEvtTitle.trim()) {
      showToast("请输入跨跑团联合活动名称");
      return;
    }
    if (orgEvtScopeMode === "selected" && orgEvtSelectedClubs.length === 0) {
      showToast("请至少勾选 1 个参与的下属分跑团，或切换为「大群下属全部跑团」");
      return;
    }
    setCreatingOrgEvent(true);
    try {
      const res = await apiClient.post(`/api/org/${activeManagedOrg.id}/events`, {
        operator_uid: user.id,
        title: orgEvtTitle.trim(),
        event_type: orgEvtType,
        meet_time: orgEvtMeetTime.trim() || undefined,
        start_date: orgEvtMeetTime.trim().split(" ")[0] || undefined,
        end_date: orgEvtType === "distance_challenge" ? orgEvtEndDate : undefined,
        location: orgEvtLocation.trim() || "集合点",
        target_km: Number(orgEvtTargetKm) || 15,
        pace_requirement: orgEvtPaceReq.trim(),
        rules: orgEvtRules.trim(),
        scope_club_ids: orgEvtScopeMode === "all" ? "all" : orgEvtSelectedClubs,
      });
      showToast(res.data?.message || "跨跑团联合活动发布成功！");
      await fetchOrgEvents(activeManagedOrg.id);
      if (currentClub?.id) {
        await loadClubDetails(currentClub.id, user.id);
      }
    } catch (err: any) {
      showToast(err.response?.data?.detail || "发布跨跑团活动失败");
    } finally {
      setCreatingOrgEvent(false);
    }
  }

  async function handleOrgJoin(e: React.FormEvent) {
    e.preventDefault();
    if (!user?.id) return;
    if (!orgInviteCode.trim()) {
      showToast("请输入大群体专属邀请码");
      return;
    }
    if (isJoinFieldRequired("real_name") && !orgRealName.trim()) {
      showToast("请填写真实姓名以便管理员核对确认");
      return;
    }
    const finalClass = isJoinFieldVisible("class_name")
      ? orgProgram
        ? `${orgProgram} ${orgClassDetail}`.trim()
        : orgClassName.trim()
      : "";
    if (isJoinFieldRequired("class_name") && (!finalClass || (orgProgram && !orgClassDetail.trim()))) {
      showToast("请选择商学院项目并填写具体班级（例如 23春、21级）");
      return;
    }
    if (isJoinFieldRequired("date_of_birth") && !orgDob.trim()) {
      showToast("请选择出生日期");
      return;
    }
    if (isJoinFieldRequired("phone") && !orgPhone.trim()) {
      showToast("请填写联系手机");
      return;
    }
    if (isJoinFieldRequired("id_card") && !orgIdCard.trim()) {
      showToast("请填写身份证号码");
      return;
    }
    if (isJoinFieldRequired("passport_number") && !orgPassport.trim()) {
      showToast("请填写护照号码");
      return;
    }
    if (isJoinFieldRequired("emergency_contact") && !orgEmergencyContact.trim()) {
      showToast("请填写紧急联系人及电话");
      return;
    }
    if (isJoinFieldRequired("clothing_size") && !orgClothingSize.trim()) {
      showToast("请选择队服尺码");
      return;
    }
    if (isJoinFieldRequired("shoe_size") && !orgShoeSize.trim()) {
      showToast("请选择跑鞋尺码");
      return;
    }
    if (isJoinFieldRequired("marathon_pb") && !orgMarathonPb.trim()) {
      showToast("请填写全马PB成绩");
      return;
    }
    if (isJoinFieldRequired("health_declaration") && !orgHealthChecked) {
      showToast("请勾选参赛健康状况声明");
      return;
    }

    const finalGobi = isJoinFieldVisible("gobi_experience")
      ? orgGobiType === "new"
        ? "新戈"
        : `${orgGobiEdition} ${orgGobiGroup}`
      : "";

    setOrgJoining(true);
    try {
      const res = await apiClient.post("/api/org/join", {
        user_id: user.id,
        invite_code: orgInviteCode.trim().toUpperCase(),
        real_name: isJoinFieldVisible("real_name") ? orgRealName.trim() : undefined,
        gender: isJoinFieldVisible("gender") ? orgGender : "male",
        date_of_birth: isJoinFieldVisible("date_of_birth") ? orgDob.trim() : undefined,
        class_name: finalClass || undefined,
        program: isJoinFieldVisible("class_name") ? orgProgram : undefined,
        class_detail: isJoinFieldVisible("class_name") ? orgClassDetail.trim() : undefined,
        gobi_experience: finalGobi || undefined,
        phone: isJoinFieldVisible("phone") ? orgPhone.trim() : undefined,
        id_card: isJoinFieldVisible("id_card") ? orgIdCard.trim() : undefined,
        passport_number: isJoinFieldVisible("passport_number") ? orgPassport.trim() : undefined,
        emergency_contact: isJoinFieldVisible("emergency_contact") ? orgEmergencyContact.trim() : undefined,
        clothing_size: isJoinFieldVisible("clothing_size") ? orgClothingSize.trim() : undefined,
        shoe_size: isJoinFieldVisible("shoe_size") ? orgShoeSize.trim() : undefined,
        marathon_pb: isJoinFieldVisible("marathon_pb") ? orgMarathonPb.trim() : undefined,
        health_declaration: isJoinFieldVisible("health_declaration") ? orgHealthChecked : undefined,
      });
      showToast(res.data?.message || "实名认证登记成功，已加入大群体！");
      setShowOrgJoinModal(false);
      await loadUserOrgs(user.id);
      await loadUserClubs(user.id);
      await loadAllClubs(user.id);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "加入大群体失败，请检查邀请码后重试！");
    } finally {
      setOrgJoining(false);
    }
  }

  async function handleUpdateJoinMode(mode: "free" | "invite") {
    if (!currentClub?.id || !user?.id) return;
    try {
      const res = await apiClient.post(`/api/team/${currentClub.id}/join-mode`, {
        operator_uid: user.id,
        join_mode: mode,
      });
      showToast(res.data?.message || "入团规则已更新！");
      setCurrentClub((prev: any) => ({
        ...prev,
        join_mode: mode,
        ...(res.data?.club?.invite_code ? { invite_code: res.data.club.invite_code } : {})
      }));
    } catch (e: any) {
      showToast(e.response?.data?.detail || "更新入团规则失败，请重试！");
    }
  }

  async function handleSetClubStatus(newStatus: "active" | "paused" | "locked") {
    if (!currentClub?.id || !user?.id) return;
    setStatusUpdating(true);
    try {
      const res = await apiClient.post(`/api/team/${currentClub.id}/status`, {
        operator_uid: user.id,
        status: newStatus,
      });
      showToast(res.data?.message || "跑团运行状态已更新！");
      setCurrentClub((prev: any) => ({ ...prev, status: newStatus }));
      setClubs(clubs.map((c) => (c.id === currentClub.id ? { ...c, status: newStatus } : c)));
    } catch (e: any) {
      showToast(e.response?.data?.detail || "更新跑团状态失败，请重试！");
    } finally {
      setStatusUpdating(false);
    }
  }

  async function handleDissolveClub(e: React.FormEvent) {
    e.preventDefault();
    if (!currentClub?.id || !user?.id) return;
    if (dissolveConfirmName.trim() !== currentClub.name.trim()) {
      showToast("输入的跑团名称与当前跑团不一致，请核实后重试！");
      return;
    }
    setDissolving(true);
    try {
      const res = await apiClient.delete(`/api/team/${currentClub.id}?operator_uid=${user.id}`);
      showToast(res.data?.message || "跑团已成功解散并清理，全体队员个人数据已完整保留！");
      setShowDissolveModal(false);
      setDissolveConfirmName("");
      // Refresh clubs list
      const rem = clubs.filter((c) => c.id !== currentClub.id);
      setClubs(rem);
      if (rem.length > 0) {
        handleSwitchClub(rem[0]);
      } else {
        setCurrentClub(null);
      }
    } catch (e: any) {
      showToast(e.response?.data?.detail || "解散跑团失败，请重试！");
    } finally {
      setDissolving(false);
    }
  }


  async function fetchClubReport(
    periodType: "week" | "month" = reportPeriodType,
    offset: number = reportPeriodOffset,
    trailMode: "include" | "exclude_pace" | "exclude_all" = reportTrailMode,
    memberScope: "primary_only" | "all" = reportMemberScope
  ) {
    if (!currentClub?.id || !user?.id) return;
    setLoadingReport(true);
    try {
      let url = `/api/team/${currentClub.id}/reports?operator_uid=${user.id}&period_type=${periodType}&trail_mode=${trailMode}&member_scope=${memberScope}`;
      if (offset === -1) {
        const now = new Date();
        if (periodType === "week") {
          const d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
          const target = new Date(d.valueOf());
          const dayNr = (d.getDay() + 6) % 7;
          target.setDate(target.getDate() - dayNr + 3);
          const firstThursday = target.valueOf();
          target.setMonth(0, 1);
          if (target.getDay() !== 4) {
            target.setMonth(0, 1 + ((4 - target.getDay()) + 7) % 7);
          }
          const weekNum = 1 + Math.ceil((firstThursday - target.valueOf()) / 604800000);
          url += `&year=${d.getFullYear()}&period_index=${weekNum}`;
        } else {
          const prevMonth = now.getMonth() === 0 ? 12 : now.getMonth();
          const prevYear = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
          url += `&year=${prevYear}&period_index=${prevMonth}`;
        }
      }
      const res = await apiClient.get(url);
      setReportData(res.data);
    } catch (err: any) {
      console.error("fetchClubReport error:", err);
      showToast(err.response?.data?.detail || "获取跑团报表失败");
    } finally {
      setLoadingReport(false);
    }
  }

  const [showBroadcastModal, setShowBroadcastModal] = useState(false);
  const [bcastDayIndex, setBcastDayIndex] = useState(1); // default Tuesday
  const [bcastWeekMode, setBcastWeekMode] = useState<"current" | "next">("current");
  const [bcastWorkoutType, setBcastWorkoutType] = useState("interval");
  const [bcastTitle, setBcastTitle] = useState("交大合练：慢跑+身训+间歇速度课");
  const [bcastDistanceKm, setBcastDistanceKm] = useState<number>(12);
  const [bcastTargetPace, setBcastTargetPace] = useState("按A/B/C组配速");
  const [bcastDescription, setBcastDescription] = useState("慢跑热身4km + 臀腿核心身训2组 + 场地间歇速度训练");
  const [broadcastingWorkout, setBroadcastingWorkout] = useState(false);

  // Self-service club creation & group-run signup parity states
  const [showCreateClubModal, setShowCreateClubModal] = useState(false);
  const [newClubName, setNewClubName] = useState("");
  const [newClubCity, setNewClubCity] = useState("上海");
  const [newClubDesc, setNewClubDesc] = useState("");
  const [newClubJoinMode, setNewClubJoinMode] = useState<"free" | "invite">("free");
  const [creatingClub, setCreatingClub] = useState(false);
  const [togglingEventId, setTogglingEventId] = useState<string | null>(null);

  function getClubPlanPointsCost(weeks: number, eligibleCount: number): number {
    const base = weeks <= 4 ? 100 : weeks <= 6 ? 150 : weeks <= 8 ? 200 : weeks <= 12 ? 250 : 300;
    return eligibleCount === 1 ? base : base * 2;
  }

  async function loadPrimaryClubStatus(uid: string) {
    try {
      const res = await apiClient.get(`/api/team/primary-club/${encodeURIComponent(uid)}`);
      setPrimaryClubStatus(res.data || null);
    } catch {
      // ignore non-critical primary club poll errors
    }
  }

  async function loadCreationEligibility(uid: string) {
    try {
      const res = await apiClient.get(`/api/team/creation-eligibility/${encodeURIComponent(uid)}`);
      setCreationEligibility(res.data || null);
    } catch {
      setCreationEligibility(null);
    }
  }

  useEffect(() => {
    if (user?.id) {
      loadPrimaryClubStatus(user.id);
    }
  }, [user?.id, currentClub?.id]);

  useEffect(() => {
    if (showCreateClubModal && user?.id) {
      loadCreationEligibility(user.id);
    }
  }, [showCreateClubModal, user?.id]);

  async function handleSetPrimaryClub(clubId: string) {
    if (!user?.id || !clubId || settingPrimaryClub) return;
    if (primaryClubStatus?.primary_club_id === clubId) return;
    const isFirstSwitch = (primaryClubStatus?.switch_count || 0) === 0;
    const ok = await askConfirm(
      isFirstSwitch
        ? "确认将当前跑团设为您的【唯一主跑团】？首次切换后需等待 7 天才可再次变更，此后每次切换冷却期为 30 天。大群跑团 PK 与默认跑团战报仅计入主跑团成员。"
        : "确认切换您的【唯一主跑团】？切换后将进入 30 天冷却期（大群跑团 PK 与默认跑团战报仅计入主跑团成员）。",
      { title: "设为主跑团确认" }
    );
    if (!ok) return;
    setSettingPrimaryClub(true);
    try {
      const res = await apiClient.put("/api/team/primary-club", {
        user_id: user.id,
        club_id: clubId,
      });
      showToast(res.data?.message || "已设为主跑团");
      await loadPrimaryClubStatus(user.id);
      if (currentClub?.id) {
        await loadClubDetails(currentClub.id, user.id);
      }
    } catch (err: any) {
      showToast(err.response?.data?.detail || "设置主跑团失败");
    } finally {
      setSettingPrimaryClub(false);
    }
  }

  async function handleCreateSelfClub(e: React.FormEvent) {
    e.preventDefault();
    if (!user?.id || !newClubName.trim() || creatingClub) return;
    const ptsCost = creationEligibility?.required_points ?? 500;
    const availPts = creationEligibility?.available_points ?? 0;
    if (creationEligibility && !creationEligibility.can_create_club && !user?.is_admin) {
      showToast(
        !creationEligibility.referral_unlocked
          ? `还需邀请 ${creationEligibility.remaining_count ?? 3} 位绑定手表的跑友（或联系管理员特批）方可创建跑团`
          : `可用积分不足 ${ptsCost} 分（当前 ${availPts} 分），请先累计跑量积分后再开团`
      );
      return;
    }
    const ok = await askConfirm(
      `创建专属跑团「${newClubName.trim()}」将扣除 ${ptsCost} 可用积分（当前可用 ${availPts} 分）。累计积分排行榜不受影响，是否继续？`,
      { title: "确认消费积分创建跑团" }
    );
    if (!ok) return;
    setCreatingClub(true);
    try {
      const res = await apiClient.post("/api/team/clubs", {
        owner_id: user.id,
        name: newClubName.trim(),
        city: newClubCity.trim() || "上海",
        description: newClubDesc.trim() || undefined,
        join_mode: newClubJoinMode,
      });
      const createdClub = res.data?.club;
      setShowCreateClubModal(false);
      setNewClubName("");
      setNewClubDesc("");
      showToast(res.data?.message || "✅ 跑团创建成功！");
      await loadUserClubs(user.id);
      await loadPrimaryClubStatus(user.id);
      if (createdClub?.id) {
        await loadClubDetails(createdClub.id, user.id);
      }
    } catch (err: any) {
      showToast(err.response?.data?.detail || "创建跑团失败，请检查邀请解锁与积分条件后重试");
    } finally {
      setCreatingClub(false);
    }
  }

  async function handleToggleEventJoin(evt: any) {
    if (!user?.id || !evt?.id || togglingEventId) return;
    const targetClubId = evt.club_id || currentClub?.id;
    if (!targetClubId) return;
    setTogglingEventId(evt.id);
    try {
      if (evt.is_joined) {
        await apiClient.post(`/api/team/${encodeURIComponent(targetClubId)}/events/${encodeURIComponent(evt.id)}/leave`, {
          user_id: user.id,
        });
      } else {
        await apiClient.post(`/api/team/${encodeURIComponent(targetClubId)}/events/${encodeURIComponent(evt.id)}/join`, {
          user_id: user.id,
          auto_join_club: true,
        });
      }
      if (currentClub?.id) {
        await loadClubDetails(currentClub.id, user.id);
      }
    } catch (err: any) {
      showToast(err.response?.data?.detail || "操作失败，请稍后重试");
    } finally {
      setTogglingEventId(null);
    }
  }

  async function handleBroadcastClubWorkout() {
    if (!currentClub?.id || !user?.id || !bcastTitle.trim() || broadcastingWorkout) return;
    setBroadcastingWorkout(true);
    try {
      const res = await apiClient.post("/api/coach/plan/club-broadcast-workout", {
        club_id: currentClub.id,
        operator_uid: user.id,
        day_index: bcastDayIndex,
        day_index_base: 0,
        target_week_mode: bcastWeekMode,
        workout_type: bcastWorkoutType,
        title: bcastTitle.trim(),
        distance_km: Number(bcastDistanceKm) || 10,
        target_pace: bcastTargetPace,
        description: bcastDescription,
      });
      showToast(res.data?.message || "已成功将跑团合练课表同步派发给全体队员！");
      setShowBroadcastModal(false);
      await loadClubDetails(currentClub.id, user.id);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "派发跑团合练课表失败");
    } finally {
      setBroadcastingWorkout(false);
    }
  }

  async function handleBatchGenerateClubDrafts(onlyWithoutPlan: boolean = true) {
    if (!currentClub?.id || !user?.id || batchGeneratingDrafts) return;
    const cockpitMembers: any[] = coachCockpit?.members || [];
    const estimatedEligible = onlyWithoutPlan
      ? cockpitMembers.filter((m: any) => !m.has_active_plan).length
      : cockpitMembers.length;
    const estCost = getClubPlanPointsCost(batchPlanWeeks, Math.max(1, estimatedEligible || 2));
    const ok = await askConfirm(
      estimatedEligible === 1
        ? `仅 1 位成员待生成 ${batchPlanWeeks} 周 AI 计划草案，按 1× 标准扣除 ${estCost} 可用积分，是否继续？`
        : `将为跑团${onlyWithoutPlan ? "未排课" : "全员"}生成 ${batchPlanWeeks} 周 AI 计划草案（2位及以上成员整批按 2× 封顶扣除 ${estCost} 可用积分，不论最终派发人数），是否继续？`,
      { title: "确认消费积分批量生成 AI 计划" }
    );
    if (!ok) return;
    setBatchGeneratingDrafts(true);
    try {
      const res = await apiClient.post("/api/coach/plan/club-batch-generate", {
        club_id: currentClub.id,
        operator_uid: user.id,
        weeks: batchPlanWeeks,
        only_without_plan: onlyWithoutPlan,
      });
      const spentNote = res.data?.points_spent ? `（已扣 ${res.data.points_spent} 积分，剩余 ${res.data.available_points ?? "-"} 分）` : "";
      showToast(`${res.data?.message || "已批量生成个性化训练计划草案！"}${spentNote}`);
      await loadClubDetails(currentClub.id, user.id);
      if ((res.data?.generated_count || 0) > 0) {
        setCoachPlanFilter("draft_pending");
      }
    } catch (err: any) {
      showToast(err.response?.data?.detail || "批量生成训练计划草案失败，请稍后重试");
    } finally {
      setBatchGeneratingDrafts(false);
    }
  }

  // ── Coach Pace & Intensity Group Templates State ──
  const [showTemplateAssignModal, setShowTemplateAssignModal] = useState(false);
  const [showScheduleImportModal, setShowScheduleImportModal] = useState(false);
  const [coachTemplates, setCoachTemplates] = useState<any[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [templateCategoryFilter, setTemplateCategoryFilter] = useState<string>("all");
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("group_b_sub330");
  const [templateCustomDays, setTemplateCustomDays] = useState<any[]>([]);
  const [templateScaleFactor, setTemplateScaleFactor] = useState<number>(1.0);
  const [templateApplyScope, setTemplateApplyScope] = useState<"full_plan" | "current_week" | "next_week">("full_plan");
  const [selectedMemberIdsForTemplate, setSelectedMemberIdsForTemplate] = useState<string[]>([]);
  const [assigningTemplate, setAssigningTemplate] = useState(false);

  // Custom Template Editor / Save-As State
  const [showTemplateMetaEditor, setShowTemplateMetaEditor] = useState(false);
  const [tplEditGroupCode, setTplEditGroupCode] = useState("");
  const [tplEditShortName, setTplEditShortName] = useState("");
  const [tplEditCategory, setTplEditCategory] = useState("marathon");
  const [tplEditTargetPb, setTplEditTargetPb] = useState("");
  const [tplEditIntensityBadge, setTplEditIntensityBadge] = useState("");
  const [tplEditDescription, setTplEditDescription] = useState("");
  const [tplEditMacroRoadmap, setTplEditMacroRoadmap] = useState("");
  const [tplEditPaceEasy, setTplEditPaceEasy] = useState("");
  const [tplEditPaceMarathon, setTplEditPaceMarathon] = useState("");
  const [tplEditPaceTempo, setTplEditPaceTempo] = useState("");
  const [tplEditPaceInterval, setTplEditPaceInterval] = useState("");
  const [tplEditPaceCore, setTplEditPaceCore] = useState("");
  const [savingCustomTemplate, setSavingCustomTemplate] = useState(false);

  // Distribution wizard settings (周期长度 / Canova 逐周递进 / 搜索 / 微调模式 / 全周期总览)
  const [templateWeeksCount, setTemplateWeeksCount] = useState<number>(8);
  const [templateCanovaProgression, setTemplateCanovaProgression] = useState<boolean>(true);
  const [templateSearchQuery, setTemplateSearchQuery] = useState<string>("");
  const [templateMemberSearch, setTemplateMemberSearch] = useState<string>("");
  const [templateEditMode, setTemplateEditMode] = useState<boolean>(false);
  const [templatePreviewWeeks, setTemplatePreviewWeeks] = useState<any[]>([]);
  const [loadingTemplatePreview, setLoadingTemplatePreview] = useState<boolean>(false);
  const [templateHasEditedWeeks, setTemplateHasEditedWeeks] = useState<boolean>(false);
  const [templatePlanViewTab, setTemplatePlanViewTab] = useState<"matrix" | number | "baseline">("matrix");
  const [editingMatrixCell, setEditingMatrixCell] = useState<{ weekIdx: number; dayIdx: number } | null>(null);

  /** Normalizes backend categories (road_marathon / gobi_desert / ultra_trail / custom) into UI tabs. */
  function getTemplateCategoryKey(tpl: any): "marathon" | "gobi" | "trail" | "custom" {
    if (tpl?.is_custom) return "custom";
    const cat = String(tpl?.category || "").toLowerCase();
    if (cat.includes("gobi")) return "gobi";
    if (cat.includes("trail")) return "trail";
    return "marathon";
  }

  const filteredCoachTemplates = useMemo(() => {
    const q = templateSearchQuery.trim().toLowerCase();
    return coachTemplates.filter((t: any) => {
      if (templateCategoryFilter !== "all" && getTemplateCategoryKey(t) !== templateCategoryFilter) return false;
      if (!q) return true;
      return [t.short_name, t.name, t.group_code, t.target_pb_label, t.intensity_badge]
        .filter(Boolean)
        .some((s: string) => String(s).toLowerCase().includes(q));
    });
  }, [coachTemplates, templateCategoryFilter, templateSearchQuery]);

  const templateRecCountMap = useMemo(() => {
    const m: Record<string, number> = {};
    (coachCockpit?.students || []).forEach((s: any) => {
      const tid = s.recommended_group?.template_id;
      if (tid) m[tid] = (m[tid] || 0) + 1;
    });
    return m;
  }, [coachCockpit?.students]);

  const activeTemplateObj = useMemo(() => {
    return coachTemplates.find((t: any) => t.id === selectedTemplateId) || coachTemplates[0] || null;
  }, [coachTemplates, selectedTemplateId]);

  const templateCanovaOutline: string[] = useMemo(() => {
    if (!activeTemplateObj) return [];
    return activeTemplateObj.canova_outline?.[String(templateWeeksCount)] || [];
  }, [activeTemplateObj, templateWeeksCount]);

  async function loadCoachTemplates(): Promise<any[]> {
    if (!user?.id) return coachTemplates;
    setLoadingTemplates(true);
    try {
      const res = await apiClient.get(
        `/api/coach/plan/templates?club_id=${currentClub?.id || ""}&operator_uid=${user.id}`
      );
      const list = res.data?.templates || [];
      setCoachTemplates(list);
      return list;
    } catch (err) {
      console.error("Failed to load coach templates:", err);
      return coachTemplates;
    } finally {
      setLoadingTemplates(false);
    }
  }

  // Preload the template library so the workbench can show it inline (no modal hunting)
  useEffect(() => {
    if ((activeTab === "coach" || activeTeamModule === "coach") && currentClub?.id && user?.id) {
      loadCoachTemplates();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, activeTeamModule, currentClub?.id, user?.id]);

  function syncTemplateEditorFields(tpl: any) {
    if (!tpl) return;
    setTemplateCustomDays(JSON.parse(JSON.stringify(tpl.days_template || [])));
    setTplEditGroupCode(tpl.group_code || "特训组");
    setTplEditShortName(tpl.short_name || tpl.name || "教练自定义模版");
    setTplEditCategory(tpl.category || "marathon");
    setTplEditTargetPb(tpl.target_pb_label || tpl.target_level || "");
    setTplEditIntensityBadge(tpl.intensity_badge || tpl.intensity_tag || "中高强度");
    setTplEditDescription(tpl.description || tpl.coach_review_note || "");
    setTplEditMacroRoadmap(tpl.macro_roadmap || "");
    const pz = tpl.pace_zones || {};
    setTplEditPaceEasy(pz.easy_pace || pz.easy || "");
    setTplEditPaceMarathon(pz.marathon_pace || pz.marathon || "");
    setTplEditPaceTempo(pz.threshold_pace || pz.tempo || "");
    setTplEditPaceInterval(pz.interval_pace || pz.interval || "");
    setTplEditPaceCore(pz.core_workout || pz.long_run || "");
  }

  async function openTemplateAssignModal(presetGroupId?: string, preselectStudentId?: string, categoryFilter: string = "all") {
    setShowTemplateAssignModal(true);
    setTemplateCategoryFilter(categoryFilter);
    setTemplateSearchQuery("");
    setTemplateMemberSearch("");
    setTemplateEditMode(false);
    setShowTemplateMetaEditor(false);
    const tplList = coachTemplates.length > 0 ? coachTemplates : await loadCoachTemplates();
    if (coachTemplates.length > 0) {
      // refresh silently in background (custom templates may have changed on another device)
      loadCoachTemplates();
    }
    const firstInCategory =
      categoryFilter !== "all" ? tplList.find((t: any) => getTemplateCategoryKey(t) === categoryFilter) : null;
    const targetId = presetGroupId || firstInCategory?.id || selectedTemplateId || "group_b_sub330";
    const tpl = tplList.find((t: any) => t.id === targetId) || tplList[0];
    setSelectedTemplateId(tpl?.id || targetId);
    if (tpl) {
      syncTemplateEditorFields(tpl);
    }
    setTemplateApplyScope("full_plan");
    if (preselectStudentId) {
      setSelectedMemberIdsForTemplate([preselectStudentId]);
      const preStu = (coachCockpit?.students || []).find((s: any) => s.user_id === preselectStudentId);
      setTemplateScaleFactor(preStu?.recommended_group?.recommended_scale || 1.0);
    } else if (tpl && coachCockpit?.students) {
      setTemplateScaleFactor(1.0);
      const recIds = (coachCockpit.students || [])
        .filter((s: any) => s.recommended_group?.template_id === tpl.id)
        .map((s: any) => s.user_id);
      setSelectedMemberIdsForTemplate(recIds);
    } else {
      setTemplateScaleFactor(1.0);
    }
  }

  function handleSelectTemplateGroup(tplId: string) {
    setSelectedTemplateId(tplId);
    setTemplateEditMode(false);
    const tpl = coachTemplates.find((t: any) => t.id === tplId);
    if (tpl) {
      syncTemplateEditorFields(tpl);
      const recIds = (coachCockpit?.students || [])
        .filter((s: any) => s.recommended_group?.template_id === tpl.id)
        .map((s: any) => s.user_id);
      setSelectedMemberIdsForTemplate(recIds);
    }
  }

  async function handleSaveOrCloneCustomTemplate(overwriteCurrent: boolean = false) {
    if (!user?.id || !activeTemplateObj || savingCustomTemplate) return;
    const shortNameTrim = tplEditShortName.trim();
    const groupCodeTrim = tplEditGroupCode.trim();
    if (!shortNameTrim || !groupCodeTrim) {
      showToast("请填写模版组别代号与模版名称");
      return;
    }
    const computedWeeklyKm = Math.round(
      templateCustomDays.reduce((acc: number, d: any) => acc + (Number(d.distance_km) || 0), 0)
    );
    const computedDaysPerWeek = templateCustomDays.filter(
      (d: any) => d.workout_type !== "rest" && (Number(d.distance_km) || 0) > 0
    ).length;

    setSavingCustomTemplate(true);
    try {
      const payload: any = {
        club_id: currentClub?.id || "",
        operator_uid: user.id,
        template_id: overwriteCurrent && activeTemplateObj.is_custom ? activeTemplateObj.id : undefined,
        base_template_id: activeTemplateObj.id,
        group_code: groupCodeTrim,
        name: overwriteCurrent
          ? shortNameTrim
          : shortNameTrim === activeTemplateObj.short_name
          ? `${shortNameTrim} (教练定制版)`
          : shortNameTrim,
        short_name: overwriteCurrent
          ? shortNameTrim
          : shortNameTrim === activeTemplateObj.short_name
          ? `${shortNameTrim} (定制)`
          : shortNameTrim,
        category: tplEditCategory || "custom",
        target_level: tplEditTargetPb,
        intensity_tag: tplEditIntensityBadge,
        weekly_km: computedWeeklyKm || activeTemplateObj.weekly_km || 60,
        days_per_week: computedDaysPerWeek || activeTemplateObj.days_per_week || 5,
        macro_roadmap: tplEditMacroRoadmap,
        coach_review_note: tplEditDescription,
        pace_zones: {
          easy: tplEditPaceEasy,
          easy_pace: tplEditPaceEasy,
          marathon: tplEditPaceMarathon,
          marathon_pace: tplEditPaceMarathon,
          tempo: tplEditPaceTempo,
          threshold_pace: tplEditPaceTempo,
          interval: tplEditPaceInterval,
          interval_pace: tplEditPaceInterval,
          long_run: tplEditPaceCore,
          core_workout: tplEditPaceCore,
        },
        days_template: templateCustomDays,
      };
      const res = await apiClient.post("/api/coach/plan/templates", payload);
      const updatedList = res.data?.templates || [];
      const savedTpl = res.data?.template;
      if (updatedList.length > 0) {
        setCoachTemplates(updatedList);
      }
      if (savedTpl?.id) {
        setSelectedTemplateId(savedTpl.id);
        syncTemplateEditorFields(savedTpl);
      }
      setShowTemplateMetaEditor(false);
      showToast(res.data?.message || "✅ 已成功保存为教练专属训练模版！");
    } catch (err: any) {
      showToast(err.response?.data?.detail || "保存自定义模版失败");
    } finally {
      setSavingCustomTemplate(false);
    }
  }

  async function handleDeleteCustomTemplate(tplId: string) {
    if (!user?.id || !tplId) return;
    if (!await askConfirm("确定要删除这个教练自定义训练模版吗？")) return;
    try {
      const res = await apiClient.delete(
        `/api/coach/plan/templates/${tplId}?club_id=${currentClub?.id || ""}&operator_uid=${user.id}`
      );
      const updatedList = res.data?.templates || [];
      setCoachTemplates(updatedList);
      const fallback = updatedList[0];
      if (fallback) {
        setSelectedTemplateId(fallback.id);
        syncTemplateEditorFields(fallback);
      }
    } catch (err: any) {
      showToast(err.response?.data?.detail || "删除自定义模版失败");
    }
  }

  async function fetchTemplateMultiWeekPreview(
    tplObj: any,
    weeksCnt: number = templateWeeksCount,
    scale: number = templateScaleFactor,
    canovaProg: boolean = templateCanovaProgression,
    baseDays?: any[]
  ) {
    if (!tplObj?.id) return;
    setLoadingTemplatePreview(true);
    try {
      const res = await apiClient.post("/api/coach/plan/assign-template", {
        club_id: currentClub?.id || "",
        operator_uid: user?.id || "coach_preview",
        template_id: tplObj.id,
        weeks_count: weeksCnt,
        scale_factor: scale,
        canova_progression: canovaProg,
        custom_days: baseDays && baseDays.length === 7 ? baseDays : tplObj.days_template,
        preview_only: true,
      });
      const wks =
        res.data?.preview_weeks ||
        res.data?.assigned_plans?.[0]?.plan?.schedule_data?.weeks ||
        [];
      if (wks.length > 0) {
        setTemplatePreviewWeeks(wks);
        setTemplateHasEditedWeeks(false);
        setEditingMatrixCell(null);
      }
    } catch (err) {
      console.error("Failed to fetch multi-week template preview:", err);
    } finally {
      setLoadingTemplatePreview(false);
    }
  }

  useEffect(() => {
    if (showTemplateAssignModal && activeTemplateObj?.id) {
      fetchTemplateMultiWeekPreview(
        activeTemplateObj,
        templateWeeksCount,
        templateScaleFactor,
        templateCanovaProgression,
        templateCustomDays.length === 7 ? templateCustomDays : activeTemplateObj.days_template
      );
      if (typeof templatePlanViewTab === "number" && templatePlanViewTab > templateWeeksCount) {
        setTemplatePlanViewTab("matrix");
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showTemplateAssignModal, activeTemplateObj?.id, templateWeeksCount, templateScaleFactor, templateCanovaProgression]);

  function handleUpdatePreviewWeekDay(weekIndex1Based: number, dayIdx0Based: number, patch: Record<string, any>) {
    setTemplatePreviewWeeks((prev) =>
      prev.map((wk: any, wIdx: number) => {
        const curWIdx = wk.week_index || wIdx + 1;
        if (curWIdx !== weekIndex1Based) return wk;
        const nextDays = (wk.days || []).map((d: any, dI: number) => {
          if (dI !== dayIdx0Based) return d;
          const merged = { ...d, ...patch };
          if (merged.workout_type === "rest") {
            merged.distance_km = 0;
          }
          return merged;
        });
        const totKm =
          Math.round(
            nextDays.reduce((acc: number, d: any) => acc + (d.workout_type === "rest" ? 0 : Number(d.distance_km) || 0), 0) * 10
          ) / 10;
        return {
          ...wk,
          days: nextDays,
          weekly_mileage_km: totKm,
          total_distance_km: totKm,
        };
      })
    );
    setTemplateHasEditedWeeks(true);
  }

  function handleScaleSinglePreviewWeek(weekIndex1Based: number, factor: number) {
    setTemplatePreviewWeeks((prev) =>
      prev.map((wk: any, wIdx: number) => {
        const curWIdx = wk.week_index || wIdx + 1;
        if (curWIdx !== weekIndex1Based) return wk;
        const nextDays = (wk.days || []).map((d: any) => {
          const raw = Number(d.distance_km) || 0;
          if (d.workout_type === "rest" || raw <= 0) return d;
          const scaled = Math.max(2, Math.round(raw * factor * 2) / 2);
          return { ...d, distance_km: scaled };
        });
        const totKm =
          Math.round(
            nextDays.reduce((acc: number, d: any) => acc + (d.workout_type === "rest" ? 0 : Number(d.distance_km) || 0), 0) * 10
          ) / 10;
        return {
          ...wk,
          days: nextDays,
          weekly_mileage_km: totKm,
          total_distance_km: totKm,
        };
      })
    );
    setTemplateHasEditedWeeks(true);
  }

  function handleApplyDayToAllPreviewWeeks(dayIdx0Based: number, srcDay: any) {
    setTemplatePreviewWeeks((prev) =>
      prev.map((wk: any) => {
        const nextDays = (wk.days || []).map((d: any, dI: number) => {
          if (dI !== dayIdx0Based) return d;
          return {
            ...d,
            workout_type: srcDay.workout_type,
            title: srcDay.title,
            distance_km: srcDay.workout_type === "rest" ? 0 : Number(srcDay.distance_km) || 0,
            target_pace: srcDay.target_pace,
            description: srcDay.description,
          };
        });
        const totKm =
          Math.round(
            nextDays.reduce((acc: number, d: any) => acc + (d.workout_type === "rest" ? 0 : Number(d.distance_km) || 0), 0) * 10
          ) / 10;
        return {
          ...wk,
          days: nextDays,
          weekly_mileage_km: totKm,
          total_distance_km: totKm,
        };
      })
    );
    setTemplateHasEditedWeeks(true);
  }

  function handleUpdateTemplateDayField(dayIdx: number, field: string, val: any) {
    setTemplateCustomDays((prev) =>
      prev.map((d, idx) => (idx === dayIdx ? { ...d, [field]: val } : d))
    );
  }

  function handleToggleMemberForTemplate(uid: string) {
    setSelectedMemberIdsForTemplate((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  }

  async function handleAssignTemplateToMembers(asDraft: boolean, openPipelineAfter: boolean = false) {
    if (!currentClub?.id || !user?.id || !activeTemplateObj || selectedMemberIdsForTemplate.length === 0 || assigningTemplate) {
      return;
    }
    setAssigningTemplate(true);
    try {
      const res = await apiClient.post("/api/coach/plan/assign-template", {
        club_id: currentClub.id,
        operator_uid: user.id,
        template_id: activeTemplateObj.id,
        target_user_ids: selectedMemberIdsForTemplate,
        apply_scope: templateApplyScope,
        weeks_count: templateWeeksCount,
        canova_progression: templateCanovaProgression,
        as_draft: asDraft,
        scale_factor: templateScaleFactor,
        custom_days: templateCustomDays,
        custom_weeks:
          templateApplyScope === "full_plan" && templatePreviewWeeks.length > 0
            ? templatePreviewWeeks
            : undefined,
      });
      const assignedIds = new Set(selectedMemberIdsForTemplate);
      setShowTemplateAssignModal(false);
      await loadClubDetails(currentClub.id, user.id);

      if (openPipelineAfter) {
        if (asDraft) {
          setCoachPlanFilter("draft_pending");
        }
        const firstAssigned =
          (coachCockpit?.students || []).find((s: any) => assignedIds.has(s.user_id)) ||
          sortedCoachStudents[0];
        if (firstAssigned) {
          setSelectedStudentForPlan(firstAssigned);
        }
      } else {
        showToast(res.data?.message || "已成功批量分配组别训练模版！");
      }
      await loadClubPlanBatches(currentClub.id);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "分配训练模版失败，请稍后重试");
    } finally {
      setAssigningTemplate(false);
    }
  }

  // Batch History & 1-Click Rollback States
  const [showBatchHistoryPanel, setShowBatchHistoryPanel] = useState(false);
  const [clubPlanBatches, setClubPlanBatches] = useState<any[]>([]);
  const [loadingClubBatches, setLoadingClubBatches] = useState(false);
  const [rollingBackBatchId, setRollingBackBatchId] = useState<string | null>(null);
  const [rollingBackUserUid, setRollingBackUserUid] = useState<string | null>(null);
  const [publishingDraftUid, setPublishingDraftUid] = useState<string | null>(null);

  async function loadClubPlanBatches(cid?: string) {
    const effClubId = cid || currentClub?.id;
    if (!effClubId) return;
    setLoadingClubBatches(true);
    try {
      const res = await apiClient.get(`/api/coach/plan/club-batches?club_id=${effClubId}&limit=15`);
      if (res.data?.batches) {
        setClubPlanBatches(res.data.batches);
      }
    } catch (err) {
      console.error("Failed to load club plan batches:", err);
    } finally {
      setLoadingClubBatches(false);
    }
  }

  async function handleRollbackClubBatch(batchId: string) {
    if (!batchId || !currentClub?.id || !user?.id || rollingBackBatchId) return;
    setRollingBackBatchId(batchId);
    try {
      const res = await apiClient.post(`/api/coach/plan/club-batches/${batchId}/rollback`, {
        operator_uid: user.id,
      });
      showToast(res.data?.message || "✅ 已整批撤回该次课表派发，所有队员原课表已恢复！");
      await loadClubDetails(currentClub.id, user.id);
      await loadClubPlanBatches(currentClub.id);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "整批撤回失败，请稍后重试");
    } finally {
      setRollingBackBatchId(null);
    }
  }

  async function handleQuickRollbackStudentPlan(
    student: any,
    opts?: { discardDraftOnly?: boolean; backupId?: string; targetPlanId?: string }
  ) {
    if (!student?.user_id || !currentClub?.id || !user?.id || rollingBackUserUid) return;
    const pInfo = student.plan_info || {};
    const confirmMsg = opts?.discardDraftOnly
      ? `确认撤回并删除【${student.display_name}】的待审草案「${pInfo.draft_plan_title || "新草案"}」吗？\n（队员当前正在执行的「${pInfo.active_plan_title || pInfo.title || "原计划"}」将保持完好不变）`
      : `确认将【${student.display_name}】的训练计划回退到上一版本「${pInfo.latest_backup?.previous_plan_title || "原训练计划"}」吗？\n（队员已完成的日常打卡数据将 100% 保留）`;
    if (!await askConfirm(confirmMsg)) return;

    setRollingBackUserUid(student.user_id);
    try {
      const res = await apiClient.post(`/api/coach/plan/user/${student.user_id}/rollback`, {
        operator_uid: user.id,
        discard_draft_only: Boolean(opts?.discardDraftOnly),
        backup_id: opts?.backupId,
        target_plan_id: opts?.targetPlanId,
      });
      showToast(res.data?.message || "✅ 已成功回退队员训练计划！");
      await loadClubDetails(currentClub.id, user.id);
      await loadClubPlanBatches(currentClub.id);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "回退失败，请稍后重试");
    } finally {
      setRollingBackUserUid(null);
    }
  }

  async function handleQuickPublishStudentDraft(student: any) {
    const pInfo = student?.plan_info || {};
    const draftId = pInfo.draft_plan_id;
    if (!draftId || !currentClub?.id || !user?.id || publishingDraftUid) return;
    const hasActive = pInfo.has_active_plan;
    const confirmMsg = hasActive
      ? `🚀 确认将【${student.display_name}】的待审草案「${pInfo.draft_plan_title}」正式发布并生效吗？\n\n• 原生效计划「${pInfo.active_plan_title || pInfo.title}」将自动归档备份（历史打卡 100% 合并保留），之后仍可随时一键切回。`
      : `🚀 确认将【${student.display_name}】的待审草案「${pInfo.draft_plan_title}」正式发布给队员吗？`;
    if (!await askConfirm(confirmMsg)) return;

    setPublishingDraftUid(student.user_id);
    try {
      await apiClient.post(`/api/coach/plan/${draftId}/publish`, {
        operator_uid: user.id,
        sync_to_goals: true,
      });
      await loadClubDetails(currentClub.id, user.id);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "发布草案失败，请稍后重试");
    } finally {
      setPublishingDraftUid(null);
    }
  }

  function openClubReportModal() {
    setReportPeriodType("week");
    setReportPeriodOffset(0);
    setReportTrailMode("include");
    setReportMemberScope("primary_only");
    if (
      typeof window !== "undefined" &&
      (currentRole === "owner" || currentRole === "coach" || user?.is_admin) &&
      !localStorage.getItem("rgm_report_slow_pace_notice_v1")
    ) {
      setShowSlowPaceRuleBanner(true);
    }
    setShowReportModal(true);
    fetchClubReport("week", 0, "include", "primary_only");
  }

  function dismissSlowPaceBanner() {
    setShowSlowPaceRuleBanner(false);
    if (typeof window !== "undefined") {
      localStorage.setItem("rgm_report_slow_pace_notice_v1", "1");
    }
  }

  function handleSwitchReportPeriod(type: "week" | "month") {
    setReportPeriodType(type);
    setReportPeriodOffset(0);
    fetchClubReport(type, 0, reportTrailMode, reportMemberScope);
  }

  function handleSwitchReportOffset(offset: number) {
    setReportPeriodOffset(offset);
    fetchClubReport(reportPeriodType, offset, reportTrailMode, reportMemberScope);
  }

  function handleSwitchReportTrailMode(mode: "include" | "exclude_pace" | "exclude_all") {
    setReportTrailMode(mode);
    fetchClubReport(reportPeriodType, reportPeriodOffset, mode, reportMemberScope);
  }

  function handleSwitchReportMemberScope(scope: "primary_only" | "all") {
    setReportMemberScope(scope);
    fetchClubReport(reportPeriodType, reportPeriodOffset, reportTrailMode, scope);
  }

  function handleCopyReportText() {
    if (!reportData?.forward_text) return;
    navigator.clipboard.writeText(reportData.forward_text);
    setCopiedReportText(true);
    setTimeout(() => setCopiedReportText(false), 2500);
  }

  function handleExportReportFile() {
    if (!currentClub?.id || !user?.id) return;
    let url = `/api/team/${currentClub.id}/reports/export?operator_uid=${user.id}&period_type=${reportPeriodType}&trail_mode=${reportTrailMode}&member_scope=${reportMemberScope}`;
    if (reportPeriodOffset === -1) {
      const now = new Date();
      if (reportPeriodType === "week") {
        const d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        const target = new Date(d.valueOf());
        const dayNr = (d.getDay() + 6) % 7;
        target.setDate(target.getDate() - dayNr + 3);
        const firstThursday = target.valueOf();
        target.setMonth(0, 1);
        if (target.getDay() !== 4) {
          target.setMonth(0, 1 + ((4 - target.getDay()) + 7) % 7);
        }
        const weekNum = 1 + Math.ceil((firstThursday - target.valueOf()) / 604800000);
        url += `&year=${d.getFullYear()}&period_index=${weekNum}`;
      } else {
        const prevMonth = now.getMonth() === 0 ? 12 : now.getMonth();
        const prevYear = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
        url += `&year=${prevYear}&period_index=${prevMonth}`;
      }
    }
    window.open(url, "_blank");
  }

  const handleDownloadPosterImage = async () => {
    if (!reportData) return;
    const isLight =
      typeof document !== "undefined" &&
      document.documentElement.classList.contains("theme-light");
    const canvas = await renderClubReportPosterCanvas(reportData, isLight);
    if (!canvas) return;
    downloadCanvasAsPng(canvas, `${reportData.club_name || "跑团"}_${reportData.period_label || "战报"}_海报.png`);
  };

  async function loadUserClubs(uid: string) {
    setLoading(true);
    try {
      const res = await apiClient.get(`/api/team/my-clubs/${uid}`);
      const clubList = res.data?.clubs || [];
      setClubs(clubList);

      const urlClubId =
        typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("club_id") : null;
      const savedClubId =
        urlClubId || (typeof window !== "undefined" ? localStorage.getItem("rgm_active_club_id") : null);

      if (savedClubId && !clubList.some((c: any) => c.id === savedClubId)) {
        if (typeof window !== "undefined") {
          localStorage.removeItem("rgm_active_club_id");
        }
        try {
          const sqCheck = await apiClient.get(`/api/races/squads/${encodeURIComponent(savedClubId)}`);
          const sqInfo = sqCheck.data?.squad;
          if (sqInfo && (sqInfo.is_closed || sqInfo.status === "closed")) {
            setAutoClosedClubNotice(
              `您此前所在的赛事参加者团【${sqInfo.race_name || sqInfo.name || "限时赛事团"}】已在赛后满 1 周自动关闭归档，您的个人跑步记录、完赛成绩与万跑积分已 100% 完整保留！`
            );
          } else {
            setAutoClosedClubNotice(null);
          }
        } catch {
          if (savedClubId.startsWith("race_club_") || savedClubId.startsWith("club_race_")) {
            setAutoClosedClubNotice(
              "您此前选择的限时赛事参加者团已结束或自动关闭归档，您的个人跑步记录、完赛成绩与万跑积分已 100% 完整保留！"
            );
          }
        }
      }

      if (clubList.length > 0) {
        let primary = clubList[0];
        if (savedClubId) {
          const matched = clubList.find((c: any) => c.id === savedClubId);
          if (matched) primary = matched;
        }
        if (
          coachWorkbenchMode &&
          !urlClubId &&
          primary.role !== "owner" &&
          primary.role !== "coach" &&
          primary.owner_id !== uid
        ) {
          const firstCoached = clubList.find(
            (c: any) => c.role === "owner" || c.role === "coach" || c.owner_id === uid
          );
          if (firstCoached) primary = firstCoached;
        }
        setCurrentClub(primary);
        setCurrentRole(primary.role || "member");
        if (typeof window !== "undefined") {
          localStorage.setItem("rgm_active_club_id", primary.id);
        }
        if (primary.is_access_suspended) {
          setClubSuspended(true);
          setClubSuspensionReason(primary.suspension_reason || "");
        } else {
          setClubSuspended(false);
          setClubSuspensionReason("");
          loadClubDetails(primary.id, uid);
        }
      } else {
        if (typeof window !== "undefined") {
          localStorage.removeItem("rgm_active_club_id");
        }
        setCurrentClub(null);
        setCurrentRole("member");
        setClubSuspended(false);
        setClubSuspensionReason("");
        setDashboardMetrics(null);
        setLeaderboard([]);
        setMembers([]);
        setCoachCockpit(null);
        setEvents([]);
        setFeed([]);
        setFeedTotal(0);
        setHasMoreFeed(false);
        loadUnaffiliatedPeers(uid);
      }
    } catch (e) {
      console.error("Fetch user clubs error:", e);
    } finally {
      setLoading(false);
    }
  }

  async function loadUnaffiliatedPeers(uid?: string) {
    const effUid = uid || user?.id;
    if (!effUid) return;
    try {
      const res = await apiClient.get(`/api/team/unaffiliated-members?user_id=${encodeURIComponent(effUid)}`);
      setUnaffiliatedPeers(res.data?.members || []);
      setUnaffiliatedPeersSummary(res.data?.summary || null);
    } catch (e) {
      console.warn("Load unaffiliated peers error:", e);
    }
  }

  async function handleRemindMemberSetup(targetUid: string, displayName: string) {
    if (!currentClub?.id || !user?.id || remindingMemberUid) return;
    setRemindingMemberUid(targetUid);
    try {
      const res = await apiClient.post(`/api/team/${currentClub.id}/remind-member`, {
        operator_uid: user.id,
        target_uid: targetUid,
      });
      showToast(res.data?.message || `已向【${displayName}】发送绑定手表与设定目标提醒！`);
    } catch (e: any) {
      showToast(e.response?.data?.detail || "发送提醒失败，请稍后重试");
    } finally {
      setRemindingMemberUid(null);
    }
  }

  async function loadClubDetails(clubId: string, uid?: string) {
    const effUid = uid || user?.id;
    if (!effUid) return;
    try {
      const [dashRes, lbRes, memRes, coachRes, evtRes, feedRes] = await Promise.all([
        apiClient.get(`/api/team/${clubId}/dashboard?user_id=${effUid}`),
        apiClient.get(`/api/team/${clubId}/leaderboard?user_id=${effUid}`),
        apiClient.get(`/api/team/${clubId}/members?user_id=${effUid}`),
        apiClient.get(`/api/team/${clubId}/coach-cockpit?coach_uid=${effUid}&user_id=${effUid}`),
        apiClient.get(`/api/team/${clubId}/events?user_id=${effUid}`),
        apiClient.get(`/api/team/${clubId}/feed?uid=${effUid}&user_id=${effUid}`),
      ]);

      setDashboardMetrics(dashRes.data?.metrics || null);
      setLeaderboard(lbRes.data?.leaderboard || []);
      setMembers(memRes.data?.members || []);
      setCoachCockpit(coachRes.data || null);
      setEvents(evtRes.data?.events || []);
      const newFeed = feedRes.data?.feed || [];
      setFeed(newFeed);
      setFeedTotal(feedRes.data?.total ?? newFeed.length);
      setHasMoreFeed(feedRes.data?.has_more ?? false);
      setIsFeedExpanded(false);
      setFeedMonthInfo({
        month_total: feedRes.data?.month_total ?? newFeed.length,
        month_label: feedRes.data?.month_label || "当月",
        is_current_month: feedRes.data?.is_current_month ?? true
      });
      setClubSuspended(false);
      setClubSuspensionReason("");
      try {
        const nmRes = await apiClient.get(`/api/team/${clubId}/new-members?user_id=${encodeURIComponent(effUid)}`);
        setNewMembersStatus(nmRes.data?.members || []);
        setNewMembersSummary(nmRes.data?.summary || null);
      } catch (nmErr) {
        console.warn("Load new members status error:", nmErr);
      }
      try {
        const mRes = await apiClient.get(`/api/team/mentorship/overview?user_id=${effUid}`);
        setMentorshipOverview(mRes.data || null);
      } catch (mErr) {
        console.warn("Mentorship overview load error:", mErr);
      }
    } catch (e: any) {
      console.error("Load club details error:", e);
      if (e?.response?.status === 403) {
        setClubSuspended(true);
        if (e.response?.data?.detail) {
          setClubSuspensionReason(e.response.data.detail);
        }
      }
    }
  }

  async function handleLoadMoreFeed() {
    if (!currentClub?.id || loadingMoreFeed || !hasMoreFeed) return;
    const effUid = user?.id;
    if (!effUid) return;

    setLoadingMoreFeed(true);
    try {
      const res = await apiClient.get(
        `/api/team/${currentClub.id}/feed?uid=${effUid}&user_id=${effUid}&scope=all&limit=20&offset=${feed.length}`
      );
      const moreItems = res.data?.feed || [];
      setFeed((prev) => [...prev, ...moreItems]);
      setFeedTotal(res.data?.total ?? (feed.length + moreItems.length));
      setHasMoreFeed(res.data?.has_more ?? false);
      setIsFeedExpanded(true);
    } catch (e) {
      console.error("Load more feed error:", e);
    } finally {
      setLoadingMoreFeed(false);
    }
  }

  async function loadPointsLeaderboard(clubId: string, range: "month" | "year" | "all", uid?: string) {
    const effUid = uid || user?.id;
    if (!clubId || clubId === "unaffiliated") {
      setPointsLbData(null);
      return;
    }
    setLoadingPointsLb(true);
    try {
      const res = await apiClient.get(
        `/api/points/leaderboard?scope=club&club_id=${encodeURIComponent(clubId)}&time_range=${range}&limit=50${
          effUid ? `&uid=${encodeURIComponent(effUid)}` : ""
        }`
      );
      setPointsLbData(res.data || null);
    } catch (e) {
      console.warn("Load club points leaderboard error:", e);
      setPointsLbData(null);
    } finally {
      setLoadingPointsLb(false);
    }
  }

  useEffect(() => {
    if (
      leaderboardTab === "points" &&
      currentClub?.id &&
      currentClub.id !== "unaffiliated" &&
      !currentClub.is_virtual_unaffiliated &&
      !clubSuspended
    ) {
      loadPointsLeaderboard(currentClub.id, pointsLbRange, user?.id);
    }
  }, [leaderboardTab, pointsLbRange, currentClub?.id, currentClub?.is_virtual_unaffiliated, clubSuspended, user?.id]);

  function handleSwitchClub(club: any) {
    setAutoClosedClubNotice(null);
    setPointsLbData(null);
    setCurrentClub(club);
    setCurrentRole(club.role || "member");
    if (typeof window !== "undefined") {
      localStorage.setItem("rgm_active_club_id", club.id);
    }
    if (club.is_access_suspended) {
      setClubSuspended(true);
      setClubSuspensionReason(club.suspension_reason || "");
    } else {
      setClubSuspended(false);
      setClubSuspensionReason("");
      loadClubDetails(club.id);
    }
  }

  const [replyTargets, setReplyTargets] = useState<Record<string, any>>({});

  function getCommentThreads(comments?: any[]) {
    if (!comments || !Array.isArray(comments) || comments.length === 0) return [];
    const rootMap = new Map<string, any>();
    const roots: any[] = [];
    for (const c of comments) {
      if (!c.parent_id) {
        const node = { ...c, replies: [] };
        rootMap.set(c.id, node);
        roots.push(node);
      }
    }
    for (const c of comments) {
      if (c.parent_id) {
        const parent = rootMap.get(c.parent_id);
        if (parent) {
          parent.replies.push(c);
        } else {
          const orphanNode = { ...c, replies: [] };
          rootMap.set(c.id, orphanNode);
          roots.push(orphanNode);
        }
      }
    }
    return roots;
  }

  async function handleToggleLike(activityId: string) {
    if (!user?.id) return;
    try {
      const res = await apiClient.post(`/api/team/activities/${activityId}/like`, {
        user_id: user.id,
      });
      setFeed((prev) =>
        prev.map((item) => {
          if (item.id === activityId) {
            return {
              ...item,
              has_liked: res.data.liked,
              likes_count: res.data.likes_count,
              likers: Array.isArray(res.data.likers) ? res.data.likers : item.likers,
            };
          }
          return item;
        })
      );
    } catch (e) {
      console.error("Like error:", e);
    }
  }

  async function handlePostComment(activityId: string) {
    const content = (commentInputs[activityId] || "").trim();
    if (!content || !user?.id) return;
    setSubmittingComment((prev) => ({ ...prev, [activityId]: true }));
    try {
      const authorName = userProfile?.display_name || user?.user_metadata?.display_name || "跑友";
      const authorAvatar = userProfile?.avatar_url || user?.user_metadata?.avatar_url || "/defaults/default-avatar.svg";
      const replyTarget = replyTargets[activityId];
      const payload: any = {
        user_id: user.id,
        content: content,
        author_name: authorName,
        author_avatar: authorAvatar,
      };
      if (replyTarget) {
        payload.parent_id = replyTarget.parent_id || replyTarget.id;
        payload.reply_to_user_id = replyTarget.user_id;
        payload.reply_to_name = replyTarget.author_name;
      }
      const res = await apiClient.post(`/api/team/activities/${activityId}/comments`, payload);

      const newCmt = res.data.comment;
      setFeed((prev) =>
        prev.map((item) => {
          if (item.id === activityId) {
            return {
              ...item,
              comments: [...(item.comments || []), newCmt],
            };
          }
          return item;
        })
      );
      setCommentInputs((prev) => ({ ...prev, [activityId]: "" }));
      setReplyTargets((prev) => ({ ...prev, [activityId]: null }));
    } catch (e) {
      showToast("评论发布失败");
    } finally {
      setSubmittingComment((prev) => ({ ...prev, [activityId]: false }));
    }
  }

  async function handleDeleteComment(activityId: string, commentId: string) {
    if (!user?.id) return;
    try {
      await apiClient.delete(`/api/team/activities/${activityId}/comments/${commentId}?user_id=${user.id}`);
      setFeed((prev) =>
        prev.map((item) => {
          if (item.id === activityId) {
            return {
              ...item,
              comments: (item.comments || []).filter((c: any) => c.id !== commentId && c.parent_id !== commentId),
            };
          }
          return item;
        })
      );
    } catch (e) {
      showToast("删除失败");
    }
  }

  async function handleJoinClub(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteCodeInput.trim() || !user?.id) return;
    try {
      const res = await apiClient.post("/api/team/join", {
        user_id: user.id,
        invite_code: inviteCodeInput.trim().toUpperCase(),
        privacy_consent: true,
      });
      showToast(res.data.message || "加入跑团成功！");
      setShowJoinModal(false);
      setInviteCodeInput("");
      await loadUserClubs(user.id);
      await loadAllClubs(user.id);
    } catch (err: any) {
      showToast(err.response?.data?.detail || "加入失败，请核对邀请码！");
    }
  }

  async function handleUpdateMemberRole(targetUid: string, role: string) {
    if (!currentClub || !user?.id) return;
    try {
      await apiClient.post(`/api/team/${currentClub.id}/role`, {
        operator_uid: user.id,
        target_uid: targetUid,
        role: role,
      });
      showToast(`已成功将该成员设为【${role === "coach" ? "认证教练" : role === "owner" ? "团长" : "普通跑者"}】`);
      loadClubDetails(currentClub.id);
    } catch (e: any) {
      showToast("操作失败");
    }
  }

  function handleRemoveMember(targetUid: string, displayName: string) {
    if (!currentClub) return;
    const mObj =
      members.find((m: any) => m.user_id === targetUid) ||
      newMembersStatus.find((m: any) => m.user_id === targetUid) || {
        user_id: targetUid,
        display_name: displayName || "该成员",
        role: "member",
      };
    setRemoveMemberTarget(mObj);
    setRemoveMemberChecked(false);
    setRemoveMemberCountdown(3);
  }

  async function confirmRemoveMemberExecution() {
    if (!currentClub || !removeMemberTarget || !removeMemberChecked || removeMemberCountdown > 0 || removingMemberLoading) {
      return;
    }
    const targetUid = removeMemberTarget.user_id;
    const displayName = removeMemberTarget.display_name || "该成员";
    setRemovingMemberLoading(true);
    try {
      await apiClient.delete(
        `/api/team/${currentClub.id}/members/${encodeURIComponent(targetUid)}?operator_uid=${encodeURIComponent(user?.id || "")}`
      );
      setRemoveMemberTarget(null);
      setRemoveMemberChecked(false);
      showToast(`已成功将【${displayName}】移出跑团`);
      await loadClubDetails(currentClub.id, user?.id);
    } catch (e: any) {
      showToast(e.response?.data?.detail || "移除成员失败");
    } finally {
      setRemovingMemberLoading(false);
    }
  }

  function openLeaveClubModal() {
    if (!currentClub || currentClub.is_virtual_unaffiliated) return;
    if (currentRole === "owner") {
      showToast(
        `您当前是【${currentClub.name}】的跑团团长。\n\n为防止跑团群龙无首，请先在「👥 跑团成员与管理」中将团长身份移交给其他成员后再退出；若需停办跑团，可在底部选择解散跑团。`
      );
      return;
    }
    setLeaveClubChecked(false);
    setLeaveClubCountdown(3);
    setShowLeaveClubModal(true);
  }

  async function confirmLeaveClubExecution() {
    if (!currentClub || !user?.id || !leaveClubChecked || leaveClubCountdown > 0 || leavingClubLoading) {
      return;
    }
    const leavingClubName = currentClub.name;
    const leavingClubId = currentClub.id;
    setLeavingClubLoading(true);
    try {
      await apiClient.post(`/api/team/${encodeURIComponent(leavingClubId)}/leave`, {
        user_id: user.id,
      });
      setShowLeaveClubModal(false);
      setLeaveClubChecked(false);
      if (typeof window !== "undefined") {
        const saved = localStorage.getItem("rgm_active_club_id");
        if (saved === leavingClubId) {
          localStorage.removeItem("rgm_active_club_id");
        }
      }
      showToast(`您已成功退出跑团【${leavingClubName}】，个人运动历史与数据档案 100% 完整保留！`);
      await loadUserClubs(user.id);
      await loadAllClubs(user.id);
    } catch (e: any) {
      showToast(e.response?.data?.detail || "退出跑团失败");
    } finally {
      setLeavingClubLoading(false);
    }
  }

  async function handleTransferOwner(targetUid: string, displayName: string) {
    if (!currentClub || !user?.id) return;
    if (!await askConfirm(`确定要将跑团【${currentClub.name}】的团长身份移交给【${displayName}】吗？移交后您将转为认证教练身份。`)) return;
    try {
      await apiClient.post(`/api/team/${currentClub.id}/role`, {
        operator_uid: user.id,
        target_uid: targetUid,
        role: "owner",
      });
      showToast(`已成功将团长身份移交给【${displayName}】！`);
      loadUserClubs(user.id);
    } catch (e: any) {
      showToast(e.response?.data?.detail || "移交团长失败");
    }
  }

  function formatPb(seconds: any) {
    if (!seconds) return "—";
    const num = Number(seconds);
    if (isNaN(num) || num <= 0) return String(seconds);
    const h = Math.floor(num / 3600);
    const m = Math.floor((num % 3600) / 60);
    const s = num % 60;
    return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  }

  function handleOpenEditEvent(evt: any) {
    const { todayStr, nextRunStr, monthEndStr } = getDefaultEventDates();
    const resolvedType: "group_run" | "distance_challenge" =
      evt.event_type === "distance_challenge"
        ? "distance_challenge"
        : evt.event_type === "group_run" || evt.meet_time || evt.location
        ? "group_run"
        : "distance_challenge";
    let mDate = String(evt.start_date || nextRunStr).slice(0, 10);
    let mTime = "06:30";
    if (evt.meet_time) {
      const parts = String(evt.meet_time).trim().split(/\s+/);
      if (parts[0] && /^\d{4}-\d{2}-\d{2}/.test(parts[0])) {
        mDate = parts[0].slice(0, 10);
      }
      if (parts[1] && /^\d{1,2}:\d{2}/.test(parts[1])) {
        mTime = parts[1].slice(0, 5);
      }
    }
    setEditingEvent(evt);
    setEventType(resolvedType);
    setEventTitle(evt.title || "");
    setEventTargetKm(Number(evt.target_km) || (resolvedType === "group_run" ? 15 : 200));
    setEventMeetDate(mDate);
    setEventMeetTime(mTime);
    setEventLocation(evt.location || "");
    setEventPaceRequirement(evt.pace_requirement || "");
    setEventMaxParticipants(Number(evt.max_participants) || 0);
    setEventRepeatRule(evt.repeat_rule === "weekly" ? "weekly" : "none");
    setEventRepeatWeeks(Number(evt.repeat_weeks) || 4);
    setEventStartDate(String(evt.start_date || todayStr).slice(0, 10));
    setEventEndDate(String(evt.end_date || monthEndStr).slice(0, 10));
    setEventRules(evt.rules || "");
    setEventOpenScope(evt.open_scope === "open_public" ? "open_public" : "club_only");
    setEventPublishToPlaza(Boolean(evt.publish_to_plaza));
    setShowCreateEventModal(true);
  }

  async function handleDeleteEvent(eventId: string) {
    if (!currentClub) return;
    if (!await askConfirm("确定要删除该跑团活动吗？")) return;
    try {
      await apiClient.delete(
        `/api/team/${currentClub.id}/events/${eventId}?operator_uid=${encodeURIComponent(user?.id || "")}`
      );
      showToast("活动已成功删除");
      loadClubDetails(currentClub.id);
    } catch (e: any) {
      showToast(e?.response?.data?.detail || "删除失败", "error");
    }
  }

  async function handleCreateOrEditEvent(e: React.FormEvent) {
    e.preventDefault();
    if (!currentClub || !eventTitle.trim() || !user?.id || savingClubEvent) return;
    setSavingClubEvent(true);
    try {
      const payload: Record<string, any> = {
        operator_uid: user.id,
        title: eventTitle.trim(),
        event_type: eventType,
        target_km: Number(eventTargetKm) || (eventType === "group_run" ? 10 : 200),
        rules: eventRules.trim(),
      };
      if (eventType === "group_run") {
        const meetTimeCombined = eventMeetDate
          ? `${eventMeetDate} ${eventMeetTime || "06:30"}`
          : eventMeetTime || undefined;
        payload.meet_time = meetTimeCombined;
        payload.start_date = eventMeetDate || undefined;
        payload.end_date = eventMeetDate || undefined;
        payload.location = eventLocation.trim() || undefined;
        payload.pace_requirement = eventPaceRequirement.trim() || undefined;
        payload.max_participants = Number(eventMaxParticipants) || 0;
        payload.open_scope = eventOpenScope;
        payload.publish_to_plaza = eventOpenScope === "open_public" ? eventPublishToPlaza : false;
        payload.repeat_rule = !editingEvent ? eventRepeatRule : editingEvent.repeat_rule || "none";
        if (!editingEvent && eventRepeatRule === "weekly") {
          payload.repeat_weeks = Number(eventRepeatWeeks) || 4;
        }
      } else {
        payload.start_date = eventStartDate || undefined;
        payload.end_date = eventEndDate || undefined;
      }

      if (editingEvent) {
        const res = await apiClient.put(`/api/team/${currentClub.id}/events/${editingEvent.id}`, payload);
        showToast(res.data?.message || (eventType === "group_run" ? "线下约跑修改成功！" : "挑战赛修改成功！"));
      } else {
        const res = await apiClient.post(`/api/team/${currentClub.id}/events`, payload);
        showToast(res.data?.message || (eventType === "group_run" ? "线下约跑发布成功！" : "跑量挑战赛发布成功！"));
      }
      setShowCreateEventModal(false);
      setEditingEvent(null);
      setEventTitle("");
      setEventRules("");
      setActiveTab("events");
      loadClubDetails(currentClub.id);
    } catch (e: any) {
      showToast(e?.response?.data?.detail || "发布或修改失败", "error");
    } finally {
      setSavingClubEvent(false);
    }
  }

  async function handleOpenMenteeDetail(menteeUid: string) {
    if (!user?.id || !menteeUid) return;
    setLoadingMenteeDetail(true);
    try {
      const res = await apiClient.get(
        `/api/team/mentorship/mentee/${encodeURIComponent(menteeUid)}/detail?viewer_uid=${encodeURIComponent(user.id)}`
      );
      setSelectedMenteeDetail(res.data || null);
    } catch (e: any) {
      showToast(e.response?.data?.detail || "加载徒弟训练与休息数据失败");
    } finally {
      setLoadingMenteeDetail(false);
    }
  }

  async function handleBindMentorshipWeb(e: React.FormEvent) {
    e.preventDefault();
    if (!user?.id || !mentorshipTargetUid.trim() || bindingMentorship) return;
    setBindingMentorship(true);
    try {
      const target = mentorshipTargetUid.trim();
      const mentorUid = mentorshipBindRole === "as_mentee" ? target : user.id;
      const menteeUid = mentorshipBindRole === "as_mentee" ? user.id : target;
      const res = await apiClient.post("/api/team/mentorship/bind", {
        mentor_uid: mentorUid,
        mentee_uid: menteeUid,
        operator_uid: user.id,
      });
      showToast(res.data?.message || "师徒结对成功！");
      setMentorshipTargetUid("");
      setShowMentorshipBindModal(false);
      if (currentClub?.id) {
        await loadClubDetails(currentClub.id, user.id);
      }
    } catch (err: any) {
      showToast(err.response?.data?.detail || "师徒结对失败");
    } finally {
      setBindingMentorship(false);
    }
  }

  async function handleUnbindMentorshipWeb(mentorUid: string, menteeUid: string, labelName: string) {
    if (!user?.id) return;
    if (!await askConfirm(`确定要解除与【${labelName}】的 1对1 师徒关系吗？`)) return;
    try {
      const res = await apiClient.post("/api/team/mentorship/unbind", {
        mentor_uid: mentorUid,
        mentee_uid: menteeUid,
        operator_uid: user.id,
      });
      showToast(res.data?.message || "已解除师徒关系");
      setSelectedMenteeDetail(null);
      if (currentClub?.id) {
        await loadClubDetails(currentClub.id, user.id);
      }
    } catch (err: any) {
      showToast(err.response?.data?.detail || "解除失败");
    }
  }

  const visibleFeed = isFeedExpanded || feed.length <= 20 ? feed : feed.slice(0, 20);

  return (
    <div className="min-h-screen rgm-web3-page bg-[var(--rgm-bg)] text-[var(--rgm-text)]">
      <Navbar />

      {loading ? (
        <div className="rgm-page-container py-24 text-center text-[var(--rgm-text-muted)]">
          <p>跑团数据加载中...</p>
        </div>
      ) : !currentClub ? (
        <main className="rgm-page-container py-8 space-y-8">
          {activeManagedOrg && (
            <OrgManagementHub
              activeOrg={activeManagedOrg}
              managedOrgs={managedOrgs}
              currentUserId={user?.id}
              onSelectOrg={(org) => setActiveManagedOrg(org)}
              onOpenReport={openOrgReportModalFor}
              onOpenEvents={openOrgEventsModalFor}
              onOpenRoster={openOrgRosterModalFor}
              onOpenSettings={openOrgSettingsModalFor}
              onOpenFieldRules={openOrgFieldRulesModalFor}
              onOpenArchiveDues={(org) => setOrgArchiveDuesTarget(org)}
            />
          )}
          {autoClosedClubNotice && (
            <div className="bg-amber-500/12 border border-amber-500/35 rounded-3xl p-4 sm:p-5 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-2xl bg-amber-500/20 text-amber-400 shrink-0">
                  <Flag className="w-4 h-4" />
                </div>
                <div className="text-xs leading-relaxed text-[var(--rgm-text)]">
                  <div className="font-bold text-amber-400 mb-0.5">限时赛事团已完成归档</div>
                  <p className="text-[var(--rgm-text-2)]">{autoClosedClubNotice}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAutoClosedClubNotice(null)}
                className="p-1.5 rounded-xl text-[var(--rgm-text-muted)] hover:text-[var(--rgm-text)] hover:bg-[var(--rgm-card-2)] transition cursor-pointer"
                aria-label="关闭提示"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          <div className="rgm-bento-card rounded-3xl p-8 sm:p-10 text-center">
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-[var(--rgm-brand-tint)] border border-[#FC4C02]/30 text-3xl mb-4">
              🏃‍♂️
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-[var(--rgm-text)] mb-2">
              欢迎来到跑团中心
            </h1>
            <p className="text-sm text-[var(--rgm-text-2)] max-w-xl mx-auto leading-relaxed mb-6">
              请在下方浏览平台所有已创建跑团并选择加入，与队友共同参加月度跑量挑战、查看英雄榜与教练负荷监控！
            </p>
            <div className="flex items-center justify-center gap-3 flex-wrap">
              <button
                onClick={() => setShowJoinModal(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] text-xs font-semibold text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] rounded-xl transition cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5 text-[#FC4C02]" />
                已有跑团邀请码？点此加入
              </button>
              <button
                onClick={() => setShowCreateClubModal(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-bold text-emerald-300 rounded-xl transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-emerald-400" />
                自建专属跑团
              </button>
              <button
                onClick={() => setShowOrgJoinModal(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-xs font-bold text-amber-300 rounded-xl transition shadow-lg shadow-amber-500/10 cursor-pointer"
              >
                <Shield className="w-3.5 h-3.5 text-amber-400" />
                加入大群体 · 戈友实名认证
              </button>
            </div>
          </div>

          {/* Pinned Race Squads + All Created Clubs Section */}
          <div className="space-y-6">
            {/* Search & City Filter Bar */}
            <div className="rgm-bento-card rounded-3xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                {clubDiscoverCities.map((city) => (
                  <button
                    key={city}
                    type="button"
                    onClick={() => setClubDiscoverCity(city)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                      clubDiscoverCity === city
                        ? "bg-[#FC4C02] text-white shadow-md shadow-[#FC4C02]/20"
                        : "bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)]"
                    }`}
                  >
                    {city === "全部" ? "全部城市" : `📍 ${city}`}
                  </button>
                ))}
              </div>
              <div className="relative w-full md:w-64">
                <Search className="w-3.5 h-3.5 text-[var(--rgm-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={clubDiscoverSearch}
                  onChange={(e) => setClubDiscoverSearch(e.target.value)}
                  placeholder="搜索赛事团或跑团名称..."
                  className="w-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl pl-9 pr-3.5 py-2 text-xs text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                />
              </div>
            </div>

            {/* Pinned Hot Race Squads */}
            {filteredDiscoverSquads.length > 0 && (
              <div className="space-y-3.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span className="text-lg font-black text-[var(--rgm-text)] flex items-center gap-2">
                      <Flag className="w-5 h-5 text-[#FC4C02]" />
                      热门赛事参加者团
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#FC4C02]/20 text-[#FC4C02] border border-[#FC4C02]/30">
                      不限所在地 · 独立无大群 · 赛后1周关闭
                    </span>
                  </div>
                  <Link
                    href="/dashboard/races"
                    className="text-xs font-bold text-[#FC4C02] hover:underline"
                  >
                    查看全部全球赛事日历 &rsaquo;
                  </Link>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredDiscoverSquads.map((sq: any) => {
                    const isSqMember = Boolean(sq.is_member) || clubs.some((c: any) => c.id === sq.id);
                    const countdownText =
                      sq.phase === "post_race"
                        ? `已完赛 · 距关闭还有 ${sq.days_until_close ?? 0} 天`
                        : sq.days_until_start != null
                        ? sq.days_until_start <= 0
                          ? "🔥 赛事进行中"
                          : `距开赛 ${sq.days_until_start} 天`
                        : "限时集结中";
                    return (
                      <div
                        key={sq.id}
                        className="rgm-bento-card border-[#FC4C02]/35 hover:border-[#FC4C02]/60 rounded-3xl p-5 sm:p-6 transition flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                              🌐 全国/全球跑友直入
                            </span>
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">
                              ⏳ {countdownText}
                            </span>
                          </div>
                          <h3 className="text-base sm:text-lg font-black text-[var(--rgm-text)]">
                            {sq.race_name || sq.name}
                          </h3>
                          <div className="flex items-center gap-3 text-xs text-[var(--rgm-text-2)] flex-wrap">
                            <span>🗓️ {sq.race_date || "日期待定"} {sq.race_start_time || ""}</span>
                            <span>📍 {sq.race_location || sq.city || "赛事举办地"}</span>
                            <span className="text-[#FC4C02] font-bold">{sq.member_count || 0} 人已集结</span>
                          </div>
                          <p className="text-xs text-[var(--rgm-text-muted)] line-clamp-2">
                            {sq.description || "限时赛事参加者团，独立无大群；按配速分队约跑，赛后满 1 周自动关闭归档。"}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {isSqMember ? (
                            <button
                              type="button"
                              onClick={() => {
                                const target = clubs.find((c: any) => c.id === sq.id) || sq;
                                handleSwitchClub(target);
                              }}
                              className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-2xl text-xs font-bold transition cursor-pointer"
                            >
                              ✓ 已加入 · 进入赛事团
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openRaceSquadJoinModal(sq)}
                              className="flex-1 py-2.5 bg-[#FC4C02] hover:bg-[#ff6426] text-white rounded-2xl text-xs font-bold transition shadow-md shadow-[#FC4C02]/20 cursor-pointer"
                            >
                              🏁 一键加入参赛团（免受城市限制）
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2.5">
                <span className="text-lg font-black text-[var(--rgm-text)]">🏆 平台常规跑团</span>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#FC4C02]/20 text-[#FC4C02] border border-[#FC4C02]/30">
                  {filteredDiscoverRegularClubs.length} 个跑团
                </span>
              </div>
              <span className="text-xs text-[var(--rgm-text-2)]">选择您感兴趣的常驻跑团，点击即可一键加入开启训练</span>
            </div>

            {loadingAllClubs ? (
              <div className="py-12 text-center text-xs text-[var(--rgm-text-muted)]">正在加载跑团列表...</div>
            ) : filteredDiscoverRegularClubs.length === 0 ? (
              <div className="rgm-bento-card rounded-3xl p-12 text-center text-[var(--rgm-text-2)]">
                暂无符合当前城市或关键词条件的常驻跑团
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {filteredDiscoverRegularClubs.map((club) => (
                  <div
                    key={club.id}
                    className="rgm-bento-card hover:border-[#FC4C02]/45 rounded-3xl p-6 transition flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-start gap-4 mb-4">
                        <img
                          src={club.logo_url || "/logo.png"}
                          alt={club.name}
                          className="w-16 h-16 rounded-2xl object-cover border-2 border-[#FC4C02]/30 shrink-0 shadow-md"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-lg font-black text-[var(--rgm-text)] truncate">{club.name}</h3>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)]">
                              📍 {club.city || "上海"}
                            </span>
                          </div>
                          <p className="text-xs text-[var(--rgm-text-2)] mt-1.5 line-clamp-2 leading-relaxed">
                            {club.description || "科学耐力训练 · PB 突破与健康长久奔跑。"}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-4 py-3 px-3.5 bg-[var(--rgm-card-2)] rounded-2xl border border-[var(--rgm-border)] text-xs text-[var(--rgm-text-2)] mb-5">
                        <div>
                          <span className="text-[var(--rgm-text-muted)]">团长: </span>
                          <span className="text-[var(--rgm-text)] font-semibold">{club.owner_name || "平台指定"}</span>
                        </div>
                        <div className="w-px h-3 bg-[var(--rgm-border)]" />
                        <div>
                          <span className="text-[var(--rgm-text-muted)]">成员: </span>
                          <span className="text-[#FC4C02] font-bold">{club.member_count || 1} 人</span>
                        </div>
                      </div>
                    </div>

                    <div className="pt-2">
                      <button
                        onClick={() => handleJoinClubDirect(club.id)}
                        disabled={joiningClubId === club.id}
                        className="w-full py-3 bg-[#FC4C02] hover:bg-[#ff6426] text-white rounded-2xl text-xs font-bold transition shadow-lg shadow-[#FC4C02]/20 flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <UserPlus className="w-4 h-4" />
                        {joiningClubId === club.id ? "正在加入..." : "选择参加此跑团"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Unaffiliated Peers Mutual Basic Status Section */}
          <div className="rgm-bento-card border-cyan-500/25 rounded-3xl p-6 sm:p-8 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="text-lg font-black text-[var(--rgm-text)]">🌍 自由跑友同伴 · 基本状态互看</span>
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                    {unaffiliatedPeersSummary?.total_members ?? unaffiliatedPeers.length} 人
                  </span>
                </div>
                <p className="text-xs text-[var(--rgm-text-2)] mt-1">
                  暂未加入跑团的跑友之间可互相查看手表绑定、目标设定与月跑量进度（出于隐私保护，不在同一跑团的用户之间不展示具体单次运动记录与GPS轨迹）
                </p>
              </div>
              <input
                type="text"
                value={unaffiliatedPeerSearch}
                onChange={(e) => setUnaffiliatedPeerSearch(e.target.value)}
                placeholder="搜索自由跑友昵称..."
                className="w-full sm:w-56 bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-xl px-3.5 py-2 text-xs text-[var(--rgm-text)] focus:outline-none focus:border-cyan-500"
              />
            </div>

            {unaffiliatedPeers.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--rgm-text-muted)]">正在加载自由跑友基本状态...</div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 max-h-[540px] overflow-y-auto pr-1">
                {unaffiliatedPeers
                  .filter((p) => {
                    const q = unaffiliatedPeerSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (p.display_name || "").toLowerCase().includes(q) || (p.user_id || "").toLowerCase().includes(q);
                  })
                  .slice(0, 60)
                  .map((p) => (
                    <div
                      key={p.user_id}
                      className="bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] hover:border-cyan-500/35 rounded-2xl p-4 flex flex-col justify-between gap-3 transition"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <img
                              src={p.avatar_url || "/defaults/default-avatar.svg"}
                              alt={p.display_name}
                              className="w-10 h-10 rounded-full object-cover border border-[var(--rgm-border)] shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="font-bold text-[var(--rgm-text)] text-xs truncate">
                                {p.display_name}
                                {p.user_id === user?.id && (
                                  <span className="ml-1.5 px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 text-[10px]">我</span>
                                )}
                              </div>
                              <div className="text-[10px] text-[var(--rgm-text-muted)] mt-0.5">
                                ⏰ 注册：{p.joined_at_display || "近期"}
                              </div>
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--rgm-card-3)] text-[var(--rgm-text-2)] shrink-0">
                            本月 {p.month_km || 0}km
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-[11px]">
                          <div className={`p-2 rounded-xl border ${p.watch_bound ? "bg-emerald-500/10 border-emerald-500/30" : "bg-amber-500/10 border-amber-500/30"}`}>
                            <div className="flex items-center justify-between">
                              <span className="text-[var(--rgm-text-2)]">⌚ 手表</span>
                              <span className={`font-bold text-[10px] ${p.watch_bound ? "text-emerald-300" : "text-amber-300"}`}>
                                {p.watch_bound ? "已绑定" : "未绑定"}
                              </span>
                            </div>
                            <div className="text-[10px] text-[var(--rgm-text-2)] truncate mt-0.5">{p.watch_bound_label}</div>
                          </div>
                          <div className={`p-2 rounded-xl border ${p.goal_configured ? "bg-emerald-500/10 border-emerald-500/30" : "bg-amber-500/10 border-amber-500/30"}`}>
                            <div className="flex items-center justify-between">
                              <span className="text-[var(--rgm-text-2)]">🎯 目标</span>
                              <span className={`font-bold text-[10px] ${p.goal_configured ? "text-emerald-300" : "text-amber-300"}`}>
                                {p.goal_configured ? "已设定" : "默认"}
                              </span>
                            </div>
                            <div className="text-[10px] text-[var(--rgm-text-2)] truncate mt-0.5">月目标 {p.target_km || 100}km</div>
                          </div>
                        </div>
                      </div>

                      <button
                        onClick={() => router.push(`/dashboard/analysis?student_user_id=${encodeURIComponent(p.user_id)}`)}
                        className="w-full py-2 rounded-xl bg-[var(--rgm-card)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] text-[11px] font-bold text-[var(--rgm-text)] transition cursor-pointer"
                      >
                        📊 查看基本状态名片
                      </button>
                    </div>
                  ))}
              </div>
            )}
          </div>

          {/* Feature Highlights Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rgm-bento-card rounded-2xl p-6 flex items-start gap-4">
              <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-xl shrink-0">
                🥇
              </div>
              <div>
                <h3 className="text-sm font-bold text-[var(--rgm-text)] mb-1">跑团月度英雄榜</h3>
                <p className="text-xs text-[var(--rgm-text-2)] leading-relaxed">
                  自动汇聚全体团员月跑量与配速排名，良性竞逐突破个人 PB。
                </p>
              </div>
            </div>

            <div className="rgm-bento-card rounded-2xl p-6 flex items-start gap-4">
              <div className="w-10 h-10 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-xl shrink-0">
                🏆
              </div>
              <div>
                <h3 className="text-sm font-bold text-[var(--rgm-text)] mb-1">专属跑量挑战赛</h3>
                <p className="text-xs text-[var(--rgm-text-2)] leading-relaxed">
                  团长与教练可随时发起公里数打卡挑战，团员达标点亮荣誉勋章。
                </p>
              </div>
            </div>

            <div className="rgm-bento-card rounded-2xl p-6 flex items-start gap-4">
              <div className="w-10 h-10 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-xl shrink-0">
                💬
              </div>
              <div>
                <h3 className="text-sm font-bold text-[var(--rgm-text)] mb-1">跑友圈动态与 AI 点评</h3>
                <p className="text-xs text-[var(--rgm-text-2)] leading-relaxed">
                  同步手表跑步记录后自动生成 AI 战报，支持队友点赞与留言互动。
                </p>
              </div>
            </div>

            <div className="rgm-bento-card rounded-2xl p-6 flex items-start gap-4">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-xl shrink-0">
                🧢
              </div>
              <div>
                <h3 className="text-sm font-bold text-[var(--rgm-text)] mb-1">教练学员体能罗盘</h3>
                <p className="text-xs text-[var(--rgm-text-2)] leading-relaxed">
                  科学监控全员 CTL/ATL/TSB 负荷与心率变异性，预防过度训练与伤病。
                </p>
              </div>
            </div>
          </div>
        </main>
      ) : (
        <main className="rgm-page-container py-3 space-y-3">
          {autoClosedClubNotice && (
            <div className="bg-amber-500/12 border border-amber-500/35 rounded-3xl p-4 sm:p-5 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-2xl bg-amber-500/20 text-amber-400 shrink-0">
                  <Flag className="w-4 h-4" />
                </div>
                <div className="text-xs leading-relaxed text-[var(--rgm-text)]">
                  <div className="font-bold text-amber-400 mb-0.5">限时赛事团已完成归档</div>
                  <p className="text-[var(--rgm-text-2)]">{autoClosedClubNotice}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAutoClosedClubNotice(null)}
                className="p-1.5 rounded-xl text-[var(--rgm-text-muted)] hover:text-[var(--rgm-text)] hover:bg-[var(--rgm-card-2)] transition cursor-pointer"
                aria-label="关闭提示"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {/* Header with Multi-Club Selector and Actions (Figma v3.0 60-30-10 Two-Tier Layout) */}
          <TextureCard accentTop allowOverflow>
            {/* Tier 1: Club Identity + Focused Action Cluster */}
            <TextureCardHeader className="px-4 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="shrink-0 flex flex-col items-center gap-1">
                  <img
                    src={currentClub.logo_url || "/logo.png"}
                    alt="Club Logo"
                    className={`w-10 h-10 sm:w-11 sm:h-11 rounded-xl border border-[var(--rgm-border)] shadow-sm ${
                      currentClub.club_type === "race_squad"
                        ? "object-contain bg-[#0e1528]/10 p-0.5"
                        : "object-cover"
                    }`}
                  />
                  {currentClub.club_type === "race_squad" && adminTokenForSquad ? (
                    <label
                      className="cursor-pointer px-1.5 py-0.5 rounded-md bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] text-[10px] font-bold text-[var(--rgm-text-2)] whitespace-nowrap"
                      title="超级管理员快速更换赛事跑团 Logo"
                    >
                      {updatingSquadLogo ? "上传中..." : "🎨 换Logo"}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        disabled={updatingSquadLogo}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleQuickUpdateRaceSquadLogo(file);
                          e.target.value = "";
                        }}
                      />
                    </label>
                  ) : isRegularClubManager ? (
                    <label
                      className="cursor-pointer px-1.5 py-0.5 rounded-md bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] text-[10px] font-bold text-[var(--rgm-text-2)] whitespace-nowrap"
                      title="团长/教练快速更换跑团 Logo"
                    >
                      {updatingClubLogo ? "上传中..." : "🎨 换Logo"}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        disabled={updatingClubLogo}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleQuickUpdateRegularClubLogo(file);
                          e.target.value = "";
                        }}
                      />
                    </label>
                  ) : null}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h1 className="text-xl sm:text-2xl font-black text-[var(--rgm-text)] tracking-tight">
                      {currentClub.club_type === "race_squad" && <span className="mr-1.5">🏁</span>}
                      {currentClub.name}
                    </h1>
                    {currentClub.club_type === "race_squad" && (
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[var(--rgm-green-tint)] text-[var(--rgm-green-text)] border border-[var(--rgm-green-border)]">
                        🌐 限时赛事团 · 不限所在地 · 独立无大群
                      </span>
                    )}
                    {currentClub.org_name && (
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[var(--rgm-card-2)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)] flex items-center gap-1">
                        🏛️ {currentClub.org_name}
                      </span>
                    )}
                    {currentClub.is_org_official && (
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[var(--rgm-brand-tint)] text-[var(--rgm-brand-text)] border border-[var(--rgm-brand-border)]">
                        🏅 官方跑团
                      </span>
                    )}
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[var(--rgm-brand-tint)] text-[var(--rgm-brand-text)] border border-[var(--rgm-brand-border)]">
                      {currentRole === "owner" ? "👑 跑团主理人" : currentRole === "coach" ? "🧢 认证教练" : "🏃 核心团员"}
                    </span>
                    {currentClub.club_type !== "race_squad" && !currentClub.is_virtual_unaffiliated && (
                      primaryClubStatus?.primary_club_id === currentClub.id ? (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[var(--rgm-amber-tint)] text-[var(--rgm-amber-text)] border border-[var(--rgm-amber-border)]">
                          ⭐ 主跑团
                        </span>
                      ) : (primaryClubStatus?.must_use_org_official_club && !currentClub.is_org_official) ? (
                        <span
                          title="大群内跑友必须设定大群官方跑团为主跑团，不可将非官方跑团设为主跑团"
                          className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--rgm-card-2)] text-[var(--rgm-text-muted)] border border-[var(--rgm-border)]"
                        >
                          🔒 非官方团不可设主团
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={settingPrimaryClub || (primaryClubStatus && !primaryClubStatus.can_switch)}
                          onClick={() => handleSetPrimaryClub(currentClub.id)}
                          title={
                            primaryClubStatus && !primaryClubStatus.can_switch
                              ? `主跑团切换冷却中（剩余 ${primaryClubStatus.cooldown_days_remaining} 天）`
                              : "将该团设为唯一主跑团（纳入大群PK与默认战报口径）"
                          }
                          className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[var(--rgm-card-2)] hover:border-[#FC4C02]/45 text-[var(--rgm-text-2)] hover:text-[#FC4C02] border border-[var(--rgm-border)] transition cursor-pointer disabled:opacity-50"
                        >
                          {settingPrimaryClub
                            ? "切换中..."
                            : primaryClubStatus && !primaryClubStatus.can_switch
                            ? `🕒 切换冷却(${primaryClubStatus.cooldown_days_remaining}天)`
                            : "☆ 设为主跑团"}
                        </button>
                      )
                    )}
                    {currentClub.status === "paused" && (
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[var(--rgm-amber-tint)] text-[var(--rgm-amber-text)] border border-[var(--rgm-amber-border)] flex items-center gap-1">
                        <Pause className="w-3 h-3" /> 已暂停
                      </span>
                    )}
                    {currentClub.status === "locked" && (
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[var(--rgm-card-2)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)] flex items-center gap-1">
                        <Lock className="w-3 h-3" /> 已锁定
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[var(--rgm-text-2)] mt-1 min-w-0">
                    <span className="text-[var(--rgm-text-muted)] shrink-0">
                      📍 {currentClub.club_type === "race_squad" ? `举办地：${currentClub.race_location || currentClub.city || "赛事地"}` : currentClub.city || "上海"}
                    </span>
                    <span className="text-[var(--rgm-text-muted)] shrink-0">·</span>
                    <p className="truncate max-w-xl">
                      {currentClub.description || "精英跑者联盟，追求 PB 突破与健康长久奔跑。"}
                    </p>
                  </div>
                </div>
              </div>

              {/* Right: Focused Primary + Secondary + More Actions */}
              {(() => {
                const primaryBtnCls =
                  "px-3.5 py-2 bg-[#FC4C02] hover:bg-[#ea580c] text-white rounded-xl text-xs font-bold transition shadow-sm shadow-[#FC4C02]/20 cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap";
                const secondaryBtnCls =
                  "px-3 py-2 bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] hover:border-[#FC4C02]/45 text-[var(--rgm-text)] rounded-xl text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap";
                const menuItemCls =
                  "w-full text-left px-3 py-2 rounded-xl text-xs font-bold text-[var(--rgm-text)] hover:bg-[var(--rgm-card-2)] transition flex items-center gap-2 cursor-pointer";

                return (
                  <div className="flex items-center gap-2 flex-wrap lg:justify-end shrink-0">
                    {coachWorkbenchMode ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setShowScheduleImportModal(true)}
                          className={primaryBtnCls}
                          title="上传主教练周日发布的课表截图（支持A~E组或男女组拆解、体能a/b/c合并）并按组一键派发"
                        >
                          📸 识图导入周课表
                        </button>
                        <button
                          type="button"
                          onClick={() => openTemplateAssignModal()}
                          className={secondaryBtnCls}
                        >
                          📚 分组与专项模版库
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowBroadcastModal(true)}
                          className={secondaryBtnCls}
                        >
                          📢 合练课派发
                        </button>
                        <button
                          type="button"
                          onClick={openClubReportModal}
                          className={secondaryBtnCls}
                        >
                          <BarChart3 className="w-3.5 h-3.5 text-[var(--rgm-text-2)]" />
                          跑团周报/月报
                        </button>
                        <div className="relative" ref={moreActionsMenuRef}>
                          <button
                            type="button"
                            onClick={() => setShowMoreClubActions((prev) => !prev)}
                            className={secondaryBtnCls}
                          >
                            <MoreHorizontal className="w-4 h-4 text-[var(--rgm-text-2)]" />
                            更多
                            <ChevronDown className="w-3.5 h-3.5 text-[var(--rgm-text-muted)]" />
                          </button>
                          {showMoreClubActions && (
                            <div className="absolute right-0 mt-2 w-56 z-40 rounded-2xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] shadow-xl p-1.5 space-y-0.5">
                              {!currentClub?.is_virtual_unaffiliated && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setShowMoreClubActions(false);
                                    openClubInviteModal(currentClub);
                                  }}
                                  className={menuItemCls}
                                >
                                  💌 邀请入团 · 转发微信
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setShowMoreClubActions(false);
                                  router.push("/dashboard/team");
                                }}
                                className={menuItemCls}
                              >
                                <Trophy className="w-3.5 h-3.5 text-[var(--rgm-text-2)]" />
                                跑团主页
                              </button>
                            </div>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        {!currentClub?.is_virtual_unaffiliated && (
                          <button
                            type="button"
                            onClick={() => openClubInviteModal(currentClub)}
                            className={primaryBtnCls}
                            title="生成跑团微信邀请函海报、小程序码与邀请口令，方便转发给微信联系人或微信群"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            邀请入团
                          </button>
                        )}
                        {(currentRole === "owner" || currentRole === "coach" || user?.is_admin) && (
                          <button
                            type="button"
                            onClick={() => setShowScheduleImportModal(true)}
                            className={secondaryBtnCls}
                            title="上传主教练发布的课表截图（支持A~E组或男女组拆解、体能a/b/c合并）并按组一键派发"
                          >
                            📸 识图导入周课表
                          </button>
                        )}
                        {!currentClub?.is_virtual_unaffiliated && (
                          <button
                            type="button"
                            onClick={() => setShowArchiveDuesModal(true)}
                            className={secondaryBtnCls}
                          >
                            <FileText className="w-3.5 h-3.5 text-[var(--rgm-text-2)]" />
                            档案与会费
                          </button>
                        )}
                        {!currentClub?.is_virtual_unaffiliated && (
                          <button
                            type="button"
                            onClick={() => setShowMileageRuleModal(true)}
                            className={secondaryBtnCls}
                          >
                            <Target className="w-3.5 h-3.5 text-[#FC4C02]" />
                            跑量规则
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={openClubReportModal}
                          className={secondaryBtnCls}
                        >
                          <BarChart3 className="w-3.5 h-3.5 text-[var(--rgm-text-2)]" />
                          跑团周报/月报
                        </button>
                        <div className="relative" ref={moreActionsMenuRef}>
                          <button
                            type="button"
                            onClick={() => setShowMoreClubActions((prev) => !prev)}
                            className={secondaryBtnCls}
                          >
                            <MoreHorizontal className="w-4 h-4 text-[var(--rgm-text-2)]" />
                            更多
                            <ChevronDown className="w-3.5 h-3.5 text-[var(--rgm-text-muted)]" />
                          </button>
                          {showMoreClubActions && (
                            <div className="absolute right-0 mt-2 w-60 z-40 rounded-2xl bg-[var(--rgm-card)] border border-[var(--rgm-border)] shadow-xl p-1.5 space-y-0.5">
                              {!currentClub?.is_virtual_unaffiliated && (
                                <>
                                  <div className="px-3 py-1 text-[10px] font-bold text-[var(--rgm-text-muted)]">
                                    对外展示
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setShowMoreClubActions(false);
                                      router.push(`/dashboard/discover?tab=plaza&club_id=${encodeURIComponent(currentClub.id)}`);
                                    }}
                                    className={menuItemCls}
                                  >
                                    <Globe className="w-3.5 h-3.5 text-[var(--rgm-text-2)]" />
                                    本团宣传页
                                  </button>
                                  <div className="my-1 border-t border-[var(--rgm-border)]" />
                                </>
                              )}
                              <div className="px-3 py-1 text-[10px] font-bold text-[var(--rgm-text-muted)]">
                                跑团与社区
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setShowMoreClubActions(false);
                                  setShowAllClubsModal(true);
                                }}
                                className={menuItemCls}
                              >
                                <Users className="w-3.5 h-3.5 text-[var(--rgm-text-2)]" />
                                浏览全部跑团 ({allClubs.length})
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setShowMoreClubActions(false);
                                  setShowJoinModal(true);
                                }}
                                className={menuItemCls}
                              >
                                <UserPlus className="w-3.5 h-3.5 text-[var(--rgm-text-2)]" />
                                输入邀请码
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setShowMoreClubActions(false);
                                  setShowCreateClubModal(true);
                                }}
                                className={menuItemCls}
                              >
                                <Plus className="w-3.5 h-3.5 text-[var(--rgm-text-2)]" />
                                自建跑团
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setShowMoreClubActions(false);
                                  setShowOrgJoinModal(true);
                                }}
                                className={menuItemCls}
                              >
                                <Shield className="w-3.5 h-3.5 text-[var(--rgm-text-2)]" />
                                加入大群体 · 戈友认证
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setShowMoreClubActions(false);
                                  router.push("/dashboard/plaza");
                                }}
                                className={menuItemCls}
                              >
                                <Sparkles className="w-3.5 h-3.5 text-[var(--rgm-text-2)]" />
                                选团与名帅展厅
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setShowMoreClubActions(false);
                                  router.push("/dashboard/discover");
                                }}
                                className={menuItemCls}
                              >
                                <Target className="w-3.5 h-3.5 text-[var(--rgm-text-2)]" />
                                同频寻搭子
                              </button>

                              {!currentClub?.is_virtual_unaffiliated && (
                                <>
                                  <div className="my-1 border-t border-[var(--rgm-border)]" />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setShowMoreClubActions(false);
                                      openLeaveClubModal();
                                    }}
                                    className="w-full text-left px-3 py-2 rounded-xl text-xs font-bold text-[var(--rgm-red-text)] hover:bg-[var(--rgm-red-tint)] transition flex items-center gap-2 cursor-pointer"
                                    title="主动退出当前跑团（含二次防误触保护）"
                                  >
                                    <UserMinus className="w-3.5 h-3.5" />
                                    退出跑团
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })()}
            </TextureCardHeader>

            {/* Tier 2: Compact Collapsible Club Switcher */}
            {clubs.length > 1 && (() => {
              const MAX_QUICK_CLUBS = 6;
              const currentIdx = clubs.findIndex((c: any) => c.id === currentClub.id);
              const quickClubs =
                clubs.length <= MAX_QUICK_CLUBS
                  ? clubs
                  : currentIdx >= MAX_QUICK_CLUBS
                  ? [currentClub, ...clubs.filter((c: any) => c.id !== currentClub.id).slice(0, MAX_QUICK_CLUBS - 1)]
                  : clubs.slice(0, MAX_QUICK_CLUBS);

              const renderClubPill = (c: any, closeAfterSwitch = false) => {
                const isActive = currentClub.id === c.id;
                const pillCls = isActive
                  ? c.is_access_suspended
                    ? "bg-rose-600 text-white border-rose-600 shadow-sm font-bold"
                    : "bg-[#FC4C02] text-white border-[#FC4C02] shadow-sm font-bold"
                  : c.is_access_suspended
                  ? "bg-[var(--rgm-red-tint)] hover:opacity-90 text-[var(--rgm-red-text)] border border-[var(--rgm-red-border)]"
                  : "bg-[var(--rgm-card)] hover:bg-[var(--rgm-card-3)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] border border-[var(--rgm-border)] hover:border-[#FC4C02]/40";

                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      handleSwitchClub(c);
                      if (closeAfterSwitch) setShowAllClubSwitcher(false);
                    }}
                    className={`px-3 py-1 rounded-xl text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer border ${pillCls}`}
                  >
                    <span>
                      {c.id === primaryClubStatus?.primary_club_id ? "⭐ " : ""}
                      {c.is_org_official ? "🏅 " : ""}
                      {c.club_type === "race_squad" ? `🏁 ${c.name}` : c.name}
                    </span>
                    {c.is_access_suspended && (
                      <span
                        className={`text-[10px] px-1 rounded font-bold ${
                          isActive
                            ? "bg-white/20 text-white"
                            : "bg-[var(--rgm-red-tint)] text-[var(--rgm-red-text)]"
                        }`}
                      >
                        受限
                      </span>
                    )}
                    {isActive && <span>✓</span>}
                  </button>
                );
              };

              const switcherGroups = [
                {
                  title: "常驻跑团",
                  items: clubs.filter((c: any) => !c.is_virtual_unaffiliated && c.club_type !== "race_squad"),
                },
                {
                  title: "赛事限时团",
                  items: clubs.filter((c: any) => c.club_type === "race_squad"),
                },
                {
                  title: "其他",
                  items: clubs.filter((c: any) => c.is_virtual_unaffiliated),
                },
              ].filter((g) => g.items.length > 0);

              return (
                <>
                  <TextureSeparator />
                  <TextureCardFooter className="flex-col items-stretch gap-2 px-4 py-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-semibold text-[var(--rgm-text-muted)] shrink-0">
                        切换跑团:
                      </span>
                      {quickClubs.map((c: any) => renderClubPill(c))}
                      {clubs.length > MAX_QUICK_CLUBS && (
                        <button
                          type="button"
                          onClick={() => setShowAllClubSwitcher((prev) => !prev)}
                          className="px-3 py-1 rounded-xl text-xs font-bold bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] border border-[var(--rgm-border)] hover:border-[#FC4C02]/40 transition inline-flex items-center gap-1 cursor-pointer"
                        >
                          {showAllClubSwitcher ? (
                            <>
                              收起跑团列表
                              <ChevronUp className="w-3.5 h-3.5" />
                            </>
                          ) : (
                            <>
                              全部跑团 ({clubs.length})
                              <ChevronDown className="w-3.5 h-3.5" />
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    {showAllClubSwitcher && clubs.length > MAX_QUICK_CLUBS && (
                      <div className="rounded-2xl bg-[var(--rgm-card-2)]/80 border border-[var(--rgm-border)] p-3.5 space-y-3">
                        {switcherGroups.map((grp) => (
                          <div key={grp.title} className="space-y-1.5">
                            <div className="text-[11px] font-bold text-[var(--rgm-text-muted)]">
                              {grp.title} ({grp.items.length})
                            </div>
                            <div className="flex items-center gap-2 flex-wrap">
                              {grp.items.map((c: any) => renderClubPill(c, true))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </TextureCardFooter>
                </>
              );
            })()}
          </TextureCard>

          {/* Limited-Time Race Squad Dedicated Banner */}
          {currentClub.club_type === "race_squad" && (
            <div className="bg-gradient-to-r from-[#FC4C02]/15 via-amber-500/10 to-emerald-500/10 border border-[#FC4C02]/35 rounded-3xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-lg shadow-[#FC4C02]/5">
              <div className="space-y-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-[#FC4C02] text-white">
                    🏁 赛事参加者限时独立团
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[var(--rgm-card-2)] text-[var(--rgm-text)] border border-[var(--rgm-border)]">
                    不限所在地 · 独立无大群 · 赛后 1 周关闭
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/20 text-amber-400 border border-amber-500/35">
                    {currentClub.race_phase === "post_race"
                      ? `🏅 已完赛 · 距自动关闭归档还有 ${currentClub.days_until_close ?? 0} 天`
                      : currentClub.days_until_start != null
                      ? currentClub.days_until_start <= 0
                        ? "🔥 赛事比赛日进行中"
                        : `⏳ 距开赛还有 ${currentClub.days_until_start} 天`
                      : "⏳ 赛事备战集结中"}
                  </span>
                </div>
                <div className="flex items-center gap-4 text-xs text-[var(--rgm-text-2)] flex-wrap">
                  <span>
                    🗓️ 开赛时间：<strong className="text-[var(--rgm-text)]">{currentClub.race_date || "待定"} {currentClub.race_start_time || ""}</strong>
                  </span>
                  <span>
                    📍 赛事地点：<strong className="text-[var(--rgm-text)]">{currentClub.race_location || currentClub.city || "赛事举办地"}</strong>
                  </span>
                  {currentClub.auto_close_at && (
                    <span>
                      🔒 自动关闭归档时间：
                      <strong className="text-amber-400">
                        {formatBeijingTime(currentClub.auto_close_at) || String(currentClub.auto_close_at).slice(0, 16).replace("T", " ")}
                      </strong>
                    </span>
                  )}
                </div>
                <div className="px-3 py-2 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-xs text-amber-300 font-semibold">
                  ⚠️ 重要提醒：加入本赛事约跑团仅用于跑友集结与训练交流，并不等同于正式完成官方赛事报名！请务必前往官方报名链接或官方小程序完成正式报名与缴费。
                </div>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap shrink-0">
                {(currentClub.official_url ||
                  currentClub.registration_guide ||
                  currentClub.registration_qr_url ||
                  currentClub.registration_pay_qr_url) && (
                  <button
                    type="button"
                    onClick={() => setSquadRegModalData(currentClub)}
                    className="px-3.5 py-2 bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-2xl text-xs font-black transition shadow-md shadow-amber-500/20 cursor-pointer"
                  >
                    📋 官方报名入口
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => switchTeamTab("events")}
                  className="px-3.5 py-2 bg-[#FC4C02] hover:bg-[#ff6426] text-white rounded-2xl text-xs font-bold transition shadow-md shadow-[#FC4C02]/20 cursor-pointer"
                >
                  🏁 赛事主日程 / 赛后约跑
                </button>
                <button
                  type="button"
                  onClick={() => {
                    switchTeamTab("events");
                    openCreateEventModal("group_run");
                  }}
                  className="px-3.5 py-2 bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] text-[var(--rgm-text)] border border-[var(--rgm-border)] rounded-2xl text-xs font-bold transition cursor-pointer"
                >
                  + 发起赛前热身约跑
                </button>
                <button
                  type="button"
                  onClick={openClubReportModal}
                  className="px-3.5 py-2 bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 border border-amber-500/35 rounded-2xl text-xs font-bold transition cursor-pointer"
                >
                  📊 赛事战报海报
                </button>
              </div>
            </div>
          )}

          {/* Status Warning Banners for Paused / Locked Clubs */}
          {currentClub.status === "paused" && (
            <div className="bg-amber-500/15 border border-amber-500/40 rounded-3xl p-4 sm:p-5 flex items-start gap-3.5 shadow-lg shadow-amber-500/5">
              <div className="p-2 rounded-2xl bg-amber-500/20 text-amber-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-bold text-amber-300 flex items-center gap-2">
                  本跑团当前处于【暂停运行】状态
                </h3>
                <p className="text-xs text-amber-200/80 mt-1 leading-relaxed">
                  本跑团已暂停运行：暂停动态消息发布与活动、禁止新成员加入或移除队员、暂停团队数据更新，且对外完全隐藏。已有成员可继续查阅历史记录。如需恢复正常，请跑团团长前往【👥 跑团成员与管理】进行恢复。
                </p>
              </div>
            </div>
          )}
          {currentClub.status === "locked" && (
            <div className="bg-blue-500/15 border border-blue-500/40 rounded-3xl p-4 sm:p-5 flex items-start gap-3.5 shadow-lg shadow-blue-500/5">
              <div className="p-2 rounded-2xl bg-blue-500/20 text-blue-400 shrink-0">
                <Lock className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-bold text-blue-300 flex items-center gap-2">
                  本跑团当前处于【锁定归档】状态
                </h3>
                <p className="text-xs text-blue-200/80 mt-1 leading-relaxed">
                  本跑团已进入锁定归档状态：只读模式，不允许新队员加入或移除现有队员，对外隐藏。已有成员仍可正常浏览跑步数据与排行榜。
                </p>
              </div>
            </div>
          )}


        {(currentClub.is_access_suspended || clubSuspended) ? (
          <div className="bg-[#121215] border border-rose-500/30 rounded-3xl p-8 sm:p-12 text-center max-w-2xl mx-auto shadow-2xl space-y-6 my-8">
            <div className="w-16 h-16 rounded-3xl bg-rose-500/20 text-rose-400 flex items-center justify-center mx-auto text-3xl">
              🚫
            </div>
            <div className="space-y-2">
              <h2 className="text-xl font-black text-rose-300">
                跑团访问权限已暂停
              </h2>
              <p className="text-sm text-zinc-300 leading-relaxed">
                {clubSuspensionReason || currentClub.suspension_reason || "您在大群体/大组织的2周临时访问期已到期（超期未完成所有必填字段填写并获大团管理员确认）。根据群规，已暂停浏览使用该大团及其从属跑团的一切内容和活动！"}
              </p>
            </div>
            <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/5 text-left text-xs text-zinc-400 space-y-2">
              <div className="font-bold text-zinc-200">💡 如何恢复跑团访问？</div>
              <div>1. 前往【个人档案】补齐大群要求的所有必填字段（真实姓名、生理性别、出生日期、商学院项目与班级等）。</div>
              <div>2. 联系大团管理员在“大群体花名册”中核对并点击【确认转正】。</div>
              <div>3. 管理员审核确认后，将立即恢复大团及从属跑团的全部访问与活动参与权限！</div>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <button
                onClick={() => router.push("/dashboard/profile")}
                className="w-full sm:w-auto px-6 py-3 rounded-xl bg-gradient-to-r from-[#FC4C02] to-amber-500 text-white font-bold text-sm shadow-lg shadow-orange-500/20 hover:opacity-90 transition active:scale-95 flex items-center justify-center gap-2"
              >
                <span>📝 立即前往个人档案补齐必填项</span>
              </button>
              {clubs.filter((c: any) => !c.is_access_suspended).length > 0 && (
                <button
                  onClick={() => {
                    const other = clubs.find((c: any) => c.id !== currentClub.id && !c.is_access_suspended);
                    if (other) {
                      handleSwitchClub(other);
                    }
                  }}
                  className="w-full sm:w-auto px-6 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-sm border border-white/10 transition"
                >
                  切换其他未受限跑团
                </button>
              )}
            </div>
          </div>
        ) : (() => {
          const isClubManager = currentRole === "owner" || currentRole === "coach" || Boolean(user?.is_admin);
          const pendingCritiqueCount = feed.filter(
            (a: any) =>
              !(a.comments || []).some(
                (c: any) =>
                  (user?.id && c.user_id === user.id) ||
                  String(c.content || "").includes("教练点评")
              )
          ).length;
          const myLbIdx = user?.id
            ? leaderboard.findIndex((r: any) => String(r.user_id) === String(user.id))
            : -1;
          const myLbRow = myLbIdx >= 0 ? leaderboard[myLbIdx] : null;
          const teamCardCls =
            "h-[238px] max-md:h-auto max-md:min-h-[210px] cursor-pointer text-left transition motion-reduce:transition-none hover:shadow-lg min-w-0";
          const teamCardInnerCls = "flex flex-col justify-between h-full";

          const detailModuleTabs: { id: TeamModuleId; label: string }[] = [
            ...(activeManagedOrg ? [{ id: "org" as const, label: "🏛️ 大群工作台" }] : []),
            { id: "leaderboard", label: "🏆 英雄榜与数据" },
            { id: "feed", label: "🔥 打卡动态" },
            { id: "mentorship", label: "🥋 师徒传帮带" },
            { id: "events", label: `🏅 约跑活动 (${events.length})` },
            ...(isClubManager
              ? [
                  { id: "coach" as const, label: "🧢 教练工作台" },
                  { id: "president" as const, label: "👥 成员与运营" },
                ]
              : [{ id: "club-info" as const, label: "✨ 跑团拓展" }]),
          ];
          const activeModuleInfo =
            detailModuleTabs.find((m) => m.id === activeTeamModule) || detailModuleTabs[0];

          return (
          <>
            {/* ══════════════════════════════════════════════════════════════════════════
                Web 3.0 单屏定格 6 板块 Bento 总览（固定尺寸与坐标，点击任意板块展开详情弹层）
               ══════════════════════════════════════════════════════════════════════════ */}
            <section
              aria-label="我的跑团六大板块总览"
              className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5"
            >
              {/* 1. 大群管理工作台（有大群管理权限时）/ 跑团核心数据 */}
              {activeManagedOrg ? (
                <TextureCard
                  accentTop
                  role="button"
                  tabIndex={0}
                  onClick={() => openTeamModule("org")}
                  onKeyDown={(e) => handleTeamCardKeyDown(e, "org")}
                  className={teamCardCls}
                  innerClassName={teamCardInnerCls}
                >
                  <TextureCardHeader className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs sm:text-sm font-black text-[var(--rgm-text)] truncate">
                        🏛️ {activeManagedOrg.name}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FC4C02]/15 text-[#FC4C02] shrink-0">
                        {Number(activeManagedOrg.pending_review_count ?? 0) > 0
                          ? `待审 ${activeManagedOrg.pending_review_count}`
                          : `${activeManagedOrg.sub_clubs_count ?? 0} 个下属分团`}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                      展开详情 <Maximize2 className="w-3.5 h-3.5" />
                    </span>
                  </TextureCardHeader>
                  <TextureSeparator />
                  <TextureCardContent className="px-4 py-2.5 flex-1 min-h-0 flex flex-col justify-center">
                    <div className="grid grid-cols-3 gap-1.5">
                      {[
                        { title: "大群报表与分团 PK", tag: "全域战报", fn: () => openOrgReportModalFor(activeManagedOrg) },
                        { title: "跨跑团联合活动", tag: "多团联动", fn: () => openOrgEventsModalFor(activeManagedOrg) },
                        {
                          title: "大群花名册与审核",
                          tag:
                            Number(activeManagedOrg.pending_review_count ?? 0) > 0
                              ? `待审 ${activeManagedOrg.pending_review_count} 人`
                              : `${activeManagedOrg.member_count ?? 0} 人`,
                          fn: () => openOrgRosterModalFor(activeManagedOrg),
                        },
                        { title: "大群设定与邀请码", tag: activeManagedOrg.join_mode === "free" ? "自由" : "凭码", fn: () => openOrgSettingsModalFor(activeManagedOrg) },
                        { title: "准入信息字段配置", tag: "字段规则", fn: () => openOrgFieldRulesModalFor(activeManagedOrg) },
                        { title: "统一档案与会费", tag: "统一治理", fn: () => setOrgArchiveDuesTarget(activeManagedOrg) },
                      ].map((tile) => (
                        <button
                          key={tile.title}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            tile.fn();
                          }}
                          className="p-2 rounded-xl bg-[var(--rgm-card-2)] hover:border-[#FC4C02]/45 border border-[var(--rgm-border)] text-left transition min-w-0 cursor-pointer"
                        >
                          <div className="text-[10px] font-bold text-[#FC4C02] truncate">{tile.tag}</div>
                          <div className="text-[11px] font-bold text-[var(--rgm-text)] truncate mt-0.5">
                            {tile.title}
                          </div>
                        </button>
                      ))}
                    </div>
                  </TextureCardContent>
                  <TextureSeparator />
                  <TextureCardFooter className="px-4 py-2 text-[11px]">
                    <span className="text-[var(--rgm-text-muted)] truncate">
                      {activeManagedOrg.member_count ?? 0} 位成员 ·{" "}
                      {activeManagedOrg.join_mode === "free"
                        ? "自由免码入会"
                        : `邀请码 ${activeManagedOrg.invite_code || "未设"}`}
                    </span>
                    <span className="font-bold text-[#FC4C02] shrink-0">大群工作台 ›</span>
                  </TextureCardFooter>
                </TextureCard>
              ) : (
                <TextureCard
                  accentTop
                  role="button"
                  tabIndex={0}
                  onClick={() => openTeamModule("leaderboard")}
                  onKeyDown={(e) => handleTeamCardKeyDown(e, "leaderboard")}
                  className={teamCardCls}
                  innerClassName={teamCardInnerCls}
                >
                  <TextureCardHeader className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <h2 className="text-xs sm:text-sm font-black text-[var(--rgm-text)] truncate">
                      📊 跑团核心数据
                    </h2>
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                      展开详情 <Maximize2 className="w-3.5 h-3.5" />
                    </span>
                  </TextureCardHeader>
                  <TextureSeparator />
                  <TextureCardContent className="px-4 py-2.5 flex-1 min-h-0 flex flex-col justify-center">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] px-3 py-2">
                        <div className="text-[10px] text-[var(--rgm-text-2)]">🏃 本月跑团总里程</div>
                        <div className="text-lg font-black text-[var(--rgm-text)] tabular-nums">
                          {dashboardMetrics?.total_month_km || "16.0"} <span className="text-[11px] text-[#FC4C02]">km</span>
                        </div>
                      </div>
                      <div className="rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] px-3 py-2">
                        <div className="text-[10px] text-[var(--rgm-text-2)]">👥 注册跑者人数</div>
                        <div className="text-lg font-black text-[var(--rgm-text)] tabular-nums">
                          {dashboardMetrics?.members_count || members.length || 1} <span className="text-[11px] text-[var(--rgm-text-muted)]">人</span>
                        </div>
                      </div>
                      <div className="rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] px-3 py-2">
                        <div className="text-[10px] text-[var(--rgm-text-2)]">🧢 认证专业教练</div>
                        <div className="text-lg font-black text-purple-400 tabular-nums">
                          {dashboardMetrics?.coaches_count || 1} <span className="text-[11px] text-[var(--rgm-text-muted)]">位</span>
                        </div>
                      </div>
                      <div className="rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] px-3 py-2">
                        <div className="text-[10px] text-[var(--rgm-text-2)]">🎯 进行中挑战赛</div>
                        <div className="text-lg font-black text-emerald-400 tabular-nums">
                          {dashboardMetrics?.active_events_count || events.length || 1} <span className="text-[11px] text-[var(--rgm-text-muted)]">项</span>
                        </div>
                      </div>
                    </div>
                  </TextureCardContent>
                  <TextureSeparator />
                  <TextureCardFooter className="px-4 py-2 text-[11px]">
                    <span className="text-[var(--rgm-text-muted)] truncate">
                      {currentClub.org_name || currentClub.city || "上海"}
                    </span>
                    <span className="font-bold text-[#FC4C02] shrink-0">查看英雄榜 ›</span>
                  </TextureCardFooter>
                </TextureCard>
              )}

              {/* 2. 本月英雄榜与跑量 KPI */}
              <TextureCard
                role="button"
                tabIndex={0}
                onClick={() => openTeamModule("leaderboard")}
                onKeyDown={(e) => handleTeamCardKeyDown(e, "leaderboard")}
                className={teamCardCls}
                innerClassName={teamCardInnerCls}
              >
                <TextureCardHeader className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <h2 className="text-xs sm:text-sm font-black text-[var(--rgm-text)] truncate">
                      🏆 本月英雄榜
                    </h2>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FC4C02]/15 text-[#FC4C02] shrink-0 tabular-nums">
                      {dashboardMetrics?.total_month_km || "0"} km
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                    展开详情 <Maximize2 className="w-3.5 h-3.5" />
                  </span>
                </TextureCardHeader>
                <TextureSeparator />
                <TextureCardContent className="px-4 py-2.5 flex-1 min-h-0 flex flex-col justify-between gap-2">
                  <div className="grid grid-cols-3 gap-2">
                    {[0, 1, 2].map((idx) => {
                      const runner = leaderboard[idx];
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
                  <div className="grid grid-cols-3 gap-1.5 text-[10px] tabular-nums">
                    <div className="rounded-lg bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] px-2 py-1 text-center truncate text-[var(--rgm-text-2)]">
                      👥 <strong className="text-[var(--rgm-text)]">{dashboardMetrics?.members_count || members.length || 0}</strong> 人
                    </div>
                    <div className="rounded-lg bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] px-2 py-1 text-center truncate text-[var(--rgm-text-2)]">
                      🧢 <strong className="text-purple-400">{dashboardMetrics?.coaches_count || 0}</strong> 位教练
                    </div>
                    <div className="rounded-lg bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] px-2 py-1 text-center truncate text-[var(--rgm-text-2)]">
                      🎯 <strong className="text-emerald-400">{dashboardMetrics?.active_events_count || events.length || 0}</strong> 项挑战
                    </div>
                  </div>
                </TextureCardContent>
                <TextureSeparator />
                <TextureCardFooter className="px-4 py-2 text-[11px]">
                  <span className="text-[var(--rgm-text-2)] truncate tabular-nums">
                    {myLbRow
                      ? `我的本月排名 #${myLbRow.rank || myLbIdx + 1} · ${myLbRow.distance_km} km`
                      : `共 ${leaderboard.length} 位团友参与本月角逐`}
                  </span>
                  <span className="font-bold text-[#FC4C02] shrink-0">跑量/积分双榜 ›</span>
                </TextureCardFooter>
              </TextureCard>

              {/* 3. 打卡动态 */}
              <TextureCard
                role="button"
                tabIndex={0}
                onClick={() => openTeamModule("feed")}
                onKeyDown={(e) => handleTeamCardKeyDown(e, "feed")}
                className={teamCardCls}
                innerClassName={teamCardInnerCls}
              >
                <TextureCardHeader className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <h2 className="text-xs sm:text-sm font-black text-[var(--rgm-text)] truncate">
                      🔥 打卡动态
                    </h2>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--rgm-green-tint)] text-emerald-500 shrink-0 tabular-nums">
                      {feed.length} 条动态
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                    展开详情 <Maximize2 className="w-3.5 h-3.5" />
                  </span>
                </TextureCardHeader>
                <TextureSeparator />
                <TextureCardContent className="px-4 py-2.5 flex-1 min-h-0 flex flex-col justify-center">
                  {feed.length > 0 ? (
                    <div className="space-y-2">
                      {feed.slice(0, 2).map((act: any) => (
                        <div
                          key={act.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]"
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <img
                              src={act.avatar_url || "/defaults/default-avatar.svg"}
                              alt={act.display_name}
                              className="w-7 h-7 rounded-full object-cover border border-[var(--rgm-border)] shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-[var(--rgm-text)] truncate">
                                {act.display_name} · {act.name}
                              </div>
                              <div className="text-[10px] text-[var(--rgm-text-muted)] truncate">
                                配速 {act.avg_pace_str || "—"}
                                {act.comments?.length ? ` · ${act.comments.length} 条点评` : ""}
                              </div>
                            </div>
                          </div>
                          <div className="text-xs font-black tabular-nums text-[#FC4C02] shrink-0">
                            {act.distance_km ?? roundKm(act.distance_meters)} km
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] p-3.5 text-center text-xs text-[var(--rgm-text-muted)]">
                      暂无队员近期打卡，快去完成今日跑步吧！
                    </div>
                  )}
                </TextureCardContent>
                <TextureSeparator />
                <TextureCardFooter className="px-4 py-2 text-[11px]">
                  <span className="text-[var(--rgm-text-muted)] truncate">❤️ 点赞 · 💬 评论 · AI 点评</span>
                  <span className="font-bold text-[#FC4C02] shrink-0">查看全部动态 ›</span>
                </TextureCardFooter>
              </TextureCard>

              {/* 4. 师徒传帮带 */}
              <TextureCard
                role="button"
                tabIndex={0}
                onClick={() => openTeamModule("mentorship")}
                onKeyDown={(e) => handleTeamCardKeyDown(e, "mentorship")}
                className={teamCardCls}
                innerClassName={teamCardInnerCls}
              >
                <TextureCardHeader className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <h2 className="text-xs sm:text-sm font-black text-[var(--rgm-text)] truncate">
                      🥋 师徒传帮带
                    </h2>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--rgm-green-tint)] text-emerald-500 shrink-0 tabular-nums">
                      结对 {mentorshipOverview?.mentees_count || 0}/{mentorshipOverview?.max_mentees || 3}
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                    展开详情 <Maximize2 className="w-3.5 h-3.5" />
                  </span>
                </TextureCardHeader>
                <TextureSeparator />
                <TextureCardContent className="px-4 py-2.5 flex-1 min-h-0 flex flex-col justify-between gap-2">
                  <div className="px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] flex items-center justify-between gap-2">
                    {mentorshipOverview?.my_mentor ? (
                      <>
                        <span className="text-xs font-bold text-[var(--rgm-text)] truncate">
                          🙏 师傅 · {mentorshipOverview.my_mentor.display_name}
                        </span>
                        <span className="text-[10px] text-[var(--rgm-text-muted)] shrink-0">
                          PB {mentorshipOverview.my_mentor.marathon_pb_str || "—"}
                        </span>
                      </>
                    ) : (
                      <span className="text-xs text-[var(--rgm-text-muted)] truncate">
                        🙏 暂未拜师 · 点「+ 结对」输入师傅 ID
                      </span>
                    )}
                  </div>

                  {(mentorshipOverview?.my_mentees || []).length > 0 ? (
                    <div className="space-y-1.5">
                      {(mentorshipOverview?.my_mentees || []).slice(0, 2).map((mt: any) => (
                        <div
                          key={mt.mentee_id}
                          className="px-3 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] flex items-center justify-between gap-2"
                        >
                          <span className="text-xs font-bold text-[var(--rgm-text)] truncate">
                            {mt.display_name}
                          </span>
                          <span className="text-[10px] font-bold text-emerald-500 shrink-0 tabular-nums">
                            7天 {mt.training_summary?.week_km || 0}km · TSB {mt.training_summary?.tsb ?? 0}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs text-[var(--rgm-text-muted)]">
                      还没有徒弟（最多 {mentorshipOverview?.max_mentees || 3} 位）
                    </div>
                  )}
                </TextureCardContent>
                <TextureSeparator />
                <TextureCardFooter className="px-4 py-2 text-[11px]">
                  <span className="text-[var(--rgm-text-muted)] truncate">同大群可跨跑团拜师收徒</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowMentorshipBindModal(true);
                    }}
                    className="font-bold text-emerald-500 hover:underline shrink-0 cursor-pointer"
                  >
                    + 结对 ›
                  </button>
                </TextureCardFooter>
              </TextureCard>

              {/* 5. 约跑活动 */}
              <TextureCard
                role="button"
                tabIndex={0}
                onClick={() => openTeamModule("events")}
                onKeyDown={(e) => handleTeamCardKeyDown(e, "events")}
                className={teamCardCls}
                innerClassName={teamCardInnerCls}
              >
                <TextureCardHeader className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <h2 className="text-xs sm:text-sm font-black text-[var(--rgm-text)] truncate">
                      🏅 约跑活动 ({events.length})
                    </h2>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--rgm-brand-tint)] text-[#FC4C02] shrink-0 tabular-nums">
                      进行中 {dashboardMetrics?.active_events_count || events.length || 0} 项
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                    展开详情 <Maximize2 className="w-3.5 h-3.5" />
                  </span>
                </TextureCardHeader>
                <TextureSeparator />
                <TextureCardContent className="px-4 py-2.5 flex-1 min-h-0 flex flex-col justify-center">
                  {events.length > 0 ? (
                    <div className="space-y-2">
                      {events.slice(0, 2).map((evt: any) => (
                        <div
                          key={evt.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold text-[var(--rgm-text)] truncate">
                              {evt.title}
                            </div>
                            <div className="text-[10px] text-[var(--rgm-text-muted)] truncate">
                              {evt.start_date || evt.event_date || "进行中"} ·{" "}
                              {evt.event_type === "group_run" ? "约跑" : "挑战赛"}
                            </div>
                          </div>
                          <span className="text-xs font-black text-[#FC4C02] shrink-0 tabular-nums">
                            {evt.participant_count ?? evt.participants_count ?? 0} 人
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] p-3.5 text-center text-xs text-[var(--rgm-text-muted)]">
                      暂无进行中的约跑活动或月度挑战赛
                    </div>
                  )}
                </TextureCardContent>
                <TextureSeparator />
                <TextureCardFooter className="px-4 py-2 text-[11px]">
                  <span className="text-[var(--rgm-text-muted)] truncate">支持本团约跑合练与跑量挑战</span>
                  <span className="font-bold text-[#FC4C02] shrink-0">查看活动 ›</span>
                </TextureCardFooter>
              </TextureCard>

              {/* 6. 教练工作台与成员运营（管理视角）/ 跑团能力与拓展（跑者视角） */}
              {isClubManager ? (
                <TextureCard
                  role="button"
                  tabIndex={0}
                  onClick={() => openTeamModule("coach")}
                  onKeyDown={(e) => handleTeamCardKeyDown(e, "coach")}
                  className={teamCardCls}
                  innerClassName={teamCardInnerCls}
                >
                  <TextureCardHeader className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <h2 className="text-xs sm:text-sm font-black text-[var(--rgm-text)] truncate">
                        🧢 教练工作台 · 成员运营
                      </h2>
                      {pendingCritiqueCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--rgm-amber-tint)] text-amber-500 shrink-0 tabular-nums">
                          {pendingCritiqueCount} 待批
                        </span>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                      展开详情 <Maximize2 className="w-3.5 h-3.5" />
                    </span>
                  </TextureCardHeader>
                  <TextureSeparator />
                  <TextureCardContent className="px-4 py-2.5 flex-1 min-h-0 flex flex-col justify-center">
                    <div className="grid grid-cols-2 gap-2.5 h-full max-h-[120px]">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openTeamModule("coach");
                        }}
                        className="p-3 rounded-xl bg-[var(--rgm-card-2)] hover:border-[#FC4C02]/45 border border-[var(--rgm-border)] text-left flex flex-col justify-between transition cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-black text-[var(--rgm-text)] truncate">🧭 教练工作台</span>
                          <span className="text-[10px] font-bold text-[#FC4C02] shrink-0">
                            {sortedCoachStudents.length} 学员
                          </span>
                        </div>
                        <p className="text-[10px] text-[var(--rgm-text-muted)] line-clamp-2">
                          全景学员罗盘、周课表与 5秒连续批阅
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openTeamModule("president");
                        }}
                        className="p-3 rounded-xl bg-[var(--rgm-card-2)] hover:border-[#FC4C02]/45 border border-[var(--rgm-border)] text-left flex flex-col justify-between transition cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-black text-[var(--rgm-text)] truncate">👥 成员与运营</span>
                          <span className="text-[10px] font-bold text-emerald-500 shrink-0">
                            {members.length} 成员
                          </span>
                        </div>
                        <p className="text-[10px] text-[var(--rgm-text-muted)] line-clamp-2">
                          团长驾驶舱、品牌宣传页与权限治理
                        </p>
                      </button>
                    </div>
                  </TextureCardContent>
                  <TextureSeparator />
                  <TextureCardFooter className="px-4 py-2 text-[11px]">
                    <span className="text-[var(--rgm-text-muted)] truncate">
                      当前主控：{currentClub.name}
                    </span>
                    <span className="font-bold text-[#FC4C02] shrink-0">进入工作台 ›</span>
                  </TextureCardFooter>
                </TextureCard>
              ) : (
                <TextureCard
                  role="button"
                  tabIndex={0}
                  onClick={() => openTeamModule("club-info")}
                  onKeyDown={(e) => handleTeamCardKeyDown(e, "club-info")}
                  className={teamCardCls}
                  innerClassName={teamCardInnerCls}
                >
                  <TextureCardHeader className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <h2 className="text-xs sm:text-sm font-black text-[var(--rgm-text)] truncate">
                        ✨ 跑团能力与拓展
                      </h2>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--rgm-brand-tint)] text-[#FC4C02] shrink-0">
                        核心团员
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                      展开详情 <Maximize2 className="w-3.5 h-3.5" />
                    </span>
                  </TextureCardHeader>
                  <TextureSeparator />
                  <TextureCardContent className="px-4 py-2.5 flex-1 min-h-0 flex flex-col justify-center">
                    <div className="grid grid-cols-2 gap-2.5 h-full max-h-[120px]">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          router.push(`/dashboard/plaza?club_id=${encodeURIComponent(currentClub.id)}`);
                        }}
                        className="p-3 rounded-xl bg-[var(--rgm-card-2)] hover:border-[#FC4C02]/45 border border-[var(--rgm-border)] text-left flex flex-col justify-between transition cursor-pointer"
                      >
                        <div className="text-xs font-black text-[var(--rgm-text)] truncate">🌐 本团宣传页</div>
                        <p className="text-[10px] text-[var(--rgm-text-muted)] line-clamp-2">
                          查看跑团简介、名帅风采与招募动态
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          router.push("/dashboard/discover");
                        }}
                        className="p-3 rounded-xl bg-[var(--rgm-card-2)] hover:border-[#FC4C02]/45 border border-[var(--rgm-border)] text-left flex flex-col justify-between transition cursor-pointer"
                      >
                        <div className="text-xs font-black text-[var(--rgm-text)] truncate">🤝 同频寻搭子</div>
                        <p className="text-[10px] text-[var(--rgm-text-muted)] line-clamp-2">
                          按配速与常跑地标匹配同频跑友
                        </p>
                      </button>
                    </div>
                  </TextureCardContent>
                  <TextureSeparator />
                  <TextureCardFooter className="px-4 py-2 text-[11px]">
                    <span className="text-[var(--rgm-text-muted)] truncate">探索更多跑团与同频跑友</span>
                    <span className="font-bold text-[#FC4C02] shrink-0">查看详情 ›</span>
                  </TextureCardFooter>
                </TextureCard>
              )}
            </section>

            {/* ══════════════════════════════════════════════════════════════════════════
                点击板块后的展开详情弹层（保留 100% 原有功能、图表与交互，Esc / 点击遮罩 / 切换胶囊自由浏览）
               ══════════════════════════════════════════════════════════════════════════ */}
            {activeTeamModule && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label={`${activeModuleInfo?.label || "跑团板块"}详情`}
                onClick={closeTeamModule}
                className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-6xl max-h-[92vh] rounded-3xl bg-[var(--rgm-bg)] border border-[var(--rgm-border)] shadow-2xl flex flex-col overflow-hidden"
                >
                  {/* Sticky Modal Header */}
                  <div className="px-4 sm:px-6 py-3.5 border-b border-[var(--rgm-border)] bg-[var(--rgm-card)] flex items-center justify-between gap-3 shrink-0">
                    <span className="text-sm sm:text-base font-black text-[var(--rgm-text)] truncate">
                      {activeModuleInfo?.label || "跑团板块详情"}
                    </span>
                    <button
                      type="button"
                      onClick={closeTeamModule}
                      aria-label="关闭详情"
                      className="p-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text-muted)] hover:text-[var(--rgm-text)] cursor-pointer shrink-0 transition"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Scrollable Detail Content */}
                  <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
        {activeTeamModule === "org" && activeManagedOrg && (
          <OrgManagementHub
            activeOrg={activeManagedOrg}
            managedOrgs={managedOrgs}
            currentUserId={user?.id}
            onSelectOrg={(org) => setActiveManagedOrg(org)}
            onOpenReport={openOrgReportModalFor}
            onOpenEvents={openOrgEventsModalFor}
            onOpenRoster={openOrgRosterModalFor}
            onOpenSettings={openOrgSettingsModalFor}
            onOpenFieldRules={openOrgFieldRulesModalFor}
            onOpenArchiveDues={(org) => setOrgArchiveDuesTarget(org)}
          />
        )}

        {activeTeamModule === "club-info" && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <TextureCard accentTop>
              <TextureCardHeader>
                <h2 className="text-base font-black text-[var(--rgm-text)]">{currentClub.name}</h2>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardContent className="space-y-3 text-xs text-[var(--rgm-text-2)]">
                <p>{currentClub.description || "精英跑者联盟，追求 PB 突破与健康长久奔跑。"}</p>
                <p>📍 {currentClub.city || "上海"} · 共 {members.length} 位跑团成员</p>
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter>
                <button
                  type="button"
                  onClick={() => router.push(`/dashboard/plaza?club_id=${encodeURIComponent(currentClub.id)}`)}
                  className="px-4 py-2 rounded-xl bg-[#FC4C02] text-white text-xs font-bold cursor-pointer"
                >
                  查看本团品牌宣传页 ›
                </button>
              </TextureCardFooter>
            </TextureCard>
            <TextureCard>
              <TextureCardHeader>
                <h2 className="text-base font-black text-[var(--rgm-text)]">🤝 同频寻搭子与选团展厅</h2>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardContent className="space-y-3 text-xs text-[var(--rgm-text-2)]">
                <p>按照年龄组别、VDOT 跑力与常跑地标探索同大群或同城跑友，也能在选团展厅查看各团风采。</p>
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter>
                <button
                  type="button"
                  onClick={() => router.push("/dashboard/discover")}
                  className="px-4 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs font-bold text-[var(--rgm-text)] cursor-pointer"
                >
                  进入同频寻搭子 ›
                </button>
                <button
                  type="button"
                  onClick={() => router.push("/dashboard/plaza")}
                  className="px-4 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs font-bold text-[var(--rgm-text)] cursor-pointer"
                >
                  选团与名帅展厅 ›
                </button>
              </TextureCardFooter>
            </TextureCard>
          </div>
        )}

        {/* ── TAB 1A: 跑团总览与排行榜 ── */}
        {activeTeamModule === "leaderboard" && (
          <div className="space-y-6">
            {/* Top Stat Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <TextureCard>
                <TextureCardHeader className="px-4 pt-3.5 pb-2">
                  <span className="text-xs text-[var(--rgm-text-2)] font-medium">🏃 本月跑团总里程</span>
                </TextureCardHeader>
                <TextureSeparator />
                <TextureCardContent className="px-4 py-3">
                  <div className="text-2xl font-black text-[var(--rgm-text)]">
                    {dashboardMetrics?.total_month_km || "16.0"} <span className="text-xs text-[#FC4C02]">km</span>
                  </div>
                </TextureCardContent>
              </TextureCard>
              <TextureCard>
                <TextureCardHeader className="px-4 pt-3.5 pb-2">
                  <span className="text-xs text-[var(--rgm-text-2)] font-medium">👥 注册跑者人数</span>
                </TextureCardHeader>
                <TextureSeparator />
                <TextureCardContent className="px-4 py-3">
                  <div className="text-2xl font-black text-[var(--rgm-text)]">
                    {dashboardMetrics?.members_count || members.length || 1} <span className="text-xs text-[var(--rgm-text-muted)]">人</span>
                  </div>
                </TextureCardContent>
              </TextureCard>
              <TextureCard>
                <TextureCardHeader className="px-4 pt-3.5 pb-2">
                  <span className="text-xs text-[var(--rgm-text-2)] font-medium">🧢 认证专业教练</span>
                </TextureCardHeader>
                <TextureSeparator />
                <TextureCardContent className="px-4 py-3">
                  <div className="text-2xl font-black text-purple-400">
                    {dashboardMetrics?.coaches_count || 1} <span className="text-xs text-[var(--rgm-text-muted)]">位</span>
                  </div>
                </TextureCardContent>
              </TextureCard>
              <TextureCard>
                <TextureCardHeader className="px-4 pt-3.5 pb-2">
                  <span className="text-xs text-[var(--rgm-text-2)] font-medium">🎯 进行中挑战赛</span>
                </TextureCardHeader>
                <TextureSeparator />
                <TextureCardContent className="px-4 py-3">
                  <div className="text-2xl font-black text-emerald-400">
                    {dashboardMetrics?.active_events_count || events.length || 1} <span className="text-xs text-[var(--rgm-text-muted)]">项</span>
                  </div>
                </TextureCardContent>
              </TextureCard>
            </div>

            {/* W1.5: My-Rank Gap Strip */}
            {leaderboard.length > 0 && user?.id && (() => {
              const myIdx = leaderboard.findIndex((r: any) => String(r.user_id) === String(user.id));
              const myRow = myIdx >= 0 ? leaderboard[myIdx] : null;
              const aheadRow = myIdx > 0 ? leaderboard[myIdx - 1] : null;
              const gapKm =
                myRow && aheadRow
                  ? Math.max(0.1, Number(aheadRow.distance_km || 0) - Number(myRow.distance_km || 0)).toFixed(1)
                  : null;
              return (
                <TextureCard>
                  <TextureCardMeta className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="px-2.5 py-1 rounded-xl bg-[#FC4C02]/15 border border-[#FC4C02]/30 text-[#FC4C02] text-xs font-black shrink-0">
                        {myRow ? `我的本月排名 #${myRow.rank || myIdx + 1}` : "本月暂未上榜"}
                      </span>
                      <div className="text-xs text-[var(--rgm-text-2)] truncate">
                        {myRow ? (
                          aheadRow && gapKm ? (
                            <span>
                              已跑 <strong className="text-[var(--rgm-text)]">{myRow.distance_km} km</strong>（目标完成 {myRow.progress_pct}%）· 距前一名「
                              <strong className="text-[var(--rgm-text)]">{aheadRow.display_name}</strong>」仅差{" "}
                              <strong className="text-[#FC4C02]">{gapKm} km</strong>，再跑一课即可反超！
                            </span>
                          ) : (
                            <span>
                              🎉 领跑全团榜首！本月累计 <strong className="text-[var(--rgm-text)]">{myRow.distance_km} km</strong>，保持节奏！
                            </span>
                          )
                        ) : (
                          <span>完成一次手表或小程序跑步同步，即可自动计入跑团英雄榜排名！</span>
                        )}
                      </div>
                    </div>
                    <span className="text-[11px] font-bold text-[var(--rgm-text-muted)] shrink-0">
                      共 {leaderboard.length} 位团友参与本月角逐
                    </span>
                  </TextureCardMeta>
                </TextureCard>
              );
            })()}
          </div>
        )}

        {/* ── TAB 1B: 🥋 师徒传帮带 ── */}
        {activeTeamModule === "mentorship" && (
          <div>
            {/* 🥋 师徒传帮带 */}
            <div className="rgm-bento-card border-emerald-500/25 rounded-3xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2
                  className="text-base font-black text-[var(--rgm-text)] flex items-center gap-2 cursor-help"
                  title={`每位队员可拜 1 位师傅，每位师傅最多同时带 ${mentorshipOverview?.max_mentees || 3} 位徒弟（同大群可跨跑团）。师傅可只读查看徒弟的训练课表、GPS 轨迹与静息心率 / HRV / 睡眠恢复数据。`}
                >
                  🥋 师徒传帮带
                  <span className="text-[11px] font-normal text-[var(--rgm-text-muted)]">ⓘ</span>
                </h2>
                <button
                  onClick={() => setShowMentorshipBindModal(true)}
                  className="px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-bold transition shrink-0 cursor-pointer"
                >
                  + 结对 {mentorshipOverview?.mentees_count || 0}/{mentorshipOverview?.max_mentees || 3}
                </button>
              </div>

              {/* 我的师傅（单行） */}
              <div className="flex items-center justify-between gap-2 bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl px-3 py-2.5">
                {mentorshipOverview?.my_mentor ? (
                  <>
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={
                          mentorshipOverview.my_mentor.avatar_url ||
                          "/defaults/default-avatar.svg"
                        }
                        alt={mentorshipOverview.my_mentor.display_name}
                        className="w-8 h-8 rounded-full object-cover border border-emerald-500/40 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--rgm-text)] truncate">
                          🙏 师傅 · {mentorshipOverview.my_mentor.display_name}
                        </div>
                        <div className="text-[10px] text-[var(--rgm-text-muted)] truncate">
                          {(mentorshipOverview.my_mentor.clubs || []).join(" · ") || "同大群师傅"} · 全马PB{" "}
                          {mentorshipOverview.my_mentor.marathon_pb_str || "—"}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() =>
                        handleUnbindMentorshipWeb(
                          mentorshipOverview.my_mentor.mentor_id,
                          user?.id,
                          mentorshipOverview.my_mentor.display_name
                        )
                      }
                      className="text-[11px] text-[var(--rgm-text-muted)] hover:text-rose-400 transition shrink-0"
                    >
                      解除
                    </button>
                  </>
                ) : (
                  <span className="text-xs text-[var(--rgm-text-muted)]">🙏 暂未拜师 · 点「+ 结对」输入师傅 ID</span>
                )}
              </div>

              {/* 我的徒弟（最多 3 位，紧凑行） */}
              {(mentorshipOverview?.my_mentees || []).length > 0 ? (
                <div className="space-y-1.5">
                  {(mentorshipOverview?.my_mentees || []).map((mt: any) => (
                    <div
                      key={mt.mentee_id}
                      onClick={() => handleOpenMenteeDetail(mt.mentee_id)}
                      title="查看徒弟完整训练与睡眠恢复档案"
                      className="flex items-center justify-between gap-2 bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-emerald-500/20 hover:border-emerald-400/50 rounded-2xl px-3 py-2 transition cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={
                            mt.avatar_url ||
                            "/defaults/default-avatar.svg"
                          }
                          alt={mt.display_name}
                          className="w-8 h-8 rounded-full object-cover border border-[var(--rgm-border)] shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[var(--rgm-text)] truncate">{mt.display_name}</div>
                          <div className="text-[10px] text-[var(--rgm-text-muted)] truncate">
                            7天 {mt.training_summary?.week_km || 0}km · 本月 {mt.training_summary?.month_km || 0}km · 静息{" "}
                            {mt.rest_summary?.latest_resting_hr || "—"} · HRV {mt.rest_summary?.latest_hrv || "—"}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                          mt.training_summary?.status_level === "danger"
                            ? "bg-rose-500/20 text-rose-300"
                            : mt.training_summary?.status_level === "tired"
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-emerald-500/20 text-emerald-300"
                        }`}
                      >
                        TSB {mt.training_summary?.tsb ?? 0}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex items-center justify-between text-xs text-[var(--rgm-text-muted)] px-1">
                  <span>还没有徒弟（最多 {mentorshipOverview?.max_mentees || 3} 位）</span>
                  <button
                    onClick={() => {
                      setMentorshipBindRole("as_mentor");
                      setShowMentorshipBindModal(true);
                    }}
                    className="text-emerald-300 font-bold hover:text-emerald-200 cursor-pointer"
                  >
                    立即收徒 ›
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
            {/* Leaderboard Table (Distance vs Points) */}
            {activeTeamModule === "leaderboard" && (
            <div className="rgm-bento-card rounded-3xl p-5">
              <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
                <div>
                  <h2 className="text-lg font-black text-[var(--rgm-text)] flex items-center gap-2">
                    {leaderboardTab === "points" ? (
                      <>
                        <Coins className="w-5 h-5 text-amber-400" />
                        跑团积分榜
                      </>
                    ) : (
                      <>
                        <Trophy className="w-5 h-5 text-amber-400" />
                        本月英雄榜
                      </>
                    )}
                  </h2>
                  <p className="text-xs text-[var(--rgm-text-2)] mt-0.5">
                    {leaderboardTab === "points"
                      ? "按万跑积分实时排名（跑量爬升 + 完赛双倍 + 绑表/点评奖励）"
                      : "按当月累计跑量实时竞逐排名"}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 bg-[var(--rgm-card-2)] p-1 rounded-xl border border-[var(--rgm-border)]">
                  <button
                    type="button"
                    onClick={() => setLeaderboardTab("distance")}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                      leaderboardTab === "distance"
                        ? "bg-[#FC4C02] text-white shadow-sm"
                        : "text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                    }`}
                  >
                    🏃 跑量榜
                  </button>
                  <button
                    type="button"
                    onClick={() => setLeaderboardTab("points")}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                      leaderboardTab === "points"
                        ? "bg-[#FC4C02] text-white shadow-sm"
                        : "text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                    }`}
                  >
                    ✨ 积分榜
                  </button>
                </div>
              </div>

              {leaderboardTab === "points" ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      {(["month", "year", "all"] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setPointsLbRange(r)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                            pointsLbRange === r
                              ? "bg-amber-500/20 text-amber-400 border border-amber-500/40"
                              : "bg-[var(--rgm-card-2)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)] hover:text-[var(--rgm-text)]"
                          }`}
                        >
                          {r === "month" ? "本月" : r === "year" ? "本年" : "累计"}
                        </button>
                      ))}
                    </div>
                    <Link
                      href="/dashboard/points"
                      className="text-[11px] font-bold text-[#FC4C02] hover:underline"
                    >
                      积分明细与规则 &rsaquo;
                    </Link>
                  </div>

                  {pointsLbData?.my_entry && (
                    <div className="p-3 rounded-2xl bg-[#FC4C02]/10 border border-[#FC4C02]/30 flex items-center justify-between text-xs">
                      <span className="font-bold text-[var(--rgm-text)]">
                        我的本团排名：第 <strong className="text-[#FC4C02]">#{pointsLbData.my_entry.rank}</strong> 名
                      </span>
                      <span className="font-black text-[#FC4C02]">
                        {pointsLbData.my_entry.points ?? 0} 分
                      </span>
                    </div>
                  )}

                  {loadingPointsLb ? (
                    <div className="py-10 text-center text-xs text-[var(--rgm-text-muted)]">正在加载本团积分榜...</div>
                  ) : !pointsLbData?.leaderboard || pointsLbData.leaderboard.length === 0 ? (
                    <div className="py-10 text-center text-xs text-[var(--rgm-text-muted)]">
                      该统计周期暂无积分记录
                    </div>
                  ) : (
                    <div className="space-y-2 lg:max-h-[55vh] lg:overflow-y-auto lg:pr-1">
                      {pointsLbData.leaderboard.map((entry: any) => (
                        <div
                          key={entry.user_id}
                          className={`flex items-center justify-between gap-3 p-3 rounded-2xl border transition ${
                            entry.user_id === user?.id
                              ? "bg-[#FC4C02]/10 border-[#FC4C02]/35"
                              : entry.rank === 1
                              ? "bg-amber-500/10 border-amber-500/30"
                              : entry.rank === 2
                              ? "bg-zinc-400/10 border-zinc-400/20"
                              : entry.rank === 3
                              ? "bg-orange-500/10 border-orange-500/20"
                              : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)]"
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-7 flex-shrink-0 flex items-center justify-center font-black text-base">
                              {entry.rank === 1 ? "🥇" : entry.rank === 2 ? "🥈" : entry.rank === 3 ? "🥉" : `#${entry.rank}`}
                            </div>
                            <img
                              src={entry.avatar_url || "/defaults/default-avatar.svg"}
                              alt={entry.display_name}
                              className="w-9 h-9 rounded-full object-cover border border-[var(--rgm-border)] flex-shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-sm font-bold text-[var(--rgm-text)] truncate">{entry.display_name}</span>
                                {entry.role === "owner" && (
                                  <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 font-bold">团长</span>
                                )}
                                {entry.role === "coach" && (
                                  <span className="text-[10px] px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 font-bold">教练</span>
                                )}
                              </div>
                              <span className="text-[11px] text-[var(--rgm-text-2)]">
                                累计总积分: {entry.lifetime_points ?? entry.points ?? 0} 分
                              </span>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-base font-black text-[var(--rgm-text)] whitespace-nowrap">
                              {entry.points ?? 0} <span className="text-xs text-[#FC4C02]">分</span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2 lg:max-h-[60vh] lg:overflow-y-auto lg:pr-1">
                  {leaderboard.map((runner) => (
                    <div
                      key={runner.user_id}
                      className={`flex items-center justify-between gap-3 p-3 rounded-2xl border transition ${
                        runner.rank === 1
                          ? "bg-amber-500/10 border-amber-500/30"
                          : runner.rank === 2
                          ? "bg-zinc-400/10 border-zinc-400/20"
                          : runner.rank === 3
                          ? "bg-orange-500/10 border-orange-500/20"
                          : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)]"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-7 flex-shrink-0 flex items-center justify-center font-black text-base">
                          {runner.rank === 1 ? "🥇" : runner.rank === 2 ? "🥈" : runner.rank === 3 ? "🥉" : `#${runner.rank}`}
                        </div>
                        <img
                          src={runner.avatar_url || "/defaults/default-avatar.svg"}
                          alt={runner.display_name}
                          className="w-9 h-9 rounded-full object-cover border border-[var(--rgm-border)] flex-shrink-0"
                        />
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-[var(--rgm-text)]">{runner.display_name}</span>
                            {runner.role === "owner" && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 font-bold">团长</span>
                            )}
                            {runner.role === "coach" && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 font-bold">教练</span>
                            )}
                          </div>
                          <span className="text-xs text-[var(--rgm-text-2)]">
                            目标: {runner.target_km} km · 完成度 {runner.progress_pct}%
                          </span>
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="text-base font-black text-[var(--rgm-text)] whitespace-nowrap">
                          {runner.distance_km} <span className="text-xs text-[#FC4C02]">km</span>
                        </div>
                        <div className="w-16 h-1.5 bg-[var(--rgm-card-3)] rounded-full overflow-hidden mt-1 ml-auto">
                          <div
                            className="h-full bg-gradient-to-r from-[#FC4C02] to-amber-400 rounded-full"
                            style={{ width: `${Math.min(100, runner.progress_pct)}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            )}

        {/* ── TAB 1C: 🔥 打卡动态 ── */}
        {activeTeamModule === "feed" && (
            <div>
            {/* Recent Group Activities Feed with AI Coach Comments & Social Interaction */}
            <div className="rgm-bento-card rounded-3xl p-5 sm:p-6 space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-black text-[var(--rgm-text)] flex items-center gap-2">
                  <Flame className="w-5 h-5 text-[#FC4C02]" />
                  打卡动态
                </h2>
                <span className="text-xs text-[var(--rgm-text-muted)] hidden sm:inline">❤️ 点赞 · 💬 评论</span>
              </div>

              {feed.length > 0 ? (
                <div className="space-y-6">
                  {visibleFeed.map((act) => (
                    <div
                      key={act.id}
                      className="p-6 bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-3xl space-y-4 hover:border-[#FC4C02]/35 transition"
                    >
                      {/* Top: Runner & Activity Info */}
                      <div className="flex items-center justify-between gap-4">
                        <div className="flex items-center gap-3">
                          <img
                            src={act.avatar_url || "/defaults/default-avatar.svg"}
                            alt={act.display_name}
                            className="w-12 h-12 rounded-full object-cover border border-white/10"
                          />
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-bold text-white">{act.display_name}</span>
                              <span className="text-xs text-zinc-400">· {act.name}</span>
                            </div>
                            <div className="text-xs text-zinc-400 mt-0.5 flex items-center gap-2 flex-wrap">
                              <span>⏱️ 配速 <strong className="text-white">{act.avg_pace_str}</strong></span>
                              <span>·</span>
                              {act.is_biometrics_hidden ? (
                                <span className="text-emerald-400 font-semibold">🔒 心率/生理指标已保密（仅教练与师傅可见）</span>
                              ) : (
                                <>
                                  <span>❤️ 心率 <strong className="text-rose-400">{act.average_heartrate || "—"} bpm</strong></span>
                                  <span>·</span>
                                  <span>⚡ 负荷 TRIMP <strong className="text-amber-400">{act.trimp || 50}</strong></span>
                                </>
                              )}
                              {((act.elevation_gain_meters && Number(act.elevation_gain_meters) > 0) || (act.total_elevation_gain && Number(act.total_elevation_gain) > 0)) && (
                                <>
                                  <span>·</span>
                                  <span>⛰️ 爬升 <strong className="text-emerald-400">+{Math.round(Number(act.elevation_gain_meters || act.total_elevation_gain))} m</strong></span>
                                </>
                              )}
                              <span>·</span>
                              <span className="text-[11px] text-zinc-500">{act.start_time?.slice(0, 16)?.replace("T", " ")}</span>
                            </div>
                          </div>
                        </div>

                        <div className="text-right flex-shrink-0">
                          <div className="text-2xl font-black text-[#FC4C02]">
                            {roundKm(act.distance_meters)} <span className="text-xs text-zinc-400">km</span>
                          </div>
                        </div>
                      </div>

                      {/* GPS Route Map & Elevation Profile Preview (respects runner confidentiality) */}
                      {act.is_gps_hidden ? (
                        <div className="px-4 py-3 rounded-2xl bg-emerald-950/20 border border-emerald-500/25 text-xs text-emerald-300 flex items-center gap-2">
                          <Lock className="w-4 h-4 text-emerald-400 shrink-0" />
                          <span>该队员已将 GPS 跑步路线轨迹设为保密（仅对本人、认证教练和 1对1 师傅开放）</span>
                        </div>
                      ) : (
                        <RouteMapPreview
                          activityId={act.id}
                          trackData={act.gps_track_data}
                          mapImageUrl={act.map_image_url}
                          activityName={act.name}
                          distanceMeters={act.distance_meters}
                          elevationGain={act.elevation_gain_meters || act.total_elevation_gain}
                          avgPace={act.avg_pace_str}
                          isSegmentHiddenHint={Boolean(act.is_segment_hidden)}
                          clubId={currentClub?.id}
                        />
                      )}

                      {/* AI Coach Critique Bubble */}
                      {!act.is_critique_hidden && (act.ai_journal || act.user_id === user?.id) && (
                        <div className="bg-[var(--rgm-purple-tint)] border border-purple-500/25 rounded-2xl p-4 text-xs leading-relaxed text-[var(--rgm-text-2)]">
                          <div className="flex items-center gap-2 font-bold text-purple-300 mb-1.5">
                            <Bot className="w-4 h-4 text-purple-400" />
                            <span>Canova教练专属点评</span>
                            <span className="text-[10px] px-2 py-0.2 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30">
                              智能生成
                            </span>
                          </div>
                          <p className="text-xs text-[var(--rgm-text)] leading-relaxed font-sans">
                            {act.ai_journal || "正在基于 Canova 耐力生理模型生成点评..."}
                          </p>
                        </div>
                      )}

                      {/* Social Actions: Like & Comment Counter */}
                      <div className="flex items-center justify-between pt-2 border-t border-[var(--rgm-border)]">
                        <div className="flex items-center gap-3">
                          <button
                            onClick={() => handleToggleLike(act.id)}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition border cursor-pointer ${
                              act.has_liked
                                ? "bg-rose-500/15 border-rose-500/40 text-rose-400 shadow-sm"
                                : "bg-[var(--rgm-card)] border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] hover:bg-[var(--rgm-card-3)]"
                            }`}
                          >
                            <Heart className={`w-3.5 h-3.5 ${act.has_liked ? "fill-rose-500 text-rose-500" : ""}`} />
                            <span>{act.has_liked ? "已点赞" : "点赞"} ({act.likes_count || 0})</span>
                          </button>

                          <div className="flex items-center gap-1 text-xs text-[var(--rgm-text-2)] font-medium">
                            <MessageCircle className="w-3.5 h-3.5 text-[var(--rgm-text-muted)]" />
                            <span>{act.comments?.length || 0} 条跑友留言</span>
                          </div>
                        </div>
                      </div>

                      {/* Likers Strip (显示点赞者及头像) */}
                      {act.likers && act.likers.length > 0 && (
                        <div className="flex items-start gap-2.5 bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-2xl px-3.5 py-2.5">
                          <Heart className="w-3.5 h-3.5 fill-rose-500 text-rose-500 mt-1 shrink-0" />
                          <div className="flex flex-wrap items-center gap-1.5">
                            {act.likers.map((lk: any, lkIdx: number) => (
                              <span
                                key={lk.user_id || lkIdx}
                                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[11px] font-semibold text-[var(--rgm-text)]"
                              >
                                <img
                                  src={lk.avatar_url || "/defaults/default-avatar.svg"}
                                  alt={lk.display_name || "跑友"}
                                  className="w-4 h-4 rounded-full object-cover"
                                />
                                <span>{lk.display_name || "跑友"}</span>
                              </span>
                            ))}
                            <span className="text-[11px] text-[var(--rgm-text-muted)] ml-1">
                              等 {act.likers.length} 人点赞
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Comments Thread (跑友留言产生 Thread) */}
                      {act.comments && act.comments.length > 0 && (
                        <div className="space-y-3 bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-2xl p-4">
                          {getCommentThreads(act.comments).map((thread: any) => (
                            <div key={thread.id} className="space-y-2">
                              {/* Root Comment */}
                              <div className="flex items-start justify-between gap-3 text-xs">
                                <div className="flex items-start gap-2.5">
                                  <img
                                    src={thread.author_avatar || "/defaults/default-avatar.svg"}
                                    alt={thread.author_name}
                                    className="w-6 h-6 rounded-full object-cover mt-0.5 shrink-0"
                                  />
                                  <div>
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span className="font-bold text-[#FC4C02] text-[11px]">{thread.author_name}</span>
                                      <span className="text-[10px] text-zinc-500">{formatBeijingTime(thread.created_at, false)}</span>
                                    </div>
                                    <p className="text-zinc-200 mt-0.5 text-xs leading-relaxed">{thread.content}</p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setReplyTargets((prev) => ({ ...prev, [act.id]: thread }))
                                    }
                                    className="text-[11px] font-bold text-[#FC4C02] hover:text-[#ff6426] transition cursor-pointer"
                                  >
                                    回复
                                  </button>
                                  {(thread.user_id === user?.id || currentRole === "owner") && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteComment(act.id, thread.id)}
                                      className="text-[10px] text-zinc-500 hover:text-rose-400 transition cursor-pointer"
                                    >
                                      删除
                                    </button>
                                  )}
                                </div>
                              </div>

                              {/* Child Replies */}
                              {thread.replies && thread.replies.length > 0 && (
                                <div className="ml-6 pl-3 border-l-2 border-[#FC4C02]/35 space-y-2 pt-0.5">
                                  {thread.replies.map((rep: any) => (
                                    <div key={rep.id} className="flex items-start justify-between gap-3 text-xs">
                                      <div className="flex items-start gap-2">
                                        <img
                                          src={rep.author_avatar || "/defaults/default-avatar.svg"}
                                          alt={rep.author_name}
                                          className="w-5 h-5 rounded-full object-cover mt-0.5 shrink-0"
                                        />
                                        <div>
                                          <div className="flex items-center gap-1.5 flex-wrap">
                                            <span className="font-bold text-[#FC4C02] text-[11px]">{rep.author_name}</span>
                                            {rep.reply_to_name && (
                                              <>
                                                <span className="text-[10px] text-zinc-500">回复</span>
                                                <span className="font-semibold text-zinc-300 text-[11px]">@{rep.reply_to_name}</span>
                                              </>
                                            )}
                                            <span className="text-[10px] text-zinc-500">{formatBeijingTime(rep.created_at, false)}</span>
                                          </div>
                                          <p className="text-zinc-300 mt-0.5 text-xs leading-relaxed">{rep.content}</p>
                                        </div>
                                      </div>

                                      <div className="flex items-center gap-2 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setReplyTargets((prev) => ({ ...prev, [act.id]: rep }))
                                          }
                                          className="text-[11px] font-bold text-[#FC4C02] hover:text-[#ff6426] transition cursor-pointer"
                                        >
                                          回复
                                        </button>
                                        {(rep.user_id === user?.id || currentRole === "owner") && (
                                          <button
                                            type="button"
                                            onClick={() => handleDeleteComment(act.id, rep.id)}
                                            className="text-[10px] text-zinc-500 hover:text-rose-400 transition cursor-pointer"
                                          >
                                            删除
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Reply Target Indicator Banner */}
                      {replyTargets[act.id] && (
                        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[#FC4C02]/10 border border-[#FC4C02]/30 text-xs">
                          <span className="text-zinc-300 truncate">
                            正在回复 <strong className="text-[#FC4C02]">@{replyTargets[act.id].author_name}</strong>：{replyTargets[act.id].content}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setReplyTargets((prev) => ({ ...prev, [act.id]: null }))
                            }
                            className="text-[11px] text-zinc-400 hover:text-white shrink-0 cursor-pointer"
                          >
                            取消回复 ✕
                          </button>
                        </div>
                      )}

                      {/* Coach Quick Critique Presets (Visible to Coach & Owner) */}
                      {(currentRole === "owner" || currentRole === "coach") ? (
                        <div className="flex items-center gap-1.5 flex-wrap pt-1">
                          <span className="text-[11px] font-bold text-amber-300">🧢 教练快捷点评:</span>
                          {[
                            { label: "👏 配速稳·有氧佳", text: "🧢 教练点评：本次配速与心率控制非常稳，有氧基础扎实，继续保持！" },
                            { label: "⚠️ 心率偏高·排酸", text: "🧢 教练点评：本次心率偏高，明后天注意低心率排酸慢跑与保证充足睡眠恢复。" },
                            { label: "🔥 间歇完成度高", text: "🧢 教练点评：核心强度课完成质量很高！跑后务必做好臀腿拉伸与蛋白质补充。" },
                            { label: "💪 LSD耐力在线", text: "🧢 教练点评：长距离耐力在线，注意每5km补水补胶节奏，前半程严防起跑过快。" },
                          ].map((preset, pIdx) => (
                            <button
                              key={pIdx}
                              type="button"
                              onClick={() =>
                                setCommentInputs((prev) => ({ ...prev, [act.id]: preset.text }))
                              }
                              className="px-2.5 py-1 rounded-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200 text-[11px] font-bold transition cursor-pointer"
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 flex-wrap pt-1">
                          <span className="text-[11px] font-bold text-emerald-400">🙌 团友快赞:</span>
                          {[
                            "👏 好稳的有氧！",
                            "🔥 核心课太顶了",
                            "💪 向你学习打卡",
                            "⚡ 恢复跑节奏极佳",
                          ].map((praise) => (
                            <button
                              key={praise}
                              type="button"
                              onClick={() =>
                                setCommentInputs((prev) => ({ ...prev, [act.id]: praise }))
                              }
                              className="px-2.5 py-1 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300 text-[11px] font-bold transition cursor-pointer"
                            >
                              {praise}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Post Comment Input Form */}
                      <div className="flex items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={commentInputs[act.id] || ""}
                          onChange={(e) =>
                            setCommentInputs((prev) => ({ ...prev, [act.id]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handlePostComment(act.id);
                          }}
                          placeholder={
                            replyTargets[act.id]
                              ? `回复 @${replyTargets[act.id].author_name}：聊聊配速、心率或加油互动...`
                              : "在 Canova教练评语后给队友鼓励或写句评语..."
                          }
                          className="flex-1 bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-xl px-3.5 py-2 text-xs text-[var(--rgm-text)] placeholder:text-[var(--rgm-text-muted)] focus:outline-none focus:border-[#FC4C02]"
                        />
                        <button
                          onClick={() => handlePostComment(act.id)}
                          disabled={submittingComment[act.id] || !(commentInputs[act.id] || "").trim()}
                          className="flex items-center gap-1 px-4 py-2 bg-[#FC4C02] hover:bg-[#ff6426] disabled:opacity-40 text-white rounded-xl text-xs font-bold transition shadow-md shadow-[#FC4C02]/20"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {replyTargets[act.id] ? "回复" : "发送"}
                        </button>
                      </div>
                    </div>
                  ))}

                  {/* Load more / Pagination Footer */}
                  <div className="pt-2 pb-2 text-center space-y-3">
                    {!isFeedExpanded && feed.length > 20 ? (
                      <button
                        onClick={() => setIsFeedExpanded(true)}
                        className="w-full py-3.5 px-4 rounded-2xl bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] hover:border-[#FC4C02]/40 text-xs font-bold text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] transition flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Flame className="w-4 h-4 text-[#FC4C02]" />
                        <span>加载更多（展开当月全部打卡 · 还有 {feed.length - 20} 条）</span>
                      </button>
                    ) : isFeedExpanded && feed.length > 20 ? (
                      <div className="space-y-3">
                        <div className="py-3 px-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[11px] text-[var(--rgm-text-2)] flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <Check className="w-3.5 h-3.5 text-emerald-500/80" />
                            已展示当月全部打卡记录（共 {feed.length} 条）
                          </span>
                          <button
                            onClick={() => setIsFeedExpanded(false)}
                            className="text-[#FC4C02] hover:underline flex items-center gap-1 font-bold text-xs cursor-pointer"
                          >
                            <ChevronUp className="w-3.5 h-3.5" />
                            收起折叠
                          </button>
                        </div>
                        {hasMoreFeed && (
                          <button
                            onClick={handleLoadMoreFeed}
                            disabled={loadingMoreFeed}
                            className="w-full py-3 px-4 rounded-2xl bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] hover:border-[#FC4C02]/40 text-xs font-bold text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] transition flex items-center justify-center gap-2 cursor-pointer"
                          >
                            {loadingMoreFeed ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin text-[#FC4C02]" />
                                <span>正在加载更早历史打卡...</span>
                              </>
                            ) : (
                              <>
                                <Clock className="w-4 h-4 text-[var(--rgm-text-muted)]" />
                                <span>加载更早历史月份打卡（跑团共 {feedTotal} 条记录）</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="py-3 px-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[11px] text-[var(--rgm-text-muted)] flex items-center justify-center gap-1.5">
                          <Check className="w-3.5 h-3.5 text-emerald-500/80" />
                          <span>已展示当月全部打卡记录（共 {feed.length} 条）</span>
                        </div>
                        {hasMoreFeed && (
                          <button
                            onClick={handleLoadMoreFeed}
                            disabled={loadingMoreFeed}
                            className="w-full py-2.5 px-4 rounded-2xl bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] hover:border-[#FC4C02]/40 text-xs font-medium text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] transition flex items-center justify-center gap-2 cursor-pointer"
                          >
                            {loadingMoreFeed ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FC4C02]" />
                                <span>正在加载更早历史打卡...</span>
                              </>
                            ) : (
                              <>
                                <Clock className="w-3.5 h-3.5 text-[var(--rgm-text-muted)]" />
                                <span>加载更早历史月份打卡（跑团共 {feedTotal} 条记录）</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[var(--rgm-text-muted)] text-center py-8">暂无队员近期打卡，快去完成今日跑步吧！</p>
              )}
            </div>
            </div>
        )}

        {/* ── TAB 2: 👥 跑团成员与管理 ── */}
        {activeTeamModule === "president" && (currentRole === "owner" || currentRole === "coach" || user?.is_admin) && (
          <div className="space-y-6">
            <CaptainExecutiveCockpit
              club={currentClub}
              dashboardMetrics={dashboardMetrics}
              members={members}
              eventsCount={events.length}
              onOpenInviteModal={() => openClubInviteModal(currentClub)}
              onOpenClubReport={openClubReportModal}
              onSwitchToEvents={() => switchTeamTab("events")}
              onSwitchToCoach={() => switchTeamTab("coach")}
            />

            {/* W13.4 跑团品牌宣传页装修台入口 */}
            {!currentClub?.is_virtual_unaffiliated && (
              <div className="rgm-bento-card border-[#FC4C02]/35 rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-black text-[var(--rgm-text)] flex items-center gap-2">
                    🖼️ 跑团品牌宣传页与合练照片墙装修台
                  </h2>
                  <p className="text-xs text-[var(--rgm-text-2)] mt-0.5">
                    设置跑团 Slogan、合练公园与排期、上传合练/赛场/证书大片；开启后发的每一封定向特邀函都将自带宣传页背书
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => router.push(`/dashboard/plaza?club_id=${encodeURIComponent(currentClub.id)}`)}
                    className="px-3.5 py-2 rounded-xl bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] text-xs font-bold text-[var(--rgm-text)] cursor-pointer transition"
                  >
                    预览对外主页 ›
                  </button>
                  {(currentRole === "owner" || (Boolean(user?.id) && currentClub?.owner_id === user?.id)) && (
                    <button
                      type="button"
                      onClick={() => setShowcaseStudioMode("club")}
                      className="px-4 py-2 rounded-xl bg-[#FC4C02] hover:bg-orange-500 text-white text-xs font-black cursor-pointer"
                    >
                      🎨 装修宣传页 & 传图
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* W12.1–W12.4 团长/教练多维靶向纳新与漏斗 */}
            {!currentClub?.is_virtual_unaffiliated && user?.id && (
              <div id="section-targeted-recruit" className="scroll-mt-24">
                <TargetedRecruitPanel
                  clubId={currentClub.id}
                  clubName={currentClub.name}
                  operatorUid={user.id}
                />
              </div>
            )}
            {/* Club Profile & Logo Settings (Owner, Coach & Admin) */}
            {isRegularClubManager && (
              <form
                onSubmit={handleSaveRegularClubInfo}
                className="rgm-bento-card rounded-3xl p-6 sm:p-8 space-y-5"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-black text-[var(--rgm-text)] flex items-center gap-2">
                      <ImageIcon className="w-5 h-5 text-[#FC4C02]" />
                      跑团基本资料与 Logo 设置
                    </h2>
                    <p className="text-xs text-[var(--rgm-text-2)] mt-0.5">
                      团长与教练可自主更换跑团团徽 Logo、修改跑团名称、城市与简介
                    </p>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                  <img
                    src={editClubLogo || currentClub?.logo_url || "/logo.png"}
                    alt="Club Logo"
                    className="w-16 h-16 rounded-2xl object-cover border border-[var(--rgm-border)] shrink-0"
                  />
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="cursor-pointer px-3.5 py-1.5 rounded-xl bg-[#FC4C02] hover:bg-orange-500 text-white text-xs font-bold transition inline-flex items-center gap-1.5">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{updatingClubLogo ? "上传中..." : "📷 上传新 Logo"}</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          disabled={updatingClubLogo}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) handleQuickUpdateRegularClubLogo(file);
                            e.target.value = "";
                          }}
                        />
                      </label>
                      <span className="text-[11px] text-[var(--rgm-text-2)]">
                        上传后立即生效，也可搭配修改下方跑团资料保存
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-[var(--rgm-text-2)] mb-1 font-medium">跑团名称 *</label>
                    <input
                      type="text"
                      maxLength={30}
                      required
                      value={editClubName}
                      onChange={(e) => setEditClubName(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                    />
                  </div>
                  <div>
                    <label className="block text-[var(--rgm-text-2)] mb-1 font-medium">所在城市</label>
                    <input
                      type="text"
                      maxLength={16}
                      value={editClubCity}
                      onChange={(e) => setEditClubCity(e.target.value)}
                      placeholder="例如：上海"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                    />
                  </div>
                </div>

                <div className="text-xs">
                  <label className="block text-[var(--rgm-text-2)] mb-1 font-medium">跑团简介</label>
                  <textarea
                    rows={2}
                    maxLength={200}
                    value={editClubDesc}
                    onChange={(e) => setEditClubDesc(e.target.value)}
                    placeholder="介绍跑团训练特色、常驻约跑地点与成员氛围..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingClubInfo}
                    className="px-4 py-2 rounded-xl bg-[#FC4C02] hover:bg-orange-500 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer"
                  >
                    {savingClubInfo ? "保存中..." : "💾 保存跑团资料"}
                  </button>
                </div>
              </form>
            )}

            {/* Club Lifecycle & Status Management (Only Owner & Admin) */}
            {(isCurrentClubOwner || user?.is_admin) && (
              <div className="rgm-bento-card rounded-3xl p-6 sm:p-8 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-black text-[var(--rgm-text)] flex items-center gap-2">
                      <Shield className="w-5 h-5 text-amber-400" />
                      跑团运行状态与生命周期治理
                    </h2>
                    <p className="text-xs text-[var(--rgm-text-2)] mt-0.5">
                      管理【{currentClub?.name}】的运行状态（正常/暂停/锁定）或解散跑团
                    </p>
                  </div>

                  {/* Status Toggle Buttons */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      disabled={statusUpdating}
                      onClick={() => handleSetClubStatus("active")}
                      className={`px-3.5 py-2 rounded-2xl text-xs font-bold transition flex items-center gap-1.5 ${
                        (currentClub?.status || "active") === "active"
                          ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shadow-lg shadow-emerald-500/10"
                          : "bg-white/5 hover:bg-white/10 text-zinc-400 border border-white/10"
                      }`}
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>🟢 正常运行</span>
                      {(currentClub?.status || "active") === "active" && <span>✓</span>}
                    </button>

                    <button
                      disabled={statusUpdating}
                      onClick={() => handleSetClubStatus("paused")}
                      className={`px-3.5 py-2 rounded-2xl text-xs font-bold transition flex items-center gap-1.5 ${
                        currentClub?.status === "paused"
                          ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-lg shadow-amber-500/10"
                          : "bg-white/5 hover:bg-white/10 text-zinc-400 border border-white/10"
                      }`}
                    >
                      <Pause className="w-3.5 h-3.5" />
                      <span>⏸️ 暂停跑团</span>
                      {currentClub?.status === "paused" && <span>✓</span>}
                    </button>

                    <button
                      disabled={statusUpdating}
                      onClick={() => handleSetClubStatus("locked")}
                      className={`px-3.5 py-2 rounded-2xl text-xs font-bold transition flex items-center gap-1.5 ${
                        currentClub?.status === "locked"
                          ? "bg-blue-500/20 text-blue-300 border border-blue-500/40 shadow-lg shadow-blue-500/10"
                          : "bg-white/5 hover:bg-white/10 text-zinc-400 border border-white/10"
                      }`}
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>🔒 锁定跑团</span>
                      {currentClub?.status === "locked" && <span>✓</span>}
                    </button>
                  </div>
                </div>

                {/* Status Detailed Explanation */}
                <div className="p-4 rounded-2xl bg-[#18181c] border border-white/5 text-xs space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-zinc-400 font-medium">当前状态机制说明:</span>
                    {(currentClub?.status || "active") === "active" && (
                      <span className="text-emerald-400 font-bold">🟢 正常运行中</span>
                    )}
                    {currentClub?.status === "paused" && (
                      <span className="text-amber-400 font-bold">⏸️ 暂停运行中</span>
                    )}
                    {currentClub?.status === "locked" && (
                      <span className="text-blue-400 font-bold">🔒 锁定归档中</span>
                    )}
                  </div>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    {(currentClub?.status || "active") === "active" &&
                      "跑团各项功能全部开放，支持新队员加入与退出，队员跑步打卡与周月报实时汇总更新，对外公开可见。"}
                    {currentClub?.status === "paused" &&
                      "暂停跑团动态消息发布与活动挑战、暂停队员增删（禁止新成员加入或移除现有队员）、暂停数据统计更新，对外完全不可见。已有成员仍可浏览历史数据。"}
                    {currentClub?.status === "locked" &&
                      "只读归档状态：不允许队员增删（禁止新成员加入或移除现有队员），对外完全不可见。已有成员可正常浏览跑步数据与排行榜。"}
                  </p>
                </div>

                {/* Danger Zone: Dissolve Club */}
                <div className="pt-3 border-t border-white/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <span className="text-xs font-bold text-red-400 flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-red-400" />
                      高危操作区：解散并永久删除跑团
                    </span>
                    <p className="text-[11px] text-zinc-500 mt-0.5">
                      解散跑团将永久清理群结构。🛡️ <strong>系统严格保障：全体队员个人运动数据、历史打卡与个人档案 100% 完整保留。</strong>
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      setDissolveConfirmName("");
                      setShowDissolveModal(true);
                    }}
                    className="px-4 py-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 border border-red-500/20 rounded-2xl text-xs font-bold transition flex items-center justify-center gap-1.5 shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                    解散跑团
                  </button>
                </div>
              </div>
            )}

            {/* Club WeChat Invitation & Forwarding Card (Available to All Club Members, Coaches & Owners) */}
            {!currentClub?.is_virtual_unaffiliated && (
              <div className="bg-gradient-to-r from-emerald-500/10 via-[#121215] to-[#18181c] border border-emerald-500/30 rounded-3xl p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xl">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/35">
                      💌 微信邀请中心
                    </span>
                    <h2 className="text-base sm:text-lg font-black text-white">
                      邀请微信好友加入【{currentClub?.name}】
                    </h2>
                  </div>
                  <p className="text-xs text-zinc-400">
                    一键生成含微信小程序码的高清入团邀请海报（支持直接 Ctrl+V / Cmd+V 粘贴到微信聊天框）或复制微信邀请口令与直达链接。
                  </p>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openClubInviteModal(currentClub)}
                    className="px-4 py-2.5 rounded-2xl bg-gradient-to-r from-[#22c55e] to-[#10b981] hover:from-[#4ade80] hover:to-[#34d399] text-black text-xs font-black transition shadow-lg shadow-emerald-500/20 cursor-pointer"
                  >
                    💌 生成跑团微信邀请函
                  </button>
                </div>
              </div>
            )}

            {/* Club Join Rule Settings (Owner, Coach & Admin) */}
            {(isCurrentClubOwner || currentRole === "coach" || user?.is_admin) && (
              <div className="bg-[#121215] border border-white/5 rounded-3xl p-6 sm:p-8 space-y-4 shadow-xl">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-black text-white flex items-center gap-2">
                      <Shield className="w-5 h-5 text-[#FC4C02]" />
                      入团规则与准入门槛
                    </h2>

                    <p className="text-xs text-zinc-400 mt-0.5">
                      设定成员加入【{currentClub?.name}】的方式，选择自由入团或凭专属邀请码入团
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleUpdateJoinMode("free")}
                      className={`px-4 py-2 rounded-2xl text-xs font-bold transition flex items-center gap-1.5 ${
                        currentClub?.join_mode !== "invite"
                          ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shadow-lg shadow-emerald-500/10"
                          : "bg-white/5 hover:bg-white/10 text-zinc-400 border border-white/10"
                      }`}
                    >
                      <span>🟢 自由入团（免邀请码）</span>
                      {currentClub?.join_mode !== "invite" && <span>✓</span>}
                    </button>
                    <button
                      onClick={() => handleUpdateJoinMode("invite")}
                      className={`px-4 py-2 rounded-2xl text-xs font-bold transition flex items-center gap-1.5 ${
                        currentClub?.join_mode === "invite"
                          ? "bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-lg shadow-amber-500/10"
                          : "bg-white/5 hover:bg-white/10 text-zinc-400 border border-white/10"
                      }`}
                    >
                      <span>🔒 凭专属邀请码入团</span>
                      {currentClub?.join_mode === "invite" && <span>✓</span>}
                    </button>
                  </div>
                </div>

                {currentClub?.join_mode === "invite" && (
                  <div className="flex items-center justify-between bg-[#18181c] border border-amber-500/30 rounded-2xl p-4">
                    <div className="flex items-center gap-3">
                      <span className="text-xs text-zinc-400">本跑团专属 6 位邀请码：</span>
                      <span className="font-mono text-base font-black text-amber-400 tracking-wider">
                        {currentClub.invite_code || "请刷新页面查看"}
                      </span>
                    </div>
                    {currentClub?.invite_code && (
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText(currentClub.invite_code);
                          showToast("跑团邀请码已复制到剪贴板！");
                        }}
                        className="px-3 py-1.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 text-xs font-bold rounded-xl border border-amber-500/20 transition flex items-center gap-1"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        复制邀请码
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Club Weekly & Monthly Report Center (Owner, Coach & Admin) */}
            {(isCurrentClubOwner || currentRole === "coach" || user?.is_admin) && (
              <div className="bg-gradient-to-br from-amber-500/10 via-[#121215] to-[#121215] border border-amber-500/30 rounded-3xl p-6 sm:p-8 space-y-4 shadow-xl">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="p-2 rounded-2xl bg-amber-500/20 text-amber-300">
                        <BarChart3 className="w-5 h-5 text-amber-400" />
                      </span>
                      <h2 className="text-lg font-black text-white">
                        跑团周报与月报 · 战报转发中心
                      </h2>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        {currentRole === "coach" ? "🧢 教练专属" : (currentRole === "owner" ? "👑 团长专属" : "👑 团长 & 教练专属")}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 mt-1">
                      自动聚合全团跑量、队员出勤率、荣耀前三领奖台与 Renato Canova 科学复盘，支持一键复制微信群排版与下载文本
                    </p>
                  </div>
                  <button
                    onClick={openClubReportModal}
                    className="px-5 py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-black font-black text-xs rounded-2xl shadow-lg shadow-amber-500/20 transition flex items-center gap-2 cursor-pointer self-start sm:self-auto"
                  >
                    <FileText className="w-4 h-4" />
                    查看与生成战报
                  </button>
                </div>
              </div>
            )}

            {/* New Members Onboarding & Watch/Goal Setup Status Panel */}
            {(currentRole === "owner" || currentRole === "coach" || user?.is_admin) && (
              <div className="rgm-bento-card border-emerald-500/25 rounded-3xl p-6 sm:p-8 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-black text-[var(--rgm-text)] flex items-center gap-2">
                      🌱 新队员与入团设定状态（加入时间 / 手表绑定 / 目标设定）
                    </h2>
                    <p className="text-xs text-[var(--rgm-text-2)] mt-0.5">
                      追踪新入团队员的加入时间、佳明/高驰/苹果/华为手表绑定状态与周/月跑量目标设定，支持一键提醒待完善队员
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {[
                      { id: "all", label: `全部 (${newMembersStatus.length})` },
                      { id: "new_30d", label: `🌱 近30天新入团 (${newMembersSummary?.new_30d_count ?? 0})` },
                      { id: "needs_setup", label: `⚠️ 待完善 (${newMembersSummary?.needs_setup_count ?? 0})` },
                      { id: "ready", label: `✅ 已配齐` },
                    ].map((f) => (
                      <button
                        key={f.id}
                        onClick={() => setNewMembersFilter(f.id as any)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                          newMembersFilter === f.id
                            ? "bg-emerald-500 text-black"
                            : "bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:bg-[var(--rgm-card-3)]"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 4 KPI summary cards */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="bg-[var(--rgm-card-2)] border border-emerald-500/25 rounded-2xl p-3.5">
                    <span className="text-[11px] text-emerald-400 font-bold">🌱 近7天新入团</span>
                    <div className="text-xl font-black text-[var(--rgm-text)] mt-0.5">
                      {newMembersSummary?.new_7d_count ?? 0} <span className="text-xs text-[var(--rgm-text-muted)]">人</span>
                    </div>
                  </div>
                  <div className="bg-[var(--rgm-card-2)] border border-cyan-500/25 rounded-2xl p-3.5">
                    <span className="text-[11px] text-cyan-400 font-bold">⌚ 手表已绑定</span>
                    <div className="text-xl font-black text-[var(--rgm-text)] mt-0.5">
                      {newMembersSummary?.watch_bound_count ?? 0}{" "}
                      <span className="text-xs text-[var(--rgm-text-muted)]">/ {newMembersSummary?.total_members ?? newMembersStatus.length}</span>
                    </div>
                  </div>
                  <div className="bg-[var(--rgm-card-2)] border border-purple-500/25 rounded-2xl p-3.5">
                    <span className="text-[11px] text-purple-400 font-bold">🎯 目标已设定</span>
                    <div className="text-xl font-black text-[var(--rgm-text)] mt-0.5">
                      {newMembersSummary?.goal_configured_count ?? 0}{" "}
                      <span className="text-xs text-[var(--rgm-text-muted)]">/ {newMembersSummary?.total_members ?? newMembersStatus.length}</span>
                    </div>
                  </div>
                  <div className="bg-[var(--rgm-card-2)] border border-amber-500/25 rounded-2xl p-3.5">
                    <span className="text-[11px] text-amber-400 font-bold">⚠️ 待完善设置</span>
                    <div className="text-xl font-black text-amber-400 mt-0.5">
                      {newMembersSummary?.needs_setup_count ?? 0} <span className="text-xs text-[var(--rgm-text-muted)]">人</span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[460px] overflow-y-auto pr-1">
                  {newMembersStatus
                    .filter((m) => {
                      if (newMembersFilter === "new_30d") return m.is_new_30d;
                      if (newMembersFilter === "needs_setup") return !m.watch_bound || !m.goal_configured;
                      if (newMembersFilter === "ready") return m.watch_bound && m.goal_configured;
                      return true;
                    })
                    .map((m) => (
                      <div
                        key={m.user_id}
                        className="bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl p-4 flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-3 min-w-0">
                              <img
                                src={m.avatar_url || "/defaults/default-avatar.svg"}
                                alt={m.display_name}
                                className="w-10 h-10 rounded-full object-cover border border-[var(--rgm-border)] shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold text-[var(--rgm-text)] text-xs truncate">{m.display_name}</span>
                                  <span className="px-1.5 py-0.5 rounded bg-[var(--rgm-card-3)] text-[var(--rgm-text-2)] text-[10px]">
                                    {m.role === "owner" ? "👑 团长" : m.role === "coach" ? "🧢 教练" : "🏃 队员"}
                                  </span>
                                </div>
                                <div className="text-[11px] text-[var(--rgm-text-2)] mt-0.5">
                                  ⏰ 加入时间：<span className="text-[var(--rgm-text)] font-mono">{m.joined_at_display}</span>
                                </div>
                              </div>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                                m.is_new_7d
                                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                                  : m.is_new_30d
                                  ? "bg-cyan-500/15 text-cyan-300"
                                  : "bg-[var(--rgm-card-3)] text-[var(--rgm-text-2)]"
                              }`}
                            >
                              {m.join_recency_label}
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-2.5 text-xs">
                            <div
                              className={`p-2.5 rounded-xl border ${
                                m.watch_bound
                                  ? "bg-emerald-500/10 border-emerald-500/30"
                                  : "bg-amber-500/10 border-amber-500/30"
                              }`}
                            >
                              <div className="flex items-center justify-between">
                                <span className="text-zinc-400 font-semibold">⌚ 手表绑定</span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                    m.watch_bound ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-300"
                                  }`}
                                >
                                  {m.watch_bound ? "已绑定" : "未绑定"}
                                </span>
                              </div>
                              <div className="text-[11px] text-zinc-200 mt-1 truncate">{m.watch_status_detail}</div>
                            </div>

                            <div
                              className={`p-2.5 rounded-xl border ${
                                m.goal_configured
                                  ? "bg-emerald-500/10 border-emerald-500/30"
                                  : "bg-amber-500/10 border-amber-500/30"
                              }`}
                            >
                              <div className="flex items-center justify-between">
                                <span className="text-zinc-400 font-semibold">🎯 目标设定</span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                    m.goal_configured ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-300"
                                  }`}
                                >
                                  {m.goal_configured_label}
                                </span>
                              </div>
                              <div className="text-[11px] text-zinc-200 mt-1 truncate">{m.goal_status_detail}</div>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/5">
                          {(!m.watch_bound || !m.goal_configured) && (
                            <button
                              onClick={() => handleRemindMemberSetup(m.user_id, m.display_name)}
                              disabled={remindingMemberUid === m.user_id}
                              className="px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-xs font-bold transition"
                            >
                              {remindingMemberUid === m.user_id ? "发送中..." : "🔔 提醒完善绑表/目标"}
                            </button>
                          )}
                          <button
                            onClick={() => router.push(`/dashboard/analysis?student_user_id=${encodeURIComponent(m.user_id)}`)}
                            className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 text-xs font-bold transition"
                          >
                            📊 查看跑力档案
                          </button>
                          {(currentRole === "owner" || user?.is_admin) &&
                            !currentClub?.is_virtual_unaffiliated &&
                            m.role !== "owner" &&
                            m.user_id !== user?.id && (
                              <button
                                onClick={() => handleRemoveMember(m.user_id, m.display_name)}
                                className="px-3 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs font-bold transition"
                              >
                                🚪 移出
                              </button>
                            )}
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}

            <div className="rgm-bento-card rounded-3xl p-6 sm:p-8">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
                <div>
                  <h2 className="text-lg font-black text-[var(--rgm-text)] flex items-center gap-2">
                    <Users className="w-5 h-5 text-amber-400" />
                    跑团成员与权限管理
                  </h2>
                  <p className="text-xs text-[var(--rgm-text-2)] mt-0.5">管理跑团跑者成员、指定/撤销认证教练、移交团长或移除成员</p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-[var(--rgm-text-2)]">共 <strong className="text-[var(--rgm-text)]">{members.length}</strong> 位团员</span>
                  {(currentRole === "owner" || user?.is_admin) && (
                    <button
                      onClick={() => openCreateEventModal("group_run")}
                      className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white rounded-2xl text-xs font-bold transition shadow-lg shadow-amber-600/20 cursor-pointer"
                    >
                      + 发起约跑 / 挑战赛
                    </button>
                  )}
                </div>
              </div>

              {/* Members Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--rgm-border)] text-[11px] font-bold text-[var(--rgm-text-2)] uppercase">
                      <th className="py-3 px-4">跑者</th>
                      <th className="py-3 px-4">当前角色</th>
                      <th className="py-3 px-4">月跑量计划与完成度</th>
                      <th className="py-3 px-4">全马 PB</th>
                      <th className="py-3 px-4">加入时间</th>
                      <th className="py-3 px-4 text-right">管理操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--rgm-divider)] text-xs font-medium text-[var(--rgm-text-2)]">
                    {members.map((m) => (
                      <tr key={m.user_id} className="hover:bg-[var(--rgm-card-2)]/60">
                        <td className="py-3.5 px-4 flex items-center gap-3">
                          <img
                            src={m.avatar_url || "/defaults/default-avatar.svg"}
                            alt={m.display_name}
                            className="w-8 h-8 rounded-full object-cover"
                          />
                          <div>
                            <span className="font-bold text-[var(--rgm-text)] block">{m.display_name}</span>
                            <span className="text-[10px] text-[var(--rgm-text-muted)]">{m.user_id}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              m.role === "owner" ? "bg-amber-500/20 text-amber-300" : m.role === "coach" ? "bg-purple-500/20 text-purple-300" : "bg-[var(--rgm-card-3)] text-[var(--rgm-text-2)]"
                            }`}>
                              {m.role === "owner" ? "👑 团长" : m.role === "coach" ? "🧢 教练" : "普通跑者"}
                            </span>
                            {currentClub?.club_type !== "race_squad" && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  m.is_primary_member
                                    ? "bg-amber-400/15 text-amber-300 border border-amber-400/30"
                                    : "bg-white/5 text-zinc-400 border border-white/10"
                                }`}
                              >
                                {m.is_primary_member ? "⭐ 主团" : "副团"}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[var(--rgm-text)] text-xs">{m.month_km || 0} / {m.target_km || 200} km</span>
                            <span className={`text-[10px] px-1.5 py-0.2 rounded font-bold ${
                              (m.completion_rate || 0) >= 100 ? "bg-emerald-500/20 text-emerald-400" : "bg-[var(--rgm-card-2)] text-[var(--rgm-text-2)]"
                            }`}>
                              {m.completion_rate || 0}%
                            </span>
                          </div>
                          <div className="w-32 bg-[var(--rgm-card-3)] h-1.5 rounded-full overflow-hidden mt-1.5">
                            <div
                              className={`h-full rounded-full transition-all ${
                                (m.completion_rate || 0) >= 100 ? "bg-emerald-400" : "bg-[#FC4C02]"
                              }`}
                              style={{ width: `${Math.min(100, Math.max(2, m.completion_rate || 0))}%` }}
                            />
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[var(--rgm-text)]">{formatPb(m.marathon_pb)}</td>
                        <td className="py-3.5 px-4 text-[var(--rgm-text-2)]">{m.joined_at?.slice(0, 10)}</td>
                        <td className="py-3.5 px-4 text-right space-x-2">
                          {(currentRole === "owner" || user?.is_admin) ? (
                            <>
                              {m.role !== "owner" ? (
                                <>
                                  {m.role !== "coach" ? (
                                    <button
                                      onClick={() => handleUpdateMemberRole(m.user_id, "coach")}
                                      className="px-2.5 py-1 bg-purple-600/30 hover:bg-purple-600 text-purple-200 hover:text-white rounded-lg text-[11px] font-bold transition"
                                      title="指定为认证教练"
                                    >
                                      设为教练
                                    </button>
                                  ) : (
                                    <button
                                      onClick={() => handleUpdateMemberRole(m.user_id, "member")}
                                      className="px-2.5 py-1 bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] rounded-lg text-[11px] font-bold transition"
                                      title="取消教练权限"
                                    >
                                      取消教练
                                    </button>
                                  )}

                                  <button
                                    onClick={() => handleTransferOwner(m.user_id, m.display_name)}
                                    className="px-2.5 py-1 bg-amber-500/10 hover:bg-amber-500/25 text-amber-300 rounded-lg text-[11px] font-bold transition"
                                    title="移交团长身份"
                                  >
                                    移交团长
                                  </button>

                                  <button
                                    onClick={() => handleRemoveMember(m.user_id, m.display_name)}
                                    className="px-2.5 py-1 bg-rose-500/10 hover:bg-rose-500/25 text-rose-400 hover:text-rose-300 rounded-lg text-[11px] font-bold transition inline-flex items-center gap-1"
                                    title="将该跑者移出跑团"
                                  >
                                    <UserMinus className="w-3 h-3" />
                                    移除
                                  </button>
                                </>
                              ) : (
                                <span className="text-[11px] text-amber-400 font-bold">最高管理者</span>
                              )}
                            </>
                          ) : (
                            <span className="text-[11px] text-zinc-500">仅团长可管理</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ── TAB 3: 🧢 教练学员体能监控与计划罗盘 ── */}
        {activeTeamModule === "coach" && currentRole !== "owner" && currentRole !== "coach" && !user?.is_admin && (
          <div className="bg-[#121215] border border-purple-500/30 rounded-3xl p-8 sm:p-12 text-center max-w-2xl mx-auto shadow-2xl space-y-5 my-4">
            <div className="w-16 h-16 rounded-3xl bg-purple-500/20 text-purple-300 flex items-center justify-center mx-auto text-3xl">
              🧢
            </div>
            <div className="space-y-2">
              <h2 className="text-xl font-black text-white">跑团教练集中工作台</h2>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                本工作台仅对跑团【认证教练】与【团长】开放，整合配速与专项分组模版库（240精英/A~E组/戈壁竞赛/长距离越野/教练跨跑团专属模版）、20人流水线排课审阅、全队体能罗盘、队员打卡点评与周/月战报。如需在【{currentClub?.name}】开通教练权限，请联系跑团团长在成员管理中为您授权。
              </p>
            </div>
            <div className="flex items-center justify-center gap-3 flex-wrap pt-2">
              <button
                onClick={() => router.push("/dashboard/coach")}
                className="px-5 py-2.5 rounded-xl bg-[#FC4C02] hover:bg-[#ff6426] text-white text-xs font-bold transition cursor-pointer"
              >
                🏃 前往我的个人训练课表
              </button>
              <button
                onClick={() => switchTeamTab("leaderboard")}
                className="px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold transition cursor-pointer"
              >
                🏆 查看跑团英雄榜与打卡动态
              </button>
            </div>
          </div>
        )}
        {activeTeamModule === "coach" && (currentRole === "owner" || currentRole === "coach" || user?.is_admin) && (
          <div className="space-y-6">
            {/* W4.2 Mode Switcher: 学员罗盘 vs 5秒连续批阅工作台 */}
            <TextureCard>
              <TextureCardMeta className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setCoachViewMode("compass");
                    if (typeof window !== "undefined") {
                      const sp = new URLSearchParams(window.location.search);
                      sp.set("tab", "coach");
                      sp.delete("mode");
                      const href = `/dashboard/team?${sp.toString()}`;
                      window.history.replaceState(null, "", href);
                      dispatchRgmNavIntent(href);
                    }
                  }}
                  className={`px-4 py-2 rounded-xl text-xs font-black transition border cursor-pointer ${
                    coachViewMode === "compass"
                      ? "bg-[#FC4C02] text-white border-[#FC4C02] shadow-md shadow-[#FC4C02]/20"
                      : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                  }`}
                >
                  🧭 全景学员罗盘与周课表
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCoachViewMode("critique");
                    if (typeof window !== "undefined") {
                      const sp = new URLSearchParams(window.location.search);
                      sp.set("tab", "coach");
                      sp.set("mode", "batch-critique");
                      const href = `/dashboard/team?${sp.toString()}`;
                      window.history.replaceState(null, "", href);
                      dispatchRgmNavIntent(href);
                    }
                  }}
                  className={`px-4 py-2 rounded-xl text-xs font-black transition border flex items-center gap-2 cursor-pointer ${
                    coachViewMode === "critique"
                      ? "bg-[#FC4C02] text-white border-[#FC4C02] shadow-md shadow-[#FC4C02]/20"
                      : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                  }`}
                >
                  <span>⚡ 5秒连续批阅打卡工作台</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                      coachViewMode === "critique"
                        ? "bg-orange-950/35 text-white border border-white/25"
                        : "bg-[var(--rgm-amber-tint)] text-amber-500 border border-amber-500/30"
                    }`}
                  >
                    {
                      feed.filter(
                        (a: any) =>
                          !(a.comments || []).some(
                            (c: any) =>
                              (user?.id && c.user_id === user.id) ||
                              String(c.content || "").includes("教练点评")
                          )
                      ).length
                    }{" "}
                    待批
                  </span>
                </button>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] text-[var(--rgm-text-2)]">
                  当前主控跑团：{currentClub?.name || "跑团"} · {sortedCoachStudents.length} 位学员
                </span>
                {(currentRole === "owner" || currentRole === "coach") && (
                  <button
                    type="button"
                    onClick={() => setShowcaseStudioMode("coach")}
                    className="px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 text-xs font-bold cursor-pointer"
                  >
                    🏅 编辑我的教练资历与相册
                  </button>
                )}
              </div>
              </TextureCardMeta>
            </TextureCard>

            {coachViewMode === "critique" ? (
              <BatchCritiqueCockpit
                feed={feed}
                students={sortedCoachStudents}
                currentUser={user}
                userProfile={userProfile}
                onSelectStudentForPlan={(stu) => setSelectedStudentForPlan(stu)}
                onCommentPosted={(actId, newComment) =>
                  setFeed((prev) =>
                    prev.map((a) =>
                      a.id === actId ? { ...a, comments: [...(a.comments || []), newComment] } : a
                    )
                  )
                }
              />
            ) : (
              <>
            {currentClub?.id && user?.id && (
              <PacerClubRadarPanel
                clubId={currentClub.id}
                operatorUid={user.id}
                clubName={currentClub.name}
              />
            )}
            {/* Status Summary Cards (Clickable Filters) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div
                onClick={() => setCoachStatusFilter(coachStatusFilter === "peak" ? "all" : "peak")}
                className={`border rounded-3xl p-5 cursor-pointer transition ${
                  coachStatusFilter === "peak"
                    ? "bg-emerald-500/15 border-emerald-400 shadow-lg shadow-emerald-500/10"
                    : "rgm-bento-card border-emerald-500/30 hover:border-emerald-500/60"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs text-emerald-400 font-bold">🟢 巅峰状态 (TSB &gt; 5)</span>
                  {coachStatusFilter === "peak" && <span className="text-[10px] text-emerald-300 font-bold">✓ 筛选中</span>}
                </div>
                <div className="text-2xl font-black text-[var(--rgm-text)] mt-1">
                  {coachCockpit?.summary?.peak_count || 0} <span className="text-xs text-[var(--rgm-text-muted)]">人</span>
                </div>
                <p className="text-[10px] text-[var(--rgm-text-2)] mt-1">适宜安排比赛测速或高强度课</p>
              </div>

              <div
                onClick={() => setCoachStatusFilter(coachStatusFilter === "optimal" ? "all" : "optimal")}
                className={`border rounded-3xl p-5 cursor-pointer transition ${
                  coachStatusFilter === "optimal"
                    ? "bg-blue-500/15 border-blue-400 shadow-lg shadow-blue-500/10"
                    : "rgm-bento-card border-blue-500/30 hover:border-blue-500/60"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs text-blue-400 font-bold">🔵 专项适应 (TSB -30~5)</span>
                  {coachStatusFilter === "optimal" && <span className="text-[10px] text-blue-300 font-bold">✓ 筛选中</span>}
                </div>
                <div className="text-2xl font-black text-[var(--rgm-text)] mt-1">
                  {coachCockpit?.summary?.optimal_count || 0} <span className="text-xs text-[var(--rgm-text-muted)]">人</span>
                </div>
                <p className="text-[10px] text-[var(--rgm-text-2)] mt-1">身体良好吸收负荷，按计划推进</p>
              </div>

              <div
                onClick={() => setCoachStatusFilter(coachStatusFilter === "tired" ? "all" : "tired")}
                className={`border rounded-3xl p-5 cursor-pointer transition ${
                  coachStatusFilter === "tired"
                    ? "bg-amber-500/15 border-amber-400 shadow-lg shadow-amber-500/10"
                    : "rgm-bento-card border-amber-500/30 hover:border-amber-500/60"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs text-amber-400 font-bold">🟡 疲劳积累 (TSB -50~-30)</span>
                  {coachStatusFilter === "tired" && <span className="text-[10px] text-amber-300 font-bold">✓ 筛选中</span>}
                </div>
                <div className="text-2xl font-black text-[var(--rgm-text)] mt-1">
                  {coachCockpit?.summary?.tired_count || 0} <span className="text-xs text-[var(--rgm-text-muted)]">人</span>
                </div>
                <p className="text-[10px] text-[var(--rgm-text-2)] mt-1">建议穿插低心率排酸轻松跑</p>
              </div>

              <div
                onClick={() => setCoachStatusFilter(coachStatusFilter === "danger" ? "all" : "danger")}
                className={`border rounded-3xl p-5 cursor-pointer transition ${
                  coachStatusFilter === "danger"
                    ? "bg-rose-500/15 border-rose-400 shadow-lg shadow-rose-500/10"
                    : "rgm-bento-card border-rose-500/30 hover:border-rose-500/60"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs text-rose-400 font-bold">🔴 伤病预警 (TSB &lt; -50)</span>
                  {coachStatusFilter === "danger" && <span className="text-[10px] text-rose-300 font-bold">✓ 筛选中</span>}
                </div>
                <div className="text-2xl font-black text-[var(--rgm-text)] mt-1">
                  {coachCockpit?.summary?.danger_count || 0} <span className="text-xs text-[var(--rgm-text-muted)]">人</span>
                </div>
                <p className="text-[10px] text-[var(--rgm-text-2)] mt-1">过度训练风险，需强制休整</p>
              </div>
            </div>

            {/* ── Coach Workbench Hub: 模版货架 + 核心动作 + 精简筛选 ── */}
            <div className="rgm-bento-card rounded-3xl p-5 sm:p-6 space-y-5">
              {/* Row 1: Title + Primary Actions */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="text-base sm:text-lg font-black text-[var(--rgm-text)] flex items-center gap-2">
                    🧢 排课工作台
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--rgm-card-2)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)]">
                      本周执行率 {coachCockpit?.summary?.avg_week_compliance || 0}%
                    </span>
                  </h3>
                  <p className="text-xs text-[var(--rgm-text-muted)] mt-1">① 选模版 → ② 选队员 → ③ 派发（草案可逐人微调后发布）</p>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    onClick={() => setShowScheduleImportModal(true)}
                    className="px-3.5 py-2 rounded-xl text-xs font-bold bg-[#FC4C02] hover:bg-[#ff5a14] text-white transition flex items-center gap-1.5 cursor-pointer"
                    title="助理教练/主教练上传周课表截图或Excel文字，自动拆解A~E组/男女组并一键派发给对应队员"
                  >
                    识图导入周课表
                  </button>
                  <button
                    onClick={() => openTemplateAssignModal()}
                    className="px-3.5 py-2 rounded-xl text-xs font-medium bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] text-[var(--rgm-text)] border border-[var(--rgm-border)] transition flex items-center gap-1.5 cursor-pointer"
                  >
                    模版派发
                  </button>
                  {sortedCoachStudents.length > 0 && (
                    <button
                      onClick={() => setSelectedStudentForPlan(sortedCoachStudents[0])}
                      className="px-3.5 py-2 rounded-xl text-xs font-medium bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] text-[var(--rgm-text)] border border-[var(--rgm-border)] transition flex items-center gap-1.5 cursor-pointer"
                      title="按当前筛选顺序逐个审核、微调并发布队员课表"
                    >
                      逐人批阅 ({sortedCoachStudents.length})
                    </button>
                  )}
                  <button
                    onClick={() => setShowBroadcastModal(true)}
                    className="px-3.5 py-2 rounded-xl text-xs font-medium bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] text-[var(--rgm-text)] border border-[var(--rgm-border)] transition flex items-center gap-1.5 cursor-pointer"
                    title="把跑团公共合练课（如周二间歇课、周末长距离）同步写入全体队员当周课表"
                  >
                    合练课派发
                  </button>
                  <button
                    onClick={() => {
                      const next = !showBatchHistoryPanel;
                      setShowBatchHistoryPanel(next);
                      if (next) loadClubPlanBatches(currentClub?.id);
                    }}
                    className={`px-3.5 py-2 rounded-xl text-xs font-medium border transition flex items-center gap-1.5 cursor-pointer ${
                      showBatchHistoryPanel
                        ? "bg-[#FC4C02] text-white border-[#FC4C02] font-bold"
                        : "bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] text-[var(--rgm-text)] border-[var(--rgm-border)]"
                    }`}
                    title="查看近期识图导入或模版批量派发记录，支持整批一键撤回并恢复队员原课表"
                  >
                    派发记录与回退
                  </button>
                  <div className="relative group flex items-center gap-1.5">
                    <select
                      value={batchPlanWeeks}
                      onChange={(e) => setBatchPlanWeeks(Number(e.target.value) || 4)}
                      className="px-2.5 py-2 rounded-xl text-[11px] font-bold bg-[var(--rgm-card-2)] text-[var(--rgm-text)] border border-[var(--rgm-border)] focus:outline-none cursor-pointer"
                      title="2位以上成员批量生成按2倍整批计费一次（1位按1倍计费）"
                    >
                      <option value={4}>4周 · 200分(单人100)</option>
                      <option value={6}>6周 · 300分(单人150)</option>
                      <option value={8}>8周 · 400分(单人200)</option>
                      <option value={12}>12周 · 500分(单人250)</option>
                    </select>
                    <button
                      onClick={() => handleBatchGenerateClubDrafts(true)}
                      disabled={batchGeneratingDrafts}
                      className="px-3.5 py-2 rounded-xl text-xs font-medium bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] text-[var(--rgm-text)] border border-[var(--rgm-border)] transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      title="根据每位未排课队员的目标赛事、周跑量与体能状态，自动生成个性化草案（整批2×一次扣分）"
                    >
                      {batchGeneratingDrafts ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                      {batchGeneratingDrafts ? "生成中..." : "智能草案 (未排课)"}
                    </button>
                    {!batchGeneratingDrafts && (
                      <div className="absolute right-0 top-full pt-1 hidden group-hover:block z-20">
                        <button
                          onClick={async () => {
                            if (await askConfirm("为全团所有成员重新生成新周期待审草案？（不影响正在执行的计划，审核发布后才切换）")) {
                              handleBatchGenerateClubDrafts(false);
                            }
                          }}
                          className="whitespace-nowrap px-3 py-2 rounded-xl text-[11px] font-medium bg-[var(--rgm-card)] hover:bg-[var(--rgm-card-3)] text-[var(--rgm-text)] border border-[var(--rgm-border)] shadow-xl cursor-pointer"
                        >
                          ↻ 全团重制新周期草案
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Collapsible Batch Dispatch History & 1-Click Rollback Panel */}
              {showBatchHistoryPanel && (
                <div className="bg-[#18181c] border border-white/10 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs sm:text-sm font-bold text-white flex items-center gap-2">
                        跑团课表批量派发记录与一键撤回
                      </h4>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        支持按批次撤回「识图导入周课表」或「模版批量派发」，自动清理误派发的草案并将队员正在执行的课表恢复至派发前状态（保留打卡记录）
                      </p>
                    </div>
                    <button
                      onClick={() => setShowBatchHistoryPanel(false)}
                      className="text-xs text-zinc-400 hover:text-white cursor-pointer shrink-0"
                    >
                      收起 ✕
                    </button>
                  </div>

                  {loadingClubBatches ? (
                    <div className="py-4 text-center text-xs text-zinc-400">正在加载最近派发批次...</div>
                  ) : clubPlanBatches.length === 0 ? (
                    <div className="py-4 text-center text-xs text-zinc-500">
                      暂无可撤回的批量派发批次（您也可以在下方每位队员卡片上直接点击【撤回此草案】或【回退上一版】）
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                      {clubPlanBatches.map((b: any) => (
                        <div
                          key={b.batch_id}
                          className="p-3 rounded-xl bg-[#121215] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-white">{b.action_label || "批量派发课表"}</span>
                              <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-zinc-300 text-[10px] font-medium">
                                涉及 {b.affected_users_count} 人
                              </span>
                              <span className="text-[10px] text-zinc-500 font-mono">
                                {formatBeijingTime(b.created_at, true)}
                              </span>
                            </div>
                            <div className="text-[11px] text-zinc-400">
                              队员：{(b.affected_users || []).map((u: any) => `${u.display_name}`).join("、")}
                            </div>
                          </div>
                          <button
                            onClick={async () => {
                              if (
                                await askConfirm(
                                  `确认整批撤回「${b.action_label}」（共 ${b.affected_users_count} 位队员）吗？\n撤回后将自动移除本次草案或恢复队员派发前的原训练计划。`
                                )
                              ) {
                                handleRollbackClubBatch(b.batch_id);
                              }
                            }}
                            disabled={rollingBackBatchId === b.batch_id}
                            className="px-3.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 font-bold text-xs transition shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            {rollingBackBatchId === b.batch_id ? "正在撤回..." : "整批撤回"}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Row 2: Template Shelf (all templates visible at a glance, one click to distribute) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--rgm-text-2)]">训练模版</span>
                  <div className="flex items-center gap-3 text-[11px]">
                    <span className="text-[var(--rgm-text-muted)] hidden sm:inline">每周按 Canova 周期自动递进 · 点击卡片即可派发</span>
                    <button
                      onClick={() => openTemplateAssignModal(undefined, undefined, "custom")}
                      className="font-medium text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] cursor-pointer"
                    >
                      我的模版 ({coachTemplates.filter((t: any) => t.is_custom).length}) →
                    </button>
                  </div>
                </div>
                {loadingTemplates && coachTemplates.length === 0 ? (
                  <div className="py-6 text-center text-xs text-[var(--rgm-text-muted)] flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-[var(--rgm-text-muted)]" /> 正在加载模版...
                  </div>
                ) : (
                  <div className="flex gap-2.5 overflow-x-auto pb-1.5 snap-x">
                    {coachTemplates.map((tpl: any) => {
                      const rec = templateRecCountMap[tpl.id] || 0;
                      const inUse = (coachCockpit?.students || []).filter(
                        (s: any) => s.plan_info?.template_id === tpl.id || s.plan_info?.template_group_code === tpl.group_code
                      ).length;
                      return (
                        <button
                          key={tpl.id}
                          onClick={() => openTemplateAssignModal(tpl.id)}
                          className="snap-start shrink-0 w-48 text-left p-3 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] hover:border-[#FC4C02]/45 transition cursor-pointer group/tpl"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-bold text-[var(--rgm-text)] truncate">{tpl.short_name}</span>
                            {tpl.is_custom && <span className="text-[9px] text-[var(--rgm-text-muted)] shrink-0">自建</span>}
                          </div>
                          <div className="text-[10px] text-[var(--rgm-text-2)] mt-1 truncate">{tpl.target_pb_label}</div>
                          <div className="mt-2 flex items-center justify-between text-[10px] font-mono text-[var(--rgm-text-2)]">
                            <span>{tpl.weekly_km}km · {tpl.days_per_week}练</span>
                            <span className="flex items-center gap-1">
                              {rec > 0 && <span className="px-1.5 rounded bg-[var(--rgm-card-3)] text-[var(--rgm-text)] font-medium">荐{rec}</span>}
                              {inUse > 0 && <span className="px-1.5 rounded bg-[var(--rgm-card-3)] text-[var(--rgm-text)]">用{inUse}</span>}
                            </span>
                          </div>
                          <div className="mt-2 text-[10px] font-bold text-[#FC4C02] opacity-0 group-hover/tpl:opacity-100 transition">
                            派发给队员 →
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Row 3: Compact Filters */}
              <div className="pt-4 border-t border-[var(--rgm-border)] flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { key: "all", label: `全部 ${coachCockpit?.summary?.total_students || 0}` },
                    { key: "alert", label: `预警 ${(coachCockpit?.summary?.injury_alert_count || 0) + (coachCockpit?.summary?.low_hrv_alert_count || 0)}` },
                    { key: "draft_pending", label: `待审核 ${coachCockpit?.summary?.plans_draft_count || 0}` },
                    { key: "published", label: `执行中 ${coachCockpit?.summary?.plans_published_count || 0}` },
                    { key: "none", label: `未排课 ${coachCockpit?.summary?.plans_none_count || 0}` },
                  ].map((f) => (
                    <button
                      key={f.key}
                      onClick={() => setCoachPlanFilter(f.key === "all" || coachPlanFilter === f.key ? "all" : (f.key as any))}
                      className={`px-3 py-1.5 rounded-lg text-xs transition cursor-pointer border ${
                        coachPlanFilter === f.key
                          ? "bg-[#FC4C02] text-white border-[#FC4C02] font-bold"
                          : "bg-[var(--rgm-card-2)] text-[var(--rgm-text-2)] border-[var(--rgm-border)] hover:text-[var(--rgm-text)] font-medium"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={coachGroupFilter}
                    onChange={(e) => setCoachGroupFilter(e.target.value)}
                    className="bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-xl px-2.5 py-1.5 text-xs text-[var(--rgm-text)] outline-none focus:border-[#FC4C02]/50"
                    title="按组别筛选队员"
                  >
                    <option value="all">全部组别</option>
                    {Array.from(new Set(coachTemplates.map((t: any) => t.group_code).filter(Boolean))).map((code: any) => {
                      const cnt = (coachCockpit?.students || []).filter(
                        (s: any) => s.plan_info?.template_group_code === code || s.recommended_group?.group_code === code
                      ).length;
                      return (
                        <option key={code} value={code}>
                          {code} ({cnt})
                        </option>
                      );
                    })}
                  </select>
                  <input
                    type="text"
                    value={coachSearchQuery}
                    onChange={(e) => setCoachSearchQuery(e.target.value)}
                    placeholder="搜索队员"
                    className="bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-xl px-3 py-1.5 text-xs text-[var(--rgm-text)] focus:border-[#FC4C02]/50 outline-none w-32 sm:w-40"
                  />
                </div>
              </div>
            </div>

            {/* Students Matrix Table */}
            <div className="rgm-bento-card rounded-3xl p-6 sm:p-8">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
                <div>
                  <h2 className="text-lg font-bold text-[var(--rgm-text)] flex items-center gap-2">
                    <Shield className="w-5 h-5 text-[var(--rgm-text-muted)]" />
                    全队学员训练计划审核、周执行打卡与生理负荷监控
                  </h2>
                  <p className="text-xs text-[var(--rgm-text-2)] mt-0.5">
                    点击【审核/管理训练计划】可查看或微调课表，支持整周加减量、单日配速/距离微调与一键发布给队员
                  </p>
                </div>

                {/* Right controls: Report button & TSB sort switcher */}
                <div className="flex items-center gap-3 flex-wrap">
                  <button
                    onClick={openClubReportModal}
                    className="px-3.5 py-2 bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] border border-[var(--rgm-border)] text-[var(--rgm-text)] font-medium text-xs rounded-xl transition flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    制作跑团周报/月报
                  </button>

                  <div className="flex items-center gap-1 p-1 bg-[var(--rgm-card-2)] rounded-xl border border-[var(--rgm-border)] text-xs">
                    <span className="text-[11px] text-[var(--rgm-text-2)] pl-2">TSB排序:</span>
                    <button
                      onClick={() => setCoachSortOrder("danger_first")}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
                        coachSortOrder === "danger_first"
                          ? "bg-[#FC4C02] text-white font-bold"
                          : "text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                      }`}
                    >
                      预警优先
                    </button>
                    <button
                      onClick={() => setCoachSortOrder("peak_first")}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition cursor-pointer ${
                        coachSortOrder === "peak_first"
                          ? "bg-[#FC4C02] text-white font-bold"
                          : "text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                      }`}
                    >
                      巅峰优先
                    </button>
                  </div>

                  {(coachStatusFilter !== "all" || coachPlanFilter !== "all") && (
                    <button
                      onClick={() => {
                        setCoachStatusFilter("all");
                        setCoachPlanFilter("all");
                      }}
                      className="text-xs text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] px-2 py-1 bg-[var(--rgm-card-2)] rounded-lg border border-[var(--rgm-border)] cursor-pointer"
                    >
                      ✕ 清除筛选
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-5">
                {sortedCoachStudents.map((student: any) => {
                  const pInfo = student.plan_info || {};
                  const weekExec = pInfo.week_execution;
                  const pState = pInfo.plan_state || "none";

                  return (
                    <div
                      key={student.user_id}
                      className="p-6 bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] hover:border-[#FC4C02]/35 rounded-2xl flex flex-col gap-4 transition"
                    >
                      {/* Top Row: Info + Badges */}
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                        <div className="flex items-center gap-4">
                          <img
                            src={student.avatar_url || "/defaults/default-avatar.svg"}
                            alt={student.display_name}
                            className="w-12 h-12 rounded-full object-cover border border-[var(--rgm-border)]"
                          />
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-base font-bold text-[var(--rgm-text)]">{student.display_name}</span>
                              <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[var(--rgm-card)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)]">
                                {student.status_text}
                              </span>
                              <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[var(--rgm-card)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)]">
                                {student.canova_phase || "基础准备期"}
                              </span>
                              {/* Goal Race Pill */}
                              {student.goal_race && (
                                <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[var(--rgm-card)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)]">
                                  备战: {student.goal_race.name}
                                  {(student.goal_race.days_until ?? student.goal_race.days_left) != null ? ` (${student.goal_race.days_until ?? student.goal_race.days_left}天后)` : ""}
                                </span>
                              )}
                              {/* Plan Status Pill */}
                              {pState === "draft_pending" && (
                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#FC4C02]/15 text-[#FC4C02] border border-[#FC4C02]/30">
                                  有待审草案
                                </span>
                              )}
                              {pState === "published" && (
                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-[var(--rgm-card)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)]">
                                  已发布 ({pInfo.reviewed_by_name || "认证教练"})
                                </span>
                              )}
                              {pState === "self_active" && (
                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-[var(--rgm-card)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)]">
                                  个人计划执行中
                                </span>
                              )}
                              {pState === "none" && (
                                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-[var(--rgm-card)] text-[var(--rgm-text-muted)] border border-[var(--rgm-border)]">
                                  尚未排课
                                </span>
                              )}
                              {/* Demographic Age & Gender Badge */}
                              {(student.gender_label || student.age) && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--rgm-card)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)]">
                                  {student.gender_label === "女" ? "女" : student.gender_label === "男" ? "男" : ""}
                                  {student.age ? `${student.gender_label ? " · " : ""}${student.age}岁` : ""}
                                  {student.age && student.age >= 45 && student.age_group_label ? ` (${student.age_group_label})` : ""}
                                </span>
                              )}
                              {/* Template Group Pill (Assigned or Recommended) */}
                              {pInfo.template_group_code ? (
                                <button
                                  onClick={() => openTemplateAssignModal(pInfo.template_id, student.user_id)}
                                  className="px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-white/5 hover:bg-white/10 text-zinc-300 border border-white/10 transition cursor-pointer"
                                  title="点击更换或重新分配配速组别训练模版"
                                >
                                  当前组别: {pInfo.template_group_code}
                                </button>
                              ) : student.recommended_group ? (
                                <button
                                  onClick={() => openTemplateAssignModal(student.recommended_group.template_id, student.user_id)}
                                  className="px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-white/5 hover:bg-white/10 text-zinc-300 border border-white/10 transition cursor-pointer"
                                  title={`${student.recommended_group.reason || "智能推荐分组"} · 点击一键套用该组别标准训练模版`}
                                >
                                  推荐: {student.recommended_group.group_name}
                                  {student.recommended_group.recommended_scale && student.recommended_group.recommended_scale < 1
                                    ? ` (${Math.round(student.recommended_group.recommended_scale * 100)}%负荷)`
                                    : ""}
                                </button>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-3 text-xs text-zinc-400 mt-1.5 flex-wrap">
                              <span>全马 PB: <strong className="text-white font-mono">{formatPb(student.marathon_pb)}</strong></span>
                              {student.half_pb && (
                                <>
                                  <span>·</span>
                                  <span>半马: <strong className="text-zinc-200 font-mono">{formatPb(student.half_pb)}</strong></span>
                                </>
                              )}
                              <span>·</span>
                              <span>周目标: <strong className="text-white font-mono">{student.weekly_target ?? 0} km</strong></span>
                              <span>·</span>
                              <span>静息心率: <strong className="text-zinc-300 font-mono">{student.resting_heart_rate ? `${student.resting_heart_rate} bpm` : "—"}</strong></span>
                              <span>·</span>
                              <span>夜间 HRV: <strong className="text-zinc-300 font-mono">{student.hrv_ms ? `${student.hrv_ms} ms` : "—"}</strong></span>
                            </div>
                            {student.recommended_group?.reason && (
                              <div className="mt-1.5 text-[11px] text-zinc-400 bg-white/[0.03] border border-white/10 rounded-lg px-2.5 py-1 leading-relaxed">
                                分组依据：{student.recommended_group.reason}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Right: CTL/ATL/TSB Badges + Plan Review & Report Triggers */}
                        <div className="flex items-center gap-2 self-start md:self-auto flex-wrap">
                          <div className="flex items-center gap-3 bg-[#121215] px-3.5 py-2 rounded-xl border border-white/10">
                            <div className="text-center">
                              <span className="text-[10px] text-zinc-500 block">CTL 体能</span>
                              <span className="text-xs font-bold text-zinc-200 font-mono">
                                {student.ctl > 0 ? student.ctl : "—"}
                              </span>
                            </div>
                            <div className="text-center">
                              <span className="text-[10px] text-zinc-500 block">ATL 疲劳</span>
                              <span className="text-xs font-bold text-zinc-200 font-mono">
                                {student.atl > 0 ? student.atl : "—"}
                              </span>
                            </div>
                            <div className="text-center">
                              <span className="text-[10px] text-zinc-500 block">TSB 状况</span>
                              <span className="text-xs font-bold text-zinc-200 font-mono">
                                {student.ctl > 0 || student.atl > 0 ? (student.tsb > 0 ? `+${student.tsb}` : student.tsb) : "—"}
                              </span>
                            </div>
                          </div>

                          {/* Primary Coach Action: Plan Review / Customize / Execution */}
                          <button
                            onClick={() => setSelectedStudentForPlan(student)}
                            className="px-3.5 py-2 rounded-xl text-xs font-bold bg-[#FC4C02] hover:bg-[#ff5a14] text-white transition flex items-center gap-1.5 cursor-pointer"
                          >
                            <ClipboardCheck className="w-3.5 h-3.5" />
                            {pState === "draft_pending"
                              ? "审核草案"
                              : pInfo.has_active_plan
                              ? "审阅调课"
                              : "制定课表"}
                          </button>

                          <button
                            onClick={() => setSelectedStudentForReport(student)}
                            className="px-3 py-2 bg-white/5 hover:bg-white/10 text-zinc-300 hover:text-white rounded-xl text-xs font-medium transition flex items-center gap-1.5 border border-white/10 cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            诊断报告
                          </button>

                          <button
                            onClick={() => router.push(`/dashboard/analysis?student_user_id=${encodeURIComponent(student.user_id)}`)}
                            className="px-3 py-2 bg-white/5 hover:bg-white/10 text-zinc-300 hover:text-white rounded-xl text-xs font-medium transition flex items-center gap-1.5 border border-white/10 cursor-pointer"
                            title="调阅该队员的有效 VDOT、耐力保持系数、Canova 五维矩阵与 30 天生理趋势"
                          >
                            生理与VDOT
                          </button>
                        </div>
                      </div>

                      {/* ── Pending Draft Confirmation / Rollback Strip (Strictly Isolated from Active Plan) ── */}
                      {pInfo.has_draft_plan && (
                        <div className="bg-[#121215] border border-white/10 rounded-xl px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#FC4C02]/15 text-[#FC4C02] border border-[#FC4C02]/30">
                                待审草案（未生效）
                              </span>
                              <span className="font-bold text-white">
                                {pInfo.draft_plan_title || "新派发待审草案"}
                              </span>
                              {pInfo.draft_source_label && (
                                <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[10px] font-medium text-zinc-300">
                                  {pInfo.draft_source_label}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-zinc-400">
                              队员当前仍按下方正式课表「{pInfo.active_plan_title || pInfo.title || "当前计划"}」执行打卡，确认转正前不会覆盖原课表。
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 flex-wrap">
                            <button
                              onClick={() => setSelectedStudentForPlan(student)}
                              className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-200 font-medium text-xs border border-white/10 transition cursor-pointer"
                            >
                              对比 / 微调草案
                            </button>
                            <button
                              onClick={() => handleQuickPublishStudentDraft(student)}
                              disabled={publishingDraftUid === student.user_id}
                              className="px-3.5 py-1.5 rounded-lg bg-[#FC4C02] hover:bg-[#ff5a14] text-white font-bold text-xs transition cursor-pointer disabled:opacity-50"
                            >
                              {publishingDraftUid === student.user_id ? "生效中..." : "确认转正生效"}
                            </button>
                            <button
                              onClick={() => handleQuickRollbackStudentPlan(student, { discardDraftOnly: true })}
                              disabled={rollingBackUserUid === student.user_id}
                              className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300 hover:text-white border border-white/10 font-medium text-xs transition cursor-pointer disabled:opacity-50"
                            >
                              {rollingBackUserUid === student.user_id ? "撤回中..." : "撤回草案"}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* ── NEW: Weekly Training Plan & 7-Day Execution Strip ── */}
                      {weekExec ? (
                        <div className="bg-[#121216] border border-white/10 rounded-xl p-4 space-y-3">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-white flex items-center gap-1.5">
                                {pInfo.active_plan_title || pInfo.title || "周期训练课表"}
                              </span>
                              {pInfo.active_source_label && (
                                <span className="px-2 py-0.5 rounded bg-white/5 text-zinc-300 border border-white/10 text-[10px] font-medium">
                                  {pInfo.active_source_label}
                                </span>
                              )}
                              <span className="px-2 py-0.5 rounded bg-white/5 text-zinc-300 text-[11px] font-medium">
                                第 {weekExec.week_number} 周 · {weekExec.theme}
                              </span>
                              {weekExec.today_workout && (
                                <span className="px-2 py-0.5 rounded bg-white/5 text-zinc-300 border border-white/10 text-[11px] font-medium">
                                  今日: {weekExec.today_workout.title}
                                  {weekExec.today_workout.distance_km > 0 ? ` (${weekExec.today_workout.distance_km}km)` : ""}
                                  {weekExec.today_workout.completed ? " · 已打卡" : ""}
                                </span>
                              )}
                              {weekExec.injury_note && (
                                <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[11px] font-bold">
                                  伤痛: {weekExec.injury_note}
                                </span>
                              )}
                              {(weekExec.low_hrv_days || 0) > 0 && (
                                <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[11px] font-medium">
                                  HRV偏低 ({weekExec.low_hrv_days}天)
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2.5 text-xs flex-wrap">
                              {pInfo.latest_backup && (
                                <button
                                  onClick={() =>
                                    handleQuickRollbackStudentPlan(student, {
                                      backupId: pInfo.latest_backup.id,
                                    })
                                  }
                                  disabled={rollingBackUserUid === student.user_id}
                                  className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300 border border-white/10 text-[11px] font-medium transition cursor-pointer"
                                  title={`回退到上一版本：${pInfo.latest_backup.previous_plan_title || "历史课表"}`}
                                >
                                  回退上一版
                                </button>
                              )}
                              <span className="text-zinc-300 font-medium">
                                {weekExec.summary_banner_text || (
                                  <>
                                    周跑量：{weekExec.planned_km}公里。执行：<strong className="text-white font-mono">{weekExec.actual_km}</strong>公里，完成度{weekExec.compliance_rate}%；力量：{weekExec.strength_sessions_done || 0}次。
                                  </>
                                )}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-zinc-300 font-medium text-[11px]">
                                打卡 {weekExec.workouts_completed}/{weekExec.workouts_total} 课
                              </span>
                            </div>
                          </div>

                          {/* Athlete Weekly Summary / Coach Weekly Diagnosis Quick Strip */}
                          {(weekExec.athlete_weekly_summary || weekExec.coach_weekly_diagnosis) && (
                            <div className="flex flex-col sm:flex-row gap-2 text-[11px]">
                              {weekExec.athlete_weekly_summary && (
                                <div className="flex-1 px-3 py-1.5 rounded-lg bg-white/[0.03] border border-white/10 text-zinc-300">
                                  <strong className="text-white">队员周小结:</strong> {weekExec.athlete_weekly_summary}
                                </div>
                              )}
                              {weekExec.coach_weekly_diagnosis && (
                                <div className="flex-1 px-3 py-1.5 rounded-lg bg-white/[0.03] border border-white/10 text-zinc-300">
                                  <strong className="text-white">教练周复盘:</strong> {weekExec.coach_weekly_diagnosis}
                                </div>
                              )}
                            </div>
                          )}

                          {/* 7-day Visual Execution Strip */}
                          {weekExec.days_brief && weekExec.days_brief.length > 0 && (
                            <div className="grid grid-cols-7 gap-1.5">
                              {weekExec.days_brief.map((d: any, dIdx: number) => (
                                <div
                                  key={dIdx}
                                  onClick={() => setSelectedStudentForPlan(student)}
                                  className={`p-2 rounded-lg border text-center cursor-pointer transition hover:border-white/30 ${
                                    d.status === "completed"
                                      ? "bg-emerald-500/10 border-emerald-500/35"
                                      : d.status === "missed"
                                      ? "bg-rose-500/10 border-rose-500/35"
                                      : d.status === "rest"
                                      ? "bg-[var(--rgm-card-2)] border-[var(--rgm-border)] opacity-60"
                                      : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)]"
                                  }`}
                                >
                                  <div className="flex items-center justify-between text-[10px] text-[var(--rgm-text-muted)]">
                                    <span className="font-bold">{d.day_of_week}</span>
                                    <span>
                                      {d.status === "completed"
                                        ? "✅"
                                        : d.status === "missed"
                                        ? "⚠️"
                                        : d.status === "rest"
                                        ? "🛌"
                                        : "⏳"}
                                    </span>
                                  </div>
                                  <div className="text-[11px] font-bold text-[var(--rgm-text)] truncate mt-0.5">
                                    {d.title}
                                  </div>
                                  <div className="text-[10px] font-mono text-zinc-400 mt-0.5">
                                    {d.status === "rest"
                                      ? "休息"
                                      : d.status === "completed"
                                      ? `${d.actual_km || d.planned_km}km`
                                      : `${d.planned_km}km`}
                                  </div>
                                  {(d.rpe || d.recovery_pct != null || d.swapped_from) && (
                                    <div className="flex items-center justify-center gap-1 mt-1 flex-wrap">
                                      {d.rpe != null && (
                                        <span className={`px-1 rounded text-[9px] font-bold ${
                                          d.rpe >= 8 ? "bg-rose-500/25 text-rose-300" : "bg-white/10 text-zinc-300"
                                        }`}>
                                          RPE{d.rpe}
                                        </span>
                                      )}
                                      {d.recovery_pct != null && (
                                        <span className={`px-1 rounded text-[9px] font-bold ${
                                          d.recovery_status === "green"
                                            ? "bg-emerald-500/20 text-emerald-300"
                                            : d.recovery_status === "yellow"
                                            ? "bg-amber-500/20 text-amber-300"
                                            : "bg-rose-500/25 text-rose-300"
                                        }`}>
                                          {d.recovery_pct}%
                                        </span>
                                      )}
                                      {d.swapped_from && (
                                        <span className="px-1 rounded text-[9px] bg-blue-500/20 text-blue-300">
                                          调
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="bg-[var(--rgm-card-2)] border border-dashed border-[var(--rgm-border)] rounded-xl px-4 py-3 flex items-center justify-between text-xs">
                          <span className="text-[var(--rgm-text-muted)]">
                            ⚪ 该队员当前尚未配置专属周训练课表，可根据其目标赛事与当前生理状态一键生成 AI 定制草案。
                          </span>
                          <button
                            onClick={() => setSelectedStudentForPlan(student)}
                            className="text-[#FC4C02] hover:underline font-bold shrink-0 ml-3 cursor-pointer"
                          >
                            立即为其排课 →
                          </button>
                        </div>
                      )}

                      {/* Middle Row: Monthly Running Plan Progress Bar */}
                      <div className="bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-xl p-4">
                        <div className="flex items-center justify-between text-xs mb-2">
                          <div className="flex items-center gap-2">
                            <Target className="w-4 h-4 text-[#FC4C02]" />
                            <span className="text-[var(--rgm-text-2)] font-bold">月跑量目标计划:</span>
                            <span className="text-[var(--rgm-text)] font-mono font-bold text-sm">
                              {student.month_km} <span className="text-[var(--rgm-text-muted)] font-normal">/ {student.target_km || 200} km</span>
                            </span>
                            <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                              student.completion_rate >= 100
                                ? "bg-emerald-500/20 text-emerald-500"
                                : student.pacing_status === "ahead"
                                ? "bg-blue-500/20 text-blue-500"
                                : student.pacing_status === "lagging"
                                ? "bg-amber-500/20 text-amber-500"
                                : "bg-[var(--rgm-card)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)]"
                            }`}>
                              {student.completion_rate || 0}% ({student.pacing_text || "按计划推进"})
                            </span>
                          </div>
                          <div className="text-zinc-400 text-xs hidden sm:block">
                            剩余: <strong className="text-white font-mono">{student.remaining_km || 0} km</strong> · 建议日均: <strong className="text-[#FC4C02] font-mono">{student.suggested_daily_km || 0} km/天</strong>
                          </div>
                        </div>

                        {/* Progress Track */}
                        <div className="w-full bg-white/5 h-2.5 rounded-full overflow-hidden relative">
                          <div
                            className={`h-full rounded-full transition-all ${
                              student.completion_rate >= 100
                                ? "bg-emerald-400"
                                : student.pacing_status === "ahead"
                                ? "bg-blue-400"
                                : student.pacing_status === "lagging"
                                ? "bg-amber-400"
                                : "bg-[#FC4C02]"
                            }`}
                            style={{ width: `${Math.min(100, Math.max(2, student.completion_rate || 0))}%` }}
                          />
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-zinc-500 mt-2">
                          <span>近7天完成: <strong className="text-zinc-300">{student.km_7d || 0} km</strong> ({student.runs_7d_count || 0}次训练)</span>
                          <span className="sm:hidden text-zinc-400">
                            剩余 {student.remaining_km || 0}km (日均 {student.suggested_daily_km || 0}km)
                          </span>
                        </div>
                      </div>

                      {/* Bottom Row: Coach Diagnosis Recommendation */}
                      <div className="text-xs text-zinc-300 bg-purple-950/20 border border-purple-500/20 rounded-xl px-4 py-3 flex items-start gap-2.5">
                        <span className="text-purple-400 font-bold shrink-0">💡 教练科学指导:</span>
                        <span className="text-zinc-300 leading-relaxed">{student.coach_diagnosis || "暂无具体诊断建议"}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
              </>
            )}
          </div>
        )}

        {/* ── Coach Plan Review, Edit & Execution Modal ── */}
        <CoachPlanReviewModal
          isOpen={!!selectedStudentForPlan}
          student={selectedStudentForPlan}
          coachUid={user?.id || ""}
          clubId={currentClub?.id}
          studentsQueue={sortedCoachStudents}
          onSelectStudent={(stu) => setSelectedStudentForPlan(stu)}
          onClose={() => setSelectedStudentForPlan(null)}
          onUpdated={() => {
            if (currentClub?.id && user?.id) {
              loadClubDetails(currentClub.id, user.id);
            }
          }}
        />

        {/* ── Template Distribution Modal (模版派发：左侧模版列表 · 右侧设置/预览/队员 · 底部派发) ── */}
        {showTemplateAssignModal && (
          <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-2 sm:p-4">
            <div className="bg-[#121218] border border-amber-500/30 rounded-3xl max-w-7xl w-full h-[94vh] flex flex-col shadow-2xl overflow-hidden">
              {/* Header */}
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <h3 className="text-base font-black text-white whitespace-nowrap">📚 模版派发</h3>
                  <div className="hidden md:flex items-center gap-1.5 text-[11px]">
                    {[
                      { n: 1, label: "选模版", done: !!activeTemplateObj },
                      { n: 2, label: "设置周期", done: !!activeTemplateObj },
                      { n: 3, label: "选队员", done: selectedMemberIdsForTemplate.length > 0 },
                    ].map((s, i) => (
                      <span key={s.n} className="flex items-center gap-1.5">
                        {i > 0 && <span className="text-zinc-600">›</span>}
                        <span className={`px-2 py-0.5 rounded-full font-bold ${s.done ? "bg-amber-400/20 text-amber-300" : "bg-white/5 text-zinc-500"}`}>
                          {s.done ? "✓" : s.n} {s.label}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => {
                      setShowTemplateAssignModal(false);
                      setShowScheduleImportModal(true);
                    }}
                    className="px-3 py-1.5 rounded-xl text-xs font-black bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 transition cursor-pointer flex items-center gap-1"
                  >
                    📸 从课表截图智能导入 (支持A~E组/男女组) →
                  </button>
                  <button
                    onClick={() => setShowTemplateAssignModal(false)}
                    className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {loadingTemplates && coachTemplates.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-zinc-400 text-xs gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-400" /> 正在加载模版...
                </div>
              ) : (
                <div className="flex-1 min-h-0 flex flex-col md:flex-row">
                  {/* ── Left: Template List ── */}
                  <aside className="md:w-72 shrink-0 border-b md:border-b-0 md:border-r border-white/10 flex flex-col min-h-0 max-h-56 md:max-h-none">
                    <div className="p-3 space-y-2 border-b border-white/5">
                      <input
                        type="text"
                        value={templateSearchQuery}
                        onChange={(e) => setTemplateSearchQuery(e.target.value)}
                        placeholder="🔍 搜索模版 / 组别 / 目标成绩"
                        className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
                      />
                      <div className="flex gap-1 flex-wrap">
                        {[
                          { id: "all", label: "全部" },
                          { id: "marathon", label: "🏃 路跑" },
                          { id: "gobi", label: "🏜️ 戈壁" },
                          { id: "trail", label: "⛰️ 越野" },
                          { id: "custom", label: "🔒 我的" },
                        ].map((cat) => {
                          const cnt =
                            cat.id === "all"
                              ? coachTemplates.length
                              : coachTemplates.filter((t: any) => getTemplateCategoryKey(t) === cat.id).length;
                          return (
                            <button
                              key={cat.id}
                              onClick={() => setTemplateCategoryFilter(cat.id)}
                              className={`px-2 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                                templateCategoryFilter === cat.id
                                  ? "bg-amber-400 text-black"
                                  : "bg-white/5 text-zinc-400 hover:text-white"
                              }`}
                            >
                              {cat.label} {cnt}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
                      {filteredCoachTemplates.length === 0 && (
                        <div className="text-center text-[11px] text-zinc-500 py-6">
                          {templateCategoryFilter === "custom"
                            ? "还没有自建模版：选一个系统模版 → 微调 → 另存为"
                            : "没有匹配的模版"}
                        </div>
                      )}
                      {filteredCoachTemplates.map((tpl: any) => {
                        const isSelected = tpl.id === activeTemplateObj?.id;
                        const rec = templateRecCountMap[tpl.id] || 0;
                        return (
                          <button
                            key={tpl.id}
                            onClick={() => handleSelectTemplateGroup(tpl.id)}
                            className={`w-full text-left px-3 py-2.5 rounded-xl border transition cursor-pointer ${
                              isSelected
                                ? "bg-amber-500/15 border-amber-400"
                                : "bg-transparent border-transparent hover:bg-white/5"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className={`text-xs font-black truncate ${isSelected ? "text-amber-200" : "text-white"}`}>
                                {tpl.short_name}
                              </span>
                              {rec > 0 && (
                                <span className="px-1.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 shrink-0">
                                  荐{rec}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-zinc-500 mt-0.5 truncate">
                              {tpl.weekly_km}km/周 · {tpl.days_per_week}练 · {tpl.target_pb_label}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </aside>

                  {/* ── Right: Settings + Preview + Members ── */}
                  <main className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
                    {activeTemplateObj && (
                      <>
                        {/* Template Header */}
                        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm sm:text-base font-black text-white">{activeTemplateObj.short_name}</span>
                              {activeTemplateObj.intensity_badge && (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                                  {activeTemplateObj.intensity_badge}
                                </span>
                              )}
                              {activeTemplateObj.is_custom && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-purple-500/20 text-purple-200">🔒 仅我可见</span>
                              )}
                            </div>
                            {activeTemplateObj.pace_zones && (
                              <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-[11px] text-zinc-400 mt-1.5">
                                <span>E <strong className="text-emerald-300 font-mono">{activeTemplateObj.pace_zones.easy_pace}</strong></span>
                                <span>M <strong className="text-blue-300 font-mono">{activeTemplateObj.pace_zones.marathon_pace}</strong></span>
                                <span>T <strong className="text-amber-300 font-mono">{activeTemplateObj.pace_zones.threshold_pace}</strong></span>
                                <span>I <strong className="text-rose-300 font-mono">{activeTemplateObj.pace_zones.interval_pace}</strong></span>
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              onClick={() => setShowTemplateMetaEditor(!showTemplateMetaEditor)}
                              className="px-3 py-1.5 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 border border-purple-400/35 text-purple-200 text-[11px] font-bold cursor-pointer"
                            >
                              💾 另存为我的模版
                            </button>
                            {activeTemplateObj.is_custom && (
                              <button
                                onClick={() => handleDeleteCustomTemplate(activeTemplateObj.id)}
                                className="px-2.5 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-[11px] font-bold cursor-pointer"
                              >
                                🗑️
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Save-As Panel (collapsed by default) */}
                        {showTemplateMetaEditor && (
                          <div className="bg-purple-950/20 border border-purple-500/35 rounded-2xl p-4 space-y-3">
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                              <div>
                                <label className="text-[11px] text-zinc-400 block mb-1">组别代号</label>
                                <input type="text" value={tplEditGroupCode} onChange={(e) => setTplEditGroupCode(e.target.value)} className="w-full bg-black/50 border border-white/15 rounded-xl px-2.5 py-1.5 text-white font-bold" />
                              </div>
                              <div>
                                <label className="text-[11px] text-zinc-400 block mb-1">模版名称</label>
                                <input type="text" value={tplEditShortName} onChange={(e) => setTplEditShortName(e.target.value)} className="w-full bg-black/50 border border-white/15 rounded-xl px-2.5 py-1.5 text-white font-bold" />
                              </div>
                              <div>
                                <label className="text-[11px] text-zinc-400 block mb-1">分类</label>
                                <select value={tplEditCategory} onChange={(e) => setTplEditCategory(e.target.value)} className="w-full bg-black/50 border border-white/15 rounded-xl px-2.5 py-1.5 text-white">
                                  <option value="marathon">🏃 路跑马拉松</option>
                                  <option value="gobi">🏜️ 戈壁挑战赛</option>
                                  <option value="trail">⛰️ 山地越野</option>
                                  <option value="custom">✨ 专属特训</option>
                                </select>
                              </div>
                              <div>
                                <label className="text-[11px] text-zinc-400 block mb-1">适用水平 / 目标成绩</label>
                                <input type="text" value={tplEditTargetPb} onChange={(e) => setTplEditTargetPb(e.target.value)} className="w-full bg-black/50 border border-white/15 rounded-xl px-2.5 py-1.5 text-amber-200" />
                              </div>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                              {[
                                { label: "🟢 有氧 E", val: tplEditPaceEasy, set: setTplEditPaceEasy, cls: "text-emerald-300" },
                                { label: "🔵 马拉松 M", val: tplEditPaceMarathon, set: setTplEditPaceMarathon, cls: "text-blue-300" },
                                { label: "🟠 乳酸阈 T", val: tplEditPaceTempo, set: setTplEditPaceTempo, cls: "text-amber-300" },
                                { label: "🔴 间歇 I", val: tplEditPaceInterval, set: setTplEditPaceInterval, cls: "text-rose-300" },
                                { label: "⚡ 周末大课", val: tplEditPaceCore, set: setTplEditPaceCore, cls: "text-white" },
                              ].map((f) => (
                                <div key={f.label}>
                                  <label className="text-[10px] text-zinc-400 block mb-1">{f.label}</label>
                                  <input type="text" value={f.val} onChange={(e) => f.set(e.target.value)} className={`w-full bg-black/50 border border-white/15 rounded-lg px-2 py-1 font-mono text-[11px] ${f.cls}`} />
                                </div>
                              ))}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                              <div>
                                <label className="text-[11px] text-zinc-400 block mb-1">阶段大纲</label>
                                <input type="text" value={tplEditMacroRoadmap} onChange={(e) => setTplEditMacroRoadmap(e.target.value)} className="w-full bg-black/50 border border-white/15 rounded-xl px-2.5 py-1.5 text-zinc-200" />
                              </div>
                              <div>
                                <label className="text-[11px] text-zinc-400 block mb-1">教练要求与提示</label>
                                <input type="text" value={tplEditDescription} onChange={(e) => setTplEditDescription(e.target.value)} className="w-full bg-black/50 border border-white/15 rounded-xl px-2.5 py-1.5 text-zinc-200" />
                              </div>
                            </div>
                            <div className="flex items-center justify-end gap-2 flex-wrap">
                              <span className="text-[11px] text-zinc-500 mr-auto">仅您本人可见，在您执教的所有跑团通用；下方标准周的修改会一并保存</span>
                              {activeTemplateObj.is_custom && (
                                <button disabled={savingCustomTemplate} onClick={() => handleSaveOrCloneCustomTemplate(true)} className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-black cursor-pointer disabled:opacity-50">
                                  {savingCustomTemplate ? "保存中..." : "更新当前模版"}
                                </button>
                              )}
                              <button disabled={savingCustomTemplate} onClick={() => handleSaveOrCloneCustomTemplate(false)} className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 text-black text-xs font-black cursor-pointer disabled:opacity-50">
                                {savingCustomTemplate ? "保存中..." : "另存为新模版"}
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Step 2: Distribution Settings */}
                        <div className="bg-[#17171f] border border-white/10 rounded-2xl p-3.5 space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 text-xs">
                            <div>
                              <div className="text-[11px] text-zinc-400 mb-1.5">套用范围</div>
                              <div className="flex bg-black/40 rounded-xl p-0.5 border border-white/10">
                                {[
                                  { val: "full_plan", label: "新周期" },
                                  { val: "current_week", label: "替换本周" },
                                  { val: "next_week", label: "写入下周" },
                                ].map((o) => (
                                  <button
                                    key={o.val}
                                    onClick={() => setTemplateApplyScope(o.val as any)}
                                    className={`flex-1 px-2 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                                      templateApplyScope === o.val ? "bg-amber-400 text-black" : "text-zinc-400 hover:text-white"
                                    }`}
                                  >
                                    {o.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className={templateApplyScope === "full_plan" ? "" : "opacity-40 pointer-events-none"}>
                              <div className="text-[11px] text-zinc-400 mb-1.5">周期长度</div>
                              <div className="flex bg-black/40 rounded-xl p-0.5 border border-white/10">
                                {[4, 6, 8, 12].map((wn) => (
                                  <button
                                    key={wn}
                                    onClick={() => setTemplateWeeksCount(wn)}
                                    className={`flex-1 px-2 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                                      templateWeeksCount === wn ? "bg-amber-400 text-black" : "text-zinc-400 hover:text-white"
                                    }`}
                                  >
                                    {wn}周
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-zinc-400 mb-1.5">
                                跑量系数 · 约{" "}
                                <strong className="text-emerald-300 font-mono">
                                  {Math.round(
                                    (templateCustomDays.reduce((a: number, d: any) => a + (Number(d.distance_km) || 0), 0) ||
                                      activeTemplateObj.weekly_km ||
                                      50) * templateScaleFactor
                                  )}
                                  km/周
                                </strong>
                              </div>
                              <div className="flex bg-black/40 rounded-xl p-0.5 border border-white/10">
                                {[0.85, 0.9, 1.0, 1.1].map((sc) => (
                                  <button
                                    key={sc}
                                    onClick={() => setTemplateScaleFactor(sc)}
                                    className={`flex-1 px-2 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                                      templateScaleFactor === sc ? "bg-amber-400 text-black" : "text-zinc-400 hover:text-white"
                                    }`}
                                  >
                                    {Math.round(sc * 100)}%
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-zinc-400 mb-1.5">Canova 逐周递进</div>
                              <button
                                onClick={() => setTemplateCanovaProgression(!templateCanovaProgression)}
                                className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer transition ${
                                  templateCanovaProgression
                                    ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                                    : "bg-black/40 border-white/10 text-zinc-400"
                                }`}
                              >
                                <span>{templateCanovaProgression ? "🔄 已开启" : "已关闭 · 每周相同"}</span>
                                <span className={`w-8 h-4 rounded-full relative transition ${templateCanovaProgression ? "bg-emerald-500" : "bg-zinc-600"}`}>
                                  <span className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all ${templateCanovaProgression ? "left-4" : "left-0.5"}`} />
                                </span>
                              </button>
                            </div>
                          </div>
                          {templateApplyScope === "full_plan" ? (
                            <div className="flex items-center gap-1.5 flex-wrap pt-2 border-t border-white/5">
                              <button
                                type="button"
                                onClick={() => setTemplatePlanViewTab("matrix")}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-black border transition cursor-pointer flex items-center gap-1 ${
                                  templatePlanViewTab === "matrix"
                                    ? "bg-amber-400 text-black border-amber-300 shadow"
                                    : "bg-amber-500/15 text-amber-200 border-amber-500/30 hover:bg-amber-500/25"
                                }`}
                              >
                                📊 {templateWeeksCount}周全景总览 (整体调整)
                              </button>
                              {(templatePreviewWeeks.length > 0
                                ? templatePreviewWeeks.map((wk: any, idx: number) => ({
                                    weekIdx: wk.week_index || idx + 1,
                                    label:
                                      templateCanovaOutline[idx] ||
                                      `W${wk.week_index || idx + 1} ${wk.theme?.split("·").pop()?.trim() || wk.phase || ""}`,
                                    km: wk.weekly_mileage_km,
                                  }))
                                : templateCanovaOutline.map((stg, idx) => ({
                                    weekIdx: idx + 1,
                                    label: stg,
                                    km: null,
                                  }))
                              ).map((item) => {
                                const isActiveWk = templatePlanViewTab === item.weekIdx;
                                return (
                                  <button
                                    key={item.weekIdx}
                                    type="button"
                                    onClick={() => setTemplatePlanViewTab(item.weekIdx)}
                                    className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition cursor-pointer ${
                                      isActiveWk
                                        ? "bg-emerald-400 text-black border-emerald-300 font-black"
                                        : "bg-emerald-500/10 text-emerald-200 border-emerald-500/25 hover:bg-emerald-500/20"
                                    }`}
                                  >
                                    {item.label}
                                    {item.km != null ? ` (${Math.round(item.km)}k)` : ""}
                                  </button>
                                );
                              })}
                              <button
                                type="button"
                                onClick={() => setTemplatePlanViewTab("baseline")}
                                className={`ml-auto px-2.5 py-1 rounded-lg text-[10px] font-bold border transition cursor-pointer ${
                                  templatePlanViewTab === "baseline"
                                    ? "bg-purple-500 text-white border-purple-300"
                                    : "bg-white/5 text-zinc-400 border-white/10 hover:text-white"
                                }`}
                              >
                                ⚙️ 模版基准周
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 flex-wrap pt-2 border-t border-white/5">
                              <span className="text-[10px] text-emerald-200">
                                按队员所处周次自动匹配对应阶段课表（下方可直接微调单周 7 日内容）
                              </span>
                            </div>
                          )}
                        </div>

                        {/* Multi-Week Panoramic Matrix / Single-Week Detail / Baseline Week Editor */}
                        {templateApplyScope === "full_plan" && templatePlanViewTab === "matrix" ? (
                          <div className="space-y-2.5">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-black text-white">
                                  📊 {templateWeeksCount}周全景训练计划总览与整体调整
                                </span>
                                <span className="text-[10px] text-zinc-400">
                                  点击任意单日即可修改课表名称/距离/配速，或对任意单周一键增减量
                                </span>
                                {templateHasEditedWeeks && (
                                  <span className="px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/30 text-[10px] font-bold">
                                    ✨ 已含教练微调（派发时将按此 {templateWeeksCount} 周课表下发）
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 text-[11px]">
                                {templateHasEditedWeeks && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      fetchTemplateMultiWeekPreview(
                                        activeTemplateObj,
                                        templateWeeksCount,
                                        templateScaleFactor,
                                        templateCanovaProgression,
                                        templateCustomDays
                                      )
                                    }
                                    className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300 border border-white/10 cursor-pointer"
                                  >
                                    ↺ 重置为默认 {templateWeeksCount} 周递进
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setTemplatePlanViewTab(1)}
                                  className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-amber-300 font-bold cursor-pointer"
                                >
                                  ✏️ 逐周表格详编
                                </button>
                              </div>
                            </div>

                            {/* Inline Quick Day Editor when coach clicks any cell in the 8-week matrix */}
                            {editingMatrixCell && (() => {
                              const targetWk = templatePreviewWeeks.find(
                                (w: any, idx: number) => (w.week_index || idx + 1) === editingMatrixCell.weekIdx
                              );
                              const targetDay = targetWk?.days?.[editingMatrixCell.dayIdx];
                              if (!targetWk || !targetDay) return null;
                              return (
                                <div className="bg-amber-950/30 border border-amber-400/50 rounded-2xl p-3 space-y-2.5 shadow-lg">
                                  <div className="flex items-center justify-between gap-2 flex-wrap">
                                    <div className="flex items-center gap-2 text-xs font-black text-amber-200">
                                      <span>
                                        ✏️ 正在调整：第 {editingMatrixCell.weekIdx} 周 ({targetWk.theme?.split("·").pop()?.trim() || targetWk.phase}) · {targetDay.day_of_week}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          handleApplyDayToAllPreviewWeeks(editingMatrixCell.dayIdx, targetDay);
                                        }}
                                        className="px-2.5 py-1 rounded-lg bg-purple-500/20 hover:bg-purple-500/30 border border-purple-400/40 text-purple-200 text-[10px] font-bold cursor-pointer"
                                        title={`将当前 ${targetDay.day_of_week} 的课表同步复制到全部 ${templateWeeksCount} 周的 ${targetDay.day_of_week}`}
                                      >
                                        📋 同步至全部 {templateWeeksCount} 周的{targetDay.day_of_week}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleUpdatePreviewWeekDay(editingMatrixCell.weekIdx, editingMatrixCell.dayIdx, {
                                            workout_type: "rest",
                                            title: "休息日",
                                            distance_km: 0,
                                            target_pace: "—",
                                          })
                                        }
                                        className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300 text-[10px] cursor-pointer"
                                      >
                                        🛌 设为休息
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditingMatrixCell(null)}
                                        className="px-2.5 py-1 rounded-lg bg-amber-400 text-black text-[10px] font-black cursor-pointer"
                                      >
                                        ✓ 完成
                                      </button>
                                    </div>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs">
                                    <div className="sm:col-span-2">
                                      <label className="text-[10px] text-zinc-400 block mb-0.5">训练类型</label>
                                      <select
                                        value={targetDay.workout_type || "easy_run"}
                                        onChange={(e) =>
                                          handleUpdatePreviewWeekDay(editingMatrixCell.weekIdx, editingMatrixCell.dayIdx, {
                                            workout_type: e.target.value,
                                          })
                                        }
                                        className="w-full bg-black/60 border border-white/15 rounded-lg px-2 py-1.5 text-xs text-white"
                                      >
                                        <option value="easy_run">轻松跑</option>
                                        <option value="interval">间歇跑</option>
                                        <option value="tempo_run">节奏/门槛跑</option>
                                        <option value="long_run">长距离</option>
                                        <option value="trail_climb">越野爬升</option>
                                        <option value="rest">休息/身训</option>
                                      </select>
                                    </div>
                                    <div className="sm:col-span-4">
                                      <label className="text-[10px] text-zinc-400 block mb-0.5">课表标题</label>
                                      <input
                                        type="text"
                                        value={targetDay.title || ""}
                                        onChange={(e) =>
                                          handleUpdatePreviewWeekDay(editingMatrixCell.weekIdx, editingMatrixCell.dayIdx, {
                                            title: e.target.value,
                                          })
                                        }
                                        className="w-full bg-black/60 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white font-bold"
                                      />
                                    </div>
                                    <div className="sm:col-span-2">
                                      <label className="text-[10px] text-zinc-400 block mb-0.5">距离 (km)</label>
                                      <input
                                        type="number"
                                        step="0.5"
                                        value={targetDay.distance_km ?? 0}
                                        onChange={(e) =>
                                          handleUpdatePreviewWeekDay(editingMatrixCell.weekIdx, editingMatrixCell.dayIdx, {
                                            distance_km: Number(e.target.value),
                                          })
                                        }
                                        className="w-full bg-black/60 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-emerald-300 font-mono font-bold"
                                      />
                                    </div>
                                    <div className="sm:col-span-4">
                                      <label className="text-[10px] text-zinc-400 block mb-0.5">目标配速</label>
                                      <input
                                        type="text"
                                        value={targetDay.target_pace || ""}
                                        onChange={(e) =>
                                          handleUpdatePreviewWeekDay(editingMatrixCell.weekIdx, editingMatrixCell.dayIdx, {
                                            target_pace: e.target.value,
                                          })
                                        }
                                        className="w-full bg-black/60 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-amber-200 font-mono"
                                      />
                                    </div>
                                    <div className="sm:col-span-12">
                                      <label className="text-[10px] text-zinc-400 block mb-0.5">具体执行要求说明</label>
                                      <input
                                        type="text"
                                        value={targetDay.description || ""}
                                        onChange={(e) =>
                                          handleUpdatePreviewWeekDay(editingMatrixCell.weekIdx, editingMatrixCell.dayIdx, {
                                            description: e.target.value,
                                          })
                                        }
                                        className="w-full bg-black/60 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-zinc-200"
                                      />
                                    </div>
                                  </div>
                                </div>
                              );
                            })()}

                            {loadingTemplatePreview && templatePreviewWeeks.length === 0 ? (
                              <div className="py-10 text-center text-xs text-zinc-400 flex items-center justify-center gap-2 border border-white/10 rounded-2xl bg-black/20">
                                <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                                正在生成 {templateWeeksCount} 周 Canova 周期课表预览...
                              </div>
                            ) : (
                              <div className="overflow-x-auto border border-white/10 rounded-2xl bg-[#14141a]">
                                <table className="w-full text-left border-collapse text-xs min-w-[920px]">
                                  <thead>
                                    <tr className="border-b border-white/10 text-[11px] text-zinc-400 bg-black/40">
                                      <th className="py-2.5 px-3 w-40 border-r border-white/10">周次 / 阶段与周跑量</th>
                                      <th className="py-2.5 px-2 border-r border-white/5">周一 (恢复)</th>
                                      <th className="py-2.5 px-2 border-r border-white/5 text-rose-300">周二 (速度/间歇)</th>
                                      <th className="py-2.5 px-2 border-r border-white/5">周三 (有氧/力量)</th>
                                      <th className="py-2.5 px-2 border-r border-white/5 text-amber-300">周四 (门槛/专项)</th>
                                      <th className="py-2.5 px-2 border-r border-white/5">周五 (蓄能)</th>
                                      <th className="py-2.5 px-2 border-r border-white/5">周六 (唤醒)</th>
                                      <th className="py-2.5 px-2 text-blue-300">周日 (长距离大课)</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-white/10">
                                    {templatePreviewWeeks.map((wk: any, wIdx: number) => {
                                      const wNum = wk.week_index || wIdx + 1;
                                      const shortTheme = wk.theme?.split("·").pop()?.trim() || wk.phase || `第${wNum}周`;
                                      return (
                                        <tr key={wNum} className="hover:bg-white/[0.02] transition align-top">
                                          {/* Left Week Summary & Quick Scale Column */}
                                          <td className="p-2.5 border-r border-white/10 bg-black/25">
                                            <div className="flex items-center justify-between gap-1">
                                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-black text-[10px]">
                                                第{wNum}周
                                              </span>
                                              <span className="font-mono font-black text-emerald-300 text-xs">
                                                {wk.weekly_mileage_km}km
                                              </span>
                                            </div>
                                            <div className="font-black text-white text-[11px] mt-1 truncate" title={wk.theme}>
                                              {shortTheme}
                                            </div>
                                            <div className="text-[10px] text-zinc-500 truncate">{wk.phase}</div>
                                            <div className="flex items-center gap-1 mt-2">
                                              <button
                                                type="button"
                                                onClick={() => handleScaleSinglePreviewWeek(wNum, 0.9)}
                                                className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-zinc-300 text-[10px] font-mono cursor-pointer"
                                                title="本周跑量减 10%"
                                              >
                                                -10%
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handleScaleSinglePreviewWeek(wNum, 1.1)}
                                                className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-zinc-300 text-[10px] font-mono cursor-pointer"
                                                title="本周跑量加 10%"
                                              >
                                                +10%
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => setTemplatePlanViewTab(wNum)}
                                                className="ml-auto px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-[10px] font-bold cursor-pointer"
                                              >
                                                详编
                                              </button>
                                            </div>
                                          </td>

                                          {/* 7 Day Cells */}
                                          {(wk.days || []).map((d: any, dIdx: number) => {
                                            const isRest = d.workout_type === "rest" || !(Number(d.distance_km) > 0);
                                            const isEditingThis =
                                              editingMatrixCell?.weekIdx === wNum && editingMatrixCell?.dayIdx === dIdx;
                                            const cellTone: Record<string, string> = {
                                              interval: "border-rose-500/35 bg-rose-500/[0.06] hover:border-rose-400",
                                              tempo: "border-amber-500/35 bg-amber-500/[0.06] hover:border-amber-400",
                                              tempo_run: "border-amber-500/35 bg-amber-500/[0.06] hover:border-amber-400",
                                              long_run: "border-blue-500/35 bg-blue-500/[0.06] hover:border-blue-400",
                                              long: "border-blue-500/35 bg-blue-500/[0.06] hover:border-blue-400",
                                              trail_climb: "border-cyan-500/35 bg-cyan-500/[0.06] hover:border-cyan-400",
                                            };
                                            return (
                                              <td key={dIdx} className="p-1.5 border-r border-white/5 last:border-r-0 align-top">
                                                <div
                                                  onClick={() =>
                                                    setEditingMatrixCell(
                                                      isEditingThis ? null : { weekIdx: wNum, dayIdx: dIdx }
                                                    )
                                                  }
                                                  title={d.description ? `${d.title}\n${d.description}\n(点击直接修改)` : "点击修改此日课表"}
                                                  className={`p-2 rounded-xl border min-h-[82px] flex flex-col justify-between transition cursor-pointer ${
                                                    isEditingThis
                                                      ? "ring-2 ring-amber-400 border-amber-400 bg-amber-500/15"
                                                      : isRest
                                                      ? "border-white/5 bg-black/20 hover:border-white/20"
                                                      : cellTone[d.workout_type] || "border-white/10 bg-white/[0.02] hover:border-white/30"
                                                  }`}
                                                >
                                                  <div className="flex items-center justify-between gap-1">
                                                    {isRest ? (
                                                      <span className="text-[10px] text-zinc-600">休息</span>
                                                    ) : (
                                                      <>
                                                        <span className="font-mono font-black text-emerald-300 text-[11px]">
                                                          {d.distance_km}k
                                                        </span>
                                                        <div
                                                          className="flex items-center gap-0.5"
                                                          onClick={(e) => e.stopPropagation()}
                                                        >
                                                          <button
                                                            type="button"
                                                            onClick={() =>
                                                              handleUpdatePreviewWeekDay(wNum, dIdx, {
                                                                distance_km: Math.max(
                                                                  1,
                                                                  Math.round(((Number(d.distance_km) || 0) - 1) * 2) / 2
                                                                ),
                                                              })
                                                            }
                                                            className="px-1 rounded bg-black/40 hover:bg-white/15 text-zinc-400 hover:text-white text-[9px] font-mono cursor-pointer"
                                                          >
                                                            -1
                                                          </button>
                                                          <button
                                                            type="button"
                                                            onClick={() =>
                                                              handleUpdatePreviewWeekDay(wNum, dIdx, {
                                                                distance_km:
                                                                  Math.round(((Number(d.distance_km) || 0) + 1) * 2) / 2,
                                                              })
                                                            }
                                                            className="px-1 rounded bg-black/40 hover:bg-white/15 text-zinc-400 hover:text-white text-[9px] font-mono cursor-pointer"
                                                          >
                                                            +1
                                                          </button>
                                                        </div>
                                                      </>
                                                    )}
                                                  </div>
                                                  <div
                                                    className={`text-[11px] leading-snug line-clamp-2 my-1 ${
                                                      isRest ? "text-zinc-600" : "text-zinc-100 font-bold"
                                                    }`}
                                                  >
                                                    {isRest ? "休息恢复" : d.title}
                                                  </div>
                                                  {!isRest && d.target_pace && d.target_pace !== "—" && (
                                                    <div className="text-[9px] font-mono text-zinc-400 truncate">
                                                      {d.target_pace}
                                                    </div>
                                                  )}
                                                </div>
                                              </td>
                                            );
                                          })}
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        ) : templateApplyScope === "full_plan" && typeof templatePlanViewTab === "number" ? (
                          /* Single Week Detailed Table View (W1..W8) */
                          (() => {
                            const activeWk =
                              templatePreviewWeeks.find(
                                (w: any, idx: number) => (w.week_index || idx + 1) === templatePlanViewTab
                              ) || templatePreviewWeeks[0];
                            if (!activeWk) return null;
                            const wNum = activeWk.week_index || templatePlanViewTab;
                            return (
                              <div className="space-y-2.5">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="px-2 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 font-black text-xs">
                                      第 {wNum} 周
                                    </span>
                                    <span className="text-xs font-black text-white">
                                      {activeWk.week_title || activeWk.theme}
                                    </span>
                                    <span className="text-xs font-mono text-emerald-300 font-bold">
                                      周跑量 {activeWk.weekly_mileage_km}km
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                                    <button
                                      type="button"
                                      disabled={wNum <= 1}
                                      onClick={() => setTemplatePlanViewTab(Math.max(1, wNum - 1))}
                                      className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300 disabled:opacity-30 cursor-pointer"
                                    >
                                      ◀ 上一周
                                    </button>
                                    <button
                                      type="button"
                                      disabled={wNum >= templateWeeksCount}
                                      onClick={() => setTemplatePlanViewTab(Math.min(templateWeeksCount, wNum + 1))}
                                      className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300 disabled:opacity-30 cursor-pointer"
                                    >
                                      下一周 ▶
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleScaleSinglePreviewWeek(wNum, 0.9)}
                                      className="px-2 py-1 rounded-lg bg-amber-500/15 text-amber-300 font-bold cursor-pointer"
                                    >
                                      📉 本周-10%
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleScaleSinglePreviewWeek(wNum, 1.1)}
                                      className="px-2 py-1 rounded-lg bg-blue-500/15 text-blue-300 font-bold cursor-pointer"
                                    >
                                      📈 本周+10%
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setTemplatePlanViewTab("matrix")}
                                      className="px-2.5 py-1 rounded-lg bg-amber-400 text-black font-black cursor-pointer"
                                    >
                                      📊 返回 {templateWeeksCount}周全景表
                                    </button>
                                  </div>
                                </div>

                                {activeWk.key_focus && (
                                  <div className="text-[11px] text-emerald-200 bg-emerald-950/25 border border-emerald-500/25 rounded-xl px-3 py-1.5">
                                    🎯 本周训练重心：{activeWk.key_focus}
                                  </div>
                                )}

                                <div className="overflow-x-auto border border-white/10 rounded-xl">
                                  <table className="w-full text-left border-collapse text-xs">
                                    <thead>
                                      <tr className="border-b border-white/10 text-[11px] text-zinc-400 bg-white/[0.02]">
                                        <th className="py-2 px-2 w-14">星期</th>
                                        <th className="py-2 px-2 w-28">类型</th>
                                        <th className="py-2 px-2 w-52">标题</th>
                                        <th className="py-2 px-2 w-20">km</th>
                                        <th className="py-2 px-2 w-36">配速</th>
                                        <th className="py-2 px-2">执行要求</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-white/5">
                                      {(activeWk.days || []).map((d: any, dIdx: number) => (
                                        <tr key={dIdx}>
                                          <td className="py-1.5 px-2 font-bold text-amber-300">{d.day_of_week}</td>
                                          <td className="py-1.5 px-2">
                                            <select
                                              value={d.workout_type || "easy_run"}
                                              onChange={(e) =>
                                                handleUpdatePreviewWeekDay(wNum, dIdx, { workout_type: e.target.value })
                                              }
                                              className="bg-black/40 border border-white/10 rounded-lg px-1.5 py-1 text-[11px] text-white w-full"
                                            >
                                              <option value="easy_run">轻松跑</option>
                                              <option value="interval">间歇跑</option>
                                              <option value="tempo_run">节奏跑</option>
                                              <option value="long_run">长距离</option>
                                              <option value="trail_climb">越野爬升</option>
                                              <option value="rest">休息/身训</option>
                                            </select>
                                          </td>
                                          <td className="py-1.5 px-2">
                                            <input
                                              type="text"
                                              value={d.title || ""}
                                              onChange={(e) =>
                                                handleUpdatePreviewWeekDay(wNum, dIdx, { title: e.target.value })
                                              }
                                              className="bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs text-white w-full"
                                            />
                                          </td>
                                          <td className="py-1.5 px-2">
                                            <input
                                              type="number"
                                              step="0.5"
                                              value={d.distance_km ?? 0}
                                              onChange={(e) =>
                                                handleUpdatePreviewWeekDay(wNum, dIdx, {
                                                  distance_km: Number(e.target.value),
                                                })
                                              }
                                              className="bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs text-emerald-300 font-mono w-16"
                                            />
                                          </td>
                                          <td className="py-1.5 px-2">
                                            <input
                                              type="text"
                                              value={d.target_pace || ""}
                                              onChange={(e) =>
                                                handleUpdatePreviewWeekDay(wNum, dIdx, { target_pace: e.target.value })
                                              }
                                              className="bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs text-amber-200 font-mono w-full"
                                            />
                                          </td>
                                          <td className="py-1.5 px-2">
                                            <input
                                              type="text"
                                              value={d.description || ""}
                                              onChange={(e) =>
                                                handleUpdatePreviewWeekDay(wNum, dIdx, { description: e.target.value })
                                              }
                                              className="bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs text-zinc-200 w-full"
                                            />
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            );
                          })()
                        ) : (
                          /* Baseline Week: read-only 7-day grid or toggle to edit */
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="text-xs font-black text-white">
                                📅 模版基准周
                                <span className="ml-2 text-[10px] font-normal text-zinc-500">
                                  {templateCanovaProgression ? "修改基准周后可一键重新推演全部周次" : "每周沿用此课表"}
                                </span>
                              </span>
                              <div className="flex items-center gap-2 text-[11px]">
                                {templateApplyScope === "full_plan" && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      fetchTemplateMultiWeekPreview(
                                        activeTemplateObj,
                                        templateWeeksCount,
                                        templateScaleFactor,
                                        templateCanovaProgression,
                                        templateCustomDays
                                      );
                                      setTemplatePlanViewTab("matrix");
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 font-bold cursor-pointer"
                                  >
                                    🔄 按此基准周重新推演 {templateWeeksCount} 周并查看全景表
                                  </button>
                                )}
                                {templateEditMode && (
                                  <button
                                    onClick={() => syncTemplateEditorFields(activeTemplateObj)}
                                    className="text-zinc-400 hover:text-white cursor-pointer"
                                  >
                                    ↺ 恢复默认
                                  </button>
                                )}
                                <button
                                  onClick={() => setTemplateEditMode(!templateEditMode)}
                                  className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-amber-300 font-bold cursor-pointer"
                                >
                                  {templateEditMode ? "✓ 完成微调" : "✏️ 微调基准周"}
                                </button>
                              </div>
                            </div>

                            {!templateEditMode ? (
                              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1.5">
                                {templateCustomDays.map((d: any, dIdx: number) => {
                                  const isRest = d.workout_type === "rest" || !(Number(d.distance_km) > 0);
                                  const typeColor: Record<string, string> = {
                                    interval: "border-rose-500/40 bg-rose-500/5",
                                    tempo: "border-amber-500/40 bg-amber-500/5",
                                    tempo_run: "border-amber-500/40 bg-amber-500/5",
                                    long_run: "border-blue-500/40 bg-blue-500/5",
                                    long: "border-blue-500/40 bg-blue-500/5",
                                    trail_climb: "border-emerald-500/40 bg-emerald-500/5",
                                  };
                                  return (
                                    <div
                                      key={dIdx}
                                      title={d.description || ""}
                                      className={`p-2 rounded-xl border min-h-[84px] ${
                                        isRest
                                          ? "border-white/5 bg-black/20"
                                          : typeColor[d.workout_type] || "border-white/10 bg-white/[0.02]"
                                      }`}
                                    >
                                      <div className="flex items-center justify-between text-[10px]">
                                        <span className="font-bold text-zinc-400">{d.day_of_week}</span>
                                        {!isRest && <span className="font-mono text-emerald-300 font-bold">{d.distance_km}k</span>}
                                      </div>
                                      <div
                                        className={`text-[11px] mt-1 leading-snug line-clamp-3 ${
                                          isRest ? "text-zinc-600" : "text-zinc-100 font-semibold"
                                        }`}
                                      >
                                        {isRest ? "休息" : d.title}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <div className="overflow-x-auto border border-white/10 rounded-xl">
                                <table className="w-full text-left border-collapse text-xs">
                                  <thead>
                                    <tr className="border-b border-white/10 text-[11px] text-zinc-400 bg-white/[0.02]">
                                      <th className="py-2 px-2 w-12">星期</th>
                                      <th className="py-2 px-2 w-24">类型</th>
                                      <th className="py-2 px-2 w-48">标题</th>
                                      <th className="py-2 px-2 w-20">km</th>
                                      <th className="py-2 px-2 w-32">配速</th>
                                      <th className="py-2 px-2">执行要求</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-white/5">
                                    {templateCustomDays.map((d: any, dIdx: number) => (
                                      <tr key={dIdx}>
                                        <td className="py-1.5 px-2 font-bold text-amber-300">{d.day_of_week}</td>
                                        <td className="py-1.5 px-2">
                                          <select
                                            value={d.workout_type || "easy_run"}
                                            onChange={(e) => handleUpdateTemplateDayField(dIdx, "workout_type", e.target.value)}
                                            className="bg-black/40 border border-white/10 rounded-lg px-1.5 py-1 text-[11px] text-white w-full"
                                          >
                                            <option value="easy_run">轻松跑</option>
                                            <option value="interval">间歇跑</option>
                                            <option value="tempo_run">节奏跑</option>
                                            <option value="long_run">长距离</option>
                                            <option value="trail_climb">越野爬升</option>
                                            <option value="rest">休息/身训</option>
                                          </select>
                                        </td>
                                        <td className="py-1.5 px-2">
                                          <input
                                            type="text"
                                            value={d.title || ""}
                                            onChange={(e) => handleUpdateTemplateDayField(dIdx, "title", e.target.value)}
                                            className="bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs text-white w-full"
                                          />
                                        </td>
                                        <td className="py-1.5 px-2">
                                          <input
                                            type="number"
                                            step="0.5"
                                            value={d.distance_km ?? 0}
                                            onChange={(e) =>
                                              handleUpdateTemplateDayField(dIdx, "distance_km", Number(e.target.value))
                                            }
                                            className="bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs text-emerald-300 font-mono w-16"
                                          />
                                        </td>
                                        <td className="py-1.5 px-2">
                                          <input
                                            type="text"
                                            value={d.target_pace || ""}
                                            onChange={(e) => handleUpdateTemplateDayField(dIdx, "target_pace", e.target.value)}
                                            className="bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs text-amber-200 font-mono w-full"
                                          />
                                        </td>
                                        <td className="py-1.5 px-2">
                                          <input
                                            type="text"
                                            value={d.description || ""}
                                            onChange={(e) => handleUpdateTemplateDayField(dIdx, "description", e.target.value)}
                                            className="bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-xs text-zinc-200 w-full"
                                          />
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Step 3: Members */}
                        <div className="bg-[#17171f] border border-white/10 rounded-2xl p-3.5 space-y-3">
                          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
                            <div className="text-xs font-black text-white flex items-center gap-2">
                              👥 派发对象
                              <span className="px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-300 text-[11px] font-black">
                                已选 {selectedMemberIdsForTemplate.length} / {coachCockpit?.students?.length || 0}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <input
                                type="text"
                                value={templateMemberSearch}
                                onChange={(e) => setTemplateMemberSearch(e.target.value)}
                                placeholder="🔍 搜索队员"
                                className="bg-black/40 border border-white/10 rounded-lg px-2.5 py-1 text-[11px] text-white outline-none focus:border-amber-400 w-28"
                              />
                              <button
                                onClick={() =>
                                  setSelectedMemberIdsForTemplate(
                                    (coachCockpit?.students || [])
                                      .filter((s: any) => s.recommended_group?.template_id === activeTemplateObj?.id)
                                      .map((s: any) => s.user_id)
                                  )
                                }
                                className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/35 text-[11px] font-bold cursor-pointer"
                              >
                                🎯 本组推荐 ({templateRecCountMap[activeTemplateObj?.id] || 0})
                              </button>
                              <button
                                onClick={() =>
                                  setSelectedMemberIdsForTemplate(
                                    (coachCockpit?.students || [])
                                      .filter((s: any) => (s.plan_info?.plan_state || "none") === "none")
                                      .map((s: any) => s.user_id)
                                  )
                                }
                                className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300 border border-white/10 text-[11px] font-bold cursor-pointer"
                              >
                                ⚪ 未排课
                              </button>
                              <button
                                onClick={() => setSelectedMemberIdsForTemplate((coachCockpit?.students || []).map((s: any) => s.user_id))}
                                className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300 border border-white/10 text-[11px] font-bold cursor-pointer"
                              >
                                全选
                              </button>
                              <button
                                onClick={() => setSelectedMemberIdsForTemplate([])}
                                className="px-2.5 py-1 rounded-lg text-zinc-500 hover:text-white text-[11px] cursor-pointer"
                              >
                                清空
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 max-h-64 overflow-y-auto pr-1">
                            {(coachCockpit?.students || [])
                              .filter((stu: any) => {
                                const q = templateMemberSearch.trim().toLowerCase();
                                return !q || String(stu.display_name || "").toLowerCase().includes(q);
                              })
                              .map((stu: any) => {
                                const checked = selectedMemberIdsForTemplate.includes(stu.user_id);
                                const isRec = stu.recommended_group?.template_id === activeTemplateObj?.id;
                                const pState = stu.plan_info?.plan_state || "none";
                                return (
                                  <label
                                    key={stu.user_id}
                                    className={`px-2.5 py-2 rounded-xl border cursor-pointer transition flex items-center gap-2.5 text-xs ${
                                      checked ? "bg-amber-500/12 border-amber-400/80" : "bg-black/25 border-white/10 hover:border-white/25"
                                    }`}
                                    title={stu.recommended_group?.reason || ""}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => handleToggleMemberForTemplate(stu.user_id)}
                                      className="w-4 h-4 accent-amber-400 shrink-0"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5">
                                        <span className="font-bold text-white truncate">{stu.display_name}</span>
                                        {isRec && <span className="px-1 rounded text-[9px] font-black bg-amber-400 text-black shrink-0">荐</span>}
                                      </div>
                                      <div className="text-[10px] text-zinc-500 truncate">
                                        推荐 {stu.recommended_group?.group_code || "—"}
                                        {stu.plan_info?.template_group_code ? ` · 现 ${stu.plan_info.template_group_code}` : ""}
                                        {" · "}
                                        {pState === "none" ? "未排课" : pState === "draft_pending" ? "待审核" : "执行中"}
                                      </div>
                                    </div>
                                  </label>
                                );
                              })}
                          </div>
                        </div>
                      </>
                    )}
                  </main>
                </div>
              )}

              {/* Sticky Footer: summary + actions */}
              <div className="shrink-0 border-t border-white/10 px-5 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 bg-[#0f0f14]">
                <div className="text-[11px] text-zinc-400 truncate">
                  {activeTemplateObj ? (
                    <>
                      <strong className="text-amber-300">{activeTemplateObj.short_name}</strong>
                      {" → "}
                      <strong className="text-white">{selectedMemberIdsForTemplate.length} 人</strong>
                      {" · "}
                      {templateApplyScope === "full_plan" ? `${templateWeeksCount}周新周期` : templateApplyScope === "current_week" ? "替换本周" : "写入下周"}
                      {" · "}
                      {Math.round(templateScaleFactor * 100)}%跑量
                      {templateCanovaProgression ? " · 逐周递进" : ""}
                    </>
                  ) : (
                    "请先选择模版"
                  )}
                </div>
                <div className="flex items-center gap-2 flex-wrap justify-end">
                  <button
                    disabled={assigningTemplate || selectedMemberIdsForTemplate.length === 0}
                    onClick={() => handleAssignTemplateToMembers(true, false)}
                    className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 text-xs font-bold cursor-pointer disabled:opacity-40"
                    title="存为待审草案，稍后再审核发布"
                  >
                    存为草案
                  </button>
                  <button
                    disabled={assigningTemplate || selectedMemberIdsForTemplate.length === 0}
                    onClick={() => handleAssignTemplateToMembers(true, true)}
                    className="px-4 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-black cursor-pointer disabled:opacity-40"
                    title="存为草案后自动打开逐人批阅，微调后发布"
                  >
                    {assigningTemplate ? "处理中..." : "草案 + 逐人微调"}
                  </button>
                  <button
                    disabled={assigningTemplate || selectedMemberIdsForTemplate.length === 0}
                    onClick={async () => {
                      if (await askConfirm(`确认将【${activeTemplateObj?.short_name}】直接发布给 ${selectedMemberIdsForTemplate.length} 名队员？发布后队员立即可见。`)) {
                        handleAssignTemplateToMembers(false, false);
                      }
                    }}
                    className="px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-black text-xs font-black shadow-lg shadow-emerald-500/20 cursor-pointer disabled:opacity-40"
                  >
                    {assigningTemplate ? "发布中..." : `🚀 派发并发布 (${selectedMemberIdsForTemplate.length}人)`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── Club Group Workout Broadcast Modal (跑团合练/公共课一键派发) ── */}
        {showBroadcastModal && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <div className="bg-[#15151b] border border-purple-500/35 rounded-3xl p-6 max-w-lg w-full space-y-4 shadow-2xl">
              <div className="flex items-center justify-between border-b border-white/10 pb-3">
                <div>
                  <h3 className="text-base font-black text-white flex items-center gap-2">
                    📢 跑团公共合练课一键派发 ({coachCockpit?.summary?.total_students || 20}位队员)
                  </h3>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    将跑团统一合练（如周二交大间歇课、周日世纪公园长距离）一键同步写入全体队员的周课表，免去逐一修改20份计划的繁琐操作
                  </p>
                </div>
                <button
                  onClick={() => setShowBroadcastModal(false)}
                  className="p-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] text-zinc-400">快捷预设:</span>
                <button
                  onClick={() => {
                    setBcastDayIndex(1);
                    setBcastWorkoutType("interval");
                    setBcastTitle("交大合练：慢跑+身训+间歇速度课");
                    setBcastDistanceKm(12);
                    setBcastTargetPace("按A/B/C组配速");
                    setBcastDescription("慢跑热身4km + 臀腿核心身训2组 + 场地间歇速度训练");
                  }}
                  className="px-2.5 py-1 rounded-lg bg-purple-500/15 hover:bg-purple-500/25 text-purple-200 border border-purple-500/30 text-xs font-bold cursor-pointer"
                >
                  ⚡ 周二交大间歇+身训合练
                </button>
                <button
                  onClick={() => {
                    setBcastDayIndex(6);
                    setBcastWorkoutType("long");
                    setBcastTitle("跑团周末有氧长距离LSD合练");
                    setBcastDistanceKm(22);
                    setBcastTargetPace("E配速有氧巡航");
                    setBcastDescription("全团集体长距离有氧耐力课，按配速分组领跑，注意每5km补水补胶");
                  }}
                  className="px-2.5 py-1 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 text-orange-200 border border-orange-500/30 text-xs font-bold cursor-pointer"
                >
                  🏔️ 周日长距离LSD集体拉练
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="text-zinc-400 block mb-1">派发目标周</label>
                  <select
                    value={bcastWeekMode}
                    onChange={(e) => setBcastWeekMode(e.target.value as "current" | "next")}
                    className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-white outline-none focus:border-purple-400"
                  >
                    <option value="current">本周执行周</option>
                    <option value="next">下周 (W+1) 课表</option>
                  </select>
                </div>
                <div>
                  <label className="text-zinc-400 block mb-1">合练星期</label>
                  <select
                    value={bcastDayIndex}
                    onChange={(e) => setBcastDayIndex(Number(e.target.value))}
                    className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-white outline-none focus:border-purple-400"
                  >
                    {["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map((lbl, idx) => (
                      <option key={idx} value={idx}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-zinc-400 block mb-1">课表类型</label>
                  <select
                    value={bcastWorkoutType}
                    onChange={(e) => setBcastWorkoutType(e.target.value)}
                    className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-white outline-none focus:border-purple-400"
                  >
                    <option value="interval">间歇/速度合练</option>
                    <option value="tempo">乳酸阈节奏合练</option>
                    <option value="long">周末长距离合练</option>
                    <option value="easy">集体有氧慢跑</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="sm:col-span-2">
                  <label className="text-zinc-400 block mb-1">合练课表标题</label>
                  <input
                    type="text"
                    value={bcastTitle}
                    onChange={(e) => setBcastTitle(e.target.value)}
                    className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-white outline-none focus:border-purple-400"
                  />
                </div>
                <div>
                  <label className="text-zinc-400 block mb-1">总里程 (km)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={bcastDistanceKm}
                    onChange={(e) => setBcastDistanceKm(Number(e.target.value))}
                    className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-white font-mono outline-none focus:border-purple-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 text-xs">
                <div>
                  <label className="text-zinc-400 block mb-1">目标配速说明</label>
                  <input
                    type="text"
                    value={bcastTargetPace}
                    onChange={(e) => setBcastTargetPace(e.target.value)}
                    className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-white outline-none focus:border-purple-400"
                  />
                </div>
                <div>
                  <label className="text-zinc-400 block mb-1">合练具体内容与分组要求</label>
                  <textarea
                    rows={2}
                    value={bcastDescription}
                    onChange={(e) => setBcastDescription(e.target.value)}
                    className="w-full bg-black/50 border border-white/15 rounded-xl px-3 py-2 text-white outline-none focus:border-purple-400"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  onClick={() => setShowBroadcastModal(false)}
                  className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-300 text-xs font-bold cursor-pointer"
                >
                  取消
                </button>
                <button
                  onClick={handleBroadcastClubWorkout}
                  disabled={broadcastingWorkout}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-black shadow-lg cursor-pointer disabled:opacity-50"
                >
                  {broadcastingWorkout ? "同步派发中..." : "📢 一键同步至全团队员课表"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── Coach Student Deep Report Modal ── */}
        {selectedStudentForReport && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <div className="bg-[#151518] border border-white/10 rounded-3xl p-6 sm:p-8 max-w-3xl w-full max-h-[90vh] overflow-y-auto space-y-6 shadow-2xl relative">
              {/* Header */}
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <div className="flex items-center gap-4">
                  <img
                    src={selectedStudentForReport.avatar_url || "/defaults/default-avatar.svg"}
                    alt={selectedStudentForReport.display_name}
                    className="w-14 h-14 rounded-full object-cover border-2 border-purple-500/50"
                  />
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-xl font-black text-white">{selectedStudentForReport.display_name}</h3>
                      <span className="text-xs px-2 py-0.5 rounded font-bold bg-purple-500/20 text-purple-300">
                        {selectedStudentForReport.canova_phase || "基础准备期"}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 mt-1">
                      全马 PB: <strong className="text-white font-mono">{formatPb(selectedStudentForReport.marathon_pb)}</strong>
                      {" · "}
                      半马 PB: <strong className="text-white font-mono">{formatPb(selectedStudentForReport.half_pb)}</strong>
                      {selectedStudentForReport.height && selectedStudentForReport.weight && (
                        <>
                          {" · "}
                          身高体重: <strong className="text-zinc-300">{selectedStudentForReport.height}cm / {selectedStudentForReport.weight}kg</strong>
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setSelectedStudentForReport(null)}
                  className="p-2 text-zinc-400 hover:text-white bg-white/5 hover:bg-white/10 rounded-full transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* 1. 2026 全年 12 个月跑量规划梯队图 */}
              <div className="bg-[#101013] border border-white/5 rounded-2xl p-5">
                <div className="flex items-center justify-between mb-4">
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-purple-400" />
                    2026 全年跑量计划目标规划 (1~12月)
                  </h4>
                  <span className="text-xs text-zinc-400">
                    当前月份: <strong className="text-[#FC4C02]">{new Date().getMonth() + 1} 月</strong>
                  </span>
                </div>

                <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-12 gap-2 text-center">
                  {(selectedStudentForReport.monthly_targets || Array(12).fill(0)).map((t: number, idx: number) => {
                    const isCurrent = idx === new Date().getMonth();
                    return (
                      <div
                        key={idx}
                        className={`p-2.5 rounded-xl border transition ${
                          isCurrent
                            ? "bg-[#FC4C02]/15 border-[#FC4C02] text-white shadow-md shadow-[#FC4C02]/10"
                            : "bg-white/[0.02] border-white/5 text-zinc-400"
                        }`}
                      >
                        <span className={`text-[11px] block font-bold ${isCurrent ? "text-[#FC4C02]" : "text-zinc-500"}`}>
                          {idx + 1}月
                        </span>
                        <span className="text-xs font-mono font-black mt-1 block">
                          {t}
                          <span className="text-[9px] font-normal text-zinc-500 block">km</span>
                        </span>
                        {isCurrent && (
                          <span className="text-[9px] text-emerald-400 font-bold block mt-1">
                            进行中
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 2. 当月进度指标 */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="bg-[#101013] border border-white/5 rounded-2xl p-4 text-center">
                  <span className="text-[11px] text-zinc-500 block">本月目标</span>
                  <span className="text-lg font-black text-white font-mono mt-0.5 block">{selectedStudentForReport.target_km || 200} km</span>
                </div>
                <div className="bg-[#101013] border border-white/5 rounded-2xl p-4 text-center">
                  <span className="text-[11px] text-zinc-500 block">已完成跑量</span>
                  <span className="text-lg font-black text-emerald-400 font-mono mt-0.5 block">{selectedStudentForReport.month_km || 0} km</span>
                </div>
                <div className="bg-[#101013] border border-white/5 rounded-2xl p-4 text-center">
                  <span className="text-[11px] text-zinc-500 block">计划完成度</span>
                  <span className="text-lg font-black text-[#FC4C02] font-mono mt-0.5 block">{selectedStudentForReport.completion_rate || 0}%</span>
                </div>
                <div className="bg-[#101013] border border-white/5 rounded-2xl p-4 text-center">
                  <span className="text-[11px] text-zinc-500 block">建议日均跑量</span>
                  <span className="text-lg font-black text-blue-400 font-mono mt-0.5 block">{selectedStudentForReport.suggested_daily_km || 0} km</span>
                </div>
              </div>

              {/* 3. 生理状态与疲劳状况 */}
              <div className="bg-[#101013] border border-white/5 rounded-2xl p-5">
                <h4 className="text-sm font-bold text-white flex items-center gap-2 mb-4">
                  <Activity className="w-4 h-4 text-cyan-400" />
                  生理机能状态与训练负荷监控
                </h4>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-3 text-center">
                  <div className="bg-white/[0.02] border border-white/5 rounded-xl p-3">
                    <span className="text-[10px] text-zinc-500 block">CTL 体能储备</span>
                    <span className="text-sm font-black text-blue-400 font-mono mt-1 block">
                      {selectedStudentForReport.ctl > 0 ? selectedStudentForReport.ctl : "—"}
                    </span>
                  </div>
                  <div className="bg-white/[0.02] border border-white/5 rounded-xl p-3">
                    <span className="text-[10px] text-zinc-500 block">ATL 近期疲劳</span>
                    <span className="text-sm font-black text-purple-400 font-mono mt-1 block">
                      {selectedStudentForReport.atl > 0 ? selectedStudentForReport.atl : "—"}
                    </span>
                  </div>
                  <div className="bg-white/[0.02] border border-white/5 rounded-xl p-3">
                    <span className="text-[10px] text-zinc-500 block">TSB 竞技状况</span>
                    <span className={`text-sm font-black font-mono mt-1 block ${
                      selectedStudentForReport.ctl > 0 || selectedStudentForReport.atl > 0
                        ? (selectedStudentForReport.tsb >= 0 ? "text-emerald-400" : "text-amber-400")
                        : "text-zinc-500"
                    }`}>
                      {selectedStudentForReport.ctl > 0 || selectedStudentForReport.atl > 0 ? selectedStudentForReport.tsb : "—"}
                    </span>
                  </div>
                  <div className="bg-white/[0.02] border border-white/5 rounded-xl p-3">
                    <span className="text-[10px] text-zinc-500 block">静息心率</span>
                    <span className="text-sm font-black text-rose-400 font-mono mt-1 block">
                      {selectedStudentForReport.resting_heart_rate ? `${selectedStudentForReport.resting_heart_rate} bpm` : "—"}
                    </span>
                  </div>
                  <div className="bg-white/[0.02] border border-white/5 rounded-xl p-3">
                    <span className="text-[10px] text-zinc-500 block">夜间 HRV</span>
                    <span className="text-sm font-black text-cyan-400 font-mono mt-1 block">
                      {selectedStudentForReport.hrv_ms ? `${selectedStudentForReport.hrv_ms} ms` : "—"}
                    </span>
                  </div>
                  <div className="bg-white/[0.02] border border-white/5 rounded-xl p-3">
                    <span className="text-[10px] text-zinc-500 block">睡眠质量</span>
                    <span className="text-sm font-black text-emerald-400 font-mono mt-1 block">
                      {selectedStudentForReport.sleep_score ? `${selectedStudentForReport.sleep_score} 分` : "—"}
                    </span>
                  </div>
                </div>
              </div>

              {/* 4. 教练科学指导与 Canova 建议 */}
              <div className="bg-purple-950/20 border border-purple-500/30 rounded-2xl p-5">
                <div className="flex items-center gap-2 mb-2">
                  <Shield className="w-4 h-4 text-purple-400" />
                  <h4 className="text-sm font-bold text-purple-300">Canova 科学训练期与教练专属指导</h4>
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  {selectedStudentForReport.coach_diagnosis}
                </p>
              </div>

              {/* 5. 近期跑步记录明细 */}
              {selectedStudentForReport.recent_activities?.length > 0 && (
                <div className="bg-[#101013] border border-white/5 rounded-2xl p-5">
                  <h4 className="text-sm font-bold text-white flex items-center gap-2 mb-3">
                    <Flame className="w-4 h-4 text-amber-400" />
                    近期跑步与训练记录 (前 5 条)
                  </h4>
                  <div className="divide-y divide-white/5 text-xs">
                    {selectedStudentForReport.recent_activities.map((act: any, idx: number) => (
                      <div key={idx} className="py-2.5 flex items-center justify-between">
                        <div>
                          <span className="text-white font-bold block">{act.name}</span>
                          <span className="text-[10px] text-zinc-500">{act.start_time?.slice(0, 16).replace("T", " ")}</span>
                        </div>
                        <div className="text-right">
                          <span className="text-emerald-400 font-mono font-bold">{act.distance_km} km</span>
                          <span className="text-[10px] text-zinc-400 ml-2">({act.duration_mins} 分钟)</span>
                          {act.avg_hr && (
                            <span className="text-[10px] text-rose-400 ml-2">均心: {act.avg_hr}</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── TAB 4: 🏆 跑团挑战赛与活动 ── */}
        {activeTeamModule === "events" && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-black text-[var(--rgm-text)] flex items-center gap-2">
                  <Award className="w-5 h-5 text-[#FC4C02]" />
                  跑团约跑与月度挑战赛
                </h2>
                <p className="text-xs text-[var(--rgm-text-muted)] mt-0.5">支持发起本团线下约跑合练与月度里程挑战赛，全团一键报名与自动统计跑量</p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {activeManagedOrg && (
                  <button
                    onClick={() => openOrgEventsModalFor(activeManagedOrg)}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] text-[var(--rgm-text)] border border-[var(--rgm-border)] hover:border-[#FC4C02]/45 rounded-xl text-xs font-bold transition cursor-pointer"
                  >
                    🚩 发起大群跨跑团联合活动
                  </button>
                )}
                {(currentRole === "owner" || currentRole === "coach" || currentClub?.club_type === "race_squad") && (
                  <button
                    onClick={() => openCreateEventModal("group_run")}
                    className="flex items-center gap-1.5 px-4 py-2 bg-[#FC4C02] hover:bg-[#ea580c] text-white rounded-xl text-xs font-bold transition shadow-sm shadow-[#FC4C02]/25 self-start sm:self-auto cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    {currentClub?.club_type === "race_squad" && currentRole !== "owner" && currentRole !== "coach"
                      ? "发起赛前热身约跑"
                      : "发起线下约跑 / 挑战赛"}
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {events.map((evt) => (
                <div
                  key={evt.id}
                  className={`rgm-bento-card rounded-3xl p-6 sm:p-7 flex flex-col justify-between ${
                    evt.is_race_primary
                      ? "border-[#FC4C02]/50"
                      : evt.is_org_event
                      ? "border-[var(--rgm-amber-border)]"
                      : ""
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {evt.is_race_primary && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-black bg-[var(--rgm-brand-tint)] text-[var(--rgm-brand-text)] border border-[var(--rgm-brand-border)]">
                            🏁 赛事官方主会场
                          </span>
                        )}
                        {evt.open_scope === "open_public" && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-[var(--rgm-green-tint)] text-[var(--rgm-green-text)] border border-[var(--rgm-green-border)]">
                            🌐 不限跑团 · 开放约跑
                          </span>
                        )}
                        {evt.open_scope === "open_public" && evt.publish_to_plaza && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--rgm-card-2)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)]">
                            广场公开
                          </span>
                        )}
                        {evt.is_org_event && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-black bg-[var(--rgm-amber-tint)] text-[var(--rgm-amber-text)] border border-[var(--rgm-amber-border)]">
                            🏛️ 大群跨跑团联合
                          </span>
                        )}
                        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-[var(--rgm-card-2)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)]">
                          <Award className="w-3.5 h-3.5 text-[#FC4C02]" />
                          {evt.event_type === "group_run"
                            ? evt.is_org_event
                              ? "📍 线下联合约跑 / 合练"
                              : "🏃 线下约跑 / 合练"
                            : "🏆 里程挑战赛"}
                        </div>
                      </div>

                      {/* Edit / Delete actions (protect is_race_primary for super admin) */}
                      {(!evt.is_race_primary || user?.is_admin) &&
                        (currentRole === "owner" ||
                          currentRole === "coach" ||
                          (Boolean(user?.id) && (evt.creator_id === user.id || evt.created_by === user.id))) && (
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => handleOpenEditEvent(evt)}
                            className="px-2.5 py-1 bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] border border-[var(--rgm-border)] rounded-lg text-[11px] font-bold transition flex items-center gap-1"
                          >
                            <Edit2 className="w-3 h-3" /> 编辑
                          </button>
                          <button
                            onClick={() => handleDeleteEvent(evt.id)}
                            className="px-2.5 py-1 bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 rounded-lg text-[11px] font-bold transition flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" /> 删除
                          </button>
                        </div>
                      )}
                    </div>

                    <h3 className="text-xl font-black text-[var(--rgm-text)] mb-2">{evt.title}</h3>
                    {evt.event_type === "group_run" && (evt.meet_time || evt.location) && (
                      <div className="flex flex-wrap gap-3 text-xs text-[var(--rgm-text-2)] mb-2 font-medium">
                        {evt.meet_time && (
                          <span>
                            ⏰ 集合时间：<span className="text-[var(--rgm-text)] font-semibold">{evt.meet_time}</span>
                            {evt.is_personalized_schedule && (
                              <span className="ml-1 text-[10px] text-[var(--rgm-brand-text)]">(已按所选项目同步)</span>
                            )}
                          </span>
                        )}
                        {evt.location && (
                          <span>
                            📍 集合地点：<span className="text-[var(--rgm-text)] font-semibold">{evt.location}</span>
                          </span>
                        )}
                        {evt.pace_requirement && (
                          <span>
                            ⚡{" "}
                            {["trail", "relay"].includes(
                              String(evt.race_category || currentClub?.race_category || "").toLowerCase()
                            ) ||
                            (/组/.test(String(evt.pace_requirement)) && !/配速/.test(String(evt.pace_requirement)))
                              ? "赛事组别"
                              : "配速分组"}
                            ：<span className="text-[var(--rgm-text)] font-semibold">{evt.pace_requirement}</span>
                          </span>
                        )}
                      </div>
                    )}
                    <p className="text-xs text-[var(--rgm-text-2)] leading-relaxed mb-3 whitespace-pre-line">{evt.rules}</p>
                    {(evt.is_race_primary || currentClub?.club_type === "race_squad") && (
                      <div className="mb-3 px-3 py-2 rounded-xl bg-[var(--rgm-amber-tint)] border border-[var(--rgm-amber-border)] flex items-center justify-between gap-2 text-[11px] text-[var(--rgm-amber-text)]">
                        <span className="font-semibold">
                          ⚠️ 加入赛事约跑 ≠ 官方报名，请前往官方渠道完成正式报名
                        </span>
                        <button
                          type="button"
                          onClick={() => setSquadRegModalData(currentClub)}
                          className="shrink-0 px-2 py-0.5 rounded-lg bg-[var(--rgm-card)] hover:border-[#FC4C02]/45 border border-[var(--rgm-border)] text-[var(--rgm-text)] font-bold cursor-pointer transition"
                        >
                          官方报名入口 ›
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="pt-4 border-t border-[var(--rgm-border)] flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs text-[var(--rgm-text-muted)]">
                      目标里程: <strong className="text-[var(--rgm-text)] text-sm">{evt.target_km} km</strong>
                      {(evt.participant_count ?? evt.participants_count) != null && (
                        <span className="ml-3 text-[var(--rgm-text-muted)]">
                          已报名: <strong className="text-[#FC4C02]">{evt.participant_count ?? evt.participants_count} 人</strong>
                        </span>
                      )}
                    </span>
                    <div className="flex items-center gap-2">
                      {evt.event_type === "group_run" && (
                        <button
                          type="button"
                          disabled={togglingEventId === evt.id}
                          onClick={() => handleToggleEventJoin(evt)}
                          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-50 ${
                            evt.is_joined
                              ? "bg-[var(--rgm-card-2)] hover:bg-rose-500/15 text-emerald-500 hover:text-rose-500 border border-[var(--rgm-border)]"
                              : "bg-[#FC4C02] hover:bg-orange-500 text-white shadow-md shadow-[#FC4C02]/20"
                          }`}
                        >
                          {togglingEventId === evt.id
                            ? "处理中..."
                            : evt.is_joined
                            ? "✅ 已报名 · 请假取消"
                            : "🚀 立即报名"}
                        </button>
                      )}
                      <span className="text-xs text-emerald-400 font-bold">
                        {evt.is_org_event ? "🏛️ 跨团同步进行中" : "进行中"}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
                  </div>
                </div>
              </div>
            )}
          </>
          );
        })()}
      </main>
      )}

      {/* Grand Organization Real-Name Join Modal (大群体实名认证加入) */}
      {showOrgJoinModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-[#151518] border border-amber-500/30 rounded-3xl max-w-lg w-full p-6 sm:p-8 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <div className="flex items-center gap-2">
                <span className="text-xl">🏛️</span>
                <div>
                  <h3 className="text-lg font-black text-white">
                    加入大群体 · 戈友实名认证
                  </h3>
                  <span className="text-[10px] text-amber-400 font-semibold">凭专属邀请码认证</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowOrgJoinModal(false)}
                className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-zinc-400 hover:text-white transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Privacy Security Notice */}
            <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 space-y-1.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
                  <Shield className="w-4 h-4 text-amber-400" />
                  <span>个人隐私与数据安全保障</span>
                </div>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  AES-256 加密
                </span>
              </div>
              <p className="text-[11px] text-zinc-300 leading-relaxed">
                真实姓名、证件号、出生日期及手机号均在底层采用 AES-256 密文存储，非必要不暴露，仅用于戈赛资格核验与分组合规。普通跑友无法查看您的明文隐私，且支持随时一键彻底清除。
              </p>
            </div>

            <form onSubmit={handleOrgJoin} className="space-y-3.5 text-xs">
              {/* 专属邀请码 */}
              <div>
                <label className="text-zinc-400 block mb-1 font-semibold">
                  大群体专属邀请码 <span className="text-rose-400">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={orgInviteCode}
                  onChange={(e) => {
                    const nextCode = e.target.value.toUpperCase();
                    setOrgInviteCode(nextCode);
                    verifyOrgCodeAndLoadRules(nextCode);
                  }}
                  placeholder="输入邀请码后自动加载该大群准入字段要求"
                  className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2.5 text-white font-mono tracking-wider uppercase focus:outline-none focus:border-amber-500"
                />
              </div>

              {/* 真实姓名 */}
              {isJoinFieldVisible("real_name") && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-zinc-400 font-semibold flex items-center gap-1.5">
                    <span>
                      真实姓名{" "}
                      {isJoinFieldRequired("real_name") ? (
                        <span className="text-rose-400">*</span>
                      ) : (
                        <span className="text-zinc-500 font-normal">(选填)</span>
                      )}
                    </span>
                    <span className="text-[10px] text-emerald-400/80 bg-emerald-500/10 px-1.5 py-0.2 rounded border border-emerald-500/20">加密存储</span>
                  </label>
                  <span className="text-[11px] text-zinc-500">{showOrgRealName ? "明文" : "掩码"}</span>
                </div>
                <div className="relative flex items-center">
                  <input
                    type={showOrgRealName ? "text" : "password"}
                    required={isJoinFieldRequired("real_name")}
                    value={orgRealName}
                    onChange={(e) => setOrgRealName(e.target.value)}
                    placeholder="请填写真实姓名以便管理员核对"
                    className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2.5 pr-10 text-white focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowOrgRealName(!showOrgRealName)}
                    className="absolute right-2.5 text-zinc-400 hover:text-white transition p-1"
                  >
                    {showOrgRealName ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              )}

              {/* 生理性别 */}
              {isJoinFieldVisible("gender") && (
              <div>
                <label className="text-zinc-400 block mb-1 font-semibold">
                  生理性别{" "}
                  {isJoinFieldRequired("gender") ? (
                    <span className="text-rose-400">*</span>
                  ) : (
                    <span className="text-zinc-500 font-normal">(选填)</span>
                  )}
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setOrgGender("male")}
                    className={`py-2 rounded-xl font-bold transition flex items-center justify-center gap-1.5 ${
                      orgGender === "male"
                        ? "bg-blue-600 text-white shadow-md shadow-blue-600/20"
                        : "bg-[#1c1c20] text-zinc-400 border border-white/5 hover:border-white/20"
                    }`}
                  >
                    <span>🚹 男 (Male)</span>
                    {orgGender === "male" && <span>✓</span>}
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrgGender("female")}
                    className={`py-2 rounded-xl font-bold transition flex items-center justify-center gap-1.5 ${
                      orgGender === "female"
                        ? "bg-rose-600 text-white shadow-md shadow-rose-600/20"
                        : "bg-[#1c1c20] text-zinc-400 border border-white/5 hover:border-white/20"
                    }`}
                  >
                    <span>🚺 女 (Female)</span>
                    {orgGender === "female" && <span>✓</span>}
                  </button>
                </div>
              </div>
              )}

              {/* 出生日期 */}
              {isJoinFieldVisible("date_of_birth") && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-zinc-400 font-semibold flex items-center gap-1.5">
                    <span>
                      出生日期{" "}
                      {isJoinFieldRequired("date_of_birth") ? (
                        <span className="text-rose-400">*</span>
                      ) : (
                        <span className="text-zinc-500 font-normal">(选填)</span>
                      )}
                    </span>
                    <span className="text-[10px] text-emerald-400/80 bg-emerald-500/10 px-1.5 py-0.2 rounded border border-emerald-500/20">密文分级</span>
                  </label>
                </div>
                <div className="relative flex items-center">
                  {showOrgDob ? (
                    <input
                      type="date"
                      required={isJoinFieldRequired("date_of_birth")}
                      value={orgDob}
                      onChange={(e) => setOrgDob(e.target.value)}
                      className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2.5 pr-10 text-white focus:outline-none focus:border-amber-500"
                    />
                  ) : (
                    <input
                      type="password"
                      readOnly
                      value={orgDob ? "1990-01-01" : ""}
                      placeholder="点击右侧眼睛显示并选择出生日期"
                      onClick={() => setShowOrgDob(true)}
                      className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2.5 pr-10 text-white focus:outline-none focus:border-amber-500 cursor-pointer"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setShowOrgDob(!showOrgDob)}
                    className="absolute right-2.5 text-zinc-400 hover:text-white transition p-1"
                  >
                    {showOrgDob ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-[10px] text-zinc-500 mt-1">
                  仅用于生理体能评估与大组织分组核实，对外公开名册仅显示组别脱敏保护
                </p>
              </div>
              )}

              {/* 商学院项目与班级 */}
              {isJoinFieldVisible("class_name") && (
              <div className="space-y-2">
                <label className="text-zinc-400 block mb-1 font-semibold">
                  商学院项目与班级{" "}
                  {isJoinFieldRequired("class_name") ? (
                    <span className="text-rose-400">*</span>
                  ) : (
                    <span className="text-zinc-500 font-normal">(选填)</span>
                  )}
                </label>
                <div>
                  <span className="text-xs text-zinc-500 block mb-1.5">选择项目：</span>
                  <div className="flex flex-wrap gap-1.5">
                    {ORG_PROGRAM_OPTIONS.map((prog) => (
                      <button
                        key={prog}
                        type="button"
                        onClick={() => setOrgProgram(prog)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                          orgProgram === prog
                            ? "bg-amber-500 text-black shadow-md shadow-amber-500/20 font-bold"
                            : "bg-white/5 text-zinc-400 hover:text-white hover:bg-white/10 border border-white/5"
                        }`}
                      >
                        {prog}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="text-xs text-zinc-500 block mb-1.5">所在班级 / 届别 (自由输入)：</span>
                  <input
                    type="text"
                    required={isJoinFieldRequired("class_name")}
                    value={orgClassDetail}
                    onChange={(e) => setOrgClassDetail(e.target.value)}
                    placeholder="例如: 23春、21级、18班、2022秋"
                    className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-amber-500 text-sm"
                  />
                  {orgProgram && orgClassDetail && (
                    <p className="text-[11px] text-amber-400/80 mt-1">
                      组合显示预览：<span className="font-semibold text-amber-300">{orgProgram} {orgClassDetail}</span>
                    </p>
                  )}
                </div>
              </div>
              )}

              {/* 戈壁经历 */}
              {isJoinFieldVisible("gobi_experience") && (
              <div className="space-y-2">
                <label className="text-zinc-400 block mb-1 font-semibold flex items-center justify-between">
                  <span>
                    戈壁经历 (戈赛经验){" "}
                    {isJoinFieldRequired("gobi_experience") ? (
                      <span className="text-rose-400">*</span>
                    ) : (
                      <span className="text-zinc-500 font-normal">(选填)</span>
                    )}
                  </span>
                  <span className="text-[11px] text-zinc-500">新戈 / 戈1-戈21</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setOrgGobiType("new")}
                    className={`p-3 rounded-2xl border text-left transition flex items-center gap-2.5 ${
                      orgGobiType === "new"
                        ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300 shadow-lg shadow-emerald-500/10"
                        : "bg-white/5 border-white/5 text-zinc-400 hover:bg-white/10"
                    }`}
                  >
                    <span className="text-xl">🌱</span>
                    <div>
                      <div className="font-bold text-sm">新戈</div>
                      <div className="text-[10px] text-zinc-500">首次备赛，暂无往届经历</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrgGobiType("vet")}
                    className={`p-3 rounded-2xl border text-left transition flex items-center gap-2.5 ${
                      orgGobiType === "vet"
                        ? "bg-amber-500/15 border-amber-500/40 text-amber-300 shadow-lg shadow-amber-500/10"
                        : "bg-white/5 border-white/5 text-zinc-400 hover:bg-white/10"
                    }`}
                  >
                    <span className="text-xl">🏅</span>
                    <div>
                      <div className="font-bold text-sm">往届戈友</div>
                      <div className="text-[10px] text-zinc-500">参加过戈1至戈21</div>
                    </div>
                  </button>
                </div>

                {orgGobiType === "vet" && (
                  <div className="p-3 bg-black/40 border border-white/10 rounded-2xl space-y-2.5 mt-2">
                    <div>
                      <span className="text-xs text-zinc-400 block mb-1.5">参加届数 (戈1 ~ 戈21)：</span>
                      <select
                        value={orgGobiEdition}
                        onChange={(e) => setOrgGobiEdition(e.target.value)}
                        className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-amber-500"
                      >
                        {GOBI_EDITIONS.map((ed) => (
                          <option key={ed} value={ed}>
                            {ed}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <span className="text-xs text-zinc-400 block mb-1.5">参赛组别：</span>
                      <div className="flex gap-2">
                        {GOBI_GROUPS.map((grp) => (
                          <button
                            key={grp}
                            type="button"
                            onClick={() => setOrgGobiGroup(grp)}
                            className={`flex-1 py-1.5 rounded-xl text-xs font-bold transition ${
                              orgGobiGroup === grp
                                ? "bg-amber-500 text-black font-extrabold shadow-md shadow-amber-500/20"
                                : "bg-white/5 text-zinc-400 hover:text-white border border-white/5"
                            }`}
                          >
                            {grp}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="pt-1 text-[11px] text-amber-300 flex items-center gap-1.5">
                      <span>经历标识：</span>
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 font-bold border border-amber-500/30">
                        🏅 {orgGobiEdition} {orgGobiGroup}
                      </span>
                    </div>
                  </div>
                )}
              </div>
              )}

              {/* 身份证号码 */}
              {isJoinFieldVisible("id_card") && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-zinc-400 font-semibold flex items-center gap-1.5">
                    <span>
                      身份证号码{" "}
                      {isJoinFieldRequired("id_card") ? (
                        <span className="text-rose-400">*</span>
                      ) : (
                        <span className="text-zinc-500 font-normal">(选填)</span>
                      )}
                    </span>
                    <span className="text-[10px] text-emerald-400/80 bg-emerald-500/10 px-1.5 py-0.2 rounded border border-emerald-500/20">非必要不暴露</span>
                  </label>
                  <span className="text-[11px] text-zinc-500">{showOrgIdCard ? "明文" : "掩码"}</span>
                </div>
                <div className="relative flex items-center">
                  <input
                    type={showOrgIdCard ? "text" : "password"}
                    required={isJoinFieldRequired("id_card")}
                    maxLength={18}
                    value={orgIdCard}
                    onChange={(e) => setOrgIdCard(e.target.value)}
                    placeholder="用于赛事保险投保与参赛资格核验"
                    className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2.5 pr-10 text-white focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowOrgIdCard(!showOrgIdCard)}
                    className="absolute right-2.5 text-zinc-400 hover:text-white transition p-1"
                  >
                    {showOrgIdCard ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              )}

              {/* 护照号码 */}
              {isJoinFieldVisible("passport_number") && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-zinc-400 font-semibold flex items-center gap-1.5">
                    <span>
                      护照号码{" "}
                      {isJoinFieldRequired("passport_number") ? (
                        <span className="text-rose-400">*</span>
                      ) : (
                        <span className="text-zinc-500 font-normal">(选填)</span>
                      )}
                    </span>
                    <span className="text-[10px] text-emerald-400/80 bg-emerald-500/10 px-1.5 py-0.2 rounded border border-emerald-500/20">加密存储</span>
                  </label>
                  <span className="text-[11px] text-zinc-500">{showOrgPassport ? "明文" : "掩码"}</span>
                </div>
                <div className="relative flex items-center">
                  <input
                    type={showOrgPassport ? "text" : "password"}
                    required={isJoinFieldRequired("passport_number")}
                    maxLength={20}
                    value={orgPassport}
                    onChange={(e) => setOrgPassport(e.target.value)}
                    placeholder="海外赛事或外籍跑友填报（如 E12345678）"
                    className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2.5 pr-10 text-white focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowOrgPassport(!showOrgPassport)}
                    className="absolute right-2.5 text-zinc-400 hover:text-white transition p-1"
                  >
                    {showOrgPassport ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              )}

              {/* 联系手机 */}
              {isJoinFieldVisible("phone") && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-zinc-400 font-semibold flex items-center gap-1.5">
                    <span>
                      联系手机{" "}
                      {isJoinFieldRequired("phone") ? (
                        <span className="text-rose-400">*</span>
                      ) : (
                        <span className="text-zinc-500 font-normal">(选填)</span>
                      )}
                    </span>
                    <span className="text-[10px] text-emerald-400/80 bg-emerald-500/10 px-1.5 py-0.2 rounded border border-emerald-500/20">保密</span>
                  </label>
                  <span className="text-[11px] text-zinc-500">{showOrgPhone ? "明文" : "掩码"}</span>
                </div>
                <div className="relative flex items-center">
                  <input
                    type={showOrgPhone ? "tel" : "password"}
                    required={isJoinFieldRequired("phone")}
                    maxLength={11}
                    value={orgPhone}
                    onChange={(e) => setOrgPhone(e.target.value)}
                    placeholder="便于紧急联络与赛事活动通知"
                    className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2.5 pr-10 text-white focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowOrgPhone(!showOrgPhone)}
                    className="absolute right-2.5 text-zinc-400 hover:text-white transition p-1"
                  >
                    {showOrgPhone ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              )}

              {/* 紧急联系人及电话 */}
              {isJoinFieldVisible("emergency_contact") && (
              <div>
                <label className="text-zinc-400 block mb-1 font-semibold">
                  紧急联系人及电话{" "}
                  {isJoinFieldRequired("emergency_contact") ? (
                    <span className="text-rose-400">*</span>
                  ) : (
                    <span className="text-zinc-500 font-normal">(选填)</span>
                  )}
                </label>
                <input
                  type="text"
                  required={isJoinFieldRequired("emergency_contact")}
                  value={orgEmergencyContact}
                  onChange={(e) => setOrgEmergencyContact(e.target.value)}
                  placeholder="例如：张三 13800000000"
                  className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-amber-500"
                />
              </div>
              )}

              {/* 队服尺码 & 跑鞋尺码 */}
              {(isJoinFieldVisible("clothing_size") || isJoinFieldVisible("shoe_size")) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {isJoinFieldVisible("clothing_size") && (
                <div>
                  <label className="text-zinc-400 block mb-1 font-semibold">
                    队服尺码{" "}
                    {isJoinFieldRequired("clothing_size") ? (
                      <span className="text-rose-400">*</span>
                    ) : (
                      <span className="text-zinc-500 font-normal">(选填)</span>
                    )}
                  </label>
                  <select
                    required={isJoinFieldRequired("clothing_size")}
                    value={orgClothingSize}
                    onChange={(e) => setOrgClothingSize(e.target.value)}
                    className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3 py-2.5 text-white focus:outline-none focus:border-amber-500"
                  >
                    <option value="">请选择尺码</option>
                    {["XS", "S", "M", "L", "XL", "2XL", "3XL"].map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                )}
                {isJoinFieldVisible("shoe_size") && (
                <div>
                  <label className="text-zinc-400 block mb-1 font-semibold">
                    跑鞋尺码 (EUR){" "}
                    {isJoinFieldRequired("shoe_size") ? (
                      <span className="text-rose-400">*</span>
                    ) : (
                      <span className="text-zinc-500 font-normal">(选填)</span>
                    )}
                  </label>
                  <select
                    required={isJoinFieldRequired("shoe_size")}
                    value={orgShoeSize}
                    onChange={(e) => setOrgShoeSize(e.target.value)}
                    className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3 py-2.5 text-white focus:outline-none focus:border-amber-500"
                  >
                    <option value="">请选择鞋码</option>
                    {["36", "37", "38", "39", "40", "41", "42", "42.5", "43", "44", "45"].map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                )}
              </div>
              )}

              {/* 全马 PB */}
              {isJoinFieldVisible("marathon_pb") && (
              <div>
                <label className="text-zinc-400 block mb-1 font-semibold">
                  全马 PB 成绩{" "}
                  {isJoinFieldRequired("marathon_pb") ? (
                    <span className="text-rose-400">*</span>
                  ) : (
                    <span className="text-zinc-500 font-normal">(选填)</span>
                  )}
                </label>
                <input
                  type="text"
                  required={isJoinFieldRequired("marathon_pb")}
                  value={orgMarathonPb}
                  onChange={(e) => setOrgMarathonPb(e.target.value)}
                  placeholder="例如：3:25:00"
                  className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-amber-500"
                />
              </div>
              )}

              {/* 健康状况声明 */}
              {isJoinFieldVisible("health_declaration") && (
              <div>
                <label className="text-zinc-400 block mb-1 font-semibold">
                  健康状况声明{" "}
                  {isJoinFieldRequired("health_declaration") ? (
                    <span className="text-rose-400">*</span>
                  ) : (
                    <span className="text-zinc-500 font-normal">(选填)</span>
                  )}
                </label>
                <button
                  type="button"
                  onClick={() => setOrgHealthChecked(!orgHealthChecked)}
                  className={`w-full p-3 rounded-2xl border text-left transition flex items-start gap-2.5 ${
                    orgHealthChecked
                      ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-200"
                      : "bg-[#1c1c20] border-white/10 text-zinc-400"
                  }`}
                >
                  <span className="text-base">{orgHealthChecked ? "✅" : "⬜"}</span>
                  <span className="text-[11px] leading-relaxed">
                    本人确认身体健康，无不适合高强度耐力跑步的疾病，自愿参加大群与分队训练活动。
                  </span>
                </button>
              </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowOrgJoinModal(false)}
                  className="flex-1 py-3 bg-white/5 hover:bg-white/10 border border-white/10 text-white rounded-2xl text-xs font-bold transition"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={orgJoining}
                  className="flex-1 py-3 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-black font-black rounded-2xl text-xs transition shadow-lg shadow-amber-500/20 flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {orgJoining ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-black" />
                      <span>正在认证加入...</span>
                    </>
                  ) : (
                    <span>立即提交实名认证</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── 大群主理人 / 管理员：大群基本设定与入会规则弹窗 ── */}
      {showOrgSettingsModal && activeManagedOrg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-[#151518] border border-amber-500/35 rounded-3xl max-w-lg w-full p-6 sm:p-8 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <div>
                <h3 className="text-lg font-black text-white">
                  ⚙️ 【{activeManagedOrg.name}】大群设定与入会规则
                </h3>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  大群主理人与管理员可直接维护大群基本资料、自由/凭码入会模式及专属邀请码
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOrgSettingsModal(false)}
                className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-zinc-400 hover:text-white transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveOrgSettings} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="text-zinc-400 block mb-1 font-semibold">大群名称 *</label>
                  <input
                    type="text"
                    required
                    value={editOrgName}
                    onChange={(e) => setEditOrgName(e.target.value)}
                    className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="text-zinc-400 block mb-1 font-semibold">所在城市</label>
                  <input
                    type="text"
                    value={editOrgCity}
                    onChange={(e) => setEditOrgCity(e.target.value)}
                    className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div>
                <label className="text-zinc-400 block mb-1 font-semibold">大群简介</label>
                <textarea
                  rows={2}
                  value={editOrgDesc}
                  onChange={(e) => setEditOrgDesc(e.target.value)}
                  placeholder="介绍大群体背景、参赛口号与训练文化..."
                  className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="space-y-2">
                <label className="text-zinc-400 block font-semibold">大群入会规则</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setEditOrgJoinMode("free")}
                    className={`p-3 rounded-2xl border text-left transition ${
                      editOrgJoinMode === "free"
                        ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                        : "bg-white/5 border-white/10 text-zinc-400 hover:text-white"
                    }`}
                  >
                    <div className="font-bold text-xs">🟢 自由入会（免邀请码）</div>
                    <div className="text-[10px] text-zinc-400 mt-0.5">跑友无需输入邀请码即可提交大群资料</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditOrgJoinMode("invite")}
                    className={`p-3 rounded-2xl border text-left transition ${
                      editOrgJoinMode === "invite"
                        ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                        : "bg-white/5 border-white/10 text-zinc-400 hover:text-white"
                    }`}
                  >
                    <div className="font-bold text-xs">🔒 凭专属邀请码入会</div>
                    <div className="text-[10px] text-zinc-400 mt-0.5">需持有专属邀请码或群成员分享链接</div>
                  </button>
                </div>
              </div>

              <div>
                <label className="text-zinc-400 block mb-1 font-semibold">大群专属邀请码 (3-20位字母/数字)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={20}
                    value={editOrgInviteCode}
                    onChange={(e) => setEditOrgInviteCode(e.target.value.toUpperCase())}
                    placeholder="例如 FDGOBI"
                    className="flex-1 bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2.5 text-white font-mono tracking-wider uppercase focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
                      let res = "";
                      for (let i = 0; i < 6; i++) res += chars.charAt(Math.floor(Math.random() * chars.length));
                      setEditOrgInviteCode(res);
                    }}
                    className="px-3 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-zinc-200 font-bold"
                  >
                    🎲 随机
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (editOrgInviteCode) {
                        navigator.clipboard.writeText(editOrgInviteCode);
                        showToast(`已复制邀请码：${editOrgInviteCode}`);
                      }
                    }}
                    className="px-3 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-bold"
                  >
                    📋 复制
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-white/10 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-zinc-300 font-bold">🏅 大群官方跑团设定</label>
                  <span className="text-[10px] text-zinc-400">仅官方跑团参与大群 PK；群员须设官方团为主跑团</span>
                </div>
                {orgSettingsSubClubs.length === 0 ? (
                  <div className="p-3 rounded-xl bg-white/5 text-zinc-500 text-center">
                    当前大群暂无下属分跑团
                  </div>
                ) : (
                  <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                    {orgSettingsSubClubs.map((sc: any) => (
                      <div
                        key={sc.id}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[#1c1c20] border border-white/10"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-white truncate">
                            {sc.is_org_official ? "🏅 " : ""}{sc.name}
                          </div>
                          <div className="text-[10px] text-zinc-400">
                            {sc.city || "上海"} · {sc.member_count || 0} 人
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={togglingOfficialClubId === sc.id}
                          onClick={() => handleToggleOrgOfficialClub(activeManagedOrg.id, sc.id, !sc.is_org_official)}
                          className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition cursor-pointer shrink-0 disabled:opacity-50 ${
                            sc.is_org_official
                              ? "bg-[#FC4C02]/20 text-[#FF7843] border border-[#FC4C02]/45 hover:bg-[#FC4C02]/30"
                              : "bg-white/5 text-zinc-300 border border-white/15 hover:bg-white/10"
                          }`}
                        >
                          {togglingOfficialClubId === sc.id
                            ? "处理中..."
                            : sc.is_org_official
                            ? "🏅 已设为官方 (取消)"
                            : "+ 设为官方跑团"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowOrgSettingsModal(false)}
                  className="flex-1 py-3 bg-white/5 hover:bg-white/10 text-zinc-300 rounded-2xl text-xs font-bold transition"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={savingOrgSettings}
                  className="flex-1 py-3 bg-amber-500 hover:bg-amber-400 text-black rounded-2xl text-xs font-black transition shadow-lg shadow-amber-500/20 disabled:opacity-50"
                >
                  {savingOrgSettings ? "正在保存..." : "保存大群设定"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── 大群主理人 / 管理员：大群准入信息字段配置弹窗（必填 / 选填 / 不显示） ── */}
      {showOrgFieldRulesModal && activeManagedOrg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-[#151518] border border-purple-500/35 rounded-3xl max-w-2xl w-full p-6 sm:p-8 shadow-2xl flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between pb-3 border-b border-white/10 mb-3">
              <div>
                <h3 className="text-lg font-black text-white">
                  🛡️ 【{activeManagedOrg.name}】大群准入信息配置
                </h3>
                <p className="text-[11px] text-purple-300 mt-0.5">
                  逐个字段设为【必填】、【选填】或【不显示】（设为“不显示”后将在入群表单中隐藏且不纳入考核）
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOrgFieldRulesModal(false)}
                className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-zinc-400 hover:text-white transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {loadingOrgFieldRules ? (
                <div className="py-12 text-center text-xs text-zinc-400">正在加载准入规则...</div>
              ) : (
                orgFieldRules.map((rule: any, idx: number) => {
                  const ruleMode: "required" | "optional" | "hidden" =
                    rule.mode === "hidden" || rule.hidden
                      ? "hidden"
                      : rule.mode === "required" || rule.required
                      ? "required"
                      : "optional";
                  const setRuleMode = (nextMode: "required" | "optional" | "hidden") => {
                    setOrgFieldRules((prev) =>
                      prev.map((r, i) =>
                        i === idx
                          ? {
                              ...r,
                              mode: nextMode,
                              required: nextMode === "required",
                              hidden: nextMode === "hidden",
                            }
                          : r
                      )
                    );
                  };
                  return (
                    <div
                      key={rule.field || rule.field_key || idx}
                      className={`flex items-center justify-between gap-3 p-3.5 rounded-2xl border transition ${
                        ruleMode === "required"
                          ? "bg-purple-500/[0.06] border-purple-500/35"
                          : ruleMode === "hidden"
                          ? "bg-black/40 border-white/5 opacity-60"
                          : "bg-white/[0.02] border-white/10"
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`font-bold text-sm ${ruleMode === "hidden" ? "text-zinc-500 line-through" : "text-white"}`}>
                            {idx + 1}. {rule.label}
                          </span>
                          {ruleMode === "required" ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                              必填
                            </span>
                          ) : ruleMode === "hidden" ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-zinc-800 text-zinc-500">
                              不显示
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/15 text-emerald-300">
                              选填
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center bg-black/50 border border-white/10 rounded-xl p-1 shrink-0 gap-1">
                        <button
                          type="button"
                          onClick={() => setRuleMode("required")}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition ${
                            ruleMode === "required"
                              ? "bg-[#FC4C02] text-white shadow"
                              : "text-zinc-400 hover:text-white"
                          }`}
                        >
                          必填
                        </button>
                        <button
                          type="button"
                          onClick={() => setRuleMode("optional")}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition ${
                            ruleMode === "optional"
                              ? "bg-emerald-600 text-white shadow"
                              : "text-zinc-400 hover:text-white"
                          }`}
                        >
                          选填
                        </button>
                        <button
                          type="button"
                          onClick={() => setRuleMode("hidden")}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition ${
                            ruleMode === "hidden"
                              ? "bg-zinc-700 text-zinc-200 shadow"
                              : "text-zinc-500 hover:text-zinc-300"
                          }`}
                        >
                          不显示
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="pt-4 mt-4 border-t border-white/10 flex items-center justify-between flex-wrap gap-3">
              <div className="flex items-center gap-3 text-xs text-zinc-400">
                <span>
                  必填:{" "}
                  <strong className="text-[#FC4C02]">
                    {orgFieldRules.filter((r) => !(r.mode === "hidden" || r.hidden) && (r.mode === "required" || r.required)).length}
                  </strong>
                </span>
                <span>
                  选填:{" "}
                  <strong className="text-emerald-400">
                    {orgFieldRules.filter((r) => !(r.mode === "hidden" || r.hidden) && !(r.mode === "required" || r.required)).length}
                  </strong>
                </span>
                <span>
                  不显示:{" "}
                  <strong className="text-zinc-500">
                    {orgFieldRules.filter((r) => r.mode === "hidden" || r.hidden).length}
                  </strong>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowOrgFieldRulesModal(false)}
                  className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-300 text-xs font-bold transition"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={savingOrgFieldRules || loadingOrgFieldRules}
                  onClick={handleSaveOrgFieldRules}
                  className="px-5 py-2 rounded-xl bg-[#FC4C02] hover:bg-[#ff6426] text-white text-xs font-bold transition shadow-lg shadow-[#FC4C02]/25 disabled:opacity-50"
                >
                  {savingOrgFieldRules ? "正在保存..." : "保存准入规则"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── 大群主理人 / 管理员：大群戈友花名册与审核弹窗 ── */}
      {showOrgRosterModal && activeManagedOrg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-[#151518] border border-amber-500/35 rounded-3xl max-w-3xl w-full p-6 sm:p-8 shadow-2xl flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between pb-3 border-b border-white/10 mb-3">
              <div>
                <h3 className="text-lg font-black text-white">
                  👥 【{activeManagedOrg.name}】大群花名册与资料审核 ({orgRosterMembers.length}人)
                </h3>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  核对成员实名与班级信息并点击【核对通过】；大群主理人可委派或撤销大群管理员
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOrgRosterModal(false)}
                className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-zinc-400 hover:text-white transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 mb-3">
              <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                {[
                  {
                    id: "all" as const,
                    label: `全部 (${orgRosterMembers.length})`,
                  },
                  {
                    id: "pending" as const,
                    label: `待审核 (${orgRosterMembers.filter((m) => m.status !== "confirmed").length})`,
                  },
                  {
                    id: "confirmed" as const,
                    label: `已认证 (${orgRosterMembers.filter((m) => m.status === "confirmed").length})`,
                  },
                ].map((tab) => {
                  const active = orgRosterStatusFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setOrgRosterStatusFilter(tab.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                        active
                          ? "bg-[#FC4C02] text-white shadow-sm"
                          : "bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white border border-white/10"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <input
                type="text"
                value={orgRosterSearch}
                onChange={(e) => setOrgRosterSearch(e.target.value)}
                placeholder="搜索姓名、班级或戈壁经历..."
                className="flex-1 bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-[#FC4C02]"
              />
            </div>

            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {loadingOrgRoster ? (
                <div className="py-12 text-center text-xs text-zinc-400">正在加载大群花名册...</div>
              ) : (
                orgRosterMembers
                  .filter((m) => {
                    if (orgRosterStatusFilter === "pending") return m.status !== "confirmed";
                    if (orgRosterStatusFilter === "confirmed") return m.status === "confirmed";
                    return true;
                  })
                  .filter((m) => {
                    const q = orgRosterSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      (m.real_name || "").toLowerCase().includes(q) ||
                      (m.display_name || "").toLowerCase().includes(q) ||
                      (m.class_name || "").toLowerCase().includes(q) ||
                      (m.gobi_experience || "").toLowerCase().includes(q)
                    );
                  })
                  .map((m) => {
                    const isManagedOrgOwner =
                      activeManagedOrg.role === "owner" || activeManagedOrg.owner_id === user?.id;
                    return (
                      <div
                        key={m.user_id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl bg-white/[0.02] border border-white/10"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-white text-sm">
                              {m.real_name || m.display_name || m.user_id}
                            </span>
                            {m.role === "owner" && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                                👑 主理人
                              </span>
                            )}
                            {m.role === "admin" && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/20 text-sky-300 border border-sky-500/30">
                                🛡️ 管理员
                              </span>
                            )}
                            <span className="px-2 py-0.5 rounded-full text-[10px] bg-white/10 text-zinc-300">
                              {m.class_name || "未填班级"}
                            </span>
                            {m.gobi_experience && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] bg-emerald-500/15 text-emerald-300">
                                {m.gobi_experience}
                              </span>
                            )}
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                m.status === "confirmed"
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : m.status === "pending"
                                  ? "bg-amber-500/20 text-amber-300"
                                  : "bg-rose-500/20 text-rose-300"
                              }`}
                            >
                              {m.status === "confirmed" ? "✓ 已认证" : m.status === "pending" ? "⏳ 待审核" : "⚠️ 资料待补"}
                            </span>
                          </div>
                          {m.missing_required_fields && m.missing_required_fields.length > 0 && (
                            <div className="text-[11px] text-rose-400">
                              尚缺必填：{m.missing_required_fields.join("、")}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {m.status !== "confirmed" && (
                            <button
                              type="button"
                              disabled={orgConfirmingUid === m.user_id}
                              onClick={() => handleOrgConfirmMember(m.user_id)}
                              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition disabled:opacity-50"
                            >
                              ✓ 核对通过
                            </button>
                          )}
                          {isManagedOrgOwner && m.role !== "owner" && (
                            <button
                              type="button"
                              disabled={orgUpdatingRoleUid === m.user_id}
                              onClick={() =>
                                handleOrgToggleMemberRole(m.user_id, m.role === "admin" ? "member" : "admin")
                              }
                              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-zinc-200 text-xs font-bold transition disabled:opacity-50"
                            >
                              {m.role === "admin" ? "撤销管理员" : "委派管理员"}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Grand Organization Periodic Report & Sub-Club PK Leaderboard Modal (大群全域跑量报表与分团 PK 榜) */}
      {showOrgReportModal && activeManagedOrg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto">
          <div className="bg-[#141418] border border-emerald-500/35 rounded-3xl max-w-6xl w-full p-5 sm:p-7 shadow-2xl space-y-5 my-6 max-h-[92vh] flex flex-col">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-4 shrink-0">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/35">
                    📊 大群全域跑量中台
                  </span>
                  <h3 className="text-lg sm:text-xl font-black text-white">
                    【{orgReportData?.org_name || activeManagedOrg.name}】分跑团 PK 榜与全员跑量透视
                  </h3>
                  {orgReportData?.period_label && (
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                      {orgReportData.period_label} ({orgReportData.start_date} ~ {orgReportData.end_date})
                    </span>
                  )}
                </div>
                <p className="text-xs text-zinc-400 mt-1">
                  自动跨分跑团按 UserID 去重汇总大群总跑量，支持下属各分跑团横向 PK（人均/总跑量/出勤/达标率）、跨团人员透视与游离群员一键分团调配
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {orgReportData?.wechat_summary_text && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(orgReportData.wechat_summary_text);
                      setCopiedOrgReportText(true);
                      setTimeout(() => setCopiedOrgReportText(false), 2000);
                    }}
                    className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black transition cursor-pointer"
                  >
                    {copiedOrgReportText ? "✓ 已复制大群战报" : "📋 一键复制微信大群战报"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleExportOrgReportCsv}
                  disabled={!orgReportData?.member_rankings?.length}
                  className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold border border-white/15 transition cursor-pointer disabled:opacity-40"
                >
                  📥 导出全员明细 CSV
                </button>
                <button
                  type="button"
                  onClick={() => setShowOrgReportModal(false)}
                  className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Period & Trail Mode Toolbar */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                {[
                  { label: "📅 本周", type: "week" as const, offset: 0 },
                  { label: "⏪ 上周", type: "week" as const, offset: -1 },
                  { label: "🗓️ 本月", type: "month" as const, offset: 0 },
                  { label: "⏮️ 上月", type: "month" as const, offset: -1 },
                ].map((p) => {
                  const active = orgReportPeriodType === p.type && orgReportPeriodOffset === p.offset;
                  return (
                    <button
                      key={`${p.type}_${p.offset}`}
                      type="button"
                      onClick={() => {
                        setOrgReportPeriodType(p.type);
                        setOrgReportPeriodOffset(p.offset);
                        fetchOrgReport(activeManagedOrg.id, p.type, p.offset, orgReportTrailMode);
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                        active
                          ? "bg-emerald-500 text-black font-black shadow-md shadow-emerald-500/20"
                          : "bg-white/5 text-zinc-300 hover:bg-white/10 border border-white/10"
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 flex-wrap text-xs">
                <span className="text-zinc-400 font-semibold">⛰️ 越野跑计入规则：</span>
                {[
                  { id: "exclude_pace" as const, label: "计入跑量·不拉低配速" },
                  { id: "include" as const, label: "跑量与配速均计入" },
                  { id: "exclude_all" as const, label: "仅统计路跑" },
                ].map((tm) => (
                  <button
                    key={tm.id}
                    type="button"
                    onClick={() => {
                      setOrgReportTrailMode(tm.id);
                      fetchOrgReport(activeManagedOrg.id, orgReportPeriodType, orgReportPeriodOffset, tm.id);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                      orgReportTrailMode === tm.id
                        ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                        : "bg-white/5 text-zinc-400 hover:text-white"
                    }`}
                  >
                    {tm.label}
                  </button>
                ))}
                <span className="text-[11px] text-amber-300/90 ml-1">
                  💡 除包含外，另同步剔除配速慢于 9&apos;00&quot;/km 记录；PK榜仅含各分团主跑团成员
                </span>
              </div>
            </div>

            {loadingOrgReport ? (
              <div className="flex-1 flex items-center justify-center py-16 text-zinc-400 text-sm gap-2">
                <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
                <span>正在汇总大群下属各分跑团与全员跑量数据...</span>
              </div>
            ) : orgReportData ? (
              <div className="flex-1 min-h-0 overflow-y-auto space-y-5 pr-1">
                {/* 4 KPI Summary Cards */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="bg-[#18181c] border border-emerald-500/25 rounded-2xl p-4">
                    <div className="text-[11px] text-emerald-400 font-bold">🏃 全群去重总跑量 / 人均</div>
                    <div className="text-2xl font-black text-white mt-1 font-mono">
                      {orgReportData.summary?.total_distance_km ?? 0}{" "}
                      <span className="text-xs text-zinc-400 font-sans">km</span>
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-1">
                      全群人均 <strong className="text-emerald-300 font-mono">{orgReportData.summary?.avg_distance_km ?? 0} km</strong> · 共{" "}
                      {orgReportData.summary?.total_runs ?? 0} 次打卡
                    </div>
                  </div>

                  <div className="bg-[#18181c] border border-amber-500/25 rounded-2xl p-4">
                    <div className="text-[11px] text-amber-400 font-bold">🏟️ 下属分跑团 / 人员归属</div>
                    <div className="text-2xl font-black text-white mt-1 font-mono">
                      {orgReportData.summary?.sub_clubs_count ?? 0}{" "}
                      <span className="text-xs text-zinc-400 font-sans">个分团</span>
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-1">
                      大群共 <strong className="text-white">{orgReportData.summary?.total_members ?? 0}</strong> 人 · 未入分团{" "}
                      <strong className="text-rose-400">{orgReportData.summary?.unaffiliated_count ?? 0}</strong> 人
                    </div>
                  </div>

                  <div className="bg-[#18181c] border border-cyan-500/25 rounded-2xl p-4">
                    <div className="text-[11px] text-cyan-400 font-bold">🔥 全群出勤率 / 达标率</div>
                    <div className="text-2xl font-black text-white mt-1 font-mono">
                      {orgReportData.summary?.attendance_rate ?? 0}%{" "}
                      <span className="text-xs text-zinc-400 font-sans">
                        ({orgReportData.summary?.active_members ?? 0}人出勤)
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-1">
                      周期达标({orgReportData.summary?.target_km_threshold ?? 30}km+)：
                      <strong className="text-cyan-300">
                        {orgReportData.summary?.achieved_count ?? 0}人 ({orgReportData.summary?.achievement_rate ?? 0}%)
                      </strong>
                    </div>
                  </div>

                  <div className="bg-[#18181c] border border-purple-500/25 rounded-2xl p-4">
                    <div className="text-[11px] text-purple-400 font-bold">🏅 长距离 LSD 与手表绑定</div>
                    <div className="text-2xl font-black text-white mt-1 font-mono">
                      {orgReportData.summary?.lsd_15k_count ?? 0}{" "}
                      <span className="text-xs text-zinc-400 font-sans">次 15k+</span>
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-1">
                      25k+ 拉练 <strong className="text-purple-300">{orgReportData.summary?.lsd_25k_count ?? 0}</strong> 次 · 手表绑定{" "}
                      <strong className="text-emerald-300">{orgReportData.summary?.watch_bound_rate ?? 0}%</strong>
                    </div>
                  </div>
                </div>

                {/* Sub-navigation Tabs */}
                <div className="flex items-center justify-between gap-2 flex-wrap border-b border-white/10 pb-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    {[
                      {
                        id: "clubs_pk" as const,
                        label: `🏆 下属分跑团横向 PK 榜 (${orgReportData.sub_club_rankings?.length || 0})`,
                      },
                      {
                        id: "members" as const,
                        label: `👥 跨跑团全员跑量透视表 (${orgReportData.member_rankings?.length || 0})`,
                      },
                      {
                        id: "unaffiliated" as const,
                        label: `⚠️ 未入分跑团游离群员调配 (${orgReportData.unaffiliated_members?.length || 0})`,
                      },
                    ].map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setOrgReportTab(t.id)}
                        className={`px-4 py-2 rounded-xl text-xs font-black transition cursor-pointer ${
                          orgReportTab === t.id
                            ? "bg-amber-500 text-black shadow-lg shadow-amber-500/20"
                            : "bg-white/5 text-zinc-300 hover:bg-white/10"
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {orgReportTab === "clubs_pk" && (
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="text-zinc-400">PK 排序维度：</span>
                      {[
                        { id: "avg_km" as const, label: "按人均跑量" },
                        { id: "total_km" as const, label: "按总跑量" },
                        { id: "attendance" as const, label: "按出勤率" },
                        { id: "achievement" as const, label: "按达标率" },
                      ].map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setOrgClubPkSortBy(s.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                            orgClubPkSortBy === s.id
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                              : "bg-white/5 text-zinc-400 hover:text-white"
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* TAB 1: 下属分跑团横向 PK 榜 */}
                {orgReportTab === "clubs_pk" && (
                  <div className="space-y-3">
                    {Array.isArray(orgReportData.all_sub_clubs) && orgReportData.all_sub_clubs.length > 0 && (
                      <div className="bg-[#18181c] border border-white/10 rounded-2xl p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-xs font-bold text-amber-300">
                            🏅 官方跑团 PK 名单与主跑团限定（{orgReportData.official_sub_clubs_count ?? (orgReportData.sub_club_rankings?.length || 0)}/{orgReportData.all_sub_clubs.length} 个官方团）
                          </span>
                          <span className="text-[11px] text-zinc-400">
                            仅官方跑团参与 PK，且大群跑友必须设定官方跑团为主跑团
                          </span>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          {orgReportData.all_sub_clubs.map((sc: any) => (
                            <button
                              key={sc.club_id}
                              type="button"
                              disabled={togglingOfficialClubId === sc.club_id}
                              onClick={() => handleToggleOrgOfficialClub(activeManagedOrg.id, sc.club_id, !sc.is_org_official)}
                              className={`px-3 py-1 rounded-xl text-xs font-bold transition cursor-pointer border disabled:opacity-50 ${
                                sc.is_org_official
                                  ? "bg-[#FC4C02]/20 text-[#FF7843] border-[#FC4C02]/45 hover:bg-[#FC4C02]/30"
                                  : "bg-white/5 text-zinc-400 border-white/10 hover:text-white hover:bg-white/10"
                              }`}
                            >
                              {sc.is_org_official ? `🏅 ${sc.club_name} (官方 · 点击取消)` : `+ ${sc.club_name} (设为官方)`}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {(!orgReportData.sub_club_rankings || orgReportData.sub_club_rankings.length === 0) ? (
                      <div className="text-center py-12 text-zinc-500 text-xs">
                        当前大群暂未设定「官方跑团」参与 PK，请在上方将下属分跑团设为官方跑团。
                      </div>
                    ) : (
                      [...(orgReportData.sub_club_rankings || [])]
                        .sort((a: any, b: any) => {
                          if (orgClubPkSortBy === "total_km") return (b.total_distance_km || 0) - (a.total_distance_km || 0);
                          if (orgClubPkSortBy === "attendance") return (b.attendance_rate || 0) - (a.attendance_rate || 0);
                          if (orgClubPkSortBy === "achievement") return (b.achievement_rate || 0) - (a.achievement_rate || 0);
                          return (b.avg_distance_km || 0) - (a.avg_distance_km || 0);
                        })
                        .map((sc: any, idx: number) => (
                          <div
                            key={sc.club_id}
                            className="bg-[#18181c] border border-white/10 hover:border-amber-500/40 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition"
                          >
                            <div className="space-y-2 min-w-0 flex-1">
                              <div className="flex items-center gap-2.5 flex-wrap">
                                <span
                                  className={`w-7 h-7 rounded-xl flex items-center justify-center text-xs font-black ${
                                    idx === 0
                                      ? "bg-amber-400 text-black"
                                      : idx === 1
                                      ? "bg-zinc-300 text-black"
                                      : idx === 2
                                      ? "bg-amber-700 text-white"
                                      : "bg-white/10 text-zinc-300"
                                  }`}
                                >
                                  {idx + 1}
                                </span>
                                <h4 className="text-base font-black text-white">{sc.club_name}</h4>
                                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-white/5 text-zinc-300 border border-white/10">
                                  主团 {sc.primary_member_count ?? sc.member_count}/{sc.total_club_member_count ?? sc.member_count} 人 · 出勤 {sc.active_count} 人 ({sc.attendance_rate}%)
                                </span>
                                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                  达标 {sc.achieved_count} 人 ({sc.achievement_rate}%)
                                </span>
                              </div>

                              {/* Top 3 runners strip */}
                              {sc.top_members && sc.top_members.length > 0 && (
                                <div className="flex items-center gap-2 flex-wrap text-xs text-zinc-400">
                                  <span className="text-zinc-500 font-semibold">🏅 本团领跑主力：</span>
                                  {sc.top_members.map((tm: any, tIdx: number) => (
                                    <span
                                      key={tm.user_id}
                                      className="px-2 py-0.5 rounded-lg bg-black/40 border border-white/10 text-zinc-200 font-medium"
                                    >
                                      {tIdx === 0 ? "🥇" : tIdx === 1 ? "🥈" : "🥉"} {tm.display_name}{" "}
                                      <strong className="text-emerald-400 font-mono">{tm.distance_km}km</strong>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-4 sm:gap-6 shrink-0 flex-wrap justify-between lg:justify-end border-t lg:border-t-0 pt-3 lg:pt-0 border-white/10">
                              <div className="text-left lg:text-right">
                                <div className="text-[11px] text-zinc-400">人均跑量 (PK主指标)</div>
                                <div className="text-lg font-black text-amber-400 font-mono">
                                  {sc.avg_distance_km} <span className="text-xs font-sans text-zinc-400">km/人</span>
                                </div>
                              </div>
                              <div className="text-left lg:text-right">
                                <div className="text-[11px] text-zinc-400">分团总跑量</div>
                                <div className="text-lg font-black text-emerald-400 font-mono">
                                  {sc.total_distance_km} <span className="text-xs font-sans text-zinc-400">km</span>
                                </div>
                              </div>
                              <div className="text-left lg:text-right">
                                <div className="text-[11px] text-zinc-400">15k+ / 25k+ 拉练</div>
                                <div className="text-sm font-black text-purple-300 font-mono">
                                  {sc.lsd_15k_count} / {sc.lsd_25k_count} <span className="text-xs font-sans text-zinc-400">次</span>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setOrgReportClubFilter(sc.club_id);
                                  setOrgReportTab("members");
                                }}
                                className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white transition cursor-pointer"
                              >
                                查看该团人员明细 →
                              </button>
                            </div>
                          </div>
                        ))
                    )}
                  </div>
                )}

                {/* TAB 2: 跨跑团全员跑量透视表 */}
                {orgReportTab === "members" && (
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setOrgReportClubFilter("all")}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                            orgReportClubFilter === "all"
                              ? "bg-emerald-500 text-black font-black"
                              : "bg-white/5 text-zinc-300 hover:bg-white/10"
                          }`}
                        >
                          全部大群成员 ({orgReportData.member_rankings?.length || 0})
                        </button>
                        {(orgReportData.all_sub_clubs || orgReportData.sub_club_rankings || []).map((sc: any) => (
                          <button
                            key={sc.club_id}
                            type="button"
                            onClick={() => setOrgReportClubFilter(sc.club_id)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                              orgReportClubFilter === sc.club_id
                                ? "bg-emerald-500 text-black font-black"
                                : "bg-white/5 text-zinc-300 hover:bg-white/10"
                            }`}
                          >
                            {sc.is_org_official ? "🏅 " : ""}{sc.club_name} ({sc.total_club_member_count ?? sc.member_count ?? 0})
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setOrgReportClubFilter("unaffiliated")}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                            orgReportClubFilter === "unaffiliated"
                              ? "bg-rose-500 text-white font-black"
                              : "bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25"
                          }`}
                        >
                          ⚠️ 未入任何分跑团 ({orgReportData.unaffiliated_members?.length || 0})
                        </button>
                      </div>

                      <input
                        type="text"
                        value={orgReportMemberSearch}
                        onChange={(e) => setOrgReportMemberSearch(e.target.value)}
                        placeholder="🔍 搜索姓名 / 班级 / 戈赛组别 / 分跑团..."
                        className="bg-[#1c1c22] border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white w-full sm:w-64 focus:outline-none focus:border-emerald-400"
                      />
                    </div>

                    <div className="overflow-x-auto rounded-2xl border border-white/10 bg-[#18181c]">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-white/10 text-zinc-400 bg-black/30">
                            <th className="py-3 px-3">排名</th>
                            <th className="py-3 px-3">群员姓名 / 班级 / 组别</th>
                            <th className="py-3 px-3">所属下属分跑团</th>
                            <th className="py-3 px-3">周期跑量</th>
                            <th className="py-3 px-3">打卡次数 / 最长单次</th>
                            <th className="py-3 px-3">平均配速 / 心率</th>
                            <th className="py-3 px-3">手表状态</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {(orgReportData.member_rankings || [])
                            .filter((m: any) => {
                              if (orgReportClubFilter === "unaffiliated") return m.is_unaffiliated;
                              if (orgReportClubFilter !== "all") {
                                return (m.sub_club_ids || []).includes(orgReportClubFilter);
                              }
                              return true;
                            })
                            .filter((m: any) => {
                              const q = orgReportMemberSearch.trim().toLowerCase();
                              if (!q) return true;
                              return (
                                (m.display_name || "").toLowerCase().includes(q) ||
                                (m.class_name || "").toLowerCase().includes(q) ||
                                (m.gobi_experience || "").toLowerCase().includes(q) ||
                                (m.sub_club_names || []).join(" ").toLowerCase().includes(q)
                              );
                            })
                            .map((m: any) => (
                              <tr key={m.user_id} className="hover:bg-white/[0.02]">
                                <td className="py-3 px-3 font-mono font-bold text-zinc-300">#{m.rank}</td>
                                <td className="py-3 px-3">
                                  <div className="font-bold text-white">{m.display_name}</div>
                                  <div className="text-[11px] text-zinc-400">
                                    {[m.class_name, m.gobi_experience].filter(Boolean).join(" · ") || "未填班级/组别"}
                                  </div>
                                </td>
                                <td className="py-3 px-3">
                                  {m.is_unaffiliated ? (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30">
                                      ⚠️ 未加入任何分跑团
                                    </span>
                                  ) : (
                                    <div className="flex flex-wrap gap-1">
                                      {(m.sub_club_names || []).map((cn: string, idx: number) => (
                                        <span
                                          key={idx}
                                          className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30"
                                        >
                                          {cn}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 px-3">
                                  <span className="font-mono font-black text-emerald-400 text-sm">{m.distance_km} km</span>
                                  {m.is_achieved && (
                                    <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300">
                                      达标
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-3 font-mono text-zinc-300">
                                  {m.runs_count} 次 · 最长 {m.longest_run_km} km
                                </td>
                                <td className="py-3 px-3 font-mono text-zinc-300">
                                  {m.avg_pace !== "-" ? `${m.avg_pace}/km` : "-"}
                                  {m.avg_hr ? ` · ❤️${m.avg_hr}` : ""}
                                </td>
                                <td className="py-3 px-3">
                                  {m.watch_bound ? (
                                    <span className="text-emerald-400 font-bold">⌚ {m.watch_brand}</span>
                                  ) : (
                                    <span className="text-zinc-500">未绑定</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* TAB 3: 未入分跑团游离群员调配 */}
                {orgReportTab === "unaffiliated" && (
                  <div className="space-y-3">
                    <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200">
                      💡 以下群员已实名加入【{orgReportData.org_name || activeManagedOrg.name}】大群，但尚未加入任何下属分跑团。大群主理人或管理员可在此一键将其划入对应下属分跑团。
                    </div>
                    {(!orgReportData.unaffiliated_members || orgReportData.unaffiliated_members.length === 0) ? (
                      <div className="text-center py-12 text-emerald-400 text-xs font-bold">
                        🎉 太棒了！当前大群所有在册成员均已归属至少一个下属分跑团，无游离群员。
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {orgReportData.unaffiliated_members.map((um: any) => (
                          <div
                            key={um.user_id}
                            className="bg-[#18181c] border border-white/10 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-white text-sm">{um.display_name}</span>
                                <span className="font-mono text-xs text-emerald-400 font-bold">
                                  本期 {um.distance_km} km ({um.runs_count}次)
                                </span>
                              </div>
                              <div className="text-xs text-zinc-400 mt-0.5">
                                {[um.class_name, um.gobi_experience].filter(Boolean).join(" · ") || "未填写班级与戈赛经历"}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <select
                                value={assigningMemberClubMap[um.user_id] || (orgReportData.all_sub_clubs || orgReportData.sub_club_rankings)?.[0]?.club_id || ""}
                                onChange={(e) =>
                                  setAssigningMemberClubMap((prev) => ({
                                    ...prev,
                                    [um.user_id]: e.target.value,
                                  }))
                                }
                                className="bg-black/50 border border-white/15 rounded-xl px-2.5 py-1.5 text-xs text-white"
                              >
                                {(orgReportData.all_sub_clubs || orgReportData.sub_club_rankings || []).map((sc: any) => (
                                  <option key={sc.club_id} value={sc.club_id}>
                                    {sc.is_org_official ? "🏅 " : ""}{sc.club_name}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={
                                  assigningMemberLoadingUid === um.user_id ||
                                  !(assigningMemberClubMap[um.user_id] || (orgReportData.all_sub_clubs || orgReportData.sub_club_rankings)?.[0]?.club_id)
                                }
                                onClick={() =>
                                  handleAssignOrgMemberToClub(
                                    um.user_id,
                                    assigningMemberClubMap[um.user_id] || (orgReportData.all_sub_clubs || orgReportData.sub_club_rankings)?.[0]?.club_id
                                  )
                                }
                                className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black transition cursor-pointer disabled:opacity-40"
                              >
                                {assigningMemberLoadingUid === um.user_id ? "调配中..." : "➕ 划入该分团"}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Grand Organization Cross-Club Joint Events Modal (跨跑团联合活动与分团对抗赛) */}
      {showOrgEventsModal && activeManagedOrg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto">
          <div className="bg-[#141418] border border-purple-500/35 rounded-3xl max-w-5xl w-full p-5 sm:p-7 shadow-2xl space-y-5 my-6 max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-white/10 pb-4 shrink-0">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-purple-500/20 text-purple-300 border border-purple-500/35">
                    🚩 大群跨跑团联合活动中心
                  </span>
                  <h3 className="text-lg sm:text-xl font-black text-white">
                    【{activeManagedOrg.name}】组织跨跑团合练与分团对抗赛
                  </h3>
                </div>
                <p className="text-xs text-zinc-400 mt-1">
                  一键向全部或指定下属分跑团同步发布联合约跑/长距离拉练或跨团里程挑战赛，所有分跑团共享报名池并自动统计各分团参赛贡献榜
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOrgEventsModal(false)}
                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-5 pr-1">
              {/* Left 5 cols: Create New Cross-Club Event Form */}
              <form
                onSubmit={handleCreateOrgCrossClubEvent}
                className="lg:col-span-5 bg-[#18181c] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-3.5 text-xs self-start"
              >
                <div className="text-sm font-black text-white flex items-center gap-2">
                  <span>✨ 发起新的跨跑团联合活动</span>
                </div>

                <div>
                  <label className="text-zinc-400 block mb-1 font-semibold">活动类型</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setOrgEvtType("group_run")}
                      className={`py-2 px-3 rounded-xl font-bold border text-left transition cursor-pointer ${
                        orgEvtType === "group_run"
                          ? "bg-purple-500/20 border-purple-400 text-purple-200"
                          : "bg-white/5 border-white/10 text-zinc-400"
                      }`}
                    >
                      📍 跨团联合约跑/大合练
                    </button>
                    <button
                      type="button"
                      onClick={() => setOrgEvtType("distance_challenge")}
                      className={`py-2 px-3 rounded-xl font-bold border text-left transition cursor-pointer ${
                        orgEvtType === "distance_challenge"
                          ? "bg-amber-500/20 border-amber-400 text-amber-200"
                          : "bg-white/5 border-white/10 text-zinc-400"
                      }`}
                    >
                      🏆 跨团里程挑战/PK赛
                    </button>
                  </div>
                </div>

                <div>
                  <label className="text-zinc-400 block mb-1 font-semibold">活动标题</label>
                  <input
                    type="text"
                    required
                    value={orgEvtTitle}
                    onChange={(e) => setOrgEvtTitle(e.target.value)}
                    placeholder="例如：周末全群25km大合练 / 11月分跑团百公里对抗赛"
                    className="w-full bg-black/40 border border-white/15 rounded-xl px-3 py-2 text-white font-bold"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-zinc-400 block mb-1 font-semibold">
                      {orgEvtType === "group_run" ? "集合时间" : "开始日期"}
                    </label>
                    <input
                      type="text"
                      value={orgEvtMeetTime}
                      onChange={(e) => setOrgEvtMeetTime(e.target.value)}
                      placeholder="2026-11-15 06:30"
                      className="w-full bg-black/40 border border-white/15 rounded-xl px-3 py-2 text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-zinc-400 block mb-1 font-semibold">目标里程 (km)</label>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={orgEvtTargetKm}
                      onChange={(e) => setOrgEvtTargetKm(Number(e.target.value) || 10)}
                      className="w-full bg-black/40 border border-white/15 rounded-xl px-3 py-2 text-white font-mono font-bold"
                    />
                  </div>
                </div>

                {orgEvtType === "group_run" ? (
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-zinc-400 block mb-1 font-semibold">集合地点</label>
                      <input
                        type="text"
                        value={orgEvtLocation}
                        onChange={(e) => setOrgEvtLocation(e.target.value)}
                        placeholder="世纪公园7号门 / 奥森南园"
                        className="w-full bg-black/40 border border-white/15 rounded-xl px-3 py-2 text-white"
                      />
                    </div>
                    <div>
                      <label className="text-zinc-400 block mb-1 font-semibold">配速分组要求</label>
                      <input
                        type="text"
                        value={orgEvtPaceReq}
                        onChange={(e) => setOrgEvtPaceReq(e.target.value)}
                        placeholder="A组430 / B组515 / C组600"
                        className="w-full bg-black/40 border border-white/15 rounded-xl px-3 py-2 text-white"
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="text-zinc-400 block mb-1 font-semibold">挑战结束日期</label>
                    <input
                      type="date"
                      value={orgEvtEndDate}
                      onChange={(e) => setOrgEvtEndDate(e.target.value)}
                      className="w-full bg-black/40 border border-white/15 rounded-xl px-3 py-2 text-white font-mono"
                    />
                  </div>
                )}

                <div>
                  <label className="text-zinc-400 block mb-1 font-semibold">联合覆盖范围 (下属分跑团)</label>
                  <div className="flex gap-2 mb-2">
                    <button
                      type="button"
                      onClick={() => setOrgEvtScopeMode("all")}
                      className={`flex-1 py-1.5 rounded-xl font-bold border transition cursor-pointer ${
                        orgEvtScopeMode === "all"
                          ? "bg-emerald-500/20 border-emerald-400 text-emerald-300"
                          : "bg-white/5 border-white/10 text-zinc-400"
                      }`}
                    >
                      🌐 全部下属分跑团 ({orgEventsData?.sub_clubs?.length || 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setOrgEvtScopeMode("selected")}
                      className={`flex-1 py-1.5 rounded-xl font-bold border transition cursor-pointer ${
                        orgEvtScopeMode === "selected"
                          ? "bg-amber-500/20 border-amber-400 text-amber-300"
                          : "bg-white/5 border-white/10 text-zinc-400"
                      }`}
                    >
                      ☑️ 指定部分分跑团
                    </button>
                  </div>

                  {orgEvtScopeMode === "selected" && (
                    <div className="flex flex-wrap gap-1.5 p-2.5 rounded-xl bg-black/40 border border-white/10">
                      {(orgEventsData?.sub_clubs || []).map((sc: any) => {
                        const checked = orgEvtSelectedClubs.includes(sc.id);
                        return (
                          <button
                            key={sc.id}
                            type="button"
                            onClick={() => {
                              setOrgEvtSelectedClubs((prev) =>
                                checked ? prev.filter((id) => id !== sc.id) : [...prev, sc.id]
                              );
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                              checked
                                ? "bg-amber-500 text-black font-black"
                                : "bg-white/5 text-zinc-400 hover:text-white"
                            }`}
                          >
                            {checked ? "✓ " : "+ "}
                            {sc.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div>
                  <label className="text-zinc-400 block mb-1 font-semibold">活动规程与补给说明</label>
                  <textarea
                    rows={3}
                    value={orgEvtRules}
                    onChange={(e) => setOrgEvtRules(e.target.value)}
                    className="w-full bg-black/40 border border-white/15 rounded-xl px-3 py-2 text-white"
                  />
                </div>

                <button
                  type="submit"
                  disabled={creatingOrgEvent}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#FC4C02] to-[#ff6426] hover:from-[#ff6426] hover:to-[#ff7a45] text-white font-black text-xs shadow-lg shadow-[#FC4C02]/25 transition cursor-pointer disabled:opacity-50"
                >
                  {creatingOrgEvent ? "正在同步下发至各分跑团..." : "🚩 立即发布跨跑团联合活动"}
                </button>
              </form>

              {/* Right 7 cols: Active Cross-Club Events & Sub-Club Contribution Breakdown */}
              <div className="lg:col-span-7 space-y-3.5">
                <div className="text-sm font-black text-white flex items-center justify-between">
                  <span>📋 已发布的跨跑团联合活动 ({orgEventsData?.org_events?.length || 0})</span>
                </div>

                {loadingOrgEvents ? (
                  <div className="py-12 flex items-center justify-center text-zinc-400 text-xs gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-purple-400" />
                    <span>正在加载跨跑团联合活动与各分团报名统计...</span>
                  </div>
                ) : !orgEventsData?.org_events?.length ? (
                  <div className="bg-[#18181c] border border-white/10 rounded-2xl p-8 text-center text-xs text-zinc-500">
                    暂未发布跨跑团联合活动。在左侧填写并发布后，将自动置顶出现在各下属分跑团的活动列表中。
                  </div>
                ) : (
                  orgEventsData.org_events.map((ev: any) => (
                    <div
                      key={ev.id}
                      className="bg-[#18181c] border border-purple-500/30 rounded-2xl p-4 sm:p-5 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/20 text-amber-300 border border-amber-500/35">
                              🏛️ 大群联合
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/20 text-purple-200">
                              {ev.event_type === "group_run" ? "📍 跨团联合约跑" : "🏆 跨团里程挑战"}
                            </span>
                            <h4 className="text-sm sm:text-base font-black text-white">{ev.title}</h4>
                          </div>
                          <div className="text-[11px] text-zinc-400 mt-1 flex flex-wrap gap-3">
                            {ev.meet_time && (
                              <span>
                                ⏰ {ev.meet_time}
                                {ev.is_personalized_schedule && (
                                  <span className="ml-1 text-[10px] text-amber-300/80">(已按所选项目同步)</span>
                                )}
                              </span>
                            )}
                            {ev.location && <span>📍 {ev.location}</span>}
                            <span>🎯 目标 {ev.target_km} km</span>
                            {ev.pace_requirement && <span>⚡ {ev.pace_requirement}</span>}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-xs font-black text-emerald-400">
                            已报名 {ev.participants_count || 0} 人 · 完赛 {ev.completed_count || 0} 人
                          </div>
                        </div>
                      </div>

                      {ev.rules && <p className="text-xs text-zinc-300 leading-relaxed">{ev.rules}</p>}

                      {/* Sub-club participation breakdown */}
                      {ev.club_breakdown && ev.club_breakdown.length > 0 && (
                        <div className="pt-2 border-t border-white/10 space-y-1.5">
                          <div className="text-[11px] font-bold text-zinc-400">
                            📊 下属各分跑团报名与完赛跑量贡献榜：
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {ev.club_breakdown.map((cb: any) => (
                              <div
                                key={cb.club_id}
                                className="bg-black/30 border border-white/10 rounded-xl px-3 py-2 flex items-center justify-between text-xs"
                              >
                                <span className="font-bold text-white truncate">{cb.club_name}</span>
                                <span className="text-[11px] text-zinc-300 font-mono shrink-0">
                                  报名 <strong className="text-amber-300">{cb.registered_count}</strong> · 完赛{" "}
                                  <strong className="text-emerald-300">{cb.completed_count}</strong> ·{" "}
                                  <strong className="text-white">{cb.total_km}km</strong>
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Club WeChat Invitation & Forwarding Modal (网页版发出跑团邀请 · 转发微信联系人) */}
      {showClubInviteModal && clubInviteShareData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-[#151518] border border-emerald-500/30 rounded-3xl max-w-3xl w-full p-6 sm:p-7 shadow-2xl space-y-5 my-8">
            <div className="flex items-center justify-between border-b border-white/10 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/35">
                    💌 微信转发邀请
                  </span>
                  <h3 className="text-lg sm:text-xl font-black text-white">
                    邀请微信好友加入【{clubInviteShareData.name}】
                  </h3>
                </div>
                <p className="text-xs text-zinc-400 mt-1">
                  可切换「专属免码二维码」或「无邀请码跑团二维码」，一键复制高清海报发到微信聊天窗口
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowClubInviteModal(false)}
                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {clubInviteShareData?.solo_registration_paused &&
              clubInviteShareData?.can_invite_new_users === false && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 leading-relaxed">
                  当前仅限跑团团长/教练邀请新跑者注册入团；您的分享链接仅支持已注册跑友加入本团。
                </div>
              )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch">
              {/* Left: Live Visual Invite Poster Card (Synthesizes Club Main Info, Stats & Photos) */}
              <div className="md:col-span-6 bg-gradient-to-b from-[#18181c] via-[#121215] to-[#18181c] border border-white/15 rounded-2xl p-5 flex flex-col justify-between space-y-4 shadow-xl relative overflow-hidden">
                <div className="space-y-3">
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FC4C02]/15 border border-[#FC4C02]/40 text-[#ff7a45] text-[11px] font-bold">
                    💌 万跑团 · 官方入团邀请卡
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-full overflow-hidden border-2 border-[#FC4C02]/60 bg-[#FC4C02]/15 flex items-center justify-center shrink-0">
                      {(() => {
                        const avatarDataUrl = toPosterImageDataUrl(clubInviteShareData.inviter_avatar_base64);
                        const avatarUrl =
                          typeof clubInviteShareData.inviter_avatar === "string"
                            ? clubInviteShareData.inviter_avatar.trim()
                            : "";
                        const useDataUrl =
                          Boolean(avatarDataUrl) && !inviteCoverFailedUrls.includes("__inviter_avatar_b64__");
                        const avatarSrc = useDataUrl
                          ? avatarDataUrl
                          : avatarUrl && !inviteCoverFailedUrls.includes(avatarUrl)
                          ? avatarUrl
                          : "";
                        const failKey = useDataUrl ? "__inviter_avatar_b64__" : avatarUrl;
                        return avatarSrc ? (
                          <img
                            src={avatarSrc}
                            alt={clubInviteShareData.inviter_name || "邀请人头像"}
                            onError={() =>
                              setInviteCoverFailedUrls((prev) =>
                                !failKey || prev.includes(failKey) ? prev : [...prev, failKey]
                              )
                            }
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-sm font-black text-[#ff7a45]">
                            {(
                              clubInviteShareData.inviter_name ||
                              (clubInviteShareData.inviter_is_owner ? "长" : "跑")
                            )
                              .trim()
                              .slice(0, 1)
                              .toUpperCase()}
                          </span>
                        );
                      })()}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-black text-white truncate">
                        {clubInviteShareData.inviter_is_owner
                          ? clubInviteShareData.inviter_name
                            ? `👋 团长【${clubInviteShareData.inviter_name}】诚邀您入团`
                            : "👋 跑团团长诚邀您入团"
                          : clubInviteShareData.inviter_name
                          ? `👋 跑友【${clubInviteShareData.inviter_name}】诚邀您入团`
                          : "👋 诚邀您加入我们的跑团"}
                      </p>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        {clubInviteQrMode === "require_code"
                          ? "科学耐力训练 · 佳明/高驰数据直连 · 扫码后输入邀请码入团"
                          : "科学耐力训练 · 佳明/高驰数据直连 · 扫码或长按直接进跑团"}
                      </p>
                    </div>
                  </div>

                  <div className="bg-[#18181c] border border-white/10 rounded-2xl overflow-hidden">
                    {/* Synthesized Hero Cover / Photo Collage Banner (skips broken/404 cover gracefully) */}
                    {(() => {
                      const coverCandidates = Array.from(
                        new Set(
                          [
                            clubInviteShareData.hero_cover_url,
                            ...((clubInviteShareData.photos || []).map((p: any) => p?.photo_url) || []),
                          ].filter((u): u is string => typeof u === "string" && u.trim().length > 0)
                        )
                      );
                      const activeCoverUrl =
                        coverCandidates.find((u) => !inviteCoverFailedUrls.includes(u)) || "";
                      if (!activeCoverUrl) return null;
                      const visibleThumbs = (clubInviteShareData.photos || []).filter(
                        (p: any) => p?.photo_url && !inviteCoverFailedUrls.includes(p.photo_url)
                      );
                      return (
                        <div className="relative h-40 sm:h-44 w-full bg-zinc-900 overflow-hidden">
                          <img
                            src={activeCoverUrl}
                            alt={clubInviteShareData.name}
                            onError={() =>
                              setInviteCoverFailedUrls((prev) =>
                                prev.includes(activeCoverUrl) ? prev : [...prev, activeCoverUrl]
                              )
                            }
                            className="w-full h-full object-cover object-center"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-[#18181c] via-[#18181c]/20 to-black/10 pointer-events-none" />
                          {visibleThumbs.length > 1 && (
                            <div className="absolute bottom-2 right-2 flex items-center gap-1">
                              {visibleThumbs.slice(0, 3).map((p: any, idx: number) => (
                                <img
                                  key={p.id || idx}
                                  src={p.photo_url}
                                  alt={p.caption || "跑团实拍"}
                                  onError={() =>
                                    setInviteCoverFailedUrls((prev) =>
                                      prev.includes(p.photo_url) ? prev : [...prev, p.photo_url]
                                    )
                                  }
                                  className="w-8 h-8 rounded-lg object-cover border border-white/40 shadow"
                                />
                              ))}
                              {(clubInviteShareData.photo_count || visibleThumbs.length) > 3 && (
                                <span className="px-1.5 py-0.5 rounded bg-black/75 text-white text-[10px] font-bold">
                                  📸 {clubInviteShareData.photo_count || visibleThumbs.length}张
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    <div className="p-4 space-y-3">
                      <div className="flex items-center gap-3">
                        <img
                          src={
                            clubInviteShareData.logo_url ||
                            (clubInviteShareData.hero_cover_url &&
                            !inviteCoverFailedUrls.includes(clubInviteShareData.hero_cover_url)
                              ? clubInviteShareData.hero_cover_url
                              : clubInviteShareData.photos?.[0]?.photo_url) ||
                            "/logo.png"
                          }
                          alt={clubInviteShareData.name}
                          className="w-12 h-12 rounded-xl object-cover border border-[#FC4C02]/40 shrink-0"
                        />
                        <div className="min-w-0">
                          <h4 className="text-base font-black text-white truncate">
                            {clubInviteShareData.name}
                          </h4>
                          <div className="flex items-center gap-1.5 flex-wrap mt-1">
                            {clubInviteShareData.org_name && (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/35">
                                🏛️ {clubInviteShareData.org_name}
                              </span>
                            )}
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                              📍 {clubInviteShareData.city || "上海"} · {clubInviteShareData.member_count || 1} 人
                            </span>
                            {(clubInviteShareData.home_landmarks || []).slice(0, 2).map((lm: string) => (
                              <span key={lm} className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-white/5 text-zinc-300 border border-white/10">
                                {lm}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>

                      <p className="text-xs text-zinc-300 line-clamp-2 leading-relaxed">
                        {clubInviteShareData.slogan || clubInviteShareData.description || "精英跑者联盟，追求 PB 突破与健康长久奔跑。"}
                      </p>

                      {clubInviteShareData.schedule_summary && (
                        <div className="text-[11px] text-orange-300 font-bold bg-white/[0.03] border border-white/10 rounded-xl px-2.5 py-1.5">
                          🗓️ 合练排期：{clubInviteShareData.schedule_summary}
                        </div>
                      )}

                      {/* Synthesized Verified Stats Strip */}
                      <div className="grid grid-cols-3 gap-2">
                        <div className="p-2 rounded-xl bg-white/[0.03] border border-white/10 text-center">
                          <div className="text-[10px] text-zinc-400">活跃队员</div>
                          <div className="text-xs font-black text-white mt-0.5 tabular-nums">
                            {clubInviteShareData.verified_stats?.member_count ?? clubInviteShareData.member_count ?? 1}人
                          </div>
                        </div>
                        <div className="p-2 rounded-xl bg-white/[0.03] border border-white/10 text-center">
                          <div className="text-[10px] text-zinc-400">本月实跑</div>
                          <div className="text-xs font-black text-[#FC4C02] mt-0.5 tabular-nums">
                            {clubInviteShareData.verified_stats?.month_total_km ?? 0}km
                          </div>
                        </div>
                        <div className="p-2 rounded-xl bg-white/[0.03] border border-white/10 text-center">
                          <div className="text-[10px] text-zinc-400">⌚ 核验破330</div>
                          <div className="text-xs font-black text-emerald-400 mt-0.5 tabular-nums">
                            {clubInviteShareData.verified_stats?.sub330_count ?? 0}人
                          </div>
                        </div>
                      </div>

                      {(clubInviteShareData.coaching_team || []).length > 0 && (
                        <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-zinc-300">
                          <span className="font-bold text-amber-300">🎖️ 教练：</span>
                          {clubInviteShareData.coaching_team.slice(0, 2).map((ch: any) => (
                            <span key={ch.user_id} className="px-2 py-0.5 rounded-lg bg-white/5 border border-white/10">
                              {ch.display_name}{ch.verified_marathon_pb ? ` (PB ${ch.verified_marathon_pb})` : ""}
                            </span>
                          ))}
                        </div>
                      )}

                      <div
                        className={`rounded-xl p-3 flex items-center justify-between border ${
                          clubInviteQrMode === "require_code"
                            ? "bg-amber-500/10 border-amber-500/35"
                            : "bg-[#FC4C02]/10 border-[#FC4C02]/35"
                        }`}
                      >
                        <div>
                          <div
                            className={`text-[10px] font-bold ${
                              clubInviteQrMode === "require_code" ? "text-amber-300" : "text-orange-300"
                            }`}
                          >
                            {clubInviteQrMode === "require_code"
                              ? "🔐 跑团公开二维码 · 扫码需输入邀请码"
                              : "✨ 受邀直通 · 一键加入跑团"}
                          </div>
                          <div className="text-xs font-bold text-white mt-0.5">
                            {clubInviteQrMode === "require_code"
                              ? `微信扫码进入【${clubInviteShareData.name}】，输入邀请码即可加入`
                              : `微信扫码或长按识别即可直接加入【${clubInviteShareData.name}】`}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Mini Program QR Code Footer */}
                {(() => {
                  const activeQr = getActiveInviteQr(clubInviteShareData, clubInviteQrMode);
                  const activeQrSrc = activeQr.base64
                    ? activeQr.base64.startsWith("data:")
                      ? activeQr.base64
                      : `data:image/jpeg;base64,${activeQr.base64}`
                    : activeQr.url;
                  return (
                    <div className="bg-[#18181c] border border-white/10 rounded-2xl p-3.5 flex items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div
                          className={`text-xs font-black ${
                            clubInviteQrMode === "require_code" ? "text-amber-400" : "text-[#FC4C02]"
                          }`}
                        >
                          {clubInviteQrMode === "require_code"
                            ? "🔐 微信扫码或长按识别 · 输码入团"
                            : "📱 微信扫码或长按识别入团"}
                        </div>
                        <div className="text-xs font-bold text-white">打开「万跑团」小程序</div>
                        <div className="text-[10px] text-zinc-400">
                          {clubInviteQrMode === "require_code"
                            ? "进入受邀跑团主页 · 输入邀请码加入"
                            : "直达受邀跑团主页 · 一键加入"}
                        </div>
                      </div>
                      <div className="w-20 h-20 rounded-xl bg-white p-1.5 shrink-0 flex items-center justify-center">
                        {loadingClubInviteShare && !activeQrSrc ? (
                          <span className="text-[10px] text-zinc-500 text-center">生成小程序码...</span>
                        ) : activeQrSrc ? (
                          <img src={activeQrSrc} alt="微信小程序入团码" className="w-full h-full object-contain" />
                        ) : (
                          <span className="text-[10px] text-zinc-500 text-center">小程序码</span>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Right: QR Mode Selector + Poster Copy/Download */}
              <div className="md:col-span-6 flex flex-col justify-between space-y-4">
                <div className="space-y-4">
                  {/* QR Mode Selector */}
                  <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-black text-white">选择邀请二维码类型</h4>
                      <span className="text-[10px] text-zinc-400">海报二维码实时切换</span>
                    </div>
                    <div className="grid grid-cols-1 gap-2">
                      <button
                        type="button"
                        onClick={() => setClubInviteQrMode("direct")}
                        className={`text-left rounded-xl p-3 border transition ${
                          clubInviteQrMode === "direct"
                            ? "bg-emerald-500/15 border-emerald-400/60"
                            : "bg-white/[0.02] border-white/10 hover:border-white/25"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-white">✨ 专属二维码（免邀请码）</span>
                          {clubInviteQrMode === "direct" && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/25 text-emerald-300">
                              当前选中
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-zinc-400 mt-1">
                          含您的邀请标识，好友扫码打开小程序即可免邀请码直接入团。
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => setClubInviteQrMode("require_code")}
                        className={`text-left rounded-xl p-3 border transition ${
                          clubInviteQrMode === "require_code"
                            ? "bg-amber-500/15 border-amber-400/60"
                            : "bg-white/[0.02] border-white/10 hover:border-white/25"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-white">🔐 无邀请码跑团二维码（需输邀请码）</span>
                          {clubInviteQrMode === "require_code" && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/25 text-amber-300">
                              当前选中
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-zinc-400 mt-1">
                          仅绑定跑团名片，适合公众号/招新海报张贴，扫码入团需手动输入邀请码。
                        </p>
                      </button>
                    </div>
                  </div>

                  {/* Poster Image Copy/Download */}
                  <div className="bg-white/[0.03] border border-white/10 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-black text-emerald-300">发送邀请海报图片给微信好友</h4>
                      <span className="text-[10px] text-zinc-400">
                        {clubInviteQrMode === "require_code" ? "含公开输码小程序码" : "含专属免码小程序码"}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 leading-relaxed">
                      点击下方「复制海报图片」后，直接切到电脑或手机微信聊天窗口按{" "}
                      <span className="text-white font-mono font-bold">Ctrl+V / Cmd+V</span>{" "}
                      即可把邀请函图片发给微信联系人，对方长按识别二维码即可打开小程序入团。
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={generatingInvitePoster}
                        onClick={handleCopyClubInvitePosterImage}
                        className="py-2.5 px-3 rounded-xl bg-gradient-to-r from-[#22c55e] to-[#10b981] hover:from-[#4ade80] hover:to-[#34d399] text-black text-xs font-black transition shadow-lg shadow-emerald-500/20 disabled:opacity-50"
                      >
                        {generatingInvitePoster
                          ? "生成海报中..."
                          : copiedInviteFlag === "poster"
                          ? "✅ 已复制图片！去微信粘贴"
                          : "📋 复制海报图片 (微信粘贴)"}
                      </button>
                      <button
                        type="button"
                        disabled={generatingInvitePoster}
                        onClick={handleDownloadClubInvitePoster}
                        className="py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-bold transition disabled:opacity-50"
                      >
                        💾 下载高清邀请海报 PNG
                      </button>
                    </div>
                  </div>
                </div>

                <div className="text-[11px] text-zinc-500 bg-white/[0.02] border border-white/5 rounded-xl p-3">
                  💡 提示：微信好友长按识别海报上的小程序码即可直接打开「万跑团」小程序，专属二维码可免邀请码直通入团，公开二维码则需验证跑团邀请码。
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Incoming Web Club Invitation Landing Modal (微信好友点击邀请链接打开网页时的入团卡片) */}
      {showReceivedInviteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4 overflow-y-auto">
          <div className="bg-[#151518] border border-emerald-500/40 rounded-3xl max-w-lg w-full p-6 sm:p-7 shadow-2xl space-y-4">
            {loadingReceivedInvite ? (
              <div className="py-12 text-center text-sm text-zinc-400">正在加载跑团邀请卡并为您直连跑团...</div>
            ) : receivedInviteData?.club ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="px-3 py-1 rounded-full text-xs font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/35">
                    {receivedInviteData.is_club_member
                      ? "🎉 已为您直通跑团 · 点击卡片立即进入"
                      : "🎉 收到跑团入团邀请卡 · 点击卡片直接进团"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowReceivedInviteModal(false)}
                    className="p-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white transition"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Clickable Synthesized Club Invitation Card */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    const needsCode = Boolean(
                      receivedInviteData &&
                        !receivedInviteData.is_club_member &&
                        (receivedInviteData.require_code ||
                          (receivedInviteData.club?.join_mode === "invite" && !receivedInviteData.one_click_join))
                    );
                    if (receivedInviteData.is_club_member) {
                      setShowReceivedInviteModal(false);
                    } else if (!needsCode && !acceptingReceivedInvite) {
                      handleAcceptReceivedClubInvite();
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      const needsCode = Boolean(
                        receivedInviteData &&
                          !receivedInviteData.is_club_member &&
                          (receivedInviteData.require_code ||
                            (receivedInviteData.club?.join_mode === "invite" && !receivedInviteData.one_click_join))
                      );
                      if (receivedInviteData.is_club_member) {
                        setShowReceivedInviteModal(false);
                      } else if (!needsCode && !acceptingReceivedInvite) {
                        handleAcceptReceivedClubInvite();
                      }
                    }
                  }}
                  className="group bg-[#1c1c22] border-2 border-white/15 hover:border-[#FC4C02] rounded-2xl overflow-hidden cursor-pointer transition-all shadow-xl"
                >
                  {/* Hero Cover + Photo Thumbnails */}
                  {(receivedInviteData.club.hero_cover_url || (receivedInviteData.club.photos || []).length > 0) && (
                    <div className="relative h-36 w-full bg-zinc-900 overflow-hidden">
                      <img
                        src={receivedInviteData.club.hero_cover_url || receivedInviteData.club.photos?.[0]?.photo_url}
                        alt={receivedInviteData.club.name}
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#1c1c22] via-black/30 to-transparent" />
                      <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-black/70 text-orange-300 text-[11px] font-bold inline-flex items-center gap-1.5">
                        {receivedInviteData.inviter_avatar &&
                        !inviteCoverFailedUrls.includes(receivedInviteData.inviter_avatar) && (
                          <img
                            src={receivedInviteData.inviter_avatar}
                            alt={receivedInviteData.inviter_name || "邀请人头像"}
                            onError={() =>
                              setInviteCoverFailedUrls((prev) =>
                                prev.includes(receivedInviteData.inviter_avatar)
                                  ? prev
                                  : [...prev, receivedInviteData.inviter_avatar]
                              )
                            }
                            className="w-5 h-5 rounded-full object-cover border border-white/50 shrink-0"
                          />
                        )}
                        <span>
                          {receivedInviteData.inviter_is_owner
                            ? receivedInviteData.inviter_name
                              ? `👋 团长【${receivedInviteData.inviter_name}】诚邀加入`
                              : "👋 跑团团长诚邀加入"
                            : receivedInviteData.inviter_name
                            ? `👋 跑友【${receivedInviteData.inviter_name}】诚邀加入`
                            : "👋 诚邀您加入跑团"}
                        </span>
                      </div>
                      {(receivedInviteData.club.photos || []).length > 1 && (
                        <div className="absolute bottom-2 right-2.5 flex items-center gap-1">
                          {receivedInviteData.club.photos.slice(0, 3).map((p: any, idx: number) => (
                            <img
                              key={p.id || idx}
                              src={p.photo_url}
                              alt={p.caption || "跑团风采"}
                              className="w-9 h-9 rounded-lg object-cover border border-white/50 shadow"
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="p-4 space-y-3">
                    {!(receivedInviteData.club.hero_cover_url || (receivedInviteData.club.photos || []).length > 0) && (
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FC4C02]/15 border border-[#FC4C02]/35 text-orange-300 text-[11px] font-bold">
                        {receivedInviteData.inviter_avatar &&
                        !inviteCoverFailedUrls.includes(receivedInviteData.inviter_avatar) && (
                          <img
                            src={receivedInviteData.inviter_avatar}
                            alt={receivedInviteData.inviter_name || "邀请人头像"}
                            onError={() =>
                              setInviteCoverFailedUrls((prev) =>
                                prev.includes(receivedInviteData.inviter_avatar)
                                  ? prev
                                  : [...prev, receivedInviteData.inviter_avatar]
                              )
                            }
                            className="w-5 h-5 rounded-full object-cover border border-orange-300/50 shrink-0"
                          />
                        )}
                        <span>
                          {receivedInviteData.inviter_is_owner
                            ? receivedInviteData.inviter_name
                              ? `👋 团长【${receivedInviteData.inviter_name}】诚邀加入`
                              : "👋 跑团团长诚邀加入"
                            : receivedInviteData.inviter_name
                            ? `👋 跑友【${receivedInviteData.inviter_name}】诚邀加入`
                            : "👋 诚邀您加入跑团"}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center gap-3.5">
                      <img
                        src={receivedInviteData.club.logo_url || receivedInviteData.club.hero_cover_url || "/logo.png"}
                        alt={receivedInviteData.club.name}
                        className="w-14 h-14 rounded-2xl object-cover border border-[#FC4C02]/40 shrink-0"
                      />
                      <div className="min-w-0">
                        <h3 className="text-lg font-black text-white truncate group-hover:text-[#FC4C02] transition">
                          {receivedInviteData.club.name}
                        </h3>
                        <div className="flex items-center gap-1.5 flex-wrap mt-1">
                          {receivedInviteData.club.org_name && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/35">
                              🏛️ {receivedInviteData.club.org_name}
                            </span>
                          )}
                          <span className="text-xs text-zinc-300 font-bold">
                            📍 {receivedInviteData.club.city || "上海"} · {receivedInviteData.club.member_count || 1} 位跑友
                          </span>
                          {(receivedInviteData.club.home_landmarks || []).slice(0, 2).map((lm: string) => (
                            <span key={lm} className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-white/5 text-zinc-300 border border-white/10">
                              {lm}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <p className="text-xs text-zinc-300 leading-relaxed line-clamp-2">
                      {receivedInviteData.club.slogan || receivedInviteData.club.description || "科学耐力训练 · 队友同频共进"}
                    </p>

                    {receivedInviteData.club.schedule_summary && (
                      <div className="text-[11px] text-orange-300 font-bold bg-white/[0.03] border border-white/10 rounded-xl px-3 py-1.5">
                        🗓️ 合练排期：{receivedInviteData.club.schedule_summary}
                      </div>
                    )}

                    {/* Verified Stats Row */}
                    <div className="grid grid-cols-3 gap-2">
                      <div className="p-2 rounded-xl bg-white/[0.04] border border-white/10 text-center">
                        <div className="text-[10px] text-zinc-400">活跃队员</div>
                        <div className="text-xs font-black text-white mt-0.5 tabular-nums">
                          {receivedInviteData.club.verified_stats?.member_count ?? receivedInviteData.club.member_count ?? 1}人
                        </div>
                      </div>
                      <div className="p-2 rounded-xl bg-white/[0.04] border border-white/10 text-center">
                        <div className="text-[10px] text-zinc-400">本月实跑</div>
                        <div className="text-xs font-black text-[#FC4C02] mt-0.5 tabular-nums">
                          {receivedInviteData.club.verified_stats?.month_total_km ?? 0}km
                        </div>
                      </div>
                      <div className="p-2 rounded-xl bg-white/[0.04] border border-white/10 text-center">
                        <div className="text-[10px] text-zinc-400">⌚ 核验破330</div>
                        <div className="text-xs font-black text-emerald-400 mt-0.5 tabular-nums">
                          {receivedInviteData.club.verified_stats?.sub330_count ?? 0}人
                        </div>
                      </div>
                    </div>

                    {(receivedInviteData.club.coaching_team || []).length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-zinc-300">
                        <span className="font-bold text-amber-300">🎖️ 核心教练：</span>
                        {receivedInviteData.club.coaching_team.slice(0, 2).map((ch: any) => (
                          <span key={ch.user_id} className="px-2 py-0.5 rounded-lg bg-white/5 border border-white/10">
                            {ch.display_name}{ch.verified_marathon_pb ? ` · PB ${ch.verified_marathon_pb}` : ""}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {(receivedInviteData.qrcode_base64 || receivedInviteData.qrcode_url) && (
                  <div className="bg-[#18181c] border border-white/10 rounded-2xl p-3.5 flex items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="text-xs font-black text-emerald-400">
                        📱 微信内推荐：长按或扫码直接进跑团
                      </div>
                      <div className="text-[11px] text-zinc-300">
                        {receivedInviteData.require_code ||
                        (receivedInviteData.club?.join_mode === "invite" && !receivedInviteData.one_click_join)
                          ? "打开「万跑团」小程序并输入邀请码验证加入"
                          : "打开「万跑团」小程序自动入团并进入跑团主页"}
                      </div>
                    </div>
                    <div className="w-16 h-16 rounded-xl bg-white p-1.5 shrink-0">
                      <img
                        src={
                          receivedInviteData.qrcode_base64
                            ? receivedInviteData.qrcode_base64.startsWith("data:")
                              ? receivedInviteData.qrcode_base64
                              : `data:image/jpeg;base64,${receivedInviteData.qrcode_base64}`
                            : receivedInviteData.qrcode_url
                        }
                        alt="微信小程序入团码"
                        className="w-full h-full object-contain"
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-2.5 pt-1">
                  {(() => {
                    const receivedNeedsCode = Boolean(
                      receivedInviteData &&
                        !receivedInviteData.is_club_member &&
                        (receivedInviteData.require_code ||
                          (receivedInviteData.club?.join_mode === "invite" && !receivedInviteData.one_click_join))
                    );
                    if (receivedInviteData.is_club_member) {
                      return (
                        <button
                          type="button"
                          onClick={() => setShowReceivedInviteModal(false)}
                          className="w-full py-3 rounded-2xl bg-emerald-500 text-black text-xs font-black transition cursor-pointer"
                        >
                          ✅ 已加入本跑团 · 点击直接进入【{receivedInviteData.club.name}】
                        </button>
                      );
                    }
                    return (
                      <>
                        {receivedNeedsCode && user?.id && (
                          <div className="bg-amber-500/10 border border-amber-500/35 rounded-2xl p-3 space-y-1.5">
                            <label className="block text-[11px] font-bold text-amber-300">
                              🔐 请输入跑团邀请码
                            </label>
                            <input
                              type="text"
                              value={receivedInviteCodeInput}
                              onChange={(e) => setReceivedInviteCodeInput(e.target.value.toUpperCase())}
                              placeholder="向团长或队员索取跑团邀请码"
                              maxLength={24}
                              className="w-full bg-[#121215] border border-white/15 rounded-xl px-3 py-2 text-xs text-white font-bold tracking-wider focus:outline-none focus:border-amber-400"
                            />
                          </div>
                        )}
                        <button
                          type="button"
                          disabled={acceptingReceivedInvite}
                          onClick={handleAcceptReceivedClubInvite}
                          className="w-full py-3 rounded-2xl bg-gradient-to-r from-[#FC4C02] to-[#ff6426] hover:from-[#ff6426] hover:to-[#ff7a45] text-white text-sm font-black transition shadow-lg shadow-[#FC4C02]/25 disabled:opacity-50 cursor-pointer"
                        >
                          {acceptingReceivedInvite
                            ? "正在进入跑团..."
                            : !user?.id
                            ? `💻 登录并加入【${receivedInviteData.club.name}】`
                            : receivedNeedsCode
                            ? `🔐 验证邀请码并加入【${receivedInviteData.club.name}】`
                            : `🚀 点击直接加入并进入【${receivedInviteData.club.name}】`}
                        </button>
                      </>
                    );
                  })()}
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}

      {/* Self-Service Create Club Modal */}
      {showCreateClubModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-[#151518] border border-white/10 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <h3 className="text-lg font-black text-white">✨ 创建专属跑团</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              创建后您将自动成为跑团团长兼认证教练，可邀请跑友入团、发起线下约跑并批量派发训练课表。开团需满足门槛且每次不可免除消费 <span className="text-amber-400 font-bold">{creationEligibility?.required_points ?? 500} 可用积分</span>。
            </p>
            {creationEligibility && (
              <div className="p-3 rounded-2xl bg-white/[0.04] border border-white/10 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">1. 开团门槛校验</span>
                  {creationEligibility.admin_bypass_referral ? (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                      🎁 管理员特批免邀3人
                    </span>
                  ) : creationEligibility.referral_unlocked ? (
                    <span className="text-emerald-400 font-bold">
                      ✅ 已邀 {creationEligibility.invited_count}/{creationEligibility.required_count} 位绑表跑友
                    </span>
                  ) : (
                    <span className="text-amber-300 font-bold">
                      ⏳ 已邀 {creationEligibility.invited_count}/{creationEligibility.required_count} 位（还需 {creationEligibility.remaining_count} 位）
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">2. 积分余额校验</span>
                  <span className={creationEligibility.points_sufficient || user?.is_admin ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
                    可用 {creationEligibility.available_points ?? 0} 分 / 需扣 {creationEligibility.required_points ?? 500} 分
                  </span>
                </div>
              </div>
            )}
            <form onSubmit={handleCreateSelfClub} className="space-y-3.5">
              <div>
                <label className="text-xs text-zinc-400 block mb-1">跑团名称</label>
                <input
                  type="text"
                  required
                  maxLength={30}
                  value={newClubName}
                  onChange={(e) => setNewClubName(e.target.value)}
                  placeholder="例如：徐汇滨江晨跑团"
                  className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-zinc-400 block mb-1">所在城市</label>
                  <input
                    type="text"
                    value={newClubCity}
                    onChange={(e) => setNewClubCity(e.target.value)}
                    placeholder="上海"
                    className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                  />
                </div>
                <div>
                  <label className="text-xs text-zinc-400 block mb-1">入团方式</label>
                  <select
                    value={newClubJoinMode}
                    onChange={(e) => setNewClubJoinMode(e.target.value as "free" | "invite")}
                    className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                  >
                    <option value="free">公开自由入团</option>
                    <option value="invite">仅凭邀请码入团</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="text-xs text-zinc-400 block mb-1">跑团简介（选填）</label>
                <textarea
                  rows={2}
                  value={newClubDesc}
                  onChange={(e) => setNewClubDesc(e.target.value)}
                  placeholder="介绍合练地点、时间与跑团理念..."
                  className="w-full bg-[#1c1c20] border border-white/10 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                />
              </div>
              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreateClubModal(false)}
                  className="flex-1 py-3 bg-zinc-800 hover:bg-zinc-700 text-white rounded-2xl text-xs font-bold transition cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={creatingClub}
                  className="flex-1 py-3 bg-[#FC4C02] hover:bg-[#ff6426] text-white rounded-2xl text-xs font-bold transition disabled:opacity-50 cursor-pointer"
                >
                  {creatingClub ? "创建中..." : "立即创建"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Join Club Modal */}
      {showJoinModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-[#151518] border border-white/10 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <h3 className="text-lg font-black text-white">加入跑团</h3>
            <p className="text-xs text-zinc-400">请输入团长分享的 6 位专属邀请码：</p>
            <form onSubmit={handleJoinClub} className="space-y-4">
              <input
                type="text"
                maxLength={6}
                value={inviteCodeInput}
                onChange={(e) => setInviteCodeInput(e.target.value.toUpperCase())}
                placeholder="请输入专属邀请码"
                className="w-full bg-[#1c1c20] border border-white/10 rounded-2xl px-4 py-3 text-center text-xl font-mono font-bold tracking-widest text-white uppercase focus:outline-none focus:border-[#FC4C02]"
              />
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowJoinModal(false)}
                  className="flex-1 py-3 bg-zinc-800 hover:bg-zinc-700 text-white rounded-2xl text-xs font-bold transition"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="flex-1 py-3 bg-[#FC4C02] hover:bg-[#ff6426] text-white rounded-2xl text-xs font-bold transition"
                >
                  立即加入
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* All Clubs Modal (Browse and Select/Join) */}
      {showAllClubsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-3xl max-w-2xl w-full p-6 shadow-2xl space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--rgm-border)]">
              <div>
                <h3 className="text-lg font-black text-[var(--rgm-text)] flex items-center gap-2">
                  🏆 发现赛事团与全部跑团 ({raceSquads.length + allClubs.filter((c: any) => c.club_type !== "race_squad").length})
                </h3>
                <p className="text-xs text-[var(--rgm-text-2)] mt-0.5">赛事参加者团不限所在地直入；常规跑团支持按城市筛选切换或兼团</p>
              </div>
              <button
                onClick={() => setShowAllClubsModal(false)}
                className="w-8 h-8 rounded-full bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] flex items-center justify-center text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Search & City Filter */}
            <div className="space-y-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--rgm-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={clubDiscoverSearch}
                  onChange={(e) => setClubDiscoverSearch(e.target.value)}
                  placeholder="搜索赛事名、城市或跑团名..."
                  className="w-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl pl-9 pr-3.5 py-2 text-xs text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                />
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {clubDiscoverCities.map((city) => (
                  <button
                    key={city}
                    type="button"
                    onClick={() => setClubDiscoverCity(city)}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                      clubDiscoverCity === city
                        ? "bg-[#FC4C02] text-white"
                        : "bg-[var(--rgm-card-2)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)] hover:text-[var(--rgm-text)]"
                    }`}
                  >
                    {city === "全部" ? "全部城市" : city}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-y-auto space-y-4 pr-1 flex-1">
              {/* Pinned Race Squads (NEVER filtered by city) */}
              {filteredDiscoverSquads.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-black text-[#FC4C02] flex items-center gap-1.5">
                      <Flag className="w-3.5 h-3.5" />
                      热门赛事参加者团（不限所在地 · 独立无大群 · 赛后1周关闭）
                    </span>
                    <Link
                      href="/dashboard/races"
                      onClick={() => setShowAllClubsModal(false)}
                      className="text-[11px] font-bold text-[#FC4C02] hover:underline"
                    >
                      全球赛事日历 &rsaquo;
                    </Link>
                  </div>

                  {filteredDiscoverSquads.map((sq: any) => {
                    const isCurrent = currentClub?.id === sq.id;
                    const isMember = clubs.some((c: any) => c.id === sq.id) || Boolean(sq.is_member);
                    return (
                      <div
                        key={sq.id}
                        className={`border rounded-2xl p-3.5 flex items-center justify-between gap-3 transition ${
                          isCurrent
                            ? "bg-[#FC4C02]/12 border-[#FC4C02]/50"
                            : "bg-gradient-to-r from-[#FC4C02]/10 to-amber-500/5 border-[#FC4C02]/30 hover:border-[#FC4C02]/55"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h4 className="text-sm font-black text-[var(--rgm-text)] truncate">
                              🏁 {sq.race_name || sq.name}
                            </h4>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                              不限城市
                            </span>
                            {isCurrent && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FC4C02] text-white">
                                当前查看
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2.5 text-[11px] text-[var(--rgm-text-2)] mt-1 flex-wrap">
                            <span>🗓️ {sq.race_date || "待定"}</span>
                            <span>📍 {sq.race_location || sq.city || "赛事地"}</span>
                            <span className="text-[#FC4C02] font-bold">{sq.member_count || 0} 人已加入</span>
                          </div>
                        </div>
                        <div className="shrink-0">
                          {isCurrent ? (
                            <span className="text-xs text-[#FC4C02] font-bold px-3 py-1.5 bg-[#FC4C02]/10 rounded-xl">
                              正在查看
                            </span>
                          ) : isMember ? (
                            <button
                              type="button"
                              onClick={() => {
                                const target = clubs.find((c: any) => c.id === sq.id) || sq;
                                handleSwitchClub(target);
                                setShowAllClubsModal(false);
                              }}
                              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition cursor-pointer"
                            >
                              切换查看
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openRaceSquadJoinModal(sq)}
                              className="px-3.5 py-2 bg-[#FC4C02] hover:bg-[#ff6426] text-white rounded-xl text-xs font-bold transition shadow-md shadow-[#FC4C02]/20 cursor-pointer"
                            >
                              一键加入
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Regular / Org Clubs */}
              <div className="space-y-2.5">
                <div className="text-xs font-black text-[var(--rgm-text-2)]">
                  🏆 常规与大群跑团 ({filteredDiscoverRegularClubs.length})
                </div>
                {filteredDiscoverRegularClubs.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[var(--rgm-text-muted)] bg-[var(--rgm-card-2)] rounded-2xl border border-[var(--rgm-border)]">
                    当前筛选条件下暂无常规跑团
                  </div>
                ) : (
                  filteredDiscoverRegularClubs.map((club) => {
                    const isCurrent = currentClub?.id === club.id;
                    const isMember = clubs.some((c) => c.id === club.id) || club.is_member;

                    return (
                      <div
                        key={club.id}
                        className={`border rounded-2xl p-4 flex items-center justify-between gap-4 transition ${
                          isCurrent
                            ? "bg-[#FC4C02]/10 border-[#FC4C02]/40"
                            : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)] hover:border-[#FC4C02]/30"
                        }`}
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <img
                            src={club.logo_url || "/logo.png"}
                            alt={club.name}
                            className={`w-12 h-12 rounded-xl border border-[var(--rgm-border)] shrink-0 ${
                              club.club_type === "race_squad"
                                ? "object-contain bg-[#0e1528]/10 p-0.5"
                                : "object-cover"
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="text-sm font-bold text-[var(--rgm-text)] truncate">{club.name}</h4>
                              {club.org_name && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30">
                                  🏛️ {club.org_name}
                                </span>
                              )}
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                club.join_mode === "invite"
                                  ? "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                                  : "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                              }`}>
                                {club.join_mode === "invite" ? "🔒 需邀请码" : "🟢 自由入团"}
                              </span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--rgm-card-3)] text-[var(--rgm-text-2)]">
                                {club.location_unrestricted ? "不限地区" : club.city || "上海"}
                              </span>
                              {isCurrent && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FC4C02] text-white">
                                  当前查看
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-[var(--rgm-text-2)] truncate mt-0.5 max-w-md">
                              {club.description || "精英跑者联盟，追求 PB 突破与健康长久奔跑。"}
                            </p>
                            <div className="flex items-center gap-3 text-[11px] text-[var(--rgm-text-muted)] mt-1">
                              <span>团长: {club.owner_name || "平台指定"}</span>
                              <span>·</span>
                              <span>{club.member_count || 1} 位跑者</span>
                            </div>
                          </div>
                        </div>

                        <div className="shrink-0 flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => {
                              setShowAllClubsModal(false);
                              router.push(`/dashboard/plaza?club_id=${encodeURIComponent(club.id)}`);
                            }}
                            className="px-3 py-2 bg-[var(--rgm-card-3)] hover:opacity-90 text-[var(--rgm-text-2)] rounded-xl text-xs font-bold transition cursor-pointer"
                          >
                            宣传页 ›
                          </button>
                          {isCurrent ? (
                            <span className="text-xs text-[#FC4C02] font-bold px-3 py-1.5 bg-[#FC4C02]/10 rounded-xl">
                              正在查看
                            </span>
                          ) : isMember ? (
                            <button
                              onClick={() => {
                                const target = clubs.find((c) => c.id === club.id) || club;
                                handleSwitchClub(target);
                                setShowAllClubsModal(false);
                              }}
                              className="px-4 py-2 bg-[var(--rgm-card-3)] hover:opacity-90 text-[var(--rgm-text)] border border-[var(--rgm-border)] rounded-xl text-xs font-bold transition cursor-pointer"
                            >
                              切换查看
                            </button>
                          ) : inlineInviteClubId === club.id ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={inlineInviteCode}
                                onChange={(e) => setInlineInviteCode(e.target.value)}
                                placeholder="6位邀请码"
                                className="w-24 px-2.5 py-1.5 rounded-lg bg-[var(--rgm-card)] border border-amber-500/40 text-xs text-[var(--rgm-text)] uppercase"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  if (inlineInviteCode.trim()) {
                                    handleJoinClubDirect(club.id, inlineInviteCode.trim().toUpperCase());
                                    setInlineInviteClubId(null);
                                    setInlineInviteCode("");
                                  }
                                }}
                                className="px-3 py-1.5 bg-amber-600 text-white rounded-lg text-xs font-bold cursor-pointer"
                              >
                                加入
                              </button>
                              <button
                                type="button"
                                onClick={() => setInlineInviteClubId(null)}
                                className="px-2 py-1.5 text-xs text-[var(--rgm-text-muted)] cursor-pointer"
                              >
                                取消
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => {
                                if (club.join_mode === "invite") {
                                  setInlineInviteClubId(club.id);
                                  setInlineInviteCode("");
                                } else {
                                  handleJoinClubDirect(club.id);
                                }
                              }}
                              disabled={joiningClubId === club.id}
                              className={`px-4 py-2 text-white rounded-xl text-xs font-bold transition shadow-md cursor-pointer ${
                                club.join_mode === "invite"
                                  ? "bg-amber-600 hover:bg-amber-500 shadow-amber-600/20"
                                  : "bg-[#FC4C02] hover:bg-[#ff6426] shadow-[#FC4C02]/20"
                              }`}
                            >
                              {joiningClubId === club.id
                                ? "加入中..."
                                : club.join_mode === "invite"
                                ? "🔑 凭码加入"
                                : "+ 自由兼团"}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* One-Click Join Race Squad Modal */}
      {joiningRaceSquad && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setJoiningRaceSquad(null)}
        >
          <div
            className="bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-[#FC4C02]/15 text-[#FC4C02] border border-[#FC4C02]/30">
                  🏁 不限所在地 · 独立无大群 · 赛后1周关闭
                </span>
                <h3 className="text-lg font-black text-[var(--rgm-text)] mt-2">
                  加入 {joiningRaceSquad.race_name || joiningRaceSquad.name}
                </h3>
                <p className="text-xs text-[var(--rgm-text-2)] mt-0.5">
                  🗓️{" "}
                  {joiningRaceSquad.race_end_date && joiningRaceSquad.race_end_date !== joiningRaceSquad.race_date
                    ? `${joiningRaceSquad.race_date} ~ ${joiningRaceSquad.race_end_date}`
                    : joiningRaceSquad.race_date || "待定"}{" "}
                  · 📍 {joiningRaceSquad.race_location || joiningRaceSquad.city || "赛事地"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setJoiningRaceSquad(null)}
                className="p-1.5 rounded-xl text-[var(--rgm-text-muted)] hover:text-[var(--rgm-text)] hover:bg-[var(--rgm-card-2)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleJoinRaceSquad} className="space-y-3.5">
              <div>
                <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1.5">
                  {getSquadGroupLabel(joiningRaceSquad)}
                </label>
                {(() => {
                  const items = getSquadGroupOptionItems(joiningRaceSquad);
                  if (hasScheduledGroupOptions(items)) {
                    const groups = groupOptionItemsByStage(items);
                    return (
                      <div className="max-h-60 overflow-y-auto space-y-2.5 pr-1 mb-2">
                        {groups.map((grp) => (
                          <div key={grp.stage} className="space-y-1.5">
                            <div className="text-[11px] font-black text-[#FC4C02]">📅 {grp.stage}</div>
                            <div className="grid grid-cols-1 gap-1.5">
                              {grp.items.map((item) => {
                                const selected = joinSquadPace === item.value;
                                return (
                                  <button
                                    key={item.value}
                                    type="button"
                                    onClick={() => setJoinSquadPace(item.value)}
                                    className={`px-3 py-2 rounded-xl text-left border transition cursor-pointer ${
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
                    <div className="grid grid-cols-2 gap-2 mb-2">
                      {items.map((item) => (
                        <button
                          key={item.value}
                          type="button"
                          onClick={() => setJoinSquadPace(item.value)}
                          className={`px-2.5 py-2 rounded-xl text-xs font-bold border transition text-left cursor-pointer ${
                            joinSquadPace === item.value
                              ? "bg-[#FC4C02]/15 border-[#FC4C02] text-[#FC4C02]"
                              : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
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
                  value={joinSquadPace}
                  onChange={(e) => setJoinSquadPace(e.target.value)}
                  placeholder={getSquadGroupPlaceholder(joiningRaceSquad)}
                  className="w-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl px-3.5 py-2 text-xs text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">目标完赛成绩（选填）</label>
                <input
                  type="text"
                  value={joinSquadTargetTime}
                  onChange={(e) => setJoinSquadTargetTime(e.target.value)}
                  placeholder={getSquadTargetTimePlaceholder(joiningRaceSquad)}
                  className="w-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl px-3.5 py-2 text-xs text-[var(--rgm-text)] font-mono focus:outline-none focus:border-[#FC4C02]"
                />
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={joinSquadSyncPlan}
                  onChange={(e) => setJoinSquadSyncPlan(e.target.checked)}
                  className="mt-0.5 accent-[#FC4C02]"
                />
                <span className="text-xs text-[var(--rgm-text)] leading-relaxed">
                  <strong>同时添加到「我的参赛日历」</strong>
                  <span className="block text-[11px] text-[var(--rgm-text-2)]">
                    在个人主页与月历中自动同步该场比赛倒计时
                  </span>
                </span>
              </label>

              <div className="p-3.5 rounded-2xl bg-amber-500/12 border border-amber-500/35 space-y-1.5 text-xs">
                <div className="font-black text-amber-400">⚠️ 重要报名提醒：加入约跑团 ≠ 官方报名</div>
                <p className="text-[11px] text-[var(--rgm-text-2)] leading-relaxed">
                  加入本赛事参加者团或约跑仅用于跑友集结、配速分组与训练交流，并不等同于正式完成官方赛事报名！请务必前往官方报名链接或官方小程序完成正式报名与缴费。
                </p>
                {(joiningRaceSquad.official_url ||
                  joiningRaceSquad.registration_guide ||
                  joiningRaceSquad.registration_qr_url) && (
                  <button
                    type="button"
                    onClick={() => setSquadRegModalData(joiningRaceSquad)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-[11px] font-bold cursor-pointer"
                  >
                    📋 先看官方报名入口 / 链接 ›
                  </button>
                )}
              </div>

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setJoiningRaceSquad(null)}
                  className="flex-1 py-2.5 bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] text-[var(--rgm-text-2)] rounded-2xl text-xs font-bold transition cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={joiningRaceSquadSubmitting}
                  className="flex-1 py-2.5 bg-[#FC4C02] hover:bg-[#ff6426] disabled:opacity-50 text-white rounded-2xl text-xs font-bold transition shadow-lg shadow-[#FC4C02]/20 cursor-pointer"
                >
                  {joiningRaceSquadSubmitting ? "加入中..." : "确认一键加入"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create / Edit Event Modal (supports BOTH 线下约跑 group_run & 跑量挑战赛 distance_challenge) */}
      {showCreateEventModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={() => {
            setShowCreateEventModal(false);
            setEditingEvent(null);
          }}
        >
          <div
            className="bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4 my-8"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-lg font-black text-[var(--rgm-text)]">
                {editingEvent
                  ? eventType === "group_run"
                    ? "编辑线下约跑"
                    : "编辑跑量挑战赛"
                  : eventType === "group_run"
                  ? "🏃 发起本团线下约跑"
                  : "🏆 发起本团跑量挑战赛"}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowCreateEventModal(false);
                  setEditingEvent(null);
                }}
                className="p-1.5 rounded-xl text-[var(--rgm-text-muted)] hover:text-[var(--rgm-text)] hover:bg-[var(--rgm-card-2)] transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Event Type Switcher: 线下约跑 (default) vs 跑量挑战赛 */}
            {(currentRole === "owner" || currentRole === "coach" || user?.is_admin) && (
              <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                <button
                  type="button"
                  onClick={() => {
                    setEventType("group_run");
                    if (!editingEvent && eventTargetKm === 200) setEventTargetKm(15);
                  }}
                  className={`py-2 px-3 rounded-xl text-xs font-black transition cursor-pointer ${
                    eventType === "group_run"
                      ? "bg-[#FC4C02] text-white shadow-md shadow-[#FC4C02]/20"
                      : "text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                  }`}
                >
                  🏃 线下约跑 / 合练
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEventType("distance_challenge");
                    if (!editingEvent && eventTargetKm <= 42) setEventTargetKm(200);
                  }}
                  className={`py-2 px-3 rounded-xl text-xs font-black transition cursor-pointer ${
                    eventType === "distance_challenge"
                      ? "bg-blue-600 text-white shadow-md shadow-blue-600/20"
                      : "text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                  }`}
                >
                  🏆 跑量挑战赛
                </button>
              </div>
            )}

            <form onSubmit={handleCreateOrEditEvent} className="space-y-3">
              <div>
                <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">
                  {eventType === "group_run" ? "约跑标题 *" : "挑战赛标题 *"}
                </label>
                <input
                  type="text"
                  required
                  value={eventTitle}
                  onChange={(e) => setEventTitle(e.target.value)}
                  placeholder={
                    eventType === "group_run"
                      ? "例如: 周六世纪公园 15km 轻松有氧 LSD"
                      : "例如: 11月 200km 破风进阶挑战"
                  }
                  className="w-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl px-4 py-2.5 text-xs text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                />
              </div>

              {eventType === "group_run" ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">集合日期 *</label>
                      <input
                        type="date"
                        required
                        value={eventMeetDate}
                        onChange={(e) => setEventMeetDate(e.target.value)}
                        className="w-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl px-3.5 py-2.5 text-xs text-[var(--rgm-text)] font-mono focus:outline-none focus:border-[#FC4C02]"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">集合时间 *</label>
                      <input
                        type="time"
                        required
                        value={eventMeetTime}
                        onChange={(e) => setEventMeetTime(e.target.value)}
                        className="w-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl px-3.5 py-2.5 text-xs text-[var(--rgm-text)] font-mono focus:outline-none focus:border-[#FC4C02]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">集合地点 *</label>
                    <input
                      type="text"
                      required
                      value={eventLocation}
                      onChange={(e) => setEventLocation(e.target.value)}
                      placeholder="例如: 世纪公园 7 号门 / 徐汇滨江跑者驿站"
                      className="w-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl px-4 py-2.5 text-xs text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">预计跑量 (km)</label>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        step="0.5"
                        required
                        value={eventTargetKm}
                        onChange={(e) => setEventTargetKm(Number(e.target.value))}
                        className="w-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl px-3.5 py-2.5 text-xs text-[var(--rgm-text)] font-mono focus:outline-none focus:border-[#FC4C02]"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">配速分组（选填）</label>
                      <input
                        type="text"
                        value={eventPaceRequirement}
                        onChange={(e) => setEventPaceRequirement(e.target.value)}
                        placeholder="如 A组430 / B组515 / 慢跑600"
                        className="w-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl px-3.5 py-2.5 text-xs text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">人数上限（0为不限）</label>
                      <input
                        type="number"
                        min={0}
                        max={500}
                        value={eventMaxParticipants}
                        onChange={(e) => setEventMaxParticipants(Number(e.target.value) || 0)}
                        className="w-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl px-3.5 py-2.5 text-xs text-[var(--rgm-text)] font-mono focus:outline-none focus:border-[#FC4C02]"
                      />
                    </div>
                    {!editingEvent && (
                      <div>
                        <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">约跑频次</label>
                        <div className="flex gap-1.5">
                          <select
                            value={eventRepeatRule}
                            onChange={(e) => setEventRepeatRule(e.target.value as "none" | "weekly")}
                            className="flex-1 bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl px-3 py-2.5 text-xs text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                          >
                            <option value="none">单次约跑</option>
                            <option value="weekly">每周固定例跑</option>
                          </select>
                          {eventRepeatRule === "weekly" && (
                            <select
                              value={eventRepeatWeeks}
                              onChange={(e) => setEventRepeatWeeks(Number(e.target.value))}
                              className="w-20 bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl px-2 py-2.5 text-xs text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                            >
                              <option value={2}>2周</option>
                              <option value={4}>4周</option>
                              <option value={8}>8周</option>
                            </select>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Open Scope & Plaza Visibility */}
                  <div className="p-3.5 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] space-y-2.5">
                    <label className="text-xs font-bold text-[var(--rgm-text-2)] block">参与范围</label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEventOpenScope("club_only");
                          setEventPublishToPlaza(false);
                        }}
                        className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                          eventOpenScope === "club_only"
                            ? "bg-[#FC4C02]/15 border-[#FC4C02] text-[#FC4C02]"
                            : "bg-[var(--rgm-card)] border-[var(--rgm-border)] text-[var(--rgm-text-2)]"
                        }`}
                      >
                        🔒 仅限本团
                      </button>
                      <button
                        type="button"
                        onClick={() => setEventOpenScope("open_public")}
                        className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                          eventOpenScope === "open_public"
                            ? "bg-emerald-500/15 border-emerald-500 text-emerald-400"
                            : "bg-[var(--rgm-card)] border-[var(--rgm-border)] text-[var(--rgm-text-2)]"
                        }`}
                      >
                        🌐 不限跑团 · 跑后1周自动解散
                      </button>
                    </div>
                    {eventOpenScope === "open_public" && (
                      <label className="flex items-start gap-2 pt-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={eventPublishToPlaza}
                          onChange={(e) => setEventPublishToPlaza(e.target.checked)}
                          className="mt-0.5 accent-emerald-500"
                        />
                        <span className="text-[11px] text-[var(--rgm-text-2)] leading-relaxed">
                          <strong className="text-[var(--rgm-text)]">同时公开到同城约跑广场</strong>（不勾选则默认仅微信转发直达；任何人免加团即可一键报名，跑后满 1 周自动解散归档）
                        </span>
                      </label>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">目标跑量 (km) *</label>
                    <input
                      type="number"
                      min={1}
                      max={2000}
                      required
                      value={eventTargetKm}
                      onChange={(e) => setEventTargetKm(Number(e.target.value))}
                      className="w-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl px-4 py-2.5 text-xs text-[var(--rgm-text)] font-mono focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">开始日期</label>
                      <input
                        type="date"
                        value={eventStartDate}
                        onChange={(e) => setEventStartDate(e.target.value)}
                        className="w-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl px-3.5 py-2.5 text-xs text-[var(--rgm-text)] font-mono focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">结束日期</label>
                      <input
                        type="date"
                        value={eventEndDate}
                        onChange={(e) => setEventEndDate(e.target.value)}
                        className="w-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl px-3.5 py-2.5 text-xs text-[var(--rgm-text)] font-mono focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="text-xs font-bold text-[var(--rgm-text-2)] block mb-1">
                  {eventType === "group_run" ? "路线、补给与注意事项" : "挑战规则说明"}
                </label>
                <textarea
                  rows={3}
                  value={eventRules}
                  onChange={(e) => setEventRules(e.target.value)}
                  placeholder={
                    eventType === "group_run"
                      ? "例如: 绕世纪公园 3 圈，跑后拉伸合影，自带补给或门岗存包..."
                      : "完赛即可获得专属完赛电子勋章与跑团定制奖章..."
                  }
                  className="w-full bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] rounded-2xl px-4 py-2 text-xs text-[var(--rgm-text)] focus:outline-none focus:border-[#FC4C02]"
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateEventModal(false);
                    setEditingEvent(null);
                  }}
                  className="flex-1 py-3 bg-[var(--rgm-card-2)] hover:opacity-85 border border-[var(--rgm-border)] text-[var(--rgm-text)] rounded-2xl text-xs font-bold transition cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={savingClubEvent}
                  className={`flex-1 py-3 text-white rounded-2xl text-xs font-black transition shadow-lg cursor-pointer disabled:opacity-50 ${
                    eventType === "group_run"
                      ? "bg-[#FC4C02] hover:bg-orange-500 shadow-[#FC4C02]/25"
                      : "bg-blue-600 hover:bg-blue-500 shadow-blue-600/20"
                  }`}
                >
                  {savingClubEvent
                    ? "发布中..."
                    : editingEvent
                    ? "保存修改"
                    : eventType === "group_run"
                    ? "立即发布线下约跑"
                    : "立即发布跑量挑战"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Club Weekly & Monthly Report Modal (Owner Only) ── */}
      {showReportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4 overflow-y-auto">
          <div className="bg-[#141416] border border-amber-500/30 rounded-3xl max-w-2xl w-full p-6 sm:p-8 shadow-2xl space-y-6 my-8 max-h-[90vh] flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between pb-4 border-b border-white/10">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-amber-500/20 text-amber-300">
                  <BarChart3 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-black text-white flex items-center gap-2">
                    跑团专属战报与复盘
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
                      👑 团长专属
                    </span>
                  </h3>
                  <p className="text-xs text-zinc-400">仅跑团主理人有权查看与导出，方便一键转发微信群</p>
                </div>
              </div>
              <button
                onClick={() => setShowReportModal(false)}
                className="p-2 rounded-xl hover:bg-white/10 text-zinc-400 hover:text-white transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Period Selector Tabs */}
            <div className="space-y-3">
              <div className="flex gap-2 p-1 bg-white/5 rounded-2xl border border-white/10">
                <button
                  onClick={() => handleSwitchReportPeriod("week")}
                  className={`flex-1 py-2 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                    reportPeriodType === "week"
                      ? "bg-amber-500 text-black shadow-md shadow-amber-500/20"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <Calendar className="w-3.5 h-3.5" />
                  <span>周报 (Weekly)</span>
                </button>
                <button
                  onClick={() => handleSwitchReportPeriod("month")}
                  className={`flex-1 py-2 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                    reportPeriodType === "month"
                      ? "bg-amber-500 text-black shadow-md shadow-amber-500/20"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <Calendar className="w-3.5 h-3.5" />
                  <span>月报 (Monthly)</span>
                </button>
              </div>

              <div className="flex gap-2">
                <button
                  onClick={() => handleSwitchReportOffset(0)}
                  className={`flex-1 py-1.5 rounded-xl text-xs font-bold border transition ${
                    reportPeriodOffset === 0
                      ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                      : "bg-white/5 text-zinc-400 border-white/5 hover:bg-white/10"
                  }`}
                >
                  {reportPeriodType === "week" ? "本周战报" : "本月战报"}
                </button>
                <button
                  onClick={() => handleSwitchReportOffset(-1)}
                  className={`flex-1 py-1.5 rounded-xl text-xs font-bold border transition ${
                    reportPeriodOffset === -1
                      ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                      : "bg-white/5 text-zinc-400 border-white/5 hover:bg-white/10"
                  }`}
                >
                  {reportPeriodType === "week" ? "上周战报" : "上月战报"}
                </button>
              </div>

              {showSlowPaceRuleBanner && (
                <div className="p-3 rounded-2xl bg-amber-500/15 border border-amber-500/40 flex items-start justify-between gap-3">
                  <div className="text-[11px] text-amber-200 leading-relaxed">
                    <span className="font-black text-amber-300">📢 统计口径升级通知：</span>
                    跑团/大群战报在「仅去除越野配速」与「去除越野跑量/配速」模式下，现已同步剔除配速慢于 <strong className="font-mono">9&apos;00&quot;/km</strong> 的跑步记录，保障团内配速榜单公平（个人周报/月报不受影响）。
                  </div>
                  <button
                    type="button"
                    onClick={dismissSlowPaceBanner}
                    className="px-2.5 py-1 rounded-lg bg-amber-500 text-black text-[10px] font-black shrink-0 cursor-pointer"
                  >
                    我知道了
                  </button>
                </div>
              )}

              {/* Member Scope Selector */}
              <div className="flex items-center justify-between gap-2 p-2 bg-white/[0.03] rounded-2xl border border-white/10">
                <span className="text-[11px] font-bold text-zinc-300 px-1">👥 人员口径</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleSwitchReportMemberScope("primary_only")}
                    className={`py-1 px-2.5 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                      reportMemberScope === "primary_only"
                        ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                        : "bg-white/5 text-zinc-400 border-white/5 hover:text-white"
                    }`}
                  >
                    仅主跑团成员 (默认)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchReportMemberScope("all")}
                    className={`py-1 px-2.5 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                      reportMemberScope === "all"
                        ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                        : "bg-white/5 text-zinc-400 border-white/5 hover:text-white"
                    }`}
                  >
                    全员 (含副团成员)
                  </button>
                </div>
              </div>

              {/* Trail running filter selector */}
              <div className="p-2 bg-white/[0.03] rounded-2xl border border-white/10 space-y-1.5">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-bold text-zinc-300 flex items-center gap-1">
                    🏔️ 越野跑统计口径
                  </span>
                  {reportData && Number(reportData.trail_activities_count || 0) > 0 && (
                    <span className="text-[10px] text-amber-400 font-mono">
                      本周期含越野 {reportData.trail_activities_count} 次 ({reportData.trail_distance_km} km)
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    onClick={() => handleSwitchReportTrailMode("include")}
                    className={`py-1.5 px-2 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                      reportTrailMode === "include"
                        ? "bg-amber-500/20 text-amber-300 border-amber-500/40 shadow-sm"
                        : "bg-white/5 text-zinc-400 border-white/5 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    包含越野 (默认)
                  </button>
                  <button
                    onClick={() => handleSwitchReportTrailMode("exclude_pace")}
                    className={`py-1.5 px-2 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                      reportTrailMode === "exclude_pace"
                        ? "bg-amber-500/20 text-amber-300 border-amber-500/40 shadow-sm"
                        : "bg-white/5 text-zinc-400 border-white/5 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    仅去除越野配速
                  </button>
                  <button
                    onClick={() => handleSwitchReportTrailMode("exclude_all")}
                    className={`py-1.5 px-2 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                      reportTrailMode === "exclude_all"
                        ? "bg-amber-500/20 text-amber-300 border-amber-500/40 shadow-sm"
                        : "bg-white/5 text-zinc-400 border-white/5 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    去除越野跑量/配速
                  </button>
                </div>
                <p className="text-[10px] text-zinc-400 px-1 pt-0.5">
                  💡 规则提示：后两项已同步剔除配速慢于 <span className="text-amber-300 font-mono font-bold">9&apos;00&quot;/km</span> 的打卡记录
                  {reportData && Number(reportData.slow_activities_count || 0) > 0
                    ? `（本周期共 ${reportData.slow_activities_count} 次慢配速 / ${reportData.slow_distance_km || 0} km）`
                    : ""}
                  。
                </p>
              </div>

              {/* View mode switcher */}
              <div className="flex gap-2 p-1 bg-black/40 rounded-xl border border-white/5">
                <button
                  onClick={() => setReportViewMode("poster")}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                    reportViewMode === "poster"
                      ? "bg-gradient-to-r from-amber-500 to-amber-600 text-black shadow-md font-black"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>🎨 战报海报图片样式</span>
                </button>
                <button
                  onClick={() => setReportViewMode("text")}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                    reportViewMode === "text"
                      ? "bg-gradient-to-r from-amber-500 to-amber-600 text-black shadow-md font-black"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>💬 微信群转发文本</span>
                </button>
              </div>
            </div>

            {/* Content Area */}
            {loadingReport ? (
              <div className="py-16 flex flex-col items-center justify-center gap-3">
                <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
                <span className="text-xs text-zinc-400">正在汇算团队跑步大数据...</span>
              </div>
            ) : reportData ? (
              <div className="flex-1 overflow-y-auto space-y-5 pr-1 custom-scrollbar">
                {/* ── POSTER VIEW ── */}
                {reportViewMode === "poster" ? (
                  <div className="p-1">
                    <div className="bg-gradient-to-b from-[#11141d] via-[#151824] to-[#0c0d14] border-2 border-amber-500/40 rounded-3xl p-6 sm:p-7 shadow-2xl space-y-6">
                      {/* Top Branding Header */}
                      <div className="flex items-center justify-between pb-4 border-b border-white/10">
                        <div className="flex items-center gap-3">
                          <img
                            src={currentClub?.logo_url || "/logo.png"}
                            alt=""
                            className="w-12 h-12 rounded-full object-cover border-2 border-amber-400 shadow-md"
                          />
                          <div>
                            <h4 className="text-base font-black text-white">{reportData.club_name || currentClub?.name}</h4>
                            <span className="text-[11px] font-bold text-amber-400">👑 跑团官方战报 · 荣誉榜</span>
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-xs font-black text-white">{reportData.period_label}</div>
                          <div className="text-[10px] text-zinc-400 font-mono">{reportData.date_range_str}</div>
                          {reportData.trail_mode && reportData.trail_mode !== "include" && (
                            <div className="mt-1 inline-block px-2 py-0.5 rounded-full text-[9px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              {reportData.trail_mode === "exclude_pace" ? "⏱️ 均速已去越野及>9'00\"/km" : "🛣️ 已去越野与>9'00\"/km跑量配速"}
                            </div>
                          )}
                          <div className="mt-1 inline-block ml-1 px-2 py-0.5 rounded-full text-[9px] font-bold bg-white/10 text-zinc-300 border border-white/15">
                            {reportData.member_scope === "all" ? "全员口径" : "⭐ 仅主跑团成员"}
                          </div>
                        </div>
                      </div>

                      {/* Hero Total Mileage */}
                      <div className="bg-gradient-to-br from-[#fc4c02]/15 via-amber-500/10 to-transparent border border-[#fc4c02]/30 rounded-2xl p-5 text-center space-y-1">
                        <span className="text-[10px] font-bold text-zinc-400 tracking-wider uppercase">全团累计奔跑总里程</span>
                        <div className="flex items-baseline justify-center gap-2">
                          <span className="text-5xl sm:text-6xl font-black text-[#fc4c02] font-mono tracking-tight">{reportData.total_distance_km}</span>
                          <span className="text-2xl font-black text-amber-400">KM</span>
                        </div>
                        <p className="text-[11px] text-zinc-500">汇聚全员热血汗水 · 每一步都在突破极限</p>
                      </div>

                      {/* 4-Metrics Bar */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div className="bg-white/[0.04] border border-white/[0.07] rounded-xl p-3 space-y-0.5">
                          <span className="text-[10px] text-zinc-400">队员出勤率</span>
                          <div className="text-lg font-black text-white">{reportData.attendance_rate_pct}%</div>
                          <span className="text-[9px] text-zinc-500">({reportData.active_members_count}/{reportData.total_members_count}人)</span>
                        </div>
                        <div className="bg-white/[0.04] border border-white/[0.07] rounded-xl p-3 space-y-0.5">
                          <span className="text-[10px] text-zinc-400">全团均速</span>
                          <div className="text-lg font-black text-white font-mono">{reportData.avg_pace_str}</div>
                          <span className="text-[9px] text-zinc-500">有效巡航</span>
                        </div>
                        <div className="bg-white/[0.04] border border-white/[0.07] rounded-xl p-3 space-y-0.5">
                          <span className="text-[10px] text-zinc-400">累计爬升</span>
                          <div className="text-lg font-black text-white">+{reportData.total_elevation_gain_m}m</div>
                          <span className="text-[9px] text-zinc-500">克服重力</span>
                        </div>
                        <div className="bg-white/[0.04] border border-white/[0.07] rounded-xl p-3 space-y-0.5">
                          <span className="text-[10px] text-zinc-400">打卡人次</span>
                          <div className="text-lg font-black text-white">{reportData.total_activities_count} 次</div>
                          <span className="text-[9px] text-zinc-500">坚持印记</span>
                        </div>
                      </div>

                      {/* 🏆 Podium Top 3 */}
                      <div className="bg-white/[0.03] border border-amber-500/25 rounded-2xl p-4 space-y-2.5">
                        <div className="text-xs font-bold text-amber-400 flex items-center gap-1.5">
                          <Trophy className="w-4 h-4" />
                          <span>荣誉三甲领奖台</span>
                        </div>
                        {reportData.podium && reportData.podium.length > 0 ? (
                          <div className="space-y-2">
                            {reportData.podium.map((p: any, idx: number) => (
                              <div
                                key={p.user_id}
                                className={`flex items-center justify-between p-2.5 rounded-xl border ${
                                  idx === 0
                                    ? "bg-amber-500/10 border-amber-500/40 shadow-sm"
                                    : idx === 1
                                    ? "bg-slate-400/10 border-slate-400/30"
                                    : "bg-amber-700/10 border-amber-700/30"
                                }`}
                              >
                                <div className="flex items-center gap-2.5">
                                  <span className="text-base font-black">
                                    {idx === 0 ? "🥇 冠军" : idx === 1 ? "🥈 亚军" : "🥉 季军"}
                                  </span>
                                  <img
                                    src={
                                      p.avatar_url ||
                                      "/defaults/default-avatar.svg"
                                    }
                                    alt=""
                                    className="w-7 h-7 rounded-full object-cover"
                                  />
                                  <div>
                                    <div className="text-xs font-black text-white">{p.display_name}</div>
                                    <div className="text-[10px] text-zinc-400">
                                      {p.runs_count} 次打卡 · 均速 {p.avg_pace_str}
                                    </div>
                                  </div>
                                </div>
                                <div className="text-right">
                                  <span className="text-sm font-black text-[#fc4c02] font-mono">{p.distance_km}</span>
                                  <span className="text-[10px] text-zinc-500 ml-1">km</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="text-center py-3 text-xs text-zinc-500">本周期暂无打卡记录</div>
                        )}
                      </div>

                      {/* 🌟 Highlights */}
                      {(reportData.hardcore_runner || reportData.longest_run) && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {reportData.hardcore_runner && (
                            <div className="bg-sky-500/[0.06] border border-sky-500/25 rounded-xl p-3 space-y-0.5">
                              <span className="text-[10px] font-bold text-sky-400">🌟 毅力先锋</span>
                              <div className="text-xs font-black text-white">{reportData.hardcore_runner.display_name}</div>
                              <div className="text-[10px] text-zinc-400">
                                打卡 {reportData.hardcore_runner.runs_count} 次 · {reportData.hardcore_runner.distance_km} km
                              </div>
                            </div>
                          )}
                          {reportData.longest_run && (
                            <div className="bg-sky-500/[0.06] border border-sky-500/25 rounded-xl p-3 space-y-0.5">
                              <span className="text-[10px] font-bold text-sky-400">🚀 最长突破</span>
                              <div className="text-xs font-black text-white">{reportData.longest_run.runner_name}</div>
                              <div className="text-[10px] text-zinc-400">
                                单次 {reportData.longest_run.distance_km} km · {reportData.longest_run.avg_pace_str}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* 💡 Renato Canova Review */}
                      <div className="bg-gradient-to-br from-purple-500/10 via-[#181624] to-[#181624] border border-purple-500/35 rounded-2xl p-4 space-y-1.5">
                        <div className="text-xs font-bold text-purple-400 flex items-center gap-1.5">
                          <Sparkles className="w-4 h-4" />
                          <span>Renato Canova 科学耐力团队复盘</span>
                        </div>
                        <p className="text-xs text-zinc-300 leading-relaxed italic">“{reportData.canova_critique}”</p>
                      </div>

                      {/* Bottom Stamp & Pure Mini-Program QR Code */}
                      <div className="flex items-center justify-between gap-4 pt-4 border-t border-white/10">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-black text-white tracking-wider">万跑团</span>
                            <span className="px-2 py-0.5 rounded text-[9px] font-black tracking-wider text-amber-400 border border-amber-400/60">
                              官方认证战报
                            </span>
                          </div>
                          <div className="text-xs font-bold text-amber-300">微信扫码打开万跑团小程序</div>
                          <div className="text-[10px] text-zinc-500">万跑团 · 科学耐力训练与跑团系统</div>
                        </div>
                        {(reportData.qrcode_base64 || reportData.qrcode_url) && (
                          <div className="shrink-0 flex flex-col items-center gap-1">
                            <div className="p-1.5 bg-white rounded-xl shadow-md">
                              <img
                                src={
                                  reportData.qrcode_base64
                                    ? `data:image/jpeg;base64,${reportData.qrcode_base64}`
                                    : reportData.qrcode_url
                                }
                                alt="万跑团小程序码"
                                className="w-16 h-16 sm:w-20 sm:h-20 object-contain"
                              />
                            </div>
                            <span className="text-[10px] text-zinc-400 font-medium">微信扫码体验</span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  /* ── TEXT VIEW ── */
                  <div className="bg-[#0e0e11] border border-emerald-500/30 rounded-2xl p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
                        <MessageCircle className="w-4 h-4" />
                        微信群转发排版预览
                      </span>
                      <span className="text-[10px] text-zinc-500 font-mono">支持直接复制</span>
                    </div>
                    <pre className="p-3 bg-black/60 rounded-xl text-[11px] text-zinc-200 font-mono whitespace-pre-wrap leading-relaxed max-h-96 overflow-y-auto custom-scrollbar border border-white/5">
                      {reportData.forward_text}
                    </pre>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-zinc-500">无法加载战报数据</div>
            )}

            {/* Footer Actions */}
            <div className="flex flex-col sm:flex-row gap-2.5 pt-3 border-t border-white/10">
              {reportViewMode === "poster" ? (
                <>
                  <button
                    onClick={handleDownloadPosterImage}
                    disabled={!reportData}
                    className="flex-1 py-3 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 disabled:opacity-50 text-black rounded-2xl text-xs font-black transition shadow-lg shadow-amber-500/20 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <ImageIcon className="w-4 h-4" />
                    <span>🖼️ 下载海报长图 (PNG)</span>
                  </button>
                  <button
                    onClick={handleCopyReportText}
                    disabled={!reportData}
                    className="py-3 px-4 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-400 border border-emerald-500/30 rounded-2xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {copiedReportText ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    <span>{copiedReportText ? "已复制！" : "📋 复制文本"}</span>
                  </button>
                  <button
                    onClick={handleExportReportFile}
                    disabled={!reportData}
                    className="py-3 px-4 bg-white/10 hover:bg-white/15 disabled:opacity-50 text-zinc-200 rounded-2xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer border border-white/10"
                  >
                    <Download className="w-4 h-4" />
                    <span>导出</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    onClick={handleCopyReportText}
                    disabled={!reportData}
                    className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-2xl text-xs font-black transition shadow-lg shadow-emerald-600/20 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {copiedReportText ? (
                      <>
                        <Check className="w-4 h-4 text-white" />
                        <span>已复制到剪贴板，可直接发微信群！</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" />
                        <span>📋 一键复制微信群转发文本</span>
                      </>
                    )}
                  </button>
                  <button
                    onClick={handleExportReportFile}
                    disabled={!reportData}
                    className="py-3 px-5 bg-white/10 hover:bg-white/15 disabled:opacity-50 text-zinc-200 rounded-2xl text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer border border-white/10"
                  >
                    <Download className="w-4 h-4" />
                    <span>📥 导出战报文本</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Modal: Dissolve Club Confirmation (Owner / Admin) ── */}
      {showDissolveModal && currentClub && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-[#141416] border border-red-500/30 rounded-3xl p-6 sm:p-8 shadow-2xl">
            <button
              onClick={() => {
                setShowDissolveModal(false);
                setDissolveConfirmName("");
              }}
              className="absolute top-6 right-6 p-2 rounded-full text-zinc-400 hover:text-white hover:bg-white/5"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-2xl bg-red-500/20 border border-red-500/30 flex items-center justify-center text-red-400 shrink-0">
                <Trash2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-white">解散并删除跑团</h3>
                <p className="text-xs text-zinc-400">仅跑团团长与超级管理员有权操作</p>
              </div>
            </div>

            <div className="space-y-4 text-xs">
              <div className="p-3.5 bg-white/5 border border-white/10 rounded-2xl space-y-2">
                <div className="flex justify-between">
                  <span className="text-zinc-400">待解散跑团:</span>
                  <span className="font-bold text-white">{currentClub.name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">跑团成员数:</span>
                  <span className="text-zinc-300">{dashboardMetrics?.members_count || members.length || 1} 人</span>
                </div>
              </div>

              {/* Data Safety Reassurance */}
              <div className="p-3.5 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl space-y-1.5">
                <div className="font-bold text-emerald-400 flex items-center gap-1.5 text-xs">
                  <Shield className="w-4 h-4 text-emerald-400" />
                  队员个人数据安全保障
                </div>
                <p className="text-[11px] text-emerald-300/90 leading-relaxed">
                  本操作仅解散跑团组织与成员从属关系。全体队员的<strong>个人账号、个人跑者档案、历史打卡记录、GPS轨迹与生理负荷数据将 100% 完整保留</strong>，不受任何影响！
                </p>
              </div>

              <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-2xl">
                <p className="text-[11px] text-red-300/90 leading-relaxed">
                  ⚠️ 跑团解散后无法恢复，跑团活动及团队排行榜将被清理。
                </p>
              </div>

              <form onSubmit={handleDissolveClub} className="space-y-4 pt-2">
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1.5">
                    请输入跑团全名 <span className="text-red-400 font-bold">"{currentClub.name}"</span> 确认解散：
                  </label>
                  <input
                    type="text"
                    required
                    value={dissolveConfirmName}
                    onChange={(e) => setDissolveConfirmName(e.target.value)}
                    placeholder={currentClub.name}
                    className="w-full px-3.5 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
                  />
                </div>

                <div className="flex items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowDissolveModal(false);
                      setDissolveConfirmName("");
                    }}
                    className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-300 text-xs font-bold transition"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={dissolving || dissolveConfirmName.trim() !== currentClub.name.trim()}
                    className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-40 disabled:hover:bg-red-600 text-white text-xs font-bold transition shadow-lg shadow-red-600/30 flex items-center justify-center gap-1.5"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>{dissolving ? "解散中..." : "确认解散跑团"}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal: Mentorship Bind / Invite (🥋 师徒传帮带结对弹窗) ── */}
      {showMentorshipBindModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="relative w-full max-w-lg bg-[#141416] border border-emerald-500/30 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-5">
            <button
              onClick={() => setShowMentorshipBindModal(false)}
              className="absolute top-6 right-6 p-2 rounded-full text-zinc-400 hover:text-white hover:bg-white/5"
            >
              <X className="w-5 h-5" />
            </button>
            <div>
              <h3 className="text-lg font-black text-white flex items-center gap-2">
                <span>🥋 师徒传帮带 · 1对1结对</span>
              </h3>
              <p className="text-xs text-zinc-400 mt-1">
                每位队员可绑定 1 位师傅，每位师傅最多可同时带 3 位徒弟。在同一个大群内（如复旦戈大群）支持跨跑团结对，师傅可查看徒弟全部训练与睡眠恢复数据。
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setMentorshipBindRole("as_mentee")}
                className={`py-2.5 px-3 rounded-2xl text-xs font-bold border transition ${
                  mentorshipBindRole === "as_mentee"
                    ? "bg-emerald-500/20 border-emerald-400 text-emerald-200"
                    : "bg-white/5 border-white/10 text-zinc-400 hover:text-white"
                }`}
              >
                🙏 我要拜师（输入师傅ID）
              </button>
              <button
                type="button"
                onClick={() => setMentorshipBindRole("as_mentor")}
                className={`py-2.5 px-3 rounded-2xl text-xs font-bold border transition ${
                  mentorshipBindRole === "as_mentor"
                    ? "bg-emerald-500/20 border-emerald-400 text-emerald-200"
                    : "bg-white/5 border-white/10 text-zinc-400 hover:text-white"
                }`}
              >
                🥋 我要收徒（输入徒弟ID）
              </button>
            </div>

            <form onSubmit={handleBindMentorshipWeb} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-zinc-300 mb-1.5">
                  {mentorshipBindRole === "as_mentee"
                    ? "输入师傅的跑者 ID（或从下方本团成员快捷选择）："
                    : "输入徒弟的跑者 ID（或从下方本团成员快捷选择）："}
                </label>
                <input
                  type="text"
                  required
                  value={mentorshipTargetUid}
                  onChange={(e) => setMentorshipTargetUid(e.target.value)}
                  placeholder="例如 user_xxxx 或 wx_xxxx"
                  className="w-full px-3.5 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-emerald-400"
                />
              </div>

              {members.length > 1 && (
                <div>
                  <span className="block text-[11px] text-zinc-400 mb-1.5">本团成员快捷点选（跨团成员请直接输入对方跑者ID）：</span>
                  <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto p-2 bg-black/30 rounded-xl border border-white/5">
                    {members
                      .filter((m: any) => m.user_id !== user?.id)
                      .map((m: any) => (
                        <button
                          key={m.user_id}
                          type="button"
                          onClick={() => setMentorshipTargetUid(m.user_id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                            mentorshipTargetUid === m.user_id
                              ? "bg-emerald-500 text-black font-bold"
                              : "bg-white/5 text-zinc-300 hover:bg-white/10"
                          }`}
                        >
                          {m.display_name}
                        </button>
                      ))}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowMentorshipBindModal(false)}
                  className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-300 text-xs font-bold transition"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={bindingMentorship || !mentorshipTargetUid.trim()}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-black text-xs font-black transition"
                >
                  {bindingMentorship ? "结对中..." : "确认结对"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Modal: Mentee Full Training & Rest Data Detail (🥋 师傅专属查看徒弟全量训练与恢复档案) ── */}
      {selectedMenteeDetail?.mentee && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="relative w-full max-w-3xl max-h-[88vh] overflow-y-auto bg-[#141416] border border-emerald-500/30 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
            <button
              onClick={() => setSelectedMenteeDetail(null)}
              className="absolute top-6 right-6 p-2 rounded-full text-zinc-400 hover:text-white hover:bg-white/5"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center justify-between gap-4 pr-8">
              <div className="flex items-center gap-3.5">
                <img
                  src={
                    selectedMenteeDetail.mentee.avatar_url ||
                    "/defaults/default-avatar.svg"
                  }
                  alt={selectedMenteeDetail.mentee.display_name}
                  className="w-14 h-14 rounded-full object-cover border-2 border-emerald-500/40"
                />
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-lg font-black text-white">{selectedMenteeDetail.mentee.display_name}</h3>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                      🥋 师徒专属全量档案（含保密轨迹与HRV）
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    所属跑团：{(selectedMenteeDetail.mentee.clubs || []).join(" · ") || "同大群成员"} · 全马PB：
                    {selectedMenteeDetail.mentee.marathon_pb_str || "—"}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => {
                    const mId = selectedMenteeDetail.mentee.mentee_id || selectedMenteeDetail.mentee.user_id;
                    setSelectedMenteeDetail(null);
                    router.push(`/dashboard/analysis?student_user_id=${encodeURIComponent(mId)}`);
                  }}
                  className="px-3.5 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/35 text-cyan-300 text-xs font-bold transition"
                >
                  📊 生理与VDOT全景 ›
                </button>
                <button
                  onClick={() =>
                    handleUnbindMentorshipWeb(
                      user?.id,
                      selectedMenteeDetail.mentee.mentee_id,
                      selectedMenteeDetail.mentee.display_name
                    )
                  }
                  className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-bold transition"
                >
                  解除师徒关系
                </button>
              </div>
            </div>

            {/* Rest & Recovery Metrics Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-[#1b1e24] border border-white/10 rounded-2xl p-3.5">
                <span className="text-[11px] text-zinc-400">💓 最新静息心率</span>
                <div className="text-lg font-black text-emerald-300 mt-0.5">
                  {selectedMenteeDetail.mentee.rest_summary?.latest_resting_hr || "—"}{" "}
                  <span className="text-xs font-normal text-zinc-400">bpm</span>
                </div>
              </div>
              <div className="bg-[#1b1e24] border border-white/10 rounded-2xl p-3.5">
                <span className="text-[11px] text-zinc-400">📈 最新晨起 HRV</span>
                <div className="text-lg font-black text-cyan-300 mt-0.5">
                  {selectedMenteeDetail.mentee.rest_summary?.latest_hrv || "—"}{" "}
                  <span className="text-xs font-normal text-zinc-400">ms</span>
                </div>
              </div>
              <div className="bg-[#1b1e24] border border-white/10 rounded-2xl p-3.5">
                <span className="text-[11px] text-zinc-400">😴 睡眠得分 / 时长</span>
                <div className="text-lg font-black text-purple-300 mt-0.5">
                  {selectedMenteeDetail.mentee.rest_summary?.latest_sleep_score || "—"}分{" "}
                  <span className="text-xs font-normal text-zinc-400">
                    ({selectedMenteeDetail.mentee.rest_summary?.latest_sleep_hours || "—"}h)
                  </span>
                </div>
              </div>
              <div className="bg-[#1b1e24] border border-white/10 rounded-2xl p-3.5">
                <span className="text-[11px] text-zinc-400">⚡ 疲劳指数 TSB / 伤痛</span>
                <div className="text-lg font-black text-amber-300 mt-0.5">
                  TSB {selectedMenteeDetail.mentee.training_summary?.tsb ?? 0}{" "}
                  <span className="text-xs font-normal text-zinc-400">
                    · {selectedMenteeDetail.mentee.rest_summary?.injury_note || "无伤痛"}
                  </span>
                </div>
              </div>
            </div>

            {/* 14-Day Biometrics & Sleep Log */}
            {(selectedMenteeDetail.mentee.rest_summary?.recent_biometrics || []).length > 0 && (
              <div className="bg-[#181a20] border border-white/10 rounded-2xl p-4 space-y-2.5">
                <h4 className="text-xs font-bold text-emerald-300">🛌 近 14 日晨起静息心率 · HRV · 睡眠恢复记录</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto">
                  {selectedMenteeDetail.mentee.rest_summary.recent_biometrics.map((b: any, idx: number) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between px-3 py-2 rounded-xl bg-black/30 border border-white/5 text-xs"
                    >
                      <span className="font-bold text-zinc-300">{b.date}</span>
                      <span className="text-zinc-400">
                        静息 {b.resting_hr || "—"} · HRV {b.hrv || "—"} · 睡眠 {b.sleep_score || "—"}分
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Recent Running Activities */}
            <div className="bg-[#181a20] border border-white/10 rounded-2xl p-4 space-y-3">
              <h4 className="text-xs font-bold text-white">
                🏃 最近跑步训练记录（近7天 {selectedMenteeDetail.mentee.training_summary?.week_km || 0}km · 本月{" "}
                {selectedMenteeDetail.mentee.training_summary?.month_km || 0}km）
              </h4>
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {(selectedMenteeDetail.recent_activities || []).map((act: any) => (
                  <div
                    key={act.id}
                    className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-black/30 border border-white/5 text-xs"
                  >
                    <div>
                      <div className="font-bold text-white">
                        {act.name} · {act.distance_km} km
                      </div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">
                        配速 {act.avg_pace} · 心率 {act.average_heartrate || "—"} bpm · TRIMP {act.trimp || "—"}
                      </div>
                    </div>
                    <span className="text-[11px] text-zinc-500">{String(act.start_time || "").slice(0, 10)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {user?.id && (
        <PersonalReportModal
          isOpen={showPersonalReportModal}
          onClose={() => setShowPersonalReportModal(false)}
          userId={user.id}
        />
      )}

      {showScheduleImportModal && currentClub?.id && user?.id && (
        <CoachScheduleImportModal
          isOpen={showScheduleImportModal}
          clubId={currentClub.id}
          coachUid={user.id}
          students={coachCockpit?.students || []}
          onClose={() => setShowScheduleImportModal(false)}
          onAssignedSuccess={async (result?: any) => {
            await loadClubDetails(currentClub.id, user.id);
            await loadCoachTemplates();
            await loadClubPlanBatches(currentClub.id);
            if (result?.as_draft && (coachPlanFilter === "published" || coachPlanFilter === "none")) {
              setCoachPlanFilter("draft_pending");
            }
          }}
          onNavigateToDrafts={() => {
            setShowScheduleImportModal(false);
            setCoachViewMode("compass");
            setCoachStatusFilter("all");
            setCoachGroupFilter("all");
            setCoachPlanFilter("draft_pending");
          }}
        />
      )}

      {/* ── 🛡️ 防误触：团长移出队员二次确认弹窗 (Anti-Misoperation Remove Member Modal) ── */}
      {removeMemberTarget && currentClub && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-[#141416] border border-rose-500/40 rounded-3xl p-6 sm:p-7 shadow-2xl space-y-5">
            <button
              onClick={() => {
                setRemoveMemberTarget(null);
                setRemoveMemberChecked(false);
              }}
              className="absolute top-5 right-5 p-2 rounded-full text-zinc-400 hover:text-white hover:bg-white/5"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2.5 text-rose-400">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h3 className="text-base font-black text-white">防误触 · 移出跑团成员确认</h3>
            </div>

            <div className="flex items-center gap-3.5 p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30">
              <img
                src={
                  removeMemberTarget.avatar_url ||
                  "/defaults/default-avatar.svg"
                }
                alt={removeMemberTarget.display_name}
                className="w-12 h-12 rounded-full object-cover border border-rose-500/40 shrink-0"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-black text-white text-sm truncate">
                    {removeMemberTarget.display_name || "该成员"}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/20 text-rose-300">
                    {removeMemberTarget.role === "coach" ? "🧢 教练" : "🏃 队员"}
                  </span>
                </div>
                <p className="text-xs text-zinc-400 mt-0.5">
                  加入时间：{String(removeMemberTarget.joined_at_display || removeMemberTarget.joined_at || "近期").slice(0, 16)} · 本月 {removeMemberTarget.month_km ?? 0} km
                </p>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-[#18181c] border border-white/10 text-xs text-zinc-300 space-y-2 leading-relaxed">
              <div className="font-bold text-white">📌 移出影响说明（请仔细核对）：</div>
              <div>
                1. 移出后，【{removeMemberTarget.display_name}】将离开跑团【{currentClub.name}】，不再参与本团排行榜与打卡动态。
              </div>
              <div className="text-emerald-400 font-semibold">
                2. 🛡️ 该跑友个人的所有历史运动记录、手表绑定与跑力档案 100% 完整保留，不受任何影响。
              </div>
            </div>

            <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-rose-500/35 bg-rose-500/10 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={removeMemberChecked}
                onChange={(e) => setRemoveMemberChecked(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-rose-500"
              />
              <span className="text-xs font-bold text-white leading-snug">
                我已核对【{removeMemberTarget.display_name}】身份，确认将其移出跑团【{currentClub.name}】
              </span>
            </label>

            <div className="flex items-center gap-3 pt-1">
              <button
                onClick={() => {
                  setRemoveMemberTarget(null);
                  setRemoveMemberChecked(false);
                }}
                className="flex-1 py-2.5 rounded-2xl bg-white/10 hover:bg-white/15 text-xs font-bold text-zinc-200 transition"
              >
                取消，保留队员
              </button>
              <button
                disabled={!removeMemberChecked || removeMemberCountdown > 0 || removingMemberLoading}
                onClick={confirmRemoveMemberExecution}
                className={`flex-1 py-2.5 rounded-2xl text-xs font-black transition ${
                  !removeMemberChecked || removeMemberCountdown > 0
                    ? "bg-zinc-700 text-zinc-400 cursor-not-allowed"
                    : "bg-rose-600 hover:bg-rose-500 text-white shadow-lg shadow-rose-600/30"
                }`}
              >
                {removingMemberLoading
                  ? "正在移出..."
                  : removeMemberCountdown > 0
                  ? `请核对信息 (${removeMemberCountdown}s)`
                  : removeMemberChecked
                  ? "确认移出该队员"
                  : "请先勾选确认"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── 🛡️ 防误触：队员主动退出跑团二次确认弹窗 (Anti-Misoperation Leave Club Modal) ── */}
      {showLeaveClubModal && currentClub && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="relative w-full max-w-md bg-[#141416] border border-rose-500/40 rounded-3xl p-6 sm:p-7 shadow-2xl space-y-5">
            <button
              onClick={() => {
                setShowLeaveClubModal(false);
                setLeaveClubChecked(false);
              }}
              className="absolute top-5 right-5 p-2 rounded-full text-zinc-400 hover:text-white hover:bg-white/5"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2.5 text-rose-400">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h3 className="text-base font-black text-white">防误触 · 退出跑团确认</h3>
            </div>

            <div className="flex items-center gap-3.5 p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30">
              <img
                src={currentClub.logo_url || "/logo.png"}
                alt={currentClub.name}
                className="w-12 h-12 rounded-2xl object-cover border border-rose-500/40 shrink-0"
              />
              <div className="min-w-0">
                <div className="font-black text-white text-sm truncate">{currentClub.name}</div>
                <p className="text-xs text-zinc-400 mt-0.5">
                  📍 {currentClub.city || "上海"} · 当前角色：{currentRole === "coach" ? "🧢 认证教练" : "🏃 跑团成员"}
                </p>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-[#18181c] border border-white/10 text-xs text-zinc-300 space-y-2 leading-relaxed">
              <div className="font-bold text-white">📌 退出跑团说明：</div>
              <div>
                1. 退出后，您将离开【{currentClub.name}】的月度英雄榜、跑友圈打卡动态与跑团约跑活动。
              </div>
              <div className="text-emerald-400 font-semibold">
                2. 🛡️ 您的所有个人跑步记录、手表连接、VDOT 跑力与个人训练计划 100% 完整保留，绝不丢失。
              </div>
              <div>
                3. 若本跑团开启了邀请码准入，后续重新加入需再次输入邀请码。
              </div>
            </div>

            <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-rose-500/35 bg-rose-500/10 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={leaveClubChecked}
                onChange={(e) => setLeaveClubChecked(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-rose-500"
              />
              <span className="text-xs font-bold text-white leading-snug">
                我已了解退出影响，确认主动退出【{currentClub.name}】
              </span>
            </label>

            <div className="flex items-center gap-3 pt-1">
              <button
                onClick={() => {
                  setShowLeaveClubModal(false);
                  setLeaveClubChecked(false);
                }}
                className="flex-1 py-2.5 rounded-2xl bg-white/10 hover:bg-white/15 text-xs font-bold text-zinc-200 transition"
              >
                我再想想
              </button>
              <button
                disabled={!leaveClubChecked || leaveClubCountdown > 0 || leavingClubLoading}
                onClick={confirmLeaveClubExecution}
                className={`flex-1 py-2.5 rounded-2xl text-xs font-black transition ${
                  !leaveClubChecked || leaveClubCountdown > 0
                    ? "bg-zinc-700 text-zinc-400 cursor-not-allowed"
                    : "bg-rose-600 hover:bg-rose-500 text-white shadow-lg shadow-rose-600/30"
                }`}
              >
                {leavingClubLoading
                  ? "正在退出..."
                  : leaveClubCountdown > 0
                  ? `请核对信息 (${leaveClubCountdown}s)`
                  : leaveClubChecked
                  ? "确认退出跑团"
                  : "请先勾选确认"}
              </button>
            </div>
          </div>
        </div>
      )}
      {squadRegModalData && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto"
          onClick={() => setSquadRegModalData(null)}
        >
          <div
            className="bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-3xl max-w-2xl w-full p-6 shadow-2xl space-y-4 my-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-[11px] font-black text-[#FC4C02]">📋 赛事官方报名入口与指南</span>
                <h3 className="text-lg font-black text-[var(--rgm-text)] mt-0.5">
                  {squadRegModalData.race_name || squadRegModalData.name}
                </h3>
                <p className="text-[11px] text-[var(--rgm-text-muted)] mt-0.5">
                  📅 {squadRegModalData.race_date || "待定"} {squadRegModalData.race_start_time || ""}
                  {squadRegModalData.registration_status ? ` · ${squadRegModalData.registration_status}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSquadRegModalData(null)}
                className="p-1.5 rounded-xl text-[var(--rgm-text-muted)] hover:text-[var(--rgm-text)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {squadRegModalData.isPostJoin && (
              <div className="p-3 rounded-2xl bg-[var(--rgm-green-tint)] border border-emerald-500/35 text-xs font-bold text-emerald-500">
                🎉 您已成功加入本赛事参加者团！
              </div>
            )}

            <div className="p-4 rounded-2xl bg-amber-500/15 border border-amber-500/40 space-y-1 text-xs">
              <div className="font-black text-amber-400">
                ⚠️ 重要提醒：加入本赛事约跑团并不等同于正式报名！
              </div>
              <p className="text-[var(--rgm-text-2)] leading-relaxed">
                {squadRegModalData.registration_notice ||
                  "加入本约跑团仅用于跑友集结、配速分组与交流，不会替您向赛事组委会提交报名。请务必前往下方官方渠道完成正式报名与缴费。"}
              </p>
            </div>

            {squadRegModalData.registration_guide && (
              <div className="p-4 rounded-2xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] space-y-2">
                <div className="text-xs font-black text-[var(--rgm-text)]">官方报名流程指引</div>
                <div className="text-xs text-[var(--rgm-text-2)] leading-relaxed whitespace-pre-line max-h-60 overflow-y-auto">
                  {squadRegModalData.registration_guide}
                </div>
              </div>
            )}

            {(squadRegModalData.registration_qr_url || squadRegModalData.registration_pay_qr_url) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {squadRegModalData.registration_qr_url && (
                  <div className="p-3.5 rounded-2xl bg-white text-zinc-900 flex flex-col items-center text-center gap-2 border border-[var(--rgm-border)]">
                    <img
                      src={squadRegModalData.registration_qr_url}
                      alt="官方报名小程序码"
                      className="w-44 h-44 object-contain rounded-xl"
                    />
                    <div className="text-xs font-black">📱 微信扫码进入官方报名小程序</div>
                    <div className="text-[11px] text-zinc-600">
                      队长建队获取邀请码 · 队员输码报名并电子签《参赛声明》
                    </div>
                  </div>
                )}
                {squadRegModalData.registration_pay_qr_url && (
                  <div className="p-3.5 rounded-2xl bg-white text-zinc-900 flex flex-col items-center text-center gap-2 border border-[var(--rgm-border)]">
                    <img
                      src={squadRegModalData.registration_pay_qr_url}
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
              {squadRegModalData.official_url && (
                <a
                  href={squadRegModalData.official_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#FC4C02] hover:bg-orange-600 text-white text-xs font-black transition shadow-md shadow-[#FC4C02]/20"
                >
                  <FileText className="w-3.5 h-3.5" />
                  {String(squadRegModalData.official_url).toLowerCase().endsWith(".pdf")
                    ? "查看 / 下载官方报名流程 PDF"
                    : "前往官方报名链接"}
                </a>
              )}
              <button
                type="button"
                onClick={() => setSquadRegModalData(null)}
                className="px-4 py-2.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-xs font-bold text-[var(--rgm-text)] cursor-pointer"
              >
                我已知晓
              </button>
            </div>
          </div>
        </div>
      )}
      {showcaseStudioMode && user?.id && (
        <ShowcaseStudioModal
          open={Boolean(showcaseStudioMode)}
          onClose={() => setShowcaseStudioMode(null)}
          mode={showcaseStudioMode}
          ownerId={showcaseStudioMode === "club" ? currentClub?.id || "" : user.id}
          operatorUid={user.id}
        />
      )}
      {currentClub?.id && user?.id && !currentClub?.is_virtual_unaffiliated && (
        <ClubArchiveDuesModal
          open={showArchiveDuesModal}
          onClose={() => setShowArchiveDuesModal(false)}
          clubId={currentClub.id}
          clubName={currentClub.name || "跑团"}
          userId={user.id}
          isOwnerOrAdmin={isCurrentClubOwner || Boolean(user?.is_admin)}
          isCoach={currentRole === "coach"}
        />
      )}
      {currentClub?.id && user?.id && !currentClub?.is_virtual_unaffiliated && (
        <ClubMileageRuleModal
          open={showMileageRuleModal}
          onClose={() => setShowMileageRuleModal(false)}
          clubId={currentClub.id}
          clubName={currentClub.name || "跑团"}
          userId={user.id}
          isOwner={isCurrentClubOwner}
        />
      )}
      {orgArchiveDuesTarget?.id && user?.id && (
        <ClubArchiveDuesModal
          scope="org"
          open={Boolean(orgArchiveDuesTarget)}
          onClose={() => setOrgArchiveDuesTarget(null)}
          clubId={orgArchiveDuesTarget.id}
          orgId={orgArchiveDuesTarget.id}
          clubName={orgArchiveDuesTarget.name || "大群"}
          orgName={orgArchiveDuesTarget.name || "大群"}
          userId={user.id}
          isOwnerOrAdmin={true}
          isCoach={false}
        />
      )}
    </div>
  );
}

function roundKm(meters?: number): string {
  if (!meters) return "0.0";
  return (meters / 1000.0).toFixed(1);
}
