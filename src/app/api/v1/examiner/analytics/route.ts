import { NextResponse } from "next/server";
import { authorizeApi } from "@/lib/auth/authorization";
import { listExaminerAnalyticsExaminations } from "@/lib/analytics/service";

export async function GET() {
  const authorization = await authorizeApi("EXAMINER");
  if (!authorization.authorized) return authorization.response;

  const examinations = await listExaminerAnalyticsExaminations(
    authorization.user.id,
  );

  return NextResponse.json(
    { examinations },
    { headers: { "Cache-Control": "no-store" } },
  );
}
