import Image from "next/image";
import { cn } from "@/lib/utils";

export function BrandLogo({
  size = "md",
  subtitle,
  inverted = false,
  className,
}: {
  size?: "sm" | "md" | "lg";
  subtitle?: string;
  inverted?: boolean;
  className?: string;
}) {
  const iconSize = size === "sm" ? 24 : size === "lg" ? 36 : 28;
  const textClass =
    size === "sm"
      ? "text-base"
      : size === "lg"
        ? "text-2xl"
        : "text-lg";

  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <span
        className={cn(
          "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg p-0.5",
          inverted ? "bg-white/95 shadow-xs" : "bg-transparent",
        )}
      >
        <Image
          alt=""
          className="object-contain"
          height={iconSize}
          priority
          src="/evalify-mark.png"
          width={iconSize}
        />
      </span>
      <span className="flex flex-col leading-none">
        <span
          className={cn(
            "font-heading font-semibold tracking-tight",
            textClass,
            inverted ? "text-white" : "text-foreground",
          )}
        >
          Evalify
        </span>
        {subtitle ? (
          <span
            className={cn(
              "mt-1 text-[11px] font-medium tracking-wide",
              inverted ? "text-white/70" : "text-muted-foreground",
            )}
          >
            {subtitle}
          </span>
        ) : null}
      </span>
    </span>
  );
}
