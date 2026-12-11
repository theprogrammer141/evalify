"use client";

import { useEffect } from "react";

type RuntimeModule = {
  default?: { init?: () => void };
  init?: () => void;
};

type MomentsModule = {
  mountAll?: (root?: ParentNode) => Promise<unknown>;
  unmountAll?: (root?: ParentNode) => void;
};

type FxModule = {
  unmountAll?: (root?: ParentNode) => void;
};

let systemModule: RuntimeModule | null = null;
let motionModule: RuntimeModule | null = null;
let layoutModule: RuntimeModule | null = null;
let runtimeBooted = false;

function importPublicModule<T>(path: string): Promise<T> {
  const url = new URL(path, window.location.origin).href;
  return import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url) as Promise<T>;
}

export function LandingPageRuntime() {
  useEffect(() => {
    let cancelled = false;
    let mounted = false;

    const start = async () => {
      // Wait a microtask so React Strict Mode's immediate dev cleanup cancels
      // the first invocation before loading or mutating the DOM.
      await Promise.resolve();
      if (cancelled) return;

      try {
        if (!runtimeBooted) {
          runtimeBooted = true;
          systemModule = await importPublicModule<RuntimeModule>("/assets/system.js");
          if (cancelled) return;

          const [motion, layout] = await Promise.all([
            importPublicModule<RuntimeModule>("/assets/motion/motion.js"),
            importPublicModule<RuntimeModule>("/assets/layout/layout.js"),
          ]);
          motionModule = motion;
          layoutModule = layout;
        } else {
          systemModule?.default?.init?.();
          if (document.querySelector("[data-moment]")) {
            const moments = await importPublicModule<MomentsModule>(
              "/assets/moments/moments.js",
            );
            if (cancelled) return;
            await moments.mountAll?.(document);
          }
          if (cancelled) return;
          motionModule?.default?.init?.();
          layoutModule?.default?.init?.();
        }
        mounted = true;
      } catch (error) {
        console.warn("LandingPageRuntime failed to initialize", error);
      }
    };

    void start();

    return () => {
      cancelled = true;
      if (!mounted) return;

      void Promise.all([
        document.querySelector("[data-fx-mounted]")
          ? importPublicModule<FxModule>("/assets/effects/fx.js").then((fx) => {
              fx.unmountAll?.(document);
            })
          : Promise.resolve(),
        document.querySelector("[data-moment-mounted]")
          ? importPublicModule<MomentsModule>("/assets/moments/moments.js").then(
              (moments) => {
                moments.unmountAll?.(document);
              },
            )
          : Promise.resolve(),
      ]).catch(() => {
        /* ignore cleanup failures on navigation */
      });
    };
  }, []);

  return null;
}
