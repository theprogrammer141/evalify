import { randomBytes, randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";
import bcrypt from "bcryptjs";
import postgres from "postgres";
import { expect, test } from "@playwright/test";
import { connectPostgresSocket } from "@/lib/db/socket";

test("phase 10 question analytics: authorization, overview, filtering/sorting, distributions, and safeguards", async ({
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
  const examinerId = randomUUID();
  const otherExaminerId = randomUUID();
  const adminId = randomUUID();
  const candIds = Array.from({ length: 6 }, () => randomUUID());

  const examinerEmail = `p10-examiner-${runId}@example.test`;
  const otherExaminerEmail = `p10-other-${runId}@example.test`;
  const adminEmail = `p10-admin-${runId}@example.test`;
  const candEmails = candIds.map(
    (_, idx) => `p10-cand-${idx + 1}-${runId}@example.test`,
  );

  const password = randomBytes(24).toString("base64url");
  const passwordHash = await bcrypt.hash(password, 4);

  const examId = randomUUID();
  const examTitle = `Phase 10 Analytics Exam ${runId}`;
  const qSingleId = randomUUID();
  const qMultiId = randomUUID();
  const qWrittenId = randomUUID();
  const qNoDataId = randomUUID();

  const optS1 = randomUUID();
  const optS2 = randomUUID();
  const optM1 = randomUUID();
  const optM2 = randomUUID();
  const optM3 = randomUUID();

  const otherExaminerApi = await playwright.request.newContext({ baseURL });
  const candidateApi = await playwright.request.newContext({ baseURL });
  const adminApi = await playwright.request.newContext({ baseURL });

  try {
    await sql`
      INSERT INTO users (id, email, password_hash, role)
      VALUES
        (${examinerId}, ${examinerEmail}, ${passwordHash}, 'EXAMINER'),
        (${otherExaminerId}, ${otherExaminerEmail}, ${passwordHash}, 'EXAMINER'),
        (${adminId}, ${adminEmail}, ${passwordHash}, 'ADMIN')
    `;
    for (let i = 0; i < candIds.length; i += 1) {
      await sql`
        INSERT INTO users (id, email, password_hash, role)
        VALUES (${candIds[i]}, ${candEmails[i]}, ${passwordHash}, 'CANDIDATE')
      `;
    }

    const now = new Date();
    const opensAt = new Date(now.getTime() - 30 * 60_000);
    const closesAt = new Date(now.getTime() + 90 * 60_000);

    await sql`
      INSERT INTO examinations (
        id, examiner_id, title, instructions, status, total_marks, published_at, opens_at, closes_at, duration_minutes
      )
      VALUES (
        ${examId}, ${examinerId}, ${examTitle}, 'Complete all items.', 'PUBLISHED', 17, ${opensAt}, ${opensAt}, ${closesAt}, 60
      )
    `;

    await sql`
      INSERT INTO questions (id, examiner_id, type, prompt, category, difficulty, options, marks, marking_rules)
      VALUES
        (
          ${qSingleId}, ${examinerId}, 'SINGLE_CHOICE',
          'Which data structure gives O(1) average lookup?',
          'Data Structures', 'EASY',
          ${sql.json([
            { id: optS1, text: "Hash table" },
            { id: optS2, text: "Linked list" },
          ])},
          2, ${sql.json({ correctOptionId: optS1 })}
        ),
        (
          ${qMultiId}, ${examinerId}, 'MULTIPLE_SELECT',
          'Select all comparison sorts with O(n log n) worst-case time.',
          'Algorithms', 'HARD',
          ${sql.json([
            { id: optM1, text: "Merge sort" },
            { id: optM2, text: "Heap sort" },
            { id: optM3, text: "Insertion sort" },
          ])},
          4, ${sql.json({ correctOptionIds: [optM1, optM2] })}
        ),
        (
          ${qWrittenId}, ${examinerId}, 'WRITTEN_RESPONSE',
          'Explain why B-trees fit disk-backed storage engines.',
          'Storage', 'MEDIUM',
          ${sql.json([])},
          10, ${sql.json({ rubric: "Discuss page size and branching factor." })}
        ),
        (
          ${qNoDataId}, ${examinerId}, 'SINGLE_CHOICE',
          'Unattempted bonus item for no-data verification',
          'Bonus', 'EASY',
          ${sql.json([
            { id: optS1, text: "Yes" },
            { id: optS2, text: "No" },
          ])},
          1, ${sql.json({ correctOptionId: optS1 })}
        )
    `;

    await sql`
      INSERT INTO examination_questions (examination_id, question_id, position, marks)
      VALUES
        (${examId}, ${qSingleId}, 1, 2),
        (${examId}, ${qMultiId}, 2, 4),
        (${examId}, ${qWrittenId}, 3, 10),
        (${examId}, ${qNoDataId}, 4, 1)
    `;

    for (const candidateId of candIds) {
      await sql`
        INSERT INTO examination_enrollments (examination_id, candidate_id)
        VALUES (${examId}, ${candidateId})
      `;
    }

    // Seed 5 eligible attempts (4 SUBMITTED, 1 EXPIRED) across first 3 questions + 1 never-started candidate
    const snapshot = {
      examTitle,
      instructions: "Complete all items.",
      questions: [
        {
          id: qSingleId,
          type: "SINGLE_CHOICE",
          prompt: "Which data structure gives O(1) average lookup?",
          marks: 2,
          position: 0,
          canonicalPosition: 0,
          category: "Data Structures",
          difficulty: "EASY",
          options: [
            { id: optS1, text: "Hash table" },
            { id: optS2, text: "Linked list" },
          ],
          markingRules: { correctOptionId: optS1 },
        },
        {
          id: qMultiId,
          type: "MULTIPLE_SELECT",
          prompt: "Select all comparison sorts with O(n log n) worst-case time.",
          marks: 4,
          position: 1,
          canonicalPosition: 1,
          category: "Algorithms",
          difficulty: "HARD",
          options: [
            { id: optM1, text: "Merge sort" },
            { id: optM2, text: "Heap sort" },
            { id: optM3, text: "Insertion sort" },
          ],
          markingRules: { correctOptionIds: [optM1, optM2] },
        },
        {
          id: qWrittenId,
          type: "WRITTEN",
          prompt: "Explain why B-trees fit disk-backed storage engines.",
          marks: 10,
          position: 2,
          canonicalPosition: 2,
          category: "Storage",
          difficulty: "MEDIUM",
          options: [],
          markingRules: { rubric: "Discuss page size and branching factor." },
        },
      ],
    };

    const attemptSpecs = [
      {
        candId: candIds[0],
        status: "SUBMITTED",
        single: { kind: "single", optionId: optS1 },
        multi: { kind: "multiple", optionIds: [optM1, optM2] },
        written: { kind: "written", text: "Private written answer 1" },
        writtenMark: 9,
        finalized: true,
      },
      {
        candId: candIds[1],
        status: "SUBMITTED",
        single: { kind: "single", optionId: optS2 },
        multi: { kind: "multiple", optionIds: [optM1, optM3] },
        written: { kind: "written", text: "Private written answer 2" },
        writtenMark: 7,
        finalized: true,
      },
      {
        candId: candIds[2],
        status: "SUBMITTED",
        single: { kind: "single", optionId: optS2 },
        multi: { kind: "multiple", optionIds: [optM1, optM3] },
        written: { kind: "written", text: "Private written answer 3" },
        writtenMark: null,
        finalized: false,
      },
      {
        candId: candIds[3],
        status: "SUBMITTED",
        single: { kind: "single", optionId: optS2 },
        multi: { kind: "multiple", optionIds: [optM1] },
        written: { kind: "written", text: "Private written answer 4" },
        writtenMark: null,
        finalized: false,
      },
      {
        candId: candIds[4],
        status: "EXPIRED",
        single: null,
        multi: { kind: "multiple", optionIds: [] },
        written: { kind: "written", text: "   " },
        writtenMark: null,
        finalized: false,
      },
    ];

    for (const spec of attemptSpecs) {
      const attemptId = randomUUID();
      const started = new Date(now.getTime() - 20 * 60_000);
      const expires = new Date(now.getTime() + 40 * 60_000);
      const finalizedAt = new Date(now.getTime() - 5 * 60_000);

      await sql`
        INSERT INTO attempts (id, examination_id, candidate_id, status, started_at, expires_at, snapshot, finalized_at)
        VALUES (${attemptId}, ${examId}, ${spec.candId}, ${spec.status}, ${started}, ${expires}, ${sql.json(snapshot)}, ${finalizedAt})
      `;
      await sql`
        INSERT INTO attempt_answers (attempt_id, snapshot_question_id, answer, marked_for_review, revision)
        VALUES
          (${attemptId}, ${qSingleId}, ${spec.single ? sql.json(spec.single) : null}, false, 1),
          (${attemptId}, ${qMultiId}, ${sql.json(spec.multi)}, false, 1),
          (${attemptId}, ${qWrittenId}, ${sql.json(spec.written)}, false, 1)
      `;

      if (spec.finalized && spec.writtenMark !== null) {
        const evalId = randomUUID();
        const autoSingle =
          spec.single?.optionId === optS1 ? 2 : 0;
        const autoMulti =
          spec.multi.optionIds.length === 2 &&
          spec.multi.optionIds.includes(optM1) &&
          spec.multi.optionIds.includes(optM2)
            ? 4
            : 0;
        const autoMarks = autoSingle + autoMulti;
        const totalMarks = autoMarks + spec.writtenMark;

        await sql`
          INSERT INTO evaluations (id, attempt_id, examiner_id, status, total_marks, auto_marks, manual_marks, revision, finalized_by, finalized_at)
          VALUES (${evalId}, ${attemptId}, ${examinerId}, 'FINALIZED', ${totalMarks}, ${autoMarks}, ${spec.writtenMark}, 2, ${examinerId}, ${finalizedAt})
        `;
        await sql`
          INSERT INTO evaluation_question_marks (evaluation_id, attempt_id, question_id, source, awarded_marks, feedback, graded_by, graded_at, revision)
          VALUES
            (${evalId}, ${attemptId}, ${qSingleId}, 'AUTO', ${autoSingle}, '', NULL, ${finalizedAt}, 0),
            (${evalId}, ${attemptId}, ${qMultiId}, 'AUTO', ${autoMulti}, '', NULL, ${finalizedAt}, 0),
            (${evalId}, ${attemptId}, ${qWrittenId}, 'MANUAL', ${spec.writtenMark}, 'Good', ${examinerId}, ${finalizedAt}, 1)
        `;
      }
    }

    // 1. Authorization checks on API
    expect((await candidateApi.get(`/api/v1/examiner/analytics/${examId}`)).status()).toBe(401);

    expect(
      (
        await candidateApi.post("/api/v1/auth/sign-in", {
          data: { email: candEmails[0], password },
        })
      ).status(),
    ).toBe(200);
    expect((await candidateApi.get("/api/v1/examiner/analytics")).status()).toBe(403);
    expect((await candidateApi.get(`/api/v1/examiner/analytics/${examId}`)).status()).toBe(403);

    expect(
      (
        await adminApi.post("/api/v1/auth/sign-in", {
          data: { email: adminEmail, password },
        })
      ).status(),
    ).toBe(200);
    expect((await adminApi.get(`/api/v1/examiner/analytics/${examId}`)).status()).toBe(403);

    expect(
      (
        await otherExaminerApi.post("/api/v1/auth/sign-in", {
          data: { email: otherExaminerEmail, password },
        })
      ).status(),
    ).toBe(200);
    expect((await otherExaminerApi.get(`/api/v1/examiner/analytics/${examId}`)).status()).toBe(404);

    // 2. Sign in as authorized Examiner and navigate to Question Analytics
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill(examinerEmail);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/examiner$/);

    await page.getByRole("link", { name: "Analytics", exact: true }).click();
    await expect(page).toHaveURL(/\/examiner\/analytics/);
    await expect(
      page.getByRole("heading", { name: "Question analytics" }),
    ).toBeVisible();

    // Verify our examination is selected (auto-selected when it is the examiner's only exam)
    const examSelector = page.getByLabel(
      "Select examination for question analytics",
    );
    await expect(examSelector).toHaveValue(examId);

    // Overview reflects 5 eligible attempts (4 submitted + 1 auto-submitted) and 4 questions
    await expect(page.getByText("4 submitted · 1 auto-submitted")).toBeVisible();
    await expect(
      page.locator("table").getByText("No response data").first(),
    ).toBeVisible();

    // Configured difficulty EASY is shown separately alongside Observed P = 0.200 (Harder for cohort)
    const mcqRow = page.locator("tr", {
      hasText: "Which data structure gives O(1) average lookup?",
    });
    await expect(mcqRow.getByText("Easy")).toBeVisible();
    await expect(mcqRow.getByText("0.200")).toBeVisible();
    await expect(mcqRow.getByText("Harder for cohort")).toBeVisible();

    // Click Multiple-select row -> inspect exact-set breakdown & frequent incorrect selections
    await page
      .getByRole("button", {
        name: "Select all comparison sorts with O(n log n) worst-case time.",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("heading", { name: "Multiple-select exact-set breakdown" }),
    ).toBeVisible();
    await expect(
      page.getByText("Frequent incorrect selection combinations"),
    ).toBeVisible();
    await expect(page.getByText("2 responses")).toBeVisible();

    // Click Written row -> verify finalized average 8.00, ungraded excluded, no candidate identity/text leaked
    await page
      .getByRole("button", {
        name: "Explain why B-trees fit disk-backed storage engines.",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("heading", { name: "Written-response score distribution" }),
    ).toBeVisible();
    await expect(
      page.locator("strong").filter({ hasText: "8.00 / 10" }),
    ).toBeVisible();
    await expect(page.getByText("Private written answer 1")).toHaveCount(0);

    // Filter by Question type = WRITTEN
    await page.getByLabel("Question type").selectOption("WRITTEN");
    await expect(page.getByText("Showing 1 of 4 questions")).toBeVisible();
  } finally {
    await otherExaminerApi.dispose();
    await candidateApi.dispose();
    await adminApi.dispose();

    const attemptRows = await sql<{ id: string }[]>`
      SELECT id FROM attempts WHERE examination_id = ${examId}
    `;
    const attemptIds = attemptRows.map((row) => row.id);
    if (attemptIds.length > 0) {
      const evalRows = await sql<{ id: string }[]>`
        SELECT id FROM evaluations WHERE attempt_id = ANY(${attemptIds}::uuid[])
      `;
      const evalIds = evalRows.map((row) => row.id);
      if (evalIds.length > 0) {
        await sql`DELETE FROM evaluation_history WHERE evaluation_id = ANY(${evalIds}::uuid[])`;
        await sql`DELETE FROM evaluation_question_marks WHERE evaluation_id = ANY(${evalIds}::uuid[])`;
        await sql`DELETE FROM evaluations WHERE id = ANY(${evalIds}::uuid[])`;
      }
      await sql`DELETE FROM attempt_answers WHERE attempt_id = ANY(${attemptIds}::uuid[])`;
      await sql`DELETE FROM attempts WHERE id = ANY(${attemptIds}::uuid[])`;
    }
    await sql`DELETE FROM examination_enrollments WHERE examination_id = ${examId}`;
    await sql`DELETE FROM examination_questions WHERE examination_id = ${examId}`;
    await sql`DELETE FROM examinations WHERE id = ${examId}`;
    await sql`DELETE FROM questions WHERE id = ANY(${[qSingleId, qMultiId, qWrittenId, qNoDataId]}::uuid[])`;
    await sql`DELETE FROM sessions WHERE user_id = ANY(${[examinerId, otherExaminerId, adminId, ...candIds]}::uuid[])`;
    await sql`DELETE FROM users WHERE id = ANY(${[examinerId, otherExaminerId, adminId, ...candIds]}::uuid[])`;
    await sql.end({ timeout: 5 });
  }
});
