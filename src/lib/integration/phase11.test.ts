import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { loadEnvConfig } from "@next/env";
import { eq, inArray } from "drizzle-orm";

loadEnvConfig(process.cwd());

test("Phase 11 integration: draft isolation, sandbox isolation, expired auto-finalization, concurrency, and published results", async () => {
  const { db, sql } = await import("@/lib/db");
  const {
    attemptAnswers,
    attempts,
    evaluationHistory,
    evaluationQuestionMarks,
    evaluations,
    examinationEnrollments,
    examinationQuestions,
    examinationReports,
    examinations,
    issuedReports,
    monitoringEvents,
    questions,
    sandboxAttempts,
    users,
  } = await import("@/lib/db/schema");
  const {
    addQuestionToExamination,
    createBankQuestion,
    createExamination,
    enrollCandidate,
    publishExamination,
  } = await import("@/lib/examinations/service");
  const {
    AttemptServiceError,
    finalizeCandidateAttempt,
    listCandidateExaminations,
    saveCandidateAnswer,
    startCandidateAttempt,
  } = await import("@/lib/attempts/service");
  const {
    SandboxServiceError,
    saveSandboxAnswer,
    startOrResetSandboxAttempt,
    submitSandboxAttempt,
  } = await import("@/lib/sandbox/service");
  const { getMonitoringDashboard } = await import("@/lib/monitoring/service");
  const {
    finalizeEvaluation,
    getExaminerEvaluation,
    listExaminerEvaluations,
    publishEvaluation,
    updateManualGrade,
  } = await import("@/lib/evaluations/service");
  const {
    getExaminerPerformanceReport,
    getPublicReportVerification,
    issueCandidateResultReport,
    listCandidatePublishedResults,
    revokeCandidateResultReport,
  } = await import("@/lib/reports/service");
  const { getExaminerExaminationAnalytics } = await import(
    "@/lib/analytics/service"
  );

  const runId = randomUUID().slice(0, 8);
  const examinerAEmail = `p11-examiner-a-${runId}@test.evalify.local`;
  const examinerBEmail = `p11-examiner-b-${runId}@test.evalify.local`;
  const adminEmail = `p11-admin-${runId}@test.evalify.local`;
  const cand1Email = `p11-cand-1-${runId}@test.evalify.local`;
  const cand2Email = `p11-cand-2-${runId}@test.evalify.local`;

  let examinerAId = "";
  let examinerBId = "";
  let adminId = "";
  let cand1Id = "";
  let cand2Id = "";
  let examId = "";
  const createdQuestionIds: string[] = [];

  try {
    const insertedUsers = await db
      .insert(users)
      .values([
        { email: examinerAEmail, passwordHash: "test-hash", role: "EXAMINER" },
        { email: examinerBEmail, passwordHash: "test-hash", role: "EXAMINER" },
        { email: adminEmail, passwordHash: "test-hash", role: "ADMIN" },
        { email: cand1Email, passwordHash: "test-hash", role: "CANDIDATE" },
        { email: cand2Email, passwordHash: "test-hash", role: "CANDIDATE" },
      ])
      .returning({ id: users.id, email: users.email });

    examinerAId = insertedUsers.find((u) => u.email === examinerAEmail)!.id;
    examinerBId = insertedUsers.find((u) => u.email === examinerBEmail)!.id;
    adminId = insertedUsers.find((u) => u.email === adminEmail)!.id;
    cand1Id = insertedUsers.find((u) => u.email === cand1Email)!.id;
    cand2Id = insertedUsers.find((u) => u.email === cand2Email)!.id;

    // 1. Examiner A creates 3 questions (MCQ, multi-select, written) and a DRAFT exam
    const optS1 = randomUUID();
    const optS2 = randomUUID();
    const optM1 = randomUUID();
    const optM2 = randomUUID();
    const optM3 = randomUUID();

    const qSingle = await createBankQuestion(examinerAId, {
      type: "SINGLE_CHOICE",
      prompt: "Which protocol provides reliable ordered byte streams?",
      category: "Networking",
      difficulty: "EASY",
      marks: 2,
      markingGuidelines: "",
      options: [
        { id: optS1, text: "TCP" },
        { id: optS2, text: "UDP" },
      ],
      answerKey: [optS1],
    });
    const qMulti = await createBankQuestion(examinerAId, {
      type: "MULTIPLE_SELECT",
      prompt: "Select all ACID properties.",
      category: "Databases",
      difficulty: "MEDIUM",
      marks: 4,
      markingGuidelines: "",
      options: [
        { id: optM1, text: "Atomicity" },
        { id: optM2, text: "Durability" },
        { id: optM3, text: "Eventual consistency" },
      ],
      answerKey: [optM1, optM2],
    });
    const qWritten = await createBankQuestion(examinerAId, {
      type: "WRITTEN_RESPONSE",
      prompt: "Explain why server-enforced deadlines matter in online exams.",
      category: "Reliability",
      difficulty: "HARD",
      marks: 6,
      markingGuidelines: "Mention clock manipulation and atomic finalization.",
      options: [],
      answerKey: [],
    });
    createdQuestionIds.push(qSingle.id, qMulti.id, qWritten.id);

    const now = Date.now();
    const exam = await createExamination(examinerAId, {
      title: `Phase 11 Integration Exam ${runId}`,
      instructions: "Complete all three questions.",
      startsAt: new Date(now - 120_000).toISOString(),
      endsAt: new Date(now + 3_600_000).toISOString(),
      durationMinutes: 45,
      randomizeQuestions: false,
      randomizeOptions: false,
    });
    examId = exam.id;

    // Verify addQuestionToExamination returns full question contract (H2 fix)
    const assignedSingle = await addQuestionToExamination(
      examinerAId,
      examId,
      qSingle.id,
    );
    assert.equal(assignedSingle.status, "added");
    if (assignedSingle.status === "added") {
      assert.equal(assignedSingle.question.prompt, qSingle.prompt);
      assert.equal(assignedSingle.question.sourceQuestionId, qSingle.id);
      assert.equal(assignedSingle.question.type, "SINGLE_CHOICE");
    }
    await addQuestionToExamination(examinerAId, examId, qMulti.id);
    await addQuestionToExamination(examinerAId, examId, qWritten.id);
    await enrollCandidate(examinerAId, examId, cand1Id);
    await enrollCandidate(examinerAId, examId, cand2Id);

    // 2. C2 Check: Candidate MUST NOT see DRAFT exam in candidate listing or start it
    const draftList = await listCandidateExaminations(cand1Id);
    assert.equal(
      draftList.examinations.some((item) => item.id === examId),
      false,
      "Draft examinations must never appear in candidate listings",
    );
    await assert.rejects(
      () => startCandidateAttempt(cand1Id, examId),
      (err: unknown) =>
        err instanceof AttemptServiceError &&
        err.code === "exam_not_available" &&
        err.status === 409,
    );

    // L1 Check: ADMIN must NOT access DRAFT exam via monitoring
    const adminDraftMonitor = await getMonitoringDashboard(examId, {
      userId: adminId,
      isAdmin: true,
    });
    assert.equal(adminDraftMonitor, null);

    // 3. C1 Check: Examination Sandbox works on DRAFT exam and is 100% isolated
    await assert.rejects(
      () => startOrResetSandboxAttempt(examinerBId, examId),
      (err: unknown) =>
        err instanceof SandboxServiceError &&
        err.code === "not_found" &&
        err.status === 404,
    );

    const sandbox = await startOrResetSandboxAttempt(examinerAId, examId);
    assert.equal(sandbox.isSandbox, true);
    assert.equal(sandbox.status, "IN_PROGRESS");
    assert.equal(sandbox.gradingSummary, null);
    assert.equal(sandbox.questions.length, 3);
    // Candidate-safe while active: no markingRules exposed
    for (const q of sandbox.questions) {
      assert.equal("markingRules" in q, false);
    }

    await saveSandboxAnswer({
      examinerId: examinerAId,
      examinationId: examId,
      questionId: qSingle.id,
      revision: 1,
      answer: { kind: "single", optionId: optS1 },
      markedForReview: false,
      receivedAt: new Date(),
    });
    await saveSandboxAnswer({
      examinerId: examinerAId,
      examinationId: examId,
      questionId: qMulti.id,
      revision: 1,
      answer: { kind: "multiple", optionIds: [optM1, optM2] },
      markedForReview: true,
      receivedAt: new Date(),
    });
    const submittedSandbox = await submitSandboxAttempt({
      examinerId: examinerAId,
      examinationId: examId,
      receivedAt: new Date(),
    });
    assert.equal(submittedSandbox.status, "SUBMITTED");
    assert.ok(submittedSandbox.gradingSummary);
    assert.equal(submittedSandbox.gradingSummary.autoMarks, 6);
    assert.equal(submittedSandbox.gradingSummary.autoMaximumMarks, 6);
    assert.equal(submittedSandbox.gradingSummary.manualMaximumMarks, 6);

    // Verify ZERO rows entered official tables from sandbox activity
    const [officialAttemptsAfterSandbox, officialEvalsAfterSandbox, officialEventsAfterSandbox] =
      await Promise.all([
        db
          .select({ id: attempts.id })
          .from(attempts)
          .where(eq(attempts.examinationId, examId)),
        db
          .select({ id: evaluations.id })
          .from(evaluations)
          .where(eq(evaluations.examinerId, examinerAId)),
        db
          .select({ id: monitoringEvents.id })
          .from(monitoringEvents)
          .where(eq(monitoringEvents.examinationId, examId)),
      ]);
    assert.equal(officialAttemptsAfterSandbox.length, 0);
    assert.equal(officialEvalsAfterSandbox.length, 0);
    assert.equal(officialEventsAfterSandbox.length, 0);

    // 4. Publish exam -> Candidate 1 sees it, starts (idempotent under concurrent requests)
    const published = await publishExamination(examinerAId, examId);
    assert.equal(published.status, "published");

    // ADMIN can now monitor the PUBLISHED exam
    const adminPublishedMonitor = await getMonitoringDashboard(examId, {
      userId: adminId,
      isAdmin: true,
    });
    assert.ok(adminPublishedMonitor);
    assert.equal(adminPublishedMonitor.counts.enrolled, 2);
    assert.equal(adminPublishedMonitor.counts.started, 0);

    const [startA, startB] = await Promise.all([
      startCandidateAttempt(cand1Id, examId),
      startCandidateAttempt(cand1Id, examId),
    ]);
    assert.equal(startA.id, startB.id);

    // Save answers and verify stale revision rejection & idempotent retry
    const save1 = await saveCandidateAnswer({
      candidateId: cand1Id,
      attemptId: startA.id,
      questionId: qSingle.id,
      revision: 1,
      answer: { kind: "single", optionId: optS1 },
      markedForReview: false,
      receivedAt: new Date(),
    });
    assert.equal(save1.revision, 1);

    // Idempotent retry with same revision & payload succeeds
    const retrySame = await saveCandidateAnswer({
      candidateId: cand1Id,
      attemptId: startA.id,
      questionId: qSingle.id,
      revision: 1,
      answer: { kind: "single", optionId: optS1 },
      markedForReview: false,
      receivedAt: new Date(),
    });
    assert.equal(retrySame.revision, 1);

    // Newer revision accepted, older revision rejected
    await saveCandidateAnswer({
      candidateId: cand1Id,
      attemptId: startA.id,
      questionId: qMulti.id,
      revision: 1,
      answer: { kind: "multiple", optionIds: [optM1, optM2] },
      markedForReview: false,
      receivedAt: new Date(),
    });
    await saveCandidateAnswer({
      candidateId: cand1Id,
      attemptId: startA.id,
      questionId: qWritten.id,
      revision: 1,
      answer: { kind: "written", text: "Server timestamps enforce fairness." },
      markedForReview: false,
      receivedAt: new Date(),
    });
    await assert.rejects(
      () =>
        saveCandidateAnswer({
          candidateId: cand1Id,
          attemptId: startA.id,
          questionId: qSingle.id,
          revision: 1,
          answer: { kind: "single", optionId: optS2 },
          markedForReview: false,
          receivedAt: new Date(),
        }),
      (err: unknown) =>
        err instanceof AttemptServiceError &&
        err.code === "revision_conflict" &&
        err.status === 409,
    );

    // Concurrent manual submissions converge cleanly
    const [subA, subB] = await Promise.all([
      finalizeCandidateAttempt({
        candidateId: cand1Id,
        attemptId: startA.id,
        receivedAt: new Date(),
      }),
      finalizeCandidateAttempt({
        candidateId: cand1Id,
        attemptId: startA.id,
        receivedAt: new Date(),
      }),
    ]);
    assert.equal(subA.status, "SUBMITTED");
    assert.equal(subB.status, "SUBMITTED");

    // Answers rejected after finalization
    await assert.rejects(
      () =>
        saveCandidateAnswer({
          candidateId: cand1Id,
          attemptId: startA.id,
          questionId: qSingle.id,
          revision: 2,
          answer: { kind: "single", optionId: optS2 },
          markedForReview: false,
          receivedAt: new Date(),
        }),
      (err: unknown) =>
        err instanceof AttemptServiceError &&
        err.code === "attempt_finalized" &&
        err.status === 409,
    );

    // 5. H1 Check: Candidate 2's attempt expires while disconnected (still IN_PROGRESS in DB)
    const cand2Attempt = await startCandidateAttempt(cand2Id, examId);
    await saveCandidateAnswer({
      candidateId: cand2Id,
      attemptId: cand2Attempt.id,
      questionId: qSingle.id,
      revision: 1,
      answer: { kind: "single", optionId: optS2 },
      markedForReview: false,
      receivedAt: new Date(),
    });
    await db
      .update(attempts)
      .set({
        startedAt: new Date(Date.now() - 120_000),
        expiresAt: new Date(Date.now() - 5_000),
      })
      .where(eq(attempts.id, cand2Attempt.id));

    // Examiner listing evaluations auto-finalizes Cand 2's expired attempt immediately!
    const evalQueue = await listExaminerEvaluations(examinerAId);
    const cand2EvalRow = evalQueue.find(
      (item) => item.attemptId === cand2Attempt.id,
    );
    assert.ok(
      cand2EvalRow,
      "Expired-while-offline attempt must auto-finalize and appear in evaluations",
    );

    // Analytics & Performance report reflect both real attempts and zero sandbox attempts
    const [analytics, performance] = await Promise.all([
      getExaminerExaminationAnalytics(examinerAId, examId),
      getExaminerPerformanceReport(examinerAId, examId),
    ]);
    assert.equal(analytics.overview.eligibleAttemptCount, 2);
    assert.equal(analytics.overview.submittedAttemptCount, 1);
    assert.equal(analytics.overview.autoSubmittedAttemptCount, 1);
    assert.equal(performance.submittedCount, 2);

    // 6. Grading -> Publication -> Candidate Published Results -> Official PDF & Verification
    const eval1 = await getExaminerEvaluation(examinerAId, startA.id);
    assert.equal(eval1.autoMarks, 6);
    assert.equal(eval1.status, "AWAITING_MANUAL");

    // Unpublished result is NOT visible to candidate
    const beforePublishResults = await listCandidatePublishedResults(cand1Id);
    assert.equal(beforePublishResults.length, 0);

    const graded1 = await updateManualGrade({
      examinerId: examinerAId,
      attemptId: startA.id,
      questionId: qWritten.id,
      expectedRevision: eval1.revision,
      awardedMarks: 5,
      feedback: "Clear explanation of server-authoritative deadlines.",
    });
    const finalized1 = await finalizeEvaluation({
      examinerId: examinerAId,
      attemptId: startA.id,
      expectedRevision: graded1.revision,
    });
    assert.equal(finalized1.status, "FINALIZED");
    assert.equal(finalized1.totalMarks, 11);

    // Still hidden before explicit publication
    assert.equal((await listCandidatePublishedResults(cand1Id)).length, 0);

    await publishEvaluation({ examinerId: examinerAId, attemptId: startA.id });

    // Immediately visible to Cand 1 (and NOT visible to Cand 2!)
    const afterPublishResults = await listCandidatePublishedResults(cand1Id);
    assert.equal(afterPublishResults.length, 1);
    assert.equal(afterPublishResults[0].totalMarks, 11);
    assert.equal(afterPublishResults[0].maximumMarks, 12);
    assert.equal(afterPublishResults[0].issuedReport, null);
    assert.equal((await listCandidatePublishedResults(cand2Id)).length, 0);

    // Issue official verifiable report & verify public privacy
    const issued = await issueCandidateResultReport(examinerAId, startA.id);
    const verificationValid = await getPublicReportVerification(
      issued.verificationToken,
    );
    assert.equal(verificationValid.status, "valid");
    assert.equal(
      JSON.stringify(verificationValid).includes(cand1Email),
      false,
      "Public verification must not leak candidate email",
    );

    const afterIssueResults = await listCandidatePublishedResults(cand1Id);
    assert.equal(afterIssueResults[0].issuedReport?.id, issued.id);
    assert.equal(afterIssueResults[0].issuedReport?.status, "VALID");

    // Revoke report -> public verification reflects revoked
    await revokeCandidateResultReport(examinerAId, issued.id);
    const verificationRevoked = await getPublicReportVerification(
      issued.verificationToken,
    );
    assert.equal(verificationRevoked.status, "revoked");
  } finally {
    if (examId) {
      await db
        .delete(sandboxAttempts)
        .where(eq(sandboxAttempts.examinationId, examId));
      await db
        .delete(issuedReports)
        .where(eq(issuedReports.examinationId, examId));
      await db
        .delete(examinationReports)
        .where(eq(examinationReports.examinationId, examId));
      const examAttempts = await db
        .select({ id: attempts.id })
        .from(attempts)
        .where(eq(attempts.examinationId, examId));
      const attemptIds = examAttempts.map((a) => a.id);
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
    if (createdQuestionIds.length > 0) {
      await db
        .delete(questions)
        .where(inArray(questions.id, createdQuestionIds));
    }
    const allUsers = [
      examinerAId,
      examinerBId,
      adminId,
      cand1Id,
      cand2Id,
    ].filter(Boolean);
    if (allUsers.length > 0) {
      await db.delete(users).where(inArray(users.id, allUsers));
    }
    await sql.end({ timeout: 5 });
  }
});
