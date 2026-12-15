import { NextResponse } from "next/server";
import { authorizeApi } from "@/lib/auth/authorization";
import { analyticsErrorResponse } from "@/lib/analytics/http";
import { getExaminerQuestionAnalyticsDetail } from "@/lib/analytics/service";
import {
  examinationIdParamSchema,
  questionKeyParamSchema,
} from "@/lib/analytics/validation";

type RouteContext = {
  params: Promise<{ examinationId: string; questionKey: string }>;
};

export async function GET(_request: Request, context: RouteContext) {
  const authorization = await authorizeApi("EXAMINER");
  if (!authorization.authorized) return authorization.response;

  const { examinationId, questionKey } = await context.params;
  if (
    !examinationIdParamSchema.safeParse(examinationId).success ||
    !questionKeyParamSchema.safeParse(questionKey).success
  ) {
    return NextResponse.json(
      { error: "invalid_request" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const detail = await getExaminerQuestionAnalyticsDetail(
      authorization.user.id,
      examinationId,
      questionKey,
    );
    return NextResponse.json(detail, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return analyticsErrorResponse(error);
  }
}
