import { NextResponse } from "next/server";
import { ImportParseError, MAX_IMPORT_FILE_BYTES } from "@/lib/imports/parser";
import { ImportServiceError } from "@/lib/imports/service";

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
}> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    throw new ImportParseError(
      "malformed_file",
      "Upload the import file using multipart/form-data.",
      400,
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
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
  };
}
