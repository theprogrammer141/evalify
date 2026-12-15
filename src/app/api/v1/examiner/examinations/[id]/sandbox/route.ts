import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeApi } from "@/lib/auth/authorization";
import {
  invalidSandboxRequestResponse,
  sandboxErrorResponse,
} from "@/lib/sandbox/http";
import {
  getExaminerSandboxAttempt,
  startOrResetSandboxAttempt,
} from "@/lib/sandbox/service";
import { startSandboxSchema } from "@/lib/sandbox/validation";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
  const authorization = await authorizeApi("EXAMINER");
  if (!authorization.authorized) return authorization.response;

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return invalidSandboxRequestResponse();

  try {
    const sandbox = await getExaminerSandboxAttempt(authorization.user.id, id);
    return NextResponse.json(
      { sandbox },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}

export async function POST(request: Request, { params }: RouteContext) {
  const authorization = await authorizeApi("EXAMINER");
  if (!authorization.authorized) return authorization.response;

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return invalidSandboxRequestResponse();

  const rawBody = await request.json().catch(() => ({}));
  const parsed = startSandboxSchema.safeParse(rawBody ?? {});
  if (!parsed.success) return invalidSandboxRequestResponse();

  try {
    const sandbox = await startOrResetSandboxAttempt(
      authorization.user.id,
      id,
      { reset: parsed.data.reset },
    );
    return NextResponse.json(
      { sandbox },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return sandboxErrorResponse(error);
  }
}
