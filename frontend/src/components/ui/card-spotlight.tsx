"use client";

import React, { useEffect, useState } from "react";
import { motion, useMotionTemplate, useMotionValue } from "motion/react";
import { cn } from "@/lib/utils";

export interface CardSpotlightProps
  extends React.HTMLAttributes<HTMLDivElement> {
  radius?: number;
  color?: string;
  lightColor?: string;
  borderColor?: string;
  contentClassName?: string;
  children: React.ReactNode;
}

/**
 * Aceternity CardSpotlight adapted for Tailwind v3 + RGM dual themes.
 * Renders a subtle base glow, a continuous top specular sheen (so inner
 * opaque sub-cards don't block the spotlight), and a crisp 1.5px masked rim.
 * Strictly enabled only on fine-pointer hover-capable desktop devices and
 * disabled on touch devices or when `prefers-reduced-motion: reduce` is active.
 */
export function CardSpotlight({
  children,
  radius = 340,
  color = "rgba(252, 76, 2, 0.22)",
  lightColor = "rgba(252, 76, 2, 0.16)",
  borderColor = "rgba(252, 76, 2, 0.78)",
  className,
  contentClassName,
  onPointerEnter,
  onPointerMove,
  onPointerLeave,
  ...props
}: CardSpotlightProps) {
  const [isDesktopSpotlightEnabled, setIsDesktopSpotlightEnabled] =
    useState(false);
  const [isHovering, setIsHovering] = useState(false);

  const mouseX = useMotionValue(-radius);
  const mouseY = useMotionValue(-radius);

  const surfaceBackground = useMotionTemplate`radial-gradient(${radius}px circle at ${mouseX}px ${mouseY}px, ${color}, transparent 75%)`;
  const darkSheenBackground = useMotionTemplate`radial-gradient(${Math.round(
    radius * 0.8,
  )}px circle at ${mouseX}px ${mouseY}px, ${color}, transparent 68%)`;
  const lightSheenBackground = useMotionTemplate`radial-gradient(${Math.round(
    radius * 0.85,
  )}px circle at ${mouseX}px ${mouseY}px, ${lightColor}, transparent 70%)`;
  const borderBackground = useMotionTemplate`radial-gradient(${Math.round(
    radius * 0.85,
  )}px circle at ${mouseX}px ${mouseY}px, ${borderColor}, transparent 68%)`;

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;

    const hoverFineMq = window.matchMedia("(hover: hover) and (pointer: fine)");
    const reducedMotionMq = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    );

    const updateCapability = () => {
      const enabled = hoverFineMq.matches && !reducedMotionMq.matches;
      setIsDesktopSpotlightEnabled(enabled);
      if (!enabled) {
        setIsHovering(false);
      }
    };

    updateCapability();
    hoverFineMq.addEventListener("change", updateCapability);
    reducedMotionMq.addEventListener("change", updateCapability);

    return () => {
      hoverFineMq.removeEventListener("change", updateCapability);
      reducedMotionMq.removeEventListener("change", updateCapability);
    };
  }, []);

  function updateCoordinates(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    mouseX.set(e.clientX - rect.left);
    mouseY.set(e.clientY - rect.top);
  }

  function handlePointerEnter(e: React.PointerEvent<HTMLDivElement>) {
    onPointerEnter?.(e);
    if (!isDesktopSpotlightEnabled || e.pointerType !== "mouse") {
      setIsHovering(false);
      return;
    }
    updateCoordinates(e);
    setIsHovering(true);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    onPointerMove?.(e);
    if (!isDesktopSpotlightEnabled || e.pointerType !== "mouse") {
      if (isHovering) setIsHovering(false);
      return;
    }
    updateCoordinates(e);
    if (!isHovering) setIsHovering(true);
  }

  function handlePointerLeave(e: React.PointerEvent<HTMLDivElement>) {
    onPointerLeave?.(e);
    setIsHovering(false);
    mouseX.set(-radius);
    mouseY.set(-radius);
  }

  return (
    <div
      data-spotlight-card="true"
      data-spotlight-enabled={isDesktopSpotlightEnabled ? "true" : "false"}
      onPointerEnter={handlePointerEnter}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className={cn(
        "group/spotlight relative isolate overflow-hidden rounded-[22px] bg-[var(--rgm-card)] border border-[var(--rgm-border)]",
        className,
      )}
      {...props}
    >
      {isDesktopSpotlightEnabled && (
        <motion.div
          aria-hidden="true"
          data-spotlight-layer="base"
          className={cn(
            "pointer-events-none absolute inset-0 z-0 rounded-[inherit] transition-opacity duration-300 motion-reduce:hidden",
            isHovering
              ? "opacity-60 [.theme-light_&]:opacity-30"
              : "opacity-0",
          )}
          style={{ background: surfaceBackground }}
        />
      )}

      <div className={cn("relative z-10 h-full rounded-[inherit]", contentClassName)}>
        {children}
      </div>

      {isDesktopSpotlightEnabled && (
        <>
          <motion.div
            aria-hidden="true"
            data-spotlight-layer="sheen-dark"
            className={cn(
              "pointer-events-none absolute inset-0 z-20 rounded-[inherit] transition-opacity duration-300 motion-reduce:hidden",
              isHovering
                ? "opacity-75 [.theme-light_&]:opacity-0"
                : "opacity-0",
            )}
            style={{ background: darkSheenBackground }}
          />
          <motion.div
            aria-hidden="true"
            data-spotlight-layer="sheen-light"
            className={cn(
              "pointer-events-none absolute inset-0 z-20 rounded-[inherit] transition-opacity duration-300 motion-reduce:hidden",
              isHovering
                ? "opacity-0 [.theme-light_&]:opacity-100"
                : "opacity-0",
            )}
            style={{ background: lightSheenBackground }}
          />
          <motion.div
            aria-hidden="true"
            data-spotlight-layer="border"
            className={cn(
              "pointer-events-none absolute inset-0 z-30 rounded-[inherit] transition-opacity duration-300 motion-reduce:hidden",
              isHovering ? "opacity-100" : "opacity-0",
            )}
            style={{
              padding: "1.5px",
              background: borderBackground,
              WebkitMask:
                "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
              WebkitMaskComposite: "xor",
              maskComposite: "exclude",
            }}
          />
        </>
      )}
    </div>
  );
}
