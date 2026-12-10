ALTER TABLE "rule_versions" ADD COLUMN "approved_by" text;--> statement-breakpoint
-- NOT VALID: versions approved before this column existed keep a null approver, since the
-- immutability trigger (0001) forbids filling it in. New and changed rows are checked.
ALTER TABLE "rule_versions" ADD CONSTRAINT "rule_versions_approval_complete" CHECK (("rule_versions"."approved_at" is null) = ("rule_versions"."approved_by" is null)) NOT VALID;
