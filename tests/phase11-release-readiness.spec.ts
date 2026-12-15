import { randomBytes, randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";
import bcrypt from "bcryptjs";
import postgres from "postgres";
import { expect, test, type Page } from "@playwright/test";
import { connectPostgresSocket } from "@/lib/db/socket";

async function signInViaUi(
  page: Page,
  email: string,
  password: string,
  expectedPath: RegExp,
) {
  await page.goto("/sign-in");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await Promise.all([
    page.waitForURL(expectedPath, { timeout: 20_000 }),
    page.getByRole("button", { name: "Sign in", exact: true }).click(),
  ]);
}

test("Phase 11 release readiness: 3-role workflow, sandbox isolation, draft isolation, published results, PDF verification, and route hardening", async ({
  page,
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

  const runId = randomUUID().slice(0, 8);
  const adminId = randomUUID();
  const adminEmail = `p11-e2e-admin-${runId}@example.test`;
  const examinerEmail = `p11-e2e-examiner-${runId}@example.test`;
  const candidateEmail = `p11-e2e-candidate-${runId}@example.test`;
  const secretToken = randomBytes(24).toString("base64url");
  const adminHash = await bcrypt.hash(secretToken, 4);

  await sql`
    INSERT INTO users (id, email, password_hash, role)
    VALUES (${adminId}, ${adminEmail}, ${adminHash}, 'ADMIN')
  `;

  const adminApi = await playwright.request.newContext({ baseURL });
  const examinerApi = await playwright.request.newContext({ baseURL });
  const candidateApi = await playwright.request.newContext({ baseURL });

  let examinerId: string | null = null;
  let candidateId: string | null = null;
  let examinationId: string | null = null;
  const questionIds: string[] = [];

  try {
    // 1. Health endpoint is sanitized (no database name or version leak)
    const healthRes = await adminApi.get("/api/health/db");
    expect(healthRes.status()).toBe(200);
    const healthBody = (await healthRes.json()) as Record<string, unknown>;
    expect(healthBody.ok).toBe(true);
    expect("database" in healthBody).toBe(false);
    expect("version" in healthBody).toBe(false);

    // 2. ADMIN signs in, creates EXAMINER & CANDIDATE, and duplicate email returns 409 (not 500)
    expect(
      (
        await adminApi.post("/api/v1/auth/sign-in", {
          data: { email: adminEmail, password: secretToken },
        })
      ).status(),
    ).toBe(200);

    const createExaminerRes = await adminApi.post("/api/v1/admin/users", {
      data: { email: examinerEmail, password: secretToken, role: "EXAMINER" },
    });
    expect(createExaminerRes.status()).toBe(201);
    examinerId = (
      (await createExaminerRes.json()) as { user: { id: string } }
    ).user.id;

    const dupExaminerRes = await adminApi.post("/api/v1/admin/users", {
      data: { email: examinerEmail, password: secretToken, role: "EXAMINER" },
    });
    expect(dupExaminerRes.status()).toBe(409);
    expect(await dupExaminerRes.json()).toEqual({ error: "email_in_use" });

    const createCandidateRes = await adminApi.post("/api/v1/admin/users", {
      data: { email: candidateEmail, password: secretToken, role: "CANDIDATE" },
    });
    expect(createCandidateRes.status()).toBe(201);
    candidateId = (
      (await createCandidateRes.json()) as { user: { id: string } }
    ).user.id;

    // 3. Sign in examiner & candidate APIs; test malformed UUID hardening (404/400, never 500)
    expect(
      (
        await examinerApi.post("/api/v1/auth/sign-in", {
          data: { email: examinerEmail, password: secretToken },
        })
      ).status(),
    ).toBe(200);
    expect(
      (
        await candidateApi.post("/api/v1/auth/sign-in", {
          data: { email: candidateEmail, password: secretToken },
        })
      ).status(),
    ).toBe(200);

    expect(
      (await examinerApi.get("/api/v1/examiner/examinations/not-a-uuid")).status(),
    ).toBe(404);
    expect(
      (
        await examinerApi.get("/api/v1/examiner/examinations/not-a-uuid/sandbox")
      ).status(),
    ).toBe(400);
    expect(
      (await candidateApi.get("/api/v1/candidate/examinations/not-a-uuid")).status(),
    ).toBe(404);

    // 4. Examiner creates questions (MCQ + Written), Draft exam, assigns questions, enrolls candidate
    const optA = randomUUID();
    const optB = randomUUID();
    const q1Res = await examinerApi.post("/api/v1/examiner/questions", {
      data: {
        type: "SINGLE_CHOICE",
        prompt: `P11 MCQ ${runId}: Which status code indicates authentication is required?`,
        category: "Security",
        difficulty: "EASY",
        marks: 4,
        markingGuidelines: "",
        options: [
          { id: optA, text: "401 Unauthorized" },
          { id: optB, text: "200 OK" },
        ],
        answerKey: [optA],
      },
    });
    expect(q1Res.status()).toBe(201);
    const q1Id = ((await q1Res.json()) as { question: { id: string } }).question
      .id;
    questionIds.push(q1Id);

    const q2Res = await examinerApi.post("/api/v1/examiner/questions", {
      data: {
        type: "WRITTEN_RESPONSE",
        prompt: `P11 Written ${runId}: Explain why sandbox attempts must remain isolated.`,
        category: "Integrity",
        difficulty: "MEDIUM",
        marks: 6,
        markingGuidelines: "Mention official submissions, grading, and analytics.",
        options: [],
        answerKey: [],
      },
    });
    expect(q2Res.status()).toBe(201);
    const q2Id = ((await q2Res.json()) as { question: { id: string } }).question
      .id;
    questionIds.push(q2Id);

    const now = Date.now();
    const examTitle = `Phase 11 Readiness Exam ${runId}`;
    const examRes = await examinerApi.post("/api/v1/examiner/examinations", {
      data: {
        title: examTitle,
        instructions: "Answer both questions thoroughly.",
        startsAt: new Date(now - 60_000).toISOString(),
        endsAt: new Date(now + 3_600_000).toISOString(),
        durationMinutes: 45,
        randomizeQuestions: false,
        randomizeOptions: false,
      },
    });
    expect(examRes.status()).toBe(201);
    examinationId = (
      (await examRes.json()) as { examination: { id: string } }
    ).examination.id;

    // Verify POST .../questions returns full question contract
    const assign1 = await examinerApi.post(
      `/api/v1/examiner/examinations/${examinationId}/questions`,
      { data: { questionId: q1Id } },
    );
    expect(assign1.status()).toBe(201);
    const assign1Body = (await assign1.json()) as {
      question: { prompt?: string; sourceQuestionId?: string };
    };
    expect(assign1Body.question.prompt).toContain("authentication");
    expect(assign1Body.question.sourceQuestionId).toBe(q1Id);

    expect(
      (
        await examinerApi.post(
          `/api/v1/examiner/examinations/${examinationId}/questions`,
          { data: { questionId: q2Id } },
        )
      ).status(),
    ).toBe(201);

    expect(
      (
        await examinerApi.post(
          `/api/v1/examiner/examinations/${examinationId}/enrollments`,
          { data: { candidateId } },
        )
      ).status(),
    ).toBe(201);

    // 5. Draft Isolation: Candidate must NOT see DRAFT exam, and ADMIN cannot monitor DRAFT exam
    const draftCandidateList = await candidateApi.get(
      "/api/v1/candidate/examinations",
    );
    expect(draftCandidateList.status()).toBe(200);
    const draftExams = (
      (await draftCandidateList.json()) as {
        examinations: Array<{ id: string }>;
      }
    ).examinations;
    expect(draftExams.some((e) => e.id === examinationId)).toBe(false);

    expect(
      (
        await adminApi.get(`/api/v1/examiner/examinations/${examinationId}/monitor`)
      ).status(),
    ).toBe(404);

    // 6. Browser UI: Examiner launches Examination Sandbox on the DRAFT exam and submits
    await signInViaUi(page, examinerEmail, secretToken, /\/examiner\/?$/);
    await page.goto(`/examiner/examinations/${examinationId}`);
    await expect(
      page.getByRole("link", { name: "Preview in sandbox" }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Preview in sandbox" }).click();
    await expect(page).toHaveURL(
      new RegExp(`/examiner/examinations/${examinationId}/sandbox$`),
    );
    await expect(page.getByText("Examination sandbox preview")).toBeVisible();
    await expect(page.getByText("Isolated from official data")).toBeVisible();

    await page.getByLabel("401 Unauthorized").check();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page
      .getByLabel("Simulated candidate response")
      .fill("Sandbox responses must never contaminate official analytics.");
    await page.getByRole("button", { name: "Submit sandbox preview" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Submit sandbox preview" })
      .click();
    await expect(
      page.getByText("Objective score: 4 / 4 marks"),
    ).toBeVisible({ timeout: 25_000 });

    // Verify sandbox left ZERO official evaluations or analytics attempts
    const evalsAfterSandbox = (
      (await (await examinerApi.get("/api/v1/examiner/evaluations")).json()) as {
        evaluations: unknown[];
      }
    ).evaluations;
    expect(evalsAfterSandbox.length).toBe(0);

    // 7. Examiner publishes exam; Candidate takes & submits; Examiner grades & publishes
    expect(
      (
        await examinerApi.post(
          `/api/v1/examiner/examinations/${examinationId}/publish`,
        )
      ).status(),
    ).toBe(200);

    const startRes = await candidateApi.post(
      `/api/v1/candidate/examinations/${examinationId}/attempt`,
    );
    expect(startRes.status()).toBe(200);
    const { attempt } = (await startRes.json()) as {
      attempt: { id: string; questions: Array<{ id: string; type: string }> };
    };
    const mcqSnap = attempt.questions.find((q) => q.type === "SINGLE_CHOICE")!;
    const writtenSnap = attempt.questions.find((q) => q.type === "WRITTEN")!;

    expect(
      (
        await candidateApi.put(
          `/api/v1/candidate/attempts/${attempt.id}/answers/${mcqSnap.id}`,
          {
            data: {
              revision: 1,
              answer: { kind: "single", optionId: optA },
              markedForReview: false,
            },
          },
        )
      ).status(),
    ).toBe(200);
    expect(
      (
        await candidateApi.put(
          `/api/v1/candidate/attempts/${attempt.id}/answers/${writtenSnap.id}`,
          {
            data: {
              revision: 1,
              answer: {
                kind: "written",
                text: "Keeping sandbox attempts in an isolated table prevents contamination.",
              },
              markedForReview: false,
            },
          },
        )
      ).status(),
    ).toBe(200);
    expect(
      (
        await candidateApi.post(
          `/api/v1/candidate/attempts/${attempt.id}/submit`,
        )
      ).status(),
    ).toBe(200);

    // Examiner evaluates written question, finalizes, and publishes result
    const evalGetRes = await examinerApi.get(
      `/api/v1/examiner/evaluations/${attempt.id}`,
    );
    expect(evalGetRes.status()).toBe(200);
    const evalData = (
      (await evalGetRes.json()) as { evaluation: { revision: number } }
    ).evaluation;

    const gradeRes = await examinerApi.patch(
      `/api/v1/examiner/evaluations/${attempt.id}`,
      {
        data: {
          questionId: writtenSnap.id,
          expectedRevision: evalData.revision,
          awardedMarks: 5,
          feedback: "Accurate explanation.",
        },
      },
    );
    expect(gradeRes.status()).toBe(200);
    const gradedRevision = (
      (await gradeRes.json()) as { evaluation: { revision: number } }
    ).evaluation.revision;

    expect(
      (
        await examinerApi.post(
          `/api/v1/examiner/evaluations/${attempt.id}/finalize`,
          { data: { expectedRevision: gradedRevision } },
        )
      ).status(),
    ).toBe(200);
    expect(
      (
        await examinerApi.post(
          `/api/v1/examiner/evaluations/${attempt.id}/publish`,
        )
      ).status(),
    ).toBe(200);

    // 8. Browser UI: Signing out clears client state cleanly and Candidate immediately sees published result on /candidate/results!
    await Promise.all([
      page.waitForURL(/\/sign-in$/),
      page.getByRole("button", { name: "Sign out" }).click(),
    ]);
    await expect(
      page.getByRole("button", { name: "Sign in", exact: true }),
    ).toBeEnabled();
    await expect(page.getByLabel("Email address")).toHaveValue("");
    await expect(page.getByLabel("Password")).toHaveValue("");
    await signInViaUi(page, candidateEmail, secretToken, /\/candidate\/?$/);
    await page.goto("/candidate/results");
    await expect(page.getByText(examTitle)).toBeVisible();
    await expect(page.getByText("Score: 9 / 10 marks")).toBeVisible();
    await expect(page.getByText("PDF report pending issuance")).toBeVisible();

    // 9. Examiner issues official verifiable report -> Candidate gets PDF link & Public /verify works without PII
    const issueRes = await examinerApi.post("/api/v1/examiner/reports", {
      data: { attemptId: attempt.id },
    });
    expect(issueRes.status()).toBe(201);
    const issued = (
      (await issueRes.json()) as {
        report: { id: string; verificationToken: string };
      }
    ).report;

    await page.reload();
    await expect(
      page.getByRole("link", { name: "Download result PDF" }),
    ).toBeVisible();

    const pdfRes = await candidateApi.get(
      `/api/v1/candidate/reports/${issued.id}/pdf`,
    );
    expect(pdfRes.status()).toBe(200);
    expect(pdfRes.headers()["content-type"]).toContain("application/pdf");

    // Public verification page confirms validity without exposing candidate email or score
    await page.context().clearCookies();
    await page.goto(`/verify/${issued.verificationToken}`);
    await expect(
      page.getByRole("heading", { name: "Report verified" }),
    ).toBeVisible();
    await expect(page.getByText(examTitle)).toBeVisible();
    await expect(page.getByText(candidateEmail)).toHaveCount(0);
    await expect(page.getByText("9 / 10")).toHaveCount(0);

    // Examiner analytics confirms exactly 1 eligible attempt (sandbox excluded)
    const analyticsRes = await examinerApi.get(
      `/api/v1/examiner/analytics/${examinationId}`,
    );
    expect(analyticsRes.status()).toBe(200);
    const analytics = (await analyticsRes.json()) as {
      overview: { eligibleAttemptCount: number };
    };
    expect(analytics.overview.eligibleAttemptCount).toBe(1);
  } finally {
    await adminApi.dispose();
    await examinerApi.dispose();
    await candidateApi.dispose();
    try {
      await sql.begin(async (tx) => {
        if (examinationId) {
          await tx`DELETE FROM sandbox_attempts WHERE examination_id = ${examinationId}`;
          await tx`DELETE FROM issued_reports WHERE examination_id = ${examinationId}`;
          await tx`DELETE FROM examination_reports WHERE examination_id = ${examinationId}`;
          await tx`
            DELETE FROM evaluations
            WHERE attempt_id IN (SELECT id FROM attempts WHERE examination_id = ${examinationId})
          `;
          await tx`DELETE FROM attempts WHERE examination_id = ${examinationId}`;
          await tx`DELETE FROM examinations WHERE id = ${examinationId}`;
        }
        if (questionIds.length > 0) {
          await tx`DELETE FROM questions WHERE id = ANY(${questionIds}::uuid[])`;
        }
        const userIds = [adminId, examinerId, candidateId].filter(
          (id): id is string => Boolean(id),
        );
        if (userIds.length > 0) {
          await tx`DELETE FROM users WHERE id = ANY(${userIds}::uuid[])`;
        }
      });
    } finally {
      await sql.end({ timeout: 5 });
    }
  }
});
