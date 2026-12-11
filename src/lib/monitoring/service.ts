import {
  and,
  asc,
  desc,
  eq,
  inArray,
  lte,
  sql,
} from "drizzle-orm";
import { db } from "@/lib/db";
import {
  announcementReads,
  attemptAnswers,
  attempts,
  examinationAnnouncements,
  examinationEnrollments,
  examinations,
  monitoringEvents,
  users,
} from "@/lib/db/schema";
import { attemptSnapshotSchema } from "@/lib/attempts/validation";
import type {
  AnnouncementInput,
  MonitoringEventInput,
} from "@/lib/monitoring/validation";
import {
  getAttemptStatusCounts,
  getQuestionProgress,
} from "@/lib/monitoring/progress";

type Authorization = { userId: string; isAdmin: boolean };

async function findAccessibleExamination(
  examinationId: string,
  authorization: Authorization,
) {
  const conditions = [eq(examinations.id, examinationId)];
  if (!authorization.isAdmin) {
    conditions.push(eq(examinations.examinerId, authorization.userId));
  }
  const [examination] = await db
    .select()
    .from(examinations)
    .where(and(...conditions))
    .limit(1);
  return examination ?? null;
}

async function finalizeExpiredAttempts(examinationId: string, now: Date) {
  await db
    .update(attempts)
    .set({ status: "EXPIRED", finalizedAt: now })
    .where(
      and(
        eq(attempts.examinationId, examinationId),
        eq(attempts.status, "IN_PROGRESS"),
        lte(attempts.expiresAt, now),
      ),
    );
}

export async function getMonitoringDashboard(
  examinationId: string,
  authorization: Authorization,
) {
  const examination = await findAccessibleExamination(
    examinationId,
    authorization,
  );
  if (!examination) return null;

  const [clock] = await db
    .select({
      now: sql<Date>`clock_timestamp()`.mapWith(examinations.opensAt),
    })
    .from(examinations)
    .where(eq(examinations.id, examinationId))
    .limit(1);
  const now = clock?.now ?? new Date();

  await finalizeExpiredAttempts(examinationId, now);

  const [enrollments, examAttempts, events, announcements] = await Promise.all([
    db
      .select({
        candidateId: examinationEnrollments.candidateId,
        email: users.email,
      })
      .from(examinationEnrollments)
      .innerJoin(users, eq(examinationEnrollments.candidateId, users.id))
      .where(eq(examinationEnrollments.examinationId, examinationId))
      .orderBy(asc(users.email)),
    db
      .select()
      .from(attempts)
      .where(eq(attempts.examinationId, examinationId)),
    db
      .select({
        id: monitoringEvents.id,
        candidateEmail: users.email,
        type: monitoringEvents.type,
        context: monitoringEvents.context,
        recordedAt: monitoringEvents.recordedAt,
      })
      .from(monitoringEvents)
      .innerJoin(users, eq(monitoringEvents.candidateId, users.id))
      .where(eq(monitoringEvents.examinationId, examinationId))
      .orderBy(desc(monitoringEvents.recordedAt)),
    queryExaminerAnnouncements(examinationId),
  ]);

  const attemptIds = examAttempts.map((attempt) => attempt.id);
  const answers =
    attemptIds.length > 0
      ? await db
          .select({
            attemptId: attemptAnswers.attemptId,
            questionId: attemptAnswers.snapshotQuestionId,
            answer: attemptAnswers.answer,
            markedForReview: attemptAnswers.markedForReview,
          })
          .from(attemptAnswers)
          .where(inArray(attemptAnswers.attemptId, attemptIds))
      : [];

  const attemptByCandidate = new Map(
    examAttempts.map((attempt) => [attempt.candidateId, attempt]),
  );

  const candidates = enrollments.map(({ candidateId, email }) => {
    const attempt = attemptByCandidate.get(candidateId);
    if (!attempt) {
      return {
        candidateId,
        email,
        status: "NOT_STARTED" as const,
        startedAt: null,
        expiresAt: null,
        submittedAt: null,
        remainingSeconds: null,
        questionCount: 0,
        answeredCount: 0,
        unansweredCount: 0,
        reviewCount: 0,
      };
    }

    const parsedSnapshot = attemptSnapshotSchema.safeParse(attempt.snapshot);
    const questionIds = parsedSnapshot.success
      ? parsedSnapshot.data.questions.map((question) => question.id)
      : [];
    const answersForCandidate = answers.filter(
      (answer) => answer.attemptId === attempt.id,
    );
    const progress = getQuestionProgress(questionIds, answersForCandidate);

    return {
      candidateId,
      email,
      attemptId: attempt.id,
      status: attempt.status,
      startedAt: attempt.startedAt,
      expiresAt: attempt.expiresAt,
      submittedAt: attempt.status === "SUBMITTED" ? attempt.finalizedAt : null,
      remainingSeconds:
        attempt.status === "IN_PROGRESS"
          ? Math.max(
              0,
              Math.floor((attempt.expiresAt.getTime() - now.getTime()) / 1000),
            )
          : null,
      ...progress,
    };
  });
  const counts = getAttemptStatusCounts(
    candidates.map((candidate) => candidate.status),
  );

  return {
    examination: {
      id: examination.id,
      title: examination.title,
      startsAt: examination.opensAt,
      endsAt: examination.closesAt,
      status: examination.status,
    },
    serverTime: now,
    counts,
    candidates,
    events,
    announcements,
  };
}

export async function listAdminMonitorableExaminations() {
  return db
    .select({
      id: examinations.id,
      title: examinations.title,
      startsAt: examinations.opensAt,
      endsAt: examinations.closesAt,
      status: examinations.status,
      examinerEmail: users.email,
    })
    .from(examinations)
    .innerJoin(users, eq(examinations.examinerId, users.id))
    .where(eq(examinations.status, "PUBLISHED"))
    .orderBy(desc(examinations.updatedAt), asc(examinations.title));
}

export async function recordCandidateMonitoringEvent(
  candidateId: string,
  examinationId: string,
  input: MonitoringEventInput,
) {
  return db.transaction(async (transaction) => {
    const [attempt] = await transaction
      .select()
      .from(attempts)
      .where(
        and(
          eq(attempts.examinationId, examinationId),
          eq(attempts.candidateId, candidateId),
        ),
      )
      .for("update")
      .limit(1);
    if (!attempt) return { status: "not_found" as const };
    if (attempt.status !== "IN_PROGRESS")
      return { status: "finalized" as const };

    const [clock] = await transaction
      .select({
        now: sql<Date>`clock_timestamp()`.mapWith(examinations.opensAt),
      })
      .from(attempts)
      .where(eq(attempts.id, attempt.id))
      .limit(1);
    const now = clock?.now ?? new Date();

    if (attempt.expiresAt <= now) {
      await transaction
        .update(attempts)
        .set({ status: "EXPIRED", finalizedAt: now })
        .where(eq(attempts.id, attempt.id));
      return { status: "expired" as const };
    }

    const [event] = await transaction
      .insert(monitoringEvents)
      .values({
        examinationId,
        attemptId: attempt.id,
        candidateId,
        type: input.type,
        context: input.context,
      })
      .returning({ id: monitoringEvents.id });
    return { status: "recorded" as const, id: event.id };
  });
}

export async function listExaminerAnnouncements(
  examinationId: string,
  authorization: Authorization,
) {
  const accessible = await findAccessibleExamination(
    examinationId,
    authorization,
  );
  if (!accessible) return null;
  return queryExaminerAnnouncements(examinationId);
}

async function queryExaminerAnnouncements(examinationId: string) {
  return db
    .select({
      id: examinationAnnouncements.id,
      body: examinationAnnouncements.body,
      publishedAt: examinationAnnouncements.publishedAt,
      senderEmail: users.email,
    })
    .from(examinationAnnouncements)
    .innerJoin(users, eq(examinationAnnouncements.senderId, users.id))
    .where(eq(examinationAnnouncements.examinationId, examinationId))
    .orderBy(desc(examinationAnnouncements.publishedAt));
}

export async function createExaminerAnnouncement(
  examinationId: string,
  authorization: Authorization,
  input: AnnouncementInput,
) {
  return db.transaction(async (transaction) => {
    const conditions = [eq(examinations.id, examinationId)];
    if (!authorization.isAdmin) {
      conditions.push(eq(examinations.examinerId, authorization.userId));
    }
    const [examination] = await transaction
      .select()
      .from(examinations)
      .where(and(...conditions))
      .for("update")
      .limit(1);
    if (!examination) return { status: "not_found" as const };

    const now = new Date();
    if (
      examination.status !== "PUBLISHED" ||
      examination.opensAt > now ||
      examination.closesAt <= now
    ) {
      return { status: "unavailable" as const };
    }

    const [announcement] = await transaction
      .insert(examinationAnnouncements)
      .values({
        examinationId,
        senderId: authorization.userId,
        body: input.body,
      })
      .returning();
    return { status: "created" as const, announcement };
  });
}

export async function listCandidateAnnouncements(
  candidateId: string,
  examinationId: string,
) {
  const [enrollment] = await db
    .select({ id: examinationEnrollments.id })
    .from(examinationEnrollments)
    .innerJoin(
      examinations,
      eq(examinationEnrollments.examinationId, examinations.id),
    )
    .where(
      and(
        eq(examinationEnrollments.candidateId, candidateId),
        eq(examinationEnrollments.examinationId, examinationId),
        eq(examinations.status, "PUBLISHED"),
      ),
    )
    .limit(1);
  if (!enrollment) return null;

  return db
    .select({
      id: examinationAnnouncements.id,
      body: examinationAnnouncements.body,
      publishedAt: examinationAnnouncements.publishedAt,
      viewedAt: announcementReads.viewedAt,
    })
    .from(examinationAnnouncements)
    .leftJoin(
      announcementReads,
      and(
        eq(announcementReads.announcementId, examinationAnnouncements.id),
        eq(announcementReads.candidateId, candidateId),
      ),
    )
    .where(eq(examinationAnnouncements.examinationId, examinationId))
    .orderBy(desc(examinationAnnouncements.publishedAt));
}

export async function markCandidateAnnouncementRead(
  candidateId: string,
  examinationId: string,
  announcementId: string,
) {
  const [announcement] = await db
    .select({ id: examinationAnnouncements.id })
    .from(examinationAnnouncements)
    .innerJoin(
      examinationEnrollments,
      eq(
        examinationAnnouncements.examinationId,
        examinationEnrollments.examinationId,
      ),
    )
    .where(
      and(
        eq(examinationAnnouncements.id, announcementId),
        eq(examinationAnnouncements.examinationId, examinationId),
        eq(examinationEnrollments.candidateId, candidateId),
      ),
    )
    .limit(1);
  if (!announcement) return false;

  await db
    .insert(announcementReads)
    .values({ announcementId, candidateId })
    .onConflictDoNothing({
      target: [
        announcementReads.announcementId,
        announcementReads.candidateId,
      ],
    });
  return true;
}
