"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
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
import type {
  SandboxAttemptView,
  SandboxGradingSummary,
} from "@/lib/sandbox/types";

type SandboxQuestionGrading = SandboxGradingSummary["questions"][number];

type SyncState = "saved" | "pending" | "saving" | "failed";
type QuestionProgress = Pick<
  CandidateQuestion,
  "answer" | "markedForReview" | "revision"
> & {
  sync: SyncState;
};
type ProgressMap = Record<string, QuestionProgress>;
type QuestionStateUpdater = (
  questionId: string,
  change: (
    current: QuestionProgress,
  ) => Pick<QuestionProgress, "answer" | "markedForReview">,
) => void;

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

function computeRemainingMs(sandbox: SandboxAttemptView): number {
  return Math.max(
    0,
    Date.parse(sandbox.expiresAt) - Date.parse(sandbox.serverNow),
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

function getSaveLabel(progress: ProgressMap): string {
  const values = Object.values(progress);
  if (values.some((item) => item.sync === "failed")) return "Sandbox save failed";
  if (values.some((item) => item.sync === "saving")) return "Saving sandbox response…";
  if (values.some((item) => item.sync === "pending")) return "Pending sandbox save…";
  return "Sandbox responses saved";
}

function getNextMultiOptionIds(
  currentAnswer: AttemptAnswerValue | null,
  optionId: string,
  selected: boolean,
): string[] {
  const existing = currentAnswer?.kind === "multiple" ? currentAnswer.optionIds : [];
  return selected
    ? existing.filter((id) => id !== optionId)
    : [...existing, optionId];
}

function getOptionLabelClass(
  paddingClass: string,
  textClass: string,
  selected: boolean,
  isActive: boolean,
): string {
  const stateClass = selected
    ? "border-primary bg-primary/5"
    : "border-border hover:bg-surface-muted/60";
  const cursorClass = isActive ? "" : "cursor-default";
  return `flex min-h-14 cursor-pointer items-start gap-4 rounded-xl border px-4 ${paddingClass} ${textClass} leading-6 transition-colors focus-within:ring-2 focus-within:ring-ring ${stateClass} ${cursorClass}`;
}

function getNavButtonStyle(isCurrent: boolean, answered: boolean): string {
  if (isCurrent) return "border-primary bg-primary text-primary-foreground";
  if (answered) return "border-success/40 bg-success/10";
  return "border-border bg-background hover:bg-surface-muted";
}

function getResetDescription(
  randomizeQuestions: boolean,
  randomizeOptions: boolean,
): string {
  if (randomizeQuestions || randomizeOptions) {
    return "Fresh preview started with a newly randomized question snapshot.";
  }
  return "Fresh preview started with clean responses and timer.";
}

function clearTimers(timers: Map<string, ReturnType<typeof setTimeout>>): void {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
}

function scheduleDebouncedTimer(
  timers: Map<string, ReturnType<typeof setTimeout>>,
  questionId: string,
  callback: () => void,
): void {
  const previousTimer = timers.get(questionId);
  if (previousTimer) clearTimeout(previousTimer);
  timers.set(
    questionId,
    setTimeout(() => {
      callback();
      timers.delete(questionId);
    }, 250),
  );
}

function readScratchpad(sandboxId: string): string {
  try {
    return window.localStorage.getItem(`evalify:sandbox-scratchpad:${sandboxId}`) ?? "";
  } catch {
    return "";
  }
}

function writeScratchpad(sandboxId: string, value: string): void {
  try {
    window.localStorage.setItem(`evalify:sandbox-scratchpad:${sandboxId}`, value);
  } catch {
    // Ignore storage restrictions in sandbox preview.
  }
}

function updateMatchingRevision(
  progressRef: RefObject<ProgressMap>,
  replaceProgress: (next: ProgressMap) => void,
  questionId: string,
  revision: number,
  buildNext: (current: QuestionProgress) => QuestionProgress,
): boolean {
  const current = progressRef.current[questionId];
  if (current?.revision !== revision) return false;
  replaceProgress({
    ...progressRef.current,
    [questionId]: buildNext(current),
  });
  return true;
}

async function putSandboxAnswer(
  examinationId: string,
  questionId: string,
  value: QuestionProgress,
) {
  return apiFetch<{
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
}

function useSandboxScratchpad(sandboxId: string) {
  const [scratchpad, setScratchpad] = useState("");
  const [scratchpadOpen, setScratchpadOpen] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setScratchpad(readScratchpad(sandboxId));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [sandboxId]);

  const handleScratchpadChange = useCallback(
    (value: string) => {
      setScratchpad(value);
      writeScratchpad(sandboxId, value);
    },
    [sandboxId],
  );

  return {
    scratchpad,
    setScratchpad,
    scratchpadOpen,
    setScratchpadOpen,
    handleScratchpadChange,
  };
}

function useSandboxTimer(
  isActive: boolean,
  sandbox: SandboxAttemptView,
  setRemainingMs: (value: number) => void,
  onExpire: () => void,
) {
  useEffect(() => {
    if (!isActive) return;
    const initialRemaining = computeRemainingMs(sandbox);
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
        onExpire();
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [isActive, onExpire, sandbox, setRemainingMs]);
}

function useSandboxAnswerSync(
  examinationId: string,
  initialSandbox: SandboxAttemptView,
  isActive: boolean,
  setError: (message: string) => void,
) {
  const [progress, setProgress] = useState<ProgressMap>(() =>
    toProgressMap(initialSandbox),
  );
  const progressRef = useRef(progress);
  const dirtyRef = useRef(new Map<string, QuestionProgress>());
  const timersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const replaceProgress = useCallback((next: ProgressMap) => {
    progressRef.current = next;
    setProgress(next);
  }, []);

  const resetProgress = useCallback(
    (nextSandbox: SandboxAttemptView) => {
      clearTimers(timersRef.current);
      dirtyRef.current.clear();
      replaceProgress(toProgressMap(nextSandbox));
    },
    [replaceProgress],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => clearTimers(timers);
  }, []);

  const persistAnswer = useCallback(
    async (questionId: string, value: QuestionProgress) => {
      const currentDirty = dirtyRef.current.get(questionId);
      if (!isActive || currentDirty?.revision !== value.revision) {
        return isActive;
      }

      try {
        updateMatchingRevision(
          progressRef,
          replaceProgress,
          questionId,
          value.revision,
          (current) => ({ ...current, sync: "saving" }),
        );
        const result = await putSandboxAnswer(examinationId, questionId, value);
        const updated = updateMatchingRevision(
          progressRef,
          replaceProgress,
          questionId,
          value.revision,
          () => ({
            answer: result.answer.answer,
            markedForReview: result.answer.markedForReview,
            revision: result.answer.revision,
            sync: "saved",
          }),
        );
        if (updated) dirtyRef.current.delete(questionId);
        return true;
      } catch (err) {
        updateMatchingRevision(
          progressRef,
          replaceProgress,
          questionId,
          value.revision,
          (current) => ({ ...current, sync: "failed" }),
        );
        setError(
          resolveApiErrorMessage(
            err,
            { attempt_finalized: "This sandbox preview has already finished." },
            "Could not save sandbox answer. Try again or reset the sandbox.",
          ),
        );
        return false;
      }
    },
    [examinationId, isActive, replaceProgress, setError],
  );

  const changeQuestionState = useCallback<QuestionStateUpdater>(
    (questionId, change) => {
      const current = progressRef.current[questionId];
      if (!isActive || !current) return;
      const nextState: QuestionProgress = {
        ...current,
        ...change(current),
        revision: current.revision + 1,
        sync: "pending",
      };
      dirtyRef.current.set(questionId, nextState);
      replaceProgress({ ...progressRef.current, [questionId]: nextState });
      setError("");
      scheduleDebouncedTimer(timersRef.current, questionId, () => {
        void persistAnswer(questionId, nextState);
      });
    },
    [isActive, persistAnswer, replaceProgress, setError],
  );

  const flushPendingAnswers = useCallback(async () => {
    const pending = [...dirtyRef.current.entries()];
    await Promise.all(
      pending.map(([questionId, value]) => persistAnswer(questionId, value)),
    );
  }, [persistAnswer]);

  return { progress, resetProgress, changeQuestionState, flushPendingAnswers };
}

function useSandboxActions({
  examinationId,
  randomizeQuestions,
  randomizeOptions,
  applySandbox,
  flushPendingAnswers,
  onAfterReset,
  setError,
}: {
  examinationId: string;
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
  applySandbox: (nextSandbox: SandboxAttemptView) => void;
  flushPendingAnswers: () => Promise<void>;
  onAfterReset: () => void;
  setError: (message: string) => void;
}) {
  const toast = useToast();
  const [submitDialogOpen, setSubmitDialogOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resetting, setResetting] = useState(false);

  const submitSandbox = useCallback(
    async (flushPending: boolean) => {
      setSubmitting(true);
      setError("");
      try {
        if (flushPending) await flushPendingAnswers();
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
    [applySandbox, examinationId, flushPendingAnswers, setError, toast],
  );

  const resetSandbox = useCallback(async () => {
    setResetting(true);
    setError("");
    try {
      const result = await apiFetch<{ sandbox: SandboxAttemptView }>(
        `/api/v1/examiner/examinations/${examinationId}/sandbox`,
        { method: "POST", body: { reset: true } },
      );
      applySandbox(result.sandbox);
      onAfterReset();
      toast("Sandbox reset", "info", {
        description: getResetDescription(randomizeQuestions, randomizeOptions),
      });
    } catch (err) {
      const msg = resolveApiErrorMessage(
        err,
        { no_questions: "Assign at least one question before opening sandbox." },
        "Could not reset sandbox preview.",
      );
      setError(msg);
      toast("Reset failed", "error", { description: msg });
    } finally {
      setResetting(false);
    }
  }, [
    applySandbox,
    examinationId,
    onAfterReset,
    randomizeOptions,
    randomizeQuestions,
    setError,
    toast,
  ]);

  return {
    submitDialogOpen,
    setSubmitDialogOpen,
    submitting,
    resetting,
    submitSandbox,
    resetSandbox,
  };
}

function SandboxBanner({
  examinationId,
  resetting,
  submitting,
  onReset,
}: {
  examinationId: string;
  resetting: boolean;
  submitting: boolean;
  onReset: () => void;
}) {
  return (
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
            attempts are stored separately and never enter official submissions,
            monitoring, evaluations, reports, or question analytics.
          </p>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Button
          disabled={resetting || submitting}
          loading={resetting}
          loadingText="Resetting…"
          onClick={onReset}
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
  );
}

function SandboxHeader({
  examinationTitle,
  saveLabel,
  randomizeQuestions,
  randomizeOptions,
  isActive,
  status,
  remainingMs,
}: {
  examinationTitle: string;
  saveLabel: string;
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
  isActive: boolean;
  status: SandboxAttemptView["status"];
  remainingMs: number;
}) {
  const finishedLabel =
    status === "SUBMITTED" ? "Preview submitted" : "Preview expired";

  return (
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
            {isActive ? null : (
              <p className="text-sm font-semibold">{finishedLabel}</p>
            )}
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
  );
}

function SandboxGradingBadge({
  source,
  fullMarks,
}: {
  source: SandboxQuestionGrading["source"];
  fullMarks: boolean;
}) {
  if (source === "MANUAL") {
    return <Badge variant="warning">Manual grading</Badge>;
  }
  if (fullMarks) {
    return (
      <Badge variant="success">
        <CheckCircle2 aria-hidden="true" className="size-3.5" />
        Correct
      </Badge>
    );
  }
  return (
    <Badge variant="destructive">
      <XCircle aria-hidden="true" className="size-3.5" />
      Incorrect / unanswered
    </Badge>
  );
}

function SandboxGradingReviewItem({
  item,
  index,
}: {
  item: SandboxQuestionGrading;
  index: number;
}) {
  const fullMarks = item.source === "AUTO" && item.awardedMarks === item.marks;
  const showAnswerKey =
    item.source === "AUTO" && item.correctOptionTexts.length > 0;
  const showRubric = item.source === "MANUAL" && Boolean(item.rubric);
  const marksText =
    item.awardedMarks === null
      ? `Pending / ${item.marks}`
      : `${item.awardedMarks} / ${item.marks}`;

  return (
    <li className="rounded-xl border border-border bg-surface-muted/35 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">Q{index + 1}</Badge>
          <SandboxGradingBadge fullMarks={fullMarks} source={item.source} />
        </div>
        <span className="font-mono text-sm font-semibold tabular-nums">
          {marksText}
        </span>
      </div>
      <p className="mt-2.5 text-sm font-medium text-foreground">{item.prompt}</p>
      {showAnswerKey ? (
        <p className="mt-1.5 text-xs text-muted-foreground">
          Configured answer key:{" "}
          <strong className="font-medium text-foreground">
            {item.correctOptionTexts.join(", ")}
          </strong>
        </p>
      ) : null}
      {showRubric ? (
        <p className="mt-1.5 text-xs text-muted-foreground">
          Rubric: {item.rubric}
        </p>
      ) : null}
    </li>
  );
}

function SandboxGradingReview({
  summary,
  resetting,
  onReset,
}: {
  summary: SandboxGradingSummary;
  resetting: boolean;
  onReset: () => void;
}) {
  const writtenLabel =
    summary.writtenQuestionCount === 1 ? "question" : "questions";

  return (
    <Card className="border-primary/25 bg-card p-6 shadow-2xs sm:p-8">
      <div className="flex flex-col justify-between gap-4 border-b border-border pb-5 sm:flex-row sm:items-start">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
            <ShieldCheck aria-hidden="true" className="size-4" />
            Simulated grading review (not saved to official evaluations)
          </div>
          <h2 className="mt-2 font-heading text-2xl font-semibold tracking-tight">
            Objective score: {summary.autoMarks} / {summary.autoMaximumMarks}{" "}
            marks
          </h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {summary.writtenQuestionCount > 0
              ? `${summary.writtenQuestionCount} written ${writtenLabel} (${summary.manualMaximumMarks} marks) require manual examiner grading in real attempts.`
              : "All questions in this examination are objectively auto-graded."}
          </p>
        </div>
        <Button
          loading={resetting}
          loadingText="Starting…"
          onClick={onReset}
          type="button"
        >
          <RotateCcw aria-hidden="true" className="size-4" />
          Start fresh preview
        </Button>
      </div>

      <ol className="mt-5 space-y-3">
        {summary.questions.map((item, idx) => (
          <SandboxGradingReviewItem
            index={idx}
            item={item}
            key={item.questionId}
          />
        ))}
      </ol>
    </Card>
  );
}

function SingleChoiceInputs({
  question,
  progress,
  paddingClass,
  textClass,
  isActive,
  onChangeState,
}: {
  question: CandidateQuestion;
  progress: QuestionProgress;
  paddingClass: string;
  textClass: string;
  isActive: boolean;
  onChangeState: QuestionStateUpdater;
}) {
  return (
    <>
      {question.options.map((option, index) => {
        const selected =
          progress.answer?.kind === "single" &&
          progress.answer.optionId === option.id;
        return (
          <label
            className={getOptionLabelClass(
              paddingClass,
              textClass,
              selected,
              isActive,
            )}
            key={option.id}
          >
            <input
              checked={selected}
              className="mt-1 size-4 accent-primary"
              disabled={!isActive}
              name={`sandbox-${question.id}`}
              onChange={() =>
                onChangeState(question.id, (current) => ({
                  ...current,
                  answer: { kind: "single", optionId: option.id },
                }))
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
    </>
  );
}

function MultipleSelectInputs({
  question,
  progress,
  paddingClass,
  textClass,
  isActive,
  onChangeState,
}: {
  question: CandidateQuestion;
  progress: QuestionProgress;
  paddingClass: string;
  textClass: string;
  isActive: boolean;
  onChangeState: QuestionStateUpdater;
}) {
  return (
    <>
      {question.options.map((option, index) => {
        const selected =
          progress.answer?.kind === "multiple" &&
          progress.answer.optionIds.includes(option.id);
        return (
          <label
            className={getOptionLabelClass(
              paddingClass,
              textClass,
              selected,
              isActive,
            )}
            key={option.id}
          >
            <input
              checked={selected}
              className="mt-1 size-4 accent-primary"
              disabled={!isActive}
              onChange={() => {
                const nextIds = getNextMultiOptionIds(
                  progress.answer,
                  option.id,
                  selected,
                );
                onChangeState(question.id, (current) => ({
                  ...current,
                  answer: { kind: "multiple", optionIds: nextIds },
                }));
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
    </>
  );
}

function WrittenResponseInput({
  question,
  progress,
  preferences,
  textClass,
  isActive,
  onChangeState,
}: {
  question: CandidateQuestion;
  progress: QuestionProgress;
  preferences: WorkspacePreferences;
  textClass: string;
  isActive: boolean;
  onChangeState: QuestionStateUpdater;
}) {
  const heightClass =
    preferences.density === "compact" ? "min-h-40" : "min-h-52";
  const value = progress.answer?.kind === "written" ? progress.answer.text : "";

  return (
    <div>
      <label
        className="mb-2 block text-sm font-medium"
        htmlFor={`sandbox-answer-${question.id}`}
      >
        Simulated candidate response
      </label>
      <textarea
        className={`w-full resize-y rounded-xl border border-input bg-background px-4 py-3 leading-7 outline-none transition focus-visible:ring-2 focus-visible:ring-ring disabled:bg-surface-muted ${heightClass} ${textClass}`}
        disabled={!isActive}
        id={`sandbox-answer-${question.id}`}
        onChange={(event) =>
          onChangeState(question.id, (current) => ({
            ...current,
            answer: { kind: "written", text: event.target.value },
          }))
        }
        placeholder="Type a sample written response to test the workspace…"
        value={value}
      />
    </div>
  );
}

function SandboxQuestionInputs({
  question,
  progress,
  preferences,
  isActive,
  onChangeState,
}: {
  question: CandidateQuestion;
  progress: QuestionProgress;
  preferences: WorkspacePreferences;
  isActive: boolean;
  onChangeState: QuestionStateUpdater;
}) {
  const paddingClass = preferences.density === "compact" ? "py-3" : "py-4";
  const textClass = preferences.textSize === "large" ? "text-lg" : "text-base";

  if (question.type === "SINGLE_CHOICE") {
    return (
      <SingleChoiceInputs
        isActive={isActive}
        onChangeState={onChangeState}
        paddingClass={paddingClass}
        progress={progress}
        question={question}
        textClass={textClass}
      />
    );
  }

  if (question.type === "MULTIPLE_SELECT") {
    return (
      <MultipleSelectInputs
        isActive={isActive}
        onChangeState={onChangeState}
        paddingClass={paddingClass}
        progress={progress}
        question={question}
        textClass={textClass}
      />
    );
  }

  return (
    <WrittenResponseInput
      isActive={isActive}
      onChangeState={onChangeState}
      preferences={preferences}
      progress={progress}
      question={question}
      textClass={textClass}
    />
  );
}

function SandboxQuestionCard({
  question,
  progress,
  currentIndex,
  totalQuestions,
  preferences,
  isActive,
  onChangeState,
  onNavigate,
}: {
  question: CandidateQuestion;
  progress: QuestionProgress;
  currentIndex: number;
  totalQuestions: number;
  preferences: WorkspacePreferences;
  isActive: boolean;
  onChangeState: QuestionStateUpdater;
  onNavigate: (nextIndex: number) => void;
}) {
  return (
    <AnimatePresence initial={false} mode="wait">
      <motion.article
        animate={{ opacity: 1, y: 0 }}
        aria-labelledby={`sandbox-question-${question.id}`}
        className="rounded-2xl border border-border bg-card p-5 shadow-2xs sm:p-8"
        exit={{ opacity: 0, y: -4 }}
        initial={{ opacity: 0, y: 4 }}
        key={question.id}
        transition={{ duration: 0.14, ease: EVALIFY_EASE }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
          <div>
            <p className="text-sm font-medium text-muted-foreground">
              Question {currentIndex + 1} of {totalQuestions}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {questionTypeLabel(question)}
            </p>
          </div>
          <p className="rounded-full bg-surface-muted px-3 py-1.5 text-sm font-semibold">
            {question.marks} {question.marks === 1 ? "mark" : "marks"}
          </p>
        </div>

        <h2
          className={`mt-7 whitespace-pre-wrap font-heading font-semibold leading-8 tracking-tight ${
            preferences.textSize === "large"
              ? "text-2xl sm:text-3xl"
              : "text-xl sm:text-2xl"
          }`}
          id={`sandbox-question-${question.id}`}
        >
          {question.prompt}
        </h2>

        <div
          className={`mt-7 ${
            preferences.density === "compact" ? "space-y-2" : "space-y-3"
          }`}
        >
          <SandboxQuestionInputs
            isActive={isActive}
            onChangeState={onChangeState}
            preferences={preferences}
            progress={progress}
            question={question}
          />
        </div>

        <div className="mt-7 flex flex-col gap-4 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-between">
          <button
            aria-pressed={progress.markedForReview}
            className={`inline-flex min-h-11 items-center justify-center gap-2 self-start rounded-md border px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60 ${
              progress.markedForReview
                ? "border-warning/50 bg-warning/10 text-foreground"
                : "border-border hover:bg-surface-muted"
            }`}
            disabled={!isActive}
            onClick={() =>
              onChangeState(question.id, (current) => ({
                ...current,
                markedForReview: !current.markedForReview,
              }))
            }
            type="button"
          >
            <Flag aria-hidden="true" className="size-4" />
            {progress.markedForReview ? "Remove review mark" : "Mark for review"}
          </button>
          <div className="flex items-center justify-between gap-3">
            <Button
              disabled={currentIndex === 0}
              onClick={() => onNavigate(currentIndex - 1)}
              type="button"
              variant="outline"
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              Previous
            </Button>
            {currentIndex < totalQuestions - 1 ? (
              <Button
                onClick={() => onNavigate(currentIndex + 1)}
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
  );
}

function SandboxQuestionNavButton({
  index,
  state,
  isCurrent,
  onSelect,
}: {
  index: number;
  state: QuestionProgress | undefined;
  isCurrent: boolean;
  onSelect: () => void;
}) {
  const answered = hasAnswer(state?.answer ?? null);
  const markedForReview = Boolean(state?.markedForReview);
  const buttonStyle = getNavButtonStyle(isCurrent, answered);
  const answerText = answered ? "answered" : "unanswered";
  const reviewSuffix = markedForReview ? ", marked for review" : "";
  const dotBorder = isCurrent ? "border-primary" : "border-background";

  return (
    <button
      aria-current={isCurrent ? "step" : undefined}
      aria-label={`Sandbox question ${index + 1}, ${answerText}${reviewSuffix}`}
      className={`relative flex aspect-square min-h-11 items-center justify-center rounded-lg border text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${buttonStyle}`}
      onClick={onSelect}
      type="button"
    >
      {answered && !isCurrent ? (
        <Check aria-hidden="true" className="size-4" />
      ) : (
        index + 1
      )}
      {markedForReview ? (
        <span
          aria-hidden="true"
          className={`absolute -right-1 -top-1 size-3 rounded-full border-2 bg-warning ${dotBorder}`}
        />
      ) : null}
    </button>
  );
}

function SandboxPreferencesCard({
  preferences,
  onChangePreferences,
}: {
  preferences: WorkspacePreferences;
  onChangePreferences: (next: WorkspacePreferences) => void;
}) {
  return (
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
              onChangePreferences({
                ...preferences,
                textSize: event.target.value === "large" ? "large" : "standard",
              })
            }
            value={preferences.textSize}
          >
            <option value="standard">Standard</option>
            <option value="large">Larger</option>
          </select>
        </label>
        <label className="block text-sm font-medium" htmlFor="sandbox-density">
          Answer spacing
          <select
            className="mt-1.5 min-h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
            id="sandbox-density"
            onChange={(event) =>
              onChangePreferences({
                ...preferences,
                density:
                  event.target.value === "compact" ? "compact" : "comfortable",
              })
            }
            value={preferences.density}
          >
            <option value="comfortable">Comfortable</option>
            <option value="compact">Compact</option>
          </select>
        </label>
      </div>
    </section>
  );
}

function SandboxScratchpadCard({
  scratchpad,
  scratchpadOpen,
  isActive,
  onToggleScratchpad,
  onChangeScratchpad,
}: {
  scratchpad: string;
  scratchpadOpen: boolean;
  isActive: boolean;
  onToggleScratchpad: () => void;
  onChangeScratchpad: (value: string) => void;
}) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5 shadow-2xs">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <NotebookPen aria-hidden="true" className="size-4 text-primary" />
          <h2 className="font-heading text-lg font-semibold">Scratchpad</h2>
        </div>
        <button
          aria-expanded={scratchpadOpen}
          className="min-h-9 rounded-md px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-surface-muted hover:text-foreground"
          onClick={onToggleScratchpad}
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
          onChange={(event) => onChangeScratchpad(event.target.value)}
          placeholder="Test rough-work notes here…"
          value={scratchpad}
        />
      </AnimatedCollapse>
    </section>
  );
}

function SandboxSidebar({
  questions,
  progress,
  currentIndex,
  answeredCount,
  reviewCount,
  progressSummary,
  preferences,
  scratchpad,
  scratchpadOpen,
  isActive,
  onSelectIndex,
  onChangePreferences,
  onToggleScratchpad,
  onChangeScratchpad,
  onRequestSubmit,
}: {
  questions: CandidateQuestion[];
  progress: ProgressMap;
  currentIndex: number;
  answeredCount: number;
  reviewCount: number;
  progressSummary: string;
  preferences: WorkspacePreferences;
  scratchpad: string;
  scratchpadOpen: boolean;
  isActive: boolean;
  onSelectIndex: (index: number) => void;
  onChangePreferences: (next: WorkspacePreferences) => void;
  onToggleScratchpad: () => void;
  onChangeScratchpad: (value: string) => void;
  onRequestSubmit: () => void;
}) {
  return (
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
          {questions.map((question, index) => (
            <SandboxQuestionNavButton
              index={index}
              isCurrent={currentIndex === index}
              key={question.id}
              onSelect={() => onSelectIndex(index)}
              state={progress[question.id]}
            />
          ))}
        </div>
      </section>

      <SandboxPreferencesCard
        onChangePreferences={onChangePreferences}
        preferences={preferences}
      />

      <SandboxScratchpadCard
        isActive={isActive}
        onChangeScratchpad={onChangeScratchpad}
        onToggleScratchpad={onToggleScratchpad}
        scratchpad={scratchpad}
        scratchpadOpen={scratchpadOpen}
      />

      {isActive ? (
        <section className="rounded-2xl border border-border bg-card p-5 shadow-2xs">
          <h2 className="font-heading text-lg font-semibold">
            Finish sandbox preview
          </h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Submit to inspect simulated auto-grading scores and configured
            answer keys. No official records are created.
          </p>
          <Button className="mt-4 w-full" onClick={onRequestSubmit} type="button">
            Submit sandbox preview
            <ArrowRight aria-hidden="true" className="size-4" />
          </Button>
        </section>
      ) : null}
    </aside>
  );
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
  const [sandbox, setSandbox] = useState(initialSandbox);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [remainingMs, setRemainingMs] = useState(() =>
    computeRemainingMs(initialSandbox),
  );
  const [preferences, setPreferences] = useState<WorkspacePreferences>({
    density: "comfortable",
    textSize: "standard",
  });
  const [error, setError] = useState("");

  const isActive = sandbox.status === "IN_PROGRESS";
  const questions = sandbox.questions;
  const currentQuestion = questions[currentIndex];

  const {
    progress,
    resetProgress,
    changeQuestionState,
    flushPendingAnswers,
  } = useSandboxAnswerSync(examinationId, initialSandbox, isActive, setError);

  const {
    scratchpad,
    setScratchpad,
    scratchpadOpen,
    setScratchpadOpen,
    handleScratchpadChange,
  } = useSandboxScratchpad(sandbox.id);

  const applySandbox = useCallback(
    (nextSandbox: SandboxAttemptView) => {
      setSandbox(nextSandbox);
      resetProgress(nextSandbox);
      setRemainingMs(computeRemainingMs(nextSandbox));
      setError("");
    },
    [resetProgress],
  );

  const onAfterReset = useCallback(() => {
    setCurrentIndex(0);
    setScratchpad("");
  }, [setScratchpad]);

  const {
    submitDialogOpen,
    setSubmitDialogOpen,
    submitting,
    resetting,
    submitSandbox,
    resetSandbox,
  } = useSandboxActions({
    examinationId,
    randomizeQuestions,
    randomizeOptions,
    applySandbox,
    flushPendingAnswers,
    onAfterReset,
    setError,
  });

  const handleTimerExpire = useCallback(() => {
    void submitSandbox(false);
  }, [submitSandbox]);

  useSandboxTimer(isActive, sandbox, setRemainingMs, handleTimerExpire);

  const currentProgress = currentQuestion
    ? progress[currentQuestion.id]
    : undefined;
  const answeredCount = questions.filter((question) =>
    hasAnswer(progress[question.id]?.answer ?? null),
  ).length;
  const reviewCount = questions.filter(
    (question) => progress[question.id]?.markedForReview,
  ).length;
  const progressSummary = useMemo(
    () => `${answeredCount} of ${questions.length} answered`,
    [answeredCount, questions.length],
  );
  const saveLabel = getSaveLabel(progress);

  return (
    <section className="space-y-6">
      <SandboxBanner
        examinationId={examinationId}
        onReset={() => void resetSandbox()}
        resetting={resetting}
        submitting={submitting}
      />

      {error ? (
        <ErrorMessage onDismiss={() => setError("")} variant="banner">
          {error}
        </ErrorMessage>
      ) : null}

      <SandboxHeader
        examinationTitle={examinationTitle}
        isActive={isActive}
        randomizeOptions={randomizeOptions}
        randomizeQuestions={randomizeQuestions}
        remainingMs={remainingMs}
        saveLabel={saveLabel}
        status={sandbox.status}
      />

      {sandbox.gradingSummary ? (
        <SandboxGradingReview
          onReset={() => void resetSandbox()}
          resetting={resetting}
          summary={sandbox.gradingSummary}
        />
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
            <SandboxQuestionCard
              currentIndex={currentIndex}
              isActive={isActive}
              onChangeState={changeQuestionState}
              onNavigate={setCurrentIndex}
              preferences={preferences}
              progress={currentProgress}
              question={currentQuestion}
              totalQuestions={questions.length}
            />
          </div>

          <SandboxSidebar
            answeredCount={answeredCount}
            currentIndex={currentIndex}
            isActive={isActive}
            onChangePreferences={setPreferences}
            onChangeScratchpad={handleScratchpadChange}
            onRequestSubmit={() => setSubmitDialogOpen(true)}
            onSelectIndex={setCurrentIndex}
            onToggleScratchpad={() => setScratchpadOpen((open) => !open)}
            preferences={preferences}
            progress={progress}
            progressSummary={progressSummary}
            questions={questions}
            reviewCount={reviewCount}
            scratchpad={scratchpad}
            scratchpadOpen={scratchpadOpen}
          />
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
