"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type RefObject,
} from "react";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowRight,
  CheckCircle2,
  Copy,
  FileJson,
  FileSpreadsheet,
  FileUp,
  History,
  Layers,
  LockKeyhole,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
  XCircle,
} from "lucide-react";
import { useToast } from "@/components/feedback-provider";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Spinner } from "@/components/ui/spinner";
import type {
  BulkImportCommitResult,
  BulkImportDuplicatePolicy,
  BulkImportHistoryItem,
  BulkImportOutcome,
  BulkImportPreview,
  BulkImportType,
  CandidatePreviewDetails,
  ImportFieldError,
  ImportPreviewRow,
  ImportRowStatus,
  QuestionPreviewDetails,
} from "@/lib/imports/types";

export type ImportableExamination = {
  id: string;
  title: string;
  status: "DRAFT" | "PUBLISHED" | "COMPLETED";
  availability: "draft" | "upcoming" | "ongoing" | "completed";
  closesAt: string;
  questionCount: number;
  candidateCount: number;
};

type RowFilter = "ALL" | ImportRowStatus;

const fieldClass =
  "mt-2 min-h-11 w-full rounded-lg border border-input bg-card px-3.5 text-sm text-foreground shadow-2xs outline-none transition-all focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-ring/25";

const WORKFLOW_STAGES = [
  {
    step: "01",
    title: "Configure & stage file",
    detail: "Choose import target, duplicate rule, and CSV/JSON source.",
  },
  {
    step: "02",
    title: "Server validation ledger",
    detail: "Inspect row-by-row diagnostics, duplicates, and field fixes.",
  },
  {
    step: "03",
    title: "Atomic commit & audit",
    detail: "Revalidate under transaction lock with retry protection.",
  },
] as const;

function isExaminationMutable(exam: ImportableExamination, nowMs: number) {
  return (
    exam.status !== "COMPLETED" && new Date(exam.closesAt).getTime() > nowMs
  );
}

function isBankOnlyHistoryItem(item: BulkImportHistoryItem) {
  return (
    item.importType === "QUESTIONS" &&
    (item.examinationId === null || item.summary.assignedToExamination === false)
  );
}

function defaultRowFilter(nextPreview: BulkImportPreview): RowFilter {
  if (nextPreview.invalidRecords > 0) return "INVALID";
  if (nextPreview.duplicateRecords > 0) return "DUPLICATE";
  return "ALL";
}

function formatUtcTimestamp(value: string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value));
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatQuestionType(type: string) {
  if (type === "SINGLE_CHOICE") return "Single-answer MCQ";
  if (type === "MULTIPLE_SELECT") return "Multiple-select";
  if (type === "WRITTEN_RESPONSE") return "Written response";
  return type;
}

function pluralize(count: number, singular: string, plural: string) {
  return count === 1 ? singular : plural;
}

function outcomePresentation(outcome: BulkImportOutcome) {
  switch (outcome) {
    case "COMPLETED":
      return {
        label: "Committed",
        className: "border-success/35 bg-success/10 text-success",
      };
    case "COMPLETED_WITH_SKIPS":
      return {
        label: "Committed (skipped existing)",
        className: "border-primary/35 bg-primary/10 text-primary",
      };
    case "REJECTED":
      return {
        label: "Rejected",
        className: "border-destructive/35 bg-destructive/10 text-destructive",
      };
    case "FAILED":
      return {
        label: "Failed",
        className: "border-destructive/35 bg-destructive/10 text-destructive",
      };
  }
}

function buildCommitConfirmDescription(preview: BulkImportPreview | null) {
  if (!preview) return "";

  if (preview.importType === "QUESTIONS") {
    const noun = pluralize(preview.validRecords, "question", "questions");
    const destination =
      preview.assignToExamination && preview.examinationTitle
        ? `your question bank and assign them to "${preview.examinationTitle}"`
        : "your reusable question bank";
    const skipNote =
      preview.existingDuplicateRecords > 0
        ? ` ${preview.existingDuplicateRecords} existing ${pluralize(preview.existingDuplicateRecords, "question", "questions")} will be skipped.`
        : "";
    return `Commit ${preview.validRecords} validated ${noun} to ${destination} in a single atomic transaction?${skipNote} Existing attempt snapshots will remain untouched.`;
  }

  const noun = pluralize(preview.validRecords, "candidate", "candidates");
  const targetTitle = preview.examinationTitle ?? "the selected examination";
  const skipNote =
    preview.existingDuplicateRecords > 0
      ? ` ${preview.existingDuplicateRecords} already-enrolled ${pluralize(preview.existingDuplicateRecords, "candidate", "candidates")} will be skipped.`
      : "";
  return `Enroll ${preview.validRecords} verified ${noun} into "${targetTitle}" in a single atomic transaction?${skipNote} Enrollment grants eligibility without creating examination attempts.`;
}

function resolveDefaultExamId(input: {
  initialExaminationId: string | null;
  initialType: BulkImportType;
  mutableExaminations: ImportableExamination[];
  unavailableLinkedExamTitle: string | null;
}) {
  if (
    input.initialExaminationId &&
    input.mutableExaminations.some(
      (exam) => exam.id === input.initialExaminationId,
    )
  ) {
    return input.initialExaminationId;
  }
  if (input.unavailableLinkedExamTitle) {
    return "";
  }
  if (input.initialType === "CANDIDATES") {
    return input.mutableExaminations[0]?.id ?? "";
  }
  return "";
}

function resolvePreviewTargetLabel(preview: BulkImportPreview) {
  if (preview.importType === "CANDIDATES") {
    return `Enroll into "${preview.examinationTitle}"`;
  }
  if (preview.assignToExamination && preview.examinationTitle) {
    return `Question bank + assign to "${preview.examinationTitle}"`;
  }
  return "Question bank";
}

function isConfirmedClientRejection(status: number, body: unknown): boolean {
  return (
    status >= 400 &&
    status < 500 &&
    body !== null &&
    typeof body === "object" &&
    "error" in body &&
    typeof (body as { error?: unknown }).error === "string"
  );
}

function buildImportFormData(input: {
  selectedFile: File | null;
  importType: BulkImportType;
  examinationId: string;
  assignToExamination: boolean;
  duplicatePolicy: BulkImportDuplicatePolicy;
  idempotencyKey?: string;
  expectedPayloadHash?: string;
  expectedPreviewStateHash?: string;
}) {
  const formData = new FormData();
  if (input.selectedFile) formData.append("file", input.selectedFile);
  formData.append("importType", input.importType);
  if (input.examinationId) formData.append("examinationId", input.examinationId);
  if (input.importType === "QUESTIONS") {
    const shouldAssign =
      Boolean(input.examinationId) && input.assignToExamination;
    formData.append("assignToExamination", shouldAssign ? "true" : "false");
  }
  formData.append("duplicatePolicy", input.duplicatePolicy);
  if (input.idempotencyKey) {
    formData.append("idempotencyKey", input.idempotencyKey);
  }
  if (input.expectedPayloadHash) {
    formData.append("expectedPayloadHash", input.expectedPayloadHash);
  }
  if (input.expectedPreviewStateHash) {
    formData.append("expectedPreviewStateHash", input.expectedPreviewStateHash);
  }
  return formData;
}

function upsertHistoryItem(
  current: BulkImportHistoryItem[],
  recordedJob: BulkImportHistoryItem,
): BulkImportHistoryItem[] {
  return [
    recordedJob,
    ...current.filter((item) => item.id !== recordedJob.id),
  ];
}

async function fetchExaminationHistory(
  examinationId: string,
  signal: AbortSignal,
): Promise<{ ok: true; imports: BulkImportHistoryItem[] } | { ok: false }> {
  const response = await fetch(
    `/api/v1/examiner/imports?examinationId=${encodeURIComponent(examinationId)}`,
    { signal },
  );
  const body = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(body?.imports)) {
    return { ok: false };
  }
  return { ok: true, imports: body.imports as BulkImportHistoryItem[] };
}

type PreviewApiResponse =
  | { ok: true; preview: BulkImportPreview }
  | { ok: false; message: string };

async function requestImportPreview(
  formData: FormData,
): Promise<PreviewApiResponse> {
  try {
    const response = await fetch("/api/v1/examiner/imports/preview", {
      method: "POST",
      body: formData,
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.preview) {
      return {
        ok: false,
        message:
          body?.message ??
          "The uploaded file could not be validated. Check the file format and try again.",
      };
    }
    return { ok: true, preview: body.preview as BulkImportPreview };
  } catch {
    return {
      ok: false,
      message:
        "Could not reach the validation service. Check your connection and try again.",
    };
  }
}

type CommitApiResponse =
  | {
      ok: true;
      result: BulkImportCommitResult;
      importJob?: BulkImportHistoryItem;
    }
  | {
      ok: false;
      confirmedRejection: boolean;
      message: string;
      preview?: BulkImportPreview;
      importJob?: BulkImportHistoryItem;
    };

async function requestImportCommit(
  formData: FormData,
): Promise<CommitApiResponse> {
  try {
    const response = await fetch("/api/v1/examiner/imports/commit", {
      method: "POST",
      body: formData,
    });
    const body = await response.json().catch(() => null);
    const importJob = body?.importJob as BulkImportHistoryItem | undefined;

    if (response.ok) {
      return { ok: true, result: body as BulkImportCommitResult, importJob };
    }

    const confirmedRejection = isConfirmedClientRejection(
      response.status,
      body,
    );
    const message = confirmedRejection
      ? body?.message ||
        "The import was rejected by the server. No records were saved."
      : "The server response could not be confirmed (the import may already have been processed). Retry with the same confirmation key to recover the recorded result without creating duplicates.";

    return {
      ok: false,
      confirmedRejection,
      message,
      preview: body?.preview as BulkImportPreview | undefined,
      importJob,
    };
  } catch {
    return {
      ok: false,
      confirmedRejection: false,
      message:
        "The commit request was interrupted before confirmation arrived. Retry with the same confirmation key to recover the recorded result safely without creating duplicates.",
    };
  }
}

function getPreviewPrerequisiteError(
  selectedFile: File | null,
  importType: BulkImportType,
  examinationId: string,
): string | null {
  if (!selectedFile) {
    return "Select a .csv or .json file before running validation.";
  }
  if (importType === "CANDIDATES" && !examinationId) {
    return "Select an open or draft examination to enroll candidates into.";
  }
  return null;
}

function computeWorkflowStage(
  lastCommitResult: BulkImportCommitResult | null,
  preview: BulkImportPreview | null,
): number {
  if (lastCommitResult?.committed) return 3;
  if (preview) return 2;
  return 1;
}

function filterHistoryEntries(
  historyExamFilter: string,
  recentHistory: BulkImportHistoryItem[],
  examFilteredHistory: BulkImportHistoryItem[] | null,
): BulkImportHistoryItem[] {
  if (historyExamFilter === "ALL") return recentHistory;
  if (historyExamFilter === "BANK_ONLY") {
    return recentHistory.filter(isBankOnlyHistoryItem);
  }
  return examFilteredHistory ?? [];
}

function WorkflowStageRail({ currentStage }: { currentStage: number }) {
  return (
    <ol
      aria-label="Import workflow stages"
      className="grid gap-3 pt-2 sm:grid-cols-3"
    >
      {WORKFLOW_STAGES.map((item, idx) => {
        const stageNum = idx + 1;
        const isActive = currentStage === stageNum;
        const isComplete = currentStage > stageNum;

        let cardTone = "border-border/75 bg-card/70 text-muted-foreground";
        let badgeTone = "border-border bg-surface-muted text-muted-foreground";
        if (isComplete) {
          cardTone = "border-success/30 bg-success-subtle/35 text-foreground";
          badgeTone = "border-success/40 bg-success-subtle text-success";
        } else if (isActive) {
          cardTone = "border-primary/40 bg-card text-foreground shadow-2xs";
          badgeTone = "border-primary bg-primary text-primary-foreground";
        }

        return (
          <li
            className={`rounded-xl border p-4 transition-all ${cardTone}`}
            key={item.step}
          >
            <div className="flex items-center gap-2.5">
              <span
                className={`inline-flex h-6 min-w-7 items-center justify-center rounded-md border px-1.5 font-mono text-xs font-semibold tabular-nums ${badgeTone}`}
              >
                {isComplete ? "OK" : item.step}
              </span>
              <span className="text-sm font-semibold">{item.title}</span>
            </div>
            <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
              {item.detail}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

function FileStagingZone({
  selectedFile,
  isDragging,
  fileInputRef,
  onDraggingChange,
  onFileSelect,
}: {
  selectedFile: File | null;
  isDragging: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onDraggingChange: (dragging: boolean) => void;
  onFileSelect: (file: File | null) => void;
}) {
  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    onDraggingChange(false);
    const dropped = event.dataTransfer.files?.[0] ?? null;
    if (dropped) {
      onFileSelect(dropped);
    }
  }

  let borderClasses =
    "border-input bg-surface-muted/30 hover:border-primary/50 hover:bg-surface-muted/50";
  if (isDragging) {
    borderClasses = "border-primary bg-primary-subtle/60 scale-[1.005]";
  } else if (selectedFile) {
    borderClasses = "border-border bg-surface-muted/45";
  }

  return (
    <div>
      <span className="block text-sm font-medium text-foreground">
        Source file (.csv or .json)
      </span>
      <div
        className={`mt-2 rounded-xl border-2 border-dashed p-6 transition-all ${borderClasses}`}
        onDragLeave={() => onDraggingChange(false)}
        onDragOver={(event) => {
          event.preventDefault();
          onDraggingChange(true);
        }}
        onDrop={handleDrop}
      >
        <input
          accept=".csv,.json,text/csv,application/json"
          aria-label="Upload CSV or JSON import file"
          className="sr-only"
          id="bulk-import-file-input"
          onChange={(event) => onFileSelect(event.target.files?.[0] ?? null)}
          ref={fileInputRef}
          type="file"
        />

        {selectedFile ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3.5">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-border bg-card text-primary shadow-2xs">
                {selectedFile.name.toLowerCase().endsWith(".json") ? (
                  <FileJson aria-hidden="true" className="size-5" />
                ) : (
                  <FileSpreadsheet aria-hidden="true" className="size-5" />
                )}
              </span>
              <div className="min-w-0">
                <p className="truncate font-mono text-sm font-semibold text-foreground">
                  {selectedFile.name}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                  {formatBytes(selectedFile.size)} · Ready for server validation
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                className="min-h-10 rounded-lg border border-border bg-card px-3.5 text-xs font-semibold transition-colors hover:bg-surface-muted"
                onClick={() => fileInputRef.current?.click()}
                type="button"
              >
                Replace file
              </button>
              <button
                aria-label="Remove selected file"
                className="grid size-10 place-items-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:bg-surface-muted hover:text-foreground"
                onClick={() => {
                  if (fileInputRef.current) {
                    fileInputRef.current.value = "";
                  }
                  onFileSelect(null);
                }}
                type="button"
              >
                <X aria-hidden="true" className="size-4" />
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center py-3 text-center">
            <span className="grid size-11 place-items-center rounded-xl border border-border bg-card text-muted-foreground shadow-2xs">
              <FileUp aria-hidden="true" className="size-5" />
            </span>
            <p className="mt-3 text-sm font-medium text-foreground">
              Drop a UTF-8 CSV or JSON file here, or{" "}
              <button
                className="font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
                onClick={() => fileInputRef.current?.click()}
                type="button"
              >
                browse from disk
              </button>
            </p>
            <p className="mt-1.5 text-xs text-muted-foreground">
              Maximum 2 MB and 500 records per file. Spreadsheets (.xlsx) must
              be exported to UTF-8 CSV first.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function SchemaContractRail({ importType }: { importType: BulkImportType }) {
  return (
    <aside className="rounded-2xl border border-border bg-card p-5 shadow-2xs sm:p-6">
      <div className="flex items-center justify-between gap-2 border-b border-border pb-4">
        <div>
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-primary">
            File Contract
          </p>
          <h2 className="mt-1 font-heading text-lg font-semibold">
            {importType === "QUESTIONS"
              ? "Question format & templates"
              : "Candidate format & templates"}
          </h2>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2.5">
        <a
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border bg-surface-muted/50 px-3 text-xs font-semibold text-foreground transition-colors hover:bg-surface-muted"
          href={`/api/v1/examiner/imports/templates?type=${importType}&format=csv`}
        >
          <ArrowDownToLine
            aria-hidden="true"
            className="size-3.5 text-primary"
          />
          CSV template
        </a>
        <a
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border bg-surface-muted/50 px-3 text-xs font-semibold text-foreground transition-colors hover:bg-surface-muted"
          href={`/api/v1/examiner/imports/templates?type=${importType}&format=json`}
        >
          <ArrowDownToLine
            aria-hidden="true"
            className="size-3.5 text-primary"
          />
          JSON template
        </a>
      </div>

      {importType === "QUESTIONS" ? (
        <dl className="mt-5 divide-y divide-border border-y border-border text-xs">
          <div className="py-2.5">
            <dt className="font-mono font-semibold text-foreground">
              type <span className="text-destructive">*</span>
            </dt>
            <dd className="mt-1 text-muted-foreground">
              <code className="font-mono text-foreground">SINGLE_CHOICE</code>,{" "}
              <code className="font-mono text-foreground">MULTIPLE_SELECT</code>
              , or{" "}
              <code className="font-mono text-foreground">
                WRITTEN_RESPONSE
              </code>
            </dd>
          </div>
          <div className="py-2.5">
            <dt className="font-mono font-semibold text-foreground">
              prompt, category, marks{" "}
              <span className="text-destructive">*</span>
            </dt>
            <dd className="mt-1 text-muted-foreground">
              Non-empty question text, topic/category (max 120 chars), and
              positive integer marks (1–10000).
            </dd>
          </div>
          <div className="py-2.5">
            <dt className="font-mono font-semibold text-foreground">
              difficulty <span className="text-destructive">*</span>
            </dt>
            <dd className="mt-1 text-muted-foreground">
              <code className="font-mono text-foreground">EASY</code>,{" "}
              <code className="font-mono text-foreground">MEDIUM</code>, or{" "}
              <code className="font-mono text-foreground">HARD</code>
            </dd>
          </div>
          <div className="py-2.5">
            <dt className="font-mono font-semibold text-foreground">
              option_a..option_j / options
            </dt>
            <dd className="mt-1 text-muted-foreground">
              Required for objective types (2–10 distinct options). Must be
              blank for <code className="font-mono">WRITTEN_RESPONSE</code>.
            </dd>
          </div>
          <div className="py-2.5">
            <dt className="font-mono font-semibold text-foreground">
              correct_options / correctOptions
            </dt>
            <dd className="mt-1 text-muted-foreground">
              Option letters (e.g. <code className="font-mono">A</code> or{" "}
              <code className="font-mono">A;B;D</code>) or exact option text.
              Single-answer requires 1; multiple-select requires 1+.
            </dd>
          </div>
          <div className="py-2.5">
            <dt className="font-mono font-semibold text-foreground">
              marking_guidelines
            </dt>
            <dd className="mt-1 text-muted-foreground">
              Optional grading rubric for written responses.
            </dd>
          </div>
        </dl>
      ) : (
        <dl className="mt-5 divide-y divide-border border-y border-border text-xs">
          <div className="py-2.5">
            <dt className="font-mono font-semibold text-foreground">
              email <span className="text-destructive">*</span>
            </dt>
            <dd className="mt-1 text-muted-foreground">
              Valid email matching an existing{" "}
              <code className="font-mono text-foreground">CANDIDATE</code>{" "}
              account.
            </dd>
          </div>
          <div className="py-2.5">
            <dt className="font-mono font-semibold text-foreground">name</dt>
            <dd className="mt-1 text-muted-foreground">
              Optional candidate display name shown during preview review.
            </dd>
          </div>
          <div className="py-2.5">
            <dt className="font-mono font-semibold text-foreground">
              candidate_id
            </dt>
            <dd className="mt-1 text-muted-foreground">
              Optional account UUID; if supplied, must match the candidate
              account for that email.
            </dd>
          </div>
          <div className="py-2.5">
            <dt className="font-mono font-semibold text-foreground">
              Security rules
            </dt>
            <dd className="mt-1 text-muted-foreground">
              Never include passwords in import files. Account creation is
              administrator-only, and enrollment never creates examination
              attempts.
            </dd>
          </div>
        </dl>
      )}

      <p className="mt-4 text-xs leading-5 text-muted-foreground">
        Uploaded files are parsed in memory for validation and audit counts
        only; raw files are not stored permanently.
      </p>
    </aside>
  );
}

function CommitSuccessBanner({
  result,
  onReset,
}: {
  result: BulkImportCommitResult;
  onReset: () => void;
}) {
  const showExamLink =
    !isBankOnlyHistoryItem(result.importJob) &&
    Boolean(result.importJob.examinationId);

  return (
    <section
      aria-live="polite"
      className="rounded-2xl border border-success/35 bg-success-subtle p-6 shadow-2xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <CheckCircle2
            aria-hidden="true"
            className="mt-0.5 size-5 shrink-0 text-success"
          />
          <div>
            <p className="font-mono text-xs font-semibold uppercase tracking-wider text-success">
              {result.replayed
                ? "Idempotent replay confirmed"
                : "Transaction committed"}
            </p>
            <h2 className="mt-1 font-heading text-xl font-semibold text-foreground">
              {result.importJob.summary.message}
            </h2>
            <p className="mt-1.5 text-sm text-muted-foreground tabular-nums">
              {result.importJob.successfulRecords} committed ·{" "}
              {result.importJob.duplicateRecords} duplicate ·{" "}
              {result.importJob.invalidRecords} invalid · Recorded at{" "}
              {formatUtcTimestamp(result.importJob.createdAt)} UTC
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {showExamLink ? (
            <Link
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted"
              href={`/examiner/examinations/${result.importJob.examinationId}`}
            >
              Open examination
            </Link>
          ) : (
            <Link
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-surface-muted"
              href="/examiner/questions"
            >
              Open question bank
            </Link>
          )}
          <button
            className="min-h-10 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow-xs transition-all hover:bg-primary-hover active:scale-[0.985]"
            onClick={onReset}
            type="button"
          >
            Start another import
          </button>
        </div>
      </div>
    </section>
  );
}

function PreviewRowStatusBadge({ row }: { row: ImportPreviewRow }) {
  if (row.status === "VALID") {
    return (
      <span className="inline-flex items-center gap-1.5 border border-success/35 bg-success/10 px-2 py-0.5 text-xs font-semibold text-success">
        <CheckCircle2 aria-hidden="true" className="size-3" />
        Valid
      </span>
    );
  }
  if (row.status === "INVALID") {
    return (
      <span className="inline-flex items-center gap-1.5 border border-destructive/35 bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">
        <XCircle aria-hidden="true" className="size-3" />
        Invalid
      </span>
    );
  }
  const duplicateLabel =
    row.duplicateKind === "WITHIN_FILE"
      ? `Duplicate (row #${row.duplicateOfRow})`
      : "Already exists";
  return (
    <span className="inline-flex items-center gap-1.5 border border-warning/40 bg-warning/10 px-2 py-0.5 text-xs font-semibold text-warning">
      <Copy aria-hidden="true" className="size-3" />
      {duplicateLabel}
    </span>
  );
}

function QuestionSummaryCell({ details }: { details: QuestionPreviewDetails }) {
  const marksLabel =
    details.marks === null
      ? "No marks"
      : `${details.marks} ${pluralize(details.marks, "mark", "marks")}`;
  const optionSuffix =
    details.type === "WRITTEN_RESPONSE"
      ? ""
      : ` · ${details.optionCount} options (${details.correctCount} correct)`;

  return (
    <div className="space-y-1">
      <p className="line-clamp-2 font-medium text-foreground">
        {details.prompt || (
          <span className="italic text-muted-foreground">
            (Empty question text)
          </span>
        )}
      </p>
      <p className="text-xs text-muted-foreground tabular-nums">
        {formatQuestionType(details.type)} · {details.category || "No category"}{" "}
        · {details.difficulty} · {marksLabel}
        {optionSuffix}
      </p>
    </div>
  );
}

function CandidateSummaryCell({
  details,
}: {
  details: CandidatePreviewDetails;
}) {
  return (
    <div className="space-y-1">
      <p className="font-medium text-foreground">
        {details.email || (
          <span className="italic text-muted-foreground">(Missing email)</span>
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        {details.name ? `${details.name} · ` : ""}
        {details.accountMatched
          ? "Matched existing candidate account"
          : "Account not matched"}
        {details.candidateId ? (
          <span className="ml-1.5 font-mono text-[11px]">
            ({details.candidateId.slice(0, 8)}…)
          </span>
        ) : null}
      </p>
    </div>
  );
}

function RowDiagnosticsCell({ errors }: { errors: ImportFieldError[] }) {
  if (errors.length === 0) {
    return (
      <span className="text-xs text-muted-foreground">Passed all checks</span>
    );
  }
  return (
    <ul className="space-y-2">
      {errors.map((issue, idx) => (
        <li className="text-xs" key={`${issue.field}-${idx}`}>
          <div className="flex flex-wrap items-baseline gap-1.5">
            <code className="border border-border bg-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">
              {issue.field}
            </code>
            <span className="font-medium text-foreground">{issue.message}</span>
          </div>
          <p className="mt-0.5 text-muted-foreground">
            Fix: {issue.suggestion}
          </p>
        </li>
      ))}
    </ul>
  );
}

function PreviewRowItem({ row }: { row: ImportPreviewRow }) {
  let rowBg = "bg-surface";
  if (row.status === "INVALID") {
    rowBg = "bg-destructive/[0.025]";
  } else if (row.status === "DUPLICATE") {
    rowBg = "bg-warning/[0.03]";
  }

  return (
    <tr className={rowBg}>
      <td className="px-4 py-3.5 align-top font-mono text-xs font-semibold text-muted-foreground tabular-nums">
        #{String(row.rowNumber).padStart(3, "0")}
      </td>
      <td className="px-4 py-3.5 align-top">
        <PreviewRowStatusBadge row={row} />
      </td>
      <td className="px-4 py-3.5 align-top">
        {row.details.kind === "QUESTIONS" ? (
          <QuestionSummaryCell details={row.details} />
        ) : (
          <CandidateSummaryCell details={row.details} />
        )}
      </td>
      <td className="px-4 py-3.5 align-top">
        <RowDiagnosticsCell errors={row.errors} />
      </td>
    </tr>
  );
}

function ValidationPreviewLedger({
  preview,
  rowFilter,
  filteredRows,
  canConfirmCommit,
  unknownCommitOutcome,
  onRowFilterChange,
  onOpenConfirm,
}: {
  preview: BulkImportPreview;
  rowFilter: RowFilter;
  filteredRows: ImportPreviewRow[];
  canConfirmCommit: boolean;
  unknownCommitOutcome: boolean;
  onRowFilterChange: (next: RowFilter) => void;
  onOpenConfirm: () => void;
}) {
  const tabs: Array<{ id: RowFilter; label: string; count: number }> = [
    { id: "ALL", label: "All rows", count: preview.totalRecords },
    { id: "VALID", label: "Valid", count: preview.validRecords },
    { id: "INVALID", label: "Invalid", count: preview.invalidRecords },
    { id: "DUPLICATE", label: "Duplicates", count: preview.duplicateRecords },
  ];

  return (
    <section
      aria-labelledby="validation-ledger-heading"
      className="space-y-6 rounded-2xl border border-border bg-card p-5 shadow-2xs sm:p-8"
    >
      <div className="flex flex-wrap items-start justify-between gap-5">
        <div>
          <p className="font-mono text-xs font-semibold uppercase tracking-wider text-primary">
            Stage 02 · Server validation preview (not yet saved)
          </p>
          <h2
            className="mt-1.5 font-heading text-2xl font-semibold sm:text-3xl"
            id="validation-ledger-heading"
          >
            {preview.originalFilename}
          </h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {preview.format} · {resolvePreviewTargetLabel(preview)} ·
            Fingerprint{" "}
            <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
              {preview.payloadHash.slice(0, 12)}
            </code>
          </p>
        </div>

        <button
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-6 text-sm font-medium text-primary-foreground shadow-xs transition-all hover:bg-primary-hover active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-45"
          disabled={!canConfirmCommit}
          onClick={onOpenConfirm}
          type="button"
        >
          <ShieldCheck aria-hidden="true" className="size-4" />
          {unknownCommitOutcome
            ? "Retry commit with same key"
            : "Confirm & commit import"}
        </button>
      </div>

      <dl className="grid grid-cols-2 border-y border-border sm:grid-cols-4 sm:divide-x sm:divide-border">
        <div className="py-4 sm:px-5 first:sm:pl-0">
          <dt className="text-xs font-medium text-muted-foreground">
            Total records
          </dt>
          <dd className="mt-1.5 font-heading text-3xl font-semibold tabular-nums">
            {preview.totalRecords}
          </dd>
        </div>
        <div className="py-4 sm:px-5">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-success">
            <CheckCircle2 aria-hidden="true" className="size-3.5" />
            Valid records
          </dt>
          <dd className="mt-1.5 font-heading text-3xl font-semibold text-success tabular-nums">
            {preview.validRecords}
          </dd>
        </div>
        <div className="py-4 sm:px-5">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-destructive">
            <XCircle aria-hidden="true" className="size-3.5" />
            Invalid records
          </dt>
          <dd className="mt-1.5 font-heading text-3xl font-semibold text-destructive tabular-nums">
            {preview.invalidRecords}
          </dd>
        </div>
        <div className="py-4 sm:px-5">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-warning">
            <Copy aria-hidden="true" className="size-3.5" />
            Duplicate records
          </dt>
          <dd className="mt-1.5 font-heading text-3xl font-semibold text-warning tabular-nums">
            {preview.duplicateRecords}
          </dd>
          {preview.duplicateRecords > 0 ? (
            <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
              {preview.withinFileDuplicateRecords} in file ·{" "}
              {preview.existingDuplicateRecords} already exist
            </p>
          ) : null}
        </div>
      </dl>

      {preview.canCommit ? (
        <div className="flex items-start gap-3 rounded-xl border border-success/30 bg-success-subtle px-4 py-3.5 text-sm">
          <CheckCircle2
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-success"
          />
          <div>
            <p className="font-semibold text-foreground">
              Ready for atomic commit ({preview.validRecords}{" "}
              {pluralize(preview.validRecords, "record", "records")}).
            </p>
            <p className="mt-0.5 text-muted-foreground">
              Nothing has been written yet. Confirming will revalidate this file
              on the server and save all valid records together inside a single
              database transaction.
              {preview.existingDuplicateRecords > 0
                ? ` ${preview.existingDuplicateRecords} already-existing ${pluralize(preview.existingDuplicateRecords, "record", "records")} will be skipped per your selected duplicate policy.`
                : ""}
            </p>
          </div>
        </div>
      ) : (
        <div
          className="rounded-xl border border-destructive/30 bg-destructive-subtle px-4 py-3.5 text-sm"
          role="alert"
        >
          <div className="flex items-center gap-2 font-semibold text-destructive">
            <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
            Import blocked — correct the file and re-upload
          </div>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-foreground/85">
            {preview.blockingReasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          aria-label="Filter preview rows"
          className="flex flex-wrap gap-2"
          role="tablist"
        >
          {tabs.map((tab) => (
            <button
              aria-selected={rowFilter === tab.id}
              className={`min-h-9 rounded-lg border px-3 text-xs font-semibold tabular-nums transition-all ${
                rowFilter === tab.id
                  ? "border-foreground bg-foreground text-background shadow-2xs"
                  : "border-border bg-card text-muted-foreground hover:bg-surface-muted hover:text-foreground"
              }`}
              key={tab.id}
              onClick={() => onRowFilterChange(tab.id)}
              role="tab"
              type="button"
            >
              {tab.label} ({tab.count})
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[44rem] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/50 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <th className="w-24 px-4 py-3 font-mono">Row</th>
              <th className="w-40 px-4 py-3">Status</th>
              <th className="px-4 py-3">
                {preview.importType === "QUESTIONS"
                  ? "Question summary"
                  : "Candidate record"}
              </th>
              <th className="px-4 py-3">Validation diagnostics</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filteredRows.length === 0 ? (
              <tr>
                <td
                  className="px-4 py-8 text-center text-sm text-muted-foreground"
                  colSpan={4}
                >
                  No rows match this filter.
                </td>
              </tr>
            ) : (
              filteredRows.map((row) => (
                <PreviewRowItem key={row.rowNumber} row={row} />
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ImportHistoryLedger({
  examinations,
  recentCount,
  historyExamFilter,
  historyError,
  historyLoading,
  filteredHistory,
  onFilterChange,
}: {
  examinations: ImportableExamination[];
  recentCount: number;
  historyExamFilter: string;
  historyError: string;
  historyLoading: boolean;
  filteredHistory: BulkImportHistoryItem[];
  onFilterChange: (nextFilter: string) => void;
}) {
  let bodyContent = (
    <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-2xs">
      <table className="w-full min-w-[52rem] border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-border bg-muted/50 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <th className="px-4 py-3">Timestamp (UTC)</th>
            <th className="px-4 py-3">Import &amp; File</th>
            <th className="px-4 py-3">Target</th>
            <th className="px-4 py-3">Initiated by</th>
            <th className="px-4 py-3 text-right">Records (OK / Bad / Dup)</th>
            <th className="px-4 py-3">Outcome</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {filteredHistory.map((item) => {
            const badge = outcomePresentation(item.outcome);
            const bankOnly = isBankOnlyHistoryItem(item);
            return (
              <tr className="align-top hover:bg-muted/20" key={item.id}>
                <td className="whitespace-nowrap px-4 py-3.5 text-xs text-muted-foreground tabular-nums">
                  {formatUtcTimestamp(item.createdAt)}
                </td>
                <td className="px-4 py-3.5">
                  <div className="flex items-center gap-2">
                    <span className="border border-border bg-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold">
                      {item.importType}
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {item.format}
                    </span>
                  </div>
                  <p className="mt-1 max-w-64 truncate font-mono text-xs text-foreground">
                    {item.originalFilename}
                  </p>
                  {item.summary.message ? (
                    <p className="mt-1 max-w-80 text-xs text-muted-foreground">
                      {item.summary.message}
                    </p>
                  ) : null}
                </td>
                <td className="px-4 py-3.5 text-xs">
                  {!bankOnly && item.examinationId && item.examinationTitle ? (
                    <Link
                      className="font-medium text-foreground underline-offset-4 hover:text-primary hover:underline"
                      href={`/examiner/examinations/${item.examinationId}`}
                    >
                      {item.examinationTitle}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">Question bank</span>
                  )}
                </td>
                <td className="px-4 py-3.5 text-xs text-muted-foreground">
                  {item.examinerEmail}
                </td>
                <td className="whitespace-nowrap px-4 py-3.5 text-right font-mono text-xs tabular-nums">
                  <span className="font-semibold text-foreground">
                    {item.totalRecords}
                  </span>{" "}
                  <span className="text-muted-foreground">(</span>
                  <span className="text-success">{item.successfulRecords}</span>
                  <span className="text-muted-foreground"> / </span>
                  <span className="text-destructive">
                    {item.invalidRecords}
                  </span>
                  <span className="text-muted-foreground"> / </span>
                  <span className="text-warning">{item.duplicateRecords}</span>
                  <span className="text-muted-foreground">)</span>
                </td>
                <td className="px-4 py-3.5">
                  <span
                    className={`inline-flex border px-2 py-0.5 text-xs font-semibold ${badge.className}`}
                  >
                    {badge.label}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  if (historyError) {
    bodyContent = (
      <div
        className="rounded-xl border border-destructive/30 bg-destructive-subtle px-4 py-3.5 text-sm text-destructive"
        role="alert"
      >
        {historyError}
      </div>
    );
  } else if (historyLoading) {
    bodyContent = (
      <div className="rounded-2xl border border-border bg-card px-6 py-10 text-center">
        <Spinner label="Loading examination import history" />
      </div>
    );
  } else if (filteredHistory.length === 0) {
    bodyContent = (
      <div className="rounded-2xl border border-dashed border-border bg-card/70 px-6 py-10 text-center">
        <p className="text-sm font-medium text-foreground">
          No bulk imports recorded yet
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Committed and rejected import attempts will appear here with full
          record counts and timestamps.
        </p>
      </div>
    );
  }

  return (
    <section aria-labelledby="import-history-heading" className="space-y-5">
      <div className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-muted-foreground">
            <History aria-hidden="true" className="size-4" />
            <span className="font-mono text-xs font-semibold uppercase tracking-wider">
              Audit trail
            </span>
          </div>
          <h2
            className="mt-1.5 font-heading text-2xl sm:text-3xl"
            id="import-history-heading"
          >
            Import history
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Records are scoped strictly to your account and authorized
            examinations. Raw files are not retained.
          </p>
        </div>
        <label className="block text-xs font-medium text-muted-foreground sm:w-72">
          <span>Filter by target</span>
          <select
            className={`${fieldClass} mt-1 min-h-10 text-xs`}
            onChange={(event) => onFilterChange(event.target.value)}
            value={historyExamFilter}
          >
            <option value="ALL">All recent imports ({recentCount})</option>
            <option value="BANK_ONLY">Question bank only</option>
            {examinations.map((exam) => (
              <option key={exam.id} value={exam.id}>
                {exam.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      {bodyContent}
    </section>
  );
}

function TargetExaminationSelect({
  importType,
  examinationId,
  mutableExaminations,
  selectedExamination,
  onChange,
}: {
  importType: BulkImportType;
  examinationId: string;
  mutableExaminations: ImportableExamination[];
  selectedExamination: ImportableExamination | null;
  onChange: (nextId: string) => void;
}) {
  let placeholderOption = null;
  if (importType === "QUESTIONS") {
    placeholderOption = (
      <option value="">Question bank only (do not assign yet)</option>
    );
  } else if (mutableExaminations.length === 0) {
    placeholderOption = (
      <option value="">No open or draft examinations available</option>
    );
  } else if (!examinationId) {
    placeholderOption = <option value="">Select an examination...</option>;
  }

  return (
    <label className="block text-sm font-medium">
      <span>
        {importType === "CANDIDATES"
          ? "Target examination (required)"
          : "Target examination (optional)"}
      </span>
      <select
        className={fieldClass}
        onChange={(event) => onChange(event.target.value)}
        required={importType === "CANDIDATES"}
        value={examinationId}
      >
        {placeholderOption}
        {mutableExaminations.map((exam) => (
          <option key={exam.id} value={exam.id}>
            {exam.title} ({exam.availability})
          </option>
        ))}
      </select>
      {importType === "CANDIDATES" && mutableExaminations.length === 0 ? (
        <span className="mt-1.5 block text-xs text-destructive">
          Create a draft or upcoming examination before importing candidates.
        </span>
      ) : null}
      {selectedExamination ? (
        <span className="mt-1.5 block text-xs text-muted-foreground tabular-nums">
          Currently {selectedExamination.questionCount} questions ·{" "}
          {selectedExamination.candidateCount} enrolled candidates
        </span>
      ) : null}
    </label>
  );
}

type HistorySetters = {
  setExamFilteredHistory: (items: BulkImportHistoryItem[] | null) => void;
  setHistoryLoading: (loading: boolean) => void;
  setHistoryError: (message: string) => void;
};

function startExaminationHistoryLoad(input: {
  nextFilter: string;
  requestRevision: number;
  revisionRef: RefObject<number>;
  abortRef: RefObject<AbortController | null>;
  setters: HistorySetters;
}) {
  const { nextFilter, requestRevision, revisionRef, abortRef, setters } = input;
  abortRef.current?.abort();
  abortRef.current = null;

  if (nextFilter === "ALL" || nextFilter === "BANK_ONLY") {
    setters.setExamFilteredHistory(null);
    setters.setHistoryLoading(false);
    setters.setHistoryError("");
    return;
  }

  const controller = new AbortController();
  abortRef.current = controller;
  setters.setHistoryLoading(true);
  setters.setHistoryError("");

  fetchExaminationHistory(nextFilter, controller.signal)
    .then((res) => {
      if (revisionRef.current !== requestRevision) return;
      setters.setExamFilteredHistory(res.ok ? res.imports : []);
      setters.setHistoryError(
        res.ok ? "" : "Could not load history for this examination.",
      );
    })
    .catch((error: unknown) => {
      const isAbort =
        error instanceof DOMException && error.name === "AbortError";
      if (isAbort || revisionRef.current !== requestRevision) return;
      setters.setHistoryError("Could not load history for this examination.");
    })
    .finally(() => {
      if (revisionRef.current === requestRevision) {
        setters.setHistoryLoading(false);
      }
    });
}

function useImportHistory(initialHistory: BulkImportHistoryItem[]) {
  const historyFetchRevisionRef = useRef(0);
  const historyAbortRef = useRef<AbortController | null>(null);
  const [recentHistory, setRecentHistory] =
    useState<BulkImportHistoryItem[]>(initialHistory);
  const [examFilteredHistory, setExamFilteredHistory] = useState<
    BulkImportHistoryItem[] | null
  >(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [historyExamFilter, setHistoryExamFilter] = useState<string>("ALL");

  const filteredHistory = useMemo(
    () =>
      filterHistoryEntries(
        historyExamFilter,
        recentHistory,
        examFilteredHistory,
      ),
    [recentHistory, examFilteredHistory, historyExamFilter],
  );

  function handleHistoryFilterChange(nextFilter: string) {
    setHistoryExamFilter(nextFilter);
    historyFetchRevisionRef.current += 1;
    startExaminationHistoryLoad({
      nextFilter,
      requestRevision: historyFetchRevisionRef.current,
      revisionRef: historyFetchRevisionRef,
      abortRef: historyAbortRef,
      setters: {
        setExamFilteredHistory,
        setHistoryLoading,
        setHistoryError,
      },
    });
  }

  function recordJobInHistory(recordedJob: BulkImportHistoryItem) {
    setRecentHistory((current) => upsertHistoryItem(current, recordedJob));
    if (recordedJob.examinationId === historyExamFilter) {
      setExamFilteredHistory((current) =>
        upsertHistoryItem(current ?? [], recordedJob),
      );
    }
  }

  return {
    recentCount: recentHistory.length,
    historyExamFilter,
    historyError,
    historyLoading,
    filteredHistory,
    handleHistoryFilterChange,
    recordJobInHistory,
  };
}

async function runImportPreviewWorkflow(input: {
  selectedFile: File | null;
  importType: BulkImportType;
  examinationId: string;
  assignToExamination: boolean;
  duplicatePolicy: BulkImportDuplicatePolicy;
  unknownCommitOutcome: boolean;
  idempotencyKey: string | null;
  revisionRef: RefObject<number>;
  setErrorMessage: (msg: string) => void;
  setLastCommitResult: (res: BulkImportCommitResult | null) => void;
  setConfirmOpen: (open: boolean) => void;
  setPreviewPending: (pending: boolean) => void;
  setPreview: (preview: BulkImportPreview | null) => void;
  setIdempotencyKey: (key: string | null) => void;
  setRowFilter: (filter: RowFilter) => void;
}) {
  input.setErrorMessage("");
  input.setLastCommitResult(null);
  input.setConfirmOpen(false);

  const prereqError = getPreviewPrerequisiteError(
    input.selectedFile,
    input.importType,
    input.examinationId,
  );
  if (prereqError) {
    input.setErrorMessage(prereqError);
    return;
  }

  const requestRevision = input.revisionRef.current;
  const preservePendingKey =
    input.unknownCommitOutcome && Boolean(input.idempotencyKey);
  input.setPreviewPending(true);

  const outcome = await requestImportPreview(
    buildImportFormData({
      selectedFile: input.selectedFile,
      importType: input.importType,
      examinationId: input.examinationId,
      assignToExamination: input.assignToExamination,
      duplicatePolicy: input.duplicatePolicy,
    }),
  );
  if (input.revisionRef.current !== requestRevision) return;

  input.setPreviewPending(false);
  if (!outcome.ok) {
    input.setPreview(null);
    if (!preservePendingKey) input.setIdempotencyKey(null);
    input.setErrorMessage(outcome.message);
    return;
  }

  input.setPreview(outcome.preview);
  if (!preservePendingKey) input.setIdempotencyKey(crypto.randomUUID());
  input.setRowFilter(defaultRowFilter(outcome.preview));
}

async function runImportCommitWorkflow(input: {
  canConfirmCommit: boolean;
  preview: BulkImportPreview | null;
  idempotencyKey: string | null;
  selectedFile: File | null;
  importType: BulkImportType;
  examinationId: string;
  assignToExamination: boolean;
  duplicatePolicy: BulkImportDuplicatePolicy;
  revisionRef: RefObject<number>;
  setCommitPending: (pending: boolean) => void;
  setErrorMessage: (msg: string) => void;
  setConfirmOpen: (open: boolean) => void;
  setPreview: (preview: BulkImportPreview | null) => void;
  setRowFilter: (filter: RowFilter) => void;
  setUnknownCommitOutcome: (unknown: boolean) => void;
  setLastCommitResult: (res: BulkImportCommitResult | null) => void;
  recordJobInHistory: (job: BulkImportHistoryItem) => void;
  onCommitted: (result: BulkImportCommitResult) => void;
}) {
  if (!input.canConfirmCommit || !input.preview || !input.idempotencyKey) {
    return;
  }
  const requestRevision = input.revisionRef.current;
  input.setCommitPending(true);
  input.setErrorMessage("");

  const outcome = await requestImportCommit(
    buildImportFormData({
      selectedFile: input.selectedFile,
      importType: input.importType,
      examinationId: input.examinationId,
      assignToExamination: input.assignToExamination,
      duplicatePolicy: input.duplicatePolicy,
      idempotencyKey: input.idempotencyKey,
      expectedPayloadHash: input.preview.payloadHash,
      expectedPreviewStateHash: input.preview.previewStateHash,
    }),
  );
  if (input.revisionRef.current !== requestRevision) return;

  input.setCommitPending(false);
  if (outcome.importJob) input.recordJobInHistory(outcome.importJob);

  if (!outcome.ok) {
    input.setConfirmOpen(false);
    if (outcome.preview) {
      input.setPreview(outcome.preview);
      input.setRowFilter(defaultRowFilter(outcome.preview));
    }
    input.setUnknownCommitOutcome(!outcome.confirmedRejection);
    input.setErrorMessage(outcome.message);
    return;
  }

  input.setUnknownCommitOutcome(false);
  input.setLastCommitResult(outcome.result);
  input.setConfirmOpen(false);
  input.onCommitted(outcome.result);
}

function StagingWorkbenchCard({
  importType,
  examinationId,
  assignToExamination,
  duplicatePolicy,
  linkedExamWarning,
  mutableExaminations,
  selectedExamination,
  selectedFile,
  isDragging,
  fileInputRef,
  errorMessage,
  previewPending,
  onSwitchImportType,
  onExaminationChange,
  onAssignChange,
  onDuplicatePolicyChange,
  onDraggingChange,
  onFileSelect,
  onSubmit,
}: {
  importType: BulkImportType;
  examinationId: string;
  assignToExamination: boolean;
  duplicatePolicy: BulkImportDuplicatePolicy;
  linkedExamWarning: string | null;
  mutableExaminations: ImportableExamination[];
  selectedExamination: ImportableExamination | null;
  selectedFile: File | null;
  isDragging: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  errorMessage: string;
  previewPending: boolean;
  onSwitchImportType: (next: BulkImportType) => void;
  onExaminationChange: (nextId: string) => void;
  onAssignChange: (next: boolean) => void;
  onDuplicatePolicyChange: (next: BulkImportDuplicatePolicy) => void;
  onDraggingChange: (dragging: boolean) => void;
  onFileSelect: (file: File | null) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const isQuestions = importType === "QUESTIONS";
  const submitDisabled =
    previewPending || !selectedFile || (!isQuestions && !examinationId);

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-2xs">
      <div
        aria-label="Import type"
        className="grid grid-cols-2 border-b border-border bg-surface-muted/40"
        role="tablist"
      >
        <button
          aria-selected={isQuestions}
          className={`flex min-h-14 items-center justify-center gap-2.5 border-b-2 px-4 text-sm font-semibold transition-colors ${
            isQuestions
              ? "border-primary bg-card text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
          onClick={() => onSwitchImportType("QUESTIONS")}
          role="tab"
          type="button"
        >
          <Layers aria-hidden="true" className="size-4" />
          Question bank import
        </button>
        <button
          aria-selected={!isQuestions}
          className={`flex min-h-14 items-center justify-center gap-2.5 border-b-2 border-l border-l-border px-4 text-sm font-semibold transition-colors ${
            isQuestions
              ? "border-b-transparent text-muted-foreground hover:text-foreground"
              : "border-b-primary bg-card text-foreground"
          }`}
          onClick={() => onSwitchImportType("CANDIDATES")}
          role="tab"
          type="button"
        >
          <Users aria-hidden="true" className="size-4" />
          Candidate enrollment import
        </button>
      </div>

      <form className="space-y-6 p-5 sm:p-7" onSubmit={onSubmit}>
        {linkedExamWarning ? (
          <output className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning-subtle px-4 py-3 text-sm text-foreground">
            <AlertTriangle
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-warning"
            />
            <span>{linkedExamWarning}</span>
          </output>
        ) : null}

        <div className="grid gap-5 sm:grid-cols-2">
          <TargetExaminationSelect
            examinationId={examinationId}
            importType={importType}
            mutableExaminations={mutableExaminations}
            onChange={onExaminationChange}
            selectedExamination={selectedExamination}
          />

          <label className="block text-sm font-medium">
            <span>Existing record handling</span>
            <select
              className={fieldClass}
              onChange={(event) =>
                onDuplicatePolicyChange(
                  event.target.value === "SKIP_EXISTING"
                    ? "SKIP_EXISTING"
                    : "REJECT",
                )
              }
              value={duplicatePolicy}
            >
              <option value="REJECT">
                Reject file if any existing duplicate is found (strict)
              </option>
              <option value="SKIP_EXISTING">
                Skip already-existing records and import only new rows
              </option>
            </select>
            <span className="mt-1.5 block text-xs text-muted-foreground">
              Duplicate rows inside the same uploaded file are always blocked
              until removed.
            </span>
          </label>
        </div>

        {isQuestions && examinationId ? (
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface-muted/40 px-4 py-3 text-sm">
            <input
              checked={assignToExamination}
              className="mt-0.5 size-4 accent-primary"
              onChange={(event) => onAssignChange(event.target.checked)}
              type="checkbox"
            />
            <span>
              <span className="font-medium text-foreground">
                Assign imported questions to &ldquo;
                {selectedExamination?.title}&rdquo;
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                Questions are saved to your question bank and appended to this
                examination in the same transaction. Active or completed attempt
                snapshots are never modified.
              </span>
            </span>
          </label>
        ) : null}

        <FileStagingZone
          fileInputRef={fileInputRef}
          isDragging={isDragging}
          onDraggingChange={onDraggingChange}
          onFileSelect={onFileSelect}
          selectedFile={selectedFile}
        />

        {errorMessage ? (
          <div
            className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive-subtle px-4 py-3 text-sm text-destructive"
            role="alert"
          >
            <ShieldAlert
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0"
            />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-5">
          <p className="text-xs text-muted-foreground">
            Preview runs full server-side validation without writing to the
            database.
          </p>
          <button
            className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-6 text-sm font-medium text-primary-foreground shadow-xs transition-all hover:bg-primary-hover active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
            disabled={submitDisabled}
            type="submit"
          >
            {previewPending ? (
              <Spinner label="Validating file" />
            ) : (
              <>
                Validate &amp; preview
                <ArrowRight aria-hidden="true" className="size-4" />
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}

function getCommitToastMessage(result: BulkImportCommitResult): string {
  if (result.replayed) {
    return "This import was already committed; duplicate writes were prevented.";
  }
  return result.importJob.summary.message || "Bulk import committed.";
}

export function BulkImportWorkspace({
  examinations,
  initialHistory,
  initialExaminationId,
  initialType,
  unavailableLinkedExamTitle = null,
}: {
  examinations: ImportableExamination[];
  initialHistory: BulkImportHistoryItem[];
  initialExaminationId: string | null;
  initialType: BulkImportType;
  unavailableLinkedExamTitle?: string | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stagingRevisionRef = useRef(0);

  const [mountedNowMs] = useState(() => Date.now());
  const mutableExaminations = useMemo(
    () =>
      examinations.filter((exam) => isExaminationMutable(exam, mountedNowMs)),
    [examinations, mountedNowMs],
  );

  const defaultExamId = useMemo(
    () =>
      resolveDefaultExamId({
        initialExaminationId,
        initialType,
        mutableExaminations,
        unavailableLinkedExamTitle,
      }),
    [
      initialExaminationId,
      initialType,
      mutableExaminations,
      unavailableLinkedExamTitle,
    ],
  );

  const [importType, setImportType] = useState<BulkImportType>(initialType);
  const [examinationId, setExaminationId] = useState<string>(defaultExamId);
  const [linkedExamWarning, setLinkedExamWarning] = useState<string | null>(
    unavailableLinkedExamTitle
      ? `"${unavailableLinkedExamTitle}" is closed or unavailable for new imports. Select another destination before uploading.`
      : null,
  );
  const [assignToExamination, setAssignToExamination] = useState<boolean>(
    Boolean(defaultExamId),
  );
  const [duplicatePolicy, setDuplicatePolicy] =
    useState<BulkImportDuplicatePolicy>("REJECT");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [preview, setPreview] = useState<BulkImportPreview | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const [unknownCommitOutcome, setUnknownCommitOutcome] = useState(false);
  const [rowFilter, setRowFilter] = useState<RowFilter>("ALL");

  const [previewPending, setPreviewPending] = useState(false);
  const [commitPending, setCommitPending] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [lastCommitResult, setLastCommitResult] =
    useState<BulkImportCommitResult | null>(null);
  const [errorMessage, setErrorMessage] = useState("");

  const historyState = useImportHistory(initialHistory);

  const selectedExamination = useMemo(
    () => examinations.find((exam) => exam.id === examinationId) ?? null,
    [examinations, examinationId],
  );

  const filteredPreviewRows = useMemo(() => {
    if (!preview) return [];
    if (rowFilter === "ALL") return preview.rows;
    return preview.rows.filter((row) => row.status === rowFilter);
  }, [preview, rowFilter]);

  const commitConfirmDescription = useMemo(
    () => buildCommitConfirmDescription(preview),
    [preview],
  );

  const currentStage = computeWorkflowStage(lastCommitResult, preview);
  const canConfirmCommit =
    Boolean(preview?.canCommit) &&
    !previewPending &&
    !commitPending &&
    Boolean(selectedFile) &&
    Boolean(idempotencyKey);

  function invalidatePreview() {
    stagingRevisionRef.current += 1;
    setPreviewPending(false);
    setConfirmOpen(false);
    setPreview(null);
    setIdempotencyKey(null);
    setUnknownCommitOutcome(false);
    setLastCommitResult(null);
    setErrorMessage("");
    setRowFilter("ALL");
  }

  function switchImportType(nextType: BulkImportType) {
    setImportType(nextType);
    invalidatePreview();
    if (nextType === "CANDIDATES" && !examinationId && !linkedExamWarning) {
      setExaminationId(mutableExaminations[0]?.id ?? "");
    }
  }

  function handleExaminationChange(nextId: string) {
    setExaminationId(nextId);
    if (nextId) setLinkedExamWarning(null);
    if (importType === "QUESTIONS") setAssignToExamination(Boolean(nextId));
    invalidatePreview();
  }

  function selectFile(file: File | null) {
    setSelectedFile(file);
    invalidatePreview();
  }

  async function runPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runImportPreviewWorkflow({
      selectedFile,
      importType,
      examinationId,
      assignToExamination,
      duplicatePolicy,
      unknownCommitOutcome,
      idempotencyKey,
      revisionRef: stagingRevisionRef,
      setErrorMessage: (msg) => {
        setErrorMessage(msg);
        if (msg) toast("Validation issue", "error", { description: msg });
      },
      setLastCommitResult,
      setConfirmOpen,
      setPreviewPending,
      setPreview,
      setIdempotencyKey,
      setRowFilter,
    });
  }

  async function executeCommit() {
    await runImportCommitWorkflow({
      canConfirmCommit,
      preview,
      idempotencyKey,
      selectedFile,
      importType,
      examinationId,
      assignToExamination,
      duplicatePolicy,
      revisionRef: stagingRevisionRef,
      setCommitPending,
      setErrorMessage: (msg) => {
        setErrorMessage(msg);
        if (msg) toast("Validation issue", "error", { description: msg });
      },
      setConfirmOpen,
      setPreview,
      setRowFilter,
      setUnknownCommitOutcome,
      setLastCommitResult,
      recordJobInHistory: historyState.recordJobInHistory,
      onCommitted: (result) => {
        router.refresh();
        toast(getCommitToastMessage(result));
      },
    });
  }

  return (
    <div className="space-y-12">
      <header className="space-y-8 border-b border-border pb-8">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="max-w-3xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">
              Examiner workspace · Data ingestion
            </p>
            <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
              Bulk data import
            </h1>
            <p className="mt-3 text-sm leading-6 text-muted-foreground sm:text-base">
              Stage CSV or JSON files for question-bank preparation or candidate
              enrollment. Every file is validated on the server before anything
              is committed, and invalid files never partially save.
            </p>
          </div>
          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3.5 py-2 text-xs font-medium text-muted-foreground shadow-2xs">
            <LockKeyhole aria-hidden="true" className="size-3.5 text-primary" />
            All-or-nothing server transactions
          </div>
        </div>

        <WorkflowStageRail currentStage={currentStage} />
      </header>

      <section className="grid gap-8 lg:grid-cols-[minmax(0,1.45fr)_minmax(19rem,0.85fr)] lg:items-start">
        <StagingWorkbenchCard
          assignToExamination={assignToExamination}
          duplicatePolicy={duplicatePolicy}
          errorMessage={errorMessage}
          examinationId={examinationId}
          fileInputRef={fileInputRef}
          importType={importType}
          isDragging={isDragging}
          linkedExamWarning={linkedExamWarning}
          mutableExaminations={mutableExaminations}
          onAssignChange={(next) => {
            setAssignToExamination(next);
            invalidatePreview();
          }}
          onDraggingChange={setIsDragging}
          onDuplicatePolicyChange={(next) => {
            setDuplicatePolicy(next);
            invalidatePreview();
          }}
          onExaminationChange={handleExaminationChange}
          onFileSelect={selectFile}
          onSubmit={runPreview}
          onSwitchImportType={switchImportType}
          previewPending={previewPending}
          selectedExamination={selectedExamination}
          selectedFile={selectedFile}
        />

        <SchemaContractRail importType={importType} />
      </section>

      {lastCommitResult?.committed ? (
        <CommitSuccessBanner
          onReset={() => {
            if (fileInputRef.current) fileInputRef.current.value = "";
            selectFile(null);
          }}
          result={lastCommitResult}
        />
      ) : null}

      {preview && !lastCommitResult?.committed ? (
        <ValidationPreviewLedger
          canConfirmCommit={canConfirmCommit}
          filteredRows={filteredPreviewRows}
          onOpenConfirm={() => setConfirmOpen(true)}
          onRowFilterChange={setRowFilter}
          preview={preview}
          rowFilter={rowFilter}
          unknownCommitOutcome={unknownCommitOutcome}
        />
      ) : null}

      <ImportHistoryLedger
        examinations={examinations}
        filteredHistory={historyState.filteredHistory}
        historyError={historyState.historyError}
        historyExamFilter={historyState.historyExamFilter}
        historyLoading={historyState.historyLoading}
        onFilterChange={historyState.handleHistoryFilterChange}
        recentCount={historyState.recentCount}
      />

      <ConfirmDialog
        confirmDisabled={!canConfirmCommit}
        confirmLabel="Commit import"
        description={commitConfirmDescription}
        onConfirm={() => void executeCommit()}
        onOpenChange={setConfirmOpen}
        open={confirmOpen}
        pending={commitPending}
        title="Confirm bulk import"
      />
    </div>
  );
}
