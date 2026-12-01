// Archiving takes the place of deleting: the ticket, its comments and its files are all kept, and
// it can be restored. Archived tickets show only in the dashboard's Archived view.
import { db } from "@crikket/db"
import { bugReport } from "@crikket/db/schema/bug-report"
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm"
import { z } from "zod"
import { protectedProcedure } from "./context"
import { requireActiveOrgId } from "./helpers"

const idsInputSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(200),
})

export const archiveBugReports = protectedProcedure
  .input(idsInputSchema)
  .handler(async ({ context, input }): Promise<{ ids: string[] }> => {
    const organizationId = requireActiveOrgId(context.session)
    const archived = await db
      .update(bugReport)
      // Database clock, like createdAt.
      .set({ archivedAt: sql`now()`, archivedById: context.session.user.id })
      .where(
        and(
          eq(bugReport.organizationId, organizationId),
          inArray(bugReport.id, input.ids),
          // Archiving twice keeps who did it first, and when.
          isNull(bugReport.archivedAt)
        )
      )
      .returning({ id: bugReport.id })
    return { ids: archived.map((row) => row.id) }
  })

export const restoreBugReports = protectedProcedure
  .input(idsInputSchema)
  .handler(async ({ context, input }): Promise<{ ids: string[] }> => {
    const organizationId = requireActiveOrgId(context.session)
    const restored = await db
      .update(bugReport)
      .set({ archivedAt: null, archivedById: null })
      .where(
        and(
          eq(bugReport.organizationId, organizationId),
          inArray(bugReport.id, input.ids),
          isNotNull(bugReport.archivedAt)
        )
      )
      .returning({ id: bugReport.id })
    return { ids: restored.map((row) => row.id) }
  })
