import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, LockKeyhole, ShieldCheck } from "lucide-react";
import { SignInForm } from "@/components/auth/sign-in-form";
import { BrandLogo } from "@/components/ui/brand-logo";
import { ThemeSwitcher } from "@/components/ui/theme-switcher";
import { PageEnter } from "@/components/ui/motion";
import { getCurrentUser } from "@/lib/auth/session";
import { roleHome } from "@/lib/auth/authorization";

export const instant = false;

export default async function SignInPage() {
  const user = await getCurrentUser();
  if (user) redirect(roleHome(user.role));

  return (
    <main className="grid min-h-screen flex-1 lg:grid-cols-2">
      <section className="relative flex min-h-[380px] flex-col justify-between overflow-hidden bg-[#0b0c0e] px-6 py-8 text-[#eef0f3] sm:min-h-[420px] sm:px-12 lg:min-h-screen lg:px-16 lg:py-12">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 size-96 rounded-full bg-[#1f2de6]/35 blur-[110px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-24 size-80 rounded-full bg-[#4f63ff]/20 blur-[100px]"
        />

        <div className="relative z-10 flex items-center justify-between gap-4">
          <Link
            className="inline-flex items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            href="/"
          >
            <BrandLogo inverted size="md" subtitle="Assessment, simplified." />
          </Link>
          <Link
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-white/85 transition-colors hover:bg-white/10 hover:text-white"
            href="/"
          >
            <ArrowLeft aria-hidden="true" className="size-3.5" />
            Overview
          </Link>
        </div>

        <div className="relative z-10 max-w-xl py-10 lg:py-0">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-white/85">
            <ShieldCheck aria-hidden="true" className="size-3.5 text-[#6779ff]" />
            Secure examination management
          </span>
          <h1 className="mt-6 font-heading text-4xl font-semibold leading-[1.08] tracking-tight text-white sm:text-5xl">
            Every assessment, handled with care.
          </h1>
          <p className="mt-5 max-w-md text-base leading-7 text-white/70">
            A reliable workspace for administrators, examiners, and candidates
            from scheduling through verified result reports.
          </p>

          <ul className="mt-8 grid gap-3 text-sm text-white/80 sm:grid-cols-2">
            <li className="flex items-center gap-2.5">
              <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-[#6779ff]" />
              Server-timed attempt delivery
            </li>
            <li className="flex items-center gap-2.5">
              <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-[#6779ff]" />
              Live monitoring &amp; evaluation
            </li>
            <li className="flex items-center gap-2.5">
              <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-[#6779ff]" />
              QR-verifiable PDF reports
            </li>
            <li className="flex items-center gap-2.5">
              <LockKeyhole aria-hidden="true" className="size-4 shrink-0 text-[#6779ff]" />
              Role-scoped access control
            </li>
          </ul>
        </div>

        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-5 text-xs text-white/60">
          <span>Authorized accounts only · No public registration</span>
          <Link
            className="font-medium text-white/80 underline-offset-4 transition-colors hover:text-white hover:underline"
            href="/verify"
          >
            Verify a report
          </Link>
        </div>
      </section>

      <section className="relative flex flex-col items-center justify-center gap-6 bg-background px-6 py-8 sm:px-10 lg:min-h-screen lg:px-16 lg:py-12">
        <div className="flex w-full max-w-[430px] justify-end lg:absolute lg:right-8 lg:top-8 lg:w-auto lg:max-w-none">
          <ThemeSwitcher variant="segmented" />
        </div>

        <PageEnter className="w-full max-w-[430px]">
          <div className="rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8 lg:p-10">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">
              Welcome back
            </p>
            <h2 className="mt-2 font-heading text-2xl font-semibold tracking-tight sm:text-3xl">
              Sign in to Evalify
            </h2>
            <p className="mb-7 mt-2.5 text-sm leading-6 text-muted-foreground">
              Use the account credentials provided by your examination
              administrator.
            </p>
            <SignInForm />
          </div>
        </PageEnter>
      </section>
    </main>
  );
}
