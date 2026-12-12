import { NextResponse } from "next/server";
import { authorizeApi } from "@/lib/auth/authorization";
import { importErrorResponse } from "@/lib/imports/http";
import { listExaminerImportHistory } from "@/lib/imports/service";

export async function GET(request: Request) {
  const authorization = await authorizeApi("EXAMINER");
  if (!authorization.authorized) return authorization.response;

  try {
    const url = new URL(request.url);
    const examinationId = url.searchParams.get("examinationId")?.trim() || null;
    const imports = await listExaminerImportHistory(
      authorization.user.id,
      examinationId,
    );

    return NextResponse.json(
      { imports },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return importErrorResponse(error);
  }
}
