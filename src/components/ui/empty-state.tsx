import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-dashed border-border bg-card/70 px-6 py-12 text-left sm:px-10",
        className,
      )}
    >
      <span className="inline-flex size-11 items-center justify-center rounded-xl border border-border bg-surface-muted text-muted-foreground">
        <Icon aria-hidden="true" className="size-5" />
      </span>
      <h3 className="mt-5 font-heading text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
        {title}
      </h3>
      <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground sm:text-base">
        {description}
      </p>
      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  );
}
