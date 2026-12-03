// Images and PDFs attached to tickets and comments.
//
// The browser uploads each file straight to storage with a signed URL, like screenshots. Nothing is
// shown until the ticket or comment it belongs to is saved; at that point the file is looked up in
// storage, its size checked, and its record marked ready. A file that never arrives, or is over
// the limit, is never shown.
import { db } from "@crikket/db"
import { bugReportAttachment } from "@crikket/db/schema/bug-report"
import {
  ATTACHMENT_CONTENT_TYPES,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_COUNT,
  ATTACHMENT_MAX_NAME_LENGTH,
  type AttachmentContentType,
  EXTENSION_BY_TYPE,
} from "@crikket/shared/constants/attachments"
import { ORPCError } from "@orpc/server"
import { and, asc, eq, inArray, isNull } from "drizzle-orm"
import { nanoid } from "nanoid"
import { z } from "zod"
import { getStorageProvider } from "./storage"

export type AttachmentSource = "reporter" | "team" | "client"

export const attachmentFileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .transform((name) => name.slice(0, ATTACHMENT_MAX_NAME_LENGTH)),
  contentType: z.enum(ATTACHMENT_CONTENT_TYPES),
  size: z.number().int().positive().max(ATTACHMENT_MAX_BYTES),
})

export const attachmentFilesSchema = z
  .array(attachmentFileSchema)
  .max(ATTACHMENT_MAX_COUNT)

export const attachmentIdsSchema = z
  .array(z.string().min(1).max(40))
  .max(ATTACHMENT_MAX_COUNT)
  .default([])

export type AttachmentFile = z.infer<typeof attachmentFileSchema>

// A file planned for upload, kept on the widget's upload session until the ticket is saved.
export interface PlannedAttachment {
  id: string
  key: string
  name: string
  contentType: AttachmentContentType
  size: number
}

export interface AttachmentUploadTarget {
  id: string
  key: string
  method: "PUT"
  url: string
  headers: Record<string, string>
}

export interface AttachmentItem {
  id: string
  name: string
  contentType: string
  size: number
  // Signed; expires, so refetch rather than store.
  url: string
}

const plannedAttachmentSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  contentType: z.enum(ATTACHMENT_CONTENT_TYPES),
  size: z.number(),
})

export function parsePlannedAttachments(value: unknown): PlannedAttachment[] {
  const parsed = z.array(plannedAttachmentSchema).safeParse(value)
  return parsed.success ? parsed.data : []
}

function buildAttachmentKey(input: {
  organizationId: string
  bugReportId: string
  id: string
  contentType: AttachmentContentType
}): string {
  return `organizations/${input.organizationId}/bug-reports/${input.bugReportId}/attachments/${input.id}.${EXTENSION_BY_TYPE[input.contentType]}`
}

// Signed upload URLs for a batch of files, in the same order.
export async function planAttachmentUploads(input: {
  organizationId: string
  bugReportId: string
  files: AttachmentFile[]
}): Promise<{
  planned: PlannedAttachment[]
  uploads: AttachmentUploadTarget[]
}> {
  const storage = getStorageProvider()
  const planned = input.files.map((file) => {
    const id = nanoid(16)
    return {
      id,
      key: buildAttachmentKey({
        organizationId: input.organizationId,
        bugReportId: input.bugReportId,
        id,
        contentType: file.contentType,
      }),
      name: file.name,
      contentType: file.contentType,
      size: file.size,
    }
  })
  const uploads = await Promise.all(
    planned.map(async (file) => ({
      id: file.id,
      key: file.key,
      ...(await storage.createUploadUrl({
        filename: file.key,
        contentType: file.contentType,
      })),
    }))
  )
  return { planned, uploads }
}

// Throws unless every file is in storage and within the limit. Files are checked side by side.
export async function assertAttachmentsUploaded(
  files: Array<{ key: string }>
): Promise<Map<string, number>> {
  const storage = getStorageProvider()
  const sizes = await Promise.all(files.map((file) => storage.size(file.key)))
  const sizeByKey = new Map<string, number>()
  files.forEach((file, index) => {
    const size = sizes[index]
    if (size === null || size === undefined) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Attachment upload has not completed yet.",
      })
    }
    if (size > ATTACHMENT_MAX_BYTES || size === 0) {
      throw new ORPCError("BAD_REQUEST", {
        message: "An attachment is empty or over 10 MB.",
      })
    }
    sizeByKey.set(file.key, size)
  })
  return sizeByKey
}

// Comments: the files are recorded as pending straight away, against the ticket, and claimed by
// the comment when it is posted.
export async function createPendingAttachmentUploads(input: {
  organizationId: string
  bugReportId: string
  source: AttachmentSource
  uploadedById: string | null
  files: AttachmentFile[]
}): Promise<AttachmentUploadTarget[]> {
  if (input.files.length === 0) return []
  const { planned, uploads } = await planAttachmentUploads(input)
  await db.insert(bugReportAttachment).values(
    planned.map((file) => ({
      id: file.id,
      organizationId: input.organizationId,
      bugReportId: input.bugReportId,
      source: input.source,
      uploadedById: input.uploadedById,
      storageKey: file.key,
      fileName: file.name,
      contentType: file.contentType,
      sizeBytes: file.size,
    }))
  )
  return uploads
}

// The pending files a new comment will claim. Checked before the comment is saved, so a comment is
// never posted without the files it was sent with.
export async function findClaimableAttachments(input: {
  bugReportId: string
  source: AttachmentSource
  ids: string[]
}): Promise<Array<{ id: string; key: string; size: number }>> {
  const ids = [...new Set(input.ids)]
  if (ids.length === 0) return []
  const rows = await db
    .select({ id: bugReportAttachment.id, key: bugReportAttachment.storageKey })
    .from(bugReportAttachment)
    .where(
      and(
        inArray(bugReportAttachment.id, ids),
        eq(bugReportAttachment.bugReportId, input.bugReportId),
        eq(bugReportAttachment.source, input.source),
        eq(bugReportAttachment.status, "pending"),
        isNull(bugReportAttachment.commentId)
      )
    )
  if (rows.length !== ids.length) {
    throw new ORPCError("BAD_REQUEST", {
      message: "An attachment wasn't found. Remove it and add it again.",
    })
  }
  const sizes = await assertAttachmentsUploaded(rows)
  return rows.map((row) => ({ ...row, size: sizes.get(row.key) ?? 0 }))
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export async function claimAttachmentsForComment(
  tx: Tx,
  input: {
    commentId: string
    attachments: Array<{ id: string; key: string; size?: number }>
  }
): Promise<void> {
  for (const attachment of input.attachments) {
    await tx
      .update(bugReportAttachment)
      .set({
        commentId: input.commentId,
        status: "ready",
        ...(attachment.size ? { sizeBytes: attachment.size } : undefined),
      })
      .where(eq(bugReportAttachment.id, attachment.id))
  }
}

// Ready attachments of a ticket: the reporter's (commentId null) and each comment's.
export async function listReadyAttachments(bugReportId: string): Promise<{
  report: AttachmentItem[]
  byComment: Map<string, AttachmentItem[]>
}> {
  const rows = await db
    .select()
    .from(bugReportAttachment)
    .where(
      and(
        eq(bugReportAttachment.bugReportId, bugReportId),
        eq(bugReportAttachment.status, "ready")
      )
    )
    .orderBy(asc(bugReportAttachment.createdAt), asc(bugReportAttachment.id))

  const storage = getStorageProvider()
  const items = await Promise.all(
    rows.map(async (row) => ({
      commentId: row.commentId,
      item: {
        id: row.id,
        name: row.fileName,
        contentType: row.contentType,
        size: row.sizeBytes,
        url: await storage.getUrl(row.storageKey),
      } satisfies AttachmentItem,
    }))
  )

  const report: AttachmentItem[] = []
  const byComment = new Map<string, AttachmentItem[]>()
  for (const { commentId, item } of items) {
    if (!commentId) {
      report.push(item)
      continue
    }
    const list = byComment.get(commentId) ?? []
    list.push(item)
    byComment.set(commentId, list)
  }
  return { report, byComment }
}
