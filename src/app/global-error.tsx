"use client";

import { useEffect } from "react";

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="en">
      <head>
        <style>{`
          :root {
            color-scheme: light dark;
            --ge-bg: #eef0f3;
            --ge-card: #ffffff;
            --ge-ink: #0b0c0e;
            --ge-muted: #5d6470;
            --ge-border: #d5d9e2;
            --ge-primary: #1f2de6;
            --ge-primary-hover: #1723bf;
          }
          @media (prefers-color-scheme: dark) {
            :root {
              --ge-bg: #0b0c0e;
              --ge-card: #14161a;
              --ge-ink: #eef0f3;
              --ge-muted: #969da8;
              --ge-border: #262a33;
              --ge-primary: #4f63ff;
              --ge-primary-hover: #6779ff;
            }
          }
          body {
            margin: 0;
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
            background: var(--ge-bg);
            color: var(--ge-ink);
            font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
            padding: 24px;
            box-sizing: border-box;
          }
          .ge-card {
            width: 100%;
            max-width: 480px;
            background: var(--ge-card);
            border: 1px solid var(--ge-border);
            border-radius: 16px;
            padding: 32px;
            box-shadow: 0 12px 32px rgba(0, 0, 0, 0.08);
          }
          .ge-eyebrow {
            margin: 0;
            font-size: 12px;
            font-weight: 600;
            letter-spacing: 0.06em;
            text-transform: uppercase;
            color: var(--ge-muted);
          }
          .ge-title {
            margin: 12px 0 0;
            font-size: 26px;
            line-height: 1.2;
            letter-spacing: -0.025em;
          }
          .ge-body {
            margin: 12px 0 0;
            font-size: 14px;
            line-height: 1.6;
            color: var(--ge-muted);
          }
          .ge-btn {
            margin-top: 24px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            min-height: 44px;
            padding: 0 20px;
            border: 0;
            border-radius: 10px;
            background: var(--ge-primary);
            color: #ffffff;
            font-size: 14px;
            font-weight: 500;
            cursor: pointer;
          }
          .ge-btn:hover {
            background: var(--ge-primary-hover);
          }
        `}</style>
      </head>
      <body>
        <main className="ge-card">
          <p className="ge-eyebrow">Evalify</p>
          <h1 className="ge-title">Evalify is temporarily unavailable</h1>
          <p className="ge-body" role="alert">
            Something went wrong while opening the application. Please try
            again in a moment.
          </p>
          <button className="ge-btn" onClick={retry} type="button">
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
