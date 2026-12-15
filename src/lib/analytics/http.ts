import { NextResponse } from "next/server";
import { AnalyticsServiceError } from "@/lib/analytics/service";

export function analyticsErrorResponse(error: unknown): NextResponse {
  if (error instanceof AnalyticsServiceError) {
    return NextResponse.json(
      { error: error.code },
      {
        status: error.status,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }

  throw error;
}
