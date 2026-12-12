"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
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
  ImportRowStatus,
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

const fieldClass =
  "mt-2 min-h-11 w-full border border-border bg-background px-3 text-sm text-foreground outline-none transition focus-visible:border-foreground focus-visible:ring-2 focus-visible:ring-ring/40";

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
  const historyFetchRevisionRef = useRef(0);
  const historyAbortRef = useRef<AbortController | null>(null);

  const [mountedNowMs] = useState(() => Date.now());
  const mutableExaminations = useMemo(
    () =>
      examinations.filter((exam) => isExaminationMutable(exam, mountedNowMs)),
    [examinations, mountedNowMs],
  );

  // Preserve valid linked examination; if the linked exam is unavailable, do NOT
  // silently fall back to another examination.
  const defaultExamId = useMemo(() => {
    if (
      initialExaminationId &&
      mutableExaminations.some((exam) => exam.id === initialExaminationId)
    ) {
      return initialExaminationId;
    }
    if (unavailableLinkedExamTitle) {
      return "";
    }
    return initialType === "CANDIDATES"
      ? (mutableExaminations[0]?.id ?? "")
      : "";
  }, [
    initialExaminationId,
    initialType,
    mutableExaminations,
    unavailableLinkedExamTitle,
  ]);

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

  const [recentHistory, setRecentHistory] =
    useState<BulkImportHistoryItem[]>(initialHistory);
  const [examFilteredHistory, setExamFilteredHistory] = useState<
    BulkImportHistoryItem[] | null
  >(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [historyExamFilter, setHistoryExamFilter] = useState<string>("ALL");

  const selectedExamination = useMemo(
    () => examinations.find((exam) => exam.id === examinationId) ?? null,
    [examinations, examinationId],
  );

  const filteredPreviewRows = useMemo(() => {
    if (!preview) return [];
    if (rowFilter === "ALL") return preview.rows;
    return preview.rows.filter((row) => row.status === rowFilter);
  }, [preview, rowFilter]);

  function handleHistoryFilterChange(nextFilter: string) {
    setHistoryExamFilter(nextFilter);
    historyAbortRef.current?.abort();
    historyAbortRef.current = null;
    historyFetchRevisionRef.current += 1;
    const requestRevision = historyFetchRevisionRef.current;

    if (nextFilter === "ALL" || nextFilter === "BANK_ONLY") {
      setExamFilteredHistory(null);
      setHistoryLoading(false);
      setHistoryError("");
      return;
    }

    const controller = new AbortController();
    historyAbortRef.current = controller;
    setHistoryLoading(true);
    setHistoryError("");

    fetch(
      `/api/v1/examiner/imports?examinationId=${encodeURIComponent(nextFilter)}`,
      { signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (historyFetchRevisionRef.current !== requestRevision) return;
        if (!response.ok || !Array.isArray(body?.imports)) {
          setHistoryError("Could not load history for this examination.");
          setExamFilteredHistory([]);
          return;
        }
        setExamFilteredHistory(body.imports as BulkImportHistoryItem[]);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        if (historyFetchRevisionRef.current !== requestRevision) return;
        setHistoryError("Could not load history for this examination.");
      })
      .finally(() => {
        if (historyFetchRevisionRef.current === requestRevision) {
          setHistoryLoading(false);
        }
      });
  }

  const filteredHistory = useMemo(() => {
    if (historyExamFilter === "ALL") return recentHistory;
    if (historyExamFilter === "BANK_ONLY") {
      return recentHistory.filter(isBankOnlyHistoryItem);
    }
    return examFilteredHistory ?? [];
  }, [recentHistory, examFilteredHistory, historyExamFilter]);

  const currentStage = lastCommitResult?.committed ? 3 : preview ? 2 : 1;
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
    if (
      nextType === "CANDIDATES" &&
      !examinationId &&
      !linkedExamWarning
    ) {
      setExaminationId(mutableExaminations[0]?.id ?? "");
    }
  }

  function selectFile(file: File | null) {
    setSelectedFile(file);
    invalidatePreview();
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    const dropped = event.dataTransfer.files?.[0] ?? null;
    if (dropped) {
      selectFile(dropped);
    }
  }

  function buildFormData(extra?: {
    idempotencyKey?: string;
    expectedPayloadHash?: string;
    expectedPreviewStateHash?: string;
  }) {
    const formData = new FormData();
    if (selectedFile) {
      formData.append("file", selectedFile);
    }
    formData.append("importType", importType);
    if (examinationId) {
      formData.append("examinationId", examinationId);
    }
    if (importType === "QUESTIONS") {
      formData.append(
        "assignToExamination",
        examinationId && assignToExamination ? "true" : "false",
      );
    }
    formData.append("duplicatePolicy", duplicatePolicy);
    if (extra?.idempotencyKey) {
      formData.append("idempotencyKey", extra.idempotencyKey);
    }
    if (extra?.expectedPayloadHash) {
      formData.append("expectedPayloadHash", extra.expectedPayloadHash);
    }
    if (extra?.expectedPreviewStateHash) {
      formData.append(
        "expectedPreviewStateHash",
        extra.expectedPreviewStateHash,
      );
    }
    return formData;
  }

  async function runPreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage("");
    setLastCommitResult(null);
    setConfirmOpen(false);

    if (!selectedFile) {
      setErrorMessage("Select a .csv or .json file before running validation.");
      return;
    }
    if (importType === "CANDIDATES" && !examinationId) {
      setErrorMessage(
        "Select an open or draft examination to enroll candidates into.",
      );
      return;
    }

    const requestRevision = stagingRevisionRef.current;
    const preservePendingKey = unknownCommitOutcome && Boolean(idempotencyKey);
    setPreviewPending(true);
    try {
      const response = await fetch("/api/v1/examiner/imports/preview", {
        method: "POST",
        body: buildFormData(),
      });
      const body = await response.json().catch(() => null);

      if (stagingRevisionRef.current !== requestRevision) {
        return;
      }

      if (!response.ok || !body?.preview) {
        setPreview(null);
        if (!preservePendingKey) {
          setIdempotencyKey(null);
        }
        setErrorMessage(
          body?.message ??
            "The uploaded file could not be validated. Check the file format and try again.",
        );
        return;
      }

      const nextPreview = body.preview as BulkImportPreview;
      setPreview(nextPreview);
      if (!preservePendingKey) {
        setIdempotencyKey(crypto.randomUUID());
      }
      setRowFilter(defaultRowFilter(nextPreview));
    } catch {
      if (stagingRevisionRef.current !== requestRevision) {
        return;
      }
      setErrorMessage(
        "Could not reach the validation service. Check your connection and try again.",
      );
    } finally {
      if (stagingRevisionRef.current === requestRevision) {
        setPreviewPending(false);
      }
    }
  }

  function recordJobInHistory(recordedJob: BulkImportHistoryItem) {
    setRecentHistory((current) => [
      recordedJob,
      ...current.filter((item) => item.id !== recordedJob.id),
    ]);
    if (
      historyExamFilter !== "ALL" &&
      historyExamFilter !== "BANK_ONLY" &&
      recordedJob.examinationId === historyExamFilter
    ) {
      setExamFilteredHistory((current) =>
        current
          ? [
              recordedJob,
              ...current.filter((item) => item.id !== recordedJob.id),
            ]
          : [recordedJob],
      );
    }
  }

  async function executeCommit() {
    if (
      previewPending ||
      !preview?.canCommit ||
      !selectedFile ||
      !idempotencyKey
    ) {
      return;
    }
    const requestRevision = stagingRevisionRef.current;
    setCommitPending(true);
    setErrorMessage("");

    try {
      const response = await fetch("/api/v1/examiner/imports/commit", {
        method: "POST",
        body: buildFormData({
          idempotencyKey,
          expectedPayloadHash: preview.payloadHash,
          expectedPreviewStateHash: preview.previewStateHash,
        }),
      });
      const body = await response.json().catch(() => null);

      if (stagingRevisionRef.current !== requestRevision) {
        return;
      }

      if (body?.importJob) {
        recordJobInHistory(body.importJob as BulkImportHistoryItem);
      }

      if (!response.ok) {
        setConfirmOpen(false);
        const isConfirmedRejection =
          body !== null &&
          typeof body === "object" &&
          typeof body.error === "string" &&
          response.status >= 400 &&
          response.status < 500;

        if (body?.preview) {
          const refreshedPreview = body.preview as BulkImportPreview;
          setPreview(refreshedPreview);
          setRowFilter(defaultRowFilter(refreshedPreview));
        }

        if (isConfirmedRejection) {
          setUnknownCommitOutcome(false);
          setErrorMessage(
            typeof body.message === "string" && body.message
              ? body.message
              : "The import was rejected by the server. No records were saved.",
          );
        } else {
          // Non-JSON error or 5xx: server may have committed the transaction
          setUnknownCommitOutcome(true);
          setErrorMessage(
            "The server response could not be confirmed (the import may already have been processed). Retry with the same confirmation key to recover the recorded result without creating duplicates.",
          );
        }
        return;
      }

      const result = body as BulkImportCommitResult;
      setUnknownCommitOutcome(false);
      setLastCommitResult(result);
      setConfirmOpen(false);
      router.refresh();
      toast(
        result.replayed
          ? "This import was already committed; duplicate writes were prevented."
          : result.importJob.summary.message || "Bulk import committed.",
      );
    } catch {
      if (stagingRevisionRef.current !== requestRevision) {
        return;
      }
      setConfirmOpen(false);
      setUnknownCommitOutcome(true);
      setErrorMessage(
        "The commit request was interrupted before confirmation arrived. Retry with the same confirmation key to recover the recorded result safely without creating duplicates.",
      );
    } finally {
      if (stagingRevisionRef.current === requestRevision) {
        setCommitPending(false);
      }
    }
  }

  const commitConfirmDescription = useMemo(() => {
    if (!preview) return "";
    if (preview.importType === "QUESTIONS") {
      const destination =
        preview.assignToExamination && preview.examinationTitle
          ? `your question bank and assign them to "${preview.examinationTitle}"`
          : "your reusable question bank";
      const skipNote =
        preview.existingDuplicateRecords > 0
          ? ` ${preview.existingDuplicateRecords} existing ${preview.existingDuplicateRecords === 1 ? "question" : "questions"} will be skipped.`
          : "";
      return `Commit ${preview.validRecords} validated ${preview.validRecords === 1 ? "question" : "questions"} to ${destination} in a single atomic transaction?${skipNote} Existing attempt snapshots will remain untouched.`;
    }

    const skipNote =
      preview.existingDuplicateRecords > 0
        ? ` ${preview.existingDuplicateRecords} already-enrolled ${preview.existingDuplicateRecords === 1 ? "candidate" : "candidates"} will be skipped.`
        : "";
    return `Enroll ${preview.validRecords} verified ${preview.validRecords === 1 ? "candidate" : "candidates"} into "${preview.examinationTitle ?? "the selected examination"}" in a single atomic transaction?${skipNote} Enrollment grants eligibility without creating examination attempts.`;
  }, [preview]);

  return (
    <div className="space-y-12">
      {/* Page Header & 3-Stage Transaction Rail */}
      <header className="space-y-8 border-b border-border pb-8">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="max-w-3xl">
            <p className="text-sm font-medium text-muted-foreground">
              Examiner workspace · Data ingestion
            </p>
            <h1 className="mt-3 font-heading text-4xl tracking-tight sm:text-5xl">
              Bulk data import
            </h1>
            <p className="mt-4 text-base leading-7 text-muted-foreground">
              Stage CSV or JSON files for question-bank preparation or candidate
              enrollment. Every file is validated on the server before anything
              is committed, and invalid files never partially save.
            </p>
          </div>
          <div className="flex items-center gap-2 border border-border bg-surface px-3.5 py-2 text-xs font-medium text-muted-foreground">
            <LockKeyhole aria-hidden="true" className="size-3.5 text-primary" />
            All-or-nothing server transactions
          </div>
        </div>

        {/* 3-Stage Architectural Ledger Rail */}
        <ol
          aria-label="Import workflow stages"
          className="grid border-t border-border pt-6 sm:grid-cols-3 sm:divide-x sm:divide-border"
        >
          {[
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
          ].map((item, idx) => {
            const stageNum = idx + 1;
            const isActive = currentStage === stageNum;
            const isComplete = currentStage > stageNum;
            return (
              <li
                className={`py-3 sm:px-5 first:sm:pl-0 last:sm:pr-0 ${
                  isActive
                    ? "text-foreground"
                    : isComplete
                      ? "text-foreground/80"
                      : "text-muted-foreground"
                }`}
                key={item.step}
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className={`inline-flex h-6 min-w-7 items-center justify-center border px-1.5 font-mono text-xs font-semibold tabular-nums ${
                      isComplete
                        ? "border-success/40 bg-success/10 text-success"
                        : isActive
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-surface text-muted-foreground"
                    }`}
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
      </header>

      {/* Stage 1: Asymmetric Staging Workbench + Schema & Template Rail */}
      <section className="grid gap-8 lg:grid-cols-[minmax(0,1.45fr)_minmax(19rem,0.85fr)] lg:items-start">
        <div className="border border-border bg-card">
          {/* Segmented Mode Tabs */}
          <div
            aria-label="Import type"
            className="grid grid-cols-2 border-b border-border"
            role="tablist"
          >
            <button
              aria-selected={importType === "QUESTIONS"}
              className={`flex min-h-14 items-center justify-center gap-2.5 border-b-2 px-4 text-sm font-semibold transition-colors ${
                importType === "QUESTIONS"
                  ? "border-primary bg-surface text-foreground"
                  : "border-transparent bg-muted/40 text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => switchImportType("QUESTIONS")}
              role="tab"
              type="button"
            >
              <Layers aria-hidden="true" className="size-4" />
              Question bank import
            </button>
            <button
              aria-selected={importType === "CANDIDATES"}
              className={`flex min-h-14 items-center justify-center gap-2.5 border-b-2 border-l border-l-border px-4 text-sm font-semibold transition-colors ${
                importType === "CANDIDATES"
                  ? "border-b-primary bg-surface text-foreground"
                  : "border-b-transparent bg-muted/40 text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => switchImportType("CANDIDATES")}
              role="tab"
              type="button"
            >
              <Users aria-hidden="true" className="size-4" />
              Candidate enrollment import
            </button>
          </div>

          <form className="space-y-6 p-5 sm:p-7" onSubmit={runPreview}>
            {linkedExamWarning ? (
              <div
                className="flex items-start gap-3 border-l-2 border-warning bg-warning/10 px-4 py-3 text-sm text-foreground"
                role="status"
              >
                <AlertTriangle
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-warning"
                />
                <span>{linkedExamWarning}</span>
              </div>
            ) : null}

            {/* Target Examination & Policies */}
            <div className="grid gap-5 sm:grid-cols-2">
              <label className="block text-sm font-medium">
                {importType === "CANDIDATES"
                  ? "Target examination (required)"
                  : "Target examination (optional)"}
                <select
                  className={fieldClass}
                  onChange={(event) => {
                    const nextId = event.target.value;
                    setExaminationId(nextId);
                    if (nextId) {
                      setLinkedExamWarning(null);
                    }
                    if (importType === "QUESTIONS") {
                      setAssignToExamination(Boolean(nextId));
                    }
                    invalidatePreview();
                  }}
                  required={importType === "CANDIDATES"}
                  value={examinationId}
                >
                  {importType === "QUESTIONS" ? (
                    <option value="">
                      Question bank only (do not assign yet)
                    </option>
                  ) : mutableExaminations.length === 0 ? (
                    <option value="">
                      No open or draft examinations available
                    </option>
                  ) : !examinationId ? (
                    <option value="">Select an examination...</option>
                  ) : null}
                  {mutableExaminations.map((exam) => (
                    <option key={exam.id} value={exam.id}>
                      {exam.title} ({exam.availability})
                    </option>
                  ))}
                </select>
                {importType === "CANDIDATES" &&
                mutableExaminations.length === 0 ? (
                  <span className="mt-1.5 block text-xs text-destructive">
                    Create a draft or upcoming examination before importing
                    candidates.
                  </span>
                ) : selectedExamination ? (
                  <span className="mt-1.5 block text-xs text-muted-foreground tabular-nums">
                    Currently {selectedExamination.questionCount} questions ·{" "}
                    {selectedExamination.candidateCount} enrolled candidates
                  </span>
                ) : null}
              </label>

              <label className="block text-sm font-medium">
                Existing record handling
                <select
                  className={fieldClass}
                  onChange={(event) => {
                    setDuplicatePolicy(
                      event.target.value === "SKIP_EXISTING"
                        ? "SKIP_EXISTING"
                        : "REJECT",
                    );
                    invalidatePreview();
                  }}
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
                  Duplicate rows inside the same uploaded file are always
                  blocked until removed.
                </span>
              </label>
            </div>

            {importType === "QUESTIONS" && examinationId ? (
              <label className="flex items-start gap-3 border border-border bg-muted/30 px-4 py-3 text-sm">
                <input
                  checked={assignToExamination}
                  className="mt-0.5 size-4 accent-primary"
                  onChange={(event) => {
                    setAssignToExamination(event.target.checked);
                    invalidatePreview();
                  }}
                  type="checkbox"
                />
                <span>
                  <span className="font-medium text-foreground">
                    Assign imported questions to &ldquo;
                    {selectedExamination?.title}&rdquo;
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    Questions are saved to your question bank and appended to
                    this examination in the same transaction. Active or
                    completed attempt snapshots are never modified.
                  </span>
                </span>
              </label>
            ) : null}

            {/* Drag-and-Drop File Staging Zone */}
            <div>
              <span className="block text-sm font-medium">
                Source file (.csv or .json)
              </span>
              <div
                className={`mt-2 border-2 border-dashed p-6 transition-colors ${
                  isDragging
                    ? "border-primary bg-primary/5"
                    : selectedFile
                      ? "border-border bg-muted/25"
                      : "border-input bg-background hover:border-foreground/50"
                }`}
                onDragLeave={() => setIsDragging(false)}
                onDragOver={(event) => {
                  event.preventDefault();
                  setIsDragging(true);
                }}
                onDrop={handleDrop}
              >
                <input
                  accept=".csv,.json,text/csv,application/json"
                  aria-label="Upload CSV or JSON import file"
                  className="sr-only"
                  id="bulk-import-file-input"
                  onChange={(event) =>
                    selectFile(event.target.files?.[0] ?? null)
                  }
                  ref={fileInputRef}
                  type="file"
                />

                {selectedFile ? (
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex min-w-0 items-center gap-3.5">
                      <span className="grid size-11 shrink-0 place-items-center border border-border bg-surface text-primary">
                        {selectedFile.name.toLowerCase().endsWith(".json") ? (
                          <FileJson aria-hidden="true" className="size-5" />
                        ) : (
                          <FileSpreadsheet
                            aria-hidden="true"
                            className="size-5"
                          />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate font-mono text-sm font-semibold text-foreground">
                          {selectedFile.name}
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                          {formatBytes(selectedFile.size)} · Ready for server
                          validation
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        className="min-h-10 border border-border bg-surface px-3.5 text-xs font-semibold transition-colors hover:bg-muted"
                        onClick={() => fileInputRef.current?.click()}
                        type="button"
                      >
                        Replace file
                      </button>
                      <button
                        aria-label="Remove selected file"
                        className="grid size-10 place-items-center border border-border bg-surface text-muted-foreground transition-colors hover:text-foreground"
                        onClick={() => {
                          if (fileInputRef.current) {
                            fileInputRef.current.value = "";
                          }
                          selectFile(null);
                        }}
                        type="button"
                      >
                        <X aria-hidden="true" className="size-4" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center py-3 text-center">
                    <span className="grid size-11 place-items-center border border-border bg-surface text-muted-foreground">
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
                      Maximum 2 MB and 500 records per file. Spreadsheets
                      (.xlsx) must be exported to UTF-8 CSV first.
                    </p>
                  </div>
                )}
              </div>
            </div>

            {errorMessage ? (
              <div
                className="flex items-start gap-3 border-l-2 border-destructive bg-destructive/5 px-4 py-3 text-sm text-destructive"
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
                className="inline-flex min-h-11 items-center gap-2 bg-primary px-6 text-sm font-semibold text-primary-foreground transition hover:-translate-y-px hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
                disabled={
                  previewPending ||
                  !selectedFile ||
                  (importType === "CANDIDATES" && !examinationId)
                }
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

        {/* Right Rail: Schema Contract & Downloadable Templates */}
        <aside className="border border-border bg-card p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2 border-b border-border pb-4">
            <div>
              <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                File Contract
              </p>
              <h2 className="mt-1 font-heading text-lg font-semibold">
                {importType === "QUESTIONS"
                  ? "Question format & templates"
                  : "Candidate format & templates"}
              </h2>
            </div>
          </div>

          {/* Template Downloads */}
          <div className="mt-4 grid grid-cols-2 gap-2.5">
            <a
              className="inline-flex min-h-10 items-center justify-center gap-2 border border-border bg-background px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
              href={`/api/v1/examiner/imports/templates?type=${importType}&format=csv`}
            >
              <ArrowDownToLine
                aria-hidden="true"
                className="size-3.5 text-primary"
              />
              CSV template
            </a>
            <a
              className="inline-flex min-h-10 items-center justify-center gap-2 border border-border bg-background px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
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
                  <code className="font-mono text-foreground">
                    SINGLE_CHOICE
                  </code>
                  ,{" "}
                  <code className="font-mono text-foreground">
                    MULTIPLE_SELECT
                  </code>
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
                  blank for{" "}
                  <code className="font-mono">WRITTEN_RESPONSE</code>.
                </dd>
              </div>
              <div className="py-2.5">
                <dt className="font-mono font-semibold text-foreground">
                  correct_options / correctOptions
                </dt>
                <dd className="mt-1 text-muted-foreground">
                  Option letters (e.g. <code className="font-mono">A</code> or{" "}
                  <code className="font-mono">A;B;D</code>) or exact option
                  text. Single-answer requires 1; multiple-select requires 1+.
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
                <dt className="font-mono font-semibold text-foreground">
                  name
                </dt>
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
      </section>

      {/* Stage 3 Success Callout */}
      {lastCommitResult?.committed ? (
        <section
          aria-live="polite"
          className="border border-success/40 bg-success/5 p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <CheckCircle2
                aria-hidden="true"
                className="mt-0.5 size-5 shrink-0 text-success"
              />
              <div>
                <p className="font-mono text-xs font-semibold uppercase tracking-wider text-success">
                  {lastCommitResult.replayed
                    ? "Idempotent replay confirmed"
                    : "Transaction committed"}
                </p>
                <h2 className="mt-1 font-heading text-xl font-semibold text-foreground">
                  {lastCommitResult.importJob.summary.message}
                </h2>
                <p className="mt-1.5 text-sm text-muted-foreground tabular-nums">
                  {lastCommitResult.importJob.successfulRecords} committed ·{" "}
                  {lastCommitResult.importJob.duplicateRecords} duplicate ·{" "}
                  {lastCommitResult.importJob.invalidRecords} invalid · Recorded
                  at {formatUtcTimestamp(lastCommitResult.importJob.createdAt)}{" "}
                  UTC
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {!isBankOnlyHistoryItem(lastCommitResult.importJob) &&
              lastCommitResult.importJob.examinationId ? (
                <Link
                  className="inline-flex min-h-10 items-center gap-2 border border-border bg-surface px-4 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
                  href={`/examiner/examinations/${lastCommitResult.importJob.examinationId}`}
                >
                  Open examination
                </Link>
              ) : (
                <Link
                  className="inline-flex min-h-10 items-center gap-2 border border-border bg-surface px-4 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
                  href="/examiner/questions"
                >
                  Open question bank
                </Link>
              )}
              <button
                className="min-h-10 bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover"
                onClick={() => {
                  if (fileInputRef.current) fileInputRef.current.value = "";
                  selectFile(null);
                }}
                type="button"
              >
                Start another import
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {/* Stage 2: Server Validation & Diagnostic Ledger */}
      {preview && !lastCommitResult?.committed ? (
        <section
          aria-labelledby="validation-ledger-heading"
          className="space-y-6 border border-border bg-card p-5 sm:p-8"
        >
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div>
              <p className="font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Stage 02 · Server validation preview (not yet saved)
              </p>
              <h2
                className="mt-1.5 font-heading text-2xl sm:text-3xl"
                id="validation-ledger-heading"
              >
                {preview.originalFilename}
              </h2>
              <p className="mt-1.5 text-sm text-muted-foreground">
                {preview.format} ·{" "}
                {preview.importType === "QUESTIONS"
                  ? preview.assignToExamination && preview.examinationTitle
                    ? `Question bank + assign to "${preview.examinationTitle}"`
                    : "Question bank"
                  : `Enroll into "${preview.examinationTitle}"`}{" "}
                · Fingerprint{" "}
                <code className="font-mono text-xs text-foreground">
                  {preview.payloadHash.slice(0, 12)}
                </code>
              </p>
            </div>

            <button
              className="inline-flex min-h-11 items-center gap-2 bg-primary px-6 text-sm font-semibold text-primary-foreground transition hover:-translate-y-px hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-45"
              disabled={!canConfirmCommit}
              onClick={() => setConfirmOpen(true)}
              type="button"
            >
              <ShieldCheck aria-hidden="true" className="size-4" />
              {unknownCommitOutcome
                ? "Retry commit with same key"
                : "Confirm & commit import"}
            </button>
          </div>

          {/* 4-Metric Hairline Strip */}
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

          {/* Commit Gate Status Banner */}
          {preview.canCommit ? (
            <div className="flex items-start gap-3 border-l-2 border-success bg-success/5 px-4 py-3.5 text-sm">
              <CheckCircle2
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-success"
              />
              <div>
                <p className="font-semibold text-foreground">
                  Ready for atomic commit ({preview.validRecords}{" "}
                  {preview.validRecords === 1 ? "record" : "records"}).
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  Nothing has been written yet. Confirming will revalidate this
                  file on the server and save all valid records together inside
                  a single database transaction.
                  {preview.existingDuplicateRecords > 0
                    ? ` ${preview.existingDuplicateRecords} already-existing ${preview.existingDuplicateRecords === 1 ? "record" : "records"} will be skipped per your selected duplicate policy.`
                    : ""}
                </p>
              </div>
            </div>
          ) : (
            <div
              className="border-l-2 border-destructive bg-destructive/5 px-4 py-3.5 text-sm"
              role="alert"
            >
              <div className="flex items-center gap-2 font-semibold text-destructive">
                <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
                Import blocked — correct the file and re-upload
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
                {preview.blockingReasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Filter Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              aria-label="Filter preview rows"
              className="flex flex-wrap gap-2"
              role="tablist"
            >
              {(
                [
                  { id: "ALL", label: "All rows", count: preview.totalRecords },
                  { id: "VALID", label: "Valid", count: preview.validRecords },
                  {
                    id: "INVALID",
                    label: "Invalid",
                    count: preview.invalidRecords,
                  },
                  {
                    id: "DUPLICATE",
                    label: "Duplicates",
                    count: preview.duplicateRecords,
                  },
                ] as const
              ).map((tab) => (
                <button
                  aria-selected={rowFilter === tab.id}
                  className={`min-h-9 border px-3 text-xs font-semibold tabular-nums transition-colors ${
                    rowFilter === tab.id
                      ? "border-foreground bg-foreground text-background"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  }`}
                  key={tab.id}
                  onClick={() => setRowFilter(tab.id)}
                  role="tab"
                  type="button"
                >
                  {tab.label} ({tab.count})
                </button>
              ))}
            </div>
          </div>

          {/* Row-Level Diagnostic Ledger */}
          <div className="overflow-x-auto border border-border">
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
                {filteredPreviewRows.length === 0 ? (
                  <tr>
                    <td
                      className="px-4 py-8 text-center text-sm text-muted-foreground"
                      colSpan={4}
                    >
                      No rows match this filter.
                    </td>
                  </tr>
                ) : (
                  filteredPreviewRows.map((row) => (
                    <tr
                      className={
                        row.status === "INVALID"
                          ? "bg-destructive/[0.025]"
                          : row.status === "DUPLICATE"
                            ? "bg-warning/[0.03]"
                            : "bg-surface"
                      }
                      key={row.rowNumber}
                    >
                      <td className="px-4 py-3.5 align-top font-mono text-xs font-semibold text-muted-foreground tabular-nums">
                        #{String(row.rowNumber).padStart(3, "0")}
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        {row.status === "VALID" ? (
                          <span className="inline-flex items-center gap-1.5 border border-success/35 bg-success/10 px-2 py-0.5 text-xs font-semibold text-success">
                            <CheckCircle2
                              aria-hidden="true"
                              className="size-3"
                            />
                            Valid
                          </span>
                        ) : row.status === "INVALID" ? (
                          <span className="inline-flex items-center gap-1.5 border border-destructive/35 bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">
                            <XCircle aria-hidden="true" className="size-3" />
                            Invalid
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 border border-warning/40 bg-warning/10 px-2 py-0.5 text-xs font-semibold text-warning">
                            <Copy aria-hidden="true" className="size-3" />
                            {row.duplicateKind === "WITHIN_FILE"
                              ? `Duplicate (row #${row.duplicateOfRow})`
                              : "Already exists"}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        {row.details.kind === "QUESTIONS" ? (
                          <div className="space-y-1">
                            <p className="line-clamp-2 font-medium text-foreground">
                              {row.details.prompt || (
                                <span className="italic text-muted-foreground">
                                  (Empty question text)
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-muted-foreground tabular-nums">
                              {formatQuestionType(row.details.type)} ·{" "}
                              {row.details.category || "No category"} ·{" "}
                              {row.details.difficulty} ·{" "}
                              {row.details.marks !== null
                                ? `${row.details.marks} ${row.details.marks === 1 ? "mark" : "marks"}`
                                : "No marks"}
                              {row.details.type !== "WRITTEN_RESPONSE"
                                ? ` · ${row.details.optionCount} options (${row.details.correctCount} correct)`
                                : ""}
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <p className="font-medium text-foreground">
                              {row.details.email || (
                                <span className="italic text-muted-foreground">
                                  (Missing email)
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {row.details.name ? `${row.details.name} · ` : ""}
                              {row.details.accountMatched
                                ? "Matched existing candidate account"
                                : "Account not matched"}
                              {row.details.candidateId ? (
                                <span className="ml-1.5 font-mono text-[11px]">
                                  ({row.details.candidateId.slice(0, 8)}…)
                                </span>
                              ) : null}
                            </p>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        {row.errors.length === 0 ? (
                          <span className="text-xs text-muted-foreground">
                            Passed all checks
                          </span>
                        ) : (
                          <ul className="space-y-2">
                            {row.errors.map((issue, idx) => (
                              <li
                                className="text-xs"
                                key={`${issue.field}-${idx}`}
                              >
                                <div className="flex flex-wrap items-baseline gap-1.5">
                                  <code className="border border-border bg-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                                    {issue.field}
                                  </code>
                                  <span className="font-medium text-foreground">
                                    {issue.message}
                                  </span>
                                </div>
                                <p className="mt-0.5 text-muted-foreground">
                                  Fix: {issue.suggestion}
                                </p>
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* Scoped Import History Ledger */}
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
            Filter by target
            <select
              className={`${fieldClass} mt-1 min-h-10 text-xs`}
              onChange={(event) =>
                handleHistoryFilterChange(event.target.value)
              }
              value={historyExamFilter}
            >
              <option value="ALL">
                All recent imports ({recentHistory.length})
              </option>
              <option value="BANK_ONLY">Question bank only</option>
              {examinations.map((exam) => (
                <option key={exam.id} value={exam.id}>
                  {exam.title}
                </option>
              ))}
            </select>
          </label>
        </div>

        {historyError ? (
          <div
            className="border-l-2 border-destructive bg-destructive/5 px-4 py-3 text-sm text-destructive"
            role="alert"
          >
            {historyError}
          </div>
        ) : historyLoading ? (
          <div className="border border-border bg-card px-6 py-10 text-center">
            <Spinner label="Loading examination import history" />
          </div>
        ) : filteredHistory.length === 0 ? (
          <div className="border border-border bg-card px-6 py-10 text-center">
            <p className="text-sm font-medium text-foreground">
              No bulk imports recorded yet
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Committed and rejected import attempts will appear here with full
              record counts and timestamps.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto border border-border bg-card">
            <table className="w-full min-w-[52rem] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-3">Timestamp (UTC)</th>
                  <th className="px-4 py-3">Import &amp; File</th>
                  <th className="px-4 py-3">Target</th>
                  <th className="px-4 py-3">Initiated by</th>
                  <th className="px-4 py-3 text-right">
                    Records (OK / Bad / Dup)
                  </th>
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
                            {item.importType === "QUESTIONS"
                              ? "QUESTIONS"
                              : "CANDIDATES"}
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
                        {!bankOnly &&
                        item.examinationId &&
                        item.examinationTitle ? (
                          <Link
                            className="font-medium text-foreground underline-offset-4 hover:text-primary hover:underline"
                            href={`/examiner/examinations/${item.examinationId}`}
                          >
                            {item.examinationTitle}
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">
                            Question bank
                          </span>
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
                        <span className="text-success">
                          {item.successfulRecords}
                        </span>
                        <span className="text-muted-foreground"> / </span>
                        <span className="text-destructive">
                          {item.invalidRecords}
                        </span>
                        <span className="text-muted-foreground"> / </span>
                        <span className="text-warning">
                          {item.duplicateRecords}
                        </span>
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
        )}
      </section>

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
