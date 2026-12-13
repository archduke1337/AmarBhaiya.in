"use server";

import { createQuizStartToken, verifyQuizStartToken } from "@amarbhaiya/server/quiz-token";
import { ID, Query } from "node-appwrite";
import { revalidatePath } from "next/cache";

import { requireAuth, requireRole } from "@amarbhaiya/server/appwrite/auth";
import { getUserRole } from "@amarbhaiya/server/appwrite/auth-utils";
import {
  getCourseRow,
  userCanManageCourse,
  userHasCourseAccess,
} from "@amarbhaiya/server/appwrite/access";
import { createNotificationEntry } from "@/server/actions/notifications";
import { APPWRITE_CONFIG } from "@amarbhaiya/server/appwrite/config";
import { executeDeletePlan } from "@amarbhaiya/server/appwrite/delete-plan";
import {
  listAllRows,
} from "@amarbhaiya/server/appwrite/row-pagination";
import { createAdminClient } from "@amarbhaiya/server/appwrite/server";
import { getCourseDetailPaths } from "@/lib/utils/cache-paths";
import { clampNumber, parseFiniteNumber } from "@/lib/utils/number";
import { actionSuccess, actionError, type ActionResult } from "@amarbhaiya/server/lib/errors/action-result";
import { handleActionError } from "@/lib/errors/error-handler";
import { revalidateEach } from "@/lib/utils/revalidate";
import type { AnyRow } from "@amarbhaiya/server/types/rows";

async function getQuizRow(quizId: string): Promise<AnyRow | null> {
  const { tablesDB } = await createAdminClient();

  try {
    return (await tablesDB.getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.quizzes,
      rowId: quizId,
    })) as AnyRow;
  } catch {
    return null;
  }
}

async function getQuizQuestionRows(
  tablesDB: Awaited<ReturnType<typeof createAdminClient>>["tablesDB"],
  quizId: string
): Promise<AnyRow[]> {
  return listAllRows<AnyRow>(tablesDB, APPWRITE_CONFIG.tables.quizQuestions, [
    Query.equal("quizId", [quizId]),
    Query.orderAsc("order"),
  ]);
}

// ── Attempt limits & timed-quiz tokens (LMS-07) ─────────────────────────────

/**
 * There is no maxAttempts column in the quizzes schema yet, so the
 * limit is read from the quiz row's `maxAttempts` field when present
 * and otherwise falls back to this default. STAKEHOLDER NUMBER:
 * confirm the intended default (and whether 0 should mean unlimited,
 * as implemented here) before adding a real column.
 */
const DEFAULT_QUIZ_MAX_ATTEMPTS = 3;

function resolvePassMark(quiz: AnyRow): number {
  const parsed = Number(quiz.passMark ?? 60);
  if (!Number.isFinite(parsed)) {
    return 60;
  }
  return Math.min(100, Math.max(0, parsed));
}

function resolveMaxAttempts(quiz: AnyRow): number {
  const raw = quiz.maxAttempts;
  if (raw === undefined || raw === null || raw === "") {
    return DEFAULT_QUIZ_MAX_ATTEMPTS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_QUIZ_MAX_ATTEMPTS;
  }
  // 0 means "no attempt limit" (same convention as timeLimit 0).
  if (parsed <= 0) {
    return 0;
  }
  return Math.floor(parsed);
}


// ── Types ───────────────────────────────────────────────────────────────────

export type QuizSummary = {
  id: string;
  lessonId: string;
  courseId: string;
  title: string;
  passMark: number;
  timeLimit: number;
  questionCount: number;
  /**
   * Signed timed-quiz start token (LMS-07). Only populated by
   * getQuizWithQuestions when timeLimit > 0; submit verifies it.
   */
  startToken?: string;
};

export type QuizQuestionItem = {
  id: string;
  text: string;
  type: string;
  options: string[];
  correctAnswer: string;
  order: number;
};

export type QuizAttemptResult = {
  id: string;
  score: number;
  passed: boolean;
  completedAt: string;
};

// ── Create Quiz (Instructor) ────────────────────────────────────────────────

export async function createQuizAction(formData: FormData): Promise<ActionResult> {
  const { user, role } = await requireRole(["admin", "instructor"]);

  const courseId = String(formData.get("courseId") ?? "");
  const lessonId = String(formData.get("lessonId") ?? "");
  const title = String(formData.get("title") ?? "").trim();
  const rawPassMark = parseFiniteNumber(formData.get("passMark"));
  const rawTimeLimit = parseFiniteNumber(formData.get("timeLimit"));
  const passMark = clampNumber(Math.round(rawPassMark ?? 60), 0, 100);
  const timeLimit = Math.max(0, Math.round(rawTimeLimit ?? 0));

  if (!courseId || !title) {
    return actionError("Course ID and title are required.");
  }
  if (!(await userCanManageCourse(courseId, role, user.$id))) {
    return actionError("You do not have permission to manage this course.");
  }

  try {
    const { tablesDB } = await createAdminClient();
    if (lessonId) {
      const lesson = (await tablesDB.getRow({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.lessons,
        rowId: lessonId,
      }).catch(() => null)) as AnyRow | null;

      if (!lesson || String(lesson.courseId ?? "") !== courseId) {
        return actionError("Lesson not found or does not belong to this course.");
      }
    }

    await tablesDB.createRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.quizzes,
      rowId: ID.unique(),
      data: {
        courseId,
        lessonId: lessonId || "",
        title,
        passMark,
        timeLimit,
      },
    });

    revalidatePath(`/instructor/courses/${courseId}/curriculum`);
    return actionSuccess();
  } catch (error) {
    return actionError(handleActionError(error, { category: "DATABASE", action: "createQuiz" }));
  }
}

// ── Add Question ────────────────────────────────────────────────────────────

export async function addQuizQuestionAction(
  formData: FormData
): Promise<ActionResult> {
  const { user, role } = await requireRole(["admin", "instructor"]);

  const quizId = String(formData.get("quizId") ?? "");
  const text = String(formData.get("text") ?? "").trim();
  const type = String(formData.get("type") ?? "mcq").trim().toLowerCase();
  const correctAnswer = String(formData.get("correctAnswer") ?? "").trim();

  const optionsRaw = String(formData.get("options") ?? "");
  const options = optionsRaw
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  const rawOrder = parseFiniteNumber(formData.get("order"));
  const order = Math.max(0, Math.trunc(rawOrder ?? 0));

  if (!quizId || !text || !correctAnswer) {
    return actionError("Quiz ID, question text, and correct answer are required.");
  }
  if (!["mcq", "true_false", "short_answer"].includes(type)) {
    return actionError("Unsupported question type.");
  }
  if (type === "mcq" && options.length < 2) {
    return actionError("Multiple-choice questions need at least two options.");
  }
  if (type === "mcq" && !options.some((option) => option.toLowerCase() === correctAnswer.toLowerCase())) {
    return actionError("The correct answer must match one of the options.");
  }

  try {
    const quiz = await getQuizRow(quizId);
    if (!quiz) {
      return actionError("Quiz not found.");
    }
    if (!(await userCanManageCourse(String(quiz.courseId ?? ""), role, user.$id))) {
      return actionError("You do not have permission to manage this quiz.");
    }

    const { tablesDB } = await createAdminClient();

    await tablesDB.createRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.quizQuestions,
      rowId: ID.unique(),
      data: {
        quizId,
        text,
        type,
        options,
        correctAnswer,
        order,
      },
    });

    revalidatePath("/instructor");
    return actionSuccess();
  } catch (error) {
    return actionError(handleActionError(error, { category: "DATABASE", action: "addQuizQuestion" }));
  }
}

// ── Get Quiz with Questions ─────────────────────────────────────────────────

export async function getQuizWithQuestions(quizId: string): Promise<{
  quiz: QuizSummary | null;
  questions: QuizQuestionItem[];
}> {
  const user = await requireAuth();
  const role = getUserRole(user);
  const { tablesDB } = await createAdminClient();

  try {
    const quiz = (await tablesDB.getRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.quizzes,
      rowId: quizId,
    })) as AnyRow;

    if (!(await userHasCourseAccess({ courseId: String(quiz.courseId ?? ""), userId: user.$id }))) {
      return { quiz: null, questions: [] };
    }

    const questionRows = await getQuizQuestionRows(tablesDB, quizId);
    const canReviewAnswers =
      role === "admin" ||
      (role === "instructor" &&
        (await userCanManageCourse(String(quiz.courseId ?? ""), role, user.$id)));

    const timeLimitRaw = Number(quiz.timeLimit ?? 0);
    const timeLimit = Number.isFinite(timeLimitRaw) && timeLimitRaw > 0 ? timeLimitRaw : 0;

    return {
      quiz: {
        id: quiz.$id,
        lessonId: String(quiz.lessonId ?? ""),
        courseId: String(quiz.courseId ?? ""),
        title: String(quiz.title ?? "Quiz"),
        passMark: resolvePassMark(quiz),
        timeLimit,
        questionCount: questionRows.length,
        startToken:
          timeLimit > 0 ? createQuizStartToken(quiz.$id, user.$id) : undefined,
      },
      questions: questionRows.map((q) => {
        return {
          id: q.$id,
          text: String(q.text ?? ""),
          type: String(q.type ?? "mcq"),
          options: Array.isArray(q.options) ? (q.options as string[]) : [],
          correctAnswer: canReviewAnswers ? String(q.correctAnswer ?? "") : "",
          order: Number(q.order ?? 0),
        };
      }),
    };
  } catch {
    return { quiz: null, questions: [] };
  }
}

// ── Get Quizzes for Course ──────────────────────────────────────────────────

export async function getCourseQuizzes(
  courseId: string
): Promise<QuizSummary[]> {
  const user = await requireAuth();
  const { tablesDB } = await createAdminClient();

  try {
    if (!(await userHasCourseAccess({ courseId, userId: user.$id }))) {
      return [];
    }

    const rows = await listAllRows<AnyRow>(tablesDB, APPWRITE_CONFIG.tables.quizzes, [
      Query.equal("courseId", [courseId]),
    ]);

    return rows.map((q) => {
      return {
        id: q.$id,
        lessonId: String(q.lessonId ?? ""),
        courseId: String(q.courseId ?? ""),
        title: String(q.title ?? "Quiz"),
        passMark: resolvePassMark(q),
        timeLimit: Number.isFinite(Number(q.timeLimit ?? 0)) ? Number(q.timeLimit ?? 0) : 0,
        questionCount: 0, // Not fetched here for performance
      };
    });
  } catch {
    return [];
  }
}

// ── Submit Quiz Attempt ─────────────────────────────────────────────────────

export async function submitQuizAttemptAction(
  formData: FormData
): Promise<ActionResult> {
  const user = await requireAuth();

  const quizId = String(formData.get("quizId") ?? "");
  if (!quizId) {
    return actionError("Quiz ID is required.");
  }

  const { tablesDB } = await createAdminClient();
  const quiz = await getQuizRow(quizId);
  if (!quiz) {
    return actionError("Quiz not found.");
  }
  if (!(await userHasCourseAccess({ courseId: String(quiz.courseId ?? ""), userId: user.$id }))) {
    return actionError("You do not have access to this course.");
  }

  const questions = await getQuizQuestionRows(tablesDB, quizId);
  if (questions.length === 0) {
    return actionError("This quiz has no questions.");
  }

  const passMark = resolvePassMark(quiz);

  const answers: string[] = [];
  let correct = 0;
  let unanswered = 0;

  for (const question of questions) {
    const answer = String(formData.get(`answer_${question.$id}`) ?? "");
    answers.push(answer);

    if (answer.trim().length === 0) {
      unanswered++;
    }

    if (
      answer.toLowerCase().trim() ===
      String(question.correctAnswer ?? "").toLowerCase().trim()
    ) {
      correct++;
    }
  }

  // LMS-07: every question must be answered; no attempt is persisted
  // for incomplete submissions.
  if (unanswered > 0) {
    return actionError(
      `Please answer all questions — ${unanswered} unanswered.`
    );
  }

  // LMS-07: enforce the attempt limit (quiz.maxAttempts if present,
  // else the documented default) against already-recorded attempts.
  const maxAttempts = resolveMaxAttempts(quiz);
  if (maxAttempts > 0) {
    try {
      const existingAttempts = await tablesDB.listRows({
        databaseId: APPWRITE_CONFIG.databaseId,
        tableId: APPWRITE_CONFIG.tables.quizAttempts,
        queries: [
          Query.equal("quizId", [quizId]),
          Query.equal("userId", [user.$id]),
          Query.limit(1),
        ],
      });
      // listRows `total` counts all matches; fall back to the page
      // length if a backend does not populate it.
      const attemptCount =
        typeof existingAttempts.total === "number"
          ? existingAttempts.total
          : existingAttempts.rows.length;
      if (attemptCount >= maxAttempts) {
        return actionError(
          `You have reached the maximum of ${maxAttempts} attempts for this quiz.`
        );
      }
    } catch {
      // If counting fails, do not record an attempt we cannot verify
      // against the limit — surface a retryable error instead.
      return actionError("Could not verify your previous attempts. Please try again.");
    }
  }

  // LMS-07: timed quizzes require the signed start token issued by
  // the quiz page; elapsed time is checked server-side (+ grace).
  const timeLimitRaw = Number(quiz.timeLimit ?? 0);
  const timeLimit =
    Number.isFinite(timeLimitRaw) && timeLimitRaw > 0 ? timeLimitRaw : 0;
  if (timeLimit > 0) {
    const tokenError = verifyQuizStartToken({
      token: String(formData.get("startToken") ?? ""),
      quizId,
      userId: user.$id,
      timeLimitMinutes: timeLimit,
    });
    if (tokenError) {
      return actionError(tokenError);
    }
  }

  const score = Math.round((correct / questions.length) * 100);
  const passed = score >= passMark;

  try {
    await tablesDB.createRow({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.quizAttempts,
      rowId: ID.unique(),
      data: {
        userId: user.$id,
        quizId,
        score,
        answers,
        completedAt: new Date().toISOString(),
        passed,
      },
    });

    try {
      await createNotificationEntry({
        userId: user.$id,
        type: "quiz_result",
        title: passed
          ? `You passed ${String(quiz.title ?? "your quiz")}`
          : `Retry ${String(quiz.title ?? "your quiz")}`,
        body: passed
          ? `Score ${score}% · Pass mark ${passMark}%`
          : `Score ${score}% · Pass mark ${passMark}% · Review the quiz and try again.`,
        link: `/app/quiz/${quizId}`,
      }, tablesDB);
    } catch {
      // Keep the saved attempt even if notification delivery fails.
    }

    revalidatePath("/app");
    revalidatePath("/app/dashboard");
    revalidatePath("/app/notifications");
    revalidatePath("/app/quizzes");
    revalidatePath(`/app/quiz/${quizId}`);
    return actionSuccess();
  } catch (error) {
    return actionError(handleActionError(error, { category: "DATABASE", action: "submitQuizAttempt" }));
  }
}

// ── Get User's Best Attempt ─────────────────────────────────────────────────

export async function getUserBestAttempt(
  quizId: string
): Promise<QuizAttemptResult | null> {
  const user = await requireAuth();
  const quiz = await getQuizRow(quizId);
  if (!quiz || !(await userHasCourseAccess({
    courseId: String(quiz.courseId ?? ""),
    userId: user.$id,
  }))) {
    return null;
  }

  const { tablesDB } = await createAdminClient();

  try {
    const result = await tablesDB.listRows({
      databaseId: APPWRITE_CONFIG.databaseId,
      tableId: APPWRITE_CONFIG.tables.quizAttempts,
      queries: [
        Query.equal("quizId", [quizId]),
        Query.equal("userId", [user.$id]),
        Query.orderDesc("score"),
        Query.limit(1),
      ],
    });

    const row = result.rows[0] as AnyRow | undefined;
    if (!row) return null;

    return {
      id: row.$id,
      score: Number(row.score ?? 0),
      passed: Boolean(row.passed),
      completedAt: String(row.completedAt ?? ""),
    };
  } catch {
    return null;
  }
}

// ── Delete Quiz ─────────────────────────────────────────────────────────────

export async function deleteQuizAction(formData: FormData): Promise<ActionResult> {
  const { user, role } = await requireRole(["admin", "instructor"]);

  const quizId = String(formData.get("quizId") ?? "");
  if (!quizId) {
    return actionError("Quiz ID is required.");
  }

  try {
    const quiz = await getQuizRow(quizId);
    if (!quiz) {
      return actionError("Quiz not found.");
    }
    if (!(await userCanManageCourse(String(quiz.courseId ?? ""), role, user.$id))) {
      return actionError("You do not have permission to manage this quiz.");
    }

    const { tablesDB, storage } = await createAdminClient();

    const [questionRows, attemptRows] = await Promise.all([
      getQuizQuestionRows(tablesDB, quizId),
      listAllRows<AnyRow>(tablesDB, APPWRITE_CONFIG.tables.quizAttempts, [
        Query.equal("quizId", [quizId]),
      ]),
    ]);
    const deleted = await executeDeletePlan({
      tablesDB,
      storage,
      plan: {
        stagedDeletes: [
          ...questionRows.map((question) => ({
            tableId: APPWRITE_CONFIG.tables.quizQuestions,
            rowId: question.$id,
          })),
          ...attemptRows.map((attempt) => ({
            tableId: APPWRITE_CONFIG.tables.quizAttempts,
            rowId: attempt.$id,
          })),
          {
            tableId: APPWRITE_CONFIG.tables.quizzes,
            rowId: quizId,
          },
        ],
        fileDeletes: [],
      },
      label: `quiz ${quizId}`,
    });
    if (!deleted) {
      return actionError("Failed to delete quiz.");
    }

    revalidatePath("/instructor");
    revalidatePath(`/instructor/courses/${String(quiz.courseId ?? "")}/curriculum`);
    revalidatePath("/app/quizzes");
    if (String(quiz.courseId ?? "")) {
      const course = await getCourseRow(String(quiz.courseId ?? ""));
      revalidateEach(
        getCourseDetailPaths(
          String(quiz.courseId ?? ""),
          typeof course?.slug === "string" ? course.slug : ""
        )
      );
    }
    if (String(quiz.lessonId ?? "")) {
      revalidatePath(
        `/app/learn/${String(quiz.courseId ?? "")}/${String(quiz.lessonId ?? "")}`
      );
    }
    return actionSuccess();
  } catch (error) {
    return actionError(handleActionError(error, { category: "DATABASE", action: "deleteQuiz" }));
  }
}
