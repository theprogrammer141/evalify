import assert from "node:assert/strict";
import test from "node:test";
import type { AttemptSnapshot } from "@/lib/attempts/types";
import {
  buildSandboxGradingSummary,
  startSandboxSchema,
} from "@/lib/sandbox/validation";

const ids = {
  qSingle: "00000000-0000-4000-8000-000000000101",
  qMulti: "00000000-0000-4000-8000-000000000102",
  qWritten: "00000000-0000-4000-8000-000000000103",
  optA: "00000000-0000-4000-8000-000000000201",
  optB: "00000000-0000-4000-8000-000000000202",
  optM1: "00000000-0000-4000-8000-000000000203",
  optM2: "00000000-0000-4000-8000-000000000204",
  optM3: "00000000-0000-4000-8000-000000000205",
};

const sampleSnapshot: AttemptSnapshot = {
  examTitle: "Sandbox Verification Exam",
  instructions: "Read carefully.",
  questions: [
    {
      id: ids.qSingle,
      type: "SINGLE_CHOICE",
      prompt: "Pick the right choice",
      marks: 2,
      position: 0,
      options: [
        { id: ids.optA, text: "Alpha" },
        { id: ids.optB, text: "Beta" },
      ],
      markingRules: { correctOptionId: ids.optA },
    },
    {
      id: ids.qMulti,
      type: "MULTIPLE_SELECT",
      prompt: "Select all valid items",
      marks: 4,
      position: 1,
      options: [
        { id: ids.optM1, text: "One" },
        { id: ids.optM2, text: "Two" },
        { id: ids.optM3, text: "Three" },
      ],
      markingRules: { correctOptionIds: [ids.optM1, ids.optM2] },
    },
    {
      id: ids.qWritten,
      type: "WRITTEN",
      prompt: "Explain consensus",
      marks: 6,
      position: 2,
      options: [],
      markingRules: { rubric: "Mention safety and liveness." },
    },
  ],
};

test("startSandboxSchema defaults reset to false and rejects unknown fields", () => {
  assert.deepEqual(startSandboxSchema.parse({}), { reset: false });
  assert.deepEqual(startSandboxSchema.parse({ reset: true }), { reset: true });
  assert.equal(startSandboxSchema.safeParse({ extra: 1 }).success, false);
});

test("buildSandboxGradingSummary applies exact-set rules and keeps written pending", () => {
  const summary = buildSandboxGradingSummary(sampleSnapshot, {
    [ids.qSingle]: {
      answer: { kind: "single", optionId: ids.optA },
      markedForReview: false,
      revision: 1,
    },
    [ids.qMulti]: {
      // Partial selection must score 0 under exact-set matching
      answer: { kind: "multiple", optionIds: [ids.optM1] },
      markedForReview: true,
      revision: 1,
    },
    [ids.qWritten]: {
      answer: { kind: "written", text: "Draft written response" },
      markedForReview: false,
      revision: 1,
    },
  });

  assert.equal(summary.autoMarks, 2);
  assert.equal(summary.autoMaximumMarks, 6);
  assert.equal(summary.manualMaximumMarks, 6);
  assert.equal(summary.totalMaximumMarks, 12);
  assert.equal(summary.writtenQuestionCount, 1);

  const [single, multi, written] = summary.questions;
  assert.equal(single.awardedMarks, 2);
  assert.deepEqual(single.correctOptionTexts, ["Alpha"]);
  assert.equal(multi.awardedMarks, 0);
  assert.deepEqual(multi.correctOptionTexts, ["One", "Two"]);
  assert.equal(written.source, "MANUAL");
  assert.equal(written.awardedMarks, null);
  assert.equal(written.rubric, "Mention safety and liveness.");
});
