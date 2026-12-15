"use client";
import { cn } from "@/lib/utils";
import React, { ReactNode } from "react";

interface AuroraBackgroundProps extends React.HTMLProps<HTMLDivElement> {
  children: ReactNode;
  showRadialGradient?: boolean;
  variant?: "default" | "rgm" | "dashboard";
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
                "repeating-linear-gradient(110deg,#fc4c02_0%,#fb923c_12%,#f59e0b_20%,#38bdf8_34%,#10b981_48%,#fc4c02_60%)",
              "--rgm-dark-stripe":
                "repeating-linear-gradient(110deg,#0b0b0e_0%,#0b0b0e_6%,transparent_11%,transparent_24%,#0b0b0e_30%)",
              "--rgm-light-stripe":
                "repeating-linear-gradient(110deg,#f6f8fa_0%,#f6f8fa_6%,transparent_11%,transparent_24%,#f6f8fa_30%)",
            } as React.CSSProperties
          }
        >
          <div
            className="pointer-events-none absolute inset-0 opacity-100 [.theme-light_&]:opacity-0"
            style={{
              backgroundImage:
                "radial-gradient(ellipse 68% 54% at 30% 15%, rgba(252,76,2,0.20), transparent 65%), radial-gradient(ellipse 56% 48% at 52% 28%, rgba(56,189,248,0.12), transparent 70%)",
            }}
          />
          <div
            className="pointer-events-none absolute inset-0 opacity-0 [.theme-light_&]:opacity-100"
            style={{
              backgroundImage:
                "radial-gradient(ellipse 68% 54% at 30% 15%, rgba(252,76,2,0.12), transparent 65%), radial-gradient(ellipse 56% 48% at 52% 28%, rgba(56,189,248,0.10), transparent 70%)",
            }}
          />
          <div
            className={cn(
              `pointer-events-none absolute -inset-[10px] opacity-[0.55] blur-[24px] will-change-transform [background-image:var(--rgm-dark-stripe),var(--rgm-aurora)] [background-position:50%_50%,50%_50%] [background-size:300%,_200%] [.theme-light_&]:opacity-[0.38] [.theme-light_&]:[background-image:var(--rgm-light-stripe),var(--rgm-aurora)] after:absolute after:inset-0 after:animate-aurora after:opacity-80 after:mix-blend-screen after:[background-attachment:fixed] after:[background-image:var(--rgm-dark-stripe),var(--rgm-aurora)] after:[background-size:200%,_100%] after:content-[""] [.theme-light_&]:after:mix-blend-multiply [.theme-light_&]:after:[background-image:var(--rgm-light-stripe),var(--rgm-aurora)] motion-reduce:after:animate-none`,
              showRadialGradient &&
                `[mask-image:radial-gradient(ellipse_85%_68%_at_35%_12%,black_32%,rgba(0,0,0,0.45)_65%,transparent_100%)]`,
            )}
          />
        </div>
        {children}
      </div>
    );
  }

  if (variant === "dashboard") {
    return (
      <div
        className={cn(
          "relative overflow-x-clip bg-[var(--rgm-bg)] text-[var(--rgm-text)]",
          className,
        )}
        {...props}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
          style={
            {
              "--rgm-dash-aurora-dark":
                "repeating-linear-gradient(115deg,#7c2d12_0%,#312e81_16%,#1e3a5f_32%,#134e4a_48%,#1e293b_64%,#7c2d12_80%)",
              "--rgm-dash-aurora-light":
                "repeating-linear-gradient(115deg,#cbd5e1_0%,#fdba74_18%,#93c5fd_36%,#99f6e4_54%,#cbd5e1_72%)",
              "--rgm-dash-dark-stripe":
                "repeating-linear-gradient(115deg,#0b0b0e_0%,#0b0b0e_7%,transparent_12%,transparent_24%,#0b0b0e_30%)",
              "--rgm-dash-light-stripe":
                "repeating-linear-gradient(115deg,#f6f8fa_0%,#f6f8fa_7%,transparent_12%,transparent_24%,#f6f8fa_30%)",
            } as React.CSSProperties
          }
        >
          <div
            className={cn(
              `pointer-events-none absolute -inset-[10px] opacity-[0.30] blur-[32px] will-change-transform [background-image:var(--rgm-dash-dark-stripe),var(--rgm-dash-aurora-dark)] [background-position:50%_50%,50%_50%] [background-size:300%,_200%] [.theme-light_&]:opacity-[0.22] [.theme-light_&]:[background-image:var(--rgm-dash-light-stripe),var(--rgm-dash-aurora-light)] after:absolute after:inset-0 after:animate-aurora-slow after:opacity-75 after:mix-blend-screen after:[background-attachment:fixed] after:[background-image:var(--rgm-dash-dark-stripe),var(--rgm-dash-aurora-dark)] after:[background-size:200%,_100%] after:content-[""] [.theme-light_&]:after:mix-blend-multiply [.theme-light_&]:after:[background-image:var(--rgm-dash-light-stripe),var(--rgm-dash-aurora-light)] motion-reduce:after:animate-none`,
              showRadialGradient &&
                `[mask-image:radial-gradient(ellipse_90%_70%_at_50%_0%,black_25%,rgba(0,0,0,0.45)_62%,transparent_100%)]`,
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
