import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeApi } from "@/lib/auth/authorization";
import { removeCandidateEnrollment } from "@/lib/examinations/service";

type RouteContext = {
  params: Promise<{ id: string; candidateId: string }>;
};

export async function DELETE(_request: Request, { params }: RouteContext) {
  const authorization = await authorizeApi("EXAMINER");
  if (!authorization.authorized) return authorization.response;

  const { id, candidateId } = await params;
  if (
    !z.uuid().safeParse(id).success ||
    !z.uuid().safeParse(candidateId).success
  ) {
    return NextResponse.json(
      { error: "not_found" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }
  const result = await removeCandidateEnrollment(
    authorization.user.id,
    id,
    candidateId,
  );
  if (result.status === "not_found") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  if (result.status === "completed") {
    return NextResponse.json(
      { error: "examination_completed" },
      { status: 409 },
    );
  }
  if (result.status === "last_candidate") {
    return NextResponse.json(
      { error: "published_candidate_required" },
      { status: 409 },
    );
  }
  if (result.status === "attempt_started") {
    return NextResponse.json(
      { error: "candidate_attempt_exists" },
      { status: 409 },
    );
  }

  return NextResponse.json({ removed: true });
}