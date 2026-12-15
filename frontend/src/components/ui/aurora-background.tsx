"use client";
import { cn } from "@/lib/utils";
import React, { ReactNode } from "react";

interface AuroraBackgroundProps extends React.HTMLProps<HTMLDivElement> {
  children: ReactNode;
  showRadialGradient?: boolean;
  variant?: "default" | "rgm";
}

export const AuroraBackground = ({
  className,
  children,
  showRadialGradient = true,
  variant = "default",
  ...props
}: AuroraBackgroundProps) => {
  if (variant === "rgm") {
    return (
      <div
        className={cn(
          "relative overflow-hidden bg-[var(--rgm-bg)] text-[var(--rgm-text)]",
          className,
        )}
        {...props}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
          style={
            {
              "--rgm-aurora":
                "repeating-linear-gradient(100deg,#fc4c02_10%,#fb923c_16%,#38bdf8_22%,#10b981_28%,#fc4c02_34%)",
              "--rgm-dark-stripe":
                "repeating-linear-gradient(100deg,#0b0b0e_0%,#0b0b0e_7%,transparent_10%,transparent_12%,#0b0b0e_16%)",
              "--rgm-light-stripe":
                "repeating-linear-gradient(100deg,#f6f8fa_0%,#f6f8fa_7%,transparent_10%,transparent_12%,#f6f8fa_16%)",
            } as React.CSSProperties
          }
        >
          <div
            className={cn(
              `pointer-events-none absolute -inset-[10px] opacity-[0.22] blur-[18px] will-change-transform [background-image:var(--rgm-dark-stripe),var(--rgm-aurora)] [background-position:50%_50%,50%_50%] [background-size:300%,_200%] [.theme-light_&]:opacity-[0.14] [.theme-light_&]:[background-image:var(--rgm-light-stripe),var(--rgm-aurora)] after:absolute after:inset-0 after:animate-aurora after:opacity-75 after:[background-attachment:fixed] after:[background-image:var(--rgm-dark-stripe),var(--rgm-aurora)] after:[background-size:200%,_100%] after:content-[""] [.theme-light_&]:after:[background-image:var(--rgm-light-stripe),var(--rgm-aurora)] motion-reduce:after:animate-none`,
              showRadialGradient &&
                `[mask-image:radial-gradient(ellipse_at_85%_10%,black_15%,transparent_72%)]`,
            )}
          />
        </div>
        {children}
      </div>
    );
  }

  return (
    <main>
      <div
        className={cn(
          "transition-bg relative flex h-[100vh] flex-col items-center justify-center bg-zinc-50 text-slate-950 dark:bg-zinc-900",
          className,
        )}
        {...props}
      >
        <div
          className="absolute inset-0 overflow-hidden"
          style={
            {
              "--aurora":
                "repeating-linear-gradient(100deg,#3b82f6_10%,#a5b4fc_15%,#93c5fd_20%,#ddd6fe_25%,#60a5fa_30%)",
              "--dark-gradient":
                "repeating-linear-gradient(100deg,#000_0%,#000_7%,transparent_10%,transparent_12%,#000_16%)",
              "--white-gradient":
                "repeating-linear-gradient(100deg,#fff_0%,#fff_7%,transparent_10%,transparent_12%,#fff_16%)",

              "--blue-300": "#93c5fd",
              "--blue-400": "#60a5fa",
              "--blue-500": "#3b82f6",
              "--indigo-300": "#a5b4fc",
              "--violet-200": "#ddd6fe",
              "--black": "#000",
              "--white": "#fff",
              "--transparent": "transparent",
            } as React.CSSProperties
          }
        >
          <div
            //   I'm sorry but this is what peak developer performance looks like // trigger warning
            className={cn(
              `after:animate-aurora pointer-events-none absolute -inset-[10px] [background-image:var(--white-gradient),var(--aurora)] [background-size:300%,_200%] [background-position:50%_50%,50%_50%] opacity-50 blur-[10px] invert filter will-change-transform [--aurora:repeating-linear-gradient(100deg,var(--blue-500)_10%,var(--indigo-300)_15%,var(--blue-300)_20%,var(--violet-200)_25%,var(--blue-400)_30%)] [--dark-gradient:repeating-linear-gradient(100deg,var(--black)_0%,var(--black)_7%,var(--transparent)_10%,var(--transparent)_12%,var(--black)_16%)] [--white-gradient:repeating-linear-gradient(100deg,var(--white)_0%,var(--white)_7%,var(--transparent)_10%,var(--transparent)_12%,var(--white)_16%)] after:absolute after:inset-0 after:[background-image:var(--white-gradient),var(--aurora)] after:[background-size:200%,_100%] after:[background-attachment:fixed] after:mix-blend-difference after:content-[""] dark:[background-image:var(--dark-gradient),var(--aurora)] dark:invert-0 after:dark:[background-image:var(--dark-gradient),var(--aurora)]`,

              showRadialGradient &&
                `[mask-image:radial-gradient(ellipse_at_100%_0%,black_10%,var(--transparent)_70%)]`,
            )}
          ></div>
        </div>
        {children}
      </div>
    </main>
  );
};
