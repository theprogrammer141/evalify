import { NextResponse } from "next/server";
import { SandboxServiceError } from "@/lib/sandbox/service";

export function invalidSandboxRequestResponse() {
  return NextResponse.json(
    { error: "invalid_request" },
    { status: 400, headers: { "Cache-Control": "no-store" } },
  );
}

export function sandboxErrorResponse(error: unknown) {
  if (error instanceof SandboxServiceError) {
    return NextResponse.json(
      { error: error.code },
      { status: error.status, headers: { "Cache-Control": "no-store" } },
    );
  }

  console.error("[sandbox] unhandled error", error);
  return NextResponse.json(
    { error: "internal_error" },
    { status: 500, headers: { "Cache-Control": "no-store" } },
  );
}
