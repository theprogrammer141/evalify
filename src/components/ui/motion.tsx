"use client";

import type { ReactNode } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { cn } from "@/lib/utils";

export const EVALIFY_EASE: [number, number, number, number] = [0.2, 0.8, 0.2, 1];

export const FAST_TRANSITION = {
  duration: 0.18,
  ease: EVALIFY_EASE,
};

export const SMOOTH_TRANSITION = {
  duration: 0.24,
  ease: EVALIFY_EASE,
};

export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user" transition={SMOOTH_TRANSITION}>
      {children}
    </MotionConfig>
  );
}

export function PageEnter({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      animate={{ opacity: 1, y: 0 }}
      className={className}
      initial={{ opacity: 0, y: 8 }}
      transition={SMOOTH_TRANSITION}
    >
      {children}
    </motion.div>
  );
}

export function StaggerGroup({
  children,
  className,
  stagger = 0.035,
  as = "div",
}: {
  children: ReactNode;
  className?: string;
  stagger?: number;
  as?: "div" | "ul" | "ol";
}) {
  const Component =
    as === "ul" ? motion.ul : as === "ol" ? motion.ol : motion.div;
  return (
    <Component
      animate="visible"
      className={className}
      initial="hidden"
      variants={{
        hidden: {},
        visible: {
          transition: {
            staggerChildren: stagger,
          },
        },
      }}
    >
      {children}
    </Component>
  );
}

export function StaggerItem({
  children,
  className,
  as = "div",
}: {
  children: ReactNode;
  className?: string;
  as?: "div" | "li";
}) {
  const Component = as === "li" ? motion.li : motion.div;
  return (
    <Component
      className={className}
      variants={{
        hidden: { opacity: 0, y: 8 },
        visible: {
          opacity: 1,
          y: 0,
          transition: SMOOTH_TRANSITION,
        },
      }}
    >
      {children}
    </Component>
  );
}

export function AnimatedCollapse({
  open,
  children,
  className,
}: {
  open: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <AnimatePresence initial={false}>
      {open ? (
        <motion.div
          animate={{ height: "auto", opacity: 1 }}
          className={cn("overflow-hidden", className)}
          exit={{ height: 0, opacity: 0 }}
          initial={{ height: 0, opacity: 0 }}
          transition={FAST_TRANSITION}
        >
          {children}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

export function AnimatedPanel({
  panelKey,
  children,
  className,
}: {
  panelKey: string | number;
  children: ReactNode;
  className?: string;
}) {
  return (
    <AnimatePresence initial={false} mode="wait">
      <motion.div
        animate={{ opacity: 1, y: 0 }}
        className={className}
        exit={{ opacity: 0, y: -4 }}
        initial={{ opacity: 0, y: 6 }}
        key={panelKey}
        transition={FAST_TRANSITION}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

export function AnimatedProgressBar({
  value,
  max = 100,
  className,
  barClassName,
  label,
}: {
  value: number;
  max?: number;
  className?: string;
  barClassName?: string;
  label?: string;
}) {
  const safeMax = max > 0 ? max : 100;
  const pct = Math.max(0, Math.min(100, (value / safeMax) * 100));

  return (
    <div
      aria-label={label}
      aria-valuemax={safeMax}
      aria-valuemin={0}
      aria-valuenow={Math.round(value)}
      className={cn(
        "h-2 w-full overflow-hidden rounded-full bg-surface-muted",
        className,
      )}
      role="progressbar"
    >
      <motion.div
        animate={{ width: `${pct}%` }}
        className={cn("h-full rounded-full bg-primary", barClassName)}
        initial={false}
        transition={{ type: "spring", stiffness: 220, damping: 28 }}
      />
    </div>
  );
}
