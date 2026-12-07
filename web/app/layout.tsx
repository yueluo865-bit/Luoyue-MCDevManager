import type { Metadata } from "next";
import { COLOR_THEME_INIT_SCRIPT } from "../lib/color-theme";
import { UI_STYLE_INIT_SCRIPT } from "../lib/ui-style";
import { MobileNavOverlay } from "./components/mobile-nav-overlay";
import "./globals.css";
import "../android-spa/android-adaptive.css";

export const metadata: Metadata = {
  title: "Luoyue MCDevManager",
  description: "Luoyue MCDevManager — 我的世界中国版开发者管理器控制台。",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icons/icon-192.png?v=2.2.0", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png?v=2.2.0", sizes: "512x512", type: "image/png" },
      { url: "/favicon.svg?v=luoyue-20260731", type: "image/svg+xml" },
    ],
    shortcut: "/icons/icon-192.png?v=2.2.0",
    apple: [
      { url: "/apple-touch-icon.png?v=2.2.0", sizes: "180x180", type: "image/png" },
      { url: "/icons/icon-167.png?v=2.2.0", sizes: "167x167", type: "image/png" },
      { url: "/icons/icon-152.png?v=2.2.0", sizes: "152x152", type: "image/png" },
    ],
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
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover"
        />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="Luoyue MCDev" />
        <meta name="format-detection" content="telephone=no" />
        <meta name="theme-color" media="(prefers-color-scheme: light)" content="#f5f6f8" />
        <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#121417" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
        <script dangerouslySetInnerHTML={{ __html: COLOR_THEME_INIT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: UI_STYLE_INIT_SCRIPT }} />
      </head>
      <body className="antialiased">
        {children}
        <MobileNavOverlay />
      </body>
    </html>
  );
}
