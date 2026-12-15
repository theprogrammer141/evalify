import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import { cn } from "@/lib/utils";
import { THEME_INIT_SCRIPT } from "@/lib/theme/theme-script";
import { ThemeProvider } from "@/components/theme-provider";
import { MotionProvider } from "@/components/ui/motion";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const metadataBaseUrl = new URL(
  process.env.NEXT_PUBLIC_APP_URL ??
    (process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : "http://localhost:3000"),
);

export const metadata: Metadata = {
  metadataBase: metadataBaseUrl,
  applicationName: "Evalify",
  title: "Evalify | Online Examination Platform",
  description:
    "Secure access for examination administrators, examiners and candidates.",
  icons: {
    icon: "/evalify-mark.png",
    apple: "/evalify-mark.png",
  },
};

export default function MarketingRootLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <html
      className={cn(geistSans.variable, geistMono.variable)}
      data-buttons="tonal"
      data-ground="sand"
      data-motion="live"
      data-radius="soft"
      data-type="software"
      lang="en"
      suppressHydrationWarning
    >
      <body suppressHydrationWarning>
        <Script id="evalify-theme-init" strategy="beforeInteractive">
          {THEME_INIT_SCRIPT}
        </Script>
        <Script id="landing-motion-entry" strategy="beforeInteractive">
          {`document.documentElement.classList.add("m-enter");
window.setTimeout(() => document.documentElement.classList.add("m-enter-done"), 700);`}
        </Script>
        <ThemeProvider>
          <MotionProvider>{children}</MotionProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
