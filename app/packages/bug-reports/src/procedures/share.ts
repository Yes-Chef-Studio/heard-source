// Public, no sign-in: a project's client share link (/p/<token>).
// Everything is scoped to the project behind the token, and only client-safe fields leave here:
// no priority, tags, debug logs or internal status names. The category (Copy, Functionality, ...)
// is shown: it describes the issue, not how the team is handling it. Comments are one shared thread.
import { db } from "@crikket/db"
import { user } from "@crikket/db/schema/auth"
import {
  bugReport,
  bugReportComment,
  capturePublicKey,
} from "@crikket/db/schema/bug-report"
import { TEAM_EMAIL_DOMAIN } from "@crikket/shared/config/site"
import {
  BUG_REPORT_SUBMISSION_STATUS_OPTIONS,
  CLIENT_STATUSES,
  type ClientStatus,
  statusesForClientStatus,
  toClientStatus,
} from "@crikket/shared/constants/bug-report"
import {
  type Category,
  normalizeCategory,
} from "@crikket/shared/constants/categories"
import { ORPCError } from "@orpc/server"
import { and, asc, count, desc, eq, inArray, isNull, sql } from "drizzle-orm"
import { nanoid } from "nanoid"
import { z } from "zod"
import {
  type AttachmentItem,
  type AttachmentUploadTarget,
  attachmentFilesSchema,
  attachmentIdsSchema,
  claimAttachmentsForComment,
  createPendingAttachmentUploads,
  findClaimableAttachments,
  listReadyAttachments,
} from "../lib/attachments"
import { createNotification } from "../lib/notifications"
import { resolveCaptureUrl } from "../lib/storage"
import { o } from "./context"
import { reportPage } from "./list-bug-reports"

const tokenSchema = z.string().min(16).max(100)
const clientStatusValues = CLIENT_STATUSES.map((s) => s.value) as [
  ClientStatus,
  ...ClientStatus[],
]

export interface SharedProject {
  name: string
  sites: string[]
  counts: Record<ClientStatus, number>
}

export interface SharedReportItem {
  id: string
  title: string
  description: string | null
  url: string | null
  page: string
  attachmentType: "video" | "screenshot" | null
  // Signed media URL; expires, so refetch rather than store.
  attachmentUrl: string | null
  reporterName: string | null
  status: ClientStatus
  category: Category | null
  commentCount: number
  createdAt: string
}

export interface SharedComment {
  id: string
  body: string
  createdAt: string
  authorName: string
  // "team" = posted by a signed-in Yes Chef member; "client" = self-reported name.
  source: "team" | "client"
  attachments: AttachmentItem[]
}

async function requireProjectByToken(token: string) {
  const project = await db.query.capturePublicKey.findFirst({
    where: and(
      eq(capturePublicKey.shareToken, token),
      isNull(capturePublicKey.archivedAt)
    ),
  })
  if (!project) {
    // Same answer for wrong, regenerated and disabled links, and archived projects.
    throw new ORPCError("NOT_FOUND", { message: "This link isn't active." })
  }
  return project
}

// Archived tickets leave the client link: no list entry, page, count or new comments.
const visibleReport = and(
  eq(bugReport.submissionStatus, BUG_REPORT_SUBMISSION_STATUS_OPTIONS.ready),
  isNull(bugReport.archivedAt)
)

// Tickets the Yes Chef team leave themselves (reporter email on the team's domain, or filed from
// a signed-in team account) are internal: the client link only shows what the client left.
const TEAM_EMAIL_PATTERN = `%@${TEAM_EMAIL_DOMAIN}`
const leftByClient = sql`(
  lower(coalesce(${bugReport.reporterEmail}, '')) NOT LIKE ${TEAM_EMAIL_PATTERN}
  AND NOT EXISTS (
    SELECT 1 FROM ${user}
    WHERE ${user.id} = ${bugReport.reporterId}
      AND lower(${user.email}) LIKE ${TEAM_EMAIL_PATTERN}
  )
)`

async function requireReportInProject(projectId: string, reportId: string) {
  // A plain select, not db.query: leftByClient's subquery needs the real table name.
  const [report] = await db
    .select()
    .from(bugReport)
    .where(
      and(
        eq(bugReport.id, reportId),
        eq(bugReport.capturePublicKeyId, projectId),
        visibleReport,
        leftByClient
      )
    )
    .limit(1)
  if (!report) {
    throw new ORPCError("NOT_FOUND", { message: "Ticket not found" })
  }
  return report
}

async function toSharedReport(
  report: typeof bugReport.$inferSelect,
  page: string,
  commentCount: number
): Promise<SharedReportItem> {
  return {
    id: report.id,
    title: report.title || "Untitled feedback",
    description: report.description,
    url: report.url,
    page,
    attachmentType:
      report.attachmentType === "video" ||
      report.attachmentType === "screenshot"
        ? report.attachmentType
        : null,
    attachmentUrl: await resolveCaptureUrl({ captureKey: report.captureKey }),
    reporterName: report.reporterName,
    status: toClientStatus(report.status),
    category: normalizeCategory(report.category),
    commentCount,
    createdAt: report.createdAt.toISOString(),
  }
}

export const getSharedProject = o
  .input(z.object({ token: tokenSchema }))
  .handler(async ({ input }): Promise<SharedProject> => {
    const project = await requireProjectByToken(input.token)
    const rows = await db
      .select({ status: bugReport.status, value: count() })
      .from(bugReport)
      .where(
        and(
          eq(bugReport.capturePublicKeyId, project.id),
          visibleReport,
          leftByClient
        )
      )
      .groupBy(bugReport.status)

    const counts = Object.fromEntries(
      clientStatusValues.map((value) => [value, 0])
    ) as Record<ClientStatus, number>
    for (const row of rows) {
      counts[toClientStatus(row.status)] += Number(row.value)
    }
    return { name: project.label, sites: project.allowedOrigins, counts }
  })

export const listSharedReports = o
  .input(
    z.object({
      token: tokenSchema,
      status: z.enum(clientStatusValues).optional(),
    })
  )
  .handler(async ({ input }): Promise<SharedReportItem[]> => {
    const project = await requireProjectByToken(input.token)
    const rows = await db
      .select({ report: bugReport, page: reportPage })
      .from(bugReport)
      .where(
        and(
          eq(bugReport.capturePublicKeyId, project.id),
          visibleReport,
          leftByClient,
          input.status
            ? inArray(bugReport.status, statusesForClientStatus(input.status))
            : undefined
        )
      )
      .orderBy(desc(bugReport.createdAt))
      .limit(500)

    const ids = rows.map((row) => row.report.id)
    const commentCounts = ids.length
      ? await db
          .select({ id: bugReportComment.bugReportId, value: count() })
          .from(bugReportComment)
          .where(
            and(
              inArray(bugReportComment.bugReportId, ids),
              isNull(bugReportComment.archivedAt)
            )
          )
          .groupBy(bugReportComment.bugReportId)
      : []
    const countById = new Map(commentCounts.map((c) => [c.id, Number(c.value)]))

    return Promise.all(
      rows.map((row) =>
        toSharedReport(row.report, row.page, countById.get(row.report.id) ?? 0)
      )
    )
  })

export const getSharedReport = o
  .input(z.object({ token: tokenSchema, reportId: z.string().min(1) }))
  .handler(
    async ({
      input,
    }): Promise<
      SharedReportItem & { files: AttachmentItem[]; comments: SharedComment[] }
    > => {
      const project = await requireProjectByToken(input.token)
      const report = await requireReportInProject(project.id, input.reportId)
      const [pageRow] = await db
        .select({ page: reportPage })
        .from(bugReport)
        .where(eq(bugReport.id, report.id))

      const comments = await db
        .select({
          id: bugReportComment.id,
          body: bugReportComment.body,
          createdAt: bugReportComment.createdAt,
          source: bugReportComment.source,
          clientName: bugReportComment.authorName,
          teamName: user.name,
        })
        .from(bugReportComment)
        .leftJoin(user, eq(user.id, bugReportComment.authorId))
        .where(
          and(
            eq(bugReportComment.bugReportId, report.id),
            isNull(bugReportComment.archivedAt)
          )
        )
        .orderBy(asc(bugReportComment.createdAt))
      const attachments = await listReadyAttachments(report.id)

      return {
        ...(await toSharedReport(
          report,
          pageRow?.page ?? "/",
          comments.length
        )),
        // Files the reporter attached in the widget.
        files: attachments.report,
        comments: comments.map((c) => ({
          attachments: attachments.byComment.get(c.id) ?? [],
          id: c.id,
          body: c.body,
          createdAt: c.createdAt.toISOString(),
          source: c.source === "client" ? "client" : "team",
          authorName:
            (c.source === "client" ? c.clientName : c.teamName) ?? "Unknown",
        })),
      }
    }
  )

// Simple in-memory limit per link: enough to stop a script flooding a project.
const COMMENT_WINDOW_MS = 10 * 60 * 1000
const COMMENTS_PER_WINDOW = 30
const recentComments = new Map<string, number[]>()

function assertCommentRateLimit(token: string) {
  const now = Date.now()
  const times = (recentComments.get(token) ?? []).filter(
    (t) => now - t < COMMENT_WINDOW_MS
  )
  if (times.length >= COMMENTS_PER_WINDOW) {
    throw new ORPCError("TOO_MANY_REQUESTS", {
      message: "Too many comments in a short time. Try again in a few minutes.",
    })
  }
  times.push(now)
  recentComments.set(token, times)
}

export const addSharedComment = o
  .input(
    z.object({
      token: tokenSchema,
      reportId: z.string().min(1),
      name: z.string().trim().min(1).max(100),
      email: z.string().trim().email().max(200),
      // May be empty when files are attached.
      body: z.string().trim().max(5000),
      attachmentIds: attachmentIdsSchema,
    })
  )
  .handler(async ({ input }): Promise<{ id: string }> => {
    const project = await requireProjectByToken(input.token)
    const report = await requireReportInProject(project.id, input.reportId)
    if (!input.body && input.attachmentIds.length === 0) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Write a comment or attach a file.",
      })
    }
    const attachments = await findClaimableAttachments({
      bugReportId: report.id,
      source: "client",
      ids: input.attachmentIds,
    })
    assertCommentRateLimit(input.token)

    const id = nanoid(12)
    await db.transaction(async (tx) => {
      await tx.insert(bugReportComment).values({
        id,
        bugReportId: report.id,
        organizationId: report.organizationId,
        authorId: null,
        source: "client",
        authorName: input.name,
        authorEmail: input.email,
        body: input.body,
      })
      await claimAttachmentsForComment(tx, { commentId: id, attachments })
    })

    await createNotification({
      organizationId: report.organizationId,
      type: "client_comment",
      bugReportId: report.id,
      commentId: id,
      capturePublicKeyId: project.id,
      actorName: input.name,
    })
    return { id }
  })

// Simple in-memory limit per link on uploads, like comments.
const UPLOAD_WINDOW_MS = 10 * 60 * 1000
const UPLOADS_PER_WINDOW = 40
const recentUploads = new Map<string, number[]>()

function assertUploadRateLimit(token: string, files: number) {
  const now = Date.now()
  const times = (recentUploads.get(token) ?? []).filter(
    (t) => now - t < UPLOAD_WINDOW_MS
  )
  if (times.length + files > UPLOADS_PER_WINDOW) {
    throw new ORPCError("TOO_MANY_REQUESTS", {
      message: "Too many files in a short time. Try again in a few minutes.",
    })
  }
  for (let i = 0; i < files; i++) times.push(now)
  recentUploads.set(token, times)
}

// Upload URLs for files a client attaches to their next comment. They show once it is posted.
export const createSharedAttachmentUploads = o
  .input(
    z.object({
      token: tokenSchema,
      reportId: z.string().min(1),
      files: attachmentFilesSchema.min(1),
    })
  )
  .handler(async ({ input }): Promise<AttachmentUploadTarget[]> => {
    const project = await requireProjectByToken(input.token)
    const report = await requireReportInProject(project.id, input.reportId)
    assertUploadRateLimit(input.token, input.files.length)
    return createPendingAttachmentUploads({
      organizationId: report.organizationId,
      bugReportId: report.id,
      source: "client",
      uploadedById: null,
      files: input.files,
    })
  })
