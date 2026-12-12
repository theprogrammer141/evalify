import type * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap transition-colors",
  {
    variants: {
      variant: {
        neutral: "border-border bg-surface-muted text-foreground/85",
        outline: "border-border bg-card text-foreground/85",
        primary: "border-primary/25 bg-primary-subtle text-primary",
        success: "border-success/25 bg-success-subtle text-success",
        warning: "border-warning/30 bg-warning-subtle text-warning",
        destructive:
          "border-destructive/30 bg-destructive-subtle text-destructive",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  },
);

const dotColors: Record<NonNullable<VariantProps<typeof badgeVariants>["variant"]>, string> = {
  neutral: "bg-muted-foreground",
  outline: "bg-muted-foreground",
  primary: "bg-primary",
  success: "bg-success",
  warning: "bg-warning",
  destructive: "bg-destructive",
};

export function Badge({
  className,
  variant = "neutral",
  dot = false,
  pulse = false,
  children,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & {
    dot?: boolean;
    pulse?: boolean;
  }) {
  const tone = variant ?? "neutral";
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props}>
      {dot ? (
        <span className="relative flex size-2 shrink-0" aria-hidden="true">
          {pulse ? (
            <span
              className={cn(
                "absolute inline-flex size-full animate-ping rounded-full opacity-60",
                dotColors[tone],
              )}
            />
          ) : null}
          <span
            className={cn(
              "relative inline-flex size-2 rounded-full",
              dotColors[tone],
            )}
          />
        </span>
      ) : null}
      {children}
    </span>
  );
}
