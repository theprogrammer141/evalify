"use client";

import { useMemo, useState, type FormEvent } from "react";
import { BookOpen, Pencil, Plus, Search, Trash2 } from "lucide-react";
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
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorMessage } from "@/components/ui/error-message";
import { Input, Select, Textarea } from "@/components/ui/form-controls";
import { EVALIFY_EASE, StaggerGroup, StaggerItem } from "@/components/ui/motion";
import {
  ApiClientError,
  apiFetch,
  resolveApiErrorMessage,
} from "@/lib/http/client";

type QuestionOption = { id: string; text: string };
type QuestionType =
  | "SINGLE_CHOICE"
  | "MULTIPLE_SELECT"
  | "WRITTEN_RESPONSE";
type Difficulty = "EASY" | "MEDIUM" | "HARD";

type Question = {
  id: string;
  prompt: string;
  category: string;
  difficulty: Difficulty;
  type: QuestionType;
  marks: number;
  options: QuestionOption[];
  answerKey: string[];
  markingGuidelines: string;
  updatedAt: Date | string;
};

type QuestionDraft = Omit<Question, "id" | "updatedAt">;

const EMPTY_OPTION_IDS = [
  "00000000-0000-4000-8000-000000000001",
  "00000000-0000-4000-8000-000000000002",
];

function isQuestionType(value: string): value is QuestionType {
  return (
    value === "SINGLE_CHOICE" ||
    value === "MULTIPLE_SELECT" ||
    value === "WRITTEN_RESPONSE"
  );
}

function isDifficulty(value: string): value is Difficulty {
  return value === "EASY" || value === "MEDIUM" || value === "HARD";
}

function blankDraft(): QuestionDraft {
  const [firstOption, secondOption] = EMPTY_OPTION_IDS;
  return {
    prompt: "",
    category: "",
    difficulty: "MEDIUM",
    type: "SINGLE_CHOICE",
    marks: 1,
    options: [
      { id: firstOption, text: "" },
      { id: secondOption, text: "" },
    ],
    answerKey: [firstOption],
    markingGuidelines: "",
  };
}

function draftFromQuestion(question: Question): QuestionDraft {
  return {
    prompt: question.prompt,
    category: question.category,
    difficulty: question.difficulty,
    type: question.type,
    marks: question.marks,
    options: question.options.map((option) => ({ ...option })),
    answerKey: [...question.answerKey],
    markingGuidelines: question.markingGuidelines ?? "",
  };
}

const difficultyVariants: Record<Difficulty, "success" | "warning" | "destructive"> = {
  EASY: "success",
  MEDIUM: "warning",
  HARD: "destructive",
};

function questionTypeLabel(type: QuestionType) {
  if (type === "SINGLE_CHOICE") return "Single-answer MCQ";
  if (type === "MULTIPLE_SELECT") return "Multiple-select";
  return "Written response";
}

export function QuestionBankManager({
  initialQuestions,
}: {
  initialQuestions: Question[];
}) {
  const [questions, setQuestions] = useState(initialQuestions);
  const [draft, setDraft] = useState<QuestionDraft>(blankDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<QuestionType | "ALL">("ALL");
  const [notice, setNotice] = useState("");
  const [issues, setIssues] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const toast = useToast();

  const filteredQuestions = useMemo(() => {
    const term = search.trim().toLowerCase();
    return questions.filter((question) => {
      const matchesType =
        typeFilter === "ALL" || question.type === typeFilter;
      const matchesSearch =
        !term ||
        `${question.prompt} ${question.category}`.toLowerCase().includes(term);
      return matchesType && matchesSearch;
    });
  }, [questions, search, typeFilter]);

  function resetForm() {
    setDraft(blankDraft());
    setEditingId(null);
    setIssues([]);
    setNotice("");
  }

  function changeQuestionType(type: QuestionType) {
    setDraft((current) => {
      if (type === "WRITTEN_RESPONSE") {
        return { ...current, type, options: [], answerKey: [] };
      }

      const options =
        current.options.length >= 2
          ? current.options
          : [
              { id: EMPTY_OPTION_IDS[0], text: "" },
              { id: EMPTY_OPTION_IDS[1], text: "" },
            ];
      return {
        ...current,
        type,
        options,
        answerKey: current.answerKey.filter((id) =>
          options.some((option) => option.id === id),
        ),
      };
    });
  }

  function toggleCorrectAnswer(optionId: string, checked: boolean) {
    setDraft((current) => {
      if (current.type === "SINGLE_CHOICE") {
        return { ...current, answerKey: checked ? [optionId] : [] };
      }
      if (current.type === "MULTIPLE_SELECT") {
        const answerKey = checked
          ? [...current.answerKey, optionId]
          : current.answerKey.filter((id) => id !== optionId);
        return { ...current, answerKey };
      }
      return current;
    });
  }

  async function saveQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    setIssues([]);

    if (
      draft.type !== "WRITTEN_RESPONSE" &&
      draft.answerKey.length === 0
    ) {
      const msg = "Select at least one correct answer option before saving.";
      setNotice(msg);
      toast("Missing correct answer", "warning", { description: msg });
      return;
    }

    setPending(true);
    try {
      const result = await apiFetch<{ question: Question }>(
        editingId
          ? `/api/v1/examiner/questions/${editingId}`
          : "/api/v1/examiner/questions",
        {
          method: editingId ? "PATCH" : "POST",
          body: draft,
        },
      );

      setQuestions((current) =>
        editingId
          ? current.map((question) =>
              question.id === editingId ? result.question : question,
            )
          : [result.question, ...current],
      );
      toast(
        editingId ? "Question updated." : "Question added to the bank.",
        "success",
      );
      resetForm();
    } catch (error) {
      if (error instanceof ApiClientError && error.issues.length > 0) {
        setIssues(error.issues.map((issue) => issue.message));
        toast("Please review the question", "error", {
          description: error.issues[0]?.message,
        });
      } else {
        const message = resolveApiErrorMessage(
          error,
          {},
          "The question could not be saved. Try again.",
        );
        setNotice(message);
        toast("Question not saved", "error", { description: message });
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-12">
      <Card className={editingId ? "ring-2 ring-primary/30" : undefined}>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-primary">
              Reusable assessment content
            </span>
            {editingId ? <Badge variant="primary">Editing entry</Badge> : null}
          </div>
          <CardTitle>
            {editingId ? "Edit question" : "Create a question"}
          </CardTitle>
          <CardDescription>
            Each question is validated for its answer type. Active and submitted
            attempts retain their immutable starting snapshot when a bank entry
            is edited.
          </CardDescription>
        </CardHeader>

        <CardContent>
          <form className="grid gap-5 md:grid-cols-2" onSubmit={saveQuestion}>
            <label className="block space-y-2 text-sm font-medium text-foreground md:col-span-2">
              <span>Question</span>
              <Textarea
                className="min-h-28 resize-y"
                maxLength={8000}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    prompt: event.target.value,
                  }))
                }
                placeholder="Write the full question prompt…"
                required
                rows={3}
                value={draft.prompt}
              />
            </label>

            <label className="block space-y-2 text-sm font-medium text-foreground">
              <span>Category or topic</span>
              <Input
                maxLength={120}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    category: event.target.value,
                  }))
                }
                placeholder="e.g. Algorithms, Thermodynamics"
                required
                value={draft.category}
              />
            </label>

            <label className="block space-y-2 text-sm font-medium text-foreground">
              <span>Question type</span>
              <Select
                onChange={(event) => {
                  if (isQuestionType(event.target.value)) {
                    changeQuestionType(event.target.value);
                  }
                }}
                value={draft.type}
              >
                <option value="SINGLE_CHOICE">Single-answer MCQ</option>
                <option value="MULTIPLE_SELECT">Multiple-select</option>
                <option value="WRITTEN_RESPONSE">Written response</option>
              </Select>
            </label>

            <label className="block space-y-2 text-sm font-medium text-foreground">
              <span>Difficulty</span>
              <Select
                onChange={(event) => {
                  const difficulty = event.target.value;
                  if (isDifficulty(difficulty)) {
                    setDraft((current) => ({
                      ...current,
                      difficulty,
                    }));
                  }
                }}
                value={draft.difficulty}
              >
                <option value="EASY">Easy</option>
                <option value="MEDIUM">Medium</option>
                <option value="HARD">Hard</option>
              </Select>
            </label>

            <label className="block space-y-2 text-sm font-medium text-foreground">
              <span>Marks</span>
              <Input
                max={10000}
                min={1}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    marks: Number(event.target.value),
                  }))
                }
                required
                type="number"
                value={draft.marks}
              />
            </label>

            {draft.type !== "WRITTEN_RESPONSE" ? (
              <fieldset className="space-y-4 rounded-xl border border-border bg-surface-muted/35 p-4 sm:p-5 md:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <legend className="text-sm font-semibold text-foreground">
                      Answer options and correct answer
                    </legend>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {draft.type === "SINGLE_CHOICE"
                        ? "Select one correct option."
                        : "Select one or more correct options."}
                    </p>
                  </div>
                  <Badge variant="outline">
                    {draft.options.length} / 10 options
                  </Badge>
                </div>

                <div className="space-y-2.5">
                  <AnimatePresence initial={false}>
                    {draft.options.map((option, index) => {
                      const isCorrect = draft.answerKey.includes(option.id);
                      const letter = String.fromCharCode(65 + index);
                      return (
                        <motion.div
                          animate={{ opacity: 1, y: 0 }}
                          className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 sm:gap-3"
                          exit={{ opacity: 0, height: 0 }}
                          initial={{ opacity: 0, y: -4 }}
                          key={option.id}
                          transition={{ duration: 0.16, ease: EVALIFY_EASE }}
                        >
                          <span
                            className={
                              isCorrect
                                ? "grid size-9 place-items-center rounded-lg border border-success/40 bg-success-subtle text-xs font-semibold text-success"
                                : "grid size-9 place-items-center rounded-lg border border-border bg-card text-xs font-semibold text-muted-foreground"
                            }
                          >
                            {letter}
                          </span>
                          <label
                            className="sr-only"
                            htmlFor={`option-${option.id}`}
                          >
                            Option {letter} text
                          </label>
                          <Input
                            id={`option-${option.id}`}
                            maxLength={500}
                            onChange={(event) =>
                              setDraft((current) => ({
                                ...current,
                                options: current.options.map((item) =>
                                  item.id === option.id
                                    ? { ...item, text: event.target.value }
                                    : item,
                                ),
                              }))
                            }
                            placeholder={`Option ${letter} text`}
                            required
                            value={option.text}
                          />
                          <div className="flex items-center gap-2">
                            <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-surface-muted sm:text-sm">
                              <input
                                checked={isCorrect}
                                className="size-4 accent-primary"
                                name="correct-answer"
                                onChange={(event) =>
                                  toggleCorrectAnswer(
                                    option.id,
                                    event.target.checked,
                                  )
                                }
                                type={
                                  draft.type === "SINGLE_CHOICE"
                                    ? "radio"
                                    : "checkbox"
                                }
                              />
                              Correct
                            </label>
                            <Button
                              aria-label={`Remove option ${letter}`}
                              disabled={draft.options.length <= 2}
                              onClick={() =>
                                setDraft((current) => ({
                                  ...current,
                                  options: current.options.filter(
                                    (item) => item.id !== option.id,
                                  ),
                                  answerKey: current.answerKey.filter(
                                    (id) => id !== option.id,
                                  ),
                                }))
                              }
                              size="icon-sm"
                              type="button"
                              variant="ghost"
                            >
                              <Trash2 aria-hidden="true" className="size-4" />
                            </Button>
                          </div>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>

                <Button
                  disabled={draft.options.length >= 10}
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      options: [
                        ...current.options,
                        { id: crypto.randomUUID(), text: "" },
                      ],
                    }))
                  }
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <Plus aria-hidden="true" className="size-4" />
                  Add answer option
                </Button>
              </fieldset>
            ) : null}

            {draft.type === "WRITTEN_RESPONSE" ? (
              <>
                <label className="block space-y-2 text-sm font-medium text-foreground md:col-span-2">
                  <span>Marking guidelines</span>
                  <Textarea
                    className="min-h-28 resize-y"
                    maxLength={8000}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        markingGuidelines: event.target.value,
                      }))
                    }
                    placeholder="Optional criteria to help examiners assess this response consistently."
                    rows={3}
                    value={draft.markingGuidelines}
                  />
                </label>
                <p className="rounded-xl border border-primary/20 bg-primary-subtle px-4 py-3 text-xs leading-5 text-foreground/85 sm:text-sm md:col-span-2">
                  Written responses are assessed manually by an examiner within
                  the question&apos;s assigned marks.
                </p>
              </>
            ) : null}

            {notice || issues.length > 0 ? (
              <div className="md:col-span-2">
                <ErrorMessage
                  issues={issues}
                  onDismiss={() => {
                    setNotice("");
                    setIssues([]);
                  }}
                  variant="banner"
                >
                  {notice || undefined}
                </ErrorMessage>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-3 md:col-span-2">
              <Button
                loading={pending}
                loadingText="Saving question…"
                size="lg"
                type="submit"
              >
                {editingId ? "Save question" : "Add to question bank"}
              </Button>
              {editingId ? (
                <Button
                  disabled={pending}
                  onClick={resetForm}
                  size="lg"
                  type="button"
                  variant="outline"
                >
                  Cancel edit
                </Button>
              ) : null}
            </div>
          </form>
        </CardContent>
      </Card>

      <section className="space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="font-heading text-2xl font-semibold tracking-tight">
              Question bank
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {questions.length} reusable{" "}
              {questions.length === 1 ? "question" : "questions"}
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,16rem)_12rem]">
            <label className="relative block">
              <span className="sr-only">Search questions</span>
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                className="pl-10"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search questions…"
                type="search"
                value={search}
              />
            </label>
            <label>
              <span className="sr-only">Filter by question type</span>
              <Select
                onChange={(event) => {
                  const val = event.target.value;
                  if (val === "ALL") {
                    setTypeFilter("ALL");
                  } else if (isQuestionType(val)) {
                    setTypeFilter(val);
                  }
                }}
                value={typeFilter}
              >
                <option value="ALL">All types</option>
                <option value="SINGLE_CHOICE">Single-answer MCQ</option>
                <option value="MULTIPLE_SELECT">Multiple-select</option>
                <option value="WRITTEN_RESPONSE">Written response</option>
              </Select>
            </label>
          </div>
        </div>

        {filteredQuestions.length > 0 ? (
          <StaggerGroup className="space-y-3">
            {filteredQuestions.map((question) => (
              <StaggerItem key={question.id}>
                <Card
                  className={`grid gap-4 p-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center ${
                    editingId === question.id ? "ring-2 ring-primary/40" : ""
                  }`}
                >
                  <div className="min-w-0">
                    <p className="font-medium leading-6 text-foreground">
                      {question.prompt}
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                      <Badge variant="outline">{question.category}</Badge>
                      <Badge variant={difficultyVariants[question.difficulty]}>
                        {question.difficulty.toLowerCase()}
                      </Badge>
                      <Badge variant="neutral">
                        {questionTypeLabel(question.type)}
                      </Badge>
                      <span className="font-medium tabular-nums text-muted-foreground">
                        {question.marks}{" "}
                        {question.marks === 1 ? "mark" : "marks"}
                      </span>
                    </div>
                  </div>
                  <Button
                    onClick={() => {
                      setDraft(draftFromQuestion(question));
                      setEditingId(question.id);
                      setNotice("");
                      setIssues([]);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    <Pencil aria-hidden="true" className="size-3.5" />
                    Edit question
                  </Button>
                </Card>
              </StaggerItem>
            ))}
          </StaggerGroup>
        ) : (
          <EmptyState
            description={
              questions.length === 0
                ? "Create your first reusable question above or import a set from CSV/JSON."
                : "Adjust your search query or question type filter to see more items."
            }
            icon={BookOpen}
            title={
              questions.length === 0
                ? "No questions have been added to the bank."
                : "No questions match this search."
            }
          />
        )}
      </section>
    </div>
  );
}
