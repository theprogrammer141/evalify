import { NextResponse } from "next/server";
import { ImportParseError, MAX_IMPORT_FILE_BYTES } from "@/lib/imports/parser";
import { ImportServiceError } from "@/lib/imports/service";

export const MAX_IMPORT_REQUEST_BYTES = MAX_IMPORT_FILE_BYTES + 256 * 1024; // 2 MB file + multipart overhead

export function importErrorResponse(error: unknown): NextResponse {
  if (error instanceof ImportParseError) {
    return NextResponse.json(
      { error: error.code, message: error.message },
      { status: error.status, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (error instanceof ImportServiceError) {
    return NextResponse.json(
      { error: error.code, message: error.message },
      { status: error.status, headers: { "Cache-Control": "no-store" } },
    );
  }
  throw error;
}

async function readBoundedRequestBytes(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      throw new ImportParseError(
        "file_too_large",
        `The upload request exceeds the ${Math.round(MAX_IMPORT_FILE_BYTES / (1024 * 1024))} MB file size limit.`,
        413,
      );
    }
  }

  if (!request.body) {
    return new Uint8Array(0);
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new ImportParseError(
          "file_too_large",
          `The upload request exceeds the ${Math.round(MAX_IMPORT_FILE_BYTES / (1024 * 1024))} MB file size limit.`,
          413,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export async function readMultipartImportForm(request: Request): Promise<{
  bytes: Uint8Array;
  filename: string;
  mimeType: string;
  importType: string;
  examinationId: string | null;
  assignToExamination: boolean;
  duplicatePolicy: string;
  idempotencyKey: string;
  expectedPayloadHash: string | null;
  expectedPreviewStateHash: string | null;
}> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    throw new ImportParseError(
      "malformed_file",
      "Upload the import file using multipart/form-data.",
      400,
    );
  }

  const rawBody = await readBoundedRequestBytes(
    request,
    MAX_IMPORT_REQUEST_BYTES,
  );

  let formData: FormData;
  try {
    const bodyBuffer = new Uint8Array(rawBody);
    formData = await new Response(bodyBuffer, {
      headers: { "content-type": contentType },
    }).formData();
  } catch {
    throw new ImportParseError(
      "malformed_file",
      "The upload request could not be parsed. Please select the file again.",
      400,
    );
  }

  const fileEntry = formData.get("file");
  if (!(fileEntry instanceof File)) {
    throw new ImportParseError(
      "file_missing",
      "Select a CSV or JSON file to upload.",
      400,
    );
  }

  if (fileEntry.size > MAX_IMPORT_FILE_BYTES) {
    throw new ImportParseError(
      "file_too_large",
      `The uploaded file exceeds the ${Math.round(MAX_IMPORT_FILE_BYTES / (1024 * 1024))} MB limit. Split the import into smaller files.`,
      413,
    );
  }

  const bytes = new Uint8Array(await fileEntry.arrayBuffer());
  const readString = (key: string) => {
    const value = formData.get(key);
    return typeof value === "string" ? value.trim() : "";
  };

  const assignField = readString("assignToExamination");
  const examinationId = readString("examinationId") || null;

  return {
    bytes,
    filename: fileEntry.name,
    mimeType: fileEntry.type,
    importType: readString("importType"),
    examinationId,
    assignToExamination:
      assignField === "" ? Boolean(examinationId) : assignField === "true",
    duplicatePolicy: readString("duplicatePolicy") || "REJECT",
    idempotencyKey: readString("idempotencyKey"),
    expectedPayloadHash: readString("expectedPayloadHash") || null,
    expectedPreviewStateHash: readString("expectedPreviewStateHash") || null,
  };
}
