"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorMessage } from "@/components/ui/error-message";
import { useToast } from "@/components/feedback-provider";
import {
  ApiClientError,
  apiFetch,
  resolveApiErrorMessage,
} from "@/lib/http/client";

export function AttemptEntry({
  examinationId,
  available,
}: {
  examinationId: string;
  available: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [checkNonce, setCheckNonce] = useState(0);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void apiFetch<{ attempt?: { id: string } }>(
      `/api/v1/candidate/examinations/${examinationId}/attempt`,
      { cache: "no-store" },
    )
      .then((result) => {
        if (!active) return;
        if (result.attempt?.id) {
          router.replace(`/candidate/attempt/${result.attempt.id}`);
        } else {
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiClientError && err.status === 404) {
          setLoading(false);
          return;
        }
        setError(
          resolveApiErrorMessage(
            err,
            {},
            "Could not check the examination server. Try again.",
          ),
        );
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [examinationId, router, checkNonce]);

  function retryCheck() {
    setError(null);
    setLoading(true);
    setCheckNonce((current) => current + 1);
  }

  async function startAttempt() {
    setError(null);
    setStarting(true);
    try {
      const result = await apiFetch<{ attempt?: { id: string } }>(
        `/api/v1/candidate/examinations/${examinationId}/attempt`,
        { method: "POST" },
      );
      if (!result.attempt) {
        throw new Error("The examination could not be opened. Try again.");
      }
      toast("Examination started", "info", {
        description: "Loading your timed workspace…",
      });
      router.replace(`/candidate/attempt/${result.attempt.id}`);
    } catch (err) {
      const msg = resolveApiErrorMessage(
        err,
        {
          exam_not_available: "This examination is no longer available to start.",
        },
        "Connection lost. The examination was not confirmed as started.",
      );
      setError(msg);
      toast("Could not start examination", "error", { description: msg });
      setStarting(false);
    }
  }

  if (loading) {
    return (
      <div
        aria-busy="true"
        aria-label="Checking for an existing attempt"
        className="space-y-3 border-t border-border pt-6"
        role="status"
      >
        <Skeleton className="h-4 w-72" />
        <Skeleton className="h-11 w-44 rounded-lg" />
        <span className="sr-only">Checking for an existing attempt</span>
      </div>
    );
  }

  return (
    <section className="space-y-4 border-t border-border pt-6">
      {error ? (
        <ErrorMessage
          onDismiss={() => setError(null)}
          onRetry={retryCheck}
          variant="banner"
        >
          {error}
        </ErrorMessage>
      ) : null}
      <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
        Your answers are recorded by the examination server. The deadline
        continues during connection interruptions.
      </p>
      {available ? (
        <Button
          disabled={starting}
          loading={starting}
          loadingText="Opening examination…"
          onClick={() => void startAttempt()}
          size="lg"
          type="button"
        >
          Start examination
          <ArrowRight aria-hidden="true" data-icon="inline-end" />
        </Button>
      ) : (
        <p className="text-sm font-medium text-muted-foreground">
          This examination is not available to start right now.
        </p>
      )}
    </section>
  );
}
