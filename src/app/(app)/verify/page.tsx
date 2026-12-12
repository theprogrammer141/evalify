import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { ReportVerificationForm } from "@/components/examinations/report-verification-form";
import { BrandLogo } from "@/components/ui/brand-logo";
import { ThemeSwitcher } from "@/components/ui/theme-switcher";
import { PageEnter } from "@/components/ui/motion";

export const instant = false;

export default function ReportVerificationEntryPage() {
  return (
    <div className="flex min-h-screen flex-1 flex-col bg-background">
      <header className="border-b border-border/80 bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link
            className="inline-flex items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            href="/"
          >
            <BrandLogo size="sm" />
          </Link>
          <div className="flex items-center gap-3">
            <Link
              className="text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
              href="/sign-in"
            >
              Sign in
            </Link>
            <ThemeSwitcher variant="compact" />
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-2xl flex-1 items-center px-4 py-12 sm:px-6 sm:py-16">
        <PageEnter className="w-full">
          <div className="rounded-2xl border border-border bg-card p-6 shadow-xs sm:p-10">
            <span className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary-subtle px-3 py-1 text-xs font-medium text-primary">
              <ShieldCheck aria-hidden="true" className="size-3.5" />
              Public report verification
            </span>
            <h1 className="mt-4 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
              Check a report identifier
            </h1>
            <p className="mt-3 text-sm leading-6 text-muted-foreground sm:text-base">
              Scan the report&apos;s QR code to verify it directly, or enter its
              64-character identifier below.
            </p>
            <ReportVerificationForm />
          </div>
        </PageEnter>
      </main>
    </div>
  );
}
