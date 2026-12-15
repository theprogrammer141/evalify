import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeApi } from "@/lib/auth/authorization";
import { saveAttemptAnswerSchema } from "@/lib/attempts/validation";
import {
  invalidSandboxRequestResponse,
  sandboxErrorResponse,
} from "@/lib/sandbox/http";
import { saveSandboxAnswer } from "@/lib/sandbox/service";

type RouteContext = {
  params: Promise<{ id: string; questionId: string }>;
};

export async function PUT(request: Request, { params }: RouteContext) {
  const receivedAt = new Date();
  const authorization = await authorizeApi("EXAMINER");
  if (!authorization.authorized) return authorization.response;

  const { id, questionId } = await params;
  if (
    !z.uuid().safeParse(id).success ||
    !z.uuid().safeParse(questionId).success
  ) {
    return invalidSandboxRequestResponse();
  }

  const parsed = saveAttemptAnswerSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success) return invalidSandboxRequestResponse();

  try {
    const answer = await saveSandboxAnswer({
      examinerId: authorization.user.id,
      examinationId: id,
      questionId,
      receivedAt,
      ...parsed.data,
    });
    return NextResponse.json(
      { answer },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}
