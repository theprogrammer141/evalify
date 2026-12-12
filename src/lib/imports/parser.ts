import { createHash } from "node:crypto";
import Papa from "papaparse";
import type {
  BulkImportDuplicatePolicy,
  BulkImportFormat,
  BulkImportType,
} from "@/lib/imports/types";

export const MAX_IMPORT_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_IMPORT_RECORDS = 500;

export class ImportParseError extends Error {
  constructor(
    public readonly code:
      | "file_missing"
      | "file_too_large"
      | "unsupported_format"
      | "empty_file"
      | "malformed_file"
      | "too_many_records",
    message: string,
    public readonly status: number = 400,
  ) {
    super(message);
    this.name = "ImportParseError";
  }
}

export type ParsedSourceRecord = {
  rowNumber: number;
  raw: Record<string, unknown>;
  isNonObject?: boolean;
};

export type ParsedImportFile = {
  format: BulkImportFormat;
  originalFilename: string;
  normalizedText: string;
  records: ParsedSourceRecord[];
};

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const REJECTED_EXTENSIONS = new Set([
  ".xlsx",
  ".xls",
  ".xlsm",
  ".ods",
  ".pdf",
  ".xml",
  ".zip",
  ".tsv",
  ".docx",
]);

function cleanFilenameBasename(filename: string | undefined | null): string {
  const raw = (filename ?? "").trim();
  const base = raw.split(/[\\/]/).pop() ?? "";
  return base
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function sanitizeFilename(filename: string | undefined | null): string {
  const cleaned = cleanFilenameBasename(filename);
  if (!cleaned) return "import-file";
  return cleaned.slice(0, 255);
}

export function detectImportFormat(
  filename: string,
  mimeType?: string | null,
): BulkImportFormat {
  const lowerName = filename.toLowerCase();
  const dotIndex = lowerName.lastIndexOf(".");
  const extension = dotIndex >= 0 ? lowerName.slice(dotIndex) : "";

  if (extension && REJECTED_EXTENSIONS.has(extension)) {
    throw new ImportParseError(
      "unsupported_format",
      `Unsupported file format (${extension}). Only UTF-8 CSV (.csv) and JSON (.json) files are accepted.`,
      415,
    );
  }

  if (extension === ".csv") return "CSV";
  if (extension === ".json") return "JSON";

  const normalizedMime = (mimeType ?? "").toLowerCase().split(";")[0]?.trim();
  if (!extension) {
    if (normalizedMime === "text/csv") return "CSV";
    if (normalizedMime === "application/json") return "JSON";
  }

  throw new ImportParseError(
    "unsupported_format",
    "Unsupported file format. Upload a .csv or .json file.",
    415,
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function sanitizeRecordObject(
  input: Record<string, unknown>,
): Record<string, unknown> {
  const safe: Record<string, unknown> = Object.create(null) as Record<
    string,
    unknown
  >;
  for (const [key, value] of Object.entries(input)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    safe[key] = value;
  }
  return safe;
}

function decodeUtf8Bytes(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) {
    throw new ImportParseError(
      "empty_file",
      "The uploaded file is empty. Provide a CSV or JSON file with at least one record.",
      400,
    );
  }

  if (bytes.byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new ImportParseError(
      "file_too_large",
      `The uploaded file exceeds the ${Math.round(MAX_IMPORT_FILE_BYTES / (1024 * 1024))} MB limit. Split the import into smaller files.`,
      413,
    );
  }

  // Reject ZIP/XLSX binary headers (PK\x03\x04) or null bytes
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  ) {
    throw new ImportParseError(
      "unsupported_format",
      "Binary spreadsheet or archive files are not supported. Export your data as UTF-8 CSV (.csv) or JSON (.json).",
      415,
    );
  }

  for (let index = 0; index < bytes.byteLength; index += 1) {
    if (bytes[index] === 0) {
      throw new ImportParseError(
        "unsupported_format",
        "Binary files are not supported. Upload a UTF-8 text CSV (.csv) or JSON (.json) file.",
        415,
      );
    }
  }

  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const stripped = (decoded.startsWith("\uFEFF") ? decoded.slice(1) : decoded)
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n");
    if (!stripped.trim()) {
      throw new ImportParseError(
        "empty_file",
        "The uploaded file contains no content.",
        400,
      );
    }
    return stripped;
  } catch (error) {
    if (error instanceof ImportParseError) throw error;
    throw new ImportParseError(
      "malformed_file",
      "The file could not be decoded as valid UTF-8 text.",
      400,
    );
  }
}

type CsvLineScanState = {
  line: number;
  recordStartLine: number;
  inQuotes: boolean;
  atFieldStart: boolean;
  hasNonWhitespace: boolean;
  seenHeader: boolean;
  startLines: number[];
};

function finalizeCsvRecordLine(state: CsvLineScanState) {
  if (state.hasNonWhitespace) {
    if (!state.seenHeader) {
      state.seenHeader = true;
    } else {
      state.startLines.push(state.recordStartLine);
    }
  }
  state.hasNonWhitespace = false;
  state.atFieldStart = true;
}

function advanceQuotedCsvChar(
  text: string,
  index: number,
  state: CsvLineScanState,
): number {
  const ch = text[index];
  state.hasNonWhitespace = true;
  if (ch === '"') {
    if (text[index + 1] === '"') return index + 1;
    state.inQuotes = false;
    return index;
  }
  if (ch === "\n") {
    state.line += 1;
  }
  return index;
}

function advanceUnquotedCsvChar(ch: string, state: CsvLineScanState) {
  if (ch === '"' && state.atFieldStart) {
    state.inQuotes = true;
    state.hasNonWhitespace = true;
    state.atFieldStart = false;
    return;
  }
  if (ch === "\n") {
    finalizeCsvRecordLine(state);
    state.line += 1;
    state.recordStartLine = state.line;
    return;
  }
  if (ch === ",") {
    state.hasNonWhitespace = true;
    state.atFieldStart = true;
    return;
  }
  if (ch !== " " && ch !== "\t") {
    state.hasNonWhitespace = true;
    state.atFieldStart = false;
  }
}

function computeCsvDataStartLines(text: string): number[] {
  const state: CsvLineScanState = {
    line: 1,
    recordStartLine: 1,
    inQuotes: false,
    atFieldStart: true,
    hasNonWhitespace: false,
    seenHeader: false,
    startLines: [],
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (!state.hasNonWhitespace && ch !== "\n" && ch !== " " && ch !== "\t") {
      state.recordStartLine = state.line;
    }
    if (state.inQuotes) {
      i = advanceQuotedCsvChar(text, i, state);
    } else {
      advanceUnquotedCsvChar(ch, state);
    }
  }

  finalizeCsvRecordLine(state);
  return state.startLines;
}

function parseCsvRecords(text: string): ParsedSourceRecord[] {
  const seenHeaders = new Set<string>();
  const duplicateHeaders = new Set<string>();
  const emptyHeaderIndexes: number[] = [];
  const dataStartLines = computeCsvDataStartLines(text);

  const parsed = Papa.parse<Record<string, unknown>>(text, {
    header: true,
    skipEmptyLines: "greedy",
    dynamicTyping: false,
    transformHeader: (header, index) => {
      const cleaned = header.trim();
      if (!cleaned) {
        emptyHeaderIndexes.push(index + 1);
        return `__empty_col_${index + 1}`;
      }
      const normalized = cleaned.toLowerCase();
      if (seenHeaders.has(normalized)) {
        duplicateHeaders.add(cleaned);
      } else {
        seenHeaders.add(normalized);
      }
      return cleaned;
    },
  });

  if (emptyHeaderIndexes.length > 0) {
    throw new ImportParseError(
      "malformed_file",
      `CSV header row has an empty column name at column ${emptyHeaderIndexes[0]}. Name every column header or remove trailing commas.`,
      400,
    );
  }

  if (duplicateHeaders.size > 0) {
    throw new ImportParseError(
      "malformed_file",
      `CSV contains duplicate column headers: ${Array.from(duplicateHeaders).join(", ")}. Each column header must be unique.`,
      400,
    );
  }

  const fields = parsed.meta.fields ?? [];
  if (fields.length === 0) {
    throw new ImportParseError(
      "malformed_file",
      "CSV file must include a header row naming each column.",
      400,
    );
  }

  const blockingErrors = parsed.errors.filter(
    (issue) => issue.code !== "UndetectableDelimiter",
  );
  if (blockingErrors.length > 0) {
    const first = blockingErrors[0];
    const lineInfo =
      typeof first.row === "number"
        ? ` at row ${dataStartLines[first.row] ?? first.row + 2}`
        : "";
    throw new ImportParseError(
      "malformed_file",
      `Malformed CSV${lineInfo}: ${first.message}.`,
      400,
    );
  }

  if (parsed.data.length === 0) {
    throw new ImportParseError(
      "empty_file",
      "The CSV file contains headers but no data rows.",
      400,
    );
  }

  if (parsed.data.length > MAX_IMPORT_RECORDS) {
    throw new ImportParseError(
      "too_many_records",
      `The file contains ${parsed.data.length} records, exceeding the ${MAX_IMPORT_RECORDS}-record limit per import.`,
      422,
    );
  }

  return parsed.data.map((row, index) => ({
    rowNumber: dataStartLines[index] ?? index + 2,
    raw: sanitizeRecordObject(row),
  }));
}

function parseJsonRecords(
  text: string,
  importType: BulkImportType,
): ParsedSourceRecord[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Syntax error";
    throw new ImportParseError(
      "malformed_file",
      `Malformed JSON file: ${detail}.`,
      400,
    );
  }

  let items: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (isPlainObject(parsed)) {
    const preferredKey =
      importType === "QUESTIONS" ? "questions" : "candidates";
    const candidateArray = parsed[preferredKey] ?? parsed.records;
    if (Array.isArray(candidateArray)) {
      items = candidateArray;
    } else {
      throw new ImportParseError(
        "malformed_file",
        `JSON object must contain a "${preferredKey}" array (or provide a top-level JSON array).`,
        400,
      );
    }
  } else {
    throw new ImportParseError(
      "malformed_file",
      "JSON import must be an array of records or an object containing a records array.",
      400,
    );
  }

  if (items.length === 0) {
    throw new ImportParseError(
      "empty_file",
      "The JSON file contains an empty list of records.",
      400,
    );
  }

  if (items.length > MAX_IMPORT_RECORDS) {
    throw new ImportParseError(
      "too_many_records",
      `The file contains ${items.length} records, exceeding the ${MAX_IMPORT_RECORDS}-record limit per import.`,
      422,
    );
  }

  return items.map((item, index) => {
    if (!isPlainObject(item)) {
      return {
        rowNumber: index + 1,
        raw: Object.create(null) as Record<string, unknown>,
        isNonObject: true,
      };
    }
    return {
      rowNumber: index + 1,
      raw: sanitizeRecordObject(item),
    };
  });
}

export function parseImportFile(input: {
  bytes: Uint8Array;
  filename: string;
  mimeType?: string | null;
  importType: BulkImportType;
}): ParsedImportFile {
  const cleanedBasename = cleanFilenameBasename(input.filename);
  const originalFilename = sanitizeFilename(input.filename);
  const format = detectImportFormat(
    cleanedBasename || originalFilename,
    input.mimeType,
  );
  const normalizedText = decodeUtf8Bytes(input.bytes);
  const records =
    format === "CSV"
      ? parseCsvRecords(normalizedText)
      : parseJsonRecords(normalizedText, input.importType);

  return {
    format,
    originalFilename,
    normalizedText,
    records,
  };
}

export function computeImportPayloadHash(input: {
  importType: BulkImportType;
  format: BulkImportFormat;
  examinationId: string | null;
  assignToExamination: boolean;
  duplicatePolicy: BulkImportDuplicatePolicy;
  normalizedText: string;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        importType: input.importType,
        format: input.format,
        examinationId: input.examinationId,
        assignToExamination: input.assignToExamination,
        duplicatePolicy: input.duplicatePolicy,
        content: input.normalizedText,
      }),
    )
    .digest("hex");
}
