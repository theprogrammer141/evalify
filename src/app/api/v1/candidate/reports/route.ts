import { NextResponse } from "next/server";
import { authorizeApi } from "@/lib/auth/authorization";
import {
  listCandidateIssuedReports,
  listCandidatePublishedResults,
} from "@/lib/reports/service";

export async function GET() {
  const authorization = await authorizeApi("CANDIDATE");
  if (!authorization.authorized) return authorization.response;

  const [reports, results] = await Promise.all([
    listCandidateIssuedReports(authorization.user.id),
    listCandidatePublishedResults(authorization.user.id),
  ]);

  return NextResponse.json(
    { reports, results },
    { headers: { "Cache-Control": "no-store" } },
  );
}
