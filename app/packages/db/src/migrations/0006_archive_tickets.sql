ALTER TABLE "bug_report" ADD COLUMN "archived_at" timestamp;--> statement-breakpoint
ALTER TABLE "bug_report" ADD COLUMN "archived_by_id" text;--> statement-breakpoint
ALTER TABLE "bug_report" ADD CONSTRAINT "bug_report_archived_by_id_user_id_fk" FOREIGN KEY ("archived_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Tickets are archived, never deleted. This holds for every path, including deleting an organization.
-- To erase one on purpose (a legal request), run in the same session: SET heard.allow_ticket_delete = 'on'
CREATE FUNCTION "refuse_ticket_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('heard.allow_ticket_delete', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Tickets are archived, not deleted';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "bug_report_refuse_delete" BEFORE DELETE ON "bug_report" FOR EACH ROW EXECUTE FUNCTION "refuse_ticket_delete"();
