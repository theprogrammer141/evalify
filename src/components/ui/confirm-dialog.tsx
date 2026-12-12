"use client";

import { Dialog } from "radix-ui";
import { AlertTriangle, ShieldCheck, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { EVALIFY_EASE } from "@/components/ui/motion";

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  destructive = false,
  pending = false,
  confirmDisabled = false,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  pending?: boolean;
  confirmDisabled?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog.Root
      onOpenChange={(nextOpen) => {
        if (!pending) onOpenChange(nextOpen);
      }}
      open={open}
    >
      <AnimatePresence>
        {open ? (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild forceMount>
              <motion.div
                animate={{ opacity: 1 }}
                className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[3px]"
                exit={{ opacity: 0 }}
                initial={{ opacity: 0 }}
                transition={{ duration: 0.16, ease: EVALIFY_EASE }}
              />
            </Dialog.Overlay>
            <Dialog.Content
              asChild
              forceMount
              onEscapeKeyDown={(event) => {
                if (pending) event.preventDefault();
              }}
              onInteractOutside={(event) => {
                if (pending) event.preventDefault();
              }}
            >
              <motion.div
                animate={{ opacity: 1, scale: 1, y: 0 }}
                className="fixed left-1/2 top-1/2 z-50 w-[min(calc(100%-2rem),31rem)] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-2xl outline-none sm:p-7"
                exit={{ opacity: 0, scale: 0.97, y: 6 }}
                initial={{ opacity: 0, scale: 0.96, y: 10 }}
                transition={{ duration: 0.2, ease: EVALIFY_EASE }}
              >
                <div className="flex items-start gap-4">
                  <span
                    className={
                      destructive
                        ? "inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-destructive-subtle text-destructive"
                        : "inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary-subtle text-primary"
                    }
                  >
                    {destructive ? (
                      <AlertTriangle aria-hidden="true" className="size-5" />
                    ) : (
                      <ShieldCheck aria-hidden="true" className="size-5" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1 pr-6">
                    <Dialog.Title className="font-heading text-lg font-semibold tracking-tight text-foreground sm:text-xl">
                      {title}
                    </Dialog.Title>
                    <Dialog.Description className="mt-2 text-sm leading-6 text-muted-foreground">
                      {description}
                    </Dialog.Description>
                  </div>
                  <Dialog.Close asChild>
                    <button
                      aria-label="Close dialog"
                      className="absolute right-4 top-4 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-surface-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                      disabled={pending}
                      type="button"
                    >
                      <X aria-hidden="true" className="size-4" />
                    </button>
                  </Dialog.Close>
                </div>

                <div className="mt-7 flex flex-col-reverse justify-end gap-2.5 sm:flex-row">
                  <Button
                    disabled={pending}
                    onClick={() => onOpenChange(false)}
                    type="button"
                    variant="outline"
                  >
                    Cancel
                  </Button>
                  <Button
                    disabled={confirmDisabled}
                    loading={pending}
                    loadingText="Working…"
                    onClick={onConfirm}
                    type="button"
                    variant={destructive ? "destructive-solid" : "default"}
                  >
                    {confirmLabel}
                  </Button>
                </div>
              </motion.div>
            </Dialog.Content>
          </Dialog.Portal>
        ) : null}
      </AnimatePresence>
    </Dialog.Root>
  );
}
