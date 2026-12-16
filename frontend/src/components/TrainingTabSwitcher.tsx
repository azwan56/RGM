"use client";

import Link from "next/link";
import { Compass, Zap } from "lucide-react";

export type TrainingTabKey = "plan" | "report" | "analysis";

const MOBILE_TABS: {
  key: "coach" | "analysis";
  label: string;
  href: string;
  icon: typeof Zap;
}[] = [
  { key: "coach", label: "AI 教练与课表", href: "/dashboard/coach", icon: Zap },
  { key: "analysis", label: "生理与轨迹", href: "/dashboard/analysis", icon: Compass },
];

/**
 * 移动端（<lg，无左侧边栏）轻量训练子页切换器。
 * 桌面端由固定左侧边栏直接切换，避免与侧边栏和顶栏面包屑三层重复。
 */
export default function TrainingTabSwitcher({
  active,
}: {
  active: TrainingTabKey;
  onChange?: (key: TrainingTabKey) => void;
}) {
  const activeKey = active === "analysis" ? "analysis" : "coach";

  return (
    <div
      aria-label="训练模块切换"
      className="inline-flex lg:hidden items-center gap-1 p-1 bg-[var(--rgm-card)] border border-[var(--rgm-border)] rounded-2xl overflow-x-auto max-w-full"
    >
      {MOBILE_TABS.map((t) => {
        const Icon = t.icon;
        const isSel = activeKey === t.key;
        return (
          <Link
            key={t.key}
            href={t.href}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${
              isSel
                ? "bg-[#FC4C02] text-white shadow-sm"
                : "text-[var(--rgm-text-2)] hover:text-[var(--rgm-text)]"
            }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span>{t.label}</span>
          </Link>
        );
      })}
    </div>
  );
}
