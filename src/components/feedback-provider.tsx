"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  CircleAlert,
  CircleCheck,
  Info,
  LoaderCircle,
} from "lucide-react";
import { Toaster, toast as sonnerToast } from "sonner";
import { useTheme } from "@/components/theme-provider";

export type ToastKind = "success" | "error" | "info" | "warning";

export type ToastOptions = {
  description?: string;
  duration?: number;
  id?: string | number;
  action?: {
    label: string;
    onClick: () => void;
  };
};

export type ToastFn = (
  message: string,
  kind?: ToastKind,
  options?: ToastOptions,
) => string | number;

type FeedbackContextValue = {
  toast: ToastFn;
  dismiss: (id?: string | number) => void;
  promise: typeof sonnerToast.promise;
};

const FeedbackContext = createContext<FeedbackContextValue | null>(null);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme();

  const toast: ToastFn = useCallback(
    (message, kind = "success", options) => {
      const sonnerOptions = {
        description: options?.description,
        duration: options?.duration ?? (kind === "error" ? 6500 : 4500),
        id: options?.id,
        action: options?.action
          ? {
              label: options.action.label,
              onClick: options.action.onClick,
            }
          : undefined,
      };

      switch (kind) {
        case "error":
          return sonnerToast.error(message, sonnerOptions);
        case "warning":
          return sonnerToast.warning(message, sonnerOptions);
        case "info":
          return sonnerToast.info(message, sonnerOptions);
        case "success":
        default:
          return sonnerToast.success(message, sonnerOptions);
      }
    },
    [],
  );

  const dismiss = useCallback((id?: string | number) => {
    sonnerToast.dismiss(id);
  }, []);

  const value = useMemo(
    () => ({
      toast,
      dismiss,
      promise: sonnerToast.promise,
    }),
    [toast, dismiss],
  );

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      <Toaster
        closeButton
        expand={false}
        icons={{
          success: <CircleCheck aria-hidden="true" className="size-4 text-success" />,
          error: <CircleAlert aria-hidden="true" className="size-4 text-destructive" />,
          warning: <AlertTriangle aria-hidden="true" className="size-4 text-warning" />,
          info: <Info aria-hidden="true" className="size-4 text-info" />,
          loading: <LoaderCircle aria-hidden="true" className="size-4 animate-spin text-primary" />,
        }}
        position="top-right"
        theme={resolvedTheme}
        toastOptions={{
          classNames: {
            toast:
              "group rounded-xl border border-border bg-card text-card-foreground shadow-lg font-sans",
            title: "text-sm font-medium text-foreground",
            description: "text-xs text-muted-foreground leading-5",
            actionButton:
              "rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary-hover",
            cancelButton:
              "rounded-md bg-surface-muted px-2.5 py-1.5 text-xs font-medium text-foreground",
            closeButton:
              "border border-border bg-card text-muted-foreground hover:bg-surface-muted hover:text-foreground",
          },
        }}
        visibleToasts={4}
      />
    </FeedbackContext.Provider>
  );
}

export function useToast(): ToastFn {
  const context = useContext(FeedbackContext);
  if (!context) {
    throw new Error("useToast must be used within a FeedbackProvider.");
  }
  return context.toast;
}

export function useFeedback() {
  const context = useContext(FeedbackContext);
  if (!context) {
    throw new Error("useFeedback must be used within a FeedbackProvider.");
  }
  return context;
}
