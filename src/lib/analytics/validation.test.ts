import assert from "node:assert/strict";
import test from "node:test";
import {
  examinationIdParamSchema,
  normalizeQuestionAnalyticsQuery,
  parseQuestionAnalyticsSearchParams,
  questionKeyParamSchema,
  UNCATEGORIZED_FILTER_VALUE,
} from "@/lib/analytics/validation";

test("parses valid analytics search parameters with defaults", () => {
  const defaults = parseQuestionAnalyticsSearchParams(new URLSearchParams());
  assert.equal(defaults.success, true);
  if (defaults.success) {
    assert.deepEqual(defaults.data, {
      type: "ALL",
      category: "ALL",
      difficulty: "ALL",
      dataStatus: "ALL",
      sortBy: "questionNumber",
      sortDir: "asc",
    });
  }

  const filtered = parseQuestionAnalyticsSearchParams(
    new URLSearchParams({
      type: "MULTIPLE_SELECT",
      category: UNCATEGORIZED_FILTER_VALUE,
      difficulty: "HARD",
      dataStatus: "LIMITED_DATA",
      sortBy: "observedDifficulty",
      sortDir: "desc",
    }),
  );
  assert.equal(filtered.success, true);
  if (filtered.success) {
    assert.deepEqual(filtered.data, {
      type: "MULTIPLE_SELECT",
      category: UNCATEGORIZED_FILTER_VALUE,
      difficulty: "HARD",
      dataStatus: "LIMITED_DATA",
      sortBy: "observedDifficulty",
      sortDir: "desc",
    });
  }
});

test("rejects unsupported filter values and malformed path params", () => {
  assert.equal(
    parseQuestionAnalyticsSearchParams(
      new URLSearchParams({ type: "INVALID_TYPE" }),
    ).success,
    false,
  );
  assert.equal(
    parseQuestionAnalyticsSearchParams(
      new URLSearchParams({ sortBy: "candidateEmail" }),
    ).success,
    false,
  );
  assert.equal(
    parseQuestionAnalyticsSearchParams(new URLSearchParams({ sortDir: "up" }))
      .success,
    false,
  );

  assert.equal(examinationIdParamSchema.safeParse("not-a-uuid").success, false);
  assert.equal(
    examinationIdParamSchema.safeParse("00000000-0000-4000-8000-000000000001")
      .success,
    true,
  );

  assert.equal(
    questionKeyParamSchema.safeParse(
      "00000000-0000-4000-8000-000000000001_abcdef012345",
    ).success,
    true,
  );
  assert.equal(
    questionKeyParamSchema.safeParse("../etc/passwd").success,
    false,
  );
  assert.deepEqual(normalizeQuestionAnalyticsQuery(), {
    type: "ALL",
    category: "ALL",
    difficulty: "ALL",
    dataStatus: "ALL",
    sortBy: "questionNumber",
    sortDir: "asc",
  });
});
