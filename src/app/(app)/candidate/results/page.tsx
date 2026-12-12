import Link from "next/link";
import { ArrowDownToLine, ArrowLeft, Award, FileText } from "lucide-react";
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
import { listCandidateIssuedReports } from "@/lib/reports/service";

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
  const reports = await listCandidateIssuedReports(user.id);

  return (
    <AppShell user={user}>
      <section className="space-y-8">
        <header className="border-b border-border pb-8">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Candidate workspace
          </p>
          <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
            Your result reports
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
            Download official, QR-verifiable PDF reports issued for your
            published examination results.
          </p>
        </header>

        {reports.length ? (
          <StaggerGroup className="space-y-3">
            {reports.map((report) => {
              const pct =
                report.maximumMarks > 0
                  ? Math.round((report.totalMarks / report.maximumMarks) * 100)
                  : 0;
              return (
                <StaggerItem key={report.id}>
                  <Card className="grid gap-5 p-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-6">
                    <div className="min-w-0 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h2 className="break-words font-heading text-lg font-semibold text-foreground sm:text-xl">
                          {report.examinationTitle}
                        </h2>
                        <Badge
                          variant={
                            report.status === "VALID"
                              ? "success"
                              : "destructive"
                          }
                        >
                          {report.status === "VALID"
                            ? "Official report"
                            : "Report revoked"}
                        </Badge>
                      </div>

                      <div className="max-w-md space-y-1.5">
                        <div className="flex items-center justify-between text-xs sm:text-sm">
                          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                            <Award
                              aria-hidden="true"
                              className="size-4 text-primary"
                            />
                            Published result: {report.totalMarks} /{" "}
                            {report.maximumMarks} marks
                          </span>
                          <span className="font-mono text-xs font-semibold tabular-nums text-muted-foreground">
                            {pct}%
                          </span>
                        </div>
                        <AnimatedProgressBar
                          className="h-2"
                          label={`Score ${pct}%`}
                          max={Math.max(1, report.maximumMarks)}
                          value={report.totalMarks}
                        />
                      </div>

                      <p className="text-xs text-muted-foreground">
                        Issued {formatDate(report.issuedAt)} UTC
                      </p>
                    </div>

                    {report.status === "VALID" ? (
                      <Button asChild size="lg">
                        <a href={`/api/v1/candidate/reports/${report.id}/pdf`}>
                          <ArrowDownToLine
                            aria-hidden="true"
                            className="size-4"
                          />
                          Download result PDF
                        </a>
                      </Button>
                    ) : (
                      <Badge variant="destructive">Report revoked</Badge>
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
            description="Official reports appear here after an examiner publishes your result and issues its report."
            icon={FileText}
            title="No reports issued yet"
          />
        )}
      </section>
    </AppShell>
  );
}
