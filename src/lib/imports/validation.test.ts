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

test("rejects multiple-select row mixing a valid option reference with an unknown reference", () => {
  const payload = JSON.stringify([
    {
      type: "MULTIPLE_SELECT",
      prompt: "Select valid transport protocols.",
      category: "Networking",
      difficulty: "MEDIUM",
      marks: 4,
      options: ["TCP", "UDP", "QUIC"],
      correctOptions: ["A", "Z"],
    },
  ]);

  const parsed = parseImportFile({
    bytes: encoder.encode(payload),
    filename: "mixed-ms-ref.json",
    importType: "QUESTIONS",
  });

  const validated = validateQuestionImportRecords({
    records: parsed.records,
    existingFingerprints: new Set(),
  });

  assert.equal(validated.length, 1);
  assert.equal(validated[0].previewRow.status, "INVALID");
  assert.equal(validated[0].questionInput, undefined);
  assert.ok(
    validated[0].previewRow.errors.some(
      (e) => e.code === "unknown_correct_option",
    ),
  );
});

test("rejects invalid elements inside correct_options arrays consistently in CSV and JSON", () => {
  const validCsv = [
    "type,prompt,category,difficulty,marks,option_a,option_b,correct_options",
    'SINGLE_CHOICE,"Valid array ref",Core,EASY,2,Alpha,Beta,"[""A""]"',
  ].join("\n");
  const invalidCsv = [
    "type,prompt,category,difficulty,marks,option_a,option_b,correct_options",
    'SINGLE_CHOICE,"Invalid array member",Core,EASY,2,Alpha,Beta,"[""A"", false]"',
  ].join("\n");

  const validJson = JSON.stringify([
    {
      type: "SINGLE_CHOICE",
      prompt: "Valid array ref",
      category: "Core",
      difficulty: "EASY",
      marks: 2,
      options: ["Alpha", "Beta"],
      correctOptions: ["A"],
    },
  ]);
  const invalidJson = JSON.stringify([
    {
      type: "SINGLE_CHOICE",
      prompt: "Invalid array member",
      category: "Core",
      difficulty: "EASY",
      marks: 2,
      options: ["Alpha", "Beta"],
      correctOptions: ["A", false],
    },
  ]);

  for (const [filename, content] of [
    ["valid.csv", validCsv],
    ["valid.json", validJson],
  ] as const) {
    const parsed = parseImportFile({
      bytes: encoder.encode(content),
      filename,
      importType: "QUESTIONS",
    });
    const [row] = validateQuestionImportRecords({
      records: parsed.records,
      existingFingerprints: new Set(),
    });
    assert.equal(row.previewRow.status, "VALID");
  }

  for (const [filename, content] of [
    ["invalid.csv", invalidCsv],
    ["invalid.json", invalidJson],
  ] as const) {
    const parsed = parseImportFile({
      bytes: encoder.encode(content),
      filename,
      importType: "QUESTIONS",
    });
    const [row] = validateQuestionImportRecords({
      records: parsed.records,
      existingFingerprints: new Set(),
    });
    assert.equal(row.previewRow.status, "INVALID");
    assert.ok(
      row.previewRow.errors.some(
        (e) => e.code === "invalid_correct_option_type",
      ),
    );
  }
});

test("resolves letter vs option-text references consistently across CSV and JSON and rejects ambiguity", () => {
  // Ambiguous in both CSV and JSON: "A" matches column/letter A ("B") AND option text "A" at index 1
  const ambiguousCsv = [
    "type,prompt,category,difficulty,marks,option_a,option_b,correct_options",
    'SINGLE_CHOICE,"Pick A",Logic,EASY,1,B,A,A',
  ].join("\n");
  const ambiguousJson = JSON.stringify([
    {
      type: "SINGLE_CHOICE",
      prompt: "Pick A",
      category: "Logic",
      difficulty: "EASY",
      marks: 1,
      options: ["B", "A"],
      correctOptions: ["A"],
    },
  ]);

  for (const [filename, content] of [
    ["ambiguous.csv", ambiguousCsv],
    ["ambiguous.json", ambiguousJson],
  ] as const) {
    const parsed = parseImportFile({
      bytes: encoder.encode(content),
      filename,
      importType: "QUESTIONS",
    });
    const [row] = validateQuestionImportRecords({
      records: parsed.records,
      existingFingerprints: new Set(),
    });
    assert.equal(row.previewRow.status, "INVALID");
    assert.ok(
      row.previewRow.errors.some(
        (e) => e.code === "ambiguous_correct_option",
      ),
    );
  }

  // Unambiguous in both CSV and JSON: letter A and text "A" point to the exact same option
  const alignedCsv = [
    "type,prompt,category,difficulty,marks,option_a,option_b,correct_options",
    'SINGLE_CHOICE,"Pick A",Logic,EASY,1,A,B,A',
  ].join("\n");
  const alignedJson = JSON.stringify([
    {
      type: "SINGLE_CHOICE",
      prompt: "Pick A",
      category: "Logic",
      difficulty: "EASY",
      marks: 1,
      options: ["A", "B"],
      correctOptions: ["A"],
    },
  ]);

  for (const [filename, content] of [
    ["aligned.csv", alignedCsv],
    ["aligned.json", alignedJson],
  ] as const) {
    const parsed = parseImportFile({
      bytes: encoder.encode(content),
      filename,
      importType: "QUESTIONS",
    });
    const [row] = validateQuestionImportRecords({
      records: parsed.records,
      existingFingerprints: new Set(),
    });
    assert.equal(row.previewRow.status, "VALID");
    assert.equal(
      row.questionInput?.answerKey[0],
      row.questionInput?.options[0].id,
    );
  }
});

test("rejects non-scalar values without string coercion and blocks decoded NUL characters", () => {
  const payload = JSON.stringify([
    {
      type: { bad: true },
      prompt: ["array prompt"],
      category: 123,
      difficulty: { level: "EASY" },
      marks: true,
    },
    {
      type: "SINGLE_CHOICE",
      prompt: "Which option has a NUL?",
      category: "Security",
      difficulty: "EASY",
      marks: 2,
      options: ["Clean", "Has\u0000Nul"],
      correctOptions: ["A"],
    },
    {
      type: "WRITTEN_RESPONSE",
      prompt: "Explain input sanitization.",
      category: "Security",
      difficulty: "MEDIUM",
      marks: 5,
      markingGuidelines: "Check for \u0000 rejection",
    },
  ]);

  const parsed = parseImportFile({
    bytes: encoder.encode(payload),
    filename: "non-scalar-and-nul.json",
    importType: "QUESTIONS",
  });

  const validated = validateQuestionImportRecords({
    records: parsed.records,
    existingFingerprints: new Set(),
  });

  assert.equal(validated[0].previewRow.status, "INVALID");
  for (const err of validated[0].previewRow.errors) {
    assert.doesNotMatch(err.message, /\[object Object\]/);
  }

  assert.equal(validated[1].previewRow.status, "INVALID");
  assert.ok(
    validated[1].previewRow.errors.some(
      (e) => e.field === "options" && e.code === "invalid_null_character",
    ),
  );

  assert.equal(validated[2].previewRow.status, "INVALID");
  assert.ok(
    validated[2].previewRow.errors.some(
      (e) =>
        e.field === "markingGuidelines" && e.code === "invalid_null_character",
    ),
  );
});

test("question fingerprint compares grading-relevant content while ignoring generated option IDs", () => {
  const fpA = questionFingerprint({
    type: "SINGLE_CHOICE",
    prompt: "What is 2 + 2?",
    category: "Math",
    difficulty: "EASY",
    marks: 2,
    options: [
      { id: "11111111-1111-4111-8111-111111111111", text: "3" },
      { id: "22222222-2222-4222-8222-222222222222", text: "4" },
    ],
    answerKey: ["22222222-2222-4222-8222-222222222222"],
  });
  const fpSameContentNewIds = questionFingerprint({
    type: "SINGLE_CHOICE",
    prompt: "  what is  2 + 2? ",
    category: "math",
    difficulty: "easy",
    marks: 2,
    options: [
      { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", text: "3" },
      { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", text: "4" },
    ],
    answerKey: ["bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"],
  });
  const fpDifferentAnswerKey = questionFingerprint({
    type: "SINGLE_CHOICE",
    prompt: "What is 2 + 2?",
    category: "Math",
    difficulty: "EASY",
    marks: 2,
    options: [
      { id: "11111111-1111-4111-8111-111111111111", text: "3" },
      { id: "22222222-2222-4222-8222-222222222222", text: "4" },
    ],
    answerKey: ["11111111-1111-4111-8111-111111111111"],
  });

  assert.equal(fpA, fpSameContentNewIds);
  assert.notEqual(fpA, fpDifferentAnswerKey);

  const existing = new Set([
    questionFingerprint({
      type: "WRITTEN_RESPONSE",
      prompt: "What is normalization?",
      category: "Databases",
      difficulty: "EASY",
      marks: 5,
    }),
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

test("candidate validation matches accounts case-insensitively, resolves aliases, and rejects conflicts/passwords", () => {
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
    "name,email,candidate_id,account_id,examination_id",
    `Ada Lovelace,ADA@example.edu,,${adaId.toUpperCase()},${examId.toUpperCase()}`,
    "Ada Duplicate,ada@example.edu,,,",
    "Alan Enrolled,alan@example.edu,,,",
    "Unknown User,unknown@example.edu,,,",
    "Bad Email,not-an-email,,,",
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

  // Populated account_id replaces blank candidate_id, and uppercase UUIDs match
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

  // Conflicting populated alias IDs are rejected
  const conflictingAliases = parseImportFile({
    bytes: encoder.encode(
      JSON.stringify([
        {
          email: "ada@example.edu",
          candidate_id: adaId,
          account_id: alanId,
        },
      ]),
    ),
    filename: "conflict-alias.json",
    importType: "CANDIDATES",
  });
  const [conflictRow] = validateCandidateImportRecords({
    records: conflictingAliases.records,
    targetExaminationId: examId,
    candidatesByEmail,
    candidatesById,
    enrolledCandidateIds: new Set(),
  });
  assert.equal(conflictRow.previewRow.status, "INVALID");
  assert.ok(
    conflictRow.previewRow.errors.some(
      (e) => e.code === "conflicting_field_aliases",
    ),
  );

  // Rejects files containing password columns
  const withPassword = parseImportFile({
    bytes: encoder.encode(
      "name,email,password\nAda,ada@example.edu,secret123456\n",
    ),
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
