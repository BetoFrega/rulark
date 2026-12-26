CREATE TABLE "space_rule_limits" (
	"space_id" integer PRIMARY KEY NOT NULL,
	"active_rules" integer
);
--> statement-breakpoint
CREATE TABLE "space_trials" (
	"user_id" text PRIMARY KEY NOT NULL,
	"space_id" integer NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "created_by" text;--> statement-breakpoint
ALTER TABLE "space_rule_limits" ADD CONSTRAINT "space_rule_limits_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_trials" ADD CONSTRAINT "space_trials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- The first space is the maintainer's on Rulark Cloud, which holds more Rules than any plan (CLOUD-014).
INSERT INTO "space_rule_limits" ("space_id", "active_rules") VALUES (1, NULL);--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."rulark_create_space"("space_name" text, "member" text) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	space integer;
BEGIN
	INSERT INTO public.spaces (name, created_by) VALUES (space_name, member) RETURNING id INTO space;
	INSERT INTO public.space_members (space_id, user_id) VALUES (space, member);
	INSERT INTO public.space_roles (space_id, user_id, role, given_by)
		SELECT space, u.id, r.role, coalesce(u.github_login, u.name) FROM public.users u, unnest(ARRAY['writes', 'approves', 'builds', 'administers']) AS r(role) WHERE u.id = member;
	EXECUTE format('CREATE SCHEMA %I', 'space_' || space);
	PERFORM public.rulark_migrate_space(space);
	RETURN space;
END $$;
--> statement-breakpoint
-- The spaces created on the web before this migration, each by its first administrator.
UPDATE "spaces" s SET "created_by" = (SELECT r."user_id" FROM "space_roles" r WHERE r."space_id" = s."id" AND r."role" = 'administers' ORDER BY r."given_at" LIMIT 1) WHERE s."id" > 1;