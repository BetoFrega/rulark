CREATE TABLE "approval_withdrawals" (
	"id" serial PRIMARY KEY NOT NULL,
	"version_id" integer NOT NULL,
	"withdrawn_by" text NOT NULL,
	"withdrawn_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" text NOT NULL,
	"outcome" text,
	"outcome_at" timestamp with time zone,
	"outcome_by" text,
	"outcome_via" text,
	"outcome_reason" text,
	CONSTRAINT "approval_withdrawals_outcome_known" CHECK ("approval_withdrawals"."outcome" in ('approved', 'withdrawn', 'replaced', 'newer_waiting')),
	CONSTRAINT "approval_withdrawals_outcome_dated" CHECK (("approval_withdrawals"."outcome" is null) = ("approval_withdrawals"."outcome_at" is null))
);
--> statement-breakpoint
ALTER TABLE "approval_withdrawals" ADD CONSTRAINT "approval_withdrawals_version_id_rule_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "rule_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_withdrawals_version" ON "approval_withdrawals" USING btree ("version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "approval_withdrawals_one_waiting" ON "approval_withdrawals" USING btree ("version_id") WHERE "approval_withdrawals"."outcome" is null;--> statement-breakpoint
-- A withdrawal of an approval is part of the record of what people decided: it is never deleted, and it changes only to say how it
-- ended, once. The transaction that encrypts the text from before encryption may also encrypt it (ADR 0006).
CREATE FUNCTION rulark_forbid_rewriting_withdrawal() RETURNS trigger AS $$
DECLARE
  texts text[] := ARRAY['reason', 'outcome_reason'];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.outcome IS NULL AND (OLD.id, OLD.version_id, OLD.withdrawn_by, OLD.withdrawn_at, OLD.reason) = (NEW.id, NEW.version_id, NEW.withdrawn_by, NEW.withdrawn_at, NEW.reason) THEN
      RETURN NEW;
    END IF;
    IF current_setting('rulark.encrypting', true) = 'on' AND to_jsonb(NEW) - texts = to_jsonb(OLD) - texts AND NOT EXISTS (
      SELECT FROM unnest(texts) field
      WHERE to_jsonb(NEW) -> field IS DISTINCT FROM to_jsonb(OLD) -> field
        AND (to_jsonb(OLD) ->> field NOT LIKE ' enc:1:%' AND to_jsonb(NEW) ->> field LIKE ' enc:1:%') IS NOT TRUE
    ) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'the withdrawal of an approval % cannot be changed or deleted', OLD.id
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER approval_withdrawals_kept
  BEFORE UPDATE OR DELETE ON approval_withdrawals
  FOR EACH ROW EXECUTE FUNCTION rulark_forbid_rewriting_withdrawal();
