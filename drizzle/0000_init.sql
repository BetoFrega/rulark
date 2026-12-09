CREATE TABLE "rule_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"rule_id" integer NOT NULL,
	"number" integer NOT NULL,
	"sentence" text NOT NULL,
	"examples" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reason" text,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rule_versions_sentence_not_blank" CHECK (btrim("rule_versions"."sentence") <> '')
);
--> statement-breakpoint
CREATE TABLE "rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"area" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "rule_versions" ADD CONSTRAINT "rule_versions_rule_id_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "rule_versions_rule_number" ON "rule_versions" USING btree ("rule_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "rule_versions_one_pending" ON "rule_versions" USING btree ("rule_id") WHERE "rule_versions"."approved_at" is null;