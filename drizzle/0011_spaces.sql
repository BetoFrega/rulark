-- Moves the products and everything about them to the schema of the first space (ADR 0005). Nothing that existed may change: the
-- fingerprints of every table are compared at the end, and a difference undoes the whole migration and stops the deploy.
LOCK TABLE "products", "former_prefixes", "product_repositories", "rules", "rule_versions", "version_questions", "rule_moves", "delta_takes", "status_evidence" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
CREATE TEMP TABLE "kept_before" AS
	SELECT 'products' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "public"."products" t
	UNION ALL SELECT 'former_prefixes' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "public"."former_prefixes" t
	UNION ALL SELECT 'product_repositories' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "public"."product_repositories" t
	UNION ALL SELECT 'rules' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "public"."rules" t
	UNION ALL SELECT 'rule_versions' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "public"."rule_versions" t
	UNION ALL SELECT 'version_questions' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "public"."version_questions" t
	UNION ALL SELECT 'rule_moves' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "public"."rule_moves" t
	UNION ALL SELECT 'delta_takes' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "public"."delta_takes" t
	UNION ALL SELECT 'status_evidence' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "public"."status_evidence" t;--> statement-breakpoint
CREATE TABLE "space_members" (
	"space_id" integer NOT NULL,
	"user_id" text NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "space_members_space_id_user_id_pk" PRIMARY KEY("space_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "space_migrations" (
	"number" integer PRIMARY KEY NOT NULL,
	"statements" text[] NOT NULL
);
--> statement-breakpoint
CREATE TABLE "space_prefixes" (
	"prefix" text PRIMARY KEY NOT NULL,
	"space_id" integer
);
--> statement-breakpoint
CREATE TABLE "spaces" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"migrations" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "space_members" ADD CONSTRAINT "space_members_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_members" ADD CONSTRAINT "space_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_prefixes" ADD CONSTRAINT "space_prefixes_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- What the app may do in a space. It takes this role in each transaction that opens one, and every table of a space shows its rows
-- only while the setting rulark.space names that space. Roles belong to the server, so another database may already have it.
DO $$ BEGIN CREATE ROLE "rulark_space" NOLOGIN; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$;--> statement-breakpoint
GRANT "rulark_space" TO CURRENT_USER;--> statement-breakpoint
-- A prefix belongs to one product of this Rulark, in whichever space, and stays reserved. The trigger runs as its owner because
-- a space does not reach the shared tables.
CREATE FUNCTION "public"."rulark_reserve_prefix"() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	own integer := substring(TG_TABLE_SCHEMA FROM '^space_(\d+)$')::integer;
BEGIN
	INSERT INTO public.space_prefixes (prefix, space_id) VALUES (NEW.prefix, own) ON CONFLICT DO NOTHING;
	IF NOT EXISTS (SELECT FROM public.space_prefixes p WHERE p.prefix = NEW.prefix AND p.space_id = own) THEN
		RAISE EXCEPTION 'the prefix % is taken', NEW.prefix USING ERRCODE = 'unique_violation', CONSTRAINT = 'space_prefixes_pkey';
	END IF;
	RETURN NEW;
END $$;--> statement-breakpoint
-- Runs the migrations that the schema of a space lacks, then opens its tables to the app, new ones included.
CREATE FUNCTION "public"."rulark_migrate_space"("space" integer) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	home text := 'space_' || space;
	migration record;
	statement text;
	tbl name;
BEGIN
	PERFORM set_config('search_path', quote_ident(home), true);
	FOR migration IN
		SELECT m.number, m.statements FROM public.space_migrations m, public.spaces s WHERE s.id = space AND m.number >= s.migrations ORDER BY m.number
	LOOP
		BEGIN
			FOREACH statement IN ARRAY migration.statements LOOP EXECUTE statement; END LOOP;
		EXCEPTION WHEN OTHERS THEN
			RAISE EXCEPTION 'Migration % of space % failed: %', migration.number, space, SQLERRM USING ERRCODE = SQLSTATE;
		END;
		UPDATE public.spaces SET migrations = migration.number + 1 WHERE id = space;
	END LOOP;
	EXECUTE format('GRANT USAGE ON SCHEMA %I TO rulark_space', home);
	EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %I TO rulark_space', home);
	EXECUTE format('GRANT USAGE ON ALL SEQUENCES IN SCHEMA %I TO rulark_space', home);
	FOR tbl IN SELECT c.relname FROM pg_class c WHERE c.relnamespace = home::regnamespace AND c.relkind = 'r' AND NOT c.relrowsecurity LOOP
		EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', home, tbl);
		EXECUTE format('CREATE POLICY own_space ON %I.%I TO rulark_space USING (current_setting(''rulark.space'', true) = %L)', home, tbl, home);
	END LOOP;
END $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "public"."rulark_migrate_space"(integer) FROM PUBLIC;--> statement-breakpoint
-- Creates a space with its first member.
CREATE FUNCTION "public"."rulark_create_space"("space_name" text, "member" text) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	space integer;
BEGIN
	INSERT INTO public.spaces (name) VALUES (space_name) RETURNING id INTO space;
	INSERT INTO public.space_members (space_id, user_id) VALUES (space, member);
	EXECUTE format('CREATE SCHEMA %I', 'space_' || space);
	PERFORM public.rulark_migrate_space(space);
	RETURN space;
END $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "public"."rulark_create_space"(text, text) FROM PUBLIC;--> statement-breakpoint
-- The first space. Moving a table keeps its rows, indexes, constraints, triggers and sequence, so its schema already has
-- drizzle/space/0000_init.sql.
CREATE SCHEMA "space_1";--> statement-breakpoint
INSERT INTO "spaces" ("name", "migrations") VALUES ('Rulark', 1);--> statement-breakpoint
ALTER TABLE "public"."products" SET SCHEMA "space_1";--> statement-breakpoint
ALTER TABLE "public"."former_prefixes" SET SCHEMA "space_1";--> statement-breakpoint
ALTER TABLE "public"."product_repositories" SET SCHEMA "space_1";--> statement-breakpoint
ALTER TABLE "public"."rules" SET SCHEMA "space_1";--> statement-breakpoint
ALTER TABLE "public"."rule_versions" SET SCHEMA "space_1";--> statement-breakpoint
ALTER TABLE "public"."version_questions" SET SCHEMA "space_1";--> statement-breakpoint
ALTER TABLE "public"."rule_moves" SET SCHEMA "space_1";--> statement-breakpoint
ALTER TABLE "public"."delta_takes" SET SCHEMA "space_1";--> statement-breakpoint
ALTER TABLE "public"."status_evidence" SET SCHEMA "space_1";--> statement-breakpoint
ALTER FUNCTION "public"."rulark_forbid_changing_settled_version"() SET SCHEMA "space_1";--> statement-breakpoint
-- Until now every account that could sign in reached every product.
INSERT INTO "space_members" ("space_id", "user_id") SELECT 1, "id" FROM "users";--> statement-breakpoint
INSERT INTO "space_prefixes" ("prefix", "space_id") SELECT "prefix", 1 FROM "space_1"."products" UNION SELECT "prefix", 1 FROM "space_1"."former_prefixes";--> statement-breakpoint
CREATE TRIGGER "products_reserve_prefix" AFTER INSERT OR UPDATE OF "prefix" ON "space_1"."products" FOR EACH ROW EXECUTE FUNCTION "public"."rulark_reserve_prefix"();--> statement-breakpoint
SELECT "public"."rulark_migrate_space"(1);--> statement-breakpoint
-- The server from before spaces runs until the new one is published, and stays if publishing fails. It finds the tables by these
-- names, reads and writes through them, and a later migration drops them.
CREATE VIEW "public"."products" AS SELECT * FROM "space_1"."products";
--> statement-breakpoint
CREATE VIEW "public"."former_prefixes" AS SELECT * FROM "space_1"."former_prefixes";
--> statement-breakpoint
CREATE VIEW "public"."product_repositories" AS SELECT * FROM "space_1"."product_repositories";
--> statement-breakpoint
CREATE VIEW "public"."rules" AS SELECT * FROM "space_1"."rules";
--> statement-breakpoint
CREATE VIEW "public"."rule_versions" AS SELECT * FROM "space_1"."rule_versions";
--> statement-breakpoint
CREATE VIEW "public"."version_questions" AS SELECT * FROM "space_1"."version_questions";
--> statement-breakpoint
CREATE VIEW "public"."rule_moves" AS SELECT * FROM "space_1"."rule_moves";
--> statement-breakpoint
CREATE VIEW "public"."delta_takes" AS SELECT * FROM "space_1"."delta_takes";
--> statement-breakpoint
CREATE VIEW "public"."status_evidence" AS SELECT * FROM "space_1"."status_evidence";--> statement-breakpoint
CREATE TEMP TABLE "kept_after" AS
	SELECT 'products' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "space_1"."products" t
	UNION ALL SELECT 'former_prefixes' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "space_1"."former_prefixes" t
	UNION ALL SELECT 'product_repositories' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "space_1"."product_repositories" t
	UNION ALL SELECT 'rules' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "space_1"."rules" t
	UNION ALL SELECT 'rule_versions' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "space_1"."rule_versions" t
	UNION ALL SELECT 'version_questions' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "space_1"."version_questions" t
	UNION ALL SELECT 'rule_moves' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "space_1"."rule_moves" t
	UNION ALL SELECT 'delta_takes' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "space_1"."delta_takes" t
	UNION ALL SELECT 'status_evidence' AS "table", count(*), md5(string_agg(to_jsonb(t)::text, ' ' ORDER BY to_jsonb(t)::text)) FROM "space_1"."status_evidence" t;--> statement-breakpoint
DO $$
DECLARE
	changed text;
BEGIN
	SELECT string_agg("table", ', ') INTO changed FROM (SELECT * FROM "kept_before" EXCEPT SELECT * FROM "kept_after") d;
	IF changed IS NOT NULL THEN RAISE EXCEPTION 'The migration changed existing rows of: %', changed; END IF;
END $$;--> statement-breakpoint
DROP TABLE "kept_before", "kept_after";
