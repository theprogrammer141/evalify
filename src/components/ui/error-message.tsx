"use client";

import type { ReactNode } from "react";
import { CircleAlert, RotateCcw, X } from "lucide-react";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { EVALIFY_EASE } from "@/components/ui/motion";

export function ErrorMessage({
  children,
  title,
  issues,
  variant = "inline",
  onRetry,
  onDismiss,
  className,
}: {
  children?: ReactNode;
  title?: string;
  issues?: string[];
  variant?: "inline" | "banner";
  onRetry?: () => void;
  onDismiss?: () => void;
  className?: string;
}) {
  if (!children && (!issues || issues.length === 0)) return null;

  if (variant === "banner") {
    return (
      <motion.div
        animate={{ opacity: 1, y: 0 }}
        className={cn(
          "flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive-subtle px-4 py-3.5 text-sm text-foreground",
          className,
        )}
        initial={{ opacity: 0, y: -4 }}
        role="alert"
        transition={{ duration: 0.18, ease: EVALIFY_EASE }}
      >
        <CircleAlert
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-destructive"
        />
        <div className="min-w-0 flex-1 space-y-1.5">
          {title ? (
            <p className="font-semibold text-destructive">{title}</p>
          ) : null}
          {children ? (
            <p className="leading-5 text-foreground/90">{children}</p>
          ) : null}
          {issues && issues.length > 0 ? (
            <ul className="list-disc space-y-1 pl-4 text-xs leading-5 text-foreground/85">
              {issues.map((issue, index) => (
                <li key={`${issue}-${index}`}>{issue}</li>
              ))}
            </ul>
          ) : null}
          {onRetry ? (
            <div className="pt-1">
              <button
                className="inline-flex items-center gap-1.5 rounded-md border border-destructive/30 bg-card px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-surface-muted"
                onClick={onRetry}
                type="button"
              >
                <RotateCcw aria-hidden="true" className="size-3.5" />
                Try again
              </button>
            </div>
          ) : null}
        </div>
        {onDismiss ? (
          <button
            aria-label="Dismiss error"
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-card/70 hover:text-foreground"
            onClick={onDismiss}
            type="button"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        ) : null}
      </motion.div>
    );
  }

  return (
    <motion.p
      animate={{ opacity: 1, y: 0 }}
      className={cn(
        "flex items-start gap-2 text-sm text-destructive",
        className,
      )}
      initial={{ opacity: 0, y: -3 }}
      role="alert"
      transition={{ duration: 0.16, ease: EVALIFY_EASE }}
    >
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="leading-5">{children}</span>
    </motion.p>
  );
}
