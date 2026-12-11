import { randomBytes, randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";
import bcrypt from "bcryptjs";
import postgres from "postgres";
import { expect, test } from "@playwright/test";
import { connectPostgresSocket } from "@/lib/db/socket";

test("unified lifecycle: enrollment -> delivery -> monitoring -> grading -> reports", async ({
  playwright,
  baseURL,
}) => {
  test.setTimeout(180_000);
  loadEnvConfig(process.cwd());
  const connectionString = process.env.DATABASE_URL;
  test.skip(!connectionString, "Requires DATABASE_URL");

  const sql = postgres(connectionString!, {
    max: 1,
    connect_timeout: 30,
    prepare: false,
    ssl: "require",
    socket: connectPostgresSocket,
  });

  const runId = randomUUID();
  const examinerId = randomUUID();
  const candidateId = randomUUID();
  const examinerEmail = `unified-examiner-${runId}@example.test`;
  const candidateEmail = `unified-candidate-${runId}@example.test`;
  const examinerPassword = randomBytes(24).toString("base64url");
  const candidatePassword = randomBytes(24).toString("base64url");

  const [examinerHash, candidateHash] = await Promise.all([
    bcrypt.hash(examinerPassword, 4),
    bcrypt.hash(candidatePassword, 4),
  ]);

  await sql`
    INSERT INTO users (id, email, password_hash, role)
    VALUES
      (${examinerId}, ${examinerEmail}, ${examinerHash}, 'EXAMINER'),
      (${candidateId}, ${candidateEmail}, ${candidateHash}, 'CANDIDATE')
  `;

  const examinerApi = await playwright.request.newContext({ baseURL });
  const candidateApi = await playwright.request.newContext({ baseURL });

  let examinationId: string | null = null;
  let questionId: string | null = null;

  try {
    // Sign in both accounts
    const examinerSignIn = await examinerApi.post("/api/v1/auth/sign-in", {
      data: { email: examinerEmail, password: examinerPassword },
    });
    expect(examinerSignIn.status()).toBe(200);

    const candidateSignIn = await candidateApi.post("/api/v1/auth/sign-in", {
      data: { email: candidateEmail, password: candidatePassword },
    });
    expect(candidateSignIn.status()).toBe(200);

    // 1. Examiner creates a question, examination, attaches question, enrolls candidate, and publishes
    const optionA = randomUUID();
    const optionB = randomUUID();
    const createQuestionRes = await examinerApi.post("/api/v1/examiner/questions", {
      data: {
        type: "SINGLE_CHOICE",
        prompt: `Unified lifecycle question ${runId}`,
        category: "Integration",
        difficulty: "EASY",
        marks: 5,
        markingGuidelines: "",
        options: [
          { id: optionA, text: "Correct answer" },
          { id: optionB, text: "Distractor" },
        ],
        answerKey: [optionA],
      },
    });
    expect(createQuestionRes.status()).toBe(201);
    questionId = ((await createQuestionRes.json()) as { question: { id: string } })
      .question.id;

    const now = Date.now();
    const createExamRes = await examinerApi.post("/api/v1/examiner/examinations", {
      data: {
        title: `Unified Lifecycle Exam ${runId}`,
        instructions: "Answer all questions before submitting.",
        startsAt: new Date(now - 60_000).toISOString(),
        endsAt: new Date(now + 60 * 60_000).toISOString(),
        durationMinutes: 30,
        randomizeQuestions: false,
        randomizeOptions: false,
      },
    });
    expect(createExamRes.status()).toBe(201);
    examinationId = (
      (await createExamRes.json()) as { examination: { id: string } }
    ).examination.id;

    const assignQuestionRes = await examinerApi.post(
      `/api/v1/examiner/examinations/${examinationId}/questions`,
      { data: { questionId } },
    );
    expect(assignQuestionRes.status()).toBe(201);

    const enrollRes = await examinerApi.post(
      `/api/v1/examiner/examinations/${examinationId}/enrollments`,
      { data: { candidateId } },
    );
    expect(enrollRes.status()).toBe(201);

    const publishRes = await examinerApi.post(
      `/api/v1/examiner/examinations/${examinationId}/publish`,
    );
    expect(publishRes.status()).toBe(200);

    // 2. Candidate immediately sees the enrolled exam and starts an attempt
    const candidateExamsRes = await candidateApi.get(
      "/api/v1/candidate/examinations",
    );
    expect(candidateExamsRes.status()).toBe(200);
    const candidateExamsPayload = (await candidateExamsRes.json()) as {
      examinations: Array<{ id: string; availability: string }>;
    };
    const listedExam = candidateExamsPayload.examinations.find(
      (exam) => exam.id === examinationId,
    );
    expect(listedExam).toBeDefined();
    expect(listedExam?.availability).toBe("AVAILABLE");

    const startRes = await candidateApi.post(
      `/api/v1/candidate/examinations/${examinationId}/attempt`,
    );
    expect(startRes.status()).toBe(200);
    const { attempt } = (await startRes.json()) as {
      attempt: {
        id: string;
        questions: Array<{ id: string }>;
      };
    };
    const snapshotQuestionId = attempt.questions[0].id;

    // 3. Candidate saves an answer, logs a monitoring event, and reads an examiner announcement
    const saveAnswerRes = await candidateApi.put(
      `/api/v1/candidate/attempts/${attempt.id}/answers/${snapshotQuestionId}`,
      {
        data: {
          revision: 1,
          answer: { kind: "single", optionId: optionA },
          markedForReview: true,
        },
      },
    );
    expect(saveAnswerRes.status()).toBe(200);

    const eventRes = await candidateApi.post(
      `/api/v1/candidate/examinations/${examinationId}/events`,
      {
        data: {
          type: "BROWSER_HIDDEN",
          context: "The browser tab reported that it was hidden.",
        },
      },
    );
    expect(eventRes.status()).toBe(201);

    const createAnnouncementRes = await examinerApi.post(
      `/api/v1/examiner/examinations/${examinationId}/announcements`,
      { data: { body: "Check your answers carefully." } },
    );
    expect(createAnnouncementRes.status()).toBe(201);
    const { announcement } = (await createAnnouncementRes.json()) as {
      announcement: { id: string };
    };

    const candidateAnnouncementsRes = await candidateApi.get(
      `/api/v1/candidate/examinations/${examinationId}/announcements`,
    );
    expect(candidateAnnouncementsRes.status()).toBe(200);
    const candidateAnnouncementsPayload =
      (await candidateAnnouncementsRes.json()) as {
        announcements: Array<{ id: string; viewedAt: string | null }>;
      };
    expect(
      candidateAnnouncementsPayload.announcements.some(
        (item) => item.id === announcement.id && item.viewedAt === null,
      ),
    ).toBe(true);

    const readRes = await candidateApi.post(
      `/api/v1/candidate/examinations/${examinationId}/announcements/${announcement.id}/read`,
    );
    expect(readRes.status()).toBe(200);

    // 4. Examiner monitoring dashboard reflects live progress and recorded event
    const monitorRes = await examinerApi.get(
      `/api/v1/examiner/examinations/${examinationId}/monitor`,
    );
    expect(monitorRes.status()).toBe(200);
    const monitorPayload = (await monitorRes.json()) as {
      counts: { enrolled: number; inProgress: number; started: number };
      candidates: Array<{
        candidateId: string;
        status: string;
        answeredCount: number;
        reviewCount: number;
      }>;
      events: Array<{ type: string; candidateEmail: string }>;
    };
    expect(monitorPayload.counts.enrolled).toBe(1);
    expect(monitorPayload.counts.started).toBe(1);
    expect(monitorPayload.counts.inProgress).toBe(1);
    expect(monitorPayload.candidates[0]).toMatchObject({
      candidateId,
      status: "IN_PROGRESS",
      answeredCount: 1,
      reviewCount: 1,
    });
    expect(monitorPayload.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "BROWSER_HIDDEN",
          candidateEmail,
        }),
      ]),
    );

    // 5. Unenrolling a candidate who has started an attempt is blocked with 409
    const removeEnrollmentRes = await examinerApi.delete(
      `/api/v1/examiner/examinations/${examinationId}/enrollments/${candidateId}`,
    );
    expect(removeEnrollmentRes.status()).toBe(409);
    expect(await removeEnrollmentRes.json()).toEqual({
      error: "candidate_attempt_exists",
    });

    // 6. Candidate submits; attempt flows into evaluations, finalization, publication, and reports
    const submitRes = await candidateApi.post(
      `/api/v1/candidate/attempts/${attempt.id}/submit`,
    );
    expect(submitRes.status()).toBe(200);

    const evaluationsRes = await examinerApi.get("/api/v1/examiner/evaluations");
    expect(evaluationsRes.status()).toBe(200);
    const evaluationsPayload = (await evaluationsRes.json()) as {
      evaluations: Array<{
        attemptId: string;
        status: string;
        totalMarks: number;
        revision: number;
      }>;
    };
    const evaluation = evaluationsPayload.evaluations.find(
      (item) => item.attemptId === attempt.id,
    );
    expect(evaluation).toBeDefined();
    expect(evaluation?.totalMarks).toBe(5);

    const finalizeRes = await examinerApi.post(
      `/api/v1/examiner/evaluations/${attempt.id}/finalize`,
      { data: { expectedRevision: evaluation!.revision } },
    );
    expect(finalizeRes.status()).toBe(200);

    const publishResultRes = await examinerApi.post(
      `/api/v1/examiner/evaluations/${attempt.id}/publish`,
    );
    expect(publishResultRes.status()).toBe(200);

    const reportsRes = await examinerApi.get("/api/v1/examiner/reports");
    expect(reportsRes.status()).toBe(200);
    const reportsPayload = (await reportsRes.json()) as {
      examinations: Array<{
        id: string;
        results: Array<{ attemptId: string; totalMarks: number }>;
      }>;
    };
    const examReport = reportsPayload.examinations.find(
      (item) => item.id === examinationId,
    );
    expect(examReport?.results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ attemptId: attempt.id, totalMarks: 5 }),
      ]),
    );
  } finally {
    await examinerApi.dispose();
    await candidateApi.dispose();
    try {
      await sql.begin(async (transaction) => {
        if (examinationId) {
          await transaction`
            DELETE FROM issued_reports WHERE examination_id = ${examinationId}
          `;
          await transaction`
            DELETE FROM examination_reports WHERE examination_id = ${examinationId}
          `;
          await transaction`
            DELETE FROM evaluations
            WHERE attempt_id IN (
              SELECT id FROM attempts WHERE examination_id = ${examinationId}
            )
          `;
          await transaction`
            DELETE FROM attempts WHERE examination_id = ${examinationId}
          `;
          await transaction`
            DELETE FROM examinations WHERE id = ${examinationId}
          `;
        }
        if (questionId) {
          await transaction`DELETE FROM questions WHERE id = ${questionId}`;
        }
        await transaction`
          DELETE FROM users WHERE id = ANY(${[examinerId, candidateId]}::uuid[])
        `;
      });
    } finally {
      await sql.end();
    }
  }
});
