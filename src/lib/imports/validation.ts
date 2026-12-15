import { createHash, randomUUID } from "node:crypto";
import Papa from "papaparse";
import { z } from "zod";
import {
  questionSchema,
  type QuestionInput,
} from "@/lib/examinations/validation";
import type { ParsedSourceRecord } from "@/lib/imports/parser";
import type {
  BulkImportDuplicatePolicy,
  BulkImportFormat,
  BulkImportType,
  CandidatePreviewDetails,
  ImportFieldError,
  ImportPreviewRow,
  QuestionPreviewDetails,
} from "@/lib/imports/types";

export const importTypeSchema = z.enum(["QUESTIONS", "CANDIDATES"]);
export const duplicatePolicySchema = z.enum(["REJECT", "SKIP_EXISTING"]);
export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8)
  .max(128)
  .regex(/^[a-zA-Z0-9_-]+$/);
export const payloadHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const uuidSchema = z.string().uuid();

const candidateEmailSchema = z.string().trim().email().max(320);

const FORBIDDEN_CREDENTIAL_KEYS = new Set([
  "password",
  "passwordhash",
  "passwd",
  "passcode",
  "secret",
  "token",
  "credential",
  "credentials",
]);

const OPTION_LETTERS = [
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "G",
  "H",
  "I",
  "J",
] as const;

type FieldEntry = { originalKey: string; value: unknown };
type NormalizedFieldMap = Map<string, FieldEntry[]>;
type ValidQuestionType = "SINGLE_CHOICE" | "MULTIPLE_SELECT" | "WRITTEN_RESPONSE";
type ValidDifficulty = "EASY" | "MEDIUM" | "HARD";

function normalizeKeyName(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isPopulatedValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string" && value.trim() === "") return false;
  return true;
}

function canonicalComparableValue(value: unknown): string {
  if (typeof value === "string") return `s:${value.trim()}`;
  if (typeof value === "number") return `n:${value}`;
  if (typeof value === "boolean") return `b:${value}`;
  try {
    return `j:${JSON.stringify(value)}`;
  } catch {
    return `o:${Object.prototype.toString.call(value)}`;
  }
}

function buildNormalizedFieldMap(
  raw: Record<string, unknown>,
): NormalizedFieldMap {
  const map: NormalizedFieldMap = new Map();
  for (const [key, value] of Object.entries(raw)) {
    const normalized = normalizeKeyName(key);
    const list = map.get(normalized);
    if (list) {
      list.push({ originalKey: key, value });
    } else {
      map.set(normalized, [{ originalKey: key, value }]);
    }
  }
  return map;
}

function collectPopulatedAliasEntries(
  fields: NormalizedFieldMap,
  aliases: string[],
): FieldEntry[] {
  const populated: FieldEntry[] = [];
  const seenAliases = new Set<string>();

  for (const alias of aliases) {
    const norm = normalizeKeyName(alias);
    if (seenAliases.has(norm)) continue;
    seenAliases.add(norm);
    const entries = fields.get(norm);
    if (!entries) continue;
    for (const entry of entries) {
      if (isPopulatedValue(entry.value)) {
        populated.push(entry);
      }
    }
  }
  return populated;
}

function getFieldValue(
  fields: NormalizedFieldMap,
  aliases: string[],
  fieldName: string,
  errors: ImportFieldError[],
): unknown {
  const populated = collectPopulatedAliasEntries(fields, aliases);
  if (populated.length === 0) return undefined;
  if (populated.length === 1) return populated[0].value;

  const firstComparable = canonicalComparableValue(populated[0].value);
  const hasConflict = populated.some(
    (entry) => canonicalComparableValue(entry.value) !== firstComparable,
  );
  if (hasConflict) {
    const aliasNames = populated.map((entry) => entry.originalKey).join(", ");
    errors.push({
      field: fieldName,
      code: "conflicting_field_aliases",
      message: `Conflicting values were supplied across alias fields (${aliasNames}).`,
      suggestion: `Keep only one value for ${fieldName} and remove conflicting alias columns or keys.`,
    });
    return undefined;
  }

  return populated[0].value;
}

function containsNulChar(value: string): boolean {
  return value.includes("\u0000");
}

function hasFieldError(errors: ImportFieldError[], field: string): boolean {
  return errors.some((issue) => issue.field === field);
}

function detectForbiddenCredentialFields(
  raw: Record<string, unknown>,
): ImportFieldError[] {
  const errors: ImportFieldError[] = [];
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_CREDENTIAL_KEYS.has(normalizeKeyName(key))) {
      errors.push({
        field: key,
        code: "forbidden_credential_field",
        message: "Import files must not include passwords or credential fields.",
        suggestion: `Remove the "${key}" column or property from your import file.`,
      });
    }
  }
  return errors;
}

export function normalizeQuestionPrompt(prompt: string): string {
  return prompt.trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizeTextSegment(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export type QuestionFingerprintInput = {
  type: string;
  prompt: string;
  category?: string;
  difficulty?: string;
  marks?: number;
  options?: Array<{ id: string; text: string }>;
  answerKey?: string[];
  markingGuidelines?: string;
};

/**
 * Computes a content-based fingerprint covering all grading-relevant fields
 * (type, prompt, category, difficulty, marks, options, correct option texts,
 * and written rubric) while excluding generated option UUIDs.
 */
export function questionFingerprint(input: QuestionFingerprintInput): string {
  const normalizedType =
    input.type === "WRITTEN"
      ? "WRITTEN_RESPONSE"
      : input.type.trim().toUpperCase();
  const options = input.options ?? [];
  const optionTextById = new Map(
    options.map((opt) => [opt.id, normalizeTextSegment(opt.text)]),
  );
  const normalizedOptions = options.map((opt) =>
    normalizeTextSegment(opt.text),
  );
  const normalizedCorrectTexts = (input.answerKey ?? [])
    .map((id) => optionTextById.get(id) ?? "")
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));

  const canonical = {
    type: normalizedType,
    prompt: normalizeQuestionPrompt(input.prompt),
    category: normalizeTextSegment(input.category ?? ""),
    difficulty: (input.difficulty ?? "").trim().toUpperCase(),
    marks: input.marks ?? 0,
    options: normalizedType === "WRITTEN_RESPONSE" ? [] : normalizedOptions,
    correctOptions:
      normalizedType === "WRITTEN_RESPONSE" ? [] : normalizedCorrectTexts,
    markingGuidelines: normalizeTextSegment(input.markingGuidelines ?? ""),
  };

  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function extractDbRowAnswerKey(row: {
  type: string;
  markingRules: Record<string, unknown>;
}): string[] {
  if (
    row.type === "SINGLE_CHOICE" &&
    typeof row.markingRules.correctOptionId === "string"
  ) {
    return [row.markingRules.correctOptionId];
  }
  if (
    row.type === "MULTIPLE_SELECT" &&
    Array.isArray(row.markingRules.correctOptionIds)
  ) {
    return row.markingRules.correctOptionIds.filter(
      (id): id is string => typeof id === "string",
    );
  }
  return [];
}

export function questionFingerprintFromDbRow(row: {
  type: string;
  prompt: string;
  category: string;
  difficulty: string;
  marks: number;
  options: Array<{ id: string; text: string }>;
  markingRules: Record<string, unknown>;
}): string {
  const answerKey = extractDbRowAnswerKey(row);
  const markingGuidelines =
    typeof row.markingRules.rubric === "string" ? row.markingRules.rubric : "";

  return questionFingerprint({
    type: row.type,
    prompt: row.prompt,
    category: row.category,
    difficulty: row.difficulty,
    marks: row.marks,
    options: row.options,
    answerKey,
    markingGuidelines,
  });
}

type ParsedOptionCandidate = {
  id: string;
  text: string;
  label: string;
  explicitKey?: string;
};

function parsePositiveInteger(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isInteger(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^-?\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function validateOptionText(
  rawText: string,
  field: string,
  label: string,
  errors: ImportFieldError[],
): string | null {
  const text = rawText.trim();
  if (!text) {
    errors.push({
      field,
      code: "empty_option",
      message: `Option ${label} cannot be blank.`,
      suggestion: `Provide non-empty text for option ${label}.`,
    });
    return null;
  }
  if (containsNulChar(text)) {
    errors.push({
      field,
      code: "invalid_null_character",
      message: `Option ${label} must not contain NUL characters.`,
      suggestion: String.raw`Remove NUL (\u0000) control characters from option text.`,
    });
    return null;
  }
  if (text.length > 500) {
    errors.push({
      field,
      code: "option_too_long",
      message: `Option ${label} exceeds the 500-character limit.`,
      suggestion: `Shorten option ${label} to 500 characters or fewer.`,
    });
    return null;
  }
  return text;
}

function extractLetteredColumnOptions(
  columnValues: Array<{ letter: string; raw: unknown }>,
  highestPopulatedIndex: number,
  errors: ImportFieldError[],
): ParsedOptionCandidate[] {
  const parsedOptions: ParsedOptionCandidate[] = [];

  for (let index = 0; index <= highestPopulatedIndex; index += 1) {
    const col = columnValues[index];
    const colField = `option_${col.letter.toLowerCase()}`;
    if (col.raw === undefined) {
      errors.push({
        field: colField,
        code: "empty_option_gap",
        message: `Option ${col.letter} is empty while later option columns are populated.`,
        suggestion: `Fill in ${colField} or shift later options so there are no blank gaps.`,
      });
      continue;
    }
    if (typeof col.raw !== "string" && typeof col.raw !== "number") {
      errors.push({
        field: colField,
        code: "invalid_option_value",
        message: `Option ${col.letter} must be text.`,
        suggestion: `Provide a non-empty text string for ${colField}.`,
      });
      continue;
    }
    const text = validateOptionText(String(col.raw), colField, col.letter, errors);
    if (text) {
      parsedOptions.push({ id: randomUUID(), text, label: col.letter });
    }
  }

  return parsedOptions;
}

function parseRawOptionsArray(
  rawOptionsField: unknown,
  errors: ImportFieldError[],
): unknown[] | null {
  if (Array.isArray(rawOptionsField)) {
    return rawOptionsField;
  }
  if (typeof rawOptionsField !== "string") {
    errors.push({
      field: "options",
      code: "invalid_options_type",
      message: "Options must be an array of options or a pipe-separated string.",
      suggestion:
        "Provide options as an array in JSON or pipe-separated values in CSV.",
    });
    return null;
  }

  const trimmed = rawOptionsField.trim();
  if (!trimmed.startsWith("[")) {
    return trimmed.split("|").map((part) => part.trim());
  }

  try {
    const decoded: unknown = JSON.parse(trimmed);
    if (Array.isArray(decoded)) {
      return decoded;
    }
    errors.push({
      field: "options",
      code: "invalid_options_type",
      message: "Options JSON must be an array of options.",
      suggestion: 'Use a JSON array such as ["Paris", "Berlin", "Madrid"].',
    });
    return null;
  } catch {
    errors.push({
      field: "options",
      code: "malformed_options_json",
      message: "The options field looks like JSON but could not be parsed.",
      suggestion:
        'Use a valid JSON array of option strings or pipe-separated values (e.g. "Paris|Berlin|Madrid").',
    });
    return null;
  }
}

function validateExplicitOptionKey(
  explicitKey: string,
  label: string,
  seenExplicitKeys: Set<string>,
  errors: ImportFieldError[],
): boolean {
  if (containsNulChar(explicitKey)) {
    errors.push({
      field: "options",
      code: "invalid_null_character",
      message: `Option ${label} identifier must not contain NUL characters.`,
      suggestion: String.raw`Remove NUL (\u0000) control characters from option IDs.`,
    });
    return false;
  }
  const loweredKey = explicitKey.toLowerCase();
  if (seenExplicitKeys.has(loweredKey)) {
    errors.push({
      field: "options",
      code: "duplicate_option_id",
      message: `Duplicate option identifier "${explicitKey}".`,
      suggestion: "Assign a unique id/key to each option in the question.",
    });
    return false;
  }
  seenExplicitKeys.add(loweredKey);
  return true;
}

function parseObjectOptionEntry(
  obj: Record<string, unknown>,
  label: string,
  seenExplicitKeys: Set<string>,
  errors: ImportFieldError[],
): ParsedOptionCandidate | null {
  const textRaw = obj.text ?? obj.label ?? obj.value;
  const keyRaw = obj.id ?? obj.key;
  const rawText = typeof textRaw === "string" ? textRaw : "";
  const text = validateOptionText(rawText, "options", label, errors);
  if (!text) return null;

  const explicitKey =
    typeof keyRaw === "string" && keyRaw.trim() ? keyRaw.trim() : undefined;
  if (
    explicitKey &&
    !validateExplicitOptionKey(explicitKey, label, seenExplicitKeys, errors)
  ) {
    return null;
  }

  const resolvedUuid =
    explicitKey && uuidSchema.safeParse(explicitKey).success
      ? explicitKey.toLowerCase()
      : randomUUID();
  return { id: resolvedUuid, text, label, explicitKey };
}

function extractArrayOptions(
  rawOptionsField: unknown,
  errors: ImportFieldError[],
): ParsedOptionCandidate[] {
  const rawArray = parseRawOptionsArray(rawOptionsField, errors);
  if (!rawArray) return [];

  if (rawArray.length > 10) {
    errors.push({
      field: "options",
      code: "too_many_options",
      message: `Question has ${rawArray.length} options, exceeding the maximum of 10.`,
      suggestion: "Provide between 2 and 10 answer options.",
    });
    return [];
  }

  const parsedOptions: ParsedOptionCandidate[] = [];
  const seenExplicitKeys = new Set<string>();

  for (let index = 0; index < rawArray.length; index += 1) {
    const entry = rawArray[index];
    const label = OPTION_LETTERS[index] ?? String(index + 1);

    if (typeof entry === "string" || typeof entry === "number") {
      const text = validateOptionText(String(entry), "options", label, errors);
      if (text) {
        parsedOptions.push({ id: randomUUID(), text, label });
      }
      continue;
    }

    if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
      const parsed = parseObjectOptionEntry(
        entry as Record<string, unknown>,
        label,
        seenExplicitKeys,
        errors,
      );
      if (parsed) parsedOptions.push(parsed);
      continue;
    }

    errors.push({
      field: "options",
      code: "invalid_option_entry",
      message: `Option ${label} must be a string or an object with a "text" field.`,
      suggestion:
        'Use strings like ["Paris", "Berlin"] or objects like [{"id": "A", "text": "Paris"}].',
    });
  }

  return parsedOptions;
}

function extractOptionsFromRow(
  fields: NormalizedFieldMap,
  errors: ImportFieldError[],
): { options: ParsedOptionCandidate[]; hadOptionInput: boolean } {
  const rawOptionsField = getFieldValue(
    fields,
    ["options", "choices"],
    "options",
    errors,
  );

  const columnValues: Array<{ letter: string; raw: unknown }> = [];
  let highestPopulatedIndex = -1;
  for (let index = 0; index < OPTION_LETTERS.length; index += 1) {
    const letter = OPTION_LETTERS[index];
    const colFieldName = `option_${letter.toLowerCase()}`;
    const val = getFieldValue(
      fields,
      [colFieldName, `choice_${letter.toLowerCase()}`],
      colFieldName,
      errors,
    );
    if (val !== undefined) {
      highestPopulatedIndex = index;
    }
    columnValues.push({ letter, raw: val });
  }

  const hasColumnOptions = highestPopulatedIndex >= 0;
  const hadOptionInput = rawOptionsField !== undefined || hasColumnOptions;

  if (rawOptionsField !== undefined && hasColumnOptions) {
    errors.push({
      field: "options",
      code: "conflicting_options_format",
      message:
        "Use either the 'options' field or 'option_a..option_j' columns, not both in the same row.",
      suggestion:
        "Keep options in a single format for this question row and leave the other empty.",
    });
    return { options: [], hadOptionInput };
  }

  if (hasColumnOptions) {
    return {
      options: extractLetteredColumnOptions(
        columnValues,
        highestPopulatedIndex,
        errors,
      ),
      hadOptionInput,
    };
  }

  if (rawOptionsField !== undefined) {
    return {
      options: extractArrayOptions(rawOptionsField, errors),
      hadOptionInput,
    };
  }

  return { options: [], hadOptionInput };
}

function validateCorrectOptionArray(
  items: unknown[],
  errors: ImportFieldError[],
): string[] {
  const refs: string[] = [];
  for (const item of items) {
    if (typeof item !== "string" && typeof item !== "number") {
      errors.push({
        field: "correctOptions",
        code: "invalid_correct_option_type",
        message: "Each correct option reference must be a string or number.",
        suggestion:
          'Reference options by letter (e.g. "A"), option ID, or exact option text.',
      });
      continue;
    }
    const trimmed = String(item).trim();
    if (!trimmed) {
      errors.push({
        field: "correctOptions",
        code: "invalid_correct_option_type",
        message: "Correct option references cannot be empty.",
        suggestion:
          'Remove blank entries and reference options by letter (e.g. "A") or exact option text.',
      });
      continue;
    }
    refs.push(trimmed);
  }
  return refs;
}

function tryParseJsonCorrectArray(
  trimmed: string,
  errors: ImportFieldError[],
): string[] | null {
  if (!trimmed.startsWith("[")) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return validateCorrectOptionArray(parsed, errors);
    }
  } catch {
    // Fall through to delimiter split for non-JSON bracketed text
  }
  return null;
}

function splitDelimitedCorrectRefs(trimmed: string): string[] {
  let delimiter = ",";
  if (trimmed.includes(";")) {
    delimiter = ";";
  } else if (trimmed.includes("|")) {
    delimiter = "|";
  }
  return trimmed
    .split(delimiter)
    .map((part) => part.trim())
    .filter(Boolean);
}

function extractCorrectReferences(
  rawCorrect: unknown,
  options: ParsedOptionCandidate[],
  errors: ImportFieldError[],
): string[] {
  if (rawCorrect === undefined || rawCorrect === null) return [];
  if (Array.isArray(rawCorrect)) {
    return validateCorrectOptionArray(rawCorrect, errors);
  }
  if (typeof rawCorrect !== "string" && typeof rawCorrect !== "number") {
    errors.push({
      field: "correctOptions",
      code: "invalid_correct_option_type",
      message: "Correct option reference must be a string or an array of strings.",
      suggestion:
        'Use an option letter (e.g. "A"), semicolon-separated letters ("A;C"), or a JSON array (["A", "C"]).',
    });
    return [];
  }

  const trimmed = String(rawCorrect).trim();
  if (!trimmed) return [];

  const exactFullMatch = options.some(
    (opt) => opt.text === trimmed || opt.explicitKey === trimmed,
  );
  if (exactFullMatch) return [trimmed];

  const jsonRefs = tryParseJsonCorrectArray(trimmed, errors);
  if (jsonRefs !== null) return jsonRefs;

  return splitDelimitedCorrectRefs(trimmed);
}

type OptionRefResolution =
  | { kind: "matched"; option: ParsedOptionCandidate }
  | { kind: "ambiguous" }
  | { kind: "not_found" };

function resolveCorrectOptionRef(
  ref: string,
  options: ParsedOptionCandidate[],
): OptionRefResolution {
  const loweredRef = ref.toLowerCase();
  const upperRef = ref.toUpperCase();

  const byExactId = options.find((opt) => opt.id.toLowerCase() === loweredRef);
  if (byExactId) return { kind: "matched", option: byExactId };

  const byCustomKey = options.find(
    (opt) =>
      opt.explicitKey &&
      !/^[A-J]$/i.test(opt.explicitKey) &&
      opt.explicitKey.toLowerCase() === loweredRef,
  );
  if (byCustomKey) return { kind: "matched", option: byCustomKey };

  let letterMatch: ParsedOptionCandidate | null = null;
  if (/^[A-J]$/.test(upperRef)) {
    letterMatch =
      options.find(
        (opt) =>
          opt.explicitKey?.toUpperCase() === upperRef ||
          (!opt.explicitKey && opt.label === upperRef),
      ) ?? null;
  }

  let textMatch: ParsedOptionCandidate | null =
    options.find((opt) => opt.text === ref) ?? null;
  if (!textMatch) {
    const ciMatches = options.filter(
      (opt) => opt.text.toLowerCase() === loweredRef,
    );
    if (ciMatches.length === 1) {
      textMatch = ciMatches[0];
    }
  }

  if (letterMatch && textMatch && letterMatch.id !== textMatch.id) {
    return { kind: "ambiguous" };
  }

  const matched = letterMatch ?? textMatch;
  return matched ? { kind: "matched", option: matched } : { kind: "not_found" };
}

function validateQuestionTypeField(
  rawType: unknown,
  errors: ImportFieldError[],
): { validType: ValidQuestionType | null; normalizedType: string } {
  const rawNormalized =
    typeof rawType === "string" ? rawType.trim().toUpperCase() : "";
  const normalizedType =
    rawNormalized === "WRITTEN" ? "WRITTEN_RESPONSE" : rawNormalized;
  const validType: ValidQuestionType | null =
    normalizedType === "SINGLE_CHOICE" ||
    normalizedType === "MULTIPLE_SELECT" ||
    normalizedType === "WRITTEN_RESPONSE"
      ? normalizedType
      : null;

  if (rawType === undefined) {
    if (!hasFieldError(errors, "type")) {
      errors.push({
        field: "type",
        code: "required",
        message: "Question type is required.",
        suggestion:
          "Set type to SINGLE_CHOICE, MULTIPLE_SELECT, or WRITTEN_RESPONSE.",
      });
    }
  } else if (typeof rawType !== "string") {
    errors.push({
      field: "type",
      code: "invalid_type",
      message: "Question type must be a string.",
      suggestion: "Use SINGLE_CHOICE, MULTIPLE_SELECT, or WRITTEN_RESPONSE.",
    });
  } else if (!validType) {
    errors.push({
      field: "type",
      code: "unsupported_question_type",
      message: `Unsupported question type "${rawType.trim()}".`,
      suggestion: "Use SINGLE_CHOICE, MULTIPLE_SELECT, or WRITTEN_RESPONSE.",
    });
  }

  return { validType, normalizedType };
}

function validateRequiredTextField(input: {
  rawValue: unknown;
  field: string;
  label: string;
  maxLength: number;
  requiredSuggestion: string;
  errors: ImportFieldError[];
}): string {
  const { rawValue, field, label, maxLength, requiredSuggestion, errors } =
    input;
  if (rawValue === undefined) {
    if (!hasFieldError(errors, field)) {
      errors.push({
        field,
        code: "required",
        message: `${label} is required.`,
        suggestion: requiredSuggestion,
      });
    }
    return "";
  }
  if (typeof rawValue !== "string") {
    errors.push({
      field,
      code: "invalid_type",
      message: `${label} must be plain text.`,
      suggestion: `Provide ${label.toLowerCase()} as a string.`,
    });
    return "";
  }

  const trimmed = rawValue.trim();
  if (containsNulChar(trimmed)) {
    errors.push({
      field,
      code: "invalid_null_character",
      message: `${label} must not contain NUL characters.`,
      suggestion: String.raw`Remove NUL (\u0000) control characters from ${field}.`,
    });
  } else if (trimmed.length > maxLength) {
    errors.push({
      field,
      code: "too_long",
      message: `${label} exceeds the ${maxLength.toLocaleString("en-US")}-character limit.`,
      suggestion: `Shorten ${field} to ${maxLength.toLocaleString("en-US")} characters or fewer.`,
    });
  }
  return trimmed;
}

function validateDifficultyField(
  rawDifficulty: unknown,
  errors: ImportFieldError[],
): { validDifficulty: ValidDifficulty | null; normalizedDifficulty: string } {
  const normalizedDifficulty =
    typeof rawDifficulty === "string"
      ? rawDifficulty.trim().toUpperCase()
      : "";
  const validDifficulty: ValidDifficulty | null =
    normalizedDifficulty === "EASY" ||
    normalizedDifficulty === "MEDIUM" ||
    normalizedDifficulty === "HARD"
      ? normalizedDifficulty
      : null;

  if (rawDifficulty === undefined) {
    if (!hasFieldError(errors, "difficulty")) {
      errors.push({
        field: "difficulty",
        code: "required",
        message: "Difficulty is required.",
        suggestion: "Set difficulty to EASY, MEDIUM, or HARD.",
      });
    }
  } else if (typeof rawDifficulty !== "string") {
    errors.push({
      field: "difficulty",
      code: "invalid_type",
      message: "Difficulty must be a string.",
      suggestion: "Use EASY, MEDIUM, or HARD.",
    });
  } else if (!validDifficulty) {
    errors.push({
      field: "difficulty",
      code: "invalid_difficulty",
      message: `Invalid difficulty "${rawDifficulty.trim()}".`,
      suggestion: "Use EASY, MEDIUM, or HARD.",
    });
  }

  return { validDifficulty, normalizedDifficulty };
}

function validateMarksField(
  rawMarks: unknown,
  errors: ImportFieldError[],
): number | null {
  const marks = parsePositiveInteger(rawMarks);
  if (rawMarks === undefined) {
    if (!hasFieldError(errors, "marks")) {
      errors.push({
        field: "marks",
        code: "required",
        message: "Marks is required.",
        suggestion: "Provide a positive whole number between 1 and 10000.",
      });
    }
    return null;
  }
  if (typeof rawMarks !== "number" && typeof rawMarks !== "string") {
    errors.push({
      field: "marks",
      code: "invalid_marks",
      message: "Marks must be a positive whole number between 1 and 10000.",
      suggestion: "Enter an integer greater than 0 (for example, 2 or 5).",
    });
    return null;
  }
  if (marks === null || marks <= 0 || marks > 10000) {
    errors.push({
      field: "marks",
      code: "invalid_marks",
      message: `Marks "${String(rawMarks)}" must be a positive whole number between 1 and 10000.`,
      suggestion: "Enter an integer greater than 0 (for example, 2 or 5).",
    });
    return null;
  }
  return marks;
}

function validateMarkingGuidelinesField(
  rawGuidelines: unknown,
  errors: ImportFieldError[],
): string {
  if (rawGuidelines === undefined) return "";
  if (typeof rawGuidelines !== "string") {
    errors.push({
      field: "markingGuidelines",
      code: "invalid_type",
      message: "Marking guidelines must be plain text.",
      suggestion: "Provide marking guidelines as a string or leave blank.",
    });
    return "";
  }

  const trimmed = rawGuidelines.trim();
  if (containsNulChar(trimmed)) {
    errors.push({
      field: "markingGuidelines",
      code: "invalid_null_character",
      message: "Marking guidelines must not contain NUL characters.",
      suggestion: String.raw`Remove NUL (\u0000) control characters from marking guidelines.`,
    });
  } else if (trimmed.length > 8000) {
    errors.push({
      field: "markingGuidelines",
      code: "too_long",
      message: "Marking guidelines exceed the 8,000-character limit.",
      suggestion: "Shorten marking guidelines to 8,000 characters or fewer.",
    });
  }
  return trimmed;
}

function validateWrittenResponseExtras(
  hadOptionInput: boolean,
  rawCorrect: unknown,
  errors: ImportFieldError[],
) {
  if (hadOptionInput) {
    errors.push({
      field: "options",
      code: "unexpected_options",
      message: "Written response questions must not include answer options.",
      suggestion: "Clear all option fields for WRITTEN_RESPONSE rows.",
    });
  }
  if (rawCorrect !== undefined) {
    const refs = extractCorrectReferences(rawCorrect, [], errors);
    if (refs.length > 0) {
      errors.push({
        field: "correctOptions",
        code: "unexpected_correct_options",
        message:
          "Written response questions do not use objective correct option keys.",
        suggestion:
          "Clear correct_options and place grading criteria in marking_guidelines instead.",
      });
    }
  }
}

function checkDuplicateOptionTexts(
  options: ParsedOptionCandidate[],
  errors: ImportFieldError[],
) {
  const seenOptionTexts = new Set<string>();
  for (const option of options) {
    const normalizedText = option.text.toLowerCase();
    if (seenOptionTexts.has(normalizedText)) {
      errors.push({
        field: "options",
        code: "duplicate_option_text",
        message: `Duplicate option text "${option.text}" in the same question.`,
        suggestion: "Make every answer option distinct.",
      });
    } else {
      seenOptionTexts.add(normalizedText);
    }
  }
}

function resolveObjectiveAnswerKey(
  correctRefs: string[],
  options: ParsedOptionCandidate[],
  errors: ImportFieldError[],
): string[] {
  const availableLabels = options.map((opt) => opt.label).join(", ");
  const resolvedIds: string[] = [];
  const seenResolvedIds = new Set<string>();

  for (const ref of correctRefs) {
    const resolution = resolveCorrectOptionRef(ref, options);
    if (resolution.kind === "ambiguous") {
      errors.push({
        field: "correctOptions",
        code: "ambiguous_correct_option",
        message: `Correct option "${ref}" ambiguously matches one option by letter and a different option by text.`,
        suggestion:
          "Use distinct option IDs or non-overlapping option labels and text.",
      });
      continue;
    }
    if (resolution.kind === "not_found") {
      errors.push({
        field: "correctOptions",
        code: "unknown_correct_option",
        message: `Correct option "${ref}" does not match any option in this question.`,
        suggestion: availableLabels
          ? `Reference an existing option by letter (${availableLabels}) or exact option text.`
          : "Add valid options first, then reference one of them.",
      });
      continue;
    }
    if (seenResolvedIds.has(resolution.option.id)) {
      errors.push({
        field: "correctOptions",
        code: "duplicate_correct_option",
        message: `Correct option "${ref}" is listed more than once.`,
        suggestion: "List each correct option only once.",
      });
      continue;
    }
    seenResolvedIds.add(resolution.option.id);
    resolvedIds.push(resolution.option.id);
  }

  return resolvedIds;
}

function validateObjectiveOptionsAndKey(
  validType: "SINGLE_CHOICE" | "MULTIPLE_SELECT",
  options: ParsedOptionCandidate[],
  rawCorrect: unknown,
  errors: ImportFieldError[],
): string[] {
  if (options.length < 2) {
    errors.push({
      field: "options",
      code: "insufficient_options",
      message: "Choice questions require at least 2 non-empty options.",
      suggestion:
        "Provide at least 2 distinct options (maximum 10) for this question.",
    });
  }

  checkDuplicateOptionTexts(options, errors);

  const correctRefs = extractCorrectReferences(rawCorrect, options, errors);
  const resolvedIds = resolveObjectiveAnswerKey(correctRefs, options, errors);
  const hasCorrectErrors = hasFieldError(errors, "correctOptions");

  if (validType === "SINGLE_CHOICE") {
    if (correctRefs.length === 0 && !hasCorrectErrors) {
      errors.push({
        field: "correctOptions",
        code: "missing_correct_option",
        message: "Single-answer MCQ must specify exactly one correct option.",
        suggestion: `Provide one correct option reference (e.g. ${options[0]?.label ?? "A"}).`,
      });
    } else if (resolvedIds.length > 1) {
      errors.push({
        field: "correctOptions",
        code: "multiple_correct_for_single_choice",
        message: "Single-answer MCQ cannot have more than one correct option.",
        suggestion:
          "Specify exactly one correct option, or change the type to MULTIPLE_SELECT.",
      });
    }
  } else if (correctRefs.length === 0 && !hasCorrectErrors) {
    errors.push({
      field: "correctOptions",
      code: "missing_correct_option",
      message:
        "Multiple-select questions must specify at least one correct option.",
      suggestion: `Provide one or more correct option references (e.g. "${options[0]?.label ?? "A"};${options[1]?.label ?? "B"}").`,
    });
  }

  return resolvedIds;
}

function parseWithQuestionSchema(
  candidate: unknown,
  errors: ImportFieldError[],
): QuestionInput | undefined {
  const zodCheck = questionSchema.safeParse(candidate);
  if (zodCheck.success) return zodCheck.data;

  for (const issue of zodCheck.error.issues) {
    errors.push({
      field: issue.path.join(".") || "question",
      code: "question_schema_violation",
      message: issue.message,
      suggestion: "Update this field to match question-bank validation rules.",
    });
  }
  return undefined;
}

export type ValidatedQuestionRow = {
  previewRow: ImportPreviewRow;
  questionInput?: QuestionInput;
  fingerprint?: string;
};

function buildValidatedQuestionInput(input: {
  validType: ValidQuestionType | null;
  validDifficulty: ValidDifficulty | null;
  marks: number | null;
  prompt: string;
  category: string;
  markingGuidelines: string;
  options: ParsedOptionCandidate[];
  resolvedAnswerKey: string[];
  errors: ImportFieldError[];
}): QuestionInput | undefined {
  if (
    input.errors.length > 0 ||
    !input.validType ||
    !input.validDifficulty ||
    input.marks === null
  ) {
    return undefined;
  }

  const candidate =
    input.validType === "WRITTEN_RESPONSE"
      ? {
          type: "WRITTEN_RESPONSE" as const,
          prompt: input.prompt,
          category: input.category,
          difficulty: input.validDifficulty,
          marks: input.marks,
          options: [],
          answerKey: [],
          markingGuidelines: input.markingGuidelines,
        }
      : {
          type: input.validType,
          prompt: input.prompt,
          category: input.category,
          difficulty: input.validDifficulty,
          marks: input.marks,
          options: input.options.map((opt) => ({ id: opt.id, text: opt.text })),
          answerKey: input.resolvedAnswerKey,
          markingGuidelines: input.markingGuidelines,
        };

  return parseWithQuestionSchema(candidate, input.errors);
}

function classifyQuestionRow(input: {
  rowNumber: number;
  validatedInput: QuestionInput;
  details: QuestionPreviewDetails;
  seenInFile: Map<string, number>;
  existingFingerprints: Set<string>;
}): ValidatedQuestionRow {
  const { rowNumber, validatedInput, details, seenInFile, existingFingerprints } =
    input;
  const fingerprint = questionFingerprint({
    type: validatedInput.type,
    prompt: validatedInput.prompt,
    category: validatedInput.category,
    difficulty: validatedInput.difficulty,
    marks: validatedInput.marks,
    options: validatedInput.options,
    answerKey: validatedInput.answerKey,
    markingGuidelines: validatedInput.markingGuidelines,
  });

  const firstRow = seenInFile.get(fingerprint);
  if (firstRow !== undefined) {
    return {
      previewRow: {
        rowNumber,
        status: "DUPLICATE",
        duplicateKind: "WITHIN_FILE",
        duplicateOfRow: firstRow,
        details,
        errors: [
          {
            field: "prompt",
            code: "duplicate_in_file",
            message: `Duplicate question in uploaded file (first seen at row ${firstRow}).`,
            suggestion:
              "Remove the duplicate row from your file before importing.",
          },
        ],
      },
      fingerprint,
    };
  }

  seenInFile.set(fingerprint, rowNumber);

  if (existingFingerprints.has(fingerprint)) {
    return {
      previewRow: {
        rowNumber,
        status: "DUPLICATE",
        duplicateKind: "EXISTING_RECORD",
        details,
        errors: [
          {
            field: "prompt",
            code: "already_in_question_bank",
            message:
              "An identical question already exists in your question bank.",
            suggestion:
              "Remove this row or switch duplicate handling to 'Skip existing records'.",
          },
        ],
      },
      fingerprint,
    };
  }

  return {
    previewRow: {
      rowNumber,
      status: "VALID",
      details,
      errors: [],
    },
    questionInput: validatedInput,
    fingerprint,
  };
}

function validateSingleQuestionRecord(
  record: ParsedSourceRecord,
  seenInFile: Map<string, number>,
  existingFingerprints: Set<string>,
): ValidatedQuestionRow {
  if (record.isNonObject) {
    return {
      previewRow: {
        rowNumber: record.rowNumber,
        status: "INVALID",
        details: {
          kind: "QUESTIONS",
          type: "UNKNOWN",
          prompt: "",
          category: "",
          difficulty: "",
          marks: null,
          optionCount: 0,
          correctCount: 0,
        },
        errors: [
          {
            field: "row",
            code: "invalid_record",
            message: "Record must be a JSON object with question fields.",
            suggestion:
              "Ensure every item in the JSON array is an object containing type, prompt, category, difficulty, and marks.",
          },
        ],
      },
    };
  }

  const errors: ImportFieldError[] = detectForbiddenCredentialFields(record.raw);
  const fields = buildNormalizedFieldMap(record.raw);

  const rawType = getFieldValue(
    fields,
    ["type", "question_type", "questionType"],
    "type",
    errors,
  );
  const rawPrompt = getFieldValue(
    fields,
    ["prompt", "question", "question_text", "questionText", "text"],
    "prompt",
    errors,
  );
  const rawCategory = getFieldValue(
    fields,
    ["category", "topic", "category_topic", "subject"],
    "category",
    errors,
  );
  const rawDifficulty = getFieldValue(
    fields,
    ["difficulty", "level", "difficulty_level"],
    "difficulty",
    errors,
  );
  const rawMarks = getFieldValue(
    fields,
    ["marks", "max_marks", "maxMarks", "points", "score"],
    "marks",
    errors,
  );
  const rawGuidelines = getFieldValue(
    fields,
    ["marking_guidelines", "markingGuidelines", "rubric", "guidelines"],
    "markingGuidelines",
    errors,
  );
  const rawCorrect = getFieldValue(
    fields,
    [
      "correct_options",
      "correctOptions",
      "correct_option",
      "correctOption",
      "answer_key",
      "answerKey",
      "correct_answers",
      "correctAnswers",
      "correct",
    ],
    "correctOptions",
    errors,
  );

  const { validType, normalizedType } = validateQuestionTypeField(
    rawType,
    errors,
  );
  const prompt = validateRequiredTextField({
    rawValue: rawPrompt,
    field: "prompt",
    label: "Question text (prompt)",
    maxLength: 8000,
    requiredSuggestion: "Provide the question text in the prompt column/field.",
    errors,
  });
  const category = validateRequiredTextField({
    rawValue: rawCategory,
    field: "category",
    label: "Category or topic",
    maxLength: 120,
    requiredSuggestion:
      'Provide a category/topic (for example, "Algorithms" or "Databases").',
    errors,
  });
  const { validDifficulty, normalizedDifficulty } = validateDifficultyField(
    rawDifficulty,
    errors,
  );
  const marks = validateMarksField(rawMarks, errors);
  const markingGuidelines = validateMarkingGuidelinesField(
    rawGuidelines,
    errors,
  );

  const { options, hadOptionInput } = extractOptionsFromRow(fields, errors);
  let resolvedAnswerKey: string[] = [];

  if (validType === "WRITTEN_RESPONSE") {
    validateWrittenResponseExtras(hadOptionInput, rawCorrect, errors);
  } else if (validType === "SINGLE_CHOICE" || validType === "MULTIPLE_SELECT") {
    resolvedAnswerKey = validateObjectiveOptionsAndKey(
      validType,
      options,
      rawCorrect,
      errors,
    );
  }

  const details: QuestionPreviewDetails = {
    kind: "QUESTIONS",
    type: validType ?? (normalizedType || "MISSING"),
    prompt,
    category,
    difficulty: validDifficulty ?? (normalizedDifficulty || "MISSING"),
    marks,
    optionCount: options.length,
    correctCount: resolvedAnswerKey.length,
  };

  const validatedInput = buildValidatedQuestionInput({
    validType,
    validDifficulty,
    marks,
    prompt,
    category,
    markingGuidelines,
    options,
    resolvedAnswerKey,
    errors,
  });

  if (errors.length > 0 || !validatedInput) {
    return {
      previewRow: {
        rowNumber: record.rowNumber,
        status: "INVALID",
        details,
        errors,
      },
    };
  }

  return classifyQuestionRow({
    rowNumber: record.rowNumber,
    validatedInput,
    details,
    seenInFile,
    existingFingerprints,
  });
}

export function validateQuestionImportRecords(input: {
  records: ParsedSourceRecord[];
  existingFingerprints: Set<string>;
}): ValidatedQuestionRow[] {
  const seenInFile = new Map<string, number>();
  return input.records.map((record) =>
    validateSingleQuestionRecord(
      record,
      seenInFile,
      input.existingFingerprints,
    ),
  );
}

export type ExistingCandidateAccount = {
  id: string;
  email: string;
};

export type ValidatedCandidateRow = {
  previewRow: ImportPreviewRow;
  candidateId?: string;
  email?: string;
};

function validateCandidateNameField(
  rawName: unknown,
  errors: ImportFieldError[],
): string {
  if (rawName === undefined) return "";
  if (typeof rawName !== "string") {
    errors.push({
      field: "name",
      code: "invalid_name",
      message: "Candidate name must be plain text.",
      suggestion: "Provide the candidate's name as a text string.",
    });
    return "";
  }
  const name = rawName.trim();
  if (containsNulChar(name)) {
    errors.push({
      field: "name",
      code: "invalid_null_character",
      message: "Candidate name must not contain NUL characters.",
      suggestion: String.raw`Remove NUL (\u0000) control characters from name.`,
    });
  } else if (name.length > 160) {
    errors.push({
      field: "name",
      code: "name_too_long",
      message: "Candidate name exceeds the 160-character limit.",
      suggestion: "Shorten the candidate name to 160 characters or fewer.",
    });
  }
  return name;
}

function validateCandidateEmailField(
  rawEmail: unknown,
  errors: ImportFieldError[],
): string {
  if (rawEmail === undefined) {
    if (!hasFieldError(errors, "email")) {
      errors.push({
        field: "email",
        code: "required",
        message: "Candidate email address is required.",
        suggestion: "Provide a valid candidate email address for this row.",
      });
    }
    return "";
  }
  if (typeof rawEmail !== "string") {
    errors.push({
      field: "email",
      code: "invalid_email",
      message: "Candidate email address must be a text string.",
      suggestion: "Enter a valid email address (for example, ada@example.edu).",
    });
    return "";
  }
  if (containsNulChar(rawEmail)) {
    errors.push({
      field: "email",
      code: "invalid_null_character",
      message: "Candidate email must not contain NUL characters.",
      suggestion: String.raw`Remove NUL (\u0000) control characters from email.`,
    });
    return "";
  }
  const parsedEmail = candidateEmailSchema.safeParse(rawEmail);
  if (!parsedEmail.success) {
    errors.push({
      field: "email",
      code: "invalid_email",
      message: `"${rawEmail.trim()}" is not a valid email address.`,
      suggestion:
        "Correct the email format (for example, candidate@institution.edu).",
    });
    return rawEmail.trim().toLowerCase();
  }
  return parsedEmail.data.toLowerCase();
}

function validateCandidateIdField(
  rawCandidateId: unknown,
  errors: ImportFieldError[],
): string | null {
  if (rawCandidateId === undefined) return null;
  if (typeof rawCandidateId !== "string") {
    errors.push({
      field: "candidateId",
      code: "invalid_candidate_id",
      message: "Candidate account identifier must be a valid UUID string.",
      suggestion:
        "Provide the exact UUID of an existing candidate account or leave the field blank to match by email.",
    });
    return null;
  }
  const trimmedId = rawCandidateId.trim();
  if (!uuidSchema.safeParse(trimmedId).success) {
    errors.push({
      field: "candidateId",
      code: "invalid_candidate_id",
      message: `"${trimmedId}" is not a valid candidate account UUID.`,
      suggestion:
        "Use a valid UUID from user management or leave candidate_id blank to match by email.",
    });
    return null;
  }
  return trimmedId.toLowerCase();
}

function validateCandidateExamIdField(
  rawExaminationId: unknown,
  targetExaminationId: string,
  normalizedTargetExamId: string,
  errors: ImportFieldError[],
) {
  if (rawExaminationId === undefined) return;
  if (typeof rawExaminationId !== "string") {
    errors.push({
      field: "examinationId",
      code: "invalid_examination_id",
      message: "Row examination identifier must be a valid UUID string.",
      suggestion: `Set examination_id to "${targetExaminationId}" or omit the column to use the selected examination.`,
    });
    return;
  }
  const trimmedExamId = rawExaminationId.trim();
  if (!uuidSchema.safeParse(trimmedExamId).success) {
    errors.push({
      field: "examinationId",
      code: "invalid_examination_id",
      message: "Row examination identifier is not a valid UUID.",
      suggestion: `Set examination_id to "${targetExaminationId}" or omit the column to use the selected examination.`,
    });
    return;
  }
  if (trimmedExamId.toLowerCase() !== normalizedTargetExamId) {
    errors.push({
      field: "examinationId",
      code: "examination_mismatch",
      message: `Row targets examination "${trimmedExamId}", which does not match the selected examination.`,
      suggestion:
        "Ensure every row matches the target examination or remove mismatched rows.",
    });
  }
}

function matchExistingCandidateAccount(input: {
  normalizedEmail: string;
  providedCandidateId: string | null;
  candidatesByEmail: Map<string, ExistingCandidateAccount>;
  normalizedCandidatesById: Map<string, ExistingCandidateAccount>;
  errors: ImportFieldError[];
}): ExistingCandidateAccount | null {
  const {
    normalizedEmail,
    providedCandidateId,
    candidatesByEmail,
    normalizedCandidatesById,
    errors,
  } = input;

  if (
    !normalizedEmail ||
    hasFieldError(errors, "email") ||
    hasFieldError(errors, "candidateId")
  ) {
    return null;
  }

  const byEmail = candidatesByEmail.get(normalizedEmail) ?? null;
  if (!providedCandidateId) {
    if (!byEmail) {
      errors.push({
        field: "email",
        code: "candidate_account_not_found",
        message: `No eligible candidate account exists for "${normalizedEmail}".`,
        suggestion:
          "Account creation is administrator-only in Evalify. Ask an administrator to create a CANDIDATE account for this email before enrolling.",
      });
      return null;
    }
    return byEmail;
  }

  const byId = normalizedCandidatesById.get(providedCandidateId) ?? null;
  if (!byId) {
    errors.push({
      field: "candidateId",
      code: "candidate_account_not_found",
      message: `No existing candidate account matches ID "${providedCandidateId}".`,
      suggestion:
        "Verify the candidate account UUID or ask an administrator to create the candidate account first.",
    });
    return null;
  }
  if (!byEmail || byEmail.id.toLowerCase() !== byId.id.toLowerCase()) {
    errors.push({
      field: "candidateId",
      code: "candidate_identity_mismatch",
      message: `Candidate ID "${providedCandidateId}" does not match the account for "${normalizedEmail}".`,
      suggestion:
        "Verify that the email and candidate_id refer to the same candidate account.",
    });
    return null;
  }
  return byId;
}

type CandidateValidationContext = {
  targetExaminationId: string;
  normalizedTargetExamId: string;
  candidatesByEmail: Map<string, ExistingCandidateAccount>;
  normalizedCandidatesById: Map<string, ExistingCandidateAccount>;
  normalizedEnrolledIds: Set<string>;
  seenCandidateIds: Map<string, number>;
  seenEmails: Map<string, number>;
};

function validateSingleCandidateRecord(
  record: ParsedSourceRecord,
  ctx: CandidateValidationContext,
): ValidatedCandidateRow {
  if (record.isNonObject) {
    return {
      previewRow: {
        rowNumber: record.rowNumber,
        status: "INVALID",
        details: {
          kind: "CANDIDATES",
          name: "",
          email: "",
          candidateId: null,
          accountMatched: false,
          alreadyEnrolled: false,
        },
        errors: [
          {
            field: "row",
            code: "invalid_record",
            message: "Record must be a JSON object with candidate fields.",
            suggestion:
              'Ensure each JSON item is an object containing at least "email" (and optionally "name" and "candidateId").',
          },
        ],
      },
    };
  }

  const errors: ImportFieldError[] = detectForbiddenCredentialFields(record.raw);
  const fields = buildNormalizedFieldMap(record.raw);

  const rawName = getFieldValue(
    fields,
    ["name", "candidate_name", "candidateName", "full_name", "fullName"],
    "name",
    errors,
  );
  const rawEmail = getFieldValue(
    fields,
    [
      "email",
      "candidate_email",
      "candidateEmail",
      "email_address",
      "emailAddress",
    ],
    "email",
    errors,
  );
  const rawCandidateId = getFieldValue(
    fields,
    [
      "candidate_id",
      "candidateId",
      "account_id",
      "accountId",
      "user_id",
      "userId",
    ],
    "candidateId",
    errors,
  );
  const rawExaminationId = getFieldValue(
    fields,
    ["examination_id", "examinationId", "exam_id", "examId"],
    "examinationId",
    errors,
  );

  const name = validateCandidateNameField(rawName, errors);
  const normalizedEmail = validateCandidateEmailField(rawEmail, errors);
  const providedCandidateId = validateCandidateIdField(rawCandidateId, errors);
  validateCandidateExamIdField(
    rawExaminationId,
    ctx.targetExaminationId,
    ctx.normalizedTargetExamId,
    errors,
  );

  const matchedAccount = matchExistingCandidateAccount({
    normalizedEmail,
    providedCandidateId,
    candidatesByEmail: ctx.candidatesByEmail,
    normalizedCandidatesById: ctx.normalizedCandidatesById,
    errors,
  });

  const alreadyEnrolled = matchedAccount
    ? ctx.normalizedEnrolledIds.has(matchedAccount.id.toLowerCase())
    : false;
  const fallbackEmail = typeof rawEmail === "string" ? rawEmail.trim() : "";

  const details: CandidatePreviewDetails = {
    kind: "CANDIDATES",
    name,
    email: normalizedEmail || fallbackEmail,
    candidateId: matchedAccount?.id ?? providedCandidateId,
    accountMatched: matchedAccount !== null,
    alreadyEnrolled,
  };

  if (errors.length > 0 || !matchedAccount) {
    if (normalizedEmail && !ctx.seenEmails.has(normalizedEmail)) {
      ctx.seenEmails.set(normalizedEmail, record.rowNumber);
    }
    return {
      previewRow: {
        rowNumber: record.rowNumber,
        status: "INVALID",
        details,
        errors,
      },
    };
  }

  const normalizedMatchedId = matchedAccount.id.toLowerCase();
  const normalizedMatchedEmail = matchedAccount.email.toLowerCase();
  const firstRow =
    ctx.seenCandidateIds.get(normalizedMatchedId) ??
    ctx.seenEmails.get(normalizedMatchedEmail);

  if (firstRow !== undefined) {
    return {
      previewRow: {
        rowNumber: record.rowNumber,
        status: "DUPLICATE",
        duplicateKind: "WITHIN_FILE",
        duplicateOfRow: firstRow,
        details,
        errors: [
          {
            field: "email",
            code: "duplicate_in_file",
            message: `Duplicate candidate "${matchedAccount.email}" in uploaded file (first seen at row ${firstRow}).`,
            suggestion:
              "Remove the duplicate row from the file before importing.",
          },
        ],
      },
      candidateId: matchedAccount.id,
      email: matchedAccount.email,
    };
  }

  ctx.seenCandidateIds.set(normalizedMatchedId, record.rowNumber);
  ctx.seenEmails.set(normalizedMatchedEmail, record.rowNumber);

  if (alreadyEnrolled) {
    return {
      previewRow: {
        rowNumber: record.rowNumber,
        status: "DUPLICATE",
        duplicateKind: "EXISTING_RECORD",
        details,
        errors: [
          {
            field: "email",
            code: "already_enrolled",
            message: `Candidate "${matchedAccount.email}" is already enrolled in this examination.`,
            suggestion:
              "Remove this row or switch duplicate handling to 'Skip existing records'.",
          },
        ],
      },
      candidateId: matchedAccount.id,
      email: matchedAccount.email,
    };
  }

  return {
    previewRow: {
      rowNumber: record.rowNumber,
      status: "VALID",
      details,
      errors: [],
    },
    candidateId: matchedAccount.id,
    email: matchedAccount.email,
  };
}

export function validateCandidateImportRecords(input: {
  records: ParsedSourceRecord[];
  targetExaminationId: string;
  candidatesByEmail: Map<string, ExistingCandidateAccount>;
  candidatesById: Map<string, ExistingCandidateAccount>;
  enrolledCandidateIds: Set<string>;
}): ValidatedCandidateRow[] {
  const normalizedCandidatesById = new Map<string, ExistingCandidateAccount>();
  for (const [key, account] of input.candidatesById.entries()) {
    normalizedCandidatesById.set(key.toLowerCase(), account);
  }

  const ctx: CandidateValidationContext = {
    targetExaminationId: input.targetExaminationId,
    normalizedTargetExamId: input.targetExaminationId.toLowerCase(),
    candidatesByEmail: input.candidatesByEmail,
    normalizedCandidatesById,
    normalizedEnrolledIds: new Set(
      Array.from(input.enrolledCandidateIds, (id) => id.toLowerCase()),
    ),
    seenCandidateIds: new Map(),
    seenEmails: new Map(),
  };

  return input.records.map((record) =>
    validateSingleCandidateRecord(record, ctx),
  );
}

function countPreviewRowStatuses(rows: ImportPreviewRow[]) {
  let validRecords = 0;
  let invalidRecords = 0;
  let withinFileDuplicateRecords = 0;
  let existingDuplicateRecords = 0;

  for (const row of rows) {
    if (row.status === "VALID") {
      validRecords += 1;
    } else if (row.status === "INVALID") {
      invalidRecords += 1;
    } else if (row.duplicateKind === "WITHIN_FILE") {
      withinFileDuplicateRecords += 1;
    } else {
      existingDuplicateRecords += 1;
    }
  }

  return {
    validRecords,
    invalidRecords,
    withinFileDuplicateRecords,
    existingDuplicateRecords,
  };
}

export function evaluateCommitEligibility(input: {
  rows: ImportPreviewRow[];
  duplicatePolicy: BulkImportDuplicatePolicy;
}) {
  const counts = countPreviewRowStatuses(input.rows);
  const duplicateRecords =
    counts.withinFileDuplicateRecords + counts.existingDuplicateRecords;
  const blockingReasons: string[] = [];

  if (counts.invalidRecords > 0) {
    const noun = counts.invalidRecords === 1 ? "record" : "records";
    blockingReasons.push(
      `Fix all ${counts.invalidRecords} invalid ${noun}. Bulk imports follow an all-or-nothing rule and will not partially import valid rows.`,
    );
  }
  if (counts.withinFileDuplicateRecords > 0) {
    const noun = counts.withinFileDuplicateRecords === 1 ? "row" : "rows";
    blockingReasons.push(
      `Remove all ${counts.withinFileDuplicateRecords} duplicate ${noun} inside the uploaded file.`,
    );
  }
  if (
    input.duplicatePolicy === "REJECT" &&
    counts.existingDuplicateRecords > 0
  ) {
    const phrase =
      counts.existingDuplicateRecords === 1
        ? "record already exists"
        : "records already exist";
    blockingReasons.push(
      `${counts.existingDuplicateRecords} ${phrase}. Remove them from the file or select "Skip existing records".`,
    );
  }
  if (blockingReasons.length === 0 && counts.validRecords === 0) {
    blockingReasons.push("There are no new valid records to import.");
  }

  return {
    totalRecords: input.rows.length,
    ...counts,
    duplicateRecords,
    canCommit: blockingReasons.length === 0 && counts.validRecords > 0,
    blockingReasons,
  };
}

export function buildImportTemplate(
  importType: BulkImportType,
  format: BulkImportFormat,
): { filename: string; contentType: string; content: string } {
  if (importType === "QUESTIONS") {
    if (format === "CSV") {
      const content = Papa.unparse(
        {
          fields: [
            "type",
            "prompt",
            "category",
            "difficulty",
            "marks",
            "option_a",
            "option_b",
            "option_c",
            "option_d",
            "correct_options",
            "marking_guidelines",
          ],
          data: [
            [
              "SINGLE_CHOICE",
              "Which HTTP status code indicates that a request requires authentication?",
              "Web Fundamentals",
              "EASY",
              "2",
              "401 Unauthorized",
              "403 Forbidden",
              "404 Not Found",
              "409 Conflict",
              "A",
              "",
            ],
            [
              "MULTIPLE_SELECT",
              "Select all properties guaranteed by ACID database transactions.",
              "Databases",
              "MEDIUM",
              "4",
              "Atomicity",
              "Consistency",
              "Eventual Consistency",
              "Durability",
              "A;B;D",
              "",
            ],
            [
              "WRITTEN_RESPONSE",
              "Explain why an online examination server must enforce attempt deadlines independently of the client browser timer.",
              "System Design",
              "HARD",
              "10",
              "",
              "",
              "",
              "",
              "",
              "Award 4 marks for clock-tampering risk, 3 marks for disconnection handling, and 3 marks for transactional finality.",
            ],
          ],
        },
        { newline: "\n" },
      );
      return {
        filename: "evalify-questions-template.csv",
        contentType: "text/csv; charset=utf-8",
        content: `${content}\n`,
      };
    }

    const jsonSample = {
      questions: [
        {
          type: "SINGLE_CHOICE",
          prompt:
            "Which HTTP status code indicates that a request requires authentication?",
          category: "Web Fundamentals",
          difficulty: "EASY",
          marks: 2,
          options: [
            { id: "A", text: "401 Unauthorized" },
            { id: "B", text: "403 Forbidden" },
            { id: "C", text: "404 Not Found" },
            { id: "D", text: "409 Conflict" },
          ],
          correctOptions: ["A"],
        },
        {
          type: "MULTIPLE_SELECT",
          prompt:
            "Select all properties guaranteed by ACID database transactions.",
          category: "Databases",
          difficulty: "MEDIUM",
          marks: 4,
          options: [
            "Atomicity",
            "Consistency",
            "Eventual Consistency",
            "Durability",
          ],
          correctOptions: ["A", "B", "D"],
        },
        {
          type: "WRITTEN_RESPONSE",
          prompt:
            "Explain why an online examination server must enforce attempt deadlines independently of the client browser timer.",
          category: "System Design",
          difficulty: "HARD",
          marks: 10,
          markingGuidelines:
            "Award 4 marks for clock-tampering risk, 3 marks for disconnection handling, and 3 marks for transactional finality.",
        },
      ],
    };
    return {
      filename: "evalify-questions-template.json",
      contentType: "application/json; charset=utf-8",
      content: `${JSON.stringify(jsonSample, null, 2)}\n`,
    };
  }

  if (format === "CSV") {
    const content = Papa.unparse(
      {
        fields: ["name", "email", "candidate_id"],
        data: [
          ["Ada Lovelace", "ada.lovelace@example.edu", ""],
          ["Alan Turing", "alan.turing@example.edu", ""],
        ],
      },
      { newline: "\n" },
    );
    return {
      filename: "evalify-candidates-template.csv",
      contentType: "text/csv; charset=utf-8",
      content: `${content}\n`,
    };
  }

  const jsonSample = {
    candidates: [
      {
        name: "Ada Lovelace",
        email: "ada.lovelace@example.edu",
      },
      {
        name: "Alan Turing",
        email: "alan.turing@example.edu",
      },
    ],
  };
  return {
    filename: "evalify-candidates-template.json",
    contentType: "application/json; charset=utf-8",
    content: `${JSON.stringify(jsonSample, null, 2)}\n`,
  };
}
