CREATE TABLE "space_roles" (
	"space_id" integer NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"given_by" text,
	"given_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "space_roles_space_id_user_id_role_pk" PRIMARY KEY("space_id","user_id","role"),
	CONSTRAINT "space_roles_role" CHECK ("space_roles"."role" in ('writes', 'approves', 'builds', 'administers'))
);
--> statement-breakpoint
ALTER TABLE "space_roles" ADD CONSTRAINT "space_roles_member_fk" FOREIGN KEY ("space_id","user_id") REFERENCES "public"."space_members"("space_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Until now every member could do everything. given_by stays empty, because nobody gave them these roles.
INSERT INTO "space_roles" ("space_id", "user_id", "role") SELECT "space_id", "user_id", unnest(ARRAY['writes', 'approves', 'builds', 'administers']) FROM "space_members";--> statement-breakpoint
-- Creates a space with its first member, who starts with every role.
CREATE OR REPLACE FUNCTION "public"."rulark_create_space"("space_name" text, "member" text) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	space integer;
BEGIN
	INSERT INTO public.spaces (name) VALUES (space_name) RETURNING id INTO space;
	INSERT INTO public.space_members (space_id, user_id) VALUES (space, member);
	INSERT INTO public.space_roles (space_id, user_id, role, given_by)
		SELECT space, u.id, r.role, coalesce(u.github_login, u.name) FROM public.users u, unnest(ARRAY['writes', 'approves', 'builds', 'administers']) AS r(role) WHERE u.id = member;
	EXECUTE format('CREATE SCHEMA %I', 'space_' || space);
	PERFORM public.rulark_migrate_space(space);
	RETURN space;
END $$;
