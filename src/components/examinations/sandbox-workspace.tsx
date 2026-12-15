"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock3,
  Flag,
  FlaskConical,
  NotebookPen,
  RotateCcw,
  Settings2,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorMessage } from "@/components/ui/error-message";
import {
  AnimatedCollapse,
  AnimatedProgressBar,
  EVALIFY_EASE,
} from "@/components/ui/motion";
import { useToast } from "@/components/feedback-provider";
import { apiFetch, resolveApiErrorMessage } from "@/lib/http/client";
import type {
  AttemptAnswerValue,
  CandidateQuestion,
} from "@/lib/attempts/types";
import type { SandboxAttemptView } from "@/lib/sandbox/types";

type SyncState = "saved" | "pending" | "saving" | "failed";
type QuestionProgress = Pick<
  CandidateQuestion,
  "answer" | "markedForReview" | "revision"
> & {
  sync: SyncState;
};
type ProgressMap = Record<string, QuestionProgress>;

type WorkspacePreferences = {
  density: "comfortable" | "compact";
  textSize: "standard" | "large";
};

function toProgressMap(sandbox: SandboxAttemptView): ProgressMap {
  return Object.fromEntries(
    sandbox.questions.map((question) => [
      question.id,
      {
        answer: question.answer,
        markedForReview: question.markedForReview,
        revision: question.revision,
        sync: "saved" as const,
      },
    ]),
  );
}

function hasAnswer(answer: AttemptAnswerValue | null): boolean {
  if (!answer) return false;
  if (answer.kind === "written") return answer.text.trim().length > 0;
  if (answer.kind === "multiple") return answer.optionIds.length > 0;
  return true;
}

function formatTime(milliseconds: number): string {
  const totalSeconds = Math.ceil(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

function questionTypeLabel(question: CandidateQuestion): string {
  if (question.type === "SINGLE_CHOICE") return "Select one answer";
  if (question.type === "MULTIPLE_SELECT") return "Select all that apply";
  return "Written response";
}

export function SandboxWorkspace({
  examinationId,
  examinationTitle,
  initialSandbox,
  randomizeQuestions,
  randomizeOptions,
}: {
  examinationId: string;
  examinationTitle: string;
  initialSandbox: SandboxAttemptView;
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
}) {
  const toast = useToast();
  const [sandbox, setSandbox] = useState(initialSandbox);
  const [progress, setProgress] = useState<ProgressMap>(() =>
    toProgressMap(initialSandbox),
  );
  const progressRef = useRef(progress);
  const dirtyRef = useRef(new Map<string, QuestionProgress>());
  const timersRef = useRef(
    new Map<string, ReturnType<typeof setTimeout>>(),
  );
  const [currentIndex, setCurrentIndex] = useState(0);
  const [remainingMs, setRemainingMs] = useState(() =>
    Math.max(
      0,
      Date.parse(initialSandbox.expiresAt) -
        Date.parse(initialSandbox.serverNow),
    ),
  );
  const [preferences, setPreferences] = useState<WorkspacePreferences>({
    density: "comfortable",
    textSize: "standard",
  });
  const [scratchpad, setScratchpad] = useState("");
  const [scratchpadOpen, setScratchpadOpen] = useState(false);
  const [submitDialogOpen, setSubmitDialogOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState("");

  const isActive = sandbox.status === "IN_PROGRESS";
  const questions = sandbox.questions;
  const currentQuestion = questions[currentIndex];
  const currentProgress = currentQuestion
    ? progress[currentQuestion.id]
    : undefined;

  const answeredCount = questions.filter((question) =>
    hasAnswer(progress[question.id]?.answer ?? null),
  ).length;
  const reviewCount = questions.filter(
    (question) => progress[question.id]?.markedForReview,
  ).length;
  const hasSaving = Object.values(progress).some(
    (item) => item.sync === "saving",
  );
  const hasPending = Object.values(progress).some(
    (item) => item.sync === "pending",
  );
  const hasFailed = Object.values(progress).some(
    (item) => item.sync === "failed",
  );

  const replaceProgress = useCallback((next: ProgressMap) => {
    progressRef.current = next;
    setProgress(next);
  }, []);

  const applySandbox = useCallback(
    (nextSandbox: SandboxAttemptView) => {
      for (const timer of timersRef.current.values()) clearTimeout(timer);
      timersRef.current.clear();
      dirtyRef.current.clear();
      setSandbox(nextSandbox);
      replaceProgress(toProgressMap(nextSandbox));
      setRemainingMs(
        Math.max(
          0,
          Date.parse(nextSandbox.expiresAt) - Date.parse(nextSandbox.serverNow),
        ),
      );
      setError("");
    },
    [replaceProgress],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const saved = window.localStorage.getItem(
          `evalify:sandbox-scratchpad:${sandbox.id}`,
        );
        setScratchpad(saved ?? "");
      } catch {
        // Ignore storage restrictions in sandbox preview.
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [sandbox.id]);

  const persistAnswer = useCallback(
    async (questionId: string, value: QuestionProgress) => {
      if (!isActive) return false;
      const currentDirty = dirtyRef.current.get(questionId);
      if (!currentDirty || currentDirty.revision !== value.revision) return true;

      try {
        const savingProgress = progressRef.current[questionId];
        if (savingProgress?.revision === value.revision) {
          replaceProgress({
            ...progressRef.current,
            [questionId]: { ...savingProgress, sync: "saving" },
          });
        }

        const result = await apiFetch<{
          answer: {
            questionId: string;
            answer: AttemptAnswerValue | null;
            markedForReview: boolean;
            revision: number;
          };
        }>(
          `/api/v1/examiner/examinations/${examinationId}/sandbox/answers/${questionId}`,
          {
            method: "PUT",
            body: {
              revision: value.revision,
              answer: value.answer,
              markedForReview: value.markedForReview,
            },
          },
        );

        const latest = progressRef.current[questionId];
        if (latest?.revision === value.revision) {
          dirtyRef.current.delete(questionId);
          replaceProgress({
            ...progressRef.current,
            [questionId]: {
              answer: result.answer.answer,
              markedForReview: result.answer.markedForReview,
              revision: result.answer.revision,
              sync: "saved",
            },
          });
        }
        return true;
      } catch (err) {
        const latest = progressRef.current[questionId];
        if (latest?.revision === value.revision) {
          replaceProgress({
            ...progressRef.current,
            [questionId]: { ...latest, sync: "failed" },
          });
        }
        setError(
          resolveApiErrorMessage(
            err,
            {
              attempt_finalized: "This sandbox preview has already finished.",
            },
            "Could not save sandbox answer. Try again or reset the sandbox.",
          ),
        );
        return false;
      }
    },
    [examinationId, isActive, replaceProgress],
  );

  const changeQuestionState = useCallback(
    (
      questionId: string,
      change: (
        current: QuestionProgress,
      ) => Pick<QuestionProgress, "answer" | "markedForReview">,
    ) => {
      if (!isActive) return;
      const current = progressRef.current[questionId];
      if (!current) return;
      const nextState: QuestionProgress = {
        ...current,
        ...change(current),
        revision: current.revision + 1,
        sync: "pending",
      };
      dirtyRef.current.set(questionId, nextState);
      replaceProgress({
        ...progressRef.current,
        [questionId]: nextState,
      });
      setError("");

      const previousTimer = timersRef.current.get(questionId);
      if (previousTimer) clearTimeout(previousTimer);
      timersRef.current.set(
        questionId,
        setTimeout(() => {
          void persistAnswer(questionId, nextState);
          timersRef.current.delete(questionId);
        }, 250),
      );
    },
    [isActive, persistAnswer, replaceProgress],
  );

  const submitSandbox = useCallback(
    async (flushPending: boolean) => {
      setSubmitting(true);
      setError("");
      try {
        if (flushPending) {
          const pending = [...dirtyRef.current.entries()];
          await Promise.all(
            pending.map(([questionId, value]) =>
              persistAnswer(questionId, value),
            ),
          );
        }

        const result = await apiFetch<{ sandbox: SandboxAttemptView }>(
          `/api/v1/examiner/examinations/${examinationId}/sandbox/submit`,
          { method: "POST" },
        );
        applySandbox(result.sandbox);
        setSubmitDialogOpen(false);
        toast("Sandbox preview completed", "success", {
          description:
            "Simulated objective grading is shown below. Official data was not affected.",
        });
      } catch (err) {
        const msg = resolveApiErrorMessage(
          err,
          {},
          "Could not finish sandbox preview. Try again.",
        );
        setError(msg);
        toast("Sandbox submission failed", "error", { description: msg });
      } finally {
        setSubmitting(false);
      }
    },
    [applySandbox, examinationId, persistAnswer, toast],
  );

  const resetSandbox = useCallback(async () => {
    setResetting(true);
    setError("");
    try {
      const result = await apiFetch<{ sandbox: SandboxAttemptView }>(
        `/api/v1/examiner/examinations/${examinationId}/sandbox`,
        {
          method: "POST",
          body: { reset: true },
        },
      );
      applySandbox(result.sandbox);
      setCurrentIndex(0);
      setScratchpad("");
      toast("Sandbox reset", "info", {
        description:
          randomizeQuestions || randomizeOptions
            ? "Fresh preview started with a newly randomized question snapshot."
            : "Fresh preview started with clean responses and timer.",
      });
    } catch (err) {
      const msg = resolveApiErrorMessage(
        err,
        {
          no_questions: "Assign at least one question before opening sandbox.",
        },
        "Could not reset sandbox preview.",
      );
      setError(msg);
      toast("Reset failed", "error", { description: msg });
    } finally {
      setResetting(false);
    }
  }, [applySandbox, examinationId, randomizeOptions, randomizeQuestions, toast]);

  useEffect(() => {
    if (!isActive) return;
    const initialRemaining = Math.max(
      0,
      Date.parse(sandbox.expiresAt) - Date.parse(sandbox.serverNow),
    );
    const startedAt = performance.now();
    let expiredOnce = false;
    const timer = window.setInterval(() => {
      const remaining = Math.max(
        0,
        initialRemaining - (performance.now() - startedAt),
      );
      setRemainingMs(remaining);
      if (remaining === 0 && !expiredOnce) {
        expiredOnce = true;
        void submitSandbox(false);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [isActive, sandbox.expiresAt, sandbox.serverNow, submitSandbox]);

  const progressSummary = useMemo(
    () => `${answeredCount} of ${questions.length} answered`,
    [answeredCount, questions.length],
  );

  const saveLabel = hasFailed
    ? "Sandbox save failed"
    : hasSaving
      ? "Saving sandbox response…"
      : hasPending
        ? "Pending sandbox save…"
        : "Sandbox responses saved";

  return (
    <section className="space-y-6">
      <div
        className="flex flex-col gap-4 rounded-2xl border border-warning/40 bg-warning-subtle/80 px-5 py-4 shadow-2xs sm:flex-row sm:items-center sm:justify-between"
        role="status"
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-warning/15 text-warning">
            <FlaskConical aria-hidden="true" className="size-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-foreground">
                Examination sandbox preview
              </p>
              <Badge variant="warning">Isolated from official data</Badge>
            </div>
            <p className="mt-1 text-xs leading-5 text-muted-foreground sm:text-sm">
              You are experiencing this examination as a candidate. Sandbox
              attempts are stored separately and never enter official
              submissions, monitoring, evaluations, reports, or question
              analytics.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            disabled={resetting || submitting}
            loading={resetting}
            loadingText="Resetting…"
            onClick={() => void resetSandbox()}
            size="sm"
            type="button"
            variant="outline"
          >
            <RotateCcw aria-hidden="true" className="size-3.5" />
            Reset sandbox
          </Button>
          <Button asChild size="sm" variant="ghost">
            <Link href={`/examiner/examinations/${examinationId}`}>
              <ArrowLeft aria-hidden="true" className="size-3.5" />
              Back to setup
            </Link>
          </Button>
        </div>
      </div>

      {error ? (
        <ErrorMessage onDismiss={() => setError("")} variant="banner">
          {error}
        </ErrorMessage>
      ) : null}

      <header className="flex flex-col gap-5 border-b border-border pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Candidate view simulation
          </p>
          <h1 className="mt-1.5 break-words font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
            {examinationTitle}
          </h1>
          <p className="mt-2 text-xs text-muted-foreground sm:text-sm">
            {saveLabel}
            {randomizeQuestions ? " · Question order randomized" : ""}
            {randomizeOptions ? " · Option order randomized" : ""}
          </p>
        </div>
        <div className="flex items-center justify-between gap-5 rounded-2xl border border-border bg-card px-5 py-3.5 shadow-2xs sm:min-w-64">
          <div className="flex items-center gap-3">
            <Clock3
              aria-hidden="true"
              className="size-5 text-muted-foreground"
            />
            <div>
              <p className="text-xs text-muted-foreground">
                {isActive ? "Simulated timer" : "Sandbox status"}
              </p>
              {!isActive ? (
                <p className="text-sm font-semibold">
                  {sandbox.status === "SUBMITTED"
                    ? "Preview submitted"
                    : "Preview expired"}
                </p>
              ) : null}
            </div>
          </div>
          {isActive ? (
            <output
              aria-label={`Simulated time remaining ${formatTime(remainingMs)}`}
              className="font-mono text-2xl font-semibold tabular-nums text-foreground"
              role="timer"
            >
              {formatTime(remainingMs)}
            </output>
          ) : null}
        </div>
      </header>

      {sandbox.gradingSummary ? (
        <Card className="border-primary/25 bg-card p-6 shadow-2xs sm:p-8">
          <div className="flex flex-col justify-between gap-4 border-b border-border pb-5 sm:flex-row sm:items-start">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
                <ShieldCheck aria-hidden="true" className="size-4" />
                Simulated grading review (not saved to official evaluations)
              </div>
              <h2 className="mt-2 font-heading text-2xl font-semibold tracking-tight">
                Objective score: {sandbox.gradingSummary.autoMarks} /{" "}
                {sandbox.gradingSummary.autoMaximumMarks} marks
              </h2>
              <p className="mt-1.5 text-sm text-muted-foreground">
                {sandbox.gradingSummary.writtenQuestionCount > 0
                  ? `${sandbox.gradingSummary.writtenQuestionCount} written ${
                      sandbox.gradingSummary.writtenQuestionCount === 1
                        ? "question"
                        : "questions"
                    } (${sandbox.gradingSummary.manualMaximumMarks} marks) require manual examiner grading in real attempts.`
                  : "All questions in this examination are objectively auto-graded."}
              </p>
            </div>
            <Button
              loading={resetting}
              loadingText="Starting…"
              onClick={() => void resetSandbox()}
              type="button"
            >
              <RotateCcw aria-hidden="true" className="size-4" />
              Start fresh preview
            </Button>
          </div>

          <ol className="mt-5 space-y-3">
            {sandbox.gradingSummary.questions.map((item, idx) => {
              const fullMarks =
                item.source === "AUTO" && item.awardedMarks === item.marks;
              return (
                <li
                  className="rounded-xl border border-border bg-surface-muted/35 p-4"
                  key={item.questionId}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline">Q{idx + 1}</Badge>
                      <Badge
                        variant={
                          item.source === "MANUAL"
                            ? "warning"
                            : fullMarks
                              ? "success"
                              : "destructive"
                        }
                      >
                        {item.source === "MANUAL" ? (
                          "Manual grading"
                        ) : fullMarks ? (
                          <>
                            <CheckCircle2 aria-hidden="true" className="size-3.5" />
                            Correct
                          </>
                        ) : (
                          <>
                            <XCircle aria-hidden="true" className="size-3.5" />
                            Incorrect / unanswered
                          </>
                        )}
                      </Badge>
                    </div>
                    <span className="font-mono text-sm font-semibold tabular-nums">
                      {item.awardedMarks === null
                        ? `Pending / ${item.marks}`
                        : `${item.awardedMarks} / ${item.marks}`}
                    </span>
                  </div>
                  <p className="mt-2.5 text-sm font-medium text-foreground">
                    {item.prompt}
                  </p>
                  {item.source === "AUTO" && item.correctOptionTexts.length > 0 ? (
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      Configured answer key:{" "}
                      <strong className="font-medium text-foreground">
                        {item.correctOptionTexts.join(", ")}
                      </strong>
                    </p>
                  ) : null}
                  {item.source === "MANUAL" && item.rubric ? (
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      Rubric: {item.rubric}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </Card>
      ) : null}

      {sandbox.instructions ? (
        <details className="rounded-2xl border border-border bg-card px-5 py-4 shadow-2xs">
          <summary className="cursor-pointer text-sm font-medium">
            Examination instructions
          </summary>
          <p className="mt-3 whitespace-pre-wrap text-sm leading-7 text-muted-foreground">
            {sandbox.instructions}
          </p>
        </details>
      ) : null}

      {currentQuestion && currentProgress ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_310px]">
          <div className="min-w-0">
            <AnimatePresence initial={false} mode="wait">
              <motion.article
                animate={{ opacity: 1, y: 0 }}
                aria-labelledby={`sandbox-question-${currentQuestion.id}`}
                className="rounded-2xl border border-border bg-card p-5 shadow-2xs sm:p-8"
                exit={{ opacity: 0, y: -4 }}
                initial={{ opacity: 0, y: 4 }}
                key={currentQuestion.id}
                transition={{ duration: 0.14, ease: EVALIFY_EASE }}
              >
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
                  <div>
                    <p className="text-sm font-medium text-muted-foreground">
                      Question {currentIndex + 1} of {questions.length}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {questionTypeLabel(currentQuestion)}
                    </p>
                  </div>
                  <p className="rounded-full bg-surface-muted px-3 py-1.5 text-sm font-semibold">
                    {currentQuestion.marks}{" "}
                    {currentQuestion.marks === 1 ? "mark" : "marks"}
                  </p>
                </div>

                <h2
                  className={`mt-7 whitespace-pre-wrap font-heading font-semibold leading-8 tracking-tight ${
                    preferences.textSize === "large"
                      ? "text-2xl sm:text-3xl"
                      : "text-xl sm:text-2xl"
                  }`}
                  id={`sandbox-question-${currentQuestion.id}`}
                >
                  {currentQuestion.prompt}
                </h2>

                <div
                  className={`mt-7 ${
                    preferences.density === "compact"
                      ? "space-y-2"
                      : "space-y-3"
                  }`}
                >
                  {currentQuestion.type === "SINGLE_CHOICE" &&
                    currentQuestion.options.map((option, index) => {
                      const selected =
                        currentProgress.answer?.kind === "single" &&
                        currentProgress.answer.optionId === option.id;
                      return (
                        <label
                          className={`flex min-h-14 cursor-pointer items-start gap-4 rounded-xl border px-4 ${
                            preferences.density === "compact" ? "py-3" : "py-4"
                          } ${
                            preferences.textSize === "large"
                              ? "text-lg"
                              : "text-base"
                          } leading-6 transition-colors focus-within:ring-2 focus-within:ring-ring ${
                            selected
                              ? "border-primary bg-primary/5"
                              : "border-border hover:bg-surface-muted/60"
                          } ${!isActive ? "cursor-default" : ""}`}
                          key={option.id}
                        >
                          <input
                            checked={selected}
                            className="mt-1 size-4 accent-primary"
                            disabled={!isActive}
                            name={`sandbox-${currentQuestion.id}`}
                            onChange={() =>
                              changeQuestionState(
                                currentQuestion.id,
                                (current) => ({
                                  ...current,
                                  answer: {
                                    kind: "single",
                                    optionId: option.id,
                                  },
                                }),
                              )
                            }
                            type="radio"
                          />
                          <span className="font-medium text-muted-foreground">
                            {String.fromCharCode(65 + index)}
                          </span>
                          <span>{option.text}</span>
                        </label>
                      );
                    })}

                  {currentQuestion.type === "MULTIPLE_SELECT" &&
                    currentQuestion.options.map((option, index) => {
                      const selected =
                        currentProgress.answer?.kind === "multiple" &&
                        currentProgress.answer.optionIds.includes(option.id);
                      return (
                        <label
                          className={`flex min-h-14 cursor-pointer items-start gap-4 rounded-xl border px-4 ${
                            preferences.density === "compact" ? "py-3" : "py-4"
                          } ${
                            preferences.textSize === "large"
                              ? "text-lg"
                              : "text-base"
                          } leading-6 transition-colors focus-within:ring-2 focus-within:ring-ring ${
                            selected
                              ? "border-primary bg-primary/5"
                              : "border-border hover:bg-surface-muted/60"
                          } ${!isActive ? "cursor-default" : ""}`}
                          key={option.id}
                        >
                          <input
                            checked={selected}
                            className="mt-1 size-4 accent-primary"
                            disabled={!isActive}
                            onChange={() => {
                              const oldIds =
                                currentProgress.answer?.kind === "multiple"
                                  ? currentProgress.answer.optionIds
                                  : [];
                              const nextIds = selected
                                ? oldIds.filter((id) => id !== option.id)
                                : [...oldIds, option.id];
                              changeQuestionState(
                                currentQuestion.id,
                                (current) => ({
                                  ...current,
                                  answer: {
                                    kind: "multiple",
                                    optionIds: nextIds,
                                  },
                                }),
                              );
                            }}
                            type="checkbox"
                          />
                          <span className="font-medium text-muted-foreground">
                            {String.fromCharCode(65 + index)}
                          </span>
                          <span>{option.text}</span>
                        </label>
                      );
                    })}

                  {currentQuestion.type === "WRITTEN" && (
                    <div>
                      <label
                        className="mb-2 block text-sm font-medium"
                        htmlFor={`sandbox-answer-${currentQuestion.id}`}
                      >
                        Simulated candidate response
                      </label>
                      <textarea
                        className={`w-full resize-y rounded-xl border border-input bg-background px-4 py-3 leading-7 outline-none transition focus-visible:ring-2 focus-visible:ring-ring disabled:bg-surface-muted ${
                          preferences.density === "compact"
                            ? "min-h-40"
                            : "min-h-52"
                        } ${preferences.textSize === "large" ? "text-lg" : "text-base"}`}
                        disabled={!isActive}
                        id={`sandbox-answer-${currentQuestion.id}`}
                        onChange={(event) =>
                          changeQuestionState(
                            currentQuestion.id,
                            (current) => ({
                              ...current,
                              answer: {
                                kind: "written",
                                text: event.target.value,
                              },
                            }),
                          )
                        }
                        placeholder="Type a sample written response to test the workspace…"
                        value={
                          currentProgress.answer?.kind === "written"
                            ? currentProgress.answer.text
                            : ""
                        }
                      />
                    </div>
                  )}
                </div>

                <div className="mt-7 flex flex-col gap-4 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-between">
                  <button
                    aria-pressed={currentProgress.markedForReview}
                    className={`inline-flex min-h-11 items-center justify-center gap-2 self-start rounded-md border px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60 ${
                      currentProgress.markedForReview
                        ? "border-warning/50 bg-warning/10 text-foreground"
                        : "border-border hover:bg-surface-muted"
                    }`}
                    disabled={!isActive}
                    onClick={() =>
                      changeQuestionState(currentQuestion.id, (current) => ({
                        ...current,
                        markedForReview: !current.markedForReview,
                      }))
                    }
                    type="button"
                  >
                    <Flag aria-hidden="true" className="size-4" />
                    {currentProgress.markedForReview
                      ? "Remove review mark"
                      : "Mark for review"}
                  </button>
                  <div className="flex items-center justify-between gap-3">
                    <Button
                      disabled={currentIndex === 0}
                      onClick={() => setCurrentIndex((index) => index - 1)}
                      type="button"
                      variant="outline"
                    >
                      <ArrowLeft aria-hidden="true" className="size-4" />
                      Previous
                    </Button>
                    {currentIndex < questions.length - 1 ? (
                      <Button
                        onClick={() => setCurrentIndex((index) => index + 1)}
                        type="button"
                      >
                        Next
                        <ArrowRight aria-hidden="true" className="size-4" />
                      </Button>
                    ) : null}
                  </div>
                </div>
              </motion.article>
            </AnimatePresence>
          </div>

          <aside className="space-y-5">
            <section className="rounded-2xl border border-border bg-card p-5 shadow-2xs">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-heading text-lg font-semibold">
                    Question overview
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {progressSummary}
                  </p>
                </div>
                {reviewCount > 0 ? (
                  <span className="rounded-full border border-warning/30 bg-warning-subtle px-2.5 py-1 text-xs font-semibold text-warning">
                    {reviewCount} to review
                  </span>
                ) : null}
              </div>
              <AnimatedProgressBar
                className="mt-3.5 h-2"
                label={progressSummary}
                max={Math.max(1, questions.length)}
                value={answeredCount}
              />
              <div className="mt-5 grid grid-cols-5 gap-2">
                {questions.map((question, index) => {
                  const state = progress[question.id];
                  const answered = hasAnswer(state?.answer ?? null);
                  const isCurrent = currentIndex === index;
                  return (
                    <button
                      aria-current={isCurrent ? "step" : undefined}
                      aria-label={`Sandbox question ${index + 1}, ${
                        answered ? "answered" : "unanswered"
                      }${state?.markedForReview ? ", marked for review" : ""}`}
                      className={`relative flex aspect-square min-h-11 items-center justify-center rounded-lg border text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                        isCurrent
                          ? "border-primary bg-primary text-primary-foreground"
                          : answered
                            ? "border-success/40 bg-success/10"
                            : "border-border bg-background hover:bg-surface-muted"
                      }`}
                      key={question.id}
                      onClick={() => setCurrentIndex(index)}
                      type="button"
                    >
                      {answered && !isCurrent ? (
                        <Check aria-hidden="true" className="size-4" />
                      ) : (
                        index + 1
                      )}
                      {state?.markedForReview ? (
                        <span
                          aria-hidden="true"
                          className={`absolute -right-1 -top-1 size-3 rounded-full border-2 border-background bg-warning ${
                            isCurrent ? "border-primary" : ""
                          }`}
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="rounded-2xl border border-border bg-card p-5 shadow-2xs">
              <div className="flex items-center gap-2">
                <Settings2 aria-hidden="true" className="size-4 text-primary" />
                <h2 className="font-heading text-lg font-semibold">
                  Workspace preferences
                </h2>
              </div>
              <div className="mt-4 space-y-3">
                <label
                  className="block text-sm font-medium"
                  htmlFor="sandbox-text-size"
                >
                  Question text
                  <select
                    className="mt-1.5 min-h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                    id="sandbox-text-size"
                    onChange={(event) =>
                      setPreferences((current) => ({
                        ...current,
                        textSize:
                          event.target.value === "large" ? "large" : "standard",
                      }))
                    }
                    value={preferences.textSize}
                  >
                    <option value="standard">Standard</option>
                    <option value="large">Larger</option>
                  </select>
                </label>
                <label
                  className="block text-sm font-medium"
                  htmlFor="sandbox-density"
                >
                  Answer spacing
                  <select
                    className="mt-1.5 min-h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                    id="sandbox-density"
                    onChange={(event) =>
                      setPreferences((current) => ({
                        ...current,
                        density:
                          event.target.value === "compact"
                            ? "compact"
                            : "comfortable",
                      }))
                    }
                    value={preferences.density}
                  >
                    <option value="comfortable">Comfortable</option>
                    <option value="compact">Compact</option>
                  </select>
                </label>
              </div>
            </section>

            <section className="rounded-2xl border border-border bg-card p-5 shadow-2xs">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <NotebookPen
                    aria-hidden="true"
                    className="size-4 text-primary"
                  />
                  <h2 className="font-heading text-lg font-semibold">
                    Scratchpad
                  </h2>
                </div>
                <button
                  aria-expanded={scratchpadOpen}
                  className="min-h-9 rounded-md px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-surface-muted hover:text-foreground"
                  onClick={() => setScratchpadOpen((open) => !open)}
                  type="button"
                >
                  {scratchpadOpen ? "Hide" : "Show"}
                </button>
              </div>
              <AnimatedCollapse open={scratchpadOpen}>
                <label className="sr-only" htmlFor="sandbox-scratchpad">
                  Sandbox scratchpad notes
                </label>
                <textarea
                  className="mt-3 min-h-32 w-full resize-y rounded-xl border border-input bg-background px-3 py-2 text-sm leading-6 outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-ring/25"
                  disabled={!isActive}
                  id="sandbox-scratchpad"
                  onChange={(event) => {
                    const value = event.target.value;
                    setScratchpad(value);
                    try {
                      window.localStorage.setItem(
                        `evalify:sandbox-scratchpad:${sandbox.id}`,
                        value,
                      );
                    } catch {
                      // Ignore storage restrictions.
                    }
                  }}
                  placeholder="Test rough-work notes here…"
                  value={scratchpad}
                />
              </AnimatedCollapse>
            </section>

            {isActive ? (
              <section className="rounded-2xl border border-border bg-card p-5 shadow-2xs">
                <h2 className="font-heading text-lg font-semibold">
                  Finish sandbox preview
                </h2>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                  Submit to inspect simulated auto-grading scores and configured
                  answer keys. No official records are created.
                </p>
                <Button
                  className="mt-4 w-full"
                  onClick={() => setSubmitDialogOpen(true)}
                  type="button"
                >
                  Submit sandbox preview
                  <ArrowRight aria-hidden="true" className="size-4" />
                </Button>
              </section>
            ) : null}
          </aside>
        </div>
      ) : null}

      <ConfirmDialog
        confirmLabel="Submit sandbox preview"
        description={`You answered ${answeredCount} of ${questions.length} questions (${reviewCount} marked for review). Submitting computes a simulated grading preview without touching official attempts or statistics.`}
        onConfirm={() => void submitSandbox(true)}
        onOpenChange={setSubmitDialogOpen}
        open={submitDialogOpen}
        pending={submitting}
        title="Submit this sandbox preview?"
      />
    </section>
  );
}
