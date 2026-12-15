import { randomInt } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  examinationQuestions,
  examinations,
  questions,
  sandboxAttempts,
  users,
} from "@/lib/db/schema";
import type { DbQuestionType } from "@/lib/db/schema";
import {
  attemptSnapshotSchema,
  isValidAnswerForQuestion,
  isValidQuestionConfiguration,
  toCandidateQuestion,
} from "@/lib/attempts/validation";
import {
  getAnswerRevisionDecision,
  resolveAttemptFinalization,
} from "@/lib/attempts/state";
import type {
  AttemptAnswerValue,
  AttemptSnapshot,
  AttemptSnapshotQuestion,
  QuestionOption,
} from "@/lib/attempts/types";
import { buildSandboxGradingSummary } from "@/lib/sandbox/validation";
import type {
  SandboxAnswersMap,
  SandboxAttemptView,
} from "@/lib/sandbox/types";

export class SandboxServiceError extends Error {
  constructor(
    readonly code:
      | "not_found"
      | "no_questions"
      | "invalid_exam_configuration"
      | "invalid_sandbox_state"
      | "attempt_finalized"
      | "question_not_in_attempt"
      | "invalid_answer"
      | "revision_conflict",
    readonly status: number,
  ) {
    super(code);
    this.name = "SandboxServiceError";
  }
}

function shuffle<T>(values: T[]): T[] {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1);
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

function makeSnapshotQuestion(input: {
  id: string;
  type: DbQuestionType;
  prompt: string;
  marks: number;
  position: number;
  canonicalPosition: number;
  category: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  options: QuestionOption[];
  markingRules: Record<string, unknown>;
}): AttemptSnapshotQuestion {
  return {
    ...input,
    type: input.type === "WRITTEN_RESPONSE" ? "WRITTEN" : input.type,
  };
}

async function getDatabaseNow(
  transaction: Parameters<Parameters<typeof db.transaction>[0]>[0],
  examinerId: string,
): Promise<Date> {
  const [row] = await transaction
    .select({
      now: sql<Date>`clock_timestamp()`.mapWith(examinations.opensAt),
    })
    .from(users)
    .where(eq(users.id, examinerId))
    .limit(1);
  return row?.now ?? new Date();
}

function parseSnapshot(snapshot: unknown): AttemptSnapshot {
  const parsed = attemptSnapshotSchema.safeParse(snapshot);
  if (!parsed.success) {
    throw new SandboxServiceError("invalid_sandbox_state", 500);
  }
  return parsed.data;
}

function normalizeAnswersMap(
  snapshot: AttemptSnapshot,
  rawAnswers: SandboxAnswersMap | null | undefined,
): SandboxAnswersMap {
  const answers: SandboxAnswersMap = {};
  for (const question of snapshot.questions) {
    const entry = rawAnswers?.[question.id];
    answers[question.id] = entry
      ? {
          answer: entry.answer ?? null,
          markedForReview: Boolean(entry.markedForReview),
          revision:
            typeof entry.revision === "number" && entry.revision >= 0
              ? entry.revision
              : 0,
        }
      : { answer: null, markedForReview: false, revision: 0 };
  }
  return answers;
}

function toSandboxAttemptView(
  row: typeof sandboxAttempts.$inferSelect,
  serverNow: Date,
): SandboxAttemptView {
  const snapshot = parseSnapshot(row.snapshot);
  const answers = normalizeAnswersMap(snapshot, row.answers);

  return {
    id: row.id,
    examinationId: row.examinationId,
    isSandbox: true,
    status: row.status,
    examTitle: snapshot.examTitle,
    instructions: snapshot.instructions,
    startedAt: row.startedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    finalizedAt: row.finalizedAt?.toISOString() ?? null,
    serverNow: serverNow.toISOString(),
    questions: snapshot.questions.map((question) => {
      const entry = answers[question.id];
      return toCandidateQuestion(
        question,
        entry.answer,
        entry.markedForReview,
        entry.revision,
      );
    }),
    // Expose simulated grading breakdown only after the sandbox attempt is finalized,
    // keeping active sandbox sittings faithful to the candidate experience.
    gradingSummary:
      row.status === "IN_PROGRESS"
        ? null
        : buildSandboxGradingSummary(snapshot, answers),
  };
}

async function finalizeSandboxInTransaction(
  transaction: Parameters<Parameters<typeof db.transaction>[0]>[0],
  row: typeof sandboxAttempts.$inferSelect,
  now: Date,
  request:
    | { kind: "deadline"; receivedAt?: Date }
    | { kind: "submission"; receivedAt: Date },
): Promise<typeof sandboxAttempts.$inferSelect> {
  const nextStatus = resolveAttemptFinalization(
    row.status,
    row.expiresAt,
    now,
    request,
  );
  if (!nextStatus) return row;

  const finalizedAt =
    request.kind === "submission" && nextStatus === "SUBMITTED"
      ? request.receivedAt
      : now;

  const [updated] = await transaction
    .update(sandboxAttempts)
    .set({
      status: nextStatus,
      finalizedAt,
      updatedAt: now,
    })
    .where(eq(sandboxAttempts.id, row.id))
    .returning();
  return updated ?? row;
}

async function buildFreshSandboxSnapshot(
  transaction: Parameters<Parameters<typeof db.transaction>[0]>[0],
  examination: typeof examinations.$inferSelect,
): Promise<{ snapshot: AttemptSnapshot; initialAnswers: SandboxAnswersMap }> {
  const assignedRefs = await transaction
    .select({ questionId: examinationQuestions.questionId })
    .from(examinationQuestions)
    .where(eq(examinationQuestions.examinationId, examination.id))
    .for("share");

  if (assignedRefs.length === 0) {
    throw new SandboxServiceError("no_questions", 409);
  }
  if (assignedRefs.some(({ questionId }) => questionId === null)) {
    throw new SandboxServiceError("invalid_exam_configuration", 409);
  }

  const assignedQuestions = await transaction
    .select({
      id: questions.id,
      type: questions.type,
      prompt: questions.prompt,
      category: questions.category,
      difficulty: questions.difficulty,
      options: questions.options,
      markingRules: questions.markingRules,
      marks: examinationQuestions.marks,
      position: examinationQuestions.position,
    })
    .from(examinationQuestions)
    .innerJoin(questions, eq(examinationQuestions.questionId, questions.id))
    .where(
      and(
        eq(examinationQuestions.examinationId, examination.id),
        eq(questions.examinerId, examination.examinerId),
      ),
    )
    .orderBy(asc(examinationQuestions.position))
    .for("share");

  if (assignedQuestions.length !== assignedRefs.length) {
    throw new SandboxServiceError("invalid_exam_configuration", 409);
  }

  let snapshotQuestions = assignedQuestions.map((question) =>
    makeSnapshotQuestion({
      ...question,
      canonicalPosition: question.position,
      options: question.options,
    }),
  );

  for (const question of snapshotQuestions) {
    if (!isValidQuestionConfiguration(question)) {
      throw new SandboxServiceError("invalid_exam_configuration", 409);
    }
  }

  if (examination.randomizeQuestions) {
    snapshotQuestions = shuffle(snapshotQuestions);
  }

  snapshotQuestions = snapshotQuestions.map((question, index) => ({
    ...question,
    options: examination.randomizeOptions
      ? shuffle(question.options)
      : question.options,
    position: index,
  }));

  const validated = attemptSnapshotSchema.safeParse({
    examTitle: examination.title,
    instructions: examination.instructions,
    questions: snapshotQuestions,
  });
  if (!validated.success) {
    throw new SandboxServiceError("invalid_exam_configuration", 409);
  }

  const initialAnswers: SandboxAnswersMap = Object.fromEntries(
    validated.data.questions.map((question) => [
      question.id,
      { answer: null, markedForReview: false, revision: 0 },
    ]),
  );

  return { snapshot: validated.data, initialAnswers };
}

export async function getExaminerSandboxAttempt(
  examinerId: string,
  examinationId: string,
): Promise<SandboxAttemptView | null> {
  return db.transaction(async (transaction) => {
    const [examination] = await transaction
      .select({ id: examinations.id })
      .from(examinations)
      .where(
        and(
          eq(examinations.id, examinationId),
          eq(examinations.examinerId, examinerId),
        ),
      )
      .limit(1);
    if (!examination) {
      throw new SandboxServiceError("not_found", 404);
    }

    const [existing] = await transaction
      .select()
      .from(sandboxAttempts)
      .where(
        and(
          eq(sandboxAttempts.examinationId, examinationId),
          eq(sandboxAttempts.examinerId, examinerId),
        ),
      )
      .for("update")
      .limit(1);
    if (!existing) return null;

    const now = await getDatabaseNow(transaction, examinerId);
    const current = await finalizeSandboxInTransaction(
      transaction,
      existing,
      now,
      { kind: "deadline" },
    );
    return toSandboxAttemptView(current, now);
  });
}

export async function startOrResetSandboxAttempt(
  examinerId: string,
  examinationId: string,
  options: { reset?: boolean } = {},
): Promise<SandboxAttemptView> {
  return db.transaction(async (transaction) => {
    const [examination] = await transaction
      .select()
      .from(examinations)
      .where(
        and(
          eq(examinations.id, examinationId),
          eq(examinations.examinerId, examinerId),
        ),
      )
      .for("update")
      .limit(1);
    if (!examination) {
      throw new SandboxServiceError("not_found", 404);
    }

    const now = await getDatabaseNow(transaction, examinerId);

    const [existing] = await transaction
      .select()
      .from(sandboxAttempts)
      .where(
        and(
          eq(sandboxAttempts.examinationId, examinationId),
          eq(sandboxAttempts.examinerId, examinerId),
        ),
      )
      .for("update")
      .limit(1);

    if (existing && !options.reset) {
      const current = await finalizeSandboxInTransaction(
        transaction,
        existing,
        now,
        { kind: "deadline" },
      );
      return toSandboxAttemptView(current, now);
    }

    const { snapshot, initialAnswers } = await buildFreshSandboxSnapshot(
      transaction,
      examination,
    );
    const expiresAt = new Date(
      now.getTime() + examination.durationMinutes * 60_000,
    );

    if (existing) {
      await transaction
        .delete(sandboxAttempts)
        .where(eq(sandboxAttempts.id, existing.id));
    }

    const [created] = await transaction
      .insert(sandboxAttempts)
      .values({
        examinationId,
        examinerId,
        status: "IN_PROGRESS",
        startedAt: now,
        expiresAt,
        snapshot,
        answers: initialAnswers,
        finalizedAt: null,
        updatedAt: now,
      })
      .returning();

    return toSandboxAttemptView(created, now);
  });
}

export async function saveSandboxAnswer(input: {
  examinerId: string;
  examinationId: string;
  questionId: string;
  revision: number;
  answer: AttemptAnswerValue | null;
  markedForReview: boolean;
  receivedAt: Date;
}): Promise<{
  questionId: string;
  answer: AttemptAnswerValue | null;
  markedForReview: boolean;
  revision: number;
}> {
  return db.transaction(async (transaction) => {
    const [row] = await transaction
      .select()
      .from(sandboxAttempts)
      .where(
        and(
          eq(sandboxAttempts.examinationId, input.examinationId),
          eq(sandboxAttempts.examinerId, input.examinerId),
        ),
      )
      .for("update")
      .limit(1);
    if (!row) throw new SandboxServiceError("not_found", 404);

    const now = await getDatabaseNow(transaction, input.examinerId);
    const current = await finalizeSandboxInTransaction(transaction, row, now, {
      kind: "deadline",
      receivedAt: input.receivedAt,
    });
    if (
      current.status !== "IN_PROGRESS" ||
      input.receivedAt >= current.expiresAt
    ) {
      throw new SandboxServiceError("attempt_finalized", 409);
    }

    const snapshot = parseSnapshot(current.snapshot);
    const question = snapshot.questions.find(
      (item) => item.id === input.questionId,
    );
    if (!question) {
      throw new SandboxServiceError("question_not_in_attempt", 404);
    }
    if (!isValidAnswerForQuestion(question, input.answer)) {
      throw new SandboxServiceError("invalid_answer", 400);
    }

    const answers = normalizeAnswersMap(snapshot, current.answers);
    const stored = answers[input.questionId];

    const decision = getAnswerRevisionDecision({
      storedRevision: stored.revision,
      incomingRevision: input.revision,
      storedAnswer: stored.answer,
      incomingAnswer: input.answer,
      storedMarkedForReview: stored.markedForReview,
      incomingMarkedForReview: input.markedForReview,
    });
    if (decision === "stale") {
      throw new SandboxServiceError("revision_conflict", 409);
    }
    if (decision === "idempotent") {
      return {
        questionId: input.questionId,
        answer: stored.answer,
        markedForReview: stored.markedForReview,
        revision: stored.revision,
      };
    }

    const nextAnswers: SandboxAnswersMap = {
      ...answers,
      [input.questionId]: {
        answer: input.answer,
        markedForReview: input.markedForReview,
        revision: input.revision,
      },
    };

    await transaction
      .update(sandboxAttempts)
      .set({ answers: nextAnswers, updatedAt: now })
      .where(eq(sandboxAttempts.id, current.id));

    return {
      questionId: input.questionId,
      answer: input.answer,
      markedForReview: input.markedForReview,
      revision: input.revision,
    };
  });
}

export async function submitSandboxAttempt(input: {
  examinerId: string;
  examinationId: string;
  receivedAt: Date;
}): Promise<SandboxAttemptView> {
  return db.transaction(async (transaction) => {
    const [row] = await transaction
      .select()
      .from(sandboxAttempts)
      .where(
        and(
          eq(sandboxAttempts.examinationId, input.examinationId),
          eq(sandboxAttempts.examinerId, input.examinerId),
        ),
      )
      .for("update")
      .limit(1);
    if (!row) throw new SandboxServiceError("not_found", 404);

    const now = await getDatabaseNow(transaction, input.examinerId);
    const current = await finalizeSandboxInTransaction(transaction, row, now, {
      kind: "submission",
      receivedAt: input.receivedAt,
    });
    return toSandboxAttemptView(current, now);
  });
}
