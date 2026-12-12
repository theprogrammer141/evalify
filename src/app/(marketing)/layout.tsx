import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import { cn } from "@/lib/utils";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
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
      lang="en"
      data-type="software"
      data-radius="soft"
      data-buttons="tonal"
      data-ground="sand"
      data-motion="live"
      suppressHydrationWarning
      className={cn(geistSans.variable, geistMono.variable)}
    >
      <body suppressHydrationWarning>
        <Script id="landing-motion-entry" strategy="beforeInteractive">
          {`document.documentElement.classList.add("m-enter");
window.setTimeout(() => document.documentElement.classList.add("m-enter-done"), 700);`}
        </Script>
        {children}
      </body>
    </html>
  );
}
