import { NextResponse } from "next/server";
import { sql } from "@/lib/db";

type HealthRow = {
  server_time: string;
};

export async function GET() {
  const startedAt = performance.now();

  try {
    const [row] = await sql<HealthRow[]>`
      select
        now()::text as server_time
    `;

    return NextResponse.json(
      {
        ok: true,
        service: "postgres",
        serverTime: row.server_time,
        latencyMs: Math.round(performance.now() - startedAt),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("[health/db] query failed", error);

    return NextResponse.json(
      { ok: false, service: "postgres", error: "database_unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
