"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { dispatchRgmNavIntent } from "@/components/web3/CommandPaletteModal";

export default function ShowcasePlazaRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const oldTab = sp.get("tab");
    const next = new URLSearchParams();
    next.set("tab", "plaza");
    if (oldTab === "coaches" || oldTab === "clubs") {
      next.set("sub", oldTab);
    }
    sp.forEach((value, key) => {
      if (key !== "tab") next.set(key, value);
    });
    const target = `/dashboard/discover?${next.toString()}`;
    dispatchRgmNavIntent(target);
    router.replace(target);
  }, [router]);

  return (
    <div className="min-h-screen flex items-center justify-center text-sm text-[var(--rgm-text-muted)]">
      正在前往发现广场…
    </div>
  );
}
