"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Filter,
  HelpCircle,
  Info,
  Layers,
  Lock,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorMessage } from "@/components/ui/error-message";
import { Select } from "@/components/ui/form-controls";
import { AnimatedProgressBar } from "@/components/ui/motion";
import { Spinner } from "@/components/ui/spinner";
import { apiFetch, resolveApiErrorMessage } from "@/lib/http/client";
import { cn } from "@/lib/utils";
import {
  MIN_SAMPLE_THRESHOLD,
  type ExaminationAnalyticsReport,
  type ExaminerAnalyticsExaminationSummary,
  type ObservedDifficultyBand,
  type QuestionAnalyticsDetailReport,
  type QuestionAnalyticsItem,
  type QuestionAnalyticsQuery,
  type QuestionAnalyticsSortBy,
  type QuestionDataStatus,
  type QuestionHighlightRef,
  type SortDirection,
} from "@/lib/analytics/types";
import { UNCATEGORIZED_FILTER_VALUE } from "@/lib/analytics/validation";

function formatTypeLabel(type: QuestionAnalyticsItem["type"]): string {
  switch (type) {
    case "SINGLE_CHOICE":
      return "Single-answer MCQ";
    case "MULTIPLE_SELECT":
      return "Multiple-select";
    case "WRITTEN":
      return "Written response";
  }
}

function formatTypeShort(type: QuestionAnalyticsItem["type"]): string {
  switch (type) {
    case "SINGLE_CHOICE":
      return "MCQ";
    case "MULTIPLE_SELECT":
      return "Multi-select";
    case "WRITTEN":
      return "Written";
  }
}

function formatDifficultyLabel(
  difficulty: QuestionAnalyticsItem["configuredDifficulty"],
): string {
  if (!difficulty) return "Not recorded";
  if (difficulty === "EASY") return "Easy";
  if (difficulty === "MEDIUM") return "Medium";
  return "Hard";
}

function configuredDifficultyVariant(
  difficulty: QuestionAnalyticsItem["configuredDifficulty"],
): "success" | "warning" | "destructive" | "neutral" {
  if (difficulty === "EASY") return "success";
  if (difficulty === "MEDIUM") return "warning";
  if (difficulty === "HARD") return "destructive";
  return "neutral";
}

function observedBandLabel(band: ObservedDifficultyBand | null): string | null {
  if (band === "EASIER") return "Easier for cohort";
  if (band === "MODERATE") return "Moderate for cohort";
  if (band === "HARDER") return "Harder for cohort";
  return null;
}

function observedBandVariant(
  band: ObservedDifficultyBand | null,
): "success" | "warning" | "destructive" | "neutral" {
  if (band === "EASIER") return "success";
  if (band === "MODERATE") return "warning";
  if (band === "HARDER") return "destructive";
  return "neutral";
}

function dataStatusMeta(status: QuestionDataStatus): {
  label: string;
  variant: "success" | "warning" | "neutral" | "outline";
} {
  switch (status) {
    case "SUFFICIENT":
      return { label: "Sufficient data", variant: "success" };
    case "LIMITED_DATA":
      return {
        label: `Limited data (n < ${MIN_SAMPLE_THRESHOLD})`,
        variant: "warning",
      };
    case "PENDING_GRADING":
      return { label: "Grading pending", variant: "warning" };
    case "NO_DATA":
      return { label: "No response data", variant: "neutral" };
  }
}

function formatPercent(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(1)}%`;
}

function formatDifficultyIndex(value: number | null): string {
  return value === null ? "—" : value.toFixed(3);
}

function formatAverageMarks(value: number | null, maxMarks: number): string {
  return value === null ? "—" : `${value.toFixed(2)} / ${maxMarks}`;
}

function formatUtcTimestamp(value: string): string {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value));
}

function buildFilterSearchParams(query: Required<QuestionAnalyticsQuery>): string {
  const params = new URLSearchParams();
  if (query.type !== "ALL") params.set("type", query.type);
  if (query.category !== "ALL") params.set("category", query.category);
  if (query.difficulty !== "ALL") params.set("difficulty", query.difficulty);
  if (query.dataStatus !== "ALL") params.set("dataStatus", query.dataStatus);
  if (query.sortBy !== "questionNumber") params.set("sortBy", query.sortBy);
  if (query.sortDir !== "asc") params.set("sortDir", query.sortDir);
  return params.toString();
}

export function QuestionAnalyticsWorkspace({
  examinations,
  initialAnalytics,
  selectedExaminationId,
  initialQuestionKey,
}: {
  examinations: ExaminerAnalyticsExaminationSummary[];
  initialAnalytics: ExaminationAnalyticsReport | null;
  selectedExaminationId: string | null;
  initialQuestionKey: string | null;
}) {
  const router = useRouter();
  const [switchingExam, startSwitchTransition] = useTransition();
  const [analytics, setAnalytics] = useState<ExaminationAnalyticsReport | null>(
    initialAnalytics,
  );
  const [filters, setFilters] = useState<Required<QuestionAnalyticsQuery>>(
    initialAnalytics?.appliedFilters ?? {
      type: "ALL",
      category: "ALL",
      difficulty: "ALL",
      dataStatus: "ALL",
      sortBy: "questionNumber",
      sortDir: "asc",
    },
  );
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState("");

  const [selectedQuestionKey, setSelectedQuestionKey] = useState<string | null>(
    initialQuestionKey,
  );
  const [questionDetail, setQuestionDetail] =
    useState<QuestionAnalyticsDetailReport | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState("");
  const detailPanelRef = useRef<HTMLElement | null>(null);
  const listRequestSeq = useRef(0);
  const detailRequestSeq = useRef(0);

  const fetchAnalytics = useCallback(
    async (
      examId: string,
      nextFilters: Required<QuestionAnalyticsQuery>,
    ) => {
      const requestId = ++listRequestSeq.current;
      setLoadingList(true);
      setListError("");
      try {
        const qs = buildFilterSearchParams(nextFilters);
        const url = `/api/v1/examiner/analytics/${examId}${qs ? `?${qs}` : ""}`;
        const data = await apiFetch<ExaminationAnalyticsReport>(url);
        if (requestId !== listRequestSeq.current) return;
        setAnalytics(data);
      } catch (err) {
        if (requestId !== listRequestSeq.current) return;
        setListError(
          resolveApiErrorMessage(
            err,
            {
              not_found: "This examination is no longer accessible.",
              forbidden: "You do not have permission to view these analytics.",
            },
            "Could not refresh question analytics. Try again.",
          ),
        );
      } finally {
        if (requestId === listRequestSeq.current) {
          setLoadingList(false);
        }
      }
    },
    [],
  );

  const fetchQuestionDetail = useCallback(
    async (examId: string, questionKey: string) => {
      const requestId = ++detailRequestSeq.current;
      setLoadingDetail(true);
      setDetailError("");
      try {
        const data = await apiFetch<QuestionAnalyticsDetailReport>(
          `/api/v1/examiner/analytics/${examId}/questions/${encodeURIComponent(questionKey)}`,
        );
        if (requestId !== detailRequestSeq.current) return;
        setQuestionDetail(data);
      } catch (err) {
        if (requestId !== detailRequestSeq.current) return;
        setDetailError(
          resolveApiErrorMessage(
            err,
            {
              question_not_found:
                "That question snapshot was not found in this examination.",
              not_found: "This examination is no longer accessible.",
            },
            "Could not load detailed response distribution.",
          ),
        );
      } finally {
        if (requestId === detailRequestSeq.current) {
          setLoadingDetail(false);
        }
      }
    },
    [],
  );

  const closeQuestionDetail = useCallback(() => {
    detailRequestSeq.current += 1;
    setSelectedQuestionKey(null);
    setQuestionDetail(null);
    setDetailError("");
    setLoadingDetail(false);
  }, []);

  // Close inspector on Escape
  useEffect(() => {
    if (!selectedQuestionKey) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeQuestionDetail();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeQuestionDetail, selectedQuestionKey]);

  function handleSelectExamination(nextExamId: string) {
    if (!nextExamId || nextExamId === selectedExaminationId) return;
    startSwitchTransition(() => {
      router.push(`/examiner/analytics?examinationId=${nextExamId}`);
    });
  }

  function updateFilters(patch: Partial<Required<QuestionAnalyticsQuery>>) {
    if (!selectedExaminationId) return;
    const nextFilters = { ...filters, ...patch };
    setFilters(nextFilters);
    void fetchAnalytics(selectedExaminationId, nextFilters);
  }

  function resetFilters() {
    if (!selectedExaminationId) return;
    const defaults: Required<QuestionAnalyticsQuery> = {
      type: "ALL",
      category: "ALL",
      difficulty: "ALL",
      dataStatus: "ALL",
      sortBy: "questionNumber",
      sortDir: "asc",
    };
    setFilters(defaults);
    void fetchAnalytics(selectedExaminationId, defaults);
  }

  function openQuestionDetail(snapshotKey: string) {
    setSelectedQuestionKey(snapshotKey);
    setQuestionDetail(null);
    setDetailError("");
    if (selectedExaminationId) {
      void fetchQuestionDetail(selectedExaminationId, snapshotKey);
    }
    requestAnimationFrame(() => {
      detailPanelRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    });
  }

  const hasActiveFilters =
    filters.type !== "ALL" ||
    filters.category !== "ALL" ||
    filters.difficulty !== "ALL" ||
    filters.dataStatus !== "ALL" ||
    filters.sortBy !== "questionNumber" ||
    filters.sortDir !== "asc";

  const visibleQuestions = analytics?.questions ?? [];
  const selectedIndex = selectedQuestionKey
    ? visibleQuestions.findIndex(
        (item) =>
          item.snapshotKey === selectedQuestionKey ||
          item.questionId === selectedQuestionKey,
      )
    : -1;

  const activeDetailQuestion =
    questionDetail?.question ??
    (selectedIndex >= 0 ? visibleQuestions[selectedIndex] : null);

  if (examinations.length === 0) {
    return (
      <div className="space-y-8">
        <PageHeading />
        <EmptyState
          action={
            <Button asChild>
              <Link href="/examiner/examinations/new">Create examination</Link>
            </Button>
          }
          description="Create an examination, assign questions, and collect submitted attempts to inspect question-level performance and answer distributions."
          icon={BarChart3}
          title="No examinations available for analytics"
        />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <PageHeading />

      {/* Examination selector + live refresh strip */}
      <section
        aria-label="Examination selector"
        className="rounded-2xl border border-border bg-card p-5 shadow-2xs sm:p-6"
      >
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
          <div>
            <label
              className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
              htmlFor="analytics-examination-selector"
            >
              Examination
            </label>
            <Select
              aria-label="Select examination for question analytics"
              className="mt-2"
              disabled={switchingExam}
              id="analytics-examination-selector"
              onChange={(event) => handleSelectExamination(event.target.value)}
              value={selectedExaminationId ?? ""}
            >
              {examinations.map((exam) => (
                <option key={exam.id} value={exam.id}>
                  {exam.title} · {exam.status} · {exam.eligibleAttemptCount}{" "}
                  eligible {exam.eligibleAttemptCount === 1 ? "attempt" : "attempts"}{" "}
                  ({exam.questionCount}{" "}
                  {exam.questionCount === 1 ? "question" : "questions"})
                </option>
              ))}
            </Select>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {selectedExaminationId ? (
              <>
                <Button
                  disabled={loadingList || switchingExam}
                  onClick={() => {
                    void fetchAnalytics(selectedExaminationId, filters);
                    if (selectedQuestionKey) {
                      void fetchQuestionDetail(
                        selectedExaminationId,
                        selectedQuestionKey,
                      );
                    }
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <RefreshCw
                    aria-hidden="true"
                    className={cn(
                      "size-4",
                      (loadingList || switchingExam) && "animate-spin",
                    )}
                  />
                  Refresh data
                </Button>
                <Button asChild size="sm" variant="subtle">
                  <Link
                    href={`/examiner/reports?examinationId=${selectedExaminationId}`}
                  >
                    Reports
                    <ArrowUpRight aria-hidden="true" className="size-3.5" />
                  </Link>
                </Button>
                <Button asChild size="sm" variant="ghost">
                  <Link href={`/examiner/examinations/${selectedExaminationId}`}>
                    Setup
                    <ArrowUpRight aria-hidden="true" className="size-3.5" />
                  </Link>
                </Button>
              </>
            ) : null}
          </div>
        </div>

        {/* Methodology & Safeguards Strip */}
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border/80 pt-4 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Info aria-hidden="true" className="size-3.5 text-primary" />
            <span>
              <strong className="font-medium text-foreground">Eligible scope:</strong>{" "}
              submitted &amp; auto-submitted attempts only (sandbox, in-progress, and
              not-started excluded)
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Lock aria-hidden="true" className="size-3.5 text-primary" />
            <span>
              <strong className="font-medium text-foreground">Snapshot-locked:</strong>{" "}
              historical question text &amp; keys preserved
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle aria-hidden="true" className="size-3.5 text-warning" />
            <span>
              Difficulty classifications require{" "}
              <strong className="font-medium text-foreground">
                n &ge; {MIN_SAMPLE_THRESHOLD}
              </strong>{" "}
              eligible/graded responses
            </span>
          </span>
        </div>
      </section>

      {listError ? <ErrorMessage>{listError}</ErrorMessage> : null}

      {switchingExam ? (
        <Card className="flex items-center justify-center gap-3 p-12 text-sm text-muted-foreground">
          <Spinner />
          <span>Loading examination analytics…</span>
        </Card>
      ) : analytics ? (
        <div className="space-y-8">
          {/* Section 1: Examination-level overview */}
          <section aria-labelledby="overview-heading" className="space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2
                  className="font-heading text-2xl font-semibold tracking-tight"
                  id="overview-heading"
                >
                  Examination overview
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {analytics.examination.title} · Computed{" "}
                  {formatUtcTimestamp(analytics.generatedAt)} UTC from live server
                  records.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{analytics.examination.status}</Badge>
                <Badge variant="primary">
                  {analytics.overview.eligibleAttemptCount} eligible{" "}
                  {analytics.overview.eligibleAttemptCount === 1
                    ? "attempt"
                    : "attempts"}
                </Badge>
              </div>
            </div>

            {/* Primary KPI Strip */}
            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <OverviewMetricCard
                detail={
                  analytics.overview.questionsWithoutResponses > 0
                    ? `${analytics.overview.questionsWithResponses} with responses · ${analytics.overview.questionsWithoutResponses} no data`
                    : `${analytics.overview.questionsWithResponses} with eligible responses`
                }
                label="Total questions"
                value={analytics.overview.totalQuestions}
              />
              <OverviewMetricCard
                detail={`${analytics.overview.submittedAttemptCount} submitted · ${analytics.overview.autoSubmittedAttemptCount} auto-submitted`}
                footnote={
                  analytics.overview.inProgressAttemptCount > 0 ||
                  analytics.overview.neverStartedCount > 0
                    ? `Excluded: ${analytics.overview.inProgressAttemptCount} in progress · ${analytics.overview.neverStartedCount} not started`
                    : `${analytics.overview.enrolledCount} enrolled`
                }
                label="Eligible attempts"
                value={analytics.overview.eligibleAttemptCount}
              />
              <OverviewMetricCard
                detail={
                  analytics.overview.averageMarksPerQuestion.includedQuestionCount > 0
                    ? `${analytics.overview.averageMarksPerQuestion.averagePercentageOfMax?.toFixed(1) ?? "—"}% of max across ${analytics.overview.averageMarksPerQuestion.includedQuestionCount} of ${analytics.overview.totalQuestions} questions`
                    : "No graded question data yet"
                }
                label="Avg marks per question"
                value={
                  analytics.overview.averageMarksPerQuestion.value !== null
                    ? analytics.overview.averageMarksPerQuestion.value.toFixed(2)
                    : "—"
                }
              />
              <OverviewMetricCard
                detail={
                  analytics.overview.questionsWithPendingGrading > 0
                    ? `${analytics.overview.questionsWithPendingGrading} written ${analytics.overview.questionsWithPendingGrading === 1 ? "question has" : "questions have"} ungraded responses`
                    : "All submitted written responses finalized"
                }
                footnote={
                  analytics.overview.questionsWithLimitedData > 0
                    ? `${analytics.overview.questionsWithLimitedData} with limited sample (n < ${MIN_SAMPLE_THRESHOLD})`
                    : undefined
                }
                label="Data & grading alerts"
                tone={
                  analytics.overview.questionsWithPendingGrading > 0 ||
                  analytics.overview.questionsWithLimitedData > 0
                    ? "warning"
                    : "neutral"
                }
                value={
                  analytics.overview.questionsWithPendingGrading +
                  analytics.overview.questionsWithLimitedData
                }
              />
            </dl>

            {/* Diagnostic Spotlights */}
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <SpotlightCard
                emptyText={
                  analytics.overview.eligibleAttemptCount === 0
                    ? "No eligible responses recorded yet."
                    : "No unanswered responses recorded."
                }
                formatValue={(item) =>
                  `${item.value.toFixed(1)}% (${item.count ?? 0}/${item.eligibleCount})`
                }
                items={analytics.overview.highestUnanswered}
                onSelect={openQuestionDetail}
                subtitle="Questions most frequently left blank"
                title="Highest unanswered"
                tone="warning"
              />
              <SpotlightCard
                emptyText={
                  analytics.overview.eligibleAttemptCount === 0
                    ? "No eligible responses recorded yet."
                    : "No incorrect objective answers recorded."
                }
                formatValue={(item) =>
                  `${item.value.toFixed(1)}% (${item.count ?? 0}/${item.eligibleCount})`
                }
                items={analytics.overview.highestIncorrect}
                onSelect={openQuestionDetail}
                subtitle="Objective items (excludes unanswered)"
                title="Highest incorrect"
                tone="destructive"
              />
              <SpotlightCard
                emptyText={
                  analytics.overview.insufficientSampleForDifficultyRanking
                    ? `Needs at least ${MIN_SAMPLE_THRESHOLD} eligible/graded responses per question to rank observed difficulty.`
                    : "No eligible graded items."
                }
                formatValue={(item) =>
                  `${item.type === "WRITTEN" ? "Pw" : "P"} = ${item.value.toFixed(3)}`
                }
                items={analytics.overview.hardestObserved}
                onSelect={openQuestionDetail}
                subtitle="Lowest observed P / Pw (n ≥ 5)"
                title="Hardest for cohort"
                tone="destructive"
              />
              <SpotlightCard
                emptyText={
                  analytics.overview.insufficientSampleForDifficultyRanking
                    ? `Needs at least ${MIN_SAMPLE_THRESHOLD} eligible/graded responses per question to rank observed difficulty.`
                    : "No eligible graded items."
                }
                formatValue={(item) =>
                  `${item.type === "WRITTEN" ? "Pw" : "P"} = ${item.value.toFixed(3)}`
                }
                items={analytics.overview.easiestObserved}
                onSelect={openQuestionDetail}
                subtitle="Highest observed P / Pw (n ≥ 5)"
                title="Easiest for cohort"
                tone="success"
              />
            </div>
          </section>

          {/* Section 2: Filter, Sort & Question Comparison Table */}
          <section
            aria-labelledby="question-comparison-heading"
            className="space-y-4"
          >
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2
                  className="font-heading text-2xl font-semibold tracking-tight"
                  id="question-comparison-heading"
                >
                  Question performance comparison
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Select any row to inspect full option distributions, frequent
                  incorrect sets, or written score bands.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {loadingList ? (
                  <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Spinner className="size-3.5" />
                    Updating…
                  </span>
                ) : null}
                <Badge variant="outline">
                  Showing {analytics.filteredQuestionCount} of{" "}
                  {analytics.totalQuestionCount} questions
                </Badge>
              </div>
            </div>

            {/* Filter & Sort Controls */}
            <Card className="p-4 sm:p-5">
              <div className="flex items-center justify-between gap-3 pb-3">
                <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <SlidersHorizontal aria-hidden="true" className="size-3.5" />
                  Filter &amp; sort
                </span>
                {hasActiveFilters ? (
                  <Button
                    onClick={resetFilters}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    <RotateCcw aria-hidden="true" className="size-3.5" />
                    Reset filters
                  </Button>
                ) : null}
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <div>
                  <label
                    className="block text-xs font-medium text-muted-foreground"
                    htmlFor="filter-question-type"
                  >
                    Question type
                  </label>
                  <Select
                    className="mt-1.5 min-h-10 text-sm"
                    id="filter-question-type"
                    onChange={(event) =>
                      updateFilters({
                        type: event.target
                          .value as Required<QuestionAnalyticsQuery>["type"],
                      })
                    }
                    value={filters.type}
                  >
                    <option value="ALL">All types</option>
                    <option value="SINGLE_CHOICE">Single-answer MCQ</option>
                    <option value="MULTIPLE_SELECT">Multiple-select</option>
                    <option value="WRITTEN">Written response</option>
                  </Select>
                </div>

                <div>
                  <label
                    className="block text-xs font-medium text-muted-foreground"
                    htmlFor="filter-category"
                  >
                    Category / topic
                  </label>
                  <Select
                    className="mt-1.5 min-h-10 text-sm"
                    id="filter-category"
                    onChange={(event) =>
                      updateFilters({ category: event.target.value })
                    }
                    value={filters.category}
                  >
                    <option value="ALL">All categories</option>
                    {analytics.facets.categories.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                    {analytics.facets.hasUncategorized ? (
                      <option value={UNCATEGORIZED_FILTER_VALUE}>
                        Uncategorized
                      </option>
                    ) : null}
                  </Select>
                </div>

                <div>
                  <label
                    className="block text-xs font-medium text-muted-foreground"
                    htmlFor="filter-difficulty"
                  >
                    Configured difficulty
                  </label>
                  <Select
                    className="mt-1.5 min-h-10 text-sm"
                    id="filter-difficulty"
                    onChange={(event) =>
                      updateFilters({
                        difficulty: event.target
                          .value as Required<QuestionAnalyticsQuery>["difficulty"],
                      })
                    }
                    value={filters.difficulty}
                  >
                    <option value="ALL">All difficulties</option>
                    <option value="EASY">Easy</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="HARD">Hard</option>
                  </Select>
                </div>

                <div>
                  <label
                    className="block text-xs font-medium text-muted-foreground"
                    htmlFor="filter-data-status"
                  >
                    Sample status
                  </label>
                  <Select
                    className="mt-1.5 min-h-10 text-sm"
                    id="filter-data-status"
                    onChange={(event) =>
                      updateFilters({
                        dataStatus: event.target
                          .value as Required<QuestionAnalyticsQuery>["dataStatus"],
                      })
                    }
                    value={filters.dataStatus}
                  >
                    <option value="ALL">All statuses</option>
                    <option value="SUFFICIENT">
                      Sufficient (n &ge; {MIN_SAMPLE_THRESHOLD})
                    </option>
                    <option value="LIMITED_DATA">
                      Limited data (n &lt; {MIN_SAMPLE_THRESHOLD})
                    </option>
                    <option value="PENDING_GRADING">Grading pending</option>
                    <option value="NO_DATA">No response data</option>
                  </Select>
                </div>

                <div>
                  <label
                    className="block text-xs font-medium text-muted-foreground"
                    htmlFor="sort-questions-by"
                  >
                    Sort by
                  </label>
                  <div className="mt-1.5 flex gap-1.5">
                    <Select
                      className="min-h-10 flex-1 text-sm"
                      id="sort-questions-by"
                      onChange={(event) =>
                        updateFilters({
                          sortBy: event.target.value as QuestionAnalyticsSortBy,
                        })
                      }
                      value={filters.sortBy}
                    >
                      <option value="questionNumber">Question #</option>
                      <option value="observedDifficulty">
                        Observed difficulty
                      </option>
                      <option value="correctRate">Correct rate</option>
                      <option value="incorrectRate">Incorrect rate</option>
                      <option value="unansweredRate">Unanswered rate</option>
                      <option value="averageMarks">Average marks</option>
                    </Select>
                    <Button
                      aria-label={
                        filters.sortDir === "asc"
                          ? "Sort ascending (click to switch to descending)"
                          : "Sort descending (click to switch to ascending)"
                      }
                      className="min-h-10 shrink-0 px-2.5"
                      onClick={() =>
                        updateFilters({
                          sortDir: (filters.sortDir === "asc"
                            ? "desc"
                            : "asc") as SortDirection,
                        })
                      }
                      size="sm"
                      title={
                        filters.sortDir === "asc" ? "Ascending" : "Descending"
                      }
                      type="button"
                      variant="outline"
                    >
                      {filters.sortDir === "asc" ? (
                        <ArrowUp aria-hidden="true" className="size-4" />
                      ) : (
                        <ArrowDown aria-hidden="true" className="size-4" />
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            </Card>

            {/* Question Table */}
            {visibleQuestions.length > 0 ? (
              <Card className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[960px] border-collapse text-left text-sm">
                    <caption className="sr-only">
                      Question-by-question analytics for{" "}
                      {analytics.examination.title}
                    </caption>
                    <thead>
                      <tr className="border-b border-border bg-surface-muted/45 text-xs uppercase tracking-wider text-muted-foreground">
                        <th
                          className="w-[28%] px-5 py-3.5 font-semibold"
                          scope="col"
                        >
                          Question
                        </th>
                        <th className="px-4 py-3.5 font-semibold" scope="col">
                          Sample &amp; status
                        </th>
                        <th className="px-4 py-3.5 font-semibold" scope="col">
                          Response rate
                        </th>
                        <th className="px-4 py-3.5 font-semibold" scope="col">
                          Correct / Incorrect
                        </th>
                        <th
                          className="w-[23%] px-4 py-3.5 font-semibold"
                          scope="col"
                        >
                          Configured vs. observed difficulty
                        </th>
                        <th
                          className="px-5 py-3.5 text-right font-semibold"
                          scope="col"
                        >
                          Avg marks
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {visibleQuestions.map((question) => {
                        const isSelected =
                          selectedQuestionKey === question.snapshotKey ||
                          selectedQuestionKey === question.questionId;
                        const statusMeta = dataStatusMeta(question.dataStatus);
                        const bandText = observedBandLabel(
                          question.observedDifficultyBand,
                        );

                        return (
                          <tr
                            aria-selected={isSelected}
                            className={cn(
                              "cursor-pointer transition-colors hover:bg-surface-muted/40 focus-within:bg-primary-subtle/35",
                              isSelected && "bg-primary-subtle/45",
                            )}
                            key={question.snapshotKey}
                            onClick={() =>
                              openQuestionDetail(question.snapshotKey)
                            }
                          >
                            <td className="px-5 py-4 align-top">
                              <div className="flex items-start gap-3">
                                <span className="mt-0.5 inline-flex h-6 min-w-7 shrink-0 items-center justify-center rounded-md border border-border bg-surface-muted/70 px-1.5 font-mono text-xs font-semibold tabular-nums text-foreground">
                                  Q{question.questionNumber}
                                </span>
                                <div className="min-w-0 space-y-1.5">
                                  <button
                                    className="line-clamp-2 text-left font-medium leading-5 text-foreground hover:text-primary focus-visible:outline-none focus-visible:underline"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      openQuestionDetail(question.snapshotKey);
                                    }}
                                    type="button"
                                  >
                                    {question.prompt}
                                  </button>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Badge variant="outline">
                                      {formatTypeShort(question.type)}
                                    </Badge>
                                    <span className="font-mono text-xs text-muted-foreground tabular-nums">
                                      {question.marks}{" "}
                                      {question.marks === 1 ? "mark" : "marks"}
                                    </span>
                                    {question.category ? (
                                      <Badge variant="neutral">
                                        {question.category}
                                      </Badge>
                                    ) : null}
                                    {question.isHistoricalSnapshot ? (
                                      <Badge variant="warning">
                                        Historical snapshot
                                      </Badge>
                                    ) : null}
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className="px-4 py-4 align-top">
                              <div className="space-y-1.5">
                                <p className="font-mono text-sm font-semibold tabular-nums text-foreground">
                                  n = {question.eligibleCount}
                                </p>
                                <Badge variant={statusMeta.variant}>
                                  {statusMeta.label}
                                </Badge>
                                {question.writtenGrading ? (
                                  <p className="text-xs text-muted-foreground tabular-nums">
                                    {question.writtenGrading.gradedCount} graded
                                    {" · "}
                                    {question.writtenGrading.ungradedCount}{" "}
                                    ungraded
                                  </p>
                                ) : null}
                              </div>
                            </td>

                            <td className="px-4 py-4 align-top">
                              {question.eligibleCount === 0 ? (
                                <span className="text-xs text-muted-foreground">
                                  No response data
                                </span>
                              ) : (
                                <div className="space-y-1.5">
                                  <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
                                    <span className="font-semibold text-foreground">
                                      {formatPercent(question.responseRate)}
                                    </span>
                                    <span className="text-muted-foreground">
                                      {question.answeredCount}/
                                      {question.eligibleCount}
                                    </span>
                                  </div>
                                  <AnimatedProgressBar
                                    className="h-1.5"
                                    label={`${question.answeredCount} answered of ${question.eligibleCount}`}
                                    max={Math.max(1, question.eligibleCount)}
                                    value={question.answeredCount}
                                  />
                                  <p className="text-xs text-muted-foreground tabular-nums">
                                    Unanswered: {question.unansweredCount} (
                                    {formatPercent(question.unansweredRate)})
                                  </p>
                                </div>
                              )}
                            </td>

                            <td className="px-4 py-4 align-top">
                              {question.eligibleCount === 0 ? (
                                <span className="text-xs text-muted-foreground">
                                  No response data
                                </span>
                              ) : question.type === "WRITTEN" ? (
                                <div className="space-y-1 text-xs">
                                  <p className="font-medium text-foreground">
                                    Manual grading
                                  </p>
                                  <p className="text-muted-foreground tabular-nums">
                                    {question.writtenGrading?.gradedCount ?? 0}{" "}
                                    finalized ·{" "}
                                    {question.writtenGrading?.ungradedCount ?? 0}{" "}
                                    pending
                                  </p>
                                </div>
                              ) : (
                                <div className="space-y-1 text-xs tabular-nums">
                                  <p className="font-medium text-success">
                                    Correct: {question.correctCount} (
                                    {formatPercent(question.correctRate)})
                                  </p>
                                  <p className="font-medium text-destructive">
                                    Incorrect: {question.incorrectCount} (
                                    {formatPercent(question.incorrectRate)})
                                  </p>
                                  <p className="text-muted-foreground">
                                    Unanswered kept separate
                                  </p>
                                </div>
                              )}
                            </td>

                            {/* Signature Visual Anchor: Configured vs Observed Difficulty */}
                            <td className="px-4 py-4 align-top">
                              <div className="space-y-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                                    Config:
                                  </span>
                                  <Badge
                                    variant={configuredDifficultyVariant(
                                      question.configuredDifficulty,
                                    )}
                                  >
                                    {formatDifficultyLabel(
                                      question.configuredDifficulty,
                                    )}
                                  </Badge>
                                </div>

                                <div className="space-y-1">
                                  <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                                    <span className="text-muted-foreground">
                                      Observed{" "}
                                      {question.type === "WRITTEN"
                                        ? "Pw"
                                        : "P"}
                                    </span>
                                    <span className="font-mono font-semibold text-foreground">
                                      {formatDifficultyIndex(
                                        question.observedDifficulty,
                                      )}
                                    </span>
                                  </div>
                                  <DifficultyMeter
                                    band={question.observedDifficultyBand}
                                    dataStatus={question.dataStatus}
                                    value={question.observedDifficulty}
                                  />
                                  <p className="text-[11px] text-muted-foreground">
                                    {bandText ? (
                                      <span className="font-medium text-foreground">
                                        {bandText}
                                      </span>
                                    ) : question.dataStatus === "NO_DATA" ? (
                                      "No response data"
                                    ) : question.dataStatus ===
                                      "PENDING_GRADING" ? (
                                      "Awaiting finalized written grading"
                                    ) : (
                                      `Unclassified (n=${question.effectiveSampleSize} < ${MIN_SAMPLE_THRESHOLD})`
                                    )}
                                  </p>
                                </div>
                              </div>
                            </td>

                            <td className="px-5 py-4 text-right align-top font-mono text-sm font-semibold tabular-nums text-foreground">
                              {formatAverageMarks(
                                question.averageMarks,
                                question.marks,
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            ) : (
              <EmptyState
                action={
                  hasActiveFilters ? (
                    <Button onClick={resetFilters} size="sm" variant="outline">
                      <RotateCcw aria-hidden="true" className="size-4" />
                      Clear filters
                    </Button>
                  ) : undefined
                }
                description={
                  hasActiveFilters
                    ? "No questions match the current filter criteria. Adjust or clear the filters to inspect other items."
                    : "This examination does not have any assigned questions or submitted attempt snapshots yet."
                }
                icon={Filter}
                title={
                  hasActiveFilters
                    ? "No matching questions"
                    : "No questions in this examination"
                }
              />
            )}
          </section>

          {/* Section 3: Detailed Question Inspector */}
          {selectedQuestionKey ? (
            <section
              aria-labelledby="question-detail-heading"
              className="scroll-mt-24"
              ref={detailPanelRef}
            >
              <Card className="border-primary/30 shadow-sm">
                <CardHeader className="border-b border-border/80 bg-surface-muted/30">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-primary">
                          Question detail &amp; answer distribution
                        </span>
                        {activeDetailQuestion?.isHistoricalSnapshot ? (
                          <Badge variant="warning">
                            Historical attempt snapshot
                          </Badge>
                        ) : null}
                      </div>
                      <CardTitle id="question-detail-heading">
                        {activeDetailQuestion
                          ? `Question ${activeDetailQuestion.questionNumber} · ${formatTypeLabel(activeDetailQuestion.type)}`
                          : "Loading question details…"}
                      </CardTitle>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {visibleQuestions.length > 1 && selectedIndex >= 0 ? (
                        <>
                          <Button
                            aria-label="Previous question"
                            disabled={selectedIndex <= 0}
                            onClick={() =>
                              openQuestionDetail(
                                visibleQuestions[selectedIndex - 1].snapshotKey,
                              )
                            }
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            <ChevronLeft
                              aria-hidden="true"
                              className="size-4"
                            />
                            Prev
                          </Button>
                          <Button
                            aria-label="Next question"
                            disabled={
                              selectedIndex >= visibleQuestions.length - 1
                            }
                            onClick={() =>
                              openQuestionDetail(
                                visibleQuestions[selectedIndex + 1].snapshotKey,
                              )
                            }
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            Next
                            <ChevronRight
                              aria-hidden="true"
                              className="size-4"
                            />
                          </Button>
                        </>
                      ) : null}
                      <Button
                        aria-label="Close question detail inspector"
                        onClick={closeQuestionDetail}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        <X aria-hidden="true" className="size-4" />
                        Close
                      </Button>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-6 pt-6">
                  {detailError ? <ErrorMessage>{detailError}</ErrorMessage> : null}

                  {loadingDetail && !activeDetailQuestion ? (
                    <div className="flex items-center justify-center gap-3 py-10 text-sm text-muted-foreground">
                      <Spinner />
                      <span>Loading response distribution…</span>
                    </div>
                  ) : activeDetailQuestion ? (
                    <QuestionDetailBody
                      loading={loadingDetail}
                      question={activeDetailQuestion}
                    />
                  ) : null}
                </CardContent>
              </Card>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function QuestionDetailBody({
  question,
  loading,
}: {
  question: QuestionAnalyticsItem;
  loading: boolean;
}) {
  const statusMeta = dataStatusMeta(question.dataStatus);
  const bandLabel = observedBandLabel(question.observedDifficultyBand);

  return (
    <div className={cn("space-y-6", loading && "opacity-75 transition-opacity")}>
      {/* Prompt + Snapshot Metadata */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(18rem,0.75fr)]">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{formatTypeLabel(question.type)}</Badge>
            <Badge variant="neutral">
              {question.marks} {question.marks === 1 ? "mark" : "marks"}
            </Badge>
            <Badge variant="neutral">
              {question.category || "Uncategorized"}
            </Badge>
            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
          </div>
          <p className="whitespace-pre-wrap text-base leading-7 text-foreground">
            {question.prompt}
          </p>
        </div>

        {/* Configured vs Observed Difficulty Card */}
        <div className="rounded-xl border border-border bg-surface-muted/35 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Difficulty comparison
            </span>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              n = {question.effectiveSampleSize}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 border-b border-border/70 pb-3">
            <div>
              <p className="text-xs text-muted-foreground">
                Configured (author)
              </p>
              <div className="mt-1.5">
                <Badge
                  variant={configuredDifficultyVariant(
                    question.configuredDifficulty,
                  )}
                >
                  {formatDifficultyLabel(question.configuredDifficulty)}
                </Badge>
              </div>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">
                Observed ({question.type === "WRITTEN" ? "Pw" : "P"})
              </p>
              <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">
                {formatDifficultyIndex(question.observedDifficulty)}
              </p>
            </div>
          </div>

          <DifficultyMeter
            band={question.observedDifficultyBand}
            dataStatus={question.dataStatus}
            value={question.observedDifficulty}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            {bandLabel ? (
              <Badge variant={observedBandVariant(question.observedDifficultyBand)}>
                {bandLabel}
              </Badge>
            ) : (
              <span className="font-medium text-warning">
                {question.dataStatus === "NO_DATA"
                  ? "No response data"
                  : question.dataStatus === "PENDING_GRADING"
                    ? "Grading pending"
                    : `Limited data (requires n ≥ ${MIN_SAMPLE_THRESHOLD})`}
              </span>
            )}
            <span className="text-muted-foreground">
              {question.type === "WRITTEN"
                ? "Higher Pw = higher avg score"
                : "Higher P = easier for cohort"}
            </span>
          </div>

          <p className="text-xs leading-5 text-muted-foreground">
            Descriptive cohort measure only. Configured difficulty is never
            overwritten by analytics.
          </p>
        </div>
      </div>

      {/* Quantitative Metrics Row */}
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <DetailMetric
          label="Eligible attempts"
          value={String(question.eligibleCount)}
        />
        <DetailMetric
          detail={formatPercent(question.responseRate)}
          label="Answered"
          value={String(question.answeredCount)}
        />
        <DetailMetric
          detail={formatPercent(question.unansweredRate)}
          label="Unanswered"
          value={String(question.unansweredCount)}
        />
        {question.type === "WRITTEN" ? (
          <>
            <DetailMetric
              label="Finalized graded"
              value={String(question.writtenGrading?.gradedCount ?? 0)}
            />
            <DetailMetric
              detail={
                (question.writtenGrading?.awaitingFinalizationCount ?? 0) > 0
                  ? `${question.writtenGrading?.awaitingFinalizationCount} awaiting finalization`
                  : undefined
              }
              label="Ungraded / pending"
              value={String(question.writtenGrading?.ungradedCount ?? 0)}
            />
          </>
        ) : (
          <>
            <DetailMetric
              detail={formatPercent(question.correctRate)}
              label="Correct"
              tone="success"
              value={String(question.correctCount ?? 0)}
            />
            <DetailMetric
              detail={formatPercent(question.incorrectRate)}
              label="Incorrect"
              tone="destructive"
              value={String(question.incorrectCount ?? 0)}
            />
          </>
        )}
        <DetailMetric
          detail={`max ${question.marks}`}
          label="Avg marks"
          value={
            question.averageMarks !== null
              ? question.averageMarks.toFixed(2)
              : "—"
          }
        />
      </dl>

      {/* Insufficient data / No data / Pending grading notices */}
      {question.dataStatus === "NO_DATA" ? (
        <div
          className="flex items-start gap-3 rounded-xl border border-border bg-surface-muted/40 p-4 text-sm"
          role="status"
        >
          <HelpCircle
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
          <div>
            <p className="font-medium text-foreground">
              No eligible response data yet
            </p>
            <p className="mt-1 text-muted-foreground">
              No officially submitted or auto-submitted attempts contain
              responses for this question. Metrics are left unset rather than
              displayed as 0%.
            </p>
          </div>
        </div>
      ) : question.dataStatus === "LIMITED_DATA" ? (
        <div
          className="flex items-start gap-3 rounded-xl border border-warning/35 bg-warning-subtle/50 p-4 text-sm"
          role="status"
        >
          <AlertTriangle
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-warning"
          />
          <div>
            <p className="font-medium text-foreground">
              Limited sample size (n = {question.effectiveSampleSize})
            </p>
            <p className="mt-1 text-muted-foreground">
              Fewer than {MIN_SAMPLE_THRESHOLD} eligible
              {question.type === "WRITTEN" ? " finalized graded" : ""} responses
              have been recorded. Raw counts and descriptive values are shown
              below without a difficulty classification band.
            </p>
          </div>
        </div>
      ) : null}

      {/* Type-specific Answer Distribution */}
      {question.distribution.kind === "SINGLE_CHOICE" ? (
        <SingleChoiceDistributionPanel distribution={question.distribution} />
      ) : question.distribution.kind === "MULTIPLE_SELECT" ? (
        <MultipleSelectDistributionPanel distribution={question.distribution} />
      ) : (
        <WrittenDistributionPanel
          distribution={question.distribution}
          maxMarks={question.marks}
        />
      )}
    </div>
  );
}

function SingleChoiceDistributionPanel({
  distribution,
}: {
  distribution: Extract<
    QuestionAnalyticsItem["distribution"],
    { kind: "SINGLE_CHOICE" }
  >;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-heading text-base font-semibold text-foreground">
          Single-answer MCQ option distribution
        </h3>
        <span className="font-mono text-xs text-muted-foreground">
          Denominator: {distribution.denominatorLabel}
        </span>
      </div>

      <div className="space-y-3">
        {distribution.options.map((option, index) => (
          <div
            className={cn(
              "rounded-xl border p-3.5",
              option.isCorrect
                ? "border-success/40 bg-success-subtle/35"
                : "border-border bg-card",
            )}
            key={option.id}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="flex min-w-0 items-center gap-2">
                <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-border bg-surface-muted font-mono text-xs font-semibold text-foreground">
                  {String.fromCharCode(65 + index)}
                </span>
                <span className="font-medium text-foreground">
                  {option.text}
                </span>
                {option.isCorrect ? (
                  <Badge variant="success">
                    <CheckCircle2 aria-hidden="true" className="size-3" />
                    Correct option
                  </Badge>
                ) : null}
              </div>
              <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-foreground">
                {option.count} / {distribution.denominator} (
                {formatPercent(option.percentage)})
              </span>
            </div>
            <AnimatedProgressBar
              className="mt-2.5 h-2"
              barClassName={option.isCorrect ? "bg-success" : "bg-primary/70"}
              label={`${option.text}: ${option.count} of ${distribution.denominator}`}
              max={Math.max(1, distribution.denominator)}
              value={option.count}
            />
          </div>
        ))}

        {/* Unanswered row */}
        <div className="rounded-xl border border-dashed border-border bg-surface-muted/30 p-3.5">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="font-medium text-muted-foreground">
              Unanswered (treated separately from incorrect options)
            </span>
            <span className="font-mono text-xs font-semibold tabular-nums text-muted-foreground">
              {distribution.unansweredCount} / {distribution.denominator} (
              {formatPercent(distribution.unansweredPercentage)})
            </span>
          </div>
          <AnimatedProgressBar
            className="mt-2 h-2"
            barClassName="bg-muted-foreground/60"
            label={`Unanswered: ${distribution.unansweredCount} of ${distribution.denominator}`}
            max={Math.max(1, distribution.denominator)}
            value={distribution.unansweredCount}
          />
        </div>
      </div>
    </div>
  );
}

function MultipleSelectDistributionPanel({
  distribution,
}: {
  distribution: Extract<
    QuestionAnalyticsItem["distribution"],
    { kind: "MULTIPLE_SELECT" }
  >;
}) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-heading text-base font-semibold text-foreground">
          Multiple-select exact-set breakdown
        </h3>
        <span className="font-mono text-xs text-muted-foreground">
          Denominator: {distribution.denominatorLabel}
        </span>
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border border-primary/25 bg-primary-subtle/30 p-3.5 text-xs leading-5 text-foreground">
        <Layers
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-primary"
        />
        <p>
          <strong>Exact-set grading applies:</strong> a submission is marked
          correct only when the entire selected set matches the required set.
          Individual option selection counts below show selection frequency
          across attempts and do not mean an option is correct independently.
        </p>
      </div>

      {/* Exact-set summary bars */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-success/35 bg-success-subtle/30 p-3.5">
          <p className="text-xs font-medium text-muted-foreground">
            Exact match (correct)
          </p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-success">
            {distribution.correctCount}{" "}
            <span className="text-xs font-normal text-muted-foreground">
              ({formatPercent(distribution.correctPercentage)})
            </span>
          </p>
        </div>
        <div className="rounded-xl border border-destructive/30 bg-destructive-subtle/25 p-3.5">
          <p className="text-xs font-medium text-muted-foreground">
            Incorrect set (answered)
          </p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-destructive">
            {distribution.incorrectCount}{" "}
            <span className="text-xs font-normal text-muted-foreground">
              ({formatPercent(distribution.incorrectPercentage)})
            </span>
          </p>
        </div>
        <div className="rounded-xl border border-border bg-surface-muted/35 p-3.5">
          <p className="text-xs font-medium text-muted-foreground">
            Unanswered (separate)
          </p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">
            {distribution.unansweredCount}{" "}
            <span className="text-xs font-normal text-muted-foreground">
              ({formatPercent(distribution.unansweredPercentage)})
            </span>
          </p>
        </div>
      </div>

      {/* Per-option selection frequencies */}
      <div className="space-y-2.5">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Option selection frequency (candidates may select multiple)
        </h4>
        {distribution.options.map((option, index) => (
          <div
            className="rounded-xl border border-border bg-card p-3.5"
            key={option.id}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="flex min-w-0 items-center gap-2">
                <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-border bg-surface-muted font-mono text-xs font-semibold text-foreground">
                  {String.fromCharCode(65 + index)}
                </span>
                <span className="font-medium text-foreground">
                  {option.text}
                </span>
                {option.inCorrectSet ? (
                  <Badge variant="primary">Part of required set</Badge>
                ) : (
                  <Badge variant="outline">Distractor</Badge>
                )}
              </div>
              <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-muted-foreground">
                Selected in {option.selectionCount} / {distribution.denominator}{" "}
                ({formatPercent(option.selectionPercentage)})
              </span>
            </div>
            <AnimatedProgressBar
              className="mt-2 h-2"
              barClassName={
                option.inCorrectSet ? "bg-primary" : "bg-muted-foreground/70"
              }
              label={`${option.text} selected in ${option.selectionCount} of ${distribution.denominator}`}
              max={Math.max(1, distribution.denominator)}
              value={option.selectionCount}
            />
          </div>
        ))}
      </div>

      {/* Frequent incorrect selection sets */}
      <div className="space-y-2.5">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Frequent incorrect selection combinations
        </h4>
        {distribution.frequentIncorrectSelections.length > 0 ? (
          <div className="divide-y divide-border rounded-xl border border-border bg-card">
            {distribution.frequentIncorrectSelections.map((combo) => (
              <div
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                key={combo.key}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  {combo.optionLabels.map((label, idx) => (
                    <Badge key={`${combo.key}-${idx}`} variant="neutral">
                      {label}
                    </Badge>
                  ))}
                </div>
                <span className="font-mono text-xs font-semibold tabular-nums text-muted-foreground">
                  {combo.count}{" "}
                  {combo.count === 1 ? "response" : "responses"} ·{" "}
                  {combo.percentageOfEligible.toFixed(1)}% of eligible (
                  {combo.percentageOfIncorrect.toFixed(1)}% of incorrect)
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-border bg-surface-muted/30 p-3.5 text-xs text-muted-foreground">
            No incorrect selection combinations recorded yet.
          </p>
        )}
      </div>
    </div>
  );
}

function WrittenDistributionPanel({
  distribution,
  maxMarks,
}: {
  distribution: Extract<
    QuestionAnalyticsItem["distribution"],
    { kind: "WRITTEN" }
  >;
  maxMarks: number;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-heading text-base font-semibold text-foreground">
          Written-response score distribution
        </h3>
        <span className="font-mono text-xs text-muted-foreground">
          Score denominator: {distribution.denominatorLabel}
        </span>
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border border-border bg-surface-muted/40 p-3.5 text-xs leading-5 text-muted-foreground">
        <BookOpen
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-primary"
        />
        <p>
          Score averages and Pw use{" "}
          <strong className="font-medium text-foreground">
            finalized examiner-awarded marks only
          </strong>
          . Ungraded responses ({distribution.ungradedCount}) are excluded from
          averages and never counted as zero. Candidate identities and
          individual written answers are intentionally omitted from aggregate
          analytics; review individual responses in the{" "}
          <Link
            className="font-medium text-primary underline-offset-4 hover:underline"
            href="/examiner/evaluations"
          >
            Evaluation queue
          </Link>
          .
        </p>
      </div>

      {distribution.ungradedCount > 0 ? (
        <div
          className="flex items-start gap-2.5 rounded-xl border border-warning/35 bg-warning-subtle/45 p-3.5 text-xs text-foreground"
          role="status"
        >
          <Clock3
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-warning"
          />
          <p>
            <strong>Written grading incomplete:</strong>{" "}
            {distribution.pendingGradingCount} awaiting manual marks
            {distribution.awaitingFinalizationCount > 0
              ? ` and ${distribution.awaitingFinalizationCount} marked in draft evaluations awaiting finalization`
              : ""}
            . Metrics will update automatically after evaluations are finalized.
          </p>
        </div>
      ) : null}

      {distribution.gradedCount > 0 ? (
        <div className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-3 text-xs tabular-nums">
            <span className="text-muted-foreground">
              Range:{" "}
              <strong className="font-mono text-foreground">
                {distribution.minAwardedMarks} – {distribution.maxAwardedMarks}
              </strong>{" "}
              / {maxMarks} marks
            </span>
            <span className="text-muted-foreground">
              Mean:{" "}
              <strong className="font-mono text-foreground">
                {distribution.averageMarks?.toFixed(2)} / {maxMarks}
              </strong>
            </span>
          </div>

          <div className="space-y-2.5">
            {distribution.scoreDistribution.map((bucket) => (
              <div
                className="grid grid-cols-[5.5rem_minmax(0,1fr)_5.5rem] items-center gap-3 text-xs tabular-nums"
                key={bucket.label}
              >
                <span className="font-mono font-medium text-foreground">
                  {bucket.label}
                </span>
                <AnimatedProgressBar
                  className="h-2.5"
                  barClassName="bg-primary"
                  label={`${bucket.count} graded responses scored ${bucket.label}`}
                  max={Math.max(1, distribution.gradedCount)}
                  value={bucket.count}
                />
                <span className="text-right font-mono text-muted-foreground">
                  {bucket.count} ({formatPercent(bucket.percentageOfGraded)})
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-2.5 rounded-xl border border-dashed border-border bg-surface-muted/30 p-4 text-sm text-muted-foreground">
          <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            No finalized written grades yet. Finalize manual evaluations to
            compute the score distribution and normalized average score (Pw).
          </span>
        </div>
      )}
    </div>
  );
}

function DifficultyMeter({
  value,
  band,
  dataStatus,
}: {
  value: number | null;
  band: ObservedDifficultyBand | null;
  dataStatus: QuestionDataStatus;
}) {
  const pct = value === null ? 0 : Math.max(0, Math.min(100, value * 100));
  const fillClass =
    dataStatus === "LIMITED_DATA"
      ? "bg-muted-foreground/65"
      : band === "EASIER"
        ? "bg-success"
        : band === "MODERATE"
          ? "bg-warning"
          : band === "HARDER"
            ? "bg-destructive"
            : "bg-primary";

  return (
    <div
      aria-label={
        value === null
          ? "Observed difficulty unavailable"
          : `Observed difficulty index ${value.toFixed(3)}`
      }
      className="relative h-2 w-full overflow-hidden rounded-full bg-surface-muted"
      role="meter"
      aria-valuemax={1}
      aria-valuemin={0}
      aria-valuenow={value ?? undefined}
    >
      {/* Reference tick marks at 0.40 and 0.75 */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-[40%] z-10 w-px bg-background/80"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-[75%] z-10 w-px bg-background/80"
      />
      {value !== null ? (
        <div
          className={cn(
            "h-full rounded-full transition-all duration-300",
            fillClass,
          )}
          style={{ width: `${pct}%` }}
        />
      ) : null}
    </div>
  );
}

function SpotlightCard({
  title,
  subtitle,
  items,
  emptyText,
  tone,
  formatValue,
  onSelect,
}: {
  title: string;
  subtitle: string;
  items: QuestionHighlightRef[];
  emptyText: string;
  tone: "success" | "warning" | "destructive";
  formatValue: (item: QuestionHighlightRef) => string;
  onSelect: (snapshotKey: string) => void;
}) {
  const accentClass =
    tone === "success"
      ? "text-success"
      : tone === "warning"
        ? "text-warning"
        : "text-destructive";

  return (
    <Card className="flex flex-col p-4">
      <div className="border-b border-border/70 pb-2.5">
        <h3 className="font-heading text-sm font-semibold text-foreground">
          {title}
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
      </div>
      {items.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {items.map((item) => (
            <li key={item.snapshotKey}>
              <button
                className="group flex w-full items-start justify-between gap-2 rounded-lg border border-transparent px-2 py-1.5 text-left text-xs transition-colors hover:border-border hover:bg-surface-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                onClick={() => onSelect(item.snapshotKey)}
                type="button"
              >
                <span className="min-w-0 flex-1">
                  <span className="font-mono font-semibold text-foreground">
                    Q{item.questionNumber}
                  </span>{" "}
                  <span className="line-clamp-1 text-muted-foreground group-hover:text-foreground">
                    {item.prompt}
                  </span>
                </span>
                <span
                  className={cn(
                    "shrink-0 font-mono font-semibold tabular-nums",
                    accentClass,
                  )}
                >
                  {formatValue(item)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          {emptyText}
        </p>
      )}
    </Card>
  );
}

function OverviewMetricCard({
  label,
  value,
  detail,
  footnote,
  tone = "neutral",
}: {
  label: string;
  value: number | string;
  detail: string;
  footnote?: string;
  tone?: "neutral" | "warning";
}) {
  return (
    <Card
      className={cn(
        "p-5",
        tone === "warning" && "border-warning/35 bg-warning-subtle/20",
      )}
    >
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-2 font-heading text-3xl font-semibold tabular-nums text-foreground">
        {value}
      </dd>
      <dd className="mt-1.5 text-xs text-muted-foreground">{detail}</dd>
      {footnote ? (
        <dd className="mt-1 text-[11px] text-muted-foreground/85">
          {footnote}
        </dd>
      ) : null}
    </Card>
  );
}

function DetailMetric({
  label,
  value,
  detail,
  tone = "neutral",
}: {
  label: string;
  value: string;
  detail?: string;
  tone?: "neutral" | "success" | "destructive";
}) {
  return (
    <div className="rounded-xl border border-border/80 bg-surface-muted/30 p-3">
      <dt className="text-[11px] font-medium text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "mt-1 font-mono text-lg font-semibold tabular-nums",
          tone === "success"
            ? "text-success"
            : tone === "destructive"
              ? "text-destructive"
              : "text-foreground",
        )}
      >
        {value}
      </dd>
      {detail ? (
        <dd className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
          {detail}
        </dd>
      ) : null}
    </div>
  );
}

function PageHeading() {
  return (
    <header className="border-b border-border pb-7">
      <p className="text-xs font-semibold uppercase tracking-wider text-primary">
        Examiner workspace · Item diagnostics
      </p>
      <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
        Question analytics
      </h1>
      <p className="mt-3 max-w-3xl text-sm leading-6 text-muted-foreground sm:text-base">
        Evaluate how candidates performed on individual questions using
        submitted attempt snapshots and finalized grading records. Compare
        configured difficulty against observed cohort performance and inspect
        answer distributions.
      </p>
    </header>
  );
}
