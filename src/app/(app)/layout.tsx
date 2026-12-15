import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import "../globals.css";
import { cn } from "@/lib/utils";
import { THEME_INIT_SCRIPT } from "@/lib/theme/theme-script";
import { ThemeProvider } from "@/components/theme-provider";
import { MotionProvider } from "@/components/ui/motion";
import { FeedbackProvider } from "@/components/feedback-provider";
import { RouteProgressBar } from "@/components/ui/route-progress-bar";
import { NetworkStatusBanner } from "@/components/network-status-banner";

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

export default function AppRootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      className={cn(
        "h-full",
        "antialiased",
        geistSans.variable,
        geistMono.variable,
        "font-sans",
      )}
      data-scroll-behavior="smooth"
      lang="en"
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <Script id="evalify-theme-init" strategy="beforeInteractive">
          {THEME_INIT_SCRIPT}
        </Script>
        <ThemeProvider>
          <MotionProvider>
            <FeedbackProvider>
              <RouteProgressBar />
              <NetworkStatusBanner />
              {children}
            </FeedbackProvider>
          </MotionProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
