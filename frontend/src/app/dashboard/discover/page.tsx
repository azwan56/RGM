"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import BuddyDiscoveryView from "@/components/community/BuddyDiscoveryView";
import { ShowcasePlazaView } from "@/components/community/ShowcaseViews";
import OpenRunsView from "@/components/community/OpenRunsView";
import { dispatchRgmNavIntent } from "@/components/web3/CommandPaletteModal";
import {
  TextureCard,
  TextureCardHeader,
  TextureCardFooter,
  TextureSeparator,
} from "@/components/ui/texture-card";
import { supabase } from "@/lib/supabase";
import { LogIn, Users } from "lucide-react";

type DiscoverTab = "plaza" | "open-runs" | "buddies";

const DISCOVER_TABS: { key: DiscoverTab; label: string }[] = [
  { key: "plaza", label: "🏛️ 选团与名帅" },
  { key: "open-runs", label: "🌐 同城开放约跑" },
  { key: "buddies", label: "🤝 同频寻搭子" },
];

export default function DiscoverPlazaPage() {
  const [viewerUid, setViewerUid] = useState("");
  const [authChecked, setAuthChecked] = useState(false);
  const [activeTab, setActiveTab] = useState<DiscoverTab>("plaza");
  const [plazaSubTab, setPlazaSubTab] = useState<"clubs" | "coaches">("clubs");
  const [initialClubId, setInitialClubId] = useState("");
  const [initialCoachUid, setInitialCoachUid] = useState("");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const syncFromUrl = (hrefOverride?: string) => {
      if (typeof window === "undefined") return;
      const searchStr =
        hrefOverride && hrefOverride.includes("?")
          ? `?${hrefOverride.split("?")[1]}`
          : window.location.search;
      const sp = new URLSearchParams(searchStr);
      const t = sp.get("tab") || "";
      if (t === "open-runs" || t === "open_runs") {
        setActiveTab("open-runs");
      } else if (t === "buddies" || t === "discover") {
        setActiveTab("buddies");
      } else if (t === "coaches") {
        setActiveTab("plaza");
        setPlazaSubTab("coaches");
      } else {
        setActiveTab("plaza");
        setPlazaSubTab(sp.get("sub") === "coaches" ? "coaches" : "clubs");
      }
      setInitialClubId(sp.get("club_id") || "");
      setInitialCoachUid(sp.get("coach_uid") || "");
    };

    syncFromUrl();
    setMounted(true);

    const onPop = () => syncFromUrl();
    const onNav = (e: Event) => {
      const href = String((e as CustomEvent)?.detail?.href || "");
      if (href.startsWith("/dashboard/discover")) syncFromUrl(href);
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("rgm-nav-intent", onNav);

    supabase.auth.getSession().then(({ data }) => {
      setViewerUid(data?.session?.user?.id || "");
      setAuthChecked(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setViewerUid(session?.user?.id || "");
      setAuthChecked(true);
    });

    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("rgm-nav-intent", onNav);
      listener.subscription.unsubscribe();
    };
  }, []);

  function switchTab(next: DiscoverTab) {
    setActiveTab(next);
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      if (next === "plaza") {
        sp.delete("tab");
      } else {
        sp.set("tab", next);
        sp.delete("sub");
        sp.delete("club_id");
        sp.delete("coach_uid");
      }
      const q = sp.toString();
      const target = q ? `/dashboard/discover?${q}` : "/dashboard/discover";
      window.history.replaceState(null, "", target);
      dispatchRgmNavIntent(target);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--rgm-bg)] text-[var(--rgm-text)] rgm-web3-page">
      <Navbar />
      <main className="rgm-page-container py-4 space-y-4">
        <TextureCard accentTop>
          <TextureCardHeader className="lg:hidden p-4 sm:p-5 flex flex-col gap-1">
            <h1 className="text-xl font-black text-[var(--rgm-text)]">发现广场</h1>
            <p className="text-xs text-[var(--rgm-text-2)]">
              浏览认证跑团与名帅资质、同城开放约跑与同频寻搭子
            </p>
          </TextureCardHeader>
          <TextureSeparator className="lg:hidden" />
          <TextureCardFooter className="px-4 sm:px-5 py-3 flex items-center gap-2 flex-wrap justify-start">
            {DISCOVER_TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => switchTab(t.key)}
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

        {!mounted ? (
          <div className="rgm-bento-card p-10 text-center text-xs text-[var(--rgm-text-muted)]">
            正在进入发现广场...
          </div>
        ) : activeTab === "plaza" ? (
          <ShowcasePlazaView
            key={`${plazaSubTab}-${initialClubId}-${initialCoachUid}`}
            viewerUid={viewerUid || undefined}
            initialTab={plazaSubTab}
            initialClubId={initialClubId}
            initialCoachUid={initialCoachUid}
          />
        ) : activeTab === "open-runs" ? (
          <OpenRunsView viewerUid={viewerUid || undefined} />
        ) : !authChecked ? (
          <div className="rgm-bento-card p-10 text-center text-xs text-[var(--rgm-text-muted)]">
            正在加载同频寻搭子...
          </div>
        ) : viewerUid ? (
          <BuddyDiscoveryView uid={viewerUid} />
        ) : (
          <TextureCard>
            <div className="p-10 sm:p-12 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-[var(--rgm-brand-tint)] border border-[#FC4C02]/30 text-[#FC4C02] flex items-center justify-center mx-auto">
                <Users className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-black text-[var(--rgm-text)]">
                  登录后开启同频寻搭子
                </h2>
                <p className="text-xs text-[var(--rgm-text-2)] max-w-md mx-auto">
                  为保护跑友隐私，按跑力、年龄组别与常跑地标筛选同城训练伙伴需要登录后使用。
                </p>
              </div>
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#FC4C02] hover:bg-orange-600 text-white text-xs font-bold transition shadow-md shadow-[#FC4C02]/25"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>前往登录</span>
              </Link>
            </div>
          </TextureCard>
        )}
      </main>
    </div>
  );
}
