"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  ClipboardCheck,
  Clock3,
  Mail,
  Search,
} from "lucide-react";
import type { listExaminerEvaluations } from "@/lib/evaluations/service";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input, Select } from "@/components/ui/form-controls";
import { StaggerGroup, StaggerItem } from "@/components/ui/motion";

type EvaluationQueueItem = Awaited<
  ReturnType<typeof listExaminerEvaluations>
>[number];

type QueueStatus = EvaluationQueueItem["status"] | "ALL";

const statusLabels: Record<EvaluationQueueItem["status"], string> = {
  AUTO_GRADED: "Auto-graded",
  AWAITING_MANUAL: "Awaiting manual review",
  PARTIALLY_EVALUATED: "Partially evaluated",
  COMPLETED: "Ready to finalize",
  FINALIZED: "Finalized",
};

const statusVariants: Record<
  EvaluationQueueItem["status"],
  "neutral" | "primary" | "success" | "warning" | "outline"
> = {
  AUTO_GRADED: "primary",
  AWAITING_MANUAL: "warning",
  PARTIALLY_EVALUATED: "warning",
  COMPLETED: "primary",
  FINALIZED: "success",
};

function isQueueStatus(value: string): value is QueueStatus {
  return value === "ALL" || Object.hasOwn(statusLabels, value);
}

function formatDate(value: string | null) {
  if (!value) return "Time unavailable";
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value));
}

export function EvaluationQueue({
  evaluations,
}: {
  evaluations: EvaluationQueueItem[];
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<QueueStatus>("ALL");

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return evaluations.filter((evaluation) => {
      const matchesStatus = status === "ALL" || evaluation.status === status;
      const matchesSearch =
        !term ||
        `${evaluation.examTitle} ${evaluation.candidateEmail}`
          .toLowerCase()
          .includes(term);
      return matchesStatus && matchesSearch;
    });
  }, [evaluations, search, status]);

  const outstanding = evaluations.reduce(
    (total, evaluation) => total + evaluation.outstandingCount,
    0,
  );

  return (
    <div className="space-y-9">
      <header className="flex flex-col justify-between gap-6 border-b border-border pb-8 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Examiner workspace
          </p>
          <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
            Evaluation queue
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
            Review submitted attempts, complete written marking, then finalize
            and publish each score.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:min-w-72">
          <Card className="px-4 py-3.5">
            <p className="text-xs text-muted-foreground">Submissions</p>
            <p className="mt-1 font-heading text-2xl font-semibold tabular-nums">
              {evaluations.length}
            </p>
          </Card>
          <Card className="px-4 py-3.5">
            <p className="text-xs text-muted-foreground">Written reviews left</p>
            <p className="mt-1 font-heading text-2xl font-semibold tabular-nums">
              {outstanding}
            </p>
          </Card>
        </div>
      </header>

      <section aria-label="Filter submissions" className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_15rem]">
          <label className="relative block">
            <span className="sr-only">Search examinations and candidates</span>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              className="pl-10"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search examinations or candidates…"
              type="search"
              value={search}
            />
          </label>
          <label>
            <span className="sr-only">Filter by evaluation status</span>
            <Select
              onChange={(event) => {
                if (isQueueStatus(event.target.value)) {
                  setStatus(event.target.value);
                }
              }}
              value={status}
            >
              <option value="ALL">All evaluation states</option>
              {Object.entries(statusLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </label>
        </div>

        {filtered.length > 0 ? (
          <StaggerGroup className="space-y-3">
            {filtered.map((evaluation) => (
              <StaggerItem key={evaluation.id}>
                <Link
                  className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  href={`/examiner/evaluations/${evaluation.attemptId}`}
                >
                  <Card
                    className="group grid gap-4 p-5 sm:grid-cols-[minmax(0,1fr)_minmax(11rem,0.8fr)_auto] sm:items-center sm:px-6"
                    interactive
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h2 className="truncate font-heading text-lg font-semibold text-foreground transition-colors group-hover:text-primary sm:text-xl">
                          {evaluation.examTitle}
                        </h2>
                        <Badge
                          dot={evaluation.status !== "FINALIZED"}
                          variant={statusVariants[evaluation.status]}
                        >
                          {statusLabels[evaluation.status]}
                        </Badge>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground sm:text-sm">
                        <span className="inline-flex items-center gap-1.5 truncate">
                          <Mail aria-hidden="true" className="size-3.5 shrink-0" />
                          <span className="truncate">
                            {evaluation.candidateEmail}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <Clock3 aria-hidden="true" className="size-3.5 shrink-0" />
                          Submitted {formatDate(evaluation.submittedAt)} UTC
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3 rounded-xl bg-surface-muted/50 px-4 py-2.5 text-center sm:bg-transparent sm:px-0 sm:py-0 sm:text-right">
                      <span>
                        <strong className="block text-base font-semibold tabular-nums text-foreground">
                          {evaluation.totalMarks} / {evaluation.maximumMarks}
                        </strong>
                        <span className="text-xs text-muted-foreground">
                          marks so far
                        </span>
                      </span>
                      <span>
                        <strong className="block text-base font-semibold tabular-nums text-foreground">
                          {evaluation.outstandingCount}
                        </strong>
                        <span className="text-xs text-muted-foreground">
                          written left
                        </span>
                      </span>
                    </div>

                    <ArrowUpRight
                      aria-hidden="true"
                      className="hidden size-5 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-primary sm:block"
                    />
                  </Card>
                </Link>
              </StaggerItem>
            ))}
          </StaggerGroup>
        ) : (
          <EmptyState
            description={
              evaluations.length === 0
                ? "Submitted attempts from examinations you manage will appear here. Objective answers are scored automatically."
                : "Change the search or status filter to see other submissions."
            }
            icon={ClipboardCheck}
            title={
              evaluations.length === 0
                ? "No submitted attempts to evaluate"
                : "No submissions match these filters"
            }
          />
        )}
      </section>
    </div>
  );
}
