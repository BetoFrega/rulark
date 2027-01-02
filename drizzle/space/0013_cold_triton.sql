ALTER TABLE "rule_versions" ADD COLUMN "low_impact_because" text;--> statement-breakpoint
ALTER TABLE "rule_versions" ADD COLUMN "low_impact_via" text;--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "impact_raised_by" text;--> statement-breakpoint
-- The impact level of an approved version can change; its text and approval never do (ADR 0002, RULARK-320).
CREATE OR REPLACE FUNCTION rulark_forbid_changing_settled_version() RETURNS trigger AS $$
BEGIN
  IF num_nonnulls(OLD.approved_at, OLD.withdrawn_at, OLD.replaced_at) > 0 THEN
    IF TG_OP = 'UPDATE' THEN
      IF OLD.approved_at IS NOT NULL AND to_jsonb(NEW) - '{low_impact_because,low_impact_via}'::text[] = to_jsonb(OLD) - '{low_impact_because,low_impact_via}'::text[] THEN
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'approved, withdrawn or replaced rule version % cannot be changed or deleted', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
