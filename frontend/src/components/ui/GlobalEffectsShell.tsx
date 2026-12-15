"use client";

import React, { useEffect } from "react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/**
 * GlobalEffectsShell provides site-wide RGM Aurora ambient motion,
 * route-level BlurFade main transitions, and universal `.rgm-bento-card`
 * pointer spotlight coordinates without interfering with sticky headers,
 * fixed sidebars, or modal stacking contexts.
 */
export function GlobalEffectsShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname() || "/";
  const isDashboardHome = pathname === "/dashboard";
  const isShowcaseRoute =
    pathname === "/" ||
    pathname === "/login" ||
    pathname.startsWith("/join");

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      !window.matchMedia?.("(hover: hover) and (pointer: fine)").matches ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    let activeCard: HTMLElement | null = null;
    let rafId = 0;
    let pendingEvent: PointerEvent | null = null;

    const clearCard = (card: HTMLElement | null) => {
      if (!card) return;
      card.style.removeProperty("--rgm-mx");
      card.style.removeProperty("--rgm-my");
    };

    const flush = () => {
      rafId = 0;
      const e = pendingEvent;
      pendingEvent = null;
      if (!e) return;

      const target = e.target as Element | null;
      const rawCard = target?.closest?.(".rgm-bento-card") as HTMLElement | null;
      const card = rawCard?.hasAttribute("data-spotlight-card") ? null : rawCard;

      if (activeCard && activeCard !== card) {
        clearCard(activeCard);
      }

      if (card) {
        const rect = card.getBoundingClientRect();
        card.style.setProperty("--rgm-mx", `${e.clientX - rect.left}px`);
        card.style.setProperty("--rgm-my", `${e.clientY - rect.top}px`);
      }

      activeCard = card;
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      pendingEvent = e;
      if (!rafId) {
        rafId = window.requestAnimationFrame(flush);
      }
    };

    const handleReset = (e: PointerEvent) => {
      if (e.type === "pointerout" && e.relatedTarget) return;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      pendingEvent = null;
      clearCard(activeCard);
      activeCard = null;
    };

    document.addEventListener("pointermove", handlePointerMove, {
      passive: true,
    });
    window.addEventListener("pointerout", handleReset);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      document.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerout", handleReset);
      clearCard(activeCard);
    };
  }, []);

  return (
    <>
      {!isDashboardHome && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
          style={
            {
              "--rgm-aurora":
                "repeating-linear-gradient(110deg,#fc4c02_0%,#fb923c_12%,#f59e0b_20%,#38bdf8_34%,#10b981_48%,#fc4c02_60%)",
              "--rgm-dark-stripe":
                "repeating-linear-gradient(110deg,#0b0b0e_0%,#0b0b0e_6%,transparent_11%,transparent_24%,#0b0b0e_30%)",
              "--rgm-light-stripe":
                "repeating-linear-gradient(110deg,#f6f8fa_0%,#f6f8fa_6%,transparent_11%,transparent_24%,#f6f8fa_30%)",
            } as React.CSSProperties
          }
        >
          <div
            className={cn(
              "pointer-events-none absolute inset-0 opacity-100 [.theme-light_&]:opacity-0 transition-opacity duration-300",
              !isShowcaseRoute && "opacity-70",
            )}
            style={{
              backgroundImage:
                "radial-gradient(ellipse 68% 54% at 30% 15%, rgba(252,76,2,0.20), transparent 65%), radial-gradient(ellipse 56% 48% at 52% 28%, rgba(56,189,248,0.12), transparent 70%)",
            }}
          />
          <div
            className={cn(
              "pointer-events-none absolute inset-0 opacity-0 [.theme-light_&]:opacity-100 transition-opacity duration-300",
              !isShowcaseRoute && "[.theme-light_&]:opacity-75",
            )}
            style={{
              backgroundImage:
                "radial-gradient(ellipse 68% 54% at 30% 15%, rgba(252,76,2,0.12), transparent 65%), radial-gradient(ellipse 56% 48% at 52% 28%, rgba(56,189,248,0.10), transparent 70%)",
            }}
          />
          <div
            className={cn(
              `pointer-events-none absolute -inset-[10px] blur-[24px] will-change-transform [background-image:var(--rgm-dark-stripe),var(--rgm-aurora)] [background-position:50%_50%,50%_50%] [background-size:300%,_200%] [.theme-light_&]:[background-image:var(--rgm-light-stripe),var(--rgm-aurora)] after:absolute after:inset-0 after:animate-aurora after:opacity-80 after:mix-blend-screen after:[background-attachment:fixed] after:[background-image:var(--rgm-dark-stripe),var(--rgm-aurora)] after:[background-size:200%,_100%] after:content-[""] [.theme-light_&]:after:mix-blend-multiply [.theme-light_&]:after:[background-image:var(--rgm-light-stripe),var(--rgm-aurora)] motion-reduce:after:animate-none [mask-image:radial-gradient(ellipse_85%_68%_at_35%_12%,black_32%,rgba(0,0,0,0.45)_65%,transparent_100%)] transition-opacity duration-300`,
              isShowcaseRoute
                ? "opacity-[0.55] [.theme-light_&]:opacity-[0.38]"
                : "opacity-[0.38] [.theme-light_&]:opacity-[0.26]",
            )}
          />
        </div>
      )}

      <div
        key={pathname}
        className={cn(
          "rgm-global-stage relative z-10 min-h-screen transition-colors duration-200",
          pathname !== "/" && "rgm-route-enter",
        )}
      >
        {children}
      </div>
    </>
  );
}
