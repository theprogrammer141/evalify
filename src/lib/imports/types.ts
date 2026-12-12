export type BulkImportType = "QUESTIONS" | "CANDIDATES";
export type BulkImportFormat = "CSV" | "JSON";
export type BulkImportOutcome =
  | "COMPLETED"
  | "COMPLETED_WITH_SKIPS"
  | "REJECTED"
  | "FAILED";
export type BulkImportDuplicatePolicy = "REJECT" | "SKIP_EXISTING";

export type ImportFieldError = {
  field: string;
  code: string;
  message: string;
  suggestion: string;
};

export type ImportRowStatus = "VALID" | "INVALID" | "DUPLICATE";

export type ImportDuplicateKind = "WITHIN_FILE" | "EXISTING_RECORD";

export type QuestionPreviewDetails = {
  kind: "QUESTIONS";
  type: string;
  prompt: string;
  category: string;
  difficulty: string;
  marks: number | null;
  optionCount: number;
  correctCount: number;
};

export type CandidatePreviewDetails = {
  kind: "CANDIDATES";
  name: string;
  email: string;
  candidateId: string | null;
  accountMatched: boolean;
  alreadyEnrolled: boolean;
};

export type ImportPreviewRow = {
  rowNumber: number;
  status: ImportRowStatus;
  duplicateKind?: ImportDuplicateKind;
  duplicateOfRow?: number;
  details: QuestionPreviewDetails | CandidatePreviewDetails;
  errors: ImportFieldError[];
};

export type BulkImportPreview = {
  importType: BulkImportType;
  format: BulkImportFormat;
  originalFilename: string;
  examinationId: string | null;
  examinationTitle: string | null;
  assignToExamination: boolean;
  duplicatePolicy: BulkImportDuplicatePolicy;
  payloadHash: string;
  previewStateHash: string;
  totalRecords: number;
  validRecords: number;
  invalidRecords: number;
  duplicateRecords: number;
  withinFileDuplicateRecords: number;
  existingDuplicateRecords: number;
  canCommit: boolean;
  blockingReasons: string[];
  rows: ImportPreviewRow[];
};

export type BulkImportJobSummary = {
  assignedToExamination: boolean;
  skippedExistingCount: number;
  withinFileDuplicateCount: number;
  errorSample: Array<{
    rowNumber: number;
    field: string;
    code?: string;
    message: string;
  }>;
  message: string;
};

export type BulkImportHistoryItem = {
  id: string;
  importType: BulkImportType;
  format: BulkImportFormat;
  duplicatePolicy: BulkImportDuplicatePolicy;
  examinationId: string | null;
  examinationTitle: string | null;
  examinerId: string;
  examinerEmail: string;
  originalFilename: string;
  totalRecords: number;
  successfulRecords: number;
  invalidRecords: number;
  duplicateRecords: number;
  outcome: BulkImportOutcome;
  summary: BulkImportJobSummary;
  createdAt: string;
};

export type BulkImportCommitResult = {
  replayed: boolean;
  committed: boolean;
  importJob: BulkImportHistoryItem;
  preview?: BulkImportPreview;
};
