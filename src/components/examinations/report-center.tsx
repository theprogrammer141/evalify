"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  ArrowDownToLine,
  BarChart3,
  ChartNoAxesCombined,
  Check,
  Copy,
  FileCheck2,
  FileText,
  LockKeyhole,
  QrCode,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorMessage } from "@/components/ui/error-message";
import { Select } from "@/components/ui/form-controls";
import { AnimatedProgressBar } from "@/components/ui/motion";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/feedback-provider";
import {
  apiFetch,
  resolveApiErrorMessage,
  safeParseJson,
} from "@/lib/http/client";
import type {
  getExaminerPerformanceReport,
  getExaminerQuestionAnalytics,
  listExaminerPerformanceReports,
  listExaminerReportExaminations,
  listExaminerReports,
} from "@/lib/reports/service";

type ExaminationList = Awaited<ReturnType<typeof listExaminerReportExaminations>>;
type Performance = Awaited<ReturnType<typeof getExaminerPerformanceReport>>;
type QuestionAnalytics = Awaited<ReturnType<typeof getExaminerQuestionAnalytics>>;
type CandidateReports = Awaited<ReturnType<typeof listExaminerReports>>;
type PerformanceReports = Awaited<
  ReturnType<typeof listExaminerPerformanceReports>
>;
type CandidateReport = CandidateReports[number]["results"][number];
type PerformanceReport = PerformanceReports[number];

function formatDate(value: string | null) {
  if (!value) return "Not recorded";
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value));
}

function evaluationLabel(status: CandidateReport["evaluationStatus"]) {
  if (status === "FINALIZED") return "Finalized";
  if (status === "AUTO_GRADED") return "Auto-graded";
  if (status === "AWAITING_MANUAL") return "Awaiting review";
  if (status === "PARTIALLY_EVALUATED") return "Partially evaluated";
  if (status === "COMPLETED") return "Ready to finalize";
  return "Evaluation not started";
}

function evaluationVariant(
  status: CandidateReport["evaluationStatus"],
): "success" | "primary" | "warning" | "neutral" {
  if (status === "FINALIZED") return "success";
  if (status === "AUTO_GRADED" || status === "COMPLETED") return "primary";
  if (status === "AWAITING_MANUAL" || status === "PARTIALLY_EVALUATED") {
    return "warning";
  }
  return "neutral";
}

function formatPercentage(value: number | null) {
  return value === null ? "—" : `${value.toFixed(1)}%`;
}

function savePdf(response: Response, filename: string) {
  return response.blob().then((blob) => {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  });
}

export function ReportCenter({
  candidateReports,
  currentExaminerEmail,
  examinations,
  performance,
  performanceReports,
  questionAnalytics,
  selectedExaminationId,
}: {
  candidateReports: CandidateReports;
  currentExaminerEmail: string;
  examinations: ExaminationList;
  performance: Performance | null;
  performanceReports: PerformanceReports;
  questionAnalytics: QuestionAnalytics | null;
  selectedExaminationId: string | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const [switchingExam, startSwitchTransition] = useTransition();
  const [generatedReports, setGeneratedReports] = useState<
    { examinationId: string; report: PerformanceReport }[]
  >([]);
  const [busyAttempt, setBusyAttempt] = useState<string | null>(null);
  const [busyReport, setBusyReport] = useState<string | null>(null);
  const [revokeTargetId, setRevokeTargetId] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");

  const selectedCandidates =
    candidateReports.find((item) => item.id === selectedExaminationId)
      ?.results ?? [];
  const localReports = generatedReports
    .filter((entry) => entry.examinationId === selectedExaminationId)
    .map((entry) => entry.report);
  const localReportIds = new Set(localReports.map((report) => report.id));
  const reports = [
    ...localReports,
    ...performanceReports.filter((report) => !localReportIds.has(report.id)),
  ];

  async function generatePerformanceReport() {
    if (!selectedExaminationId) return;
    setGenerating(true);
    setError("");
    try {
      const response = await fetch("/api/v1/examiner/reports/performance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ examinationId: selectedExaminationId }),
      });
      if (!response.ok) {
        const body = await safeParseJson<{ error?: string }>(response);
        const msg =
          body?.error === "not_found"
            ? "This examination is no longer available."
            : "The PDF report could not be generated. No report was saved.";
        setError(msg);
        toast("Report generation failed", "error", { description: msg });
        return;
      }

      const id = response.headers.get("X-Evalify-Report-Id");
      const verificationToken = response.headers.get(
        "X-Evalify-Verification-Token",
      );
      const generatedAt = response.headers.get("X-Evalify-Generated-At");
      const reportStage = response.headers.get("X-Evalify-Report-Stage");
      if (!id || !verificationToken || !generatedAt || !reportStage) {
        throw new Error("report_metadata_missing");
      }
      await savePdf(response, `evalify-performance-${id}.pdf`);
      setGeneratedReports((current) => [
        {
          examinationId: selectedExaminationId,
          report: {
            id,
            generatedAt,
            verificationToken,
            generatedByEmail: currentExaminerEmail,
            reportStage:
              reportStage === "PUBLISHED_RESULTS"
                ? "PUBLISHED_RESULTS"
                : "INTERNAL_REVIEW",
            candidateCount: performance?.submittedCount ?? 0,
          },
        },
        ...current.filter((entry) => entry.report.id !== id),
      ]);
      toast("Report generated and saved to report history.", "success");
    } catch {
      const msg = "The PDF report could not be generated. Try again.";
      setError(msg);
      toast("Report generation failed", "error", { description: msg });
    } finally {
      setGenerating(false);
    }
  }

  async function issueReport(attemptId: string) {
    setBusyAttempt(attemptId);
    setError("");
    try {
      await apiFetch("/api/v1/examiner/reports", {
        method: "POST",
        body: { attemptId },
      });
      router.refresh();
      toast("Official candidate report issued.", "success");
    } catch (err) {
      const msg = resolveApiErrorMessage(
        err,
        {
          not_published:
            "Publish the candidate result before issuing an official report.",
          report_revoked: "This report was revoked and cannot be reissued.",
        },
        "The report could not be issued. Try again.",
      );
      setError(msg);
      toast("Could not issue report", "error", { description: msg });
    } finally {
      setBusyAttempt(null);
    }
  }

  async function confirmRevokeReport() {
    if (!revokeTargetId) return;
    const targetId = revokeTargetId;
    setBusyReport(targetId);
    setError("");
    try {
      await apiFetch(`/api/v1/examiner/reports/${targetId}`, {
        method: "POST",
      });
      setRevokeTargetId(null);
      router.refresh();
      toast("Report revoked.", "info", {
        description: "Its public verification page now reflects the revoked status.",
      });
    } catch (err) {
      const msg = resolveApiErrorMessage(
        err,
        {},
        "The report could not be revoked. Try again.",
      );
      setError(msg);
      toast("Could not revoke report", "error", { description: msg });
    } finally {
      setBusyReport(null);
    }
  }

  async function copyVerificationToken(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      setCopiedToken(token);
      toast("Verification identifier copied", "info", { duration: 2200 });
      window.setTimeout(() => setCopiedToken(null), 2000);
    } catch {
      toast("Clipboard unavailable", "error");
    }
  }

  if (examinations.length === 0) {
    return (
      <div className="space-y-8">
        <PageHeading />
        <EmptyState
          description="Examination analytics and saved reports will appear here after you create an examination."
          icon={BarChart3}
          title="No examinations to report"
        />
      </div>
    );
  }

  return (
    <div className="space-y-10">
      <div className="space-y-6">
        <PageHeading />
        <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:items-end sm:justify-between">
          <label className="grid flex-1 gap-2 text-sm font-medium text-foreground sm:max-w-md">
            <span className="flex items-center gap-2">
              <span>Examination</span>
              {switchingExam ? (
                <Spinner className="text-xs text-primary" label="Loading…" size="xs" />
              ) : null}
            </span>
            <Select
              disabled={switchingExam}
              onChange={(event) => {
                const nextId = event.target.value;
                startSwitchTransition(() => {
                  router.push(`/examiner/reports?examinationId=${nextId}`);
                });
              }}
              value={selectedExaminationId ?? ""}
            >
              {examinations.map((examination) => (
                <option key={examination.id} value={examination.id}>
                  {examination.title}
                </option>
              ))}
            </Select>
          </label>
          <Button
            disabled={generating || !performance}
            loading={generating}
            loadingText="Generating PDF…"
            onClick={() => void generatePerformanceReport()}
            size="lg"
            type="button"
          >
            <ArrowDownToLine aria-hidden="true" className="size-4" />
            Generate PDF report
          </Button>
        </Card>
      </div>

      {error ? (
        <ErrorMessage onDismiss={() => setError("")} variant="banner">
          {error}
        </ErrorMessage>
      ) : null}

      {performance ? (
        <div
          className={`space-y-10 transition-opacity duration-200 ${
            switchingExam ? "opacity-60" : "opacity-100"
          }`}
        >
          <section
            aria-labelledby="selected-examination-title"
            className="space-y-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-muted-foreground sm:text-sm">
                  {formatDate(performance.opensAt)} –{" "}
                  {formatDate(performance.closesAt)} UTC
                </p>
                <h2
                  className="mt-1.5 break-words font-heading text-2xl font-semibold tracking-tight sm:text-3xl"
                  id="selected-examination-title"
                >
                  {performance.title}
                </h2>
              </div>
              <Badge variant="outline">
                <LockKeyhole aria-hidden="true" className="size-3.5" />
                Examiner-only data
              </Badge>
            </div>

            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Metric label="Enrolled candidates" value={performance.enrolledCount} />
              <Metric
                detail={`${formatPercentage(performance.participationRate)} participation`}
                label="Submitted attempts"
                value={performance.submittedCount}
              />
              <Metric
                detail={`Mean percentage · ${performance.finalizedCount} finalized results`}
                label="Average score"
                value={formatPercentage(performance.averagePercentage)}
              />
              <Metric
                detail={
                  performance.highestMarks === null
                    ? "No finalized scores"
                    : `${performance.highestMarks} marks`
                }
                label="Highest score"
                value={formatPercentage(performance.highestPercentage)}
              />
              <Metric
                detail={
                  performance.lowestMarks === null
                    ? "No finalized scores"
                    : `${performance.lowestMarks} marks`
                }
                label="Lowest score"
                value={formatPercentage(performance.lowestPercentage)}
              />
              <Metric
                detail="No passing threshold configured"
                label="Pass rate"
                value={
                  performance.passRate === null
                    ? "Not set"
                    : formatPercentage(performance.passRate)
                }
              />
            </dl>
          </section>

          <section className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(18rem,0.85fr)]">
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2.5">
                  <ChartNoAxesCombined
                    aria-hidden="true"
                    className="size-5 text-primary"
                  />
                  <CardTitle id="score-distribution-title">
                    Finalized score distribution
                  </CardTitle>
                </div>
                <CardDescription>
                  Percentage bands include finalized results only. Objective
                  correctness uses answered responses; written answers require
                  examiner grading.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {performance.scoreDistribution.map((band) => (
                  <div
                    className="grid grid-cols-[4rem_minmax(0,1fr)_2.25rem] items-center gap-3 text-sm"
                    key={band.label}
                  >
                    <span className="tabular-nums text-muted-foreground">
                      {band.label}
                    </span>
                    <AnimatedProgressBar
                      className="h-3"
                      label={`${band.count} results in ${band.label}`}
                      max={Math.max(1, performance.finalizedCount)}
                      value={band.count}
                    />
                    <span className="text-right font-medium tabular-nums">
                      {band.count}
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card className="border-primary/25 bg-primary-subtle/35">
              <CardHeader>
                <div className="flex items-center gap-2.5">
                  <ShieldCheck
                    aria-hidden="true"
                    className="size-5 text-primary"
                  />
                  <CardTitle>Result state</CardTitle>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-sm leading-6">
                <p className="font-semibold text-foreground">
                  {performance.reportStage === "PUBLISHED_RESULTS"
                    ? "All submitted results are finalized and published."
                    : "Internal examiner review"}
                </p>
                <p className="text-muted-foreground">
                  {performance.reportStage === "PUBLISHED_RESULTS"
                    ? "The report includes the published result state recorded at generation."
                    : "This view can include unpublished results and scores awaiting manual grading. It is not a candidate result report."}
                </p>
                <p className="text-muted-foreground">
                  Reports use persisted attempts. Incomplete evaluations do not
                  contribute to finalized score statistics.
                </p>
              </CardContent>
            </Card>
          </section>

          <section
            aria-labelledby="question-analytics-title"
            className="space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2
                className="font-heading text-2xl font-semibold tracking-tight"
                id="question-analytics-title"
              >
                Question response data
              </h2>
              <div className="flex items-center gap-2.5">
                <Badge variant="outline">
                  {questionAnalytics?.questions.length ?? 0} questions
                </Badge>
                {selectedExaminationId ? (
                  <Button asChild size="sm" variant="outline">
                    <Link
                      href={`/examiner/analytics?examinationId=${selectedExaminationId}`}
                    >
                      Open question analytics
                    </Link>
                  </Button>
                ) : null}
              </div>
            </div>
            {questionAnalytics?.questions.length ? (
              <div className="space-y-4">
                {questionAnalytics.questions.map((question, index) => {
                  const maxSelection = Math.max(
                    1,
                    ...question.options.map((option) => option.selectionCount),
                  );
                  return (
                    <Card
                      className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[minmax(0,0.85fr)_minmax(19rem,1.15fr)]"
                      key={`${question.id}-${question.type}`}
                    >
                      <div>
                        <p className="text-xs font-medium text-muted-foreground">
                          Question {index + 1} ·{" "}
                          {question.type.replaceAll("_", " ")} ·{" "}
                          {question.marks} marks
                        </p>
                        <h3 className="mt-2 line-clamp-3 text-base font-medium leading-6 text-foreground">
                          {question.prompt}
                        </h3>
                        <dl className="mt-4 grid grid-cols-3 gap-3 rounded-xl bg-surface-muted/45 p-3 text-sm">
                          <div>
                            <dt className="text-xs text-muted-foreground">
                              Responses
                            </dt>
                            <dd className="mt-1 font-semibold tabular-nums">
                              {question.responseCount}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-muted-foreground">
                              Unanswered
                            </dt>
                            <dd className="mt-1 font-semibold tabular-nums">
                              {question.unansweredCount}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-muted-foreground">
                              {question.correctRate === null
                                ? "Correct rate"
                                : "Correct"}
                            </dt>
                            <dd className="mt-1 font-semibold tabular-nums">
                              {question.correctRate === null
                                ? "—"
                                : formatPercentage(question.correctRate)}
                            </dd>
                          </div>
                        </dl>
                        {question.type === "WRITTEN" ? (
                          <p className="mt-3 text-xs text-muted-foreground">
                            Written responses require manual grading.
                          </p>
                        ) : null}
                      </div>

                      {question.options.length ? (
                        <div className="space-y-3">
                          {question.options.map((option) => (
                            <div className="space-y-1.5" key={option.id}>
                              <div className="flex justify-between gap-3 text-sm">
                                <span className="truncate text-foreground">
                                  {option.text}
                                </span>
                                <span className="shrink-0 font-medium tabular-nums text-muted-foreground">
                                  {option.selectionCount}
                                </span>
                              </div>
                              <AnimatedProgressBar
                                className="h-2"
                                max={maxSelection}
                                value={option.selectionCount}
                              />
                            </div>
                          ))}
                          <p className="text-xs text-muted-foreground">
                            Selection counts are based on submitted responses.
                          </p>
                        </div>
                      ) : (
                        <p className="self-center text-sm text-muted-foreground">
                          No objective answer options for this written question.
                        </p>
                      )}
                    </Card>
                  );
                })}
              </div>
            ) : (
              <EmptyState
                description="Question response data will appear when candidates submit attempts."
                icon={ChartNoAxesCombined}
                title="No question analytics yet"
              />
            )}
          </section>

          <section
            aria-labelledby="candidate-results-title"
            className="space-y-5"
          >
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2
                  className="font-heading text-2xl font-semibold tracking-tight"
                  id="candidate-results-title"
                >
                  Candidate performance
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Final scores appear only after grading is finalized.
                </p>
              </div>
              <Badge variant="outline">
                {selectedCandidates.length} submitted attempts
              </Badge>
            </div>

            {selectedCandidates.length ? (
              <Card className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                    <caption className="sr-only">
                      Candidate scores and publication state for{" "}
                      {performance.title}
                    </caption>
                    <thead>
                      <tr className="border-b border-border bg-surface-muted/45 text-xs uppercase tracking-wider text-muted-foreground">
                        <th className="px-5 py-3.5 text-left font-semibold" scope="col">
                          Candidate
                        </th>
                        <th className="px-4 py-3.5 text-left font-semibold" scope="col">
                          Result state
                        </th>
                        <th className="px-4 py-3.5 text-right font-semibold" scope="col">
                          Marks
                        </th>
                        <th className="px-4 py-3.5 text-right font-semibold" scope="col">
                          Score
                        </th>
                        <th className="px-5 py-3.5 text-right font-semibold" scope="col">
                          Report
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {selectedCandidates.map((result) => (
                        <tr
                          className="transition-colors hover:bg-surface-muted/35"
                          key={result.attemptId}
                        >
                          <td className="px-5 py-4">
                            <p className="max-w-64 truncate font-medium text-foreground">
                              {result.candidateEmail}
                            </p>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              Completed {formatDate(result.completedAt)} UTC
                            </p>
                          </td>
                          <td className="px-4 py-4">
                            <Badge
                              variant={evaluationVariant(
                                result.evaluationStatus,
                              )}
                            >
                              {evaluationLabel(result.evaluationStatus)}
                            </Badge>
                            {result.publishedAt ? (
                              <span className="mt-1 block text-xs text-muted-foreground">
                                Published {formatDate(result.publishedAt)} UTC
                              </span>
                            ) : null}
                          </td>
                          <td className="px-4 py-4 text-right tabular-nums">
                            <span className="font-medium text-foreground">
                              {result.totalMarks} / {result.maximumMarks}
                            </span>
                            {result.evaluationStatus !== "FINALIZED" ? (
                              <span className="mt-0.5 block text-xs text-muted-foreground">
                                {result.autoMarks} objective ·{" "}
                                {result.manualMarks} manual
                              </span>
                            ) : null}
                          </td>
                          <td className="px-4 py-4 text-right font-medium tabular-nums">
                            {result.evaluationStatus === "FINALIZED"
                              ? formatPercentage(
                                  Math.round(
                                    (result.totalMarks / result.maximumMarks) *
                                      1000,
                                  ) / 10,
                                )
                              : "Pending"}
                          </td>
                          <td className="px-5 py-4 text-right">
                            {result.issuedReport?.status === "VALID" ? (
                              <div className="flex items-center justify-end gap-2">
                                <Button asChild size="sm" variant="subtle">
                                  <a
                                    href={`/api/v1/examiner/reports/${result.issuedReport.id}/pdf`}
                                  >
                                    <ArrowDownToLine
                                      aria-hidden="true"
                                      className="size-3.5"
                                    />
                                    Download
                                  </a>
                                </Button>
                                <Button
                                  loading={busyReport === result.issuedReport.id}
                                  loadingText="Revoking…"
                                  onClick={() =>
                                    setRevokeTargetId(result.issuedReport!.id)
                                  }
                                  size="sm"
                                  type="button"
                                  variant="destructive"
                                >
                                  Revoke
                                </Button>
                              </div>
                            ) : result.issuedReport?.status === "REVOKED" ? (
                              <Badge variant="destructive">Revoked</Badge>
                            ) : result.publishedAt ? (
                              <Button
                                loading={busyAttempt === result.attemptId}
                                loadingText="Issuing…"
                                onClick={() => void issueReport(result.attemptId)}
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                Issue result PDF
                              </Button>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                Publish result first
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            ) : (
              <EmptyState
                description="No candidates have submitted an attempt for this examination yet."
                icon={FileText}
                title="No submitted attempts"
              />
            )}
          </section>

          <section aria-labelledby="report-history-title" className="space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <FileCheck2
                  aria-hidden="true"
                  className="size-5 text-primary"
                />
                <h2
                  className="font-heading text-2xl font-semibold tracking-tight"
                  id="report-history-title"
                >
                  Report history
                </h2>
              </div>
              <Badge variant="outline">{reports.length}</Badge>
            </div>
            {reports.length ? (
              <div className="space-y-3">
                {reports.map((report: PerformanceReport) => (
                  <Card
                    className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center"
                    key={report.id}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <FileText
                          aria-hidden="true"
                          className="size-4 text-primary"
                        />
                        <p className="font-medium text-foreground">
                          {report.reportStage === "PUBLISHED_RESULTS"
                            ? "Published results report"
                            : "Internal examiner report"}
                        </p>
                        <Badge
                          variant={
                            report.reportStage === "PUBLISHED_RESULTS"
                              ? "success"
                              : "neutral"
                          }
                        >
                          {report.reportStage === "PUBLISHED_RESULTS"
                            ? "Published"
                            : "Internal"}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
                        Generated {formatDate(report.generatedAt)} UTC by{" "}
                        {report.generatedByEmail}
                      </p>
                      <div className="mt-1.5 flex items-center gap-2">
                        <code className="max-w-xs truncate rounded bg-surface-muted px-2 py-0.5 font-mono text-xs text-muted-foreground sm:max-w-md">
                          {report.verificationToken}
                        </code>
                        <button
                          aria-label="Copy verification identifier"
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-muted hover:text-foreground"
                          onClick={() =>
                            void copyVerificationToken(report.verificationToken)
                          }
                          type="button"
                        >
                          {copiedToken === report.verificationToken ? (
                            <Check
                              aria-hidden="true"
                              className="size-3.5 text-success"
                            />
                          ) : (
                            <Copy aria-hidden="true" className="size-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Button asChild size="sm" variant="outline">
                        <Link href={`/verify/${report.verificationToken}`}>
                          <QrCode aria-hidden="true" className="size-4" />
                          Verify
                        </Link>
                      </Button>
                      <Button asChild size="sm">
                        <a
                          href={`/api/v1/examiner/reports/performance/${report.id}/pdf`}
                        >
                          <ArrowDownToLine
                            aria-hidden="true"
                            className="size-4"
                          />
                          Download PDF
                        </a>
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            ) : (
              <EmptyState
                description="Generated examination reports will be saved here with their verification references."
                icon={FileCheck2}
                title="No performance reports generated yet"
              />
            )}
          </section>
        </div>
      ) : null}

      <ConfirmDialog
        confirmLabel="Revoke report"
        destructive
        description="Revoking this report permanently updates its public verification status to revoked. The report cannot be reissued."
        onConfirm={() => void confirmRevokeReport()}
        onOpenChange={(open) => {
          if (!open) setRevokeTargetId(null);
        }}
        open={revokeTargetId !== null}
        pending={busyReport !== null}
        title="Revoke this official report?"
      />
    </div>
  );
}

function PageHeading() {
  return (
    <header className="border-b border-border pb-7">
      <p className="text-xs font-semibold uppercase tracking-wider text-primary">
        Examiner workspace
      </p>
      <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
        Reports and analytics
      </h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
        Review completed attempts, question responses, and finalized scores.
        Generate verifiable PDF reports from saved records.
      </p>
    </header>
  );
}

function Metric({
  detail,
  label,
  value,
}: {
  detail?: string;
  label: string;
  value: number | string;
}) {
  return (
    <Card className="p-5">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-2 font-heading text-3xl font-semibold tabular-nums text-foreground">
        {value}
      </dd>
      {detail ? (
        <dd className="mt-1 text-xs text-muted-foreground sm:text-sm">
          {detail}
        </dd>
      ) : null}
    </Card>
  );
}
