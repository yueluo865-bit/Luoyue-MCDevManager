import type { Metadata } from "next";
import { COLOR_THEME_INIT_SCRIPT } from "../lib/color-theme";
import { UI_STYLE_INIT_SCRIPT } from "../lib/ui-style";
import "./globals.css";

export const metadata: Metadata = {
  title: "Luoyue MCDevManager",
  description: "Luoyue MCDevManager — 我的世界中国版开发者管理器控制台。",
  icons: {
    icon: "/favicon.svg?v=luoyue-20260731",
    shortcut: "/favicon.svg?v=luoyue-20260731",
    apple: "/favicon.svg?v=luoyue-20260731",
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
        <script dangerouslySetInnerHTML={{ __html: COLOR_THEME_INIT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: UI_STYLE_INIT_SCRIPT }} />
      </head>
      <body className="antialiased">{children}</body>
    </html>
  );
}
