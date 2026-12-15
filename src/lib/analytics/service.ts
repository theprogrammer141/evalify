import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  attemptAnswers,
  attempts,
  evaluationQuestionMarks,
  evaluations,
  examinationEnrollments,
  examinationQuestions,
  examinations,
  questions,
} from "@/lib/db/schema";
import { attemptSnapshotSchema } from "@/lib/attempts/validation";
import {
  finalizeDueAttemptsForExamination,
  finalizeDueAttemptsForExaminer,
} from "@/lib/attempts/service";
import type { QuestionType } from "@/lib/attempts/types";
import { aggregateExaminationQuestionAnalytics } from "@/lib/analytics/calculator";
import {
  MIN_SAMPLE_THRESHOLD,
  type AnalyticsAttemptInput,
  type AssignedQuestionInput,
  type ExaminationAnalyticsReport,
  type ExaminerAnalyticsExaminationSummary,
  type LegacyQuestionMetadata,
  type QuestionAnalyticsDetailReport,
  type QuestionAnalyticsQuery,
} from "@/lib/analytics/types";

export class AnalyticsServiceError extends Error {
  constructor(
    readonly code: "not_found" | "question_not_found",
    readonly status: number,
  ) {
    super(code);
    this.name = "AnalyticsServiceError";
  }
}

function normalizeQuestionType(
  dbType: (typeof questions.$inferSelect)["type"],
): QuestionType {
  return dbType === "WRITTEN_RESPONSE" ? "WRITTEN" : dbType;
}

export async function listExaminerAnalyticsExaminations(
  examinerId: string,
): Promise<ExaminerAnalyticsExaminationSummary[]> {
  await finalizeDueAttemptsForExaminer(examinerId);
  const examRows = await db
    .select({
      id: examinations.id,
      title: examinations.title,
      status: examinations.status,
      opensAt: examinations.opensAt,
      closesAt: examinations.closesAt,
    })
    .from(examinations)
    .where(eq(examinations.examinerId, examinerId))
    .orderBy(desc(examinations.updatedAt), asc(examinations.title));

  if (examRows.length === 0) return [];

  const examIds = examRows.map((exam) => exam.id);
  const [questionCounts, enrollmentCounts, eligibleAttemptCounts] =
    await Promise.all([
      db
        .select({
          examinationId: examinationQuestions.examinationId,
          total: count(examinationQuestions.id),
        })
        .from(examinationQuestions)
        .where(inArray(examinationQuestions.examinationId, examIds))
        .groupBy(examinationQuestions.examinationId),
      db
        .select({
          examinationId: examinationEnrollments.examinationId,
          total: count(examinationEnrollments.id),
        })
        .from(examinationEnrollments)
        .where(inArray(examinationEnrollments.examinationId, examIds))
        .groupBy(examinationEnrollments.examinationId),
      db
        .select({
          examinationId: attempts.examinationId,
          total: count(attempts.id),
        })
        .from(attempts)
        .where(
          and(
            inArray(attempts.examinationId, examIds),
            inArray(attempts.status, ["SUBMITTED", "EXPIRED"]),
          ),
        )
        .groupBy(attempts.examinationId),
    ]);

  const questionsByExam = new Map(
    questionCounts.map((row) => [row.examinationId, Number(row.total)]),
  );
  const enrollmentsByExam = new Map(
    enrollmentCounts.map((row) => [row.examinationId, Number(row.total)]),
  );
  const eligibleByExam = new Map(
    eligibleAttemptCounts.map((row) => [row.examinationId, Number(row.total)]),
  );

  return examRows.map((exam) => ({
    id: exam.id,
    title: exam.title,
    status: exam.status,
    opensAt: exam.opensAt.toISOString(),
    closesAt: exam.closesAt.toISOString(),
    questionCount: questionsByExam.get(exam.id) ?? 0,
    eligibleAttemptCount: eligibleByExam.get(exam.id) ?? 0,
    enrolledCount: enrollmentsByExam.get(exam.id) ?? 0,
  }));
}

async function computeExaminationAnalytics(
  examinerId: string,
  examinationId: string,
  query?: QuestionAnalyticsQuery,
): Promise<ExaminationAnalyticsReport> {
  const [examination] = await db
    .select({
      id: examinations.id,
      title: examinations.title,
      status: examinations.status,
      opensAt: examinations.opensAt,
      closesAt: examinations.closesAt,
      durationMinutes: examinations.durationMinutes,
      totalMarks: examinations.totalMarks,
    })
    .from(examinations)
    .where(
      and(
        eq(examinations.id, examinationId),
        eq(examinations.examinerId, examinerId),
      ),
    )
    .limit(1);

  if (!examination) {
    throw new AnalyticsServiceError("not_found", 404);
  }

  await finalizeDueAttemptsForExamination(examinationId);

  const [
    enrollmentCountRow,
    inProgressCountRow,
    eligibleAttemptRows,
    assignedQuestionRows,
  ] = await Promise.all([
    db
      .select({ total: count(examinationEnrollments.id) })
      .from(examinationEnrollments)
      .where(eq(examinationEnrollments.examinationId, examinationId)),
    db
      .select({ total: count(attempts.id) })
      .from(attempts)
      .where(
        and(
          eq(attempts.examinationId, examinationId),
          eq(attempts.status, "IN_PROGRESS"),
        ),
      ),
    db
      .select({
        id: attempts.id,
        status: attempts.status,
        snapshot: attempts.snapshot,
        evaluationId: evaluations.id,
        evaluationStatus: evaluations.status,
      })
      .from(attempts)
      .leftJoin(evaluations, eq(attempts.id, evaluations.attemptId))
      .where(
        and(
          eq(attempts.examinationId, examinationId),
          inArray(attempts.status, ["SUBMITTED", "EXPIRED"]),
        ),
      ),
    db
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
      .where(eq(examinationQuestions.examinationId, examinationId))
      .orderBy(asc(examinationQuestions.position)),
  ]);

  const attemptIds = eligibleAttemptRows.map((row) => row.id);
  const [answerRows, manualMarkRows] =
    attemptIds.length > 0
      ? await Promise.all([
          db
            .select({
              attemptId: attemptAnswers.attemptId,
              questionId: attemptAnswers.snapshotQuestionId,
              answer: attemptAnswers.answer,
            })
            .from(attemptAnswers)
            .where(inArray(attemptAnswers.attemptId, attemptIds)),
          db
            .select({
              attemptId: evaluationQuestionMarks.attemptId,
              questionId: evaluationQuestionMarks.questionId,
              awardedMarks: evaluationQuestionMarks.awardedMarks,
            })
            .from(evaluationQuestionMarks)
            .where(
              and(
                inArray(evaluationQuestionMarks.attemptId, attemptIds),
                eq(evaluationQuestionMarks.source, "MANUAL"),
              ),
            ),
        ])
      : [[], []];

  const answersByAttempt = new Map<
    string,
    Map<string, (typeof answerRows)[number]["answer"]>
  >();
  for (const row of answerRows) {
    let map = answersByAttempt.get(row.attemptId);
    if (!map) {
      map = new Map();
      answersByAttempt.set(row.attemptId, map);
    }
    map.set(row.questionId, row.answer);
  }

  const manualMarksByAttempt = new Map<string, Map<string, number | null>>();
  for (const row of manualMarkRows) {
    let map = manualMarksByAttempt.get(row.attemptId);
    if (!map) {
      map = new Map();
      manualMarksByAttempt.set(row.attemptId, map);
    }
    map.set(row.questionId, row.awardedMarks);
  }

  // Parse snapshots and collect IDs of any legacy snapshot questions missing
  // category/difficulty so we can fetch fallback metadata without overwriting
  // any fields already recorded in the attempt snapshot.
  const legacyMissingMetadataIds = new Set<string>();
  const analyticsAttempts: AnalyticsAttemptInput[] = [];

  for (const row of eligibleAttemptRows) {
    const parsedSnapshot = attemptSnapshotSchema.safeParse(row.snapshot);
    if (!parsedSnapshot.success) {
      throw new Error("invalid_attempt_snapshot");
    }
    for (const question of parsedSnapshot.data.questions) {
      if (
        question.category === undefined ||
        question.difficulty === undefined
      ) {
        legacyMissingMetadataIds.add(question.id);
      }
    }
    analyticsAttempts.push({
      status: row.status,
      isSandbox: false,
      snapshot: parsedSnapshot.data,
      answers: answersByAttempt.get(row.id) ?? new Map(),
      evaluationStatus: row.evaluationStatus ?? null,
      manualMarksByQuestion: manualMarksByAttempt.get(row.id) ?? new Map(),
    });
  }

  const legacyQuestionMetadata = new Map<string, LegacyQuestionMetadata>();
  if (legacyMissingMetadataIds.size > 0) {
    const legacyRows = await db
      .select({
        id: questions.id,
        category: questions.category,
        difficulty: questions.difficulty,
      })
      .from(questions)
      .where(
        and(
          eq(questions.examinerId, examinerId),
          inArray(questions.id, [...legacyMissingMetadataIds]),
        ),
      );
    for (const row of legacyRows) {
      legacyQuestionMetadata.set(row.id, {
        category: row.category,
        difficulty: row.difficulty,
      });
    }
  }

  const assignedQuestions: AssignedQuestionInput[] = assignedQuestionRows.map(
    (row) => ({
      id: row.id,
      type: normalizeQuestionType(row.type),
      prompt: row.prompt,
      category: row.category,
      difficulty: row.difficulty,
      marks: row.marks,
      position: row.position,
      options: row.options,
      markingRules: row.markingRules,
    }),
  );

  // Use database clock for consistent generatedAt timestamp
  const [clockRow] = await db
    .select({
      now: sql<Date>`clock_timestamp()`.mapWith(examinations.opensAt),
    })
    .from(examinations)
    .where(eq(examinations.id, examinationId))
    .limit(1);

  return aggregateExaminationQuestionAnalytics({
    examination: {
      id: examination.id,
      title: examination.title,
      status: examination.status,
      opensAt: examination.opensAt.toISOString(),
      closesAt: examination.closesAt.toISOString(),
      durationMinutes: examination.durationMinutes,
      totalMarks: examination.totalMarks,
    },
    enrolledCount: Number(enrollmentCountRow[0]?.total ?? 0),
    inProgressAttemptCount: Number(inProgressCountRow[0]?.total ?? 0),
    attempts: analyticsAttempts,
    assignedQuestions,
    legacyQuestionMetadata,
    query,
    generatedAt: (clockRow?.now ?? new Date()).toISOString(),
  });
}

export async function getExaminerExaminationAnalytics(
  examinerId: string,
  examinationId: string,
  query?: QuestionAnalyticsQuery,
): Promise<ExaminationAnalyticsReport> {
  return computeExaminationAnalytics(examinerId, examinationId, query);
}

export async function getExaminerQuestionAnalyticsDetail(
  examinerId: string,
  examinationId: string,
  questionKey: string,
): Promise<QuestionAnalyticsDetailReport> {
  const report = await computeExaminationAnalytics(examinerId, examinationId);
  const question =
    report.questions.find((item) => item.snapshotKey === questionKey) ??
    report.questions.find((item) => item.questionId === questionKey);

  if (!question) {
    throw new AnalyticsServiceError("question_not_found", 404);
  }

  return {
    examination: report.examination,
    generatedAt: report.generatedAt,
    minimumSampleThreshold: MIN_SAMPLE_THRESHOLD,
    eligibleAttemptCount: report.overview.eligibleAttemptCount,
    question,
  };
}
