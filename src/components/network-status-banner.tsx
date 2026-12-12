"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { WifiOff } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useToast } from "@/components/feedback-provider";

function subscribe(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

function getSnapshot() {
  return navigator.onLine;
}

function getServerSnapshot() {
  return true;
}

export function NetworkStatusBanner() {
  const online = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const pathname = usePathname();
  const toast = useToast();
  const wasOfflineRef = useRef(false);

  // Candidate attempt workspace already renders its own dedicated resilience banner.
  const suppressBanner = pathname.startsWith("/candidate/attempt/");

  useEffect(() => {
    if (!online) {
      wasOfflineRef.current = true;
      if (!suppressBanner) {
        toast("You are offline", "warning", {
          id: "evalify-network-status",
          description: "Changes cannot be saved until your connection is restored.",
          duration: 6000,
        });
      }
      return;
    }

    if (wasOfflineRef.current) {
      wasOfflineRef.current = false;
      if (!suppressBanner) {
        toast("Connection restored", "success", {
          id: "evalify-network-status",
          description: "You are back online.",
          duration: 3500,
        });
      }
    }
  }, [online, suppressBanner, toast]);

  return (
    <AnimatePresence>
      {!online && !suppressBanner ? (
        <motion.div
          animate={{ height: "auto", opacity: 1 }}
          className="overflow-hidden border-b border-warning/30 bg-warning-subtle text-foreground"
          exit={{ height: 0, opacity: 0 }}
          initial={{ height: 0, opacity: 0 }}
          role="status"
        >
          <div className="mx-auto flex max-w-7xl items-center justify-center gap-2.5 px-4 py-2 text-xs font-medium sm:text-sm">
            <WifiOff aria-hidden="true" className="size-4 shrink-0 text-warning" />
            <span>
              No internet connection detected. Actions requiring the server will
              fail until connectivity returns.
            </span>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
