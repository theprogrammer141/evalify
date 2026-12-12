import { NextResponse } from "next/server";
import { authorizeApi } from "@/lib/auth/authorization";
import {
  importErrorResponse,
  readMultipartImportForm,
} from "@/lib/imports/http";
import { previewBulkImport } from "@/lib/imports/service";

export async function POST(request: Request) {
  const authorization = await authorizeApi("EXAMINER");
  if (!authorization.authorized) return authorization.response;

  try {
    const payload = await readMultipartImportForm(request);
    const preview = await previewBulkImport({
      examinerId: authorization.user.id,
      importType: payload.importType,
      examinationId: payload.examinationId,
      assignToExamination: payload.assignToExamination,
      duplicatePolicy: payload.duplicatePolicy,
      bytes: payload.bytes,
      filename: payload.filename,
      mimeType: payload.mimeType,
    });

    return NextResponse.json(
      { preview },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return importErrorResponse(error);
  }
}
