CREATE TABLE "delta_takes" (
	"id" serial PRIMARY KEY NOT NULL,
	"rule_id" integer NOT NULL,
	"from_version" integer,
	"to_version" integer NOT NULL,
	"taken_by" text NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_by" text,
	"released_at" timestamp with time zone,
	"release_reason" text,
	CONSTRAINT "delta_takes_release_complete" CHECK (num_nonnulls("delta_takes"."released_at", "delta_takes"."released_by", "delta_takes"."release_reason") in (0, 3))
);
--> statement-breakpoint
CREATE TABLE "rule_moves" (
	"id" serial PRIMARY KEY NOT NULL,
	"rule_id" integer NOT NULL,
	"to" text NOT NULL,
	"reason" text NOT NULL,
	"moved_by" text NOT NULL,
	"moved_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "version_questions" (
	"id" serial PRIMARY KEY NOT NULL,
	"version_id" integer NOT NULL,
	"reason" text NOT NULL,
	"asked_by" text NOT NULL,
	"asked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answer" text,
	"answered_by" text,
	"answered_at" timestamp with time zone,
	CONSTRAINT "version_questions_answer_complete" CHECK (num_nonnulls("version_questions"."answer", "version_questions"."answered_by", "version_questions"."answered_at") in (0, 3))
);
--> statement-breakpoint
ALTER TABLE "rule_versions" DROP CONSTRAINT "rule_versions_approved_or_withdrawn";--> statement-breakpoint
DROP INDEX "rule_versions_one_pending";--> statement-breakpoint
ALTER TABLE "rule_versions" ADD COLUMN "change_reason" text;--> statement-breakpoint
ALTER TABLE "rule_versions" ADD COLUMN "withdrawn_by" text;--> statement-breakpoint
ALTER TABLE "rule_versions" ADD COLUMN "withdrawn_reason" text;--> statement-breakpoint
ALTER TABLE "rule_versions" ADD COLUMN "replaced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "delta_takes" ADD CONSTRAINT "delta_takes_rule_id_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_moves" ADD CONSTRAINT "rule_moves_rule_id_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "version_questions" ADD CONSTRAINT "version_questions_version_id_rule_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."rule_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delta_takes_rule" ON "delta_takes" USING btree ("rule_id");--> statement-breakpoint
CREATE UNIQUE INDEX "delta_takes_one_holder" ON "delta_takes" USING btree ("rule_id","to_version") WHERE "delta_takes"."released_at" is null;--> statement-breakpoint
CREATE INDEX "rule_moves_rule" ON "rule_moves" USING btree ("rule_id");--> statement-breakpoint
CREATE INDEX "version_questions_version" ON "version_questions" USING btree ("version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "rule_versions_one_pending" ON "rule_versions" USING btree ("rule_id") WHERE "rule_versions"."approved_at" is null and "rule_versions"."withdrawn_at" is null and "rule_versions"."replaced_at" is null;--> statement-breakpoint
ALTER TABLE "rule_versions" ADD CONSTRAINT "rule_versions_one_outcome" CHECK (num_nonnulls("rule_versions"."approved_at", "rule_versions"."withdrawn_at", "rule_versions"."replaced_at") <= 1);--> statement-breakpoint
-- NOT VALID: versions withdrawn before these columns existed have no login or reason, and the
-- immutability trigger (0004) forbids filling them in. New and changed rows are checked.
ALTER TABLE "rule_versions" ADD CONSTRAINT "rule_versions_withdrawal_complete" CHECK (num_nonnulls("rule_versions"."withdrawn_at", "rule_versions"."withdrawn_by", "rule_versions"."withdrawn_reason") in (0, 3)) NOT VALID;--> statement-breakpoint
-- A replaced version never changes either (ADR 0002, amendment of 2026-12-22).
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
