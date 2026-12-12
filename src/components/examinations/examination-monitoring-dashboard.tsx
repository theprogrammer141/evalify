"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import {
  Bell,
  Check,
  Clock3,
  Radio,
  RefreshCw,
  Send,
  Users,
} from "lucide-react";
import { useToast } from "@/components/feedback-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorMessage } from "@/components/ui/error-message";
import { Textarea } from "@/components/ui/form-controls";
import { AnimatedPanel, AnimatedProgressBar } from "@/components/ui/motion";
import { apiFetch, resolveApiErrorMessage } from "@/lib/http/client";

type CandidateStatus =
  | "NOT_STARTED"
  | "IN_PROGRESS"
  | "SUBMITTED"
  | "EXPIRED";

type MonitorCandidate = {
  candidateId: string;
  email: string;
  attemptId?: string;
  status: CandidateStatus;
  startedAt: Date | string | null;
  expiresAt: Date | string | null;
  submittedAt: Date | string | null;
  remainingSeconds: number | null;
  questionCount: number;
  answeredCount: number;
  unansweredCount: number;
  reviewCount: number;
};

type MonitorEvent = {
  id: string;
  candidateEmail: string;
  type:
    | "CONNECTION_INTERRUPTION"
    | "CONNECTION_RESTORED"
    | "SAVE_FAILURE"
    | "BROWSER_HIDDEN";
  context: string;
  recordedAt: Date | string;
};

type Announcement = {
  id: string;
  body: string;
  publishedAt: Date | string;
  senderEmail: string;
};

type MonitoringDashboard = {
  examination: {
    id: string;
    title: string;
    startsAt: Date | string;
    endsAt: Date | string;
    status: "DRAFT" | "PUBLISHED" | "COMPLETED";
  };
  serverTime: Date | string;
  counts: {
    enrolled: number;
    started: number;
    submitted: number;
    expired: number;
    notStarted: number;
    inProgress: number;
  };
  candidates: MonitorCandidate[];
  events: MonitorEvent[];
  announcements: Announcement[];
};

const candidateStatusLabels: Record<CandidateStatus, string> = {
  NOT_STARTED: "Not started",
  IN_PROGRESS: "In progress",
  SUBMITTED: "Submitted",
  EXPIRED: "Expired",
};

const candidateStatusVariants: Record<
  CandidateStatus,
  "neutral" | "primary" | "success" | "warning"
> = {
  NOT_STARTED: "neutral",
  IN_PROGRESS: "primary",
  SUBMITTED: "success",
  EXPIRED: "warning",
};

const eventLabels: Record<MonitorEvent["type"], string> = {
  CONNECTION_INTERRUPTION: "Connection interruption",
  CONNECTION_RESTORED: "Connection restored",
  SAVE_FAILURE: "Answer save failed",
  BROWSER_HIDDEN: "Browser tab hidden",
};

function formatDate(value: Date | string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value));
}

function formatRemaining(seconds: number | null) {
  if (seconds === null) return "—";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return [hours, minutes, remainder]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

export function ExaminationMonitoringDashboard({
  examinationId,
  initialData,
}: {
  examinationId: string;
  initialData: MonitoringDashboard;
}) {
  const [data, setData] = useState(initialData);
  const [selectedCandidateId, setSelectedCandidateId] = useState(
    initialData.candidates[0]?.candidateId ?? "",
  );
  const [announcement, setAnnouncement] = useState("");
  const [sending, setSending] = useState(false);
  const [announcementNotice, setAnnouncementNotice] = useState("");
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const toast = useToast();

  const selectedCandidate = data.candidates.find(
    (candidate) => candidate.candidateId === selectedCandidateId,
  );
  const selectedEvents = useMemo(
    () =>
      data.events.filter(
        (event) => event.candidateEmail === selectedCandidate?.email,
      ),
    [data.events, selectedCandidate?.email],
  );

  const refresh = useCallback(
    async (manual = false) => {
      setRefreshing(true);
      try {
        const next = await apiFetch<MonitoringDashboard>(
          `/api/v1/examiner/examinations/${examinationId}/monitor`,
          { cache: "no-store" },
        );
        setData(next);
        setSelectedCandidateId((current) =>
          next.candidates.some((candidate) => candidate.candidateId === current)
            ? current
            : (next.candidates[0]?.candidateId ?? ""),
        );
        setError("");
        if (manual) {
          toast("Monitoring snapshot refreshed", "info", { duration: 2400 });
        }
      } catch (err) {
        const message = resolveApiErrorMessage(
          err,
          {},
          "Monitoring data could not be reached. The last update remains visible.",
        );
        setError(message);
        if (manual) {
          toast("Refresh failed", "error", { description: message });
        }
      } finally {
        setRefreshing(false);
      }
    },
    [examinationId, toast],
  );

  useEffect(() => {
    const timer = window.setInterval(() => void refresh(false), 10_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  async function sendAnnouncement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAnnouncementNotice("");
    setError("");
    setSending(true);
    try {
      await apiFetch(
        `/api/v1/examiner/examinations/${examinationId}/announcements`,
        {
          method: "POST",
          body: { body: announcement },
        },
      );
      setAnnouncement("");
      setAnnouncementNotice("Announcement sent to enrolled candidates.");
      toast("Announcement sent", "success", {
        description: "Enrolled candidates will see it in their workspace.",
      });
      await refresh(false);
    } catch (err) {
      const message = resolveApiErrorMessage(
        err,
        {},
        "The announcement could not be sent. Your text is still available in the form.",
      );
      setError(message);
      toast("Announcement not sent", "error", { description: message });
    } finally {
      setSending(false);
    }
  }

  const countCards = [
    { label: "Enrolled", value: data.counts.enrolled, icon: Users, tone: "text-foreground" },
    { label: "Started", value: data.counts.started, icon: Radio, tone: "text-primary" },
    { label: "Submitted", value: data.counts.submitted, icon: Check, tone: "text-success" },
    { label: "Expired", value: data.counts.expired, icon: Clock3, tone: "text-warning" },
    { label: "Not started", value: data.counts.notStarted, icon: Clock3, tone: "text-muted-foreground" },
  ];

  return (
    <div className="space-y-8">
      <header className="flex flex-col justify-between gap-5 border-b border-border pb-7 sm:flex-row sm:items-end">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">
              Examination monitoring
            </p>
            <Badge dot pulse variant="primary">
              Auto-polling 10s
            </Badge>
          </div>
          <h1 className="mt-2 break-words font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
            {data.examination.title}
          </h1>
          <p className="mt-2.5 text-sm text-muted-foreground">
            Candidate progress and recorded events · All times UTC
          </p>
        </div>
        <Button
          disabled={refreshing}
          onClick={() => void refresh(true)}
          type="button"
          variant="outline"
        >
          <RefreshCw
            aria-hidden="true"
            className={`size-4 ${refreshing ? "animate-spin" : ""}`}
          />
          {refreshing ? "Refreshing…" : "Refresh"}
        </Button>
      </header>

      {error ? (
        <ErrorMessage
          onDismiss={() => setError("")}
          onRetry={() => void refresh(true)}
          variant="banner"
        >
          {error}
        </ErrorMessage>
      ) : null}

      <section
        aria-label="Candidate totals"
        className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
      >
        {countCards.map(({ label, value, icon: Icon, tone }) => (
          <Card className="p-4 sm:p-5" key={label}>
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
              <span>{label}</span>
              <Icon aria-hidden="true" className={`size-4 ${tone}`} />
            </div>
            <p className="mt-2.5 font-heading text-3xl font-semibold tabular-nums text-foreground">
              {value}
            </p>
          </Card>
        ))}
      </section>

      <section aria-labelledby="candidate-progress-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2
              className="font-heading text-2xl font-semibold tracking-tight"
              id="candidate-progress-heading"
            >
              Candidate progress
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              In-progress status comes from attempt records; it does not
              indicate a live connection.
            </p>
          </div>
          <p
            aria-live="polite"
            className="text-xs font-medium text-muted-foreground sm:text-sm"
          >
            {refreshing ? "Updating…" : `Updated ${formatDate(data.serverTime)} UTC`}
          </p>
        </div>

        {data.candidates.length > 0 ? (
          <>
            <div className="space-y-3 sm:hidden">
              {data.candidates.map((candidate) => {
                const selected = candidate.candidateId === selectedCandidateId;
                return (
                  <Card
                    className={`p-4 transition-colors ${
                      selected ? "ring-2 ring-primary/40" : ""
                    }`}
                    key={candidate.candidateId}
                  >
                    <button
                      aria-current={selected ? "true" : undefined}
                      className="w-full text-left focus-visible:outline-none"
                      onClick={() =>
                        setSelectedCandidateId(candidate.candidateId)
                      }
                      type="button"
                    >
                      <span className="flex items-center justify-between gap-3">
                        <span className="truncate font-medium text-foreground">
                          {candidate.email}
                        </span>
                        <Badge
                          dot={candidate.status === "IN_PROGRESS"}
                          pulse={candidate.status === "IN_PROGRESS"}
                          variant={candidateStatusVariants[candidate.status]}
                        >
                          {candidateStatusLabels[candidate.status]}
                        </Badge>
                      </span>
                      <div className="mt-3">
                        <AnimatedProgressBar
                          label={`Answered progress for ${candidate.email}`}
                          max={Math.max(1, candidate.questionCount)}
                          value={candidate.answeredCount}
                        />
                      </div>
                      <span className="mt-2.5 flex items-center justify-between text-xs text-muted-foreground">
                        <span>
                          {candidate.answeredCount} answered ·{" "}
                          {candidate.unansweredCount} unanswered
                        </span>
                        <span className="font-mono tabular-nums">
                          {candidate.status === "IN_PROGRESS"
                            ? formatRemaining(candidate.remainingSeconds)
                            : formatDate(candidate.startedAt)}
                        </span>
                      </span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {candidate.reviewCount} marked for review
                      </span>
                    </button>
                  </Card>
                );
              })}
            </div>

            <Card className="hidden overflow-hidden sm:block">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[790px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-border bg-surface-muted/45 text-xs uppercase tracking-wider text-muted-foreground">
                      <th className="px-5 py-3.5 font-semibold">Candidate</th>
                      <th className="px-4 py-3.5 font-semibold">Attempt</th>
                      <th className="px-4 py-3.5 font-semibold">Questions</th>
                      <th className="px-4 py-3.5 font-semibold">Review</th>
                      <th className="px-4 py-3.5 font-semibold">Remaining</th>
                      <th className="px-5 py-3.5 font-semibold">Started</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.candidates.map((candidate) => {
                      const selected =
                        candidate.candidateId === selectedCandidateId;
                      return (
                        <tr
                          className={`transition-colors ${
                            selected
                              ? "bg-primary-subtle/70"
                              : "hover:bg-surface-muted/40"
                          }`}
                          key={candidate.candidateId}
                        >
                          <td className="px-5 py-3.5">
                            <button
                              aria-current={selected ? "true" : undefined}
                              className="min-h-10 max-w-full text-left font-medium text-foreground underline-offset-4 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                              onClick={() =>
                                setSelectedCandidateId(candidate.candidateId)
                              }
                              type="button"
                            >
                              <span className="block max-w-[260px] truncate">
                                {candidate.email}
                              </span>
                            </button>
                          </td>
                          <td className="px-4 py-3.5">
                            <Badge
                              dot={candidate.status === "IN_PROGRESS"}
                              pulse={candidate.status === "IN_PROGRESS"}
                              variant={candidateStatusVariants[candidate.status]}
                            >
                              {candidateStatusLabels[candidate.status]}
                            </Badge>
                          </td>
                          <td className="px-4 py-3.5 tabular-nums">
                            <div className="min-w-36 space-y-1.5">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-medium text-foreground">
                                  {candidate.answeredCount} answered
                                </span>
                                <span className="text-muted-foreground">
                                  {candidate.unansweredCount} left
                                </span>
                              </div>
                              <AnimatedProgressBar
                                className="h-1.5"
                                label={`Answered progress for ${candidate.email}`}
                                max={Math.max(1, candidate.questionCount)}
                                value={candidate.answeredCount}
                              />
                            </div>
                          </td>
                          <td className="px-4 py-3.5 tabular-nums text-muted-foreground">
                            {candidate.reviewCount}
                          </td>
                          <td className="px-4 py-3.5 font-mono tabular-nums text-foreground">
                            {candidate.status === "IN_PROGRESS"
                              ? formatRemaining(candidate.remainingSeconds)
                              : "—"}
                          </td>
                          <td className="px-5 py-3.5 text-muted-foreground">
                            {formatDate(candidate.startedAt)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        ) : (
          <EmptyState
            description="Enroll candidates in this examination to track their live attempt progress and events."
            icon={Users}
            title="No candidates are enrolled in this examination."
          />
        )}
      </section>

      <section className="grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(320px,0.85fr)]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle id="attempt-details-heading">Attempt details</CardTitle>
              <CardDescription>
                Inspect timing, completion, and status for the selected
                candidate.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <AnimatedPanel panelKey={selectedCandidate?.candidateId ?? "none"}>
                {selectedCandidate ? (
                  selectedCandidate.status === "NOT_STARTED" ? (
                    <p className="rounded-xl border border-border bg-surface-muted/40 px-4 py-5 text-sm text-muted-foreground">
                      {selectedCandidate.email} has not started an attempt.
                    </p>
                  ) : (
                    <div className="space-y-5">
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-muted/40 px-4 py-3.5">
                        <div>
                          <p className="font-medium text-foreground">
                            {selectedCandidate.email}
                          </p>
                          <div className="mt-1.5">
                            <Badge
                              variant={
                                candidateStatusVariants[selectedCandidate.status]
                              }
                            >
                              {candidateStatusLabels[selectedCandidate.status]}
                            </Badge>
                          </div>
                        </div>
                        <span className="font-mono text-xl font-semibold tabular-nums text-foreground">
                          {formatRemaining(selectedCandidate.remainingSeconds)}
                        </span>
                      </div>
                      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                        <div className="rounded-xl border border-border/70 p-3">
                          <dt className="text-xs text-muted-foreground">
                            Started
                          </dt>
                          <dd className="mt-1 text-sm font-medium">
                            {formatDate(selectedCandidate.startedAt)}
                          </dd>
                        </div>
                        <div className="rounded-xl border border-border/70 p-3">
                          <dt className="text-xs text-muted-foreground">
                            Expires
                          </dt>
                          <dd className="mt-1 text-sm font-medium">
                            {formatDate(selectedCandidate.expiresAt)}
                          </dd>
                        </div>
                        <div className="rounded-xl border border-border/70 p-3">
                          <dt className="text-xs text-muted-foreground">
                            Answered
                          </dt>
                          <dd className="mt-1 text-sm font-semibold tabular-nums">
                            {selectedCandidate.answeredCount} /{" "}
                            {selectedCandidate.questionCount}
                          </dd>
                        </div>
                        <div className="rounded-xl border border-border/70 p-3">
                          <dt className="text-xs text-muted-foreground">
                            Marked for review
                          </dt>
                          <dd className="mt-1 text-sm font-semibold tabular-nums">
                            {selectedCandidate.reviewCount}
                          </dd>
                        </div>
                      </dl>
                      {selectedCandidate.submittedAt ? (
                        <p className="text-xs font-medium text-success sm:text-sm">
                          Submitted {formatDate(selectedCandidate.submittedAt)}{" "}
                          UTC
                        </p>
                      ) : null}
                    </div>
                  )
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Select an enrolled candidate to inspect their attempt.
                  </p>
                )}
              </AnimatedPanel>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle id="incident-review-heading">
                  Recorded events
                </CardTitle>
                {selectedCandidate ? (
                  <Badge variant="outline">
                    {selectedEvents.length} for this candidate
                  </Badge>
                ) : null}
              </div>
              <CardDescription>
                Browser signals are context for review, not evidence of
                misconduct.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {selectedEvents.length > 0 ? (
                <ol className="divide-y divide-border rounded-xl border border-border">
                  {selectedEvents.map((event) => (
                    <li className="px-4 py-3.5" key={event.id}>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-sm font-medium text-foreground">
                          {eventLabels[event.type]}
                        </p>
                        <time className="text-xs text-muted-foreground">
                          {formatDate(event.recordedAt)} UTC
                        </time>
                      </div>
                      <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
                        {event.context}
                      </p>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="rounded-xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
                  {selectedCandidate
                    ? "No events have been recorded for this candidate."
                    : "Select a candidate to review their recorded events."}
                </p>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle id="send-announcement-heading">
                Send an announcement
              </CardTitle>
              <CardDescription>
                Announcements appear inside enrolled candidates&apos;
                examination workspaces.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={(event) => void sendAnnouncement(event)}>
                <label
                  className="block text-sm font-medium text-foreground"
                  htmlFor="announcement-body"
                >
                  Announcement
                </label>
                <Textarea
                  className="mt-2 min-h-32"
                  id="announcement-body"
                  maxLength={2000}
                  onChange={(event) => setAnnouncement(event.target.value)}
                  placeholder="Share clarifications, timing updates, or instructions…"
                  required
                  value={announcement}
                />
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {announcement.length} / 2,000 characters
                  </p>
                  <Button
                    disabled={sending || announcement.trim().length === 0}
                    loading={sending}
                    loadingText="Sending…"
                    type="submit"
                  >
                    <Send aria-hidden="true" className="size-4" />
                    Send announcement
                  </Button>
                </div>
                {announcementNotice ? (
                  <p
                    aria-live="polite"
                    className="mt-3 flex items-center gap-2 text-sm text-success"
                    role="status"
                  >
                    <Check aria-hidden="true" className="size-4" />
                    {announcementNotice}
                  </p>
                ) : null}
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Bell aria-hidden="true" className="size-4 text-primary" />
                <CardTitle id="announcement-history-heading">
                  Announcement history
                </CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              {data.announcements.length > 0 ? (
                <ol className="divide-y divide-border rounded-xl border border-border">
                  {data.announcements.map((item) => (
                    <li className="px-4 py-3.5" key={item.id}>
                      <time className="text-xs font-medium text-muted-foreground">
                        {formatDate(item.publishedAt)} UTC
                      </time>
                      <p className="mt-1.5 whitespace-pre-wrap text-sm leading-6 text-foreground">
                        {item.body}
                      </p>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="rounded-xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
                  No announcements have been sent.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </section>
    </div>
  );
}
