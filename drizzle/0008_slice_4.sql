-- Nothing that existed may change. The view fingerprints every table that Rules and marks are read from, compared again at the end: a
-- difference fails the migration, which undoes all of it and stops the deploy. Marks are computed from these rows.
LOCK TABLE "rules", "rule_versions", "version_questions", "rule_moves", "delta_takes", "status_evidence" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
CREATE TEMP VIEW "kept" AS
	SELECT 'rules' AS "table", count(*), md5(string_agg(jsonb_build_array("id", "area", "created_at", "idempotency_key")::text, ' ' ORDER BY "id")) FROM "rules"
	UNION ALL SELECT 'rule_versions', count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY "id")) FROM "rule_versions" t
	UNION ALL SELECT 'version_questions', count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY "id")) FROM "version_questions" t
	UNION ALL SELECT 'rule_moves', count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY "id")) FROM "rule_moves" t
	UNION ALL SELECT 'delta_takes', count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY "id")) FROM "delta_takes" t
	UNION ALL SELECT 'status_evidence', count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY "id")) FROM "status_evidence" t;--> statement-breakpoint
CREATE TEMP TABLE "kept_before" AS SELECT * FROM "kept";--> statement-breakpoint
CREATE TABLE "former_prefixes" (
	"prefix" text PRIMARY KEY NOT NULL,
	"product_id" integer NOT NULL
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
ALTER TABLE "rules" ADD COLUMN "product_id" integer;--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "number" integer;--> statement-breakpoint
-- The Rules written before products existed are Rulark's own. Each keeps its number: RULE-005 becomes RULARK-005. RULE
-- stays reserved, so an old id never points to another product. A Rulark without Rules starts without products.
INSERT INTO "products" ("name", "prefix") SELECT 'Rulark', 'RULARK' WHERE EXISTS (SELECT FROM "rules");--> statement-breakpoint
INSERT INTO "former_prefixes" ("prefix", "product_id") SELECT 'RULE', "id" FROM "products";--> statement-breakpoint
UPDATE "rules" SET "product_id" = (SELECT "id" FROM "products"), "number" = "id";--> statement-breakpoint
ALTER TABLE "rules" ALTER COLUMN "product_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "rules" ALTER COLUMN "number" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "former_prefixes" ADD CONSTRAINT "former_prefixes_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rules" ADD CONSTRAINT "rules_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "rules_product_number" ON "rules" USING btree ("product_id","number");--> statement-breakpoint
-- The server from before products still runs until the new one is published, and inserts Rules without these two columns.
-- It shows the row id as the number, so the Rule keeps that number.
CREATE FUNCTION "number_rule_from_previous_server"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	NEW."product_id" := (SELECT "id" FROM "products" WHERE "prefix" = 'RULARK');
	NEW."number" := NEW."id";
	RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "rules_from_previous_server" BEFORE INSERT ON "rules" FOR EACH ROW WHEN (NEW."product_id" IS NULL) EXECUTE FUNCTION "number_rule_from_previous_server"();--> statement-breakpoint
DO $$
DECLARE
	changed text;
BEGIN
	SELECT string_agg("table", ', ') INTO changed FROM (SELECT * FROM "kept_before" EXCEPT SELECT * FROM "kept") d;
	IF changed IS NOT NULL THEN RAISE EXCEPTION 'The migration changed existing rows of: %', changed; END IF;
	IF EXISTS (SELECT FROM "rules" r JOIN "products" p ON p."id" = r."product_id" WHERE p."prefix" <> 'RULARK' OR r."number" <> r."id") THEN
		RAISE EXCEPTION 'A Rule did not keep its number in the product Rulark';
	END IF;
END $$;--> statement-breakpoint
DROP VIEW "kept";--> statement-breakpoint
DROP TABLE "kept_before";
