import Link from "next/link";
import {
  ArrowDownToLine,
  ArrowLeft,
  Award,
  CheckCircle2,
  Clock3,
  FileText,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import {
  AnimatedProgressBar,
  StaggerGroup,
  StaggerItem,
} from "@/components/ui/motion";
import { requirePageRole } from "@/lib/auth/authorization";
import { listCandidatePublishedResults } from "@/lib/reports/service";

export const instant = false;

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value));
}

export default async function CandidateResultsPage() {
  const user = await requirePageRole("CANDIDATE");
  const results = await listCandidatePublishedResults(user.id);

  return (
    <AppShell user={user}>
      <section className="space-y-8">
        <header className="border-b border-border pb-8">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Candidate workspace
          </p>
          <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
            Your published results &amp; reports
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
            View results released by your examiner and download official,
            QR-verifiable PDF reports once issued.
          </p>
        </header>

        {results.length ? (
          <StaggerGroup className="space-y-3">
            {results.map((result) => {
              const pct =
                result.maximumMarks > 0
                  ? Math.round((result.totalMarks / result.maximumMarks) * 100)
                  : 0;
              return (
                <StaggerItem key={result.attemptId}>
                  <Card className="grid gap-5 p-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-6">
                    <div className="min-w-0 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h2 className="break-words font-heading text-lg font-semibold text-foreground sm:text-xl">
                          {result.examinationTitle}
                        </h2>
                        <Badge variant="success">
                          <CheckCircle2 aria-hidden="true" className="size-3.5" />
                          Published result
                        </Badge>
                        {result.issuedReport?.status === "VALID" ? (
                          <Badge variant="primary">Official PDF ready</Badge>
                        ) : result.issuedReport?.status === "REVOKED" ? (
                          <Badge variant="destructive">Report revoked</Badge>
                        ) : null}
                      </div>

                      <div className="max-w-md space-y-1.5">
                        <div className="flex items-center justify-between text-xs sm:text-sm">
                          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                            <Award
                              aria-hidden="true"
                              className="size-4 text-primary"
                            />
                            Score: {result.totalMarks} / {result.maximumMarks}{" "}
                            marks
                          </span>
                          <span className="font-mono text-xs font-semibold tabular-nums text-muted-foreground">
                            {pct}%
                          </span>
                        </div>
                        <AnimatedProgressBar
                          className="h-2"
                          label={`Score ${pct}%`}
                          max={Math.max(1, result.maximumMarks)}
                          value={result.totalMarks}
                        />
                        <p className="text-xs text-muted-foreground">
                          Objective: {result.autoMarks} marks · Manual written:{" "}
                          {result.manualMarks} marks
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <Clock3 aria-hidden="true" className="size-3.5" />
                          Published {formatDate(result.publishedAt)} UTC
                        </span>
                        {result.issuedReport ? (
                          <span>
                            Report issued{" "}
                            {formatDate(result.issuedReport.issuedAt)} UTC
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {result.issuedReport?.status === "VALID" ? (
                      <Button asChild size="lg">
                        <a
                          href={`/api/v1/candidate/reports/${result.issuedReport.id}/pdf`}
                        >
                          <ArrowDownToLine
                            aria-hidden="true"
                            className="size-4"
                          />
                          Download result PDF
                        </a>
                      </Button>
                    ) : result.issuedReport?.status === "REVOKED" ? (
                      <Badge variant="destructive">Report revoked</Badge>
                    ) : (
                      <span className="rounded-lg border border-border bg-surface-muted/50 px-3.5 py-2 text-xs font-medium text-muted-foreground">
                        PDF report pending issuance
                      </span>
                    )}
                  </Card>
                </StaggerItem>
              );
            })}
          </StaggerGroup>
        ) : (
          <EmptyState
            action={
              <Button asChild variant="outline">
                <Link href="/candidate">
                  <ArrowLeft aria-hidden="true" className="size-4" />
                  Return to examinations
                </Link>
              </Button>
            }
            description="Your results appear here after an examiner finishes grading and explicitly publishes them."
            icon={FileText}
            title="No published results yet"
          />
        )}
      </section>
    </AppShell>
  );
}
