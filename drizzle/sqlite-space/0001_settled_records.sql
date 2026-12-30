-- A settled version never changes (ADR 0002). A withdrawal of an approval is never deleted, and changes only to say how it ended,
-- once. The triggers on INSERT stop INSERT OR REPLACE, which deletes the row it replaces without firing a trigger on DELETE.
CREATE TRIGGER rule_versions_settled_no_update BEFORE UPDATE ON rule_versions
WHEN OLD.approved_at IS NOT NULL OR OLD.withdrawn_at IS NOT NULL OR OLD.replaced_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'an approved, withdrawn or replaced rule version cannot be changed or deleted');
END;
--> statement-breakpoint
CREATE TRIGGER rule_versions_settled_no_delete BEFORE DELETE ON rule_versions
WHEN OLD.approved_at IS NOT NULL OR OLD.withdrawn_at IS NOT NULL OR OLD.replaced_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'an approved, withdrawn or replaced rule version cannot be changed or deleted');
END;
--> statement-breakpoint
CREATE TRIGGER rule_versions_settled_no_replace BEFORE INSERT ON rule_versions
WHEN EXISTS (
  SELECT 1 FROM rule_versions
  WHERE (id = NEW.id OR (rule_id = NEW.rule_id AND number = NEW.number))
    AND (approved_at IS NOT NULL OR withdrawn_at IS NOT NULL OR replaced_at IS NOT NULL)
)
BEGIN
  SELECT RAISE(ABORT, 'an approved, withdrawn or replaced rule version cannot be changed or deleted');
END;
--> statement-breakpoint
-- Moving a row that is not settled onto the place of a settled one would replace it too (UPDATE OR REPLACE).
CREATE TRIGGER rule_versions_settled_no_overwrite BEFORE UPDATE OF id, rule_id, number ON rule_versions
WHEN EXISTS (
  SELECT 1 FROM rule_versions
  WHERE id <> OLD.id AND (id = NEW.id OR (rule_id = NEW.rule_id AND number = NEW.number))
    AND (approved_at IS NOT NULL OR withdrawn_at IS NOT NULL OR replaced_at IS NOT NULL)
)
BEGIN
  SELECT RAISE(ABORT, 'an approved, withdrawn or replaced rule version cannot be changed or deleted');
END;
--> statement-breakpoint
CREATE TRIGGER approval_withdrawals_kept_update BEFORE UPDATE ON approval_withdrawals
WHEN OLD.outcome IS NOT NULL
  OR NEW.id IS NOT OLD.id OR NEW.version_id IS NOT OLD.version_id OR NEW.withdrawn_by IS NOT OLD.withdrawn_by
  OR NEW.withdrawn_at IS NOT OLD.withdrawn_at OR NEW.reason IS NOT OLD.reason
BEGIN
  SELECT RAISE(ABORT, 'the withdrawal of an approval cannot be changed or deleted');
END;
--> statement-breakpoint
CREATE TRIGGER approval_withdrawals_kept_delete BEFORE DELETE ON approval_withdrawals
BEGIN
  SELECT RAISE(ABORT, 'the withdrawal of an approval cannot be changed or deleted');
END;
--> statement-breakpoint
CREATE TRIGGER approval_withdrawals_kept_replace BEFORE INSERT ON approval_withdrawals
WHEN EXISTS (SELECT 1 FROM approval_withdrawals WHERE id = NEW.id OR (NEW.outcome IS NULL AND version_id = NEW.version_id AND outcome IS NULL))
BEGIN
  SELECT RAISE(ABORT, 'the withdrawal of an approval cannot be changed or deleted');
END;
