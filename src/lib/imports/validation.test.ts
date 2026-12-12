import test from "node:test";
import assert from "node:assert/strict";
import { parseImportFile } from "@/lib/imports/parser";
import {
  buildImportTemplate,
  evaluateCommitEligibility,
  questionFingerprint,
  validateCandidateImportRecords,
  validateQuestionImportRecords,
} from "@/lib/imports/validation";

const encoder = new TextEncoder();

test("downloadable CSV and JSON question templates validate cleanly across all three types", () => {
  for (const format of ["CSV", "JSON"] as const) {
    const template = buildImportTemplate("QUESTIONS", format);
    const parsed = parseImportFile({
      bytes: encoder.encode(template.content),
      filename: template.filename,
      mimeType: template.contentType,
      importType: "QUESTIONS",
    });

    const validated = validateQuestionImportRecords({
      records: parsed.records,
      existingFingerprints: new Set(),
    });

    assert.equal(validated.length, 3);
    for (const row of validated) {
      assert.equal(row.previewRow.status, "VALID");
      assert.equal(row.previewRow.errors.length, 0);
      assert.ok(row.questionInput);
    }

    const types = validated.map((row) => row.questionInput?.type);
    assert.deepEqual(types, [
      "SINGLE_CHOICE",
      "MULTIPLE_SELECT",
      "WRITTEN_RESPONSE",
    ]);
  }
});

test("rejects missing fields, invalid marks, bad correct-option references, and written options", () => {
  const payload = JSON.stringify([
    {
      type: "SINGLE_CHOICE",
      prompt: "",
      category: "Networking",
      difficulty: "EXPERT",
      marks: 0,
      options: ["TCP", "UDP"],
      correctOptions: ["Z"],
    },
    {
      type: "SINGLE_CHOICE",
      prompt: "Which protocol is connection-oriented?",
      category: "Networking",
      difficulty: "EASY",
      marks: 2,
      options: ["TCP", "UDP"],
      correctOptions: ["A", "B"],
    },
    {
      type: "MULTIPLE_SELECT",
      prompt: "Select all stateless protocols.",
      category: "Networking",
      difficulty: "MEDIUM",
      marks: 3,
      options: ["HTTP", "UDP"],
      correctOptions: [],
    },
    {
      type: "WRITTEN_RESPONSE",
      prompt: "Explain TLS handshake.",
      category: "Security",
      difficulty: "HARD",
      marks: 10,
      options: ["Option A", "Option B"],
      correctOptions: ["A"],
    },
  ]);

  const parsed = parseImportFile({
    bytes: encoder.encode(payload),
    filename: "bad-questions.json",
    importType: "QUESTIONS",
  });

  const validated = validateQuestionImportRecords({
    records: parsed.records,
    existingFingerprints: new Set(),
  });

  assert.equal(validated.length, 4);
  for (const row of validated) {
    assert.equal(row.previewRow.status, "INVALID");
    assert.equal(row.questionInput, undefined);
  }

  const row1Fields = new Set(validated[0].previewRow.errors.map((e) => e.field));
  assert.ok(row1Fields.has("prompt"));
  assert.ok(row1Fields.has("difficulty"));
  assert.ok(row1Fields.has("marks"));
  assert.ok(row1Fields.has("correctOptions"));

  assert.ok(
    validated[1].previewRow.errors.some(
      (e) => e.code === "multiple_correct_for_single_choice",
    ),
  );
  assert.ok(
    validated[2].previewRow.errors.some(
      (e) => e.code === "missing_correct_option",
    ),
  );
  assert.ok(
    validated[3].previewRow.errors.some(
      (e) => e.code === "unexpected_options",
    ),
  );
});

test("detects within-file and existing question duplicates and enforces all-or-nothing rules", () => {
  const existing = new Set([
    questionFingerprint("WRITTEN_RESPONSE", "What is normalization?"),
  ]);

  const payload = JSON.stringify([
    {
      type: "WRITTEN_RESPONSE",
      prompt: "What is normalization?",
      category: "Databases",
      difficulty: "EASY",
      marks: 5,
    },
    {
      type: "WRITTEN_RESPONSE",
      prompt: "Explain B-tree indexing.",
      category: "Databases",
      difficulty: "MEDIUM",
      marks: 5,
    },
    {
      type: "WRITTEN_RESPONSE",
      prompt: "  explain b-tree   indexing. ",
      category: "Databases",
      difficulty: "MEDIUM",
      marks: 5,
    },
  ]);

  const parsed = parseImportFile({
    bytes: encoder.encode(payload),
    filename: "dups.json",
    importType: "QUESTIONS",
  });

  const validated = validateQuestionImportRecords({
    records: parsed.records,
    existingFingerprints: existing,
  });

  assert.equal(validated[0].previewRow.status, "DUPLICATE");
  assert.equal(validated[0].previewRow.duplicateKind, "EXISTING_RECORD");
  assert.equal(validated[1].previewRow.status, "VALID");
  assert.equal(validated[2].previewRow.status, "DUPLICATE");
  assert.equal(validated[2].previewRow.duplicateKind, "WITHIN_FILE");
  assert.equal(validated[2].previewRow.duplicateOfRow, 2);

  // Within-file duplicate blocks commit under both policies
  const rejectEligibility = evaluateCommitEligibility({
    rows: validated.map((v) => v.previewRow),
    duplicatePolicy: "REJECT",
  });
  assert.equal(rejectEligibility.canCommit, false);
  assert.equal(rejectEligibility.withinFileDuplicateRecords, 1);
  assert.equal(rejectEligibility.existingDuplicateRecords, 1);

  const skipEligibility = evaluateCommitEligibility({
    rows: validated.map((v) => v.previewRow),
    duplicatePolicy: "SKIP_EXISTING",
  });
  assert.equal(skipEligibility.canCommit, false);

  // Without the within-file duplicate, SKIP_EXISTING allows committing the 1 valid record
  const cleanSkip = evaluateCommitEligibility({
    rows: [validated[0].previewRow, validated[1].previewRow],
    duplicatePolicy: "SKIP_EXISTING",
  });
  assert.equal(cleanSkip.canCommit, true);
  assert.equal(cleanSkip.validRecords, 1);
  assert.equal(cleanSkip.existingDuplicateRecords, 1);
});

test("candidate validation matches existing accounts, rejects unknown accounts and passwords, and catches duplicates", () => {
  const examId = "11111111-1111-4111-8111-111111111111";
  const adaId = "22222222-2222-4222-8222-222222222222";
  const alanId = "33333333-3333-4333-8333-333333333333";

  const candidatesByEmail = new Map([
    ["ada@example.edu", { id: adaId, email: "ada@example.edu" }],
    ["alan@example.edu", { id: alanId, email: "alan@example.edu" }],
  ]);
  const candidatesById = new Map([
    [adaId, { id: adaId, email: "ada@example.edu" }],
    [alanId, { id: alanId, email: "alan@example.edu" }],
  ]);
  const enrolledCandidateIds = new Set([alanId]);

  const csv = [
    "name,email,candidate_id",
    `Ada Lovelace,ADA@example.edu,${adaId}`,
    "Ada Duplicate,ada@example.edu,",
    "Alan Enrolled,alan@example.edu,",
    "Unknown User,unknown@example.edu,",
    "Bad Email,not-an-email,",
  ].join("\n");

  const parsed = parseImportFile({
    bytes: encoder.encode(csv),
    filename: "candidates.csv",
    importType: "CANDIDATES",
  });

  const validated = validateCandidateImportRecords({
    records: parsed.records,
    targetExaminationId: examId,
    candidatesByEmail,
    candidatesById,
    enrolledCandidateIds,
  });

  assert.equal(validated[0].previewRow.status, "VALID");
  assert.equal(validated[0].candidateId, adaId);

  assert.equal(validated[1].previewRow.status, "DUPLICATE");
  assert.equal(validated[1].previewRow.duplicateKind, "WITHIN_FILE");
  assert.equal(validated[1].previewRow.duplicateOfRow, 2);

  assert.equal(validated[2].previewRow.status, "DUPLICATE");
  assert.equal(validated[2].previewRow.duplicateKind, "EXISTING_RECORD");

  assert.equal(validated[3].previewRow.status, "INVALID");
  assert.ok(
    validated[3].previewRow.errors.some(
      (e) => e.code === "candidate_account_not_found",
    ),
  );

  assert.equal(validated[4].previewRow.status, "INVALID");
  assert.ok(
    validated[4].previewRow.errors.some((e) => e.code === "invalid_email"),
  );

  // Rejects files containing password columns
  const withPassword = parseImportFile({
    bytes: encoder.encode("name,email,password\nAda,ada@example.edu,secret123456\n"),
    filename: "insecure.csv",
    importType: "CANDIDATES",
  });
  const passwordValidated = validateCandidateImportRecords({
    records: withPassword.records,
    targetExaminationId: examId,
    candidatesByEmail,
    candidatesById,
    enrolledCandidateIds: new Set(),
  });
  assert.equal(passwordValidated[0].previewRow.status, "INVALID");
  assert.ok(
    passwordValidated[0].previewRow.errors.some(
      (e) => e.code === "forbidden_credential_field",
    ),
  );
});
