import { relations, sql } from "drizzle-orm"
import {
  bigint,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core"
import { organization, user } from "./auth"

export const bugReport = pgTable(
  "bug_report",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    reporterId: text("reporter_id").references(() => user.id, {
      onDelete: "set null",
    }),
    // Who sent it from the widget. Self-reported, not verified.
    reporterName: text("reporter_name"),
    reporterEmail: text("reporter_email"),
    // The capture key the widget submitted with (null for dashboard uploads).
    capturePublicKeyId: text("capture_public_key_id").references(
      () => capturePublicKey.id,
      { onDelete: "set null" }
    ),
    title: text("title"),
    description: text("description"),
    status: text("status").default("to_do").notNull(), // see BUG_REPORT_STATUSES in @crikket/shared
    priority: text("priority").default("normal").notNull(), // high, normal, low
    category: text("category"), // optional; see CATEGORIES in @crikket/shared
    tags: text("tags").array(),
    url: text("url"),
    attachmentType: text("attachment_type"), // "video" or "screenshot"
    captureKey: text("capture_key"),
    captureContentType: text("capture_content_type"),
    captureSizeBytes: bigint("capture_size_bytes", { mode: "number" }),
    captureUploadedAt: timestamp("capture_uploaded_at"),
    thumbnailKey: text("thumbnail_key"),
    thumbnailContentType: text("thumbnail_content_type"),
    debuggerKey: text("debugger_key"),
    debuggerContentEncoding: text("debugger_content_encoding"),
    debuggerSizeBytes: bigint("debugger_size_bytes", { mode: "number" }),
    debuggerUploadedAt: timestamp("debugger_uploaded_at"),
    debuggerIngestionStatus: text("debugger_ingestion_status")
      .default("completed")
      .notNull(),
    debuggerIngestionError: text("debugger_ingestion_error"),
    debuggerIngestedAt: timestamp("debugger_ingested_at"),
    submissionStatus: text("submission_status").default("ready").notNull(),
    visibility: text("visibility").default("private").notNull(), // public | private
    metadata: jsonb("metadata"),
    deviceInfo: jsonb("device_info"), // browser, os, viewport, etc.
    // Tickets are never deleted, only archived: off the dashboard and the client link, kept in full.
    // The database refuses to delete them (trigger in migration 0006).
    archivedAt: timestamp("archived_at"),
    archivedById: text("archived_by_id").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("bug_report_organizationId_idx").on(table.organizationId),
    index("bug_report_reporterId_idx").on(table.reporterId),
    index("bug_report_capturePublicKeyId_idx").on(table.capturePublicKeyId),
    index("bug_report_submissionStatus_idx").on(table.submissionStatus),
    index("bug_report_debuggerIngestionStatus_idx").on(
      table.debuggerIngestionStatus
    ),
  ]
)

export const bugReportUploadSession = pgTable(
  "bug_report_upload_session",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    reporterId: text("reporter_id").references(() => user.id, {
      onDelete: "set null",
    }),
    // Who sent it from the widget. Self-reported, not verified.
    reporterName: text("reporter_name"),
    reporterEmail: text("reporter_email"),
    // The capture key the widget submitted with (null for dashboard uploads).
    capturePublicKeyId: text("capture_public_key_id").references(
      () => capturePublicKey.id,
      { onDelete: "set null" }
    ),
    title: text("title"),
    description: text("description"),
    priority: text("priority").default("normal").notNull(),
    category: text("category"),
    tags: text("tags").array(),
    url: text("url"),
    attachmentType: text("attachment_type").notNull(),
    visibility: text("visibility").default("private").notNull(),
    captureKey: text("capture_key").notNull(),
    captureContentType: text("capture_content_type").notNull(),
    debuggerKey: text("debugger_key"),
    // Files attached in the widget, waiting for their uploads: [{ id, key, name, contentType, size }].
    attachments: jsonb("attachments"),
    metadata: jsonb("metadata"),
    deviceInfo: jsonb("device_info"),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("bug_report_upload_session_organizationId_idx").on(
      table.organizationId
    ),
    index("bug_report_upload_session_expiresAt_idx").on(table.expiresAt),
  ]
)

export const bugReportLog = pgTable(
  "bug_report_log",
  {
    id: text("id").primaryKey(),
    bugReportId: text("bug_report_id")
      .notNull()
      .references(() => bugReport.id, { onDelete: "cascade" }),
    level: text("level").notNull(), // info, warn, error, debug
    message: text("message").notNull(),
    timestamp: timestamp("timestamp").notNull(),
    offset: integer("offset"), // ms from start of recording
    metadata: jsonb("metadata"),
  },
  (table) => [index("bug_report_log_bugReportId_idx").on(table.bugReportId)]
)

export const bugReportNetworkRequest = pgTable(
  "bug_report_network_request",
  {
    id: text("id").primaryKey(),
    bugReportId: text("bug_report_id")
      .notNull()
      .references(() => bugReport.id, { onDelete: "cascade" }),
    method: text("method").notNull(),
    url: text("url").notNull(),
    status: integer("status"),
    duration: integer("duration"), // in ms
    requestHeaders: jsonb("request_headers"),
    responseHeaders: jsonb("response_headers"),
    requestBody: text("request_body"),
    responseBody: text("response_body"),
    timestamp: timestamp("timestamp").notNull(),
    offset: integer("offset"), // ms from start of recording
  },
  (table) => [
    index("bug_report_network_request_bugReportId_idx").on(table.bugReportId),
  ]
)

export const bugReportAction = pgTable(
  "bug_report_action",
  {
    id: text("id").primaryKey(),
    bugReportId: text("bug_report_id")
      .notNull()
      .references(() => bugReport.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // click, input, navigation, etc.
    target: text("target"), // selector or element description
    timestamp: timestamp("timestamp").notNull(),
    offset: integer("offset"), // ms from start of recording
    metadata: jsonb("metadata"), // coordinates, key pressed, etc.
  },
  (table) => [index("bug_report_action_bugReportId_idx").on(table.bugReportId)]
)

export const bugReportArtifactCleanup = pgTable(
  "bug_report_artifact_cleanup",
  {
    id: text("id").primaryKey(),
    artifactKind: text("artifact_kind").notNull(),
    objectKey: text("object_key").notNull().unique(),
    attempts: integer("attempts").default(0).notNull(),
    nextAttemptAt: timestamp("next_attempt_at").defaultNow().notNull(),
    lastError: text("last_error"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("bug_report_artifact_cleanup_nextAttemptAt_idx").on(
      table.nextAttemptAt
    ),
  ]
)

export const bugReportIngestionJob = pgTable(
  "bug_report_ingestion_job",
  {
    id: text("id").primaryKey(),
    bugReportId: text("bug_report_id")
      .notNull()
      .references(() => bugReport.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    jobType: text("job_type").notNull(),
    status: text("status").default("pending").notNull(),
    attempts: integer("attempts").default(0).notNull(),
    nextAttemptAt: timestamp("next_attempt_at").defaultNow().notNull(),
    lastError: text("last_error"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("bug_report_ingestion_job_bugReportId_idx").on(table.bugReportId),
    index("bug_report_ingestion_job_status_idx").on(table.status),
    index("bug_report_ingestion_job_nextAttemptAt_idx").on(table.nextAttemptAt),
  ]
)

export const capturePublicKey = pgTable(
  "capture_public_key",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    key: text("key").notNull().unique(),
    label: text("label").notNull(),
    allowedOrigins: text("allowed_origins")
      .array()
      .default(sql`ARRAY[]::text[]`)
      .notNull(),
    status: text("status").default("active").notNull(),
    // A capture key is a project. This is the secret in its client share link; null = no link.
    shareToken: text("share_token").unique(),
    // The widget's "Report issue" tab colour on this project's sites, as #rrggbb. Null = default.
    widgetColor: text("widget_color"),
    // Projects are never deleted, only archived: the widget and the client link stop, the tickets
    // stay in the project. The database refuses to delete them (trigger in migration 0007).
    archivedAt: timestamp("archived_at"),
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    rotatedAt: timestamp("rotated_at"),
    revokedAt: timestamp("revoked_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("capture_public_key_organizationId_idx").on(table.organizationId),
    index("capture_public_key_status_idx").on(table.status),
  ]
)

// Team conversation on a report, shown on the report page in the dashboard.
export const bugReportComment = pgTable(
  "bug_report_comment",
  {
    id: text("id").primaryKey(),
    bugReportId: text("bug_report_id")
      .notNull()
      .references(() => bugReport.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    authorId: text("author_id").references(() => user.id, {
      onDelete: "set null",
    }),
    // "team" (signed-in member, authorId set) or "client" (share link, self-reported name).
    source: text("source").default("team").notNull(),
    authorName: text("author_name"),
    authorEmail: text("author_email"),
    body: text("body").notNull(),
    // Comments are never deleted: their author can archive them, which hides them from the client.
    // The database refuses to delete them (trigger in migration 0007).
    archivedAt: timestamp("archived_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("bug_report_comment_bugReportId_idx").on(
      table.bugReportId,
      table.createdAt
    ),
  ]
)

// Images and PDFs attached to a ticket: by the reporter in the widget (commentId null), or to a
// comment by the team (dashboard) or the client (share link). Uploaded straight to storage, then
// checked and marked ready when the ticket or comment is saved; "pending" ones were never used.
// Never deleted, like the ticket itself (trigger in migration 0008).
export const bugReportAttachment = pgTable(
  "bug_report_attachment",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    bugReportId: text("bug_report_id")
      .notNull()
      .references(() => bugReport.id, { onDelete: "cascade" }),
    commentId: text("comment_id").references(() => bugReportComment.id, {
      onDelete: "cascade",
    }),
    // "reporter" (widget), "team" (signed-in member) or "client" (share link).
    source: text("source").notNull(),
    uploadedById: text("uploaded_by_id").references(() => user.id, {
      onDelete: "set null",
    }),
    storageKey: text("storage_key").notNull().unique(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    status: text("status").default("pending").notNull(), // pending | ready
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("bug_report_attachment_bugReportId_idx").on(table.bugReportId),
    index("bug_report_attachment_commentId_idx").on(table.commentId),
  ]
)

// In-app notifications for the team: new reports and client comments.
export const notification = pgTable(
  "notification",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // report_created | client_comment
    bugReportId: text("bug_report_id").references(() => bugReport.id, {
      onDelete: "cascade",
    }),
    commentId: text("comment_id").references(() => bugReportComment.id, {
      onDelete: "cascade",
    }),
    capturePublicKeyId: text("capture_public_key_id").references(
      () => capturePublicKey.id,
      { onDelete: "set null" }
    ),
    actorName: text("actor_name"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("notification_org_createdAt_idx").on(
      table.organizationId,
      table.createdAt
    ),
  ]
)

// Per user and org: everything created after lastReadAt is unread.
export const notificationReadState = pgTable(
  "notification_read_state",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    lastReadAt: timestamp("last_read_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.organizationId] })]
)

export const bugReportRelations = relations(bugReport, ({ one, many }) => ({
  organization: one(organization, {
    fields: [bugReport.organizationId],
    references: [organization.id],
  }),
  reporter: one(user, {
    fields: [bugReport.reporterId],
    references: [user.id],
  }),
  archivedBy: one(user, {
    fields: [bugReport.archivedById],
    references: [user.id],
  }),
  logs: many(bugReportLog),
  networkRequests: many(bugReportNetworkRequest),
  actions: many(bugReportAction),
}))

export const bugReportLogRelations = relations(bugReportLog, ({ one }) => ({
  bugReport: one(bugReport, {
    fields: [bugReportLog.bugReportId],
    references: [bugReport.id],
  }),
}))

export const bugReportNetworkRequestRelations = relations(
  bugReportNetworkRequest,
  ({ one }) => ({
    bugReport: one(bugReport, {
      fields: [bugReportNetworkRequest.bugReportId],
      references: [bugReport.id],
    }),
  })
)

export const bugReportActionRelations = relations(
  bugReportAction,
  ({ one }) => ({
    bugReport: one(bugReport, {
      fields: [bugReportAction.bugReportId],
      references: [bugReport.id],
    }),
  })
)

export const capturePublicKeyRelations = relations(
  capturePublicKey,
  ({ one }) => ({
    organization: one(organization, {
      fields: [capturePublicKey.organizationId],
      references: [organization.id],
    }),
    creator: one(user, {
      fields: [capturePublicKey.createdBy],
      references: [user.id],
    }),
  })
)
