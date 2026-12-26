ALTER TABLE "delta_takes" ADD COLUMN "taken_via" text;--> statement-breakpoint
ALTER TABLE "delta_takes" ADD COLUMN "released_via" text;--> statement-breakpoint
ALTER TABLE "delta_takes" ADD COLUMN "pull_request_by" text;--> statement-breakpoint
ALTER TABLE "delta_takes" ADD COLUMN "pull_request_via" text;--> statement-breakpoint
ALTER TABLE "rule_moves" ADD COLUMN "moved_via" text;--> statement-breakpoint
ALTER TABLE "rule_versions" ADD COLUMN "created_by" text;--> statement-breakpoint
ALTER TABLE "rule_versions" ADD COLUMN "created_via" text;--> statement-breakpoint
ALTER TABLE "rule_versions" ADD COLUMN "withdrawn_via" text;--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "priority_by" text;--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "priority_via" text;--> statement-breakpoint
ALTER TABLE "version_questions" ADD COLUMN "asked_via" text;--> statement-breakpoint
ALTER TABLE "version_questions" ADD COLUMN "answered_via" text;