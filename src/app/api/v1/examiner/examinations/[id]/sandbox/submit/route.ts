import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeApi } from "@/lib/auth/authorization";
import {
  invalidSandboxRequestResponse,
  sandboxErrorResponse,
} from "@/lib/sandbox/http";
import { submitSandboxAttempt } from "@/lib/sandbox/service";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(_request: Request, { params }: RouteContext) {
  const receivedAt = new Date();
  const authorization = await authorizeApi("EXAMINER");
  if (!authorization.authorized) return authorization.response;

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return invalidSandboxRequestResponse();

  try {
    const sandbox = await submitSandboxAttempt({
      examinerId: authorization.user.id,
      examinationId: id,
      receivedAt,
    });
    return NextResponse.json(
      { sandbox },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}
