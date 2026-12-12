import { NextResponse } from "next/server";
import { authorizeApi } from "@/lib/auth/authorization";
import {
  importErrorResponse,
  readMultipartImportForm,
} from "@/lib/imports/http";
import { commitBulkImport } from "@/lib/imports/service";

export async function POST(request: Request) {
  const authorization = await authorizeApi("EXAMINER");
  if (!authorization.authorized) return authorization.response;

  try {
    const payload = await readMultipartImportForm(request);
    const result = await commitBulkImport({
      examinerId: authorization.user.id,
      importType: payload.importType,
      examinationId: payload.examinationId,
      assignToExamination: payload.assignToExamination,
      duplicatePolicy: payload.duplicatePolicy,
      idempotencyKey: payload.idempotencyKey,
      expectedPayloadHash: payload.expectedPayloadHash,
      expectedPreviewStateHash: payload.expectedPreviewStateHash,
      bytes: payload.bytes,
      filename: payload.filename,
      mimeType: payload.mimeType,
    });

    if (!result.committed) {
      return NextResponse.json(
        {
          error: "validation_failed",
          message:
            result.preview?.blockingReasons[0] ??
            "Import rejected during server validation; no records were committed.",
          ...result,
        },
        { status: 422, headers: { "Cache-Control": "no-store" } },
      );
    }

    return NextResponse.json(result, {
      status: result.replayed ? 200 : 201,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return importErrorResponse(error);
  }
}
