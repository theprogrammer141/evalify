import Link from "next/link";
import { connection } from "next/server";
import {
  ArrowLeft,
  CheckCircle2,
  FileSearch,
  ShieldAlert,
} from "lucide-react";
import { getPublicReportVerification } from "@/lib/reports/service";
import { BrandLogo } from "@/components/ui/brand-logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ThemeSwitcher } from "@/components/ui/theme-switcher";
import { PageEnter } from "@/components/ui/motion";

export const instant = false;

type PageProps = { params: Promise<{ token: string }> };

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(new Date(value));
}

export default async function VerifyReportPage({ params }: PageProps) {
  await connection();
  const { token } = await params;
  const verification = await getPublicReportVerification(token);
  const valid = verification.status === "valid";
  const revoked = verification.status === "revoked";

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
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Public report verification
              </p>
              <Badge
                dot
                variant={valid ? "success" : revoked ? "destructive" : "neutral"}
              >
                {valid ? "Authentic" : revoked ? "Revoked" : "No match"}
              </Badge>
            </div>

            <div className="mt-5 flex items-start gap-4">
              <span
                className={
                  valid
                    ? "inline-flex size-12 shrink-0 items-center justify-center rounded-2xl bg-success-subtle text-success"
                    : revoked
                      ? "inline-flex size-12 shrink-0 items-center justify-center rounded-2xl bg-destructive-subtle text-destructive"
                      : "inline-flex size-12 shrink-0 items-center justify-center rounded-2xl bg-surface-muted text-muted-foreground"
                }
              >
                {valid ? (
                  <CheckCircle2 aria-hidden="true" className="size-6" />
                ) : revoked ? (
                  <ShieldAlert aria-hidden="true" className="size-6" />
                ) : (
                  <FileSearch aria-hidden="true" className="size-6" />
                )}
              </span>
              <div>
                <h1 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
                  {valid
                    ? "Report verified"
                    : revoked
                      ? "Report revoked"
                      : "Report not found"}
                </h1>
                <p
                  className={
                    valid
                      ? "mt-2 text-sm leading-6 text-success"
                      : revoked
                        ? "mt-2 text-sm leading-6 text-destructive"
                        : "mt-2 text-sm leading-6 text-muted-foreground"
                  }
                >
                  {valid
                    ? "This verification identifier matches an official report that is currently valid."
                    : revoked
                      ? "This identifier belongs to an issued report that is no longer valid."
                      : "No issued report matches this verification identifier."}
                </p>
              </div>
            </div>

            {verification.status !== "nonexistent" ? (
              <dl className="mt-8 divide-y divide-border rounded-xl border border-border bg-surface-muted/40 px-4 sm:px-5">
                <div className="grid gap-1 py-4 sm:grid-cols-[10rem_1fr]">
                  <dt className="text-sm text-muted-foreground">Report</dt>
                  <dd className="text-sm font-medium text-foreground">
                    {verification.reportType}
                  </dd>
                </div>
                <div className="grid gap-1 py-4 sm:grid-cols-[10rem_1fr]">
                  <dt className="text-sm text-muted-foreground">Examination</dt>
                  <dd className="break-words text-sm font-medium text-foreground">
                    {verification.examinationTitle}
                  </dd>
                </div>
                <div className="grid gap-1 py-4 sm:grid-cols-[10rem_1fr]">
                  <dt className="text-sm text-muted-foreground">
                    {verification.dateLabel}
                  </dt>
                  <dd className="text-sm font-medium text-foreground">
                    {formatDate(verification.issuedAt)} UTC
                  </dd>
                </div>
              </dl>
            ) : null}

            <p className="mt-6 text-xs leading-5 text-muted-foreground">
              Verification confirms authenticity and status only. It does not
              provide access to the candidate&apos;s result or examination
              records.
            </p>

            <div className="mt-7">
              <Button asChild variant="outline">
                <Link href="/verify">
                  <ArrowLeft aria-hidden="true" className="size-4" />
                  Verify another report
                </Link>
              </Button>
            </div>
          </div>
        </PageEnter>
      </main>
    </div>
  );
}
