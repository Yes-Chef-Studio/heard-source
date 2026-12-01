ALTER TABLE "bug_report_comment" ADD COLUMN "archived_at" timestamp;--> statement-breakpoint
ALTER TABLE "capture_public_key" ADD COLUMN "archived_at" timestamp;--> statement-breakpoint
-- Projects and comments are archived, never deleted, like tickets (0006, which also has the way around it).
CREATE FUNCTION "refuse_record_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('heard.allow_ticket_delete', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Projects and comments are archived, not deleted';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "capture_public_key_refuse_delete" BEFORE DELETE ON "capture_public_key" FOR EACH ROW EXECUTE FUNCTION "refuse_record_delete"();--> statement-breakpoint
CREATE TRIGGER "bug_report_comment_refuse_delete" BEFORE DELETE ON "bug_report_comment" FOR EACH ROW EXECUTE FUNCTION "refuse_record_delete"();
