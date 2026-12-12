import { randomBytes, randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";
import bcrypt from "bcryptjs";
import postgres from "postgres";
import { expect, test } from "@playwright/test";
import { connectPostgresSocket } from "@/lib/db/socket";

test("phase 9 bulk import: UI preview, diagnostics, atomic commit, templates, history, and authorization", async ({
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
  const candidate1Id = randomUUID();
  const candidate2Id = randomUUID();

  const examinerEmail = `p9-examiner-${runId}@example.test`;
  const otherExaminerEmail = `p9-other-examiner-${runId}@example.test`;
  const candidate1Email = `p9-cand1-${runId}@example.test`;
  const candidate2Email = `p9-cand2-${runId}@example.test`;

  const examinerPassword = randomBytes(24).toString("base64url");
  const otherExaminerPassword = randomBytes(24).toString("base64url");
  const candidatePassword = randomBytes(24).toString("base64url");

  const [examinerHash, otherHash, candidateHash] = await Promise.all([
    bcrypt.hash(examinerPassword, 4),
    bcrypt.hash(otherExaminerPassword, 4),
    bcrypt.hash(candidatePassword, 4),
  ]);

  await sql`
    INSERT INTO users (id, email, password_hash, role)
    VALUES
      (${examinerId}, ${examinerEmail}, ${examinerHash}, 'EXAMINER'),
      (${otherExaminerId}, ${otherExaminerEmail}, ${otherHash}, 'EXAMINER'),
      (${candidate1Id}, ${candidate1Email}, ${candidateHash}, 'CANDIDATE'),
      (${candidate2Id}, ${candidate2Email}, ${candidateHash}, 'CANDIDATE')
  `;

  const examId = randomUUID();
  const examTitle = `Phase 9 Bulk Import Exam ${runId}`;
  const now = new Date();
  const opensAt = new Date(now.getTime() + 60 * 60 * 1000);
  const closesAt = new Date(now.getTime() + 3 * 60 * 60 * 1000);

  await sql`
    INSERT INTO examinations (
      id, examiner_id, title, instructions, status, opens_at, closes_at, duration_minutes
    )
    VALUES (
      ${examId},
      ${examinerId},
      ${examTitle},
      'Complete all imported questions.',
      'DRAFT',
      ${opensAt},
      ${closesAt},
      60
    )
  `;

  const otherExaminerApi = await playwright.request.newContext({ baseURL });
  const candidateApi = await playwright.request.newContext({ baseURL });

  try {
    // 1. Authorization checks via API: unauthenticated -> 401, candidate -> 403, other examiner -> 404 on target exam
    const unauthRes = await candidateApi.get("/api/v1/examiner/imports");
    expect(unauthRes.status()).toBe(401);

    const candSignIn = await candidateApi.post("/api/v1/auth/sign-in", {
      data: { email: candidate1Email, password: candidatePassword },
    });
    expect(candSignIn.status()).toBe(200);

    const candForbidden = await candidateApi.get("/api/v1/examiner/imports");
    expect(candForbidden.status()).toBe(403);

    const otherSignIn = await otherExaminerApi.post("/api/v1/auth/sign-in", {
      data: { email: otherExaminerEmail, password: otherExaminerPassword },
    });
    expect(otherSignIn.status()).toBe(200);

    const otherForbiddenHistory = await otherExaminerApi.get(
      `/api/v1/examiner/imports?examinationId=${examId}`,
    );
    expect(otherForbiddenHistory.status()).toBe(404);

    // 2. Sign in as Examiner in browser and open Bulk Import workspace
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill(examinerEmail);
    await page.getByLabel("Password").fill(examinerPassword);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/examiner$/);

    await page.getByRole("link", { name: "Bulk import", exact: true }).click();
    await expect(page).toHaveURL(/\/examiner\/imports/);
    await expect(
      page.getByRole("heading", { name: "Bulk data import" }),
    ).toBeVisible();

    // Verify template download endpoint returns valid CSV
    const templateResponse = await page.request.get(
      "/api/v1/examiner/imports/templates?type=QUESTIONS&format=csv",
    );
    expect(templateResponse.status()).toBe(200);
    const templateCsvText = await templateResponse.text();
    expect(templateCsvText).toContain("SINGLE_CHOICE");
    expect(templateCsvText).toContain("MULTIPLE_SELECT");
    expect(templateCsvText).toContain("WRITTEN_RESPONSE");

    // 3. Select target examination and upload an INVALID JSON question file
    await page.getByLabel("Target examination (optional)").selectOption(examId);

    const invalidQuestionsJson = JSON.stringify({
      questions: [
        {
          type: "SINGLE_CHOICE",
          prompt: `Valid row in invalid file ${runId}`,
          category: "Testing",
          difficulty: "EASY",
          marks: 2,
          options: ["Alpha", "Beta"],
          correctOptions: ["A"],
        },
        {
          type: "SINGLE_CHOICE",
          prompt: `Broken option ref ${runId}`,
          category: "Testing",
          difficulty: "MEDIUM",
          marks: 3,
          options: ["One", "Two"],
          correctOptions: ["Z"],
        },
      ],
    });

    const fileInput = page.locator("#bulk-import-file-input");
    await fileInput.setInputFiles({
      name: "invalid-questions.json",
      mimeType: "application/json",
      buffer: Buffer.from(invalidQuestionsJson, "utf-8"),
    });

    await page.getByRole("button", { name: "Validate & preview" }).click();
    await expect(
      page.getByText("Import blocked — correct the file and re-upload"),
    ).toBeVisible();
    await expect(
      page.getByText('Correct option "Z" does not match any option'),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Confirm & commit import" }),
    ).toBeDisabled();

    if (process.env.P9_SCREENSHOT_DIR) {
      await page.screenshot({
        path: `${process.env.P9_SCREENSHOT_DIR}/phase9-invalid-preview.png`,
        fullPage: true,
      });
    }

    // 4. Upload VALID CSV questions (all 3 types) and commit atomically via confirm dialog
    await fileInput.setInputFiles({
      name: "valid-questions.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(templateCsvText, "utf-8"),
    });

    await page.getByRole("button", { name: "Validate & preview" }).click();
    await expect(
      page.getByText("Ready for atomic commit (3 records)."),
    ).toBeVisible();

    const commitBtn = page.getByRole("button", {
      name: "Confirm & commit import",
    });
    await expect(commitBtn).toBeEnabled();
    await commitBtn.click();

    await expect(
      page.getByRole("heading", { name: "Confirm bulk import" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Commit import", exact: true }).click();

    await expect(page.getByText("Transaction committed")).toBeVisible();
    await expect(
      page.getByText(
        `Imported 3 questions into the question bank and assigned them to "${examTitle}".`,
      ).first(),
    ).toBeVisible();

    // 5. Switch to Candidate Enrollment Import, preview & commit candidates
    await page
      .getByRole("tab", { name: "Candidate enrollment import" })
      .click();
    await page.getByLabel("Target examination (required)").selectOption(examId);

    const candidatesCsv = [
      "name,email,candidate_id",
      `Candidate One,${candidate1Email},`,
      `Candidate Two,${candidate2Email},${candidate2Id}`,
    ].join("\n");

    await fileInput.setInputFiles({
      name: "candidates-roster.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(candidatesCsv, "utf-8"),
    });

    await page.getByRole("button", { name: "Validate & preview" }).click();
    await expect(
      page.getByText("Ready for atomic commit (2 records)."),
    ).toBeVisible();
    await expect(page.getByText(candidate1Email)).toBeVisible();
    await expect(page.getByText(candidate2Email)).toBeVisible();

    await page
      .getByRole("button", { name: "Confirm & commit import" })
      .click();
    await page.getByRole("button", { name: "Commit import", exact: true }).click();

    await expect(page.getByText("Transaction committed")).toBeVisible();
    await expect(
      page.getByText(`Enrolled 2 candidates into "${examTitle}".`).first(),
    ).toBeVisible();

    // Verify both commits appear in Import History ledger
    const historyTable = page.getByRole("table");
    await expect(historyTable.getByText("valid-questions.csv")).toBeVisible();
    await expect(historyTable.getByText("candidates-roster.csv")).toBeVisible();

    if (process.env.P9_SCREENSHOT_DIR) {
      await page.screenshot({
        path: `${process.env.P9_SCREENSHOT_DIR}/phase9-committed-history.png`,
        fullPage: true,
      });
    }

    // 6. Verify records actually persisted on Examination Setup page (3 questions, 16 marks, 2 candidates)
    await page.goto(`/examiner/examinations/${examId}`);
    await expect(page.getByRole("heading", { name: examTitle })).toBeVisible();
    await expect(
      page.locator("header div", { hasText: /^Questions3$/ }),
    ).toBeVisible();
    await expect(
      page.locator("header div", { hasText: /^Total marks16$/ }),
    ).toBeVisible();
    await expect(page.getByText(candidate1Email)).toBeVisible();
    await expect(page.getByText(candidate2Email)).toBeVisible();
  } finally {
    await otherExaminerApi.dispose();
    await candidateApi.dispose();
    await sql`DELETE FROM bulk_import_jobs WHERE examiner_id IN (${examinerId}, ${otherExaminerId})`;
    await sql`DELETE FROM examination_questions WHERE examination_id = ${examId}`;
    await sql`DELETE FROM examination_enrollments WHERE examination_id = ${examId}`;
    await sql`DELETE FROM examinations WHERE id = ${examId}`;
    await sql`DELETE FROM questions WHERE examiner_id IN (${examinerId}, ${otherExaminerId})`;
    await sql`DELETE FROM sessions WHERE user_id IN (${examinerId}, ${otherExaminerId}, ${candidate1Id}, ${candidate2Id})`;
    await sql`DELETE FROM users WHERE id IN (${examinerId}, ${otherExaminerId}, ${candidate1Id}, ${candidate2Id})`;
    await sql.end();
  }
});
