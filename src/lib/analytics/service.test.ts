import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { loadEnvConfig } from "@next/env";
import { eq, inArray } from "drizzle-orm";

loadEnvConfig(process.cwd());

test("question analytics service: real DB aggregation, authorization boundaries, live updates after submission & grading, and snapshot immutability", async () => {
  const { db, sql } = await import("@/lib/db");
  const {
    attemptAnswers,
    attempts,
    evaluationHistory,
    evaluationQuestionMarks,
    evaluations,
    examinationEnrollments,
    examinationQuestions,
    examinations,
    questions,
    users,
  } = await import("@/lib/db/schema");
  const {
    finalizeCandidateAttempt,
    saveCandidateAnswer,
    startCandidateAttempt,
  } = await import("@/lib/attempts/service");
  const {
    finalizeEvaluation,
    getExaminerEvaluation,
    updateManualGrade,
  } = await import("@/lib/evaluations/service");
  const {
    AnalyticsServiceError,
    getExaminerExaminationAnalytics,
    getExaminerQuestionAnalyticsDetail,
    listExaminerAnalyticsExaminations,
  } = await import("@/lib/analytics/service");

  const runId = randomUUID().slice(0, 8);
  const examinerAEmail = `qan-examiner-a-${runId}@test.evalify.local`;
  const examinerBEmail = `qan-examiner-b-${runId}@test.evalify.local`;
  const candEmails = Array.from(
    { length: 4 },
    (_, i) => `qan-cand-${i + 1}-${runId}@test.evalify.local`,
  );

  let examinerAId = "";
  let examinerBId = "";
  let candIds: string[] = [];
  let examId = "";
  let qSingleId = "";
  let qMultiId = "";
  let qWrittenId = "";
  let qUnusedId = "";

  const optS1 = randomUUID();
  const optS2 = randomUUID();
  const optM1 = randomUUID();
  const optM2 = randomUUID();
  const optM3 = randomUUID();

  try {
    const insertedUsers = await db
      .insert(users)
      .values([
        { email: examinerAEmail, passwordHash: "test-hash", role: "EXAMINER" },
        { email: examinerBEmail, passwordHash: "test-hash", role: "EXAMINER" },
        ...candEmails.map((email) => ({
          email,
          passwordHash: "test-hash",
          role: "CANDIDATE" as const,
        })),
      ])
      .returning({ id: users.id, email: users.email });

    examinerAId = insertedUsers.find((u) => u.email === examinerAEmail)!.id;
    examinerBId = insertedUsers.find((u) => u.email === examinerBEmail)!.id;
    candIds = candEmails.map(
      (email) => insertedUsers.find((u) => u.email === email)!.id,
    );

    const now = new Date();
    const [exam] = await db
      .insert(examinations)
      .values({
        examinerId: examinerAId,
        title: `Analytics Integration Exam ${runId}`,
        instructions: "Answer carefully.",
        status: "PUBLISHED",
        totalMarks: 15,
        publishedAt: now,
        opensAt: new Date(now.getTime() - 60_000),
        closesAt: new Date(now.getTime() + 3_600_000),
        durationMinutes: 60,
      })
      .returning({ id: examinations.id });
    examId = exam.id;

    const insertedQuestions = await db
      .insert(questions)
      .values([
        {
          examinerId: examinerAId,
          type: "SINGLE_CHOICE",
          prompt: "Original single-choice prompt",
          category: "Databases",
          difficulty: "EASY",
          marks: 2,
          options: [
            { id: optS1, text: "B-tree" },
            { id: optS2, text: "Heap" },
          ],
          markingRules: { correctOptionId: optS1 },
        },
        {
          examinerId: examinerAId,
          type: "MULTIPLE_SELECT",
          prompt: "Select ACID properties",
          category: "Databases",
          difficulty: "MEDIUM",
          marks: 3,
          options: [
            { id: optM1, text: "Atomicity" },
            { id: optM2, text: "Isolation" },
            { id: optM3, text: "Volatility" },
          ],
          markingRules: { correctOptionIds: [optM1, optM2] },
        },
        {
          examinerId: examinerAId,
          type: "WRITTEN_RESPONSE",
          prompt: "Explain MVCC in PostgreSQL",
          category: "Internals",
          difficulty: "HARD",
          marks: 10,
          options: [],
          markingRules: { rubric: "Explain tuple versions and snapshots." },
        },
      ])
      .returning({ id: questions.id, type: questions.type });

    qSingleId = insertedQuestions.find((q) => q.type === "SINGLE_CHOICE")!.id;
    qMultiId = insertedQuestions.find((q) => q.type === "MULTIPLE_SELECT")!.id;
    qWrittenId = insertedQuestions.find(
      (q) => q.type === "WRITTEN_RESPONSE",
    )!.id;

    // Also create a 4th question added later (after attempts) to verify NO_DATA state alongside active questions
    const [unusedQuestion] = await db
      .insert(questions)
      .values({
        examinerId: examinerAId,
        type: "SINGLE_CHOICE",
        prompt: "Unattempted question added to exam",
        category: "Networking",
        difficulty: "EASY",
        marks: 1,
        options: [
          { id: optS1, text: "TCP" },
          { id: optS2, text: "UDP" },
        ],
        markingRules: { correctOptionId: optS1 },
      })
      .returning({ id: questions.id });
    qUnusedId = unusedQuestion.id;

    await db.insert(examinationQuestions).values([
      { examinationId: examId, questionId: qSingleId, position: 1, marks: 2 },
      { examinationId: examId, questionId: qMultiId, position: 2, marks: 3 },
      { examinationId: examId, questionId: qWrittenId, position: 3, marks: 10 },
    ]);

    // Enroll all 4 candidates (cand4 will NEVER start -> tests never-started exclusion!)
    await db.insert(examinationEnrollments).values(
      candIds.map((candidateId) => ({
        examinationId: examId,
        candidateId,
      })),
    );

    // 1. Authorization check: Examiner B CANNOT access Examiner A's analytics
    await assert.rejects(
      () => getExaminerExaminationAnalytics(examinerBId, examId),
      (err: unknown) =>
        err instanceof AnalyticsServiceError &&
        err.code === "not_found" &&
        err.status === 404,
    );

    // 2. Initial state with 0 submitted attempts -> all 3 assigned questions show NO_DATA
    const initial = await getExaminerExaminationAnalytics(examinerAId, examId);
    assert.equal(initial.overview.eligibleAttemptCount, 0);
    assert.equal(initial.overview.totalQuestions, 3);
    assert.equal(initial.overview.questionsWithoutResponses, 3);
    assert.ok(initial.questions.every((q) => q.dataStatus === "NO_DATA"));

    // 3. Cand 1 starts, answers all 3, and submits (SUBMITTED)
    const attempt1 = await startCandidateAttempt(candIds[0], examId);
    await saveCandidateAnswer({
      candidateId: candIds[0],
      attemptId: attempt1.id,
      questionId: qSingleId,
      revision: 1,
      answer: { kind: "single", optionId: optS1 },
      markedForReview: false,
      receivedAt: new Date(),
    });
    await saveCandidateAnswer({
      candidateId: candIds[0],
      attemptId: attempt1.id,
      questionId: qMultiId,
      revision: 1,
      answer: { kind: "multiple", optionIds: [optM1, optM2] },
      markedForReview: false,
      receivedAt: new Date(),
    });
    await saveCandidateAnswer({
      candidateId: candIds[0],
      attemptId: attempt1.id,
      questionId: qWrittenId,
      revision: 1,
      answer: {
        kind: "written",
        text: "Confidential candidate 1 written text that must never leak",
      },
      markedForReview: false,
      receivedAt: new Date(),
    });
    await finalizeCandidateAttempt({
      candidateId: candIds[0],
      attemptId: attempt1.id,
      receivedAt: new Date(),
    });

    // 4. Seed Cand 2 (EXPIRED / auto-submitted) and Cand 3 (IN_PROGRESS — excluded!) in batched inserts
    const [attempt1Row] = await db
      .select({ snapshot: attempts.snapshot })
      .from(attempts)
      .where(eq(attempts.id, attempt1.id))
      .limit(1);

    const attempt2Id = randomUUID();
    const attempt3Id = randomUUID();
    await db.insert(attempts).values([
      {
        id: attempt2Id,
        examinationId: examId,
        candidateId: candIds[1],
        status: "EXPIRED",
        startedAt: new Date(now.getTime() - 30_000),
        expiresAt: new Date(now.getTime() - 5_000),
        finalizedAt: new Date(now.getTime() - 5_000),
        snapshot: attempt1Row.snapshot,
      },
      {
        id: attempt3Id,
        examinationId: examId,
        candidateId: candIds[2],
        status: "IN_PROGRESS",
        startedAt: now,
        expiresAt: new Date(now.getTime() + 1_800_000),
        finalizedAt: null,
        snapshot: attempt1Row.snapshot,
      },
    ]);

    await db.insert(attemptAnswers).values([
      {
        attemptId: attempt2Id,
        snapshotQuestionId: qSingleId,
        answer: { kind: "single", optionId: optS2 },
        markedForReview: false,
        revision: 1,
      },
      {
        attemptId: attempt2Id,
        snapshotQuestionId: qMultiId,
        answer: null,
        markedForReview: false,
        revision: 0,
      },
      {
        attemptId: attempt2Id,
        snapshotQuestionId: qWrittenId,
        answer: { kind: "written", text: "Candidate 2 ungraded essay" },
        markedForReview: false,
        revision: 1,
      },
      {
        attemptId: attempt3Id,
        snapshotQuestionId: qSingleId,
        answer: { kind: "single", optionId: optS1 },
        markedForReview: false,
        revision: 1,
      },
      {
        attemptId: attempt3Id,
        snapshotQuestionId: qMultiId,
        answer: null,
        markedForReview: false,
        revision: 0,
      },
      {
        attemptId: attempt3Id,
        snapshotQuestionId: qWrittenId,
        answer: null,
        markedForReview: false,
        revision: 0,
      },
    ]);

    // 6. Verify analytics before written grading is finalized
    const beforeGrading = await getExaminerExaminationAnalytics(
      examinerAId,
      examId,
    );
    assert.equal(beforeGrading.overview.eligibleAttemptCount, 2);
    assert.equal(beforeGrading.overview.submittedAttemptCount, 1);
    assert.equal(beforeGrading.overview.autoSubmittedAttemptCount, 1);
    assert.equal(beforeGrading.overview.inProgressAttemptCount, 1);
    assert.equal(beforeGrading.overview.neverStartedCount, 1);

    const writtenBefore = beforeGrading.questions.find(
      (q) => q.questionId === qWrittenId,
    )!;
    assert.equal(writtenBefore.dataStatus, "PENDING_GRADING");
    assert.equal(writtenBefore.averageMarks, null);
    assert.equal(writtenBefore.observedDifficulty, null);
    assert.equal(writtenBefore.writtenGrading?.gradedCount, 0);
    assert.equal(writtenBefore.writtenGrading?.ungradedCount, 2);

    // 7. Examiner grades Cand 1's written question (8/10) and finalizes Cand 1's evaluation
    // Cand 2 remains ungraded -> MUST NOT be treated as 0!
    const eval1 = await getExaminerEvaluation(examinerAId, attempt1.id);
    const updatedEval1 = await updateManualGrade({
      examinerId: examinerAId,
      attemptId: attempt1.id,
      questionId: qWrittenId,
      expectedRevision: eval1.revision,
      awardedMarks: 8,
      feedback: "Strong answer",
    });
    await finalizeEvaluation({
      examinerId: examinerAId,
      attemptId: attempt1.id,
      expectedRevision: updatedEval1.revision,
    });

    const afterGrading = await getExaminerExaminationAnalytics(
      examinerAId,
      examId,
    );
    const writtenAfter = afterGrading.questions.find(
      (q) => q.questionId === qWrittenId,
    )!;
    assert.equal(writtenAfter.writtenGrading?.gradedCount, 1);
    assert.equal(writtenAfter.writtenGrading?.ungradedCount, 1);
    assert.equal(writtenAfter.averageMarks, 8);
    assert.equal(writtenAfter.observedDifficulty, 0.8); // Pw = 8 / (1 * 10)
    assert.equal(writtenAfter.dataStatus, "LIMITED_DATA"); // n=1 < 5
    assert.equal(writtenAfter.observedDifficultyBand, null);

    // Privacy check: candidate emails & written response text must NOT appear in payload
    const serialized = JSON.stringify(afterGrading);
    for (const email of candEmails) {
      assert.equal(serialized.includes(email), false);
    }
    assert.equal(
      serialized.includes("Confidential candidate 1 written text"),
      false,
    );

    // 8. Edit question-bank item (prompt, marks, answer key, difficulty, category) AFTER attempts!
    // Historical snapshot analytics MUST NOT change!
    await db
      .update(questions)
      .set({
        prompt: "COMPLETELY CHANGED PROMPT",
        category: "ChangedCategory",
        difficulty: "HARD",
        marks: 99,
        markingRules: { correctOptionId: optS2 },
      })
      .where(eq(questions.id, qSingleId));

    const afterEdit = await getExaminerExaminationAnalytics(
      examinerAId,
      examId,
    );
    const singleAfterEdit = afterEdit.questions.find(
      (q) => q.questionId === qSingleId,
    )!;
    assert.equal(singleAfterEdit.prompt, "Original single-choice prompt");
    assert.equal(singleAfterEdit.category, "Databases");
    assert.equal(singleAfterEdit.configuredDifficulty, "EASY");
    assert.equal(singleAfterEdit.marks, 2);
    assert.equal(singleAfterEdit.correctCount, 1); // Still graded against optS1!
    assert.equal(singleAfterEdit.isHistoricalSnapshot, true);

    // 9. Detail endpoint returns exact question detail and enforces ownership
    const detail = await getExaminerQuestionAnalyticsDetail(
      examinerAId,
      examId,
      singleAfterEdit.snapshotKey,
    );
    assert.equal(detail.question.questionId, qSingleId);
    assert.equal(detail.question.distribution.kind, "SINGLE_CHOICE");

    await assert.rejects(
      () =>
        getExaminerQuestionAnalyticsDetail(
          examinerBId,
          examId,
          singleAfterEdit.snapshotKey,
        ),
      (err: unknown) =>
        err instanceof AnalyticsServiceError && err.code === "not_found",
    );

    // 10. Add unused question to exam after attempts -> verify NO_DATA alongside populated questions
    await db.insert(examinationQuestions).values({
      examinationId: examId,
      questionId: qUnusedId,
      position: 4,
      marks: 1,
    });
    const withUnused = await getExaminerExaminationAnalytics(
      examinerAId,
      examId,
    );
    const unusedAnalytics = withUnused.questions.find(
      (q) => q.questionId === qUnusedId,
    )!;
    assert.equal(unusedAnalytics.dataStatus, "NO_DATA");
    assert.equal(unusedAnalytics.eligibleCount, 0);
    assert.equal(unusedAnalytics.correctRate, null);

    // 11. Listing examinations for analytics scopes strictly to examiner
    const examListA = await listExaminerAnalyticsExaminations(examinerAId);
    const examListB = await listExaminerAnalyticsExaminations(examinerBId);
    const matchedA = examListA.find((item) => item.id === examId);
    assert.ok(matchedA);
    assert.equal(matchedA.eligibleAttemptCount, 2);
    assert.equal(
      examListB.some((item) => item.id === examId),
      false,
    );
  } finally {
    // Cleanup in reverse dependency order
    if (examId) {
      const attemptRows = await db
        .select({ id: attempts.id })
        .from(attempts)
        .where(eq(attempts.examinationId, examId));
      const attemptIds = attemptRows.map((a) => a.id);

      if (attemptIds.length > 0) {
        const evalRows = await db
          .select({ id: evaluations.id })
          .from(evaluations)
          .where(inArray(evaluations.attemptId, attemptIds));
        const evalIds = evalRows.map((e) => e.id);
        if (evalIds.length > 0) {
          await db
            .delete(evaluationHistory)
            .where(inArray(evaluationHistory.evaluationId, evalIds));
          await db
            .delete(evaluationQuestionMarks)
            .where(inArray(evaluationQuestionMarks.evaluationId, evalIds));
          await db
            .delete(evaluations)
            .where(inArray(evaluations.id, evalIds));
        }
        await db
          .delete(attemptAnswers)
          .where(inArray(attemptAnswers.attemptId, attemptIds));
        await db.delete(attempts).where(inArray(attempts.id, attemptIds));
      }

      await db
        .delete(examinationEnrollments)
        .where(eq(examinationEnrollments.examinationId, examId));
      await db
        .delete(examinationQuestions)
        .where(eq(examinationQuestions.examinationId, examId));
      await db.delete(examinations).where(eq(examinations.id, examId));
    }

    const qIds = [qSingleId, qMultiId, qWrittenId, qUnusedId].filter(Boolean);
    if (qIds.length > 0) {
      await db.delete(questions).where(inArray(questions.id, qIds));
    }

    const allUserIds = [examinerAId, examinerBId, ...candIds].filter(Boolean);
    if (allUserIds.length > 0) {
      await db.delete(users).where(inArray(users.id, allUserIds));
    }

    await sql.end({ timeout: 5 });
  }
});
