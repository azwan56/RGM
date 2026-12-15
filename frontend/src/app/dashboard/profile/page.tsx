"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import { supabase } from "@/lib/supabase";
import apiClient from "@/lib/apiClient";
import { showToast, askConfirm } from "@/components/ui/UiFeedbackProvider";
import {
  TextureCard,
  TextureCardHeader,
  TextureCardContent,
  TextureCardFooter,
  TextureSeparator,
} from "@/components/ui/texture-card";
import { User, Target, Save, Heart, Shield, Award, Plus, Trash2, Zap, RefreshCw, Flame, Camera, CheckCircle2, Trophy, Clock, Image as ImageIcon, ExternalLink, X, Loader2, Eye, EyeOff, Lock, AlertTriangle, Check, BookOpen, Watch, Maximize2 } from "lucide-react";

type ProfileModuleId = "compliance" | "device" | "training" | "privacy" | "profile";

const PROFILE_MODULES: Array<{ id: ProfileModuleId; label: string }> = [
  { id: "compliance", label: "准入合规与实名" },
  { id: "device", label: "手表绑定直连" },
  { id: "training", label: "跑量与赛事目标" },
  { id: "privacy", label: "隐私与数据清理" },
  { id: "profile", label: "完整实名表单" },
];

export interface RacePlan {
  id?: string;
  name: string;
  race_type: string;
  race_date: string;
  target_time: string;
  days_left?: number;
  is_past?: boolean;
  priority?: number | string;
  race_info?: Record<string, any>;
  status?: string; // "upcoming" | "completed"
  finish_time?: string;
  finish_notes?: string;
  photo_url?: string;
  photos?: string[];
  is_completed?: boolean;
  diff_seconds?: number;
  diff_str?: string;
  performance_badge?: string;
  was_official_pacer?: boolean;
  pacer_target_time?: string;
  pacer_error_str?: string;
}

import GarminConnectModal from "@/components/GarminConnectModal";
import PersonalShareCardModal from "@/components/PersonalShareCardModal";
import { dispatchRgmNavIntent } from "@/components/web3/CommandPaletteModal";

export default function ProfilePage() {
  const [user, setUser] = useState<any>(null);
  const [shareCardModalOpen, setShareCardModalOpen] = useState(false);
  const [activeShareRaceId, setActiveShareRaceId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [importingGarmin, setImportingGarmin] = useState(false);
  const [garminModalOpen, setGarminModalOpen] = useState(false);
  const [modalBrand, setModalBrand] = useState<"garmin" | "coros">("garmin");
  const [garminConnected, setGarminConnected] = useState(false);
  const [garminEmail, setGarminEmail] = useState("");
  const [garminDomain, setGarminDomain] = useState("garmin.cn");
  const [unbinding, setUnbinding] = useState(false);

  const [corosConnected, setCorosConnected] = useState(false);
  const [corosAccount, setCorosAccount] = useState("");
  const [corosDomain, setCorosDomain] = useState("teamcnapi.coros.com");
  const [unbindingCoros, setUnbindingCoros] = useState(false);

  const [displayName, setDisplayName] = useState("");
  const [savingNickname, setSavingNickname] = useState(false);
  const [nicknameSavedSuccess, setNicknameSavedSuccess] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState("");
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [gender, setGender] = useState("male");
  const [heightCm, setHeightCm] = useState<number | "">(175);
  const [weightKg, setWeightKg] = useState<number | "">(65);
  const [yearsRunning, setYearsRunning] = useState<number | "">(3);
  const [maxHr, setMaxHr] = useState<number | "">(190);
  const [restHr, setRestHr] = useState<number | "">(56);
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [vo2max, setVo2max] = useState<number | "">("");
  const [age, setAge] = useState<number | null>(null);
  const [syncingDeviceProfile, setSyncingDeviceProfile] = useState(false);

const ORG_PROGRAM_OPTIONS = ["中文EMBA", "台大班", "复旦-BI（挪威）", "奥林班", "港大班"];
const GOBI_EDITIONS = Array.from({ length: 21 }, (_, i) => `戈${21 - i}`);
const GOBI_GROUPS = ["A组", "B组", "C组"];
const CLOTHING_SIZES = ["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL"];

  // ── Privacy & Sensitive Identity Fields ──
  const [realName, setRealName] = useState("");
  const [idCard, setIdCard] = useState("");
  const [phone, setPhone] = useState("");

  // ── 商学院与戈友身份认证 ──
  const [program, setProgram] = useState("");
  const [classDetail, setClassDetail] = useState("");
  const [className, setClassName] = useState("");
  const [gobiType, setGobiType] = useState<"new" | "vet">("new");
  const [gobiEdition, setGobiEdition] = useState("戈21");
  const [gobiGroup, setGobiGroup] = useState("A组");

  // ── 赛事活动与装备保障 ──
  const [emergencyContact, setEmergencyContact] = useState("");
  const [clothingSize, setClothingSize] = useState("");
  const [shoeSize, setShoeSize] = useState("");
  const [firstAidCertType, setFirstAidCertType] = useState("");
  const [healthDeclaration, setHealthDeclaration] = useState(true);

  const [showRealName, setShowRealName] = useState(false);
  const [showIdCard, setShowIdCard] = useState(false);
  const [showPhone, setShowPhone] = useState(false);
  const [showDob, setShowDob] = useState(false);
  const [hideGpsRoute, setHideGpsRoute] = useState(false);
  const [hideBiometrics, setHideBiometrics] = useState(false);
  const [canovaCritiqueVisibility, setCanovaCritiqueVisibility] = useState<string>("self");
  const [canovaCritiqueClubIds, setCanovaCritiqueClubIds] = useState<string[]>([]);
  const [joinedClubs, setJoinedClubs] = useState<any[]>([]);
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [savingConfidentiality, setSavingConfidentiality] = useState(false);

  // ── W11 同城地标与寻搭子/招募检索授权开关 ──
  const [city, setCity] = useState("");
  const [runningLandmarksText, setRunningLandmarksText] = useState("");
  const [usualTimeSlot, setUsualTimeSlot] = useState("");
  const [lookingForBuddy, setLookingForBuddy] = useState(true);
  const [allowBuddySearchScope, setAllowBuddySearchScope] = useState<"org_and_clubs" | "public" | "none">("org_and_clubs");
  const [allowClubSearchScope, setAllowClubSearchScope] = useState<"same_org" | "public" | "none">("same_org");
  const [savingSearchPrivacy, setSavingSearchPrivacy] = useState(false);
  const [showHomeBuddyPk, setShowHomeBuddyPk] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("rgm_home_show_buddy_pk");
      setShowHomeBuddyPk(raw === "1" || raw === "true");
    } catch {
      setShowHomeBuddyPk(false);
    }
  }, []);

  function toggleHomeBuddyPk(nextVal: boolean) {
    const flag = Boolean(nextVal);
    setShowHomeBuddyPk(flag);
    try {
      localStorage.setItem("rgm_home_show_buddy_pk", flag ? "1" : "0");
      window.dispatchEvent(new Event("rgm-home-pk-pref-changed"));
    } catch {}
    showToast(flag ? "已在首页开启搭子周 PK" : "已关闭首页搭子周 PK（保留寻搭子与选团展厅）", "info");
  }

  const [showPurgeConfirmModal, setShowPurgeConfirmModal] = useState(false);
  const [purgingPrivacy, setPurgingPrivacy] = useState(false);
  const [userOrgs, setUserOrgs] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState<"bento" | "profile" | "device" | "training">("bento");
  const [activeProfileModule, setActiveProfileModule] = useState<ProfileModuleId | null>(null);
  const [highlightPulse, setHighlightPulse] = useState(false);
  const [pendingScrollTarget, setPendingScrollTarget] = useState<{
    id: string;
    highlight?: boolean;
  } | null>(null);

  function openProfileModule(mod: ProfileModuleId) {
    setActiveProfileModule(mod);
    if (mod === "device" || mod === "training" || mod === "profile") {
      setActiveTab(mod);
    } else {
      setActiveTab("bento");
    }
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      if (mod === "device" || mod === "training" || mod === "profile") {
        sp.set("tab", mod);
      } else if (mod === "privacy") {
        sp.set("tab", "privacy");
      } else {
        sp.delete("tab");
      }
      sp.delete("open");
      sp.delete("scroll_to");
      sp.delete("scroll_to_required");
      const q = sp.toString();
      const targetHref = q ? `/dashboard/profile?${q}` : "/dashboard/profile";
      window.history.replaceState(null, "", targetHref);
      dispatchRgmNavIntent(targetHref);
    }
  }

  function closeProfileModule() {
    setActiveProfileModule(null);
    setActiveTab("bento");
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      sp.delete("tab");
      sp.delete("open");
      sp.delete("scroll_to");
      sp.delete("scroll_to_required");
      const q = sp.toString();
      const targetHref = q ? `/dashboard/profile?${q}` : "/dashboard/profile";
      window.history.replaceState(null, "", targetHref);
      dispatchRgmNavIntent(targetHref);
    }
  }

  function handleProfileCardKeyDown(e: React.KeyboardEvent, mod: ProfileModuleId) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openProfileModule(mod);
    }
  }

  function switchProfileTab(nextTab: "bento" | "profile" | "device" | "training") {
    setActiveTab(nextTab);
    if (nextTab === "bento") {
      setActiveProfileModule(null);
    } else {
      setActiveProfileModule(nextTab);
    }
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      if (nextTab === "bento") {
        sp.delete("tab");
      } else {
        sp.set("tab", nextTab);
      }
      sp.delete("open");
      sp.delete("scroll_to");
      sp.delete("scroll_to_required");
      const q = sp.toString();
      const targetHref = q ? `/dashboard/profile?${q}` : "/dashboard/profile";
      window.history.replaceState(null, "", targetHref);
      dispatchRgmNavIntent(targetHref);
    }
  }

  function scrollToSection(
    elementId: string,
    targetTab: "profile" | "training" = "profile"
  ) {
    switchProfileTab(targetTab);
    setPendingScrollTarget({ id: elementId, highlight: false });
  }

  function scrollToRequiredFields() {
    switchProfileTab("profile");
    setPendingScrollTarget({ id: "required-personal-fields", highlight: true });
  }

  useEffect(() => {
    if (loading || !pendingScrollTarget) return;
    const { id, highlight } = pendingScrollTarget;
    const timer = window.setTimeout(() => {
      if (typeof document !== "undefined") {
        const el = document.getElementById(id);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "start" });
          if (highlight) {
            setHighlightPulse(true);
            window.setTimeout(() => setHighlightPulse(false), 3200);
          }
          setPendingScrollTarget(null);
        }
      }
    }, 140);
    return () => window.clearTimeout(timer);
  }, [loading, activeTab, pendingScrollTarget]);

  useEffect(() => {
    const syncTabFromQuery = (hrefOverride?: string) => {
      if (typeof window === "undefined") return;
      const searchStr = hrefOverride
        ? new URL(hrefOverride, window.location.origin).search
        : window.location.search;
      const urlParams = new URLSearchParams(searchStr);
      const tabParam = urlParams.get("tab");
      const openParam = urlParams.get("open");
      const scrollToParam = urlParams.get("scroll_to");
      const shouldScroll =
        urlParams.get("scroll_to_required") === "1" ||
        sessionStorage.getItem("auto_scroll_to_required_fields") === "1";

      if (tabParam === "device") {
        setActiveTab("device");
        setActiveProfileModule("device");
      } else if (tabParam === "training") {
        setActiveTab("training");
        setActiveProfileModule("training");
      } else if (tabParam === "privacy") {
        setActiveTab("bento");
        setActiveProfileModule("privacy");
      } else if (tabParam === "profile" || shouldScroll) {
        setActiveTab("profile");
        setActiveProfileModule("profile");
      } else if (tabParam === "bento") {
        setActiveTab("bento");
        setActiveProfileModule(null);
      }

      if (openParam === "bind-garmin") {
        setActiveTab("device");
        setActiveProfileModule("device");
        setModalBrand("garmin");
        setGarminModalOpen(true);
      } else if (openParam === "bind-coros") {
        setActiveTab("device");
        setActiveProfileModule("device");
        setModalBrand("coros");
        setGarminModalOpen(true);
      } else if (openParam === "share-card") {
        setShareCardModalOpen(true);
      }

      if (shouldScroll) {
        sessionStorage.removeItem("auto_scroll_to_required_fields");
        scrollToRequiredFields();
      } else if (scrollToParam === "privacy") {
        scrollToSection("section-privacy-controls", "profile");
      } else if (scrollToParam === "body-org") {
        scrollToSection("section-body-and-org", "profile");
      } else if (scrollToParam === "data-lifecycle") {
        scrollToSection("section-data-lifecycle", "profile");
      } else if (scrollToParam === "pb") {
        scrollToSection("section-pb-records", "training");
      } else if (scrollToParam === "physio") {
        scrollToSection("section-physio-metrics", "training");
      } else if (scrollToParam === "goals") {
        scrollToSection("section-mileage-goals", "training");
      } else if (scrollToParam === "races") {
        scrollToSection("section-race-plans", "training");
      }
    };

    syncTabFromQuery();
    const onPopState = () => syncTabFromQuery();
    const onNavIntent = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.href && String(detail.href).startsWith("/dashboard/profile")) {
        syncTabFromQuery(String(detail.href));
      }
    };
    window.addEventListener("popstate", onPopState);
    window.addEventListener("rgm-nav-intent", onNavIntent as EventListener);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("rgm-nav-intent", onNavIntent as EventListener);
    };
  }, []);

  function computeAge(dobStr: string): number | null {
    if (!dobStr) return null;
    try {
      const parts = dobStr.slice(0, 10).split("-");
      if (parts.length < 3) return null;
      const y = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10) - 1;
      const d = parseInt(parts[2], 10);
      const dob = new Date(y, m, d);
      if (isNaN(dob.getTime())) return null;
      const today = new Date();
      let a = today.getFullYear() - dob.getFullYear();
      const monthDiff = today.getMonth() - dob.getMonth();
      if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < dob.getDate())) {
        a--;
      }
      return Math.max(0, a);
    } catch {
      return null;
    }
  }

  function getAgeGroup(ageVal: number | null): string {
    if (ageVal === null || ageVal === undefined) return "青年组";
    if (ageVal >= 50) return "大师组 (50+)";
    if (ageVal >= 40) return "壮年组 (40-49)";
    if (ageVal >= 30) return "中坚组 (30-39)";
    return "青年组 (<30)";
  }

  // PB (HH:MM:SS or MM:SS) — initialized empty so new users never inherit founder PBs
  const [marathonPb, setMarathonPb] = useState("");
  const [halfPb, setHalfPb] = useState("");
  const [tenKPb, setTenKPb] = useState("");
  const [fiveKPb, setFiveKPb] = useState("");

  // Goals
  const [targetDistance, setTargetDistance] = useState<number>(0);
  const [weeklyTarget, setWeeklyTarget] = useState<number>(0);
  const [savingWeekly, setSavingWeekly] = useState(false);
  const [monthlyTargets, setMonthlyTargets] = useState<number[]>(Array(12).fill(0));
  const [goalMode, setGoalMode] = useState<"uniform" | "custom">("uniform");
  const [goalDirty, setGoalDirty] = useState(false);

  function handleGoalModeChange(mode: "uniform" | "custom") {
    setGoalMode(mode);
    setGoalDirty(true);
    if (mode === "uniform") {
      setMonthlyTargets(Array(12).fill(targetDistance));
    }
  }

  function handleSliderChange(val: number) {
    if (goalMode === "custom") return;
    setTargetDistance(val);
    setMonthlyTargets(Array(12).fill(val));
    setGoalDirty(true);
  }

  function handleSyncUniformToAll() {
    setMonthlyTargets(Array(12).fill(targetDistance));
    setGoalDirty(true);
  }

  // Race Plans — initialized empty so new users never inherit founder races
  const [races, setRaces] = useState<RacePlan[]>([]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      const u = data?.session?.user;
      if (u) {
        setUser(u);
        loadProfile(u.id);
      }
    });
  }, []);

  async function loadProfile(uid: string) {
    try {
      const res = await apiClient.get(`/api/profile/${uid}`);
      const { profile, goal, races: userRaces, clubs: profileClubs } = res.data;
      setJoinedClubs(Array.isArray(profileClubs) ? profileClubs : []);
      if (profile) {
        setDisplayName(profile.display_name || "");
        setAvatarUrl(profile.avatar_url || "");
        setGender(profile.gender || "male");
        setGarminConnected(Boolean(profile.garmin_connected));
        setGarminEmail(profile.garmin_email || "");
        setGarminDomain(profile.garmin_domain || "garmin.cn");
        setCorosConnected(Boolean(profile.coros_connected));
        setCorosAccount(profile.coros_account || "");
        setCorosDomain(profile.coros_domain || "teamcnapi.coros.com");
        if (profile.real_name) setRealName(profile.real_name);
        if (profile.id_card) setIdCard(profile.id_card);
        if (profile.phone) setPhone(profile.phone);
        if (profile.program) setProgram(profile.program);
        if (profile.class_detail) setClassDetail(profile.class_detail);
        if (profile.class_name) setClassName(profile.class_name);
        if (profile.gobi_experience) {
          if (profile.gobi_experience === "新戈") {
            setGobiType("new");
          } else {
            setGobiType("vet");
            const parts = profile.gobi_experience.split(" ");
            if (parts[0]) setGobiEdition(parts[0]);
            if (parts[1]) setGobiGroup(parts[1]);
          }
        }
        if (profile.emergency_contact) setEmergencyContact(profile.emergency_contact);
        if (profile.clothing_size) setClothingSize(profile.clothing_size);
        if (profile.shoe_size) setShoeSize(profile.shoe_size);
        if (profile.first_aid_cert_type !== undefined && profile.first_aid_cert_type !== null) {
          setFirstAidCertType(profile.first_aid_cert_type || "");
        }
        if (profile.health_declaration !== undefined && profile.health_declaration !== null) {
          setHealthDeclaration(Boolean(profile.health_declaration));
        }
        setHideGpsRoute(Boolean(profile.hide_gps_route));
        setHideBiometrics(Boolean(profile.hide_biometrics));
        setCanovaCritiqueVisibility(profile.canova_critique_visibility || "self");
        setCanovaCritiqueClubIds(
          Array.isArray(profile.canova_critique_club_ids) ? profile.canova_critique_club_ids : []
        );
        setCity(profile.city || "");
        setRunningLandmarksText(
          Array.isArray(profile.running_landmarks) ? profile.running_landmarks.join("、") : ""
        );
        setUsualTimeSlot(profile.usual_time_slot || "");
        setLookingForBuddy(profile.looking_for_buddy !== false);
        setAllowBuddySearchScope(profile.allow_buddy_search_scope || "org_and_clubs");
        setAllowClubSearchScope(profile.allow_club_search_scope || "same_org");
        if (profile.height_cm) setHeightCm(profile.height_cm);
        if (profile.weight_kg) setWeightKg(profile.weight_kg);
        if (profile.date_of_birth) {
          setDateOfBirth(profile.date_of_birth);
          setAge(profile.age !== undefined && profile.age !== null ? profile.age : computeAge(profile.date_of_birth));
        }
        if (profile.vo2max !== undefined && profile.vo2max !== null) {
          setVo2max(profile.vo2max);
        }
        if (profile.years_running) setYearsRunning(profile.years_running);
        if (profile.max_heart_rate) setMaxHr(profile.max_heart_rate);
        if (profile.resting_heart_rate) setRestHr(profile.resting_heart_rate);
        setMarathonPb(profile.marathon_pb ? secsToTime(profile.marathon_pb) : "");
        setHalfPb(profile.half_pb ? secsToTime(profile.half_pb) : "");
        setTenKPb(profile.ten_k_pb ? secsToTime(profile.ten_k_pb) : "");
        setFiveKPb(profile.five_k_pb ? secsToTime(profile.five_k_pb) : "");
      }
      if (goal) {
        const td = Number(goal.target_distance ?? 0);
        setTargetDistance(td);
        if (goal.weekly_target != null) {
          setWeeklyTarget(Number(goal.weekly_target));
        } else {
          setWeeklyTarget(td > 0 ? Math.max(10, Math.round(td / 4)) : 0);
        }
        if (goal.monthly_targets && Array.isArray(goal.monthly_targets)) {
          setMonthlyTargets(goal.monthly_targets);
          const first = goal.monthly_targets[0];
          const allEqual = goal.monthly_targets.every((v: number) => v === first);
          setGoalMode(allEqual ? "uniform" : "custom");
        } else {
          setMonthlyTargets(Array(12).fill(td));
          setGoalMode("uniform");
        }
        setGoalDirty(false);
      }
      setRaces(Array.isArray(userRaces) ? userRaces : []);

      try {
        const orgRes = await apiClient.get(`/api/org/my-orgs/${uid}`);
        if (orgRes.data?.organizations) {
          setUserOrgs(orgRes.data.organizations);
        }
      } catch (orgErr) {
        console.error("Load user organizations error:", orgErr);
      }
    } catch (e) {
      console.error("Load profile failed:", e);
    } finally {
      setLoading(false);
    }
  }

  function compressImageToBlob(file: File, maxDim = 800, quality = 0.85): Promise<Blob> {
    return new Promise((resolve) => {
      if (file.type === "image/svg+xml" || file.type === "image/gif") {
        return resolve(file);
      }
      const reader = new FileReader();
      reader.onload = (readerEvent) => {
        const img = new Image();
        img.onload = () => {
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (!ctx) return resolve(file);
          ctx.drawImage(img, 0, 0, width, height);
          canvas.toBlob(
            (blob) => {
              if (blob && blob.size < file.size) {
                resolve(blob);
              } else {
                resolve(file);
              }
            },
            "image/jpeg",
            quality
          );
        };
        img.onerror = () => resolve(file);
        img.src = readerEvent.target?.result as string;
      };
      reader.onerror = () => resolve(file);
      reader.readAsDataURL(file);
    });
  }

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !user?.id) return;
    setUploadingAvatar(true);
    try {
      const uploadBlob = await compressImageToBlob(file);
      const formData = new FormData();
      formData.append("file", uploadBlob, "avatar.jpg");
      const res = await apiClient.post(`/api/profile/${encodeURIComponent(user.id)}/avatar`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      if (res.data?.avatar_url) {
        setAvatarUrl(res.data.avatar_url);
        showToast("✅ 头像上传成功并已实时生效！");
      }
    } catch (err: any) {
      showToast("头像上传失败: " + (err.response?.data?.detail || err.message));
    } finally {
      setUploadingAvatar(false);
      e.target.value = "";
    }
  }

  async function handleUnbindGarmin() {
    if (!user?.id) {
      showToast("无法获取当前用户ID，请刷新页面后重试");
      return;
    }
    if (!await askConfirm("确定解除佳明账号绑定吗？解除后将停止自动同步运动数据。")) return;
    setUnbinding(true);
    try {
      const res = await apiClient.post("/api/auth/garmin/unbind", { uid: user.id });
      setGarminConnected(false);
      setGarminEmail("");
      showToast(res.data?.message || "佳明账号已解除绑定");
      loadProfile(user.id);
    } catch (e: any) {
      showToast("解除失败: " + (e?.response?.data?.detail || e?.message || e));
    } finally {
      setUnbinding(false);
    }
  }

  async function handleUnbindCoros() {
    if (!user?.id) {
      showToast("无法获取当前用户ID，请刷新页面后重试");
      return;
    }
    if (!await askConfirm("确定解除高驰账号绑定吗？解除后将停止自动同步运动数据。")) return;
    setUnbindingCoros(true);
    try {
      const res = await apiClient.post("/api/auth/coros/unbind", { uid: user.id });
      setCorosConnected(false);
      setCorosAccount("");
      showToast(res.data?.message || "高驰账号已解除绑定");
      loadProfile(user.id);
    } catch (e: any) {
      showToast("解除失败: " + (e?.response?.data?.detail || e?.message || e));
    } finally {
      setUnbindingCoros(false);
    }
  }

  const [expandedRaceInfo, setExpandedRaceInfo] = useState<Record<number, boolean>>({});

  function toggleRaceInfoExpand(index: number) {
    setExpandedRaceInfo((prev) => ({ ...prev, [index]: !prev[index] }));
  }

  function addRace() {
    const newRace: RacePlan = {
      id: `race_${Date.now()}`,
      name: "",
      race_type: "全马 (42.195K)",
      race_date: new Date().toISOString().slice(0, 10),
      target_time: "3:30:00",
      days_left: 60,
      priority: 1,
      race_info: {},
    };
    setRaces([...races, newRace]);
  }

  function updateRace(index: number, field: keyof RacePlan, val: any) {
    const updated = [...races];
    updated[index] = { ...updated[index], [field]: val };
    if (field === "race_date") {
      try {
        const target = new Date(val);
        const today = new Date();
        const diff = Math.ceil((target.getTime() - today.getTime()) / (1000 * 3600 * 24));
        updated[index].days_left = Math.max(0, diff);
      } catch (e) {}
    }
    setRaces(updated);
  }

  function updateRaceInfo(index: number, field: string, val: any) {
    const updated = [...races];
    const currentInfo = updated[index].race_info || {};
    if (val === "" || val === null || val === undefined) {
      const { [field]: _, ...rest } = currentInfo;
      updated[index] = { ...updated[index], race_info: rest };
    } else {
      updated[index] = { ...updated[index], race_info: { ...currentInfo, [field]: val } };
    }
    setRaces(updated);
  }

  const [searchingRaceInfo, setSearchingRaceInfo] = useState<Record<number, boolean>>({});

  async function handleAutoFetchRaceInfo(index: number) {
    const race = races[index];
    if (!race.name || !race.name.trim()) {
      showToast("请先在上方输入比赛名称（例如：无锡马拉松、上海半马、崇礼168 或 武功山 50K）");
      return;
    }

    setSearchingRaceInfo((prev) => ({ ...prev, [index]: true }));
    try {
      const res = await apiClient.post("/api/profile/race-intel-lookup", {
        race_name: race.name.trim(),
        race_type: race.race_type,
        target_time: race.target_time,
        race_date: race.race_date,
        race_id: race.id,
        user_id: user?.id,
      });

      if (res.data?.success && res.data?.race_info) {
        const info = res.data.race_info;
        const updated = [...races];
        updated[index] = {
          ...updated[index],
          race_info: {
            ...(updated[index].race_info || {}),
            ...info,
          },
        };
        // Auto-adapt race_type if detected as trail vs road (preserve explicit Gobi selections)
        if (
          res.data.race_category === "trail" &&
          !updated[index].race_type?.includes("越野") &&
          !updated[index].race_type?.includes("戈壁")
        ) {
          const dist = info.race_distance_km ? `${info.race_distance_km}K` : "50K";
          updated[index].race_type = `越野跑 ${dist}`;
        }
        setRaces(updated);
        // Automatically expand panel so user sees and can review/edit
        setExpandedRaceInfo((prev) => ({ ...prev, [index]: true }));
        showToast(`✅ ${res.data.message || "已成功获取赛事情报"}！\n已自动填充赛道特点、爬升、历史天气与参赛规模，您可以自由检查与修改。`);
      } else {
        showToast(res.data?.message || "未能检索到该赛事信息，请直接在下方手动填写。");
      }
    } catch (err: any) {
      const msg = err.response?.data?.detail || err.message || "检索失败";
      showToast("自动检索提示: " + msg);
    } finally {
      setSearchingRaceInfo((prev) => ({ ...prev, [index]: false }));
    }
  }

  async function removeRace(index: number) {
    const targetRace = races[index];
    setRaces(races.filter((_, idx) => idx !== index));
    if (user?.id && targetRace?.id) {
      try {
        const res = await apiClient.delete(
          `/api/profile/${encodeURIComponent(user.id)}/races/${encodeURIComponent(targetRace.id)}`
        );
        if (Array.isArray(res.data?.races)) {
          setRaces(res.data.races);
        }
      } catch (err) {
        console.error("Failed to delete race from server:", err);
      }
    }
  }

  const [uploadingPhotoIdx, setUploadingPhotoIdx] = useState<number | null>(null);
  const [matchingActivityIdx, setMatchingActivityIdx] = useState<number | null>(null);
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!activeProfileModule) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !showPurgeConfirmModal &&
        !garminModalOpen &&
        !shareCardModalOpen &&
        !previewPhotoUrl
      ) {
        closeProfileModule();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeProfileModule, showPurgeConfirmModal, garminModalOpen, shareCardModalOpen, previewPhotoUrl]);

  async function handleMatchActivity(index: number) {
    const race = races[index];
    if (!user) return;
    if (!race.race_date) {
      showToast("请先选择比赛日期");
      return;
    }
    setMatchingActivityIdx(index);
    try {
      const raceId = race.id || "temp";
      const res = await apiClient.get(`/api/profile/${user.id}/races/${raceId}/matched-activity?race_date=${race.race_date}`);
      if (res.data?.matched && res.data?.activity) {
        const act = res.data.activity;
        const updated = [...races];
        const formattedTime = act.formatted_time || "";
        let diffSec: number | undefined;
        let diffStr: string | undefined;
        let badge: string | undefined;

        try {
          const tSec = parseTimeToSec(updated[index].target_time);
          const fSec = parseTimeToSec(formattedTime);
          if (tSec && fSec) {
            diffSec = fSec - tSec;
            if (diffSec < 0) {
              diffStr = `-${formatSecToTime(Math.abs(diffSec))}`;
              badge = "超额达标 🎉";
            } else if (diffSec === 0) {
              diffStr = "精准达标";
              badge = "精准达标 🎯";
            } else {
              diffStr = `+${formatSecToTime(diffSec)}`;
              badge = "顺利完赛 🏅";
            }
          }
        } catch {}

        updated[index] = {
          ...updated[index],
          status: "completed",
          is_completed: true,
          finish_time: formattedTime,
          diff_seconds: diffSec,
          diff_str: diffStr,
          performance_badge: badge,
          finish_notes: updated[index].finish_notes || `匹配到手表记录【${act.name}】(${act.distance_km}km, 平均配速 ${act.avg_pace_str})`,
        };
        setRaces(updated);
        showToast(`🎉 成功从手表记录匹配到成绩！\n记录名称: ${act.name}\n完赛用时: ${formattedTime} (${act.distance_km}km)\n已为您自动填报成绩并标记完赛。`);
      } else {
        showToast(res.data?.message || "未在比赛日找到匹配的运动记录，您可以手动输入完赛用时。");
      }
    } catch (e: any) {
      showToast("手表记录检索失败: " + (e?.message || e));
    } finally {
      setMatchingActivityIdx(null);
    }
  }

  async function handleUploadRacePhoto(index: number, e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    const race = races[index];
    setUploadingPhotoIdx(index);
    try {
      const raceId = race.id || `race_${Date.now()}`;
      if (!race.id) {
        const updated = [...races];
        updated[index].id = raceId;
        setRaces(updated);
      }
      const formData = new FormData();
      formData.append("file", file);
      const res = await apiClient.post(`/api/profile/${user.id}/races/${raceId}/photo`, formData, {
        headers: { "Content-Type": "multipart/form-data" }
      });
      if (res.data?.photo_url) {
        const updated = [...races];
        updated[index] = {
          ...updated[index],
          id: raceId,
          photo_url: res.data.photo_url,
          photos: res.data.photos || [res.data.photo_url],
        };
        setRaces(updated);
        showToast("📸 完赛照片上传成功！");
      }
    } catch (err: any) {
      showToast("上传照片失败: " + (err?.message || err));
    } finally {
      setUploadingPhotoIdx(null);
      e.target.value = "";
    }
  }

  async function handleDeleteRacePhoto(index: number, photoUrl: string) {
    if (!await askConfirm("确定要删除这张照片吗？")) return;
    const race = races[index];
    if (!user || !race.id) {
      const updated = [...races];
      const photos = (updated[index].photos || []).filter(p => p !== photoUrl);
      updated[index].photos = photos;
      updated[index].photo_url = photos[0] || "";
      setRaces(updated);
      return;
    }
    try {
      const res = await apiClient.delete(`/api/profile/${user.id}/races/${race.id}/photo`, {
        data: { photo_url: photoUrl }
      });
      const updated = [...races];
      updated[index].photos = res.data?.photos || [];
      updated[index].photo_url = updated[index].photos?.[0] || "";
      setRaces(updated);
    } catch (e: any) {
      showToast("删除照片失败: " + (e?.message || e));
    }
  }

  function parseTimeToSec(tStr: string): number | null {
    if (!tStr) return null;
    const parts = tStr.trim().split(":");
    try {
      if (parts.length === 3) return parseInt(parts[0])*3600 + parseInt(parts[1])*60 + parseInt(parts[2]);
      if (parts.length === 2) return parseInt(parts[0])*60 + parseInt(parts[1]);
    } catch {}
    return null;
  }

  function formatSecToTime(sec: number): string {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  async function handleImportGarminPb() {
    if (!user) return;
    setImportingGarmin(true);
    try {
      const res = await apiClient.post(`/api/profile/${user.id}/import-garmin-pb`);
      if (res.data?.formatted) {
        const f = res.data.formatted;
        if (f.marathon_pb) setMarathonPb(f.marathon_pb);
        if (f.half_pb) setHalfPb(f.half_pb);
        if (f.ten_k_pb) setTenKPb(f.ten_k_pb);
        if (f.five_k_pb) setFiveKPb(f.five_k_pb);
        showToast("✅ 成功从 Garmin 官方同步个人最佳成绩 (PB)！");
      }
    } catch (e: any) {
      const errMsg = e.response?.data?.detail || e.message || "导入失败，请检查 Garmin 账号绑定";
      showToast("Garmin 导入提示: " + errMsg);
    } finally {
      setImportingGarmin(false);
    }
  }

  async function handleSyncDeviceProfile() {
    if (!user) return;
    setSyncingDeviceProfile(true);
    try {
      const res = await apiClient.post(`/api/profile/${user.id}/sync-device-profile`);
      if (res.data?.success && res.data?.profile) {
        const p = res.data.profile;
        if (p.date_of_birth) {
          setDateOfBirth(p.date_of_birth);
          setAge(p.age !== undefined && p.age !== null ? p.age : computeAge(p.date_of_birth));
        }
        if (p.gender) setGender(p.gender);
        if (p.height_cm) setHeightCm(p.height_cm);
        if (p.weight_kg) setWeightKg(p.weight_kg);
        if (p.vo2max !== undefined && p.vo2max !== null) setVo2max(p.vo2max);
        if (p.max_heart_rate) setMaxHr(p.max_heart_rate);
        if (p.resting_heart_rate) setRestHr(p.resting_heart_rate);
        if (p.display_name && (!displayName || displayName === "跑者" || displayName === "微信跑者")) {
          setDisplayName(p.display_name);
        }
        if (p.avatar_url && !avatarUrl) {
          setAvatarUrl(p.avatar_url);
        }
        showToast(res.data.message || "✅ 成功从手表同步身体指标！");
      } else {
        showToast(res.data?.message || "未能获取到手表数据");
      }
    } catch (e: any) {
      const errMsg = e.response?.data?.detail || e.message || "同步失败，请检查手表账号连接";
      showToast("手表同步提示: " + errMsg);
    } finally {
      setSyncingDeviceProfile(false);
    }
  }

  const [estimatingVo2, setEstimatingVo2] = useState(false);

  async function handleEstimateVo2max() {
    if (!user) return;
    setEstimatingVo2(true);
    try {
      const res = await apiClient.post(`/api/profile/${user.id}/estimate-vo2max`, {
        five_k_pb: fiveKPb,
        ten_k_pb: tenKPb,
        half_pb: halfPb,
        marathon_pb: marathonPb,
        max_heart_rate: maxHr ? Number(maxHr) : null,
        resting_heart_rate: restHr ? Number(restHr) : null,
        save: false,
      });
      if (res.data?.success && res.data?.estimated_vo2max) {
        setVo2max(res.data.estimated_vo2max);
        showToast(`✅ ${res.data.message}\n\n已自动填入上方 VO2Max 框，点击页面底部“保存跑者档案”即可持久保存！`);
      } else {
        showToast(res.data?.message || "未能推算出 VO2Max，请先填写任意距离 PB 成绩");
      }
    } catch (e: any) {
      const errMsg = e.response?.data?.detail || e.message || "推算失败";
      showToast("VO2Max 推算提示: " + errMsg);
    } finally {
      setEstimatingVo2(false);
    }
  }

  async function handleSaveWeeklyOnly() {
    if (!user?.id) return;
    setSavingWeekly(true);
    try {
      await apiClient.put(`/api/profile/${encodeURIComponent(user.id)}/goal`, {
        weekly_target: weeklyTarget,
      });
      setGoalDirty(false);
      showToast(`✅ 常规周跑量目标已单独保存为 ${weeklyTarget} km/周！`);
    } catch (e: any) {
      showToast("保存失败: " + (e?.message || e));
    } finally {
      setSavingWeekly(false);
    }
  }

  async function handleSaveNicknameOnly() {
    if (!user?.id) return;
    const name = displayName.trim();
    if (!name) {
      showToast("跑者昵称不能为空！");
      return;
    }
    setSavingNickname(true);
    try {
      await apiClient.put(`/api/profile/${encodeURIComponent(user.id)}`, {
        display_name: name,
      });

      // Update session in localStorage
      try {
        const raw = localStorage.getItem("rgm_auth_session");
        if (raw) {
          const sess = JSON.parse(raw);
          if (sess?.user) {
            sess.user.display_name = name;
            localStorage.setItem("rgm_auth_session", JSON.stringify(sess));
          }
        }
      } catch (e) {}

      // Update local user state
      setUser((prev: any) => (prev ? { ...prev, display_name: name } : prev));

      setNicknameSavedSuccess(true);
      setTimeout(() => setNicknameSavedSuccess(false), 3000);
      showToast(`✅ 跑者昵称已成功更新并保存为「${name}」！`);
    } catch (err: any) {
      showToast("保存昵称失败: " + (err?.response?.data?.detail || err?.message || err));
    } finally {
      setSavingNickname(false);
    }
  }

  async function persistConfidentialityToggle(
    field: "hide_gps_route" | "hide_biometrics",
    nextVal: boolean
  ) {
    if (!user?.id) return;
    const prevVal = field === "hide_gps_route" ? hideGpsRoute : hideBiometrics;
    if (field === "hide_gps_route") {
      setHideGpsRoute(nextVal);
    } else {
      setHideBiometrics(nextVal);
    }
    setSavingConfidentiality(true);
    try {
      await apiClient.put(`/api/profile/${encodeURIComponent(user.id)}`, {
        [field]: nextVal,
      });
      showToast(
        nextVal
          ? "✅ 已开启保密（仅本人、认证教练与 1v1 师傅可见）"
          : "✅ 已恢复对所在跑团可见"
      );
    } catch (err: any) {
      if (field === "hide_gps_route") {
        setHideGpsRoute(prevVal);
      } else {
        setHideBiometrics(prevVal);
      }
      showToast("更新保密设定失败: " + (err?.response?.data?.detail || err?.message || err));
    } finally {
      setSavingConfidentiality(false);
    }
  }

  const allPiiVisible = showRealName && showPhone && showDob && showIdCard;
  function toggleAllPiiVisibility() {
    const next = !allPiiVisible;
    setShowRealName(next);
    setShowPhone(next);
    setShowDob(next);
    setShowIdCard(next);
  }

  const piiFilledCount = [realName.trim(), phone.trim(), dateOfBirth.trim(), idCard.trim()].filter(Boolean).length;
  const bodyFilledCount = [vo2max, heightCm, weightKg, maxHr, restHr, yearsRunning].filter(
    (v) => v !== "" && v !== null && v !== undefined
  ).length;
  const connectedWatchCount = [garminConnected, corosConnected].filter(Boolean).length;
  const critiqueVisSummary =
    canovaCritiqueVisibility === "coach_mentor"
      ? "👨‍🏫 教练师傅"
      : canovaCritiqueVisibility === "selected_clubs"
      ? `🏃 指定跑团 (${canovaCritiqueClubIds.length})`
      : canovaCritiqueVisibility === "all_clubs"
      ? "🌐 全部跑团"
      : "🔒 仅自己";

  async function persistCanovaVisibility(nextVis: string, nextClubIds: string[]) {
    if (!user?.id) return;
    const prevVis = canovaCritiqueVisibility;
    const prevClubIds = canovaCritiqueClubIds;
    setCanovaCritiqueVisibility(nextVis);
    setCanovaCritiqueClubIds(nextClubIds);
    setSavingVisibility(true);
    try {
      await apiClient.put(`/api/profile/${encodeURIComponent(user.id)}`, {
        canova_critique_visibility: nextVis,
        canova_critique_club_ids: nextClubIds,
      });
      showToast("✅ Canova 评语可见度已更新并同步");
    } catch (err: any) {
      setCanovaCritiqueVisibility(prevVis);
      setCanovaCritiqueClubIds(prevClubIds);
      showToast("更新评语可见度失败: " + (err?.response?.data?.detail || err?.message || err));
    } finally {
      setSavingVisibility(false);
    }
  }

  function parseLandmarksArray(raw: string): string[] {
    return raw
      .split(/[,，、;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 8);
  }

  async function persistSearchPrivacy(field: string, value: any) {
    if (!user?.id) return;
    setSavingSearchPrivacy(true);
    if (field === "looking_for_buddy") setLookingForBuddy(Boolean(value));
    if (field === "allow_buddy_search_scope") setAllowBuddySearchScope(value);
    if (field === "allow_club_search_scope") setAllowClubSearchScope(value);
    try {
      await apiClient.put(`/api/profile/${encodeURIComponent(user.id)}`, { [field]: value });
      showToast("✅ 寻搭子与跑团检索权限已实时同步");
    } catch (err: any) {
      showToast("更新隐私范围失败: " + (err?.message || ""), "error");
    } finally {
      setSavingSearchPrivacy(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;

    setSaving(true);
    try {
      const cleanName = displayName.trim();
      const effGobiExp = gobiType === "new" ? "新戈" : `${gobiEdition} ${gobiGroup}`;
      const effClassName = program ? `${program} ${classDetail}`.trim() : (className.trim() || null);

      // 1. Update Profile
      await apiClient.put(`/api/profile/${user.id}`, {
        display_name: cleanName || undefined,
        avatar_url: avatarUrl || undefined,
        gender,
        real_name: realName.trim() || null,
        id_card: idCard.trim() || null,
        phone: phone.trim() || null,
        program: program || null,
        class_detail: classDetail.trim() || null,
        class_name: effClassName,
        gobi_experience: effGobiExp,
        emergency_contact: emergencyContact.trim() || null,
        clothing_size: clothingSize.trim() || null,
        shoe_size: shoeSize.trim() || null,
        first_aid_cert_type: firstAidCertType,
        health_declaration: healthDeclaration,
        hide_gps_route: hideGpsRoute,
        hide_biometrics: hideBiometrics,
        canova_critique_visibility: canovaCritiqueVisibility,
        canova_critique_club_ids: canovaCritiqueClubIds,
        city: city.trim(),
        running_landmarks: parseLandmarksArray(runningLandmarksText),
        usual_time_slot: usualTimeSlot.trim(),
        looking_for_buddy: lookingForBuddy,
        allow_buddy_search_scope: allowBuddySearchScope,
        allow_club_search_scope: allowClubSearchScope,
        date_of_birth: dateOfBirth || null,
        vo2max: vo2max !== "" ? Number(vo2max) : null,
        height_cm: heightCm || null,
        weight_kg: weightKg || null,
        years_running: yearsRunning || null,
        max_heart_rate: maxHr || null,
        resting_heart_rate: restHr || null,
        marathon_pb: timeToSecs(marathonPb),
        half_pb: timeToSecs(halfPb),
        ten_k_pb: timeToSecs(tenKPb),
        five_k_pb: timeToSecs(fiveKPb),
      });

      // 2. Update Goal only when user modified goal settings
      if (goalDirty) {
        await apiClient.put(`/api/profile/${user.id}/goal`, {
          target_distance: targetDistance,
          weekly_target: weeklyTarget,
          monthly_targets: monthlyTargets,
        });
        setGoalDirty(false);
      }

      // 3. Save Races
      for (const r of races) {
        if (r.name.trim()) {
          await apiClient.post(`/api/profile/${user.id}/races`, r);
        }
      }

      // Update session in localStorage
      if (cleanName) {
        try {
          const raw = localStorage.getItem("rgm_auth_session");
          if (raw) {
            const sess = JSON.parse(raw);
            if (sess?.user) {
              sess.user.display_name = cleanName;
              localStorage.setItem("rgm_auth_session", JSON.stringify(sess));
            }
          }
        } catch (e) {}
        setUser((prev: any) => (prev ? { ...prev, display_name: cleanName } : prev));
      }

      showToast("🎉 个人资料、比赛计划与跑量目标保存成功！");
    } catch (e: any) {
      showToast("保存失败: " + (e?.message || e));
    } finally {
      setSaving(false);
    }
  }

  async function handleExecutePurgePrivacy() {
    if (!user?.id) return;
    setPurgingPrivacy(true);
    try {
      const res = await apiClient.post(`/api/profile/${user.id}/purge-privacy`);
      showToast(res.data?.message || "所有个人隐私数据（真实姓名、身份证、生日、手机号及第三方手表账号凭证）已彻底安全清除！");
      if (res.data?.anonymized_display_name) {
        setDisplayName(res.data.anonymized_display_name);
      }
      setRealName("");
      setIdCard("");
      setPhone("");
      setDateOfBirth("");
      setAge(null);
      setEmergencyContact("");
      setProgram("");
      setClassDetail("");
      setClassName("");
      setHideGpsRoute(true);
      setHideBiometrics(true);
      setCanovaCritiqueVisibility("self");
      setCanovaCritiqueClubIds([]);
      setCity("");
      setRunningLandmarksText("");
      setUsualTimeSlot("");
      setLookingForBuddy(false);
      setAllowBuddySearchScope("none");
      setAllowClubSearchScope("none");
      setGarminConnected(false);
      setGarminEmail("");
      setCorosConnected(false);
      setCorosAccount("");
      setShowPurgeConfirmModal(false);
    } catch (e: any) {
      showToast("清除失败: " + (e.response?.data?.detail || e.message || "网络异常"));
    } finally {
      setPurgingPrivacy(false);
    }
  }

  function renderPhysioMetricsCard(showPrivacyBadge = false) {
    return (
      <div
        id={!showPrivacyBadge ? "section-physio-metrics" : undefined}
        className="bg-[#121215] border border-white/[0.08] rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 scroll-mt-24"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <Heart className="w-5 h-5 text-rose-500" />
              <h2 className="text-lg font-bold text-white tracking-wide">
                生理指标
              </h2>
              {showPrivacyBadge && (
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                    hideBiometrics
                      ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/25"
                      : "bg-zinc-800 text-zinc-300 border-white/10"
                  }`}
                >
                  {hideBiometrics ? "🔒 生理保密" : "🌐 跑团可见"}
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-400 mt-1">
              Renato Canova 教练根据实际体能参数与 VO2Max 精准自适应训练配速与超量恢复窗口
            </p>
          </div>

          <button
            type="button"
            onClick={handleSyncDeviceProfile}
            disabled={syncingDeviceProfile || (!garminConnected && !corosConnected)}
            className="flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-white/5 hover:bg-white/10 border border-white/10 text-white transition active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed shadow-lg shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#FC4C02] ${syncingDeviceProfile ? "animate-spin" : ""}`} />
            {syncingDeviceProfile ? "同步中..." : "同步指标"}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 pt-2">
          {/* 最大摄氧量 VO2Max */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs text-zinc-400">最大摄氧 (VO2Max)</label>
              {(garminConnected || corosConnected) && vo2max !== "" && Number(vo2max) > 0 ? (
                <span className="text-[11px] text-emerald-500 font-bold flex items-center gap-1" title="已直接采用手表 VO2Max 数据，不另作推算">
                  ⌚ 手表直读
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleEstimateVo2max}
                  disabled={estimatingVo2}
                  className="text-[11px] text-[#FC4C02] hover:text-[#ff5d1a] font-bold flex items-center gap-1 transition active:scale-95"
                  title="仅在无手表 VO2Max 数据时，基于 PB 成绩推算"
                >
                  <span>⚡ PB测算</span>
                </button>
              )}
            </div>
            <input
              type="number"
              step="0.1"
              value={vo2max}
              onChange={(e) => setVo2max(e.target.value ? Number(e.target.value) : "")}
              placeholder="例如 54.0"
              className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
            />
          </div>

          {/* 身高 */}
          <div>
            <label className="text-xs text-zinc-400 block mb-1.5">身高 (cm)</label>
            <input
              type="number"
              value={heightCm}
              onChange={(e) => setHeightCm(e.target.value ? Number(e.target.value) : "")}
              className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
            />
          </div>

          {/* 体重 */}
          <div>
            <label className="text-xs text-zinc-400 block mb-1.5">体重 (kg)</label>
            <input
              type="number"
              step="0.1"
              value={weightKg}
              onChange={(e) => setWeightKg(e.target.value ? Number(e.target.value) : "")}
              className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
            />
          </div>

          {/* 最大心率 */}
          <div>
            <label className="text-xs text-zinc-400 block mb-1.5">最大心率 (bpm)</label>
            <input
              type="number"
              value={maxHr}
              onChange={(e) => setMaxHr(e.target.value ? Number(e.target.value) : "")}
              className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
            />
          </div>

          {/* 静息心率 */}
          <div>
            <label className="text-xs text-zinc-400 block mb-1.5">静息心率 (bpm)</label>
            <input
              type="number"
              value={restHr}
              onChange={(e) => setRestHr(e.target.value ? Number(e.target.value) : "")}
              className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
            />
          </div>

          {/* 跑龄 */}
          <div>
            <label className="text-xs text-zinc-400 block mb-1.5">跑龄 (年)</label>
            <input
              type="number"
              value={yearsRunning}
              onChange={(e) => setYearsRunning(e.target.value ? Number(e.target.value) : "")}
              className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
            />
          </div>
        </div>
      </div>
    );
  }

  function renderWatchConnectionsCard(compactRedirect = false) {
    return (
      <div className="bg-[#121215] border border-white/[0.08] rounded-3xl p-6 sm:p-8 shadow-2xl space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-white tracking-wide">
              {compactRedirect ? "手表授权" : "手表直连"}
            </h2>
            {compactRedirect && (
              <p className="text-xs text-zinc-400 mt-1">
                随时核查已连接的第三方运动平台授权凭据，可一键解除绑定
              </p>
            )}
          </div>
        </div>

        {/* Garmin Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl bg-white/[0.02] border border-white/5">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#0A84FF]/10 border border-[#0A84FF]/30 flex items-center justify-center text-[#0A84FF] shrink-0 font-bold text-xs">
              佳明
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-white">佳明手表</h3>
                <span
                  className={`text-xs px-2 py-0.5 rounded-full font-semibold border ${
                    garminConnected
                      ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                      : "bg-zinc-800 text-zinc-400 border-white/5"
                  }`}
                >
                  {garminConnected ? "已连接 ✓" : "未连接"}
                </span>
              </div>
              <p className="text-xs text-zinc-400 mt-1">
                {garminConnected
                  ? `已绑定：${garminEmail} (${garminDomain}) · 自动同步跑步记录与生理健康数据`
                  : "直连官方服务器，自动同步跑步记录、心率、夜间 HRV 与睡眠体能"}
              </p>
            </div>
          </div>

          <div>
            {garminConnected ? (
              <button
                type="button"
                onClick={handleUnbindGarmin}
                disabled={unbinding}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-white/5 border border-white/10 text-rose-400 hover:bg-rose-500/10 transition active:scale-95"
              >
                {unbinding ? "解绑中..." : "解除绑定"}
              </button>
            ) : compactRedirect ? (
              <button
                type="button"
                onClick={() => switchProfileTab("device")}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-white/5 border border-white/10 text-zinc-200 hover:bg-white/10 transition"
              >
                前往绑定 ›
              </button>
            ) : (
              <button
                type="button"
                onClick={() => { setModalBrand("garmin"); setGarminModalOpen(true); }}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-[#0A84FF] hover:bg-blue-600 text-white transition active:scale-95 shadow-lg shadow-blue-500/20"
              >
                <Zap className="w-4 h-4" />
                绑定佳明
              </button>
            )}
          </div>
        </div>

        {/* COROS Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl bg-white/[0.02] border border-white/5">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#FC4C02]/10 border border-[#FC4C02]/30 flex items-center justify-center text-[#FC4C02] shrink-0 font-bold text-xs">
              高驰
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-white">高驰手表</h3>
                <span
                  className={`text-xs px-2 py-0.5 rounded-full font-semibold border ${
                    corosConnected
                      ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                      : "bg-zinc-800 text-zinc-400 border-white/5"
                  }`}
                >
                  {corosConnected ? "已连接 ✓" : "未连接"}
                </span>
              </div>
              <p className="text-xs text-zinc-400 mt-1">
                {corosConnected
                  ? `已绑定：${corosAccount} (${corosDomain}) · 自动同步跑步记录与训练负荷`
                  : "直连高驰 Training Hub，自动同步跑步记录、心率区间与训练负荷"}
              </p>
            </div>
          </div>

          <div>
            {corosConnected ? (
              <button
                type="button"
                onClick={handleUnbindCoros}
                disabled={unbindingCoros}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-white/5 border border-white/10 text-rose-400 hover:bg-rose-500/10 transition active:scale-95"
              >
                {unbindingCoros ? "解绑中..." : "解除绑定"}
              </button>
            ) : compactRedirect ? (
              <button
                type="button"
                onClick={() => switchProfileTab("device")}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-white/5 border border-white/10 text-zinc-200 hover:bg-white/10 transition"
              >
                前往绑定 ›
              </button>
            ) : (
              <button
                type="button"
                onClick={() => { setModalBrand("coros"); setGarminModalOpen(true); }}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-[#FC4C02] hover:bg-orange-600 text-white transition active:scale-95 shadow-lg shadow-[#FC4C02]/20"
              >
                <Zap className="w-4 h-4" />
                绑定高驰
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const annualPlanKm = monthlyTargets.reduce((sum, v) => sum + (Number(v) || 0), 0);
  const maxMonthTarget = Math.max(100, ...monthlyTargets.map((v) => Number(v) || 0));
  const maskValue = (val: string, keepFront = 1, keepBack = 0) => {
    const s = (val || "").trim();
    if (!s) return "未填写";
    if (s.length <= keepFront + keepBack) return `${s[0]}*`;
    return `${s.slice(0, keepFront)}${"*".repeat(Math.min(6, Math.max(2, s.length - keepFront - keepBack)))}${keepBack > 0 ? s.slice(-keepBack) : ""}`;
  };

  return (
    <div className="min-h-screen rgm-web3-page bg-[var(--rgm-bg)] text-[var(--rgm-text)]">
      <Navbar />

      <main className="rgm-page-container py-3 space-y-3">
        {/* Compact Header Bar — 一屏总览顶部控制条 */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-[var(--rgm-text)]">
              个人档案与隐私总览
            </h1>
            <p className="text-xs text-[var(--rgm-text-2)] mt-0.5">
              管理实名资料、身体参数、隐私可见范围与手表账号绑定 · 点击任意模块展开详表
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <Link
              href="/dashboard/manual"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-[var(--rgm-card-2)] hover:bg-[var(--rgm-card-3)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] border border-[var(--rgm-border)] transition shadow-sm"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#FC4C02]" />
              <span>用户手册 ›</span>
            </Link>
            <button
              type="button"
              onClick={() => openProfileModule("profile")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-[#FC4C02] hover:brightness-110 text-white transition shadow-sm shadow-[#FC4C02]/25"
            >
              <span>打开完整表单</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          {/* Single-Screen 6-Module Fixed-Geometry Bento Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {/* Card 1: 大群准入合规 & 实名保险箱 */}
            <TextureCard
              accentTop
              role="button"
              tabIndex={0}
              aria-label="展开大群准入合规与实名保险箱"
              onClick={() => openProfileModule("compliance")}
              onKeyDown={(e) => handleProfileCardKeyDown(e, "compliance")}
              className="h-[238px] max-md:h-auto max-md:min-h-[210px] cursor-pointer transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:hover:translate-y-0"
              innerClassName="h-full flex flex-col"
            >
              <TextureCardHeader className="px-4 py-2.5 flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <div className="w-7 h-7 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
                    <Award className="w-4 h-4" />
                  </div>
                  <span className="text-[13px] font-black text-[var(--rgm-text)] truncate">准入合规 & 实名</span>
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 shrink-0">
                    实名 {piiFilledCount}/4
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-[var(--rgm-text-muted)] inline-flex items-center gap-1 shrink-0">
                  展开 <Maximize2 className="w-3 h-3" />
                </span>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardContent className="px-4 py-2 flex-1 min-h-0 flex flex-col justify-between gap-1.5 overflow-hidden">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-[var(--rgm-text-muted)] truncate">
                    {userOrgs && userOrgs.length > 0
                      ? `已关联 ${userOrgs.length} 个商学院大群（${userOrgs[0].name}）`
                      : "尚未关联商学院或校友大群"}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleAllPiiVisibility();
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[10px] font-bold text-[var(--rgm-text-2)] shrink-0"
                  >
                    {allPiiVisible ? <><EyeOff className="w-3 h-3" /> 隐藏</> : <><Eye className="w-3 h-3" /> 预览明文</>}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { label: "真实姓名", val: showRealName ? realName || "未填写" : maskValue(realName, 1, 0) },
                    { label: "手机号码", val: showPhone ? phone || "未填写" : maskValue(phone, 3, 2) },
                    { label: "出生年月", val: showDob ? dateOfBirth || "未填写" : dateOfBirth ? `${dateOfBirth.slice(0, 4)}-**-**` : "未填写" },
                    { label: "证件编号", val: showIdCard ? idCard || "未填写" : maskValue(idCard, 3, 2) },
                  ].map((row) => (
                    <div key={row.label} className="px-2.5 py-1 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] min-w-0 leading-tight">
                      <div className="text-[10px] text-[var(--rgm-text-muted)]">{row.label}</div>
                      <div className="text-[11px] font-bold text-[var(--rgm-text)] font-mono truncate mt-0.5">{row.val}</div>
                    </div>
                  ))}
                </div>
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter className="px-4 py-2.5 text-[11px] text-[var(--rgm-text-muted)]">
                <span className="truncate">AES-256 加密 · 14 天准入核验窗口</span>
                <span className="text-[#FC4C02] font-bold shrink-0">实名与准入 ›</span>
              </TextureCardFooter>
            </TextureCard>

            {/* Card 2: 双平台手表直连 */}
            <TextureCard
              role="button"
              tabIndex={0}
              aria-label="展开双平台手表直连管理"
              onClick={() => openProfileModule("device")}
              onKeyDown={(e) => handleProfileCardKeyDown(e, "device")}
              className="h-[238px] max-md:h-auto max-md:min-h-[210px] cursor-pointer transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:hover:translate-y-0"
              innerClassName="h-full flex flex-col"
            >
              <TextureCardHeader className="px-4 py-2.5 flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <div className="w-7 h-7 rounded-xl bg-blue-500/15 text-blue-400 flex items-center justify-center shrink-0">
                    <Watch className="w-4 h-4" />
                  </div>
                  <span className="text-[13px] font-black text-[var(--rgm-text)] truncate">双平台手表直连</span>
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-500/15 text-blue-400 border border-blue-500/30 shrink-0">
                    已连 {connectedWatchCount}/2
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-[var(--rgm-text-muted)] inline-flex items-center gap-1 shrink-0">
                  展开 <Maximize2 className="w-3 h-3" />
                </span>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardContent className="px-4 py-3 flex-1 min-h-0 flex flex-col justify-between gap-2 overflow-hidden">
                <div className="px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--rgm-text)]">
                      <span className={`w-2 h-2 rounded-full ${garminConnected ? "bg-emerald-400" : "bg-zinc-500"}`} />
                      <span>Garmin 佳明</span>
                      <span className="text-[10px] text-[var(--rgm-text-muted)] font-normal">{garminDomain}</span>
                    </div>
                    <div className="text-[10px] text-[var(--rgm-text-muted)] truncate">
                      {garminConnected ? garminEmail || "已授权同步心率/配速" : "点击授权账号直连"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setModalBrand("garmin");
                      setGarminModalOpen(true);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold shrink-0 ${
                      garminConnected
                        ? "bg-[var(--rgm-card)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)]"
                        : "bg-[#FC4C02] text-white"
                    }`}
                  >
                    {garminConnected ? "管理" : "连接"}
                  </button>
                </div>

                <div className="px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--rgm-text)]">
                      <span className={`w-2 h-2 rounded-full ${corosConnected ? "bg-emerald-400" : "bg-zinc-500"}`} />
                      <span>COROS 高驰</span>
                      <span className="text-[10px] text-[var(--rgm-text-muted)] font-normal">
                        {corosDomain.includes("cn") ? "中国区" : "国际区"}
                      </span>
                    </div>
                    <div className="text-[10px] text-[var(--rgm-text-muted)] truncate">
                      {corosConnected ? corosAccount || "已授权同步训练数据" : "点击授权账号直连"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setModalBrand("coros");
                      setGarminModalOpen(true);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold shrink-0 ${
                      corosConnected
                        ? "bg-[var(--rgm-card)] text-[var(--rgm-text-2)] border border-[var(--rgm-border)]"
                        : "bg-[#FC4C02] text-white"
                    }`}
                  >
                    {corosConnected ? "管理" : "连接"}
                  </button>
                </div>
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter className="px-4 py-2.5 text-[11px] text-[var(--rgm-text-muted)]">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSyncDeviceProfile();
                  }}
                  disabled={syncingDeviceProfile || (!garminConnected && !corosConnected)}
                  className="inline-flex items-center gap-1 text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] disabled:opacity-40 font-semibold"
                >
                  <RefreshCw className={`w-3 h-3 ${syncingDeviceProfile ? "animate-spin" : ""}`} />
                  <span>{syncingDeviceProfile ? "同步中..." : "同步 VO2max/心率"}</span>
                </button>
                <span className="text-[#FC4C02] font-bold shrink-0">手表明细 ›</span>
              </TextureCardFooter>
            </TextureCard>

            {/* Card 3: 12 个月跑量规划 & 备赛目标 */}
            <TextureCard
              role="button"
              tabIndex={0}
              aria-label="展开 12 个月跑量规划与备赛目标"
              onClick={() => openProfileModule("training")}
              onKeyDown={(e) => handleProfileCardKeyDown(e, "training")}
              className="h-[238px] max-md:h-auto max-md:min-h-[210px] cursor-pointer transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:hover:translate-y-0"
              innerClassName="h-full flex flex-col"
            >
              <TextureCardHeader className="px-4 py-2.5 flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <div className="w-7 h-7 rounded-xl bg-orange-500/15 text-[#FC4C02] flex items-center justify-center shrink-0">
                    <Target className="w-4 h-4" />
                  </div>
                  <span className="text-[13px] font-black text-[var(--rgm-text)] truncate">跑量与赛事目标</span>
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-[#FC4C02]/15 text-[#FC4C02] border border-[#FC4C02]/30 shrink-0">
                    {annualPlanKm} km
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-[var(--rgm-text-muted)] inline-flex items-center gap-1 shrink-0">
                  展开 <Maximize2 className="w-3 h-3" />
                </span>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardContent className="px-4 py-3 flex-1 min-h-0 flex flex-col justify-between gap-2 overflow-hidden">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[var(--rgm-text-2)] font-bold">12 个月跑量规划柱状图</span>
                  <span className="text-[var(--rgm-text-muted)]">已设 <b className="text-[var(--rgm-text)]">{races.length}</b> 场赛事</span>
                </div>
                <div className="h-[78px] flex items-end gap-1 pt-1">
                  {monthlyTargets.map((km, mIdx) => {
                    const pct = Math.max(14, Math.round(((Number(km) || 0) / maxMonthTarget) * 100));
                    return (
                      <div key={mIdx} className="flex-1 flex flex-col items-center gap-0.5">
                        <div className="w-full h-14 flex items-end">
                          <div
                            title={`${mIdx + 1}月目标 ${km} km`}
                            className="w-full rounded-t bg-[#FC4C02] opacity-85"
                            style={{ height: `${pct}%` }}
                          />
                        </div>
                        <span className="text-[9px] text-[var(--rgm-text-muted)] font-mono">{mIdx + 1}</span>
                      </div>
                    );
                  })}
                </div>
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter
                onClick={(e) => e.stopPropagation()}
                className="px-4 py-2 text-[11px] text-[var(--rgm-text-muted)]"
              >
                <div className="flex items-center gap-1.5">
                  <span>周目标</span>
                  <input
                    type="number"
                    min={5}
                    max={300}
                    value={weeklyTarget}
                    onChange={(e) => setWeeklyTarget(Number(e.target.value) || 0)}
                    className="w-12 px-1.5 py-0.5 rounded bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[11px] font-bold text-[var(--rgm-text)] text-center"
                  />
                  <span>km</span>
                  <button
                    type="button"
                    onClick={handleSaveWeeklyOnly}
                    disabled={savingWeekly}
                    className="px-2 py-0.5 rounded bg-[#FC4C02] text-white text-[10px] font-bold disabled:opacity-50"
                  >
                    {savingWeekly ? "保存中" : "保存"}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => openProfileModule("training")}
                  className="text-[#FC4C02] font-bold shrink-0"
                >
                  调整规划 ›
                </button>
              </TextureCardFooter>
            </TextureCard>

            {/* Card 4: 4 档评语隐私授权 */}
            <TextureCard
              role="button"
              tabIndex={0}
              aria-label="展开 4 档评语隐私授权配置"
              onClick={() => openProfileModule("privacy")}
              onKeyDown={(e) => handleProfileCardKeyDown(e, "privacy")}
              className="h-[238px] max-md:h-auto max-md:min-h-[210px] cursor-pointer transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:hover:translate-y-0"
              innerClassName="h-full flex flex-col"
            >
              <TextureCardHeader className="px-4 py-2.5 flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <div className="w-7 h-7 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                    <Shield className="w-4 h-4" />
                  </div>
                  <span className="text-[13px] font-black text-[var(--rgm-text)] truncate">4 档评语隐私授权</span>
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 shrink-0">
                    {critiqueVisSummary}
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-[var(--rgm-text-muted)] inline-flex items-center gap-1 shrink-0">
                  展开 <Maximize2 className="w-3 h-3" />
                </span>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardContent className="px-4 py-3 flex-1 min-h-0 flex flex-col justify-between gap-2 overflow-hidden">
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { value: "self", label: "🔒 仅自己" },
                    { value: "coach_mentor", label: "👨‍🏫 教练与师傅" },
                    { value: "selected_clubs", label: "🏃 指定跑团" },
                    { value: "all_clubs", label: "🌐 全部跑团" },
                  ].map((opt) => {
                    const selected = canovaCritiqueVisibility === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={savingVisibility}
                        onClick={(e) => {
                          e.stopPropagation();
                          persistCanovaVisibility(opt.value, canovaCritiqueClubIds);
                        }}
                        className={`px-2.5 py-2 rounded-xl text-[11px] font-bold border text-left transition truncate ${
                          selected
                            ? "bg-[#FC4C02] text-white border-[#FC4C02] shadow-sm"
                            : "bg-[var(--rgm-card-2)] border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <div className="text-[11px] text-[var(--rgm-text-muted)] truncate">
                  {canovaCritiqueVisibility === "selected_clubs"
                    ? `已勾选 ${canovaCritiqueClubIds.length} 个指定跑团 · 点击展开管理跑团白名单`
                    : "即时生效 · 精确控制 Canova 点评在教练与团友间的可见范围"}
                </div>
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter className="px-4 py-2.5 text-[11px] text-[var(--rgm-text-muted)]">
                <span className="truncate">支持分团颗粒度授权</span>
                <span className="text-[#FC4C02] font-bold shrink-0">隐私配置 ›</span>
              </TextureCardFooter>
            </TextureCard>

            {/* Card 5: 轨迹 · 心率保密与数据清理 */}
            <TextureCard
              role="button"
              tabIndex={0}
              aria-label="展开轨迹心率保密与数据清理"
              onClick={() => openProfileModule("privacy")}
              onKeyDown={(e) => handleProfileCardKeyDown(e, "privacy")}
              className="h-[238px] max-md:h-auto max-md:min-h-[210px] cursor-pointer transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:hover:translate-y-0"
              innerClassName="h-full flex flex-col"
            >
              <TextureCardHeader className="px-4 py-2.5 flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <div className="w-7 h-7 rounded-xl bg-rose-500/15 text-rose-400 flex items-center justify-center shrink-0">
                    <Lock className="w-4 h-4" />
                  </div>
                  <span className="text-[13px] font-black text-[var(--rgm-text)] truncate">轨迹心率保密与清理</span>
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] shrink-0">
                    {hideGpsRoute || hideBiometrics ? "保密开启" : "团友可见"}
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-[var(--rgm-text-muted)] inline-flex items-center gap-1 shrink-0">
                  展开 <Maximize2 className="w-3 h-3" />
                </span>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardContent className="px-4 py-3 flex-1 min-h-0 flex flex-col justify-between gap-2 overflow-hidden">
                <button
                  type="button"
                  disabled={savingConfidentiality}
                  onClick={(e) => {
                    e.stopPropagation();
                    persistConfidentialityToggle("hide_gps_route", !hideGpsRoute);
                  }}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] flex items-center justify-between gap-2"
                >
                  <span className="text-xs font-bold text-[var(--rgm-text)] truncate">🗺️ GPS 轨迹地图保密</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                    hideGpsRoute ? "bg-emerald-500/20 text-emerald-400" : "bg-[var(--rgm-card)] text-[var(--rgm-text-muted)]"
                  }`}>
                    {hideGpsRoute ? "🔒 保密中" : "团友可见"}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={savingConfidentiality}
                  onClick={(e) => {
                    e.stopPropagation();
                    persistConfidentialityToggle("hide_biometrics", !hideBiometrics);
                  }}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] flex items-center justify-between gap-2"
                >
                  <span className="text-xs font-bold text-[var(--rgm-text)] truncate">💓 生理心率与 HRV 保密</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                    hideBiometrics ? "bg-emerald-500/20 text-emerald-400" : "bg-[var(--rgm-card)] text-[var(--rgm-text-muted)]"
                  }`}>
                    {hideBiometrics ? "🔒 保密中" : "团友可见"}
                  </span>
                </button>
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter className="px-4 py-2.5 text-[11px] text-[var(--rgm-text-muted)]">
                <span className="truncate text-rose-400 font-semibold">含搜索范围设置与云端数据清理</span>
                <span className="text-[#FC4C02] font-bold shrink-0">安全与清理 ›</span>
              </TextureCardFooter>
            </TextureCard>

            {/* Card 6: 完整实名与生理档案表单 */}
            <TextureCard
              role="button"
              tabIndex={0}
              aria-label="展开完整实名与生理档案表单"
              onClick={() => openProfileModule("profile")}
              onKeyDown={(e) => handleProfileCardKeyDown(e, "profile")}
              className="h-[238px] max-md:h-auto max-md:min-h-[210px] cursor-pointer transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:hover:translate-y-0"
              innerClassName="h-full flex flex-col"
            >
              <TextureCardHeader className="px-4 py-2.5 flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <div className="w-7 h-7 rounded-xl bg-purple-500/15 text-purple-400 flex items-center justify-center shrink-0">
                    <User className="w-4 h-4" />
                  </div>
                  <span className="text-[13px] font-black text-[var(--rgm-text)] truncate">实名与生理参数表单</span>
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/15 text-purple-300 border border-purple-500/30 shrink-0">
                    生理 {bodyFilledCount}/6
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-[var(--rgm-text-muted)] inline-flex items-center gap-1 shrink-0">
                  展开 <Maximize2 className="w-3 h-3" />
                </span>
              </TextureCardHeader>
              <TextureSeparator />
              <TextureCardContent className="px-4 py-3 flex-1 min-h-0 flex flex-col justify-between gap-2 overflow-hidden">
                <div className="grid grid-cols-3 gap-1.5">
                  <div className="px-2 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                    <div className="text-[10px] text-[var(--rgm-text-muted)]">最大跑力</div>
                    <div className="text-xs font-black text-[#FC4C02] font-mono">{vo2max || "—"}</div>
                  </div>
                  <div className="px-2 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                    <div className="text-[10px] text-[var(--rgm-text-muted)]">静息/最大HR</div>
                    <div className="text-xs font-black text-[var(--rgm-text)] font-mono truncate">{restHr || "—"}/{maxHr || "—"}</div>
                  </div>
                  <div className="px-2 py-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)]">
                    <div className="text-[10px] text-[var(--rgm-text-muted)]">常驻城市</div>
                    <div className="text-xs font-bold text-[var(--rgm-text)] truncate">{city || "未填写"}</div>
                  </div>
                </div>
                <p className="text-[11px] text-[var(--rgm-text-muted)] leading-snug line-clamp-2">
                  昵称 <b className="text-[var(--rgm-text)]">{displayName || "未设置"}</b> · 点击展开完整个人档案、身高体重、商学院届别与 PB 成绩管理表单。
                </p>
              </TextureCardContent>
              <TextureSeparator />
              <TextureCardFooter
                onClick={(e) => e.stopPropagation()}
                className="px-4 py-2 text-[11px] text-[var(--rgm-text-muted)]"
              >
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FC4C02] hover:brightness-110 text-white text-[10px] font-bold transition disabled:opacity-50"
                >
                  <Save className="w-3 h-3" />
                  <span>{saving ? "保存中..." : "全量保存档案"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => openProfileModule("profile")}
                  className="text-[#FC4C02] font-bold shrink-0"
                >
                  打开完整表单 ›
                </button>
              </TextureCardFooter>
            </TextureCard>
          </div>

          {/* Click-to-Expand Detail Modal (stays INSIDE <form> so submit buttons work!) */}
          {activeProfileModule && (
            <div
              className="fixed inset-0 z-[45] flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-6 [.theme-light_&]:bg-slate-900/45"
              onClick={closeProfileModule}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-label="个人档案与隐私模块详情"
                onClick={(e) => e.stopPropagation()}
                className="bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-3xl shadow-2xl w-full max-w-6xl max-h-[90vh] flex flex-col overflow-hidden"
              >
                {/* Modal Header with Quick Switcher */}
                <div className="px-4 sm:px-6 py-3.5 border-b border-[var(--rgm-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
                  <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0">
                    {PROFILE_MODULES.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => openProfileModule(m.id)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                          activeProfileModule === m.id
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
                    onClick={closeProfileModule}
                    aria-label="关闭详情弹窗"
                    className="self-end sm:self-auto p-1.5 rounded-xl bg-[var(--rgm-card-2)] border border-[var(--rgm-border)] text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)] transition shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Modal Body */}
                <div className="overflow-y-auto p-4 sm:p-6 space-y-6 flex-1">
                  {activeProfileModule === "compliance" && (
                    <div className="max-w-3xl mx-auto">
                  {/* ── COLUMN 1: 大群 14 天准入合规 & AES-256 实名安全区 ── */}
                  <TextureCard accentTop innerClassName="flex flex-col justify-between">
                    <TextureCardHeader className="p-4 sm:p-5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="p-2 rounded-xl bg-amber-500/15 text-amber-400">
                          <Award className="w-4 h-4" />
                        </div>
                        <div>
                          <h2 className="text-sm font-black text-white">大群准入合规 & 实名保险箱</h2>
                          <p className="text-[11px] text-zinc-400">14 天核验窗口 · AES-256 加密存储</p>
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                        实名 {piiFilledCount}/4
                      </span>
                    </TextureCardHeader>
                    <TextureSeparator />

                    <TextureCardContent className="p-4 sm:p-5 space-y-4 flex-1">
                    {/* 14-day Org Compliance Strip */}
                    <div className="space-y-2">
                      <div className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">
                        商学院大组织准入状态
                      </div>
                      {userOrgs && userOrgs.length > 0 ? (
                        <div className="space-y-2">
                          {userOrgs.map((org: any) => {
                            const isConfirmed = org.status === "confirmed";
                            const isSuspended =
                              org.status === "expired" || org.status === "suspended" || org.is_suspended;
                            const daysRemaining =
                              org.days_remaining !== null && org.days_remaining !== undefined
                                ? org.days_remaining
                                : 14;
                            return (
                              <div
                                key={org.id}
                                className={`p-3 rounded-2xl border flex items-center justify-between gap-2 ${
                                  isConfirmed
                                    ? "bg-emerald-500/10 border-emerald-500/25"
                                    : isSuspended
                                    ? "bg-rose-500/10 border-rose-500/30"
                                    : "bg-amber-500/10 border-amber-500/30"
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-white truncate">{org.name}</div>
                                  <div className="text-[10px] text-zinc-400 truncate">
                                    {org.city || "商学院总会"} · {program || className || "校友成员"}
                                  </div>
                                </div>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 border ${
                                    isConfirmed
                                      ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                                      : isSuspended
                                      ? "bg-rose-500/20 text-rose-300 border-rose-500/30"
                                      : "bg-amber-500/20 text-amber-300 border-amber-500/30"
                                  }`}
                                >
                                  {isConfirmed
                                    ? "✓ 正式队员"
                                    : isSuspended
                                    ? "🚫 访问已暂停"
                                    : `⏳ 待核验 · 余 ${daysRemaining} 天`}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="p-3 rounded-2xl bg-white/[0.03] border border-white/10 flex items-center justify-between gap-3">
                          <div className="text-xs text-zinc-400">尚未关联商学院或校友大群</div>
                          <Link
                            href="/dashboard/team"
                            className="px-2.5 py-1 rounded-lg bg-[#FC4C02] text-white text-[11px] font-bold shrink-0"
                          >
                            前往加入 ›
                          </Link>
                        </div>
                      )}
                    </div>

                    {/* Masked PII Vault Summary */}
                    <div className="space-y-2.5 pt-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-zinc-400">
                          实名资料脱敏视图（昵称：{displayName || "未设置"}）
                        </span>
                        <button
                          type="button"
                          onClick={toggleAllPiiVisibility}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-zinc-300 transition"
                        >
                          {allPiiVisible ? (
                            <>
                              <EyeOff className="w-3 h-3" /> 隐藏明文
                            </>
                          ) : (
                            <>
                              <Eye className="w-3 h-3" /> 预览明文
                            </>
                          )}
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        {[
                          { label: "真实姓名", val: showRealName ? realName || "未填写" : maskValue(realName, 1, 0) },
                          { label: "手机号码", val: showPhone ? phone || "未填写" : maskValue(phone, 3, 2) },
                          {
                            label: "出生年月",
                            val: showDob
                              ? dateOfBirth || "未填写"
                              : dateOfBirth
                              ? `${dateOfBirth.slice(0, 4)}-**-**`
                              : "未填写",
                          },
                          { label: "证件编号", val: showIdCard ? idCard || "未填写" : maskValue(idCard, 3, 2) },
                        ].map((row) => (
                          <div
                            key={row.label}
                            className="p-2.5 rounded-xl bg-white/[0.03] border border-white/10"
                          >
                            <div className="text-[10px] text-zinc-400">{row.label}</div>
                            <div className="text-xs font-bold text-white font-mono mt-0.5 truncate">
                              {row.val}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                    </TextureCardContent>
                    <TextureSeparator />
                    <TextureCardFooter className="px-4 sm:px-5 py-3 text-[11px] text-zinc-400">
                      <span>身体生理档案已填 {bodyFilledCount}/6 项 · VO2max {vo2max || "—"}</span>
                      <button
                        type="button"
                        onClick={() => switchProfileTab("profile")}
                        className="text-[#FC4C02] hover:underline font-bold"
                      >
                        编辑实名与身体参数 →
                      </button>
                    </TextureCardFooter>
                  </TextureCard>
                    </div>
                  )}

                  {activeProfileModule === "privacy" && (
                    <div className="max-w-3xl mx-auto">
                  {/* ── COLUMN 3: 4 档 Canova 评语授权与数据生命周期高危清理区 ── */}
                  <TextureCard accentTop innerClassName="flex flex-col justify-between">
                    <TextureCardHeader className="p-4 sm:p-5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-400">
                          <Shield className="w-4 h-4" />
                        </div>
                        <div>
                          <h2 className="text-sm font-black text-white">4 档评语隐私 & 数据清理</h2>
                          <p className="text-[11px] text-zinc-400">即时生效 · 精确控制教练与团友可见度</p>
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                        {critiqueVisSummary}
                      </span>
                    </TextureCardHeader>
                    <TextureSeparator />

                    <TextureCardContent className="p-4 sm:p-5 space-y-4 flex-1">
                    {/* 4-Tier Visibility Selector */}
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        { value: "self", label: "🔒 仅自己" },
                        { value: "coach_mentor", label: "👨‍🏫 教练与师傅" },
                        { value: "selected_clubs", label: "🏃 指定跑团" },
                        { value: "all_clubs", label: "🌐 全部跑团" },
                      ].map((opt) => {
                        const selected = canovaCritiqueVisibility === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            disabled={savingVisibility}
                            onClick={() => persistCanovaVisibility(opt.value, canovaCritiqueClubIds)}
                            className={`px-3 py-2 rounded-xl text-xs font-bold border text-left transition ${
                              selected
                                ? "bg-[#FC4C02] text-white border-[#FC4C02] shadow-sm"
                                : "bg-white/[0.03] border-white/10 text-zinc-300 hover:border-white/25"
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>

                    {canovaCritiqueVisibility === "selected_clubs" && joinedClubs.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {joinedClubs.map((c: any) => {
                          const cid = String(c.id || "");
                          const active = canovaCritiqueClubIds.includes(cid);
                          return (
                            <button
                              key={cid}
                              type="button"
                              disabled={savingVisibility}
                              onClick={() => {
                                const nextIds = active
                                  ? canovaCritiqueClubIds.filter((x) => x !== cid)
                                  : [...canovaCritiqueClubIds, cid];
                                persistCanovaVisibility("selected_clubs", nextIds);
                              }}
                              className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition ${
                                active
                                  ? "bg-[#FC4C02] text-white border-[#FC4C02]"
                                  : "bg-white/[0.03] border-white/15 text-zinc-400"
                              }`}
                            >
                              {active ? "✓ " : "+ "}
                              {c.name || cid}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Instant GPS & Biometric Toggles */}
                    <div className="space-y-2">
                      <button
                        type="button"
                        disabled={savingConfidentiality}
                        onClick={() => persistConfidentialityToggle("hide_gps_route", !hideGpsRoute)}
                        className="w-full p-3 rounded-2xl bg-white/[0.03] hover:bg-white/[0.05] border border-white/10 flex items-center justify-between gap-2 transition"
                      >
                        <div className="text-left">
                          <div className="text-xs font-bold text-white">🗺️ GPS 轨迹地图保密</div>
                          <div className="text-[10px] text-zinc-400">开启后团友动态隐藏起终点与路线地图</div>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold shrink-0 ${
                            hideGpsRoute
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                              : "bg-white/10 text-zinc-300"
                          }`}
                        >
                          {hideGpsRoute ? "🔒 保密中" : "🌐 团友可见"}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={savingConfidentiality}
                        onClick={() => persistConfidentialityToggle("hide_biometrics", !hideBiometrics)}
                        className="w-full p-3 rounded-2xl bg-white/[0.03] hover:bg-white/[0.05] border border-white/10 flex items-center justify-between gap-2 transition"
                      >
                        <div className="text-left">
                          <div className="text-xs font-bold text-white">💓 生理心率与 HRV 保密</div>
                          <div className="text-[10px] text-zinc-400">认证教练与 1v1 师傅仍可阅览完整数值</div>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold shrink-0 ${
                            hideBiometrics
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                              : "bg-white/10 text-zinc-300"
                          }`}
                        >
                          {hideBiometrics ? "🔒 保密中" : "🌐 团友可见"}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleHomeBuddyPk(!showHomeBuddyPk)}
                        className="w-full p-3 rounded-2xl bg-white/[0.03] hover:bg-white/[0.05] border border-white/10 flex items-center justify-between gap-2 transition"
                      >
                        <div className="text-left">
                          <div className="text-xs font-bold text-white">🏆 首页显示「搭子周 PK」</div>
                          <div className="text-[10px] text-zinc-400">默认关闭；关闭后保留「寻搭子」与「选团展厅」</div>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold shrink-0 ${
                            showHomeBuddyPk
                              ? "bg-[#FC4C02]/20 text-[#FC4C02] border border-[#FC4C02]/40"
                              : "bg-white/10 text-zinc-300"
                          }`}
                        >
                          {showHomeBuddyPk ? "已开启" : "已关闭"}
                        </span>
                      </button>

                      {/* Quick Buddy & Club Search Privacy Summary Pills */}
                      <div className="p-3 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-white">🤝 跑搭子检索范围</span>
                          <select
                            value={allowBuddySearchScope}
                            disabled={savingSearchPrivacy}
                            onChange={(e) => persistSearchPrivacy("allow_buddy_search_scope", e.target.value)}
                            className="px-2 py-1 rounded-lg bg-[#18181c] border border-white/15 text-[11px] font-bold text-white"
                          >
                            <option value="org_and_clubs">同团及大群校友</option>
                            <option value="public">全平台同城公开</option>
                            <option value="none">关闭搭档搜索</option>
                          </select>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-white">🏛️ 跑团招募范围</span>
                          <select
                            value={allowClubSearchScope}
                            disabled={savingSearchPrivacy}
                            onChange={(e) => persistSearchPrivacy("allow_club_search_scope", e.target.value)}
                            className="px-2 py-1 rounded-lg bg-[#18181c] border border-white/15 text-[11px] font-bold text-white"
                          >
                            <option value="same_org">同大群分团可邀(兼团)</option>
                            <option value="public">全平台跑团可邀</option>
                            <option value="none">关闭跑团招募</option>
                          </select>
                        </div>
                      </div>
                    </div>
                    </TextureCardContent>
                    <TextureSeparator />

                    {/* Danger Zone: Purge Cloud Data */}
                    <TextureCardFooter className="block px-4 sm:px-5 py-3.5 bg-rose-500/[0.06] [.theme-light_&]:bg-rose-50/75 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-rose-300">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>数据生命周期高危操作区</span>
                      </div>
                      <p className="text-[11px] text-zinc-400 leading-relaxed">
                        可随时注销同步令牌或一键彻底抹除云端实名、GPS 轨迹与 Canova 历史记录（不可逆）。
                      </p>
                      <button
                        type="button"
                        onClick={() => setShowPurgeConfirmModal(true)}
                        className="w-full py-2 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition flex items-center justify-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>一键彻底清除个人云端训练数据</span>
                      </button>
                    </TextureCardFooter>
                  </TextureCard>
                    </div>
                  )}

          {/* ══════════════════════════════════════════════════════════════════ */}
          {/* TAB 1: 隐私设定 (Unified Personal Data & Privacy Center)            */}
          {/* ══════════════════════════════════════════════════════════════════ */}
          {(activeProfileModule === "profile" || activeTab === "profile") && (
            <div className="max-w-5xl space-y-8">
              {/* ── 顶部总览与快速跳转 ── */}
              <div className="bg-[#121215] border border-emerald-500/20 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Shield className="w-5 h-5 text-emerald-400" />
                    <h2 className="text-base sm:text-lg font-bold text-white tracking-wide">
                      📊 状态总览
                    </h2>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 self-start sm:self-auto">
                    🔒 实时同步
                  </span>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <button
                    type="button"
                    onClick={() => scrollToSection("section-privacy-controls")}
                    className="text-left p-3.5 rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/10 transition space-y-1"
                  >
                    <div className="text-[11px] text-zinc-400">🎯 评语可见</div>
                    <div className="text-xs sm:text-sm font-bold text-white truncate">{critiqueVisSummary}</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollToSection("section-privacy-controls")}
                    className="text-left p-3.5 rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/10 transition space-y-1"
                  >
                    <div className="text-[11px] text-zinc-400">🗺️ 数据保密</div>
                    <div className="text-xs font-bold text-white">
                      GPS:{hideGpsRoute ? "🔒保密" : "🌐可见"} · 心率:{hideBiometrics ? "🔒保密" : "🌐可见"}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollToSection("required-personal-fields")}
                    className="text-left p-3.5 rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/10 transition space-y-1"
                  >
                    <div className="text-[11px] text-zinc-400">👤 实名生理</div>
                    <div className="text-xs font-bold text-white">
                      实名 {piiFilledCount}/4 已加密 · 身体 {bodyFilledCount}/6
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollToSection("section-data-lifecycle")}
                    className="text-left p-3.5 rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/10 transition space-y-1"
                  >
                    <div className="text-[11px] text-zinc-400">⌚ 手表授权</div>
                    <div className="text-xs sm:text-sm font-bold text-white">
                      {connectedWatchCount > 0 ? `已授权 ${connectedWatchCount} 个平台` : "未绑定外部平台"}
                    </div>
                  </button>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  {[
                    { id: "section-privacy-controls", label: "🔒 权限设定" },
                    { id: "required-personal-fields", label: "👤 实名信息" },
                    { id: "section-body-and-org", label: "💓 生理资料" },
                    { id: "section-data-lifecycle", label: "🔐 授权清除" },
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => scrollToSection(item.id)}
                      className="px-3 py-1.5 rounded-full text-xs font-semibold bg-white/[0.04] hover:bg-[#FC4C02]/15 text-zinc-300 hover:text-white border border-white/10 hover:border-[#FC4C02]/40 transition"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* ── SECTION 1: 🔒 权限设定（即时生效） ── */}
              <div
                id="section-privacy-controls"
                className="bg-[#121215] border border-white/[0.08] rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 scroll-mt-24"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/5 pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-2xl bg-emerald-500/15 text-emerald-400">
                      <Shield className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-lg font-bold text-white tracking-wide">
                        权限设定
                      </h2>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        所有隐私开关点选后即时生效，与网页版和微信小程序实时同步
                      </p>
                    </div>
                  </div>
                  {savingConfidentiality && (
                    <span className="text-xs text-[#FC4C02] font-semibold">正在保存保密设定...</span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex items-center justify-between gap-4 cursor-pointer hover:border-[#FC4C02]/40 transition">
                    <div className="space-y-1">
                      <div className="text-xs font-bold text-white flex items-center gap-2 flex-wrap">
                        <span>🗺️ 路线保密</span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                            hideGpsRoute
                              ? "bg-emerald-500/15 text-emerald-400"
                              : "bg-zinc-800 text-zinc-400"
                          }`}
                        >
                          {hideGpsRoute ? "🔒 教练师傅" : "🌐 跑团可见"}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-400 leading-relaxed">
                        开启后，跑团动态墙与分享页对普通成员隐藏起终点与详细街道轨迹（认证教练与 1v1 师傅不受影响）
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={hideGpsRoute}
                      disabled={savingConfidentiality}
                      onChange={(e) => persistConfidentialityToggle("hide_gps_route", e.target.checked)}
                      className="w-5 h-5 accent-[#FC4C02] rounded shrink-0 cursor-pointer"
                    />
                  </label>

                  <label className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex items-center justify-between gap-4 cursor-pointer hover:border-[#FC4C02]/40 transition">
                    <div className="space-y-1">
                      <div className="text-xs font-bold text-white flex items-center gap-2 flex-wrap">
                        <span>💓 生理保密</span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                            hideBiometrics
                              ? "bg-emerald-500/15 text-emerald-400"
                              : "bg-zinc-800 text-zinc-400"
                          }`}
                        >
                          {hideBiometrics ? "🔒 教练师傅" : "🌐 跑团可见"}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-400 leading-relaxed">
                        开启后，夜间 HRV、静息心率与睡眠恢复评分仅本人、认证教练与 1v1 师傅可见
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={hideBiometrics}
                      disabled={savingConfidentiality}
                      onChange={(e) => persistConfidentialityToggle("hide_biometrics", e.target.checked)}
                      className="w-5 h-5 accent-[#FC4C02] rounded shrink-0 cursor-pointer"
                    />
                  </label>
                </div>

                <label className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex items-center justify-between gap-4 cursor-pointer hover:border-[#FC4C02]/40 transition">
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-white flex items-center gap-2 flex-wrap">
                      <span>🏆 首页显示「搭子周 PK」</span>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                          showHomeBuddyPk
                            ? "bg-[#FC4C02]/15 text-[#FC4C02]"
                            : "bg-zinc-800 text-zinc-400"
                        }`}
                      >
                        {showHomeBuddyPk ? "已开启" : "默认关闭"}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 leading-relaxed">
                      默认关闭；开启后在首页展示搭子周跑量 PK，关闭后不影响首页「寻搭子」与「选团展厅」入口
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={showHomeBuddyPk}
                    onChange={(e) => toggleHomeBuddyPk(e.target.checked)}
                    className="w-5 h-5 accent-[#FC4C02] rounded shrink-0 cursor-pointer"
                  />
                </label>

                {/* Canova Critique 4-tier Visibility */}
                <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-white flex items-center gap-1.5">
                        <span>🎯 评语可见</span>
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        默认仅自己可见；选择向跑团或教练/师傅开放时，与网页版和微信小程序实时同步
                      </p>
                    </div>
                    {savingVisibility && (
                      <span className="text-[11px] text-[#FC4C02] font-medium">同步保存中...</span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {[
                      {
                        value: "self",
                        title: "🔒 仅自己",
                        desc: "默认设置：仅本人可见 Canova 训练点评，对跑团、教练与师傅均隐藏",
                      },
                      {
                        value: "coach_mentor",
                        title: "👨‍🏫 教练师傅",
                        desc: "本人、结对 1v1 师傅与所属跑团认证教练可见（不含团长/管理员）",
                      },
                      {
                        value: "selected_clubs",
                        title: "🏃 指定跑团",
                        desc: "本人、认证教练/师傅，以及下方勾选跑团的成员可见",
                      },
                      {
                        value: "all_clubs",
                        title: "🌐 全部跑团",
                        desc: "本人、认证教练/师傅，以及所有已加入跑团的成员可见",
                      },
                    ].map((opt) => {
                      const selected = canovaCritiqueVisibility === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          disabled={savingVisibility}
                          onClick={() => persistCanovaVisibility(opt.value, canovaCritiqueClubIds)}
                          className={`text-left p-3 rounded-xl border transition ${
                            selected
                              ? "bg-[#FC4C02]/15 border-[#FC4C02]/60 text-white"
                              : "bg-white/[0.02] border-white/10 text-zinc-300 hover:border-white/25"
                          }`}
                        >
                          <div className="text-xs font-bold flex items-center justify-between gap-2">
                            <span>{opt.title}</span>
                            {selected && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#FC4C02] text-white font-semibold">
                                当前
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-zinc-400 mt-1 leading-relaxed">{opt.desc}</p>
                        </button>
                      );
                    })}
                  </div>

                  {canovaCritiqueVisibility === "selected_clubs" && (
                    <div className="pt-2 border-t border-white/10 space-y-2">
                      <div className="text-[11px] font-semibold text-zinc-300">
                        选择跑团（可多选）：
                      </div>
                      {joinedClubs.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {joinedClubs.map((c: any) => {
                            const cid = String(c.id || "");
                            const active = canovaCritiqueClubIds.includes(cid);
                            return (
                              <button
                                key={cid}
                                type="button"
                                disabled={savingVisibility}
                                onClick={() => {
                                  const nextIds = active
                                    ? canovaCritiqueClubIds.filter((x) => x !== cid)
                                    : [...canovaCritiqueClubIds, cid];
                                  persistCanovaVisibility("selected_clubs", nextIds);
                                }}
                                className={`px-3 py-1.5 rounded-full text-xs font-medium border transition ${
                                  active
                                    ? "bg-[#FC4C02]/20 border-[#FC4C02] text-orange-200"
                                    : "bg-white/[0.03] border-white/15 text-zinc-400 hover:border-white/30"
                                }`}
                              >
                                {active ? "✓ " : "+ "}
                                {c.name || cid}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-[11px] text-zinc-500">
                          暂未加入跑团，当前配置下仅自己与认证教练/师傅可见。
                        </p>
                      )}
                    </div>
                  )}

                  {(canovaCritiqueVisibility === "selected_clubs" || canovaCritiqueVisibility === "all_clubs") &&
                    hideBiometrics && (
                      <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 leading-relaxed">
                        💡 已联动开启“生理保密”：普通团友查看您的 Canova 评语时，仅展示训练结构与建议，心率（bpm）、HRV 与睡眠评分等具体数值将自动脱敏（认证教练与 1v1 师傅不受影响）。
                      </div>
                    )}
                </div>

                {/* Dual Discovery & Recruitment Search Scope Controls */}
                <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-white">🔍 寻搭子与跑团靶向邀约授权开关（无排他兼团保护）</div>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        跑团之间无排他性；开启后仅按年龄组别（青年组/中坚组/壮年组/大师组）、VDOT 与公园地标脱敏匹配，随时可一键关闭
                      </p>
                    </div>
                    <label className="flex items-center gap-2 text-xs font-bold text-zinc-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={lookingForBuddy}
                        disabled={savingSearchPrivacy}
                        onChange={(e) => persistSearchPrivacy("looking_for_buddy", e.target.checked)}
                        className="w-4 h-4 accent-[#FC4C02]"
                      />
                      积极寻找同频跑搭子
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <div className="text-[11px] font-bold text-zinc-300">1. 可被跑友搜索范围</div>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          { v: "org_and_clubs", l: "同团+大群校友" },
                          { v: "public", l: "全平台公开" },
                          { v: "none", l: "关闭搭档搜索" },
                        ].map((opt) => (
                          <button
                            key={opt.v}
                            type="button"
                            disabled={savingSearchPrivacy}
                            onClick={() => persistSearchPrivacy("allow_buddy_search_scope", opt.v)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                              allowBuddySearchScope === opt.v
                                ? "bg-[#FC4C02] text-white border-[#FC4C02]"
                                : "bg-white/[0.03] border-white/10 text-zinc-300"
                            }`}
                          >
                            {opt.l}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="text-[11px] font-bold text-zinc-300">2. 可被跑团/教练邀约范围</div>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          { v: "same_org", l: "同大群分团可邀(兼团)" },
                          { v: "public", l: "全平台跑团可邀" },
                          { v: "none", l: "关闭跑团招募" },
                        ].map((opt) => (
                          <button
                            key={opt.v}
                            type="button"
                            disabled={savingSearchPrivacy}
                            onClick={() => persistSearchPrivacy("allow_club_search_scope", opt.v)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                              allowClubSearchScope === opt.v
                                ? "bg-[#FC4C02] text-white border-[#FC4C02]"
                                : "bg-white/[0.03] border-white/10 text-zinc-300"
                            }`}
                          >
                            {opt.l}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Compact Platform Default Privacy Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 text-[11px] text-zinc-400">
                  <div className="px-3.5 py-2.5 rounded-xl bg-white/[0.02] border border-white/5">
                    🔒 <strong className="text-zinc-200">密文存储</strong>：实名、证件、手机号、生日 AES-256 加密
                  </div>
                  <div className="px-3.5 py-2.5 rounded-xl bg-white/[0.02] border border-white/5">
                    👁️ <strong className="text-zinc-200">名册脱敏</strong>：普通团友仅见张*、李*华与年龄组别
                  </div>
                  <div className="px-3.5 py-2.5 rounded-xl bg-white/[0.02] border border-white/5">
                    🛡️ <strong className="text-zinc-200">周岁保护</strong>：分析报告绝不暴露具体周岁数字
                  </div>
                </div>
              </div>

              {/* ── CARD: 大群认证 (Grand Org Membership Status Card) ── */}
          {userOrgs && userOrgs.length > 0 && (
            <div className="bg-[#121215] border border-amber-500/30 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-5 relative overflow-hidden">
              <div className="absolute top-0 right-0 w-96 h-96 bg-amber-500/5 rounded-full blur-3xl pointer-events-none" />
              
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/5 pb-4">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-2xl bg-amber-500/20 text-amber-400">
                    <Award className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold text-white tracking-wide">
                      大群认证
                    </h2>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      您已加入的商学院大组织准入考核与认证资格（关系到下属跑团的浏览与活动参与权限）
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                {userOrgs.map((org: any) => {
                  const isConfirmed = org.status === "confirmed";
                  const isSuspended = org.status === "expired" || org.status === "suspended" || org.is_suspended;
                  const isPending = org.status === "pending";
                  const daysRemaining = org.days_remaining !== null && org.days_remaining !== undefined ? org.days_remaining : 14;

                  return (
                    <div
                      key={org.id}
                      className={`p-5 rounded-2xl border transition ${
                        isConfirmed
                          ? "bg-emerald-500/5 border-emerald-500/20"
                          : isSuspended
                          ? "bg-rose-500/10 border-rose-500/40"
                          : isPending
                          ? "bg-blue-500/5 border-blue-500/20"
                          : "bg-amber-500/5 border-amber-500/30"
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                        <div className="flex items-center gap-2.5">
                          <span className="text-base font-bold text-white">{org.name}</span>
                          {org.city && (
                            <span className="text-xs text-zinc-400 bg-white/5 px-2 py-0.5 rounded-full border border-white/5">
                              {org.city}
                            </span>
                          )}
                        </div>

                        <div className="self-start sm:self-auto">
                          {isConfirmed ? (
                            <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              正式队员 · 已核验
                            </span>
                          ) : isSuspended ? (
                            <span className="px-3 py-1 rounded-full text-xs font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40 flex items-center gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              🚫 访问已暂停
                            </span>
                          ) : isPending ? (
                            <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30 flex items-center gap-1.5">
                              <Clock className="w-3.5 h-3.5" />
                              📋 待管理员核验 · 余{daysRemaining}天
                            </span>
                          ) : (
                            <span className="px-3 py-1 rounded-full text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 flex items-center gap-1.5">
                              <Clock className="w-3.5 h-3.5" />
                              ⏳ 临时状态 · 余{daysRemaining}天
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Description / Instructions */}
                      {isConfirmed && (
                        <p className="text-xs text-emerald-200/90 leading-relaxed">
                          ✓ 您已完成所有必填字段并通过大团管理员审核确认，已成为正式队员，享有大团及所有从属跑团的永久完整访问与活动参与权限。
                        </p>
                      )}

                      {isSuspended && (
                        <div className="space-y-3">
                          <p className="text-xs text-rose-200/95 leading-relaxed font-medium">
                            ⚠️ 您的2周临时访问期已到期。由于超期未完成所有必填字段填写并获大团管理员确认，已暂停浏览使用该大团及其从属跑团的一切内容和活动！
                          </p>
                          <button
                            type="button"
                            onClick={scrollToRequiredFields}
                            className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white shadow-md shadow-rose-600/30 transition flex items-center gap-1.5"
                          >
                            <span>📝 立即补齐必填字段</span>
                          </button>
                        </div>
                      )}

                      {isPending && (
                        <p className="text-xs text-blue-200/90 leading-relaxed">
                          📋 您已填齐必填资料，正在等待大团管理员审核确认。请在 2 周临时期内（剩余 {daysRemaining} 天）由管理员在后台核验批准成为正式队员。
                        </p>
                      )}

                      {!isConfirmed && !isSuspended && !isPending && (
                        <div className="space-y-3">
                          <p className="text-xs text-amber-200/90 leading-relaxed">
                            ⏳ 根据大群群规，必须在 2 周内（剩余 {daysRemaining} 天）完成所有必填字段填写并获得大团管理员确认。2周超期未完成将被暂停大团及从属跑团的一切内容和活动！
                          </p>
                          {org.missing_fields && org.missing_fields.length > 0 && (
                            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs">
                              <span className="text-amber-300 font-bold mr-2">待补齐必填项：</span>
                              <span className="text-amber-200">
                                {org.missing_fields.map((f: any) => f.label).join("、")}
                              </span>
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={scrollToRequiredFields}
                            className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-black shadow-md shadow-amber-500/20 transition flex items-center gap-1.5"
                          >
                            <span>📝 立即前往补齐必填字段</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ── SECTION 2: 👤 实名信息与个人形象 ── */}
          <div id="required-personal-fields" className="space-y-6 scroll-mt-24">
            {/* ── CARD 0.5: 个人形象 ── */}
            <div className="bg-[#121215] border border-white/[0.08] rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
            <div className="flex items-center gap-2">
              <User className="w-5 h-5 text-amber-500" />
              <h2 className="text-lg font-bold text-white tracking-wide">个人形象</h2>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-6">
              <div className="relative group shrink-0">
                <img
                  src={avatarUrl || "https://mmbiz.qpic.cn/mmbiz/icTdbqWNOwNRna42FI242Lcia07jQodd2FJGIYQfG0LAJGFxM4FbnQP6yfMxBgJ0F3YRqJCJ1aPAK2dQagdusBZg/0"}
                  alt="跑者头像"
                  referrerPolicy="no-referrer"
                  className="w-24 h-24 rounded-full object-cover border-2 border-white/10 shadow-lg group-hover:border-[#FC4C02] transition"
                />
                <label className="absolute inset-0 bg-black/60 rounded-full flex flex-col items-center justify-center text-white opacity-0 group-hover:opacity-100 cursor-pointer transition">
                  <span className="text-[11px] font-bold">更换头像</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleAvatarUpload}
                  />
                </label>
              </div>

              <div className="flex-1 w-full space-y-3">
                <div>
                  <label className="text-xs text-zinc-400 block mb-1.5 font-semibold">跑者昵称</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleSaveNicknameOnly();
                        }
                      }}
                      placeholder="例如: Alex Wan / 珍珍"
                      className="flex-1 bg-[#18181c] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                    />
                    <button
                      type="button"
                      disabled={savingNickname}
                      onClick={handleSaveNicknameOnly}
                      className="px-4 py-2.5 rounded-xl text-xs font-bold bg-[#FC4C02] text-white hover:bg-[#ff5d1a] transition active:scale-95 shadow-md shadow-[#FC4C02]/20 shrink-0 flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {savingNickname ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>保存中...</span>
                        </>
                      ) : nicknameSavedSuccess ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-white" />
                          <span>已保存</span>
                        </>
                      ) : (
                        <>
                          <Save className="w-3.5 h-3.5" />
                          <span>保存昵称</span>
                        </>
                      )}
                    </button>
                  </div>
                  <p className="text-[11px] text-zinc-500 mt-1">
                    该昵称将展示在跑团花名册、大盘排行榜与 Renato Canova 科学训练档案中（支持直接回车保存）
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-white/5 border border-white/10 text-zinc-300 hover:bg-white/10 cursor-pointer transition">
                    <span>📷 更换头像</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleAvatarUpload}
                    />
                  </label>
                  {uploadingAvatar && <span className="text-xs text-[#FC4C02] animate-pulse">正在上传头像...</span>}
                </div>
              </div>
            </div>
          </div>

          {/* ── CARD: 常驻城市与常跑公共地标（用于同频寻搭子，绝不泄露家庭住址与精确 GPS） ── */}
          <div className="bg-[#121215] border border-white/[0.08] rounded-3xl p-6 sm:p-8 shadow-2xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-white tracking-wide">📍 常驻城市与常跑地标标签</h2>
              <span className="text-[11px] text-zinc-400">仅用于同频跑友公园地标匹配（点击底部「💾 保存设定」一并保存）</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="text-xs text-zinc-400 block mb-1.5 font-semibold">常驻城市</label>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="例如：上海 / 北京 / 深圳"
                  className="w-full bg-[#18181c] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                />
              </div>
              <div>
                <label className="text-xs text-zinc-400 block mb-1.5 font-semibold">常跑公园/田径场（逗号分隔）</label>
                <input
                  type="text"
                  value={runningLandmarksText}
                  onChange={(e) => setRunningLandmarksText(e.target.value)}
                  placeholder="例如：世纪公园、徐汇滨江、卢湾体育场"
                  className="w-full bg-[#18181c] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                />
              </div>
              <div>
                <label className="text-xs text-zinc-400 block mb-1.5 font-semibold">偏好跑步时段</label>
                <input
                  type="text"
                  value={usualTimeSlot}
                  onChange={(e) => setUsualTimeSlot(e.target.value)}
                  placeholder="例如：工作日晨跑 06:00 / 周末拉练"
                  className="w-full bg-[#18181c] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                />
              </div>
            </div>
          </div>

              {/* ── CARD: 实名信息 (AES-256-GCM 密文存储) ── */}
          <div
            className={`bg-[#121215] border ${
              highlightPulse
                ? "border-amber-400 ring-4 ring-amber-400/40 shadow-2xl shadow-amber-500/25 scale-[1.005]"
                : "border-white/[0.08]"
            } rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 transition-all duration-700`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/5 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-2xl bg-emerald-500/20 text-emerald-400">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-white tracking-wide">实名信息</h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    真实姓名、生理性别、出生日期、联系电话及证件号采用 AES-256-GCM 密文存储保护
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={toggleAllPiiVisibility}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-zinc-200 transition flex items-center gap-1.5"
                >
                  {allPiiVisible ? (
                    <>
                      <EyeOff className="w-3.5 h-3.5 text-zinc-300" />
                      <span>🙈 全部遮罩</span>
                    </>
                  ) : (
                    <>
                      <Eye className="w-3.5 h-3.5 text-emerald-400" />
                      <span>👁️ 显示全部</span>
                    </>
                  )}
                </button>
                <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  🔒 密文保护
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* 性别 */}
              <div>
                <label className="text-xs text-zinc-400 flex items-center gap-1.5 mb-1.5">
                  <span>生理性别<span className="text-red-400 ml-0.5 font-bold">*</span></span>
                  <span className="text-[10px] text-amber-400/90 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20 font-bold">大群必填</span>
                </label>
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                  className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                >
                  <option value="male">男 (Male)</option>
                  <option value="female">女 (Female)</option>
                </select>
              </div>
              {/* 真实姓名 */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs text-zinc-400 flex items-center gap-1.5 flex-wrap">
                      <span>真实姓名<span className="text-red-400 ml-0.5 font-bold">*</span></span>
                      <span className="text-[10px] text-amber-400/90 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20 font-bold">大群必填</span>
                      <span className="text-[10px] text-emerald-400/80 bg-emerald-500/10 px-1.5 py-0.2 rounded border border-emerald-500/20">加密存储</span>
                    </label>
                    <span className="text-[11px] text-zinc-500">{showRealName ? "明文展示" : "星号遮罩"}</span>
                  </div>
                  <div className="relative flex items-center">
                    <input
                      type={showRealName ? "text" : "password"}
                      value={realName}
                      onChange={(e) => setRealName(e.target.value)}
                      placeholder="戈友实名认证真实姓名"
                      className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 pr-10 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowRealName(!showRealName)}
                      className="absolute right-2.5 text-zinc-400 hover:text-white transition p-1"
                      title={showRealName ? "隐藏" : "显示"}
                    >
                      {showRealName ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {/* 联系手机 */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs text-zinc-400 flex items-center gap-1.5">
                      <span>联系手机</span>
                      <span className="text-[10px] text-emerald-400/80 bg-emerald-500/10 px-1.5 py-0.2 rounded border border-emerald-500/20">加密存储</span>
                    </label>
                    <span className="text-[11px] text-zinc-500">{showPhone ? "明文展示" : "星号遮罩"}</span>
                  </div>
                  <div className="relative flex items-center">
                    <input
                      type={showPhone ? "tel" : "password"}
                      maxLength={11}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="便于紧急联络与赛事活动通知"
                      className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 pr-10 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPhone(!showPhone)}
                      className="absolute right-2.5 text-zinc-400 hover:text-white transition p-1"
                      title={showPhone ? "隐藏" : "显示"}
                    >
                      {showPhone ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {/* 出生日期 & 年龄 */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs text-zinc-400 flex items-center gap-1.5 flex-wrap">
                      <span>出生日期<span className="text-red-400 ml-0.5 font-bold">*</span></span>
                      <span className="text-[10px] text-amber-400/90 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20 font-bold">大群必填</span>
                      <span className="text-[10px] text-emerald-400/80 bg-emerald-500/10 px-1.5 py-0.2 rounded border border-emerald-500/20">密文分级</span>
                    </label>
                    {age !== null && (
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#FC4C02]/15 text-[#FC4C02] border border-[#FC4C02]/30">
                        {age} 岁 · {getAgeGroup(age)}
                      </span>
                    )}
                  </div>
                  <div className="relative flex items-center">
                    {showDob ? (
                      <input
                        type="date"
                        value={dateOfBirth}
                        onChange={(e) => {
                          setDateOfBirth(e.target.value);
                          setAge(computeAge(e.target.value));
                        }}
                        className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                      />
                    ) : (
                      <input
                        type="password"
                        readOnly
                        value={dateOfBirth ? "1990-01-01" : ""}
                        placeholder="点击右侧眼睛显示并选择出生日期"
                        onClick={() => setShowDob(true)}
                        className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 pr-10 text-sm text-white focus:outline-none focus:border-[#FC4C02] cursor-pointer"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => setShowDob(!showDob)}
                      className="absolute right-2.5 text-zinc-400 hover:text-white transition p-1"
                      title={showDob ? "隐藏" : "显示"}
                    >
                      {showDob ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="text-[11px] text-zinc-500 mt-1">
                    仅用于生理体能评估与大组织分组核实，对外公开名册仅显示组别脱敏保护
                  </p>
                </div>

                {/* 证件号码 */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs text-zinc-400 flex items-center gap-1.5">
                      <span>证件号码</span>
                      <span className="text-[10px] text-emerald-400/80 bg-emerald-500/10 px-1.5 py-0.2 rounded border border-emerald-500/20">仅己可见</span>
                    </label>
                    <span className="text-[11px] text-zinc-500">{showIdCard ? "明文展示" : "星号遮罩"}</span>
                  </div>
                  <div className="relative flex items-center">
                    <input
                      type={showIdCard ? "text" : "password"}
                      maxLength={18}
                      value={idCard}
                      onChange={(e) => setIdCard(e.target.value)}
                      placeholder="用于赛事保险投保与参赛资格核验（选填）"
                      className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 pr-10 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowIdCard(!showIdCard)}
                      className="absolute right-2.5 text-zinc-400 hover:text-white transition p-1"
                      title={showIdCard ? "隐藏" : "显示"}
                    >
                      {showIdCard ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="text-[11px] text-zinc-500 mt-1">
                    默认以 *** 隐藏，点击眼睛符号才完整显示。非必要绝不向任何第三方暴露
                  </p>
                </div>
            </div>
          </div>
          </div>

          {/* ── SECTION 3: 💓 生理指标、学院认证与赛事装备 ── */}
          <div id="section-body-and-org" className="space-y-8 scroll-mt-24">
            {renderPhysioMetricsCard(true)}

              {/* ── CARD: 学院认证 (Gobi & Business School Credentials) ── */}
          <div className="bg-[#121215] border border-white/[0.08] rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Award className="w-5 h-5 text-amber-400" />
                <h2 className="text-lg font-bold text-white tracking-wide">学院认证</h2>
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-400 border border-amber-500/20 self-start sm:self-auto">
                🏫 自动同步
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              在此填写的商学院项目、班级与戈壁经历，将自动同步至您已加入的所有商学院大群（如复旦戈友会）实名花名册。当群管理员设置必须字段时，在此补齐即可自动流转为正式/待审核状态，无需重复填报。
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
              {/* 所属项目与班级届别 */}
              <div className="p-5 rounded-2xl bg-white/[0.02] border border-white/5 space-y-4">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-bold text-white flex items-center gap-1.5">
                    <span>所属项目<span className="text-red-400 ml-0.5">*</span></span>
                    <span className="text-[10px] text-amber-400/80 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20">大群必填</span>
                  </label>
                </div>
                
                <div>
                  <span className="text-xs text-zinc-400 block mb-2">项目类别：</span>
                  <div className="flex flex-wrap gap-2">
                    {ORG_PROGRAM_OPTIONS.map((prog) => (
                      <button
                        key={prog}
                        type="button"
                        onClick={() => setProgram(prog)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                          program === prog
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
                  <div className="flex items-center gap-1.5 mb-1.5">
                    <span className="text-xs text-zinc-400">班级届别<span className="text-red-400 ml-0.5 font-bold">*</span>：</span>
                    <span className="text-[10px] text-amber-400/90 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20 font-bold">大群必填</span>
                  </div>
                  <input
                    type="text"
                    value={classDetail}
                    onChange={(e) => setClassDetail(e.target.value)}
                    placeholder="例如: 23春、21级、18班、2022秋"
                    className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-amber-500"
                  />
                  {program && classDetail && (
                    <div className="mt-2 text-xs text-amber-300 flex items-center gap-1.5 bg-amber-500/10 px-3 py-1.5 rounded-xl border border-amber-500/20">
                      <span>名册展示：</span>
                      <span className="font-bold">{program} {classDetail}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* 戈壁经历 */}
              <div className="p-5 rounded-2xl bg-white/[0.02] border border-white/5 space-y-4">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-bold text-white flex items-center gap-1.5">
                    <span>戈壁经历</span>
                    <span className="text-[10px] text-amber-400/80 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/20">分组铭牌</span>
                  </label>
                  <span className="text-xs text-zinc-400">{gobiType === "new" ? "🌱 新戈" : `🏅 ${gobiEdition} ${gobiGroup}`}</span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setGobiType("new")}
                    className={`p-3 rounded-xl border text-left transition flex items-center gap-2.5 ${
                      gobiType === "new"
                        ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300 shadow-md shadow-emerald-500/10"
                        : "bg-white/5 border-white/5 text-zinc-400 hover:bg-white/10"
                    }`}
                  >
                    <span className="text-xl">🌱</span>
                    <div>
                      <div className="font-bold text-xs text-white">新戈</div>
                      <div className="text-[10px] text-zinc-400">首次备赛/无往届</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setGobiType("vet")}
                    className={`p-3 rounded-xl border text-left transition flex items-center gap-2.5 ${
                      gobiType === "vet"
                        ? "bg-amber-500/15 border-amber-500/40 text-amber-300 shadow-md shadow-amber-500/10"
                        : "bg-white/5 border-white/5 text-zinc-400 hover:bg-white/10"
                    }`}
                  >
                    <span className="text-xl">🏅</span>
                    <div>
                      <div className="font-bold text-xs text-white">老戈友</div>
                      <div className="text-[10px] text-zinc-400">戈1至戈21</div>
                    </div>
                  </button>
                </div>

                {gobiType === "vet" && (
                  <div className="p-3.5 bg-black/40 border border-white/10 rounded-xl space-y-3">
                    <div>
                      <span className="text-xs text-zinc-400 block mb-1.5">参加届数：</span>
                      <select
                        value={gobiEdition}
                        onChange={(e) => setGobiEdition(e.target.value)}
                        className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:outline-none focus:border-amber-500"
                      >
                        {GOBI_EDITIONS.map((ed) => (
                          <option key={ed} value={ed}>{ed}</option>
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
                            onClick={() => setGobiGroup(grp)}
                            className={`flex-1 py-1.5 rounded-xl text-xs font-bold transition ${
                              gobiGroup === grp
                                ? "bg-amber-500 text-black font-extrabold shadow-md shadow-amber-500/20"
                                : "bg-white/5 text-zinc-400 hover:text-white border border-white/5"
                            }`}
                          >
                            {grp}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="text-[11px] text-amber-300 flex items-center gap-1.5 pt-1">
                      <span>认证铭牌：</span>
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 font-bold border border-amber-500/30">
                        🏅 {gobiEdition} {gobiGroup}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

              {/* ── CARD: 赛事装备 (Race Gear & Emergency) ── */}
          <div className="bg-[#121215] border border-white/[0.08] rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Shield className="w-5 h-5 text-indigo-400" />
                <h2 className="text-lg font-bold text-white tracking-wide">赛事装备</h2>
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 self-start sm:self-auto">
                🎽 物资保险
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              用于商学院戈壁拉练、选拔赛与官方马拉松活动定制队服采购、装备物资统一分发及紧急安全联络。
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 pt-2">
              {/* 紧急联系 */}
              <div>
                <label className="text-xs text-zinc-400 block mb-1.5">
                  紧急联系
                </label>
                <input
                  type="text"
                  value={emergencyContact}
                  onChange={(e) => setEmergencyContact(e.target.value)}
                  placeholder="例如: 张三 13900001111"
                  className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500"
                />
                <span className="text-[11px] text-zinc-500 mt-1 block">建议填写直系亲属或紧急联络人姓名与电话</span>
              </div>

              {/* 队服尺码 */}
              <div>
                <label className="text-xs text-zinc-400 block mb-1.5">
                  队服尺码
                </label>
                <select
                  value={clothingSize}
                  onChange={(e) => setClothingSize(e.target.value)}
                  className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500"
                >
                  <option value="">请选择尺码</option>
                  {CLOTHING_SIZES.map((sz) => (
                    <option key={sz} value={sz}>{sz}</option>
                  ))}
                </select>
                <span className="text-[11px] text-zinc-500 mt-1 block">用于团队赛事战袍、训练T恤订制与发放</span>
              </div>

              {/* 跑鞋尺码 */}
              <div>
                <label className="text-xs text-zinc-400 block mb-1.5">
                  跑鞋尺码
                </label>
                <input
                  type="text"
                  value={shoeSize}
                  onChange={(e) => setShoeSize(e.target.value)}
                  placeholder="例如: 42 或 42.5"
                  className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500"
                />
                <span className="text-[11px] text-zinc-500 mt-1 block">欧洲码 (EUR)，如 40、41、42、42.5、43</span>
              </div>
            </div>

            {/* 健康声明 */}
            <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/5 flex items-start gap-3 mt-2">
              <input
                type="checkbox"
                id="health-decl-check"
                checked={healthDeclaration}
                onChange={(e) => setHealthDeclaration(e.target.checked)}
                className="mt-1 w-4 h-4 rounded border-white/20 text-[#FC4C02] focus:ring-[#FC4C02] bg-[#18181c] cursor-pointer"
              />
              <label htmlFor="health-decl-check" className="text-xs text-zinc-300 leading-relaxed cursor-pointer select-none">
                <span className="font-bold text-white block mb-0.5">健康声明</span>
                本人身体健康，无高血压、心脑血管疾病、糖尿病或其他不适宜参加长距离剧烈耐力跑之疾病，具备参加跑步训练及马拉松、戈壁越野拉练的身体条件。自愿遵从教练团队安全指引与急救规范。
              </label>
            </div>
          </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
            <p className="text-xs text-zinc-500">
              上方隐私开关点选后即时生效；修改实名、生理参数或商学院/装备信息后请点击保存。
            </p>
            <button
              type="submit"
              disabled={saving}
              className="flex items-center justify-center gap-2 px-8 py-3.5 rounded-2xl text-base font-bold bg-gradient-to-r from-[#FC4C02] to-[#ff7a45] text-white hover:brightness-110 transition active:scale-95 shadow-xl shadow-[#FC4C02]/25 shrink-0"
            >
              <Save className="w-5 h-5" />
              {saving ? "保存中..." : "💾 保存设定"}
            </button>
          </div>

          {/* ── SECTION 4: 🔐 手表授权与隐私清除 ── */}
          <div id="section-data-lifecycle" className="space-y-6 scroll-mt-24 pt-2">
            {renderWatchConnectionsCard(true)}

            <div className="bg-[#121215] border border-rose-500/20 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Trash2 className="w-5 h-5 text-rose-400" />
                    <h2 className="text-lg font-bold text-white tracking-wide">隐私清除</h2>
                  </div>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    若您不再需要参与赛事资格核验，可随时一键彻底擦除实名身份、证件号、生日、手机号、紧急联系人、商学院登记及手表授权令牌；历史运动记录将匿名化安全保留，且隐私开关自动锁定为最严格状态。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPurgeConfirmModal(true)}
                  className="flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-xs font-bold text-rose-300 bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 transition active:scale-95 shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>🧹 清除隐私</span>
                </button>
              </div>
            </div>
          </div>
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════════════ */}
          {/* TAB 2: 手表连接 (Device Connections & Sync)                       */}
          {/* ══════════════════════════════════════════════════════════════════ */}
          {(activeProfileModule === "device" || activeTab === "device") && (
            <div className="max-w-5xl mx-auto space-y-8">
              {renderWatchConnectionsCard(false)}
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════════════ */}
          {/* TAB 3: 训练档案 (Training Metrics & Races)                        */}
          {/* ══════════════════════════════════════════════════════════════════ */}
          {(activeProfileModule === "training" || activeTab === "training") && (
            <div className="max-w-5xl space-y-8">
              {/* ── CARD 2: 最佳成绩 (PB) - 从 Garmin 导入 ── */}
          <div id="section-pb-records" className="bg-[#121215] border border-white/[0.08] rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 scroll-mt-24">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <Award className="w-5 h-5 text-[#FC4C02]" />
                  <h2 className="text-lg font-bold text-white tracking-wide">最佳成绩 (PB)</h2>
                </div>
                <p className="text-xs text-zinc-400 mt-1">
                  格式: H:MM:SS 或 MM:SS · 例如 3:45:30 或 45:10 · 可手动修改导入值
                </p>
              </div>

              {/* Import from Garmin Button (Replacing Strava) */}
              <button
                type="button"
                onClick={handleImportGarminPb}
                disabled={importingGarmin}
                className="flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-[#FC4C02] hover:bg-[#ff5d1a] transition active:scale-95 text-white shadow-lg shadow-[#FC4C02]/25"
              >
                <Zap className={`w-3.5 h-3.5 ${importingGarmin ? "animate-spin" : ""}`} />
                {importingGarmin ? "正在同步 Garmin PR..." : "从 Garmin 导入"}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
              <div>
                <label className="text-xs text-zinc-400 block mb-1.5">全马 PB (时:分:秒)</label>
                <input
                  type="text"
                  value={marathonPb}
                  onChange={(e) => setMarathonPb(e.target.value)}
                  placeholder="3:09:29"
                  className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                />
              </div>

              <div>
                <label className="text-xs text-zinc-400 block mb-1.5">半马 PB (时:分:秒)</label>
                <input
                  type="text"
                  value={halfPb}
                  onChange={(e) => setHalfPb(e.target.value)}
                  placeholder="1:25:00"
                  className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                />
              </div>

              <div>
                <label className="text-xs text-zinc-400 block mb-1.5">10公里 PB (分:秒)</label>
                <input
                  type="text"
                  value={tenKPb}
                  onChange={(e) => setTenKPb(e.target.value)}
                  placeholder="40:00"
                  className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                />
              </div>

              <div>
                <label className="text-xs text-zinc-400 block mb-1.5">5公里 PB (分:秒)</label>
                <input
                  type="text"
                  value={fiveKPb}
                  onChange={(e) => setFiveKPb(e.target.value)}
                  placeholder="19:00"
                  className="w-full bg-[#18181c] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                />
              </div>
            </div>
          </div>

              {/* ── CARD 3: 运动体能与生理指标 ── */}
              {renderPhysioMetricsCard(false)}

              {/* ── CARD 4: 跑量目标 ── */}
          <div id="section-mileage-goals" className="bg-[#121215] border border-white/[0.08] rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 scroll-mt-24">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Target className="w-5 h-5 text-cyan-400" />
                <h2 className="text-lg font-bold text-white tracking-wide">跑量目标</h2>
              </div>
              <span
                className={`text-xs px-3 py-1 rounded-full font-bold self-start sm:self-auto border ${
                  goalMode === "custom"
                    ? "bg-cyan-500/10 text-cyan-400 border-cyan-500/20"
                    : "bg-[#FC4C02]/10 text-[#FC4C02] border-[#FC4C02]/20"
                }`}
              >
                {goalMode === "uniform" ? `${targetDistance} km / 月` : "12 个月独立设定"}
              </span>
            </div>

            {/* ── 周跑量 ── */}
            <div className="bg-[#18181c] border border-emerald-500/20 rounded-2xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-base">🏃</span>
                  <h3 className="text-sm font-bold text-white tracking-wide">周跑量</h3>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs px-3 py-1 rounded-full font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                    {weeklyTarget} km / 周
                  </span>
                  <button
                    type="button"
                    onClick={handleSaveWeeklyOnly}
                    disabled={savingWeekly}
                    className="px-3 py-1 text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg transition active:scale-95 disabled:opacity-50 shadow-md shadow-emerald-600/20"
                  >
                    {savingWeekly ? "保存中..." : "保存周量"}
                  </button>
                </div>
              </div>

              <p className="text-xs text-zinc-400">
                周跑量目标无需按 52 周单独设定，设定常规周目标后自动应用于全年的每周训练进度与负荷追踪，可完全独立于月跑量设置。
              </p>

              {/* Quick Pills */}
              <div className="flex flex-wrap gap-2">
                {[30, 40, 50, 60, 70, 80, 100].map((km) => (
                  <button
                    key={km}
                    type="button"
                    onClick={() => {
                      setWeeklyTarget(km);
                      setGoalDirty(true);
                    }}
                    className={`px-3 py-1 text-xs font-semibold rounded-lg border transition ${
                      weeklyTarget === km
                        ? "bg-emerald-500 text-white border-emerald-500 shadow-md shadow-emerald-500/20"
                        : "bg-[#202026] text-zinc-300 border-white/5 hover:border-white/20"
                    }`}
                  >
                    {km}k
                  </button>
                ))}
              </div>

              {/* Weekly Slider */}
              <div className="space-y-1.5 pt-1">
                <div className="flex justify-between text-xs text-zinc-400">
                  <span>微调滑块: <strong className="text-emerald-400">{weeklyTarget} km</strong></span>
                  <span>范围: 0 ~ 160 km</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={160}
                  step={5}
                  value={weeklyTarget}
                  onChange={(e) => {
                    setWeeklyTarget(Number(e.target.value));
                    setGoalDirty(true);
                  }}
                  className="w-full accent-emerald-500 bg-zinc-800 h-2 rounded-lg cursor-pointer"
                />
                <p className="text-[11px] text-zinc-500">
                  相当于月均完成约 {Math.round(weeklyTarget * 4.3)} km 跑步负荷。
                </p>
              </div>
            </div>

            {/* ── 月跑量计划 ── */}
            <div className="pt-2 border-t border-white/5">
              <h3 className="text-xs font-bold text-zinc-400 mb-3">📅 月度跑量规划</h3>
            </div>

            {/* Mode Switcher */}
            <div className="flex bg-[#18181c] p-1 rounded-2xl border border-white/5 max-w-sm">
              <button
                type="button"
                onClick={() => handleGoalModeChange("uniform")}
                className={`flex-1 py-2 text-xs font-bold rounded-xl transition ${
                  goalMode === "uniform"
                    ? "bg-[#282830] text-white shadow"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                每月统一跑量
              </button>
              <button
                type="button"
                onClick={() => handleGoalModeChange("custom")}
                className={`flex-1 py-2 text-xs font-bold rounded-xl transition ${
                  goalMode === "custom"
                    ? "bg-[#282830] text-white shadow"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                12 个月独立设定
              </button>
            </div>

            {/* General Slider */}
            <div className={`space-y-2 transition-opacity ${goalMode === "custom" ? "opacity-40" : "opacity-100"}`}>
              <div className="flex justify-between text-xs text-zinc-400">
                <span>月度通用基准: <strong className="text-white text-sm">{targetDistance} km</strong></span>
                <span>范围: 0 ~ 600 km</span>
              </div>
              <input
                type="range"
                min={0}
                max={600}
                step={10}
                disabled={goalMode === "custom"}
                value={targetDistance}
                onChange={(e) => handleSliderChange(Number(e.target.value))}
                className="w-full accent-[#FC4C02] bg-zinc-800 h-2 rounded-lg cursor-pointer disabled:cursor-not-allowed"
              />
              {goalMode === "custom" ? (
                <p className="text-[11px] text-cyan-400">
                  🔒 当前已启用 12 个月独立设定，通用滑动条已锁定以防误触变更。可在下方单独修改每月跑量。
                </p>
              ) : (
                <p className="text-[11px] text-zinc-500">
                  ✨ 拖动滑块将同时应用到全年 12 个月份。
                </p>
              )}
            </div>

            {/* 12 Months Grid when custom */}
            {goalMode === "custom" && (
              <div className="pt-4 border-t border-white/5 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-zinc-300">各月份独立跑量 (km)</span>
                  <button
                    type="button"
                    onClick={handleSyncUniformToAll}
                    className="text-xs text-[#FC4C02] hover:underline"
                  >
                    一键统一为 {targetDistance}km
                  </button>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
                  {monthlyTargets.map((target, index) => (
                    <div key={index} className="bg-[#18181c] border border-white/5 rounded-2xl p-3 text-center">
                      <span className="text-[11px] text-zinc-500 block mb-1">{index + 1} 月</span>
                      <input
                        type="number"
                        value={target}
                        onChange={(e) => {
                          const newTargets = [...monthlyTargets];
                          newTargets[index] = Number(e.target.value);
                          setMonthlyTargets(newTargets);
                          setGoalDirty(true);
                        }}
                        className="w-full bg-[#202026] text-center border border-white/10 rounded-lg py-1.5 text-sm font-bold text-white focus:outline-none focus:border-[#FC4C02]"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Tab 3 专属保存设置 (配置完生理指标与跑量目标后直接保存) */}
          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 px-8 py-3.5 rounded-2xl text-base font-bold bg-gradient-to-r from-[#FC4C02] to-[#ff7a45] text-white hover:brightness-110 transition active:scale-95 shadow-xl shadow-[#FC4C02]/25"
            >
              <Save className="w-5 h-5" />
              {saving ? "保存中..." : "🎯 保存档案"}
            </button>
          </div>

          {/* ── CARD 1: 比赛计划 (Race Plans) ── */}
          <div id="section-race-plans" className="bg-[#121215] border border-white/[0.08] rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 scroll-mt-24">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-lg">🏁</span>
                <h2 className="text-lg font-bold text-white tracking-wide">比赛计划</h2>
              </div>
              <button
                type="button"
                onClick={addRace}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-[#FC4C02] text-white hover:bg-[#ff5d1a] transition active:scale-95 shadow-lg shadow-[#FC4C02]/20"
              >
                <Plus className="w-3.5 h-3.5" />
                添加比赛
              </button>
            </div>

            <div className="space-y-4">
              {races.map((race, idx) => (
                <div
                  key={race.id || idx}
                  className="bg-[#18181c] border border-white/5 rounded-2xl p-5 space-y-4 relative"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base">{idx === 0 ? "🔥" : "⛰️"}</span>
                      <span className="text-sm font-bold text-white">比赛 {idx + 1}</span>
                      {race.status === "completed" || race.is_completed ? (
                        <div className="flex items-center gap-1.5">
                          <span className="bg-emerald-500/20 text-emerald-400 text-xs px-2.5 py-0.5 rounded-full border border-emerald-500/30 font-bold flex items-center gap-1">
                            <Trophy className="w-3 h-3 text-emerald-400" />
                            已完赛
                          </span>
                          {race.finish_time && (
                            <span className="bg-zinc-800 text-cyan-300 text-xs px-2.5 py-0.5 rounded-full border border-white/10 font-mono font-bold">
                              {race.finish_time}
                            </span>
                          )}
                          {race.performance_badge && (
                            <span className={`text-xs px-2 py-0.5 rounded-full font-semibold border ${
                              (race.diff_seconds || 0) <= 0 
                                ? "bg-amber-500/15 text-amber-300 border-amber-500/30" 
                                : "bg-blue-500/15 text-blue-300 border-blue-500/30"
                            }`}>
                              {race.performance_badge} {race.diff_str}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <span className="bg-[#24242c] text-zinc-300 text-xs px-2.5 py-0.5 rounded-full border border-white/5 font-semibold">
                            {race.days_left !== undefined ? `${race.days_left} 天` : "—"}
                            {race.days_left !== undefined && race.days_left < 30 ? " 冲刺" : ""}
                          </span>
                          {race.is_past && (
                            <span className="bg-amber-500/15 text-amber-400 text-[11px] px-2 py-0.5 rounded-full border border-amber-500/20 animate-pulse">
                              ⚠️ 比赛日已过，可标记完赛
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => removeRace(idx)}
                      className="text-zinc-500 hover:text-rose-400 transition p-1"
                      title="删除此赛事计划"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    <div>
                      <label className="text-xs text-zinc-400 block mb-1.5">比赛名称</label>
                      <input
                        type="text"
                        value={race.name}
                        onChange={(e) => updateRace(idx, "name", e.target.value)}
                        placeholder="例如: Chiang Dao 160 / 上马"
                        className="w-full bg-[#202026] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                      />
                    </div>

                    <div>
                      <label className="text-xs text-zinc-400 block mb-1.5">比赛类型</label>
                      <select
                        value={race.race_type}
                        onChange={(e) => updateRace(idx, "race_type", e.target.value)}
                        className="w-full bg-[#202026] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                      >
                        <option value="越野跑 100英里">越野跑 100英里</option>
                        <option value="越野跑 100K">越野跑 100K</option>
                        <option value="越野跑 50K">越野跑 50K</option>
                        <option value="戈壁挑战赛 (4天121K)">戈壁挑战赛 (4天121K)</option>
                        <option value="戈壁友谊赛 (3天88K)">戈壁友谊赛 (3天88K)</option>
                        <option value="人车接力赛 (团队接力)">人车接力赛 (团队接力)</option>
                        <option value="全马 (42.195K)">全马 (42.195K)</option>
                        <option value="半马 (21.0975K)">半马 (21.0975K)</option>
                        <option value="10公里">10公里</option>
                        <option value="5公里">5公里</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-xs text-zinc-400 block mb-1.5">比赛日期</label>
                      <input
                        type="date"
                        value={race.race_date}
                        onChange={(e) => updateRace(idx, "race_date", e.target.value)}
                        className="w-full bg-[#202026] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                      />
                    </div>

                    <div>
                      <label className="text-xs text-zinc-400 block mb-1.5">目标成绩 (HH:MM:SS)</label>
                      <input
                        type="text"
                        value={race.target_time}
                        onChange={(e) => updateRace(idx, "target_time", e.target.value)}
                        placeholder="例如 3:30:00 或 40:00:00"
                        className="w-full bg-[#202026] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                      />
                    </div>

                    <div>
                      <label className="text-xs text-zinc-400 block mb-1.5">赛事定位分级 (Canova A/B/C)</label>
                      <select
                        value={race.priority || 1}
                        onChange={(e) => updateRace(idx, "priority", Number(e.target.value))}
                        className="w-full bg-[#202026] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FC4C02]"
                      >
                        <option value={1}>A 标核心目标 (Goal Race / 全力突破)</option>
                        <option value={2}>B 标以赛代练 (Tune-up Test / 门槛验证)</option>
                        <option value={3}>C 标模拟拉练 (Training Run / 基础长跑)</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-xs text-zinc-400 block mb-1.5">完赛状态</label>
                      <select
                        value={race.status || (race.is_completed ? "completed" : "upcoming")}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateRace(idx, "status", val);
                          updateRace(idx, "is_completed", val === "completed");
                        }}
                        className={`w-full border rounded-xl px-3.5 py-2.5 text-sm font-medium focus:outline-none transition ${
                          race.status === "completed" || race.is_completed
                            ? "bg-emerald-950/40 border-emerald-500/40 text-emerald-300"
                            : "bg-[#202026] border-white/10 text-white focus:border-[#FC4C02]"
                        }`}
                      >
                        <option value="upcoming">🟢 备战中 (Upcoming)</option>
                        <option value="completed">🏅 已完赛 (Completed)</option>
                      </select>
                    </div>
                  </div>

                  {/* ── Completed Race Details & Photo Section ── */}
                  {(race.status === "completed" || race.is_completed) && (
                    <div className="rounded-xl border border-emerald-500/20 bg-emerald-950/15 p-4 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-500/10 pb-2.5">
                        <div className="flex items-center gap-2 text-xs font-bold text-emerald-400">
                          <Trophy className="w-4 h-4 text-amber-400" />
                          <span>已完赛成绩记录与荣誉证书</span>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveShareRaceId(String(race.id || race.name || ""));
                              setShareCardModalOpen(true);
                            }}
                            className="flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold bg-gradient-to-r from-amber-400 to-[#FC4C02] text-black hover:opacity-95 transition active:scale-95 shadow"
                          >
                            <Camera className="w-3.5 h-3.5" />
                            <span>📸 生成完赛分享卡</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleMatchActivity(idx)}
                            disabled={matchingActivityIdx === idx}
                            className="flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium bg-[#FC4C02]/20 hover:bg-[#FC4C02]/30 text-[#FC4C02] border border-[#FC4C02]/30 transition active:scale-95 disabled:opacity-50"
                          >
                            {matchingActivityIdx === idx ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Zap className="w-3.5 h-3.5" />
                            )}
                            <span>⚡ 从手表记录一键提取成绩</span>
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="text-xs text-zinc-400 block mb-1.5 flex items-center justify-between">
                            <span>实际完成时间 (HH:MM:SS)</span>
                            {race.diff_str && (
                              <span className={`text-[11px] font-bold ${
                                (race.diff_seconds || 0) <= 0 ? "text-emerald-400" : "text-cyan-400"
                              }`}>
                                {race.performance_badge} ({race.diff_str})
                              </span>
                            )}
                          </label>
                          <div className="relative">
                            <input
                              type="text"
                              value={race.finish_time || ""}
                              onChange={(e) => {
                                const val = e.target.value;
                                updateRace(idx, "finish_time", val);
                                try {
                                  const tSec = parseTimeToSec(race.target_time);
                                  const fSec = parseTimeToSec(val);
                                  if (tSec && fSec) {
                                    const diff = fSec - tSec;
                                    updateRace(idx, "diff_seconds", diff);
                                    updateRace(idx, "diff_str", diff < 0 ? `-${formatSecToTime(Math.abs(diff))}` : (diff === 0 ? "精准达标" : `+${formatSecToTime(diff)}`));
                                    updateRace(idx, "performance_badge", diff < 0 ? "超额达标 🎉" : "顺利完赛 🏅");
                                  }
                                } catch {}
                              }}
                              placeholder="如: 3:24:15 或 08:12:00"
                              className="w-full bg-[#18181f] border border-emerald-500/30 rounded-xl px-3.5 py-2.5 text-sm text-emerald-300 font-mono font-bold focus:outline-none focus:border-emerald-400"
                            />
                            <Clock className="w-4 h-4 text-zinc-500 absolute right-3.5 top-3" />
                          </div>
                        </div>

                        <div>
                          <label className="text-xs text-zinc-400 block mb-1.5">完赛心得 / 感言</label>
                          <input
                            type="text"
                            value={race.finish_notes || ""}
                            onChange={(e) => updateRace(idx, "finish_notes", e.target.value)}
                            placeholder="如: 补给充分，下坡控速理想，超额达成目标！"
                            className="w-full bg-[#18181f] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-400"
                          />
                        </div>
                      </div>

                      {/* Official Pacer Track Record Toggle */}
                      <div className="p-3 rounded-xl bg-white/[0.02] border border-white/5 flex flex-wrap items-center justify-between gap-3">
                        <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={Boolean(race.was_official_pacer)}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              updateRace(idx, "was_official_pacer", checked);
                              if (checked && !race.pacer_target_time && race.target_time) {
                                updateRace(idx, "pacer_target_time", race.target_time);
                              }
                            }}
                            className="w-4 h-4 rounded border-white/20 text-[#FC4C02] bg-[#18181c]"
                          />
                          <span className="font-bold">🐰 本场担任官方配速员（官兔）完赛</span>
                        </label>
                        {race.was_official_pacer && (
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-zinc-400">官兔目标组别用时：</span>
                            <input
                              type="text"
                              value={race.pacer_target_time || race.target_time || ""}
                              onChange={(e) => updateRace(idx, "pacer_target_time", e.target.value)}
                              placeholder="如 03:30:00"
                              className="w-28 bg-[#18181f] border border-[#FC4C02]/40 rounded-lg px-2.5 py-1 text-xs font-mono text-white"
                            />
                            {race.pacer_error_str && (
                              <span className="px-2 py-0.5 rounded bg-[#FC4C02]/15 text-[#FC4C02] text-[11px] font-mono font-bold">
                                误差 {race.pacer_error_str}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Photo Upload & Gallery */}
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <label className="text-xs text-zinc-400 flex items-center gap-1.5">
                            <Camera className="w-3.5 h-3.5 text-cyan-400" />
                            <span>完赛照片 / 成绩证书 / 奖牌现场照</span>
                          </label>

                          <label className="cursor-pointer inline-flex items-center gap-1 px-3 py-1 bg-white/5 hover:bg-white/10 text-zinc-200 border border-white/10 rounded-lg text-xs font-medium transition active:scale-95">
                            {uploadingPhotoIdx === idx ? (
                              <Loader2 className="w-3 h-3 animate-spin text-[#FC4C02]" />
                            ) : (
                              <Plus className="w-3 h-3 text-[#FC4C02]" />
                            )}
                            <span>{uploadingPhotoIdx === idx ? "正在上传..." : "上传照片"}</span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              disabled={uploadingPhotoIdx === idx}
                              onChange={(e) => handleUploadRacePhoto(idx, e)}
                            />
                          </label>
                        </div>

                        {/* Photo thumbnails */}
                        {race.photos && race.photos.length > 0 ? (
                          <div className="flex flex-wrap gap-3">
                            {race.photos.map((pUrl, pIdx) => (
                              <div
                                key={pIdx}
                                className="relative group w-20 h-20 sm:w-24 sm:h-24 rounded-xl overflow-hidden border border-white/10 bg-black cursor-pointer shadow-md"
                                onClick={() => setPreviewPhotoUrl(pUrl)}
                              >
                                <img
                                  src={pUrl}
                                  alt="完赛照片"
                                  className="w-full h-full object-cover transition duration-200 group-hover:scale-105"
                                />
                                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center gap-1">
                                  <ExternalLink className="w-4 h-4 text-white" />
                                </div>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteRacePhoto(idx, pUrl);
                                  }}
                                  className="absolute top-1 right-1 w-5 h-5 bg-black/70 hover:bg-rose-600 text-white rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition"
                                  title="删除照片"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="p-3 bg-white/[0.02] border border-dashed border-white/10 rounded-xl text-center text-xs text-zinc-500">
                            暂无照片，支持上传完赛成绩证书、奖牌合影或现场冲线照 📸
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* ── Race Intelligence Expandable Panel ── */}
                  <div className="pt-2 border-t border-white/5 space-y-2">
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleRaceInfoExpand(idx)}
                        className="flex-1 flex items-center justify-between px-3.5 py-2.5 bg-white/[0.03] hover:bg-white/[0.06] border border-white/5 rounded-xl text-xs text-zinc-300 font-semibold transition"
                      >
                        <span className="flex items-center gap-1.5">
                          📋 {Object.values(race.race_info || {}).some(v => v !== null && v !== undefined && v !== "") ? "赛事情报已填写 (点击展开/编辑)" : "赛事情报未填写 (难度/天气/海拔等)"}
                        </span>
                        <span className="text-zinc-500 text-[10px]">{expandedRaceInfo[idx] ? "▲ 收起" : "▼ 展开填写"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleAutoFetchRaceInfo(idx)}
                        disabled={searchingRaceInfo[idx]}
                        className="flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-bold bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 border border-purple-500/30 transition active:scale-95 disabled:opacity-50 shrink-0"
                        title="输入比赛名称后，点击即可自动检索赛道爬升、难度、历史气温并自动填充下方表单"
                      >
                        <Zap className={`w-3.5 h-3.5 text-purple-400 ${searchingRaceInfo[idx] ? "animate-spin" : ""}`} />
                        {searchingRaceInfo[idx] ? "正在智能检索赛事情报..." : "⚡ AI 自动搜索填写"}
                      </button>
                    </div>

                    {expandedRaceInfo[idx] && (
                      <div className="p-4 bg-white/[0.02] border border-white/5 rounded-xl space-y-4 text-xs">
                        <div className="flex items-center justify-between pb-2 border-b border-white/5">
                          <span className="font-bold text-zinc-300 flex items-center gap-1.5">
                            {race.race_type?.includes("戈壁")
                              ? "🏜️ 戈壁多日赛情报数据"
                              : race.race_type?.includes("越野")
                              ? "🏔️ 越野赛情报数据"
                              : race.race_type?.includes("接力")
                              ? "🚐 人车接力赛情报数据"
                              : "🏅 公路赛事客观情报"}
                          </span>
                          <span className="text-[11px] text-zinc-400">
                            💡 支持手动编辑任意字段，保存后自动同步
                          </span>
                        </div>

                        {(race.race_type?.includes("越野") || race.race_type?.includes("戈壁")) ? (
                          <>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div>
                                <label className="text-zinc-400 block mb-1">报名赛程 (km)</label>
                                <input
                                  type="number"
                                  placeholder="如 50 / 100"
                                  value={race.race_info?.race_distance_km ?? ""}
                                  onChange={(e) => updateRaceInfo(idx, "race_distance_km", e.target.value ? Number(e.target.value) : null)}
                                  className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                                />
                              </div>
                              <div>
                                <label className="text-zinc-400 block mb-1">累计爬升 D+ (m)</label>
                                <input
                                  type="number"
                                  placeholder="如 2800"
                                  value={race.race_info?.elevation_gain_m ?? ""}
                                  onChange={(e) => updateRaceInfo(idx, "elevation_gain_m", e.target.value ? Number(e.target.value) : null)}
                                  className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                                />
                              </div>
                              <div>
                                <label className="text-zinc-400 block mb-1">累计下降 D- (m)</label>
                                <input
                                  type="number"
                                  placeholder="如 2600"
                                  value={race.race_info?.elevation_loss_m ?? ""}
                                  onChange={(e) => updateRaceInfo(idx, "elevation_loss_m", e.target.value ? Number(e.target.value) : null)}
                                  className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                                />
                              </div>
                              <div>
                                <label className="text-zinc-400 block mb-1">最高点海拔 (m)</label>
                                <input
                                  type="number"
                                  placeholder="如 1918"
                                  value={race.race_info?.max_altitude_m ?? ""}
                                  onChange={(e) => updateRaceInfo(idx, "max_altitude_m", e.target.value ? Number(e.target.value) : null)}
                                  className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                                />
                              </div>
                              <div>
                                <label className="text-zinc-400 block mb-1">难度等级</label>
                                <select
                                  value={race.race_info?.difficulty_level ?? ""}
                                  onChange={(e) => updateRaceInfo(idx, "difficulty_level", e.target.value || null)}
                                  className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                                >
                                  <option value="">请选择难度</option>
                                  <option value="入门级">入门级</option>
                                  <option value="进阶级">进阶级</option>
                                  <option value="精英级">精英级</option>
                                  <option value="极限级">极限级</option>
                                </select>
                              </div>
                              <div>
                                <label className="text-zinc-400 block mb-1">地形类型</label>
                                <select
                                  value={race.race_info?.terrain_type ?? ""}
                                  onChange={(e) => updateRaceInfo(idx, "terrain_type", e.target.value || null)}
                                  className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                                >
                                  <option value="">请选择地形</option>
                                  <option value="山地跑道">山地跑道</option>
                                  <option value="高原草甸">高原草甸</option>
                                  <option value="丛林密林">丛林密林</option>
                                  <option value="岩石峭壁">岩石峭壁</option>
                                  <option value="混合地形">混合地形</option>
                                </select>
                              </div>
                              <div>
                                <label className="text-zinc-400 block mb-1">气候带</label>
                                <select
                                  value={race.race_info?.climate_zone ?? ""}
                                  onChange={(e) => updateRaceInfo(idx, "climate_zone", e.target.value || null)}
                                  className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                                >
                                  <option value="">请选择气候带</option>
                                  <option value="温带大陆性">温带大陆性</option>
                                  <option value="亚热带季风">亚热带季风</option>
                                  <option value="高寒高原">高寒高原</option>
                                  <option value="热带季风">热带季风</option>
                                </select>
                              </div>
                              <div>
                                <label className="text-zinc-400 block mb-1">强制装备要求</label>
                                <input
                                  type="text"
                                  placeholder="如: 头灯、1.5L水、急救毯"
                                  value={race.race_info?.mandatory_gear ?? ""}
                                  onChange={(e) => updateRaceInfo(idx, "mandatory_gear", e.target.value || null)}
                                  className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                                />
                              </div>
                              <div className="sm:col-span-2">
                                <label className="text-zinc-400 block mb-1">关门时间说明</label>
                                <input
                                  type="text"
                                  placeholder="如: 总关门 20小时，中途补给站 4个"
                                  value={race.race_info?.cutoff_notes ?? ""}
                                  onChange={(e) => updateRaceInfo(idx, "cutoff_notes", e.target.value || null)}
                                  className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                                />
                              </div>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="font-bold text-zinc-300 flex items-center gap-1.5 pb-1 border-b border-white/5">
                              🏅 公路赛事客观情报
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div>
                                <label className="text-zinc-400 block mb-1">赛事等级</label>
                                <select
                                  value={race.race_info?.race_level ?? ""}
                                  onChange={(e) => updateRaceInfo(idx, "race_level", e.target.value || null)}
                                  className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                                >
                                  <option value="">请选择等级</option>
                                  <option value="世界白金标">世界白金标</option>
                                  <option value="国际金标">国际金标</option>
                                  <option value="IAAF 银标">IAAF 银标</option>
                                  <option value="IAAF 铜标">IAAF 铜标</option>
                                  <option value="国内 A 类认证">国内 A 类认证</option>
                                  <option value="普通大众认证">普通大众认证</option>
                                  <option value="品牌邀请赛">品牌邀请赛</option>
                                </select>
                              </div>
                              <div>
                                <label className="text-zinc-400 block mb-1">赛道特点</label>
                                <select
                                  value={race.race_info?.course_profile ?? ""}
                                  onChange={(e) => updateRaceInfo(idx, "course_profile", e.target.value || null)}
                                  className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                                >
                                  <option value="">请选择赛道特点</option>
                                  <option value="极速平坦 (破 PB 首选)">极速平坦 (破 PB 首选)</option>
                                  <option value="轻微起伏">轻微起伏</option>
                                  <option value="中等坡度">中等坡度</option>
                                  <option value="丘陵赛道">丘陵赛道</option>
                                  <option value="多爬升挑战赛道">多爬升挑战赛道</option>
                                </select>
                              </div>
                              <div>
                                <label className="text-zinc-400 block mb-1">路面材质</label>
                                <select
                                  value={race.race_info?.course_surface ?? ""}
                                  onChange={(e) => updateRaceInfo(idx, "course_surface", e.target.value || null)}
                                  className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                                >
                                  <option value="">请选择路面材质</option>
                                  <option value="柏油路">柏油路</option>
                                  <option value="石板路">石板路</option>
                                  <option value="混合路面">混合路面</option>
                                  <option value="碎石路">碎石路</option>
                                </select>
                              </div>
                              <div>
                                <label className="text-zinc-400 block mb-1">报名赛程 (km)</label>
                                <input
                                  type="number"
                                  step="0.001"
                                  placeholder="如 42.195 / 21.0975 / 10"
                                  value={race.race_info?.race_distance_km ?? ""}
                                  onChange={(e) => updateRaceInfo(idx, "race_distance_km", e.target.value ? Number(e.target.value) : null)}
                                  className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                                />
                              </div>
                              <div>
                                <label className="text-zinc-400 block mb-1">累计爬升 D+ (m)</label>
                                <input
                                  type="number"
                                  placeholder="如 50"
                                  value={race.race_info?.elevation_gain_m ?? race.race_info?.net_elevation_gain_m ?? ""}
                                  onChange={(e) => {
                                    const v = e.target.value ? Number(e.target.value) : null;
                                    updateRaceInfo(idx, "elevation_gain_m", v);
                                    updateRaceInfo(idx, "net_elevation_gain_m", v);
                                  }}
                                  className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                                />
                              </div>
                              <div>
                                <label className="text-zinc-400 block mb-1">累计下降 D- (m)</label>
                                <input
                                  type="number"
                                  placeholder="如 50"
                                  value={race.race_info?.elevation_loss_m ?? ""}
                                  onChange={(e) => updateRaceInfo(idx, "elevation_loss_m", e.target.value ? Number(e.target.value) : null)}
                                  className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                                />
                              </div>
                              <div>
                                <label className="text-zinc-400 block mb-1">关门时间说明</label>
                                <input
                                  type="text"
                                  placeholder="如: 全马6小时15分 / 半马3小时10分"
                                  value={race.race_info?.cutoff_notes ?? ""}
                                  onChange={(e) => updateRaceInfo(idx, "cutoff_notes", e.target.value || null)}
                                  className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                                />
                              </div>
                            </div>
                          </>
                        )}

                        <div className="font-bold text-zinc-300 pt-2 flex items-center gap-1.5 pb-1 border-b border-white/5">
                          🌤️ 历史天气 & 大致规模
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="text-zinc-400 block mb-1">历史平均气温 (℃)</label>
                            <input
                              type="number"
                              placeholder="如 12"
                              value={race.race_info?.avg_temp_c ?? ""}
                              onChange={(e) => updateRaceInfo(idx, "avg_temp_c", e.target.value ? Number(e.target.value) : null)}
                              className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                            />
                          </div>
                          {!race.race_type?.includes("越野") && (
                            <div>
                              <label className="text-zinc-400 block mb-1">历史平均湿度 (%)</label>
                              <input
                                type="number"
                                placeholder="如 65"
                                value={race.race_info?.humidity_pct ?? ""}
                                onChange={(e) => updateRaceInfo(idx, "humidity_pct", e.target.value ? Number(e.target.value) : null)}
                                className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                              />
                            </div>
                          )}
                          <div>
                            <label className="text-zinc-400 block mb-1">天气情况备注</label>
                            <input
                              type="text"
                              placeholder="如: 秋季举办，通常干燥清凉"
                              value={race.race_info?.weather_notes ?? ""}
                              onChange={(e) => updateRaceInfo(idx, "weather_notes", e.target.value || null)}
                              className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                            />
                          </div>
                          <div>
                            <label className="text-zinc-400 block mb-1">大致参赛人数</label>
                            <input
                              type="number"
                              placeholder="如 10000"
                              value={race.race_info?.typical_participants ?? ""}
                              onChange={(e) => updateRaceInfo(idx, "typical_participants", e.target.value ? Number(e.target.value) : null)}
                              className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="text-zinc-400 block mb-1">其他补充备注</label>
                            <input
                              type="text"
                              placeholder="补充说明"
                              value={race.race_info?.custom_notes ?? ""}
                              onChange={(e) => updateRaceInfo(idx, "custom_notes", e.target.value || null)}
                              className="w-full bg-[#202026] border border-white/10 rounded-lg px-3 py-2 text-white"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

                          <div className="flex justify-end pt-4">
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-2 px-8 py-3.5 rounded-2xl text-base font-bold bg-gradient-to-r from-[#FC4C02] to-[#ff7a45] text-white hover:brightness-110 transition active:scale-95 shadow-xl shadow-[#FC4C02]/25"
              >
                <Save className="w-5 h-5" />
                {saving ? "正在保存..." : "🎯 保存训练目标与生理参数"}
              </button>
            </div>
            </div>
          )}
                </div>
              </div>
            </div>
          )}
        </form>
      </main>

      {/* ── Anti-Accidental Deletion Purge Confirm Modal (一键彻底清除防误删弹窗) ── */}
      {showPurgeConfirmModal && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setShowPurgeConfirmModal(false)}
        >
          <div
            className="bg-[#151518] border border-rose-500/30 rounded-3xl max-w-lg w-full p-6 sm:p-8 shadow-2xl space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <div className="flex items-center gap-2.5">
                <span className="text-2xl">🚨</span>
                <h3 className="text-lg font-black text-rose-400">
                  清除隐私
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowPurgeConfirmModal(false)}
                className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center text-zinc-400 hover:text-white transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-rose-500/10 border border-rose-500/20 rounded-2xl p-4 flex items-start gap-3">
              <span className="text-rose-400 text-lg">⚠️</span>
              <div className="space-y-1">
                <p className="text-xs font-bold text-rose-300">请谨慎确认，清除后数据不可撤销！</p>
                <p className="text-[11px] text-rose-300/80 leading-relaxed">
                  系统将立即从服务器物理抹除您的敏感身份信息，防止任何潜在隐私泄露。
                </p>
              </div>
            </div>

            <div className="bg-[#1c1c20] border border-white/5 rounded-2xl p-4 space-y-3.5 text-xs">
              <div className="space-y-2">
                <p className="font-bold text-rose-400 flex items-center gap-1.5">
                  <span>将被彻底物理抹除的隐私（不可恢复）：</span>
                </p>
                <ul className="space-y-1.5 text-zinc-300 pl-1">
                  <li className="flex items-center gap-2">
                    <span className="text-rose-500 font-bold">✕</span>
                    <span>真实姓名、身份证号码、出生年月日</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="text-rose-500 font-bold">✕</span>
                    <span>联系手机号、紧急联系人、个人邮箱与个人简介</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="text-rose-500 font-bold">✕</span>
                    <span>商学院项目与班级届别登记、大群体花名册实名认证记录</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="text-rose-500 font-bold">✕</span>
                    <span>已绑定的 Garmin / 高驰 / 华为 / 颂拓等第三方手表授权凭证</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="text-rose-500 font-bold">✕</span>
                    <span>同时将 GPS 轨迹、HRV 生理与 Canova 评语自动锁定为“仅自己可见”</span>
                  </li>
                </ul>
              </div>

              <div className="h-px bg-white/10" />

              <div className="space-y-2">
                <p className="font-bold text-emerald-400 flex items-center gap-1.5">
                  <span>将被安全保留的信息（匿名化保护）：</span>
                </p>
                <ul className="space-y-1.5 text-zinc-300 pl-1">
                  <li className="flex items-center gap-2">
                    <span className="text-emerald-400 font-bold">✓</span>
                    <span>历史跑步里程、活动与打卡记录（自动显示为匿名跑者）</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="text-emerald-400 font-bold">✓</span>
                    <span>所在跑团队伍历史总里程与数据统计不受影响</span>
                  </li>
                </ul>
              </div>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowPurgeConfirmModal(false)}
                className="flex-1 py-3 bg-white/5 hover:bg-white/10 border border-white/10 text-white rounded-2xl text-xs font-bold transition"
              >
                取消返回
              </button>
              <button
                type="button"
                disabled={purgingPrivacy}
                onClick={handleExecutePurgePrivacy}
                className="flex-1 py-3 bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white rounded-2xl text-xs font-bold transition shadow-lg shadow-rose-600/30 flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {purgingPrivacy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>正在彻底清除...</span>
                  </>
                ) : (
                  <span>确认彻底清除</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Photo Lightbox Preview Modal ── */}
      {previewPhotoUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setPreviewPhotoUrl(null)}
        >
          <div className="relative max-w-4xl max-h-[90vh] flex flex-col items-center" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setPreviewPhotoUrl(null)}
              className="absolute -top-10 right-0 text-white/80 hover:text-white p-1.5 rounded-full bg-white/10 hover:bg-white/20 transition"
              title="关闭全屏"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={previewPhotoUrl}
              alt="完赛照片大图"
              className="max-h-[80vh] max-w-full rounded-2xl shadow-2xl object-contain border border-white/10"
            />
            <div className="mt-3 flex items-center gap-3">
              <a
                href={previewPhotoUrl}
                target="_blank"
                rel="noreferrer"
                className="px-4 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold flex items-center gap-1.5 transition"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>在新窗口查看原图</span>
              </a>
            </div>
          </div>
        </div>
      )}

      <GarminConnectModal
        open={garminModalOpen}
        onClose={() => setGarminModalOpen(false)}
        uid={user?.id}
        initialBrand={modalBrand}
        onSuccess={() => {
          if (user?.id) loadProfile(user.id);
        }}
      />

      <PersonalShareCardModal
        open={shareCardModalOpen}
        onClose={() => setShareCardModalOpen(false)}
        uid={user?.id}
        raceId={activeShareRaceId}
      />
    </div>
  );
}

function secsToTime(secs?: number): string {
  if (!secs || secs <= 0) return "";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function timeToSecs(timeStr: string): number | null {
  if (!timeStr) return null;
  const parts = timeStr.split(":").map(Number);
  if (parts.some(isNaN)) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return null;
}
