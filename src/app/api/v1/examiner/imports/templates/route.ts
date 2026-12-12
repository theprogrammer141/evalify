import { NextResponse } from "next/server";
import { authorizeApi } from "@/lib/auth/authorization";
import {
  buildImportTemplate,
  importTypeSchema,
} from "@/lib/imports/validation";

export async function GET(request: Request) {
  const authorization = await authorizeApi("EXAMINER");
  if (!authorization.authorized) return authorization.response;

  const url = new URL(request.url);
  const rawType = (url.searchParams.get("type") ?? "").trim().toUpperCase();
  const rawFormat = (url.searchParams.get("format") ?? "").trim().toUpperCase();

  const parsedType = importTypeSchema.safeParse(rawType);
  if (!parsedType.success) {
    return NextResponse.json(
      {
        error: "invalid_import_type",
        message: "Template type must be QUESTIONS or CANDIDATES.",
      },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (rawFormat !== "CSV" && rawFormat !== "JSON") {
    return NextResponse.json(
      {
        error: "invalid_format",
        message: "Template format must be csv or json.",
      },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const template = buildImportTemplate(parsedType.data, rawFormat);

  return new Response(template.content, {
    status: 200,
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `attachment; filename="${template.filename}"`,
      "Content-Type": template.contentType,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
