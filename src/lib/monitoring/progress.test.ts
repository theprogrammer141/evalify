import assert from "node:assert/strict";
import test from "node:test";
import {
  getAttemptStatusCounts,
  getQuestionProgress,
} from "@/lib/monitoring/progress";

test("attempt totals distinguish status from not started", () => {
  assert.deepEqual(
    getAttemptStatusCounts([
      "NOT_STARTED",
      "IN_PROGRESS",
      "SUBMITTED",
      "EXPIRED",
    ]),
    {
      enrolled: 4,
      started: 3,
      submitted: 1,
      expired: 1,
      notStarted: 1,
      inProgress: 1,
    },
  );
});

test("question progress uses saved responses and review flags may overlap", () => {
  assert.deepEqual(
    getQuestionProgress(["one", "two", "three", "four", "five"], [
      {
        questionId: "one",
        answer: { kind: "single", optionId: "option-a" },
        markedForReview: true,
      },
      {
        questionId: "two",
        answer: { kind: "written", text: "   " },
        markedForReview: false,
      },
      {
        questionId: "three",
        answer: { kind: "multiple", optionIds: [] },
        markedForReview: true,
      },
      {
        questionId: "four",
        answer: { kind: "multiple", optionIds: ["option-b"] },
        markedForReview: false,
      },
      {
        questionId: "five",
        answer: null,
        markedForReview: false,
      },
    ]),
    {
      questionCount: 5,
      answeredCount: 2,
      unansweredCount: 3,
      reviewCount: 2,
    },
  );
});
