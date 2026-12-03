import { db } from "@crikket/db"
import {
  bugReport,
  bugReportAttachment,
  bugReportUploadSession,
} from "@crikket/db/schema/bug-report"
import {
  BUG_REPORT_DEBUGGER_INGESTION_STATUS_OPTIONS,
  BUG_REPORT_SUBMISSION_STATUS_OPTIONS,
  DEFAULT_BUG_REPORT_STATUS,
} from "@crikket/shared/constants/bug-report"
import { normalizeCategory } from "@crikket/shared/constants/categories"
import {
  DEFAULT_PRIORITY,
  PRIORITY_OPTIONS,
  type Priority,
} from "@crikket/shared/constants/priorities"
import { retryOnUniqueViolation } from "@crikket/shared/lib/server/retry-on-unique-violation"
import { ORPCError } from "@orpc/server"
import { and, eq, ne } from "drizzle-orm"
import { nanoid } from "nanoid"
import { z } from "zod"
import {
  buildCaptureArtifactKey,
  buildDebuggerArtifactKey,
} from "./artifact-storage"
import {
  type AttachmentUploadTarget,
  assertAttachmentsUploaded,
  attachmentFilesSchema,
  parsePlannedAttachments,
  planAttachmentUploads,
} from "./attachments"
import type { PersistBugReportDebuggerDataResult } from "./debugger"
import {
  assertCreateBugReportEntitlements,
  type CreateBugReportEntitlementInput,
} from "./entitlements"
import {
  processBugReportIngestionJob,
  queueBugReportIngestionJob,
} from "./ingestion-jobs"
import { createNotification, hasReportNotification } from "./notifications"
import { reporterEmailSchema } from "./reporter-email"
import { getStorageProvider } from "./storage"
import {
  buildFallbackTitle,
  formatDurationMs,
  metadataInputSchema,
  optionalText,
  visibilityValues,
} from "./utils"

const priorityValues = Object.values(PRIORITY_OPTIONS) as [
  Priority,
  ...Priority[],
]

const MAX_CONTENT_TYPE_LENGTH = 120
const MAX_CONTENT_ENCODING_LENGTH = 40
const BUG_REPORT_UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1000
const INLINE_INGESTION_GRACE_MS = 2 * 60 * 1000

const debuggerSummarySchema = z.object({
  actions: z.number().int().nonnegative(),
  logs: z.number().int().nonnegative(),
  networkRequests: z.number().int().nonnegative(),
})

export const createBugReportUploadSessionInputSchema = z.object({
  title: optionalText(200),
  description: optionalText(3000),
  priority: z.enum(priorityValues).default(DEFAULT_PRIORITY),
  // Optional. Anything that is not a known category is stored as none rather than rejected, so a
  // widget build that is older or newer than the server never loses a report over it.
  category: z
    .unknown()
    .optional()
    .transform((value) => normalizeCategory(value)),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  url: z.string().url().optional(),
  attachmentType: z.enum(["video", "screenshot"]),
  visibility: z.enum(visibilityValues).default("private"),
  // Who left the feedback (widget). Self-reported.
  reporter: z
    .object({
      name: z.string().trim().min(1).max(100),
      email: reporterEmailSchema,
    })
    .optional(),
  metadata: metadataInputSchema,
  deviceInfo: z
    .object({
      browser: z.string().optional(),
      os: z.string().optional(),
      viewport: z.string().optional(),
    })
    .optional(),
  captureContentType: z.string().max(MAX_CONTENT_TYPE_LENGTH).optional(),
  hasDebuggerPayload: z.boolean().default(false),
  debuggerSummary: debuggerSummarySchema.optional(),
  // Heard: images and PDFs the reporter attached in the widget (name, type, size).
  attachments: attachmentFilesSchema.optional(),
})

export const finalizeBugReportUploadInputSchema = z.object({
  id: z.string().min(1),
  captureContentType: z.string().max(MAX_CONTENT_TYPE_LENGTH).optional(),
  captureSizeBytes: z.number().int().nonnegative().optional(),
  debuggerSizeBytes: z.number().int().nonnegative().optional(),
  debuggerContentEncoding: z
    .string()
    .max(MAX_CONTENT_ENCODING_LENGTH)
    .optional(),
})

type CreateBugReportUploadSessionInput = z.infer<
  typeof createBugReportUploadSessionInputSchema
>
type FinalizeBugReportUploadInput = z.infer<
  typeof finalizeBugReportUploadInputSchema
>

function normalizeUploadMetadata(
  metadata: CreateBugReportUploadSessionInput["metadata"]
) {
  return {
    duration:
      metadata?.duration ??
      (typeof metadata?.durationMs === "number"
        ? formatDurationMs(metadata.durationMs)
        : undefined),
    durationMs: metadata?.durationMs,
    pageTitle: metadata?.pageTitle,
    sdkVersion: metadata?.sdkVersion,
    submittedVia: metadata?.submittedVia,
    thumbnailUrl: metadata?.thumbnailUrl,
  }
}

function buildEntitlementPayload(
  input: CreateBugReportUploadSessionInput
): CreateBugReportEntitlementInput {
  return {
    attachmentType: input.attachmentType,
    metadata: {
      durationMs: input.metadata?.durationMs,
    },
  }
}

// Heard: screenshots are stored as what they are. The snapshot renderer returns JPEG; annotated
// screenshots and screen-share captures are PNG; WebP is accepted too. Anything else claimed for a
// screenshot is stored as PNG rather than trusting an arbitrary type from the reporter's browser.
const SCREENSHOT_CONTENT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
])

function resolveCaptureContentType(input: {
  captureContentType?: string
  captureType: "video" | "screenshot"
}): string {
  if (input.captureType === "screenshot") {
    const normalized =
      input.captureContentType?.split(";")[0]?.trim().toLowerCase() ?? ""
    return SCREENSHOT_CONTENT_TYPES.has(normalized) ? normalized : "image/png"
  }

  return input.captureContentType || "video/webm"
}

export async function createBugReportUploadSession(input: {
  input: CreateBugReportUploadSessionInput
  organizationId: string
  reporterId?: string | null
  capturePublicKeyId?: string | null
  tags?: string[] | undefined
}): Promise<{
  bugReportId: string
  captureUpload: {
    headers: Record<string, string>
    key: string
    method: "PUT"
    url: string
  }
  debuggerUpload?: {
    headers: Record<string, string>
    key: string
    method: "PUT"
    url: string
  }
  // Same order as the attachments asked for.
  attachmentUploads: AttachmentUploadTarget[]
}> {
  await assertCreateBugReportEntitlements({
    organizationId: input.organizationId,
    payload: buildEntitlementPayload(input.input),
  })

  const storage = getStorageProvider()
  const normalizedMetadata = normalizeUploadMetadata(input.input.metadata)
  const inferredTitle =
    input.input.title ??
    input.input.metadata?.pageTitle?.trim() ??
    buildFallbackTitle(input.input.attachmentType)

  const captureContentType = resolveCaptureContentType({
    captureContentType: input.input.captureContentType,
    captureType: input.input.attachmentType,
  })

  const result = await retryOnUniqueViolation(async () => {
    const bugReportId = nanoid(12)
    const captureKey = buildCaptureArtifactKey({
      organizationId: input.organizationId,
      bugReportId,
      captureType: input.input.attachmentType,
      contentType: captureContentType,
    })
    const debuggerKey = input.input.hasDebuggerPayload
      ? buildDebuggerArtifactKey({
          organizationId: input.organizationId,
          bugReportId,
        })
      : null
    const attachmentPlan = await planAttachmentUploads({
      organizationId: input.organizationId,
      bugReportId,
      files: input.input.attachments ?? [],
    })

    await db.insert(bugReportUploadSession).values({
      id: bugReportId,
      organizationId: input.organizationId,
      reporterId: input.reporterId ?? null,
      reporterName: input.input.reporter?.name ?? null,
      reporterEmail: input.input.reporter?.email ?? null,
      capturePublicKeyId: input.capturePublicKeyId ?? null,
      title: inferredTitle,
      description: input.input.description,
      priority: input.input.priority,
      category: input.input.category ?? null,
      tags: input.tags,
      url: input.input.url,
      attachmentType: input.input.attachmentType,
      captureKey,
      captureContentType,
      debuggerKey,
      attachments: attachmentPlan.planned.length
        ? attachmentPlan.planned
        : null,
      visibility: input.input.visibility,
      deviceInfo: input.input.deviceInfo,
      metadata: {
        ...normalizedMetadata,
        debuggerSummary: input.input.debuggerSummary,
      },
      expiresAt: new Date(Date.now() + BUG_REPORT_UPLOAD_SESSION_TTL_MS),
    })

    const captureUpload = await storage.createUploadUrl({
      filename: captureKey,
      contentType: captureContentType,
    })

    const debuggerUpload = debuggerKey
      ? await storage.createUploadUrl({
          filename: debuggerKey,
          contentType: "application/json",
        })
      : null

    return {
      bugReportId,
      captureKey,
      captureUpload,
      debuggerKey,
      debuggerUpload,
      attachmentUploads: attachmentPlan.uploads,
    }
  })

  return {
    bugReportId: result.bugReportId,
    captureUpload: {
      ...result.captureUpload,
      key: result.captureKey,
    },
    debuggerUpload:
      result.debuggerKey && result.debuggerUpload
        ? {
            ...result.debuggerUpload,
            key: result.debuggerKey,
          }
        : undefined,
    attachmentUploads: result.attachmentUploads,
  }
}

// Widget reports (they come through a project's capture key) notify the team.
async function notifyNewWidgetReport(uploadSession: {
  id: string
  organizationId: string
  capturePublicKeyId: string | null
  reporterName: string | null
}): Promise<void> {
  if (!uploadSession.capturePublicKeyId) {
    return
  }
  await createNotification({
    organizationId: uploadSession.organizationId,
    type: "report_created",
    bugReportId: uploadSession.id,
    capturePublicKeyId: uploadSession.capturePublicKeyId,
    actorName: uploadSession.reporterName,
  })
}

export async function finalizeBugReportUpload(input: {
  input: FinalizeBugReportUploadInput
  organizationId: string
}): Promise<{
  debugger: PersistBugReportDebuggerDataResult
  id: string
  shareUrl: string
  warnings: string[]
}> {
  const uploadSession = await db.query.bugReportUploadSession.findFirst({
    where: and(
      eq(bugReportUploadSession.id, input.input.id),
      eq(bugReportUploadSession.organizationId, input.organizationId)
    ),
  })

  if (!uploadSession) {
    const saved = await resumeFinalizedReport(input)
    if (saved) return saved

    throw new ORPCError("NOT_FOUND", { message: "Bug report upload not found" })
  }

  if (uploadSession.expiresAt.getTime() <= Date.now()) {
    await db
      .delete(bugReportUploadSession)
      .where(eq(bugReportUploadSession.id, uploadSession.id))

    throw new ORPCError("BAD_REQUEST", {
      message: "Bug report upload session expired. Start a new submission.",
    })
  }

  // Heard: both uploads are looked up in storage at once; the reporter is waiting on this.
  const storage = getStorageProvider()
  const [hasCapture, hasDebugger] = await Promise.all([
    storage.exists(uploadSession.captureKey),
    uploadSession.debuggerKey
      ? storage.exists(uploadSession.debuggerKey)
      : true,
  ])
  if (!hasCapture) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Capture upload has not completed yet.",
    })
  }

  if (!hasDebugger) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Debugger upload has not completed yet.",
    })
  }

  // Heard: every attached file must be in storage, within the limit, before the ticket is saved.
  const attachments = parsePlannedAttachments(uploadSession.attachments)
  const attachmentSizes = await assertAttachmentsUploaded(attachments)

  // The type the upload URL was signed for is what the object was stored with; the finalize
  // request can only fill it in when the session has none.
  const captureContentType = resolveCaptureContentType({
    captureContentType:
      uploadSession.captureContentType ?? input.input.captureContentType,
    captureType:
      uploadSession.attachmentType === "screenshot" ? "screenshot" : "video",
  })
  const captureUploadedAt = new Date()
  const debuggerUploadedAt =
    uploadSession.debuggerKey && (input.input.debuggerSizeBytes ?? 0) > 0
      ? new Date()
      : null

  // Heard: the report, and the job that reads in its activity log, are saved together. If the
  // server stops right after this, the report is whole and the log is read in later.
  const ingestionJobId = await db.transaction(async (tx) => {
    await tx.insert(bugReport).values({
      id: uploadSession.id,
      organizationId: uploadSession.organizationId,
      reporterId: uploadSession.reporterId,
      reporterName: uploadSession.reporterName,
      reporterEmail: uploadSession.reporterEmail,
      capturePublicKeyId: uploadSession.capturePublicKeyId,
      title: uploadSession.title,
      description: uploadSession.description,
      priority: uploadSession.priority,
      category: uploadSession.category,
      tags: uploadSession.tags,
      url: uploadSession.url,
      attachmentType: uploadSession.attachmentType,
      captureKey: uploadSession.captureKey,
      captureContentType,
      captureSizeBytes: input.input.captureSizeBytes ?? null,
      captureUploadedAt,
      debuggerKey: uploadSession.debuggerKey,
      debuggerContentEncoding: input.input.debuggerContentEncoding ?? null,
      debuggerSizeBytes: input.input.debuggerSizeBytes ?? null,
      debuggerUploadedAt,
      debuggerIngestionStatus: uploadSession.debuggerKey
        ? BUG_REPORT_DEBUGGER_INGESTION_STATUS_OPTIONS.pending
        : BUG_REPORT_DEBUGGER_INGESTION_STATUS_OPTIONS.notUploaded,
      submissionStatus: uploadSession.debuggerKey
        ? BUG_REPORT_SUBMISSION_STATUS_OPTIONS.processing
        : BUG_REPORT_SUBMISSION_STATUS_OPTIONS.ready,
      visibility: uploadSession.visibility,
      deviceInfo: uploadSession.deviceInfo,
      status: DEFAULT_BUG_REPORT_STATUS,
      metadata: uploadSession.metadata,
    })

    if (attachments.length > 0) {
      await tx.insert(bugReportAttachment).values(
        attachments.map((file) => ({
          id: file.id,
          organizationId: uploadSession.organizationId,
          bugReportId: uploadSession.id,
          source: "reporter",
          storageKey: file.key,
          fileName: file.name,
          contentType: file.contentType,
          sizeBytes: attachmentSizes.get(file.key) ?? file.size,
          status: "ready",
        }))
      )
    }

    await tx
      .delete(bugReportUploadSession)
      .where(eq(bugReportUploadSession.id, uploadSession.id))

    if (!uploadSession.debuggerKey) return null
    const { jobId } = await queueBugReportIngestionJob(
      {
        bugReportId: uploadSession.id,
        organizationId: uploadSession.organizationId,
        // It is run right below; the scheduled pass only picks it up if that doesn't happen.
        delayMs: INLINE_INGESTION_GRACE_MS,
      },
      tx
    )
    return jobId
  })

  // Heard: the notification is written while the debugger data is read in, not before it.
  // (createNotification never rejects.)
  const [debuggerPersistence] = await Promise.all([
    ingestionJobId
      ? finalizeBugReportDebuggerIngestion(ingestionJobId)
      : createEmptyDebuggerPersistence(),
    notifyNewWidgetReport(uploadSession),
  ])

  const warnings = [...debuggerPersistence.warnings]

  // Heard: the report is saved with its picture and everything the reporter wrote, so it is ready
  // even if its activity log couldn't be read in (that is retried, and shown as failed until it
  // works). Refusing here would have the reporter send the same report again.
  await markReportReady(uploadSession.id)

  return {
    id: uploadSession.id,
    shareUrl: `/s/${uploadSession.id}`,
    warnings,
    debugger: debuggerPersistence,
  }
}

// Heard: the upload session is gone because an earlier attempt already saved the report, and the
// widget never heard back (the server restarted, the connection dropped). Picks up whatever that
// attempt didn't get to, so that asking again is safe: one report, one notification.
async function resumeFinalizedReport(input: {
  input: FinalizeBugReportUploadInput
  organizationId: string
}): Promise<{
  debugger: PersistBugReportDebuggerDataResult
  id: string
  shareUrl: string
  warnings: string[]
} | null> {
  const report = await db.query.bugReport.findFirst({
    where: and(
      eq(bugReport.id, input.input.id),
      eq(bugReport.organizationId, input.organizationId)
    ),
    columns: {
      capturePublicKeyId: true,
      id: true,
      organizationId: true,
      reporterName: true,
    },
  })
  if (!report) return null

  await markReportReady(report.id)
  if (!(await hasReportNotification(report.id))) {
    await notifyNewWidgetReport(report)
  }

  return {
    debugger: createEmptyDebuggerPersistence(),
    id: report.id,
    shareUrl: `/s/${report.id}`,
    warnings: [],
  }
}

async function markReportReady(bugReportId: string): Promise<void> {
  await db
    .update(bugReport)
    .set({
      submissionStatus: BUG_REPORT_SUBMISSION_STATUS_OPTIONS.ready,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(bugReport.id, bugReportId),
        ne(
          bugReport.submissionStatus,
          BUG_REPORT_SUBMISSION_STATUS_OPTIONS.ready
        )
      )
    )
}

async function finalizeBugReportDebuggerIngestion(
  jobId: string
): Promise<PersistBugReportDebuggerDataResult> {
  const result = await processBugReportIngestionJob({ jobId })

  if (result.status === "completed") {
    return result.debugger
  }

  return createEmptyDebuggerPersistence([
    "Failed to process debugger data for this report.",
  ])
}

function createEmptyDebuggerPersistence(
  warnings: string[] = []
): PersistBugReportDebuggerDataResult {
  return {
    requested: {
      actions: 0,
      logs: 0,
      networkRequests: 0,
    },
    persisted: {
      actions: 0,
      logs: 0,
      networkRequests: 0,
    },
    dropped: {
      actions: 0,
      logs: 0,
      networkRequests: 0,
    },
    warnings,
  }
}
