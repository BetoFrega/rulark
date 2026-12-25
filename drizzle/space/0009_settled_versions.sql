-- The exception of 0002 ends (ADR 0006). Without it, nothing encrypts the text from before encryption, so no text may be left.
-- A Rulark without accounts runs on the person's own machine, which keeps its text readable.
DO $$
BEGIN
  IF EXISTS (SELECT FROM public.users) AND (
    EXISTS (SELECT FROM rules WHERE idempotency_key NOT LIKE ' enc:1:%')
    OR EXISTS (SELECT FROM rule_versions WHERE sentence NOT LIKE ' enc:1:%' OR jsonb_typeof(examples) = 'array' OR reason NOT LIKE ' enc:1:%' OR change_reason NOT LIKE ' enc:1:%' OR withdrawn_reason NOT LIKE ' enc:1:%')
    OR EXISTS (SELECT FROM version_questions WHERE reason NOT LIKE ' enc:1:%' OR answer NOT LIKE ' enc:1:%')
    OR EXISTS (SELECT FROM rule_moves WHERE reason NOT LIKE ' enc:1:%')
    OR EXISTS (SELECT FROM delta_takes WHERE release_reason NOT LIKE ' enc:1:%')
  ) THEN
    RAISE EXCEPTION '% has text that is not encrypted. Deploy commit 844828a of Rulark first and open it until its log shows neither texts.encrypted nor texts.encryption_failed, then deploy this version', current_schema();
  END IF;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION rulark_forbid_changing_settled_version() RETURNS trigger AS $$
BEGIN
  IF num_nonnulls(OLD.approved_at, OLD.withdrawn_at, OLD.replaced_at) > 0 THEN
    RAISE EXCEPTION 'approved, withdrawn or replaced rule version % cannot be changed or deleted', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
