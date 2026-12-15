import { NextResponse } from "next/server";
import { authorizeApi } from "@/lib/auth/authorization";
import { analyticsErrorResponse } from "@/lib/analytics/http";
import { getExaminerExaminationAnalytics } from "@/lib/analytics/service";
import {
  examinationIdParamSchema,
  parseQuestionAnalyticsSearchParams,
} from "@/lib/analytics/validation";

type RouteContext = {
  params: Promise<{ examinationId: string }>;
};

export async function GET(request: Request, context: RouteContext) {
  const authorization = await authorizeApi("EXAMINER");
  if (!authorization.authorized) return authorization.response;

  const { examinationId } = await context.params;
  if (!examinationIdParamSchema.safeParse(examinationId).success) {
    return NextResponse.json(
      { error: "invalid_request" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const parsedQuery = parseQuestionAnalyticsSearchParams(
    new URL(request.url).searchParams,
  );
  if (!parsedQuery.success) {
    return NextResponse.json(
      { error: "invalid_request" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const analytics = await getExaminerExaminationAnalytics(
      authorization.user.id,
      examinationId,
      parsedQuery.data,
    );
    return NextResponse.json(analytics, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return analyticsErrorResponse(error);
  }
}
