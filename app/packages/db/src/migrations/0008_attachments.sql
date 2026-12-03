CREATE TABLE "bug_report_attachment" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"bug_report_id" text NOT NULL,
	"comment_id" text,
	"source" text NOT NULL,
	"uploaded_by_id" text,
	"storage_key" text NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "bug_report_attachment_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
ALTER TABLE "bug_report_upload_session" ADD COLUMN "attachments" jsonb;--> statement-breakpoint
ALTER TABLE "bug_report_attachment" ADD CONSTRAINT "bug_report_attachment_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bug_report_attachment" ADD CONSTRAINT "bug_report_attachment_bug_report_id_bug_report_id_fk" FOREIGN KEY ("bug_report_id") REFERENCES "public"."bug_report"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bug_report_attachment" ADD CONSTRAINT "bug_report_attachment_comment_id_bug_report_comment_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."bug_report_comment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bug_report_attachment" ADD CONSTRAINT "bug_report_attachment_uploaded_by_id_user_id_fk" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bug_report_attachment_bugReportId_idx" ON "bug_report_attachment" USING btree ("bug_report_id");--> statement-breakpoint
CREATE INDEX "bug_report_attachment_commentId_idx" ON "bug_report_attachment" USING btree ("comment_id");--> statement-breakpoint
-- Attachments are kept like the tickets and comments they belong to (0007's function).
CREATE TRIGGER "bug_report_attachment_refuse_delete" BEFORE DELETE ON "bug_report_attachment" FOR EACH ROW EXECUTE FUNCTION "refuse_record_delete"();
