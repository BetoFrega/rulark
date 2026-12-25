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
	"pull_request" text,
	CONSTRAINT "delta_takes_release_complete" CHECK (num_nonnulls("delta_takes"."released_at", "delta_takes"."released_by", "delta_takes"."release_reason") in (0, 3))
);
--> statement-breakpoint
CREATE TABLE "former_prefixes" (
	"prefix" text PRIMARY KEY NOT NULL,
	"product_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_repositories" (
	"product_id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"github_id" bigint,
	"connected_by" text NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_repositories_github_id_unique" UNIQUE("github_id")
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_prefix_unique" UNIQUE("prefix"),
	CONSTRAINT "products_name_not_blank" CHECK (btrim("products"."name") <> ''),
	CONSTRAINT "products_prefix_letters" CHECK ("products"."prefix" ~ '^[A-Z]{2,10}$')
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
CREATE TABLE "rule_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"rule_id" integer NOT NULL,
	"number" integer NOT NULL,
	"sentence" text NOT NULL,
	"examples" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reason" text,
	"approved_at" timestamp with time zone,
	"approved_by" text,
	"change_reason" text,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by" text,
	"withdrawn_reason" text,
	"replaced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rule_versions_sentence_not_blank" CHECK (btrim("rule_versions"."sentence") <> ''),
	CONSTRAINT "rule_versions_approval_complete" CHECK (("rule_versions"."approved_at" is null) = ("rule_versions"."approved_by" is null)),
	CONSTRAINT "rule_versions_one_outcome" CHECK (num_nonnulls("rule_versions"."approved_at", "rule_versions"."withdrawn_at", "rule_versions"."replaced_at") <= 1),
	CONSTRAINT "rule_versions_withdrawal_complete" CHECK (num_nonnulls("rule_versions"."withdrawn_at", "rule_versions"."withdrawn_by", "rule_versions"."withdrawn_reason") in (0, 3))
);
--> statement-breakpoint
CREATE TABLE "rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"product_id" integer NOT NULL,
	"number" integer NOT NULL,
	"area" text NOT NULL,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rules_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "status_evidence" (
	"id" serial PRIMARY KEY NOT NULL,
	"repository_id" bigint NOT NULL,
	"repository" text NOT NULL,
	"run_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"sequence" bigint NOT NULL,
	"content" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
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
ALTER TABLE "delta_takes" ADD CONSTRAINT "delta_takes_rule_id_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "former_prefixes" ADD CONSTRAINT "former_prefixes_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_repositories" ADD CONSTRAINT "product_repositories_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_moves" ADD CONSTRAINT "rule_moves_rule_id_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_versions" ADD CONSTRAINT "rule_versions_rule_id_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rules" ADD CONSTRAINT "rules_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "version_questions" ADD CONSTRAINT "version_questions_version_id_rule_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."rule_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delta_takes_rule" ON "delta_takes" USING btree ("rule_id");--> statement-breakpoint
CREATE UNIQUE INDEX "delta_takes_one_holder" ON "delta_takes" USING btree ("rule_id","to_version") WHERE "delta_takes"."released_at" is null;--> statement-breakpoint
CREATE INDEX "rule_moves_rule" ON "rule_moves" USING btree ("rule_id");--> statement-breakpoint
CREATE UNIQUE INDEX "rule_versions_rule_number" ON "rule_versions" USING btree ("rule_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "rule_versions_one_pending" ON "rule_versions" USING btree ("rule_id") WHERE "rule_versions"."approved_at" is null and "rule_versions"."withdrawn_at" is null and "rule_versions"."replaced_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "rules_product_number" ON "rules" USING btree ("product_id","number");--> statement-breakpoint
CREATE INDEX "status_evidence_latest" ON "status_evidence" USING btree ("repository_id","kind","sequence","id");--> statement-breakpoint
CREATE INDEX "version_questions_version" ON "version_questions" USING btree ("version_id");--> statement-breakpoint
-- Never change an approved, withdrawn or replaced version (ADR 0002).
CREATE FUNCTION rulark_forbid_changing_settled_version() RETURNS trigger AS $$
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
--> statement-breakpoint
CREATE TRIGGER rule_versions_settled_immutable
  BEFORE UPDATE OR DELETE ON rule_versions
  FOR EACH ROW EXECUTE FUNCTION rulark_forbid_changing_settled_version();
--> statement-breakpoint
CREATE TRIGGER products_reserve_prefix AFTER INSERT OR UPDATE OF prefix ON products FOR EACH ROW EXECUTE FUNCTION public.rulark_reserve_prefix();
