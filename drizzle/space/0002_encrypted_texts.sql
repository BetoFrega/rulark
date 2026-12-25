-- A settled version still never changes (ADR 0002), except that the transaction which encrypts the text from before encryption
-- replaces readable texts by encrypted ones (ADR 0006). Ticket 12 of slice 5 removes this exception.
CREATE OR REPLACE FUNCTION rulark_forbid_changing_settled_version() RETURNS trigger AS $$
DECLARE
  texts text[] := ARRAY['sentence', 'examples', 'reason', 'change_reason', 'withdrawn_reason'];
  old_row jsonb := to_jsonb(OLD);
  new_row jsonb;
BEGIN
  IF num_nonnulls(OLD.approved_at, OLD.withdrawn_at, OLD.replaced_at) = 0 THEN
    RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'UPDATE' AND current_setting('rulark.encrypting', true) = 'on' THEN
    new_row := to_jsonb(NEW);
    IF new_row - texts = old_row - texts AND NOT EXISTS (
      SELECT FROM unnest(texts) field
      WHERE new_row -> field IS DISTINCT FROM old_row -> field
        AND (old_row ->> field NOT LIKE ' enc:1:%' AND new_row ->> field LIKE ' enc:1:%') IS NOT TRUE
    ) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'approved, withdrawn or replaced rule version % cannot be changed or deleted', OLD.id
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;
