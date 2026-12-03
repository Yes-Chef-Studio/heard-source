import { db } from "@crikket/db"
import { bugReport } from "@crikket/db/schema/bug-report"
import { normalizeCategory } from "@crikket/shared/constants/categories"
import {
  DEFAULT_PRIORITY,
  PRIORITY_OPTIONS,
  type Priority,
} from "@crikket/shared/constants/priorities"
import { ORPCError } from "@orpc/server"
import { eq } from "drizzle-orm"
import { listReadyAttachments } from "../lib/attachments"
import { resolveCaptureUrl } from "../lib/storage"
import {
  assertBugReportAccessById,
  assertVisibilityAccess,
  bugReportIdInputSchema,
  isStatus,
  statusValues,
} from "../lib/utils"
import { o } from "./context"

const priorityValues = Object.values(PRIORITY_OPTIONS) as [
  Priority,
  ...Priority[],
]

export const getBugReportById = o
  .input(bugReportIdInputSchema)
  .handler(async ({ context, input }) => {
    await assertBugReportAccessById({
      id: input.id,
      session: context.session,
    })

    const report = await db.query.bugReport.findFirst({
      where: eq(bugReport.id, input.id),
      with: {
        reporter: true,
        organization: true,
        archivedBy: { columns: { name: true } },
      },
    })

    if (!report) {
      throw new ORPCError("NOT_FOUND", { message: "Bug report not found" })
    }

    const visibility = assertVisibilityAccess({
      organizationId: report.organizationId,
      session: context.session,
      visibility: report.visibility,
    })
    const activeOrgId = context.session?.session.activeOrganizationId
    const canEdit =
      Boolean(context.session?.user) &&
      Boolean(activeOrgId) &&
      activeOrgId === report.organizationId

    const status = isStatus(report.status) ? report.status : statusValues[0]
    const priority = priorityValues.includes(report.priority as Priority)
      ? (report.priority as Priority)
      : DEFAULT_PRIORITY
    const [attachmentUrl, attachments] = await Promise.all([
      resolveCaptureUrl({ captureKey: report.captureKey }),
      listReadyAttachments(report.id),
    ])

    return {
      id: report.id,
      title: report.title,
      description: report.description,
      status,
      priority,
      category: normalizeCategory(report.category),
      tags: Array.isArray(report.tags) ? report.tags : [],
      url: report.url,
      attachmentUrl,
      attachmentType: report.attachmentType,
      // Files the reporter attached in the widget.
      files: attachments.report,
      submissionStatus: report.submissionStatus,
      debuggerIngestionStatus: report.debuggerIngestionStatus,
      debuggerIngestionError: report.debuggerIngestionError,
      visibility,
      canEdit,
      deviceInfo: report.deviceInfo,
      metadata: report.metadata,
      // Only the team can open an archived ticket.
      archived: report.archivedAt
        ? {
            at: report.archivedAt.toISOString(),
            by: report.archivedBy?.name ?? null,
          }
        : null,
      createdAt: report.createdAt.toISOString(),
      updatedAt: report.updatedAt.toISOString(),
      reporter: report.reporterName
        ? { name: report.reporterName, image: null }
        : report.reporter
          ? {
              name: report.reporter.name,
              image: report.reporter.image,
            }
          : null,
      // Only the team sees the reviewer's email, not public share links.
      reporterEmail: canEdit ? report.reporterEmail : null,
      organization: {
        name: report.organization.name,
        logo: report.organization.logo,
      },
    }
  })
