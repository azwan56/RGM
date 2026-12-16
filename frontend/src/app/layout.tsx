import type { Metadata, Viewport } from "next";
import "./globals.css";
import UiFeedbackProvider from "@/components/ui/UiFeedbackProvider";
import { GlobalEffectsShell } from "@/components/ui/GlobalEffectsShell";

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0b0e" },
  ],
  colorScheme: "dark light",
};

export const metadata: Metadata = {
  title: "万跑团｜跑团管理与 Canova 科学耐力训练平台",
  description: "专为跑者与跑团打造的一站式管理与训练平台，支持佳明双区与高驰自动直连，兼容苹果、华为、颂拓轨迹与截图导入，配备 Renato Canova 马拉松专项教练与微信小程序实时互通。",
  referrer: "no-referrer",
  icons: {
    icon: "/logo.png?v=2",
    shortcut: "/logo.png?v=2",
    apple: "/logo.png?v=2",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var m=localStorage.getItem('rgm_theme_mode');if(m==='light'){document.documentElement.classList.add('theme-light');}else{document.documentElement.classList.remove('theme-light');}}catch(e){}})();`,
          }}
        />
      </head>
      <body className="antialiased min-h-screen bg-[var(--rgm-bg)] text-[var(--rgm-text)]">
        <UiFeedbackProvider>
          <GlobalEffectsShell>{children}</GlobalEffectsShell>
        </UiFeedbackProvider>
      </body>
    </html>
  );
}
