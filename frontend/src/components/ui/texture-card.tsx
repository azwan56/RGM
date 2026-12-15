import * as React from "react";
import { cn } from "@/lib/utils";

export interface TextureCardProps extends React.HTMLAttributes<HTMLDivElement> {
  accentTop?: boolean;
  allowOverflow?: boolean;
  innerClassName?: string;
  children?: React.ReactNode;
}

/**
 * Cult UI TextureCard adapted for Tailwind v3.4.17 + RGM dual themes
 * (dark default + `html.theme-light`). Provides concentric multi-border
 * depth, subtle 12px tactile paper dot-grain, and header/meta/footer
 * partitions.
 */
const TextureCard = React.forwardRef<HTMLDivElement, TextureCardProps>(
  (
    {
      className,
      innerClassName,
      accentTop = false,
      allowOverflow = false,
      children,
      ...props
    },
    ref,
  ) => {
    return (
      <div
        ref={ref}
        data-texture-card="true"
        className={cn(
          "rounded-[24px] p-[1px] bg-white/[0.09] [.theme-light_&]:bg-slate-900/[0.11] shadow-[0_14px_34px_-14px_rgba(0,0,0,0.62)] [.theme-light_&]:shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_28px_-12px_rgba(15,23,42,0.09)] transition-shadow duration-200",
          className,
        )}
        {...props}
      >
        <div className="h-full rounded-[23px] p-[2.5px] bg-[#0b0b0e]/85 [.theme-light_&]:bg-slate-100/95 border border-white/[0.06] [.theme-light_&]:border-white/95">
          <div
            className={cn(
              "h-full rounded-[20.5px] border border-white/[0.09] [.theme-light_&]:border-slate-900/[0.08] bg-[var(--rgm-card)] rgm-texture-paper relative",
              allowOverflow ? "overflow-visible" : "overflow-hidden",
              innerClassName,
            )}
          >
            {accentTop && (
              <div
                aria-hidden="true"
                className="h-[3px] w-full rounded-t-[20px] bg-gradient-to-r from-[#FC4C02] via-[#fb923c] to-[#FC4C02]/80"
              />
            )}
            {children}
          </div>
        </div>
      </div>
    );
  },
);
TextureCard.displayName = "TextureCard";

const TextureCardStyled = TextureCard;

const TextureCardHeader = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    data-texture-slot="header"
    className={cn("px-4 sm:px-5 pt-4 sm:pt-5 pb-3.5", className)}
    {...props}
  />
));
TextureCardHeader.displayName = "TextureCardHeader";

const TextureCardTitle = React.forwardRef<
  HTMLHeadingElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => (
  <h3
    ref={ref}
    className={cn(
      "text-sm sm:text-base font-black leading-tight text-[var(--rgm-text)]",
      className,
    )}
    {...props}
  />
));
TextureCardTitle.displayName = "TextureCardTitle";

const TextureCardDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    className={cn("text-xs text-[var(--rgm-text-2)]", className)}
    {...props}
  />
));
TextureCardDescription.displayName = "TextureCardDescription";

const TextureCardMeta = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    data-texture-slot="meta"
    className={cn(
      "px-4 sm:px-5 py-2.5 bg-white/[0.02] [.theme-light_&]:bg-slate-50/80",
      className,
    )}
    {...props}
  />
));
TextureCardMeta.displayName = "TextureCardMeta";

const TextureCardContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    data-texture-slot="content"
    className={cn("px-4 sm:px-5 py-4", className)}
    {...props}
  />
));
TextureCardContent.displayName = "TextureCardContent";

const TextureCardFooter = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    data-texture-slot="footer"
    className={cn(
      "flex items-center justify-between gap-2 px-4 sm:px-5 py-3 bg-black/20 [.theme-light_&]:bg-slate-50/90 rounded-b-[20px]",
      className,
    )}
    {...props}
  />
));
TextureCardFooter.displayName = "TextureCardFooter";

const TextureSeparator = ({ className }: { className?: string }) => (
  <div
    aria-hidden="true"
    data-texture-slot="separator"
    className={cn(
      "h-[2px] w-full border-t border-black/45 border-b border-white/[0.07] [.theme-light_&]:border-t-slate-900/[0.08] [.theme-light_&]:border-b-white/95",
      className,
    )}
  />
);

export {
  TextureCard,
  TextureCardStyled,
  TextureCardHeader,
  TextureCardTitle,
  TextureCardDescription,
  TextureCardMeta,
  TextureCardContent,
  TextureCardFooter,
  TextureSeparator,
};

export default TextureCard;
