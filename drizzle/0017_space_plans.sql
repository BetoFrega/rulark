CREATE TABLE "person_bonuses" (
	"user_id" text PRIMARY KEY NOT NULL,
	"rules" integer NOT NULL,
	"reason" text NOT NULL,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "space_trials" (
	"user_id" text PRIMARY KEY NOT NULL,
	"space_id" integer NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "created_by" text;--> statement-breakpoint
ALTER TABLE "person_bonuses" ADD CONSTRAINT "person_bonuses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_trials" ADD CONSTRAINT "space_trials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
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
-- Each space that exists was created by its first administrator.
UPDATE "spaces" s SET "created_by" = (SELECT r."user_id" FROM "space_roles" r WHERE r."space_id" = s."id" AND r."role" = 'administers' ORDER BY r."given_at", r."user_id" LIMIT 1);--> statement-breakpoint
-- The first space is the maintainer's on Rulark Cloud and holds more Rules than the free plan, so its creator starts with a
-- bonus that leaves 100 to spare (CLOUD-014).
INSERT INTO "person_bonuses" ("user_id", "rules", "reason")
	SELECT s."created_by", greatest(0, (SELECT count(*) FROM "space_1"."rules" r WHERE coalesce((SELECT m."to" FROM "space_1"."rule_moves" m WHERE m."rule_id" = r."id" ORDER BY m."id" DESC LIMIT 1), 'active') = 'active') - 100) + 100, 'Room for the first space, which held more Rules than the free plan'
	FROM "spaces" s WHERE s."id" = 1 AND s."created_by" IS NOT NULL;
