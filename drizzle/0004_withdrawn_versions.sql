DROP INDEX "rule_versions_one_pending";--> statement-breakpoint
ALTER TABLE "rule_versions" ADD COLUMN "withdrawn_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "rule_versions_one_pending" ON "rule_versions" USING btree ("rule_id") WHERE "rule_versions"."approved_at" is null and "rule_versions"."withdrawn_at" is null;--> statement-breakpoint
ALTER TABLE "rule_versions" ADD CONSTRAINT "rule_versions_approved_or_withdrawn" CHECK ("rule_versions"."approved_at" is null or "rule_versions"."withdrawn_at" is null);--> statement-breakpoint
-- A withdrawn version never changes either (ADR 0002, amendment of 2026-12-10). The trigger and its
-- function are renamed to say so.
DROP TRIGGER rule_versions_approved_immutable ON rule_versions;--> statement-breakpoint
DROP FUNCTION rulark_forbid_changing_approved_version();--> statement-breakpoint
CREATE FUNCTION rulark_forbid_changing_settled_version() RETURNS trigger AS $$
BEGIN
  IF OLD.approved_at IS NOT NULL OR OLD.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'approved or withdrawn rule version % cannot be changed or deleted', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER rule_versions_settled_immutable
  BEFORE UPDATE OR DELETE ON rule_versions
  FOR EACH ROW EXECUTE FUNCTION rulark_forbid_changing_settled_version();
