import { LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";

const sizeMap = {
  xs: "size-3.5",
  sm: "size-4",
  md: "size-5",
  lg: "size-7",
};

export function Spinner({
  label = "Loading",
  size = "sm",
  variant = "inline",
  hideLabel = false,
  className,
}: {
  label?: string;
  size?: "xs" | "sm" | "md" | "lg";
  variant?: "inline" | "centered" | "overlay";
  hideLabel?: boolean;
  className?: string;
}) {
  const icon = (
    <LoaderCircle
      aria-hidden="true"
      className={cn("shrink-0 animate-spin text-current", sizeMap[size])}
    />
  );

  if (variant === "overlay") {
    return (
      <div
        aria-live="polite"
        className={cn(
          "absolute inset-0 z-20 flex flex-col items-center justify-center gap-2.5 rounded-xl bg-card/80 backdrop-blur-[2px]",
          className,
        )}
        role="status"
      >
        <span className="inline-flex size-10 items-center justify-center rounded-full border border-border bg-card text-primary shadow-sm">
          {icon}
        </span>
        {!hideLabel && (
          <span className="text-xs font-medium text-muted-foreground">
            {label}
          </span>
        )}
        {hideLabel && <span className="sr-only">{label}</span>}
      </div>
    );
  }

  if (variant === "centered") {
    return (
      <div
        aria-live="polite"
        className={cn(
          "flex flex-col items-center justify-center gap-3 py-10 text-muted-foreground",
          className,
        )}
        role="status"
      >
        <span className="inline-flex size-10 items-center justify-center rounded-full border border-border bg-card text-primary shadow-2xs">
          {icon}
        </span>
        {!hideLabel && <span className="text-sm font-medium">{label}</span>}
        {hideLabel && <span className="sr-only">{label}</span>}
      </div>
    );
  }

  return (
    <span
      aria-live="polite"
      className={cn("inline-flex items-center gap-2", className)}
      role="status"
    >
      {icon}
      <span className={hideLabel ? "sr-only" : undefined}>{label}</span>
    </span>
  );
}
