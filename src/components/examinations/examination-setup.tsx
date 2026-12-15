"use client";

import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  Check,
  CirclePlus,
  Rocket,
  Search,
  Trash2,
} from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useToast } from "@/components/feedback-provider";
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
import { ErrorMessage } from "@/components/ui/error-message";
import { Input, Select, Textarea } from "@/components/ui/form-controls";
import { EVALIFY_EASE } from "@/components/ui/motion";
import {
  ApiClientError,
  apiFetch,
  resolveApiErrorMessage,
} from "@/lib/http/client";

type ExamSettings = {
  id: string;
  title: string;
  instructions: string;
  startsAt: Date | string;
  endsAt: Date | string;
  durationMinutes: number;
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
  status: "DRAFT" | "PUBLISHED" | "COMPLETED";
};

type QuestionOption = { id: string; text: string };
type Question = {
  id: string;
  sourceQuestionId?: string | null;
  prompt: string;
  category: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  type: "SINGLE_CHOICE" | "MULTIPLE_SELECT" | "WRITTEN_RESPONSE";
  marks: number;
  options: QuestionOption[];
  answerKey: string[];
};

type Assignment = Question & {
  position: number;
  marksInput: string;
};

type EnrolledCandidate = {
  id: string;
  email: string;
  enrolledAt: Date | string;
};

type CandidateMatch = { id: string; email: string };

function toUtcInput(value?: Date | string) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 16);
}

export function ExaminationSettingsForm({
  examination,
}: {
  examination?: ExamSettings;
}) {
  const router = useRouter();
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [title, setTitle] = useState(examination?.title ?? "");
  const [instructions, setInstructions] = useState(
    examination?.instructions ?? "",
  );
  const [startsAt, setStartsAt] = useState(toUtcInput(examination?.startsAt));
  const [endsAt, setEndsAt] = useState(toUtcInput(examination?.endsAt));
  const [durationMinutes, setDurationMinutes] = useState(
    String(examination?.durationMinutes ?? 60),
  );
  const [randomizeQuestions, setRandomizeQuestions] = useState(
    examination?.randomizeQuestions ?? false,
  );
  const [randomizeOptions, setRandomizeOptions] = useState(
    examination?.randomizeOptions ?? false,
  );
  const toast = useToast();

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");

    if (!startsAt || !endsAt) {
      const msg = "Enter both the availability start and end times.";
      setNotice(msg);
      toast("Missing schedule", "warning", { description: msg });
      return;
    }

    const startDate = new Date(`${startsAt}:00Z`);
    const endDate = new Date(`${endsAt}:00Z`);
    if (
      Number.isNaN(startDate.getTime()) ||
      Number.isNaN(endDate.getTime()) ||
      endDate <= startDate
    ) {
      const msg = "The end time must be after the start time.";
      setNotice(msg);
      toast("Invalid schedule", "warning", { description: msg });
      return;
    }

    setPending(true);
    try {
      const result = await apiFetch<{ examination: { id: string } }>(
        examination
          ? `/api/v1/examiner/examinations/${examination.id}`
          : "/api/v1/examiner/examinations",
        {
          method: examination ? "PATCH" : "POST",
          body: {
            title,
            instructions,
            startsAt: startDate.toISOString(),
            endsAt: endDate.toISOString(),
            durationMinutes: Number(durationMinutes),
            randomizeQuestions,
            randomizeOptions,
          },
        },
      );

      if (!examination) {
        toast("Draft created", "success", {
          description: "Add questions and candidates to prepare for publishing.",
        });
        router.push(`/examiner/examinations/${result.examination.id}`);
        return;
      }

      setNotice("");
      toast("Examination settings saved.", "success");
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof ApiClientError && err.issues.length > 0
          ? err.issues.map((item) => item.message).join(" ")
          : resolveApiErrorMessage(
              err,
              {},
              "The examination settings could not be saved. Try again.",
            );
      setNotice(msg);
      toast("Settings not saved", "error", { description: msg });
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <span className="text-xs font-semibold uppercase tracking-wider text-primary">
          Examination details
        </span>
        <CardTitle>Settings and schedule</CardTitle>
        <CardDescription>
          Availability is checked against server time. Enter schedule times in
          UTC.
        </CardDescription>
      </CardHeader>

      <CardContent>
        <form
          className="grid gap-x-6 gap-y-5 md:grid-cols-2"
          onSubmit={saveSettings}
        >
          <label className="block space-y-2 text-sm font-medium text-foreground md:col-span-2">
            <span>Examination title</span>
            <Input
              maxLength={180}
              name="title"
              onChange={(event) => setTitle(event.target.value)}
              placeholder="e.g. Midterm Systems Engineering Examination"
              required
              value={title}
            />
          </label>

          <label className="block space-y-2 text-sm font-medium text-foreground md:col-span-2">
            <span>Candidate instructions</span>
            <Textarea
              className="min-h-32 resize-y"
              maxLength={8000}
              name="instructions"
              onChange={(event) => setInstructions(event.target.value)}
              placeholder="Provide timing rules, permitted materials, and answer guidance…"
              required
              rows={4}
              value={instructions}
            />
          </label>

          <label className="block space-y-2 text-sm font-medium text-foreground">
            <span>Available from (UTC)</span>
            <Input
              onChange={(event) => setStartsAt(event.target.value)}
              required
              step="60"
              type="datetime-local"
              value={startsAt}
            />
          </label>
          <label className="block space-y-2 text-sm font-medium text-foreground">
            <span>Available until (UTC)</span>
            <Input
              onChange={(event) => setEndsAt(event.target.value)}
              required
              step="60"
              type="datetime-local"
              value={endsAt}
            />
          </label>

          <label className="block space-y-2 text-sm font-medium text-foreground">
            <span>Duration (minutes)</span>
            <Input
              max={1440}
              min={1}
              name="durationMinutes"
              onChange={(event) => setDurationMinutes(event.target.value)}
              required
              type="number"
              value={durationMinutes}
            />
          </label>

          <div className="grid gap-3 rounded-xl border border-border bg-surface-muted/35 p-4 md:col-span-2 sm:grid-cols-2">
            <label className="flex min-h-10 cursor-pointer items-center gap-3 text-sm font-medium text-foreground">
              <input
                checked={randomizeQuestions}
                className="size-4 accent-primary"
                onChange={(event) =>
                  setRandomizeQuestions(event.target.checked)
                }
                type="checkbox"
              />
              Randomize objective question order
            </label>
            <label className="flex min-h-10 cursor-pointer items-center gap-3 text-sm font-medium text-foreground">
              <input
                checked={randomizeOptions}
                className="size-4 accent-primary"
                onChange={(event) => setRandomizeOptions(event.target.checked)}
                type="checkbox"
              />
              Randomize objective answer choices
            </label>
          </div>

          {notice ? (
            <div className="md:col-span-2">
              <ErrorMessage onDismiss={() => setNotice("")} variant="banner">
                {notice}
              </ErrorMessage>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3 md:col-span-2">
            <Button
              loading={pending}
              loadingText="Saving examination…"
              size="lg"
              type="submit"
            >
              {examination ? "Save settings" : "Create draft"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function ExaminationContents({
  examination,
  questionBank,
}: {
  examination: ExamSettings & {
    availability: "draft" | "upcoming" | "ongoing" | "completed";
    questions: (Question & { id: string; position: number })[];
    candidates: EnrolledCandidate[];
    totalMarks: number;
  };
  questionBank: Question[];
}) {
  const router = useRouter();
  const [assignments, setAssignments] = useState<Assignment[]>(
    examination.questions.map((question) => ({
      ...question,
      marksInput: String(question.marks),
    })),
  );
  const [prevQuestionsProp, setPrevQuestionsProp] = useState(
    examination.questions,
  );
  if (examination.questions !== prevQuestionsProp) {
    setPrevQuestionsProp(examination.questions);
    setAssignments(
      examination.questions.map((question) => ({
        ...question,
        marksInput: String(question.marks),
      })),
    );
  }

  const [candidates, setCandidates] = useState(examination.candidates);
  const [prevCandidatesProp, setPrevCandidatesProp] = useState(
    examination.candidates,
  );
  if (examination.candidates !== prevCandidatesProp) {
    setPrevCandidatesProp(examination.candidates);
    setCandidates(examination.candidates);
  }
  const [selectedQuestion, setSelectedQuestion] = useState("");
  const [candidateSearch, setCandidateSearch] = useState("");
  const [candidateMatches, setCandidateMatches] = useState<CandidateMatch[]>(
    [],
  );
  const [message, setMessage] = useState("");
  const [publicationMessage, setPublicationMessage] = useState("");
  const [issues, setIssues] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [searching, setSearching] = useState(false);
  const [pendingOperation, setPendingOperation] = useState<
    | "add-question"
    | "save-questions"
    | "remove-question"
    | "enroll"
    | "remove-candidate"
    | "publish"
    | null
  >(null);
  const [removalPrompt, setRemovalPrompt] = useState<{
    type: "question" | "candidate";
    id: string;
    label: string;
  } | null>(null);
  const [publishPromptOpen, setPublishPromptOpen] = useState(false);
  const toast = useToast();

  const assignedQuestionIds = useMemo(
    () =>
      new Set(
        assignments.map((question) => question.sourceQuestionId ?? question.id),
      ),
    [assignments],
  );
  const availableQuestions = questionBank.filter(
    (question) => !assignedQuestionIds.has(question.id),
  );
  const totalMarks = assignments.reduce(
    (total, question) => total + (Number(question.marksInput) || 0),
    0,
  );
  const isCompleted = examination.availability === "completed";

  async function addQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedQuestion) return;
    setPending(true);
    setPendingOperation("add-question");
    setMessage("");
    try {
      const result = await apiFetch<{
        question: Question & { id: string; position: number };
      }>(`/api/v1/examiner/examinations/${examination.id}/questions`, {
        method: "POST",
        body: { questionId: selectedQuestion },
      });
      setAssignments((current) => [
        ...current,
        { ...result.question, marksInput: String(result.question.marks) },
      ]);
      setSelectedQuestion("");
      setMessage("");
      toast("Question added to this examination.", "success");
      router.refresh();
    } catch (err) {
      const msg = resolveApiErrorMessage(
        err,
        { question_already_assigned: "This question is already assigned." },
        "The question could not be added. Try again.",
      );
      setMessage(msg);
      toast("Question not added", "error", { description: msg });
    } finally {
      setPending(false);
      setPendingOperation(null);
    }
  }

  function moveQuestion(index: number, offset: -1 | 1) {
    const nextIndex = index + offset;
    if (nextIndex < 0 || nextIndex >= assignments.length) return;
    setAssignments((current) => {
      const updated = [...current];
      [updated[index], updated[nextIndex]] = [
        updated[nextIndex],
        updated[index],
      ];
      return updated.map((question, position) => ({
        ...question,
        position: position + 1,
      }));
    });
  }

  async function saveQuestions() {
    setPending(true);
    setPendingOperation("save-questions");
    setMessage("");
    const items = assignments.map((question) => ({
      id: question.id,
      marks: Number(question.marksInput),
    }));
    if (
      items.some((item) => !Number.isInteger(item.marks) || item.marks < 1)
    ) {
      const msg = "Enter a positive whole-number mark for each question.";
      setMessage(msg);
      toast("Invalid marks", "warning", { description: msg });
      setPending(false);
      setPendingOperation(null);
      return;
    }

    try {
      await apiFetch(
        `/api/v1/examiner/examinations/${examination.id}/questions`,
        {
          method: "PATCH",
          body: { items },
        },
      );
      setAssignments((current) =>
        current.map((question, position) => ({
          ...question,
          marks: items[position].marks,
          position: position + 1,
        })),
      );
      setMessage("");
      toast("Question order and marks saved.", "success");
      router.refresh();
    } catch (err) {
      const msg = resolveApiErrorMessage(
        err,
        {},
        "The question order could not be saved. Try again.",
      );
      setMessage(msg);
      toast("Order not saved", "error", { description: msg });
    } finally {
      setPending(false);
      setPendingOperation(null);
    }
  }

  async function removeQuestion(assignmentId: string) {
    setPending(true);
    setPendingOperation("remove-question");
    setMessage("");
    try {
      await apiFetch(
        `/api/v1/examiner/examinations/${examination.id}/questions/${assignmentId}`,
        { method: "DELETE" },
      );
      setAssignments((current) =>
        current
          .filter((question) => question.id !== assignmentId)
          .map((question, index) => ({ ...question, position: index + 1 })),
      );
      setMessage("");
      toast("Question removed.", "info");
      router.refresh();
    } catch (err) {
      const msg = resolveApiErrorMessage(
        err,
        {
          published_question_required:
            "A published examination must keep at least one question.",
        },
        "The question could not be removed. Try again.",
      );
      setMessage(msg);
      toast("Could not remove question", "error", { description: msg });
    } finally {
      setPending(false);
      setPendingOperation(null);
    }
  }

  async function findCandidates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearching(true);
    setMessage("");
    try {
      const result = await apiFetch<{ candidates: CandidateMatch[] }>(
        `/api/v1/examiner/candidates?search=${encodeURIComponent(candidateSearch)}`,
      );
      setCandidateMatches(result.candidates);
      if (result.candidates.length === 0) {
        setMessage("No matching accounts.");
        toast("No matching accounts", "info");
      }
    } catch (err) {
      const msg = resolveApiErrorMessage(
        err,
        {},
        "Candidate accounts could not be searched. Try again.",
      );
      setMessage(msg);
      toast("Search failed", "error", { description: msg });
    } finally {
      setSearching(false);
    }
  }

  async function enroll(candidateId: string) {
    setPending(true);
    setPendingOperation("enroll");
    setMessage("");
    try {
      await apiFetch(
        `/api/v1/examiner/examinations/${examination.id}/enrollments`,
        {
          method: "POST",
          body: { candidateId },
        },
      );
      const candidate = candidateMatches.find((item) => item.id === candidateId);
      if (candidate) {
        setCandidates((current) =>
          [...current, { ...candidate, enrolledAt: new Date() }].sort((a, b) =>
            a.email.localeCompare(b.email),
          ),
        );
      }
      setCandidateMatches((current) =>
        current.filter((item) => item.id !== candidateId),
      );
      setMessage("");
      toast("Candidate enrolled.", "success");
      router.refresh();
    } catch (err) {
      const msg = resolveApiErrorMessage(
        err,
        { already_enrolled: "This candidate is already enrolled." },
        "The candidate could not be enrolled. Try again.",
      );
      setMessage(msg);
      toast("Enrollment failed", "error", { description: msg });
    } finally {
      setPending(false);
      setPendingOperation(null);
    }
  }

  async function removeCandidate(candidateId: string) {
    setPending(true);
    setPendingOperation("remove-candidate");
    setMessage("");
    try {
      await apiFetch(
        `/api/v1/examiner/examinations/${examination.id}/enrollments/${candidateId}`,
        { method: "DELETE" },
      );
      setCandidates((current) =>
        current.filter((candidate) => candidate.id !== candidateId),
      );
      setMessage("");
      toast("Enrollment removed.", "info");
      router.refresh();
    } catch (err) {
      const msg = resolveApiErrorMessage(
        err,
        {
          published_candidate_required:
            "A published examination must keep at least one enrolled candidate.",
        },
        "This enrollment could not be removed. Try again.",
      );
      setMessage(msg);
      toast("Could not remove enrollment", "error", { description: msg });
    } finally {
      setPending(false);
      setPendingOperation(null);
    }
  }

  async function publish() {
    setPending(true);
    setPendingOperation("publish");
    setMessage("");
    setPublicationMessage("");
    setIssues([]);
    try {
      await apiFetch(
        `/api/v1/examiner/examinations/${examination.id}/publish`,
        { method: "POST" },
      );
      setPublicationMessage("");
      toast("Examination published.", "success", {
        description: "Enrolled candidates can now see availability details.",
      });
      router.refresh();
    } catch (err) {
      if (err instanceof ApiClientError && err.issues.length > 0) {
        setIssues(err.issues.map((item) => item.message));
        setPublicationMessage("Complete these items before publishing:");
        toast("Cannot publish yet", "warning", {
          description: err.issues[0]?.message,
        });
      } else {
        const msg = resolveApiErrorMessage(
          err,
          {},
          "The examination could not be published. Try again.",
        );
        setPublicationMessage(msg);
        toast("Publish failed", "error", { description: msg });
      }
    } finally {
      setPending(false);
      setPendingOperation(null);
    }
  }

  return (
    <div className="space-y-8">
      {message ? (
        <ErrorMessage onDismiss={() => setMessage("")} variant="banner">
          {message}
        </ErrorMessage>
      ) : null}

      <Card>
        <CardHeader className="flex-row flex-wrap items-end justify-between gap-4">
          <div>
            <span className="text-xs font-semibold uppercase tracking-wider text-primary">
              Question set
            </span>
            <CardTitle className="mt-1">Assigned questions</CardTitle>
          </div>
          <Badge variant="outline">
            {assignments.length} questions · {totalMarks} total marks
          </Badge>
        </CardHeader>

        <CardContent className="space-y-5">
          {assignments.length > 0 ? (
            <ol className="space-y-3">
              <AnimatePresence initial={false}>
                {assignments.map((question, index) => (
                  <motion.li
                    animate={{ opacity: 1, y: 0 }}
                    className="grid gap-4 rounded-xl border border-border bg-surface-muted/35 p-4 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center"
                    exit={{ opacity: 0, height: 0 }}
                    initial={{ opacity: 0, y: -4 }}
                    key={question.id}
                    layout
                    transition={{ duration: 0.18, ease: EVALIFY_EASE }}
                  >
                    <span className="grid size-9 place-items-center rounded-lg border border-border bg-card text-xs font-semibold tabular-nums text-foreground">
                      {index + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="font-medium leading-6 text-foreground">
                        {question.prompt}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
                        {question.category} ·{" "}
                        {question.type === "SINGLE_CHOICE"
                          ? "Single answer"
                          : question.type === "MULTIPLE_SELECT"
                            ? "Multiple select"
                            : "Written response"}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                      <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                        <span>Marks</span>
                        <Input
                          aria-label={`Marks for question ${index + 1}`}
                          className="h-9 min-h-9 w-20 px-2.5 text-sm tabular-nums"
                          min={1}
                          onChange={(event) =>
                            setAssignments((current) =>
                              current.map((item) =>
                                item.id === question.id
                                  ? { ...item, marksInput: event.target.value }
                                  : item,
                              ),
                            )
                          }
                          type="number"
                          value={question.marksInput}
                        />
                      </label>
                      <Button
                        aria-label={`Move question ${index + 1} up`}
                        disabled={pending || index === 0 || isCompleted}
                        onClick={() => moveQuestion(index, -1)}
                        size="icon-sm"
                        type="button"
                        variant="outline"
                      >
                        <ArrowUp aria-hidden="true" className="size-4" />
                      </Button>
                      <Button
                        aria-label={`Move question ${index + 1} down`}
                        disabled={
                          pending ||
                          index === assignments.length - 1 ||
                          isCompleted
                        }
                        onClick={() => moveQuestion(index, 1)}
                        size="icon-sm"
                        type="button"
                        variant="outline"
                      >
                        <ArrowDown aria-hidden="true" className="size-4" />
                      </Button>
                      <Button
                        aria-label={`Remove question ${index + 1}`}
                        disabled={pending || isCompleted}
                        loading={pendingOperation === "remove-question"}
                        onClick={() =>
                          setRemovalPrompt({
                            type: "question",
                            id: question.id,
                            label: (question.prompt ?? "Assigned question").slice(
                              0,
                              100,
                            ),
                          })
                        }
                        size="icon-sm"
                        type="button"
                        variant="destructive"
                      >
                        <Trash2 aria-hidden="true" className="size-4" />
                      </Button>
                    </div>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ol>
          ) : (
            <p className="rounded-xl border border-dashed border-border px-4 py-7 text-sm text-muted-foreground">
              No questions assigned. Add a reusable question below.
            </p>
          )}

          <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-between">
            <form
              className="flex flex-col gap-2.5 sm:flex-row sm:items-center"
              onSubmit={addQuestion}
            >
              <label className="sr-only" htmlFor="question-bank-select">
                Question from the bank
              </label>
              <Select
                className="sm:min-w-72"
                disabled={
                  pending || isCompleted || availableQuestions.length === 0
                }
                id="question-bank-select"
                onChange={(event) => setSelectedQuestion(event.target.value)}
                required
                value={selectedQuestion}
              >
                <option value="">
                  {availableQuestions.length
                    ? "Choose a question"
                    : "No unassigned bank questions"}
                </option>
                {availableQuestions.map((question) => (
                  <option key={question.id} value={question.id}>
                    {question.category} · {question.prompt.slice(0, 64)}
                  </option>
                ))}
              </Select>
              <Button
                disabled={pending || isCompleted || !selectedQuestion}
                loading={pendingOperation === "add-question"}
                loadingText="Adding…"
                type="submit"
                variant="outline"
              >
                <CirclePlus aria-hidden="true" className="size-4" />
                Add question
              </Button>
            </form>

            <Button
              disabled={pending || isCompleted || assignments.length === 0}
              loading={pendingOperation === "save-questions"}
              loadingText="Saving…"
              onClick={saveQuestions}
              type="button"
            >
              Save order and marks
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <span className="text-xs font-semibold uppercase tracking-wider text-primary">
            Candidate access
          </span>
          <CardTitle>Enrollment list</CardTitle>
          <CardDescription>
            Enrollment grants eligibility only. It does not create an attempt or
            start the examination clock.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-5">
          <form
            className="flex flex-col gap-2.5 sm:flex-row"
            onSubmit={findCandidates}
          >
            <label className="sr-only" htmlFor="candidate-search">
              Search candidate accounts by email
            </label>
            <Input
              className="flex-1"
              id="candidate-search"
              minLength={2}
              onChange={(event) => setCandidateSearch(event.target.value)}
              placeholder="Search candidate email…"
              value={candidateSearch}
            />
            <Button
              disabled={searching || candidateSearch.trim().length < 2}
              loading={searching}
              loadingText="Searching…"
              type="submit"
              variant="outline"
            >
              <Search aria-hidden="true" className="size-4" />
              Find candidate
            </Button>
          </form>

          {candidateMatches.length > 0 ? (
            <ul className="divide-y divide-border rounded-xl border border-primary/25 bg-primary-subtle/35">
              {candidateMatches.map((candidate) => (
                <li
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  key={candidate.id}
                >
                  <span className="text-sm font-medium text-foreground">
                    {candidate.email}
                  </span>
                  <Button
                    disabled={
                      pending ||
                      isCompleted ||
                      candidates.some((item) => item.id === candidate.id)
                    }
                    loading={pendingOperation === "enroll"}
                    loadingText="Enrolling…"
                    onClick={() => void enroll(candidate.id)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    <CirclePlus aria-hidden="true" className="size-4" />
                    Enroll
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}

          {candidates.length > 0 ? (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {candidates.map((candidate) => (
                <li
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
                  key={candidate.id}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-success-subtle text-success">
                      <Check aria-hidden="true" className="size-3.5" />
                    </span>
                    <span className="truncate text-sm font-medium text-foreground">
                      {candidate.email}
                    </span>
                  </div>
                  <Button
                    disabled={pending || isCompleted}
                    loading={pendingOperation === "remove-candidate"}
                    loadingText="Removing…"
                    onClick={() =>
                      setRemovalPrompt({
                        type: "candidate",
                        id: candidate.id,
                        label: candidate.email,
                      })
                    }
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Remove enrollment
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
              No candidates enrolled yet.
            </p>
          )}
        </CardContent>
      </Card>

      <PublicationReview
        examination={examination}
        isCompleted={isCompleted}
        issues={issues}
        loading={pendingOperation === "publish"}
        message={publicationMessage}
        pending={pending}
        publish={() => setPublishPromptOpen(true)}
      />

      <ConfirmDialog
        confirmLabel="Publish examination"
        description="Publishing makes this examination available to its enrolled candidates according to the schedule."
        onConfirm={() => {
          setPublishPromptOpen(false);
          void publish();
        }}
        onOpenChange={setPublishPromptOpen}
        open={publishPromptOpen}
        pending={pendingOperation === "publish"}
        title="Publish this examination?"
      />
      <ConfirmDialog
        confirmLabel={
          removalPrompt?.type === "question"
            ? "Remove question"
            : "Remove enrollment"
        }
        destructive
        description={
          removalPrompt?.type === "question"
            ? `Remove "${removalPrompt.label}" from this examination?`
            : `Remove ${removalPrompt?.label ?? "this candidate"} from the examination? They will lose eligibility to start an attempt.`
        }
        onConfirm={() => {
          const removal = removalPrompt;
          setRemovalPrompt(null);
          if (removal?.type === "question") void removeQuestion(removal.id);
          if (removal?.type === "candidate") void removeCandidate(removal.id);
        }}
        onOpenChange={(open) => {
          if (!open) setRemovalPrompt(null);
        }}
        open={removalPrompt !== null}
        pending={pending}
        title={
          removalPrompt?.type === "question"
            ? "Remove this question?"
            : "Remove enrollment?"
        }
      />
    </div>
  );
}

function PublicationReview({
  examination,
  isCompleted,
  pending,
  loading,
  publish,
  issues,
  message,
}: {
  examination: ExamSettings & {
    availability: "draft" | "upcoming" | "ongoing" | "completed";
    questions: Question[];
    candidates: EnrolledCandidate[];
    totalMarks: number;
  };
  isCompleted: boolean;
  pending: boolean;
  loading: boolean;
  publish: () => void;
  issues: string[];
  message: string;
}) {
  const checks = [
    {
      label: "Candidate instructions",
      ready: examination.instructions.trim().length > 0,
    },
    {
      label: "Schedule and duration",
      ready:
        examination.durationMinutes > 0 &&
        new Date(examination.endsAt) > new Date(examination.startsAt),
    },
    { label: "Question set", ready: examination.questions.length > 0 },
    { label: "Enrolled candidates", ready: examination.candidates.length > 0 },
  ];

  return (
    <section className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#0b0c0e] p-6 text-[#eef0f3] shadow-md sm:p-8">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-20 -top-20 size-64 rounded-full bg-[#1f2de6]/30 blur-[80px]"
      />
      <div className="relative z-10 grid gap-8 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#6779ff]">
            Final review
          </p>
          <h2 className="mt-1.5 font-heading text-2xl font-semibold text-white">
            Publication checklist
          </h2>
          <ul className="mt-5 grid gap-3 sm:grid-cols-2">
            {checks.map((check) => (
              <li className="flex items-center gap-2.5 text-sm" key={check.label}>
                <span
                  aria-hidden="true"
                  className={`grid size-5 place-items-center rounded-md border ${
                    check.ready
                      ? "border-[#34d399]/50 bg-[#34d399]/20 text-[#34d399]"
                      : "border-white/25 bg-white/5"
                  }`}
                >
                  {check.ready ? <Check className="size-3.5" /> : null}
                </span>
                <span className={check.ready ? "text-white" : "text-white/70"}>
                  {check.label}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-5 max-w-2xl text-sm leading-6 text-white/65">
            The server checks every requirement again when you publish. Enrolled
            candidates will see instructions and availability, but no questions
            until the attempt opens.
          </p>
        </div>

        {examination.status === "DRAFT" ? (
          <Button
            className="bg-white text-[#0b0c0e] hover:bg-white/90"
            disabled={pending || isCompleted}
            loading={loading}
            loadingText="Checking requirements…"
            onClick={publish}
            size="lg"
            type="button"
          >
            <Rocket aria-hidden="true" className="size-4" />
            Publish examination
          </Button>
        ) : (
          <span className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-white/20 bg-white/10 px-4 text-sm font-semibold text-white">
            <Check aria-hidden="true" className="size-4 text-[#34d399]" />
            Published
          </span>
        )}
      </div>

      {message ? (
        <p
          aria-live="polite"
          className="relative z-10 mt-5 text-sm font-medium text-[#f87171]"
          role="alert"
        >
          {message}
        </p>
      ) : null}
      {issues.length > 0 ? (
        <ul
          className="relative z-10 mt-2.5 list-disc space-y-1 pl-5 text-sm text-white/85"
          role="alert"
        >
          {issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
