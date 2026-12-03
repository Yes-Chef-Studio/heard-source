import { db } from "@crikket/db"
import { user } from "@crikket/db/schema/auth"
import { bugReport, bugReportComment } from "@crikket/db/schema/bug-report"
import { ORPCError } from "@orpc/server"
import { and, asc, eq, sql } from "drizzle-orm"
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
import type { SessionContext } from "../lib/utils"
import { protectedProcedure } from "./context"
import { requireActiveOrgId } from "./helpers"

export interface BugReportCommentItem {
  id: string
  body: string
  createdAt: string
  // Team comments: the signed-in member. Client comments: id is null, name/email self-reported.
  author: {
    id: string | null
    name: string
    image: string | null
    email: string | null
  } | null
  source: "team" | "client"
  isOwn: boolean
  // Set when its author archived it: clients no longer see it.
  archivedAt: string | null
  attachments: AttachmentItem[]
}

// One thread per report, shared with the client on the project's share link.
// Team procedures: the report must belong to the viewer's active organization.
async function requireReportInOrg(reportId: string, organizationId: string) {
  const report = await db.query.bugReport.findFirst({
    where: and(
      eq(bugReport.id, reportId),
      eq(bugReport.organizationId, organizationId)
    ),
    columns: { id: true },
  })
  if (!report) {
    throw new ORPCError("NOT_FOUND", { message: "Report not found" })
  }
}

function resolveAuthor(row: {
  source: string
  authorId: string | null
  authorName: string | null
  authorImage: string | null
  clientName: string | null
  clientEmail: string | null
}): BugReportCommentItem["author"] {
  if (row.source === "client") {
    return {
      id: null,
      name: row.clientName ?? "Client",
      image: null,
      email: row.clientEmail,
    }
  }
  return row.authorId
    ? {
        id: row.authorId,
        name: row.authorName ?? "Unknown",
        image: row.authorImage ?? null,
        email: null,
      }
    : null
}

export const listBugReportComments = protectedProcedure
  .input(z.object({ bugReportId: z.string().min(1) }))
  .handler(async ({ context, input }): Promise<BugReportCommentItem[]> => {
    const organizationId = requireActiveOrgId(context.session)
    await requireReportInOrg(input.bugReportId, organizationId)

    const rows = await db
      .select({
        id: bugReportComment.id,
        body: bugReportComment.body,
        createdAt: bugReportComment.createdAt,
        authorId: user.id,
        authorName: user.name,
        authorImage: user.image,
        source: bugReportComment.source,
        clientName: bugReportComment.authorName,
        clientEmail: bugReportComment.authorEmail,
        archivedAt: bugReportComment.archivedAt,
      })
      .from(bugReportComment)
      .leftJoin(user, eq(user.id, bugReportComment.authorId))
      .where(
        and(
          eq(bugReportComment.bugReportId, input.bugReportId),
          eq(bugReportComment.organizationId, organizationId)
        )
      )
      .orderBy(asc(bugReportComment.createdAt))
    const { byComment } = await listReadyAttachments(input.bugReportId)

    return rows.map((row) => ({
      id: row.id,
      body: row.body,
      createdAt: row.createdAt.toISOString(),
      author: resolveAuthor(row),
      source: row.source === "client" ? "client" : "team",
      isOwn: row.authorId === context.session.user.id,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      attachments: byComment.get(row.id) ?? [],
    }))
  })

// Upload URLs for files to attach to the next comment. They show once the comment is posted.
export const createCommentAttachmentUploads = protectedProcedure
  .input(
    z.object({
      bugReportId: z.string().min(1),
      files: attachmentFilesSchema.min(1),
    })
  )
  .handler(async ({ context, input }): Promise<AttachmentUploadTarget[]> => {
    const organizationId = requireActiveOrgId(context.session)
    await requireReportInOrg(input.bugReportId, organizationId)
    return createPendingAttachmentUploads({
      organizationId,
      bugReportId: input.bugReportId,
      source: "team",
      uploadedById: context.session.user.id,
      files: input.files,
    })
  })

export const addBugReportComment = protectedProcedure
  .input(
    z.object({
      bugReportId: z.string().min(1),
      // May be empty when files are attached.
      body: z.string().trim().max(5000),
      attachmentIds: attachmentIdsSchema,
    })
  )
  .handler(async ({ context, input }): Promise<{ id: string }> => {
    const organizationId = requireActiveOrgId(context.session)
    await requireReportInOrg(input.bugReportId, organizationId)
    if (!input.body && input.attachmentIds.length === 0) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Write a comment or attach a file.",
      })
    }
    const attachments = await findClaimableAttachments({
      bugReportId: input.bugReportId,
      source: "team",
      ids: input.attachmentIds,
    })

    const id = nanoid(12)
    await db.transaction(async (tx) => {
      await tx.insert(bugReportComment).values({
        id,
        bugReportId: input.bugReportId,
        organizationId,
        authorId: context.session.user.id,
        source: "team",
        body: input.body,
      })
      await claimAttachmentsForComment(tx, { commentId: id, attachments })
    })
    return { id }
  })

// Authors can archive their own comments, and bring them back. The team still sees them; clients
// don't.
async function setCommentArchived(
  session: SessionContext,
  id: string,
  archived: boolean
): Promise<{ id: string }> {
  const organizationId = requireActiveOrgId(session)
  const updated = await db
    .update(bugReportComment)
    .set({
      // Database clock, like createdAt. Archiving twice keeps the first time.
      archivedAt: archived
        ? sql`coalesce(${bugReportComment.archivedAt}, now())`
        : null,
    })
    .where(
      and(
        eq(bugReportComment.id, id),
        eq(bugReportComment.organizationId, organizationId),
        eq(bugReportComment.authorId, session.user.id)
      )
    )
    .returning({ id: bugReportComment.id })

  if (updated.length === 0) {
    throw new ORPCError("NOT_FOUND", { message: "Comment not found" })
  }
  return { id }
}

export const archiveBugReportComment = protectedProcedure
  .input(z.object({ id: z.string().min(1) }))
  .handler(({ context, input }) =>
    setCommentArchived(context.session, input.id, true)
  )

export const restoreBugReportComment = protectedProcedure
  .input(z.object({ id: z.string().min(1) }))
  .handler(({ context, input }) =>
    setCommentArchived(context.session, input.id, false)
  )
