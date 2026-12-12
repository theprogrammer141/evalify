import test from "node:test";
import assert from "node:assert/strict";
import {
  ImportParseError,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_RECORDS,
  computeImportPayloadHash,
  parseImportFile,
  sanitizeFilename,
} from "@/lib/imports/parser";

const encoder = new TextEncoder();

test("parses valid CSV files with spreadsheet row numbers", () => {
  const csv = "name,email\nAda Lovelace,ada@example.edu\nAlan Turing,alan@example.edu\n";
  const parsed = parseImportFile({
    bytes: encoder.encode(csv),
    filename: "roster.csv",
    mimeType: "text/csv",
    importType: "CANDIDATES",
  });

  assert.equal(parsed.format, "CSV");
  assert.equal(parsed.originalFilename, "roster.csv");
  assert.equal(parsed.records.length, 2);
  assert.equal(parsed.records[0].rowNumber, 2);
  assert.equal(parsed.records[0].raw.email, "ada@example.edu");
  assert.equal(parsed.records[1].rowNumber, 3);
});

test("parses valid JSON arrays and wrapped collection objects", () => {
  const wrapped = JSON.stringify({
    questions: [
      {
        type: "WRITTEN_RESPONSE",
        prompt: "Describe ACID.",
        category: "DB",
        difficulty: "MEDIUM",
        marks: 5,
      },
    ],
  });

  const parsed = parseImportFile({
    bytes: encoder.encode(wrapped),
    filename: "questions.json",
    mimeType: "application/json",
    importType: "QUESTIONS",
  });

  assert.equal(parsed.format, "JSON");
  assert.equal(parsed.records.length, 1);
  assert.equal(parsed.records[0].rowNumber, 1);
  assert.equal(parsed.records[0].raw.type, "WRITTEN_RESPONSE");
});

test("rejects unsupported spreadsheet formats and binary files", () => {
  assert.throws(
    () =>
      parseImportFile({
        bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]),
        filename: "questions.xlsx",
        importType: "QUESTIONS",
      }),
    (error: unknown) =>
      error instanceof ImportParseError &&
      error.code === "unsupported_format" &&
      error.status === 415,
  );

  // Spoofed .csv extension containing ZIP binary bytes
  assert.throws(
    () =>
      parseImportFile({
        bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]),
        filename: "fake.csv",
        importType: "QUESTIONS",
      }),
    (error: unknown) =>
      error instanceof ImportParseError &&
      error.code === "unsupported_format" &&
      error.status === 415,
  );
});

test("enforces file size and record count limits", () => {
  const oversized = new Uint8Array(MAX_IMPORT_FILE_BYTES + 1);
  oversized.fill(0x61); // 'a'
  assert.throws(
    () =>
      parseImportFile({
        bytes: oversized,
        filename: "huge.csv",
        importType: "CANDIDATES",
      }),
    (error: unknown) =>
      error instanceof ImportParseError &&
      error.code === "file_too_large" &&
      error.status === 413,
  );

  const manyRows = Array.from({ length: MAX_IMPORT_RECORDS + 1 }, (_, i) => ({
    email: `candidate${i}@example.edu`,
  }));
  assert.throws(
    () =>
      parseImportFile({
        bytes: encoder.encode(JSON.stringify(manyRows)),
        filename: "too-many.json",
        importType: "CANDIDATES",
      }),
    (error: unknown) =>
      error instanceof ImportParseError &&
      error.code === "too_many_records" &&
      error.status === 422,
  );
});

test("rejects malformed JSON, duplicate CSV headers, and empty files", () => {
  assert.throws(
    () =>
      parseImportFile({
        bytes: encoder.encode("{ invalid json"),
        filename: "bad.json",
        importType: "QUESTIONS",
      }),
    (error: unknown) =>
      error instanceof ImportParseError && error.code === "malformed_file",
  );

  assert.throws(
    () =>
      parseImportFile({
        bytes: encoder.encode("email,Email\na@example.edu,b@example.edu\n"),
        filename: "dup-headers.csv",
        importType: "CANDIDATES",
      }),
    (error: unknown) =>
      error instanceof ImportParseError && error.code === "malformed_file",
  );

  assert.throws(
    () =>
      parseImportFile({
        bytes: new Uint8Array(),
        filename: "empty.csv",
        importType: "QUESTIONS",
      }),
    (error: unknown) =>
      error instanceof ImportParseError && error.code === "empty_file",
  );
});

test("sanitizes filenames and computes deterministic payload hashes", () => {
  assert.equal(sanitizeFilename("../../secret/roster.csv"), "roster.csv");

  const hashA = computeImportPayloadHash({
    importType: "QUESTIONS",
    format: "CSV",
    examinationId: null,
    assignToExamination: false,
    duplicatePolicy: "REJECT",
    normalizedText: "a,b\n1,2\n",
  });
  const hashB = computeImportPayloadHash({
    importType: "QUESTIONS",
    format: "CSV",
    examinationId: null,
    assignToExamination: false,
    duplicatePolicy: "SKIP_EXISTING",
    normalizedText: "a,b\n1,2\n",
  });

  assert.match(hashA, /^[a-f0-9]{64}$/);
  assert.notEqual(hashA, hashB);
});

test("detects CSV extension on untruncated long filenames with octet-stream MIME", () => {
  const longName = `${"a".repeat(260)}.csv`;
  const parsed = parseImportFile({
    bytes: encoder.encode("name,email\nAda,ada@example.edu\n"),
    filename: longName,
    mimeType: "application/octet-stream",
    importType: "CANDIDATES",
  });

  assert.equal(parsed.format, "CSV");
  assert.equal(parsed.originalFilename.length, 255);
  assert.equal(parsed.records.length, 1);
});

test("tracks exact CSV source starting lines across quoted multiline records", () => {
  const csv = [
    "type,prompt,category,difficulty,marks",
    'WRITTEN_RESPONSE,"Line one',
    "Line two",
    'Line three",Systems,EASY,5',
    "",
    'WRITTEN_RESPONSE,"Second question",Systems,MEDIUM,4',
  ].join("\n");

  const parsed = parseImportFile({
    bytes: encoder.encode(csv),
    filename: "multiline.csv",
    mimeType: "text/csv",
    importType: "QUESTIONS",
  });

  assert.equal(parsed.records.length, 2);
  assert.equal(parsed.records[0].rowNumber, 2);
  assert.equal(parsed.records[1].rowNumber, 6);
  assert.equal(
    parsed.records[0].raw.prompt,
    "Line one\nLine two\nLine three",
  );
});
