"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";

export function RouteProgressBar() {
  const pathname = usePathname();
  const [navigating, setNavigating] = useState(false);
  const [progress, setProgress] = useState(0);
  const timerRef = useRef<number | null>(null);
  const hideRef = useRef<number | null>(null);
  const previousPathRef = useRef(pathname);

  useEffect(() => {
    function handleClick(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      const target = event.target as HTMLElement | null;
      const anchor = target?.closest("a");
      if (!anchor) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;

      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) {
        return;
      }

      try {
        const nextUrl = new URL(anchor.href, window.location.href);
        if (nextUrl.origin !== window.location.origin) return;
        if (
          nextUrl.pathname === window.location.pathname &&
          nextUrl.search === window.location.search
        ) {
          return;
        }
        if (nextUrl.pathname.startsWith("/api/")) return;

        if (hideRef.current) window.clearTimeout(hideRef.current);
        if (timerRef.current) window.clearInterval(timerRef.current);

        setNavigating(true);
        setProgress(24);
        timerRef.current = window.setInterval(() => {
          setProgress((current) => {
            if (current >= 88) return current;
            return current + Math.max(2, (90 - current) * 0.14);
          });
        }, 180);
      } catch {
        // Ignore malformed URLs.
      }
    }

    document.addEventListener("click", handleClick, true);
    return () => {
      document.removeEventListener("click", handleClick, true);
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (hideRef.current) window.clearTimeout(hideRef.current);
    };
  }, []);

  useEffect(() => {
    if (previousPathRef.current === pathname) return;
    previousPathRef.current = pathname;

    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }

    const frame = window.requestAnimationFrame(() => {
      setProgress(100);
      hideRef.current = window.setTimeout(() => {
        setNavigating(false);
        setProgress(0);
      }, 220);
    });

    return () => window.cancelAnimationFrame(frame);
  }, [pathname]);

  return (
    <AnimatePresence>
      {navigating ? (
        <motion.div
          animate={{ opacity: 1 }}
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 top-0 z-[120] h-[2.5px] bg-transparent"
          exit={{ opacity: 0 }}
          initial={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
        >
          <motion.div
            animate={{ width: `${progress}%` }}
            className="h-full bg-primary shadow-[0_0_10px_var(--primary)]"
            initial={{ width: "8%" }}
            transition={{ ease: [0.2, 0.8, 0.2, 1], duration: 0.2 }}
          />
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
