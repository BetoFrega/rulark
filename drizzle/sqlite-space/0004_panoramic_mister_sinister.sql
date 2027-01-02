ALTER TABLE `rule_versions` ADD `low_impact_because` text;--> statement-breakpoint
ALTER TABLE `rule_versions` ADD `low_impact_via` text;--> statement-breakpoint
ALTER TABLE `rules` ADD `impact_raised_by` text;--> statement-breakpoint
-- The impact level of an approved version can change; its text and approval never do (ADR 0002, RULARK-320).
DROP TRIGGER rule_versions_settled_no_update;
--> statement-breakpoint
CREATE TRIGGER rule_versions_settled_no_update BEFORE UPDATE ON rule_versions
WHEN OLD.withdrawn_at IS NOT NULL OR OLD.replaced_at IS NOT NULL OR (OLD.approved_at IS NOT NULL AND (
  NEW.id IS NOT OLD.id OR NEW.rule_id IS NOT OLD.rule_id OR NEW.number IS NOT OLD.number OR NEW.sentence IS NOT OLD.sentence OR NEW.examples IS NOT OLD.examples OR NEW.reason IS NOT OLD.reason OR NEW.created_by IS NOT OLD.created_by OR NEW.created_via IS NOT OLD.created_via OR NEW.approved_at IS NOT OLD.approved_at OR NEW.approved_by IS NOT OLD.approved_by OR NEW.change_reason IS NOT OLD.change_reason OR NEW.withdrawn_at IS NOT OLD.withdrawn_at OR NEW.withdrawn_by IS NOT OLD.withdrawn_by OR NEW.withdrawn_reason IS NOT OLD.withdrawn_reason OR NEW.withdrawn_via IS NOT OLD.withdrawn_via OR NEW.replaced_at IS NOT OLD.replaced_at OR NEW.created_at IS NOT OLD.created_at
))
BEGIN
  SELECT RAISE(ABORT, 'an approved, withdrawn or replaced rule version cannot be changed or deleted');
END;
