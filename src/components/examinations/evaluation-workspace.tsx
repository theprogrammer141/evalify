"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  LockKeyhole,
  Save,
  Send,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorMessage } from "@/components/ui/error-message";
import { Input, Textarea } from "@/components/ui/form-controls";
import { AnimatedProgressBar } from "@/components/ui/motion";
import { useToast } from "@/components/feedback-provider";
import {
  ApiClientError,
  apiFetch,
  resolveApiErrorMessage,
} from "@/lib/http/client";
import type { AttemptAnswerValue } from "@/lib/attempts/types";
import type { getExaminerEvaluation } from "@/lib/evaluations/service";

type Evaluation = Awaited<ReturnType<typeof getExaminerEvaluation>>;
type QuestionEvaluation = Evaluation["questions"][number];
type QuestionDraft = { awardedMarks: string; feedback: string };

const statusLabels: Record<Evaluation["status"], string> = {
  AUTO_GRADED: "Auto-graded",
  AWAITING_MANUAL: "Awaiting manual review",
  PARTIALLY_EVALUATED: "Partially evaluated",
  COMPLETED: "Ready to finalize",
  FINALIZED: "Finalized",
};

const statusVariants: Record<
  Evaluation["status"],
  "neutral" | "primary" | "success" | "warning"
> = {
  AUTO_GRADED: "primary",
  AWAITING_MANUAL: "warning",
  PARTIALLY_EVALUATED: "warning",
  COMPLETED: "primary",
  FINALIZED: "success",
};

function formatDate(value: string | null) {
  if (!value) return "Time unavailable";
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value));
}

function draftValues(questions: QuestionEvaluation[]) {
  const drafts: Record<string, QuestionDraft> = {};
  for (const question of questions) {
    drafts[question.id] = {
      awardedMarks:
        question.awardedMarks === null ? "" : String(question.awardedMarks),
      feedback: question.feedback,
    };
  }
  return drafts;
}

function responseText(
  answer: AttemptAnswerValue | null,
  question: QuestionEvaluation,
) {
  if (question.type === "WRITTEN") {
    if (answer?.kind !== "written" || !answer.text.trim()) {
      return "No written response was submitted.";
    }
    return answer.text;
  }
  if (!answer || answer.kind === "written") return "No answer was submitted.";

  const selectedIds =
    answer.kind === "single" ? [answer.optionId] : answer.optionIds;
  const selected = question.options
    .filter((option) => selectedIds.includes(option.id))
    .map((option) => option.text);
  return selected.length > 0 ? selected.join(", ") : "No answer was submitted.";
}

function actionLabel(action: Evaluation["history"][number]["action"]) {
  switch (action) {
    case "EVALUATION_CREATED":
      return "Automatic evaluation created";
    case "MARKS_UPDATED":
      return "Manual marks or feedback changed";
    case "FINALIZED":
      return "Evaluation finalized";
  }
}

function stateNumber(state: Record<string, unknown> | null, key: string) {
  return typeof state?.[key] === "number" ? state[key] : null;
}

export function EvaluationWorkspace({
  initialEvaluation,
}: {
  initialEvaluation: Evaluation;
}) {
  const [evaluation, setEvaluation] = useState(initialEvaluation);
  const [drafts, setDrafts] = useState(() =>
    draftValues(initialEvaluation.questions),
  );
  const [savingQuestion, setSavingQuestion] = useState<string | null>(null);
  const [finalizing, setFinalizing] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState("");
  const [confirmAction, setConfirmAction] = useState<
    "finalize" | "publish" | null
  >(null);
  const toast = useToast();

  const isFinalized = evaluation.status === "FINALIZED";
  const isPublished = evaluation.publishedAt !== null;
  const canFinalize =
    evaluation.status === "AUTO_GRADED" || evaluation.status === "COMPLETED";

  async function reloadEvaluation() {
    const result = await apiFetch<{ evaluation: Evaluation }>(
      `/api/v1/examiner/evaluations/${evaluation.attemptId}`,
      { cache: "no-store" },
    );
    setEvaluation(result.evaluation);
    setDrafts(draftValues(result.evaluation.questions));
  }

  async function saveGrade(question: QuestionEvaluation) {
    const draft = drafts[question.id];
    if (!draft || draft.awardedMarks.trim() === "") {
      const msg = "Enter an awarded mark before saving.";
      setError(msg);
      toast("Missing marks", "warning", { description: msg });
      return;
    }

    const numericMarks = Number(draft.awardedMarks);
    if (
      Number.isNaN(numericMarks) ||
      numericMarks < 0 ||
      numericMarks > question.marks
    ) {
      const msg = `Marks must be between 0 and ${question.marks}.`;
      setError(msg);
      toast("Invalid marks", "warning", { description: msg });
      return;
    }

    setSavingQuestion(question.id);
    setError("");
    try {
      const result = await apiFetch<{ evaluation: Evaluation }>(
        `/api/v1/examiner/evaluations/${evaluation.attemptId}`,
        {
          method: "PATCH",
          body: {
            questionId: question.id,
            expectedRevision: evaluation.revision,
            awardedMarks: numericMarks,
            feedback: draft.feedback,
          },
        },
      );

      setEvaluation(result.evaluation);
      setDrafts(draftValues(result.evaluation.questions));
      toast("Marks and feedback saved.", "success");
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "revision_conflict") {
        await reloadEvaluation().catch(() => undefined);
        const msg =
          "This evaluation changed elsewhere. The latest saved version is shown; review it before making another change.";
        setError(msg);
        toast("Evaluation refreshed", "warning", { description: msg });
      } else if (err instanceof ApiClientError && err.code === "finalized") {
        await reloadEvaluation().catch(() => undefined);
        const msg = "This evaluation has been finalized and can no longer change.";
        setError(msg);
        toast("Already finalized", "warning", { description: msg });
      } else {
        const msg = resolveApiErrorMessage(
          err,
          {
            invalid_marks: `Marks must be between 0 and ${question.marks}.`,
          },
          "The question evaluation could not be saved. Try again.",
        );
        setError(msg);
        toast("Save failed", "error", { description: msg });
      }
    } finally {
      setSavingQuestion(null);
    }
  }

  async function finalize() {
    setFinalizing(true);
    setError("");
    try {
      const result = await apiFetch<{ evaluation: Evaluation }>(
        `/api/v1/examiner/evaluations/${evaluation.attemptId}/finalize`,
        {
          method: "POST",
          body: { expectedRevision: evaluation.revision },
        },
      );
      setEvaluation(result.evaluation);
      setDrafts(draftValues(result.evaluation.questions));
      toast("Evaluation finalized. Marks and feedback are now locked.", "success");
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "revision_conflict") {
        await reloadEvaluation().catch(() => undefined);
        const msg =
          "This evaluation changed elsewhere. The latest saved version is shown; review it before finalizing.";
        setError(msg);
        toast("Evaluation refreshed", "warning", { description: msg });
      } else {
        const msg = resolveApiErrorMessage(
          err,
          {
            evaluation_incomplete:
              "Complete every written question before finalizing.",
          },
          "The evaluation could not be finalized. Try again.",
        );
        setError(msg);
        toast("Could not finalize", "error", { description: msg });
      }
    } finally {
      setFinalizing(false);
    }
  }

  async function publish() {
    setPublishing(true);
    setError("");
    try {
      const result = await apiFetch<{ evaluation: Evaluation }>(
        `/api/v1/examiner/evaluations/${evaluation.attemptId}/publish`,
        { method: "POST" },
      );
      setEvaluation(result.evaluation);
      toast(
        "Result published. The candidate can now view their published result, and you can issue an official PDF report.",
        "success",
      );
    } catch (err) {
      const msg = resolveApiErrorMessage(
        err,
        {
          not_finalized: "Finalize this evaluation before publishing the result.",
        },
        "The result could not be published. Try again.",
      );
      setError(msg);
      toast("Could not publish", "error", { description: msg });
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="space-y-8">
      <header className="rounded-2xl border border-border bg-card p-6 shadow-2xs sm:p-8">
        <Link
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
          href="/examiner/evaluations"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          Evaluation queue
        </Link>

        <div className="mt-5 flex flex-col justify-between gap-4 md:flex-row md:items-start">
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground">
              {evaluation.candidateEmail} · Submitted{" "}
              {formatDate(evaluation.submittedAt)} UTC
            </p>
            <h1 className="mt-1.5 break-words font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
              {evaluation.examTitle}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              dot={!isFinalized}
              variant={statusVariants[evaluation.status]}
            >
              {isFinalized ? (
                <LockKeyhole aria-hidden="true" className="size-3.5" />
              ) : null}
              {statusLabels[evaluation.status]}
            </Badge>
            {isPublished ? <Badge variant="success">Published</Badge> : null}
          </div>
        </div>

        <section
          aria-label="Score summary"
          className="mt-6 grid gap-3 border-t border-border pt-6 sm:grid-cols-3"
        >
          <div className="rounded-xl border border-border/70 bg-surface-muted/45 p-4">
            <p className="text-xs font-medium text-muted-foreground">
              Awarded so far
            </p>
            <p className="mt-1.5 font-heading text-3xl font-semibold tabular-nums">
              {evaluation.totalMarks}
              <span className="ml-1 text-base font-normal text-muted-foreground">
                / {evaluation.maximumMarks}
              </span>
            </p>
            <AnimatedProgressBar
              className="mt-3 h-1.5"
              label="Total awarded score"
              max={Math.max(1, evaluation.maximumMarks)}
              value={evaluation.totalMarks}
            />
          </div>
          <div className="rounded-xl border border-border/70 bg-surface-muted/45 p-4">
            <p className="text-xs font-medium text-muted-foreground">
              Automatic marks
            </p>
            <p className="mt-1.5 font-heading text-2xl font-semibold tabular-nums">
              {evaluation.autoMarks} / {evaluation.autoMaximumMarks}
            </p>
          </div>
          <div className="rounded-xl border border-border/70 bg-surface-muted/45 p-4">
            <p className="text-xs font-medium text-muted-foreground">
              Manual marks
            </p>
            <p className="mt-1.5 font-heading text-2xl font-semibold tabular-nums">
              {evaluation.manualMarks} / {evaluation.manualMaximumMarks}
            </p>
          </div>
        </section>
      </header>

      {error ? (
        <ErrorMessage onDismiss={() => setError("")} variant="banner">
          {error}
        </ErrorMessage>
      ) : null}

      {evaluation.instructions ? (
        <details className="group rounded-2xl border border-border bg-card px-5 py-4 shadow-2xs">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-foreground">
            <span>Examination instructions</span>
            <ChevronDown
              aria-hidden="true"
              className="size-4 text-muted-foreground transition-transform group-open:rotate-180"
            />
          </summary>
          <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
            {evaluation.instructions}
          </p>
        </details>
      ) : null}

      <section aria-labelledby="questions-heading" className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {evaluation.questions.length} questions
            </p>
            <h2
              className="mt-1 font-heading text-2xl font-semibold tracking-tight"
              id="questions-heading"
            >
              Submission and marking
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-success sm:text-sm">
            {isFinalized ? (
              <p className="inline-flex items-center gap-1.5">
                <Check aria-hidden="true" className="size-4" />
                Finalized {formatDate(evaluation.finalizedAt)} UTC
              </p>
            ) : null}
            {isPublished ? (
              <p className="inline-flex items-center gap-1.5">
                <Check aria-hidden="true" className="size-4" />
                Published {formatDate(evaluation.publishedAt)} UTC
              </p>
            ) : null}
          </div>
        </div>

        <ol className="space-y-4">
          {evaluation.questions.map((question, index) => {
            const draft = drafts[question.id];
            const manual = question.source === "MANUAL";
            return (
              <li key={question.id}>
                <Card className="p-5 sm:p-6">
                  <article className="grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(19rem,0.75fr)]">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline">Question {index + 1}</Badge>
                        <Badge variant="neutral">
                          {question.marks}{" "}
                          {question.marks === 1 ? "mark" : "marks"}
                        </Badge>
                        <Badge
                          variant={
                            manual
                              ? question.awardedMarks === null
                                ? "warning"
                                : "success"
                              : "primary"
                          }
                        >
                          {manual
                            ? question.awardedMarks === null
                              ? "Awaiting manual review"
                              : "Manually evaluated"
                            : "Automatically graded"}
                        </Badge>
                      </div>

                      <h3 className="mt-3 whitespace-pre-wrap font-heading text-lg font-semibold leading-7 text-foreground sm:text-xl">
                        {question.prompt}
                      </h3>

                      <div className="mt-4 rounded-xl border border-border/80 bg-surface-muted/40 p-4">
                        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Candidate response
                        </p>
                        <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground">
                          {responseText(question.answer, question)}
                        </p>
                      </div>

                      {!manual ? (
                        <p className="mt-4 text-sm text-muted-foreground">
                          Automatically awarded{" "}
                          <strong className="font-semibold text-foreground tabular-nums">
                            {question.awardedMarks} / {question.marks}
                          </strong>
                          . Objective answers use the published examination key.
                        </p>
                      ) : null}
                    </div>

                    {manual ? (
                      <div className="space-y-4 border-t border-border pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
                        {question.markingGuidelines ? (
                          <div className="rounded-xl border border-primary/20 bg-primary-subtle/60 px-4 py-3">
                            <p className="text-xs font-semibold uppercase tracking-wider text-primary">
                              Marking guidelines
                            </p>
                            <p className="mt-1.5 whitespace-pre-wrap text-sm leading-6 text-foreground/90">
                              {question.markingGuidelines}
                            </p>
                          </div>
                        ) : null}

                        <label className="block space-y-2 text-sm font-medium text-foreground">
                          <span>Awarded marks (0–{question.marks})</span>
                          <Input
                            className="tabular-nums"
                            disabled={isFinalized || savingQuestion !== null}
                            max={question.marks}
                            min={0}
                            onChange={(event) =>
                              setDrafts((current) => ({
                                ...current,
                                [question.id]: {
                                  ...current[question.id],
                                  awardedMarks: event.target.value,
                                },
                              }))
                            }
                            required
                            step={1}
                            type="number"
                            value={draft?.awardedMarks ?? ""}
                          />
                        </label>

                        <label className="block space-y-2 text-sm font-medium text-foreground">
                          <span>Feedback for this response</span>
                          <Textarea
                            className="min-h-24 resize-y"
                            disabled={isFinalized || savingQuestion !== null}
                            maxLength={8000}
                            onChange={(event) =>
                              setDrafts((current) => ({
                                ...current,
                                [question.id]: {
                                  ...current[question.id],
                                  feedback: event.target.value,
                                },
                              }))
                            }
                            placeholder="Optional examiner remarks…"
                            rows={3}
                            value={draft?.feedback ?? ""}
                          />
                        </label>

                        {question.gradedAt ? (
                          <p className="text-xs text-muted-foreground">
                            Last saved {formatDate(question.gradedAt)} UTC
                          </p>
                        ) : null}

                        <Button
                          className="w-full sm:w-auto"
                          disabled={
                            isFinalized ||
                            savingQuestion !== null ||
                            !draft?.awardedMarks
                          }
                          loading={savingQuestion === question.id}
                          loadingText="Saving…"
                          onClick={() => void saveGrade(question)}
                          type="button"
                          variant="outline"
                        >
                          <Save aria-hidden="true" className="size-4" />
                          Save marks and feedback
                        </Button>
                      </div>
                    ) : null}
                  </article>
                </Card>
              </li>
            );
          })}
        </ol>
      </section>

      <Card>
        <CardHeader>
          <CardTitle id="history-heading">Evaluation history</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="divide-y divide-border rounded-xl border border-border">
            {evaluation.history.map((entry) => {
              const beforeMarks = stateNumber(entry.beforeState, "awardedMarks");
              const afterMarks = stateNumber(entry.afterState, "awardedMarks");
              const changedFeedback =
                entry.beforeState?.feedback !== entry.afterState.feedback;
              const beforeFeedback =
                typeof entry.beforeState?.feedback === "string"
                  ? entry.beforeState.feedback
                  : "No feedback saved";
              const afterFeedback =
                typeof entry.afterState.feedback === "string"
                  ? entry.afterState.feedback
                  : "No feedback saved";
              const afterTotal = stateNumber(entry.afterState, "totalMarks");
              const questionNumber = entry.questionId
                ? evaluation.questions.findIndex(
                    (question) => question.id === entry.questionId,
                  ) + 1
                : null;
              return (
                <li
                  className="grid gap-2 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto]"
                  key={entry.id}
                >
                  <div>
                    <p className="text-sm font-semibold text-foreground">
                      {actionLabel(entry.action)}
                      {questionNumber ? ` · Question ${questionNumber}` : ""}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {entry.actorEmail}
                      {beforeMarks !== null && afterMarks !== null
                        ? ` · ${beforeMarks} → ${afterMarks} marks`
                        : ""}
                      {changedFeedback ? " · Feedback updated" : ""}
                      {typeof entry.afterState.status === "string"
                        ? ` · ${entry.afterState.status.replaceAll("_", " ").toLowerCase()}`
                        : ""}
                      {entry.action === "FINALIZED" && afterTotal !== null
                        ? ` · Final score ${afterTotal} / ${evaluation.maximumMarks}`
                        : ""}
                    </p>
                    {entry.action === "MARKS_UPDATED" ? (
                      <details className="mt-2 text-sm">
                        <summary className="w-fit cursor-pointer font-medium text-primary underline-offset-4 hover:underline">
                          View recorded change
                        </summary>
                        <div className="mt-2 grid gap-3 rounded-lg border border-border bg-surface-muted/40 p-3 sm:grid-cols-2">
                          <div>
                            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                              Before
                            </p>
                            <p className="mt-1 font-medium">
                              {beforeMarks === null
                                ? "Not evaluated"
                                : `${beforeMarks} marks`}
                            </p>
                            <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">
                              {beforeFeedback}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                              After
                            </p>
                            <p className="mt-1 font-medium">
                              {afterMarks === null
                                ? "Not evaluated"
                                : `${afterMarks} marks`}
                            </p>
                            <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">
                              {afterFeedback}
                            </p>
                          </div>
                        </div>
                      </details>
                    ) : null}
                  </div>
                  <time
                    className="text-xs text-muted-foreground"
                    dateTime={entry.createdAt}
                  >
                    {formatDate(entry.createdAt)} UTC
                  </time>
                </li>
              );
            })}
          </ol>
        </CardContent>
      </Card>

      <footer className="sticky bottom-4 z-20 flex flex-col gap-4 rounded-2xl border border-border bg-card/95 p-4 shadow-md backdrop-blur-md sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div aria-live="polite" className="text-sm text-muted-foreground">
          {!canFinalize && !isFinalized
            ? "Complete every manual review before finalizing this evaluation."
            : isFinalized && !isPublished
              ? "Evaluation is locked. Publish the result to enable official candidate reports."
              : isPublished
                ? "This evaluation is finalized and published."
                : "All questions are scored and ready to finalize."}
        </div>
        <div className="flex flex-col gap-2.5 sm:flex-row">
          {isPublished ? (
            <Button asChild variant="outline">
              <Link href="/examiner/reports">Open reports &amp; issue PDF</Link>
            </Button>
          ) : null}
          {isFinalized && !isPublished ? (
            <Button
              disabled={publishing}
              loading={publishing}
              loadingText="Publishing result…"
              onClick={() => setConfirmAction("publish")}
              type="button"
              variant="outline"
            >
              <Send aria-hidden="true" className="size-4" />
              Publish result
            </Button>
          ) : null}
          <Button
            disabled={!canFinalize || finalizing || savingQuestion !== null}
            loading={finalizing}
            loadingText="Finalizing…"
            onClick={() => setConfirmAction("finalize")}
            type="button"
          >
            {isFinalized ? (
              <>
                <LockKeyhole aria-hidden="true" className="size-4" />
                Evaluation finalized
              </>
            ) : (
              "Finalize evaluation"
            )}
          </Button>
        </div>
      </footer>

      <ConfirmDialog
        confirmLabel={
          confirmAction === "finalize" ? "Finalize evaluation" : "Publish result"
        }
        destructive={confirmAction === "finalize"}
        description={
          confirmAction === "finalize"
            ? "Finalizing locks marks and feedback so this evaluation can no longer be edited."
            : "Publishing makes this finalized result available to the candidate for official reporting."
        }
        onConfirm={() => {
          const action = confirmAction;
          setConfirmAction(null);
          if (action === "finalize") void finalize();
          if (action === "publish") void publish();
        }}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null);
        }}
        open={confirmAction !== null}
        pending={finalizing || publishing}
        title={
          confirmAction === "finalize"
            ? "Finalize this evaluation?"
            : "Publish this result?"
        }
      />
    </div>
  );
}
