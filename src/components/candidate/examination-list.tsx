"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Award,
  CalendarDays,
  Clock3,
  FileText,
  Info,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorMessage } from "@/components/ui/error-message";
import { StaggerGroup, StaggerItem } from "@/components/ui/motion";
import { useToast } from "@/components/feedback-provider";
import { apiFetch, resolveApiErrorMessage } from "@/lib/http/client";

type ExaminationItem = {
  id: string;
  title: string;
  instructions: string;
  opensAt: string;
  closesAt: string;
  durationMinutes: number;
  totalMarks: number;
  status: "DRAFT" | "PUBLISHED" | "COMPLETED";
  attemptId: string | null;
  attemptStatus: "IN_PROGRESS" | "SUBMITTED" | "EXPIRED" | null;
  availability: "UNAVAILABLE" | "UPCOMING" | "CLOSED" | "AVAILABLE";
};

export function ExaminationList({
  examinations,
}: {
  examinations: ExaminationItem[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [startingId, setStartingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const dateFormatter = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  });

  const groups = [
    {
      title: "In progress",
      items: examinations.filter(
        (examination) => examination.attemptStatus === "IN_PROGRESS",
      ),
    },
    {
      title: "Available now",
      items: examinations.filter(
        (examination) =>
          examination.availability === "AVAILABLE" &&
          examination.attemptStatus === null,
      ),
    },
    {
      title: "Upcoming",
      items: examinations.filter(
        (examination) =>
          examination.availability === "UPCOMING" &&
          examination.attemptStatus === null,
      ),
    },
    {
      title: "Completed or closed",
      items: examinations.filter(
        (examination) =>
          examination.attemptStatus === "SUBMITTED" ||
          examination.attemptStatus === "EXPIRED" ||
          (examination.availability === "CLOSED" &&
            examination.attemptStatus !== "IN_PROGRESS") ||
          (examination.availability === "UNAVAILABLE" &&
            examination.attemptStatus !== "IN_PROGRESS"),
      ),
    },
  ].filter((group) => group.items.length > 0);

  async function openExamination(examination: ExaminationItem) {
    if (examination.attemptId) {
      setStartingId(examination.id);
      router.push(`/candidate/attempt/${examination.attemptId}`);
      return;
    }

    setStartingId(examination.id);
    setError(null);
    try {
      const result = await apiFetch<{ attempt?: { id: string } }>(
        `/api/v1/candidate/examinations/${examination.id}/attempt`,
        { method: "POST" },
      );
      if (!result.attempt) {
        throw new Error("The examination could not be opened. Try again.");
      }
      toast("Examination started", "info", {
        description: "Loading your timed attempt workspace…",
        duration: 2800,
      });
      router.push(`/candidate/attempt/${result.attempt.id}`);
    } catch (err) {
      const msg = resolveApiErrorMessage(
        err,
        {
          exam_not_available: "This examination is no longer available to start.",
        },
        "Connection lost. The examination was not confirmed as started.",
      );
      setError(msg);
      toast("Could not open examination", "error", { description: msg });
      setStartingId(null);
    }
  }

  if (examinations.length === 0) {
    return (
      <EmptyState
        description="Examinations assigned to your account will appear here with their start times and completion status."
        icon={FileText}
        title="No examinations assigned"
      />
    );
  }

  return (
    <div className="space-y-8">
      {error ? (
        <ErrorMessage onDismiss={() => setError(null)} variant="banner">
          {error}
        </ErrorMessage>
      ) : null}

      <div className="space-y-10">
        {groups.map((group) => (
          <section
            aria-labelledby={`examinations-${group.title}`}
            className="space-y-4"
            key={group.title}
          >
            <div className="flex items-center justify-between gap-2">
              <h2
                className="font-heading text-xl font-semibold tracking-tight"
                id={`examinations-${group.title}`}
              >
                {group.title}
              </h2>
              <Badge variant="outline">{group.items.length}</Badge>
            </div>

            <StaggerGroup as="ul" className="space-y-3">
              {group.items.map((examination) => {
                const canOpen =
                  examination.attemptId !== null ||
                  examination.availability === "AVAILABLE";
                const isLive =
                  examination.attemptStatus === "IN_PROGRESS" ||
                  examination.availability === "AVAILABLE";
                const stateLabel = examination.attemptStatus
                  ? {
                      IN_PROGRESS: "In progress",
                      SUBMITTED: "Submitted",
                      EXPIRED: "Time expired",
                    }[examination.attemptStatus]
                  : {
                      UNAVAILABLE: "Not available",
                      UPCOMING: "Upcoming",
                      CLOSED: "Closed",
                      AVAILABLE: "Available now",
                    }[examination.availability];
                const badgeVariant:
                  | "success"
                  | "primary"
                  | "warning"
                  | "neutral" =
                  examination.attemptStatus === "IN_PROGRESS"
                    ? "primary"
                    : examination.availability === "AVAILABLE" &&
                        !examination.attemptStatus
                      ? "success"
                      : examination.attemptStatus === "EXPIRED"
                        ? "warning"
                        : examination.attemptStatus === "SUBMITTED"
                          ? "success"
                          : "neutral";

                return (
                  <StaggerItem as="li" key={examination.id}>
                    <Card
                      className="p-5 sm:p-6"
                      interactive={canOpen}
                    >
                      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <h3 className="font-heading text-lg font-semibold tracking-tight text-foreground sm:text-xl">
                              {examination.title}
                            </h3>
                            <Badge
                              dot={isLive}
                              pulse={isLive}
                              variant={badgeVariant}
                            >
                              {stateLabel}
                            </Badge>
                          </div>

                          {examination.instructions ? (
                            <p className="mt-2.5 max-w-2xl text-sm leading-6 text-muted-foreground">
                              {examination.instructions}
                            </p>
                          ) : null}

                          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground sm:text-sm">
                            <span className="inline-flex items-center gap-1.5">
                              <CalendarDays
                                aria-hidden="true"
                                className="size-4"
                              />
                              <time dateTime={examination.opensAt}>
                                {dateFormatter.format(
                                  new Date(examination.opensAt),
                                )}
                              </time>
                              <span aria-hidden="true">–</span>
                              <time dateTime={examination.closesAt}>
                                {dateFormatter.format(
                                  new Date(examination.closesAt),
                                )}{" "}
                                UTC
                              </time>
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <Clock3 aria-hidden="true" className="size-4" />
                              {examination.durationMinutes} minutes
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <Award aria-hidden="true" className="size-4" />
                              {examination.totalMarks} marks
                            </span>
                          </div>
                        </div>

                        <Button
                          className="w-full shrink-0 sm:w-auto"
                          disabled={!canOpen || startingId === examination.id}
                          loading={startingId === examination.id}
                          loadingText="Opening…"
                          onClick={() => void openExamination(examination)}
                          size="lg"
                          type="button"
                          variant={
                            examination.attemptStatus === "IN_PROGRESS" ||
                            (examination.availability === "AVAILABLE" &&
                              !examination.attemptStatus)
                              ? "default"
                              : "outline"
                          }
                        >
                          {examination.attemptStatus
                            ? "Open attempt"
                            : "Start examination"}
                          <ArrowRight
                            aria-hidden="true"
                            data-icon="inline-end"
                          />
                        </Button>
                      </div>
                    </Card>
                  </StaggerItem>
                );
              })}
            </StaggerGroup>
          </section>
        ))}
      </div>

      <p className="flex items-start gap-2 rounded-xl border border-border bg-card/70 px-4 py-3 text-xs leading-5 text-muted-foreground sm:text-sm">
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
        <span>
          Your attempt time is set by the server and continues during connection
          interruptions.
        </span>
      </p>
    </div>
  );
}
